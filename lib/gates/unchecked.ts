// lib/gates/unchecked.ts —— 未认领文件的白名单与摘要锁。
//
// 口径：一个被跟踪文件要么被某个检查器认领，要么落在 unchecked 白名单里；两条都不占就是红。
// 白名单不是「放过」：每个条目必须写清是谁在检查它（checkedBy）与为什么不在引擎覆盖范围（reason），
// 且它命中的文件按 sha256 记进 .gates/baseline.json 的 unchecked 表。字节一变即红——
// 放宽只能由人改基线并写 reason，不会随一次 --update 静默消失。

import { createHash } from "node:crypto";

import { matchesUnchecked } from "./checks.ts";
import { compareText } from "./text.ts";

import type { BaselineFile, GateContext, GateIssue } from "./types.ts";

/** 摘要长度：16 位十六进制（与锁文件门的口径一致，够区分、又不至于把基线撑大）。 */
const DIGEST_LENGTH = 16;

/** 读不到正文的固定 id 前缀：CLI 与扫描器共用，不再靠两处字面量对齐。 */
export const UNREADABLE_UNCHECKED_PREFIX = "no-evidence:unchecked:unreadable:";

/** 一段内容的摘要。 */
export function digestOf(content: string): string {
  return createHash("sha256").update(content).digest("hex").slice(0, DIGEST_LENGTH);
}

/** 一次白名单扫描的结果。 */
export interface UncheckedScan {
  /** 本次要报的问题：白名单缺项、条目失效、摘要缺失/变化/残留。 */
  readonly issues: readonly GateIssue[];
  /** 本次读到的全部摘要（文件 → 摘要），供 --init / --update 写入基线。 */
  readonly current: Readonly<Record<string, string>>;
}

/** 白名单命中的文件清单（去重、按字典序）。 */
function matchedFiles(ctx: Pick<GateContext, "config" | "files">): {
  readonly files: string[];
  readonly stale: string[];
} {
  const files = new Set<string>();
  const stale: string[] = [];
  for (const entry of ctx.config.unchecked) {
    const hits = ctx.files.filter((file) => matchesUnchecked(entry.pattern, file));
    if (hits.length === 0) {
      stale.push(entry.pattern);
    }
    for (const hit of hits) {
      files.add(hit);
    }
  }
  return { files: [...files].toSorted(compareText), stale };
}

/** 条目自检：who / why 空着的白名单等于静默放过，一律判红。 */
function entryIssues(ctx: Pick<GateContext, "config">): GateIssue[] {
  const issues: GateIssue[] = [];
  for (const [index, entry] of ctx.config.unchecked.entries()) {
    if (entry.checkedBy.trim().length < 4) {
      issues.push({
        id: `unchecked:blank-checked-by:${String(index)}`,
        file: entry.pattern,
        message: `白名单条目 ${entry.pattern} 没写明是什么在检查它`,
      });
    }
    if (entry.reason.trim().length < 4) {
      issues.push({
        id: `unchecked:blank-reason:${String(index)}`,
        file: entry.pattern,
        message: `白名单条目 ${entry.pattern} 没写明理由`,
      });
    }
  }
  return issues;
}

/** 以自有数据属性写入，避免 `__proto__` 这类键改写原型而不是成为普通键。 */
function setOwn(record: Record<string, string>, key: string, value: string): void {
  Object.defineProperty(record, key, {
    value,
    enumerable: true,
    configurable: true,
    writable: true,
  });
}

/** 一条记录的摘要；没有时为 undefined。 */
function recorded(baseline: BaselineFile, file: string): string | undefined {
  const table = baseline.unchecked;
  return table !== undefined && Object.hasOwn(table, file) ? table[file] : undefined;
}

/** 摘要表里的残留项：白名单已经不再命中它，或文件已不在仓里。 */
function staleDigests(
  baseline: BaselineFile,
  current: Readonly<Record<string, string>>,
): GateIssue[] {
  return Object.keys(baseline.unchecked ?? {})
    .filter((file) => !Object.hasOwn(current, file))
    .toSorted(compareText)
    .map((file) => ({
      id: `unchecked:digest-stale:${file}`,
      file,
      message: `${file} 在摘要表里，但已不再被白名单命中（或已不在仓里）：请 --update 清掉后重跑`,
    }));
}

/** 单个白名单文件的比对结果：摘要（读不到为 null）与要报的问题（无问题为 null）。 */
interface DigestScan {
  readonly digest: string | null;
  readonly issue: GateIssue | null;
}

/** 读一个白名单文件并比对摘要。 */
async function digestIssue(
  ctx: Pick<GateContext, "baseline" | "read">,
  file: string,
): Promise<DigestScan> {
  let content: string;
  try {
    content = await ctx.read(file);
  } catch {
    return {
      digest: null,
      issue: {
        id: `${UNREADABLE_UNCHECKED_PREFIX}${file}`,
        file,
        message: `${file} 在白名单里但读不到正文：摘要锁无法覆盖它`,
      },
    };
  }
  const digest = digestOf(content);
  const known = recorded(ctx.baseline, file);
  if (known === undefined) {
    return {
      digest,
      issue: {
        id: `unchecked:digest-missing:${file}`,
        file,
        message: `${file} 没有摘要记录：跑 --init（首次建立）或 --update（新增白名单条目）写入`,
      },
    };
  }
  if (known === digest) {
    return { digest, issue: null };
  }
  return {
    digest,
    issue: {
      id: `unchecked:digest-changed:${file}`,
      file,
      message: `${file} 的内容变了（基线 ${known} → 现在 ${digest}）：请人工改 .gates/baseline.json 并写 reason`,
    },
  };
}

/**
 * 扫一遍白名单面：条目自检、摘要比对、失效条目与残留摘要。
 * @param ctx - 门禁上下文（提供文件清单、白名单、配置与基线）
 * @returns 问题清单与本次读到的摘要表
 */
export async function scanUnchecked(
  ctx: Pick<GateContext, "config" | "files" | "read" | "baseline">,
): Promise<UncheckedScan> {
  const issues = entryIssues(ctx);
  if (ctx.config.unchecked.length === 0) {
    return { issues, current: {} };
  }
  const { files, stale } = matchedFiles(ctx);
  for (const pattern of stale) {
    issues.push({
      id: `unchecked:stale-entry:${pattern}`,
      file: pattern,
      message: `白名单条目 ${pattern} 一个文件都没命中：它已经失效，应删掉`,
    });
  }
  const current: Record<string, string> = {};
  for (const file of files) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- 逐文件读：并发读会把整仓内存占用抬到不可控，白名单只有几十个文件
    const scanned = await digestIssue(ctx, file);
    if (scanned.digest !== null) {
      setOwn(current, file, scanned.digest);
    }
    if (scanned.issue !== null) {
      issues.push(scanned.issue);
    }
  }
  issues.push(...staleDigests(ctx.baseline, current));
  return { issues, current };
}

/** 摘要表 --update 的计划。 */
export interface DigestPlan {
  readonly entries: Readonly<Record<string, string>>;
  readonly refusals: readonly string[];
}

/**
 * 摘要表的更新计划：新增条目与清理残留可以自动写回，内容变化一律拒绝。
 * 内容变化意味着「被白名单放过的那份文件被改过」，那是需要人看一眼的事，不是一条命令能抹掉的。
 * @param baseline - 旧基线
 * @param current - 本次读到的摘要表
 * @returns 计划（拒绝项不写回）
 */
export function planDigestUpdate(
  baseline: BaselineFile,
  current: Readonly<Record<string, string>>,
): DigestPlan {
  const entries: Record<string, string> = {};
  const refusals: string[] = [];
  for (const [file, digest] of Object.entries(current)) {
    const known = recorded(baseline, file);
    if (known === undefined || known === digest) {
      setOwn(entries, file, digest);
    } else {
      refusals.push(
        `unchecked: ${file} 的内容已变（基线 ${known} → 现在 ${digest}），拒绝自动更新（请人工改基线并写 reason）`,
      );
    }
  }
  return { entries, refusals };
}
