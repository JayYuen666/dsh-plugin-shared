// lib/gates/cli.ts —— 各仓 scripts/gates.mjs 的唯一入口实现。
//
// 用法：
//   node scripts/gates.mjs run --all
//   node scripts/gates.mjs run --pre                 （构建前：不需要任何产物）
//   node scripts/gates.mjs run --post                （测试后：覆盖率报告与装配证据）
//   node scripts/gates.mjs run --close
//   node scripts/gates.mjs run --report
//   node scripts/gates.mjs run --only test-registration
//   node scripts/gates.mjs run --all --update     （只允许下调）
//   node scripts/gates.mjs run --all --init       （首次建立基线）
//   node scripts/gates.mjs record --live               （现场起宿主、打探针、写证据）
//   node scripts/gates.mjs record --command "dsh ..." --ok
import {
  baselineCount,
  BaselineLockError,
  entryFromResult,
  loadBaselineState,
  NO_BASELINE_GATES,
  planUpdate,
  saveBaseline,
  withBaselineLock,
} from "./baseline.ts";
import { isErrnoCode } from "../errors.ts";
import { resolveConfig } from "./config.ts";
import { listRepoFiles, readRepoFile, writeRepoFile } from "./files.ts";
import { assemblyProblemLines, assemblySnapshot } from "./assembly-smoke.ts";
import { ALL_GATES, CLOSE_GATES, failedOf, runGates } from "./runner.ts";
import { planDigestUpdate, scanUnchecked, UNREADABLE_UNCHECKED_PREFIX } from "./unchecked.ts";
import { EXIT_CODE } from "./exit-codes.ts";
import { isLoopbackUrl, launcherFrom, probeOnce, runLive } from "./live.ts";

import type { HttpProbe } from "./live.ts";

import type { GatesOutcome } from "./runner.ts";

import type {
  BaselineEntry,
  BaselineFile,
  GateId,
  GateIssue,
  GateResult,
  GateStatus,
  GatesMode,
  GatesSummary,
  GatesUserConfig,
} from "./types.ts";

/** CLI 错误统一前缀；宿主回执原样带出时也只加第一行前缀。 */
function writeCliError(message: string): void {
  const text = message.endsWith("\n") ? message.slice(0, -1) : message;
  if (text.length > 0) {
    process.stderr.write(`gates: ${text}\n`);
  }
}

/** 可用门编号（用于参数校验）；数组元素仍是 GateId，不引入宽化后的 Set<string>。 */
const KNOWN_GATES: readonly GateId[] = [...ALL_GATES, ...CLOSE_GATES];

/** 门编号类型守卫：`--only` 的值先过它再交给类型系统，不做断言。 */
const isGateId = (value: string): value is GateId => KNOWN_GATES.some((gate) => gate === value);

/** 一条命令的选项。 */
interface Options {
  readonly mode: GatesMode;
  readonly only: GateId | undefined;
  readonly update: boolean;
  readonly init: boolean;
  readonly json: boolean;
  readonly command: string | undefined;
  readonly ok: boolean;
  readonly url: string | undefined;
  readonly nonce: string | undefined;
  readonly pid: number | undefined;
  readonly port: number | undefined;
  /** 现场取证：真起宿主、打探针、写证据（不需要人工给那六项定位参数）。 */
  readonly live: boolean;
  /** `--live` 用的 dsh 可执行文件；缺省走 PATH。 */
  readonly dsh: string | undefined;
}

/** 一条命令的子命令；`run` 可省略（十仓脚本仍写 `run --pre`）。 */
type Subcommand = "run" | "record";

/** 门禁的用法文案：参数错误统一从这里出，退出码 3。 */
const USAGE =
  "用法：gates.mjs [run] [--all|--pre|--post|--close|--report|--only <门>] [--update|--init] [--json]；" +
  "gates.mjs record --live [--dsh <可执行文件>] 或 gates.mjs record --command <字符串> --ok --url <回环 URL> --nonce <值> --pid <正整数> --port <1-65535>";

const INIT_ONLY_MESSAGE =
  "--init 只允许首次建立完整基线：不能和 --report / --only / --pre / --post / --close 组合";
const INIT_EXISTS_PREFIX = "--init 只允许创建不存在的基线；";
const INIT_REBUILD_SUFFIX = "。要重建请先人工确认并删除文件";

const RUN_FLAGS = new Set([
  "--all",
  "--pre",
  "--post",
  "--close",
  "--report",
  "--update",
  "--init",
  "--json",
]);
const RUN_VALUES = new Set(["--only"]);
const RECORD_FLAGS = new Set(["--live", "--ok"]);
const RECORD_VALUES = new Set(["--command", "--url", "--nonce", "--pid", "--port", "--dsh"]);
/** 模式旗标到 GatesMode 的唯一映射；flag 名与 mode 值不再散落在分支里。 */
const MODE_BY_FLAG: Readonly<Record<string, GatesMode>> = {
  "--all": "all",
  "--pre": "pre",
  "--post": "post",
  "--close": "close",
  "--report": "report",
};
const MODE_FLAGS = new Set(Object.keys(MODE_BY_FLAG));

/** 取模式旗标对应的模式；无旗标时是 all。 */
function modeOf(flag: string | undefined): GatesMode {
  if (flag === undefined) {
    return "all";
  }
  return MODE_BY_FLAG[flag] ?? "all";
}

/** 一条命令的选项。 */
interface Options {
  readonly subcommand: Subcommand;
  readonly mode: GatesMode;
  readonly only: GateId | undefined;
  readonly update: boolean;
  readonly init: boolean;
  readonly json: boolean;
  readonly command: string | undefined;
  readonly ok: boolean;
  readonly url: string | undefined;
  readonly nonce: string | undefined;
  readonly pid: number | undefined;
  readonly port: number | undefined;
  /** 现场取证：真起宿主、打探针、写证据（不需要人工给那六项定位参数）。 */
  readonly live: boolean;
  /** `--live` 用的 dsh 可执行文件；缺省走 PATH。 */
  readonly dsh: string | undefined;
}

/* oxlint-disable eslint/max-statements, eslint/max-lines-per-function, eslint/complexity, sonarjs/cognitive-complexity, eslint/no-continue, unicorn/no-negated-condition, eslint/no-negated-condition -- argv 是顺序状态机：子命令、作用域、模式冲突与 record 必填项共享同一份 token 扫描上下文，拆成多个小函数只会把 flags/values/at 反复打包搬运；逐项提前返回比嵌套 else 更清楚 */
/** 解析 argv；出错时返回原因。 */
function parseArgs(argv: readonly string[]): Options | string {
  let at = 0;
  let subcommand: Subcommand = "run";
  const [first] = argv;
  if (first === "run" || first === "record") {
    subcommand = first;
    at = 1;
  }
  const flags = new Set<string>();
  const values = new Map<string, string>();
  while (at < argv.length) {
    const token = argv[at];
    if (token === undefined) {
      break;
    }
    if (!token.startsWith("--") || token === "--") {
      return `未知参数：${JSON.stringify(token)}（${USAGE}）`;
    }
    const equals = token.indexOf("=");
    const name = equals === -1 ? token : token.slice(0, equals);
    const inline = equals === -1 ? undefined : token.slice(equals + 1);
    const runFlag = RUN_FLAGS.has(name);
    const runValue = RUN_VALUES.has(name);
    const recordFlag = RECORD_FLAGS.has(name);
    const recordValue = RECORD_VALUES.has(name);
    if (!runFlag && !runValue && !recordFlag && !recordValue) {
      return `未知选项：${name}（${USAGE}）`;
    }
    if (subcommand === "run" && (recordFlag || recordValue)) {
      return `选项 ${name} 只能用于 record 子命令`;
    }
    if (subcommand === "record" && (runFlag || runValue)) {
      return `选项 ${name} 只能用于 run 子命令`;
    }
    if (flags.has(name) || values.has(name)) {
      return `重复选项：${name}`;
    }
    if (runFlag || recordFlag) {
      if (inline !== undefined) {
        return `${name} 不接受值`;
      }
      flags.add(name);
      at += 1;
      continue;
    }
    let value: string;
    if (inline !== undefined) {
      value = inline;
    } else {
      const next = argv[at + 1];
      if (next === undefined || next.startsWith("--")) {
        return `${name} 需要一个值；值以 -- 开头时请用 ${name}=...`;
      }
      value = next;
      at += 1;
    }
    if (value.length === 0) {
      return `${name} 不能为空`;
    }
    values.set(name, value);
    at += 1;
  }

  const modeFlags = [...MODE_FLAGS].filter((flag) => flags.has(flag));
  if (modeFlags.length > 1) {
    return `模式旗标互斥：${modeFlags.join(" / ")}`;
  }
  const onlyRaw = values.get("--only");
  if (onlyRaw !== undefined) {
    if (!isGateId(onlyRaw)) {
      return `--only 需要有效门编号（收到 ${onlyRaw}）`;
    }
    if (modeFlags.length > 0) {
      return "--only 不能和模式旗标同时使用";
    }
  }
  const mode: GatesMode = onlyRaw === undefined ? modeOf(modeFlags[0]) : "only";
  const update = flags.has("--update");
  const init = flags.has("--init");
  if (update && init) {
    return "--update 与 --init 不能同时使用";
  }
  if (init && mode !== "all") {
    return INIT_ONLY_MESSAGE;
  }
  if (update && mode === "report") {
    return "--update 不接受 --report：报告门没有可写入的基线";
  }

  const live = flags.has("--live");
  if (subcommand === "record") {
    const manual = ["--command", "--ok", "--url", "--nonce", "--pid", "--port"].filter(
      (name) => flags.has(name) || values.has(name),
    );
    const missing = ["--command", "--ok", "--url", "--nonce", "--pid", "--port"].filter(
      (name) => !flags.has(name) && !values.has(name),
    );
    if (live) {
      if (manual.length > 0) {
        return `record --live 不接受手动定位参数：${manual.join(" / ")}`;
      }
    } else {
      if (missing.length > 0) {
        return `record 需要 ${missing.join(" / ")}；或者用 record --live`;
      }
      if (values.has("--dsh")) {
        return "record --dsh 只用于 --live";
      }
    }
  }

  const pidRaw = values.get("--pid");
  const pid = pidRaw === undefined ? undefined : Number(pidRaw);
  if (pid !== undefined && (!Number.isSafeInteger(pid) || pid <= 0)) {
    return "--pid 需要正安全整数";
  }
  const portRaw = values.get("--port");
  const port = portRaw === undefined ? undefined : Number(portRaw);
  if (port !== undefined && (!Number.isSafeInteger(port) || port < 1 || port > 65_535)) {
    return "--port 需要 1-65535 的整数";
  }
  const url = values.get("--url");
  if (url !== undefined && !isLoopbackUrl(url)) {
    return "--url 只接受回环地址（127.0.0.1 / ::1 / localhost）";
  }
  return {
    subcommand,
    mode,
    only: onlyRaw,
    update,
    init,
    json: flags.has("--json"),
    command: values.get("--command"),
    ok: flags.has("--ok"),
    url,
    nonce: values.get("--nonce"),
    pid,
    port,
    live,
    dsh: values.get("--dsh"),
  };
}

/** 「不适用」状态字面量：行渲染与基线筛选两处共用，避免同一个字面量散落。 */
const NOT_APPLICABLE: GateStatus = "not-applicable";

/** 单门状态的中文标签。 */
const STATE_LABELS: Readonly<Record<GateStatus, string>> = {
  "no-evidence": "无证据",
  "not-applicable": "不适用",
  partial: "部分证据",
  report: "报告",
  fail: "失败",
  pass: "通过",
};

/** 行渲染用的状态文案：三种"不作为结果"的状态各有专名，其余按失败与否二分。 */
const stateOf = (status: GateStatus | undefined, failed: boolean): string => {
  if (status === undefined) {
    return "未知";
  }
  if (
    status === "no-evidence" ||
    status === NOT_APPLICABLE ||
    status === "partial" ||
    status === "report"
  ) {
    return STATE_LABELS[status];
  }
  if (failed) {
    return STATE_LABELS.fail;
  }
  // 门自评失败但单向基线放行时不能写成「通过」：那会让单门结论与下一行说明互相矛盾。
  return status === "fail" ? "自评失败（不阻塞）" : STATE_LABELS.pass;
};

/** 一条发现的定位串：有行号时附在文件名后。 */
const whereOf = (issue: GateIssue): string =>
  issue.line === undefined ? issue.file : `${issue.file}:${String(issue.line)}`;

/** 渲染单门一行。 */
export function renderResult(
  result: GateResult,
  failed: boolean,
  baselineCountValue: number,
  json: boolean,
): string[] {
  if (json) {
    return [];
  }
  const out: string[] = [];
  const count = String(result.issues.length);
  out.push(
    `[${result.id}] ${result.title}：${stateOf(result.status, failed)}（${count} 条，基线 ${String(baselineCountValue)}）`,
  );
  if (result.status === NOT_APPLICABLE && result.skipped !== undefined) {
    out.push(`  ${result.skipped}`);
  }
  if (result.facts !== undefined) {
    out.push(`  facts: ${JSON.stringify(result.facts)}`);
  }
  const limit = failed ? result.issues.length : Math.min(result.issues.length, 5);
  for (const issue of result.issues.slice(0, limit)) {
    out.push(`  ${whereOf(issue)} ${issue.message}`);
  }
  if (limit < result.issues.length) {
    out.push(`  …另有 ${String(result.issues.length - limit)} 条`);
  }
  for (const note of result.notes) {
    out.push(`  · ${note}`);
  }
  if (result.status === "fail" && !failed) {
    out.push("  · 门自评失败，但读数未超过基线（按单向基线规则不阻塞）");
  }
  return out;
}

/** 汇总行。 */
function renderSummary(summary: GatesSummary): string {
  const report = summary.results.filter((result) => result.status === "report").length;
  return `汇总：未通过 ${String(summary.failed)}（含无证据/部分证据） / 无证据 ${String(summary.noEvidence)} / 部分证据 ${String(summary.partial)} / 阻塞 ${String(summary.blocking)} / 不适用 ${String(summary.skipped)} / 报告 ${String(report)} / 退出码 ${String(summary.exitCode)}`;
}

/** 该门结果是否进基线：只记阻塞门，且必须有证据；不设基线的门（lint）永不写入。
 *  通过门也记读数——下一次比较的是「本次读数」，而不是「上次失败数」。 */
const isBaselineCandidate = (result: GateResult): boolean =>
  result.blocking &&
  !NO_BASELINE_GATES.has(result.id) &&
  result.status !== NOT_APPLICABLE &&
  result.status !== "no-evidence" &&
  result.status !== "partial";

/**
 * 按当前工作树重算白名单摘要表（与 lint 门跑的是同一段逻辑）。
 * 写基线时不能复用门禁结果里的 problems——摘要锁的判定要拿到「本次读到的全部摘要」。
 */
async function uncheckedDigests(
  config: ReturnType<typeof resolveConfig>,
  baseline: BaselineFile,
): Promise<{
  readonly current: Readonly<Record<string, string>>;
  readonly refusals: readonly string[];
}> {
  // 清单是目录遍历，正文只读白名单命中的文件；锁内做这一小段 I/O 是为了让
  // 「读到的摘要」与「将要写入的基线」处在同一个互斥区间，避免两个 --update 交错。
  const files = await listRepoFiles(config.repoRoot);
  const scan = await scanUnchecked({
    files,
    config,
    read: (relativePath: string) => readRepoFile(config.repoRoot, relativePath),
    baseline,
  });
  const plan = planDigestUpdate(baseline, scan.current);
  const refusals = [...plan.refusals];
  for (const issue of scan.issues) {
    if (issue.id.startsWith(UNREADABLE_UNCHECKED_PREFIX)) {
      refusals.push(`unchecked: ${issue.file} 读不到正文，拒绝更新摘要表（读不到不等于内容没变）`);
    } else if (issue.id.startsWith("unchecked:stale-entry:")) {
      refusals.push(
        `unchecked: ${issue.file} 一个文件都没命中，拒绝更新摘要表（条目失效不等于内容没变）`,
      );
    }
  }
  return { current: plan.entries, refusals };
}

/** 首次建基线的那一支。 */
async function saveInitialBaseline(
  config: ReturnType<typeof resolveConfig>,
  candidates: readonly GateResult[],
  digests: Readonly<Record<string, string>>,
): Promise<void> {
  const entries: Record<string, BaselineEntry> = {};
  for (const result of candidates) {
    entries[result.id] = { ...entryFromResult(result), reason: "初始基线（--init 自动建立）" };
  }
  await saveBaseline(config.repoRoot, config.baselinePath, {
    version: 1,
    gates: entries,
    ...(Object.keys(digests).length === 0 ? {} : { unchecked: digests }),
  });
}

/** 写基线；读、算、写在同一把文件锁里，避免过期计划把已收紧的基线重新抬高。 */
async function updateBaseline(
  config: ReturnType<typeof resolveConfig>,
  results: readonly GateResult[],
  init: boolean,
): Promise<{ readonly written: boolean; readonly refusals: readonly string[] }> {
  const candidates = results.filter((result) => isBaselineCandidate(result));
  try {
    return await withBaselineLock(config.repoRoot, config.baselinePath, async () => {
      const loaded = await loadBaselineState(config.repoRoot, config.baselinePath);
      /* v8 ignore start -- guardBaseline 已在锁外判过；这一段只挡 guard 与加锁之间的竞态 */
      if (init) {
        if (loaded.status !== "missing") {
          const why =
            loaded.status === "valid"
              ? "基线已存在"
              : `基线已存在但无效（${loaded.problem.path}：${loaded.problem.detail}）`;
          return {
            written: false,
            refusals: [`${INIT_EXISTS_PREFIX}${why}${INIT_REBUILD_SUFFIX}`],
          };
        }
      } else if (loaded.status === "missing") {
        return {
          written: false,
          refusals: ["基线不存在：请先用 --init 建立首次基线，--update 不会凭空创建"],
        };
      } else if (loaded.status === "invalid") {
        return {
          written: false,
          refusals: [
            `基线无效（${loaded.problem.path}：${loaded.problem.detail}）：拒绝在损坏文件上写回`,
          ],
        };
      }
      /* v8 ignore stop */
      const { baseline } = loaded;
      const digests = await uncheckedDigests(config, baseline);
      const refusals = [...new Set(digests.refusals)];
      if (refusals.length > 0) {
        return {
          written: false,
          refusals: [
            "unchecked 摘要扫描失败，拒绝写任何门的基线（避免把读不到或已变化的文件当成没变化）",
            ...refusals,
          ],
        };
      }
      if (init) {
        await saveInitialBaseline(config, candidates, digests.current);
        return { written: true, refusals: [] };
      }
      const current: Record<string, BaselineEntry> = {};
      for (const result of candidates) {
        current[result.id] = entryFromResult(result);
      }
      const plan = planUpdate(baseline, current);
      if (!plan.ok) {
        return { written: false, refusals: plan.refusals };
      }
      await saveBaseline(config.repoRoot, config.baselinePath, {
        version: 1,
        gates: { ...baseline.gates, ...plan.entries },
        ...(Object.keys(digests.current).length === 0 ? {} : { unchecked: digests.current }),
      });
      return { written: true, refusals: [] };
    });
  } catch (error) {
    return {
      written: false,
      refusals: [
        error instanceof BaselineLockError
          ? `基线锁获取失败：${error.message}`
          : `基线写入失败：${error instanceof Error ? error.message : String(error)}`,
      ],
    };
  }
}

/** 起一次带 nonce 的回环检查；失败时写下原因并返回 null（调用方据此退 1）。 */
async function probeHttp(url: string, nonce: string): Promise<HttpProbe | null> {
  const probe = await probeOnce(url, nonce);
  if (probe === null) {
    writeCliError("record 的 HTTP 检查失败：探针没有给出可解析的应答\n");
  }
  return probe;
}

/** 子进程是否还活着（信号 0 只探存在性；EPERM 说明进程在、只是没权限发信号）。 */
function isChildAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return isErrnoCode(error, "EPERM");
  }
}

/** 记录 装配冒烟 启动证据（人跑完启动回路后调用）。 */
async function recordEvidence(
  config: ReturnType<typeof resolveConfig>,
  options: Options,
): Promise<number> {
  if (options.command === undefined || options.command.trim().length === 0) {
    writeCliError("record 需要非空的 --command <启动命令>\n");
    return EXIT_CODE.usage;
  }
  if (!options.ok) {
    writeCliError("record 需要 --ok：只在真实启动通过后记录\n");
    return EXIT_CODE.usage;
  }
  if (
    options.url === undefined ||
    options.nonce === undefined ||
    options.nonce.trim().length === 0 ||
    options.pid === undefined ||
    options.port === undefined
  ) {
    writeCliError(
      "record 需要 --url <回环地址> --nonce <本次启动随机串> --pid <本次进程> --port <本次端口>\n",
    );
    return EXIT_CODE.usage;
  }
  if (!isLoopbackUrl(options.url)) {
    writeCliError("record 的 --url 只接受回环地址（127.0.0.1 / ::1 / localhost）\n");
    return EXIT_CODE.usage;
  }
  const startedAt = new Date().toISOString();
  // 这个字段是「记录动作开始」而非宿主启动时刻；手动 record 没有宿主启动读数，
  // 证据里保留 startedAt/endedAt 是为了与 assembly-smoke 的字段契约一致。
  const probe = await probeHttp(options.url, options.nonce);
  if (probe === null) {
    return EXIT_CODE.blocking;
  }
  const childAlive = isChildAlive(options.pid);
  if (probe.httpStatus !== 200 || !probe.jsonOk || !probe.nonceMatches || !childAlive) {
    writeCliError(
      `record 拒绝：httpStatus=${String(probe.httpStatus)} jsonOk=${String(probe.jsonOk)} nonceOk=${String(probe.nonceMatches)} childAlive=${String(childAlive)}\n`,
    );
    return EXIT_CODE.blocking;
  }
  const endedAt = new Date().toISOString();
  const files = await listRepoFiles(config.repoRoot);
  const ctx = {
    files,
    config,
    read: (relativePath: string) => readRepoFile(config.repoRoot, relativePath),
  };
  const snapshot = await assemblySnapshot(ctx);
  if (snapshot.configured.length === 0) {
    writeCliError("未配置装配文件，无需记录\n");
    return EXIT_CODE.noEvidence;
  }
  if (snapshot.hash === null) {
    writeCliError(
      `装配文件不完整，无法记录（哈希必须覆盖完整清单）：\n${assemblyProblemLines(snapshot).join("\n")}\n`,
    );
    return EXIT_CODE.noEvidence;
  }
  try {
    await writeRepoFile(
      config.repoRoot,
      config.evidencePath,
      `${JSON.stringify(
        {
          version: 1,
          hash: snapshot.hash,
          ok: true,
          startedAt,
          endedAt,
          command: options.command,
          url: options.url,
          nonce: options.nonce,
          pid: options.pid,
          port: options.port,
          httpStatus: probe.httpStatus,
          jsonOk: probe.jsonOk,
          childAlive,
        },
        null,
        2,
      )}\n`,
    );
  } catch (error) {
    writeCliError(`装配证据写入失败：${error instanceof Error ? error.message : String(error)}\n`);
    return EXIT_CODE.noEvidence;
  }
  if (options.json) {
    process.stdout.write(
      `${JSON.stringify({
        ok: true,
        hash: snapshot.hash,
        command: options.command,
        url: options.url,
        nonce: options.nonce,
        pid: options.pid,
        port: options.port,
      })}\n`,
    );
  } else {
    process.stdout.write(`已记录装配证据（${snapshot.hash.slice(0, 12)}…）\n`);
  }
  return EXIT_CODE.ok;
}

/** 现场取证那一支：真起宿主、打探针、写证据，输出与退出码原样转达。 */
async function recordLive(
  config: ReturnType<typeof resolveConfig>,
  options: Options,
): Promise<number> {
  const launcher = await launcherFrom(options.dsh, config.repoRoot);
  if (typeof launcher === "string") {
    writeCliError(`${launcher}\n`);
    return EXIT_CODE.usage;
  }
  const outcome = await runLive(config, { launcher, json: options.json });
  if (outcome.out.length > 0) {
    process.stdout.write(outcome.out);
  }
  if (outcome.err.length > 0) {
    writeCliError(outcome.err);
  }
  return outcome.code;
}

/** 逐门打行，随后按 --json 打汇总。 */
function printOutcome(outcome: GatesOutcome, options: Options): void {
  for (const result of outcome.summary.results) {
    const base = baselineCount(outcome.baseline, result.id);
    const failed = failedOf(result, outcome.baseline);
    for (const line of renderResult(result, failed, base, options.json)) {
      process.stdout.write(`${line}\n`);
    }
  }
  if (options.json) {
    process.stdout.write(`${JSON.stringify(outcome.summary, null, 2)}\n`);
    return;
  }
  process.stdout.write(`${renderSummary(outcome.summary)}\n`);
}

/** 写基线；返回退出码，`undefined` 表示沿用本次汇总的退出码。 */
async function applyBaselineUpdate(
  config: ReturnType<typeof resolveConfig>,
  results: readonly GateResult[],
  options: Options,
): Promise<number | null> {
  const saved = await updateBaseline(config, results, options.init);
  if (!saved.written) {
    for (const refusal of saved.refusals) {
      writeCliError(`${refusal}\n`);
    }
    return EXIT_CODE.blocking;
  }
  if (!options.json) {
    process.stdout.write("基线已写入（只记本次读数，不允许上调）\n");
  }
  return null;
}

/** 写回前的参数与基线状态守卫；返回退出码表示已经拒绝，null 表示继续。 */
async function guardBaseline(
  config: ReturnType<typeof resolveConfig>,
  options: Options,
): Promise<number | null> {
  if (options.update && options.init) {
    writeCliError("--update 与 --init 不能同时使用\n");
    return EXIT_CODE.usage;
  }
  if (options.init && options.mode !== "all") {
    writeCliError(`${INIT_ONLY_MESSAGE}\n`);
    return EXIT_CODE.usage;
  }
  if (options.update && options.mode === "report") {
    writeCliError("--update 不接受 --report：报告门没有可写入的阻塞读数\n");
    return EXIT_CODE.usage;
  }
  const before = await loadBaselineState(config.repoRoot, config.baselinePath);
  if (options.init && before.status !== "missing") {
    const why =
      before.status === "valid"
        ? "基线已存在"
        : `基线已存在但无效（${before.problem.path}：${before.problem.detail}）`;
    writeCliError(`${INIT_EXISTS_PREFIX}${why}${INIT_REBUILD_SUFFIX}\n`);
    return EXIT_CODE.usage;
  }
  if (options.update && before.status === "missing") {
    writeCliError("基线不存在：请先用 --init 建立首次基线，--update 不会凭空创建\n");
    return EXIT_CODE.usage;
  }
  if (options.update && before.status === "invalid") {
    writeCliError(
      `基线无效（${before.problem.path}：${before.problem.detail}）：拒绝在该文件上写回\n`,
    );
    return EXIT_CODE.noEvidence;
  }
  return null;
}

/**
 * 入口实现。
 * @param user - 仓入口配置
 * @param argv - 命令行参数（默认 process.argv.slice(2)）
 * @returns 退出码
 */
export async function gatesCli(
  user: GatesUserConfig,
  argv: readonly string[] = process.argv.slice(2),
): Promise<number> {
  const options = parseArgs(argv);
  if (typeof options === "string") {
    writeCliError(`${options}\n`);
    return EXIT_CODE.usage;
  }
  const config = resolveConfig(user);
  if (options.subcommand === "record") {
    return options.live ? recordLive(config, options) : recordEvidence(config, options);
  }
  const guarded = await guardBaseline(config, options);
  if (guarded !== null) {
    return guarded;
  }
  let outcome: Awaited<ReturnType<typeof runGates>>;
  try {
    outcome = await runGates(user, options.mode, options.only);
  } catch (error) {
    // 单门异常已由 runGates 折成 no-evidence；这里兜住编排层自己的意外，避免 CLI 只留一个裸栈。
    let detail: string;
    try {
      detail = error instanceof Error ? error.message : String(error);
    } catch {
      detail = "无法转成字符串的异常";
    }
    writeCliError(`门禁编排异常，本次没有取得证据：${detail}\n`);
    return EXIT_CODE.noEvidence;
  }
  if (outcome.startupProblem !== undefined) {
    writeCliError(`门禁无法启动（${outcome.startupProblem}）\n`);
    return EXIT_CODE.noEvidence;
  }
  if (outcome.baselineProblem !== undefined) {
    writeCliError(
      `基线无效（${outcome.baselineProblem}）：不跑门，也不写回；请先人工修复或删除基线\n`,
    );
    return EXIT_CODE.noEvidence;
  }
  let { summary } = outcome;
  if (options.update || options.init) {
    const code = await applyBaselineUpdate(config, outcome.summary.results, options);
    if (code !== null) {
      return code;
    }
    summary = { ...summary, updated: true };
  }
  printOutcome({ ...outcome, summary }, options);
  return summary.exitCode;
}
