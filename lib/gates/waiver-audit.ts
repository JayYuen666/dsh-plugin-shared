// lib/gates/waiver-audit.ts —— 失效豁免判据：写了理由、却一次没被用上的 gates-allow 标记。
//
// 动机：清零存量时豁免是最省事的出口，而豁免一旦失效（命中被修掉、代码搬走、判据收紧），
// 标记会静静留在源码里，读代码的人以为那里有已知问题、其实早没有了；下一次真出现命中时，
// 那行标记会替它挡住门禁。单向基线只能防「计数上涨」，防不住这种「理由比事实活得久」。
//
// 判据是两份清单的差：① 注释里写了哪些标记（commentMarkerLines，字符串与行文里的不算）；
// ② 本次运行中哪些标记真被某道门用掉（ctx.waivers 记账）。差集即失效。
//
// 只在「全部会读标记的门都在本次运行里」时判：--only lint 这种单跑会让记账本缺门，
// 那时判失效是假红——宁可不出结论，也不能拿半份证据判人。

import { isFixture } from "./exempt.ts";
import { ALLOW_MARKER, commentMarkerLines } from "./text.ts";

import type { GateContext, GateId, GateIssue } from "./types.ts";

/** 会读 gates-allow 标记的门：它们全体在主运行里，记账本才是完整的。 */
export const WAIVER_GATES: readonly GateId[] = [
  "lint",
  "secrets",
  "colors",
  "backgrounds",
  "docs",
  "silent-skip",
  "silent-catch",
  "runtime-ddl",
  "io-catch",
  "type-escapes",
];

/** 门禁引擎自身的文件：本模块与 text.ts 的注释里会引用标记字面量（讲规则），不是豁免。 */
const ENGINE_SELF = ["lib/gates/", "scripts/gates"];

/** 一次失效审计的结果。 */
export interface WaiverAudit {
  /** 审计 issue：失效标记以 stale-waiver: 起（普通失败），读不到以 no-evidence: 起。 */
  readonly issues: readonly GateIssue[];
  /** 注释里的标记总数。 */
  readonly markers: number;
  /** 其中被用掉的条数。 */
  readonly used: number;
  /** 被剔除的夹具文件数（它们的标记不判失效：整份文件都不参与判定）。 */
  readonly fixtures: number;
  /** 读不到正文的文件数；大于 0 时审计不完整。 */
  readonly unreadable: number;
}

/** 本次运行是否覆盖全部会读标记的门；不覆盖时不判失效。
 *  @param ran - 本次运行实际要跑的门
 *  @returns 记账本是否完整 */
export function waiversComplete(ran: readonly GateId[]): boolean {
  return WAIVER_GATES.every((id) => ran.includes(id));
}

/** 一个文件的失效审计：注释里的标记与用掉的标记做差。
 *  @param ctx - 门禁上下文（只取 read）
 *  @param file - 仓内相对路径
 *  @param used - 用掉的标记清单
 *  @returns 本文件的失效 issue 与计数 */
async function auditFile(
  ctx: GateContext,
  file: string,
  used: ReadonlyMap<string, ReadonlySet<number>>,
): Promise<{
  readonly issues: readonly GateIssue[];
  readonly markers: number;
  readonly used: number;
  readonly unreadable: boolean;
}> {
  const source = await ctx.read(file).catch(() => null);
  if (source === null) {
    return {
      issues: [
        {
          id: `no-evidence:read:${file}`,
          file,
          message: "读不到源码，gates-allow 失效审计不完整",
        },
      ],
      markers: 0,
      used: 0,
      unreadable: true,
    };
  }
  if (!source.includes(ALLOW_MARKER)) {
    return { issues: [], markers: 0, used: 0, unreadable: false };
  }
  const mined = used.get(file) ?? new Set<number>();
  const found = commentMarkerLines(source, ALLOW_MARKER);
  const issues = found
    .filter((line) => !mined.has(line))
    .map((line) => ({
      id: `stale-waiver:${file}:${String(line)}`,
      file,
      line,
      message: "gates-allow 理由写了却一次没用上：命中已修掉或判据已收紧，删掉这行理由",
    }));
  return {
    issues,
    markers: found.length,
    used: found.length - issues.length,
    unreadable: false,
  };
}

/** 全仓失效审计。
 *  @param ctx - 门禁上下文（读文件清单、夹具与记账本）
 *  @returns 失效 issue 与计数 */
export async function auditWaivers(ctx: GateContext): Promise<WaiverAudit> {
  const used = ctx.waivers.used();
  const candidates = ctx.files.filter(
    (file) =>
      !isFixture(file, ctx.config.fixtures) &&
      !ENGINE_SELF.some((prefix) => file.startsWith(prefix)),
  );
  const fixtures = ctx.files.filter((file) => isFixture(file, ctx.config.fixtures)).length;
  const issues: GateIssue[] = [];
  let markers = 0;
  let usedCount = 0;
  let unreadable = 0;
  for (const file of candidates) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- 逐文件串行读取，避免同时打开大量源码文件
    const audit = await auditFile(ctx, file, used);
    markers += audit.markers;
    usedCount += audit.used;
    unreadable += audit.unreadable ? 1 : 0;
    issues.push(...audit.issues);
  }
  return { issues, markers, used: usedCount, fixtures, unreadable };
}

/** 审计结果的一句话照会（零标记时不出）。
 *  @param audit - 审计结果
 *  @returns 中文说明 */
export function waiverAuditNote(audit: WaiverAudit): string {
  const stale = audit.issues.filter((issue) => issue.id.startsWith("stale-waiver:")).length;
  const base = `注释里 ${String(audit.markers)} 处 gates-allow，其中 ${String(stale)} 处已失效`;
  return audit.unreadable === 0
    ? base
    : `${base}；另有 ${String(audit.unreadable)} 个文件读不到，审计不完整`;
}
