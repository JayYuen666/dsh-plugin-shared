// lib/gates/runner.ts —— 门禁调度与单向判据。
//
// 一次运行只做三件事：把文件清单、基线与注入配置折成上下文，按模式跑门，按基线判定失败。
// 报告门（孤儿源码/硬编码颜色/硬编码底色/文档引用）的普通违规不进退出码；结构性错误
// （产物缺失、子进程没跑起来、读不到源码）不受基线保护，按无证据退 2（report 模式除外）。

import { baselineCount, baselineNewItems, loadBaselineState } from "./baseline.ts";
import { checkSpecProblems } from "./checks.ts";
import { resolveConfig } from "./config.ts";
import { createWaiverLedger } from "./exempt.ts";
import { isStructuralIssue } from "./hard-issues.ts";
import { auditWaivers, waiverAuditNote, waiversComplete } from "./waiver-audit.ts";
import { runCommand } from "./exec.ts";
import { EXIT_CODE } from "./exit-codes.ts";
import { listRepoFiles, readRepoFile } from "./files.ts";

import { runTypecheck } from "./typecheck.ts";
import { runLint } from "./lint.ts";
import { runFormat } from "./format.ts";
import { runTestRegistration } from "./test-registration.ts";
import { runDepCycles } from "./dep-cycles.ts";
import { runSecrets } from "./secrets.ts";
import { runOrphans } from "./orphans.ts";
import { runColors } from "./colors.ts";
import { runBackgrounds } from "./backgrounds.ts";
import { runDocs } from "./docs.ts";
import { runTests } from "./tests.ts";
import { runSilentSkip } from "./silent-skip.ts";
import { runSilentCatch } from "./silent-catch.ts";
import { runLockfile } from "./lockfile.ts";
import { runCoverage } from "./coverage.ts";
import { runRelativeEscapes } from "./relative-escapes.ts";
import { runRuntimeDdl } from "./runtime-ddl.ts";
import { runIoCatch } from "./io-catch.ts";
import { runTypeEscapes } from "./type-escapes.ts";
import { runAssemblySmoke } from "./assembly-smoke.ts";

import type {
  BaselineFile,
  GateContext,
  GateId,
  GatePhase,
  GateIssue,
  GateResult,
  GatesMode,
  GatesSummary,
  GatesUserConfig,
  GateStatus,
} from "./types.ts";

/** `run --all` 阻塞门（含四道报告门，报告门不阻塞）。 */
export const ALL_GATES: readonly GateId[] = [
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
  "type-escapes",
  "assembly-smoke",
];

/**
 * 每道门所属阶段：凡是不依赖构建产物与测试输出的都放 pre，构建前就能拦住；
 * 覆盖率报告与装配证据要读产物，只能放 post。分错的后果是「构建前判不出、构建后才发现」，不是顺序偏好。
 */
const PHASES: Readonly<Record<GateId, GatePhase>> = {
  typecheck: "pre",
  lint: "pre",
  format: "pre",
  "test-registration": "pre",
  "dep-cycles": "pre",
  secrets: "pre",
  orphans: "pre",
  colors: "pre",
  backgrounds: "pre",
  docs: "pre",
  tests: "post",
  "silent-skip": "pre",
  "silent-catch": "pre",
  lockfile: "post",
  coverage: "post",
  "relative-escapes": "pre",
  "runtime-ddl": "pre",
  "io-catch": "pre",
  "type-escapes": "pre",
  "assembly-smoke": "post",
};

/** 构建前能判的门（`run --pre`）：报告门也在这里，它们在 pre 就只报不阻塞。 */
export const PRE_GATES: readonly GateId[] = ALL_GATES.filter((id) => PHASES[id] === "pre");

/** 依赖产物才能判的门（`run --post`）：覆盖率报告与装配证据。 */
export const POST_GATES: readonly GateId[] = ALL_GATES.filter((id) => PHASES[id] === "post");

/** 收口单跑：贵、需要完整环境，故不进 `run --all`。 */
export const CLOSE_GATES: readonly GateId[] = ["tests", "lockfile"];

/** 报告门：只报不阻塞。 */
export const REPORT_GATES: readonly GateId[] = ["orphans", "colors", "backgrounds", "docs"];

/** 门实现表。 */
const RUNNERS: Readonly<Record<GateId, (ctx: GateContext) => Promise<GateResult>>> = {
  typecheck: runTypecheck,
  lint: runLint,
  format: runFormat,
  "test-registration": runTestRegistration,
  "dep-cycles": runDepCycles,
  secrets: runSecrets,
  orphans: runOrphans,
  colors: runColors,
  backgrounds: runBackgrounds,
  docs: runDocs,
  tests: runTests,
  "silent-skip": runSilentSkip,
  "silent-catch": runSilentCatch,
  lockfile: runLockfile,
  coverage: runCoverage,
  "relative-escapes": runRelativeEscapes,
  "runtime-ddl": runRuntimeDdl,
  "io-catch": runIoCatch,
  "type-escapes": runTypeEscapes,
  "assembly-smoke": runAssemblySmoke,
};

/** 「没有证据」这一状态的唯一字面量；多处判据与硬前缀表共用。 */
const STATUS_NO_EVIDENCE = "no-evidence";
/** 「只有部分证据」：有文件完成扫描，也有文件读不到/扫描失败。 */
const STATUS_PARTIAL = "partial";

/**
 * 单门判定：结构性错误、`no-evidence` 与 `partial` 都是非绿；其余按条数高于基线判失败。
 * 但退出码仍分开计数，不会把缺证据算成阻塞违规 1（见 exitCodeOf）。
 *
 * 基线为正数时再加一道身份守卫：当前每条 issue id 都必须是旧基线里的条目。
 * 这保证「旧问题 A 修掉、新问题 B 出现、总数不变」不会被判成通过；代价是行号一变，
 * 被基线保护的那条 issue 会被视为新条目——要豁免就得人工改基线并写 reason。
 */
export function failedOf(result: GateResult, baseline: BaselineFile): boolean {
  if (result.skipped !== undefined || !result.blocking) {
    return false;
  }
  // 「没证据」与「部分证据」都不是通过：它们单独计入 noEvidence / partial，退出码 2。
  // 这里返回 true 是为了让 failedOf 与 summary.failed 的「非绿即非零」口径一致；
  // 退出码仍按 noEvidence / partial 单独计数，不会把它们误判成阻塞违规 1。
  if (result.status === STATUS_NO_EVIDENCE || result.status === STATUS_PARTIAL) {
    return true;
  }
  if (result.issues.some(isStructuralIssue)) {
    return true;
  }
  const base = baselineCount(baseline, result.id);
  if (result.issues.length > base) {
    return true;
  }
  if (base === 0) {
    return false;
  }
  return (
    baselineNewItems(
      baseline,
      result.id,
      result.issues.map((issue) => issue.id),
    ).length > 0
  );
}

/** 门实现自身抛异常时折成结构化 no-evidence；不把一次实现缺陷变成整轮无报告。 */
function internalFailureResult(id: GateId, error: unknown): GateResult {
  let message: string;
  try {
    message = error instanceof Error ? error.message : String(error);
  } catch {
    message = "无法转成字符串的异常";
  }
  const issue: GateIssue = {
    id: `no-evidence:internal:${id}`,
    file: "",
    message: `门禁实现抛出异常，本次没有取得证据：${message}`,
  };
  return {
    id,
    title: id,
    blocking: true,
    issues: [issue],
    notes: ["门禁实现异常已折成 no-evidence；请修复实现，而不是把它当成通过"],
    status: STATUS_NO_EVIDENCE,
    facts: { error: message },
  };
}

/** 把缺省 status 的门结果补全。 */
export function normalizeResult(
  result: GateResult,
  baseline: BaselineFile,
): GateResult & { readonly status: GateStatus } {
  // 门明确自报了「部分证据」时保留它：这类结果通常同时带结构性 issue，
  // 不能按「零证据」覆盖，否则有命中可读的那部分扫描就白做了。
  if (result.status === STATUS_PARTIAL) {
    return { ...result, status: STATUS_PARTIAL };
  }
  // 结构性错误优先于门自报的状态：读不到/没跑起来时，哪怕门写了 pass，也只能是没证据。
  if (result.issues.some(isStructuralIssue)) {
    return { ...result, status: STATUS_NO_EVIDENCE };
  }
  if (result.status !== undefined) {
    return { ...result, status: result.status };
  }
  if (result.skipped !== undefined) {
    return { ...result, status: "not-applicable" };
  }
  if (!result.blocking) {
    return { ...result, status: "report" };
  }
  return { ...result, status: failedOf(result, baseline) ? "fail" : "pass" };
}

/** 单门的最终状态：显式 status 优先，其余按 blocking / 结构性 / 单向基线推导。 */
export function statusOf(result: GateResult, baseline: BaselineFile): GateStatus {
  return normalizeResult(result, baseline).status;
}

/** 解析要跑哪些门。 */
export function gatesForMode(mode: GatesMode, only?: GateId): readonly GateId[] {
  if (mode === "only" && only !== undefined) {
    return [only];
  }
  if (mode === "pre") {
    return PRE_GATES;
  }
  if (mode === "post") {
    return POST_GATES;
  }
  if (mode === "close") {
    return CLOSE_GATES;
  }
  if (mode === "report") {
    return REPORT_GATES;
  }
  return ALL_GATES;
}

/** 一次运行的结果。 */
export interface GatesOutcome {
  readonly summary: GatesSummary;
  readonly baseline: BaselineFile;
  /** 基线文件存在但读不懂时，这里是给人看的路径与原因；此时不跑门、不写回。 */
  readonly baselineProblem?: string;
  /** 门禁还没开始跑就失败（如文件清单枚举失败）。 */
  readonly startupProblem?: string;
}

/** 按配置声明不适用的门：不算失败，也不占阻塞位。 */
function notApplicableResult(id: GateId): GateResult {
  return {
    id,
    title: id,
    blocking: true,
    issues: [],
    notes: [],
    status: "not-applicable",
    facts: { reason: "按配置声明不适用" },
    skipped: "按配置声明不适用",
  };
}

/** 把失效豁免并进 lint 那一格。
 *  只在「本次跑的门覆盖了全部会读标记的门」时判：单跑一门时记账本天然不全，
 *  那时候判失效会把每条正常用的理由都说成失效。
 *  @param ctx - 门禁上下文（记账本此时已完整）
 *  @param planned - 本次要跑的门
 *  @param rawResults - 已跑完的原始结果（就地追加 issue） */
async function appendStaleWaivers(
  ctx: GateContext,
  planned: readonly GateId[],
  rawResults: GateResult[],
): Promise<void> {
  const target = rawResults.find((result) => result.id === "lint");
  if (target === undefined || target.skipped !== undefined || !waiversComplete(planned)) {
    return;
  }
  const audit = await auditWaivers(ctx);
  if (audit.issues.length === 0) {
    return;
  }
  // 状态要一起改：lint 门在追加之前已经算出 pass（检查器全绿），
  // 只往 issues 里塞条目会让显示状态与实际读数分叉；审计条目会参与 failedOf 的条数/身份判据。
  rawResults[rawResults.indexOf(target)] = {
    ...target,
    issues: [...target.issues, ...audit.issues],
    notes: [...target.notes, waiverAuditNote(audit)],
    ...(target.status === "pass" ? { status: "fail" as const } : {}),
  };
}

/** 退出码：有阻塞失败 1；有没证据/部分证据 2（报告模式也不把缺证据洗成 0）；否则 0。 */
function exitCodeOf(failedCount: number, noEvidenceCount: number, partialCount: number): 0 | 1 | 2 {
  if (failedCount > 0) {
    return EXIT_CODE.blocking;
  }
  if (noEvidenceCount > 0 || partialCount > 0) {
    return EXIT_CODE.noEvidence;
  }
  return EXIT_CODE.ok;
}

/**
 * 跑一组门。
 * @param user - 仓入口注入的配置
 * @param mode - 运行模式
 * @param only - mode=only 时的门编号
 * @returns 汇总与基线
 */
// oxlint-disable-next-line eslint/max-lines-per-function -- 编排顺序、三种模式与启动失败分支共享同一份 outcome 形状；拆开会把 summary 构造复制多份
export async function runGates(
  user: GatesUserConfig,
  mode: GatesMode,
  only?: GateId,
): Promise<GatesOutcome> {
  const planned = gatesForMode(mode, only);
  // 运行面在构造上下文之前定下来：lint 门的失效豁免判据要读它（见 GatesResolvedConfig.ranGates）。
  const config = { ...resolveConfig(user), ranGates: planned };
  const specProblems = checkSpecProblems(config);
  if (specProblems.length > 0) {
    return {
      baseline: { version: 1, gates: {} },
      startupProblem: `检查器声明无效：${specProblems.join("；")}`,
      summary: {
        results: [],
        failed: 1,
        blocking: 0,
        skipped: 0,
        noEvidence: 1,
        noEvidenceGates: [],
        partial: 0,
        partialGates: [],
        exitCode: 2,
        updated: false,
        failedGates: [],
      },
    };
  }
  let files: string[];
  try {
    files = await listRepoFiles(config.repoRoot);
  } catch (error) {
    return {
      baseline: { version: 1, gates: {} },
      startupProblem: `文件清单枚举失败：${error instanceof Error ? error.message : String(error)}`,
      summary: {
        results: [],
        failed: 1,
        blocking: 0,
        skipped: 0,
        noEvidence: 1,
        noEvidenceGates: [],
        partial: 0,
        partialGates: [],
        exitCode: 2,
        updated: false,
        failedGates: [],
      },
    };
  }
  const loaded = await loadBaselineState(config.repoRoot, config.baselinePath);
  if (loaded.status === "invalid") {
    return {
      baseline: loaded.baseline,
      baselineProblem: `${loaded.problem.path}：${loaded.problem.detail}`,
      summary: {
        results: [],
        failed: 1,
        blocking: 0,
        skipped: 0,
        noEvidence: 1,
        noEvidenceGates: [],
        partial: 0,
        partialGates: [],
        exitCode: 2,
        updated: false,
        failedGates: [],
      },
    };
  }
  const { baseline } = loaded;
  const ctx: GateContext = {
    repoRoot: config.repoRoot,
    files,
    config,
    parseAst: user.parseAst,
    run: (file, args, options) => runCommand(file, args, options),
    read: (relativePath) => readRepoFile(config.repoRoot, relativePath),
    baseline,
    waivers: createWaiverLedger(),
  };
  const rawResults: GateResult[] = [];
  for (const id of planned) {
    if (config.notApplicable.includes(id)) {
      rawResults.push(notApplicableResult(id));
    } else {
      let result: GateResult;
      try {
        // oxlint-disable-next-line eslint/no-await-in-loop -- 门禁串行执行：并发跑会互相污染产物与锁文件
        result = await RUNNERS[id](ctx);
      } catch (error) {
        result = internalFailureResult(id, error);
      }
      rawResults.push(result);
    }
  }
  // 失效豁免只能在所有会读标记的门跑完之后判：lint 排在门序第 2 位，那时记账本还是空的。
  // 这里在收口处补一遍，把结论并进 lint 那一格——判据不变，只是换了判的时机。
  await appendStaleWaivers(ctx, planned, rawResults);
  const results = rawResults.map((result) => normalizeResult(result, baseline));
  const failedGates = results
    .filter((result) => failedOf(result, baseline))
    .map((result) => result.id);
  const blocking = results.filter(
    (result) => result.blocking && result.skipped === undefined,
  ).length;
  const skipped = results.filter((result) => result.skipped !== undefined).length;
  const noEvidenceGates = results
    .filter((result) => statusOf(result, baseline) === STATUS_NO_EVIDENCE)
    .map((result) => result.id);
  const partialGates = results
    .filter((result) => statusOf(result, baseline) === STATUS_PARTIAL)
    .map((result) => result.id);
  // 报告面的 `failed` / `failedGates` 必须覆盖所有造成非零退出的门：
  // 只列 status=fail 会让「no-evidence/partial、退出码 2」在 JSON 消费方看起来像全绿。
  const exitGates = [...new Set([...failedGates, ...noEvidenceGates, ...partialGates])];
  // failedOf 现在也覆盖 no-evidence / partial；退出码只能拿真正的阻塞失败计数，
  // 否则「只有没证据」会被算成 1。三组计数仍然各自独立。
  const hardFailedGates = results.filter((result) => {
    const status = statusOf(result, baseline);
    return failedOf(result, baseline) && status !== STATUS_NO_EVIDENCE && status !== STATUS_PARTIAL;
  });
  const exitCode = exitCodeOf(hardFailedGates.length, noEvidenceGates.length, partialGates.length);
  const summary: GatesSummary = {
    results,
    failed: exitGates.length,
    blocking,
    skipped,
    noEvidence: noEvidenceGates.length,
    noEvidenceGates,
    partial: partialGates.length,
    partialGates,
    exitCode,
    updated: false,
    failedGates: exitGates,
  };
  return { summary, baseline };
}
