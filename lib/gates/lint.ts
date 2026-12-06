// lib/gates/lint.ts —— 代码规范门。
//
// 与类型检查同形：认领面、命令与探针全部由仓入口声明，引擎只保证「候选文件数为 0 不算通过」。
// 本门是阻塞的且不设基线——存量违规必须先清零，单向基线不替它兜底。
//
// 它还管「覆盖面」：每个被跟踪文件要么被三门里某个检查器认领，要么落在 unchecked 白名单里。
// 白名单里的文件没有外部检查器，靠摘要锁（unchecked.ts）兜住——改一个字节就红。

import { runCheckGate, unclaimedIssues } from "./checks.ts";

import { scanUnchecked } from "./unchecked.ts";

import type { CheckSpec, GateContext, GateId, GateIssue, GateResult } from "./types.ts";

const TITLE = "代码规范：本仓声明的每个 lint 检查器都要真跑并判绿，且没有文件落在覆盖之外";

const EMPTY_REASON = "本仓没有声明任何 lint 检查器（仓入口的 lintChecks 为空）";

/**
 * 三门的检查器总表：认领面取并集，用来判定「有没有文件落在覆盖之外」。
 * @param ctx - 门禁上下文
 * @returns 全部检查器
 */
function allSpecs(ctx: GateContext): readonly CheckSpec[] {
  const ran = ctx.config.ranGates;
  const include = (id: GateId): boolean => ran === null || ran.includes(id);
  const specs: CheckSpec[] = [];
  if (include("typecheck")) {
    specs.push(...ctx.config.typecheckChecks);
  }
  if (include("lint")) {
    specs.push(...ctx.config.lintChecks);
  }
  if (include("format")) {
    specs.push(...ctx.config.formatChecks);
  }
  return specs;
}

/**
 * 覆盖面问题：漏网文件 + 白名单自检 + 摘要锁。
 * 失效豁免不在这里判：本门排在门序第 2 位，那时其它会读标记的门还没跑、记账本还是空的；
 * 它由 runner 在全部门跑完之后补进本门的结果（见 runner 的 appendStaleWaivers）。
 * @param ctx - 门禁上下文
 * @returns 问题的并集
 */
async function coverageIssues(ctx: GateContext): Promise<GateIssue[]> {
  const unlock = await scanUnchecked(ctx);
  const ran = ctx.config.ranGates;
  const coverageGates: readonly GateId[] = ["typecheck", "lint", "format"];
  const full = ran === null || coverageGates.every((id) => ran.includes(id));
  // 只跑单门时其它门的声明不能拿来充当覆盖证据；此时不判「漏网」，只保留白名单摘要锁。
  const unclaimed = full ? unclaimedIssues(ctx, allSpecs(ctx)) : [];
  return [...unclaimed, ...unlock.issues];
}

/**
 * 运行 代码规范。
 * @param ctx - 门禁上下文
 * @returns 结果
 */
export async function runLint(ctx: GateContext): Promise<GateResult> {
  return runCheckGate(ctx, {
    id: "lint",
    title: TITLE,
    specs: ctx.config.lintChecks,
    emptyReason: EMPTY_REASON,
    extra: await coverageIssues(ctx),
  });
}
