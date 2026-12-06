// lib/gates/format.ts —— 格式门。
//
// 与类型检查同形：认领面、命令与探针由仓入口声明。退出码的三种含义不在这里分支——
// 非 0 且回执抽得出诊断判「需格式化」，非 0 却抽不出诊断（格式化工具常用 2 表达语法错误）
// 由统一调度面判「无证据」并把回执尾部带进事实，不会被误读成「只是排版差异」。

import { runCheckGate } from "./checks.ts";

import type { GateContext, GateResult } from "./types.ts";

const TITLE = "格式：本仓声明的每个格式化检查器都要判绿";

const EMPTY_REASON = "本仓没有声明任何格式化检查器（仓入口的 formatChecks 为空）";

/**
 * 运行 格式。
 * @param ctx - 门禁上下文
 * @returns 结果
 */
export async function runFormat(ctx: GateContext): Promise<GateResult> {
  return runCheckGate(ctx, {
    id: "format",
    title: TITLE,
    specs: ctx.config.formatChecks,
    emptyReason: EMPTY_REASON,
  });
}
