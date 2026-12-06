// lib/gates/assembly-smoke.ts —— 装配冒烟证据。
//
// 路由挂载 / services 注入 / 模型登记这类装配改动，静态检查证不了「起得来」。
// 判据：装配文件的内容哈希必须与 `.gates/assembly.json` 里记录的一次真实启动一致。
// 记录由 `gates record` 写入（人跑完首发/启动回路后执行），引擎只核对、不代跑。
//
// 哈希覆盖**完整**的配置清单：未配置、路径非法、清单缺失、读取失败、两次读取不一致
// 各自成一种结果，不再把「少了文件」折成「没有装配文件」的静默跳过。

import { createHash } from "node:crypto";

import { isRecord } from "../record.ts";

import { assemblyPathProblem } from "./config.ts";

import type { GateContext, GateFacts, GateId, GateIssue, GateResult } from "./types.ts";

const ID: GateId = "assembly-smoke";
const TITLE = "装配冒烟";
const EVIDENCE_VERSION = 1;
const NO_EVIDENCE = "no-evidence";
/** 哈希载荷的版本：编码或清单语义变化时递增，旧证据自然判成不一致。 */
export const ASSEMBLY_HASH_VERSION = 1;

/** 一条参与哈希的装配文件。 */
export interface AssemblyEntry {
  readonly file: string;
  readonly sha256: string;
}

/** 一条读取失败；只记错误码，不把绝对路径与底层正文带进报告。 */
export interface AssemblyReadError {
  readonly file: string;
  readonly code: string;
}

/** 一条配置路径的形状问题。 */
export interface AssemblyInvalidPath {
  readonly file: string;
  readonly reason: string;
}

/**
 * 一次装配快照。
 *
 * `hash` 只在「配置非空 ∧ 路径都合法 ∧ 文件都在清单里 ∧ 都读得出来 ∧ 两次读取一致」时非空；
 * 其余情形由 `invalid` / `missing` / `readErrors` / `unstable` 说明原因，调用方据此给诊断。
 */
export interface AssemblySnapshot {
  /** 去重并按码位排序后的配置清单（顺序不表达语义）。 */
  readonly configured: readonly string[];
  readonly hash: string | null;
  readonly entries: readonly AssemblyEntry[];
  readonly invalid: readonly AssemblyInvalidPath[];
  readonly missing: readonly string[];
  readonly readErrors: readonly AssemblyReadError[];
  readonly unstable: readonly string[];
}

/** 从任意异常里取稳定的错误码；只认字符串 code，其余记 UNKNOWN。 */
function errorCode(error: unknown): string {
  if (isRecord(error)) {
    const { code } = error;
    if (typeof code === "string" && code.length > 0) {
      return code;
    }
  }
  return "UNKNOWN";
}

/** 内容摘要。 */
function sha256(content: string): string {
  return createHash("sha256").update(content, "utf8").digest("hex");
}

/** 一次读取的分类结果。 */
type PartResult =
  | { readonly kind: "content"; readonly file: string; readonly content: string }
  | { readonly kind: "invalid"; readonly file: string; readonly reason: string }
  | { readonly kind: "missing"; readonly file: string }
  | { readonly kind: "error"; readonly file: string; readonly code: string };

/** 读一遍清单；路径形状、清单缺失、读取失败各自归类，不互相吞并。 */
async function readParts(
  ctx: Pick<GateContext, "files" | "read">,
  files: readonly string[],
): Promise<{
  readonly entries: AssemblyEntry[];
  readonly contents: readonly string[];
  readonly invalid: readonly AssemblyInvalidPath[];
  readonly missing: readonly string[];
  readonly readErrors: readonly AssemblyReadError[];
}> {
  const results = await Promise.all(
    files.map(async (file): Promise<PartResult> => {
      const problem = assemblyPathProblem(file);
      if (problem !== null) {
        return { kind: "invalid", file, reason: problem };
      }
      if (!ctx.files.includes(file)) {
        return { kind: "missing", file };
      }
      try {
        return { kind: "content", file, content: await ctx.read(file) };
      } catch (error) {
        return { kind: "error", file, code: errorCode(error) };
      }
    }),
  );
  const entries: AssemblyEntry[] = [];
  const contents: string[] = [];
  const invalid: AssemblyInvalidPath[] = [];
  const missing: string[] = [];
  const readErrors: AssemblyReadError[] = [];
  for (const result of results) {
    if (result.kind === "content") {
      entries.push({ file: result.file, sha256: sha256(result.content) });
      contents.push(result.content);
    } else if (result.kind === "invalid") {
      invalid.push({ file: result.file, reason: result.reason });
    } else if (result.kind === "missing") {
      missing.push(result.file);
    } else {
      readErrors.push({ file: result.file, code: result.code });
    }
  }
  return { entries, contents, invalid, missing, readErrors };
}

/** 一遍读取的结果。 */
type Parts = Awaited<ReturnType<typeof readParts>>;

/** 一遍读取里只要有任何一项不成立，就返回「没有哈希」的快照；全成立返回 null。 */
function snapshotFailure(configured: readonly string[], parts: Parts): AssemblySnapshot | null {
  if (parts.invalid.length === 0 && parts.missing.length === 0 && parts.readErrors.length === 0) {
    return null;
  }
  return {
    configured,
    hash: null,
    entries: [],
    invalid: parts.invalid,
    missing: parts.missing,
    readErrors: parts.readErrors,
    unstable: [],
  };
}

/** 对完整清单做无歧义编码：JSON 的 [路径, 内容 sha256] 数组，顺序已按码位排好。 */
function hashOf(entries: readonly AssemblyEntry[]): string {
  const payload = JSON.stringify({
    version: ASSEMBLY_HASH_VERSION,
    files: entries.map((entry) => [entry.file, entry.sha256]),
  });
  return createHash("sha256").update(payload, "utf8").digest("hex");
}

/**
 * 取一次装配快照。
 *
 * 读两遍：第一遍定清单，第二遍比内容；两遍之间任何字节变化都记 `unstable` 而不是取其中一份。
 * 这样并发构建或工作区被别的任务改写时，得到的是「没有一致快照」，不是混合哈希。
 * @param ctx - 门禁上下文（配置、文件清单、读取）
 * @returns 结构化快照
 */
export async function assemblySnapshot(
  ctx: Pick<GateContext, "config" | "files" | "read">,
): Promise<AssemblySnapshot> {
  const configured = [...new Set(ctx.config.assemblyFiles)].toSorted();
  if (configured.length === 0) {
    return {
      configured,
      hash: null,
      entries: [],
      invalid: [],
      missing: [],
      readErrors: [],
      unstable: [],
    };
  }
  const first = await readParts(ctx, configured);
  const firstFailure = snapshotFailure(configured, first);
  if (firstFailure !== null) {
    return firstFailure;
  }
  const second = await readParts(ctx, configured);
  const secondFailure = snapshotFailure(configured, second);
  if (secondFailure !== null) {
    return secondFailure;
  }
  const unstable = configured.filter(
    (_file, index) => first.contents[index] !== second.contents[index],
  );
  if (unstable.length > 0) {
    return {
      configured,
      hash: null,
      entries: [],
      invalid: [],
      missing: [],
      readErrors: [],
      unstable,
    };
  }
  return {
    configured,
    hash: hashOf(first.entries),
    entries: first.entries,
    invalid: [],
    missing: [],
    readErrors: [],
    unstable: [],
  };
}

/**
 * 装配文件集合的内容哈希（CLI record 复用）。
 *
 * 只有完整清单才给哈希：任何一项缺失或读不出来都返回 null。要拿到「哪一项、为什么」，
 * 用 {@link assemblySnapshot}。
 * @param ctx - 门禁上下文（配置、文件清单、读取）
 * @returns 哈希或 null
 */
export async function assemblyHash(
  ctx: Pick<GateContext, "config" | "files" | "read">,
): Promise<string | null> {
  const snapshot = await assemblySnapshot(ctx);
  return snapshot.hash;
}

/** 快照问题的逐行描述（CLI record 与 live 取证共用）。 */
export function assemblyProblemLines(snapshot: AssemblySnapshot): readonly string[] {
  const lines: string[] = [];
  for (const item of snapshot.invalid) {
    lines.push(`- ${item.file}：路径无效（${item.reason}）`);
  }
  for (const file of snapshot.missing) {
    lines.push(`- ${file}：不在仓库清单里（未跟踪、被忽略，或路径大小写/写法不符）`);
  }
  for (const item of snapshot.readErrors) {
    lines.push(`- ${item.file}：读取失败（${item.code}）`);
  }
  for (const file of snapshot.unstable) {
    lines.push(`- ${file}：两次读取内容不一致（文件在读取期间被修改）`);
  }
  return lines;
}

/** 快照问题转成门禁发现。 */
function assemblyProblems(snapshot: AssemblySnapshot): GateIssue[] {
  const issues: GateIssue[] = [];
  for (const item of snapshot.invalid) {
    issues.push({
      id: `assembly-invalid:${item.file}`,
      file: item.file,
      message: `装配文件路径无效：${item.reason}`,
    });
  }
  for (const file of snapshot.missing) {
    issues.push({
      id: `assembly-missing:${file}`,
      file,
      message: "装配文件不在仓库清单里（未跟踪、被忽略，或路径大小写/写法不符）",
    });
  }
  for (const item of snapshot.readErrors) {
    issues.push({
      id: `assembly-unreadable:${item.file}`,
      file: item.file,
      message: `装配文件读取失败（${item.code}）`,
    });
  }
  for (const file of snapshot.unstable) {
    issues.push({
      id: `assembly-unstable:${file}`,
      file,
      message: "装配文件在两次读取之间发生变化，未能取得一致快照；请重试",
    });
  }
  return issues;
}

/** 快照问题写进 facts，--json 下可直接读。 */
function snapshotFacts(snapshot: AssemblySnapshot): GateFacts {
  return {
    assemblyFiles: snapshot.configured,
    ...(snapshot.invalid.length === 0
      ? {}
      : { invalid: snapshot.invalid.map((item) => `${item.file}: ${item.reason}`) }),
    ...(snapshot.missing.length === 0 ? {} : { missing: snapshot.missing }),
    ...(snapshot.readErrors.length === 0
      ? {}
      : { readErrors: snapshot.readErrors.map((item) => `${item.file}: ${item.code}`) }),
    ...(snapshot.unstable.length === 0 ? {} : { unstable: snapshot.unstable }),
  };
}

/** ISO 8601 时间；record 写的是 `toISOString()`，这里不接受「能被 Date.parse 猜出来」的随意字符串。 */
const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/u;

/** 非空（trim 后）字符串。 */
function isText(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

/** 可解析且形状是 ISO 8601 的时间串。 */
function isIsoTime(value: unknown): value is string {
  return isText(value) && ISO_TIME.test(value) && Number.isFinite(Date.parse(value));
}

/** http(s) 绝对地址。 */
function isHttpUrl(value: unknown): boolean {
  if (!isText(value)) {
    return false;
  }
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

/** 正安全整数（挡掉小数、NaN、Infinity 与超出安全范围的数）。 */
function isSafePid(value: unknown): boolean {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

/** 1–65535 的整数端口。 */
function isPort(value: unknown): boolean {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 65_535;
}

/** 一条证据字段的形状要求。 */
interface EvidenceField {
  readonly name: string;
  readonly valid: (value: unknown) => boolean;
  readonly expected: string;
}

/** 证据字段表：顺序即报告顺序。 */
const EVIDENCE_FIELDS: readonly EvidenceField[] = [
  { name: "startedAt", valid: isIsoTime, expected: "可解析的 ISO 8601 时间" },
  { name: "endedAt", valid: isIsoTime, expected: "可解析的 ISO 8601 时间" },
  { name: "command", valid: isText, expected: "非空命令" },
  { name: "url", valid: isHttpUrl, expected: "http(s) 地址" },
  { name: "nonce", valid: isText, expected: "非空 nonce" },
  { name: "pid", valid: isSafePid, expected: "正安全整数" },
  { name: "port", valid: isPort, expected: "1–65535 的整数" },
  { name: "httpStatus", valid: (value) => value === 200, expected: "200" },
  { name: "jsonOk", valid: (value) => value === true, expected: "true" },
  { name: "childAlive", valid: (value) => value === true, expected: "true" },
];

/** 证据字段的形状问题；时间顺序单独判，避免与「字段本身不合法」重复报两条。 */
function evidenceIssues(parsed: Record<string, unknown>, file: string): GateIssue[] {
  const issues: GateIssue[] = [];
  for (const field of EVIDENCE_FIELDS) {
    if (!field.valid(parsed[field.name])) {
      issues.push({
        id: `incomplete:${field.name}`,
        file,
        message: `启动证据的 ${field.name} 无效：需要${field.expected}`,
      });
    }
  }
  const { startedAt, endedAt } = parsed;
  if (isIsoTime(startedAt) && isIsoTime(endedAt) && Date.parse(endedAt) < Date.parse(startedAt)) {
    issues.push({
      id: "incomplete:endedAt",
      file,
      message: "启动证据的 endedAt 早于 startedAt",
    });
  }
  return issues;
}

/** 证据读取的两种结果：拿到正文，或给出可报告的原因。 */
type EvidenceLoad =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "unavailable"; readonly id: string; readonly message: string };

/** 读证据文件；只区分 ENOENT 与其他 I/O 失败，不把底层正文带进报告。 */
async function loadEvidence(ctx: GateContext): Promise<EvidenceLoad> {
  const { evidencePath } = ctx.config;
  try {
    return { kind: "text", text: await ctx.read(evidencePath) };
  } catch (error) {
    const code = errorCode(error);
    return code === "ENOENT"
      ? {
          kind: "unavailable",
          id: NO_EVIDENCE,
          message: "装配改动缺少启动证据记录（先跑 gates record --live）",
        }
      : {
          kind: "unavailable",
          id: "evidence-unreadable",
          message: `启动证据记录读取失败（${code}）`,
        };
  }
}

/** 证据不可用时统一的结果形状。 */
function unavailableResult(
  evidencePath: string,
  hash: string,
  snapshot: AssemblySnapshot,
  id: string,
  message: string,
): GateResult {
  return {
    id: ID,
    title: TITLE,
    blocking: true,
    status: NO_EVIDENCE,
    issues: [{ id, file: evidencePath, message }],
    notes: [`当前装配哈希 ${hash}`],
    facts: { hash, assemblyFiles: snapshot.configured },
  };
}

/** 校验一份已解析的证据，产出发现与 facts；状态由调用方按 issues 是否为空决定。 */
function evidenceResult(
  parsed: Record<string, unknown>,
  hash: string,
  evidencePath: string,
  assemblyFiles: readonly string[],
): { readonly issues: GateIssue[]; readonly facts: GateFacts } {
  const issues: GateIssue[] = [];
  if (parsed["hash"] !== hash) {
    issues.push({
      id: "changed",
      file: evidencePath,
      message: "装配文件变了，需重新记录一次真实启动",
    });
  }
  if (parsed["ok"] !== true) {
    issues.push({
      id: "not-ok",
      file: evidencePath,
      message: "启动证据不是通过态（ok: true）",
    });
  }
  issues.push(...evidenceIssues(parsed, evidencePath));
  const facts: GateFacts = {
    hash,
    evidenceHash: typeof parsed["hash"] === "string" ? parsed["hash"] : "missing",
    evidenceHttpStatus: typeof parsed["httpStatus"] === "number" ? parsed["httpStatus"] : "missing",
    evidencePid: typeof parsed["pid"] === "number" ? parsed["pid"] : "missing",
    evidencePort: typeof parsed["port"] === "number" ? parsed["port"] : "missing",
    assemblyFiles,
  };
  return { issues, facts };
}

/**
 * 运行 装配冒烟。
 * @param ctx - 门禁上下文
 * @returns 结果
 */
export async function runAssemblySmoke(ctx: GateContext): Promise<GateResult> {
  const snapshot = await assemblySnapshot(ctx);
  const { configured, hash } = snapshot;
  if (configured.length === 0) {
    return {
      id: ID,
      title: TITLE,
      blocking: true,
      status: "not-applicable",
      issues: [],
      notes: [],
      skipped: "未配置装配文件（assemblyFiles 为空）",
      facts: { assemblyFiles: [] },
    };
  }
  if (hash === null) {
    return {
      id: ID,
      title: TITLE,
      blocking: true,
      status: NO_EVIDENCE,
      issues: assemblyProblems(snapshot),
      notes: [],
      facts: snapshotFacts(snapshot),
    };
  }
  const { evidencePath } = ctx.config;
  const loaded = await loadEvidence(ctx);
  if (loaded.kind === "unavailable") {
    return unavailableResult(evidencePath, hash, snapshot, loaded.id, loaded.message);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(loaded.text);
  } catch {
    parsed = null;
  }
  if (!isRecord(parsed) || parsed["version"] !== EVIDENCE_VERSION) {
    return unavailableResult(
      evidencePath,
      hash,
      snapshot,
      "bad-evidence",
      "启动证据记录格式不对（version 必须为 1）",
    );
  }
  const { issues, facts } = evidenceResult(parsed, hash, evidencePath, configured);
  if (issues.length > 0) {
    return {
      id: ID,
      title: TITLE,
      blocking: true,
      status: NO_EVIDENCE,
      issues,
      notes: [`装配哈希 ${hash}`],
      facts,
    };
  }
  // 证据读取之后再看一眼装配文件：哈希阶段与证据阶段之间若被别的任务改写，结论已经过期。
  const recheck = await assemblySnapshot(ctx);
  if (recheck.hash !== hash) {
    const drift =
      recheck.hash === null
        ? assemblyProblems(recheck)
        : configured.map((file) => ({
            id: `assembly-unstable:${file}`,
            file,
            message: "装配文件在读取证据后发生变化，未能取得一致快照；请重试",
          }));
    return {
      id: ID,
      title: TITLE,
      blocking: true,
      status: NO_EVIDENCE,
      issues: drift,
      notes: [`校验前装配哈希 ${hash}`],
      facts: { ...facts, recheckHash: recheck.hash ?? "missing", ...snapshotFacts(recheck) },
    };
  }
  return {
    id: ID,
    title: TITLE,
    blocking: true,
    status: "pass",
    issues: [],
    notes: [`装配哈希 ${hash}`],
    facts,
  };
}
