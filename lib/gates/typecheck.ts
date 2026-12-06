// lib/gates/typecheck.ts —— 类型检查门。
//
// 引擎不认识语言：tsc、mypy、其它检查器都由仓入口按 CheckSpec 声明，这里只负责把
// 「谁在检查类型」这一组声明交给通用调度面，并且在没有声明时判「不适用」而不是「通过」。

import { runCheckGate } from "./checks.ts";

import type { GateContext, GateResult } from "./types.ts";

const TITLE = "类型检查：本仓声明的每个类型检查器都要真跑并判绿";

const EMPTY_REASON = "本仓没有声明任何类型检查器（仓入口的 typecheckChecks 为空）";

/**
 * 运行 类型检查。
 * @param ctx - 门禁上下文
 * @returns 结果
 */
export async function runTypecheck(ctx: GateContext): Promise<GateResult> {
  return runCheckGate(ctx, {
    id: "typecheck",
    title: TITLE,
    specs: ctx.config.typecheckChecks,
    emptyReason: EMPTY_REASON,
  });
}
