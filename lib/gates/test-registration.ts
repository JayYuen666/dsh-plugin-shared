// lib/gates/test-registration.ts —— 测试登记。
//
// 真源是 `vitest list` 实际收集到的文件集合，不是文件名约定：一个像用例的文件如果
// 没被任何测试项目收集，就不在聚合面上，跑 `test` 永远不会执行它。这就是静默漏测。

import nodePath from "node:path";

import { isRecord } from "../record.ts";

import { stripComments } from "./text.ts";

import type { GateContext, GateIssue, GateResult } from "./types.ts";

const TITLE = "测试登记";
const ID = "test-registration";
const NO_EVIDENCE = "no-evidence";
const PACKAGE_JSON = "package.json";
/** 收集器名：脚本里出现它才算登记在 vitest 聚合面上。 */
const COLLECTOR = "vitest";
const TEST_FILE = /\.(?:test|spec)\.(?:ts|tsx|mts|cts)$/u;
// 必须是「行首的用例调用」：注释里的 describe()、以及 /re/.test(x) 这类成员调用都不是用例。
// 只认 it/test/describe 以及它们的 each/for/concurrent 变体；注释由 stripComments 先剥掉。
const CASE_CALL = /^\s*(?:it|test|describe)(?:\.(?:each|for|concurrent))?\s*\(/mu;
/** `-c` / `--config` 后跟的配置路径。 */
const CONFIG_FLAG = /(?:^|\s)(?:-c|--config)\s+(?<config>\S+)/u;
/** test/ 与 tests/ 目录下的源码后缀（目录约定与文件名约定是两条独立的判定）。 */
const TEST_DIR_SOURCE = /^(?:test|tests)\//u;
const SOURCE_EXT = /\.(?:ts|tsx|mts|cts)$/u;
/** 行首的 `./`（list 输出的相对写法）。 */
const LEADING_DOT_SLASH = /^\.\//u;
/** test 与 test:<子命令> 脚本名；其余脚本不参与登记。 */
const TEST_SCRIPT_NAME = /^test(?::|$)/u;
/** vitest 未给 `-c` 时自己会读的配置文件候选（顺序与 vitest 一致）。 */
const DEFAULT_CONFIGS = [
  "vitest.config.ts",
  "vitest.config.mts",
  "vitest.config.cts",
  "vitest.config.js",
  "vitest.config.mjs",
  "vitest.config.cjs",
  "vite.config.ts",
  "vite.config.mts",
  "vite.config.js",
  "vite.config.mjs",
];

/**
 * 子进程里导入配置取生效 `test.exclude` 的内联脚本。
 *
 * 配置路径走环境变量而不是 argv：`node -e` 的 argv 位置在 `--` 组合下不是稳定契约，
 * Windows CI 上就出现过读不到 `vitest.config.ts`（同一份脚本在 Linux / macOS 正常）。
 * 环境变量没有这层平台差异。
 *
 * 跑在子进程而不是本进程里，是因为配置会 import 插件自己的构建产物与
 * 运行时依赖；门禁不该被这类副作用污染，读到什么也必须是 vitest 真会看到的那一份。
 */
const CONFIG_READER = [
  'import { pathToFileURL } from "node:url";',
  "const configPath = process.env.DSH_GATES_VITEST_CONFIG;",
  'if (configPath === undefined || configPath.length === 0) { throw new Error("DSH_GATES_VITEST_CONFIG is not set"); }',
  "const loaded = await import(pathToFileURL(configPath).href);",
  "const test = loaded.default?.test ?? {};",
  'const stringsOf = (value) => (Array.isArray(value) ? value.filter((item) => typeof item === "string") : []);',
  "process.stdout.write(JSON.stringify({ include: stringsOf(test.include), exclude: stringsOf(test.exclude) }));",
].join("\n");

/** scripts 表；JSON 损坏或形状不对时返回 null（调用方必须判无证据，不能当成没有脚本）。 */
function scriptsOf(source: string): Record<string, string> | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(source);
  } catch {
    return null;
  }
  if (!isRecord(parsed)) {
    return null;
  }
  const rawScripts = parsed["scripts"];
  if (rawScripts === undefined) {
    return {};
  }
  if (!isRecord(rawScripts)) {
    return null;
  }
  const scripts: Record<string, string> = {};
  for (const [name, value] of Object.entries(rawScripts)) {
    if (typeof value === "string") {
      scripts[name] = value;
    }
  }
  return scripts;
}

/** 从测试脚本里取 vitest 配置。 */
function configOf(script: string): string | null {
  const config = CONFIG_FLAG.exec(script)?.groups?.["config"];
  return config ?? null;
}

/** vitest list 的一行 → 文件路径（相对仓根）。 */
function fileOfLine(repoRoot: string, line: string): string | null {
  const marker = line.indexOf(" > ");
  if (marker === -1) {
    return null;
  }
  let file = line.slice(0, marker).trim();
  if (file.startsWith(repoRoot)) {
    file = file.slice(repoRoot.length + 1);
  }
  file = file.replace(LEADING_DOT_SLASH, "");
  return file.length > 0 ? file : null;
}

/** 脚本里出现的仓内 JS 包装器（rtk 的 test 是 node scripts/run-tests.mjs run --coverage 那种）。 */
const SCRIPT_PATH = /(?:^|\s)(?<path>[\w./-]+\.(?:mjs|cjs|js))(?=\s|$)/gu;

/**
 * 脚本是否最终走到 vitest：直接含 vitest，或把测试交给一个仓内包装器而该包装器里出现
 * vitest。后者不是猜——读的是那份文件本身（rtk 的包装器内部 spawn vitest）。
 * @param script - package.json 里的脚本正文
 * @param readFile - 读仓内文件（不存在时抛）
 * @returns 是否在 vitest 聚合面上
 */
/** 一个测试脚本的扫描结果：是否走 vitest，以及哪些包装器读不到。 */
interface ScriptScan {
  readonly vitest: boolean;
  readonly unreadable: readonly string[];
}

/**
 * 判断脚本是否最终走到 vitest：直接含 vitest，或把测试交给仓内包装器而该包装器里出现
 * vitest。包装器读不到时把路径记进 unreadable，不能静默当成「不走 vitest」。
 * @param script - package.json 里的脚本正文
 * @param readFile - 读仓内文件（不存在时抛）
 * @returns 判定与不可读包装器清单
 */
async function scriptScan(
  script: string,
  readFile: (file: string) => Promise<string>,
): Promise<ScriptScan> {
  if (script.includes(COLLECTOR)) {
    return { vitest: true, unreadable: [] };
  }
  const candidates = Array.from(
    script.matchAll(SCRIPT_PATH),
    (match) => match.groups?.["path"],
  ).filter(
    (candidate): candidate is string =>
      candidate !== undefined && !candidate.startsWith("node_modules/"),
  );
  const reads = await Promise.all(
    candidates.map(async (file) => ({ file, body: await readFile(file).catch(() => null) })),
  );
  return {
    vitest: reads.some(({ body }) => body?.includes(COLLECTOR) === true),
    unreadable: reads.filter(({ body }) => body === null).map(({ file }) => file),
  };
}

/** 待判定的候选测试文件：按文件名约定，或按 test/ 目录约定。 */
const isCandidateTestFile = (file: string): boolean =>
  TEST_FILE.test(file) || (TEST_DIR_SOURCE.test(file) && SOURCE_EXT.test(file));

/** 一个项目的收集结果。 */
interface Collected {
  readonly files: number;
}

/** 跑 `vitest list` 并数出收集到的条数；失败时写 issue 并返回 null。 */
async function listOfProject(
  ctx: GateContext,
  name: string,
  config: string | null,
  issues: GateIssue[],
  collected: Set<string>,
): Promise<Collected | null> {
  const vitest = `${ctx.repoRoot}/node_modules/vitest/vitest.mjs`;
  const args = [vitest, "list"];
  if (config !== null) {
    args.push("-c", config);
  }
  const result = await ctx.run(process.execPath, args, { cwd: ctx.repoRoot, timeoutMs: 300_000 });
  if (result.error !== null || result.code !== 0) {
    issues.push({
      id: `no-evidence:list:${name}`,
      file: PACKAGE_JSON,
      message: `${name} 收集失败（exit ${String(result.code)}）：${result.error ?? result.stderr.slice(-300)}`,
    });
    return null;
  }
  let files = 0;
  for (const line of result.stdout.split("\n")) {
    const file = fileOfLine(ctx.repoRoot, line);
    if (file !== null) {
      collected.add(file);
      files += 1;
    }
  }
  return { files };
}

/** 一次收集的记账面：issue、已收集文件集与 notes 都写在同一个对象上。 */
interface Collector {
  readonly issues: GateIssue[];
  readonly collected: Set<string>;
  /** 各项目配置层显式排除的 glob 并集；被它命中的文件已由配置声明不收集。 */
  readonly excluded: string[];
  /** 各项目配置层 include 的 glob 并集；被它命中的文件在收集面上（不要求至少一条用例没被 skip）。 */
  readonly included: string[];
  readonly notes: string[];
  /** 是否有项目没能完整收集；为 true 时不再判「未收集用例」，否则会把收集缺口说成漏测。 */
  incomplete: boolean;
}

/** vitest 会读的那份配置：脚本给了 `-c` 就用它，否则按默认候选表找第一个存在的。 */
function configPathFor(ctx: GateContext, script: string): string | null {
  const explicit = configOf(script);
  if (explicit !== null) {
    return explicit;
  }
  return DEFAULT_CONFIGS.find((candidate) => ctx.files.includes(candidate)) ?? null;
}

/** 配置层声明的收集面：`test.include` 与 `test.exclude`。 */
interface ConfigFilters {
  readonly include: readonly string[];
  readonly exclude: readonly string[];
}

/** 读一份配置的生效 `test.include` / `test.exclude`；导入失败时返回 null（调用方按「没取到」记 note）。 */
async function filtersOfConfig(ctx: GateContext, config: string): Promise<ConfigFilters | null> {
  const result = await ctx.run(process.execPath, ["--input-type=module", "-e", CONFIG_READER], {
    cwd: ctx.repoRoot,
    timeoutMs: 60_000,
    env: { DSH_GATES_VITEST_CONFIG: nodePath.resolve(ctx.repoRoot, config) },
    // `-e` 的脚本是多行 JS；Windows 的 shell 拼接会把引号与换行拆坏，
    // 必须走 argv 直传。
    shell: false,
  });
  if (result.code !== 0 || result.error !== null) {
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(result.stdout);
    if (!isRecord(parsed) || !Array.isArray(parsed["exclude"])) {
      return null;
    }
    const include = Array.isArray(parsed["include"])
      ? parsed["include"].filter((item): item is string => typeof item === "string")
      : [];
    return {
      include,
      exclude: parsed["exclude"].filter((item): item is string => typeof item === "string"),
    };
  } catch {
    return null;
  }
}

/** 收集一个项目；配置缺失时只记 issue，不 spawn。 */
async function collectProject(
  ctx: GateContext,
  [name, script]: [string, string],
  sink: Collector,
): Promise<void> {
  const config = configOf(script);
  if (config !== null && !ctx.files.includes(config)) {
    sink.issues.push({
      id: `config:${name}`,
      file: config,
      message: `${name} 指向的 vitest 配置不存在`,
    });
    sink.incomplete = true;
    return;
  }
  const listed = await listOfProject(ctx, name, config, sink.issues, sink.collected);
  if (listed === null) {
    sink.incomplete = true;
    return;
  }
  sink.notes.push(`${name}: 收集到 ${String(listed.files)} 条`);
  const effective = configPathFor(ctx, script);
  if (effective === null) {
    return;
  }
  const filters = await filtersOfConfig(ctx, effective);
  if (filters === null) {
    sink.issues.push({
      id: `no-evidence:config:${name}`,
      file: effective,
      message: `${name}: 读不到 ${effective} 的 test.include/exclude，收集面无法判定`,
    });
    sink.incomplete = true;
    return;
  }
  sink.excluded.push(...filters.exclude);
  sink.included.push(...filters.include);
  if (filters.exclude.length > 0) {
    sink.notes.push(`${name}: 配置层排除 ${String(filters.exclude.length)} 条 glob`);
  }
}

/** 该文件是否「含用例却没被收集」；读不动返回 null（调用方据此判无证据，不能当成不含用例）。 */
async function isUncollectedCase(ctx: GateContext, file: string): Promise<boolean | null> {
  let source: string;
  try {
    source = await ctx.read(file);
  } catch {
    return null;
  }
  return CASE_CALL.test(stripComments(source));
}

/** 该文件是否被配置层的 exclude glob 覆盖（被声明的「不收集」不是漏测）。 */
const excludedByConfig = (file: string, patterns: readonly string[]): boolean =>
  patterns.some((pattern) => nodePath.matchesGlob(file, pattern));

/** 该文件是否落在配置层的 include glob 里（在收集面上；`vitest list` 不列全 skip 的文件）。 */
const includedByConfig = (file: string, patterns: readonly string[]): boolean =>
  patterns.some((pattern) => nodePath.matchesGlob(file, pattern));

/** 扫全仓文件面，按 ctx.files 的原顺序把「含用例却未被任何项目收集」的文件记成 issue。 */
async function uncollectedIssues(ctx: GateContext, sink: Collector): Promise<GateIssue[]> {
  const helpers = new Set(ctx.config.testHelpers);
  const candidates = ctx.files.filter(
    (file) =>
      !sink.collected.has(file) &&
      !includedByConfig(file, sink.included) &&
      !helpers.has(file) &&
      !excludedByConfig(file, sink.excluded) &&
      isCandidateTestFile(file),
  );
  const verdicts = await Promise.all(candidates.map((file) => isUncollectedCase(ctx, file)));
  return candidates.flatMap((file, index) => {
    if (verdicts[index] === null) {
      return [
        {
          id: `no-evidence:read:${file}`,
          file,
          message: "读不到候选测试文件，本次收集面不完整",
        },
      ];
    }
    return verdicts[index] === true
      ? [
          {
            id: `uncollected:${file}`,
            file,
            message: "文件含用例却未被任何 vitest 项目收集：聚合器不可达",
          },
        ]
      : [];
  });
}

/**
 * 运行 测试登记。
 * @param ctx - 门禁上下文
 * @returns 结果
 */
export async function runTestRegistration(ctx: GateContext): Promise<GateResult> {
  let packageSource: string;
  try {
    packageSource = await ctx.read(PACKAGE_JSON);
  } catch {
    return {
      id: ID,
      title: TITLE,
      blocking: true,
      issues: [
        {
          id: `no-evidence:read:${PACKAGE_JSON}`,
          file: PACKAGE_JSON,
          message: "读不到 package.json，无法判断测试是否在聚合面上",
        },
      ],
      notes: [],
      status: NO_EVIDENCE,
    };
  }
  const scripts = scriptsOf(packageSource);
  if (scripts === null) {
    return {
      id: ID,
      title: TITLE,
      blocking: true,
      issues: [
        {
          id: `bad-json:${PACKAGE_JSON}`,
          file: PACKAGE_JSON,
          message: "package.json 损坏或 scripts 不是对象，无法判断测试是否在聚合面上",
        },
      ],
      notes: [],
      status: NO_EVIDENCE,
    };
  }
  const candidates = Object.entries(scripts).filter(([name]) => TEST_SCRIPT_NAME.test(name));
  const scans = await Promise.all(candidates.map(([, script]) => scriptScan(script, ctx.read)));
  const projects = candidates.filter((_entry, index) => scans[index]?.vitest === true);
  const unreadable = Array.from(new Set(scans.flatMap((scan) => scan.unreadable)), (file) => ({
    id: `no-evidence:read:${file}`,
    file,
    message: "读不到测试包装器，无法判断测试是否在 vitest 聚合面上",
  }));
  const issues: GateIssue[] = [];
  if (projects.length === 0) {
    if (unreadable.length > 0) {
      return {
        id: ID,
        title: TITLE,
        blocking: true,
        issues: unreadable,
        notes: [],
        status: NO_EVIDENCE,
      };
    }
    return {
      id: ID,
      title: TITLE,
      blocking: true,
      issues: [
        {
          id: "no-project",
          file: PACKAGE_JSON,
          message: "没有 test 脚本或脚本不经过 vitest：测试不在聚合面上",
        },
      ],
      notes: [],
    };
  }
  issues.push(...unreadable);
  const sink: Collector = {
    issues,
    collected: new Set<string>(),
    excluded: [],
    included: [],
    notes: [],
    incomplete: unreadable.length > 0,
  };
  for (const project of projects) {
    // 逐项目串行：每次 spawn 一整个 vitest 进程，且 notes 顺序必须与脚本声明顺序一致。
    // oxlint-disable-next-line no-await-in-loop -- 逐项目串行 spawn vitest，notes 顺序即脚本声明顺序
    await collectProject(ctx, project, sink);
  }
  if (sink.incomplete) {
    sink.notes.push("收集面不完整：跳过「含用例却未被收集」判定，避免把收集缺口说成漏测");
  } else {
    issues.push(...(await uncollectedIssues(ctx, sink)));
  }
  return {
    id: ID,
    title: TITLE,
    blocking: true,
    issues,
    notes: sink.notes,
    ...(sink.incomplete ? { status: NO_EVIDENCE } : {}),
  };
}
