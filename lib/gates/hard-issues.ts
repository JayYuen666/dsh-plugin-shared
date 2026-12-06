// lib/gates/hard-issues.ts —— 结构性错误的唯一前缀表。
//
// 这些 id 表达的是「没跑起来 / 产物缺失 / 证据缺失 / 读不完整」，不是「查过且有一条违规」。
// 它们不能被基线保护，也不能被折成普通失败；调用方（runner、checks）必须共用这一份判据。

import type { GateIssue } from "./types.ts";

/** 结构性错误前缀：命中任一即表示本次结论不完整，不能按普通命中计数。 */
const HARD_PREFIXES = [
  "missing",
  "entry-missing",
  "shape",
  "bad-json",
  "bad-evidence",
  "no-evidence",
  "changed",
  "not-ok",
  "incomplete",
  "spawn",
  "no-test-script",
  "no-lockfile",
  "drift",
  "exit",
  "failed",
  "colors:read",
  "colors:scan",
  "backgrounds:read",
  "backgrounds:scan",
] as const;

/**
 * 一条 issue 是否是结构性错误。
 * @param issue - 门禁 issue
 * @returns 是否命中硬前缀
 */
export function isStructuralIssue(issue: GateIssue): boolean {
  return HARD_PREFIXES.some((prefix) => issue.id.startsWith(prefix));
}
