// lib/gates/backgrounds.ts —— 硬编码底色（报告门）。
//
// 与 硬编码颜色 同一套颜色扫描，收窄到背景属性：底色写死会让暗色主题下出现一块亮斑。
// 报告门不阻塞；按颜色所属的声明属性判语境，同一行里的 border / box-shadow / color 不再被算成底色。
// 主题定义（`--foo: #fff`）是 token 的来源，只记账、不产 issue；`var(--token, #fff)` 的兜底值照报。

import { fixturesNote, waiverUse, waivedNote } from "./exempt.ts";
import { isBackgroundClass, isBackgroundProperty } from "./color-context.ts";
import {
  collectColors,
  colorReadIssues,
  colorReadNote,
  colorScanIssues,
  colorScanNote,
  colorStatusOf,
} from "./colors.ts";

import type { ColorKind, ColorMatch } from "./colors.ts";
import type { GateContext, GateIssue, GateResult } from "./types.ts";

const TITLE = "硬编码底色";

/** 一处字面量是否落在背景属性 / 背景 class 上。
 *  colors 已在扫描时剔除 URL 与非样式语境；这里只按同一份 context 收窄到背景。
 *  @param match - 颜色字面量
 *  @returns 是否背景语境 */
function isBackgroundMatch(match: ColorMatch): boolean {
  if (match.classToken !== null) {
    return isBackgroundClass(match.classToken);
  }
  return isBackgroundProperty(match.property);
}

/** 一个文件里落在背景属性上的颜色字面量。 */
function backgroundMatches(matches: readonly ColorMatch[]): ColorMatch[] {
  return matches.filter((match) => isBackgroundMatch(match));
}

/** 一处命中按 kind 给文案：兜底值不是「未走 token」，而是「走了 token 但留了硬编码兜底」。 */
function messageOf(match: ColorMatch): string {
  return match.kind === "token-fallback"
    ? `背景色含硬编码兜底 ${match.value}（token-fallback）`
    : `背景色字面量 ${match.value}（literal）未走主题 token`;
}

/** 逐命中记账：与 colors 同一套 counts/waived 口径，只把 issue 文案换成底色。 */
function tallyBackgrounds(
  ctx: GateContext,
  scans: readonly {
    readonly file: string;
    readonly matches: readonly ColorMatch[];
    readonly lines: readonly string[];
  }[],
): {
  readonly issues: GateIssue[];
  readonly counts: Record<ColorKind, number>;
  readonly waived: number;
} {
  const issues: GateIssue[] = [];
  const counts: Record<ColorKind, number> = {
    "theme-definition": 0,
    "token-fallback": 0,
    literal: 0,
  };
  let waived = 0;
  for (const scan of scans) {
    for (const match of backgroundMatches(scan.matches)) {
      // 免罚不改变计数：counts 是这条报告门的账，被免掉的字面量仍然写在源码里。
      counts[match.kind] += 1;
      if (waiverUse(ctx, scan.file, scan.lines, match.line, "backgrounds", match.column)) {
        waived += 1;
      } else {
        issues.push({
          id: `backgrounds:${scan.file}:${String(match.line)}:${String(match.column)}:${match.value}`,
          file: scan.file,
          line: match.line,
          column: match.column,
          message: messageOf(match),
        });
      }
    }
  }
  return { issues, counts, waived };
}

/**
 * 运行 硬编码底色。
 * @param ctx - 门禁上下文
 * @returns 结果
 */
export async function runBackgrounds(ctx: GateContext): Promise<GateResult> {
  // 与 硬编码颜色 共用同一份扫描面：夹具剔除与去注释行都在 collectColors 里做，
  // 两门对「同一个文件里同一处字面量」的判断因此不会各说一套。
  const { scans, fixtures, unreadable, scanFailed, eligible, scanned } = await collectColors(ctx);
  const { issues, counts, waived } = tallyBackgrounds(ctx, scans);
  const failureIssues = [
    ...colorReadIssues("backgrounds", unreadable, "读不到源码，本次底色扫描不完整"),
    ...colorScanIssues("backgrounds", scanFailed, "源码扫描失败，本次底色扫描不完整"),
  ];
  const total = Object.values(counts).reduce((sum, count) => sum + count, 0);
  const status = colorStatusOf(unreadable.length + scanFailed.length, scanned);
  // 照会只在确有发生时出现：零豁免、零夹具、零失败、零漏扫的仓，report 与改动前逐字节相同。
  return {
    id: "backgrounds",
    title: TITLE,
    blocking: false,
    issues: [...failureIssues, ...issues],
    notes: [
      `共 ${String(total)} 处底色字面量`,
      ...(unreadable.length > 0 ? [colorReadNote(unreadable.length)] : []),
      ...(scanFailed.length > 0 ? [colorScanNote(scanFailed.length)] : []),
      ...(waived > 0 ? [waivedNote(waived)] : []),
      ...(fixtures > 0 ? [fixturesNote(fixtures)] : []),
    ],
    ...(status === undefined ? {} : { status }),
    counts,
    facts: {
      ...counts,
      eligible,
      scanned,
      ...(unreadable.length > 0 ? { unreadable } : {}),
      ...(scanFailed.length > 0 ? { scanFailed } : {}),
      ...(waived > 0 ? { waived } : {}),
      ...(fixtures > 0 ? { fixtures } : {}),
    },
  };
}
