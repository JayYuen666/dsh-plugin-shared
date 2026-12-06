// lib/gates/parse-failure.ts —— 解析失败的统一记账。
//
// 解析失败不是「没有发现」，而是「没取得证据」：id 前缀必须命中 hard-issues.ts 的 HARD_PREFIXES，
// 让 normalizeResult 把整门折成 no-evidence（退出码 2）。这个前缀散在各门里手写，改一处
// 漏一处就会把「分析不完整」伪装成「检查通过」，所以只保留这一份。

import type { GateIssue } from "./types.ts";

/** 结构性前缀：与 hard-issues.ts 的 `no-evidence` 前缀同源。 */
const PARSE_FAILURE_PREFIX = "no-evidence:parse:";

/** 把解析器附带的源码片段压成一行，报告里不铺多行。 */
function oneLine(error: string): string {
  return error.replaceAll(/\s+/gu, " ").trim();
}

/**
 * 一个文件的解析失败 issue：结构性错误，不受基线保护。
 * @param file - 仓内相对路径
 * @param error - 解析器给出的原因
 * @returns 门禁 issue
 */
export function parseFailureIssue(file: string, error: string): GateIssue {
  return {
    id: `${PARSE_FAILURE_PREFIX}${file}`,
    file,
    message: `解析失败，本次检查不完整：${oneLine(error)}`,
  };
}

/**
 * 解析失败的照会文案（notes 用）。
 * @param count - 解析失败的文件数
 * @returns 一句中文照会
 */
export function parseFailureNote(count: number): string {
  return `${String(count)} 个文件解析失败，本次检查的结论不完整`;
}

/**
 * 门禁是否必须报 no-evidence：只要有一个候选文件读不出或解析失败，结论就不完整。
 * 以前「有 issue 时把 skipped 吞掉」会让部分读失败被已经命中的条目掩盖，等于说
 * 「虽然少读了一份，但反正已经红了」——那仍然不是完整证据，必须单独降级。
 * @param skipped - 读不出或跳过的文件数
 * @param _issueCount - 当前已收集的 issue 数（保留参数以保持调用面稳定；不再参与判据）
 * @param unparsed - 解析失败的文件数
 * @returns 是否降级为 no-evidence
 */
export function isIncomplete(skipped: number, _issueCount: number, unparsed: number): boolean {
  return skipped > 0 || unparsed > 0;
}
