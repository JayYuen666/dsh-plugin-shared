/* oxlint-disable sonarjs/no-duplicate-string -- 测试夹具重复的源码片段是协议字面量，抽常量反而看不清每个用例的差异 */
// test/gates.test.ts —— 门禁引擎（lib/gates/**）的行为测试。
//
// 每个门禁至少一组通过样本与一组该门独有的失败样本；断言里写死期望的条数、id 与文案，
// 不从实现的门表或正则推导，这样实现与用例一起写错时才可能一起绿。
// 类型检查/测试登记/全量测试/锁文件 的子进程用 mkdtemp 假仓 + 假可执行文件跑真 spawn：spawn 失败、exit 非 0、
// 错误行解析等失败分支都必须可达，不靠注入替身假装跑过。
import { describe, it, onTestFinished } from "vitest";
import assert from "node:assert/strict";
import { chmod, mkdir, mkdtemp, readFile, rm, utimes } from "node:fs/promises";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import path from "node:path";
import { parseAst as rolldownParseAst } from "rolldown/parseAst";

import { walkAst } from "../lib/ast-walk.ts";
import { resolveConfig } from "../lib/gates/config.ts";
import { runCommand } from "../lib/gates/exec.ts";
import {
  listRepoFiles,
  mtimeOf,
  readRepoFile,
  resolveRepoPath,
  toRepoPath,
  writeRepoFile,
} from "../lib/gates/files.ts";
import {
  arrayOf,
  exportedNames,
  lineAt,
  lineOfNode,
  moduleRefs,
  nodeAt,
  parseProgram,
  textOf,
  typeOf,
} from "../lib/gates/ast-utils.ts";
import {
  escapeRegExp,
  hasReason,
  lineAtIndex,
  lineNumbered,
  linesOf,
  stripComments,
} from "../lib/gates/text.ts";
import { baselineCount, entryFromIssues, planUpdate, saveBaseline } from "../lib/gates/baseline.ts";
import {
  ALL_GATES,
  CLOSE_GATES,
  POST_GATES,
  PRE_GATES,
  REPORT_GATES,
  failedOf,
  gatesForMode,
  normalizeResult,
} from "../lib/gates/runner.ts";
import { isStructuralIssue } from "../lib/gates/hard-issues.ts";
import { runTypecheck } from "../lib/gates/typecheck.ts";
import { runLint } from "../lib/gates/lint.ts";
import { runFormat } from "../lib/gates/format.ts";
import {
  claims,
  commandPath,
  expandArgs,
  issuesOf,
  matchesUnchecked,
  scanSpec,
  scannedOf,
  selectFiles,
  unclaimedIssues,
} from "../lib/gates/checks.ts";
import { digestOf, planDigestUpdate, scanUnchecked } from "../lib/gates/unchecked.ts";
import { runTestRegistration } from "../lib/gates/test-registration.ts";
import { runDepCycles } from "../lib/gates/dep-cycles.ts";
import { runSecrets } from "../lib/gates/secrets.ts";
import { runOrphans } from "../lib/gates/orphans.ts";
import { collectColors, runColors, scanColors } from "../lib/gates/colors.ts";
import { runBackgrounds } from "../lib/gates/backgrounds.ts";
import {
  contextOf as colorContextOf,
  isBackgroundClass,
  isBackgroundProperty,
  isInsideUrl,
  isInsideUrlAt,
  isTokenFallback,
  isTokenFallbackAt,
  normalizeProperty,
  windowContextOf,
} from "../lib/gates/color-context.ts";
import { runDocs, slugify } from "../lib/gates/docs.ts";
import { runTests } from "../lib/gates/tests.ts";
import { runSilentSkip } from "../lib/gates/silent-skip.ts";
import {
  analyzeCatch,
  analyzeTry,
  calleeName,
  ioModule,
  isLogCall,
  moduleBindings,
  ownerName,
} from "../lib/gates/catch-analysis.ts";
import { runSilentCatch } from "../lib/gates/silent-catch.ts";
import { runLockfile } from "../lib/gates/lockfile.ts";
import { runCoverage } from "../lib/gates/coverage.ts";
import { writeCoverageMarker } from "./coverage-fixture.ts";
import { runRelativeEscapes } from "../lib/gates/relative-escapes.ts";
import { runRuntimeDdl } from "../lib/gates/runtime-ddl.ts";
import { runIoCatch } from "../lib/gates/io-catch.ts";
import { runTypeEscapes } from "../lib/gates/type-escapes.ts";
import { createWaiverLedger } from "../lib/gates/exempt.ts";
import {
  assemblyHash,
  assemblyProblemLines,
  runAssemblySmoke,
} from "../lib/gates/assembly-smoke.ts";
import type { AstNode } from "../lib/gates/ast-utils.ts";
import type {
  BaselineFile,
  CheckSpec,
  CycleAllowance,
  UncheckedEntry,
  GateContext,
  GateId,
  GateResult,
  GatesUserConfig,
  ParseAst,
  ParseLang,
} from "../lib/gates/types.ts";

/** 运行时拼出夹具文本：门禁扫描的是源码字面量，夹具不应把自己算成缺陷。 */
const sql = (...parts: readonly string[]): string => parts.join(" ");
const concat = (...parts: readonly string[]): string => parts.join("");
const dotted = (...parts: readonly string[]): string => parts.join(".");
const snake = (...parts: readonly string[]): string => parts.join("_");

const PKG = "package.json";
const NO_EVIDENCE = "no-evidence";
const MISSING_TEST = "test/x.test.ts";
const INCOMPLETE_PID = "incomplete:pid";
const UNREADABLE_HOST = "assembly-unreadable:host.ts";
const PATCH_FILE = "cordis.patch.yml";
const TEST_FILE = "test/a.test.ts";
const VITEST_RUN = "vitest run";
const BASELINE_PATH = ".gates/baseline.json";
const TSC_BIN = "node_modules/.bin/tsc";
const EMPTY_CATCH = "try { f(); } catch {}";
const OXLINT_BIN = "node_modules/.bin/oxlint";
const A_TO_E = "const a = 1;\nconst b = 2;\nconst c = 3;\nconst d = 4;\nconst e = 5;\n";
const DIR_A = "{dir}/a.ts";
const READ_FAILED = "read failed";
const BROKEN_FILE = "lib/broken.ts";
const MIGRATE_TS = "scripts/migrate.ts";
const MIGRATE_MJS = "scripts/migrate.mjs";
const DOC_PROJECTION = "生成物由根投影逐字节比对";
const DOC_SYNC = "根 sync --check";
const IO_CATCH_SAMPLE = 'try { await readFile("x"); } catch (error) { console.error(error); }\n';
const OK_IT = 'it("ok", () => {});\n';
const FS_IMPORT = 'import fs from "node:fs/promises";';
const IO_CAUGHT = 'try { await fs.readFile("x"); } catch (error) { caught = error; }';
const LET_CAUGHT = "let caught;";
const CAUGHT_ASSIGN = "  caught = error;";
const CAUGHT_ASSERT = "expect(caught).toBeTruthy();";

const parseAst: ParseAst = (code: string, options: { readonly lang: ParseLang }) =>
  rolldownParseAst(code, { lang: options.lang });

const vitestMissingRun: GateContext["run"] = async () => ({
  code: null,
  stdout: "",
  stderr: "",
  error: "spawn vitest ENOENT",
});

const pnpmMissingRun: GateContext["run"] = async () => ({
  code: null,
  stdout: "",
  stderr: "",
  error: "spawn pnpm ENOENT",
});

const PROBE_FS = 'const fs = require("node:fs");';
const PROBE_ARGS = "const args = process.argv.slice(2);";
const PROBE_IF = 'if (args.includes("--probe")) {';
const PROBE_SAMPLE = '  const sample = args.find((arg) => arg.endsWith("a.ts"));';
const PROBE_TEXT = '  const text = fs.readFileSync(sample, "utf8");';
const PROBE_FAIL = "process.exit(1);";
const PROBE_CLEAN = 'console.log("clean");';
const PROBE_OK = "process.exit(0);";
const OXFMT_BIN = "node_modules/.bin/oxfmt";
const EXPORT_A = "export const a = 1;\n";
const EXPORT_B = "export const b = 1;\n";
const TYPE_ESCAPE_PREFIX = "type-escape:";
const NESTED_FILE = "nested/deep/file.txt";
const GATE_TYPE_ESCAPES = "type-escapes";
const NOT_APPLICABLE = "not-applicable";
const PYPROJECT = "pyproject.toml";
const NOTE_COLLECTED = "test: 收集到 1 条";
const IMPORT_B = 'import "./b.ts";\n';
const NOTE_SCAN = "扫描 4 个文件（跟踪面 + 未忽略的未跟踪面）；运行期 .env* 以同一份清单为准";
const PASSWORD_SAMPLE = ['password = "', "abcdefghijkl", '";'].join("");
const IMPORT_LIB_A = 'import "./lib/a.ts";\n';
const NOTE_REACH = "从 1 个入口到达 2 个文件";
const A_TS = "const a = 1;\n";
const ESCAPE_ID = "escape:a.ts:1";
const IMPORT_OUTSIDE = 'import "../outside";\n';
const DDL_ID = "ddl:a.ts:1";
const DDL_SAMPLE = `${sql("CREATE", "TABLE t (id INT);")}\n`;
const TYPE_ESCAPE_SAMPLE = "const a = value as any;";

const gateResult = (patch: Partial<GateResult>): GateResult => ({
  id: "typecheck",
  title: "t",
  blocking: true,
  issues: [{ id: "plain", file: "f", message: "m" }],
  notes: [],
  ...patch,
});

/** 一个 tsc 形状的检查器声明：探针与正式面都跑同一个假命令，靠 --probe 参数区分。 */
function tscSpec(overrides: Partial<CheckSpec> = {}): CheckSpec {
  return {
    name: "tsc",
    command: TSC_BIN,
    args: ["--noEmit"],
    scope: "files",
    extensions: [".ts"],
    errorPattern: String.raw`(?<file>[^\s:]+)\((?<line>\d+),\d+\): error TS\d+`,
    scanned: String.raw`on (?<count>\d+) files?`,
    probe: {
      bad: { files: { "a.ts": 'const x: number = "s";\n' }, args: ["--probe", DIR_A] },
      good: { files: { "a.ts": "export const x = 1;\n" }, args: ["--probe", DIR_A] },
    },
    ...overrides,
  };
}

/** 假 tsc：--probe 时看样本内容判定，正式面按 extra 输出。 */
function tscBody(extra: readonly string[]): string {
  return [
    PROBE_FS,
    PROBE_ARGS,
    PROBE_IF,
    PROBE_SAMPLE,
    PROBE_TEXT,
    String.raw`  if (text.includes(": number = \"s\"")) {`,
    '    console.log("a.ts(1,7): error TS2322: Type string is not assignable to type number.");',
    '    console.log("on 1 files");',
    PROBE_FAIL,
    "  }",
    '  console.log("on 1 files");',
    PROBE_CLEAN,
    PROBE_OK,
    "}",
    'console.log("on 1 files");',
    ...extra,
    'console.log("on 1 files");',
  ].join("\n");
}

/** 一个假 lint 检查器：认领 .ts，探针靠样本内容判定。 */
function lintSpec(overrides: Partial<CheckSpec> = {}): CheckSpec {
  return {
    name: "oxlint",
    command: OXLINT_BIN,
    args: ["--deny-warnings"],
    scope: "files",
    extensions: [".ts"],
    errorPattern: String.raw`(?<file>[^\s:]+):(?<line>\d+):\d+: .*\[(?:Error|Warning)/.+\]$`,
    scanned: String.raw`on (?<count>\d+) files?`,
    probe: {
      bad: { files: { "a.ts": "const unused = 1;\n" }, args: ["--probe", DIR_A] },
      good: { files: { "a.ts": "export const used = 1;\n" }, args: ["--probe", DIR_A] },
    },
    ...overrides,
  };
}

/** 假 oxlint：--probe 看样本内容，正式面按 extra 输出。 */
function lintBody(extra: readonly string[]): string {
  return [
    PROBE_FS,
    PROBE_ARGS,
    PROBE_IF,
    PROBE_SAMPLE,
    PROBE_TEXT,
    '  if (text.includes("unused")) {',
    "    console.log(sample + \":1:7: 'x' is assigned a value but never used [Warning/no-unused-vars]\");",
    '    console.log("on 1 files");',
    PROBE_FAIL,
    "  }",
    '  console.log("on 1 files");',
    PROBE_OK,
    "}",
    'console.log("on 1 files");',
    ...extra,
    'console.log("on 1 files");',
  ].join("\n");
}

function formatSpec(overrides: Partial<CheckSpec> = {}): CheckSpec {
  return {
    name: "oxfmt",
    command: OXFMT_BIN,
    args: ["--check"],
    scope: "files",
    extensions: [".ts"],
    errorPattern: String.raw`^unformatted: File would be reformatted --> (?<file>[^:]+):(?<line>\d+)`,
    scanned: String.raw`on (?<count>\d+) files?`,
    probe: {
      bad: { files: { "a.ts": "export const a=1\n" }, args: ["--probe", DIR_A] },
      good: { files: { "a.ts": EXPORT_A }, args: ["--probe", DIR_A] },
    },
    ...overrides,
  };
}

function formatBody(extra: readonly string[]): string {
  return [
    PROBE_FS,
    PROBE_ARGS,
    PROBE_IF,
    PROBE_SAMPLE,
    PROBE_TEXT,
    '  if (!text.includes(" = ")) {',
    '    console.log("unformatted: File would be reformatted --> a.ts:1:1");',
    '    console.log("on 1 files");',
    PROBE_FAIL,
    "  }",
    '  console.log("on 1 files");',
    PROBE_OK,
    "}",
    'console.log("on 1 files");',
    ...extra,
    'console.log("on 1 files");',
  ].join("\n");
}

/** 写一个假的 vitest 入口（由 process.execPath 执行）。 */
async function fakeVitest(root: string, body: string): Promise<void> {
  await writeRepoFile(root, "node_modules/vitest/vitest.mjs", `${body}\n`);
}

/** 打印一条相对路径的 list 行。 */
function listLine(relative: string): string {
  return `console.log("./${relative} > suite > case");`;
}

/** 解析成功时取 AST；失败直接抛，避免把失败读成空记录。 */
function parsedAst(code: string): AstNode {
  const parsed = parseProgram(parseAst, code, "ts");
  if (!parsed.ok) {
    throw new Error(parsed.error);
  }
  assert.equal(typeOf(parsed.ast), "Program");
  return parsed.ast;
}

/** 在源码里找遍指定类型的节点。 */
function nodesByType(code: string, type: string): AstNode[] {
  const found: AstNode[] = [];
  walkAst(parsedAst(code), (node: AstNode) => {
    if (typeOf(node) === type) {
      found.push(node);
    }
    return false;
  });
  return found;
}

const hash = (text: string): string => createHash("sha256").update(text).digest("hex").slice(0, 16);

/** 一项计数折成 summary 里的指标对象：pct 照 istanbul 的算法写全，判据不读它。 */
const summaryMetric = ([covered, total]: readonly [number, number]): Record<string, number> => ({
  total,
  covered,
  skipped: 0,
  // 分母 0 时 istanbul 给 100，这正是判据不读 pct 的理由：夹具照样照抄，看读的人是否被它骗。
  pct: total === 0 ? 100 : (covered / total) * 100,
});

/** 四项同值的文件条目：用于非法计数/求和夹具，逐指标分别改值时再手写 JSON。 */
function metric4(covered: number, total: number): object {
  const metric = summaryMetric([covered, total]);
  return { lines: metric, statements: metric, functions: metric, branches: metric };
}

/** 把四项计数拼成 coverage-summary.json 的判定面（`[covered, total]`）。 */
function summaryOf(
  lines: readonly [number, number],
  statements: readonly [number, number],
  functions: readonly [number, number],
  branches: readonly [number, number],
): string {
  const metrics = {
    lines: summaryMetric(lines),
    statements: summaryMetric(statements),
    functions: summaryMetric(functions),
    branches: summaryMetric(branches),
  };
  // 覆盖率摘要按文件提供条目；覆盖率测试的目标源码统一为 a.ts。
  return JSON.stringify({ total: metrics, "a.ts": metrics });
}

/** 四项都满时的读数行：多个用例共用同一份期望文本。 */
const FULL_READING = "四项读数：行 5/5、语句 5/5、函数 2/2、分支 4/4";

/** 四项都满时的结论行：与读数行成对出现，同样由多个用例共用。 */
const FULL_NOTICE = "四项覆盖率均完整：100%";

/** rolldown 的 parseAst 适配到引擎的窄接口。 */

const EMPTY_BASELINE: BaselineFile = { version: 1, gates: {} };
/** 词法用例共用的取值投影：只取 value，避免每个用例重复 map。 */
const colorValues = (source: string, allowBareNamed = true): string[] =>
  scanColors(source, undefined, { allowBareNamed }).map((match) => match.value);

/** 反复出现的标记串与夹具正文：集中一处，改一处即可全仓跟随。 */

/** 建一个临时仓并写入初始文件（键是仓内相对路径）。 */
async function newRepo(files: Record<string, string> = {}): Promise<string> {
  const root = await mkdtemp(path.join(tmpdir(), "gates-"));
  onTestFinished(async () => {
    await rm(root, { recursive: true, force: true });
  });
  const entries = Object.entries(files);
  await Promise.all(
    entries.map(([relativePath, content]) => writeRepoFile(root, relativePath, content)),
  );
  // 写入顺序并发，但 mtime 必须按声明顺序单调递增：覆盖率等门禁靠「产物旧于源码」判 stale。
  const stamp = Date.now();
  await Promise.all(
    entries.map(([relativePath], index) =>
      utimes(path.join(root, relativePath), new Date(stamp + index), new Date(stamp + index)),
    ),
  );
  return root;
}

/** 组装一个门禁上下文；未给的 read/run 走真实文件与真实子进程。 */
interface ContextOptions {
  readonly files?: readonly string[];
  readonly entries?: readonly string[];
  readonly assemblyFiles?: readonly string[];
  readonly orphanRoots?: readonly string[];
  readonly docsInclude?: readonly string[];
  readonly migrationFiles?: readonly string[];
  readonly definitionFiles?: readonly string[];
  readonly testHelpers?: readonly string[];
  readonly notApplicable?: readonly GateId[];
  readonly typecheckChecks?: readonly CheckSpec[];
  readonly lintChecks?: readonly CheckSpec[];
  readonly formatChecks?: readonly CheckSpec[];
  readonly unchecked?: readonly UncheckedEntry[];
  readonly cycleAllowances?: readonly CycleAllowance[];
  readonly baseline?: BaselineFile;
  readonly read?: (relativePath: string) => Promise<string>;
  readonly run?: GateContext["run"];
  readonly parseAst?: GateContext["parseAst"];
}

async function contextOf(root: string, options: ContextOptions = {}): Promise<GateContext> {
  const user: GatesUserConfig = {
    repoRoot: root,
    parseAst,
    ...(options.entries === undefined ? {} : { entries: options.entries }),
    ...(options.assemblyFiles === undefined ? {} : { assemblyFiles: options.assemblyFiles }),
    ...(options.orphanRoots === undefined ? {} : { orphanRoots: options.orphanRoots }),
    ...(options.docsInclude === undefined
      ? { docsInclude: ["README.md", "docs"] }
      : { docsInclude: options.docsInclude }),
    ...(options.migrationFiles === undefined ? {} : { migrationFiles: options.migrationFiles }),
    ...(options.definitionFiles === undefined ? {} : { definitionFiles: options.definitionFiles }),
    ...(options.testHelpers === undefined ? {} : { testHelpers: options.testHelpers }),
    ...(options.notApplicable === undefined ? {} : { notApplicable: options.notApplicable }),
    ...(options.typecheckChecks === undefined ? {} : { typecheckChecks: options.typecheckChecks }),
    ...(options.lintChecks === undefined ? {} : { lintChecks: options.lintChecks }),
    ...(options.formatChecks === undefined ? {} : { formatChecks: options.formatChecks }),
    ...(options.unchecked === undefined ? {} : { unchecked: options.unchecked }),
    ...(options.cycleAllowances === undefined ? {} : { cycleAllowances: options.cycleAllowances }),
  };
  const config = resolveConfig(user);
  const files = options.files ?? (await listRepoFiles(root));
  const read = options.read ?? ((relativePath: string) => readRepoFile(root, relativePath));
  const run =
    options.run ??
    ((
      file: string,
      args: readonly string[],
      queued?: { readonly cwd?: string; readonly timeoutMs?: number },
    ) => runCommand(file, args, queued));
  return {
    repoRoot: root,
    files,
    config,
    parseAst: options.parseAst ?? parseAst,
    run,
    read,
    baseline: options.baseline ?? EMPTY_BASELINE,
    waivers: createWaiverLedger(),
  };
}

/** 一个会让指定文件读失败的 read：其余文件走真实读取。 */
const failingRead =
  (root: string, target: string) =>
  (relativePath: string): Promise<string> =>
    relativePath === target
      ? Promise.reject(new Error(READ_FAILED))
      : readRepoFile(root, relativePath);

/** 单文件装配上下文：装配用例只关心 host.ts，避免默认清单里的第二个文件干扰。 */
async function assemblyContext(root: string, options: ContextOptions = {}): Promise<GateContext> {
  return contextOf(root, { assemblyFiles: ["host.ts"], ...options });
}

/** 写一个可执行的假命令（node 脚本，POSIX 上带执行位；Windows 上补同名 .cmd 包装）。 */
async function fakeExecutable(root: string, relativePath: string, body: string): Promise<void> {
  await writeRepoFile(root, relativePath, `#!/usr/bin/env node\n${body}\n`);
  await chmod(path.join(root, relativePath), 0o755);
  if (process.platform === "win32") {
    // Windows 的 CreateProcess 只认 PATHEXT 里的后缀；没有 .cmd 包装时
    // `pnpm.cmd` / `oxfmt.cmd` 会落到 PATH 上的真实工具，测试断言因此失真。
    await writeRepoFile(
      root,
      `${relativePath}.cmd`,
      `@echo off\r\nnode "%~dp0${path.basename(relativePath)}" %*\r\n`,
    );
  }
}

/** 临时把 process.platform 改成目标平台，用于覆盖 win32 分支。 */
async function withPlatform<TResult>(
  platform: NodeJS.Platform,
  run: () => Promise<TResult>,
): Promise<TResult> {
  const original = process.platform;
  Object.defineProperty(process, "platform", { configurable: true, value: platform });
  try {
    return await run();
  } finally {
    Object.defineProperty(process, "platform", { configurable: true, value: original });
  }
}

/** 同步版本：临时把 process.platform 改成目标平台。 */
function withPlatformGuard<TResult>(platform: NodeJS.Platform, run: () => TResult): TResult {
  const original = process.platform;
  Object.defineProperty(process, "platform", { configurable: true, value: platform });
  try {
    return run();
  } finally {
    Object.defineProperty(process, "platform", { configurable: true, value: original });
  }
}

/** 临时把某个目录放到 PATH 最前面（全量测试/锁文件 按 PATH 找 pnpm）。 */
async function withPathPrefix<TResult>(
  directory: string,
  run: () => Promise<TResult>,
): Promise<TResult> {
  const original = process.env["PATH"];
  process.env["PATH"] = `${directory}${path.delimiter}${original ?? ""}`;
  try {
    return await run();
  } finally {
    if (original === undefined) {
      delete process.env["PATH"];
    } else {
      process.env["PATH"] = original;
    }
  }
}

/** 临时把 PATH 只留一个目录（验证 spawn 失败路径）。 */
async function withPathOnly<TResult>(
  directory: string,
  run: () => Promise<TResult>,
): Promise<TResult> {
  const original = process.env["PATH"];
  process.env["PATH"] = directory;
  try {
    return await run();
  } finally {
    if (original === undefined) {
      delete process.env["PATH"];
    } else {
      process.env["PATH"] = original;
    }
  }
}

describe("text 工具", () => {
  it("stripComments 抹掉两种注释并保留换行", () => {
    const removed = stripComments("a/*x*/b // tail\nc");
    assert.equal(removed.replaceAll(/\s+/gu, ""), "abc");
    assert.equal(linesOf(removed).length, 2);
  });

  it("lineAtIndex / linesOf / lineNumbered", () => {
    const code = "alpha\nbeta\ngamma";
    assert.equal(lineAtIndex(code, 0), 1);
    assert.equal(lineAtIndex(code, 6), 2);
    assert.equal(lineAtIndex(code, 1000), 3);
    assert.deepEqual(linesOf("a\n"), ["a", ""]);
    assert.equal(lineNumbered(code, 3), "gamma");
    assert.equal(lineNumbered(code, 99), "");
  });

  it("hasReason 要求标记后至少四个字符", () => {
    assert.equal(hasReason("const x = 1; // type-escape: AST 面太窄", TYPE_ESCAPE_PREFIX), true);
    assert.equal(hasReason("const x = 1; // type-escape:", TYPE_ESCAPE_PREFIX), false);
    assert.equal(hasReason("const x = 1; // type-escape: ab", TYPE_ESCAPE_PREFIX), false);
    assert.equal(hasReason("no marker here", TYPE_ESCAPE_PREFIX), false);
  });

  it("escapeRegExp 只做字面转义", () => {
    assert.equal(escapeRegExp("a.b*c"), String.raw`a\.b\*c`);
    assert.equal(escapeRegExp("plain"), "plain");
  });
});

describe("ast-utils", () => {
  it("parseProgram 把抛错与非 Program 返回折成失败结果", () => {
    const parsed = parseProgram(parseAst, "export const value = 1;", "ts");
    if (!parsed.ok) {
      throw new Error(parsed.error);
    }
    assert.equal(typeOf(parsed.ast), "Program");
    const notProgram = "解析器返回的不是 Program（type/body 不符合 AST 契约）";
    assert.deepEqual(
      parseProgram(() => 7, "x", "ts"),
      { ok: false, error: notProgram },
    );
    assert.deepEqual(
      parseProgram(() => ({ type: "NotProgram", body: [] }), "x", "ts"),
      {
        ok: false,
        error: notProgram,
      },
    );
    assert.deepEqual(
      parseProgram(() => ({ type: "Program" }), "x", "ts"),
      {
        ok: false,
        error: notProgram,
      },
    );
    const thrown = parseProgram(
      () => {
        throw new Error("boom");
      },
      "x",
      "ts",
    );
    assert.deepEqual(thrown, { ok: false, error: "boom" });
  });

  it("typeOf / nodeAt / arrayOf / textOf 的窄化", () => {
    assert.equal(typeOf({ type: 42 }), "");
    assert.equal(nodeAt({ member: 1 }, "member"), null);
    assert.deepEqual(nodeAt({ member: { type: "X" } }, "member"), { type: "X" });
    assert.deepEqual(arrayOf({ list: 1 }, "list"), []);
    assert.deepEqual(arrayOf({ list: [1] }, "list"), [1]);
    assert.equal(textOf({ name: 1 }, "name"), undefined);
    assert.equal(textOf({ name: "n" }, "name"), "n");
  });

  it("lineAt / lineOfNode 对越界与缺失位置返回 undefined", () => {
    assert.equal(lineAt("a\nb\nc", 2), 2);
    assert.equal(lineAt("a\nb\nc", 99), undefined);
    assert.equal(lineOfNode("a\nb\nc", { start: 4 }), 3);
    assert.equal(lineOfNode("a\nb\nc", {}), undefined);
  });

  it("moduleRefs 收集 import / export from / export *", () => {
    const code = [
      'import fallback from "./a.ts";',
      'import * as ns from "./b.ts";',
      'import { one as two, "three" as four } from "./c.ts";',
      'import "./side.ts";',
      'export * from "./d.ts";',
      'export { five } from "./e.ts";',
    ].join("\n");
    const refs = moduleRefs(parsedAst(code), code);
    assert.deepEqual(
      refs.map((ref) => ref.source),
      ["./a.ts", "./b.ts", "./c.ts", "./side.ts", "./d.ts", "./e.ts"],
    );
    assert.deepEqual(
      refs.map((ref) => ref.declarationTypeOnly),
      [false, false, false, false, false, false],
    );
    assert.deepEqual(
      refs.map((ref) => ref.specifierTypeOnly),
      [false, false, false, false, false, false],
    );
    assert.deepEqual(
      refs.map((ref) => ref.line),
      [1, 2, 3, 4, 5, 6],
    );
  });

  it("moduleRefs 分开标声明级与说明符级类型标记", () => {
    const code = [
      'import type { A } from "./t1.ts";',
      'import { type B, c } from "./t2.ts";',
      'import { type D, type E } from "./t3.ts";',
      'export type { F } from "./t4.ts";',
      'export { g } from "./t5.ts";',
      'export type * from "./t6.ts";',
      'export * from "./t7.ts";',
    ].join("\n");
    const refs = moduleRefs(parsedAst(code), code);
    assert.deepEqual(
      refs.map((ref) => ref.declarationTypeOnly),
      [true, false, false, true, false, true, false],
    );
    assert.deepEqual(
      refs.map((ref) => ref.specifierTypeOnly),
      [false, false, true, false, false, false, false],
    );
  });

  it("moduleRefs 只读顶层：declare module 与 namespace 里的转出不成本文件的边", () => {
    const code = [
      'declare module "pkg" { export { a } from "./x.ts"; }',
      "export namespace N { export const inner = 1; }",
    ].join("\n");
    assert.deepEqual(moduleRefs(parsedAst(code), code), []);
  });

  it("moduleRefs 跳过无效 source，但保留合法空串", () => {
    const synthetic = {
      type: "Program",
      body: [
        { type: "ImportDeclaration", source: null },
        { type: "ExportAllDeclaration", source: null },
        { type: "ExportNamedDeclaration", source: null },
        { type: "ImportDeclaration", source: { value: 7 } },
        { type: "ImportDeclaration", source: { value: "" } },
        {
          type: "ImportDeclaration",
          source: { value: "./x.ts" },
          specifiers: [
            1,
            { type: "ImportSpecifier", imported: null },
            { type: "ImportSpecifier", imported: { name: "n" } },
          ],
        },
        {
          type: "ExportNamedDeclaration",
          source: { value: "./y.ts" },
          specifiers: [1, { type: "ExportSpecifier", local: null }],
        },
      ],
    };
    const refs = moduleRefs(synthetic, "");
    assert.deepEqual(
      refs.map((ref) => ref.source),
      ["", "./x.ts", "./y.ts"],
    );
    // 说明符里混进读不出的项时不能判成「全部是类型」：按值边保守处理。
    assert.deepEqual(
      refs.map((ref) => ref.specifierTypeOnly),
      [false, false, false],
    );
  });

  it("exportedNames 覆盖默认导出、变量、函数与转出", () => {
    const code = [
      "export default 1;",
      "export const first = 1, { second } = object;",
      "export function third() {}",
      "export { hidden as shown };",
      "export type Fourth = string;",
    ].join("\n");
    assert.deepEqual(exportedNames(parsedAst(code)), [
      "default",
      "first",
      "second",
      "third",
      "shown",
      "Fourth",
    ]);
  });

  it("exportedNames 只取文件级导出，命名空间成员不算独立导出", () => {
    const code = "export namespace N { export const inner = 1; }";
    assert.deepEqual(exportedNames(parsedAst(code)), ["N"]);
  });

  it("exportedNames 按绑定模式提取解构名", () => {
    const code = "export const { key: local, nested: [first], ...rest } = obj;";
    assert.deepEqual(exportedNames(parsedAst(code)), ["local", "first", "rest"]);
  });

  it("exportedNames 读字符串字面量名与 export * as", () => {
    const code = [
      'export { "old-name" as "new-name" } from "m";',
      'export * as ns from "m";',
      'export * from "m";',
    ].join("\n");
    assert.deepEqual(exportedNames(parsedAst(code)), ["new-name", "ns"]);
  });

  it("exportedNames 对重载去重，并跳过缺 exported 的说明符", () => {
    const code = [
      "export function f(a: string): void;",
      "export function f(a: number): void;",
      "export function f(a: string | number): void {}",
    ].join("\n");
    assert.deepEqual(exportedNames(parsedAst(code)), ["f"]);

    const synthetic = {
      type: "Program",
      body: [
        {
          type: "ExportNamedDeclaration",
          declaration: { type: "FunctionDeclaration" },
          specifiers: [
            { type: "ExportSpecifier", exported: null },
            { type: "ExportSpecifier", exported: { name: "q" } },
          ],
        },
        { type: "ExportNamedDeclaration", declaration: null },
      ],
    };
    assert.deepEqual(exportedNames(synthetic), ["q"]);
  });
});

describe("files 工具", () => {
  it("按仓根换算相对路径 / 绝对路径", async () => {
    const root = await newRepo({ "lib/a.ts": "export {};\n" });
    assert.equal(toRepoPath(root, path.join(root, "lib/a.ts")), "lib/a.ts");
    assert.equal(resolveRepoPath(root, "lib/a.ts"), path.join(root, "lib/a.ts"));
  });

  it("写文件自动建目录、读回正文、mtime 缺失为 null", async () => {
    const root = await newRepo();
    await writeRepoFile(root, NESTED_FILE, "正文");
    assert.equal(await readRepoFile(root, NESTED_FILE), "正文");
    assert.equal(typeof (await mtimeOf(root, NESTED_FILE)), "number");
    assert.equal(await mtimeOf(root, "absent.txt"), null);
  });

  it("无 git 时递归遍历并跳过产物目录", async () => {
    const root = await newRepo({
      "lib/a.ts": "",
      "src/nested/b.ts": "",
      "dist/skip.ts": "",
      "node_modules/pkg/index.js": "",
      "coverage/report.json": "{}",
      [BASELINE_PATH]: "{}",
      ".git/config": "",
      "root.md": "",
    });
    await mkdir(path.join(root, "empty-dir"), { recursive: true });
    assert.deepEqual(await listRepoFiles(root), ["lib/a.ts", "root.md", "src/nested/b.ts"]);
  });

  it("仓根不存在时抛错，不折成空清单", async () => {
    const missing = path.join(tmpdir(), `gates-missing-${String(Date.now())}`);
    await assert.rejects(() => listRepoFiles(missing), /仓根不存在/u);
  });

  it("有 git 时列出已跟踪与未忽略的未跟踪文件并排序", async () => {
    const root = await newRepo({ "b.ts": "", "a.ts": "", "untracked.txt": "" });
    await runCommand("git", ["-C", root, "init", "-q"]);
    await runCommand("git", ["-C", root, "add", "a.ts", "b.ts"]);
    // untracked.txt 还没 git add，但也没被忽略：它正是「刚写坏、还没来得及 add」的那一类，
    // 少了它，门禁要到提交前一刻才看得见这个文件。
    assert.deepEqual(await listRepoFiles(root), ["a.ts", "b.ts", "untracked.txt"]);
  });

  it("被 .gitignore 忽略的未跟踪文件不进清单", async () => {
    const root = await newRepo({ "a.ts": "", "ignored.txt": "", ".gitignore": "ignored.txt\n" });
    await runCommand("git", ["-C", root, "init", "-q"]);
    await runCommand("git", ["-C", root, "add", "a.ts", ".gitignore"]);
    assert.deepEqual(await listRepoFiles(root), [".gitignore", "a.ts"]);
  });

  it("git 索引里 tracked-but-deleted 的路径不进清单", async () => {
    const root = await newRepo({ "a.ts": "", "gone.ts": "" });
    await runCommand("git", ["-C", root, "init", "-q"]);
    await runCommand("git", ["-C", root, "add", "a.ts", "gone.ts"]);
    await rm(path.join(root, "gone.ts"));
    assert.deepEqual(await listRepoFiles(root), ["a.ts"]);
  });
});

describe("config", () => {
  it("未给项按本栈默认值补齐", () => {
    const resolved = resolveConfig({ repoRoot: "/repo", parseAst });
    assert.equal(resolved.repoRoot, "/repo");
    assert.deepEqual(resolved.entries, []);
    assert.deepEqual(resolved.assemblyFiles, ["host.ts", PATCH_FILE]);
    assert.deepEqual(resolved.orphanRoots, ["lib", "src"]);
    assert.deepEqual(resolved.docsInclude, ["README.md", "README.zh-CN.md", "docs"]);
    assert.deepEqual(resolved.migrationFiles, [MIGRATE_MJS, MIGRATE_TS]);
    assert.deepEqual(resolved.extraSecretPatterns, []);
    assert.deepEqual(resolved.notApplicable, []);
    assert.equal(resolved.baselinePath, BASELINE_PATH);
    assert.equal(resolved.evidencePath, ".gates/assembly.json");
  });

  it("入口给的每一项覆盖默认值", () => {
    const resolved = resolveConfig({
      repoRoot: "/repo",
      parseAst,
      entries: ["host.ts"],
      assemblyFiles: ["entry.ts"],
      orphanRoots: ["lib"],
      docsInclude: ["docs"],
      migrationFiles: ["migrate.ts"],
      extraSecretPatterns: ["SECRET"],
      notApplicable: [GATE_TYPE_ESCAPES],
    });
    assert.deepEqual(resolved.entries, ["host.ts"]);
    assert.deepEqual(resolved.assemblyFiles, ["entry.ts"]);
    assert.deepEqual(resolved.orphanRoots, ["lib"]);
    assert.deepEqual(resolved.docsInclude, ["docs"]);
    assert.deepEqual(resolved.migrationFiles, ["migrate.ts"]);
    assert.deepEqual(resolved.extraSecretPatterns, ["SECRET"]);
    assert.deepEqual(resolved.notApplicable, [GATE_TYPE_ESCAPES]);
  });
});

describe("baseline 单向判据", () => {
  it("saveBaseline 按键排序并以换行收尾", async () => {
    const root = await newRepo();
    await saveBaseline(root, BASELINE_PATH, {
      version: 1,
      gates: {
        "unlogged-throws": { count: 1, reason: "存量", items: ["b"] },
        typecheck: { count: 0 },
      },
    });
    const raw = await readFile(path.join(root, BASELINE_PATH), "utf8");
    assert.equal(raw.endsWith("\n"), true);
    assert.equal(raw.indexOf('"typecheck"') < raw.indexOf('"unlogged-throws"'), true);
    assert.deepEqual(JSON.parse(raw), {
      version: 1,
      gates: {
        typecheck: { count: 0 },
        "unlogged-throws": { count: 1, reason: "存量", items: ["b"] },
      },
    });
  });

  it("baselineCount 缺省为零容忍", () => {
    const baseline: BaselineFile = {
      version: 1,
      gates: { secrets: { count: 1, reason: "存量", items: ["a"] } },
    };
    assert.equal(baselineCount(baseline, "secrets"), 1);
    assert.equal(baselineCount(baseline, "orphans"), 0);
  });

  it("entryFromIssues 记录计数与排序后的条目 id", () => {
    assert.deepEqual(entryFromIssues([]), { count: 0, items: [] });
    assert.deepEqual(
      entryFromIssues([
        { id: "b", file: "g", message: "n" },
        { id: "a", file: "f", message: "m" },
      ]),
      { count: 2, items: ["a", "b"] },
    );
  });

  it("planUpdate 任一门上调或换入新条目即整次拒绝", () => {
    const baseline: BaselineFile = {
      version: 1,
      gates: {
        typecheck: { count: 2, reason: "存量", items: ["one", "two"] },
        "test-registration": { count: 1, reason: "旧", items: ["x"] },
      },
    };
    const plan = planUpdate(baseline, {
      typecheck: [
        { id: "one", file: "f", message: "m" },
        { id: "two", file: "g", message: "n" },
        { id: "three", file: "h", message: "o" },
      ],
      "test-registration": [],
    });
    assert.ok(!plan.ok);
    assert.match(plan.refusals[0] ?? "", /当前 3 高于基线 2/u);

    const accepted = planUpdate(baseline, {
      typecheck: [{ id: "one", file: "f", message: "m" }],
      "test-registration": [],
    });
    assert.ok(accepted.ok);
    assert.deepEqual(accepted.entries, {
      typecheck: { count: 1, reason: "存量", items: ["one"] },
      "test-registration": { count: 0, items: [] },
    });

    const replaced = planUpdate(baseline, {
      typecheck: [
        { id: "one", file: "f", message: "m" },
        { id: "new", file: "g", message: "n" },
      ],
    });
    assert.ok(!replaced.ok);
    assert.match(replaced.refusals[0] ?? "", /新增条目 new/u);
  });
});

describe("runner 模式与判定", () => {
  it("gatesForMode 六条路径", () => {
    assert.deepEqual(gatesForMode("all"), ALL_GATES);
    assert.deepEqual(gatesForMode("pre"), PRE_GATES);
    assert.deepEqual(gatesForMode("post"), POST_GATES);
    assert.deepEqual(gatesForMode("close"), CLOSE_GATES);
    assert.deepEqual(gatesForMode("report"), REPORT_GATES);
    assert.deepEqual(gatesForMode("only", "secrets"), ["secrets"]);
    assert.deepEqual(gatesForMode("only", undefined), ALL_GATES);
  });

  it("两段式：pre 里的门不需要产物，post 里的门必须有产物", () => {
    // 期望值写死，不从 PHASES 推：改门表时这一行必须被人重新读一遍。
    assert.deepEqual(PRE_GATES, [
      "typecheck",
      "lint",
      "format",
      "test-registration",
      "dep-cycles",
      "secrets",
      "orphans",
      "colors",
      "backgrounds",
      "docs",
      "silent-skip",
      "silent-catch",
      "relative-escapes",
      "runtime-ddl",
      "io-catch",
      GATE_TYPE_ESCAPES,
    ]);
    assert.deepEqual(POST_GATES, ["coverage", "assembly-smoke"]);
    // 两段之并必须覆盖整张表：漏一门会让它在 check 链里彻底不跑。
    assert.deepEqual([...PRE_GATES, ...POST_GATES].toSorted(), ALL_GATES.toSorted());
    // tests / lockfile 只属于收口单跑那条线，不在这两段里。
    for (const id of CLOSE_GATES) {
      assert.equal(PRE_GATES.includes(id) || POST_GATES.includes(id), false);
    }
  });

  it("门表与收口表的成员是写死的期望", () => {
    assert.deepEqual(ALL_GATES, [
      "typecheck",
      "lint",
      "format",
      "test-registration",
      "dep-cycles",
      "secrets",
      "orphans",
      "colors",
      "backgrounds",
      "docs",
      "silent-skip",
      "silent-catch",
      "coverage",
      "relative-escapes",
      "runtime-ddl",
      "io-catch",
      GATE_TYPE_ESCAPES,
      "assembly-smoke",
    ]);
    assert.deepEqual(CLOSE_GATES, ["tests", "lockfile"]);
    assert.deepEqual(REPORT_GATES, ["orphans", "colors", "backgrounds", "docs"]);
  });

  it("结构性前缀：颜色读/扫描失败不能被当成普通命中", () => {
    assert.equal(
      isStructuralIssue({ id: "colors:read:a.css", file: "a.css", message: "读不到源码" }),
      true,
    );
    assert.equal(
      isStructuralIssue({ id: "backgrounds:scan:a.css", file: "a.css", message: "扫描失败" }),
      true,
    );
    assert.equal(
      isStructuralIssue({ id: "colors:a.css:1:1:#fff", file: "a.css", message: "字面量" }),
      false,
    );
  });

  it("failedOf：跳过与非阻塞门永远不失败", () => {
    const baseline: BaselineFile = { version: 1, gates: {} };

    assert.equal(failedOf(gateResult({ skipped: "不适用" }), baseline), false);
    assert.equal(failedOf(gateResult({ blocking: false }), baseline), false);
    assert.equal(failedOf(gateResult({}), baseline), true);
  });

  it("normalizeResult：显式 partial 不被结构性 issue 覆盖成 no-evidence", () => {
    const result = normalizeResult(
      gateResult({
        id: "colors",
        title: "硬编码颜色",
        blocking: false,
        status: "partial",
        issues: [{ id: "colors:read:a.css", file: "a.css", message: "读不到源码" }],
      }),
      EMPTY_BASELINE,
    );
    assert.equal(result.status, "partial");
    assert.equal(result.blocking, false);
  });

  it("failedOf：结构性错误不受基线保护，其余按计数比较", () => {
    const baseline: BaselineFile = {
      version: 1,
      gates: { typecheck: { count: 5, reason: "存量", items: ["plain"] } },
    };
    const structural: GateResult = {
      id: "typecheck",
      title: "t",
      blocking: true,
      issues: [{ id: "spawn:x", file: "f", message: "m" }],
      notes: [],
    };
    assert.equal(failedOf(structural, baseline), true);
    const within: GateResult = {
      id: "typecheck",
      title: "t",
      blocking: true,
      issues: [{ id: "plain", file: "f", message: "m" }],
      notes: [],
    };
    assert.equal(failedOf(within, baseline), false);
    const over: GateResult = {
      id: "typecheck",
      title: "t",
      blocking: true,
      issues: [
        { id: "a", file: "f", message: "m" },
        { id: "b", file: "f", message: "m" },
        { id: "c", file: "f", message: "m" },
        { id: "d", file: "f", message: "m" },
        { id: "e", file: "f", message: "m" },
        { id: "f", file: "f", message: "m" },
      ],
      notes: [],
    };
    assert.equal(failedOf(over, baseline), true);
  });
});

describe("exec 子进程出口", () => {
  it("正常命令回传 stdout 与 0", async () => {
    const result = await runCommand(process.execPath, ["-e", 'console.log("ok")']);
    assert.equal(result.code, 0);
    assert.equal(result.stdout.trim(), "ok");
    assert.equal(result.error, null);
  });

  it("非零退出保留退出码与 stderr", async () => {
    const result = await runCommand(
      process.execPath,
      ["-e", 'console.error("boom"); process.exit(3)'],
      { timeoutMs: 10_000 },
    );
    assert.equal(result.code, 3);
    assert.equal(result.stderr.trim(), "boom");
    assert.equal(result.error, null);
  });

  it("可执行文件不存在时 error 非空且 code 为 null", async () => {
    const result = await runCommand(path.join(tmpdir(), "gates-no-such-binary"), []);
    assert.equal(result.code, null);
    assert.notEqual(result.error, null);
  });

  it("shell 模式下命令不存在也按 spawn 失败处理", async () => {
    // Windows 的 cmd 找不到命令时退 1 而不触发 spawn error；这条把 stderr 文案折回 error，
    // 否则门禁会把「检查器没装」判成「代码违规」。
    const result = await runCommand("gates-no-such-binary", [], { windows: true });
    assert.equal(result.code, null);
    assert.match(result.error ?? "", /命令不存在/u);
  });

  it("shell 模式下成功命令不误判为命令不存在", async () => {
    const result = await runCommand(process.execPath, ["-e", "process.exit(0)"], { windows: true });
    assert.equal(result.code, 0);
    assert.equal(result.error, null);
  });

  it("shell 模式下普通非零退出不被当成命令不存在", async () => {
    const result = await runCommand(process.execPath, ["-e", "process.exit(3)"], { windows: true });
    assert.equal(result.code, 3);
    assert.equal(result.error, null);
  });

  it("超时按失败处理并带上限文案", async () => {
    const result = await runCommand(process.execPath, ["-e", "setTimeout(() => {}, 5000)"], {
      timeoutMs: 80,
    });
    assert.equal(result.code, null);
    assert.equal(result.error, "超时（80ms）");
  });

  it("Windows 分档走 shell 拼接（参数含空格与引号也原样传达）", async () => {
    const result = await runCommand(process.execPath, ["-e", 'console.log("with space")'], {
      timeoutMs: 10_000,
      windows: true,
    });
    assert.equal(result.code, 0);
    assert.equal(result.stdout.trim(), "with space");
    assert.equal(result.error, null);
  });
});

describe("typecheck 类型检查（adapter 驱动）", () => {
  const TYPE_ERROR = "lib/a.ts(1,5): error TS2304: Cannot find name x.";

  it("通过样本：探针两支都对、正式面零诊断", async () => {
    const root = await newRepo({ "lib/a.ts": EXPORT_A });
    await fakeExecutable(root, TSC_BIN, tscBody([PROBE_CLEAN]));
    const result = await runTypecheck(await contextOf(root, { typecheckChecks: [tscSpec()] }));
    assert.equal(result.status, "pass");
    assert.deepEqual(result.issues, []);
    assert.deepEqual(result.notes, ["tsc: 1 个文件，0 条"]);
    assert.deepEqual(result.facts, { checks: 1, operators: "tsc", files: 1, issues: 0 });
  });

  it("正式面解析出诊断即判红，行号取回执里的位置", async () => {
    const root = await newRepo({ "lib/a.ts": EXPORT_A });
    await fakeExecutable(
      root,
      TSC_BIN,
      tscBody([`console.log(${JSON.stringify(TYPE_ERROR)});`, "process.exit(2);"]),
    );
    const result = await runTypecheck(await contextOf(root, { typecheckChecks: [tscSpec()] }));
    assert.equal(result.status, "fail");
    assert.deepEqual(result.issues, [
      { id: "tsc:lib/a.ts:1", file: "lib/a.ts", line: 1, message: TYPE_ERROR },
    ]);
    assert.deepEqual(result.facts, { checks: 1, operators: "tsc", files: 1, issues: 1 });
  });

  it("违规样本被判绿即判无证据（空扫描假绿）", async () => {
    const root = await newRepo({ "lib/a.ts": EXPORT_A });
    await fakeExecutable(root, TSC_BIN, PROBE_OK);
    const result = await runTypecheck(await contextOf(root, { typecheckChecks: [tscSpec()] }));
    assert.equal(result.status, NO_EVIDENCE);
    assert.deepEqual(result.issues, []);
    assert.deepEqual(result.notes, ["tsc: 探针失败，本次结果不可信"]);
    assert.match(String(result.facts?.["problems"]), /^probe:tsc: 违规样本被判绿/u);
  });

  it("干净样本被判红也判无证据", async () => {
    const root = await newRepo({ "lib/a.ts": EXPORT_A });
    await fakeExecutable(
      root,
      TSC_BIN,
      [
        'const probe = process.argv.includes("--probe");',
        'if (probe) { console.log("a.ts(1,7): error TS2322: nope"); process.exit(1); }',
        PROBE_CLEAN,
      ].join("\n"),
    );
    const result = await runTypecheck(await contextOf(root, { typecheckChecks: [tscSpec()] }));
    assert.equal(result.status, NO_EVIDENCE);
    assert.match(String(result.facts?.["problems"]), /^probe:tsc: 干净样本被判红/u);
  });

  it("可执行文件不存在判无证据（探针没跑起来）", async () => {
    const root = await newRepo({ "lib/a.ts": EXPORT_A });
    const result = await runTypecheck(await contextOf(root, { typecheckChecks: [tscSpec()] }));
    assert.equal(result.status, NO_EVIDENCE);
    assert.match(String(result.facts?.["problems"]), /^probe:tsc: 违规样本没跑起来：/u);
  });

  it("非零退出且没有可解析诊断判无证据（exit）", async () => {
    const root = await newRepo({ "lib/a.ts": EXPORT_A });
    await fakeExecutable(root, TSC_BIN, tscBody(['console.log("segfault");', "process.exit(3);"]));
    const result = await runTypecheck(await contextOf(root, { typecheckChecks: [tscSpec()] }));
    assert.equal(result.status, NO_EVIDENCE);
    assert.match(String(result.facts?.["problems"]), /exit:tsc: 退出 3 且没有可解析的诊断/u);
  });

  it("声明扫描数口径但回执读不到判无证据（scan）", async () => {
    const root = await newRepo({ "lib/a.ts": EXPORT_A });
    await fakeExecutable(root, TSC_BIN, tscBody([PROBE_CLEAN]));
    const scan = await scanSpec(
      await contextOf(root, {
        typecheckChecks: [tscSpec({ scanned: String.raw`no such line (?<count>\d+)` })],
      }),
      tscSpec({ scanned: String.raw`no such line (?<count>\d+)` }),
    );
    assert.equal(scan.problem, "scan:tsc: 回执里读不到扫描数");
  });

  it("工具自报扫描数与引擎喂的文件数不一致判无证据", async () => {
    const root = await newRepo({
      "lib/a.ts": EXPORT_A,
      "lib/b.ts": EXPORT_B,
    });
    await fakeExecutable(root, TSC_BIN, tscBody(['console.log("checked 1 file");']));
    const scan = await scanSpec(
      await contextOf(root, {
        typecheckChecks: [tscSpec({ scanned: String.raw`checked (?<count>\d+) file` })],
      }),
      tscSpec({ scanned: String.raw`checked (?<count>\d+) file` }),
    );
    assert.equal(scan.problem, "scan:tsc: 工具只扫了 1 个文件，引擎喂了 2 个");
  });

  it("没有声明任何类型检查器判不适用（不是通过）", async () => {
    const root = await newRepo({ "lib/a.ts": EXPORT_A });
    const result = await runTypecheck(await contextOf(root));
    assert.equal(result.status, NOT_APPLICABLE);
    assert.equal(result.skipped, "本仓没有声明任何类型检查器（仓入口的 typecheckChecks 为空）");
    assert.deepEqual(result.facts, { checks: 0, issues: 0 });
  });

  it("认领面里一个文件都没有判不适用", async () => {
    const root = await newRepo({ "lib/a.py": "x = 1\n" });
    const result = await runTypecheck(await contextOf(root, { typecheckChecks: [tscSpec()] }));
    assert.equal(result.status, NOT_APPLICABLE);
    assert.match(String(result.skipped), /^认领面里一个文件都没有/u);
    assert.deepEqual(result.facts, { checks: 1, operators: "", files: 0, issues: 0 });
  });

  it("命令行路径：含分隔符按仓根解析，窗口平台只在真实入口存在时补后缀，裸名字交给 PATH", () => {
    const ctx = { repoRoot: "/repo" } as GateContext;
    assert.equal(
      withPlatformGuard("win32", () => commandPath(ctx, TSC_BIN)),
      path.join("/repo", "node_modules/.bin/tsc"),
    );
    assert.equal(
      withPlatformGuard("win32", () => commandPath(ctx, "oxlint")),
      "oxlint",
    );
    assert.equal(
      withPlatformGuard("win32", () => commandPath(ctx, "node_modules/.bin/tsc.cmd")),
      path.join("/repo", "node_modules/.bin/tsc.cmd"),
    );
    assert.equal(
      withPlatformGuard("linux", () => commandPath(ctx, TSC_BIN)),
      path.join("/repo", "node_modules/.bin/tsc"),
    );
  });

  it("参数里的 {dir} 替换成临时目录", () => {
    assert.deepEqual(expandArgs(["-c", "{dir}/a.json", "{dir}"], "/tmp/x"), [
      "-c",
      "/tmp/x/a.json",
      "/tmp/x",
    ]);
  });
});

describe("lint 代码规范（adapter 驱动）", () => {
  it("通过样本：零诊断即判绿，facts 记检查器与文件数", async () => {
    const root = await newRepo({ "lib/a.ts": EXPORT_A });
    await fakeExecutable(root, OXLINT_BIN, lintBody([PROBE_OK]));
    const result = await runLint(await contextOf(root, { lintChecks: [lintSpec()] }));
    assert.equal(result.status, "pass");
    assert.deepEqual(result.notes, ["oxlint: 1 个文件，0 条"]);
    assert.deepEqual(result.facts, { checks: 1, operators: "oxlint", files: 1, issues: 0 });
  });

  it("有诊断即判红，每条诊断带文件与行号", async () => {
    const root = await newRepo({ "lib/a.ts": EXPORT_A });
    await fakeExecutable(
      root,
      OXLINT_BIN,
      lintBody([
        "console.log(\"lib/a.ts:1:7: 'a' is assigned but never used [Warning/no-unused-vars]\");",
        PROBE_FAIL,
      ]),
    );
    const result = await runLint(await contextOf(root, { lintChecks: [lintSpec()] }));
    assert.equal(result.status, "fail");
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      ["oxlint:lib/a.ts:1"],
    );
  });

  it("未认领文件判红：既没有检查器认领也不在白名单里", async () => {
    const root = await newRepo({ "lib/a.ts": EXPORT_A, "lib/logo.svg": "<svg/>\n" });
    await fakeExecutable(root, OXLINT_BIN, lintBody([PROBE_OK]));
    const result = await runLint(await contextOf(root, { lintChecks: [lintSpec()] }));
    assert.equal(result.status, "fail");
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      ["unchecked:lib/logo.svg"],
    );
    assert.match(result.issues[0]?.message ?? "", /没有被任何检查器认领/u);
  });

  it("白名单命中且摘要对得上时放行", async () => {
    const root = await newRepo({ "lib/a.ts": EXPORT_A, "lib/logo.svg": "<svg/>\n" });
    await fakeExecutable(root, OXLINT_BIN, lintBody([PROBE_OK]));
    const result = await runLint(
      await contextOf(root, {
        lintChecks: [lintSpec()],
        unchecked: [
          {
            pattern: "*.svg",
            checkedBy: "svglint",
            reason: "图形由 svglint 校验，不属于代码规范面",
          },
        ],
        // 摘要写死成独立算出来的 sha256 前 16 位（内容 "<svg/>\n"），不从引擎实现推导
        baseline: { version: 1, gates: {}, unchecked: { "lib/logo.svg": "cd1fafe3cc7f06f5" } },
      }),
    );
    assert.equal(result.status, "pass");
    assert.deepEqual(result.issues, []);
  });

  it("白名单命中但摘要缺失时判红", async () => {
    const root = await newRepo({ "lib/a.ts": EXPORT_A, "lib/logo.svg": "<svg/>\n" });
    await fakeExecutable(root, OXLINT_BIN, lintBody([PROBE_OK]));
    const result = await runLint(
      await contextOf(root, {
        lintChecks: [lintSpec()],
        unchecked: [{ pattern: "*.svg", checkedBy: "svglint", reason: "图形交给 svglint" }],
      }),
    );
    assert.equal(result.status, "fail");
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      ["unchecked:digest-missing:lib/logo.svg"],
    );
  });

  it("白名单条目没写 checkedBy 或 reason 各自判红", async () => {
    const root = await newRepo({ "lib/a.ts": EXPORT_A, "lib/logo.svg": "<svg/>\n" });
    await fakeExecutable(root, OXLINT_BIN, lintBody([PROBE_OK]));
    const result = await runLint(
      await contextOf(root, {
        lintChecks: [lintSpec()],
        unchecked: [{ pattern: "*.svg", checkedBy: "  ", reason: "" }],
        baseline: { version: 1, gates: {}, unchecked: { "lib/logo.svg": "cd1fafe3cc7f06f5" } },
      }),
    );
    assert.equal(result.status, "fail");
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      ["unchecked:blank-checked-by:0", "unchecked:blank-reason:0"],
    );
  });

  it("没有声明任何 lint 检查器时未认领面仍然判红", async () => {
    const root = await newRepo({ "lib/a.ts": EXPORT_A });
    const result = await runLint(await contextOf(root));
    assert.equal(result.status, "fail");
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      ["unchecked:lib/a.ts"],
    );
  });

  it("没有未认领文件且没有检查器时判不适用", async () => {
    const root = await newRepo({ [PKG]: "{}\n" });
    const result = await runLint(await contextOf(root, { files: [] }));
    assert.equal(result.status, NOT_APPLICABLE);
    assert.equal(result.skipped, "本仓没有声明任何 lint 检查器（仓入口的 lintChecks 为空）");
  });
});

describe("format 格式（adapter 驱动）", () => {
  it("通过样本：判绿并记文件数", async () => {
    const root = await newRepo({ "lib/a.ts": EXPORT_A });
    await fakeExecutable(root, OXFMT_BIN, formatBody([PROBE_OK]));
    const result = await runFormat(await contextOf(root, { formatChecks: [formatSpec()] }));
    assert.equal(result.status, "pass");
    assert.deepEqual(result.facts, { checks: 1, operators: "oxfmt", files: 1, issues: 0 });
  });

  it("需重排的文件逐条判红（不吞回执里的定位）", async () => {
    const root = await newRepo({ "lib/a.ts": "export const a=1;\n" });
    await fakeExecutable(
      root,
      OXFMT_BIN,
      formatBody([
        'console.log("unformatted: File would be reformatted --> lib/a.ts:1:1");',
        PROBE_FAIL,
      ]),
    );
    const result = await runFormat(await contextOf(root, { formatChecks: [formatSpec()] }));
    assert.equal(result.status, "fail");
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      ["oxfmt:lib/a.ts:1"],
    );
  });

  it("语法错误（退非零却抽不出诊断）判无证据而不是需重排", async () => {
    const root = await newRepo({ "lib/a.ts": "export const a=1;\n" });
    await fakeExecutable(
      root,
      OXFMT_BIN,
      formatBody(['console.error("x Syntax error: expected a node");', "process.exit(2);"]),
    );
    const result = await runFormat(await contextOf(root, { formatChecks: [formatSpec()] }));
    assert.equal(result.status, NO_EVIDENCE);
    assert.match(String(result.facts?.["problems"]), /^exit:oxfmt: 退出 2/u);
  });

  it("认领面为空判不适用", async () => {
    const root = await newRepo({ "lib/a.py": "x = 1\n" });
    const result = await runFormat(await contextOf(root, { formatChecks: [formatSpec()] }));
    assert.equal(result.status, NOT_APPLICABLE);
  });
});

describe("checks 检查器调度面", () => {
  const spec: CheckSpec = {
    name: "demo",
    command: "demo",
    args: [],
    scope: "files",
    extensions: [".ts"],
    filenames: [PYPROJECT],
    exclude: ["agents/"],
    probe: { bad: { files: {}, args: [] }, good: { files: {}, args: [] } },
  };

  it("认领面按扩展名与文件名挑，排除前缀优先", () => {
    const files = ["lib/a.ts", "agents/x/a.ts", PYPROJECT, "lib/a.md"];
    assert.deepEqual(selectFiles(spec, files), ["lib/a.ts", PYPROJECT]);
    assert.equal(claims(spec, "agents/x/a.ts"), false);
    assert.equal(claims(spec, "lib/a.ts"), true);
    assert.deepEqual(selectFiles({ ...spec, scope: "project" }, files), []);
  });

  it("未认领白名单四种口径：扩展名、目录前缀、精确路径、basename", () => {
    assert.equal(matchesUnchecked("*.svg", "lib/logo.svg"), true);
    assert.equal(matchesUnchecked(".gitignore", "lib/.gitignore"), true);
    assert.equal(matchesUnchecked(".svg", "lib/logo.svg"), false);
    assert.equal(matchesUnchecked("agents/", "agents/x/a.md"), true);
    assert.equal(matchesUnchecked("docs/a.md", "docs/a.md"), true);
    assert.equal(matchesUnchecked("LICENSE", "LICENSE"), true);
    assert.equal(matchesUnchecked("LICENSE", "sub/LICENSE"), true);
    assert.equal(matchesUnchecked(".svg", "lib/logo.png"), false);
  });

  it("诊断抽取与扫描数读取都按声明的命名组", () => {
    const withGroups = {
      ...spec,
      errorPattern: String.raw`(?<file>[^:]+):(?<line>\d+): bad`,
      scanned: String.raw`on (?<count>\d+) files`,
    };
    const issues = issuesOf(withGroups, "lib/a.ts:12: bad\nnoise");
    assert.deepEqual(issues, [
      { id: "demo:lib/a.ts:12", file: "lib/a.ts", line: 12, message: "lib/a.ts:12: bad" },
    ]);
    assert.equal(scannedOf(withGroups, "Finished on 7 files"), 7);
    assert.equal(scannedOf(withGroups, "nothing"), null);
    assert.equal(scannedOf(spec, "on 7 files"), null);
    assert.deepEqual(issuesOf(spec, "lib/a.ts:1: bad"), []);
  });

  it("没有命名组的诊断记在检查器名下且不带行号", () => {
    const plain = { ...spec, errorPattern: "^bad$" };
    assert.deepEqual(issuesOf(plain, "bad"), [{ id: "demo:demo:0", file: "demo", message: "bad" }]);
  });

  it("漏网清单只报没人认领的文件，白名单命中的不算", async () => {
    const root = await newRepo({ "lib/a.md": "x\n", "lib/b.md": "y\n" });
    const ctx = await contextOf(root, {
      files: ["lib/a.md", "lib/b.md"],
      unchecked: [{ pattern: "lib/a.md", checkedBy: "x", reason: "" }],
    });
    const issues = unclaimedIssues(ctx, [spec]);
    // 白名单措辞与摘要是 unchecked.ts 的事（要读正文算 sha256），这里只管漏网文件
    assert.deepEqual(
      issues.map((issue) => issue.id),
      ["unchecked:lib/b.md"],
    );
  });
});

describe("test-registration 测试登记", () => {
  it("通过样本：list 收集到的文件与 ctx.files 一致", async () => {
    const root = await newRepo({
      [PKG]: JSON.stringify({ scripts: { test: VITEST_RUN } }),
      [TEST_FILE]: OK_IT,
    });
    await fakeVitest(root, listLine(TEST_FILE));
    const result = await runTestRegistration(await contextOf(root));
    assert.deepEqual(result.issues, []);
    assert.deepEqual(result.notes, [NOTE_COLLECTED]);
    assert.equal(normalizeResult(result, EMPTY_BASELINE).status, "pass");
  });

  it("失败样本：像用例却没被收集的文件逐个点名", async () => {
    const root = await newRepo({
      [PKG]: JSON.stringify({
        scripts: { test: VITEST_RUN, "test:unit": "vitest run --project unit" },
      }),
      [TEST_FILE]: OK_IT,
      "test/b.test.ts": 'it("unregistered", () => {});\n',
      "test/plain.ts": 'describe.each([1])("x", () => {});\n',
      "test/commented.test.ts": '// it("hidden", () => {});\n',
      "lib/c.ts": 'it("not a test file", () => {});\n',
    });
    await fakeVitest(
      root,
      [listLine(TEST_FILE), 'console.log("noise without marker");'].join("\n"),
    );
    const result = await runTestRegistration(await contextOf(root));
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      ["uncollected:test/b.test.ts", "uncollected:test/plain.ts"],
    );
    assert.deepEqual(result.notes, [NOTE_COLLECTED, "test:unit: 收集到 1 条"]);
  });

  it("没有 vitest 测试脚本判测试不在聚合面", async () => {
    await Promise.all(
      [JSON.stringify({ scripts: {} }), JSON.stringify({ scripts: { test: "echo no-tests" } })].map(
        async (source) => {
          const root = await newRepo({ [PKG]: source });
          const result = await runTestRegistration(await contextOf(root));
          assert.deepEqual(result.issues, [
            {
              id: "no-project",
              file: PKG,
              message: "没有 test 脚本或脚本不经过 vitest：测试不在聚合面上",
            },
          ]);
        },
      ),
    );
  });

  it("package.json 损坏判无证据，不冒充没有 test 脚本", async () => {
    const root = await newRepo({ [PKG]: "{" });
    const result = await runTestRegistration(await contextOf(root));
    assert.equal(result.status, NO_EVIDENCE);
    assert.equal(result.issues[0]?.id, `bad-json:${PKG}`);
  });

  it("package.json 顶层不是对象或读不到都判无证据", async () => {
    const notRecord = await newRepo({ [PKG]: "[]" });
    const top = await runTestRegistration(await contextOf(notRecord));
    assert.equal(top.status, NO_EVIDENCE);
    assert.equal(top.issues[0]?.id, `bad-json:${PKG}`);

    const missing = await newRepo({});
    const read = await runTestRegistration(await contextOf(missing, { files: [] }));
    assert.equal(read.status, NO_EVIDENCE);
    assert.equal(read.issues[0]?.id, `no-evidence:read:${PKG}`);
  });

  it("测试包装器读不到判无证据，不冒充没有 vitest", async () => {
    const root = await newRepo({
      [PKG]: JSON.stringify({ scripts: { test: "node scripts/run-tests.mjs" } }),
    });
    const result = await runTestRegistration(await contextOf(root));
    assert.equal(result.status, NO_EVIDENCE);
    assert.equal(result.issues[0]?.id, "no-evidence:read:scripts/run-tests.mjs");
  });

  it("config 指向不存在的文件时不跑 list 并点名", async () => {
    const root = await newRepo({
      [PKG]: JSON.stringify({ scripts: { test: "vitest -c vitest.config.ts" } }),
    });
    await fakeVitest(root, listLine(TEST_FILE));
    const result = await runTestRegistration(await contextOf(root));
    assert.deepEqual(result.issues, [
      { id: "config:test", file: "vitest.config.ts", message: "test 指向的 vitest 配置不存在" },
    ]);
  });

  it("存在 config 时把 -c 传给 vitest list", async () => {
    const root = await newRepo({
      [PKG]: JSON.stringify({ scripts: { test: "vitest --config vitest.config.ts" } }),
      "vitest.config.ts": "export default {};\n",
      [TEST_FILE]: OK_IT,
    });
    const calls: (readonly string[])[] = [];
    const run: GateContext["run"] = async (_file: string, args: readonly string[]) => {
      calls.push(args);
      if (args.includes("-e")) {
        return {
          code: 0,
          stdout: JSON.stringify({ include: [], exclude: [] }),
          stderr: "",
          error: null,
        };
      }
      return { code: 0, stdout: "./test/a.test.ts > suite > case\n", stderr: "", error: null };
    };
    const result = await runTestRegistration(await contextOf(root, { run }));
    assert.deepEqual(result.issues, []);
    // 第一条 spawn 是 vitest list；第二条是读配置层 test.exclude（见 excludeOfConfig），与被测行为无关。
    assert.deepEqual(calls[0], [
      `${root}/node_modules/vitest/vitest.mjs`,
      "list",
      "-c",
      "vitest.config.ts",
    ]);
  });

  it("配置读取返回坏 JSON 时判无证据，不把收集面当完整", async () => {
    const root = await newRepo({
      [PKG]: JSON.stringify({ scripts: { test: "vitest -c vitest.config.ts" } }),
      "vitest.config.ts": "export default {};\n",
      [TEST_FILE]: OK_IT,
    });
    const result = await runTestRegistration(
      await contextOf(root, {
        run: async (_file, args) =>
          args.includes("-e")
            ? { code: 0, stdout: "{", stderr: "", error: null }
            : { code: 0, stdout: "./test/a.test.ts > suite > case\n", stderr: "", error: null },
      }),
    );
    assert.equal(result.status, NO_EVIDENCE);
    assert.equal(result.issues[0]?.id, "no-evidence:config:test");
  });

  it("list 非零退出与 spawn 失败都点名 list:<脚本名>", async () => {
    const root = await newRepo({
      [PKG]: JSON.stringify({ scripts: { test: VITEST_RUN } }),
      [TEST_FILE]: OK_IT,
    });
    await fakeVitest(root, 'console.error("boom"); process.exit(1);');
    const real = await runTestRegistration(await contextOf(root));
    assert.equal(real.issues[0]?.id, "no-evidence:list:test");
    assert.equal(real.issues[0].message, "test 收集失败（exit 1）：boom\n");
    const failed = await runTestRegistration(await contextOf(root, { run: vitestMissingRun }));
    assert.equal(failed.issues[0]?.id, "no-evidence:list:test");
    assert.equal(failed.issues[0].message, "test 收集失败（exit null）：spawn vitest ENOENT");
  });

  it("fileOfLine 处理绝对路径、无标记行与空路径", async () => {
    const root = await newRepo({
      [PKG]: JSON.stringify({ scripts: { test: VITEST_RUN } }),
      [TEST_FILE]: OK_IT,
    });
    const run: GateContext["run"] = async () => ({
      code: 0,
      stdout: [`${root}/test/a.test.ts > suite > case`, "no marker here", " > empty path"].join(
        "\n",
      ),
      stderr: "",
      error: null,
    });
    const result = await runTestRegistration(await contextOf(root, { run }));
    assert.deepEqual(result.issues, []);
    assert.deepEqual(result.notes, [NOTE_COLLECTED]);
  });

  it("候选文件读不到时点名，不静默当成「不含用例」", async () => {
    const root = await newRepo({
      [PKG]: JSON.stringify({ scripts: { test: VITEST_RUN } }),
    });
    await fakeVitest(root, 'console.log("nothing");');
    const read = (relativePath: string): Promise<string> => {
      if (relativePath === MISSING_TEST) {
        return Promise.reject(new Error(READ_FAILED));
      }
      return readRepoFile(root, relativePath);
    };
    const result = await runTestRegistration(
      await contextOf(root, { files: [PKG, MISSING_TEST], read }),
    );
    assert.deepEqual(result.issues, [
      {
        id: "no-evidence:read:test/x.test.ts",
        file: MISSING_TEST,
        message: "读不到候选测试文件，本次收集面不完整",
      },
    ]);
    assert.deepEqual(result.notes, ["test: 收集到 0 条"]);
  });
});

const cycleFacts = (
  overrides: Readonly<Record<string, string | number | readonly string[]>> = {},
): Readonly<Record<string, string | number | readonly string[]>> => ({
  files: 0,
  cycles: 0,
  readFailures: 0,
  parseFailures: 0,
  scanFailures: 0,
  unparsed: 0,
  unresolved: 0,
  excluded: 0,
  softEdges: 0,
  softRejected: 0,
  softIgnored: 0,
  waived: 0,
  ...overrides,
});

describe("dep-cycles 依赖环", () => {
  it("白名单里的两节点互环只出照会，不判红", async () => {
    const root = await newRepo({
      "a.ts": 'import { b } from "./b.ts";\nexport const a = b;\n',
      "b.ts": 'import { a } from "./a.ts";\nexport const b = a;\n',
    });
    const result = await runDepCycles(
      await contextOf(root, {
        cycleAllowances: [
          { files: ["a.ts", "b.ts"], reason: "两个入口互为镜像，拆开会让入口表各说一套" },
        ],
      }),
    );
    assert.deepEqual(result.issues, []);
    assert.equal(
      result.notes[0],
      "2 节点互环已豁免：a.ts ↔ b.ts；cycleAllowances：两个入口互为镜像，拆开会让入口表各说一套",
    );
    assert.deepEqual(
      result.facts,
      cycleFacts({
        files: 2,
        waived: 1,
        waivedCycles: ["a.ts ↔ b.ts（cycleAllowances：两个入口互为镜像，拆开会让入口表各说一套）"],
      }),
    );
  });

  it("失败样本：没列进白名单的两节点互环一律判红", async () => {
    const root = await newRepo({
      "a.ts": 'import { b } from "./b.ts";\nexport const a = b;\n',
      "b.ts": 'import { a } from "./a.ts";\nexport const b = a;\n',
    });
    const result = await runDepCycles(await contextOf(root));
    assert.deepEqual(result.issues, [
      { id: "cycle:a.ts,b.ts", file: "a.ts", message: "2 个文件成环：a.ts → b.ts → a.ts" },
    ]);
    assert.deepEqual(result.facts, cycleFacts({ files: 2, cycles: 1 }));
  });

  it("只带走类型的互引不算环：类型边会被编译器擦掉", async () => {
    const root = await newRepo({
      // 值边只有 a → c，其余都是类型边；若把类型边当模块边，就会造出 a ↔ c 的假环。
      "a.ts":
        'import type { B } from "./b.ts";\nimport { c } from "./c.ts";\nexport const a: B = c;\n',
      "b.ts": 'import type { A } from "./a.ts";\nexport type B = A | 1;\n',
      "c.ts": 'import type { A } from "./a.ts";\nexport const c = 1 as A;\n',
    });
    const result = await runDepCycles(await contextOf(root));
    assert.deepEqual(result.issues, []);
    assert.deepEqual(result.facts, cycleFacts({ files: 3 }));
  });

  it("解析失败记 no-evidence，且文件仍计入图规模", async () => {
    const root = await newRepo({ "a.ts": "const x = ;\n", "b.ts": "export const b = 1;\n" });
    const result = await runDepCycles(await contextOf(root));
    assert.equal(result.status, NO_EVIDENCE);
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      ["no-evidence:parse:a.ts"],
    );
    assert.ok(result.facts !== undefined);
    assert.equal(result.facts["files"], 2);
    assert.equal(result.facts["unparsed"], 1);
  });

  it("引用节点没有 start 时按未知行处理，不伪造第 1 行", async () => {
    const ast = {
      type: "Program",
      body: [{ type: "ImportDeclaration", source: { value: "./b.ts" }, specifiers: [] }],
    };
    const root = await newRepo({ "a.ts": "", "b.ts": "" });
    const result = await runDepCycles(await contextOf(root, { parseAst: () => ast }));
    assert.deepEqual(result.issues, []);
    assert.deepEqual(result.facts, cycleFacts({ files: 2 }));
  });

  it("用 ./b.js 说明符解析到 b.ts；声明文件不进运行期图", async () => {
    const root = await newRepo({
      "a.ts": 'import "./b.js";\n',
      "b.ts": "export const c = 1;\n",
      "lib/c.d.ts": 'import "./d.ts";\n',
    });
    const result = await runDepCycles(await contextOf(root));
    assert.deepEqual(result.issues, []);
    assert.deepEqual(result.facts, cycleFacts({ files: 2 }));
  });

  it("失败样本：三文件强连通分量按成员排序点名", async () => {
    const root = await newRepo({
      "a.ts": IMPORT_B,
      "b.ts": 'import "./c.ts";\n',
      "c.ts": 'import "./a.ts";\n',
    });
    const result = await runDepCycles(await contextOf(root));
    assert.deepEqual(result.issues, [
      {
        id: "cycle:a.ts,b.ts,c.ts",
        file: "a.ts",
        message:
          "3 个文件互相可达（成员按字典序：a.ts, b.ts, c.ts；实际环：a.ts → b.ts → c.ts → a.ts）",
      },
    ]);
    assert.deepEqual(result.facts, cycleFacts({ files: 3, cycles: 1 }));
  });

  it("软边只豁免二元环，并保留来源与理由", async () => {
    const root = await newRepo({
      "a.ts": 'import "./b.ts";\n',
      "b.ts": '// @tps/soft 分层例外\nimport "./a.ts";\n',
    });
    const result = await runDepCycles(await contextOf(root));
    assert.deepEqual(result.issues, []);
    assert.deepEqual(
      result.facts,
      cycleFacts({
        files: 2,
        softEdges: 1,
        waived: 1,
        softEdgeRefs: ["b.ts:2 → a.ts（分层例外）"],
        waivedCycles: ["a.ts ↔ b.ts（@tps/soft（b.ts:2 → a.ts）：分层例外）"],
      }),
    );
  });

  it("软边不拆三元环：只报告，不豁免", async () => {
    const root = await newRepo({
      "a.ts": IMPORT_B,
      "b.ts": 'import "./c.ts";\n',
      "c.ts": '// @tps/soft 分层例外\nimport "./a.ts";\n',
    });
    const result = await runDepCycles(await contextOf(root));
    assert.deepEqual(result.issues, [
      {
        id: "cycle:a.ts,b.ts,c.ts",
        file: "a.ts",
        message:
          "3 个文件互相可达（成员按字典序：a.ts, b.ts, c.ts；实际环：a.ts → b.ts → c.ts → a.ts）",
      },
    ]);
    assert.deepEqual(
      result.facts,
      cycleFacts({
        files: 3,
        cycles: 1,
        softEdges: 1,
        softIgnored: 1,
        softEdgeRefs: ["c.ts:2 → a.ts（分层例外）"],
        softIgnoredRefs: ["c.ts:2 → a.ts（分层例外）"],
      }),
    );
  });

  it("目录 index、?query 与 .tsx 都能解析，自引用跳过", async () => {
    const root = await newRepo({
      "a.tsx": 'import "./dir";\nimport "./a";\n',
      "dir/index.ts": 'import "./../a.tsx?raw";\n',
    });
    const result = await runDepCycles(
      await contextOf(root, {
        cycleAllowances: [
          { files: ["a.tsx", "dir/index.ts"], reason: "夹具只验解析面，环本身另有白名单用例覆盖" },
        ],
      }),
    );
    assert.deepEqual(result.issues, []);
    assert.equal(
      result.notes[0],
      "2 节点互环已豁免：a.tsx ↔ dir/index.ts；cycleAllowances：夹具只验解析面，环本身另有白名单用例覆盖",
    );
    assert.deepEqual(
      result.facts,
      cycleFacts({
        files: 2,
        waived: 1,
        waivedCycles: [
          "a.tsx ↔ dir/index.ts（cycleAllowances：夹具只验解析面，环本身另有白名单用例覆盖）",
        ],
      }),
    );
  });

  it("测试目录、非 TS 与非相对说明符不参与建边", async () => {
    const root = await newRepo({
      "lib/a.ts": 'import "node:fs";\nimport "./b.ts";\n',
      "lib/b.ts": "",
      "test/x.ts": 'import "../lib/a.ts";\n',
      "lib/test/y.ts": 'import "../a.ts";\n',
      "lib/notes.md": 'import "./a.ts";\n',
    });
    const result = await runDepCycles(await contextOf(root));
    assert.deepEqual(result.issues, []);
    assert.deepEqual(result.facts, cycleFacts({ files: 2 }));
  });

  it("读不到源码的文件点名并判无证据（其余文件仍建图）", async () => {
    const root = await newRepo({ "a.ts": IMPORT_B, "b.ts": "" });
    const read = (relativePath: string): Promise<string> => {
      if (relativePath === "a.ts") {
        return Promise.reject(new Error(READ_FAILED));
      }
      return readRepoFile(root, relativePath);
    };
    const result = await runDepCycles(await contextOf(root, { files: ["a.ts", "b.ts"], read }));
    assert.deepEqual(result.issues, [
      {
        id: "no-evidence:read:a.ts",
        file: "a.ts",
        message: "读不到源码，依赖图不完整：read failed",
      },
    ]);
    assert.equal(result.status, NO_EVIDENCE);
    assert.deepEqual(result.facts, cycleFacts({ files: 2, readFailures: 1, unparsed: 1 }));
  });

  it("未解析的相对引用是证据缺口，不是静默丢边", async () => {
    const root = await newRepo({ "a.ts": 'import "./missing.ts";\n' });
    const result = await runDepCycles(await contextOf(root));
    assert.equal(result.status, NO_EVIDENCE);
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      ["no-evidence:unresolved:a.ts:1:.%2Fmissing.ts"],
    );
    assert.deepEqual(
      result.facts,
      cycleFacts({
        files: 1,
        unresolved: 1,
        unparsed: 0,
        unresolvedRefs: ["a.ts:1 ./missing.ts"],
      }),
    );
  });

  it("指向声明文件的相对引用记为 excluded，不阻断运行期图", async () => {
    const root = await newRepo({
      "a.ts": 'import "./b.js";\n',
      "b.d.ts": "export const b: number;\n",
    });
    const result = await runDepCycles(await contextOf(root));
    assert.equal(result.status, undefined);
    assert.deepEqual(result.issues, []);
    assert.deepEqual(result.facts?.["excludedRefs"], ["a.ts:1 ./b.js → b.d.ts（declaration）"]);
  });

  it("指向 test/ 的相对引用记为 excluded，不阻断运行期图", async () => {
    const root = await newRepo({
      "a.ts": 'import "./test/helper.ts";\n',
      "test/helper.ts": "export const helper = 1;\n",
    });
    const result = await runDepCycles(await contextOf(root));
    assert.deepEqual(result.issues, []);
    assert.equal(result.status, undefined);
    assert.deepEqual(
      result.facts,
      cycleFacts({
        files: 1,
        excluded: 1,
        excludedRefs: ["a.ts:1 ./test/helper.ts → test/helper.ts（test-path）"],
      }),
    );
  });

  it("零候选不能静默打绿", async () => {
    const root = await newRepo({ "package.json": "{}\n" });
    const result = await runDepCycles(await contextOf(root));
    assert.equal(result.status, NO_EVIDENCE);
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      ["no-evidence:candidates"],
    );
    assert.equal(result.facts?.["files"], 0);
  });

  it("cycleAllowances 非数组/单元素/重复/空白理由都判配置无证据", async () => {
    const root = await newRepo({
      "a.ts": 'import "./b.ts";\n',
      "b.ts": 'import "./a.ts";\n',
    });
    const cases: readonly unknown[] = [
      {},
      [{ files: ["a.ts"], reason: "理由充分" }],
      [{ files: ["a.ts", "a.ts"], reason: "理由充分" }],
      [{ files: ["a.ts", "b.ts"], reason: "   " }],
    ];
    for (const raw of cases) {
      // type-escape: 这些对象故意不符合 CycleAllowance 的运行期契约，用来验证配置校验不会崩。
      const cycleAllowances = raw as readonly CycleAllowance[];
      // oxlint-disable-next-line eslint/no-await-in-loop -- 逐项验证配置错误，串行构造上下文更容易定位失败项
      const result = await runDepCycles(await contextOf(root, { cycleAllowances }));
      assert.equal(result.status, NO_EVIDENCE);
      assert.deepEqual(
        result.issues.map((issue) => issue.id),
        ["no-evidence:config:cycle-allowances"],
      );
    }
  });

  it("带 @tps/soft 的普通字符串不生效，且仍有环命中", async () => {
    const root = await newRepo({
      "a.ts": 'import "./b.ts";\n',
      "b.ts": 'const marker = "@tps/soft 分层例外";\nimport "./a.ts";\n',
    });
    const result = await runDepCycles(await contextOf(root));
    assert.equal(result.issues.length, 1);
    assert.deepEqual(
      result.facts,
      cycleFacts({
        files: 2,
        cycles: 1,
        softRejected: 1,
        softRejectedRefs: [
          "b.ts:2 ./a.ts（带 @tps/soft 的上一行必须是整行注释，且标记后要有非空理由）",
        ],
      }),
    );
  });

  it("块注释结束后还有代码时不算整行注释", async () => {
    const root = await newRepo({
      "a.ts": 'import "./b.ts";\n',
      "b.ts": '/* @tps/soft 分层例外 */ const marker = 1;\nimport "./a.ts";\n',
    });
    const result = await runDepCycles(await contextOf(root));
    assert.equal(result.issues.length, 1);
    assert.equal(result.facts?.["softRejected"], 1);
    assert.deepEqual(result.facts["softRejectedRefs"], [
      "b.ts:2 ./a.ts（带 @tps/soft 的上一行必须是整行注释，且标记后要有非空理由）",
    ]);
  });

  it("soft 理由不足 4 个字符时不生效，且被记录", async () => {
    const root = await newRepo({
      "a.ts": 'import "./b.ts";\n',
      "b.ts": '// @tps/soft: abc\nimport "./a.ts";\n',
    });
    const result = await runDepCycles(await contextOf(root));
    assert.equal(result.issues.length, 1);
    assert.equal(result.facts?.["softRejected"], 1);
    assert.deepEqual(result.facts["softRejectedRefs"], [
      "b.ts:2 ./a.ts（带 @tps/soft 的上一行必须是整行注释，且标记后要有非空理由）",
    ]);
  });

  it("import 行尾的 soft 与 @tps/softly 都不生效，但会被记录", async () => {
    const root = await newRepo({
      "a.ts": 'import "./b.ts";\n',
      "b.ts": 'import "./a.ts"; // @tps/soft 分层例外\n',
    });
    const result = await runDepCycles(await contextOf(root));
    assert.equal(result.issues.length, 1);
    assert.equal(result.facts?.["softRejected"], 1);
    assert.deepEqual(result.facts["softRejectedRefs"], [
      "b.ts:1 ./a.ts（soft 必须写在说明符上一行，不能写在 import 行尾）",
    ]);

    const root2 = await newRepo({
      "a.ts": 'import "./b.ts";\n',
      "b.ts": '// @tps/softly 分层例外\nimport "./a.ts";\n',
    });
    const result2 = await runDepCycles(await contextOf(root2));
    assert.equal(result2.issues.length, 1);
    assert.equal(result2.facts?.["softRejected"], 1);
  });

  it("真实环路径不伪造 SCC 内不存在的边", async () => {
    const root = await newRepo({
      "a.ts": 'import "./b.ts";\nimport "./c.ts";\n',
      "b.ts": 'import "./a.ts";\n',
      "c.ts": 'import "./a.ts";\n',
    });
    const result = await runDepCycles(await contextOf(root));
    const [issue] = result.issues;
    assert.ok(issue !== undefined);
    assert.match(issue.message, /实际环：a\.ts → b\.ts → a\.ts/u);
    assert.doesNotMatch(issue.message, /b\.ts → c\.ts/u);
  });

  it("环 ID 对逗号文件名做可逆编码，两个 SCC 不碰撞", async () => {
    const root = await newRepo({
      "a,b.ts": 'import "./x.ts";\n',
      "x.ts": 'import "./a,b.ts";\n',
      "a.ts": 'import "./b.ts";\n',
      "b.ts": 'import "./a.ts";\n',
    });
    const result = await runDepCycles(await contextOf(root));
    const ids = result.issues.map((issue) => issue.id);
    assert.equal(new Set(ids).size, 2);
    assert.ok(ids.some((id) => id.includes("a%2Cb.ts")));
  });

  it("未使用的 cycleAllowances 被记录，而不是静默留在配置里", async () => {
    const root = await newRepo({
      "a.ts": "export const a = 1;\n",
      "b.ts": "export const b = 1;\n",
    });
    const result = await runDepCycles(
      await contextOf(root, {
        cycleAllowances: [{ files: ["a.ts", "b.ts"], reason: "理由充分" }],
      }),
    );
    assert.deepEqual(result.issues, []);
    assert.deepEqual(
      result.facts,
      cycleFacts({
        files: 2,
        unusedAllowances: ["a.ts ↔ b.ts（理由充分）"],
      }),
    );
    assert.ok(result.notes.some((note) => note.includes("未被当前图使用")));
  });

  it("路径非法、非字符串成员与绝对路径都按配置无证据处理", async () => {
    const root = await newRepo({
      "a.ts": 'import "./b.ts";\n',
      "b.ts": 'import "./a.ts";\n',
    });
    const cases: readonly unknown[] = [
      [{ files: ["/abs.ts", "b.ts"], reason: "理由充分" }],
      [{ files: [String.raw`a\b.ts`, "b.ts"], reason: "理由充分" }],
      [{ files: ["a.ts", "../b.ts"], reason: "理由充分" }],
      [{ files: ["a.ts", 1], reason: "理由充分" }],
    ];
    for (const raw of cases) {
      // type-escape: 这些对象故意不符合 CycleAllowance 的运行期契约，用来验证绝对路径、反斜杠与类型错误。
      const cycleAllowances = raw as readonly CycleAllowance[];
      // oxlint-disable-next-line eslint/no-await-in-loop -- 逐项验证配置错误，串行构造上下文更容易定位失败项
      const result = await runDepCycles(await contextOf(root, { cycleAllowances }));
      assert.equal(result.status, NO_EVIDENCE);
      assert.deepEqual(
        result.issues.map((issue) => issue.id),
        ["no-evidence:config:cycle-allowances"],
      );
    }
  });

  it("模块引用遍历抛错时折成扫描无证据", async () => {
    const body = new Proxy([], {
      get(target, property, receiver) {
        if (property === Symbol.iterator) {
          return () => {
            throw new Error("body iterator failed");
          };
        }
        return Reflect.get(target, property, receiver) as unknown;
      },
    });
    const ast = { type: "Program", body };
    const root = await newRepo({ "a.ts": "" });
    const result = await runDepCycles(await contextOf(root, { parseAst: () => ast }));
    assert.equal(result.status, NO_EVIDENCE);
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      ["no-evidence:scan:a.ts"],
    );
    assert.deepEqual(result.facts, cycleFacts({ files: 1, scanFailures: 1, unparsed: 1 }));
  });

  it("深链用迭代 Tarjan，不依赖调用栈", async () => {
    const depth = 12_000;
    const files = Array.from({ length: depth }, (unused, index) => {
      // oxlint-disable-next-line typescript/no-meaningless-void-operator -- 明确丢弃未使用的回调参数
      void unused;
      return `a${String(index)}.ts`;
    });
    const read = (relativePath: string): Promise<string> => {
      const index = Number(relativePath.slice(1, -3));
      return Promise.resolve(
        index + 1 < depth ? `import "./a${String(index + 1)}.ts";\n` : "export const end = 1;\n",
      );
    };
    const root = await newRepo({});
    const result = await runDepCycles(await contextOf(root, { files, read }));
    assert.deepEqual(result.issues, []);
    assert.equal(result.facts?.["files"], depth);
  });
});

describe("secrets 密钥", () => {
  const AWS = ["AKIA", "ABCDEFGHIJKLMNOP"].join("");
  const GITHUB = `ghp_${"a".repeat(30)}`;
  const GOOGLE = `AIza${"b".repeat(35)}`;
  const SLACK = `xoxb-${"1".repeat(10)}`;

  it("通过样本：干净源码与样例文件的明确占位都不报", async () => {
    const root = await newRepo({
      "lib/a.ts": "const ok = 1;\n",
      "notes.md": 'password: "placeholder"\n',
      ".env.example": ["TOKEN=<your-token>\nAPI=", "${", "API_KEY}", "\n"].join(""),
      "image.png": ["AKIA", "ABCDEFGHIJKLMNOP", "\n"].join(""),
    });
    const result = await runSecrets(await contextOf(root));
    assert.deepEqual(result.issues, []);
    assert.deepEqual(result.notes, ["已检查样例文件 .env.example 的占位", NOTE_SCAN]);
    assert.deepEqual(result.facts, { files: 4, errors: 0 });
  });

  it("失败样本：每类规则各点名一条，注释与 gates-allow 豁免生效", async () => {
    const root = await newRepo({
      "config.ts": `${[
        ["// -----BEGIN", "RSA PRIVATE KEY-----"].join(" "),
        concat('const key = "-----BEGIN ', "RSA PRIVATE KEY-----", '";'),
        `const aws = "${AWS}";`,
        `const gh = "${GITHUB}";`,
        `const google = "${GOOGLE}";`,
        `const slack = "${SLACK}";`,
        `const url = "${["postgres", "//user:pass@host/db"].join(":")}";`,
        PASSWORD_SAMPLE,
        `const waived = "${AWS}"; // gates-allow: 文档示例`,
        `const short = "${AWS}"; // gates-allow:`,
      ].join("\n")}\n`,
    });
    const result = await runSecrets(await contextOf(root));
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      [
        "private-key:config.ts:2",
        "aws-key:config.ts:3",
        "github-token:config.ts:4",
        "google-key:config.ts:5",
        "slack-token:config.ts:6",
        "url-credential:config.ts:7",
        "assigned-secret:config.ts:8",
        "aws-key:config.ts:10",
      ],
    );
    assert.equal(result.issues[0]?.message, "私钥块不得入库");
  });

  it("运行期 .env* 直接点名，样例文件的值必须是占位", async () => {
    const root = await newRepo({
      ".env": "TOKEN=real\n",
      ".env.local": "TOKEN=real\n",
      ".env.md": "# 文档\n",
      ".env.sample": "API_KEY=realsecret123\n",
    });
    const result = await runSecrets(await contextOf(root));
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      ["runtime-env:.env", "runtime-env:.env.local", "sample-value:.env.sample:1"],
    );
    assert.deepEqual(result.notes, ["已检查样例文件 .env.sample 的占位", NOTE_SCAN]);
  });

  it("占位值矩阵全部放过（不因 x 串、花括号占位与常见占位词误报）", async () => {
    const values = [
      "<placeholder-value>",
      ["${", "PLACEHOLDER_VALUE}"].join(""),
      "xxxxxxxxxxxx",
      "your_secret_value",
      "changeme-please",
      "EXAMPLE_VALUE",
      "placeholder-value",
      "dummy-value-123",
      "test-value-123",
      "todo-value-123",
      "none-value-123",
      "null-value-123",
      "undefined-value",
      "sample-value-123",
    ];
    const root = await newRepo({
      "secrets.ts": `${values.map((value) => `password = "${value}";`).join("\n")}\n`,
    });
    const result = await runSecrets(await contextOf(root));
    assert.deepEqual(result.issues, []);
  });

  it("gates 目录与不可扫描文件跳过，读失败点名而不是静默", async () => {
    const root = await newRepo({
      "lib/gates/x.ts": `${PASSWORD_SAMPLE}\n`,
      "scripts/gates/y.mjs": `${PASSWORD_SAMPLE}\n`,
    });
    const read = (relativePath: string): Promise<string> => {
      if (relativePath === "broken.ts") {
        return Promise.reject(new Error(READ_FAILED));
      }
      return readRepoFile(root, relativePath);
    };
    const result = await runSecrets(
      await contextOf(root, {
        files: ["lib/gates/x.ts", "scripts/gates/y.mjs", "broken.ts", "image.png"],
        read,
      }),
    );
    assert.deepEqual(result.issues, [
      {
        id: "no-evidence:read:broken.ts",
        file: "broken.ts",
        message: "读不到源码，本次密钥扫描不完整",
      },
    ]);
    assert.deepEqual(result.notes, [NOTE_SCAN]);
    assert.deepEqual(result.facts, { files: 4, errors: 1 });
  });
});

describe("orphans 孤儿源码", () => {
  it("通过样本：入口可达的源码不留孤儿", async () => {
    const root = await newRepo({
      "host.ts": IMPORT_LIB_A,
      "lib/a.ts": EXPORT_A,
    });
    const result = await runOrphans(await contextOf(root, { entries: ["host.ts"] }));
    assert.deepEqual(result.issues, []);
    assert.deepEqual(result.notes, [NOTE_REACH, "分类：代码 1、声明 0、资产 0"]);
    assert.deepEqual(result.facts, { code: 1, declaration: 0, asset: 0 });
  });

  it("入口链上的解析失败判 no-evidence，并保留已到达的文件", async () => {
    const root = await newRepo({
      "host.ts": 'import "./bad.ts";\n',
      "bad.ts": "const x = ;\n",
    });
    const result = await runOrphans(await contextOf(root, { entries: ["host.ts"] }));
    assert.equal(result.status, NO_EVIDENCE);
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      ["no-evidence:parse:bad.ts"],
    );
    assert.ok(result.facts !== undefined);
    assert.equal(result.facts["unparsed"], 1);
  });

  it("失败样本：没有任何入口到达的源码逐个点名", async () => {
    const root = await newRepo({
      "host.ts": IMPORT_LIB_A,
      "lib/a.ts": "",
      "lib/b.ts": "",
    });
    const result = await runOrphans(await contextOf(root, { entries: ["host.ts"] }));
    assert.deepEqual(result.issues, [
      { id: "orphan:lib/b.ts", file: "lib/b.ts", message: "没有任何入口能到达这个文件" },
    ]);
    assert.deepEqual(result.notes, [NOTE_REACH, "分类：代码 2、声明 0、资产 0"]);
  });

  it("入口缺失与声明/资产分类各记一笔", async () => {
    const root = await newRepo({
      "lib/a.d.ts": "declare const a: 1;\n",
      "lib/b.txt": "",
      "lib/c.ts": "",
      "test/x.ts": "",
      "lib/test/y.ts": "",
      "root.ts": "",
    });
    const result = await runOrphans(await contextOf(root, { entries: ["missing.ts"] }));
    assert.equal(result.status, NO_EVIDENCE);
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      ["entry-missing:missing.ts"],
    );
    assert.deepEqual(result.notes, ["从 1 个入口到达 0 个文件", "分类：代码 1、声明 1、资产 1"]);
    assert.deepEqual(result.facts, { code: 1, declaration: 1, asset: 1 });
  });

  it(".js 说明符映射回源码、目录 index 与 tsx 都能到达", async () => {
    const root = await newRepo({
      "host.ts": 'import "./lib/a.js";\nimport "./lib";\n',
      "lib/a.ts": 'import "./b.tsx";\n',
      "lib/b.tsx": "",
      "lib/index.ts": "",
    });
    const result = await runOrphans(await contextOf(root, { entries: ["host.ts"] }));
    assert.deepEqual(result.issues, []);
    assert.deepEqual(result.notes, ["从 1 个入口到达 4 个文件", "分类：代码 3、声明 0、资产 0"]);
  });

  it("非相对说明符不建边，.mjs 入口可以入队", async () => {
    const root = await newRepo({
      "entry.mjs": 'import "node:fs";\nimport "./lib/a.ts";\n',
      "lib/a.ts": "",
    });
    const result = await runOrphans(await contextOf(root, { entries: ["entry.mjs"] }));
    assert.deepEqual(result.issues, []);
    assert.deepEqual(result.notes, [NOTE_REACH, "分类：代码 1、声明 0、资产 0"]);
  });

  it("读不到入口链上的源码时判无证据，且不误报孤儿", async () => {
    const root = await newRepo({
      "host.ts": 'import "./lib/a.ts";\nimport "./lib/b.ts";\n',
      "lib/a.ts": "",
      "lib/b.ts": "",
    });
    const read = (relativePath: string): Promise<string> => {
      if (relativePath === "lib/a.ts") {
        return Promise.reject(new Error(READ_FAILED));
      }
      return readRepoFile(root, relativePath);
    };
    const result = await runOrphans(
      await contextOf(root, {
        files: ["host.ts", "lib/a.ts", "lib/b.ts"],
        entries: ["host.ts"],
        read,
      }),
    );
    assert.deepEqual(result.issues, [
      {
        id: "no-evidence:read:lib/a.ts",
        file: "lib/a.ts",
        message: "读不到源码，入口可达性不完整",
      },
    ]);
    assert.equal(result.status, NO_EVIDENCE);
    assert.deepEqual(result.notes, [
      "从 1 个入口到达 3 个文件",
      "分类：代码 2、声明 0、资产 0",
      "1 个文件解析失败，本次检查的结论不完整",
    ]);
    assert.equal(result.facts?.["unparsed"], 1);
  });

  it("orphanRoots 给空串时根级文件也纳入候选", async () => {
    const root = await newRepo({
      "host.ts": IMPORT_LIB_A,
      "lib/a.ts": "",
      "root.ts": "",
    });
    const result = await runOrphans(
      await contextOf(root, { entries: ["host.ts"], orphanRoots: [""] }),
    );
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      ["orphan:root.ts"],
    );
    assert.deepEqual(result.notes, [NOTE_REACH, "分类：代码 3、声明 0、资产 0"]);
  });
});

const BORDER_COLOR = "border-color";
const BACKGROUND_DECL = "  background:";
const BACKGROUND_FFF_LITERAL = "背景色字面量 #fff（literal）未走主题 token";

const at = (line: string, needle: string): string =>
  colorContextOf(line, line.indexOf(needle) + 1).property;
const windowAt = (lines: readonly string[], lineIndex: number, needle: string): string =>
  windowContextOf(lines, lineIndex, (lines[lineIndex] ?? "").indexOf(needle) + 1).property;
const colorPairs = (source: string): readonly (readonly [string, string])[] =>
  scanColors(source).map((match) => [match.value, match.property] as const);
const classAt = (line: string, needle: string): string | null =>
  colorContextOf(line, line.indexOf(needle) + 1).classToken;
const token = (line: string, needle: string): boolean =>
  isTokenFallback(line, line.indexOf(needle) + 1);
const url = (line: string, needle: string): boolean => isInsideUrl(line, line.indexOf(needle) + 1);

describe("颜色属性语境", () => {
  it("normalizeProperty 去掉声明关键字、成员前缀与引号", () => {
    assert.equal(normalizeProperty(" const background "), "background");
    assert.equal(normalizeProperty("public readonly backgroundColor"), "backgroundColor");
    assert.equal(normalizeProperty("props?.backgroundColor"), "backgroundColor");
    assert.equal(normalizeProperty("this.background"), "background");
    assert.equal(normalizeProperty('"background-color"'), "background-color");
    assert.equal(normalizeProperty('"meta.background"'), "meta.background");
    assert.equal(normalizeProperty('style["backgroundColor"]'), "backgroundColor");
    assert.equal(normalizeProperty("<Box bg"), "bg");
    assert.equal(normalizeProperty(String.raw`\nbackground`), "background");
    assert.equal(normalizeProperty("--brand"), "--brand");
    assert.equal(normalizeProperty(""), "");
  });

  it("背景属性只认 background 家族与 bg/bgColor", () => {
    for (const property of [
      "background",
      "background-color",
      "backgroundColor",
      "background-image",
      "backgroundImage",
      "bg",
      "bgColor",
      "BACKGROUND",
    ]) {
      assert.equal(isBackgroundProperty(property), true, property);
    }
    for (const property of [
      BORDER_COLOR,
      "boxShadow",
      "color",
      "--background",
      "backgroundPosition",
      "",
    ]) {
      assert.equal(isBackgroundProperty(property), false, property);
    }
  });

  it("contextOf 按列号找回 CSS / JS / 样式字符串宿主", () => {
    assert.equal(at("background: #fff", "#fff"), "background");
    assert.equal(at("border-color: #000; background: #fff", "#fff"), "background");
    assert.equal(at("border-color: #000; background: #fff", "#000"), BORDER_COLOR);
    assert.equal(at("box-shadow: 0 0 2px #000", "#000"), "box-shadow");
    assert.equal(at('{ background: "#fff", boxShadow: "0 0 2px #000" }', "#fff"), "background");
    assert.equal(at('{ background: "#fff", boxShadow: "0 0 2px #000" }', "#000"), "boxShadow");
    assert.equal(at('const background = "#fff"', "#fff"), "background");
    assert.equal(at('const background: string = "#fff"', "#fff"), "background");
    assert.equal(at('const bg = "#fff"', "#fff"), "bg");
    assert.equal(at('const u = "/assets/backgrounds/x.svg", c = "#fff"', "#fff"), "");
    assert.equal(at('const s = "background:#fff"', "#fff"), "");
    assert.equal(at('const s = "hello #fff"', "#fff"), "");
    assert.equal(at(String.raw`const s = "a\"b #fff"`, "#fff"), "");
    assert.equal(at(String.raw`const s = "a\"b"; background: #fff`, "#fff"), "background");
    assert.equal(at('const s = "x" + "#fff"', "#fff"), "");
    assert.equal(at("foo(#fff)", "#fff"), "");
    assert.equal(at('logger.info("background: #fff")', "#fff"), "");
    assert.equal(at('aria-label="background: #fff"', "#fff"), "");
    assert.equal(at('obj.background === "#fff"', "#fff"), "");
    assert.equal(at("border-color:var(--dsw-alias-bg-layer-1,#fff)", "#fff"), BORDER_COLOR);
    assert.equal(at("background: var(--x, #fff)", "#fff"), "background");
    assert.equal(at("--background: #fff", "#fff"), "--background");
    assert.equal(at('style={{ backgroundColor: "#fff" }}', "#fff"), "backgroundColor");
    // JSX / JS 的 camelCase 样式键按 kebab 别名查表，报告里保留原键名。
    assert.equal(at('style={{ borderColor: "#fff" }}', "#fff"), "borderColor");
    assert.equal(at('style={{ borderTopColor: "#fff" }}', "#fff"), "borderTopColor");
    assert.equal(at('{ borderRadius: "#fff" }', "#fff"), "");
    assert.equal(at('background: url("/x") #fff', "#fff"), "background");
    assert.equal(at("a:hover{background:#fff}", "#fff"), "background");
    assert.equal(at("@media (hover:hover){.x{background:#fff}}", "#fff"), "background");
    assert.equal(at('foo("#fff")', "#fff"), "");
    assert.equal(at("foo); background: #fff", "#fff"), "background");
    assert.equal(at("foo]; background: #fff", "#fff"), "background");
    assert.equal(at("foo(bar #fff)", "#fff"), "");
    assert.equal(at("background: url([#fff])", "#fff"), "background");
    // 只有明确的样式宿主才认字符串内容；裸字符串、日志、aria、比较都不认。
    assert.equal(at("const s = `background:#fff`", "#fff"), "");
    assert.equal(at("const s = 'background:#fff'", "#fff"), "");
    assert.equal(at('css("background:#fff")', "#fff"), "background");
    // `css` / `styled.div` 只是普通参数时，后续普通字符串不能被当成标签模板。
    assert.equal(at('foo(css, "background:#fff")', "#fff"), "");
    assert.equal(at('foo(styled.div, "background:#fff")', "#fff"), "");
    assert.equal(at('style="background:#fff"', "#fff"), "background");
    assert.equal(at("const css = `background:#fff`", "#fff"), "background");
    assert.equal(at("const style = `background:#fff`", "#fff"), "background");
    assert.equal(at("const styles = `background:#fff`", "#fff"), "background");
    assert.equal(at("const x = css`background:#fff`", "#fff"), "background");
    assert.equal(at("const x = keyframes`{from{color:#fff}}`", "#fff"), "color");
    assert.equal(at("const x = <style>{`background:#fff`}</style>", "#fff"), "background");
    assert.equal(at("const x = <style jsx>{`background:#fff`}</style>", "#fff"), "background");
    assert.equal(at('const x = <style>{"background:#fff"}</style>', "#fff"), "background");
    assert.equal(at("const x = foo.css`background:#fff`", "#fff"), "");
    assert.equal(at("const x = foo.styled.div`background:#fff`", "#fff"), "");
    assert.equal(at("const x = foo.String.raw`background:#fff`", "#fff"), "");
    // `String.raw` 仅在明确样式宿主的赋值右值里继承宿主；普通变量仍是普通串。
    assert.equal(at("const CSS = String.raw`background:#fff`", "#fff"), "background");
    assert.equal(at("const note = String.raw`background:#fff`", "#fff"), "");
    assert.equal(at("const x = { style: String.raw`background:#fff` }", "#fff"), "background");
    assert.equal(at("const x = { note: String.raw`background:#fff` }", "#fff"), "");
    // styled.div.attrs(...) 仍是一个 styled 组件，后面的模板串是 CSS。
    assert.equal(
      at('const x = styled.div.attrs({ role: "x" })`background:#fff`', "#fff"),
      "background",
    );
    assert.equal(
      at('const x = styled.div.attrs({ role: "x" }).withConfig({})`background:#fff`', "#fff"),
      "background",
    );
    assert.equal(
      at("const x = styled.div.attrs({ onClick: () => {} })`background:#fff`", "#fff"),
      "background",
    );
    assert.equal(
      at('const x = styled.div.attrs((props) => ({ role: "x" }))`background:#fff`', "#fff"),
      "background",
    );
    // CSS 块注释不是样式声明；注释里的颜色在模板与内联 style 里都不能报。
    assert.deepEqual(scanColors("const x = css`/* color: #fff */`;"), []);
    assert.deepEqual(scanColors("const x = css`\n  // color: #fff\n`;"), []);
    assert.deepEqual(scanColors('<div style="/* color: #fff */" />'), []);
    // 模板插值里的颜色按模板内最近的 CSS 属性归位；没有属性的插值不报。
    /* oxlint-disable no-template-curly-in-string -- 测试字符串刻意包含模板插值文本 */
    assert.deepEqual(
      scanColors('const x = css`color: ${cond ? "#fff" : "#000"};`;').map(
        (match) => match.property,
      ),
      ["color", "color"],
    );
    assert.deepEqual(scanColors('const x = css`${cond ? "#fff" : "#000"}`;'), []);
    /* oxlint-enable no-template-curly-in-string */
    const cssSource = ["--brand: #ff0000;", "background: #00ff00"].join("\n");
    assert.equal(at(`const css = \`${cssSource}\``, "#ff0000"), "--brand");
    assert.equal(at(`const css = \`${cssSource}\``, "#00ff00"), "background");
    // 变量名本身就是宿主：`_CSS` 后缀与 CSS 数组的后续元素同样要保留内容。
    assert.equal(at("const ROW_CSS = `--brand:#ff0000;`", "#ff0000"), "--brand");
    assert.equal(at('const cssText = "background: #fff"', "#fff"), "background");
    assert.equal(at('const styleText = "background: #fff"', "#fff"), "background");
    // DOM 命令式样式：方括号键、setProperty / setAttribute 的第二个参数。
    assert.equal(at('el.style["background"] = "#fff"', "#fff"), "background");
    assert.equal(at('el.style["--brand"] = "#fff"', "#fff"), "--brand");
    assert.equal(at('el.style.setProperty("background", "#fff")', "#fff"), "background");
    assert.equal(at('el.style.setProperty("--brand", "#fff")', "#fff"), "--brand");
    assert.equal(at('el.setAttribute("style", "background: #fff")', "#fff"), "background");
    assert.equal(classAt('el.setAttribute("class", "bg-[#fff]")', "#fff"), "bg-[");
    assert.equal(at('el.style.cssText += "background: #fff"', "#fff"), "background");
    assert.equal(classAt('el.className += " bg-[#fff]"', "#fff"), "bg-[");
    assert.equal(at('cache["color"] = "#fff"', "#fff"), "");
    assert.equal(at('const classNames = "bg-[#fff]"', "#fff"), "");
    assert.equal(at('const CARD_STYLE = "background: #fff"', "#fff"), "background");
    const arrayCss = [
      "const THEME_CSS = [",
      '  ":root{--brand:#ff0000}",',
      '  "body{background:#00ff00}",',
      "];",
    ].join("\n");
    assert.equal(windowAt(arrayCss.split("\n"), 1, "#ff0000"), "--brand");
    assert.equal(windowAt(arrayCss.split("\n"), 2, "#00ff00"), "background");
    // 非样式模板串（哪怕跨行、内容像 CSS）整段抹空。
    assert.equal(at("const note = `用户提示：background: #ff0000`", "#ff0000"), "");
  });

  it("jsx 条件宿主与跨行调用参数：className / style / css / 数组", () => {
    // className 的字符串被三元 / && / ?? 包住时，宿主仍是外层 className。
    assert.equal(
      classAt('const x = <div className={on ? "bg-[#fff]" : "bg-[#000]"} />;', "#fff"),
      "bg-[",
    );
    assert.equal(classAt('const x = <div className={on && "bg-[#fff]"} />;', "#fff"), "bg-[");
    assert.equal(classAt('const x = <div className={on ?? "bg-[#fff]"} />;', "#fff"), "bg-[");
    // style 的三元对象：对象成员的冒号不是三元冒号。
    assert.equal(
      at('const x = <div style={on ? { background: "#fff" } : undefined} />;', "#fff"),
      "background",
    );
    // 跨行 css(...) 的直接参数字符串，以及同形的普通调用不能误认。
    const cssLines = ["const s = css(", '  "background: #fff"', ");"];
    assert.equal(windowAt(cssLines, 1, "#fff"), "background");
    assert.equal(
      windowContextOf(["const s = cn(", '  "bg-[#fff]"', ");"], 1, 8).classToken,
      "bg-[",
    );
    const ordinary = ["const s = foo(", '  "background: #fff"', ");"];
    assert.deepEqual(scanColors(ordinary.join("\n")), []);
    assert.equal(at('const s = css({ title: "background: #fff" });', "#fff"), "");
    // CSS-in-JS 对象语法：`css({ background: "#fff" })` / `styled.div({ color: "#fff" })`。
    assert.equal(at('const s = css({ background: "#fff" });', "#fff"), "background");
    assert.equal(at('const s = css({ color: "#fff" });', "#fff"), "color");
    assert.deepEqual(scanColors('const s = css({ backgroundImage: "url(#fff)" });'), []);
    assert.equal(at('const s = styled.div({ color: "#fff" });', "#fff"), "color");
    assert.equal(at('const s = styled("div")({ color: "#fff" });', "#fff"), "color");
    assert.equal(
      at('const s = css({ background: cond ? "#fff" : "#000" });', "#fff"),
      "background",
    );
    assert.deepEqual(scanColors('const s = css({ background: foo(cond ? "#fff" : "#000") });'), []);
    // JSX 属性值跨行：`className={{\n "bg..."` 仍按 class 宿主判。
    assert.equal(
      windowContextOf(["const x = <div className={", '  "bg-[#fff]"', "} />;"], 1, 8).classToken,
      "bg-[",
    );
    // 赋值号后换行的直接值仍按变量名 / 属性名识别宿主。
    assert.equal(windowAt(["const background =", '  "#fff";'], 1, "#fff"), "background");
    assert.equal(windowContextOf(["const className =", '  "bg-[#fff]";'], 1, 8).classToken, "bg-[");
    // 赋值换行后的 CSS 数组仍按 CSS 宿主处理。
    const splitArray = ["const THEME_CSS =", "[", '  "--x:#fff",', "];"];
    assert.equal(windowAt(splitArray, 2, "#fff"), "--x");
    // 数组里的对象成员 / 调用参数不是数组的直接元素，不能借外层数组名当 CSS。
    assert.deepEqual(scanColors('const CSS = [{ title: "background: #fff" }];'), []);
    assert.deepEqual(scanColors('const CSS = [foo("background: #fff")];'), []);
    assert.equal(windowAt(['const CSS = [{ background: "#fff" }];'], 0, "#fff"), "background");
    // 同一行 CSS 数组的第二个字符串：宿主看 `[` 前的赋值名，属性看字符串内容。
    const inlineArray = 'const CSS = ["background: #fff", "color: #000"]';
    assert.equal(windowAt([inlineArray], 0, "#fff"), "background");
    assert.equal(windowAt([inlineArray], 0, "#000"), "color");
    // 值换行后的对象成员 / JSX style / 主题自定义属性：宿主在上一条声明行。
    assert.equal(
      windowAt(["const x = <div style={{", '  background: "#fff"', "}} />;"], 1, "#fff"),
      "background",
    );
    assert.equal(
      windowAt(["const x = <div style={{ background:", '  "#fff" }} />;'], 1, "#fff"),
      "background",
    );
    assert.equal(
      windowAt(["const x = {", "  background:", '  "#fff"', "};"], 2, "#fff"),
      "background",
    );
    assert.equal(
      windowAt(["const x = {", '  "background":', '  "#fff"', "};"], 2, "#fff"),
      "background",
    );
    assert.equal(windowAt(["const x = {", "  --brand:", '  "#fff"', "};"], 2, "#fff"), "--brand");
    assert.equal(at('const x = { ["background"]: "#fff" };', "#fff"), "background");
    assert.equal(at('const x = { ["--brand"]: "#fff" };', "#fff"), "--brand");
    assert.equal(at('const x = { [key]: "#fff" };', "#fff"), "");
    // className 模板串跨行：反引号本身不是属性名，宿主由模板起点决定。
    assert.equal(
      windowContextOf(["const x = <div className={`", "  bg-[#fff]", "`} />;"], 1, 7).classToken,
      "bg-[",
    );
    // 条件 / 拼接值在下一行：宿主仍是上一条样式属性。
    assert.equal(windowAt(["background: on ?", '  "#fff" : "#000";'], 1, "#fff"), "background");
    assert.equal(windowAt(["background: on &&", '  "#fff";'], 1, "#fff"), "background");
    // 同一行三元 / 逻辑 / 拼接值：前后两个字符串都归同一个属性。
    assert.equal(windowAt(['background: on ? "#fff" : "#000";'], 0, "#fff"), "background");
    assert.equal(windowAt(['background: on ? "#fff" : "#000";'], 0, "#000"), "background");
    assert.equal(windowAt(['background: fn() ? "#fff" : "#000";'], 0, "#000"), "background");
    assert.equal(windowAt(['background: (cond ? "#fff" : "#000");'], 0, "#fff"), "background");
    assert.equal(windowAt(['background: ("foo" + "#fff");'], 0, "#fff"), "background");
    assert.equal(windowAt(['background: cond && ("#fff");'], 0, "#fff"), "background");
    assert.equal(scanColors('const x = { background: foo(cond ? "#fff" : "#000") };').length, 0);
    assert.equal(scanColors('const x = { background: foo(cond ? "#fff" : "#000") };').length, 0);
    assert.equal(windowAt(['background: "x" + "#fff";'], 0, "#fff"), "background");
  });

  it("class 数组的每个元素都按 class 宿主判定", () => {
    const inline = 'const x = cn(["bg-[#fff]", "text-[#000]"]);';
    assert.deepEqual(
      scanColors(inline).map((match) => match.classToken),
      ["bg-[", "text-["],
    );
    const jsx = 'const x = <div className={cn(["bg-[#fff]"])} />;';
    assert.deepEqual(
      scanColors(jsx).map((match) => match.classToken),
      ["bg-["],
    );
    assert.deepEqual(scanColors('const x = cn(["#fff", "foo"]);'), []);
    const constant = 'const CLASSES = ["bg-[#fff]", "text-[#000]"];';
    assert.deepEqual(
      scanColors(constant).map((match) => match.classToken),
      ["bg-[", "text-["],
    );
    assert.deepEqual(scanColors('const CLASSES = [{ title: "bg-[#fff]" }];'), []);
    assert.deepEqual(scanColors('const CLASSES = [foo("bg-[#fff]")];'), []);
  });

  it("跨行声明窗口：值行沿用上一个未结束声明的属性", () => {
    const lines = [
      ".card {",
      BACKGROUND_DECL,
      "    linear-gradient(",
      "      #fff,",
      "      #000",
      "    ),",
      "    #111;",
      "  border-color:",
      "    #222;",
      "}",
    ];
    assert.equal(windowAt(lines, 3, "#fff"), "background");
    assert.equal(windowAt(lines, 4, "#000"), "background");
    assert.equal(windowAt(lines, 6, "#111"), "background");
    assert.equal(windowAt(lines, 8, "#222"), BORDER_COLOR);
    assert.equal(windowAt(["#fff"], 0, "#fff"), "");
    assert.equal(
      windowContextOf(['className="bg-[#fff]"'], 0, 'className="bg-[#fff]"'.indexOf("#fff") + 1)
        .classToken,
      "bg-[",
    );
  });

  it("跨行声明窗口：顶层分号 / 右花括号结束声明，字符串与成对括号不误判", () => {
    const terminated = [BACKGROUND_DECL, '    "#fff";', "  #000"];
    assert.equal(windowAt(terminated, 2, "#000"), "");
    const closed = [BACKGROUND_DECL, "    #fff", "}", "  #000"];
    assert.equal(windowAt(closed, 3, "#000"), "");
    const nested = [
      BACKGROUND_DECL,
      String.raw`    "a\"b",`,
      "    [",
      "      #fff",
      "    ],",
      "    {",
      "      #000",
      "    },",
      "    #111;",
    ];
    assert.equal(windowAt(nested, 3, "#fff"), "background");
    assert.equal(windowAt(nested, 6, "#000"), "background");
    assert.equal(windowAt(nested, 8, "#111"), "background");
    const strayClosers = [BACKGROUND_DECL, "    )", "    ]", "    #fff;"];
    assert.equal(windowAt(strayClosers, 3, "#fff"), "background");
  });

  it("跨行声明：主题 / 兜底 / URL 与 ASI、逗号、展开", () => {
    assert.equal(windowAt(["--brand:", "  #fff;"], 1, "#fff"), "--brand");
    assert.equal(windowAt(["background: var(--t,", "  #fff);"], 1, "#fff"), "background");
    assert.equal(windowAt(["background: url(", "  #fff);"], 1, "#fff"), "background");
    assert.equal(windowAt(["const background =", "  #fff;"], 1, "#fff"), "background");
    assert.equal(windowAt(["const background = 0", 'log("#fff")'], 1, "#fff"), "");
    assert.equal(windowAt(["background: #fff,", "  #000"], 1, "#000"), "background");
    assert.equal(windowAt(["background: #fff,", "  #000"], 0, "#fff"), "background");
    assert.equal(windowAt(["background: #fff", 'log("#000")'], 1, "#000"), "");
    assert.equal(windowAt(["background: #fff", 'other: "#000"'], 1, "#000"), "");
    assert.equal(windowAt(["background: make(1),", '...other("#fff")'], 1, "#fff"), "");
    assert.equal(isTokenFallbackAt(["background: var(--t,", "  #fff);"], 1, 3), true);
    assert.equal(isInsideUrlAt(["background: url(", "  #fff);"], 1, 3), true);
  });

  it("Tailwind class 只认 class 宿主里的颜色任意值", () => {
    assert.equal(classAt('className="bg-[#fff]"', "#fff"), "bg-[");
    assert.equal(classAt('className="hover:bg-[#fff]"', "#fff"), "hover:bg-[");
    assert.equal(classAt('className="bg-primary text-[#111]"', "#111"), "text-[");
    assert.equal(classAt('className="from-[#111]"', "#111"), "from-[");
    assert.equal(classAt('className="via-[#111]"', "#111"), "via-[");
    assert.equal(classAt('className="to-[#111]"', "#111"), "to-[");
    assert.equal(classAt('className="border-x-[#111]"', "#111"), "border-x-[");
    assert.equal(classAt('className="ring-offset-[#111]"', "#111"), "ring-offset-[");
    assert.equal(classAt('className="decoration-[#111]"', "#111"), "decoration-[");
    assert.equal(classAt('className="placeholder-[#111]"', "#111"), "placeholder-[");
    assert.equal(classAt('className="divide-[#111]"', "#111"), "divide-[");
    assert.equal(classAt('className="bg-[color:var(--x,#fff)]"', "#fff"), "bg-[color:var(--x,");
    assert.equal(classAt('className="!bg-[#fff]"', "#fff"), "!bg-[");
    assert.equal(classAt('className="dark:!bg-[#fff]"', "#fff"), "dark:!bg-[");
    // Tailwind 任意属性语法：`[color:#fff]` / `[background:#fff]` 也是 class。
    assert.equal(classAt('className="[color:#fff]"', "#fff"), "[color:");
    assert.equal(classAt('className="hover:[color:#fff]"', "#fff"), "hover:[color:");
    assert.equal(classAt('className="[background:#fff]"', "#fff"), "[background:");
    assert.equal(classAt('className="[border-color:#fff]"', "#fff"), "[border-color:");
    assert.equal(classAt('className="[border-top-color:#fff]"', "#fff"), "[border-top-color:");
    assert.equal(classAt('className="[border-top:#fff]"', "#fff"), "[border-top:");
    assert.equal(classAt('className="[foo:#fff]"', "#fff"), null);
    assert.equal(classAt('const classes = "bg-[#fff]"', "#fff"), "bg-[");
    assert.equal(classAt("@apply bg-[#fff] text-[#000];", "#fff"), "bg-[");
    assert.equal(classAt("@apply bg-[#fff] text-[#000];", "#000"), "text-[");
    assert.equal(classAt("@apply [background:#fff];", "#fff"), "[background:");
    assert.equal(classAt("&:hover { @apply bg-[#fff]; }", "#fff"), "bg-[");
    assert.equal(classAt("color: red; @apply bg-[#fff];", "#fff"), "bg-[");
    assert.equal(
      scanColors("const x = <style>{`@apply bg-[#fff];`}</style>;")[0]?.classToken,
      "bg-[",
    );
    assert.equal(classAt('className="bg-[red]#fff"', "#fff"), null);
    assert.equal(
      classAt('className="bg-[linear-gradient(#fff, #000)]"', "#fff"),
      "bg-[linear-gradient(",
    );
    assert.equal(
      classAt('className="bg-[linear-gradient(#fff, #000)]"', "#000")?.startsWith(
        "bg-[linear-gradient(",
      ),
      true,
    );
    assert.equal(classAt('const c = cn("bg-[#fff]")', "#fff"), "bg-[");
    assert.equal(classAt('const c = clsx({ "bg-[#fff]": cond })', "#fff"), "bg-[");
    assert.equal(classAt('const c = clsx({ ["bg-[#fff]"]: cond })', "#fff"), "bg-[");
    assert.equal(classAt('const c = clsx("bg-[#fff]")', "#fff"), "bg-[");
    assert.equal(classAt('const c = cva({ base: "bg-[#fff]" })', "#fff"), "bg-[");
    assert.equal(classAt('const c = tv({ base: "bg-[#fff]" })', "#fff"), "bg-[");
    assert.equal(
      classAt('const c = tv({ variants: { color: { primary: "bg-[#fff]" } } })', "#fff"),
      "bg-[",
    );
    assert.equal(classAt('const c = cx("bg-[#fff]")', "#fff"), "bg-[");
    assert.equal(classAt('const c = twJoin("bg-[#fff]")', "#fff"), "bg-[");
    assert.equal(classAt('React.createElement("div", { className: "bg-[#fff]" })', "#fff"), "bg-[");
    assert.equal(at('h("div", { style: { color: "#fff" } })', "#fff"), "color");
    assert.equal(at('foo("div", { style: { color: "#fff" } })', "#fff"), "");
    assert.equal(at('render(<div style={{ color: "#fff" }} />);', "#fff"), "color");
    assert.equal(classAt('render(<div className="bg-[#fff]" />);', "#fff"), "bg-[");
    assert.deepEqual(scanColors('foo(<div />, { color: "#fff" });'), []);
    assert.equal(classAt('const c = cn(foo("bg-[#fff]"))', "#fff"), null);
    assert.equal(classAt('const classNames = "bg-[#fff]"', "#fff"), "bg-[");
    assert.equal(classAt('classList.add("bg-[#fff]")', "#fff"), "bg-[");
    assert.equal(classAt('const s = "linear-gradient(#fff, #000)"', "#fff"), null);
    assert.equal(classAt("const s = 'bg-[#fff]'", "#fff"), null);
    assert.equal(classAt("const s = `bg-[#fff]`", "#fff"), null);
    assert.equal(classAt('const s = "bg-[#fff]"', "#fff"), null);
    assert.equal(isBackgroundClass("bg-["), true);
    assert.equal(isBackgroundClass("hover:bg-["), true);
    assert.equal(isBackgroundClass("text-["), false);
    assert.equal(isBackgroundClass("bg-primary"), false);
  });

  it("跨行 class 调用、styled 对象语法与厂商前缀属性", () => {
    // class 调用的对象 / 数组参数可以跨行；最近未闭合调用仍是 class 宿主。
    assert.equal(classAt('const c = tv({\n  base: "bg-[#fff]"\n})', "#fff"), "bg-[");
    assert.equal(
      classAt('const c = cva({\n  variants: { color: { primary: "bg-[#fff]" } }\n})', "#fff"),
      "bg-[",
    );
    assert.equal(classAt('const c = cn([\n  "bg-[#fff]"\n])', "#fff"), "bg-[");
    assert.equal(classAt('const c = clsx({\n  "bg-[#fff]": cond\n})', "#fff"), "bg-[");
    assert.equal(classAt('const c = cn({\n  "bg-[#fff]": cond\n})', "#fff"), "bg-[");
    // 模板里的 `@apply` 跨行时，class token 由模板起点内容判定。
    assert.equal(classAt("css`@apply\n  bg-[#fff];`", "#fff"), "bg-[");
    assert.equal(classAt("css`@apply\n  [background:#fff];`", "#fff"), "[background:");
    // Tailwind 任意值用下划线表示空格时，#fff_50 仍是一个颜色。
    assert.equal(classAt('className="bg-[#fff_50]"', "#fff"), "bg-[");
    assert.equal(
      classAt('className="bg-[color-mix(in_srgb,#fff_50%,#000)]"', "#fff"),
      "bg-[color-mix(in_srgb,",
    );
    // 命令式 API 的属性名也允许模板字符串。
    assert.equal(at('el.style.setProperty(`background`, "#fff")', "#fff"), "background");
    assert.equal(classAt('el.setAttribute(`class`, "bg-[#fff]")', "#fff"), "bg-[");
    assert.equal(classAt('const c = foo({\n  base: "bg-[#fff]"\n})', "#fff"), null);
    assert.equal(classAt('const c = cn(\n  foo("bg-[#fff]")\n)', "#fff"), null);
    // styled.div.attrs(...) 后面的对象语法也是 CSS，即使 attrs 带嵌套 / 泛型。
    assert.equal(at('styled.div.attrs({ role: "x" })({ color: "#fff" })', "#fff"), "color");
    assert.equal(
      at('styled.div.attrs((props) => ({ role: "x" }))({ color: "#fff" })', "#fff"),
      "color",
    );
    assert.equal(
      at('styled.div.attrs<Props>({ role: "x" }).withConfig({})({ color: "#fff" })', "#fff"),
      "color",
    );
    // 函数调用里的嵌套 JSX 与 props 工厂对象仍按样式宿主判。
    assert.equal(at('render(<div><span style={{ color: "#fff" }} /></div>)', "#fff"), "color");
    assert.equal(at('render(createElement("div", { style: { color: "#fff" } }))', "#fff"), "color");
    assert.deepEqual(scanColors('render(foo({ color: "#fff" }))'), []);
    assert.deepEqual(scanColors('foo(<div />, { color: "#fff" })'), []);
    // 厂商前缀属性按去掉前缀后的 CSS 名查表；报告保留原键名。
    assert.equal(
      at('const x = { "-webkit-text-fill-color": "#fff" }', "#fff"),
      "-webkit-text-fill-color",
    );
    assert.equal(at('const x = { WebkitTextFillColor: "#fff" }', "#fff"), "WebkitTextFillColor");
    assert.equal(at('const x = { "-webkit-text-stroke": "#fff" }', "#fff"), "-webkit-text-stroke");
    assert.equal(at('const x = { WebkitTextStroke: "#fff" }', "#fff"), "WebkitTextStroke");
    assert.equal(
      at('const x = { "-webkit-tap-highlight-color": "#fff" }', "#fff"),
      "-webkit-tap-highlight-color",
    );
    assert.equal(
      at('const x = { WebkitTapHighlightColor: "#fff" }', "#fff"),
      "WebkitTapHighlightColor",
    );
    // 带点的引号键是一个键名，不是成员访问；`meta.background` 不降级成 background。
    assert.deepEqual(scanColors('const o = { "meta.background": "#fff" };'), []);
    // 泛型实参后的标签模板 / JSX 仍是样式宿主；比较运算符的 `<b` 不是 JSX。
    assert.equal(at("const X = styled.div<Props>`color: #fff;`;", "#fff"), "color");
    assert.equal(at("const X = css<Props>`color: #fff;`;", "#fff"), "color");
    assert.equal(at("const X = styled.div<\n  Props\n>`color: #fff;`;", "#fff"), "color");
    assert.equal(at('render(<Component<Props> style={{ color: "#fff" }} />);', "#fff"), "color");
    assert.deepEqual(scanColors('render(a <b, { color: "#fff" });'), []);
    assert.equal(classAt('render(<Component<Props> className="bg-[#fff]" />);', "#fff"), "bg-[");
    assert.equal(at("const x = <style>{css`color: #fff`}</style>;", "#fff"), "color");
    // 泛型调用里的普通对象仍按普通参数挡住；`css` / `cn` / `h` 等宿主照常识别。
    assert.deepEqual(scanColors('foo<Props>({ style: { color: "#fff" } });'), []);
    assert.deepEqual(scanColors('foo < Props > ({ color: "#fff" });'), []);
    assert.equal(at('css<Props>({ color: "#fff" });', "#fff"), "color");
    assert.equal(classAt('cn<Props>("bg-[#fff]");', "#fff"), "bg-[");
    assert.equal(at('h<Props>("div", { style: { color: "#fff" } });', "#fff"), "color");
    assert.equal(at('render<Props>(<div style={{ color: "#fff" }} />);', "#fff"), "color");
    // JSX 自定义属性里的对象不是样式宿主；只有 style / className / class / css 是。
    assert.deepEqual(scanColors('const x = <div styles={{ color: "#fff" }} />;'), []);
    assert.deepEqual(scanColors('const x = <div foo={{ color: "#fff" }} />;'), []);
    assert.deepEqual(scanColors('const x = <Component<Props> styles={{ color: "#fff" }} />;'), []);
    // 属性值数组的每个直接元素都继承属性宿主；调用参数里的字符串不算。
    assert.deepEqual(
      scanColors('const x = { color: ["#fff", "#000"] };').map((item) => item.value),
      ["#fff", "#000"],
    );
    assert.deepEqual(scanColors('foo({ color: ["#fff", "#000"] });'), []);
    // `styles` 对象的字符串值按 CSS 判；函数名恰叫 style 时函数体不是样式对象。
    assert.equal(at('const styles = {\n  root: "background:#fff"\n};', "#fff"), "background");
    assert.deepEqual(scanColors('const style = () => { return "background:#fff"; };'), []);
    assert.deepEqual(scanColors('foo({ style: { color: "#fff" } });'), []);
  });

  it("var 兜底与 url 片段按列号判定", () => {
    assert.equal(token("color: var(--x, #fff)", "#fff"), true);
    assert.equal(token("color: var(--x) #fff", "#fff"), false);
    assert.equal(token("color: var(--x, rgba(0,0,0,.1))", "rgba"), true);
    assert.equal(token("color: var(--x, var(--y, #fff))", "#fff"), true);
    assert.equal(url("background: url(#fff)", "#fff"), true);
    assert.equal(url('background: url("x#fff")', "#fff"), true);
    assert.equal(url("background: url(#fff) #000", "#000"), false);
    assert.equal(url("background: #fff", "#fff"), false);
    assert.equal(url('background: url("a)b#fff")', "#fff"), true);
    assert.equal(url(String.raw`background: url(a\)b#fff)`, "#fff"), true);
    assert.equal(url('content: "url("; background: #fff', "#fff"), false);
    assert.equal(url("background: myurl(#fff)", "#fff"), false);
    assert.equal(token("background: var(--t, linear-gradient(rgb(0 0 0), #fff))", "#fff"), true);
    assert.equal(token('background: var(--t, "a)b" #fff)', "#fff"), true);
    assert.equal(token("background: var(--t, calc(1px + 2px), #fff)", "#fff"), true);
    assert.equal(token("background: var(--t, #fff) #000", "#000"), false);
  });
});

describe("colors 硬编码颜色", () => {
  it("通过样本：干净文件与注释里的颜色都不报", async () => {
    const root = await newRepo({
      "lib/a.ts": "const color = theme.brand;\n// #ff0000 只出现在注释\n",
      "notes.md": "#ff0000\n",
    });
    const result = await runColors(await contextOf(root));
    assert.deepEqual(result.issues, []);
    assert.deepEqual(result.notes, ["共 0 处颜色字面量"]);
    assert.deepEqual(result.counts, { "theme-definition": 0, "token-fallback": 0, literal: 0 });
  });

  it("失败样本：主题定义只记账，token 兜底与纯字面量各记 issue", async () => {
    const root = await newRepo({
      "theme.css": `${[
        "  --brand: #ff0000;",
        "color: var(--brand, #00ff00);",
        "color: #123456;",
        "background: rgb(0, 0, 0);",
        "/* #abcdef */",
        "color: #fff;",
      ].join("\n")}\n`,
    });
    const result = await runColors(await contextOf(root));
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      [
        "colors:theme.css:2:21:#00ff00",
        "colors:theme.css:3:8:#123456",
        "colors:theme.css:4:13:rgb(0, 0, 0)",
        "colors:theme.css:6:8:#fff",
      ],
    );
    assert.deepEqual(
      result.issues.map((issue) => issue.message),
      [
        "颜色含硬编码兜底 #00ff00（token-fallback）",
        "颜色字面量 #123456（literal）未走主题 token",
        "颜色字面量 rgb(0, 0, 0)（literal）未走主题 token",
        "颜色字面量 #fff（literal）未走主题 token",
      ],
    );
    assert.deepEqual(result.counts, { "theme-definition": 1, "token-fallback": 1, literal: 3 });
    assert.deepEqual(result.notes, ["共 5 处颜色字面量"]);
  });

  it("动态模板与嵌套函数的颜色函数不算字面量", async () => {
    const open = `${String.fromCodePoint(36)}{`;
    const root = await newRepo({
      "lib/a.ts": [
        `const a = \`background: rgba(${open}r}, ${open}g}, ${open}b}, 1)\`;`,
        'const b = { background: "rgba(var(--x), .5)" };',
        'const c = { background: "rgba(0,0,0,.5)" };',
      ].join("\n"),
    });
    const result = await runColors(await contextOf(root));
    assert.deepEqual(
      result.issues.map((issue) => issue.message),
      ["颜色字面量 rgba(0,0,0,.5)（literal）未走主题 token"],
    );
    assert.deepEqual(result.counts, { "theme-definition": 0, "token-fallback": 0, literal: 1 });
  });

  it("静态 oklch / color() 命中，动态参数不命中", async () => {
    const root = await newRepo({
      "lib/a.ts": [
        'const a = { color: "oklch(0.7 0.1 200)" };',
        'const b = { color: "color(display-p3 1 0 0)" };',
        'const c = { color: "oklch(var(--x))" };',
        'const d = { color: "color(display-p3 var(--x))" };',
        'const e = { color: "Color(value: string)" };',
        'const f = { color: "color(display-p3 #fff)" };',
        'const g = { color: "theme.color(red)" };',
      ].join("\n"),
    });
    const result = await runColors(await contextOf(root));
    assert.deepEqual(
      result.issues.map((issue) => issue.message),
      [
        "颜色字面量 oklch(0.7 0.1 200)（literal）未走主题 token",
        "颜色字面量 color(display-p3 1 0 0)（literal）未走主题 token",
        "颜色字面量 color(display-p3 #fff)（literal）未走主题 token",
      ],
    );
    assert.deepEqual(result.counts, { "theme-definition": 0, "token-fallback": 0, literal: 3 });
  });

  /* oxlint-disable no-template-curly-in-string -- 测试夹具刻意包含模板插值文本 */
  it("词法边界：hex 后缀、函数左边界、跨行参数与相对颜色按 CSS 语义判定", () => {
    assert.deepEqual(
      scanColors("background: #fff;", ["background: #000;"], { allowBareNamed: true }).map(
        (match) => match.value,
      ),
      ["#000"],
    );
    assert.deepEqual(colorValues("background: #aabbcc;"), ["#aabbcc"]);
    assert.deepEqual(colorValues("background: #abcxyz;"), []);
    assert.deepEqual(colorValues("background: #12345;"), []);
    assert.deepEqual(colorValues("background: #abc;"), ["#abc"]);
    assert.deepEqual(colorValues("background: rgb(\n  1, 2, 3\n);"), ["rgb( 1, 2, 3 )"]);
    assert.deepEqual(colorValues("background: myrgb(1, 2, 3);"), []);
    assert.deepEqual(colorValues("background: 颜色rgb(1, 2, 3);"), []);
    assert.deepEqual(colorValues("background: 颜色red;"), []);
    assert.deepEqual(colorValues("color: obj.hsl(1, 2, 3);"), []);
    assert.deepEqual(colorValues("background: COLOR(display-p3 1 0 0);"), [
      "COLOR(display-p3 1 0 0)",
    ]);
    assert.deepEqual(colorValues("background: Color(value: string);"), []);
    assert.deepEqual(colorValues("background: rgb(from currentColor r g b);"), []);
    assert.deepEqual(colorValues("background: rgb();"), []);
    assert.deepEqual(colorValues("background: rgb(foo);"), []);
    assert.deepEqual(colorValues("background: rgb(calc(10 + 10) 0 0);"), [
      "rgb(calc(10 + 10) 0 0)",
    ]);
    assert.deepEqual(colorValues("background: image(red);"), ["red"]);
    assert.deepEqual(colorValues('background: image("red");'), []);
    assert.deepEqual(colorValues("background: image-set(red 1x);"), []);
    assert.deepEqual(colorValues("background: cross-fade(red, blue);"), []);
    assert.deepEqual(colorValues("background: fn(red, blue);"), []);
    assert.deepEqual(colorValues("background: fn(red, 1px);"), []);
    assert.deepEqual(colorValues("background: fn(1px, red);"), []);
    assert.deepEqual(colorValues('background: fn("red");'), []);
    assert.deepEqual(colorValues("color: $red;"), []);
    assert.deepEqual(colorValues(String.raw`color: \72 ed;`), [String.raw`\72 ed`]);
    assert.deepEqual(scanColors("const x = css`\n color: red;\n`;"), [
      {
        line: 2,
        column: 9,
        value: "red",
        kind: "literal",
        property: "color",
        classToken: null,
      },
    ]);
  });

  it("颜色语境：嵌套模板、@apply 插值与数组内已知调用", () => {
    assert.deepEqual(colorPairs("const x = css`color: ${`#fff`};`;"), [["#fff", "color"]]);
    assert.deepEqual(colorPairs("const x = styled.div`color: ${`#fff`};`;"), [["#fff", "color"]]);
    assert.deepEqual(colorPairs("const x = css`${`background: #fff;`}`;`;"), [
      ["#fff", "background"],
    ]);
    assert.deepEqual(colorPairs('const x = css`color: ${cond ? `#fff` : "#000"};`;'), [
      ["#fff", "color"],
      ["#000", "color"],
    ]);
    assert.deepEqual(
      scanColors('const x = css`@apply ${cond ? "bg-[#fff]" : ""};`;').map((match) => [
        match.value,
        match.classToken,
      ]),
      [["#fff", "bg-["]],
    );
    assert.deepEqual(
      scanColors('const x = css`@apply ${cond ? `bg-[#fff]` : ""};`;').map((match) => [
        match.value,
        match.classToken,
      ]),
      [["#fff", "bg-["]],
    );
    assert.deepEqual(
      scanColors('const CLASSES = [cn("bg-[#fff]")];').map((match) => match.classToken),
      ["bg-["],
    );
    // 普通文本里的 @apply 不能借 CSS 语境。
    assert.deepEqual(scanColors('const s = "@apply " + "bg-[#fff]";'), []);
  });

  it("颜色语境：element / paint / dataset 不误报，命令式 API 补漏", () => {
    assert.deepEqual(scanColors("const x = css`background: element(#fff);`;"), []);
    assert.deepEqual(scanColors("const x = css`background: paint(#fff);`;"), []);
    assert.deepEqual(scanColors("const x = css`background: url(#fff);`;"), []);
    assert.deepEqual(
      scanColors("const x = css`background: element(#abc); color: #fff;`;").map((match) => [
        match.value,
        match.property,
      ]),
      [["#fff", "color"]],
    );
    assert.deepEqual(scanColors('el.dataset.color = "#fff";'), []);
    assert.deepEqual(scanColors('el.dataset["color"] = "#fff";'), []);
    assert.deepEqual(
      scanColors('el.style.color = "#fff";').map((match) => [match.value, match.property]),
      [["#fff", "color"]],
    );
    assert.deepEqual(
      scanColors('el.setAttribute("fill", "#fff");').map((match) => [match.value, match.property]),
      [["#fff", "fill"]],
    );
    assert.deepEqual(
      scanColors('el.setAttribute("stroke", "#000");').map((match) => [
        match.value,
        match.property,
      ]),
      [["#000", "stroke"]],
    );
    assert.deepEqual(scanColors('el.setAttribute("title", "#fff");'), []);
    assert.deepEqual(
      scanColors('Object.assign(el.style, { color: "#fff" });').map((match) => [
        match.value,
        match.property,
      ]),
      [["#fff", "color"]],
    );
    assert.deepEqual(
      scanColors('React.cloneElement(el, { style: { color: "#fff" } });').map((match) => [
        match.value,
        match.property,
      ]),
      [["#fff", "color"]],
    );
    assert.deepEqual(scanColors('Object.assign(foo, { color: "#fff" });'), []);
    assert.deepEqual(scanColors('React.cloneElement(el, { styles: { color: "#fff" } });'), []);
    assert.deepEqual(scanColors('foo.color = "#fff";'), []);
    assert.deepEqual(scanColors('foo.background = "#fff";'), []);
    assert.deepEqual(scanColors('foo["color"] = "#fff";'), []);
    assert.deepEqual(scanColors('foo.backgroundColor = "#fff";'), []);
    assert.deepEqual(scanColors('foo?.borderColor = "#fff";'), []);
    assert.deepEqual(
      scanColors('ctx.fillStyle = "#fff";').map((match) => [match.value, match.property]),
      [["#fff", "fillStyle"]],
    );
    assert.deepEqual(
      scanColors('ctx.strokeStyle = "#000";').map((match) => [match.value, match.property]),
      [["#000", "strokeStyle"]],
    );
    assert.deepEqual(
      scanColors('ctx.shadowColor = "#111";').map((match) => [match.value, match.property]),
      [["#111", "shadowColor"]],
    );
    assert.deepEqual(
      scanColors('gradient.addColorStop(0, "#fff");').map((match) => [match.value, match.property]),
      [["#fff", "stop-color"]],
    );
  });

  it("css 文件的裸命名颜色按文件类型识别，JS 里的裸标识符仍不当颜色", async () => {
    const root = await newRepo({
      "lib/colors.css": "body { color: red; background: blue; }",
      "lib/plain.ts": 'const red = "#fff"; const style = { color: red };',
    });
    const result = await runColors(await contextOf(root));
    assert.deepEqual(
      result.issues.map((issue) => issue.message),
      ["颜色字面量 red（literal）未走主题 token", "颜色字面量 blue（literal）未走主题 token"],
    );
  });

  it("颜色语境：SCSS 变量与 CSS 命名颜色", () => {
    assert.deepEqual(
      scanColors("$brand: #fff;", undefined, { allowBareNamed: true }).map((match) => [
        match.value,
        match.property,
        match.kind,
      ]),
      [["#fff", "$brand", "theme-definition"]],
    );
    assert.deepEqual(
      scanColors("$brand: red;", undefined, { allowBareNamed: true }).map((match) => [
        match.value,
        match.kind,
      ]),
      [["red", "theme-definition"]],
    );
    assert.deepEqual(
      scanColors("body { color: red; }", undefined, { allowBareNamed: true }).map((match) => [
        match.value,
        match.property,
      ]),
      [["red", "color"]],
    );
    assert.deepEqual(
      scanColors("const x = css`color: white; background: linear-gradient(red, blue);`;").map(
        (match) => [match.value, match.property],
      ),
      [
        ["white", "color"],
        ["red", "background"],
        ["blue", "background"],
      ],
    );
    assert.deepEqual(scanColors("const x = css`color: transparent;`;"), []);
    assert.deepEqual(scanColors("const x = css`color: currentColor;`;"), []);
    assert.deepEqual(
      scanColors("const x = css`color: light-dark(red, blue);`;").map((match) => [
        match.value,
        match.property,
      ]),
      [
        ["red", "color"],
        ["blue", "color"],
      ],
    );
    assert.deepEqual(
      scanColors("const x = css`color: contrast-color(red);`;").map((match) => match.value),
      ["red"],
    );
    assert.deepEqual(scanColors("const x = css`color: inherit;`;"), []);
    assert.deepEqual(scanColors("const x = css`color: bg-red-500;`;"), []);
    assert.deepEqual(
      scanColors('<div className="bg-[red]" />').map((match) => [
        match.value,
        match.classToken,
        match.kind,
      ]),
      [["red", "bg-[", "literal"]],
    );
    assert.deepEqual(
      scanColors('<div className="[color:red]" />').map((match) => [match.value, match.classToken]),
      [["red", "[color:"]],
    );
    assert.deepEqual(scanColors('<div className="bg-[url(red)]" />'), []);
    assert.deepEqual(scanColors('<div className="bg-red-500" />'), []);
    assert.deepEqual(scanColors('const red = "#fff"; const x = { color: red };'), []);
    assert.deepEqual(scanColors('const x = { color: "theme.color(red)" };'), []);
    assert.deepEqual(
      scanColors('const x = { color: "red" };').map((match) => match.value),
      ["red"],
    );
  });

  /* oxlint-enable no-template-curly-in-string */
  it("同一个上下文 colors 与 backgrounds 共用一份扫描，ID 带门名和列号", async () => {
    const root = await newRepo({ "a.ts": 'const background = "#fff";\n' });
    const base = await contextOf(root);
    let reads = 0;
    const ctx: GateContext = {
      ...base,
      read: (file) => {
        reads += 1;
        return readRepoFile(root, file);
      },
    };
    const colors = await runColors(ctx);
    const backgrounds = await runBackgrounds(ctx);
    assert.equal(reads, 1);
    assert.equal(colors.issues[0]?.id, "colors:a.ts:1:21:#fff");
    assert.equal(backgrounds.issues[0]?.id, "backgrounds:a.ts:1:21:#fff");
  });

  it("样式宿主：URL / 正则 / 日志 / aria / 普通字符串不报", async () => {
    const root = await newRepo({
      "lib/a.ts": [
        'const a = "hello #fff";',
        "const b = /#fff/;",
        'const c = "background: #fff";',
        'log("background: #fff");',
        'aria-label="background: #fff";',
        "background: url(#fff);",
        'background: "#fff";',
        'const className = "bg-[#fff]";',
      ].join("\n"),
    });
    const result = await runColors(await contextOf(root));
    assert.deepEqual(
      result.issues.map((issue) => [issue.line, issue.message]),
      [
        [7, "颜色字面量 #fff（literal）未走主题 token"],
        [8, "颜色字面量 #fff（literal）未走主题 token"],
      ],
    );
    assert.deepEqual(result.counts, { "theme-definition": 0, "token-fallback": 0, literal: 2 });
    assert.deepEqual(result.notes, ["共 2 处颜色字面量"]);
  });

  it("跨行主题 / 兜底 / URL：按同一份窗口判语境", async () => {
    const root = await newRepo({
      "theme.css": [
        "--brand:",
        "  #fff;",
        "background: var(--t,",
        "  #000);",
        "background: url(",
        "  #111);",
      ].join("\n"),
    });
    const result = await runColors(await contextOf(root));
    assert.deepEqual(
      result.issues.map((issue) => issue.message),
      ["颜色含硬编码兜底 #000（token-fallback）"],
    );
    assert.deepEqual(result.counts, { "theme-definition": 1, "token-fallback": 1, literal: 0 });
    assert.deepEqual(result.notes, ["共 2 处颜色字面量"]);
  });

  it("issues 带列号：同一行两个同值字面量可区分", async () => {
    const root = await newRepo({ "theme.css": "background: #fff; border-color: #fff;\n" });
    const result = await runColors(await contextOf(root));
    assert.deepEqual(
      result.issues.map((issue) => [issue.line, issue.column]),
      [
        [1, 13],
        [1, 33],
      ],
    );
  });

  it("绝对路径的自有门禁文件也被排除出扫描面", async () => {
    const root = await newRepo({
      "lib/gates/internal.ts": 'const color = "#fff";\n',
      "a.css": "body { color: #000; }\n",
    });
    const base = await contextOf(root);
    const ctx = { ...base, files: [`${root}/lib/gates/internal.ts`] };
    const result = await collectColors(ctx);
    assert.equal(result.eligible, 0);
    assert.equal(result.scanned, 0);
  });

  it("collectColors 的缓存键跟随同一 ctx 的文件清单变化", async () => {
    const root = await newRepo({
      "a.css": "body { color: #fff; }\n",
      "b.css": "body { color: #000; }\n",
    });
    const base = await contextOf(root);
    const files = ["a.css"];
    const ctx = { ...base, files };
    const first = await collectColors(ctx);
    assert.equal(first.scanned, 1);
    assert.equal(first.scans[0]?.matches.length, 1);
    files.push("b.css");
    const second = await collectColors(ctx);
    assert.equal(second.eligible, 2);
    assert.equal(second.scanned, 2);
    assert.equal(
      second.scans.reduce((sum, scan) => sum + scan.matches.length, 0),
      2,
    );
  });

  it("部分读取/扫描失败时保留已有命中并标 partial；扫描失败与读失败分开点名", async () => {
    const deep = `const deep = ${"`${".repeat(300)}#fff${"}`".repeat(300)};\n`;
    const root = await newRepo({
      "a.css": "body { color: #fff; }\n",
      "deep.ts": deep,
    });
    const result = await runColors(await contextOf(root));
    assert.equal(result.status, "partial");
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      ["colors:scan:deep.ts", "colors:a.css:1:15:#fff"],
    );
    assert.deepEqual(result.facts, {
      "theme-definition": 0,
      "token-fallback": 0,
      literal: 1,
      eligible: 2,
      scanned: 1,
      scanFailed: ["deep.ts"],
    });
    assert.deepEqual(result.notes, ["共 1 处颜色字面量", "1 个文件扫描失败，颜色扫描不完整"]);
  });

  it("gates 目录、非扫描扩展不进扫描面，读失败单独点名", async () => {
    const root = await newRepo({ "lib/b.txt": "#ff0000\n" });
    const read = (relativePath: string): Promise<string> => {
      if (relativePath === BROKEN_FILE) {
        return Promise.reject(new Error(READ_FAILED));
      }
      return readRepoFile(root, relativePath);
    };
    const result = await runColors(
      await contextOf(root, {
        files: ["lib/gates/x.ts", "lib/b.txt", BROKEN_FILE],
        read,
      }),
    );
    assert.deepEqual(result.issues, [
      {
        id: `colors:read:${BROKEN_FILE}`,
        file: BROKEN_FILE,
        message: "读不到源码，本次颜色扫描不完整",
      },
    ]);
    assert.equal(result.status, NO_EVIDENCE);
    assert.deepEqual(result.counts, { "theme-definition": 0, "token-fallback": 0, literal: 0 });
    assert.deepEqual(result.notes, ["共 0 处颜色字面量", "1 个文件读取失败，颜色扫描不完整"]);
    assert.deepEqual(result.facts, {
      "theme-definition": 0,
      "token-fallback": 0,
      literal: 0,
      eligible: 1,
      scanned: 0,
      unreadable: [BROKEN_FILE],
    });
  });
});

describe("backgrounds 硬编码底色", () => {
  it("通过样本：非背景行的颜色字面量不报", async () => {
    const root = await newRepo({ "card.ts": 'const color = "#ff0000";\n' });
    const result = await runBackgrounds(await contextOf(root));
    assert.deepEqual(result.issues, []);
    assert.deepEqual(result.notes, ["共 0 处底色字面量"]);
  });

  it("失败样本：只点名 background / bg- 行上的颜色", async () => {
    const root = await newRepo({
      "card.ts": `${[
        'const background = "#ff0000";',
        'const color = "#00ff00";',
        'const backgroundColor = "rgb(1, 2, 3)";',
      ].join("\n")}\n`,
    });
    const result = await runBackgrounds(await contextOf(root));
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      ["backgrounds:card.ts:1:21:#ff0000", "backgrounds:card.ts:3:26:rgb(1, 2, 3)"],
    );
    assert.deepEqual(
      result.issues.map((issue) => issue.message),
      [
        "背景色字面量 #ff0000（literal）未走主题 token",
        "背景色字面量 rgb(1, 2, 3)（literal）未走主题 token",
      ],
    );
    assert.deepEqual(result.counts, { "theme-definition": 0, "token-fallback": 0, literal: 2 });
    assert.deepEqual(result.notes, ["共 2 处底色字面量"]);
  });

  it("按属性语境：同一行只报真正背景属性，test 里的 border / shadow / URL 不报", async () => {
    const root = await newRepo({
      "card.ts": `${[
        'const style = { background: "#fff", boxShadow: "0 0 2px #000" };',
        'const other = { borderColor: "#d8dbe2", background: "rgb(1, 2, 3)" };',
        'const u = "/assets/backgrounds/x.svg", c = "#abcdef";',
        'const s = "background:#fff";',
        'const t = "#123456"; // background',
        'const a = "bg-primary text-[#111]";',
        'const b = "bg-[#fff]";',
        'const c = "--background: #fff";',
        'const d = "background: var(--x, #fff)";',
        'const e = "background: url(#fff)";',
      ].join("\n")}\n`,
    });
    const result = await runBackgrounds(await contextOf(root));
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      ["backgrounds:card.ts:1:30:#fff", "backgrounds:card.ts:2:54:rgb(1, 2, 3)"],
    );
    assert.deepEqual(
      result.issues.map((issue) => issue.message),
      [BACKGROUND_FFF_LITERAL, "背景色字面量 rgb(1, 2, 3)（literal）未走主题 token"],
    );
    assert.deepEqual(result.counts, { "theme-definition": 0, "token-fallback": 0, literal: 2 });
    assert.deepEqual(result.notes, ["共 2 处底色字面量"]);
  });

  it("样式宿主与多层背景：class / css / style / 多层逗号 / URL / 兜底", async () => {
    const root = await newRepo({
      "card.ts": [
        'const className = "bg-[#fff]";',
        'const style = { background: "linear-gradient(#fff, #000), #111" };',
        'const style2 = { background: "var(--x, #fff)" };',
        'const style3 = { background: "url(#fff)" };',
        'const s = "background:#fff";',
        'const b = "bg-[#fff]";',
        'const className2 = "bg-[red]#fff";',
      ].join("\n"),
    });
    const result = await runBackgrounds(await contextOf(root));
    assert.deepEqual(
      result.issues.map((issue) => [issue.line, issue.message]),
      [
        [1, BACKGROUND_FFF_LITERAL],
        [2, BACKGROUND_FFF_LITERAL],
        [2, "背景色字面量 #000（literal）未走主题 token"],
        [2, "背景色字面量 #111（literal）未走主题 token"],
        [3, "背景色含硬编码兜底 #fff（token-fallback）"],
      ],
    );
    assert.deepEqual(result.counts, { "theme-definition": 0, "token-fallback": 1, literal: 4 });
    assert.deepEqual(result.notes, ["共 5 处底色字面量"]);
  });

  it("跨行 background 声明：值行仍算底色，后续 border-color 不误报", async () => {
    const root = await newRepo({
      "card.ts": [
        "const css = `",
        ".card {",
        BACKGROUND_DECL,
        "    linear-gradient(",
        "      #fff,",
        "      #000",
        "    ),",
        "    #111;",
        "  border-color:",
        "    #222;",
        "}",
        "`;",
      ].join("\n"),
    });
    const result = await runBackgrounds(await contextOf(root));
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      [
        "backgrounds:card.ts:5:7:#fff",
        "backgrounds:card.ts:6:7:#000",
        "backgrounds:card.ts:8:5:#111",
      ],
    );
    assert.deepEqual(result.counts, { "theme-definition": 0, "token-fallback": 0, literal: 3 });
    assert.deepEqual(result.notes, ["共 3 处底色字面量"]);
  });

  it("读失败单独点名，不把缺读的文件当成没有底色", async () => {
    const root = await newRepo({ "card.ts": 'const background = "#fff";\n' });
    const result = await runBackgrounds(
      await contextOf(root, {
        files: ["card.ts", "broken.ts"],
        read: (file) => {
          if (file === "broken.ts") {
            return Promise.reject(new Error(READ_FAILED));
          }
          return readRepoFile(root, file);
        },
      }),
    );
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      ["backgrounds:read:broken.ts", "backgrounds:card.ts:1:21:#fff"],
    );
    assert.equal(result.status, "partial");
    assert.deepEqual(result.counts, { "theme-definition": 0, "token-fallback": 0, literal: 1 });
    assert.deepEqual(result.notes, ["共 1 处底色字面量", "1 个文件读取失败，颜色扫描不完整"]);
    assert.deepEqual(result.facts, {
      "theme-definition": 0,
      "token-fallback": 0,
      literal: 1,
      eligible: 2,
      scanned: 1,
      unreadable: ["broken.ts"],
    });
  });
});

describe("docs 文档引用", () => {
  it("slugify 按 GitHub 的规则保留下划线、组合符与连续空格", () => {
    assert.equal(slugify("Hello, World!"), "hello-world");
    assert.equal(slugify("中文   标题"), "中文---标题");
    assert.equal(slugify("foo_bar"), "foo_bar");
    assert.equal(slugify("e\u0301"), "e\u0301");
    assert.equal(slugify("  A  B  "), "--a--b--");
  });

  it("通过样本：存在的文件、目录、锚点、外部链接与代码块", async () => {
    const root = await newRepo({
      "README.md": `${[
        "[doc](docs/a.md)",
        "![img](docs/pic.png)",
        "[anchor](docs/a.md#标题)",
        "[dir](docs)",
        "[ext](https://example.com)",
        "[mail](mailto:a@b)",
        "[frag](#本地)",
        "[angle](<docs/a.md>)",
        "[ref]: docs/a.md",
        "`[code](missing.md)`",
        "```",
        "[fenced](missing.md)",
        "```",
      ].join("\n")}\n`,
      "docs/a.md": "# 标题\n",
      "docs/pic.png": "",
    });
    const result = await runDocs(await contextOf(root));
    assert.deepEqual(result.issues, []);
  });

  it("失败样本：越界、缺失与锚点缺失各点名", async () => {
    const root = await newRepo({
      "README.md": `${[
        "[out](../outside.md)",
        "[abs](/etc/passwd)",
        "[gone](docs/missing.md)",
        "[a](docs/a.md#nope)",
      ].join("\n")}\n`,
      "docs/a.md": "# ok\n",
    });
    const result = await runDocs(await contextOf(root));
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      [
        "escape:README.md:1:../outside.md",
        "link-missing:README.md:2:/etc/passwd",
        "link-missing:README.md:3:docs/missing.md",
        "anchor:README.md:4:docs/a.md:nope",
      ],
    );
  });

  it("空目标、坏百分号转义与非 md 锚点都不误报", async () => {
    const root = await newRepo({
      "README.md": `${["[empty](<>)", "[bad](docs/%zz.md)", "[png](docs/pic.png#fragment)"].join("\n")}\n`,
      "docs/%zz.md": "",
      "docs/pic.png": "",
    });
    const result = await runDocs(await contextOf(root));
    assert.deepEqual(result.issues, []);
  });

  it("精确文档不在文件清单里且读不到时判无证据", async () => {
    const root = await newRepo({ "README.md": "hello\n" });
    const result = await runDocs(
      await contextOf(root, {
        files: [],
        docsInclude: ["README.md"],
        read: failingRead(root, "README.md"),
      }),
    );
    assert.equal(result.status, "no-evidence");
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      ["no-evidence:read:README.md"],
    );
  });

  it("精确文档不在文件清单里但读得到时不判无证据", async () => {
    const root = await newRepo({ "README.md": "hello\n" });
    const result = await runDocs(await contextOf(root, { files: [], docsInclude: ["README.md"] }));
    assert.deepEqual(result.issues, []);
  });

  it("docsInclude 决定检查面，读失败判无证据", async () => {
    const root = await newRepo({
      "README.md": "[gone](missing.md)\n",
      "docs/a.md": "[gone](missing.md)\n",
    });
    const withDocs = await runDocs(await contextOf(root, { docsInclude: ["docs"] }));
    assert.deepEqual(
      withDocs.issues.map((issue) => issue.id),
      ["link-missing:docs/a.md:1:missing.md"],
    );
    const failed = await runDocs(
      await contextOf(root, {
        files: ["docs/a.md"],
        docsInclude: ["docs"],
        read: failingRead(root, "docs/a.md"),
      }),
    );
    assert.deepEqual(
      failed.issues.map((issue) => issue.id),
      ["no-evidence:read:docs/a.md"],
    );
  });

  it("锚点目标文档读不到时判无证据，不误报锚点缺失", async () => {
    const root = await newRepo({
      "README.md": "[a](docs/a.md#nope)\n[b](docs/a.md#also-nope)\n",
      "docs/a.md": "# ok\n",
    });
    const result = await runDocs(
      await contextOf(root, {
        files: ["README.md", "docs/a.md"],
        docsInclude: ["README.md"],
        read: failingRead(root, "docs/a.md"),
      }),
    );
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      ["no-evidence:read:docs/a.md"],
    );
  });

  it("GitHub 风格的标题锚点：闭合井号、链接文本、下划线、连续空格、实体、组合符与重复标题", async () => {
    const root = await newRepo({
      "README.md": [
        "[a](docs/slugs.md#标题)",
        "[b](docs/slugs.md#guide)",
        "[c](docs/slugs.md#foo_bar)",
        "[d](docs/slugs.md#a--b)",
        "[e](docs/slugs.md#a--b-1)",
        "[f](docs/slugs.md#é)",
        "[g](docs/slugs.md#title)",
        "[h](docs/slugs.md#quoted)",
        "[i](docs/slugs.md#重复)",
        "[j](docs/slugs.md#重复-1)",
      ].join("\n"),
      "docs/slugs.md": [
        "# 标题 ###",
        "# [Guide](https://example.com)",
        "# foo_bar",
        "# A  B",
        "# A &amp; B",
        "# é",
        "Title",
        "=====",
        "> # Quoted",
        "# 重复",
        "# 重复",
      ].join("\n"),
    });
    const result = await runDocs(await contextOf(root));
    assert.deepEqual(result.issues, []);
  });

  it("围栏、缩进代码、引用块围栏、行内代码、HTML 注释与转义链接都不进扫描面", async () => {
    const root = await newRepo({
      "README.md": [
        "`[inline](missing.md)`",
        "```",
        "[fence](missing.md)",
        "```",
        "````js",
        "[four](missing.md)",
        "````",
        "    [indented](missing.md)",
        "> ```",
        "> [quoted](missing.md)",
        "> ```",
        "<!-- [comment](missing.md) -->",
        String.raw`\[escaped](missing.md)`,
      ].join("\n"),
    });
    const result = await runDocs(await contextOf(root));
    assert.deepEqual(result.issues, []);
  });

  it("路径语义：目录、根相对、查询、协议相对、ftp、尾斜杠与 .. 越界", async () => {
    const root = await newRepo({
      "README.md": [
        "[dir](docs)",
        "[dir-slash](docs/)",
        "[root](.)",
        "[root-slash](/)",
        "[root-rel](/docs/a.md)",
        "[query](docs/a.md?view=1)",
        "[query-only](?view=1)",
        "[proto](//example.com/x)",
        "[ftp](ftp://example.com/x)",
        "[sub](docs/sub)",
        "[back](docs/sub/..)",
        "[file-slash](docs/a.md/)",
        "[escape](docs/sub/../../..)",
      ].join("\n"),
      "docs/a.md": "# A\n",
      "docs/sub/x.txt": "",
    });
    const result = await runDocs(await contextOf(root));
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      ["link-missing:README.md:12:docs/a.md/", "escape:README.md:13:docs/sub/../../.."],
    );
  });

  it("根相对路径按仓根解析，不按 GitHub 站点根", async () => {
    const root = await newRepo({
      "README.md": "[logo](/docs/pic.png)\n[b](/missing.png)\n",
      "docs/pic.png": "",
    });
    const result = await runDocs(await contextOf(root));
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      ["link-missing:README.md:2:/missing.png"],
    );
  });

  it("目录名恰好是 .md 时带锚点判目标不是 Markdown，大写 .MD 仍检查锚点", async () => {
    const root = await newRepo({
      "README.md": "[d](manual.md#x)\n[u](GUIDE.MD#intro)\n",
      "manual.md/part.txt": "",
      "GUIDE.MD": "# Intro\n",
    });
    const result = await runDocs(await contextOf(root));
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      ["anchor-target:README.md:1:manual.md:x"],
    );
  });

  it("同一行完全相同的两条引用也得到唯一 ID", async () => {
    const root = await newRepo({
      "README.md": "[x](gone.md) [x](gone.md)\n",
    });
    const result = await runDocs(await contextOf(root));
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      ["link-missing:README.md:1:gone.md", "link-missing:README.md:1:gone.md#2"],
    );
  });

  it("同一行多个问题 ID 不撞、消息带目标文档，锚点目标按 run 缓存", async () => {
    const root = await newRepo({
      "README.md":
        "[a](missing.md) [b](also-missing.md)\n[c](docs/a.md#nope) [d](docs/a.md#also-nope)\n",
      "docs/a.md": "# ok\n",
    });
    let reads = 0;
    const result = await runDocs(
      await contextOf(root, {
        read: (file) => {
          reads += 1;
          return readRepoFile(root, file);
        },
      }),
    );
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      [
        "link-missing:README.md:1:missing.md",
        "link-missing:README.md:1:also-missing.md",
        "anchor:README.md:2:docs/a.md:nope",
        "anchor:README.md:2:docs/a.md:also-nope",
      ],
    );
    assert.match(result.issues[2]?.message ?? "", /docs\/a\.md/u);
    // README 一次 + docs/a.md 作为源文档一次 + 锚点缓存命中一次。
    assert.equal(reads, 3);
  });

  it("不可读锚点目标只报一条无证据，不把后续引用重复点名", async () => {
    const root = await newRepo({
      "README.md": "[a](docs/a.md#x)\n[b](docs/a.md#y)\n[c](docs/a.md#z)\n",
      "docs/a.md": "# ok\n",
    });
    const result = await runDocs(
      await contextOf(root, {
        read: failingRead(root, "docs/a.md"),
      }),
    );
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      ["no-evidence:read:docs/a.md"],
    );
  });

  it("HTML 标题的文本 slug、显式 id 与 user-content 前缀都可命中", async () => {
    const root = await newRepo({
      "README.md": [
        "[a](docs/html.md#dsh-plugin-shared)",
        "[b](docs/html.md#intro)",
        "[c](docs/html.md#user-content-intro)",
        "[d](docs/html.md#-contents)",
        "[e](docs/html.md#user-content-dsh-plugin-shared)",
      ].join("\n"),
      "docs/html.md": [
        '<h1 align="center">dsh-plugin-shared</h1>',
        "",
        '<h2 id="Intro">Hi</h2>',
        "",
        '# <img src="pic.png" /> Contents',
      ].join("\n"),
      "docs/pic.png": "",
    });
    const result = await runDocs(await contextOf(root));
    assert.deepEqual(result.issues, []);
  });

  it("docsInclude 的精确大写 .MD 文件也进入扫描面", async () => {
    const root = await newRepo({
      "README.MD": "[ok](docs/a.md#a)\n",
      "docs/a.md": "# A\n",
    });
    const result = await runDocs(await contextOf(root, { docsInclude: ["README.MD"] }));
    assert.deepEqual(result.issues, []);
  });

  it("u+2028 行分隔符与 CRLF 使用同一套行边界，锚点照常可命中", async () => {
    const root = await newRepo({
      "README.md": "[a](docs/sep.md#piece)\n",
      "docs/sep.md": "intro\u2028# Piece\r\n## Other\n",
    });
    const result = await runDocs(await contextOf(root));
    assert.deepEqual(result.issues, []);
  });

  it("只有 a 的 name 是锚点，meta 的 name 不算", async () => {
    const root = await newRepo({
      "README.md": "[bad](docs/meta.md#description)\n",
      "docs/meta.md": '<meta name="description" content="x">\n',
    });
    const result = await runDocs(await contextOf(root));
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      ["anchor:README.md:1:docs/meta.md:description"],
    );
  });

  it("行内代码里的 HTML id 不会被当成锚点", async () => {
    const root = await newRepo({
      "README.md": "[fake](docs/code.md#fake)\n",
      "docs/code.md": '`<div id="fake">`\n',
    });
    const result = await runDocs(await contextOf(root));
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      ["anchor:README.md:1:docs/code.md:fake"],
    );
  });

  it("markdown-it 归一化后的目标（空格 / 百分号编码）仍能回填正确行号", async () => {
    const root = await newRepo({
      "README.md": "intro\n[m](<my file.md>) [n](other%20file.md)\n",
    });
    const result = await runDocs(await contextOf(root));
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      ["link-missing:README.md:2:my%20file.md", "link-missing:README.md:2:other%20file.md"],
    );
  });

  it("HTML 任意元素的 id / name 都是可链接锚点，且按 GitHub sanitizer 归一", async () => {
    const root = await newRepo({
      "README.md":
        "[a](docs/anchor.md#legacy)\n[b](docs/anchor.md#section)\n[c](docs/anchor.md#user-content-section)\n",
      "docs/anchor.md": '<a name="Legacy"></a>\n<div id="Section">x</div>\n',
    });
    const result = await runDocs(await contextOf(root));
    assert.deepEqual(result.issues, []);
  });

  it("显式 HTML id 按 GitHub 的小写 + user-content- 规则匹配，原大小写不算", async () => {
    const root = await newRepo({
      "README.md": "[ok](docs/id.md#intro)\n[bad](docs/id.md#Intro)\n",
      "docs/id.md": '<h2 id="Intro">Hi</h2>\n',
    });
    const result = await runDocs(await contextOf(root));
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      ["anchor:README.md:2:docs/id.md:Intro"],
    );
  });

  it("BOM 不挡首个标题，围栏里的 # 不算锚点", async () => {
    const root = await newRepo({
      "README.md": "[a](docs/bom.md#top)\n[b](docs/bom.md#ghost)\n",
      "docs/bom.md": "\uFEFF# Top\n```\n# ghost\n```\n",
    });
    const result = await runDocs(await contextOf(root));
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      ["anchor:README.md:2:docs/bom.md:ghost"],
    );
  });

  it("HTML 链接/图片走同一套路径检查，注释里的不查", async () => {
    const root = await newRepo({
      "README.md": [
        '<a href="docs/a.md">ok</a>',
        '<img src="docs/pic.png">',
        '<a href="missing.md">bad</a>',
        '<img src="missing.png">',
        '<!-- <a href="ignored.md">no</a> -->',
      ].join("\n"),
      "docs/a.md": "# A\n",
      "docs/pic.png": "",
    });
    const result = await runDocs(await contextOf(root));
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      ["link-missing:README.md:3:missing.md", "link-missing:README.md:4:missing.png"],
    );
  });

  it("嵌套图片只查外层链接目标，图片自身仍按路径检查", async () => {
    const root = await newRepo({
      "README.md": "[![alt](docs/pic.png)](docs/missing.md)\n",
      "docs/pic.png": "",
    });
    const result = await runDocs(await contextOf(root));
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      ["link-missing:README.md:1:docs/missing.md"],
    );
  });

  it("引用式定义只认实际使用的目标，未使用的定义不产问题", async () => {
    const root = await newRepo({
      "README.md": "[unused]: missing.md\n\n[used][ref]\n\n[ref]: also-missing.md\n",
    });
    const result = await runDocs(await contextOf(root));
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      ["link-missing:README.md:5:also-missing.md"],
    );
  });

  it("超过一个批次的源文档也保持输入顺序", async () => {
    const files: Record<string, string> = { "README.md": "" };
    for (let index = 0; index < 9; index += 1) {
      files[`docs/d${String(index)}.md`] = "[gone](missing.md)\n";
    }
    const root = await newRepo(files);
    const result = await runDocs(await contextOf(root));
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      Array.from(
        { length: 9 },
        (_unused, index) => `link-missing:docs/d${String(index)}.md:1:missing.md`,
      ),
    );
  });
});

describe("tests 全量测试", () => {
  it("没有 test 脚本（含坏 JSON）直接判无证据", async () => {
    await Promise.all(
      [JSON.stringify({ scripts: {} }), "{", JSON.stringify({ scripts: { test: 7 } })].map(
        async (source) => {
          const root = await newRepo({ [PKG]: source });
          const result = await runTests(await contextOf(root));
          assert.equal(result.status, NO_EVIDENCE);
          assert.deepEqual(result.issues, [
            { id: "no-test-script", file: PKG, message: "缺少 test 脚本：全量测试没跑" },
          ]);
          assert.deepEqual(result.facts, { reason: "no-test-script" });
        },
      ),
    );
  });

  it("通过样本：pnpm 退出 0 且有 Tests 汇总", async () => {
    const root = await newRepo({
      [PKG]: JSON.stringify({ scripts: { test: VITEST_RUN } }),
    });
    await fakeExecutable(root, "bin/pnpm", 'console.log("Tests  12 passed");');
    const result = await withPathPrefix(path.join(root, "bin"), async () =>
      runTests(await contextOf(root)),
    );
    assert.equal(result.status, "pass");
    assert.deepEqual(result.issues, []);
    assert.deepEqual(result.notes, ["exit 0", "输出末尾：Tests  12 passed"]);
    assert.deepEqual(result.facts, {
      command:
        process.platform === "win32"
          ? "pnpm.cmd --config.verify-deps-before-run=false run test"
          : "pnpm --config.verify-deps-before-run=false run test",
      exitCode: 0,
      timedOut: false,
      failed: 0,
    });
  });

  it("彩色汇总行先脱色再匹配：管道里 vitest 仍会写着色码", async () => {
    const root = await newRepo({
      [PKG]: JSON.stringify({ scripts: { test: VITEST_RUN } }),
    });
    await fakeExecutable(
      root,
      "bin/pnpm",
      String.raw`console.log("\u001B[2m      Tests \u001B[22m \u001B[1m\u001B[32m12 passed\u001B[39m\u001B[22m");`,
    );
    const result = await withPathPrefix(path.join(root, "bin"), async () =>
      runTests(await contextOf(root)),
    );
    assert.equal(result.status, "pass");
    assert.deepEqual(result.issues, []);
    assert.deepEqual(result.notes, ["exit 0", "输出末尾：Tests  12 passed"]);
  });

  it("失败样本：非零退出与 failed 汇总同时点名", async () => {
    const root = await newRepo({
      [PKG]: JSON.stringify({ scripts: { test: VITEST_RUN } }),
    });
    await fakeExecutable(
      root,
      "bin/pnpm",
      [
        'console.log("Tests  3 failed | 9 passed (12)");',
        'console.log("Test Files  1 failed (2)")',
        'console.log("Duration 3s")',
        PROBE_FAIL,
      ].join("\n"),
    );
    const result = await withPathPrefix(path.join(root, "bin"), async () =>
      runTests(await contextOf(root)),
    );
    assert.equal(result.status, "fail");
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      ["exit", "failed"],
    );
    assert.equal(result.issues[0]?.message, "测试退出 1");
    assert.equal(result.issues[1]?.message, "有 3 个用例失败");
    assert.deepEqual(result.notes, [
      "exit 1",
      "输出末尾：Tests  3 failed | 9 passed (12) / Test Files  1 failed (2) / Duration 3s",
    ]);
    assert.equal(result.facts?.["failed"], 3);
  });

  it("退出码 124 单独点名（不重复报 exit）", async () => {
    const root = await newRepo({
      [PKG]: JSON.stringify({ scripts: { test: VITEST_RUN } }),
    });
    await fakeExecutable(root, "bin/pnpm", 'console.log("Tests  1 passed"); process.exit(124);');
    const result = await withPathPrefix(path.join(root, "bin"), async () =>
      runTests(await contextOf(root)),
    );
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      ["exit-124"],
    );
    assert.equal(result.issues[0]?.message, "退出码 124：有 ref 句柄未释放");
  });

  it("退出 0 但没有 Tests / Test Files 汇总判无证据", async () => {
    const root = await newRepo({
      [PKG]: JSON.stringify({ scripts: { test: VITEST_RUN } }),
    });
    await fakeExecutable(root, "bin/pnpm", 'console.log("nothing ran");');
    const result = await withPathPrefix(path.join(root, "bin"), async () =>
      runTests(await contextOf(root)),
    );
    assert.equal(result.status, NO_EVIDENCE);
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      ["no-summary"],
    );
    // 没有汇总行就仍不知道失败数：这里必须是 unreported，不能被「退出 0」猜成 0。
    assert.equal(result.facts?.["failed"], "unreported");
  });

  it("pnpm 不在 PATH 上时按 spawn 失败判无证据", async () => {
    const root = await newRepo({
      [PKG]: JSON.stringify({ scripts: { test: VITEST_RUN } }),
    });
    const empty = await newRepo();
    const result = await withPathOnly(empty, async () => runTests(await contextOf(root)));
    assert.equal(result.status, NO_EVIDENCE);
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      ["spawn", "exit"],
    );
    assert.equal(result.issues[1]?.message, "测试退出 null");
    assert.equal(result.facts?.["timedOut"], true);
    assert.equal(result.facts["exitCode"], "null");
  });

  it("win32 走 pnpm.cmd", async () => {
    const root = await newRepo({
      [PKG]: JSON.stringify({ scripts: { test: VITEST_RUN } }),
    });
    const calls: (readonly string[])[] = [];
    const run: GateContext["run"] = async (file: string, args: readonly string[]) => {
      calls.push([file, ...args]);
      return { code: 0, stdout: "Tests  1 passed\n", stderr: "", error: null };
    };
    const result = await withPlatform("win32", async () =>
      runTests(await contextOf(root, { run })),
    );
    assert.equal(result.status, "pass");
    assert.deepEqual(calls, [["pnpm.cmd", "--config.verify-deps-before-run=false", "run", "test"]]);
  });
});

describe("silent-skip 静默跳过", () => {
  it("通过样本：普通 describe/it 不命中", async () => {
    const root = await newRepo({
      [TEST_FILE]: 'describe("x", () => { it("a", () => {}); });\n',
    });
    const result = await runSilentSkip(await contextOf(root));
    assert.deepEqual(result.issues, []);
    assert.deepEqual(result.counts, {});
    assert.deepEqual(result.facts, { errors: 0, unreadable: 0 });
    assert.deepEqual(result.notes, [
      "静态命中 0 处；实际 skipped/focused 数量由 全量测试 的测试汇总另行报告",
    ]);
  });

  it("失败样本：七类可疑调用逐行点名（context.skip 同时命中两表）", async () => {
    const root = await newRepo({
      [TEST_FILE]: [
        concat("it.", "skip", '("a", () => {});'),
        concat("context.", "skip", '("b", () => {});'),
        concat("test.", "todo", '("c");'),
        concat("describe.", "only", '("d", () => {});'),
        concat('it("g", () => {}, { ', "skip", ": true });"),
        concat("const gate = ", "skipIf", "(true);"),
        concat("xit", '("e", () => {});'),
        concat("test.foo.", "only", '("f", () => {});'),
      ].join("\n"),
    });
    const result = await runSilentSkip(await contextOf(root));
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      [
        "skip:test/a.test.ts:1:.skip",
        "skip:test/a.test.ts:2:.skip",
        "skip:test/a.test.ts:2:context.skip",
        "skip:test/a.test.ts:3:.todo",
        "skip:test/a.test.ts:4:.only",
        "skip:test/a.test.ts:5:option.skip",
        "skip:test/a.test.ts:6:skipIf",
        "skip:test/a.test.ts:7:x-prefix",
        "skip:test/a.test.ts:8:.only",
      ],
    );
    assert.equal(result.issues[0]?.message, "测试不得静默跳过（.skip）");
    assert.deepEqual(result.counts, {
      ".skip": 2,
      "context.skip": 1,
      ".todo": 1,
      ".only": 2,
      "option.skip": 1,
      skipIf: 1,
      "x-prefix": 1,
    });
    assert.equal(result.facts?.["errors"], 9);
    assert.equal(
      result.notes[0],
      "静态命中 9 处；实际 skipped/focused 数量由 全量测试 的测试汇总另行报告",
    );
  });

  it("字符串与模板串里的 skip 字样不算调用", async () => {
    const literal = concat("it.", "skip", '("x", () => {});');
    const root = await newRepo({
      [TEST_FILE]: [`const s = ${JSON.stringify(literal)};`, `const t = \`${literal}\`;`].join(
        "\n",
      ),
    });
    const result = await runSilentSkip(await contextOf(root));
    assert.deepEqual(result.issues, []);
  });

  it("注释里的 skip 与 only 被 stripComments 抹掉", async () => {
    const root = await newRepo({
      [TEST_FILE]: [
        '// it.skip("a", () => {});',
        '/* test.only("b", () => {});',
        '   describe.todo("c"); */',
        'it("ok", () => {});',
      ].join("\n"),
    });
    const result = await runSilentSkip(await contextOf(root));
    assert.deepEqual(result.issues, []);
  });

  it("门禁自身、门禁脚本、非源码、读失败与无扩展名都不扫", async () => {
    const root = await newRepo({
      "lib/gates/self.ts": concat("it.", "skip", '("a", () => {});'),
      "scripts/gates/self.ts": concat("test.", "only", '("b", () => {});'),
      "README.md": concat("it.", "skip", '("c", () => {});'),
      Makefile: concat("test.", "only", '("d", () => {});'),
      [TEST_FILE]: concat("xit", '("e", () => {});'),
    });
    const result = await runSilentSkip(
      await contextOf(root, {
        read: async (file: string) => {
          if (file === TEST_FILE) {
            throw new Error("denied");
          }
          return readRepoFile(root, file);
        },
      }),
    );
    assert.deepEqual(result.issues, []);
    // 读失败的那份是**扫描面内**的源码文件，所以它不进 issues，但要让整次扫描判成没证据：
    // 一个读不到的文件既不能算「干净」，也不能安静地跳过。
    assert.deepEqual(result.facts, { errors: 0, unreadable: 1 });
    assert.equal(result.status, NO_EVIDENCE);
    assert.deepEqual(result.notes, [
      "静态命中 0 处；实际 skipped/focused 数量由 全量测试 的测试汇总另行报告",
      "1 个文件读不到或解析失败，本次扫描不完整",
    ]);
  });

  it("runIf 计入 skipIf，skip: !flag 计入 option.skip", async () => {
    const root = await newRepo({
      [TEST_FILE]: concat(
        "const a = ",
        "runIf",
        '(false);\nit("b", () => {}, { ',
        "skip",
        ": !enabled });\n",
      ),
    });
    const result = await runSilentSkip(await contextOf(root));
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      ["skip:test/a.test.ts:1:skipIf", "skip:test/a.test.ts:2:option.skip"],
    );
  });

  it("点号链上的 .skip/.only 仍点名（括号调用会截断链）", async () => {
    const root = await newRepo({
      [TEST_FILE]: concat(
        "test.foo.",
        "skip",
        '("a", () => {});\ndescribe.bar.',
        "only",
        '("b", () => {});\ntest.each([1]).',
        "skip",
        '("c", () => {});\n',
      ),
    });
    const result = await runSilentSkip(await contextOf(root));
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      ["skip:test/a.test.ts:1:.skip", "skip:test/a.test.ts:2:.only"],
    );
  });
});

describe("catch-analysis 单元", () => {
  it("calleeName / ownerName / isLogCall 只认成员调用与已知日志名", () => {
    const calls = nodesByType(
      [
        'console.error("a");',
        'logger.warn("b");',
        'log("c");',
        'custom.report("d");',
        'obj.other("e");',
        'plain("f");',
      ].join("\n"),
      "CallExpression",
    );
    assert.deepEqual(
      calls.map((call) => calleeName(call)),
      ["error", "warn", "log", "report", "other", "plain"],
    );
    assert.deepEqual(
      calls.map((call) => ownerName(call)),
      ["console", "logger", "", "custom", "obj", ""],
    );
    assert.deepEqual(
      calls.map((call) => isLogCall(call)),
      [true, true, true, true, false, false],
    );
  });

  it("moduleBindings 只收有本地名的 import，ioModule 认 fs 与 db", () => {
    const bindings = moduleBindings(
      parsedAst(
        [
          'import { readFile as rf } from "node:fs";',
          'import db from "better-sqlite3";',
          'import * as x from "./x";',
          'import "side-effect";',
        ].join("\n"),
      ),
    );
    assert.deepEqual(
      [...bindings.entries()],
      [
        ["rf", "node:fs"],
        ["db", "better-sqlite3"],
        ["x", "./x"],
      ],
    );
    assert.equal(ioModule("node:fs/promises"), "fs");
    assert.equal(ioModule("fs-extra"), "fs");
    assert.equal(ioModule("drizzle-orm"), "db");
    assert.equal(ioModule("./x"), null);
  });

  it("analyzeTry 只认 I/O 调用名，并按绑定折出模块", () => {
    const bare = nodesByType('try { readFile("x"); } catch {}', "TryStatement");
    assert.equal(bare.length, 1);
    const block = bare[0]?.["block"];
    assert.equal(analyzeTry(block as AstNode, new Map()).ioCall, "readFile");
    assert.equal(analyzeTry(block as AstNode, new Map()).ioModule, null);
    const fsCode = 'import { readFile } from "node:fs";\ntry { readFile("x"); } catch {}';
    const fsBindings = moduleBindings(parsedAst(fsCode));
    const fsTry = nodesByType(fsCode, "TryStatement")[0]?.["block"];
    assert.equal(analyzeTry(fsTry as AstNode, fsBindings).ioModule, "fs");
    const dbCode = 'import db from "better-sqlite3";\ntry { db.query("x"); } catch {}';
    const dbBindings = moduleBindings(parsedAst(dbCode));
    const dbTry = nodesByType(dbCode, "TryStatement")[0]?.["block"];
    assert.deepEqual(analyzeTry(dbTry as AstNode, dbBindings), {
      ioCall: "query",
      ioModule: "db",
      ioModuleSpecifier: "better-sqlite3",
      ioCategory: "db",
      ioKind: "sync",
    });
    const other = nodesByType("try { foo.bar(); } catch {}", "TryStatement")[0]?.["block"];
    assert.deepEqual(analyzeTry(other as AstNode, new Map()), {
      ioCall: null,
      ioModule: null,
      ioModuleSpecifier: null,
      ioCategory: null,
      ioKind: null,
    });
  });

  it("analyzeCatch 数出语句、空体、参数与处置方式", () => {
    const emptyCode = EMPTY_CATCH;
    const empty = analyzeCatch(emptyCode, nodesByType(emptyCode, "CatchClause")[0]!);
    assert.equal(empty.empty, true);
    assert.equal(empty.statements, 0);
    assert.equal(empty.parameter, null);
    assert.equal(empty.line, 1);
    const loggedCode = 'try { f(); } catch (error) { console.error("x"); }';
    const logged = analyzeCatch(loggedCode, nodesByType(loggedCode, "CatchClause")[0]!);
    assert.equal(logged.empty, false);
    assert.equal(logged.statements, 1);
    assert.equal(logged.logs, true);
    assert.equal(logged.parameter, "error");
    assert.equal(logged.parameterUsed, false);
    const returnedCode =
      "function f() { try { f(); } catch (error) { return { ok: false, error }; } }";
    const returned = analyzeCatch(returnedCode, nodesByType(returnedCode, "CatchClause")[0]!);
    assert.equal(returned.returns, true);
    assert.equal(returned.throws, false);
    const wrappedCode = 'try { f(); } catch (error) { throw new Error("boom"); }';
    const wrapped = analyzeCatch(wrappedCode, nodesByType(wrappedCode, "CatchClause")[0]!);
    assert.equal(wrapped.throws, true);
    assert.equal(wrapped.reraises, false);
    assert.equal(wrapped.rethrowsOriginal, false);
  });

  it("analyzeCatch 的单字符参数能认出重抛原对象", () => {
    const code = "try { f(); } catch (e) { throw e; }";
    const clause = nodesByType(code, "CatchClause")[0]!;
    const facts = analyzeCatch(code, clause);
    assert.equal(facts.throws, true);
    assert.equal(facts.reraises, true);
    assert.equal(facts.rethrowsOriginal, true);
    assert.equal(facts.parameter, "e");
  });

  it("多字符参数重抛原对象（按修好后的字符串匹配写期望）", () => {
    const code = "function f() { try { g(); } catch (error) { throw error; } }";
    const facts = analyzeCatch(code, nodesByType(code, "CatchClause")[0]!);
    assert.equal(facts.parameter, "error");
    assert.equal(facts.throws, true);
    assert.equal(facts.reraises, true);
    assert.equal(facts.rethrowsOriginal, true);
  });

  it("cause 保留原错误：reraises 但不算 rethrowsOriginal", () => {
    const code =
      'function f() { try { g(); } catch (err) { throw new Error("wrap", { cause: err }); } }';
    const facts = analyzeCatch(code, nodesByType(code, "CatchClause")[0]!);
    assert.equal(facts.parameter, "err");
    assert.equal(facts.throws, true);
    assert.equal(facts.reraises, true);
    assert.equal(facts.rethrowsOriginal, false);
  });

  it("analyzeCatch 认出 ENOENT / NOT_FOUND", () => {
    const code =
      'function f() { try { f(); } catch (error) { if (error.code === "ENOENT") return null; throw error; } }';
    const facts = analyzeCatch(code, nodesByType(code, "CatchClause")[0]!);
    assert.equal(facts.mentionsNotFound, true);
    assert.equal(facts.returns, true);
    assert.equal(facts.throws, true);
  });
});

describe("silent-catch 静默吞异常", () => {
  it("通过样本：重抛原对象与 return 都算已处置", async () => {
    const root = await newRepo({
      "a.ts": [
        "function f() {",
        "  try { g(); } catch (e) { throw e; }",
        "  try { g(); } catch (e) { return null; }",
        "}",
      ].join("\n"),
    });
    const result = await runSilentCatch(await contextOf(root));
    assert.deepEqual(result.issues, []);
    assert.deepEqual(result.facts, { scanned: 1, skipped: 0, errors: 0 });
    assert.deepEqual(result.notes, []);
  });

  it("用例里收下抛出物随后断言，不算静默吞异常", async () => {
    const root = await newRepo({
      "test/a.test.ts": [
        LET_CAUGHT,
        "try { run(); } catch (error) {",
        CAUGHT_ASSIGN,
        "}",
        CAUGHT_ASSERT,
      ].join("\n"),
    });
    const result = await runSilentCatch(await contextOf(root));
    assert.deepEqual(result.issues, []);
    assert.deepEqual(result.facts, { scanned: 1, skipped: 0, errors: 0 });
  });

  it("同样形状放在生产文件里仍然判红", async () => {
    const root = await newRepo({
      "lib/a.ts": [
        LET_CAUGHT,
        "try { run(); } catch (error) {",
        CAUGHT_ASSIGN,
        "}",
        CAUGHT_ASSERT,
      ].join("\n"),
    });
    const result = await runSilentCatch(await contextOf(root));
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      ["catch-swallow:lib/a.ts:2"],
    );
  });

  it("失败样本：空 catch、只记日志、无处置、丢原始错误逐条点名", async () => {
    const root = await newRepo({
      "a.ts": [
        EMPTY_CATCH,
        "try { f(); } catch (e) { console.error(e); }",
        "try { f(); } catch (e) { e.message; }",
        'try { f(); } catch (error) { throw new Error("wrap"); }',
      ].join("\n"),
    });
    const result = await runSilentCatch(await contextOf(root));
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      [
        "catch-empty:a.ts:1",
        "catch-swallow:a.ts:2",
        "catch-swallow:a.ts:3",
        "catch-discard:a.ts:4",
        "unlogged-throw:a.ts:4",
      ],
    );
    assert.equal(result.issues[1]?.message, "catch 只记日志，没有重抛或返回");
    assert.equal(result.issues[2]?.message, "catch 没有重抛/返回，异常被吞");
    assert.equal(
      result.issues[3]?.message,
      "catch 抛出新错误但没有保留原始错误（缺 cause 或原对象）",
    );
    assert.equal(
      result.issues[4]?.message,
      "catch 抛出错误但没有记录原始错误（既没写日志，也没有把原始错误带进新错误里）",
    );
    assert.deepEqual(result.facts, { scanned: 1, skipped: 0, errors: 5 });
  });

  it("promise .catch 缺回调、空回调、返回 undefined 各记一条", async () => {
    const root = await newRepo({
      "a.ts": [
        "p.catch();",
        "p.catch(() => {});",
        "p.catch(() => undefined);",
        "p.catch(recover);",
        "p.then(ok).catch(() => 1);",
      ].join("\n"),
    });
    const result = await runSilentCatch(await contextOf(root));
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      ["promise-catch-missing:a.ts:1", "promise-catch-empty:a.ts:2", "promise-catch-empty:a.ts:3"],
    );
    assert.equal(result.issues[0]?.message, "promise .catch 缺回调");
    assert.equal(result.issues[1]?.message, "promise .catch 回调为空，异常被吞");
    assert.equal(result.issues[2]?.message, "promise .catch 返回 undefined，异常被吞");
  });

  it("读失败与解析失败只累计 skipped；全跳过判无证据", async () => {
    const root = await newRepo({
      "a.ts": "const = ;",
      "b.ts": EMPTY_CATCH,
    });
    const result = await runSilentCatch(
      await contextOf(root, {
        read: async () => {
          throw new Error("denied");
        },
      }),
    );
    assert.equal(result.status, NO_EVIDENCE);
    assert.deepEqual(result.issues, []);
    assert.deepEqual(result.facts, { scanned: 0, skipped: 2 });
  });

  it("有 skipped 时即使也有问题仍判无证据，并保留 errors 计数", async () => {
    const root = await newRepo({
      "a.ts": EMPTY_CATCH,
      "b.ts": EMPTY_CATCH,
    });
    const result = await runSilentCatch(
      await contextOf(root, {
        read: async (file: string) => {
          if (file === "b.ts") {
            throw new Error("denied");
          }
          return readRepoFile(root, file);
        },
      }),
    );
    assert.equal(result.status, NO_EVIDENCE);
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      ["catch-empty:a.ts:1"],
    );
    assert.deepEqual(result.facts, { scanned: 1, skipped: 1, errors: 1 });
  });

  it("门禁自身、门禁脚本与非源码不扫", async () => {
    const root = await newRepo({
      "lib/gates/self.ts": EMPTY_CATCH,
      "scripts/gates/self.ts": EMPTY_CATCH,
      "README.md": EMPTY_CATCH,
      [TEST_FILE]: EMPTY_CATCH,
    });
    const result = await runSilentCatch(await contextOf(root));
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      ["catch-empty:test/a.test.ts:1"],
    );
    assert.deepEqual(result.facts, { scanned: 1, skipped: 0, errors: 1 });
  });

  it(".tsx 按 tsx 解析", async () => {
    const root = await newRepo({ "a.tsx": "const view = <div />;\ntry { f(); } catch {}" });
    const result = await runSilentCatch(await contextOf(root));
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      ["catch-empty:a.tsx:2"],
    );
  });

  it("非块体回调与取不到的 callee 不误报", async () => {
    const root = await newRepo({ "a.ts": "p.catch(() => 1);\nq.catch(1);\n" });
    const result = await runSilentCatch(await contextOf(root));
    assert.deepEqual(result.issues, []);
  });
});

describe("lockfile 锁文件", () => {
  const MANIFEST = JSON.stringify({
    name: "x",
    dependencies: { alpha: "^1.0.0" },
    devDependencies: { beta: "^2.0.0" },
    optionalDependencies: { gamma: "^3.0.0" },
  });
  const LOCK =
    "lockfileVersion: 9\nimporters:\n  .:\n    dependencies:\n      alpha: 1.0.0\n    devDependencies:\n      beta: 2.0.0\n    optionalDependencies:\n      gamma: 3.0.0\n";

  it("缺 pnpm-lock.yaml 判无证据", async () => {
    const root = await newRepo({ [PKG]: MANIFEST });
    const result = await runLockfile(await contextOf(root));
    assert.equal(result.status, NO_EVIDENCE);
    assert.deepEqual(result.issues, [
      { id: "no-lockfile", file: "pnpm-lock.yaml", message: "缺少 pnpm-lock.yaml" },
    ]);
    assert.deepEqual(result.facts, { reason: "no-lockfile" });
    assert.deepEqual(result.notes, []);
  });

  it("通过样本：pnpm 复核退出 0 且前后字节未变", async () => {
    const root = await newRepo({ [PKG]: MANIFEST, "pnpm-lock.yaml": LOCK });
    await fakeExecutable(root, "bin/pnpm", PROBE_OK);
    const result = await withPathPrefix(path.join(root, "bin"), async () =>
      runLockfile(await contextOf(root)),
    );
    assert.equal(result.status, "pass");
    assert.deepEqual(result.issues, []);
    assert.deepEqual(result.notes, ["pnpm --frozen-lockfile 复核通过（前后字节未变）"]);
    assert.deepEqual(result.facts, {
      command:
        process.platform === "win32"
          ? "pnpm.cmd install --lockfile-only --frozen-lockfile --ignore-scripts"
          : "pnpm install --lockfile-only --frozen-lockfile --ignore-scripts",
      exitCode: 0,
      lockfile: hash(LOCK),
      manifest: hash(MANIFEST),
    });
  });

  it("失败样本：pnpm 非零退出按漂移判红并带 stderr 末尾", async () => {
    const root = await newRepo({ [PKG]: MANIFEST, "pnpm-lock.yaml": LOCK });
    const lines = ["one", "two", "three", "four", "five", "six", "seven", "eight"];
    await fakeExecutable(
      root,
      "bin/pnpm",
      `for (const line of ${JSON.stringify(lines)}) console.error(line); process.exit(1);`,
    );
    const result = await withPathPrefix(path.join(root, "bin"), async () =>
      runLockfile(await contextOf(root)),
    );
    assert.equal(result.status, "fail");
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      ["drift"],
    );
    assert.equal(
      result.issues[0]?.message,
      "lockfile 与 package.json 漂移（exit 1）：three / four / five / six / seven / eight",
    );
    assert.equal(result.facts?.["exitCode"], 1);
    assert.deepEqual(result.notes, []);
  });

  it("pnpm 改写了锁文件时判证据被污染", async () => {
    const root = await newRepo({ [PKG]: MANIFEST, "pnpm-lock.yaml": LOCK });
    await fakeExecutable(
      root,
      "bin/pnpm",
      String.raw`const fs = require("node:fs"); fs.appendFileSync("pnpm-lock.yaml", "# touched\n"); process.exit(0);`,
    );
    const result = await withPathPrefix(path.join(root, "bin"), async () =>
      runLockfile(await contextOf(root)),
    );
    assert.equal(result.status, NO_EVIDENCE);
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      ["changed:lockfile"],
    );
    assert.equal(result.notes[0], "pnpm 复核期间改写了锁文件或 package.json，本次证据被污染");
    assert.notEqual(result.facts?.["lockfile"], result.facts?.["manifest"]);
  });

  it("pnpm 不可用时降级结构比对并点名缺失依赖", async () => {
    const root = await newRepo({ [PKG]: MANIFEST, "pnpm-lock.yaml": "9\n" });
    const error = "spawn pnpm ENOENT";
    const run: GateContext["run"] = async () => ({ code: null, stdout: "", stderr: "", error });
    const result = await runLockfile(await contextOf(root, { run }));
    assert.equal(result.status, NO_EVIDENCE);
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      [
        "missing:dependencies.alpha",
        "missing:devDependencies.beta",
        "missing:optionalDependencies.gamma",
      ],
    );
    assert.equal(result.issues[0]?.message, "锁文件里找不到 dependencies.alpha");
    assert.equal(result.notes[0], "pnpm 不可用，降级为结构比对：spawn pnpm ENOENT");
    assert.equal(result.facts?.["degraded"], true);
    assert.equal(result.facts["reason"], error);
  });

  it("package.json 不是对象时结构比对点名这一条", async () => {
    const root = await newRepo({ [PKG]: "[]", "pnpm-lock.yaml": LOCK });
    const result = await runLockfile(await contextOf(root, { run: pnpmMissingRun }));
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      ["missing:package.json 不是对象"],
    );
    assert.equal(result.issues[0]?.message, "锁文件里找不到 package.json 不是对象");
  });

  it("win32 走 pnpm.cmd", async () => {
    const root = await newRepo({ [PKG]: MANIFEST, "pnpm-lock.yaml": LOCK });
    const calls: (readonly string[])[] = [];
    const run: GateContext["run"] = async (file: string, args: readonly string[]) => {
      calls.push([file, ...args]);
      return { code: 0, stdout: "", stderr: "", error: null };
    };
    const result = await withPlatform("win32", async (): Promise<GateResult> =>
      runLockfile(await contextOf(root, { run })),
    );
    assert.equal(result.status, "pass");
    assert.deepEqual(calls, [
      ["pnpm.cmd", "install", "--lockfile-only", "--frozen-lockfile", "--ignore-scripts"],
    ]);
  });
});

/** 先写 summary 再补运行标记；真实 reporter 的顺序也是报告落盘后才写标记。 */
const resultFor = async (root: string, summary: string): Promise<GateResult> => {
  await writeCoverageMarker(root, summary);
  return runCoverage(await contextOf(root));
};

describe("coverage 覆盖率", () => {
  const SUMMARY = "coverage/coverage-summary.json";
  const MARKER = "coverage/coverage-run.json";

  it("缺 coverage/coverage-summary.json 判无证据", async () => {
    const result = await runCoverage(await contextOf(await newRepo()));
    assert.equal(result.status, NO_EVIDENCE);
    assert.deepEqual(result.issues, []);
    assert.deepEqual(result.notes, [
      "没有 coverage/coverage-summary.json：测试没跑或 reporter 未产出",
    ]);
    assert.deepEqual(result.facts, { file: SUMMARY, exists: false });
  });

  it("形状不对（坏 JSON、顶层 null、total 不是对象、缺一项计数、计数非有限数）都判无证据", async () => {
    await Promise.all(
      [
        "{ not json",
        "null",
        JSON.stringify({ total: null }),
        JSON.stringify({ total: {} }),
        JSON.stringify({ total: { lines: { total: 5, covered: 5 } } }),
        JSON.stringify({ total: { lines: { total: "5", covered: 5 } } }),
        String.raw`{"total":{"lines":{"total":1e999,"covered":5},"statements":{"total":1,"covered":1},"functions":{"total":1,"covered":1},"branches":{"total":1,"covered":1}}}`,
      ].map(async (raw) => {
        const root = await newRepo({ "a.ts": A_TS, [SUMMARY]: raw });
        const result = await runCoverage(await contextOf(root));
        assert.equal(result.status, NO_EVIDENCE);
        assert.deepEqual(result.notes, [
          "coverage-summary.json 形状不对：读不到 total 里的四项计数",
        ]);
        assert.deepEqual(result.facts, { file: SUMMARY, shape: "bad" });
      }),
    );
  });

  it("没有运行标记时判无证据：旧报告不能当本次测试", async () => {
    const root = await newRepo({
      "a.ts": A_TO_E,
      [SUMMARY]: summaryOf([5, 5], [5, 5], [2, 2], [4, 4]),
    });
    const result = await runCoverage(await contextOf(root));
    assert.equal(result.status, NO_EVIDENCE);
    assert.deepEqual(result.notes, [
      "没有 coverage/coverage-run.json：报告不是本次成功测试产出，不能当本次覆盖率证据",
    ]);
    assert.deepEqual(result.facts, { file: SUMMARY, marker: false });
  });

  it("运行标记形状不对时判无证据", async () => {
    const root = await newRepo({
      "a.ts": A_TO_E,
      [SUMMARY]: summaryOf([5, 5], [5, 5], [2, 2], [4, 4]),
      [MARKER]: '{"schema":2}',
    });
    const result = await runCoverage(await contextOf(root));
    assert.equal(result.status, NO_EVIDENCE);
    assert.deepEqual(result.notes, ["coverage-run.json 形状不对：读不到本次运行标记"]);
    assert.deepEqual(result.facts, { file: MARKER, shape: "bad" });
  });

  it("通过样本：逐文件四项都是 covered === total 时判绿", async () => {
    const root = await newRepo({
      "a.ts": A_TO_E,
      [SUMMARY]: summaryOf([5, 5], [5, 5], [2, 2], [4, 4]),
    });
    const result = await resultFor(root, summaryOf([5, 5], [5, 5], [2, 2], [4, 4]));
    assert.deepEqual(result.issues, []);
    assert.deepEqual(result.notes, [FULL_READING, FULL_NOTICE]);
    assert.deepEqual(result.facts, {
      file: SUMMARY,
      lines: "5/5",
      statements: "5/5",
      functions: "2/2",
      branches: "4/4",
    });
  });

  it("失败样本：逐文件四项各自判红，不给总分互相抵消的余地", async () => {
    const root = await newRepo({
      "a.ts": A_TO_E,
      [SUMMARY]: summaryOf([8, 10], [9, 10], [1, 2], [3, 4]),
    });
    const result = await resultFor(root, summaryOf([8, 10], [9, 10], [1, 2], [3, 4]));
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      ["below:行", "below:语句", "below:函数", "below:分支"],
    );
    assert.equal(result.issues[0]?.message, "行覆盖 8/10（80.00%），低于 100%");
    assert.equal(result.issues[1]?.message, "语句覆盖 9/10（90.00%），低于 100%");
    assert.equal(result.issues[2]?.message, "函数覆盖 1/2（50.00%），低于 100%");
    assert.equal(result.issues[3]?.message, "分支覆盖 3/4（75.00%），低于 100%");
    assert.deepEqual(result.notes, [
      "四项读数：行 8/10、语句 9/10、函数 1/2、分支 3/4",
      "未达 100% 的项：行、语句、函数、分支",
    ]);
  });

  it("分母为 0 不算通过：逐文件 0/0 合法，但全局四项仍按 empty 判", async () => {
    const root = await newRepo({
      "a.ts": A_TS,
      [SUMMARY]: summaryOf([1, 1], [1, 1], [1, 1], [0, 0]),
    });
    const result = await resultFor(root, summaryOf([1, 1], [1, 1], [1, 1], [0, 0]));
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      ["empty:分支"],
    );
    assert.equal(
      result.issues[0]?.message,
      "分支没有可统计的对象：分母 0 的覆盖率不是满分，是没量到",
    );
    assert.deepEqual(result.facts, {
      file: SUMMARY,
      lines: "1/1",
      statements: "1/1",
      functions: "1/1",
      branches: "0/0",
    });
  });

  it("total-only 报告判无证据：total 不能再绕过逐文件目标集", async () => {
    const raw = JSON.stringify({
      total: {
        lines: { total: 5, covered: 5 },
        statements: { total: 5, covered: 5 },
        functions: { total: 2, covered: 2 },
        branches: { total: 4, covered: 4 },
      },
    });
    const root = await newRepo({ "a.ts": A_TO_E, [SUMMARY]: raw });
    const result = await resultFor(root, raw);
    assert.equal(result.status, NO_EVIDENCE);
    assert.deepEqual(result.issues, []);
    const { facts } = result;
    assert.ok(facts !== undefined);
    assert.equal(facts["file"], SUMMARY);
    assert.equal(facts["files"], 0);
    assert.equal(facts["targets"], 1);
    assert.match(String(result.notes[0]), /覆盖率报告不可信/u);
    assert.match(result.notes.join("\n"), /没有逐文件条目/u);
  });

  it("非法计数判无证据：covered > total、负数、小数、非安全整数都拒绝", async () => {
    const cases: readonly [string, string][] = [
      ["covered>total", JSON.stringify({ total: metric4(5, 5), "a.ts": metric4(6, 5) })],
      ["negative", JSON.stringify({ total: metric4(-1, -1), "a.ts": metric4(-1, -1) })],
      ["decimal", JSON.stringify({ total: metric4(1.5, 1.5), "a.ts": metric4(1.5, 1.5) })],
      [
        "unsafe",
        JSON.stringify({ total: metric4(2 ** 60, 2 ** 60), "a.ts": metric4(2 ** 60, 2 ** 60) }),
      ],
    ];
    await Promise.all(
      cases.map(async ([name, raw]) => {
        const root = await newRepo({ "a.ts": A_TO_E, [SUMMARY]: raw });
        const result = await resultFor(root, raw);
        assert.equal(result.status, NO_EVIDENCE, name);
        assert.match(result.notes.join("\n"), /计数不合法/u, name);
      }),
    );
  });

  it("total 与逐文件求和不一致判无证据", async () => {
    const raw = JSON.stringify({
      total: metric4(6, 5),
      "a.ts": metric4(5, 5),
    });
    const root = await newRepo({ "a.ts": A_TO_E, [SUMMARY]: raw });
    const result = await resultFor(root, raw);
    assert.equal(result.status, NO_EVIDENCE);
    assert.match(result.notes.join("\n"), /与逐文件求和不一致/u);
  });

  it("报告缺少目标源码、包含非目标文件、重复文件都判无证据", async () => {
    const missing = await newRepo({
      "a.ts": A_TO_E,
      "b.ts": A_TO_E,
      [SUMMARY]: summaryOf([5, 5], [5, 5], [2, 2], [4, 4]),
    });
    const missingResult = await resultFor(missing, summaryOf([5, 5], [5, 5], [2, 2], [4, 4]));
    assert.equal(missingResult.status, NO_EVIDENCE);
    assert.match(missingResult.notes.join("\n"), /报告缺少 1 个目标源码：b\.ts/u);

    const extra = await newRepo({
      "a.ts": A_TO_E,
      [SUMMARY]: JSON.stringify({
        total: metric4(5, 5),
        "a.ts": metric4(5, 5),
        "b.ts": metric4(5, 5),
      }),
    });
    const extraResult = await resultFor(
      extra,
      JSON.stringify({ total: metric4(5, 5), "a.ts": metric4(5, 5), "b.ts": metric4(5, 5) }),
    );
    assert.equal(extraResult.status, NO_EVIDENCE);
    assert.match(extraResult.notes.join("\n"), /报告包含 1 个非目标文件：b\.ts/u);

    const duplicate = await newRepo({
      "a.ts": A_TO_E,
      [SUMMARY]: JSON.stringify({
        total: metric4(5, 5),
        "./a.ts": metric4(5, 5),
        "a.ts": metric4(5, 5),
      }),
    });
    const duplicateResult = await resultFor(
      duplicate,
      JSON.stringify({
        total: metric4(5, 5),
        "./a.ts": metric4(5, 5),
        "a.ts": metric4(5, 5),
      }),
    );
    assert.equal(duplicateResult.status, NO_EVIDENCE);
    assert.match(duplicateResult.notes.join("\n"), /同一文件出现多次/u);
  });

  it("仓外绝对路径判无证据，不再只是点名后继续读数", async () => {
    const raw = JSON.stringify({
      total: metric4(5, 5),
      "/elsewhere/b.ts": metric4(0, 9),
    });
    const root = await newRepo({ "a.ts": A_TO_E, [SUMMARY]: raw });
    const result = await resultFor(root, raw);
    assert.equal(result.status, NO_EVIDENCE);
    assert.match(result.notes.join("\n"), /仓外路径/u);
  });

  it("绝对仓内路径与 root 尾斜杠都按仓内处理", async () => {
    const root = await newRepo({ "a.ts": A_TO_E });
    const raw = JSON.stringify({
      total: metric4(5, 5),
      [path.join(root, "a.ts")]: metric4(5, 5),
    });
    await writeRepoFile(root, SUMMARY, raw);
    const result = await resultFor(root, raw);
    assert.deepEqual(result.issues, []);
    assert.equal(result.status, undefined);
  });

  it("仓根后多余斜杠留下的绝对路径不能折成仓内相对名", async () => {
    const root = await newRepo({ "a.ts": A_TO_E });
    const raw = JSON.stringify({
      total: metric4(5, 5),
      [`${root}//a.ts`]: metric4(5, 5),
    });
    await writeRepoFile(root, SUMMARY, raw);
    const result = await resultFor(root, raw);
    assert.equal(result.status, NO_EVIDENCE);
    assert.match(result.notes.join("\n"), /仓外路径/u);
  });

  it("运行标记的目标集与当前目标集不一致时判无证据", async () => {
    const root = await newRepo({ "a.ts": A_TO_E });
    const raw = JSON.stringify({ total: metric4(5, 5), "a.ts": metric4(5, 5) });
    await writeRepoFile(root, SUMMARY, raw);
    await writeCoverageMarker(root, raw);
    const markerPath = "coverage/coverage-run.json";
    const marker = JSON.parse(await readRepoFile(root, markerPath)) as Record<string, unknown>;
    marker["targets"] = ["other.ts"];
    await writeRepoFile(root, markerPath, JSON.stringify(marker));
    const result = await runCoverage(await contextOf(root));
    assert.equal(result.status, NO_EVIDENCE);
    assert.match(result.notes.join("\n"), /目标集与当前工作树不一致/u);
  });

  it("同一文件用 ./ 和裸名重复登记时判无证据", async () => {
    const root = await newRepo({ "a.ts": A_TO_E });
    const raw = JSON.stringify({
      total: metric4(10, 10),
      "a.ts": metric4(5, 5),
      "./a.ts": metric4(5, 5),
    });
    await writeRepoFile(root, SUMMARY, raw);
    const result = await resultFor(root, raw);
    assert.equal(result.status, NO_EVIDENCE);
    assert.match(result.notes.join("\n"), /同一文件出现多次/u);
  });

  it("相对路径记录按仓内处理：开头的 ./ 被抹掉", async () => {
    const raw = JSON.stringify({
      total: metric4(5, 5),
      "./a.ts": metric4(5, 5),
    });
    const root = await newRepo({ "a.ts": A_TO_E, [SUMMARY]: raw });
    const result = await resultFor(root, raw);
    assert.equal(result.status, undefined);
    assert.deepEqual(result.issues, []);
  });

  it("报告被改写或输入被改动时，运行标记分别挡住", async () => {
    const first = summaryOf([5, 5], [5, 5], [2, 2], [4, 4]);
    const root = await newRepo({ "a.ts": A_TO_E, [SUMMARY]: first });
    await writeCoverageMarker(root, first);
    const changed = summaryOf([4, 5], [5, 5], [2, 2], [4, 4]);
    await writeRepoFile(root, SUMMARY, changed);
    const reportMismatch = await runCoverage(await contextOf(root));
    assert.equal(reportMismatch.status, NO_EVIDENCE);
    assert.match(reportMismatch.notes.join("\n"), /哈希不一致/u);

    const second = await newRepo({ "a.ts": A_TO_E, [SUMMARY]: first });
    await writeCoverageMarker(second, first);
    await writeRepoFile(second, "a.ts", `${A_TO_E}\n// changed\n`);
    const inputMismatch = await runCoverage(await contextOf(second));
    assert.equal(inputMismatch.status, NO_EVIDENCE);
    assert.match(inputMismatch.notes.join("\n"), /输入哈希与当前工作树不一致/u);
  });
});

describe("relative-escapes 相对引用越界", () => {
  it("通过样本：包内相对引用、别名与非相对说明符", async () => {
    const root = await newRepo({
      [PKG]: "{}",
      "a.ts": [
        'import b from "./b";',
        'import "pkg-name";',
        'import "@scope/x";',
        'import "#alias";',
        'import "./b?raw";',
        'import "./b#fragment";',
        'export * from "./b";',
      ].join("\n"),
      "b.ts": EXPORT_B,
    });
    const result = await runRelativeEscapes(await contextOf(root));
    assert.deepEqual(result.issues, []);
  });

  it("失败样本：../ 越出包根按行点名", async () => {
    const root = await newRepo({
      [PKG]: "{}",
      "a.ts": 'import x from "../outside.ts";\nimport y from "./b";\n',
      "b.ts": EXPORT_B,
    });
    const result = await runRelativeEscapes(await contextOf(root));
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      [ESCAPE_ID],
    );
    assert.equal(result.issues[0]?.message, "引用越出所属包（.）：../outside.ts");
    assert.equal(result.issues[0].line, 1);
  });

  it("子包自己的 package.json 决定包根，../x 回到子包内不报", async () => {
    const root = await newRepo({
      "packages/x/package.json": "{}",
      "packages/x/a.ts": ['import "./b";', 'import "../x/b";', 'import "../../outside";'].join(
        "\n",
      ),
      "packages/x/b.ts": EXPORT_B,
    });
    const result = await runRelativeEscapes(await contextOf(root));
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      ["escape:packages/x/a.ts:3"],
    );
    assert.equal(result.issues[0]?.message, "引用越出所属包（packages/x）：../../outside");
  });

  it("绝对引用（POSIX 与 Windows 盘符）单独点名", async () => {
    const root = await newRepo({
      [PKG]: "{}",
      "a.ts": 'import "/abs/x";\nimport "C:/abs/y";\n',
    });
    const result = await runRelativeEscapes(await contextOf(root));
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      ["absolute:a.ts:1", "absolute:a.ts:2"],
    );
    assert.equal(result.issues[0]?.message, "绝对引用：/abs/x");
  });

  it("?raw / #fragment 剥掉后再判越界", async () => {
    const root = await newRepo({
      [PKG]: "{}",
      "a.ts": 'import x from "../outside?raw";\nimport y from "../outside#frag";\n',
    });
    const result = await runRelativeEscapes(await contextOf(root));
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      [ESCAPE_ID, "escape:a.ts:2"],
    );
    assert.equal(result.issues[0]?.message, "引用越出所属包（.）：../outside?raw");
  });

  it("空相对目标（解析回包根自身）算越界", async () => {
    const root = await newRepo({
      [PKG]: "{}",
      "a.ts": 'export * from "../a";\n',
    });
    const result = await runRelativeEscapes(await contextOf(root));
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      [ESCAPE_ID],
    );
    assert.equal(result.issues[0]?.message, "引用越出所属包（.）：../a");
  });

  it("门禁自身与非源码跳过，读失败点名而不是静默", async () => {
    const root = await newRepo({
      [PKG]: "{}",
      "lib/gates/self.ts": 'import "../x";\n',
      "a.ts": IMPORT_OUTSIDE,
      "README.md": IMPORT_OUTSIDE,
    });
    const result = await runRelativeEscapes(
      await contextOf(root, {
        read: async (file: string) => {
          if (file === "a.ts") {
            throw new Error("denied");
          }
          return readRepoFile(root, file);
        },
      }),
    );
    assert.deepEqual(result.issues, [
      {
        id: "no-evidence:read:a.ts",
        file: "a.ts",
        message: "读不到源码，相对引用扫描不完整",
      },
    ]);
  });

  it("解析器返回空对象时记一条不完整证据", async () => {
    const root = await newRepo({ [PKG]: "{}", "a.ts": IMPORT_OUTSIDE });
    const result = await runRelativeEscapes(await contextOf(root, { parseAst: () => ({}) }));
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      ["no-evidence:parse:a.ts"],
    );
  });
});

describe("runtime-ddl 运行期 DDL", () => {
  it("通过样本：普通查询与注释里的 DDL 都不报", async () => {
    const root = await newRepo({
      "a.ts": [
        'const rows = await db.query("SELECT 1");',
        `// ${sql("CREATE", "TABLE t (id INT);")}`,
        `/* ${sql("ALTER", "TABLE t ADD COLUMN x INT;")} */`,
      ].join("\n"),
    });
    const result = await runRuntimeDdl(await contextOf(root));
    assert.equal(result.status, "pass");
    assert.deepEqual(result.issues, []);
    assert.deepEqual(result.facts, {
      scanned: 1,
      migrationFiles: [MIGRATE_MJS, MIGRATE_TS],
      definitionFiles: [],
    });
  });

  it(`失败样本：运行期 CREATE/ALTER/DROP/${dotted("model", "dbsync")} 按行点名`, async () => {
    const root = await newRepo({
      "a.ts": [
        `await db.query("${sql("CREATE", "TABLE t (id INT)")}");`,
        `await db.query("${sql("alter", "table t add column x int")}");`,
        `await db.query("${sql("DROP", "COLUMN x")}");`,
        `await ${dotted("model", "dbsync")}();`,
        `await ${snake("repair", "column")}(t);`,
      ].join("\n"),
    });
    const result = await runRuntimeDdl(await contextOf(root));
    assert.equal(result.status, "fail");
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      [DDL_ID, "ddl:a.ts:2", "ddl:a.ts:3", "ddl:a.ts:4", "ddl:a.ts:5"],
    );
    assert.equal(
      result.issues[0]?.message,
      `运行期出现 DDL（${sql("CREATE", "TABLE")}）：搬到显式迁移入口`,
    );
    assert.equal(
      result.issues[1]?.message,
      `运行期出现 DDL（${sql("alter", "table")}）：搬到显式迁移入口`,
    );
    assert.deepEqual(result.facts, {
      scanned: 1,
      migrationFiles: [MIGRATE_MJS, MIGRATE_TS],
      definitionFiles: [],
    });
  });

  it("迁移入口与 schema 定义文件豁免", async () => {
    const root = await newRepo({
      "scripts/migrate/001.ts": DDL_SAMPLE,
      "migrations/a.ts": `${sql("ALTER", "TABLE t ADD COLUMN x INT;")}\n`,
      "schema.ts": `${sql("CREATE", "INDEX i ON t (id);")}\n`,
      "a.ts": `${sql("CREATE", "VIEW v AS SELECT 1;")}\n`,
    });
    const result = await runRuntimeDdl(
      await contextOf(root, {
        migrationFiles: ["migrations/a.ts"],
        definitionFiles: ["schema.ts"],
      }),
    );
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      [DDL_ID],
    );
    assert.deepEqual(result.facts, {
      scanned: 1,
      migrationFiles: ["migrations/a.ts"],
      definitionFiles: ["schema.ts"],
    });
  });

  it("读不到源码时判无证据并点名文件", async () => {
    const root = await newRepo({ "a.ts": DDL_SAMPLE });
    const result = await runRuntimeDdl(
      await contextOf(root, {
        read: async () => {
          throw new Error("denied");
        },
      }),
    );
    assert.equal(result.status, NO_EVIDENCE);
    assert.deepEqual(result.issues, [
      { id: "read:a.ts", file: "a.ts", message: "读不到源码，本次 DDL 扫描不完整" },
    ]);
    assert.deepEqual(result.facts, {
      scanned: 0,
      migrationFiles: [MIGRATE_MJS, MIGRATE_TS],
      definitionFiles: [],
    });
  });

  it("部分书读不到时仍保留已扫到的命中但整体判无证据", async () => {
    const root = await newRepo({ "a.ts": DDL_SAMPLE, "b.ts": "SELECT 1;\n" });
    const result = await runRuntimeDdl(
      await contextOf(root, {
        read: async (file: string) => {
          if (file === "b.ts") {
            throw new Error("denied");
          }
          return readRepoFile(root, file);
        },
      }),
    );
    assert.equal(result.status, NO_EVIDENCE);
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      [DDL_ID, "read:b.ts"],
    );
    assert.deepEqual(result.facts, {
      scanned: 1,
      migrationFiles: [MIGRATE_MJS, MIGRATE_TS],
      definitionFiles: [],
    });
  });

  it("非源码、坏源码与大小写变体", async () => {
    const root = await newRepo({
      "README.md": DDL_SAMPLE,
      "a.ts": `${sql("create", "table t (id INT);")}\n${sql("AlTeR", "TaBlE t ADD COLUMN x INT;")}\n`,
    });
    const result = await runRuntimeDdl(await contextOf(root));
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      [DDL_ID, "ddl:a.ts:2"],
    );
    assert.equal(
      result.issues[0]?.message,
      `运行期出现 DDL（${sql("create", "table")}）：搬到显式迁移入口`,
    );
  });
});

describe("io-catch 读写容错", () => {
  it("用例里收下抛出物随后断言，不算读写失败未处置", async () => {
    const root = await newRepo({
      "test/a.test.ts": [FS_IMPORT, LET_CAUGHT, IO_CAUGHT, CAUGHT_ASSERT].join("\n"),
    });
    const result = await runIoCatch(await contextOf(root));
    assert.deepEqual(result.issues, []);
    assert.deepEqual(result.facts, { scanned: 1, ioCatches: 1, skipped: 0, errors: 0 });
  });

  it("同样形状放在生产文件里仍然判红", async () => {
    const root = await newRepo({
      "lib/a.ts": [FS_IMPORT, LET_CAUGHT, IO_CAUGHT, CAUGHT_ASSERT].join("\n"),
    });
    const result = await runIoCatch(await contextOf(root));
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      ["io-catch:lib/a.ts:3"],
    );
  });

  it("通过样本：重抛、如实返回、区分 ENOENT 都不报", async () => {
    const root = await newRepo({
      "a.ts": [FS_IMPORT, 'try { await fs.readFile("x"); } catch (error) { throw error; }'].join(
        "\n",
      ),
      "b.ts":
        'export async function b() { try { await fs.readFile("y"); } catch { return null; } }\n',
      "c.ts":
        'import fs from "node:fs/promises";\nexport async function c() { try { await fs.stat("z"); } catch (error) { if (error.code === "ENOENT") return null; throw error; } }\n',
    });
    const result = await runIoCatch(await contextOf(root));
    assert.equal(result.status, undefined);
    assert.deepEqual(result.issues, []);
    assert.deepEqual(result.facts, { scanned: 3, ioCatches: 3, skipped: 0, errors: 0 });
  });

  it("同一文件里的多个 try 都要扫描（walkAst 的 true 会短路整棵树）", async () => {
    const root = await newRepo({
      "a.ts": [
        FS_IMPORT,
        "export async function f() {",
        '  try { await fs.readFile("x"); } catch (error) { throw error; }',
        '  try { await fs.readFile("y"); } catch { return null; }',
        "}",
      ].join("\n"),
    });
    const result = await runIoCatch(await contextOf(root));
    assert.deepEqual(result.issues, []);
    assert.deepEqual(result.facts, { scanned: 1, ioCatches: 2, skipped: 0, errors: 0 });
  });

  it("失败样本：I/O catch 空着、只记日志都不算容错", async () => {
    const root = await newRepo({
      "a.ts":
        'import { readFile } from "node:fs/promises";\ntry { await readFile("x"); } catch (error) {}\n',
      "b.ts": [
        'import db from "node:sqlite";',
        'try { db.query("select 1"); } catch (error) { console.log(error); }',
      ].join("\n"),
      "c.ts": 'try { readFileSync("x"); } catch (error) { console.log(error); }\n',
    });
    const result = await runIoCatch(await contextOf(root));
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      ["io-catch:a.ts:2", "io-catch:b.ts:2", "io-catch:c.ts:1"],
    );
    assert.equal(
      result.issues[0]?.message,
      "catch 未重抛、未如实返回，也未区分 ENOENT/NOT_FOUND（I/O: fs）",
    );
    assert.equal(
      result.issues[1]?.message,
      "catch 未重抛、未如实返回，也未区分 ENOENT/NOT_FOUND（I/O: db）",
    );
    assert.equal(
      result.issues[2]?.message,
      "catch 未重抛、未如实返回，也未区分 ENOENT/NOT_FOUND（I/O: readFileSync）",
    );
    assert.deepEqual(result.facts, { scanned: 3, ioCatches: 3, skipped: 0, errors: 3 });
  });

  it("非 I/O 的 try、没有 catch 的 try、门禁自身与非源码都不参与统计", async () => {
    const root = await newRepo({
      "a.ts": [
        'try { JSON.parse("x"); } catch (error) { console.error(error); }',
        'try { JSON.parse("y"); } finally { cleanup(); }',
        'try { await fs.readFile("z"); } catch (error) { console.error(error); }',
      ].join("\n"),
      "lib/gates/self.ts": IO_CATCH_SAMPLE,
      "scripts/gates/self.ts": IO_CATCH_SAMPLE,
      "README.md": IO_CATCH_SAMPLE,
    });
    const result = await runIoCatch(await contextOf(root));
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      ["io-catch:a.ts:3"],
    );
    assert.deepEqual(result.facts, { scanned: 1, ioCatches: 1, skipped: 0, errors: 1 });
  });

  it("读失败且没有问题时报无证据", async () => {
    const root = await newRepo({ "a.ts": A_TS });
    const result = await runIoCatch(
      await contextOf(root, {
        read: async () => {
          throw new Error("denied");
        },
      }),
    );
    assert.equal(result.status, NO_EVIDENCE);
    assert.deepEqual(result.issues, []);
    assert.deepEqual(result.facts, { scanned: 0, ioCatches: 0, skipped: 1 });
  });

  it("读失败但同时有命中时保留问题并记 errors", async () => {
    const root = await newRepo({
      "a.ts": IO_CATCH_SAMPLE,
      "b.ts": "const b = 1;\n",
    });
    const result = await runIoCatch(
      await contextOf(root, {
        read: async (file: string) => {
          if (file === "b.ts") {
            throw new Error("denied");
          }
          return readRepoFile(root, file);
        },
      }),
    );
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      ["io-catch:a.ts:1"],
    );
    assert.deepEqual(result.facts, { scanned: 1, ioCatches: 1, skipped: 1, errors: 1 });
  });

  it("解析器返回空对象时记不完整证据", async () => {
    const root = await newRepo({
      "a.ts": IO_CATCH_SAMPLE,
    });
    const result = await runIoCatch(await contextOf(root, { parseAst: () => ({}) }));
    assert.equal(result.status, NO_EVIDENCE);
    assert.deepEqual(result.facts, {
      scanned: 0,
      ioCatches: 0,
      skipped: 1,
      errors: 1,
      unparsed: 1,
    });
  });
});

describe("type-escapes 类型逃逸", () => {
  const ZERO_COUNTS = JSON.stringify({
    any: 0,
    "as-unknown-as": 0,
    "ts-ignore": 0,
    "ts-expect-error": 0,
  });

  it("通过样本：四类逃逸都有同/上一行的 type-escape 理由", async () => {
    const root = await newRepo({
      "a.ts": [
        `${TYPE_ESCAPE_SAMPLE} // type-escape: 第三方库缺类型`,
        "// type-escape: 生成代码",
        "const b = value as unknown as string;",
        "// type-escape: 迁移期兼容",
        "// @ts-ignore",
        "const c = value;",
        "const d = value satisfies any; // type-escape: 兼容旧版",
        "// type-escape: 需要忽略",
        "// @ts-expect-error",
        "const e = value;",
      ].join("\n"),
    });
    const result = await runTypeEscapes(await contextOf(root));
    assert.equal(result.status, "pass");
    assert.deepEqual(result.issues, []);
    assert.deepEqual(result.counts, {
      any: 2,
      "as-unknown-as": 1,
      "ts-ignore": 1,
      "ts-expect-error": 1,
    });
    assert.equal(
      result.facts?.["counts"],
      JSON.stringify({ any: 2, "as-unknown-as": 1, "ts-ignore": 1, "ts-expect-error": 1 }),
    );
  });

  it("失败样本：无理由的四类逃逸各点名一次，as unknown as 只计外层", async () => {
    const root = await newRepo({
      "a.ts": [
        TYPE_ESCAPE_SAMPLE,
        "const b = value as unknown as string;",
        "// @ts-ignore",
        "const c = value;",
        "// @ts-expect-error",
        "const d = value;",
      ].join("\n"),
    });
    const result = await runTypeEscapes(await contextOf(root));
    assert.equal(result.status, "fail");
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      [
        "escape:a.ts:1:any",
        "escape:a.ts:2:as-unknown-as",
        "escape:a.ts:3:ts-ignore",
        "escape:a.ts:5:ts-expect-error",
      ],
    );
    assert.deepEqual(
      result.issues.map((issue) => issue.line),
      [1, 2, 3, 5],
    );
    assert.equal(result.issues[0]?.message, "类型逃逸（any）缺少 type-escape: 理由");
    assert.deepEqual(result.counts, {
      any: 1,
      "as-unknown-as": 1,
      "ts-ignore": 1,
      "ts-expect-error": 1,
    });
  });

  it("理由不足四个字符不算豁免", async () => {
    const root = await newRepo({
      "a.ts": [
        `${TYPE_ESCAPE_SAMPLE} // type-escape: abc`,
        `${TYPE_ESCAPE_SAMPLE.replace("a =", "b =")} // type-escape:`,
      ].join("\n"),
    });
    const result = await runTypeEscapes(await contextOf(root));
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      ["escape:a.ts:1:any", "escape:a.ts:2:any"],
    );
  });

  it("字符串里的指令不算注释，块注释跨行仍计入", async () => {
    const root = await newRepo({
      "a.ts": [
        'const s = "// @ts-ignore"; // @ts-expect-error',
        "/* @ts-ignore */",
        "const t = 1;",
      ].join("\n"),
    });
    const result = await runTypeEscapes(await contextOf(root));
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      ["escape:a.ts:1:ts-expect-error", "escape:a.ts:2:ts-ignore"],
    );
    assert.deepEqual(result.counts, {
      any: 0,
      "as-unknown-as": 0,
      "ts-ignore": 1,
      "ts-expect-error": 1,
    });
  });

  it("读不到源码判无证据并点名文件", async () => {
    const root = await newRepo({ "a.ts": A_TS, "b.ts": "const b = 1;\n" });
    const result = await runTypeEscapes(
      await contextOf(root, {
        read: async (file: string) => {
          if (file === "a.ts") {
            throw new Error("denied");
          }
          return readRepoFile(root, file);
        },
      }),
    );
    assert.equal(result.status, NO_EVIDENCE);
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      ["read:a.ts"],
    );
    assert.equal(result.issues[0]?.message, "读不到源码，本次类型逃逸统计不完整");
    assert.ok(result.facts !== undefined);
    assert.equal(result.facts["scanned"], 1);
    assert.equal(result.facts["counts"], ZERO_COUNTS);
  });

  it("解析失败判无证据并带上具体错误", async () => {
    const root = await newRepo({ "bad.ts": "const = ;\n" });
    const result = await runTypeEscapes(await contextOf(root));
    assert.equal(result.status, NO_EVIDENCE);
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      ["no-evidence:parse:bad.ts"],
    );
    assert.ok(String(result.issues[0]?.message).startsWith("解析失败，本次检查不完整："));
    assert.ok(result.facts !== undefined);
    assert.equal(result.facts["scanned"], 1);
    assert.equal(result.facts["counts"], ZERO_COUNTS);
  });

  it("非 TS 后缀不扫描，tsx 走 tsx 解析", async () => {
    const root = await newRepo({
      "a.js": `${TYPE_ESCAPE_SAMPLE}\n`,
      "README.md": `${TYPE_ESCAPE_SAMPLE}\n`,
      "c.tsx": "export const c = (value: unknown) => value as any;\n",
    });
    const result = await runTypeEscapes(await contextOf(root));
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      ["escape:c.tsx:1:any"],
    );
    assert.equal(result.facts?.["scanned"], 1);
  });
});

describe("assembly-smoke 装配冒烟", () => {
  // 期望值独立算：printf 'export const host = 1;\n' | shasum -a 256 得内容摘要，
  // 再对 {"version":1,"files":[["host.ts",<内容摘要>]]} 取 sha256。
  const HOST_HASH = "010c8bd388d766d0220fb7f7d41cd152a4120f38300098c26bef5bba686785a6";
  const HOST = "export const host = 1;\n";
  const PATCH = "[]\n";
  const EVIDENCE = ".gates/assembly.json";
  const valid = (patch: Record<string, unknown> = {}): string =>
    JSON.stringify({
      version: 1,
      hash: HOST_HASH,
      ok: true,
      startedAt: "2026-01-01T00:00:00.000Z",
      endedAt: "2026-01-01T00:00:10.000Z",
      command: "pnpm dev",
      url: "http://127.0.0.1:3123/__gates_probe",
      nonce: "nonce-1",
      pid: 4321,
      port: 3123,
      httpStatus: 200,
      jsonOk: true,
      childAlive: true,
      ...patch,
    });

  it("通过样本：装配哈希与证据逐字段一致", async () => {
    const root = await newRepo({ "host.ts": HOST, [EVIDENCE]: valid() });
    const result = await runAssemblySmoke(await assemblyContext(root));
    assert.equal(result.status, "pass");
    assert.deepEqual(result.issues, []);
    assert.deepEqual(result.notes, [`装配哈希 ${HOST_HASH}`]);
    assert.deepEqual(result.facts, {
      hash: HOST_HASH,
      evidenceHash: HOST_HASH,
      evidenceHttpStatus: 200,
      evidencePid: 4321,
      evidencePort: 3123,
      assemblyFiles: ["host.ts"],
    });
  });

  it("未配置装配文件时按不适用跳过", async () => {
    const root = await newRepo({ "README.md": "hello\n" });
    const ctx = await contextOf(root, { assemblyFiles: [] });
    const result = await runAssemblySmoke(ctx);
    assert.equal(result.status, "not-applicable");
    assert.equal(result.skipped, "未配置装配文件（assemblyFiles 为空）");
    assert.deepEqual(result.issues, []);
    assert.deepEqual(result.facts, { assemblyFiles: [] });
    assert.equal(await assemblyHash(ctx), null);
  });

  it("配置了但文件不在清单里时判无证据，不冒充不适用", async () => {
    const root = await newRepo({ "host.ts": HOST });
    const ctx = await contextOf(root, {
      assemblyFiles: ["host.ts", PATCH_FILE],
    });
    const result = await runAssemblySmoke(ctx);
    assert.equal(result.status, NO_EVIDENCE);
    assert.equal(result.skipped, undefined);
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      [`assembly-missing:${PATCH_FILE}`],
    );
    assert.deepEqual(result.facts, {
      assemblyFiles: [PATCH_FILE, "host.ts"],
      missing: [PATCH_FILE],
    });
    assert.equal(await assemblyHash(ctx), null);
  });

  it("文件在清单里但读不出来时点名文件与错误码", async () => {
    const root = await newRepo({ "host.ts": HOST });
    const result = await runAssemblySmoke(
      await assemblyContext(root, {
        read: async () => {
          throw Object.assign(new Error("denied"), { code: "EACCES" });
        },
      }),
    );
    assert.equal(result.status, NO_EVIDENCE);
    assert.deepEqual(result.issues, [
      {
        id: UNREADABLE_HOST,
        file: "host.ts",
        message: "装配文件读取失败（EACCES）",
      },
    ]);
    assert.deepEqual(result.facts, {
      assemblyFiles: ["host.ts"],
      readErrors: ["host.ts: EACCES"],
    });
  });

  it("读取异常没有字符串 code 时记 UNKNOWN", async () => {
    const root = await newRepo({ "host.ts": HOST });
    const notAnError: unknown = null;
    const readers = [
      async (): Promise<string> => {
        throw notAnError;
      },
      async (): Promise<string> => {
        throw Object.assign(new Error("boom"), { code: 1 });
      },
    ];
    const results = await Promise.all(
      readers.map(async (read) => runAssemblySmoke(await assemblyContext(root, { read }))),
    );
    for (const result of results) {
      assert.equal(result.status, NO_EVIDENCE);
      assert.deepEqual(result.facts, {
        assemblyFiles: ["host.ts"],
        readErrors: ["host.ts: UNKNOWN"],
      });
    }
  });

  it("第二遍读取失败时不留部分哈希", async () => {
    let reads = 0;
    const read = async (): Promise<string> => {
      reads += 1;
      if (reads === 2) {
        throw Object.assign(new Error("boom"), { code: "EIO" });
      }
      return HOST;
    };
    const result = await runAssemblySmoke(
      await assemblyContext(await newRepo({ "host.ts": HOST }), { read }),
    );
    assert.equal(result.status, NO_EVIDENCE);
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      [UNREADABLE_HOST],
    );
    assert.equal(result.facts?.["hash"], undefined);
  });

  it("https 证据地址也接受", async () => {
    const root = await newRepo({
      "host.ts": HOST,
      [EVIDENCE]: valid({ url: "https://127.0.0.1:3123/__gates_probe" }),
    });
    const result = await runAssemblySmoke(await assemblyContext(root));
    assert.equal(result.status, "pass");
  });

  it("证据读完后装配文件变化时判无一致快照", async () => {
    const root = await newRepo({ "host.ts": HOST, [EVIDENCE]: valid() });
    const evidence = valid();
    let reads = 0;
    const read = async (relativePath: string): Promise<string> => {
      if (relativePath === EVIDENCE) {
        return evidence;
      }
      if (relativePath === "host.ts") {
        reads += 1;
        return reads >= 3 ? "export const host = 2;\n" : HOST;
      }
      return readRepoFile(root, relativePath);
    };
    const result = await runAssemblySmoke(await assemblyContext(root, { read }));
    assert.equal(result.status, NO_EVIDENCE);
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      ["assembly-unstable:host.ts"],
    );
    assert.notEqual(result.facts?.["recheckHash"], HOST_HASH);
  });

  it("证据读完后的复核读取失败也判无证据", async () => {
    const root = await newRepo({ "host.ts": HOST, [EVIDENCE]: valid() });
    const evidence = valid();
    let reads = 0;
    const read = async (relativePath: string): Promise<string> => {
      if (relativePath === EVIDENCE) {
        return evidence;
      }
      if (relativePath === "host.ts") {
        reads += 1;
        if (reads >= 3) {
          throw Object.assign(new Error("boom"), { code: "EIO" });
        }
        return HOST;
      }
      return readRepoFile(root, relativePath);
    };
    const result = await runAssemblySmoke(await assemblyContext(root, { read }));
    assert.equal(result.status, NO_EVIDENCE);
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      [UNREADABLE_HOST],
    );
    assert.equal(result.facts?.["recheckHash"], "missing");
  });

  it("解析不了的地址判 incomplete:url", async () => {
    const root = await newRepo({ "host.ts": HOST, [EVIDENCE]: valid({ url: "http://[" }) });
    const result = await runAssemblySmoke(await assemblyContext(root));
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      ["incomplete:url"],
    );
  });

  it("问题清单把四类原因各写成一行", () => {
    const lines = assemblyProblemLines({
      configured: ["host.ts"],
      hash: null,
      entries: [],
      invalid: [{ file: "bad.ts", reason: "路径为空" }],
      missing: ["gone.ts"],
      readErrors: [{ file: "host.ts", code: "EACCES" }],
      unstable: [PATCH_FILE],
    });
    assert.deepEqual(lines, [
      "- bad.ts：路径无效（路径为空）",
      "- gone.ts：不在仓库清单里（未跟踪、被忽略，或路径大小写/写法不符）",
      "- host.ts：读取失败（EACCES）",
      `- ${PATCH_FILE}：两次读取内容不一致（文件在读取期间被修改）`,
    ]);
  });

  it("路径写法非法时逐条点名，不静默丢弃", async () => {
    const root = await newRepo({ "host.ts": HOST });
    const cases = [
      "",
      "C:foo",
      "a//b",
      "./host.ts",
      "/tmp/host.ts",
      "../host.ts",
      String.raw`host.ts\x`,
      " host.ts",
    ];
    const results = await Promise.all(
      cases.map(async (file) => ({
        file,
        result: await runAssemblySmoke(await contextOf(root, { assemblyFiles: [file] })),
      })),
    );
    for (const { file, result } of results) {
      assert.equal(result.status, NO_EVIDENCE, file);
      assert.deepEqual(
        result.issues.map((issue) => issue.id),
        [`assembly-invalid:${file}`],
        file,
      );
      assert.match(String(result.issues[0]?.message), /路径无效/u);
    }
  });

  it("证据文件缺失 / 坏 JSON / 版本不对 / 不是对象都判无证据", async () => {
    const missing = await runAssemblySmoke(
      await assemblyContext(await newRepo({ "host.ts": HOST })),
    );
    assert.equal(missing.status, NO_EVIDENCE);
    assert.deepEqual(missing.issues, [
      {
        id: NO_EVIDENCE,
        file: EVIDENCE,
        message: "装配改动缺少启动证据记录（先跑 gates record --live）",
      },
    ]);
    assert.deepEqual(missing.notes, [`当前装配哈希 ${HOST_HASH}`]);
    await Promise.all(
      ["{", "[]", JSON.stringify({ version: 2, hash: HOST_HASH, ok: true })].map(async (raw) => {
        const result = await runAssemblySmoke(
          await assemblyContext(await newRepo({ "host.ts": HOST, [EVIDENCE]: raw })),
        );
        assert.equal(result.status, NO_EVIDENCE);
        assert.deepEqual(result.issues, [
          {
            id: "bad-evidence",
            file: EVIDENCE,
            message: "启动证据记录格式不对（version 必须为 1）",
          },
        ]);
        assert.deepEqual(result.notes, [`当前装配哈希 ${HOST_HASH}`]);
      }),
    );
  });

  it("证据文件读不出来时区分权限错误与缺失", async () => {
    const root = await newRepo({ "host.ts": HOST });
    const result = await runAssemblySmoke(
      await assemblyContext(root, {
        read: async (file: string) => {
          if (file === EVIDENCE) {
            throw Object.assign(new Error("denied"), { code: "EACCES" });
          }
          return readRepoFile(root, file);
        },
      }),
    );
    assert.equal(result.status, NO_EVIDENCE);
    assert.deepEqual(result.issues, [
      {
        id: "evidence-unreadable",
        file: EVIDENCE,
        message: "启动证据记录读取失败（EACCES）",
      },
    ]);
  });

  it("哈希不匹配判 changed，ok 不为 true 判 not-ok", async () => {
    const changedRoot = await newRepo({
      "host.ts": HOST,
      [EVIDENCE]: valid({ hash: "deadbeef" }),
    });
    const changed = await runAssemblySmoke(await assemblyContext(changedRoot));
    assert.equal(changed.status, NO_EVIDENCE);
    assert.deepEqual(changed.issues, [
      { id: "changed", file: EVIDENCE, message: "装配文件变了，需重新记录一次真实启动" },
    ]);
    const notOkRoot = await newRepo({ "host.ts": HOST, [EVIDENCE]: valid({ ok: false }) });
    const notOk = await runAssemblySmoke(await assemblyContext(notOkRoot));
    assert.deepEqual(notOk.issues, [
      { id: "not-ok", file: EVIDENCE, message: "启动证据不是通过态（ok: true）" },
    ]);
  });

  it("十项字段缺失逐个点名，facts 回填原始值", async () => {
    const evidence = valid({
      startedAt: "",
      endedAt: 5,
      command: "",
      url: "",
      nonce: 0,
      pid: 0,
      port: 70_000,
      httpStatus: 201,
      jsonOk: false,
      childAlive: false,
    });
    const result = await runAssemblySmoke(
      await assemblyContext(await newRepo({ "host.ts": HOST, [EVIDENCE]: evidence })),
    );
    assert.equal(result.status, NO_EVIDENCE);
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      [
        "incomplete:startedAt",
        "incomplete:endedAt",
        "incomplete:command",
        "incomplete:url",
        "incomplete:nonce",
        INCOMPLETE_PID,
        "incomplete:port",
        "incomplete:httpStatus",
        "incomplete:jsonOk",
        "incomplete:childAlive",
      ],
    );
    assert.equal(
      result.issues[0]?.message,
      "启动证据的 startedAt 无效：需要可解析的 ISO 8601 时间",
    );
    assert.deepEqual(result.facts, {
      hash: HOST_HASH,
      evidenceHash: HOST_HASH,
      evidenceHttpStatus: 201,
      evidencePid: 0,
      evidencePort: 70_000,
      assemblyFiles: ["host.ts"],
    });
  });

  it("小数、不安全整数、时间倒挂与空白字符串都被拒绝", async () => {
    const evidence = valid({
      startedAt: "2026-01-01T00:00:10.000Z",
      endedAt: "2026-01-01T00:00:00.000Z",
      command: " ",
      nonce: " ",
      pid: 1.5,
      port: 1.5,
    });
    const root = await newRepo({ "host.ts": HOST, [EVIDENCE]: evidence });
    const invalid = await runAssemblySmoke(await assemblyContext(root));
    assert.deepEqual(
      invalid.issues.map((issue) => issue.id),
      [
        "incomplete:command",
        "incomplete:nonce",
        INCOMPLETE_PID,
        "incomplete:port",
        "incomplete:endedAt",
      ],
    );
    assert.equal(invalid.issues.at(-1)?.message, "启动证据的 endedAt 早于 startedAt");
    const infinityEvidence = valid().replace('"pid":4321', '"pid":1e400');
    const infinityRoot = await newRepo({ "host.ts": HOST, [EVIDENCE]: infinityEvidence });
    const infinity = await runAssemblySmoke(await assemblyContext(infinityRoot));
    assert.deepEqual(
      infinity.issues.map((issue) => issue.id),
      [INCOMPLETE_PID],
    );
  });

  it("缺失字段在 facts 里记 missing", async () => {
    const root = await newRepo({
      "host.ts": HOST,
      [EVIDENCE]: JSON.stringify({ version: 1, hash: HOST_HASH, ok: true }),
    });
    const result = await runAssemblySmoke(await assemblyContext(root));
    assert.deepEqual(result.facts, {
      hash: HOST_HASH,
      evidenceHash: HOST_HASH,
      evidenceHttpStatus: "missing",
      evidencePid: "missing",
      evidencePort: "missing",
      assemblyFiles: ["host.ts"],
    });
  });

  it("哈希覆盖完整清单：重复去重、顺序无关、分隔字符不再产生歧义", async () => {
    const both = await newRepo({
      "host.ts": HOST,
      [PATCH_FILE]: PATCH,
    });
    const files = [PATCH_FILE, "host.ts"];
    const once = await assemblyHash(await contextOf(both, { files, assemblyFiles: ["host.ts"] }));
    const duplicate = await assemblyHash(
      await contextOf(both, { files, assemblyFiles: ["host.ts", "host.ts"] }),
    );
    const ordered = await assemblyHash(
      await contextOf(both, {
        files,
        assemblyFiles: ["host.ts", PATCH_FILE],
      }),
    );
    const reversed = await assemblyHash(
      await contextOf(both, {
        files,
        assemblyFiles: [PATCH_FILE, "host.ts"],
      }),
    );
    assert.notEqual(once, null);
    assert.equal(duplicate, once);
    assert.equal(reversed, ordered);
    assert.notEqual(ordered, once);

    const oneFile = await assemblyHash(
      await assemblyContext(await newRepo({ "host.ts": "x\u0001cordis.patch.yml\u0000y" })),
    );
    const twoFiles = await assemblyHash(
      await contextOf(await newRepo({ "host.ts": "x", [PATCH_FILE]: "y" }), {
        assemblyFiles: ["host.ts", PATCH_FILE],
      }),
    );
    assert.notEqual(oneFile, null);
    assert.notEqual(twoFiles, null);
    assert.notEqual(oneFile, twoFiles);
  });

  it("两次读取内容不一致时判无一致快照", async () => {
    let reads = 0;
    const result = await runAssemblySmoke(
      await assemblyContext(await newRepo({ "host.ts": HOST }), {
        read: async () => {
          reads += 1;
          return reads % 2 === 1 ? "a\n" : "b\n";
        },
      }),
    );
    assert.equal(result.status, NO_EVIDENCE);
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      ["assembly-unstable:host.ts"],
    );
    assert.equal(result.facts?.["hash"], undefined);
    assert.deepEqual(result.facts, {
      assemblyFiles: ["host.ts"],
      unstable: ["host.ts"],
    });
  });
});

describe("unchecked 摘要锁", () => {
  it("摘要取 sha256 前 16 位十六进制", () => {
    // 期望值独立算：printf 'x\n' | shasum -a 256 的前 16 位
    assert.equal(digestOf("x\n"), "73cb3858a687a849");
    assert.equal(digestOf("y\n"), "3bb2abb69ebb27fb");
    assert.equal(digestOf(""), "e3b0c44298fc1c14");
  });

  it("摘要对得上时不报问题，并把本次摘要带出来", async () => {
    const root = await newRepo({ "lib/a.md": "x\n" });
    const ctx = await contextOf(root, {
      files: ["lib/a.md"],
      unchecked: [{ pattern: "lib/a.md", checkedBy: DOC_SYNC, reason: DOC_PROJECTION }],
      baseline: { version: 1, gates: {}, unchecked: { "lib/a.md": "73cb3858a687a849" } },
    });
    const scan = await scanUnchecked(ctx);
    assert.deepEqual(scan.issues, []);
    assert.deepEqual(scan.current, { "lib/a.md": "73cb3858a687a849" });
  });

  it("内容变了判红，文案点名基线与现值", async () => {
    const root = await newRepo({ "lib/a.md": "y\n" });
    const ctx = await contextOf(root, {
      files: ["lib/a.md"],
      unchecked: [{ pattern: "lib/a.md", checkedBy: DOC_SYNC, reason: DOC_PROJECTION }],
      baseline: { version: 1, gates: {}, unchecked: { "lib/a.md": "73cb3858a687a849" } },
    });
    const scan = await scanUnchecked(ctx);
    assert.deepEqual(
      scan.issues.map((issue) => issue.id),
      ["unchecked:digest-changed:lib/a.md"],
    );
    assert.match(scan.issues[0]?.message ?? "", /基线 73cb3858a687a849 → 现在 3bb2abb69ebb27fb/u);
  });

  it("缺摘要记录判红，文案指向 --init 与 --update", async () => {
    const root = await newRepo({ "lib/a.md": "x\n" });
    const ctx = await contextOf(root, {
      files: ["lib/a.md"],
      unchecked: [{ pattern: "lib/a.md", checkedBy: DOC_SYNC, reason: DOC_PROJECTION }],
    });
    const scan = await scanUnchecked(ctx);
    assert.deepEqual(
      scan.issues.map((issue) => issue.id),
      ["unchecked:digest-missing:lib/a.md"],
    );
    assert.match(scan.issues[0]?.message ?? "", /--init/u);
    assert.match(scan.issues[0]?.message ?? "", /--update/u);
  });

  it("读不到正文判红，且不写进本次摘要表", async () => {
    const root = await newRepo({ "lib/a.md": "x\n" });
    const ctx = await contextOf(root, {
      files: ["lib/a.md"],
      unchecked: [{ pattern: "lib/a.md", checkedBy: DOC_SYNC, reason: DOC_PROJECTION }],
      read: () => Promise.reject(new Error("EACCES")),
    });
    const scan = await scanUnchecked(ctx);
    assert.deepEqual(
      scan.issues.map((issue) => issue.id),
      ["no-evidence:unchecked:unreadable:lib/a.md"],
    );
    assert.deepEqual(scan.current, {});
  });

  it("一条都没命中的白名单条目判失效", async () => {
    const root = await newRepo({ "lib/a.md": "x\n" });
    const ctx = await contextOf(root, {
      files: ["lib/a.md"],
      unchecked: [{ pattern: "LICENSE", checkedBy: "人工复核", reason: "许可证正文没有解析器" }],
    });
    const scan = await scanUnchecked(ctx);
    assert.deepEqual(
      scan.issues.map((issue) => issue.id),
      ["unchecked:stale-entry:LICENSE"],
    );
    assert.match(scan.issues[0]?.message ?? "", /已经失效/u);
  });

  it("摘要表里的残留项判红", async () => {
    const root = await newRepo({ "lib/a.md": "x\n" });
    const ctx = await contextOf(root, {
      files: ["lib/a.md"],
      unchecked: [{ pattern: "lib/a.md", checkedBy: DOC_SYNC, reason: DOC_PROJECTION }],
      baseline: {
        version: 1,
        gates: {},
        unchecked: { "lib/a.md": "73cb3858a687a849", "lib/gone.md": "3bb2abb69ebb27fb" },
      },
    });
    const scan = await scanUnchecked(ctx);
    assert.deepEqual(
      scan.issues.map((issue) => issue.id),
      ["unchecked:digest-stale:lib/gone.md"],
    );
  });

  it("没有白名单时既不报问题也不带摘要", async () => {
    const root = await newRepo({ "lib/a.md": "x\n" });
    const ctx = await contextOf(root, { files: ["lib/a.md"] });
    const scan = await scanUnchecked(ctx);
    assert.deepEqual(scan.issues, []);
    assert.deepEqual(scan.current, {});
  });

  it("更新计划自动收新增与清理，内容变化一律拒绝", () => {
    const baseline: BaselineFile = {
      version: 1,
      gates: {},
      unchecked: { "lib/same.md": "73cb3858a687a849", "lib/changed.md": "73cb3858a687a849" },
    };
    const plan = planDigestUpdate(baseline, {
      "lib/same.md": "73cb3858a687a849",
      "lib/changed.md": "3bb2abb69ebb27fb",
      "lib/new.md": "e3b0c44298fc1c14",
    });
    assert.deepEqual(plan.entries, {
      "lib/same.md": "73cb3858a687a849",
      "lib/new.md": "e3b0c44298fc1c14",
    });
    assert.deepEqual(plan.refusals, [
      "unchecked: lib/changed.md 的内容已变（基线 73cb3858a687a849 → 现在 3bb2abb69ebb27fb），拒绝自动更新（请人工改基线并写 reason）",
    ]);
  });

  it("基线文件按字典序写摘要表，空表时整个键省略", async () => {
    const root = await newRepo({ [PKG]: "{}\n" });
    await saveBaseline(root, BASELINE_PATH, {
      version: 1,
      gates: { lint: { count: 0 } },
      unchecked: { "lib/z.sh": "3bb2abb69ebb27fb", "lib/a.npmrc": "73cb3858a687a849" },
    });
    const raw = await readRepoFile(root, BASELINE_PATH);
    const order = Array.from(
      raw.matchAll(/"lib\/(?<name>[^"]+)"/gu),
      (match) => match.groups?.["name"],
    );
    assert.deepEqual(order, ["a.npmrc", "z.sh"]);
    await saveBaseline(root, BASELINE_PATH, { version: 1, gates: { lint: { count: 0 } } });
    assert.equal(
      await readRepoFile(root, BASELINE_PATH),
      '{\n  "version": 1,\n  "gates": {\n    "lint": {\n      "count": 0\n    }\n  }\n}\n',
    );
  });
});
// __MORE__

describe("gates 加固回归（catch 事实边界）", () => {
  it("字符串与注释里的 cause 不算保留原始错误", async () => {
    const root = await newRepo({
      "a.ts": [
        'try { f(); } catch (e) { throw new Error("cause: e"); }',
        'try { f(); } catch (e) { throw new Error(/* cause: e */ "x"); }',
        'try { f(); } catch (e) { throw new Error("x", { cause: e }); }',
      ].join("\n"),
    });
    const result = await runSilentCatch(await contextOf(root));
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      [
        "catch-discard:a.ts:1",
        "unlogged-throw:a.ts:1",
        "catch-discard:a.ts:2",
        "unlogged-throw:a.ts:2",
      ],
    );
    assert.equal(result.facts?.["errors"], 4);
  });

  it("catch 参数被改写后 throw 不算原样重抛", async () => {
    const root = await newRepo({
      "a.ts": "try { f(); } catch (e) { e = new Error(); throw e; }",
    });
    const result = await runSilentCatch(await contextOf(root));
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      ["catch-discard:a.ts:1", "unlogged-throw:a.ts:1"],
    );
  });

  it("部分路径重抛单独报 catch-partial", async () => {
    const root = await newRepo({
      "a.ts": "try { f(); } catch (e) { if (debug) throw e; }",
    });
    const result = await runSilentCatch(await contextOf(root));
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      ["catch-partial:a.ts:1"],
    );
    assert.equal(result.issues[0]?.message, "catch 存在未处置路径，异常可能被静默吞掉");
  });

  it("延迟回调里的 throw 不救当前 catch", async () => {
    const root = await newRepo({
      "a.ts": "try { f(); } catch (e) { const later = () => { throw e; }; later; }",
    });
    const result = await runSilentCatch(await contextOf(root));
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      ["catch-swallow:a.ts:1"],
    );
  });

  it("内层 catch 完全吞掉时外层仍判吞", async () => {
    const root = await newRepo({
      "a.ts": "try { try { f(); } catch {} } catch (e) { e; }",
    });
    const result = await runSilentCatch(await contextOf(root));
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      ["catch-empty:a.ts:1", "catch-swallow:a.ts:1"],
    );
  });

  it("catch 体有额外语句时不走断言豁免", async () => {
    const root = await newRepo({
      "test/a.test.ts": [
        LET_CAUGHT,
        "try { run(); } catch (error) { cleanup(); }",
        CAUGHT_ASSERT,
      ].join("\n"),
    });
    const result = await runSilentCatch(await contextOf(root));
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      ["catch-swallow:test/a.test.ts:2"],
    );
  });

  it("assert.equal 与直接断言也算收下后断言", async () => {
    const root = await newRepo({
      "test/a.test.ts": [
        LET_CAUGHT,
        "try { run(); } catch (error) {",
        CAUGHT_ASSIGN,
        "}",
        "assert.equal(caught, null);",
        "assert(caught);",
      ].join("\n"),
    });
    const result = await runSilentCatch(await contextOf(root));
    assert.deepEqual(result.issues, []);
  });

  it("字符串里的 gates-allow 不免罚，注释里的仍免罚", async () => {
    const root = await newRepo({
      "a.ts": 'try { f(); } catch (e) { console.log("gates-allow: this is not a comment"); }',
      "c.ts": "try { f(); } catch (e) { const s = `gates-allow: this is not a comment`; }",
      "b.ts": [
        "try { g(); } catch (e) {",
        "  // gates-allow: 已在这里记录",
        "  console.log(e);",
        "}",
      ].join("\n"),
    });
    const result = await runSilentCatch(await contextOf(root));
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      ["catch-swallow:a.ts:1", "catch-swallow:c.ts:1"],
    );
  });
});

describe("io-catch 加固回归", () => {
  it("别名导入还原到原导出名", async () => {
    const root = await newRepo({
      "a.ts":
        'import { readFile as rf } from "node:fs/promises";\ntry { await rf("x"); } catch (e) {}\n',
    });
    const result = await runIoCatch(await contextOf(root));
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      ["io-catch:a.ts:2"],
    );
    assert.deepEqual(result.facts, { scanned: 1, ioCatches: 1, skipped: 0, errors: 1 });
  });

  it("无来源成员调用与 Map.get 不算 I/O", async () => {
    const root = await newRepo({
      "a.ts": [
        'import { readFile } from "node:fs/promises";',
        'try { await other.readFile("x"); } catch {}',
        "try { await new Map().get(k); } catch {}",
      ].join("\n"),
    });
    const result = await runIoCatch(await contextOf(root));
    assert.deepEqual(result.issues, []);
    assert.deepEqual(result.facts, { scanned: 1, ioCatches: 0, skipped: 0, errors: 0 });
  });

  it("未 await 的异步 I/O 不归同步 catch", async () => {
    const root = await newRepo({
      "a.ts": 'import { readFile } from "node:fs/promises";\ntry { readFile("x"); } catch {}\n',
    });
    const result = await runIoCatch(await contextOf(root));
    assert.deepEqual(result.issues, []);
    assert.deepEqual(result.facts, { scanned: 1, ioCatches: 0, skipped: 0, errors: 0 });
  });

  it("只区分 ENOENT 但仍有落回路径时判部分未处置", async () => {
    const root = await newRepo({
      "a.ts": [
        'import fs from "node:fs/promises";',
        'export async function f() { try { await fs.stat("x"); } catch (error) { if (error.code === "ENOENT") return null; } }',
      ].join("\n"),
    });
    const result = await runIoCatch(await contextOf(root));
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      ["io-catch:a.ts:2"],
    );
    assert.equal(result.issues[0]?.message, "catch 存在未处置路径（I/O: fs）");
  });

  it("延迟函数里的 I/O 不执行，IIFE 里的执行", async () => {
    const root = await newRepo({
      "a.ts": [
        'try { const f = () => readFileSync("x"); } catch {}',
        'try { (() => { readFileSync("y"); })(); } catch {}',
      ].join("\n"),
    });
    const result = await runIoCatch(await contextOf(root));
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      ["io-catch:a.ts:2"],
    );
    assert.deepEqual(result.facts, { scanned: 1, ioCatches: 1, skipped: 0, errors: 1 });
  });

  it("外层函数参数遮蔽 import 时不算 I/O", async () => {
    const root = await newRepo({
      "a.ts": [
        'import { readFile } from "node:fs/promises";',
        "async function f(readFile) { try { await readFile(); } catch {} }",
      ].join("\n"),
    });
    const result = await runIoCatch(await contextOf(root));
    assert.deepEqual(result.issues, []);
    assert.deepEqual(result.facts, { scanned: 1, ioCatches: 0, skipped: 0, errors: 0 });
  });

  it("type-only import 不算运行期 I/O；无 import 的 Database 仍识别", async () => {
    const root = await newRepo({
      "a.ts":
        'import type { readFile } from "node:fs/promises";\ntry { await readFile("x"); } catch {}\n',
      "b.ts": 'try { new Database("x"); } catch (e) {}\n',
      "c.ts": 'import Database from "./local";\ntry { new Database("x"); } catch (e) {}\n',
    });
    const result = await runIoCatch(await contextOf(root));
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      ["io-catch:b.ts:1"],
    );
  });

  it("async 回调里的 I/O 不被同步 catch 认领", async () => {
    const root = await newRepo({
      "a.ts":
        'import { readFile } from "node:fs/promises";\ntry { (async () => { await readFile("x"); })(); } catch (e) {}\n',
    });
    const result = await runIoCatch(await contextOf(root));
    assert.deepEqual(result.issues, []);
    assert.equal(result.facts?.["ioCatches"], 0);
  });

  it("外层循环变量遮蔽 import 时，try 里的同名调用不算 I/O", async () => {
    const root = await newRepo({
      "a.ts":
        'import { readFile } from "node:fs/promises";\nfor (const readFile of xs) { try { await readFile(); } catch (e) {} }\n',
    });
    const result = await runIoCatch(await contextOf(root));
    assert.deepEqual(result.issues, []);
    assert.equal(result.facts?.["ioCatches"], 0);
  });

  it("块级与循环局部的 readFile/fs 遮蔽 import，不算 I/O", async () => {
    const root = await newRepo({
      "a.ts": [
        "try { { const readFile = () => {}; await readFile(); } } catch (e) {}",
        "try { for (const readFile of xs) { await readFile(); } } catch (e) {}",
        "try { { const fs = {}; await fs.readFile(); } } catch (e) {}",
      ].join("\n"),
    });
    const result = await runIoCatch(await contextOf(root));
    assert.deepEqual(result.issues, []);
  });

  it("new Database 是同步 I/O", async () => {
    const root = await newRepo({
      "a.ts": 'import Database from "better-sqlite3";\ntry { new Database("x"); } catch (e) {}\n',
    });
    const result = await runIoCatch(await contextOf(root));
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      ["io-catch:a.ts:2"],
    );
  });
});

describe("gates 边界加固回归（第二轮）", () => {
  it("非日志上报捕获值不算静默；只记日志仍判吞", async () => {
    const root = await newRepo({
      "a.ts": "try { f(); } catch (e) { setFailed(errorText(e)); }",
      "b.ts": "try { g(); } catch (e) { console.log(e); }",
    });
    const result = await runSilentCatch(await contextOf(root));
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      ["catch-swallow:b.ts:1"],
    );
  });

  it("取反条件出口后的落空路径算已分类", async () => {
    const root = await newRepo({
      "a.ts": 'try { f(); } catch (e) { if (!isMissing(e)) throw new Error("x", { cause: e }); }',
    });
    const result = await runSilentCatch(await contextOf(root));
    assert.deepEqual(result.issues, []);
  });

  it("finally 的 return 覆盖重抛要单独判红", async () => {
    const root = await newRepo({
      "a.ts":
        "function f() { try { g(); } catch (e) { try { throw e; } finally { return null; } } }",
    });
    const result = await runSilentCatch(await contextOf(root));
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      ["catch-finally-return:a.ts:1"],
    );
    assert.equal(result.issues[0]?.message, "catch 的 finally 用 return 覆盖了异常出口");
  });

  it("循环里条件 return 后继续状态推进不算吞", async () => {
    const root = await newRepo({
      "a.ts":
        "function f() { for (;;) { try { g(); } catch { if (done) return null; current = 1; } } }",
    });
    const result = await runSilentCatch(await contextOf(root));
    assert.deepEqual(result.issues, []);
  });

  it("无参 catch 记失败标志后断言、helper 返回捕获值、it.each 收下后断言都算已处置", async () => {
    const root = await newRepo({
      "test/flag.test.ts": [
        "let failed = false;",
        "try { run(); } catch { failed = true; }",
        "expect(failed).toBe(true);",
      ].join("\n"),
      "test/helper.test.ts": [
        "function thrownBy(run: () => void): unknown {",
        "  let thrown: unknown;",
        "  try { run(); } catch (error) { thrown = error; }",
        "  return thrown;",
        "}",
        "expect(thrownBy(() => run())).toBeInstanceOf(Error);",
      ].join("\n"),
      "test/each.test.ts": [
        'it.each([[1]])("x", () => {',
        "  let caught: unknown;",
        "  try { run(); } catch (error) { caught = error; }",
        "  expect(caught).toBeInstanceOf(Error);",
        "});",
      ].join("\n"),
    });
    const result = await runSilentCatch(await contextOf(root));
    assert.deepEqual(result.issues, []);
  });

  it("断言前的属性写与嵌套函数写不算覆盖绑定；流收口边界不误报", async () => {
    const root = await newRepo({
      "test/capture.test.ts": [
        'it("a", () => {',
        "  let caught: unknown;",
        "  try { run(); } catch (error) { caught = error; obj.caught = 1; }",
        "  expect(caught).toBeInstanceOf(Error);",
        "});",
        'it("b", () => {',
        "  let caught: unknown;",
        "  try { run(); } catch (error) { caught = error; function inner() { caught = null; } }",
        "  expect(caught).toBeInstanceOf(Error);",
        "});",
      ].join("\n"),
      "a.ts": [
        "function switchThrow(error: unknown) { switch (error) { default: throw error; } }",
        "function loopThrow(error: unknown) { while (true) { throw error; } }",
        "function classThrow(error: unknown) { class C { static { throw error; } } }",
        'function conditionalThrow(error: unknown) { throw flag ? error : new Error("x"); }',
      ].join("\n"),
    });
    const result = await runSilentCatch(await contextOf(root));
    assert.deepEqual(result.issues, []);
  });

  it("只构造错误对象不算上报", async () => {
    const root = await newRepo({
      "a.ts": "function f() { try { run(); } catch (error) { new Error(error.message); } }",
    });
    const result = await runSilentCatch(await contextOf(root));
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      ["catch-swallow:a.ts:1"],
    );
  });

  it("条件分支里的上报调用不算已处置", async () => {
    const root = await newRepo({
      "a.ts": [
        "function f() { try { run(); } catch (error) { if (debug) setFailed(error); } }",
        "function g() { try { run(); } catch (error) { setFailed(error); } }",
      ].join("\n"),
    });
    const result = await runSilentCatch(await contextOf(root));
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      ["catch-swallow:a.ts:1"],
    );
  });

  it("测试里的捕获豁免也不能盖住 finally 的 return", async () => {
    const root = await newRepo({
      "test/finally-capture.test.ts": [
        "let caught: unknown;",
        "function f() { try { run(); } catch (error) { caught = error; } finally { return 1; } }",
        'it("x", () => { f(); expect(caught).toBeInstanceOf(Error); });',
      ].join("\n"),
    });
    const result = await runSilentCatch(await contextOf(root));
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      ["catch-finally-return:test/finally-capture.test.ts:2"],
    );
  });

  it("外层 try 的 finally return 同样覆盖 catch 的出口", async () => {
    const root = await newRepo({
      "a.ts":
        "function f() { try { run(); } catch (error) { throw error; } finally { return 1; } }",
    });
    const result = await runSilentCatch(await contextOf(root));
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      ["catch-finally-return:a.ts:1"],
    );
  });

  it("循环外的裸状态推进不冒充恢复路径", async () => {
    const root = await newRepo({
      "a.ts":
        "function f() { try { run(); } catch (error) { if (debug) throw error; attempts++; } }",
    });
    const result = await runSilentCatch(await contextOf(root));
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      ["catch-partial:a.ts:1"],
    );
  });

  it("回调里的捕获值由外层 helper 返回，也算已收下", async () => {
    const root = await newRepo({
      "test/nested-helper.test.ts": [
        "function read(): string {",
        '  let outcome = "";',
        "  plugin({ apply() {",
        "    try { outcome = run(); } catch (error) { outcome = String(error); }",
        "  } });",
        "  return outcome;",
        "}",
        'it("x", () => { expect(read()).toBe("boom"); });',
      ].join("\n"),
    });
    const result = await runSilentCatch(await contextOf(root));
    assert.deepEqual(result.issues, []);
  });

  it("catch 内覆盖捕获值、或断言前就 return 的 helper 都不算已处置", async () => {
    const root = await newRepo({
      "test/overwrite.test.ts": [
        'it("a", () => {',
        "  let caught: unknown;",
        "  try { run(); } catch (error) { caught = error; caught = null; }",
        "  expect(caught).toBeNull();",
        "});",
      ].join("\n"),
      "test/early-return.test.ts": [
        "function thrown(): unknown {",
        "  if (flag) return caught;",
        "  let caught: unknown;",
        "  try { run(); } catch (error) { caught = error; }",
        "}",
      ].join("\n"),
    });
    const result = await runSilentCatch(await contextOf(root));
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      ["catch-swallow:test/early-return.test.ts:4", "catch-swallow:test/overwrite.test.ts:3"],
    );
  });

  it("promise .catch 的 undefined/null、只记日志与丢 cause 都判红", async () => {
    const root = await newRepo({
      "a.ts": [
        "p.catch(undefined);",
        "p.catch(null);",
        "p.catch((e) => { console.log(e); });",
        'p.catch((e) => { throw new Error("x"); });',
        "p.catch((e) => { throw e; });",
        "p.catch((e) => { setFailed(e); });",
        "p.catch((e) => { if (debug) throw e; });",
        "p.catch((e) => { if (debug) return; });",
        "p.catch((e) => e);",
        "p.catch((e) => { return e; });",
      ].join("\n"),
      "test/capture.test.ts": 'it("x", async () => { await p.catch((e) => e); });',
    });
    const result = await runSilentCatch(await contextOf(root));
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      [
        "promise-catch-empty:a.ts:1",
        "promise-catch-empty:a.ts:2",
        "promise-catch-swallow:a.ts:3",
        "promise-catch-discard:a.ts:4",
        "promise-catch-unlogged:a.ts:4",
        "promise-catch-partial:a.ts:7",
        "promise-catch-partial:a.ts:8",
        "promise-catch-swallow:a.ts:9",
        "promise-catch-swallow:a.ts:10",
      ],
    );
    assert.equal(result.issues[2]?.message, "promise .catch 只记日志，异常被吞");
  });

  it("具名 Promise 处理器按本地函数体分析", async () => {
    const root = await newRepo({
      "a.ts": [
        "function swallow(error: unknown) { console.log(error); }",
        "p.catch(swallow);",
        "function keep(error: unknown) { throw error; }",
        "p.catch(keep);",
      ].join("\n"),
    });
    const result = await runSilentCatch(await contextOf(root));
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      ["promise-catch-swallow:a.ts:2"],
    );
  });

  it("外层 catch 重抛时清理 Promise 的日志与测试失败标志免罚", async () => {
    const root = await newRepo({
      "a.ts": [
        "function f() {",
        "  try { run(); } catch (error) {",
        '    p.catch(() => console.warn("cleanup failed"));',
        "    throw error;",
        "  }",
        "}",
      ].join("\n"),
      "test/flag.test.ts": [
        "let flagged = false;",
        "p.catch(() => { flagged = true; });",
        "expect(flagged).toBe(true);",
      ].join("\n"),
      "lib/flag.ts": "let flagged = false;\np.catch(() => { flagged = true; });\n",
    });
    const result = await runSilentCatch(await contextOf(root));
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      ["promise-catch-swallow:lib/flag.ts:2"],
    );
  });

  it("catch 里递归重试自身，正常返回算恢复而不是未处置路径", async () => {
    const root = await newRepo({
      "a.ts": [
        "async function retry(): Promise<void> {",
        "  try { await run(); } catch (error) {",
        "    if (isFatal(error)) throw error;",
        "    await sleep(1);",
        "    await retry();",
        "  }",
        "}",
      ].join("\n"),
    });
    const result = await runSilentCatch(await contextOf(root));
    assert.deepEqual(result.issues, []);
  });

  it("io-catch：finally return、正/取反条件与测试辅助上报", async () => {
    const root = await newRepo({
      "a.ts": [
        'import fs from "node:fs/promises";',
        'export async function a() { try { await fs.stat("a"); } catch (error) { try { throw error; } finally { return null; } } }',
      ].join("\n"),
      "b.ts": [
        'import fs from "node:fs/promises";',
        'export async function b() { try { await fs.stat("b"); } catch (error) { if (error.code !== "ENOENT") throw error; } }',
      ].join("\n"),
      "c.ts": [
        'import fs from "node:fs/promises";',
        'export async function c() { try { await fs.stat("c"); } catch (error) { if (error.code === "ENOENT") return null; } }',
      ].join("\n"),
      "test/helper.ts": [
        'import fs from "node:fs/promises";',
        "const failures: unknown[] = [];",
        'export async function record() { try { await fs.stat("d"); } catch (error) { failures.push(error); } }',
      ].join("\n"),
    });
    const result = await runIoCatch(await contextOf(root));
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      ["io-catch:a.ts:2", "io-catch:c.ts:2"],
    );
    assert.match(result.issues[0]?.message ?? "", /finally 用 return 覆盖/u);
    assert.equal(result.issues[1]?.message, "catch 存在未处置路径（I/O: fs）");
  });
});
