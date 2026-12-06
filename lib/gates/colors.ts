// lib/gates/colors.ts —— 硬编码颜色（报告门）；硬编码底色 复用同一套扫描。
//
// 主题色必须走 token；源码里的 #hex / rgb() / hsl() 字面量在主题切换时不会跟着变。
// 报告门不阻塞；单行 gates-allow 可按门/列豁免（`[colors]` / `[colors:12]`），
// 三类分别记账——主题定义、token 的兜底值、纯业务字面量。

import {
  enclosingCallNameAt,
  isColorContext,
  isInsideOpaqueCssAt,
  isQuotedContentAt,
  isStyleTextAt,
  isThemeDefinitionProperty,
  isTokenFallbackAt,
  maskNonStyleStrings,
  windowContextOf,
} from "./color-context.ts";
import path from "node:path";

import { fixturesNote, splitFixtures, waiverUse, waivedNote } from "./exempt.ts";
import { afterString, linesOf, stripComments } from "./text.ts";

import type { GateContext, GateIssue, GateResult } from "./types.ts";

const TITLE = "硬编码颜色";
const SCAN = /\.(?:ts|tsx|css|scss|mjs)$/u;
const CSS_FILE = /\.(?:css|scss)$/u;
/** CSS Color 4 的命名颜色。`transparent` / `currentColor` 不是可用于主题切换的
 *  颜色字面量，CSS-wide 关键字（inherit / initial / unset / revert / revert-layer）
 *  也不是颜色；它们都不在表里。Tailwind 的 `bg-red-500` 是工具类名不是字面量；
 *  `bg-[red]` 这类任意值 class 由 class 语境处理，避免把 class 名里的 `red`
 *  当成普通裸标识符。 */
const CSS_NAMED_COLORS = new Set([
  "aliceblue",
  "antiquewhite",
  "aqua",
  "aquamarine",
  "azure",
  "beige",
  "bisque",
  "black",
  "blanchedalmond",
  "blue",
  "blueviolet",
  "brown",
  "burlywood",
  "cadetblue",
  "chartreuse",
  "chocolate",
  "coral",
  "cornflowerblue",
  "cornsilk",
  "crimson",
  "cyan",
  "darkblue",
  "darkcyan",
  "darkgoldenrod",
  "darkgray",
  "darkgreen",
  "darkgrey",
  "darkkhaki",
  "darkmagenta",
  "darkolivegreen",
  "darkorange",
  "darkorchid",
  "darkred",
  "darksalmon",
  "darkseagreen",
  "darkslateblue",
  "darkslategray",
  "darkslategrey",
  "darkturquoise",
  "darkviolet",
  "deeppink",
  "deepskyblue",
  "dimgray",
  "dimgrey",
  "dodgerblue",
  "firebrick",
  "floralwhite",
  "forestgreen",
  "fuchsia",
  "gainsboro",
  "ghostwhite",
  "gold",
  "goldenrod",
  "gray",
  "green",
  "greenyellow",
  "grey",
  "honeydew",
  "hotpink",
  "indianred",
  "indigo",
  "ivory",
  "khaki",
  "lavender",
  "lavenderblush",
  "lawngreen",
  "lemonchiffon",
  "lightblue",
  "lightcoral",
  "lightcyan",
  "lightgoldenrodyellow",
  "lightgray",
  "lightgreen",
  "lightgrey",
  "lightpink",
  "lightsalmon",
  "lightseagreen",
  "lightskyblue",
  "lightslategray",
  "lightslategrey",
  "lightsteelblue",
  "lightyellow",
  "lime",
  "limegreen",
  "linen",
  "magenta",
  "maroon",
  "mediumaquamarine",
  "mediumblue",
  "mediumorchid",
  "mediumpurple",
  "mediumseagreen",
  "mediumslateblue",
  "mediumspringgreen",
  "mediumturquoise",
  "mediumvioletred",
  "midnightblue",
  "mintcream",
  "mistyrose",
  "moccasin",
  "navajowhite",
  "navy",
  "oldlace",
  "olive",
  "olivedrab",
  "orange",
  "orangered",
  "orchid",
  "palegoldenrod",
  "palegreen",
  "paleturquoise",
  "palevioletred",
  "papayawhip",
  "peachpuff",
  "peru",
  "pink",
  "plum",
  "powderblue",
  "purple",
  "rebeccapurple",
  "red",
  "rosybrown",
  "royalblue",
  "saddlebrown",
  "salmon",
  "sandybrown",
  "seagreen",
  "seashell",
  "sienna",
  "silver",
  "skyblue",
  "slateblue",
  "slategray",
  "slategrey",
  "snow",
  "springgreen",
  "steelblue",
  "tan",
  "teal",
  "thistle",
  "tomato",
  "turquoise",
  "violet",
  "wheat",
  "white",
  "whitesmoke",
  "yellow",
  "yellowgreen",
]);
const HEX_COLOR = /#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})(?![-\w])/giu;
/** CSS 颜色函数名：左边界排除 `myrgb` / `obj.hsl` / `theme.color` 这类成员调用；
 *  名字大小写不敏感（CSS 函数名按 ASCII 忽略大小写），参数静态性由
 *  `isStaticColorFunction` 再判。`color()` 也在这里，避免单独的 `Color(...)`
 *  与 `.color(...)` 两条判据各说一套。 */
const COLOR_FUNCTION =
  /(?<![\p{L}\p{N}_$.-])(?<name>rgba?|hsla?|hwb|lab|lch|oklab|oklch|device-cmyk|color)\(/giu;
/** CSS 标识符（含反斜杠转义）：`\72 ed` 解码后是 `red`，不能因为源码里没有
 *  连续三个字母就漏报。 */
const CSS_IDENT = /(?:[A-Za-z]|\\(?:[0-9a-fA-F]{1,6}[ \t\r\n\f]?|[^\n\r\f0-9a-fA-F]))+/gu;
/** 命名颜色的词边界：ASCII 之外也算标识符字符，`颜色red` 不是 CSS 颜色；
 *  `$red` 是 SCSS 变量，`bg-red-500` 是 class 名，都不能按裸色报。 */
const COLOR_WORD_BOUNDARY = /[\p{L}\p{N}_$.-]/u;
/** CSS `color()` 的颜色空间；TypeScript 的 `Color(value: string)` 不在这里。 */
const COLOR_SPACES = new Set([
  "srgb",
  "srgb-linear",
  "display-p3",
  "a98-rgb",
  "prophoto-rgb",
  "rec2020",
  "xyz",
  "xyz-d50",
  "xyz-d65",
  "lab",
  "oklab",
  "lch",
  "oklch",
]);
/** 允许命名颜色作为参数出现的 CSS 函数：渐变、混合、阴影、`image()` 的纯色
 *  形式与 `var()` 兜底。`image-set()` / `cross-fade()` 只接受图片，不接受
 *  命名颜色（`image-set(red 1x)` 是无效语法），不能列进来。 */
const NAMED_COLOR_FUNCTIONS = new Set([
  "linear-gradient",
  "radial-gradient",
  "conic-gradient",
  "repeating-linear-gradient",
  "repeating-radial-gradient",
  "repeating-conic-gradient",
  "color-mix",
  "drop-shadow",
  "image",
  "light-dark",
  "contrast-color",
  "var",
]);
/** 颜色函数参数的静态分量：`calc()` 先整体遮住，避免把里面的常量拆成多个分量。 */
const COLOR_COMPONENT = /none|calc|[-+]?(?:\d*\.\d+|\d+)(?:e[-+]?\d+)?%?/giu;
/** 门禁自身不算业务字面量：引擎源码在这里被排除。 */
const SELF = "lib/gates/";
/** CSS 转义里的十六进制码位、分隔空白与静态性检查用的固定词法。 */
const HEX_ESCAPE = /^[0-9a-f]{1,6}/iu;
const CSS_SPACE = /[ \t\r\n\f]/u;
const TS_CALL_SHAPE = /[:;{}]/u;
const RELATIVE_COLOR = /^\s*from\b/iu;
const DYNAMIC_COLOR = /\bvar\(|\$/iu;
const WHITESPACE = /\s+/u;
/** 颜色读取的并发上限：既不让整仓同时打开，也不把扫描退化成串行。 */
const COLOR_READ_CONCURRENCY = 8;
/** 读失败照会：只在确有文件读不到时出现；颜色门不把「没读到」当成「没有颜色」。 */
export const colorReadNote = (count: number): string =>
  `${String(count)} 个文件读取失败，颜色扫描不完整`;

/** 扫描失败照会：读到了源码，但去注释/抹字符串阶段失败（例如模板嵌套过深）。 */
export const colorScanNote = (count: number): string =>
  `${String(count)} 个文件扫描失败，颜色扫描不完整`;

/** 颜色字面量的语境分类。 */
export type ColorKind = "theme-definition" | "token-fallback" | "literal";

/** 一处颜色字面量。 */
export interface ColorMatch {
  readonly line: number;
  /** 1 起的列号：属性语境按列号找回颜色所属的声明。 */
  readonly column: number;
  readonly value: string;
  readonly kind: ColorKind;
  /** 命中的样式属性；class 语境时为空串。 */
  readonly property: string;
  /** 命中的 Tailwind class token；不是 class 语境时为 null。 */
  readonly classToken: string | null;
}

/** 一处字面量属于哪种语境：主题定义优先，其次 token 兜底，其余算业务字面量。 */
function kindOf(
  lines: readonly string[],
  lineIndex: number,
  column: number,
  property: string,
): ColorKind {
  if (isThemeDefinitionProperty(property)) {
    return "theme-definition";
  }
  if (isTokenFallbackAt(lines, lineIndex, column)) {
    return "token-fallback";
  }
  return "literal";
}

/** 颜色扫描使用的源码面：去注释，再把非样式字符串与正则抹空。
 *  列宽与原始行一致；样式字符串（background 值、style/className、css 模板）保留。 */
export function colorSourceLines(source: string): string[] {
  return linesOf(maskNonStyleStrings(stripComments(source)));
}

/** 扫描候选：起点、终点、源码值，以及它是否是命名颜色。重叠时先保留起点更早的
 *  整段（`color(...)` 与内部 `#hex` 只记一次）。 */
interface ScannedLiteral {
  readonly index: number;
  readonly end: number;
  readonly value: string;
  readonly named: boolean;
}

/** 这个匹配是否是命名颜色（hex / 函数形式不算）。 */
function isNamedColor(value: string): boolean {
  return CSS_NAMED_COLORS.has(value.toLowerCase());
}

/** 解码 CSS 标识符里的反斜杠转义；非法码位按 U+FFFD 处理，不抛异常。 */
function decodeCssIdentifier(raw: string): string {
  let output = "";
  let index = 0;
  while (index < raw.length) {
    const char = raw.charAt(index);
    if (char !== "\\") {
      output += char;
      index += 1;
      // oxlint-disable-next-line eslint/no-continue -- 普通字符处理完继续下一个字符
      continue;
    }
    const hex = HEX_ESCAPE.exec(raw.slice(index + 1))?.[0];
    if (hex !== undefined) {
      const code = Number.parseInt(hex, 16);
      output += code <= 1_114_111 ? String.fromCodePoint(code) : "\uFFFD";
      index += 1 + hex.length;
      if (CSS_SPACE.test(raw.charAt(index))) {
        index += 1;
      }
      // oxlint-disable-next-line eslint/no-continue -- 已按转义长度推进，继续下一个码位
      continue;
    }
    const next = raw.charAt(index + 1);
    if (next.length > 0) {
      output += next;
      index += 2;
    } else {
      output += "\uFFFD";
      index += 1;
    }
  }
  return output;
}

/** 从 `(` 找到配对的 `)`（区间右开）；未闭合返回 null。字符串里的括号不参与配对。 */
function matchingParenEnd(text: string, open: number): number | null {
  let depth = 0;
  for (let index = open; index < text.length; index += 1) {
    const char = text.charAt(index);
    if (char === "\\") {
      index += 1;
    } else if (char === "'" || char === '"' || char === "`") {
      index = afterString(text, index + 1, char) - 1;
    } else if (char === "(") {
      depth += 1;
    } else if (char === ")") {
      depth -= 1;
      if (depth === 0) {
        return index + 1;
      }
    }
  }
  return null;
}

/** 颜色函数是否是静态、合法的 CSS 语法。相对颜色（`from`）、`var()`/`$`
 *  动态参数、空参数与 TypeScript 的 `Color(value: string)` 都不算字面量。 */
function isStaticColorFunction(value: string): boolean {
  const open = value.indexOf("(");
  if (open <= 0) {
    return false;
  }
  const name = value.slice(0, open).toLowerCase();
  const args = value.slice(open + 1, -1).trim();
  if (
    args.length === 0 ||
    TS_CALL_SHAPE.test(args) ||
    RELATIVE_COLOR.test(args) ||
    DYNAMIC_COLOR.test(args)
  ) {
    return false;
  }
  if (name === "color") {
    const [space = ""] = args.split(WHITESPACE);
    if (!COLOR_SPACES.has(space.toLowerCase())) {
      return false;
    }
    return args.slice(space.length).trim().length > 0;
  }
  const masked = args.replaceAll(/calc\([^()]*\)/giu, "calc");
  const components = masked.match(COLOR_COMPONENT)?.length ?? 0;
  return name === "device-cmyk" ? components >= 4 : components >= 3;
}

/** 函数形式的候选：按配对括号取完整调用，支持跨行参数。 */
function functionLiterals(text: string): ScannedLiteral[] {
  const literals: ScannedLiteral[] = [];
  for (const match of text.matchAll(COLOR_FUNCTION)) {
    const [whole] = match;
    const { index } = match;
    const open = index + whole.length - 1;
    const end = matchingParenEnd(text, open);
    if (end === null) {
      // oxlint-disable-next-line eslint/no-continue -- 未闭合调用无法给出结束位置，跳到下一个候选
      continue;
    }
    const value = text.slice(index, end);
    if (isStaticColorFunction(value)) {
      literals.push({ index, end, value, named: false });
    }
  }
  return literals;
}

/** hex 候选：后边界排除字母、数字、下划线与连字符，`#abcxyz` 不能截成 `#abc`。 */
function hexLiterals(text: string): ScannedLiteral[] {
  const literals: ScannedLiteral[] = [];
  for (const match of text.matchAll(HEX_COLOR)) {
    const { index } = match;
    const [value] = match;
    literals.push({ index, end: index + value.length, value, named: false });
  }
  return literals;
}

/** 命名颜色候选：支持 CSS 转义、Unicode 词边界与 `$`/class 前缀排除。 */
function namedLiterals(text: string): ScannedLiteral[] {
  const literals: ScannedLiteral[] = [];
  for (const match of text.matchAll(CSS_IDENT)) {
    const [raw] = match;
    if (!isNamedColor(decodeCssIdentifier(raw))) {
      // oxlint-disable-next-line eslint/no-continue -- 候选标识符不是命名颜色，继续看下一个
      continue;
    }
    const { index } = match;
    const before = text.charAt(index - 1);
    const after = text.charAt(index + raw.length);
    if (!COLOR_WORD_BOUNDARY.test(before) && !COLOR_WORD_BOUNDARY.test(after)) {
      literals.push({ index, end: index + raw.length, value: raw, named: true });
    }
  }
  return literals;
}

/** 全文件的颜色候选：按起点排序，重叠时保留起点更早的整段。 */
function scanColorLiterals(text: string): ScannedLiteral[] {
  const candidates = [
    ...functionLiterals(text),
    ...hexLiterals(text),
    ...namedLiterals(text),
  ].toSorted((left, right) => left.index - right.index || right.end - left.end);
  const literals: ScannedLiteral[] = [];
  let end = 0;
  for (const candidate of candidates) {
    if (candidate.index >= end) {
      literals.push(candidate);
      ({ end } = candidate);
    }
  }
  return literals;
}

/** 文本下标落到第几行、第几列（都是 0 起内部值；列号公开时再加 1）。 */
function positionOf(
  lineStarts: readonly number[],
  index: number,
): { lineIndex: number; column: number } {
  let low = 0;
  let high = lineStarts.length - 1;
  while (low <= high) {
    const middle = Math.floor((low + high) / 2);
    if ((lineStarts[middle] ?? 0) <= index) {
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }
  const lineIndex = Math.max(0, high);
  return { lineIndex, column: index - (lineStarts[lineIndex] ?? 0) };
}

/** 行首下标表：`code.join("\n")` 的每一行起点。 */
function lineStartsOf(lines: readonly string[]): number[] {
  const starts = [0];
  for (let index = 0; index < lines.length - 1; index += 1) {
    starts.push((starts.at(-1) ?? 0) + (lines[index] ?? "").length + 1);
  }
  return starts;
}

/** 命名颜色是否落在未知函数调用里；`fn(red, blue)` 的第二个参数也算。 */
function insideUnknownCall(callName: string): boolean {
  if (callName.length === 0) {
    return false;
  }
  const last = callName.split(".").at(-1)?.toLowerCase() ?? "";
  return !NAMED_COLOR_FUNCTIONS.has(last);
}

/** 扫描一个文件里的颜色字面量与语境。
 *  只保留样式语境：属性 / 对象键 / 主题 / 兜底 / class；URL、正则、日志、aria 不算。
 *  跨行声明的值行也按同一份窗口找属性，避免 colors 与 backgrounds 各说一套。 */
export interface ColorScanOptions {
  /** `.css` / `.scss` 里的裸命名颜色（`color: red`）是 CSS 关键字；JS/TS
   *  里的裸标识符可能是变量，默认不认。 */
  readonly allowBareNamed?: boolean;
}

/**
 * 扫描一份源码里的颜色字面量。
 * @param source - 原始源码；只有未传 `code` 时才用它计算扫描面
 * @param code - 可选的预计算扫描面（去注释 + 非样式字符串遮蔽）；一旦传入，
 *   `source` 不参与扫描，调用方必须保证这份 code 与 source 的行列一一对应
 * @param options - 裸命名颜色等扫描选项
 * @returns 颜色命中
 */
export function scanColors(
  source: string,
  code: readonly string[] = colorSourceLines(source),
  options: ColorScanOptions = {},
): ColorMatch[] {
  const text = code.join("\n");
  const lineStarts = lineStartsOf(code);
  const matches: ColorMatch[] = [];
  for (const literal of scanColorLiterals(text)) {
    const { lineIndex, column } = positionOf(lineStarts, literal.index);
    const publicColumn = column + 1;
    const context = windowContextOf(code, lineIndex, publicColumn);
    const callName = literal.named ? enclosingCallNameAt(text, literal.index) : "";
    // 命名颜色只接受明确的样式属性值或任意值 class（`bg-[red]` / `[color:red]`）；
    // `bg-red-500` 是普通 Tailwind 工具类名，不能把其中的 `red` 当字面量。
    // 任意值 class 与属性宿主同等有效；只有既没有属性、也没有 class token
    // 的裸词才按「不知道就不报」处理。
    const quotedInCall =
      literal.named && isQuotedContentAt(text, literal.index) && callName.length > 0;
    const namedOutsideStyle =
      literal.named &&
      context.classToken === null &&
      (context.property.length === 0 ||
        insideUnknownCall(callName) ||
        quotedInCall ||
        (!isStyleTextAt(code, lineIndex, publicColumn) && options.allowBareNamed !== true));
    if (
      !namedOutsideStyle &&
      isColorContext(context) &&
      !isInsideOpaqueCssAt(code, lineIndex, publicColumn)
    ) {
      const value = literal.value.includes("\n")
        ? literal.value.replaceAll(/\s+/gu, " ").trim()
        : literal.value;
      matches.push({
        line: lineIndex + 1,
        column: publicColumn,
        value,
        kind: kindOf(code, lineIndex, publicColumn, context.property),
        property: context.property,
        classToken: context.classToken,
      });
    }
  }
  return matches;
}

/** 一个文件的颜色扫描面：命中与原始行（读 gates-allow 理由用）。
 *  去注释后的 `code` 面只服务扫描本身，不再随结果保留：两门共用扫描结果时，
 *  它是整份源码的第二份副本，留着只会放大内存。 */
export interface ColorScan {
  readonly file: string;
  readonly matches: readonly ColorMatch[];
  /** 原始行：gates-allow 理由写在注释里，只能从这里读。 */
  readonly lines: readonly string[];
}

/** 颜色扫描面的完整结果：逐文件命中、被剔除的夹具文件数，以及两类失败的点名。 */
export interface ColorCollection {
  readonly scans: readonly ColorScan[];
  readonly fixtures: number;
  /** 读不到源码的文件：这些文件没有进入 scans，调用门必须把它记成证据缺口。 */
  readonly unreadable: readonly string[];
  /** 读到了源码、但去注释/抹字符串/扫描阶段失败的文件；与读失败分开点名。 */
  readonly scanFailed: readonly string[];
  /** 进入本门候选面的文件数（含夹具）：分母，不是已扫描数。 */
  readonly eligible: number;
  /** 真正完成扫描的文件数；`scanned < eligible` 就是证据不完整。 */
  readonly scanned: number;
}

/** 单文件读取/扫描的中间结果；两种失败分开，不再共用一个 null。 */
interface ColorFileResult {
  readonly file: string;
  readonly scan?: ColorScan;
  readonly failure?: "read" | "scan";
}

/** 门禁自身的文件不算业务字面量；同时接受仓内相对、`./` 前缀与绝对路径。
 *  `ctx.files` 的正常来源是 `listRepoFiles` 的 POSIX 仓相对路径；自定义 ctx 传
 *  绝对路径时也要能正确排除，否则会把引擎自己的颜色字面量算进业务报告。 */
function isSelfFile(file: string, repoRoot: string): boolean {
  const relative = path.isAbsolute(file) ? path.relative(repoRoot, file) : file;
  const normalized = relative.split(path.sep).join("/");
  const withoutDot = normalized.startsWith("./") ? normalized.slice(2) : normalized;
  return withoutDot.startsWith(SELF);
}

/** 有并发上限的映射：`Promise.all` 不限流会把整仓源码同时读进内存。 */
async function mapWithConcurrency<Item, Result>(
  items: readonly Item[],
  limit: number,
  mapper: (item: Item) => Promise<Result>,
): Promise<Result[]> {
  const results: Result[] = [];
  let next = 0;
  const worker = async (): Promise<void> => {
    for (;;) {
      const index = next;
      next += 1;
      if (index >= items.length) {
        return;
      }
      const item = items[index];
      if (item === undefined) {
        return;
      }
      // oxlint-disable-next-line eslint/no-await-in-loop -- 并发上限靠固定数量的 worker 各自串行取件；Promise.all 不限流
      results[index] = await mapper(item);
    }
  };
  const workers = Array.from({ length: Math.min(limit, items.length) }, () => worker());
  await Promise.all(workers);
  return results;
}

/** 真正的扫描实现；只由 collectColors 调用，保证两门拿到同一份结果。
 *  夹具文件整份都是故意写坏的样本，在这里就剔出扫描面；读失败与扫描失败分开记账，
 *  不能静默当成干净文件。
 *  @param ctx - 门禁上下文
 *  @returns 逐文件扫描面、夹具计数与两类失败清单
 */
async function collectColorsUncached(ctx: GateContext): Promise<ColorCollection> {
  const fixtures = splitFixtures(
    ctx.files.filter((file) => !isSelfFile(file, ctx.repoRoot) && SCAN.test(file)),
    [...ctx.config.fixtures, ...(ctx.config.colorFixtures ?? [])],
  );
  const perFile = await mapWithConcurrency(
    fixtures.kept,
    COLOR_READ_CONCURRENCY,
    async (file): Promise<ColorFileResult> => {
      let source: string;
      try {
        source = await ctx.read(file);
      } catch {
        return { file, failure: "read" };
      }
      try {
        const code = colorSourceLines(source);
        return {
          file,
          scan: {
            file,
            matches: scanColors(source, code, {
              allowBareNamed: CSS_FILE.test(file),
            }),
            lines: linesOf(source),
          },
        };
      } catch {
        return { file, failure: "scan" };
      }
    },
  );
  const scans: ColorScan[] = [];
  const unreadable: string[] = [];
  const scanFailed: string[] = [];
  for (const entry of perFile) {
    if (entry.failure === "read") {
      unreadable.push(entry.file);
    } else if (entry.failure === "scan") {
      scanFailed.push(entry.file);
    } else if (entry.scan !== undefined) {
      scans.push(entry.scan);
    }
  }
  return {
    scans,
    fixtures: fixtures.count,
    unreadable,
    scanFailed,
    eligible: fixtures.kept.length + fixtures.count,
    scanned: scans.length,
  };
}

/** 一份上下文只扫一次：colors 与 backgrounds 串行跑在同一 ctx 上，重复读文件没有意义。
 *  缓存键带上文件清单与夹具配置；同一个 ctx 被改过 files 后不能复用旧扫描。 */
interface ColorCacheEntry {
  readonly key: string;
  readonly value: Promise<ColorCollection>;
}
const COLOR_CACHE = new WeakMap<GateContext, ColorCacheEntry>();

/** 缓存键只收参与扫描决策的字段：文件清单、夹具与颜色夹具。 */
function colorCacheKey(ctx: GateContext): string {
  return JSON.stringify([ctx.files, ctx.config.fixtures, ctx.config.colorFixtures ?? []]);
}

/** 扫描仓内所有源码的颜色字面量（硬编码颜色/硬编码底色 共用）。
 *  同一份 `GateContext` 在文件清单与夹具不变时复用第一次的 Promise；夹具与去注释
 *  口径因此两门完全一致。失败的 Promise 会从缓存里移除，后续调用可重试。
 *  @param ctx - 门禁上下文
 *  @returns 逐文件扫描面、被剔除的夹具文件数与失败清单
 */
export async function collectColors(ctx: GateContext): Promise<ColorCollection> {
  const key = colorCacheKey(ctx);
  const cached = COLOR_CACHE.get(ctx);
  if (cached?.key === key) {
    return cached.value;
  }
  const entry: ColorCacheEntry = { key, value: collectColorsUncached(ctx) };
  COLOR_CACHE.set(ctx, entry);
  // oxlint-disable-next-line promise/prefer-await-to-then -- 清理必须挂在同一个 Promise 上，调用方 await 与否都要生效
  entry.value.catch(() => {
    if (COLOR_CACHE.get(ctx) === entry) {
      COLOR_CACHE.delete(ctx);
    }
  });
  return entry.value;
}

/** 读失败的 issue：门名区分 colors / backgrounds，文件本身不进入扫描结果。
 *  @param gate - 门名
 *  @param files - 读不到的文件
 *  @param message - 该门的失败文案
 *  @returns 逐文件 issue
 */
export function colorReadIssues(
  gate: "colors" | "backgrounds",
  files: readonly string[],
  message: string,
): GateIssue[] {
  return files.map((file) => ({ id: `${gate}:read:${file}`, file, message }));
}

/** 扫描失败的 issue：源码读到了，但去注释/抹字符串/扫描本身失败。
 *  与读失败分开点名，消费方才能区分「文件不在」与「文件在但判不了」。 */
export function colorScanIssues(
  gate: "colors" | "backgrounds",
  files: readonly string[],
  message: string,
): GateIssue[] {
  return files.map((file) => ({ id: `${gate}:scan:${file}`, file, message }));
}

/** 一处非主题定义命中的 issue：兜底值与纯字面量分开写文案。 */
function issueOf(scan: ColorScan, match: ColorMatch): GateIssue {
  return {
    // 门名 + 列号：同门同行同值可区分，colors/backgrounds 对同一处底色也不会再撞 ID。
    id: `colors:${scan.file}:${String(match.line)}:${String(match.column)}:${match.value}`,
    file: scan.file,
    line: match.line,
    column: match.column,
    message:
      match.kind === "token-fallback"
        ? `颜色含硬编码兜底 ${match.value}（token-fallback）`
        : `颜色字面量 ${match.value}（literal）未走主题 token`,
  };
}

/** 失败面到报告状态的唯一映射：没有失败不打状态；有失败但一个文件都没扫成才
 *  是 no-evidence；有成功也有失败才是 partial。 */
export function colorStatusOf(
  incomplete: number,
  scanned: number,
): "no-evidence" | "partial" | undefined {
  let status: "no-evidence" | "partial" | undefined;
  if (incomplete > 0) {
    status = scanned === 0 ? "no-evidence" : "partial";
  }
  return status;
}

/** 逐命中记账：主题定义只计数，其余按豁免分流；返回 issues 与 count 面。 */
function tallyColorIssues(
  ctx: GateContext,
  scans: readonly ColorScan[],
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
    for (const match of scan.matches) {
      // 免罚不改变计数：counts 是这条报告门的账，被免掉的字面量仍然写在源码里。
      counts[match.kind] += 1;
      // 主题定义是 token 的来源，不是「未走 token」的用法；只记账，不产 issue。
      if (match.kind !== "theme-definition") {
        if (waiverUse(ctx, scan.file, scan.lines, match.line, "colors", match.column)) {
          waived += 1;
        } else {
          issues.push(issueOf(scan, match));
        }
      }
    }
  }
  return { issues, counts, waived };
}

/**
 * 运行 硬编码颜色。
 * @param ctx - 门禁上下文
 * @returns 结果
 */
export async function runColors(ctx: GateContext): Promise<GateResult> {
  const { scans, fixtures, unreadable, scanFailed, eligible, scanned } = await collectColors(ctx);
  const tally = tallyColorIssues(ctx, scans);
  const issues = [
    ...colorReadIssues("colors", unreadable, "读不到源码，本次颜色扫描不完整"),
    ...colorScanIssues("colors", scanFailed, "源码扫描失败，本次颜色扫描不完整"),
    ...tally.issues,
  ];
  const total = Object.values(tally.counts).reduce((sum, count) => sum + count, 0);
  const incomplete = unreadable.length + scanFailed.length;
  const status = colorStatusOf(incomplete, scanned);
  // 照会只在确有发生时出现：零豁免、零夹具、零失败、零漏扫的仓，report 与改动前逐字节相同。
  return {
    id: "colors",
    title: TITLE,
    blocking: false,
    issues,
    notes: [
      `共 ${String(total)} 处颜色字面量`,
      ...(unreadable.length > 0 ? [colorReadNote(unreadable.length)] : []),
      ...(scanFailed.length > 0 ? [colorScanNote(scanFailed.length)] : []),
      ...(tally.waived > 0 ? [waivedNote(tally.waived)] : []),
      ...(fixtures > 0 ? [fixturesNote(fixtures)] : []),
    ],
    ...(status === undefined ? {} : { status }),
    counts: tally.counts,
    facts: {
      ...tally.counts,
      eligible,
      scanned,
      ...(unreadable.length > 0 ? { unreadable } : {}),
      ...(scanFailed.length > 0 ? { scanFailed } : {}),
      ...(tally.waived > 0 ? { waived: tally.waived } : {}),
      ...(fixtures > 0 ? { fixtures } : {}),
    },
  };
}
