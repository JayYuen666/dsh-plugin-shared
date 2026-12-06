// lib/gates/checks.ts —— 外部检查器的调度面（类型检查 / 代码规范 / 格式 三门共用）。
//
// 引擎不认识语言，只认识「命令 + 参数 + 认领哪些文件」。三件事由这里统一保证：
// ① 候选文件由引擎自己数，工具自报的扫描数只用来交叉验证；② 每个检查器先跑一对正负探针，
// 证明它真的在检查而不是无声退 0；③ 一个候选都没有时判「不适用」而不是「通过」。

import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { fixtureProblem } from "./exempt.ts";
import { docsIncludeProblem } from "./config.ts";
import { writeRepoFile } from "./files.ts";
import { isStructuralIssue } from "./hard-issues.ts";

import type {
  CheckSpec,
  CoverageSelectors,
  GateContext,
  GateFacts,
  GateId,
  GateIssue,
  GateResult,
  GatesResolvedConfig,
  ProbeCase,
} from "./types.ts";

const NO_EVIDENCE = "no-evidence";
const NOT_APPLICABLE = "not-applicable";
const DEFAULT_TIMEOUT_MS = 300_000;
/** 探针参数里的临时目录占位。 */
const DIR = "{dir}";
/** 带路径分隔的可执行文件才当作仓内相对路径。 */
const HAS_SEPARATOR = /[\\/]/u;
/** Windows 可执行后缀不区分大小写；`.EXE` 与 `.CMD` 都要认。 */
const WINDOWS_EXT = /\.(?:cmd|exe|bat)$/iu;
/** Windows 无后缀时的尝试顺序：原生 exe 优先，其次命令脚本。 */
const WINDOWS_EXTENSIONS = [".exe", ".cmd", ".bat"] as const;
/** 终端颜色码；文本协议解析前先剥掉，避免把 `\u001b[31m` 当成文件名/诊断前缀。 */
// oxlint-disable-next-line eslint/no-control-regex, regexp/no-obscure-range -- 终端颜色码按定义含 ESC 与 ECMA-48 字符区间
const ANSI = /\u001B\[[0-?]*[ -/]*[@-~]/gu;
/** 诊断行号必须是纯十进制；模块级避免逐行重复编译。 */
const DIGITS = /^\d+$/u;

/** 一条检查器的一次扫描结果。 */
export interface SpecScan {
  readonly files: readonly string[];
  readonly issues: readonly GateIssue[];
  readonly problem: string | null;
}

/** 探针回执：只在门外用，故不带 readonly 的判定结论。 */
interface ProbeVerdict {
  readonly code: number | null;
  readonly error: string | null;
  readonly output: string;
}

/** 一组检查器的记账面。 */
interface Sink {
  readonly issues: GateIssue[];
  readonly notes: string[];
  readonly problems: string[];
  /** 候选文件的唯一集合：两个检查器认领同一文件只算一次。 */
  readonly files: Set<string>;
  readonly operators: string[];
}

/**
 * 可执行文件的实际路径：绝对路径原样用（process.execPath 就是这一支，不能被拼到仓根下），
 * 含分隔符的相对路径按仓根解析，其余交给 PATH。
 * @param ctx - 门禁上下文（提供仓根）
 * @param command - 声明里的命令
 * @returns 真正要 spawn 的文件
 */
export function commandPath(ctx: GateContext, command: string): string {
  if (path.isAbsolute(command)) {
    return command;
  }
  if (!HAS_SEPARATOR.test(command)) {
    return command;
  }
  const absolute = path.join(ctx.repoRoot, command);
  if (process.platform !== "win32" || WINDOWS_EXT.test(absolute)) {
    return absolute;
  }
  // 无后缀时不再无条件拼 `.cmd`：先按 PATHEXT 顺序找真实入口。
  for (const extension of WINDOWS_EXTENSIONS) {
    const candidate = `${absolute}${extension}`;
    if (existsSync(candidate)) {
      return candidate;
    }
  }
  return absolute;
}

/** 把参数里的 {dir} 换成临时目录绝对路径。 */
export function expandArgs(args: readonly string[], dir: string): string[] {
  return args.map((arg) => arg.split(DIR).join(dir));
}

/** 路径前缀是否命中：按路径段边界，`src/api` 不命中 `src/api-v2`。 */
function excludedBy(file: string, prefix: string): boolean {
  if (prefix.length === 0) {
    return false;
  }
  let clean = prefix;
  if (prefix.endsWith("/**")) {
    clean = prefix.slice(0, -3);
  } else if (prefix.endsWith("/")) {
    clean = prefix.slice(0, -1);
  }
  return file === clean || file.startsWith(`${clean}/`);
}

/** 按一组选择器挑文件；extensions 用后缀，filenames 用 POSIX basename，exclude 用段边界。 */
function selectBy(selectors: CoverageSelectors, files: readonly string[]): string[] {
  const extensions = selectors.extensions ?? [];
  const filenames = selectors.filenames ?? [];
  const excluded = selectors.exclude ?? [];
  return files.filter((file) => {
    if (excluded.some((prefix) => excludedBy(file, prefix))) {
      return false;
    }
    if (filenames.includes(path.posix.basename(file))) {
      return true;
    }
    return extensions.some((extension) => file.endsWith(extension));
  });
}

/** 检查器实际喂给命令的文件：project 作用域不喂文件，返回空表。 */
export function selectFiles(spec: CheckSpec, files: readonly string[]): string[] {
  if (spec.scope === "project") {
    return [];
  }
  return selectBy(spec, files);
}

/** 检查器声明覆盖的文件：project 用 coverage selectors，files 用认领面。 */
export function coverageFiles(spec: CheckSpec, files: readonly string[]): string[] {
  if (spec.scope === "files") {
    return selectFiles(spec, files);
  }
  return spec.coverage === undefined ? [] : selectBy(spec.coverage, files);
}

/** 一条规则是否认领某个文件（含排除面与 project coverage）；未认领面判定用。 */
export function claims(spec: CheckSpec, file: string): boolean {
  return coverageFiles(spec, [file]).length > 0;
}

/**
 * 未认领白名单的匹配口径：
 * - `dir/`：目录前缀；
 * - `*.ext`：扩展名后缀；
 * - `.gitignore` / `.npmrc`：任意目录下的同名文件；
 * - `a/b`：精确路径；
 * - `LICENSE`：精确路径或任意目录下的 basename。
 */
export function matchesUnchecked(pattern: string, file: string): boolean {
  if (pattern.length === 0) {
    return false;
  }
  if (pattern.endsWith("/")) {
    return file.startsWith(pattern);
  }
  if (pattern.includes("/")) {
    return file === pattern;
  }
  if (pattern.startsWith("*.")) {
    return file.endsWith(pattern.slice(1));
  }
  if (pattern.startsWith(".")) {
    return path.posix.basename(file) === pattern;
  }
  return file === pattern || path.posix.basename(file) === pattern;
}

/** 从输出里按 errorPattern 抽诊断；file 命名组缺省时记在检查器名下。 */
// oxlint-disable-next-line sonarjs/cognitive-complexity -- 文本协议逐行解析：多行、多匹配与 id 消歧都在同一循环里
export function issuesOf(spec: CheckSpec, output: string): GateIssue[] {
  const pattern = spec.errorPattern;
  if (pattern === undefined) {
    return [];
  }
  const matcher = new RegExp(pattern, "gu");
  const issues: GateIssue[] = [];
  const idCounts = new Map<string, number>();
  for (const line of output.replaceAll(ANSI, "").split("\n")) {
    const trimmed = line.trim();
    matcher.lastIndex = 0;
    for (;;) {
      const hit = matcher.exec(trimmed);
      if (hit === null) {
        break;
      }
      const groups = hit.groups ?? {};
      const file = groups["file"] ?? spec.name;
      const rawLine = groups["line"];
      const lineNumber =
        rawLine !== undefined && DIGITS.test(rawLine) ? Number(rawLine) : undefined;
      const baseId = `${spec.name}:${file}:${lineNumber === undefined ? String(issues.length) : String(lineNumber)}`;
      const seen = (idCounts.get(baseId) ?? 0) + 1;
      idCounts.set(baseId, seen);
      issues.push({
        id: seen === 1 ? baseId : `${baseId}:${String(seen)}`,
        file,
        ...(lineNumber === undefined ? {} : { line: lineNumber }),
        message: trimmed,
      });
      if (hit[0].length === 0) {
        matcher.lastIndex += 1;
      }
    }
  }
  return issues;
}

/** 正则能否编译；用属性访问读取结果，避免把 `new` 当副作用丢弃。 */
function compiles(pattern: string, flags: string): boolean {
  try {
    return new RegExp(pattern, flags).source.length >= 0;
  } catch {
    return false;
  }
}

/** 工具自报的扫描数；没声明口径或读不到时为 null。 */
export function scannedOf(spec: CheckSpec, output: string): number | null {
  const pattern = spec.scanned;
  if (pattern === undefined) {
    return null;
  }
  const count = new RegExp(pattern, "u").exec(output)?.groups?.["count"];
  return count === undefined ? null : Number(count);
}

/** 声明的名称、命令与参数形状。 */
function basicsProblem(spec: CheckSpec): string | null {
  if (spec.name.trim().length === 0) {
    return "name 为空";
  }
  if (spec.name.includes("\0") || spec.name.includes("\n") || spec.name.includes("\r")) {
    return "name 不能含 NUL 或换行（会截断报告行）";
  }
  if (spec.command.trim().length === 0) {
    return "command 为空";
  }
  if (!Array.isArray(spec.args) || spec.args.some((arg) => typeof arg !== "string")) {
    return "args 必须是字符串数组";
  }
  return null;
}

/** 作用域与通过证据的口径。 */
function scopeProblem(spec: CheckSpec): string | null {
  const scope: string = spec.scope;
  if (scope !== "files" && scope !== "project") {
    return `scope 必须是 files 或 project，实际是 ${scope}`;
  }
  const evidence: string = spec.evidence ?? (scope === "files" ? "files" : "count");
  if (evidence !== "files" && evidence !== "count") {
    return `evidence 必须是 files 或 count，实际是 ${evidence}`;
  }
  if (scope === "files" && evidence !== "files") {
    return "scope=files 只接受 evidence=files";
  }
  if (scope === "project" && evidence !== "count") {
    return "scope=project 只接受 evidence=count（必须用扫描数证明配置真的读到了文件）";
  }
  return null;
}

/** 计数证据的口径：声明了 scanned 就必须能编译成合法正则。 */
function scannedProblem(spec: CheckSpec): string | null {
  const evidence: string = spec.evidence ?? (spec.scope === "files" ? "files" : "count");
  if (spec.scanned === undefined || spec.scanned.length === 0) {
    return `evidence=${evidence} 必须声明 scanned 计数口径`;
  }
  if (!compiles(spec.scanned, "u")) {
    return "scanned 不是合法正则";
  }
  return null;
}

/** 项目级 coverage 的声明形状。 */
function coverageProblem(spec: CheckSpec): string | null {
  const { coverage } = spec;
  if (
    coverage === undefined ||
    ((coverage.extensions ?? []).length === 0 && (coverage.filenames ?? []).length === 0)
  ) {
    return "scope=project 必须声明非空 coverage（extensions 或 filenames）";
  }
  const extensions = coverage.extensions ?? [];
  if (
    extensions.some(
      (extension) =>
        typeof extension !== "string" ||
        !extension.startsWith(".") ||
        extension.includes("/") ||
        extension.includes("\0"),
    )
  ) {
    return "coverage.extensions 必须是以 . 开头且不含 / 的后缀";
  }
  const filenames = coverage.filenames ?? [];
  if (
    filenames.some(
      (filename) => typeof filename !== "string" || filename.length === 0 || filename.includes("/"),
    )
  ) {
    return "coverage.filenames 必须是非空 basename";
  }
  if ((coverage.exclude ?? []).some((prefix) => prefix.length === 0 || prefix.includes("\0"))) {
    return "coverage.exclude 不能含空前缀或 NUL";
  }
  return null;
}

/** 诊断口径、超时与认领面的形状。 */
function selectorProblem(spec: CheckSpec): string | null {
  if (spec.errorPattern !== undefined && !compiles(spec.errorPattern, "gu")) {
    return "errorPattern 不是合法正则";
  }
  if (
    spec.timeoutMs !== undefined &&
    (!Number.isSafeInteger(spec.timeoutMs) || spec.timeoutMs <= 0)
  ) {
    return "timeoutMs 必须是正安全整数";
  }
  const extensions = spec.extensions ?? [];
  if (extensions.some((extension) => !extension.startsWith(".") || extension.includes("/"))) {
    return "extensions 必须是以 . 开头且不含 / 的后缀";
  }
  const filenames = spec.filenames ?? [];
  if (filenames.some((filename) => filename.length === 0 || filename.includes("/"))) {
    return "filenames 必须是非空 basename";
  }
  const exclude = spec.exclude ?? [];
  if (exclude.some((prefix) => prefix.length === 0 || prefix.includes("\0"))) {
    return "exclude 不能含空前缀或 NUL";
  }
  if (spec.scope === "files" && extensions.length === 0 && filenames.length === 0) {
    return "scope=files 必须声明 extensions 或 filenames";
  }
  if (spec.scope === "project") {
    return coverageProblem(spec);
  }
  return null;
}

/** 一条声明的运行期校验；返回 null 表示可以进入探针/真实扫描。 */
export function specProblem(spec: CheckSpec): string | null {
  return basicsProblem(spec) ?? scopeProblem(spec) ?? scannedProblem(spec) ?? selectorProblem(spec);
}

/** 探针结构的校验：探针必须有样本，且参数是字符串数组。 */
function probeProblem(spec: CheckSpec): string | null {
  const cases: readonly [string, ProbeCase][] = [
    ["bad", spec.probe.bad],
    ["good", spec.probe.good],
  ];
  for (const [label, probe] of cases) {
    if (Object.keys(probe.files).length === 0) {
      return `probe.${label}.files 不能为空`;
    }
    if (
      !Array.isArray(probe.args) ||
      probe.args.some((arg) => typeof arg !== "string" || arg.includes("\0"))
    ) {
      return `probe.${label}.args 必须是字符串数组`;
    }
  }
  return null;
}

/** 一次运行前的声明校验：跨门唯一名、单条字段与探针结构。 */
// oxlint-disable-next-line sonarjs/cognitive-complexity -- 声明树逐层校验：跨门唯一名、三类夹具与探针字段共享同一份 problems
export function checkSpecProblems(config: GatesResolvedConfig): string[] {
  const specs = [...config.typecheckChecks, ...config.lintChecks, ...config.formatChecks];
  const problems: string[] = [];
  for (const [index, pattern] of config.docsInclude.entries()) {
    const problem = docsIncludeProblem(pattern);
    if (problem !== null) {
      problems.push(`docsInclude[${String(index)}]: ${problem}`);
    }
  }
  const fixtureLists: readonly (readonly [string, readonly string[] | undefined])[] = [
    ["fixtures", config.fixtures],
    ["colorFixtures", config.colorFixtures],
    ["runtimeDdlFixtures", config.runtimeDdlFixtures],
  ];
  for (const [label, list] of fixtureLists) {
    if (list !== undefined) {
      for (const [index, fixture] of list.entries()) {
        const problem = fixtureProblem(fixture);
        if (problem !== null) {
          problems.push(`${label}[${String(index)}]: ${problem}`);
        }
      }
    }
  }
  const names = new Set<string>();
  for (const spec of specs) {
    const invalid = specProblem(spec);
    if (invalid !== null) {
      problems.push(`${spec.name}: ${invalid}`);
    }
    const malformed = probeProblem(spec);
    if (malformed !== null) {
      problems.push(`${spec.name}: ${malformed}`);
    }
    if (spec.errorPattern === undefined) {
      problems.push(`${spec.name}: 必须声明 errorPattern`);
    }
    if (names.has(spec.name)) {
      problems.push(`${spec.name}: 检查器名在多个门里重复`);
    }
    names.add(spec.name);
  }
  const declaredByGate: Partial<Record<GateId, readonly CheckSpec[]>> = {
    typecheck: config.typecheckChecks,
    lint: config.lintChecks,
    format: config.formatChecks,
  };
  for (const id of config.notApplicable) {
    const declared = declaredByGate[id] ?? [];
    if (declared.length > 0) {
      problems.push(
        `${id}: 已声明 ${String(declared.length)} 个检查器，不能列入 notApplicable；没有适用文件时门会自动判 not-applicable`,
      );
    }
  }
  return problems;
}

/** 本次通过所需的证据种类；缺省按作用域推导。 */
function evidenceOf(spec: CheckSpec): "files" | "count" {
  return spec.evidence ?? (spec.scope === "files" ? "files" : "count");
}

/** 跑一次探针样本：写文件、跑命令、收结果；任何准备/清理失败都折成回执错误，不穿出门禁。 */
async function runProbe(
  ctx: GateContext,
  spec: CheckSpec,
  probe: ProbeCase,
): Promise<ProbeVerdict> {
  let dir: string | undefined;
  let result: Awaited<ReturnType<GateContext["run"]>> | undefined;
  let failure: string | null = null;
  try {
    dir = await mkdtemp(path.join(tmpdir(), "dsh-gates-probe-"));
    // 顺序写入而不是 Promise.all：首个写入失败时不会留下尚未结束的写入与 finally 的删除竞态。
    for (const [relativePath, sample] of Object.entries(probe.files)) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- 串行写入才能在首个失败时立即停止，避免 finally 与未完成写入竞态
      await writeRepoFile(dir, relativePath, sample);
    }
    result = await ctx.run(commandPath(ctx, spec.command), expandArgs(probe.args, dir), {
      cwd: ctx.repoRoot,
      timeoutMs: spec.timeoutMs ?? DEFAULT_TIMEOUT_MS,
      ...(spec.shell === undefined ? {} : { shell: spec.shell }),
    });
  } catch (error) {
    failure = error instanceof Error ? error.message : String(error);
  } finally {
    if (dir !== undefined) {
      try {
        await rm(dir, { recursive: true, force: true });
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        failure =
          failure === null ? `清理临时目录失败：${detail}` : `${failure}；清理失败：${detail}`;
      }
    }
  }
  if (result === undefined) {
    return { code: null, error: failure ?? "探针没有产生回执", output: "" };
  }
  return {
    code: result.code,
    error: failure ?? result.error,
    output: `${result.stdout}\n${result.stderr}`.trim(),
  };
}

/** 干净样本的扫描数证据：文件级必须逐个对上，项目级至少证明读到了文件。 */
function probeEvidenceProblem(spec: CheckSpec, output: string): string | null {
  const scanned = scannedOf(spec, output);
  const expected = Object.keys(spec.probe.good.files).length;
  const processed = spec.scope === "files" ? scanned === expected : scanned !== null && scanned > 0;
  if (processed) {
    return null;
  }
  return `干净样本没有证明它被处理（扫描数 ${String(scanned)}，样本 ${String(expected)} 个）`;
}

/**
 * 一对探针的判定：违规样本必须产生可识别诊断，干净样本必须被判绿且没有诊断。
 * @param ctx - 门禁上下文
 * @param spec - 待验证的检查器
 * @returns 失败原因；`null` 表示探针通过
 */
export async function probeSpec(ctx: GateContext, spec: CheckSpec): Promise<string | null> {
  const invalid = specProblem(spec);
  if (invalid !== null) {
    return `配置无效：${invalid}`;
  }
  const malformed = probeProblem(spec);
  if (malformed !== null) {
    return `配置无效：${malformed}`;
  }
  if (spec.errorPattern === undefined) {
    return "配置无效：必须声明 errorPattern，否则无法验证违规样本的诊断";
  }
  const bad = await runProbe(ctx, spec, spec.probe.bad);
  if (bad.error !== null) {
    return `违规样本没跑起来：${bad.error}`;
  }
  if (bad.code === 0) {
    return "违规样本被判绿：这个检查器没有在检查（空扫描假绿）";
  }
  const badIssues = issuesOf(spec, bad.output);
  if (badIssues.length === 0) {
    return "违规样本退出非零但没有产生可识别诊断：无法证明它识别出了预期违规";
  }
  const sampleNames = Object.keys(spec.probe.bad.files).map((file) => path.posix.basename(file));
  if (!badIssues.some((issue) => sampleNames.some((name) => issue.file.endsWith(name)))) {
    return "违规样本的诊断没有指向样本文件：无法证明它检查的是样本";
  }
  const good = await runProbe(ctx, spec, spec.probe.good);
  if (good.error !== null) {
    return `干净样本没跑起来：${good.error}`;
  }
  if (good.code !== 0) {
    return `干净样本被判红（exit ${String(good.code)}）：${good.output.slice(-200)}`;
  }
  if (issuesOf(spec, good.output).length > 0) {
    return "干净样本产生了诊断：检查器把干净样本误判为违规";
  }
  return probeEvidenceProblem(spec, good.output);
}

/** 扫描数证据：必须读到、必须是非负安全整数、必须与喂入面一致。 */
function scanEvidenceProblem(
  ctx: GateContext,
  spec: CheckSpec,
  output: string,
  files: readonly string[],
): string | null {
  const evidence = evidenceOf(spec);
  if (spec.scanned === undefined) {
    return `scan:${spec.name}: evidence=${evidence} 但未声明扫描数`;
  }
  const scanned = scannedOf(spec, output);
  if (scanned === null) {
    return `scan:${spec.name}: 回执里读不到扫描数`;
  }
  if (!Number.isSafeInteger(scanned) || scanned < 0) {
    return `scan:${spec.name}: 扫描数不是非负安全整数（${String(scanned)}）`;
  }
  if (spec.scope === "files" && scanned !== files.length) {
    return `scan:${spec.name}: 工具只扫了 ${String(scanned)} 个文件，引擎喂了 ${String(files.length)} 个`;
  }
  if (spec.scope === "project" && scanned === 0 && coverageFiles(spec, ctx.files).length > 0) {
    return `scan:${spec.name}: 声明覆盖了文件但工具报告扫描 0 个`;
  }
  return null;
}

/** 跑一条检查器的真实扫描面。 */
export async function scanSpec(ctx: GateContext, spec: CheckSpec): Promise<SpecScan> {
  const files =
    spec.scope === "files" ? selectFiles(spec, ctx.files) : coverageFiles(spec, ctx.files);
  if (spec.scope === "files" && files.length === 0) {
    return { files, issues: [], problem: null };
  }
  const invalid = specProblem(spec);
  if (invalid !== null) {
    return { files, issues: [], problem: `config:${spec.name}: ${invalid}` };
  }
  const args = spec.scope === "files" ? [...spec.args, ...files] : [...spec.args];
  const argvBytes = [commandPath(ctx, spec.command), ...args].reduce(
    (sum, value) => sum + Buffer.byteLength(value, "utf8") + 1,
    0,
  );
  const argvLimit = process.platform === "win32" ? 30_000 : 2 * 1024 * 1024;
  if (argvBytes > argvLimit) {
    return {
      files,
      issues: [],
      problem: `argv:${spec.name}: 参数总长 ${String(argvBytes)} 字节超过 ${String(argvLimit)} 字节上限，未启动命令`,
    };
  }
  let result: Awaited<ReturnType<GateContext["run"]>>;
  try {
    result = await ctx.run(commandPath(ctx, spec.command), args, {
      cwd: ctx.repoRoot,
      timeoutMs: spec.timeoutMs ?? DEFAULT_TIMEOUT_MS,
      ...(spec.shell === undefined ? {} : { shell: spec.shell }),
    });
  } catch (error) {
    return {
      files,
      issues: [],
      problem: `spawn:${spec.name}: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
  const output = `${result.stdout}\n${result.stderr}`.trim();
  if (result.error !== null) {
    return { files, issues: [], problem: `spawn:${spec.name}: ${result.error}` };
  }
  const issues = issuesOf(spec, output);
  if (result.code !== 0 && issues.length === 0) {
    return {
      files,
      issues: [],
      problem: `exit:${spec.name}: 退出 ${String(result.code)} 且没有可解析的诊断：${output.slice(-300)}`,
    };
  }
  if (result.truncated === true) {
    return {
      files,
      issues,
      problem: `truncated:${spec.name}: 输出超过上限，无法确认扫描完整：${output.slice(-300)}`,
    };
  }
  return { files, issues, problem: scanEvidenceProblem(ctx, spec, output, files) };
}

/** 一组检查器的门禁参数。 */
export interface CheckGateOptions {
  readonly id: GateId;
  readonly title: string;
  readonly specs: readonly CheckSpec[];
  /** 没有声明任何检查器时的原因（报告里的「不适用」文案）。 */
  readonly emptyReason: string;
  /** 门内附加的 issue（如未认领文件），在结论之后统一合并。 */
  readonly extra?: readonly GateIssue[];
}

/** 把一条检查器的扫描结果折进记账面。 */
function record(spec: CheckSpec, scan: SpecScan, sink: Sink): void {
  if (scan.problem !== null) {
    sink.problems.push(scan.problem);
  }
  for (const file of scan.files) {
    sink.files.add(file);
  }
  sink.operators.push(spec.name);
  // 逐条追加，避免 `push(...issues)` 在诊断很多时触发 JS 实参数量上限。
  for (const issue of scan.issues) {
    sink.issues.push(issue);
  }
  const scope = spec.scope === "files" ? `${String(scan.files.length)} 个文件` : "整仓";
  sink.notes.push(
    scan.problem === null
      ? `${spec.name}: ${scope}，${String(scan.issues.length)} 条`
      : `${spec.name}: ${scope}，扫描失败（${scan.problem}）`,
  );
}

/** 没有声明任何检查器时的结果：未认领清单非空时照常判红；读不到/结构性问题判无证据。 */
function emptyResult(options: CheckGateOptions): GateResult {
  const unclaimed = options.extra ?? [];
  const noEvidence = unclaimed.some((issue) => isStructuralIssue(issue));
  return {
    id: options.id,
    title: options.title,
    blocking: true,
    issues: unclaimed,
    notes: [options.emptyReason],
    ...(unclaimed.length === 0
      ? { status: NOT_APPLICABLE, skipped: options.emptyReason }
      : { status: noEvidence ? NO_EVIDENCE : "fail" }),
    facts: { checks: 0, issues: unclaimed.length },
  };
}

/** 一个候选都没有：探针也不用跑——没有扫描对象时判「不适用」，不是「通过」。 */
function noScopeResult(options: CheckGateOptions): GateResult {
  const reason = "认领面里一个文件都没有：本次没有扫描对象";
  return {
    id: options.id,
    title: options.title,
    blocking: true,
    issues: [],
    notes: [reason],
    status: NOT_APPLICABLE,
    skipped: reason,
    facts: { checks: options.specs.length, operators: "", files: 0, issues: 0 },
  };
}

/** 逐个检查器跑探针与真实扫描面，把结果折进记账面。 */
// oxlint-disable-next-line sonarjs/cognitive-complexity -- 逐检查器分支就是这个函数的主状态机
async function collect(ctx: GateContext, specs: readonly CheckSpec[]): Promise<Sink> {
  const sink: Sink = {
    issues: [],
    notes: [],
    problems: [],
    files: new Set<string>(),
    operators: [],
  };
  for (const spec of specs) {
    const invalid = specProblem(spec);
    if (invalid !== null) {
      sink.problems.push(`config:${spec.name}: ${invalid}`);
      sink.notes.push(`${spec.name}: 声明无效，未执行`);
    } else if (spec.scope === "files" && selectFiles(spec, ctx.files).length === 0) {
      // 零候选的文件级检查器不跑探针：它本次没有适用对象，不能用一个无关的坏样本
      // 把整门从 fail 改成 no-evidence。
      sink.notes.push(`${spec.name}: 0 个候选文件，未执行`);
    } else {
      try {
        // oxlint-disable-next-line eslint/no-await-in-loop -- 逐个检查器串行：探针与扫描共用临时目录与端口，并发会互相污染
        const probe = await probeSpec(ctx, spec);
        if (probe === null) {
          // oxlint-disable-next-line eslint/no-await-in-loop -- 同上，notes 顺序须与声明顺序一致
          const scan = await scanSpec(ctx, spec);
          record(spec, scan, sink);
        } else {
          sink.problems.push(`probe:${spec.name}: ${probe}`);
          sink.notes.push(`${spec.name}: 探针失败，本次结果不可信`);
        }
      } catch (error) {
        // 单条检查器的可恢复故障只记在该检查器名下，不中断整组。
        sink.problems.push(
          `engine:${spec.name}: ${error instanceof Error ? error.message : String(error)}`,
        );
        sink.notes.push(`${spec.name}: 执行异常，本次结果不可信`);
      }
    }
  }
  return sink;
}

/** 把记账面折成门结果：问题优先（无证据），其次按有无 issue 分通过/失败。 */
function verdict(options: CheckGateOptions, sink: Sink): GateResult {
  const issues = [...sink.issues, ...(options.extra ?? [])];
  const fileCount = sink.files.size;
  const facts: GateFacts = {
    checks: options.specs.length,
    operators: sink.operators.join(","),
    files: fileCount,
    issues: issues.length,
    ...(sink.problems.length === 0 ? {} : { problems: sink.problems.join(" | ") }),
  };
  const fileScoped = options.specs.every((spec) => spec.scope === "files");
  if (fileCount === 0 && sink.problems.length === 0 && fileScoped) {
    const reason = "认领面里一个文件都没有：本次没有扫描对象";
    return {
      id: options.id,
      title: options.title,
      blocking: true,
      issues,
      notes: [...sink.notes, reason],
      /* v8 ignore next -- 零文件且无额外 issue 的路径由 noScopeResult 提前返回 */
      ...(issues.length === 0
        ? { status: NOT_APPLICABLE, skipped: reason }
        : { status: issues.some((issue) => isStructuralIssue(issue)) ? NO_EVIDENCE : "fail" }),
      facts,
    };
  }
  if (sink.problems.length > 0 || issues.some((issue) => isStructuralIssue(issue))) {
    return {
      id: options.id,
      title: options.title,
      blocking: true,
      issues,
      notes: sink.notes,
      status: NO_EVIDENCE,
      facts,
    };
  }
  return {
    id: options.id,
    title: options.title,
    blocking: true,
    issues,
    notes: sink.notes,
    status: issues.length === 0 ? "pass" : "fail",
    facts,
  };
}

/**
 * 跑一组外部检查器。
 * @param ctx - 门禁上下文
 * @param options - 门标识、标题与检查器表
 * @returns 门结果
 */
export async function runCheckGate(
  ctx: GateContext,
  options: CheckGateOptions,
): Promise<GateResult> {
  if (options.specs.length === 0) {
    return emptyResult(options);
  }
  const names = new Set<string>();
  for (const spec of options.specs) {
    if (names.has(spec.name)) {
      const issue: GateIssue = {
        id: `config:duplicate:${spec.name}`,
        file: spec.name,
        message: `检查器名重复：${spec.name}；issue id 会碰撞，本次不执行`,
      };
      return {
        id: options.id,
        title: options.title,
        blocking: true,
        issues: [...(options.extra ?? []), issue],
        notes: [`检查器名必须唯一：${spec.name} 出现了不止一次`],
        status: NO_EVIDENCE,
        facts: {
          checks: options.specs.length,
          operators: "",
          files: 0,
          issues: (options.extra ?? []).length + 1,
          problems: `config:duplicate:${spec.name}`,
        },
      };
    }
    names.add(spec.name);
  }
  const covered = options.specs.reduce((sum, spec) => sum + selectFiles(spec, ctx.files).length, 0);
  const allFileScoped = options.specs.every((spec) => spec.scope === "files");
  if (covered === 0 && allFileScoped && (options.extra ?? []).length === 0) {
    return noScopeResult(options);
  }
  const sink = await collect(ctx, options.specs);
  return verdict(options, sink);
}

/**
 * 漏网文件的判定：既没有被任何检查器认领、也不在白名单里的文件。
 * 白名单自身的措辞与摘要锁在 unchecked.ts（那里要读正文算 sha256，是异步的）。
 * @param ctx - 门禁上下文
 * @param specs - 本次三门口径里的全部检查器
 * @returns 漏网文件的 issue
 */
export function unclaimedIssues(ctx: GateContext, specs: readonly CheckSpec[]): GateIssue[] {
  const issues: GateIssue[] = [];
  const entries = ctx.config.unchecked;
  const orphans = ctx.files.filter(
    (file) =>
      !specs.some((spec) => claims(spec, file)) &&
      !entries.some((entry) => matchesUnchecked(entry.pattern, file)),
  );
  for (const file of orphans) {
    issues.push({
      id: `unchecked:${file}`,
      file,
      message: `${file} 没有被任何检查器认领，也不在 unchecked 白名单里`,
    });
  }
  return issues;
}
