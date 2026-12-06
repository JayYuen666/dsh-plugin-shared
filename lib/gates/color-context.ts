/* oxlint-disable e18e/prefer-static-regex, eslint/complexity, eslint/max-depth, eslint/max-lines, eslint/no-continue, eslint/no-use-before-define, eslint/no-useless-assignment, sonarjs/cognitive-complexity -- 颜色语境是共享同一份行列窗口的单遍词法状态机：字符串 / 括号 / 注释 / 正则互相引用，拆到阈值内只会把状态变量变成参数搬运；正则保持内联可读 */
// lib/gates/color-context.ts —— 颜色字面量所属的声明语境。
//
// 这里回答两个问题，且只回答这两个：
//   1. 颜色落在哪条样式声明 / 哪个 class 宿主里；
//   2. 它是否在 url(...) 或 var(--token, fallback) 里。
//
// 判据按**列号**恢复，而不是看整行：同一行可以同时有 background 与 border-color。
// 字符串只认明确的样式宿主（CSS 属性值、style/className 属性、css/styled/cn 等调用、
// 变量名 style/styles/css 的模板串）；日志、aria、比较、普通字符串一律不认。
// 拿不到语境时返回空串，由调用门决定「不知道就不报」，不回落到整行。

import { applyInterpolationToken, classTokenAt, TAILWIND_COLOR } from "./color-class.ts";
import { afterString, regexLiteralEnd } from "./text.ts";

/** 背景属性（CSS 与 JS 两种写法，外加 bg / bgColor 两个命名别名）。 */
const BACKGROUND_PROPERTIES = new Set([
  "background",
  "background-color",
  "backgroundcolor",
  "background-image",
  "backgroundimage",
  "bg",
  "bgcolor",
]);

/** 会承载颜色的 CSS / JS 属性（含主题自定义属性）。
 *  刻意不写 `border-`、`background-` 这类宽前缀：`border-radius`、`background-position`
 *  里的十六进制串不是颜色，宽前缀会把它们重新算进来。 */
const COLOR_PROPERTIES = new Set([
  "accent-color",
  "accentcolor",
  "backdrop-filter",
  "backdropfilter",
  "background",
  "background-color",
  "background-image",
  "backgroundcolor",
  "backgroundimage",
  "bg",
  "bgcolor",
  "border",
  "border-block",
  "border-block-color",
  "border-block-end",
  "border-block-end-color",
  "border-block-start",
  "border-block-start-color",
  "border-bottom",
  "border-bottom-color",
  "border-color",
  "border-image",
  "border-image-source",
  "border-inline",
  "border-inline-color",
  "border-inline-end",
  "border-inline-end-color",
  "border-inline-start",
  "border-inline-start-color",
  "border-left",
  "border-left-color",
  "border-right",
  "border-right-color",
  "border-top",
  "border-top-color",
  "box-shadow",
  "boxshadow",
  "caret-color",
  "caretcolor",
  "color",
  "column-rule",
  "column-rule-color",
  "columnrule",
  "columnrulecolor",
  "fill",
  "fill-style",
  "fillstyle",
  "filter",
  "flood-color",
  "floodcolor",
  "lighting-color",
  "lightingcolor",
  "mask",
  "mask-image",
  "maskimage",
  "outline",
  "outline-color",
  "outlinecolor",
  "scrollbar-color",
  "scrollbarcolor",
  "shadow-color",
  "shadowcolor",
  "stop-color",
  "stopcolor",
  "stroke",
  "stroke-style",
  "strokestyle",
  "text-decoration",
  "text-decoration-color",
  "text-emphasis",
  "text-emphasis-color",
  "text-fill-color",
  "text-shadow",
  "text-stroke",
  "text-stroke-color",
  "tap-highlight-color",
  "taphighlightcolor",
  "textdecoration",
  "textdecorationcolor",
  "textemphasicolor",
  "textfillcolor",
  "textshadow",
  "textstrokecolor",
  "webkit-tap-highlight-color",
  "webkit-text-fill-color",
  "webkit-text-stroke-color",
  "webkittextfillcolor",
  "webkittextstrokecolor",
]);

/** Canvas 2D 上下文自己的颜色属性；它们不是 `.style` 成员，但仍是明确宿主。 */
const CANVAS_MEMBER_PROPERTIES = new Set(["fillstyle", "strokestyle", "shadowcolor"]);

/** 声明前的关键字：`const background = ...` 这类写法只取变量名。 */
const DECLARATION_KEYWORD =
  /^(?:(?:const|let|var|readonly|public|private|protected|static|declare|export)\s+)+/u;

/** Tailwind 背景 class：bg-[...]，带 variant 前缀（hover:/dark:）或 important 前缀也算。 */
const BACKGROUND_CLASS = /(?:^|:)!?bg-\[|(?:^|:)!?\[background(?:-color|-image)?:/u;

/** 字符串定界符。 */
const QUOTES = "\"'`";

/** 成对定界符的闭合符。 */
const GROUP_CLOSERS = new Map([
  ["(", ")"],
  ["[", "]"],
  ["{", "}"],
]);

/** 明确是「CSS 字符串」的变量名 / 属性名。 */
const CSS_STRING_NAMES = new Set(["css", "style", "styles", "csstext", "styletext"]);

/** 以 `_CSS` / `-styles` 结尾的变量名也是明确的 CSS 字符串宿主（`INSIGHTS_THEME_CSS`、
 *  `ROW_CSS`）；不能只认三个精确名，否则主题 CSS 常量会被当成普通字符串抹掉。 */
const CSS_STRING_NAME = /(?:^|[_-])(?:css|styles?)$/u;

/** 明确是「class 字符串」的属性名。 */
const CLASS_STRING_NAMES = new Set(["class", "classes", "classname", "classnames", "classlist"]);

/** 结果是 CSS 字符串的调用：css`...`、css({...})、styled.div`...`。 */
const CSS_CALLS = new Set(["css", "createglobalstyle", "keyframes", "styled"]);

/** 结果是 class 字符串的调用。 */
const CLASS_CALLS = new Set([
  "cva",
  "classnames",
  "cls",
  "clsx",
  "cn",
  "cx",
  "twjoin",
  "twmerge",
  "tv",
]);

/** 把 props 对象作为参数的 JSX 工厂：对象里的 className / style 仍是样式宿主。
 *  `React.createElement("div", { style: { color: "#fff" } })` 的 createElement
 *  括号不能把对象成员挡掉；普通函数调用的同形对象仍不认。 */
const PROPS_CALLS = new Set(["h", "createelement", "jsx", "jsxs", "jsxdev", "_jsx", "_jsxs"]);

/** JSX 的布尔 / 比较运算符结尾；这些位置后面的引号不是样式宿主。 */
const COMPARISON_END = /(?:===|!==|==|!=|=>|<=|>=|<|>)$/u;

/** 颜色所属的语境。 */
export interface ColorContext {
  /** 声明属性名；拿不到时为空串。CSS 自定义属性保留 `--` 前缀。 */
  readonly property: string;
  /** 命中的 Tailwind 颜色 class token；不是 class 语境时为 null。 */
  readonly classToken: string | null;
}

/** 空的语境。 */
function emptyContext(): ColorContext {
  return { property: "", classToken: null };
}

/** 属性名归一化：去转义、去声明关键字、取最后一个成员 / 下标、去包裹引号。
 *
 *  带点的引号键（`"meta.background"`）保留点，因为它是**一个**键名，
 *  不是 `meta` 的 `background` 成员；`props?.backgroundColor` 则取成员。 */
export function normalizeProperty(raw: string): string {
  let text = raw.replaceAll(/\\[nrt]/gu, " ").trim();
  if (text.length === 0) {
    return "";
  }
  const quoted = /^["'`](?<quoted>.*)["'`]$/u.exec(text);
  if (quoted !== null) {
    return (quoted.groups?.["quoted"] ?? "").trim();
  }
  text = text.replace(DECLARATION_KEYWORD, "").trim();
  // `style["backgroundColor"]` / `style[0]`：取括号里的键。
  const bracket = /\[["'`]?(?<key>[^"'`\]]+)["'`]?\]\s*$/u.exec(text);
  if (bracket !== null) {
    text = (bracket.groups?.["key"] ?? "").trim();
  }
  // 取最后一个成员 / 空白之后的部分；`<Box bg`、`a { background` 都落到最后一个词。
  const boundary = Math.max(
    text.lastIndexOf(" "),
    text.lastIndexOf("\t"),
    text.lastIndexOf("\n"),
    text.lastIndexOf("\r"),
    text.lastIndexOf("{"),
    text.lastIndexOf("}"),
    text.lastIndexOf(";"),
    text.lastIndexOf(","),
  );
  text = text.slice(boundary + 1);
  const dot = text.lastIndexOf(".");
  if (dot !== -1 && !text.startsWith("--")) {
    text = text.slice(dot + 1);
  }
  return text.replaceAll(/^["'`]|["'`]$/gu, "").trim();
}

/** 把 JSX / JS 的 camelCase 样式键还原成 CSS 的 kebab 形式。
 *  `borderColor` → `border-color`，`backgroundImage` → `background-image`；
 *  `normalizeProperty` 保留原样给报告用，这里只在查表时别名。 */
function kebabProperty(property: string): string {
  return property.replaceAll(/[A-Z]/gu, (char) => `-${char.toLowerCase()}`);
}

/** 去掉 `-webkit-` / `-moz-` / `-ms-` / `-o-` 厂商前缀后再查属性表。 */
function unprefixedProperty(property: string): string {
  return property.replace(/^-(?:webkit|moz|ms|o)-/u, "");
}

/** 是否背景属性。 */
export function isBackgroundProperty(property: string): boolean {
  const lower = property.toLowerCase();
  return (
    BACKGROUND_PROPERTIES.has(lower) ||
    BACKGROUND_PROPERTIES.has(unprefixedProperty(lower)) ||
    BACKGROUND_PROPERTIES.has(unprefixedProperty(kebabProperty(property)))
  );
}

/** 是否承载颜色的属性；主题自定义属性（`--*`）也算。 */
export function isColorProperty(property: string): boolean {
  const lower = property.toLowerCase();
  return (
    lower.startsWith("--") ||
    lower.startsWith("$") ||
    COLOR_PROPERTIES.has(lower) ||
    COLOR_PROPERTIES.has(unprefixedProperty(lower)) ||
    COLOR_PROPERTIES.has(unprefixedProperty(kebabProperty(property)))
  );
}

/** 是否 CSS 自定义属性（主题定义）。 */
export function isThemeDefinitionProperty(property: string): boolean {
  // `--*` 是 CSS 自定义属性，`$*` 是 SCSS 变量；两者都是主题定义，不是业务字面量。
  return property.startsWith("--") || property.startsWith("$");
}

/** 颜色语境是否是「样式语境」；日志 / aria / 普通字符串在这里被挡掉。 */
export function isColorContext(context: ColorContext): boolean {
  if (context.classToken !== null) {
    return context.classToken.length > 0;
  }
  return context.property.length > 0 && isColorProperty(context.property);
}

/** 一行里的字符串跨度；`contentStart` 是开引号之后，`end` 是闭引号之后（未闭合为行尾）。 */
interface StringSpan {
  readonly start: number;
  readonly contentStart: number;
  readonly end: number;
  readonly quote: string;
}

/** 扫出一行里的所有字符串跨度；模板串按整段处理（不解析 `${}`）。 */
function stringSpans(text: string): StringSpan[] {
  const spans: StringSpan[] = [];
  for (let index = 0; index < text.length; index += 1) {
    const char = text.charAt(index);
    if (!QUOTES.includes(char)) {
      continue;
    }
    const end = afterString(text, index + 1, char);
    spans.push({ start: index, contentStart: index + 1, end, quote: char });
    index = end - 1;
  }
  return spans;
}

/** `index` 落在哪个字符串里；不在字符串里返回 null。 */
function stringAt(text: string, index: number): StringSpan | null {
  for (const span of stringSpans(text)) {
    if (index >= span.contentStart && index < span.end) {
      return span;
    }
  }
  return null;
}

/** `index` 是否落在字符串 / 模板的内容里（不含引号本身）。命名颜色在
 *  裸标识符位置可能是变量（`{ color: red }`），只有字符串内容或 CSS 文件
 *  的裸值才是 CSS 关键字。 */
export function isStringContentAt(text: string, index: number): boolean {
  return stringAt(text, index) !== null;
}

/** `index` 是否落在单/双引号字符串里（模板串的内容不算）。
 *  用来区分 `image("red")` 的 URL 字符串与 `linear-gradient(red, blue)` 的
 *  CSS 模板内容；两者的 `isStringContentAt` 都是 true。 */
export function isQuotedContentAt(text: string, index: number): boolean {
  const span = stringAt(text, index);
  return span !== null && span.quote !== "`";
}

/** 颜色 token 是否落在某个样式宿主的内容面里：单行字符串，或跨行模板串。
 *  多行模板不能只看当前行——模板内容行在 `isStringContentAt` 眼里是裸文本，
 *  但它的宿主声明在模板起点；这里把两种情况合起来。 */
export function isStyleTextAt(
  lines: readonly string[],
  lineIndex: number,
  column: number,
): boolean {
  const line = lines[lineIndex] ?? "";
  if (isStringContentAt(line, Math.max(0, column - 1))) {
    return true;
  }
  return templateContextOf(lines, lineIndex, column) !== null;
}

/** 一段文本里最后一个声明的属性名与分隔符位置（分隔符是 `:` 或 `=` 的下标）。 */
interface DeclarationStart {
  readonly property: string;
  readonly separator: number;
}

/** 从后往前找声明起点：只认当前声明段的**第一个**分隔符，逗号只在「后面确实是新属性」时
 *  才截断。`background: #fff, #000` 的第二个颜色仍归 background，而对象字面量里的
 *  `other: "#fff"` 归 other。 */
function declarationBefore(text: string, index = text.length): DeclarationStart {
  const safeIndex = Number.isFinite(index)
    ? Math.min(Math.max(0, index), text.length)
    : text.length;
  const spans = stringSpans(text);
  let depth = 0;
  let boundary = 0;
  let cursor = safeIndex - 1;
  // 从后往前扫描时 spans 也只需从后往前看；每遇到一个字符串就整段跳过，
  // 不能在每个字符上 `find` 全部跨度（长行、多引号时是平方级）。
  let spanIndex = spans.length - 1;
  while (cursor >= 0) {
    while (spanIndex >= 0 && (spans[spanIndex]?.start ?? -1) > cursor) {
      spanIndex -= 1;
    }
    const span = spans[spanIndex];
    if (span !== undefined && cursor >= span.start && cursor < span.end) {
      cursor = span.start - 1;
      spanIndex -= 1;
      continue;
    }
    const char = text.charAt(cursor);
    if (char === ")" || char === "]") {
      depth += 1;
      cursor -= 1;
      continue;
    }
    if (char === "(" || char === "[") {
      depth = Math.max(0, depth - 1);
      cursor -= 1;
      continue;
    }
    if (char === "}" || char === "{") {
      if (depth === 0) {
        boundary = cursor + 1;
        break;
      }
      depth = Math.max(0, depth - 1);
      cursor -= 1;
      continue;
    }
    if (char === ";" && depth === 0) {
      boundary = cursor + 1;
      break;
    }
    if (char === "," && depth === 0) {
      const segment = text.slice(cursor + 1, safeIndex);
      if (isPropertySegment(segment)) {
        boundary = cursor + 1;
        break;
      }
      cursor -= 1;
      continue;
    }
    if ((char === ":" || char === "=") && depth === 0 && !isOperatorSeparator(text, cursor)) {
      if (char === ":" && isTernaryColon(text, cursor)) {
        cursor -= 1;
        continue;
      }
      const raw =
        char === "="
          ? text
              .slice(boundary, cursor)
              .replace(/(?:\?\?|\|\||&&|[-+*/])$/u, "")
              .trimEnd()
          : text.slice(boundary, cursor);
      const property = propertyFromRaw(raw);
      if (property.length > 0) {
        return { property, separator: cursor };
      }
    }
    cursor -= 1;
  }
  return { property: "", separator: -1 };
}

/** `text` 里最后一个声明的属性名；没有声明时为空串。 */
function propertyBefore(text: string): string {
  return declarationBefore(text).property;
}

/** 嵌套模板值的声明前缀：`color: ${` / `${`background: ` 里的 `${` 与反引号
 *  会先被 declarationBefore 当成代码边界；换成等长空格后，冒号前的属性名
 *  仍按原列宽可读。 */
function propertyBeforeNested(text: string): string {
  return propertyBefore(text.replaceAll(/\$\{|`/gu, " "));
}

/** 文本里是否有未闭合的调用括号：函数参数里的三元 / 拼接不能把外层
 *  样式属性当成颜色宿主。字符串里的括号不参与。 */
/** 文本末尾是否还在一个未闭合的 JSX 开始标签里。函数调用参数里的 JSX
 *  不能因为外层 `render(` 的括号把 style / className 属性值挡住；标签名后
 *  的泛型实参 `<Props>` 不能当成标签结束。 */
function jsxTagOpenAt(text: string, open: number): boolean {
  let depth = 0;
  for (let index = open + 1; index < text.length; index += 1) {
    const char = text.charAt(index);
    if (QUOTES.includes(char)) {
      index = afterString(text, index + 1, char) - 1;
    } else if (char === "<" && /[\w$>]/u.test(text.charAt(index - 1))) {
      // 类型实参里的 `<Props<() => void>>`：前一个字符是标识符 / 已闭合的
      // 类型实参，才按嵌套深度计；比较表达式 `a < c` 前的空白不算。
      depth += 1;
    } else if (char === ">" && text.charAt(index - 1) !== "=" && depth > 0) {
      depth -= 1;
    } else if (char === ">" && text.charAt(index - 1) !== "=" && depth === 0) {
      return false;
    }
  }
  return true;
}

/** 标签名后紧跟的字符是否可能是 JSX 标签的一部分：`<b,` / `<b &&` 是
 *  比较表达式而不是 JSX；`<Component<Props>` 的泛型实参、属性前的空白、
 *  自闭合 `/ >` 都放行。 */
function jsxTagAdmissible(text: string, nameEnd: number): boolean {
  let index = nameEnd;
  while (index < text.length && /\s/u.test(text.charAt(index))) {
    index += 1;
  }
  if (index >= text.length) {
    return true;
  }
  const char = text.charAt(index);
  if (char === ">") {
    return true;
  }
  if (char === "<") {
    return true;
  }
  if (char === "/") {
    let next = index + 1;
    while (next < text.length && /\s/u.test(text.charAt(next))) {
      next += 1;
    }
    return text.charAt(next) === ">";
  }
  return !/[{(=,)\]}+*%?:&|!~]/u.test(char);
}

function hasOpenJsxTag(text: string): boolean {
  if (!text.includes("<")) {
    return false;
  }
  // 从右往左找最近一个 JSX 开始标签，而不是简单比较最后一个 `<` / `>`：
  // `<Component<Props> style={...} />` 的 `>` 先结束的是泛型实参，标签本身
  // 仍未结束；只比较最后两个符号会把它误判成已闭合。从左往右逐个试，
  // 已闭合的 `<div>` 会让位给后面仍未闭合的 `<span`。
  for (let index = 0; index < text.length; index += 1) {
    const char = text.charAt(index);
    if (QUOTES.includes(char)) {
      index = afterString(text, index + 1, char) - 1;
    } else if (char === "<") {
      const name = /^[A-Za-z][\w:.-]*/u.exec(text.slice(index + 1));
      if (
        name !== null &&
        jsxTagAdmissible(text, index + 1 + name[0].length) &&
        jsxTagOpenAt(text, index)
      ) {
        return true;
      }
    }
  }
  return false;
}

function hasUnclosedParenthesis(text: string): boolean {
  if (!text.includes("(") && !text.includes("<")) {
    return false;
  }
  const stack: boolean[] = [];
  for (let index = 0; index < text.length; index += 1) {
    const char = text.charAt(index);
    if (QUOTES.includes(char)) {
      index = afterString(text, index + 1, char) - 1;
    } else if (char === "(") {
      // 只有调用 / 成员调用的括号算「函数参数」；样式值里的分组括号
      // （`background: (cond ? ...)`）不算，否则会把条件值误挡掉。
      const { call, name } = callOpenAt(text, index);
      const lastName = name.split(".").at(-1) ?? name;
      const cssCall =
        hostForCall(name).kind === "css" ||
        PROPS_CALLS.has(lastName) ||
        (call && name.length === 0 && /(?:^|[^\w$.])styled\b/u.test(text.slice(0, index)));
      // 函数参数里直接写的 JSX 元素：`render(<div style={{ color: "…" }} />)`。
      // 只有当前仍未闭合的开始标签（右侧没有 `>`）才放行，已闭合元素后面的
      // 普通参数仍按调用参数挡住。
      const jsxOpen = hasOpenJsxTag(text.slice(index + 1));
      stack.push(call && !cssCall && !jsxOpen);
    } else if (char === ")") {
      stack.pop();
    }
  }
  return stack.includes(true);
}

/** 从属性名半段取出属性名；类型标注 `const background: string =` 取冒号前的部分。
 *  只在**最后一个声明段**里找类型标注冒号，不能把上一条声明的 `border-color:` 当成本条。 */
function propertyFromRaw(raw: string): string {
  // `el.dataset.color` 是 data 属性，不是 CSS 属性；不能按末尾的 `color` 认成样式。
  if (raw.includes("dataset") && /(?:^|[^\w$])dataset\s*(?:\.|\?\.|\[)/u.test(raw)) {
    return "";
  }
  // 只在确实出现成员 / 下标访问时跑这两条正则；普通对象键与 CSS 声明没有
  // 点或方括号，不在热路径上为它们付代价。
  if (raw.includes(".") || raw.includes("[")) {
    // `foo.color = "#fff"` / `foo.backgroundColor = "#fff"` 是普通成员赋值，不是
    // 明确样式宿主；只有 `.style` / `.styles` / `.css` 接收者（或直接的对象键 /
    // CSS 声明）才继续认。Canvas 的 `fillStyle` / `strokeStyle` / `shadowColor`
    // 是明确的 2D 上下文属性，作为例外保留。
    const member =
      /(?:^|[^\w$])(?<receiver>[\w$]+(?:\s*(?:\?\.|\.)\s*[\w$]+)*)\s*(?:\?\.|\.)\s*(?<key>[\w$-]+)\s*$/u.exec(
        raw,
      );
    if (member !== null) {
      const receiver = member.groups?.["receiver"]?.trim().toLowerCase() ?? "";
      const rawKey = normalizeProperty(member.groups?.["key"] ?? "");
      const key = rawKey.toLowerCase();
      if (
        isColorProperty(rawKey) &&
        !CANVAS_MEMBER_PROPERTIES.has(key) &&
        !/(?:^|\.)(?:style|styles|css)$/u.test(receiver)
      ) {
        return "";
      }
    }
    // `foo["color"]` / `foo["backgroundColor"]` 同理；`style["color"]` /
    // `el.style["color"]` 仍放行。
    const bracket =
      /(?:^|[^\w$])(?<receiver>[\w$]+(?:\s*(?:\?\.|\.)\s*[\w$]+)*)\s*\[\s*["'`](?<key>[\w$-]+)["'`]\s*\]\s*$/iu.exec(
        raw,
      );
    if (bracket !== null) {
      const receiver = bracket.groups?.["receiver"]?.trim().toLowerCase() ?? "";
      const rawKey = normalizeProperty(bracket.groups?.["key"] ?? "");
      const key = rawKey.toLowerCase();
      if (
        isColorProperty(rawKey) &&
        !CANVAS_MEMBER_PROPERTIES.has(key) &&
        !/(?:^|\.)(?:style|styles|css)$/u.test(receiver)
      ) {
        return "";
      }
    }
  }
  const boundary = Math.max(
    raw.lastIndexOf(";"),
    raw.lastIndexOf("{"),
    raw.lastIndexOf("}"),
    raw.lastIndexOf(","),
  );
  const segment = raw.slice(boundary + 1);
  const colon = topLevelSeparator(segment, ":");
  if (colon !== -1) {
    return normalizeProperty(segment.slice(0, colon));
  }
  return normalizeProperty(raw);
}

/** 找 `text` 里第一个顶层的 `token`（跳过字符串与括号内部）。 */
function topLevelSeparator(text: string, token: ":" | "="): number {
  let depth = 0;
  for (let index = 0; index < text.length; index += 1) {
    const char = text.charAt(index);
    if (QUOTES.includes(char)) {
      index = afterString(text, index + 1, char) - 1;
    } else if (char === "(" || char === "[") {
      depth += 1;
    } else if (char === ")" || char === "]") {
      depth = Math.max(0, depth - 1);
    } else if (char === token && depth === 0) {
      return index;
    }
  }
  return -1;
}

/** 分隔符是否是 `===` / `!==` / `=>` / `<=` / `>=` / 复合赋值的一部分。
 *  颜色出现在比较或箭头右侧时不是声明。 */
function isOperatorSeparator(text: string, index: number): boolean {
  const previous = text.charAt(index - 1);
  const next = text.charAt(index + 1);
  // `+=` / `||=` / `??=` 是复合赋值，不是比较运算；它左边的属性名仍要归位。
  if (text.charAt(index) === "=" && /[+\-*/%&|?]/u.test(previous) && next !== "=") {
    return false;
  }
  return (
    previous === "=" ||
    previous === "!" ||
    previous === "<" ||
    previous === ">" ||
    previous === "+" ||
    previous === "-" ||
    previous === "*" ||
    previous === "/" ||
    previous === "%" ||
    previous === "&" ||
    previous === "|" ||
    previous === "^" ||
    previous === "?" ||
    next === "=" ||
    next === ">"
  );
}

/** 顶层 `?` 是否让当前 `:` 成为三元表达式的一部分（不是声明分隔符）。 */
function isTernaryColon(text: string, colon: number): boolean {
  // `?` 必须与冒号处在同一层括号 / 方括号 / 花括号里才算这一层的三元符。
  // 只看圆括号深度会把 `cond ? { background: "#fff" } : ...` 的对象成员冒号
  // 当成三元冒号：`?` 在对象外层，`background:` 在内层，二者不是同一层。
  let parentheses = 0;
  let brackets = 0;
  let braces = 0;
  const questionDepths: string[] = [];
  for (let index = 0; index < colon; index += 1) {
    const char = text.charAt(index);
    if (QUOTES.includes(char)) {
      index = afterString(text, index + 1, char) - 1;
    } else if (char === "(") {
      parentheses += 1;
    } else if (char === ")") {
      parentheses = Math.max(0, parentheses - 1);
    } else if (char === "[") {
      brackets += 1;
    } else if (char === "]") {
      brackets = Math.max(0, brackets - 1);
    } else if (char === "{") {
      braces += 1;
    } else if (char === "}") {
      braces = Math.max(0, braces - 1);
    } else if (char === "?" && text.charAt(index + 1) !== "?" && text.charAt(index + 1) !== ".") {
      questionDepths.push(`${String(parentheses)}/${String(brackets)}/${String(braces)}`);
    }
  }
  const colonDepth = `${String(parentheses)}/${String(brackets)}/${String(braces)}`;
  return questionDepths.filter((depth) => depth === colonDepth).length % 2 === 1;
}

/** 逗号后面的半段是否已经是新属性 / 新语句，而不是同一值的下一层。
 *  `background: #fff, #000` 的 `#000` 是值；`{ background: 1, other: "#fff" }` 的
 *  `other:` 是新属性；`..., ...other("#fff")` 的展开是新语句。 */
function isPropertySegment(segment: string): boolean {
  const text = segment.trim();
  if (text.length === 0) {
    return false;
  }
  if (text.startsWith("...")) {
    return true;
  }
  if (
    /^(?:const|let|var|return|if|for|while|switch|throw|function|class|export|import|await|yield|new|delete|typeof|void|do|else|case)\b/u.test(
      text,
    )
  ) {
    return true;
  }
  if (/^[\w$.[\]"'`-]+\s*:/u.test(text) || /^[\w$.[\]"'`-]+\s*=/u.test(text)) {
    return true;
  }
  return false;
}

/** 字符串宿主：CSS 片段、class 列表、或普通颜色属性值。 */
type StringHost =
  | { readonly kind: "class" }
  | { readonly kind: "css" }
  | { readonly kind: "none" }
  | { readonly kind: "property"; readonly property: string };

/** 根据属性名判断字符串宿主。 */
function hostForProperty(property: string): StringHost {
  const lower = property.toLowerCase();
  if (CSS_STRING_NAMES.has(lower) || CSS_STRING_NAME.test(lower)) {
    return { kind: "css" };
  }
  if (CLASS_STRING_NAMES.has(lower)) {
    return { kind: "class" };
  }
  if (isColorProperty(property)) {
    return { kind: "property", property };
  }
  return { kind: "none" };
}

/** `(` 之前最后一个调用名；`cn(` 返回 `cn`，`classList.add(` 返回 `classlist.add`。 */
function callNameBefore(text: string): string {
  const open = text.lastIndexOf("(");
  if (open === -1) {
    return "";
  }
  let start = open;
  while (start > 0 && /[\w$.[\]'"`-]/u.test(text.charAt(start - 1))) {
    start -= 1;
  }
  // 数组 / 解构前缀的 `[` 不是调用名的一部分：`[cn("…")]` 的调用名是 `cn`。
  return text.slice(start, open).replace(/^\[+/u, "").toLowerCase();
}

/** 从 `>` 反向找与之配对的泛型实参 `<`；`=>` 不参与配对。 */
function matchingGenericStart(text: string, close: number): number {
  if (close < 0 || text.charAt(close) !== ">" || text.charAt(close - 1) === "=") {
    return -1;
  }
  let depth = 0;
  for (let index = close; index >= 0; index -= 1) {
    const char = text.charAt(index);
    if (char === ">") {
      depth += 1;
    } else if (char === "<") {
      depth -= 1;
      if (depth === 0) {
        return index;
      }
    }
  }
  return -1;
}

/** 泛型实参前面的调用名：`foo<Props>(`、`styled(Component)<Props>(`。 */
function genericCallName(text: string, genericStart: number): string {
  const prefix = text.slice(0, genericStart);
  const styledAt = prefix.lastIndexOf("styled");
  const styled =
    styledAt === -1 ? undefined : /^styled(?:\.[\w$]+)*/u.exec(prefix.slice(styledAt))?.[0];
  const afterStyled = styled === undefined ? "" : prefix.slice(styledAt + styled.length).trim();
  if (styled !== undefined && /^(?:\([^)]*\)|\.[\w$]+)*$/u.test(afterStyled)) {
    return styled.toLowerCase();
  }
  const open = prefix.lastIndexOf("(");
  if (open !== -1) {
    return callNameBefore(`${prefix.slice(0, open).trimEnd()}(`);
  }
  return callNameBefore(`${prefix.trimEnd()}(`);
}

/** 判断 `(` 是不是调用及其名字；泛型调用的 `(` 前是 `>`，不能当成分组括号。 */
function callOpenAt(text: string, open: number): { call: boolean; name: string } {
  let previous = open - 1;
  while (previous >= 0 && /\s/u.test(text.charAt(previous))) {
    previous -= 1;
  }
  if (previous < 0) {
    return { call: false, name: "" };
  }
  const char = text.charAt(previous);
  if (char === ">") {
    const start = matchingGenericStart(text, previous);
    if (start < 0) {
      return { call: false, name: "" };
    }
    let before = start - 1;
    while (before >= 0 && /\s/u.test(text.charAt(before))) {
      before -= 1;
    }
    if (before < 0 || !/[\w$.)\]]/u.test(text.charAt(before))) {
      return { call: false, name: "" };
    }
    const name = genericCallName(text, start);
    return { call: name.length > 0, name };
  }
  if (!/[\w$.)\]]/u.test(char)) {
    return { call: false, name: "" };
  }
  return { call: true, name: callNameBefore(text.slice(0, open + 1)) };
}

/** 根据调用名判断字符串宿主。 */
function hostForCall(name: string): StringHost {
  const last = name.split(".").at(-1) ?? name;
  if (
    CLASS_CALLS.has(last) ||
    name.endsWith("classlist.add") ||
    name.endsWith("classlist.toggle")
  ) {
    return { kind: "class" };
  }
  if (CSS_CALLS.has(last) || name.startsWith("styled.") || name.startsWith("styled(")) {
    return { kind: "css" };
  }
  return { kind: "none" };
}

/** 找到引号前最近一个未闭合的 `(`；只用于跨行 CSS-in-JS 的直接参数字符串。
 *  最近一层是 `css(` / `cn(` / `styled.div(` 时返回对应宿主；遇到 `{`、`[`、
 *  右括号或非直接参数（中间已有右括号）返回 none，避免把对象字面量里的普通字符串
 *  当成 CSS。窗口限制在引号前 1 KiB，既够跨几行，又不会为每个字符串回看整份源码。 */
function openCallHost(text: string, quoteIndex: number): StringHost {
  const windowStart = Math.max(0, quoteIndex - 1024);
  const window = text.slice(windowStart, quoteIndex);
  const open = window.lastIndexOf("(");
  if (open === -1) {
    return { kind: "none" };
  }
  const afterOpen = window.slice(open + 1);
  if (/[)\]}{[]/u.test(afterOpen)) {
    return { kind: "none" };
  }
  // 括号本身必须不在字符串里：`const s = "(";\n  "ordinary"` 的最近 `(` 只是文本。
  if (stringSpans(window).some((span) => open >= span.start && open < span.end)) {
    return { kind: "none" };
  }
  return hostForCall(callOpenAt(window, open).name);
}

/** 取最近一个未闭合调用（`css(` / `cn(`）的宿主；调用参数里已经出现对象 /
 *  数组边界时不算：`css({ title: "..." })` 的字符串是对象成员，不是 CSS 值。 */
function callHostAt(text: string): StringHost {
  if (!text.includes("(")) {
    return { kind: "none" };
  }
  const open = text.lastIndexOf("(");
  if (open === -1) {
    return { kind: "none" };
  }
  const host = hostForCall(callOpenAt(text, open).name);
  if (host.kind === "none") {
    return host;
  }
  // class 调用（尤其 cva）允许对象参数：`cva({ base: "bg-[#fff]" })` 的
  // 字符串就是 class 值。CSS 调用则不行：`css({ title: "background:…" })`
  // 的字符串是对象成员，不是 CSS 值。
  if (host.kind === "class") {
    return host;
  }
  if (/[)\]}{[]/u.test(text.slice(open + 1))) {
    return { kind: "none" };
  }
  return host;
}

/** 当前行引号前是空白时，向上找最近的赋值名（跨行的 `const THEME_CSS =\n[`）。 */
function previousAssignmentLine(code: string, index: number): string {
  const lineStart = code.lastIndexOf("\n", index) + 1;
  if (code.slice(lineStart, index).trim().length > 0) {
    return "";
  }
  let end = lineStart - 1;
  for (let guard = 0; guard < 16 && end >= 0; guard += 1) {
    const start = code.lastIndexOf("\n", end - 1) + 1;
    const line = code.slice(start, end);
    if (line.trim().length > 0) {
      return line;
    }
    end = start - 1;
  }
  return "";
}

/** 跨行宿主：赋值号换行、`className={` 换行与 `css(\n "…")` 直接参数。
 *  只在当前行引号前没有任何代码时调用；返回 none 表示不是跨行样式宿主。 */
function crossLineHost(text: string, quoteIndex: number, sourcePrefix: string): StringHost {
  const separator = sourcePrefix.length > 0 && !sourcePrefix.endsWith("\n") ? "\n" : "";
  const lineStart = text.lastIndexOf("\n", quoteIndex - 1) + 1;
  const lineText = text.slice(lineStart, quoteIndex);
  const fullPrefix = sourcePrefix.length > 0 ? sourcePrefix + separator + lineText : lineText;
  const quoteAt = fullPrefix.length;
  // 赋值号后换行的直接值：`const background =\n  "#fff"` / `const style =\n
  // "background:#fff"`。上一行以 `=` 结尾且变量名是样式宿主时，字符串仍是
  // 该属性的值；`const x = foo(\n "…")` 的上一行不以 `=` 结尾，不会被收进来。
  const assignmentLine = previousAssignmentLine(fullPrefix, quoteAt);
  const assignmentEnd = assignmentLine.trimEnd();
  if (assignmentEnd.endsWith("=")) {
    const assigned = hostForProperty(propertyBefore(assignmentEnd));
    if (assigned.kind !== "none") {
      return assigned;
    }
  }
  // 值换行后的对象成员 / CSS 声明：`background:\n  "#fff"`、`style={{\n
  // background: "#fff"`。上一行以冒号收尾时，属性名就是宿主；非样式的对象键
  // （`title:`）仍返回 none，字符串继续按普通文本抹空。
  if (assignmentEnd.endsWith(":")) {
    const assigned = hostForProperty(propertyBefore(assignmentEnd));
    if (assigned.kind !== "none") {
      return assigned;
    }
  }
  // 条件 / 拼接值换行：`background: ok ?\n  "#fff"`、`style: prefix +\n "…"`。
  if (/(?:&&|\|\||\?\?|[?+*/])\s*$/u.test(assignmentEnd)) {
    const base = assignmentEnd.replace(/(?:&&|\|\||\?\?|[?+*/])\s*$/u, "").trimEnd();
    const assigned = hostForProperty(propertyBefore(base));
    if (assigned.kind !== "none") {
      return assigned;
    }
  }
  // `className={\n  "bg-[#fff]"\n}`：JSX 属性值跨行时上一行以 `={` 收尾。
  const jsxOpen = /(?:^|[^\w$])(?<name>[\w$.[\]"'`-]+)\s*=\s*\{$/u.exec(assignmentEnd);
  if (jsxOpen !== null) {
    const assigned = hostForProperty(normalizeProperty(jsxOpen.groups?.["name"] ?? ""));
    if (assigned.kind !== "none") {
      return assigned;
    }
  }
  // 标签模板在标签链后换行：`styled.div\n`…`` / `css\n`…``。
  if (text.charAt(quoteIndex) === "`") {
    const tagHost = templateTagHost(fullPrefix.slice(0, quoteAt), "`");
    if (tagHost.kind === "css") {
      return tagHost;
    }
  }
  // 跨行的 class 调用参数：`cn([\n  "bg-[#fff]"\n])`、`clsx({\n
  // "bg-[#fff]": cond\n})`、`tv({\n  base: "bg-[#fff]"\n})`。最近一个
  // 未闭合调用是 class 宿主时，对象 / 数组边界不改变它是 class 值的事实；
  // CSS 调用（`css({ title: … })`）仍由 callHostAt 的边界判据拒绝。
  const classCall = callHostAt(fullPrefix.slice(0, quoteAt));
  if (classCall.kind === "class") {
    return classCall;
  }
  return openCallHost(fullPrefix, quoteAt);
}

/** DOM 命令式样式赋值：`el.style.setProperty("background", "…")` 的第二个参数、
 *  `el.setAttribute("style", "…")` 的第二个参数。只认字符串字面量的属性名。 */
function imperativeStyleHost(before: string): StringHost {
  const setProperty =
    /(?:^|[^\w$])setProperty\s*\(\s*(?:"(?<dq>[^"]*)"|'(?<sq>[^']*)'|`(?<tq>[^`]*)`)\s*,/u.exec(
      before,
    );
  if (setProperty !== null) {
    return hostForProperty(
      normalizeProperty(
        setProperty.groups?.["tq"] ??
          setProperty.groups?.["dq"] ??
          setProperty.groups?.["sq"] ??
          "",
      ),
    );
  }
  if (/(?:^|[^\w$])setAttribute\s*\(\s*(?:"style"|'style'|`style`)\s*,/u.test(before)) {
    return { kind: "css" };
  }
  if (
    /(?:^|[^\w$])setAttribute\s*\(\s*(?:"class"|'class'|`class`|"className"|'className'|`className`)\s*,/u.test(
      before,
    )
  ) {
    return { kind: "class" };
  }
  // Canvas 渐变：`gradient.addColorStop(0, "#fff")` 的第二个参数是色标。
  if (/(?:^|[^\w$])addColorStop\s*\([^,]*,\s*$/u.test(before)) {
    return { kind: "property", property: "stop-color" };
  }
  // 命令式 SVG / 颜色属性：`setAttribute("fill", "#fff")`。属性名必须是
  // 已知颜色属性，`setAttribute("title", …)` 仍然不是样式宿主。
  const attribute =
    /(?:^|[^\w$])setAttribute\s*\(\s*(?:"(?<dq>[^"]*)"|'(?<sq>[^']*)'|`(?<tq>[^`]*)`)\s*,/u.exec(
      before,
    );
  if (attribute !== null) {
    return hostForProperty(
      normalizeProperty(
        attribute.groups?.["tq"] ?? attribute.groups?.["dq"] ?? attribute.groups?.["sq"] ?? "",
      ),
    );
  }
  // `Object.assign(el.style, { color: "#fff" })`：值仍是 style 对象的成员。
  if (
    /(?:^|[^\w$])Object\s*\.\s*assign\s*\(\s*[\w$.[\]"']+\.style\s*,/u.test(before) &&
    /\{/u.test(before)
  ) {
    return hostForProperty(propertyBefore(before));
  }
  // `React.cloneElement(el, { style: { color: "#fff" } })`：cloneElement 的
  // props 里显式 style 对象，语义等同 JSX 的 style 属性。
  if (
    /(?:^|[^\w$])(?:React\s*\.\s*)?cloneElement\s*\(/u.test(before) &&
    /\bstyle\s*:\s*\{/u.test(before)
  ) {
    return hostForProperty(propertyBefore(before));
  }
  return { kind: "none" };
}

/** 仍在 class 调用参数里的字符串：`tv({ base: "bg-[#fff]" })`、
 *  `cva({ variants: { color: { primary: "…" } } })`、`cn(compact({ x: "…" }))`
 *  这类对象值 / 嵌套参数。只认最近的未闭合调用确实是 class 宿主；
 *  `cn(foo("…"))` 的最近调用是 foo，不会误收。 */
function openClassCallHost(text: string): StringHost {
  const open = text.lastIndexOf("(");
  if (open === -1) {
    return { kind: "none" };
  }
  const { name } = callOpenAt(text, open);
  if (hostForCall(name).kind !== "class") {
    return { kind: "none" };
  }
  let depth = 0;
  for (let index = open; index < text.length; index += 1) {
    const char = text.charAt(index);
    if (char === "(") {
      depth += 1;
    } else if (char === ")") {
      depth -= 1;
      if (depth <= 0) {
        return { kind: "none" };
      }
    }
  }
  return { kind: "class" };
}

/** JSX 条件表达式里的宿主：`className={active ? "…" : …}` / `{active && …}`。 */
function jsxAssignmentHost(before: string): StringHost {
  const match = /(?:^|[^\w$])(?<name>[\w$.[\]"'`-]+)\s*=\s*\{[^{}]*$/u.exec(before);
  if (match === null) {
    return { kind: "none" };
  }
  return hostForProperty(normalizeProperty(match.groups?.["name"] ?? ""));
}

/** JSX 的 `<style>{`...`}</style>` / `<style jsx>{"..."}</style>` 是 CSS 宿主；
 *  只认 style 标签，不认 `style=` 属性（属性由 stringHostAt 的 property 分支处理）。 */
function isStyleTagHost(trimmed: string): boolean {
  return /<\/?style\b[^>]*>\s*\{?$/iu.test(trimmed);
}

/** 去掉括号 / 花括号 / 方括号组的内容（保留组外标识符），用于识别
 *  `styled.div.attrs({ onClick: () => {} })\`` 这类嵌套参数的标签前缀。
 *  组内容里即使有 `styled` 字样也不会被当成链的一部分。 */
function stripTagGroups(text: string): string {
  let output = "";
  for (let index = 0; index < text.length; index += 1) {
    const char = text.charAt(index);
    if (QUOTES.includes(char)) {
      index = afterString(text, index + 1, char) - 1;
      output += " ";
      continue;
    }
    if (char === "(" || char === "[" || char === "{") {
      const close = GROUP_CLOSERS.get(char) ?? "";
      let depth = 1;
      let cursor = index + 1;
      while (cursor < text.length && depth > 0) {
        const inner = text.charAt(cursor);
        if (QUOTES.includes(inner)) {
          cursor = afterString(text, cursor + 1, inner);
          continue;
        }
        if (inner === char) {
          depth += 1;
        } else if (inner === close) {
          depth -= 1;
        }
        cursor += 1;
      }
      index = cursor - 1;
      continue;
    }
    output += char;
  }
  let stripped = output;
  // 单次替换会把嵌套标签拼回新的 `<...`；循环到稳定并删掉残留尖括号，
  // 否则 CodeQL 的 incomplete-multi-character-sanitization 会认为标签仍可重组。
  for (;;) {
    const next = stripped.replaceAll(/<[^<>]*>/gu, "");
    if (next === stripped) {
      break;
    }
    stripped = next;
  }
  return stripped.replaceAll(/[<>]/gu, "");
}

/** 当前反引号是否落在另一个 CSS 模板的 `${...}` 里；返回外层模板宿主。
 *  只用于嵌套模板：外层 `css` / `styled` 模板里的内层模板应继承 CSS 宿主。 */
function enclosingTemplateHost(text: string, quoteIndex: number): StringHost {
  let index = 0;
  while (index < quoteIndex) {
    if (text.charAt(index) !== "`") {
      index += 1;
      continue;
    }
    const end = afterString(text, index + 1, "`");
    if (quoteIndex > index && quoteIndex < end) {
      const outer = templateTagHost(text.slice(0, index), "`");
      if (outer.kind === "css") {
        return outer;
      }
      const inner = text.slice(index + 1, Math.max(index + 1, end - 1));
      const nested = enclosingTemplateHost(inner, quoteIndex - index - 1);
      return nested.kind === "css" ? nested : { kind: "none" };
    }
    index = end;
  }
  return { kind: "none" };
}

/** 标签模板的宿主：`css\`...\``、`styled.div\`...\``、`styled.div.attrs(...)\`...\``，
 *  以及明确样式赋值右值里的 `String.raw\`...\``。只对反引号生效；引号字符串
 *  不能是标签模板的模板体，`foo(css, "background: #fff")` 因此不会被误收。 */
function templateTagHost(trimmed: string, quote: string): StringHost {
  if (quote !== "`") {
    return { kind: "none" };
  }
  if (/(?:^|[^\w$.])styled(?:\.[\w$]+)*\s*$/u.test(stripTagGroups(trimmed))) {
    return { kind: "css" };
  }
  if (
    /(?:^|[^\w$.])(?:css|createglobalstyle|keyframes)\s*$/iu.test(trimmed) ||
    /(?:^|[^\w$.])(?:css|createglobalstyle|keyframes)\s*$/iu.test(stripTagGroups(trimmed))
  ) {
    return { kind: "css" };
  }
  if (/(?:^|[^\w$.])String\.raw\s*$/u.test(trimmed)) {
    const equals = trimmed.lastIndexOf("=");
    if (equals !== -1) {
      const assigned = hostForProperty(propertyBefore(trimmed.slice(0, equals + 1)));
      if (assigned.kind !== "none") {
        return assigned;
      }
    }
    // 对象属性 / JSX 属性值：`style: String.raw\`...\``；补一个冒号让
    // declarationBefore 从最后一段读属性名，而不是把 `const x =` 当宿主。
    return hostForProperty(propertyBefore(`${trimmed}:`));
  }
  return { kind: "none" };
}

/** 去掉值末尾的分组括号：`background: (cond ? "#fff" : ...)` 的 `(` 不是
 *  函数调用，不能挡住宿主判定；`foo(` 这种调用括号保留。 */
function trimGroupingParens(text: string): string {
  let result = text;
  for (let guard = 0; guard < 8; guard += 1) {
    const trimmed = result.trimEnd();
    if (!trimmed.endsWith("(")) {
      return result;
    }
    let previous = trimmed.length - 2;
    while (previous >= 0 && /\s/u.test(result.charAt(previous))) {
      previous -= 1;
    }
    if (previous >= 0 && /[\w$.)\]]/u.test(result.charAt(previous))) {
      return result;
    }
    result = trimmed.slice(0, -1);
  }
  return result;
}

/** 当前未闭合括号里最近一个调用是 CSS / props 宿主、普通调用，还是没有调用。
 *  用来区分 `h("div", { style: … })` 与 `foo("div", { style: … })`。 */
function enclosingCallKind(prefix: string): "style" | "ordinary" | "none" {
  const stack: ("style" | "ordinary" | "group")[] = [];
  for (let index = 0; index < prefix.length; index += 1) {
    const char = prefix.charAt(index);
    if (QUOTES.includes(char)) {
      index = afterString(prefix, index + 1, char) - 1;
    } else if (char === "(") {
      const { call, name } = callOpenAt(prefix, index);
      if (call) {
        const last = name.split(".").at(-1) ?? name;
        stack.push(
          hostForCall(name).kind === "css" || PROPS_CALLS.has(last) ? "style" : "ordinary",
        );
      } else {
        stack.push("group");
      }
    } else if (char === ")" && stack.length > 0) {
      stack.pop();
    }
  }
  for (let index = stack.length - 1; index >= 0; index -= 1) {
    const entry = stack[index] ?? "group";
    if (entry !== "group") {
      return entry;
    }
  }
  return "none";
}

/** 当前 token 最近的未闭合调用名；token 在字符串里时仍返回包住该字符串的调用。
 *  这是词法近似，不是完整解析：token 在字符串内时把引号当普通字符继续向前找调用，
 *  因为 JSX / style 字符串里的 `theme.color(red)` 也必须认得出来；token 在字符串外时
 *  跳过整段字符串，避免 `fn("(", red)` 里的括号干扰配对。没有调用时返回空串。 */
export function enclosingCallNameAt(text: string, index: number): string {
  const insideString = isStringContentAt(text, index);
  let depth = 0;
  for (let at = Math.min(index, text.length) - 1; at >= 0; at -= 1) {
    const char = text.charAt(at);
    if (!insideString && QUOTES.includes(char)) {
      let open = at - 1;
      while (open >= 0 && !(text.charAt(open) === char && text.charAt(open - 1) !== "\\")) {
        open -= 1;
      }
      if (open >= 0) {
        at = open;
        continue;
      }
    }
    if (char === ")") {
      depth += 1;
    } else if (char === "(") {
      if (depth > 0) {
        depth -= 1;
      } else {
        return callNameBefore(text.slice(0, at + 1));
      }
    }
  }
  return "";
}

/** 当前字符串是否在明确的 `style` / `styles` / `css` 对象内部。
 *  `h("div", { style: { color: "#fff" } })` 的 props 工厂对象是样式宿主；
 *  普通 `foo({ color: "#fff" })` / `foo("div", { style: … })` 没有这层
 *  已确认的样式对象，仍按调用参数挡住。只看引号前最近 4 KiB，避免大文件
 *  上每个字符串重扫全文。 */
function insideCssObjectAt(text: string, quoteIndex: number, sourcePrefix = ""): boolean {
  const separator = sourcePrefix.length > 0 && !sourcePrefix.endsWith("\n") ? "\n" : "";
  const source = sourcePrefix.length > 0 ? `${sourcePrefix}${separator}${text}` : text;
  const quoteAt = sourcePrefix.length + separator.length + quoteIndex;
  const start = Math.max(0, quoteAt - 4096);
  const window = source.slice(start, quoteAt);
  const stack: ("css" | "function" | "other")[] = [];
  for (let index = 0; index < window.length; index += 1) {
    const char = window.charAt(index);
    if (QUOTES.includes(char)) {
      index = afterString(window, index + 1, char) - 1;
    } else {
      const regexEnd = regexLiteralEnd(window, index);
      if (regexEnd !== null) {
        index = regexEnd - 1;
      } else if (char === "{") {
        const prefix = window.slice(Math.max(0, index - 512), index);
        const trimmed = prefix.trimEnd();
        // 函数 / 方法体不是样式对象：`const style = () => { ... }` 的变量名
        // 叫 style，但花括号里是普通代码，不能把返回字符串当 CSS。
        const functionBody =
          /(?:=>|\)|\b(?:class|function))$/u.test(trimmed) ||
          /\b(?:class|function)\s+style\b/u.test(trimmed);
        const arrayElement = /[[,]$/u.test(trimmed);
        const callKind = enclosingCallKind(window.slice(0, index));
        if (functionBody) {
          stack.push("function");
        } else {
          const isCssObject =
            !arrayElement &&
            callKind !== "ordinary" &&
            hostForProperty(propertyBefore(prefix)).kind === "css";
          stack.push(isCssObject ? "css" : "other");
        }
      } else if (char === "}" && stack.length > 0) {
        stack.pop();
      }
    }
  }
  // 函数体是边界：外层的 style 对象不能把函数体里的普通字符串染成 CSS；
  // 函数体里再出现的 style 对象仍按自己的栈项生效。
  for (let index = stack.length - 1; index >= 0; index -= 1) {
    const entry = stack[index];
    if (entry === "css") {
      return true;
    }
    if (entry === "function") {
      return false;
    }
  }
  return false;
}

/** JSX 自定义属性里的普通对象不是样式宿主：`<div styles={{ color }}>` 的
 *  `styles` 不是 React 的 style 属性；`style` / `css` 才是。 */
function skipAngles(text: string, start: number): number {
  let depth = 0;
  for (let index = start; index < text.length; index += 1) {
    const char = text.charAt(index);
    if (QUOTES.includes(char)) {
      index = afterString(text, index + 1, char) - 1;
    } else if (char === "<") {
      depth += 1;
    } else if (char === ">") {
      depth -= 1;
      if (depth === 0) {
        return index + 1;
      }
    }
  }
  return -1;
}

function jsxAttributeDisallowsStyle(prefix: string): boolean {
  const window = prefix.slice(-512);
  if (!window.includes("<")) {
    return false;
  }
  // 直接取最后一个合法标签起点：逐字符 `lastIndexOf` + 对每个 `<` 跑一次
  // 正则时，长 Markdown 行里几十个 `<` 会把每个字符串拖成毫秒级。
  let tagStart = -1;
  let tagName = "";
  for (const match of window.matchAll(/<[A-Za-z][\w$.:-]*/gu)) {
    tagStart = match.index;
    [tagName] = match;
  }
  if (tagStart === -1) {
    return false;
  }
  let cursor = tagStart + tagName.length;
  // 跳过标签名后的泛型实参：`<Component<Props> style={{ … }}>`。
  while (cursor < window.length) {
    while (cursor < window.length && /\s/u.test(window.charAt(cursor))) {
      cursor += 1;
    }
    if (window.charAt(cursor) !== "<") {
      break;
    }
    const end = skipAngles(window, cursor);
    if (end === -1) {
      return false;
    }
    cursor = end;
  }
  const body = window.slice(cursor);
  const match = /\b(?<attr>[A-Za-z_$][\w$-]*)\s*=\s*\{[^}]*$/u.exec(body);
  if (match === null) {
    return false;
  }
  const attribute = match.groups?.["attr"]?.toLowerCase() ?? "";
  return (
    attribute !== "style" &&
    attribute !== "css" &&
    attribute !== "classname" &&
    attribute !== "class"
  );
}

/** 根据引号前的代码判断这个字符串是不是样式宿主。 */
function stringHostAt(text: string, quoteIndex: number, sourcePrefix = ""): StringHost {
  // 行内语法是主判据；sourcePrefix 只用于跨行标签 / 调用 / 样式对象，
  // 且调用方最多给 2 KiB 窗口，避免大文件在引号多时平方级变慢。
  const lineStart = text.lastIndexOf("\n", quoteIndex - 1) + 1;
  const before = text.slice(lineStart, quoteIndex).trimEnd();
  // 模板标签的泛型实参也以 `>` 结尾（`styled.div<Props>\`…\``）；先认
  // 标签模板，再判比较运算符，否则整段样式模板会在 mask 阶段被抹掉。
  const quote = text.charAt(quoteIndex);
  const nested =
    quote === "`" ? enclosingTemplateHost(text, quoteIndex) : { kind: "none" as const };
  const tagText =
    before.trim() === ">" && sourcePrefix.length > 0 ? `${sourcePrefix}\n${before}` : before;
  const earlyTagHost = nested.kind === "css" ? nested : templateTagHost(tagText, quote);
  if (COMPARISON_END.test(before) && earlyTagHost.kind === "none") {
    return { kind: "none" };
  }
  // 泛型实参跨行时，`>` 在模板前一行，标签链与 `<` 都在 sourcePrefix 里。
  if (before.trim() === ">" && earlyTagHost.kind === "css") {
    return earlyTagHost;
  }
  if (jsxAttributeDisallowsStyle(`${sourcePrefix}\n${before}`)) {
    return { kind: "none" };
  }
  const styleHint = /(?:^|[^\w$])(?:style|styles|css)\b/iu.test(`${sourcePrefix}\n${before}`);
  if (styleHint && insideCssObjectAt(text, quoteIndex, sourcePrefix)) {
    const objectHost = hostForProperty(propertyBefore(before));
    if (objectHost.kind === "none") {
      return { kind: "css" };
    }
    return objectHost;
  }
  // 跨行调用的直接参数字符串：`css(\n  "background:#fff"\n)`。当前行引号前
  // 只有空白时，向上看最近一个未闭合的调用；prefix 由 maskNonStyleStrings /
  // windowContextOf 传入（直接 contextOf 的单行调用没有这个上下文）。
  if (before.trim().length === 0) {
    const crossLine = crossLineHost(text, quoteIndex, sourcePrefix);
    if (crossLine.kind !== "none") {
      return crossLine;
    }
  }
  // 直接调用 `cn(...)` / `css(...)` / `classList.add(...)`：先看引号前是否就是 `(`，
  // 不能先被下面的去括号循环削掉。
  if (before.endsWith("(")) {
    const direct = callHostAt(before);
    if (direct.kind !== "none") {
      return direct;
    }
  }
  // `clsx({ "bg-[#fff]": cond })` 的键 / 对象参数里的值：对象开括号前仍是
  // class 调用。CSS 调用在这里返回 none，`css({ title: … })` 不会被误认。
  if (before.endsWith("{") || before.endsWith("[")) {
    const direct = callHostAt(before);
    if (direct.kind !== "none") {
      return direct;
    }
  }
  // 三元 / 逻辑 / 拼接值：`background: ok ? "#fff"`、`background: a && "#fff"`、
  // `background: prefix + "#fff"`。先剥掉值运算符，再从剩下的声明里取宿主；
  // 普通函数参数（`foo("#fff")`）不进入这一支。
  const prefixOperator = valueOperatorHost(before);
  if (prefixOperator.kind !== "none") {
    return prefixOperator;
  }
  // 去掉值末尾的分组括号，再剥掉 JSX 表达式 / 数组后的花括号与逗号；
  // `?` / `&&` / `+` 留给下面的值运算符分支统一处理，否则 `cond ? ("#fff")`
  // 会在剥掉运算符后失去宿主。
  let trimmed = trimGroupingParens(before);
  for (let guard = 0; guard < 4; guard += 1) {
    const next = trimmed.replaceAll(/[\s{[,;]+$/gu, "");
    if (next === trimmed) {
      break;
    }
    trimmed = next;
  }
  // 去掉尾随括号后还会露出值运算符：`background: "x" + ("#fff")`。
  const trimOperator = valueOperatorHost(trimmed);
  if (trimOperator.kind !== "none") {
    return trimOperator;
  }
  // 跨行对象值：`tv({\n  base: "bg-[#fff]"\n})`。当前行有 `base:` 时
  // before 不再为空，但最近未闭合调用仍是 class 宿主，按 class 值处理。
  if (sourcePrefix.length > 0) {
    const fullBefore = sourcePrefix + (sourcePrefix.endsWith("\n") ? "" : "\n") + before;
    const crossClass = callHostAt(fullBefore);
    if (crossClass.kind === "class") {
      return crossClass;
    }
  }
  return hostFromTrimmed(trimmed, before, text.charAt(quoteIndex), sourcePrefix);
}

/** 最近一个未闭合调用本身是不是样式 / props 宿主。用于 `render(createElement(
 *  "div", { style: { color: "…" } }))` 这种外层调用里的 props 对象；外层
 *  普通调用的括号不再挡住内层已确认的样式宿主。 */
function openStyleCallAt(text: string): boolean {
  const open = text.lastIndexOf("(");
  if (open === -1) {
    return false;
  }
  const name = callNameBefore(text.slice(0, open + 1));
  const last = name.split(".").at(-1) ?? name;
  return hostForCall(name).kind === "css" || PROPS_CALLS.has(last);
}

/** 值运算符（`?` / `&&` / `+` 等）后面的字符串：剥掉运算符后从声明取宿主。
 *  函数参数里的三元 / 拼接由 {@link hasUnclosedParenthesis} 挡住。 */
function valueOperatorHost(text: string): StringHost {
  if (!/(?:&&|\|\||\?\?|[?+\-*/])\s*$/u.test(text)) {
    return { kind: "none" };
  }
  const base = text.replace(/(?:&&|\|\||\?\?|[?+\-*/])\s*$/u, "").trimEnd();
  const declared = hostForProperty(propertyBefore(base));
  return declared.kind !== "none" && (!hasUnclosedParenthesis(base) || openStyleCallAt(base))
    ? declared
    : { kind: "none" };
}

/** 方括号赋值只有接收者确实是 `style` / `styles` 时才认属性名：
 *  `cache["color"] = …` 是普通对象索引，不能因为键叫 color 就当成颜色声明。 */
function isBracketAssignmentWithoutStyle(text: string): boolean {
  return (
    /\[[^\]]+\]\s*(?:[+\-*/]|\?\?|\|\||&&)?=$/u.test(text) &&
    !/(?:^|[^\w$])(?:style|styles)[ \t]*(?:\.[ \t]*)?\[/u.test(text)
  );
}

/** 去掉括号 / JSX 表达式后的宿主判定：标签、赋值、调用、class 对象值、命令式样式、
 *  JSX 条件赋值。 */
function hostFromTrimmed(
  trimmed: string,
  before: string,
  quote: string,
  sourcePrefix = "",
): StringHost {
  if (isStyleTagHost(trimmed)) {
    return { kind: "css" };
  }
  if (
    (trimmed.endsWith("=") || trimmed.endsWith(":")) &&
    !isBracketAssignmentWithoutStyle(trimmed)
  ) {
    const host = hostForProperty(propertyBefore(trimmed));
    const explicitStyleKey = host.kind === "css" || host.kind === "class";
    const propertyPrefix = sourcePrefix.length > 0 ? `${sourcePrefix}\n${trimmed}` : trimmed;
    if (
      host.kind !== "none" &&
      (!hasUnclosedParenthesis(propertyPrefix) ||
        openStyleCallAt(propertyPrefix) ||
        explicitStyleKey)
    ) {
      return host;
    }
  }
  if (trimmed.endsWith("(")) {
    const direct = callHostAt(trimmed);
    if (direct.kind !== "none") {
      return direct;
    }
  }
  const tagHost = templateTagHost(trimmed, quote);
  if (tagHost.kind !== "none") {
    return tagHost;
  }
  const callHost = callHostAt(trimmed);
  if (callHost.kind !== "none") {
    return callHost;
  }
  const openClass = openClassCallHost(before);
  if (openClass.kind !== "none") {
    return openClass;
  }
  const imperative = imperativeStyleHost(before);
  if (imperative.kind !== "none") {
    return imperative;
  }
  // JSX 表达式里 `className={active ? "bg-[#fff]" : ...}` / `{active && ...}`：
  // 回看最近一个 `name={...` 赋值；只认明确样式属性。
  return jsxAssignmentHost(before);
}

/** 命令式样式 API 的第一个参数：`setProperty("background", …)` /
 *  `setAttribute("style", …)`。它本身不是值，但值串的宿主判定要靠它。 */
function isImperativeStyleKey(leader: string, keyName: string): boolean {
  if (/setProperty\s*\(\s*$/u.test(leader)) {
    return hostForProperty(normalizeProperty(keyName)).kind !== "none";
  }
  if (!/setAttribute\s*\(\s*$/u.test(leader)) {
    return false;
  }
  return (
    keyName === "style" ||
    keyName === "class" ||
    keyName === "className" ||
    isColorProperty(normalizeProperty(keyName))
  );
}

/** 引号里的对象键是否值得保留：显式样式属性、`--*`，或 Tailwind 颜色 class 键
 *  （`clsx({ "bg-[#fff]": cond })`）。普通键仍被抹空，避免日志 / aria 里的
 *  字符串重新进入扫描面。 */
function isStyleKey(keyName: string, keyTail: string, leader = ""): boolean {
  const styleBracket = /(?:^|[^\w$])(?:style|styles)[ \t]*(?:\.[ \t]*)?\[$/u.test(leader.trimEnd());
  if (styleBracket && /^\s*\]\s*(?:=|\+=|-=|\*=|\/=|\?\?=|\|\|=|&&=)/u.test(keyTail)) {
    return true;
  }
  if (!/^\s*:/u.test(keyTail) && !/^\s*\]\s*:/u.test(keyTail)) {
    return false;
  }
  // `"meta.background"` 是一个带点的键名，不是 `meta` 的成员；不能按
  // normalizeProperty 的成员规则把它读成 background 并保留成样式键。
  if (keyName.includes(".") && !keyName.startsWith("--")) {
    return false;
  }
  if (keyName.startsWith("--") || hostForProperty(normalizeProperty(keyName)).kind !== "none") {
    return true;
  }
  const color = keyName.search(/#[0-9a-f]{3,8}(?![0-9a-f])/iu);
  return color !== -1 && TAILWIND_COLOR.test(classTokenAt(keyName, color));
}

/** 每个字符换成空格，保留四种行终止符与总长度。 */
function blankPreserveLines(text: string): string {
  return text.replaceAll(/[^\n\r\u2028\u2029]/gu, " ");
}

/** 去掉样式字符串 / CSS 模板里的 CSS 块注释，保留换行与总长度。
 *  只处理完整注释：未闭合的块注释交给 CSS 解析器，避免把整段样式误抹空。 */
function stripCssBlockComments(text: string): string {
  let output = "";
  let cursor = 0;
  while (cursor < text.length) {
    const start = text.indexOf("/*", cursor);
    if (start === -1) {
      output += text.slice(cursor);
      break;
    }
    const close = text.indexOf("*/", start + 2);
    if (close === -1) {
      output += text.slice(cursor);
      break;
    }
    output += text.slice(cursor, start);
    output += blankPreserveLines(text.slice(start, close + 2));
    cursor = close + 2;
  }
  // CSS-in-JS 作者常把 `//` 当行注释；只去掉行首（含缩进）的 `//`，
  // 避免把 `url(//cdn.example/x.png)` 这类协议相对 URL 当成注释。
  return output.replaceAll(
    /(?<lead>^|\n)(?<indent>[ \t]*)\/\/[^\n\r]*/gu,
    (line, lead: string, indent: string) =>
      lead + indent + " ".repeat(line.length - lead.length - indent.length),
  );
}

/** 把非样式字符串与正则字面量抹成等长空格；样式字符串原样保留。
 *  这一步在 `stripComments` 之后做：注释已经抹空，剩下的引号不会把 URL / glob / 正则
 *  里的 `/` 当成注释。样式字符串的宿主由 {@link stringHostAt} 判定，日志 / aria /
 *  比较 / 普通字符串在这里被抹掉，颜色门因此不会把它们的 `#fff` 当字面量。 */
export function maskNonStyleStrings(code: string): string {
  let output = "";
  let brackets = 0;
  // CSS 字符串常量常常写成数组：`const THEME_CSS = ["...", "..."]`。
  // 第一项能从赋值名认出宿主，后续项只靠行内前缀认不出，于是整段被抹掉；
  // 这里记住「当前数组是 CSS / 颜色属性宿主」，数组内的字符串继续按样式串保留。
  let cssArrayDepth = -1;
  let classArrayDepth = -1;
  let currentLineStart = 0;
  for (let index = 0; index < code.length; index += 1) {
    const char = code.charAt(index);
    if (char === "\n") {
      currentLineStart = index + 1;
      output += char;
      continue;
    }
    if (QUOTES.includes(char)) {
      const end = afterString(code, index + 1, char);
      const content = code.slice(index, end);
      // 当前行引号前只有空白时，宿主可能写在上一行（对象成员 / JSX 属性 /
      // 跨行调用）。把上一段源码交给 stringHostAt，否则这些字符串会先在
      // mask 阶段被整段抹空，windowContextOf 再想按列恢复也看不到内容。
      const lineBefore = code.slice(currentLineStart, index);
      const prefix =
        currentLineStart > 0
          ? code.slice(Math.max(0, currentLineStart - 2048), currentLineStart)
          : "";
      const host = stringHostAt(code, index, prefix);
      // 带引号的对象键本身不是值，但它的名字可能是下一行值的宿主：
      // `"background":\n  "#fff"`。只保留明确样式属性 / 自定义属性名的键，
      // 其余键照常抹空，避免普通字符串重新进入扫描面。
      const keyName = content.slice(1, -1).trim();
      const keyLike = isStyleKey(keyName, code.slice(end), lineBefore);
      const keep =
        host.kind !== "none" ||
        keyLike ||
        isImperativeStyleKey(lineBefore, keyName) ||
        (cssArrayDepth >= 0 && brackets >= cssArrayDepth) ||
        (classArrayDepth >= 0 && brackets >= classArrayDepth);
      output += keep ? stripCssBlockComments(content) : blankPreserveLines(content);
      index = end - 1;
      const nextBreak = content.includes("\n") ? code.lastIndexOf("\n", end) + 1 : currentLineStart;
      currentLineStart = nextBreak;
      continue;
    }
    const end = regexLiteralEnd(code, index);
    if (end !== null) {
      output += blankPreserveLines(code.slice(index, end));
      index = end - 1;
      continue;
    }
    if (char === "[") {
      const lineStart = code.lastIndexOf("\n", index) + 1;
      const prefix = code.slice(lineStart, index).trimEnd();
      const assignmentLine = previousAssignmentLine(code, index);
      const assignment = prefix.endsWith("=") || prefix.endsWith(":") ? prefix : assignmentLine;
      const owner = assignment.length > 0 ? hostForProperty(propertyBefore(assignment)) : null;
      const callPrefix = code.slice(Math.max(0, currentLineStart - 2048), index);
      const blocked = hasUnclosedParenthesis(callPrefix) && !openStyleCallAt(callPrefix);
      if (owner !== null && !blocked && (owner.kind === "css" || owner.kind === "property")) {
        cssArrayDepth = brackets + 1;
      } else if (owner !== null && !blocked && owner.kind === "class") {
        classArrayDepth = brackets + 1;
      }
      brackets += 1;
    } else if (char === "]") {
      if (brackets === cssArrayDepth) {
        cssArrayDepth = -1;
      }
      if (brackets === classArrayDepth) {
        classArrayDepth = -1;
      }
      brackets = Math.max(0, brackets - 1);
    }
    output += char;
  }
  return output;
}

/** `@apply` 指令里的 Tailwind class：`@apply bg-[#fff] text-[#000]`。
 *  只在行首（含缩进）是 `@apply` 时生效；普通字符串 / 注释不会进入这里。 */
function applyClassTokenAt(line: string, index: number): string {
  const apply = line.lastIndexOf("@apply", index);
  if (apply === -1) {
    return "";
  }
  // 行首指令，或同一行的语句边界之后（`&:hover { @apply ... }` / `a; @apply ...`）。
  const prefix = line.slice(0, apply).trimEnd();
  if (prefix.length > 0 && !/[{};]$/u.test(prefix)) {
    return "";
  }
  const start = apply + "@apply".length;
  const tail = line.slice(start, index);
  // `@apply bg; [background:#fff]`：分号 / 花括号已经结束这条指令，后面的
  // 方括号是选择器或别的声明，不能继续当 class token。
  if (/[;{}]/u.test(tail)) {
    return "";
  }
  return classTokenAt(tail, tail.length);
}

/** 颜色字面量在 `line` 的 `column`（1 起）处所属的声明语境。 */
export function contextOf(line: string, column: number, prefix = ""): ColorContext {
  if (!Number.isFinite(column) || column <= 0) {
    return emptyContext();
  }
  const index = Math.min(Math.floor(column - 1), line.length);
  const span = stringAt(line, index);
  if (span === null) {
    const applyToken = applyClassTokenAt(line, index);
    if (applyToken.length > 0) {
      return { property: "", classToken: applyToken };
    }
    return { property: propertyBefore(line.slice(0, index)), classToken: null };
  }
  // 直接调用 contextOf 时 `line` 可能带多行（测试 / 单项探针）；跨行宿主
  // 需要看引号所在行的上一段源码，否则 `tv({\n base: "bg-[#fff]" })`
  // 在 helper 层与 mask 层会给出不同答案。
  const quoteLineStart = line.lastIndexOf("\n", span.start) + 1;
  const sourcePrefix =
    prefix.length > 0 || quoteLineStart === 0
      ? prefix
      : line.slice(Math.max(0, quoteLineStart - 2048), quoteLineStart);
  const host = stringHostAt(line, span.start, sourcePrefix);
  if (host.kind === "class") {
    const token = classTokenAt(line.slice(span.contentStart, index), index - span.contentStart);
    return { property: "", classToken: token.length > 0 ? token : null };
  }
  if (host.kind === "css") {
    const beforeContent = line.slice(span.contentStart, index);
    const applyToken = applyInterpolationToken(beforeContent);
    if (applyToken.length > 0) {
      return { property: "", classToken: applyToken };
    }
    const applyDirect = applyClassTokenAt(beforeContent, index - span.contentStart);
    if (applyDirect.length > 0) {
      return { property: "", classToken: applyDirect };
    }
    // 样式对象的值可能没有内层属性名（`{ style: { title: "background: #fff" } }`），
    // 属性要从字符串正文里读；直接 CSS 字符串（`css("background: #fff")`）
    // 也走同一条。
    const inner = propertyBeforeNested(beforeContent);
    return { property: inner, classToken: null };
  }
  if (host.kind === "property") {
    return { property: host.property, classToken: null };
  }
  const applyToken = applyClassTokenAt(line, index);
  return applyToken.length > 0 ? { property: "", classToken: applyToken } : emptyContext();
}

/** 扫声明值时的词法状态：括号深度与当前字符串。 */
interface ValueState {
  parentheses: number;
  brackets: number;
  braces: number;
  quote: string;
  escaped: boolean;
}

/** 吃掉一个字符串字符；返回 true 表示这个字符已在字符串状态里处理。 */
function stepQuote(state: ValueState, char: string): boolean {
  if (state.escaped) {
    state.escaped = false;
    return true;
  }
  if (state.quote.length === 0) {
    if (QUOTES.includes(char)) {
      state.quote = char;
      return true;
    }
    return false;
  }
  if (char === "\\") {
    state.escaped = true;
  } else if (char === state.quote) {
    state.quote = "";
  }
  return true;
}

/** 更新括号深度；返回 false 表示遇到顶层终结符，声明值到此结束。 */
function stepDelimiter(state: ValueState, char: string): boolean {
  if (char === "(") {
    state.parentheses += 1;
  } else if (char === ")") {
    state.parentheses = Math.max(0, state.parentheses - 1);
  } else if (char === "[") {
    state.brackets += 1;
  } else if (char === "]") {
    state.brackets = Math.max(0, state.brackets - 1);
  } else if (char === "{") {
    state.braces += 1;
  } else if (char === "}") {
    if (state.braces === 0) {
      return false;
    }
    state.braces -= 1;
  } else if (
    char === ";" &&
    state.parentheses === 0 &&
    state.brackets === 0 &&
    state.braces === 0
  ) {
    return false;
  }
  return true;
}

/** 下一行是否仍在同一值的词法上（CSS 多背景 / 数组 / 括号内）。
 *  `background: #fff` 后面接 `log(...)` 是新语句，不能继承 background。 */
function startsValueContinuation(line: string): boolean {
  const text = line.trimStart();
  if (text.length === 0) {
    return true;
  }
  if (/^[)\]}]/u.test(text) || /^[,;]/u.test(text)) {
    return true;
  }
  if (/^[#\d"'`(]/u.test(text) || /^[-+*/%<>=&|?^~!:]/u.test(text)) {
    return true;
  }
  if (/^\.\s*[\w$]/u.test(text)) {
    return true;
  }
  if (
    /^(?:url|var|rgb|rgba|hsl|hsla|hwb|lab|lch|oklab|oklch|color|color-mix|linear-gradient|radial-gradient|conic-gradient|repeating-linear-gradient|repeating-radial-gradient|image|image-set|cross-fade|element|paint|calc|min|max|clamp|env|attr|drop-shadow|blur)\s*\(/iu.test(
      text,
    )
  ) {
    return true;
  }
  if (/^[\w$-]+\s*:/u.test(text) || text.startsWith("...")) {
    return false;
  }
  if (
    /^(?:const|let|var|return|if|for|while|switch|throw|function|class|export|import|await|yield|new|delete|typeof|void|do|else|case)\b/u.test(
      text,
    )
  ) {
    return false;
  }
  if (/^[\w$]+\s*\(/u.test(text)) {
    return false;
  }
  return false;
}

/** 从属性分隔符之后扫到目标列，判断目标颜色是否仍在这条声明的值里。
 *  顶层 `;` / `}` 结束；逗号只有在后面确实是新属性时才结束；换行按 ASI 与
 *  CSS 多背景两条规则判，不能把下一条语句的颜色继承进来。 */
function valueContinues(
  lines: readonly string[],
  fromLine: number,
  separator: number,
  toLine: number,
  toColumn: number,
): boolean {
  const state: ValueState = { parentheses: 0, brackets: 0, braces: 0, quote: "", escaped: false };
  const assignment = (lines[fromLine] ?? "").charAt(separator) === "=";
  for (let lineIndex = fromLine; lineIndex <= toLine; lineIndex += 1) {
    const line = lines[lineIndex] ?? "";
    const start = lineIndex === fromLine ? separator + 1 : 0;
    const end = lineIndex === toLine ? Math.max(0, toColumn - 1) : line.length;
    for (let index = start; index < end; index += 1) {
      const char = line.charAt(index);
      if (
        state.quote.length === 0 &&
        state.parentheses === 0 &&
        state.brackets === 0 &&
        state.braces === 0 &&
        line.startsWith("...", index)
      ) {
        return false;
      }
      if (!stepQuote(state, char) && !stepDelimiter(state, char)) {
        return false;
      }
    }
    if (lineIndex >= toLine) {
      continue;
    }
    // 行尾反斜杠是续行转义，不应带到下一行把闭引号当成普通字符。
    if (state.escaped && line.at(-1) === "\\") {
      state.escaped = false;
    }
    if (state.quote.length > 0) {
      continue;
    }
    if (state.parentheses > 0 || state.brackets > 0 || state.braces > 0) {
      continue;
    }
    const last = line.trimEnd().at(-1) ?? "";
    if (/[;,:(=[{?&|+\-*/%^~]/u.test(last)) {
      continue;
    }
    const next = lines[lineIndex + 1] ?? "";
    if (assignment) {
      // 赋值语句在换行处可能 ASI；只有明确的表达式续行才继续。
      // 字符串 / 模板 / 数组 / 对象 / 括号开头的下一行仍属于赋值值；
      // `const s =` 后面接一句独立的 `log(...)` 不是它的值。
      if (!/^[."'`[{()\-+*/?&|]/u.test(next.trimStart())) {
        return false;
      }
      continue;
    }
    if (!startsValueContinuation(next)) {
      return false;
    }
  }
  return true;
}

/** 一个样式字符串数组的起止位置与宿主：`const CSS = [...]` 或 `const CLASSES = [...]`。 */
interface CssArraySpan {
  readonly startLine: number;
  readonly startColumn: number;
  readonly endLine: number;
  readonly endColumn: number;
  readonly kind: "css" | "class";
  readonly property: string;
}

/** CSS 数组跨度也按行数组缓存：数组里每个颜色都要问一次，逐次回看会平方级。 */
const CSS_ARRAY_SPANS = new WeakMap<readonly string[], readonly CssArraySpan[]>();
/** CSS 数组里直接元素字符串的起点集合；与跨度缓存同一生命周期。 */
const CSS_ARRAY_DIRECT = new WeakMap<readonly string[], ReadonlySet<string>>();

/** 找一行之前最近的非空行（最多 16 行），用于识别 `const CSS =\n[`。 */
function previousCodeLine(lines: readonly string[], lineIndex: number): string {
  let end = lineIndex;
  for (let guard = 0; guard < 16 && end >= 0; guard += 1) {
    const line = lines[end] ?? "";
    if (line.trim().length > 0) {
      return line;
    }
    end -= 1;
  }
  return "";
}

/** 扫出样式字符串数组的跨度。数组起点既可以是明确赋值给 CSS / class 宿主名的
 *  `[`，也可以是 `background:` / `color:` 这类颜色属性值；字符串与模板串里的
 *  `[` 不算；嵌套数组继承外层宿主。 */
function cssArraySpans(lines: readonly string[]): readonly CssArraySpan[] {
  const cached = CSS_ARRAY_SPANS.get(lines);
  if (cached !== undefined) {
    return cached;
  }
  const spans: CssArraySpan[] = [];
  const stack: {
    readonly line: number;
    readonly column: number;
    readonly kind: "none" | "css" | "class";
    readonly property: string;
  }[] = [];
  let inTemplate = false;
  let escaped = false;
  for (let lineAt = 0; lineAt < lines.length; lineAt += 1) {
    const line = lines[lineAt] ?? "";
    for (let index = 0; index < line.length; index += 1) {
      const char = line.charAt(index);
      if (inTemplate) {
        if (escaped) {
          escaped = false;
        } else if (char === "\\") {
          escaped = true;
        } else if (char === "`") {
          inTemplate = false;
        }
        continue;
      }
      if (char === "`") {
        inTemplate = true;
        continue;
      }
      if (char === "'" || char === '"') {
        index = afterString(line, index + 1, char) - 1;
        continue;
      }
      if (char === "[") {
        const prefix = line.slice(0, index);
        const previous =
          prefix.trimEnd().endsWith("=") || prefix.trimEnd().endsWith(":")
            ? prefix
            : previousCodeLine(lines, lineAt - 1);
        const property =
          previous.trimEnd().endsWith("=") || previous.trimEnd().endsWith(":")
            ? hostForProperty(propertyBefore(previous))
            : { kind: "none" as const };
        const blocked =
          (property.kind === "css" || property.kind === "class" || property.kind === "property") &&
          hasUnclosedParenthesis(prefix) &&
          !openStyleCallAt(prefix);
        let inherited: "none" | "css" | "class" = "none";
        let inheritedProperty = "";
        for (const entry of stack) {
          if (entry.kind === "css") {
            inherited = "css";
            inheritedProperty = entry.property;
            break;
          }
          if (entry.kind === "class") {
            inherited = "class";
          }
        }
        let kind: "none" | "css" | "class" = inherited;
        let ownProperty = "";
        if (!blocked) {
          if (property.kind === "class") {
            kind = "class";
          } else if (property.kind === "css" || property.kind === "property") {
            kind = "css";
            ownProperty = property.kind === "property" ? property.property : inheritedProperty;
          }
        }
        stack.push({ line: lineAt, column: index, kind, property: ownProperty });
      } else if (char === "]" && stack.length > 0) {
        const open = stack.pop();
        if (open !== undefined && open.kind !== "none") {
          spans.push({
            startLine: open.line,
            startColumn: open.column,
            endLine: lineAt,
            endColumn: index,
            kind: open.kind,
            property: open.property,
          });
        }
      }
    }
  }
  CSS_ARRAY_SPANS.set(lines, spans);
  return spans;
}

/** 目标列是否落在 CSS / class / 颜色属性数组的一个直接字符串里；是则取属性或 class token。 */
function cssArrayContextOf(
  lines: readonly string[],
  lineIndex: number,
  targetColumn: number,
): ColorContext | null {
  const span = cssArraySpans(lines).find(
    (item) =>
      (lineIndex > item.startLine ||
        (lineIndex === item.startLine && targetColumn > item.startColumn)) &&
      (lineIndex < item.endLine || (lineIndex === item.endLine && targetColumn < item.endColumn)),
  );
  if (span === undefined) {
    return null;
  }
  const line = lines[lineIndex] ?? "";
  const stringSpan = stringAt(line, targetColumn);
  if (stringSpan === null) {
    return null;
  }
  // 只有数组的直接元素才是 CSS 字符串。`[{ title: "background: #fff" }]`
  // 或 `[foo("background: #fff")]` 里的字符串属于对象成员 / 调用参数，
  // 不能因为外层数组叫 CSS 就把它们当声明。直接元素集合每个文件只算一次。
  if (!directCssArrayStrings(lines).has(`${String(lineIndex)}:${String(stringSpan.start)}`)) {
    return null;
  }
  if (span.kind === "class") {
    const content = line.slice(stringSpan.contentStart, targetColumn);
    const token = classTokenAt(content, content.length);
    return token.length > 0 ? { property: "", classToken: token } : null;
  }
  const inner = propertyBefore(line.slice(stringSpan.contentStart, targetColumn));
  const property = inner.length > 0 ? inner : span.property;
  return property.length > 0 ? { property, classToken: null } : null;
}

/** 每个 CSS 数组里「直接元素字符串」的起始位置；按行数组缓存一次。
 *  扫描时跳过字符串内容，只用对象 / 调用括号深度判嵌套：CSS 文本自己的
 *  `{`、`url(...)` 不能算嵌套代码；对象闭合后再出现的元素仍是直接元素
 *  （`[{ … }, "background: #fff"]`）。 */
function directCssArrayStrings(lines: readonly string[]): ReadonlySet<string> {
  const cached = CSS_ARRAY_DIRECT.get(lines);
  if (cached !== undefined) {
    return cached;
  }
  const direct = new Set<string>();
  for (const span of cssArraySpans(lines)) {
    let quote = "";
    let escaped = false;
    let braces = 0;
    let parentheses = 0;
    for (let lineAt = span.startLine; lineAt <= span.endLine; lineAt += 1) {
      const line = lines[lineAt] ?? "";
      const start = lineAt === span.startLine ? span.startColumn + 1 : 0;
      const end = lineAt === span.endLine ? span.endColumn : line.length;
      for (let index = start; index < end; index += 1) {
        const char = line.charAt(index);
        if (quote.length > 0) {
          if (escaped) {
            escaped = false;
          } else if (char === "\\") {
            escaped = true;
          } else if (char === quote) {
            quote = "";
          }
          continue;
        }
        if (QUOTES.includes(char)) {
          if (braces === 0 && parentheses === 0) {
            direct.add(`${String(lineAt)}:${String(index)}`);
          }
          quote = char;
        } else if (char === "{") {
          braces += 1;
        } else if (char === "}") {
          braces = Math.max(0, braces - 1);
        } else if (char === "(") {
          parentheses += 1;
        } else if (char === ")") {
          parentheses = Math.max(0, parentheses - 1);
        }
      }
    }
  }
  CSS_ARRAY_DIRECT.set(lines, direct);
  return direct;
}

/** 一个模板串在行数组里的起止位置；end 是闭反引号的下标（未闭合时为最后一行行尾）。 */
interface TemplateSpan {
  readonly startLine: number;
  readonly startColumn: number;
  readonly endLine: number;
  readonly endColumn: number;
}

/** 同一份行数组只扫一次模板跨度：windowContextOf 会按每个颜色调用，
 *  逐次从文件头重扫会在 CSS 数组这类大文件上退化成平方级。 */
const TEMPLATE_SPANS = new WeakMap<readonly string[], readonly TemplateSpan[]>();

/** 扫出样式模板串的跨度；非样式模板已被 mask 抹空，不会出现开反引号。 */
function templateSpans(lines: readonly string[]): readonly TemplateSpan[] {
  const cached = TEMPLATE_SPANS.get(lines);
  if (cached !== undefined) {
    return cached;
  }
  const spans: TemplateSpan[] = [];
  let state: "code" | "single" | "double" | "template" = "code";
  let escaped = false;
  let startLine = -1;
  let startColumn = -1;
  for (let lineAt = 0; lineAt < lines.length; lineAt += 1) {
    const line = lines[lineAt] ?? "";
    for (let index = 0; index < line.length; index += 1) {
      const char = line.charAt(index);
      if (state === "code") {
        if (char === "'") {
          state = "single";
        } else if (char === '"') {
          state = "double";
        } else if (char === "`") {
          state = "template";
          startLine = lineAt;
          startColumn = index;
        }
      } else if (state === "template") {
        if (escaped) {
          escaped = false;
        } else if (char === "\\") {
          escaped = true;
        } else if (char === "`") {
          spans.push({ startLine, startColumn, endLine: lineAt, endColumn: index });
          state = "code";
          startLine = -1;
          startColumn = -1;
        }
      } else if (escaped) {
        escaped = false;
      } else if (char === "\\") {
        escaped = true;
      } else if ((state === "single" && char === "'") || (state === "double" && char === '"')) {
        state = "code";
      }
    }
    if (state === "single" || state === "double") {
      // 单 / 双引号不能跨行；下一行回到代码态（与 afterString 的口径一致）。
      state = "code";
      escaped = false;
    }
  }
  if (state === "template" && startLine >= 0) {
    const endLine = lines.length - 1;
    spans.push({
      startLine,
      startColumn,
      endLine,
      endColumn: (lines[endLine] ?? "").length,
    });
  }
  TEMPLATE_SPANS.set(lines, spans);
  return spans;
}

/** 把模板内容里的 `${...}` 表达式替换成等长空格；找模板内声明属性时，
 *  这些表达式里的冒号、分号与括号不能参与属性边界判断。 */
function blankTemplateExpressions(text: string): string {
  let output = "";
  let depth = 0;
  for (let index = 0; index < text.length; index += 1) {
    if (depth === 0 && text.startsWith("${", index)) {
      depth = 1;
      output += "  ";
      index += 1;
      continue;
    }
    const char = text.charAt(index);
    if (depth > 0) {
      if (char === "{") {
        depth += 1;
      } else if (char === "}") {
        depth -= 1;
      }
      output += " ";
      continue;
    }
    output += char;
  }
  return output;
}

/** 颜色行落在样式模板串里时，从模板开头取回宿主与内部属性。
 *  maskNonStyleStrings 只保留样式宿主模板串，所以看到开反引号就说明宿主
 *  在模板起点；非样式模板已被抹空，不会误开。
 *  @param lines - 去注释且抹过非样式串的源码行
 *  @param lineIndex - 目标行（0 起）
 *  @param column - 目标列（1 起）
 *  @returns 模板语境；目标不在样式模板内时为 null */
function templateContextOf(
  lines: readonly string[],
  lineIndex: number,
  column: number,
): ColorContext | null {
  const targetColumn = Math.min(
    Math.max(0, Math.floor(column - 1)),
    (lines[lineIndex] ?? "").length,
  );
  const span = templateSpans(lines).find(
    (item) =>
      (lineIndex > item.startLine ||
        (lineIndex === item.startLine && targetColumn > item.startColumn)) &&
      (lineIndex < item.endLine || (lineIndex === item.endLine && targetColumn < item.endColumn)),
  );
  if (span === undefined) {
    return null;
  }
  const opener = lines[span.startLine] ?? "";
  const prefix = lines.slice(0, span.startLine).join("\n");
  const host = stringHostAt(opener, span.startColumn, prefix);
  if (host.kind === "none") {
    return null;
  }
  const openerContent =
    lineIndex === span.startLine
      ? opener.slice(span.startColumn + 1, targetColumn)
      : opener.slice(span.startColumn + 1);
  const contentLines = [openerContent];
  for (let lineAt = span.startLine + 1; lineAt <= lineIndex; lineAt += 1) {
    const line = lines[lineAt] ?? "";
    contentLines.push(lineAt === lineIndex ? line.slice(0, targetColumn) : line);
  }
  const content = contentLines.join("\n");
  if (host.kind === "class") {
    const token = classTokenAt(content, content.length);
    return { property: "", classToken: token.length > 0 ? token : null };
  }
  if (host.kind === "property") {
    return { property: host.property, classToken: null };
  }
  // 跨行模板里的 `@apply` 指令：`css\`@apply\n  bg-[#fff]\``。`content`
  // 已包含模板起点的内容，交给与同一行一致的 class token 判据。
  const applyToken = applyClassTokenAt(content, content.length);
  if (applyToken.length > 0) {
    return { property: "", classToken: applyToken };
  }
  const inner = propertyBefore(blankTemplateExpressions(content));
  return inner.length > 0 ? { property: inner, classToken: null } : emptyContext();
}

/** 颜色字面量在 `lines[lineIndex]` 的 `column`（1 起）处所属的声明语境。
 *  同一行拿不到属性时，沿上一行找回跨行声明的属性；值里出现顶层 `;` / `}` 即视为声明结束，
 *  不会把下一行不属于该声明的颜色误算进来。 */
export function windowContextOf(
  lines: readonly string[],
  lineIndex: number,
  column: number,
): ColorContext {
  if (!Number.isInteger(lineIndex) || lineIndex < 0 || lineIndex >= lines.length) {
    return emptyContext();
  }
  if (!Number.isFinite(column) || column <= 0) {
    return emptyContext();
  }
  const line = lines[lineIndex] ?? "";
  // 模板里的 `@apply` 跨行时，当前行没有指令文本；先看模板起点，class token
  // 优先于当前行被误读成属性名的 `[background` / `bg-[`。
  const template = templateContextOf(lines, lineIndex, column);
  if (template !== null && template.classToken !== null) {
    return template;
  }
  const targetOffset = Math.min(Math.max(0, Math.floor(column - 1)), line.length);
  // CSS 文件的 `@apply` 指令跨行：`@apply\n  bg-[#fff]`。CSS 模板已由
  // templateContextOf 处理；这里只对无模板的源码行使用同一指令判据。
  // 必须先于 direct：`[background:#fff]` 在 direct 里会被读成属性名。
  const earlier = lines.slice(Math.max(0, lineIndex - 64), lineIndex).join("\n");
  const targetPrefix = (earlier.length > 0 ? `${earlier}\n` : "") + line.slice(0, targetOffset);
  const applyToken = applyClassTokenAt(targetPrefix, targetPrefix.length);
  if (applyToken.length > 0) {
    return { property: "", classToken: applyToken };
  }
  const direct = contextOf(line, column, earlier);
  if (direct.property.length > 0 || direct.classToken !== null) {
    return direct;
  }
  // 同一行与跨行的 CSS 数组都走同一份跨度缓存：`const CSS = ["background:
  // #fff", "color: #000"]` 的第二个字符串只有从这里才拿得到宿主；数组里
  // 对象成员 / 调用参数的字符串由跨度的直接元素判据挡掉。
  const cssArray = cssArrayContextOf(lines, lineIndex, targetOffset);
  if (cssArray !== null) {
    return cssArray;
  }
  if (template !== null) {
    return template;
  }
  // 跨行 CSS-in-JS 调用：当前行只有字符串内容，宿主在上一行（`css(\n "…")`）。
  // 最多回看 64 行，和 URL / var 窗口保持同一上限；命中即返回，不改变无宿主文本的判据。
  if (lineIndex > 0) {
    const prefix = lines.slice(Math.max(0, lineIndex - 64), lineIndex).join("\n");
    const hosted = contextOf(line, column, prefix);
    if (hosted.property.length > 0 || hosted.classToken !== null) {
      return hosted;
    }
  }
  for (let index = lineIndex - 1; index >= 0; index -= 1) {
    const declaration = declarationBefore(lines[index] ?? "");
    if (
      declaration.property.length > 0 &&
      valueContinues(lines, index, declaration.separator, lineIndex, column)
    ) {
      // CSS 字符串常量（`const ROW_CSS = \`...\`` / `const THEME_CSS = ["..."]`）
      // 的宿主是变量名，真正的声明名在字符串内容里；按列号回到内容里的属性，
      // 否则 colors 会把主题定义记成变量名、再被 isColorContext 整条丢掉。
      if (hostForProperty(declaration.property).kind === "css") {
        const target = Math.min(Math.max(0, column - 1), line.length);
        const before = line.slice(0, target);
        // 数组元素形如 `  ":root{--x:#fff}"`：开引号本身不是代码边界，
        // 从引号内容开始找声明，才能拿到 `--x` 而不是被 stringSpans 整段跳过。
        const quote = Math.max(
          before.lastIndexOf('"'),
          before.lastIndexOf("'"),
          before.lastIndexOf("`"),
        );
        const start = quote === -1 ? 0 : quote + 1;
        const inner = propertyBefore(line.slice(start, target));
        if (inner.length > 0) {
          return { property: inner, classToken: null };
        }
      }
      return { property: declaration.property, classToken: null };
    }
  }
  return emptyContext();
}

export { isInsideOpaqueCssAt, isInsideUrl, isInsideUrlAt } from "./css-reference.ts";

/** 颜色是否在 `var(--token, fallback)` 的兜底值里。
 *  按括号栈判：只有当前仍打开、且已经越过本层逗号的 var 才算；嵌套 `var`、
 *  `calc()`、`linear-gradient()` 里的颜色都继承外层兜底。 */
export function isTokenFallbackAt(
  lines: readonly string[],
  lineIndex: number,
  column: number,
): boolean {
  if (!Number.isInteger(lineIndex) || lineIndex < 0 || lineIndex >= lines.length) {
    return false;
  }
  if (!Number.isFinite(column) || column <= 0) {
    return false;
  }
  const line = lines[lineIndex] ?? "";
  const endColumn = Math.min(Math.floor(column - 1), line.length);
  const startLine = Math.max(0, lineIndex - 64);
  // 没有 var( 的窗口不必构造字符串再做括号栈；这条预检把常见路径压成
  // 每命中一次线性查看目标行前缀 + 窗口 includes，而不是整段 mask 扫描。
  if (
    !line.slice(0, endColumn).toLowerCase().includes("var(") &&
    !lines.slice(startLine, lineIndex).some((item) => item.toLowerCase().includes("var("))
  ) {
    return false;
  }
  const before = lines.slice(startLine, lineIndex).join("\n");
  const raw = (before.length > 0 ? `${before}\n` : "") + line.slice(0, endColumn);
  // 非样式字符串先抹空；样式字符串的内容（`background: "var(--x, #fff)"`）
  // 仍要参与 var 扫描，所以下面把引号本身当普通字符跳过，而不是跳过整段。
  const text = maskNonStyleStrings(raw);
  const stack: { depth: number; comma: boolean }[] = [];
  let depth = 0;
  for (let index = 0; index < text.length; index += 1) {
    const char = text.charAt(index);
    if (QUOTES.includes(char)) {
      continue;
    }
    if (char === "(") {
      depth += 1;
      continue;
    }
    if (char === ")") {
      if (stack.at(-1)?.depth === depth) {
        stack.pop();
      }
      depth = Math.max(0, depth - 1);
      continue;
    }
    if (char === "," && stack.length > 0 && stack.at(-1)?.depth === depth) {
      const top = stack.at(-1);
      if (top !== undefined) {
        top.comma = true;
      }
      continue;
    }
    const slice = text.slice(index, index + 4).toLowerCase();
    if (slice === "var(" && (index === 0 || !/[\w$.-]/u.test(text.charAt(index - 1)))) {
      depth += 1;
      stack.push({ depth, comma: false });
      index += 3;
    }
  }
  return stack.some((frame) => frame.comma);
}

/** 单行版本：给 helper 测试用。 */
export function isTokenFallback(line: string, column: number): boolean {
  return isTokenFallbackAt([line], 0, column);
}

/** Tailwind 的 bg-[...] class；带 variant 前缀（hover:/dark:）也算。 */
export function isBackgroundClass(token: string): boolean {
  return BACKGROUND_CLASS.test(token);
}
