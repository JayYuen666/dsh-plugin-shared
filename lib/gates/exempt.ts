// lib/gates/exempt.ts —— 两套豁免的唯一判据：单行 `gates-allow:` 与整文件夹具 `fixtures`。
//
// 为什么单独一处：十仓清零存量时，「一行是假阳性」与「整份文件都是故意写坏的样本」是两种
// 完全不同的豁免，但每门都要用到。判据散在各门里，就会出现某一门按「本行」算、另一门按
// 「本行与上一行」算的分裂——同一处标记在不同门里得到两种回答，报告读起来就是两套规则。
//
// 本模块是纯函数，不碰文件系统：目录前缀匹配按路径字符串判定（`dir/x.ts` 落在 `dir` 下），
// 不额外去盘上问「这个前缀是不是目录」——那会让判据依赖时序（目录先建后建结果不同）。
import { ALLOW_MARKER, allowWaived, waivedMarkerLine, waivedMarkerLineIn } from "./text.ts";

import type { GateId, WaiverLedger, WaiverRecord } from "./types.ts";

const WINDOWS_DRIVE = /^[A-Za-z]:/u;
const TRAILING_SLASH = /\/$/u;
const WAIVER_SELECTOR = /^\[(?<gate>[a-z][a-z-]*)(?::(?<column>\d+))?\]/u;

/** 建一个空的记账本。门禁运行与测试夹具共用这一个构造，避免两处各写一份 Map。
 *  @returns 记账本 */
export function createWaiverLedger(): WaiverLedger {
  const used = new Map<string, Set<number>>();
  const records: WaiverRecord[] = [];
  return {
    use: (file, line, gate, column) => {
      const set = used.get(file) ?? new Set<number>();
      set.add(line);
      used.set(file, set);
      records.push({ file, line, gate: gate ?? "*", ...(column === undefined ? {} : { column }) });
    },
    used: () => used,
    records: () => records,
  };
}

/** 夹具路径的形状问题；null 表示是合法的仓内相对路径。
 *  配置来自仓内脚本，但仍然是外部输入：null / 空串 / 绝对路径 / 反斜杠 / `.`/`..`
 *  必须给出明确错误，而不是在 `endsWith` 上抛裸栈。 */
export function fixtureProblem(value: unknown): string | null {
  if (typeof value !== "string") {
    return "必须是仓内相对路径字符串";
  }
  if (value.length === 0) {
    return "路径为空";
  }
  if (value !== value.trim()) {
    return "路径首尾有空白";
  }
  if (value.includes("\\")) {
    return "只接受 POSIX 分隔符（/）";
  }
  if (value.startsWith("/")) {
    return "必须是仓内相对路径";
  }
  if (WINDOWS_DRIVE.test(value)) {
    return "必须是仓内相对路径";
  }
  const segments = value.replace(TRAILING_SLASH, "").split("/");
  if (segments.some((segment) => segment.length === 0)) {
    return "路径含空段";
  }
  if (segments.some((segment) => segment === "." || segment === "..")) {
    return "路径含 . 或 ..";
  }
  return null;
}

/** 校验一份夹具清单；任何非法项都抛出带位置的 TypeError。 */
export function assertFixtures(label: string, fixtures: readonly string[]): void {
  for (const [index, fixture] of fixtures.entries()) {
    const problem = fixtureProblem(fixture);
    if (problem !== null) {
      throw new TypeError(`${label}[${String(index)}]: ${problem}`);
    }
  }
}

/** 夹具清单里的一条是否覆盖给定文件（仓内相对路径）。
 *  - 以 `/` 结尾：去掉尾斜杠后按目录前缀匹配；
 *  - 其余：精确相等，或该文件落在 `pattern/` 之下（即 pattern 是目录前缀）。
 *  两条都只认 `pattern + "/"` 这一形，所以 `test/fixture.ts` 不会误伤 `test/fixture.ts.bak`。
 *  @param file - 仓内相对路径
 *  @param fixtures - 夹具清单（仓内相对路径）
 *  @returns 是否属于夹具 */
export function isFixture(file: string, fixtures: readonly string[]): boolean {
  return fixtures.some((raw) => {
    if (typeof raw !== "string") {
      throw new TypeError("fixtures 必须是仓内相对路径字符串");
    }
    const pattern = raw.endsWith("/") ? raw.slice(0, -1) : raw;
    return pattern.length > 0 && (file === pattern || file.startsWith(`${pattern}/`));
  });
}

/** 从扫描面里剔掉夹具文件。
 *  剔除而不是「扫描后丢弃 issue」：夹具文件也不该计入该门的 scanned/files 计数，
 *  否则报告里「扫了 12 个文件」与被判定的文件数对不上。
 *  @param files - 候选扫描面
 *  @param fixtures - 夹具清单
 *  @returns 保留的扫描面与被剔除的份数 */
export function splitFixtures(
  files: readonly string[],
  fixtures: readonly string[],
): { readonly kept: readonly string[]; readonly count: number } {
  if (fixtures.length === 0) {
    return { kept: files, count: 0 };
  }
  assertFixtures("fixtures", fixtures);
  const kept = files.filter((file) => !isFixture(file, fixtures));
  return { kept, count: files.length - kept.length };
}

/** 已切好的行上判单行免罚：本行或紧邻上一行有合法理由。
 *  本行自带标记时以本行为准——写了一半（不足四个字符）的理由不能被上一行的理由静默兜住。
 *  @param lines - 原始文本按行切分
 *  @param line - 1 起行号
 *  @returns 是否被单行免罚覆盖 */
function waivedInLines(lines: readonly string[], line: number): boolean {
  return allowWaived(lines, line);
}

/** 标记后的可选选择器：`gates-allow: [colors] 理由` / `gates-allow: [colors:12] 理由`。
 *  没有选择器是历史写法，等价于整行、所有门；选择器不匹配时这处命中不免罚。 */
function waiverSelects(markerLine: string, gate: GateId | "*", column?: number): boolean {
  const position = markerLine.indexOf(ALLOW_MARKER);
  if (position === -1) {
    return false;
  }
  const reason = markerLine.slice(position + ALLOW_MARKER.length).trim();
  const selector = WAIVER_SELECTOR.exec(reason);
  if (selector === null) {
    // 以 `[` 开头却没匹配到选择器，是写坏的选择器，不能静默退化成
    // “整行、所有门、任意列”的历史写法；否则一条畸形豁免会掩盖整行问题。
    return !reason.startsWith("[");
  }
  const selectedGate = selector.groups?.["gate"] ?? "";
  const rawColumn = selector.groups?.["column"];
  const selectedColumn = rawColumn === undefined ? undefined : Number(rawColumn);
  if (selectedGate !== "*" && selectedGate !== gate) {
    return false;
  }
  return selectedColumn === undefined || selectedColumn === column;
}

/** 单行免罚的判据，命中时把标记行登记进记账本。
 *  门里判豁免一律走这一条（而不是裸的 allowWaived/waivedAt）：漏登记的那条标记
 *  会被 lint 门的失效判据读成「写了理由却一次没用上」，从而判红——记账是门自己的义务。
 *  @param ctx - 门禁上下文（只取 waivers 记账本）
 *  @param file - 仓内相对路径
 *  @param lines - 原始文本按行切分
 *  @param line - 1 起行号
 *  @returns 是否被单行免罚覆盖 */
// oxlint-disable-next-line eslint/max-params -- 调用点需要同时携带文件、行、门与列；打包成对象会在每门重复构造
export function waiverUse(
  ctx: { readonly waivers: WaiverLedger },
  file: string,
  lines: readonly string[],
  line: number,
  gate?: GateId | "*",
  column?: number,
): boolean {
  const marker = waivedMarkerLine(lines, line);
  if (marker === null) {
    return false;
  }
  const markerLine = lines[marker - 1] ?? "";
  if (!waiverSelects(markerLine, gate ?? "*", column)) {
    return false;
  }
  ctx.waivers.use(file, marker, gate ?? "*", column);
  return true;
}

/** 区间版：第 from 到 to 行里有合法理由即免罚，并把标记行登记进记账本。
 *  与 waiverUse 的唯一差别是查找范围——catch 类门把理由写在 catch 体内，
 *  节点起始行看不到它，只能按整段区间找。
 *  @param ctx - 门禁上下文（只取 waivers 记账本）
 *  @param file - 仓内相对路径
 *  @param lines - 原始文本按行切分
 *  @param from - 1 起起始行（含）
 *  @param to - 1 起结束行（含）
 *  @returns 是否被单行免罚覆盖 */
// oxlint-disable-next-line eslint/max-params -- 区间版同样要文件、区间、门与列；拆对象只会复制参数
export function waiverUseIn(
  ctx: { readonly waivers: WaiverLedger },
  file: string,
  lines: readonly string[],
  from: number,
  to: number,
  gate?: GateId | "*",
  column?: number,
): boolean {
  const marker = waivedMarkerLineIn(lines, from, to);
  if (marker === null) {
    return false;
  }
  const markerLine = lines[marker - 1] ?? "";
  if (!waiverSelects(markerLine, gate ?? "*", column)) {
    return false;
  }
  ctx.waivers.use(file, marker, gate ?? "*", column);
  return true;
}

/** 单行免罚的判据（本行或紧邻上一行有合法理由）。
 *  与 `text.ts` 的 `allowWaived` 同一条规则，这里只做「切行」这一层便利：
 *  调用方手里通常只有源码字符串与行号，逐个自己切行会把切法复制十份。
 *  @param source - 原始源码（不得传去注释后的副本：理由就写在注释里）
 *  @param line - 1 起行号
 *  @returns 是否被单行免罚覆盖 */
export function waivedAt(source: string, line: number): boolean {
  return waivedInLines(source.split("\n"), line);
}

/** 单行免罚的照会文案（notes 用）。只在确有豁免时出现。
 *  @param count - 被免掉的命中条数
 *  @returns 一句中文照会 */
export const waivedNote = (count: number): string => `${count} 处命中由 gates-allow 豁免`;

/** 整文件夹具的照会文案（notes 用）。只在确有夹具时出现。
 *  @param count - 被剔出扫描面的份数
 *  @returns 一句中文照会 */
export const fixturesNote = (count: number): string => `${count} 个夹具文件不参与判定`;

/** 把一份候选 issue 按单行免罚过滤掉，并数出被免掉的条数。
 *  十门各自的 issue 形状相同（`id` / `file` / `line` / `message`），差别只在行号怎么来；
 *  判据与计数集中在这里，报告里的 `waived` 才不会一门一个口径。
 *  没有行号的 issue（按文件产的，如 orphans 的 entry-missing）无法按行免罚，原样保留——
 *  那类命中归整文件夹具管，不归 `gates-allow` 管。
 *  @param source - 原始源码（理由写在注释里，不能传去注释后的副本）
 *  @param issues - 候选 issue
 *  @returns 保留的 issue 与被免掉的条数 */
export function applyWaiver<Entry extends { readonly line?: number }>(
  source: string,
  issues: readonly Entry[],
): { readonly kept: readonly Entry[]; readonly waived: number } {
  const lines = source.split("\n");
  const kept = issues.filter((issue) => {
    const { line } = issue;
    return line === undefined || !waivedInLines(lines, line);
  });
  return { kept, waived: issues.length - kept.length };
}
