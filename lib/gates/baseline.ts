// lib/gates/baseline.ts —— 单向基线：只许原地下降。
//
// 存量违规不要求一次清完，但门禁必须能区分「存量」与「新增」：
// ① 当前条数不得高于基线条数；
// ② 基线为正数时，当前每一条 issue id 都必须能在旧基线里找到同名条目——
//    不允许「旧问题修掉、换一条新问题」用同一格数蒙混过去；
// ③ 正数基线必须带 reason，且 --update 不得把旧 reason 换成一条来历不明的新读数。
// 上调永远拒绝——要放宽就得人工改文件并写 reason，这样豁免会出现在 diff 里。
//
// 文件读取分三态：不存在 / 有效 / 无效。无效基线不再折成空基线：空基线会让零读数
// 看起来像「通过」，也会让下一次写回覆盖掉一份其实读不懂的文件。调用方必须显式处理。

import { mkdir, open, readFile, rm, stat } from "node:fs/promises";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";

import { isRecord } from "../record.ts";
import { resolveRepoPath, writeRepoFile } from "./files.ts";
import { compareText } from "./text.ts";

import type { FileHandle } from "node:fs/promises";
import type { BaselineEntry, BaselineFile, GateIssue, GateResult } from "./types.ts";

/** 空基线：缺失时给调用方的零容忍读数。 */
const EMPTY: BaselineFile = { version: 1, gates: {} };

/** 摘要锁的格式：16 位小写十六进制（与 unchecked.ts 的 digestOf 同口径）。 */
const DIGEST = /^[0-9a-f]{16}$/u;
/** Windows 盘符：摘要键必须是仓内 POSIX 相对路径。 */
const WINDOWS_DRIVE = /^[A-Za-z]:/u;
/** 锁的超时与过期：同一台机器上的两个写者最多等这么久；超过过期时间的锁视为崩溃残留。 */
const LOCK_TIMEOUT_MS = 10_000;
const LOCK_RETRY_MS = 100;
const LOCK_STALE_MS = 10 * 60_000;

/** 基线读取的坏法；调用方把 detail 原样报给用户。 */
export interface BaselineProblem {
  readonly path: string;
  readonly detail: string;
}

/** 基线读取的三态。invalid 时 baseline 仍是空基线，但调用方不得拿它判绿或写回。 */
export type BaselineLoad =
  | { readonly status: "missing"; readonly baseline: BaselineFile }
  | { readonly status: "valid"; readonly baseline: BaselineFile }
  | {
      readonly status: "invalid";
      readonly baseline: BaselineFile;
      readonly problem: BaselineProblem;
    };

/** 错误对象上的 errno；不是 Node 错误时为 undefined。 */
function errnoOf(error: unknown): string | undefined {
  /* v8 ignore next -- Node 的错误对象总有 code；非对象只挡类型上可能的一档 */
  return isRecord(error) && typeof error["code"] === "string" ? error["code"] : undefined;
}

/** 一行诊断：Error 用 message，其余尽量转成可读文本。 */
function messageOf(error: unknown): string {
  /* v8 ignore next -- 读取失败来自 Node，不会是字符串等非 Error */
  return error instanceof Error ? error.message : String(error);
}

/** 非负安全整数：计数进入任何比较之前都必须过这一关。 */
function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

/** 以自有数据属性写入，避免 `__proto__` 这类键改写原型而不是成为普通键。 */
function setOwn<Value>(record: Record<string, Value>, key: string, value: Value): void {
  Object.defineProperty(record, key, {
    value,
    enumerable: true,
    configurable: true,
    writable: true,
  });
}

/** 仓库相对 POSIX 路径的形状；只用于摘要表的键，拒绝绝对路径与 `..`。 */
function pathProblem(file: string): string | null {
  if (file.length === 0) {
    return "路径为空";
  }
  if (file !== file.trim()) {
    return "路径首尾有空白";
  }
  if (file.includes("\\") || file.startsWith("/") || WINDOWS_DRIVE.test(file)) {
    return "必须是仓内 POSIX 相对路径";
  }
  const segments = file.split("/");
  if (segments.some((segment) => segment.length === 0 || segment === "." || segment === "..")) {
    return "路径含空段或 . / ..";
  }
  return null;
}

/** 解析分类计数；只为校验旧文件里的形状，不参与单向基线，也不写回。 */
function countsProblem(raw: unknown, field: string): string | null {
  if (!isRecord(raw)) {
    return `${field} 不是对象`;
  }
  for (const [category, count] of Object.entries(raw)) {
    if (!isCount(count)) {
      return `${field}.${category} 不是非负安全整数`;
    }
  }
  return null;
}

/** reason 字段：缺省可以，给了就必须是非空字符串。 */
function reasonProblem(raw: unknown, field: string): string | null {
  if (raw === undefined) {
    return null;
  }
  return typeof raw === "string" && raw.trim().length > 0
    ? null
    : `${field}.reason 必须是非空字符串`;
}

/** items 字段：缺省可以，给了就必须是非空字符串数组且长度等于 count。 */
function itemsProblem(
  raw: unknown,
  count: number,
  field: string,
): { readonly items?: string[]; readonly problem: string | null } {
  if (raw === undefined) {
    return { problem: null };
  }
  if (!Array.isArray(raw)) {
    return { problem: `${field}.items 必须是字符串数组` };
  }
  const items: string[] = [];
  for (const [index, item] of raw.entries()) {
    if (typeof item !== "string" || item.length === 0) {
      return { problem: `${field}.items[${String(index)}] 必须是非空字符串` };
    }
    items.push(item);
  }
  if (items.length !== count) {
    return {
      problem: `${field}.items 长度 ${String(items.length)} 与 count ${String(count)} 不一致`,
    };
  }
  return { items, problem: null };
}

/** 一条基线条目；任何字段不合法都返回原因，不再静默丢弃。 */
function entryOf(
  value: unknown,
  field: string,
):
  | { readonly ok: true; readonly entry: BaselineEntry }
  | { readonly ok: false; readonly detail: string } {
  if (!isRecord(value)) {
    return { ok: false, detail: `${field} 不是对象` };
  }
  const { count, reason: rawReason, items: rawItems, counts } = value;
  if (!isCount(count)) {
    return { ok: false, detail: `${field}.count 必须是非负安全整数` };
  }
  const reasonIssue = reasonProblem(rawReason, field);
  if (reasonIssue !== null) {
    return { ok: false, detail: reasonIssue };
  }
  const reason = typeof rawReason === "string" ? rawReason : undefined;
  const itemsScan = itemsProblem(rawItems, count, field);
  if (itemsScan.problem !== null) {
    return { ok: false, detail: itemsScan.problem };
  }
  if (count > 0 && itemsScan.items === undefined) {
    return { ok: false, detail: `${field}.items 缺失：非零基线必须列出被豁免的条目` };
  }
  if (count > 0 && rawReason === undefined) {
    return { ok: false, detail: `${field}.reason 缺失：非零基线必须写理由` };
  }
  if (counts !== undefined) {
    const problem = countsProblem(counts, `${field}.counts`);
    if (problem !== null) {
      return { ok: false, detail: problem };
    }
  }
  return {
    ok: true,
    entry: {
      count,
      ...(reason === undefined ? {} : { reason }),
      ...(itemsScan.items === undefined ? {} : { items: itemsScan.items }),
    },
  };
}

/** 摘要表：键是仓内相对路径，值是 16 位小写十六进制；缺省返回 undefined。 */
function digestsOf(
  raw: unknown,
  field: string,
):
  | { readonly ok: true; readonly value?: Readonly<Record<string, string>> }
  | { readonly ok: false; readonly detail: string } {
  if (raw === undefined) {
    return { ok: true };
  }
  if (!isRecord(raw)) {
    return { ok: false, detail: `${field} 不是对象` };
  }
  const digests: Record<string, string> = {};
  for (const [file, digest] of Object.entries(raw)) {
    const problem = pathProblem(file);
    if (problem !== null) {
      return { ok: false, detail: `${field}.${file}: ${problem}` };
    }
    if (typeof digest !== "string" || !DIGEST.test(digest)) {
      return { ok: false, detail: `${field}.${file} 不是 16 位小写十六进制摘要` };
    }
    setOwn(digests, file, digest);
  }
  return Object.keys(digests).length === 0 ? { ok: true } : { ok: true, value: digests };
}

/** 造一个 invalid 结果；baseline 为空，但调用方不得使用其读数。 */
function invalid(relativePath: string, detail: string): BaselineLoad {
  return {
    status: "invalid",
    baseline: EMPTY,
    problem: { path: relativePath, detail },
  };
}

/** 把 JSON.parse 的结果解析成基线；任何不支持/损坏的形状都返回 invalid。 */
function parseBaseline(parsed: unknown, relativePath: string): BaselineLoad {
  if (!isRecord(parsed)) {
    return invalid(relativePath, "顶层不是对象");
  }
  if (parsed["version"] !== 1) {
    return invalid(relativePath, `不支持的 version：${String(parsed["version"])}`);
  }
  if (!isRecord(parsed["gates"])) {
    return invalid(relativePath, "gates 不是对象");
  }
  const gates: Record<string, BaselineEntry> = {};
  for (const [gateId, value] of Object.entries(parsed["gates"])) {
    if (gateId.length === 0) {
      return invalid(relativePath, "gates 含空门编号");
    }
    const entry = entryOf(value, `gates.${gateId}`);
    if (!entry.ok) {
      return invalid(relativePath, entry.detail);
    }
    setOwn(gates, gateId, entry.entry);
  }
  const digests = digestsOf(parsed["unchecked"], "unchecked");
  if (!digests.ok) {
    return invalid(relativePath, digests.detail);
  }
  return {
    status: "valid",
    baseline: {
      version: 1,
      gates,
      ...(digests.value === undefined ? {} : { unchecked: digests.value }),
    },
  };
}

/**
 * 读基线并区分「不存在 / 有效 / 无效」。
 * @param repoRoot - 仓根
 * @param relativePath - 基线相对路径
 * @returns 三态结果
 */
export async function loadBaselineState(
  repoRoot: string,
  relativePath: string,
): Promise<BaselineLoad> {
  let raw: string;
  try {
    raw = await readFile(resolveRepoPath(repoRoot, relativePath), "utf8");
  } catch (error) {
    if (errnoOf(error) === "ENOENT") {
      return { status: "missing", baseline: EMPTY };
    }
    return invalid(relativePath, `读取失败：${messageOf(error)}`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    return invalid(relativePath, `JSON 解析失败：${messageOf(error)}`);
  }
  return parseBaseline(parsed, relativePath);
}

/** 校验一份内存基线；saveBaseline 与 planUpdate 共用同一套规则。 */
function baselineProblemOf(baseline: unknown): string | null {
  if (!isRecord(baseline)) {
    return "顶层不是对象";
  }
  if (baseline["version"] !== 1) {
    return `不支持的 version：${String(baseline["version"])}`;
  }
  const { gates, unchecked } = baseline;
  if (!isRecord(gates)) {
    return "gates 不是对象";
  }
  for (const [gateId, value] of Object.entries(gates)) {
    if (gateId.length === 0) {
      return "gates 含空门编号";
    }
    const entry = entryOf(value, `gates.${gateId}`);
    if (!entry.ok) {
      return entry.detail;
    }
  }
  const digests = digestsOf(unchecked, "unchecked");
  return digests.ok ? null : digests.detail;
}

/** 单元素字符串数组的多行写法：仅为可读性，不声称与任意 oxfmt 版本逐字节一致。
 *  `.gates` 不在格式门扫描面（files.ts 的 SKIP_DIRS），这里不会成为格式门的判据。 */
const SINGLE_ITEM_ARRAY = /\[\n\s+(?<item>"(?:[^"\\]|\\.)*")\n\s+\]/gu;

/** 序列化成确定性的 JSON：门、摘要、条目 id 都按码位序，字段顺序固定，末尾换行。 */
function serializeBaseline(value: unknown): string {
  return `${JSON.stringify(value, null, 2).replaceAll(SINGLE_ITEM_ARRAY, "[$<item>]")}\n`;
}

/**
 * 写基线（键排序、末尾换行、先写临时文件再 rename）。
 * 写入前先校验：内存里也不允许产生「正数没有 items/reason」这种读不回来的文件。
 * @param repoRoot - 仓根
 * @param relativePath - 基线相对路径
 * @param baseline - 待写基线
 */
function canonicalGates(gates: Readonly<Record<string, BaselineEntry>>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const sorted = Object.entries(gates).toSorted(([left], [right]) => compareText(left, right));
  for (const [gateId, entry] of sorted) {
    const items = entry.items === undefined ? undefined : [...entry.items].toSorted(compareText);
    setOwn(out, gateId, {
      count: entry.count,
      ...(entry.reason === undefined ? {} : { reason: entry.reason }),
      ...(items === undefined ? {} : { items }),
    });
  }
  return out;
}

function canonicalUnchecked(
  unchecked: Readonly<Record<string, string>> | undefined,
): Record<string, string> {
  const out: Record<string, string> = {};
  const sorted = Object.entries(unchecked ?? {}).toSorted(([left], [right]) =>
    compareText(left, right),
  );
  for (const [file, digest] of sorted) {
    setOwn(out, file, digest);
  }
  return out;
}

export async function saveBaseline(
  repoRoot: string,
  relativePath: string,
  baseline: BaselineFile,
): Promise<void> {
  const problem = baselineProblemOf(baseline);
  if (problem !== null) {
    throw new Error(`拒绝写入无效基线（${relativePath}）：${problem}`);
  }
  const gates = canonicalGates(baseline.gates);
  const unchecked = canonicalUnchecked(baseline.unchecked);
  await writeRepoFile(
    repoRoot,
    relativePath,
    serializeBaseline({
      version: 1,
      gates,
      ...(Object.keys(unchecked).length === 0 ? {} : { unchecked }),
    }),
  );
}

/** 不参与单向基线的门：lint 的存量必须先清零，基线不能替它兜底。 */
export const NO_BASELINE_GATES: ReadonlySet<string> = new Set(["lint"]);

/** 读某门的基线计数；缺省为 0（零容忍），不设基线的门恒为 0。 */
export function baselineCount(baseline: BaselineFile, gateId: string): number {
  if (NO_BASELINE_GATES.has(gateId) || !Object.hasOwn(baseline.gates, gateId)) {
    return 0;
  }
  const entry = baseline.gates[gateId];
  /* v8 ignore next -- hasOwn 为真时对象字面量/JSON 解析出的条目不会是 undefined */
  return entry === undefined ? 0 : entry.count;
}

/** 读某门基线的条目 id；缺省为空表，不设基线的门恒为空。 */
export function baselineItems(baseline: BaselineFile, gateId: string): readonly string[] {
  if (NO_BASELINE_GATES.has(gateId) || !Object.hasOwn(baseline.gates, gateId)) {
    return [];
  }
  const entry = baseline.gates[gateId];
  /* v8 ignore next -- 同上 */
  return entry === undefined ? [] : (entry.items ?? []);
}

/** 条目 id 的多重集：同一 id 出现两次要按两次比较，不能把重复项折成一项。 */
function itemCounts(items: readonly string[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const item of items) {
    counts.set(item, (counts.get(item) ?? 0) + 1);
  }
  return counts;
}

/** 当前条目里比基线多出来的 id（按码位序）；空表表示没有新增条目。 */
export function baselineNewItems(
  baseline: BaselineFile,
  gateId: string,
  current: readonly string[],
): string[] {
  const base = itemCounts(baselineItems(baseline, gateId));
  const extra: string[] = [];
  for (const [item, count] of itemCounts(current)) {
    if (count > (base.get(item) ?? 0)) {
      extra.push(item);
    }
  }
  return extra.toSorted(compareText);
}

/** 把命中转成稳定的基线条目（计数 + 排序后的条目 id）。 */
export function entryFromIssues(issues: readonly GateIssue[]): BaselineEntry {
  const items = issues.map((issue) => issue.id).toSorted(compareText);
  return { count: items.length, items };
}

/** 把单门结果转成基线条目：保留条目 id；counts 只是报告字段，不进基线。 */
export function entryFromResult(result: GateResult): BaselineEntry {
  return entryFromIssues(result.issues);
}

/**
 * 读数没变（或只修掉了旧条目）时保留人工写下的 reason。
 * 正数条目如果没有可沿用的 reason，抛错：调用方（planGate）必须在此之前拒绝，
 * 而不是写一条无理由的豁免。
 */
function preservedReason(previous: BaselineEntry | undefined, next: BaselineEntry): BaselineEntry {
  if (next.count === 0) {
    return { count: 0, ...(next.items === undefined ? {} : { items: next.items }) };
  }
  const reason = next.reason ?? previous?.reason;
  /* v8 ignore next -- planGate 已拒绝「正数且没有可沿用 reason」的条目 */
  if (reason === undefined) {
    throw new Error("正数基线缺少 reason：planGate 应在调用前拒绝");
  }
  return {
    count: next.count,
    /* v8 ignore next -- currentEntryProblem 已保证正数条目带 items */
    ...(next.items === undefined ? {} : { items: next.items }),
    reason,
  };
}

/** 单门 --update 的计划：成功时只带可写条目，失败时只带拒绝原因，二者不并存。 */
export type UpdatePlan =
  | { readonly ok: true; readonly entries: Readonly<Record<string, BaselineEntry>> }
  | { readonly ok: false; readonly refusals: readonly string[] };

/** 形参是「命中清单或现成条目」的并集：用类型守卫分开，避免断言。 */
function isIssueList(value: readonly GateIssue[] | BaselineEntry): value is readonly GateIssue[] {
  return Array.isArray(value);
}

/** 一条当前条目的自检；返回 null 表示可参与比较。 */
function currentEntryProblem(entry: BaselineEntry): string | null {
  if (!isCount(entry.count)) {
    return "count 必须是非负安全整数";
  }
  if (entry.items !== undefined) {
    if (entry.items.some((item) => typeof item !== "string" || item.length === 0)) {
      return "items 含空条目 id";
    }
    if (entry.items.length !== entry.count) {
      return `items 长度 ${String(entry.items.length)} 与 count ${String(entry.count)} 不一致`;
    }
  } else if (entry.count > 0) {
    return "非零读数缺少 items";
  }
  if (
    entry.reason !== undefined &&
    (typeof entry.reason !== "string" || entry.reason.trim().length === 0)
  ) {
    return "reason 为空字符串";
  }
  return null;
}

/** 拒绝新增条目的说明：把新 id 点出来，避免只报一个总数。 */
function newItemRefusal(gateId: string, extra: readonly string[], baseCount: number): string {
  const shown = extra.slice(0, 5).join("、");
  const tail = extra.length > 5 ? ` 等 ${String(extra.length)} 条` : "";
  return `${gateId}: 新增条目 ${shown}${tail}（基线 ${String(baseCount)} 条；只允许既有条目，新增必须人工改基线并写 reason）`;
}

/** 单门计划：要么给可写条目，要么给拒绝原因。 */
type GatePlan =
  | { readonly ok: true; readonly entry: BaselineEntry }
  | { readonly ok: false; readonly refusal: string };

/** 规划一门的更新；所有拒绝都带门前缀，调用方只做汇总。 */
function planGate(
  baseline: BaselineFile,
  gateId: string,
  value: readonly GateIssue[] | BaselineEntry,
): GatePlan {
  if (NO_BASELINE_GATES.has(gateId)) {
    return { ok: false, refusal: `${gateId}: 本门不设基线，不能写入单向基线` };
  }
  const next: BaselineEntry = isIssueList(value) ? entryFromIssues(value) : value;
  const entryProblem = currentEntryProblem(next);
  if (entryProblem !== null) {
    return { ok: false, refusal: `${gateId}: ${entryProblem}，拒绝写入` };
  }
  const previous = Object.hasOwn(baseline.gates, gateId) ? baseline.gates[gateId] : undefined;
  const baseCount = previous?.count ?? 0;
  if (next.count > baseCount) {
    return {
      ok: false,
      refusal: `${gateId}: 当前 ${String(next.count)} 高于基线 ${String(baseCount)}，拒绝上调（请人工改基线并写 reason）`,
    };
  }
  if (next.count > 0) {
    /* v8 ignore next -- currentEntryProblem 已保证正数条目带 items */
    const extra = baselineNewItems(baseline, gateId, next.items ?? []);
    if (extra.length > 0) {
      return { ok: false, refusal: newItemRefusal(gateId, extra, baseCount) };
    }
  }
  return { ok: true, entry: preservedReason(previous, next) };
}

/**
 * 由当前读数生成新基线；任何一门不满足「不高于基线 + 不换入新条目 + 正数有 reason」
 * 时整次更新失败，返回的 entries 不可用于写回。
 * @param baseline - 旧基线（必须是有效基线）
 * @param current - 门编号到当前命中/条目的映射
 * @returns 判别联合：成功带条目，失败带拒绝原因
 */
export function planUpdate(
  baseline: BaselineFile,
  current: Readonly<Record<string, readonly GateIssue[] | BaselineEntry>>,
): UpdatePlan {
  const baselineProblem = baselineProblemOf(baseline);
  if (baselineProblem !== null) {
    return { ok: false, refusals: [`基线无效：${baselineProblem}`] };
  }
  const entries: Record<string, BaselineEntry> = {};
  const refusals: string[] = [];
  for (const [gateId, value] of Object.entries(current)) {
    const plan = planGate(baseline, gateId, value);
    if (plan.ok) {
      setOwn(entries, gateId, plan.entry);
    } else {
      refusals.push(plan.refusal);
    }
  }
  return refusals.length === 0 ? { ok: true, entries } : { ok: false, refusals };
}

/** 创建锁文件并写入 pid/时间；创建成功但写失败时负责清掉半成品锁。 */
async function createBaselineLock(absolute: string): Promise<FileHandle> {
  const handle = await open(absolute, "wx");
  try {
    await handle.writeFile(`${String(process.pid)}\n${String(Date.now())}\n`);
    return handle;
  } catch (error) {
    await handle.close().catch(
      /* v8 ignore next -- close 成功时回调不执行；失败也没有第二条上报路径 */
      () => null,
    );
    await rm(absolute, { force: true }).catch(
      /* v8 ignore next -- 清锁失败时只能保留原始错误 */
      () => null,
    );
    throw error;
  }
}

/** 抢锁失败与「锁内动作失败」要分开报：前者是并发/残留锁，后者才是写盘。 */
export class BaselineLockError extends Error {
  public constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "BaselineLockError";
  }
}

/** 抢锁：EEXIST 时看陈旧与超时，否则退避后递归重试；不靠 while/continue 隐藏控制流。 */
async function acquireBaselineLock(absolute: string, deadline: number): Promise<FileHandle> {
  try {
    return await createBaselineLock(absolute);
  } catch (error) {
    if (errnoOf(error) !== "EEXIST") {
      throw error;
    }
    const info = await stat(absolute).catch(
      /* v8 ignore next -- 锁在 open 与 stat 之间被删掉的竞态，按未过期重试 */
      () => null,
    );
    if (info !== null && Date.now() - info.mtimeMs > LOCK_STALE_MS) {
      await rm(absolute, { force: true });
      return acquireBaselineLock(absolute, deadline);
    }
    if (Date.now() >= deadline) {
      throw new BaselineLockError(
        `无法获取基线锁 ${absolute}（已等待 ${String(LOCK_TIMEOUT_MS)}ms）；若确认没有其他进程，请删除该锁文件`,
        { cause: error },
      );
    }
    await delay(LOCK_RETRY_MS);
    return acquireBaselineLock(absolute, deadline);
  }
}

/**
 * 在基线文件上持有跨进程锁执行一次读-算-写。
 *
 * 锁只覆盖同一台机器上的写者；它不替代 git 合并，但能挡住「两个进程都读到 10，
 * 先写 6、后写 8」这种把已收紧基线重新抬高的竞态。锁文件超过 10 分钟视为崩溃残留。
 * @param repoRoot - 仓根
 * @param relativePath - 基线相对路径
 * @param action - 锁内动作
 * @returns action 的返回值
 */
export async function withBaselineLock<Result>(
  repoRoot: string,
  relativePath: string,
  action: () => Promise<Result>,
): Promise<Result> {
  const absolute = `${resolveRepoPath(repoRoot, relativePath)}.lock`;
  await mkdir(path.dirname(absolute), { recursive: true });
  const handle = await acquireBaselineLock(absolute, Date.now() + LOCK_TIMEOUT_MS);
  try {
    return await action();
  } finally {
    try {
      await handle.close();
    } finally {
      await rm(absolute, { force: true });
    }
  }
}
