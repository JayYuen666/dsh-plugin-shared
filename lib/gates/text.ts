/* oxlint-disable eslint/no-use-before-define, eslint/no-continue -- 扫描器辅助互为前后引用；单遍状态机用 continue 回到循环头 */
// lib/gates/text.ts —— 文本级读取：去注释、行号、理由标记。
//
// 只有 AST 读不出的判据（密钥正则、DDL 字面量、颜色字面量、文档链接）才落到这里。
// 去注释保留换行，行号因此与源文件一致；行内 `//` 之后的内容对代码判据没有意义，
// 但理由标记（type-escape: / gates-allow:）必须从原始行里读，不能读去注释后的副本。

/** JS 规范里的四种行终止符；CRLF 算**一次**换行。 */
const LINE_BREAK = /\r\n|[\n\r\u2028\u2029]/u;

/** 单个字符是否是行终止符（CRLF 拆开看，两个字符都算）。 */
function isLineBreak(char: string | undefined): boolean {
  return char === "\n" || char === "\r" || char === "\u2028" || char === "\u2029";
}

/** 行注释或块注释的起点；静态正则，避免每次调用重新编译。 */
const COMMENT_OPENER = /\/\/|\/\*/u;

/** 可以作为正则字面量前缀的关键字：`return /x/`、`case /x/` 等。 */
const REGEX_PREFIX_KEYWORDS = new Set([
  "await",
  "case",
  "delete",
  "do",
  "else",
  "in",
  "instanceof",
  "of",
  "return",
  "throw",
  "typeof",
  "void",
  "yield",
]);

const URL_SCHEME_END = /(?:https?|ftp):$/iu;
const URL_CALL_END = /url\(\s*$/iu;
const WORD_CHAR = /[\w$]/u;
const WHITESPACE = /\s/u;
const REGEX_FLAG = /[a-z]/iu;
const SINGLE_CR = /[\n\r\u2028\u2029]/u;

/** `//` 是否属于 `http://`、`https://` 或 `url(//cdn...)` 这类 URL，而不是行注释。 */
function urlDoubleSlashAt(code: string, index: number): boolean {
  const lineStart = code.lastIndexOf("\n", index) + 1;
  const before = code.slice(lineStart, index);
  return URL_SCHEME_END.test(before) || URL_CALL_END.test(before);
}

/** 从 `index` 往前取一个标识符；没有时返回空串。 */
function wordBefore(code: string, index: number): string {
  let start = index;
  while (start > 0 && WORD_CHAR.test(code.charAt(start - 1))) {
    start -= 1;
  }
  return code.slice(start, index);
}

/** `/` 是否开启正则字面量而不是除法。
 *
 *  只看前一个非空白字符与关键字：这是词法层的保守判断，宁可把少数除法当正则，
 *  也不要把 `https://`、`/[/*]/` 这类合法字面量当成注释吞掉。 */
function regexStartsAt(code: string, index: number): boolean {
  let previous = index - 1;
  while (previous >= 0 && WHITESPACE.test(code.charAt(previous))) {
    previous -= 1;
  }
  if (previous < 0) {
    return true;
  }
  const char = code.charAt(previous);
  // JSX 的 `</div>` 与自闭合的 `/>` 不是正则；`<` 作为小于号后再接正则的写法极少见。
  if (char === "<") {
    return false;
  }
  if ("([{:;,=!?&|+-*%^~>".includes(char)) {
    return true;
  }
  if (WORD_CHAR.test(char)) {
    return REGEX_PREFIX_KEYWORDS.has(wordBefore(code, previous + 1));
  }
  return false;
}

/** 从正则起始的 `/` 扫到闭 `/`（含 flags）；未闭合时返回源码末尾。 */
// oxlint-disable-next-line sonarjs/cognitive-complexity -- 正则字面量的引号/字符类/转义/换行四态在同一遍扫描里推进
function regexEnd(code: string, from: number): number {
  let index = from + 1;
  let inClass = false;
  while (index < code.length) {
    const char = code.charAt(index);
    if (char === "\\") {
      index += 2;
      continue;
    }
    if (char === "[") {
      inClass = true;
      index += 1;
      continue;
    }
    if (char === "]" && inClass) {
      inClass = false;
      index += 1;
      continue;
    }
    if (char === "/" && !inClass) {
      index += 1;
      while (index < code.length && REGEX_FLAG.test(code.charAt(index))) {
        index += 1;
      }
      return index;
    }
    if (SINGLE_CR.test(char)) {
      return index;
    }
    index += 1;
  }
  return code.length;
}

/** 从 `index` 的 `/` 扫出一个正则字面量；不是正则起点时返回 null。
 *  供颜色扫描把 `/#fff/`、`/[/*]/` 整段抹空，避免正则里的 `#hex` 被当成颜色。 */
export function regexLiteralEnd(code: string, index: number): number | null {
  if (code.charAt(index) !== "/" || !regexStartsAt(code, index)) {
    return null;
  }
  return regexEnd(code, index);
}

/** 按 Unicode 码位比较：与 locale 无关，跨机器得到同一顺序（`localeCompare` 不是）。 */
export function compareText(left: string, right: string): number {
  const leftChars = left[Symbol.iterator]();
  const rightChars = right[Symbol.iterator]();
  for (;;) {
    const leftNext = leftChars.next();
    const rightNext = rightChars.next();
    if (leftNext.done === true || rightNext.done === true) {
      if (leftNext.done === rightNext.done) {
        return 0;
      }
      return leftNext.done === true ? -1 : 1;
    }
    /* v8 ignore next -- 迭代器产出的是单个码点，codePointAt(0) 必有值 */
    const leftCode = leftNext.value.codePointAt(0) ?? 0;
    /* v8 ignore next -- 同上 */
    const rightCode = rightNext.value.codePointAt(0) ?? 0;
    if (leftCode !== rightCode) {
      return leftCode < rightCode ? -1 : 1;
    }
  }
}

/** 把字符串、模板串与注释一次换成空格，保留换行数。
 *  单遍状态机：注释里的撇号不会开启字符串，字符串里的 `//` 也不会被当注释；
 *  模板串里的 `${}` 与内层代码同样按字面量处理（只给字形门用，不解析）。
 *  @param code - 原始源码
 *  @returns 换行数相同的副本 */
// oxlint-disable-next-line eslint/complexity, sonarjs/cognitive-complexity -- 单遍字符状态机：每个状态都要先推进索引再回到循环头，拆开只会复制状态变量
export function stripNonCode(code: string): string {
  let output = "";
  let state: "code" | "line" | "block" | "single" | "double" | "template" = "code";
  let escaped = false;
  for (let index = 0; index < code.length; index += 1) {
    const char = code.charAt(index);
    const next = code.charAt(index + 1);
    if (state === "line") {
      output += char === "\n" ? "\n" : " ";
      state = char === "\n" ? "code" : "line";
      continue;
    }
    if (state === "block") {
      if (char === "*" && next === "/") {
        output += "  ";
        index += 1;
        state = "code";
      } else {
        output += char === "\n" ? "\n" : " ";
      }
      continue;
    }
    if (state === "single" || state === "double" || state === "template") {
      if (char === "\n" && state !== "template") {
        output += "\n";
        state = "code";
        escaped = false;
      } else if (escaped) {
        output += char === "\n" ? "\n" : " ";
        escaped = false;
      } else if (char === "\\") {
        output += " ";
        escaped = true;
      } else if (
        (state === "single" && char === "'") ||
        (state === "double" && char === '"') ||
        (state === "template" && char === "`")
      ) {
        output += char;
        state = "code";
      } else {
        output += char === "\n" ? "\n" : " ";
      }
      continue;
    }
    if (char === "/" && next === "/") {
      output += "  ";
      index += 1;
      state = "line";
    } else if (char === "/" && next === "*") {
      output += "  ";
      index += 1;
      state = "block";
    } else if (char === "'") {
      output += char;
      state = "single";
    } else if (char === '"') {
      output += char;
      state = "double";
    } else if (char === "`") {
      output += char;
      state = "template";
    } else {
      output += char;
    }
  }
  return output;
}

/** 把注释换成空格，保留换行与列宽；字符串、模板串与正则字面量原样保留。
 *
 *  与 {@link stripNonCode} 的差别是这里**不抹字符串内容**：颜色门要在
 *  `background: "#fff"`、`className="bg-[#fff]"` 这类样式宿主字符串里找字面量，
 *  而 `https://`、`dist/**`、`/[/*]/` 里的 `/` 不能当成注释起点。
 *  单遍状态机；注释定界符也替换成等长空格，因此列号与原始行对齐。
 *  @param code - 原始源码
 *  @returns 去注释后的副本（长度与换行数不变） */
// oxlint-disable-next-line eslint/complexity, eslint/max-statements, sonarjs/cognitive-complexity -- 单遍字符状态机：注释/字符串/正则各自推进索引，拆开只会复制状态变量
export function stripComments(code: string): string {
  let output = "";
  let state: "code" | "line" | "block" | "single" | "double" | "template" = "code";
  let quote = "";
  let escaped = false;
  for (let index = 0; index < code.length; index += 1) {
    const char = code.charAt(index);
    const next = code.charAt(index + 1);
    if (state === "line") {
      output += isLineBreak(char) ? char : " ";
      if (isLineBreak(char)) {
        state = "code";
      }
      continue;
    }
    if (state === "block") {
      if (char === "*" && next === "/") {
        output += "  ";
        index += 1;
        state = "code";
      } else {
        output += isLineBreak(char) ? char : " ";
      }
      continue;
    }
    if (state === "single" || state === "double" || state === "template") {
      // CRLF 续行：反斜杠后的 `\r` 与 `\n` 两个字符都属于同一次转义。
      if (escaped && char === "\r" && next === "\n") {
        output += char;
        continue;
      }
      // 单/双引号字符串不能跨行：JSX 文本里的撇号（`Don't`）不是字符串起点。
      // 未转义换行一律结束字符串态，否则后续注释会被当成字符串内容继续保留，
      // 让注释里的颜色漏进扫描面（反例：`// background: #fff` 紧跟 JSX 撇号）。
      // 反斜杠续行是唯一例外：`escaped` 为真时换行仍属于字符串。
      if (state !== "template" && !escaped && isLineBreak(char)) {
        output += char;
        state = "code";
        continue;
      }
      output += char;
      if (escaped) {
        escaped = false;
      } else if (char === "\\") {
        escaped = true;
      } else if (char === quote) {
        state = "code";
      }
      continue;
    }
    if (char === "/" && next === "/" && !urlDoubleSlashAt(code, index)) {
      output += "  ";
      index += 1;
      state = "line";
      continue;
    }
    if (char === "/" && next === "*") {
      output += "  ";
      index += 1;
      state = "block";
      continue;
    }
    if (char === "'" || char === '"' || char === "`") {
      output += char;
      quote = char;
      if (char === "'") {
        state = "single";
      } else if (char === '"') {
        state = "double";
      } else {
        state = "template";
      }
      continue;
    }
    if (char === "/" && regexStartsAt(code, index)) {
      const end = regexEnd(code, index);
      output += code.slice(index, end);
      index = end - 1;
      continue;
    }
    output += char;
  }
  return output;
}

/** 一次性建好的行首索引：同一份源码上的多次换算不必各自从头扫描。 */
export interface LineIndex {
  /** 行数（至少 1：空串也算第 1 行）。 */
  readonly lineCount: number;
  /**
   * 偏移（UTF-16 码元，与 JS 字符串下标一致）换算成 1 起行号。
   * 非安全整数、负数或超出源码长度时返回 `undefined`：未知位置不能伪装成第 1 行。
   */
  readonly lineAt: (offset: number) => number | undefined;
}

/** 在升序行首表里二分查偏移所属行（1 起）；调用方已保证 offset 合法。 */
function lineFor(starts: readonly number[], offset: number): number {
  let low = 0;
  let high = starts.length - 1;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    /* v8 ignore next -- mid 落在 [1, starts.length - 1]，starts[mid] 必存在 */
    const start = starts[mid] ?? 0;
    if (start <= offset) {
      low = mid;
    } else {
      high = mid - 1;
    }
  }
  return low + 1;
}

/**
 * 建立行首索引（行首偏移升序）。
 *
 * 按 JS 的行终止符集合切分：`\n`、`\r`、`\r\n`、U+2028、U+2029。CRLF 只记一次，
 * 否则同一处换行会在索引里留下两个相邻行首，行号整体偏大。
 * @param code - 原始源码
 * @returns 行首索引
 */
export function lineIndex(code: string): LineIndex {
  const starts: number[] = [0];
  for (let at = 0; at < code.length; at += 1) {
    const char = code.charAt(at);
    if (char === "\r" && code.charAt(at + 1) === "\n") {
      starts.push(at + 2);
      at += 1;
    } else if (isLineBreak(char)) {
      starts.push(at + 1);
    }
  }
  return {
    lineCount: starts.length,
    lineAt: (offset) => {
      const inRange = Number.isSafeInteger(offset) && offset >= 0 && offset <= code.length;
      return inRange ? lineFor(starts, offset) : undefined;
    },
  };
}

/** 单个偏移的行号（每次调用自建索引；热路径应先建一次 {@link lineIndex}）。 */
export function lineAt(code: string, offset: number): number | undefined {
  return lineIndex(code).lineAt(offset);
}

/** 行首到 index 的换行数换算成 1 起行号；越界按最后一行、非法按第 1 行（范围用途）。 */
export function lineAtIndex(code: string, index: number): number {
  const safe = Number.isSafeInteger(index) ? index : 0;
  const line = lineIndex(code).lineAt(Math.min(Math.max(safe, 0), code.length));
  /* v8 ignore next -- 夹取后偏移必在 [0, code.length]，lineAt 不会返回 undefined */
  return line ?? 1;
}

/** 按行切分（保留空行，索引 0 对应第 1 行）；与 {@link lineAt} 同一套行终止符。 */
export function linesOf(code: string): string[] {
  return code.split(LINE_BREAK);
}

/** 报告里的行号字段：未知位置不写 `line`，避免被读成第 1 行。 */
export function lineField(line: number | undefined): { readonly line?: number } {
  return line === undefined ? {} : { line };
}

/** issue id 里的行号段：未知位置写 `?`，与真实行号区分。 */
export function lineKey(line: number | undefined): string {
  return line === undefined ? "?" : String(line);
}

/** 取某行（1 起）；越界返回空串。 */
export function lineNumbered(code: string, line: number): string {
  return linesOf(code)[line - 1] ?? "";
}

/** 行内是否有某个理由标记且标记后不是空的。 */
export function hasReason(line: string, marker: string): boolean {
  const position = line.indexOf(marker);
  if (position === -1) {
    return false;
  }
  return line.slice(position + marker.length).trim().length >= 4;
}

/** 单行免罚的标记：命中行上写「gates-allow: <理由>」即不计入该门。 */
export const ALLOW_MARKER = "gates-allow:";

/**
 * 一行是否是**整行注释**且带合法理由。
 *
 * 与 `hasReason` 的差别只在一处：标记必须落在注释起点之后，且注释起点之前没有代码。
 * 行尾理由因此不会外溢到下一行——`const x = 1; // gates-allow: …` 只免掉它自己。
 * @param line - 原始行
 * @param marker - 理由标记（含冒号）
 * @returns 是否构成整行注释理由
 */
export function commentLineReason(line: string, marker: string): boolean {
  const position = line.indexOf(marker);
  if (position === -1) {
    return false;
  }
  const opener = line.search(COMMENT_OPENER);
  const blockContinuation = line.trimStart().startsWith("*");
  if (!blockContinuation) {
    if (opener === -1 || line.slice(0, opener).trim() !== "") {
      return false;
    }
  } else if (opener !== -1 && position < opener) {
    return false;
  }
  return hasReason(line, marker);
}

/** 标记是否落在 HTML 注释里（Markdown 的 `<!-- gates-allow: ... -->`）。 */
function markerInHtmlComment(line: string, marker: string): boolean {
  const start = line.indexOf("<!--");
  const position = line.indexOf(marker);
  if (start === -1 || position < start) {
    return false;
  }
  // `<!--` 本身也不能在字符串/模板串里（`const s = "<!-- gates-allow: ... -->"`）。
  let quote: string | null = null;
  for (let index = 0; index < start; index += 1) {
    const char = line.charAt(index);
    if (char === "\\") {
      index += 1;
    } else if (quote === null && QUOTE_CHARS.has(char)) {
      quote = char;
    } else if (quote !== null && char === quote) {
      quote = null;
    }
  }
  if (quote !== null) {
    return false;
  }
  const end = line.indexOf("-->", start + 4);
  return end === -1 || position < end;
}

/**
 * 第 line（1 起）行命中的豁免标记落在哪一行：本行，或紧邻上一行的整行注释；没有则 null。
 *
 * 两行都看，是因为理由常写在命中行的上一行注释里；但**本行自带标记时以本行为准**——
 * 写了一半（不足四个字符）的理由不能被上一行的理由静默兜住，否则「理由没写完」与
 * 「没写理由」在报告里读不出区别。上一行的理由必须是整行注释，行尾理由不外溢到下一行。
 *
 * 返回标记行号而不是布尔值，是为了让调用方能记账「这个标记被谁用掉了」——
 * 失效豁免的判据（audit.ts）比的就是「文件里写了哪些标记」与「哪些标记用掉了」两份清单。
 * @param lines - 原始文本按行切分（不得传去注释后的副本：理由就写在注释里）
 * @param line - 1 起行号
 * @returns 标记所在行号（1 起）；未被免罚时为 null
 */
export function waivedMarkerLine(lines: readonly string[], line: number): number | null {
  const same = lines[line - 1] ?? "";
  // 从文件头扫到目标行，保留模板串/块注释状态；只看单行会把模板串续行里的
  // `// gates-allow: ...` 当注释。HTML 注释没有引号状态，单独判。
  const prefix = lines.slice(0, line).join("\n");
  if (same.includes(ALLOW_MARKER)) {
    return (commentMarkerLines(prefix, ALLOW_MARKER).includes(line) ||
      markerInHtmlComment(same, ALLOW_MARKER)) &&
      hasReason(same, ALLOW_MARKER)
      ? line
      : null;
  }
  const previous = lines[line - 2] ?? "";
  // Markdown 的注释是 HTML 注释，不是 JS 的 `//`；上一行整行 `<!-- ... -->` 也必须能免。
  // 只认整行注释：行尾注释不外溢到下一行（与 `//` 分支的 commentLineReason 同一道边界）。
  const previousHtml =
    previous.trimStart().startsWith("<!--") &&
    previous.trimEnd().endsWith("-->") &&
    markerInHtmlComment(previous, ALLOW_MARKER);
  return ((commentLineReason(previous, ALLOW_MARKER) &&
    commentMarkerLines(lines.slice(0, line - 1).join("\n"), ALLOW_MARKER).includes(line - 1)) ||
    previousHtml) &&
    hasReason(previous, ALLOW_MARKER)
    ? line - 1
    : null;
}
/** 第 line 行是否被单行免罚覆盖（本行或紧邻上一行有合法理由）。
 *  @param lines - 原始文本按行切分
 *  @param line - 1 起行号
 *  @returns 是否免罚 */
export function allowWaived(lines: readonly string[], line: number): boolean {
  return waivedMarkerLine(lines, line) !== null;
}

/**
 * 第 from 到 to 行（1 起、含首尾）之间是否写着单行免罚的理由。
 *
 * 区间版存在的理由：AST 门给出的行号是**节点起始行**（`} catch (error) {` 那一行），
 * 而人把说明写在 catch 体里——紧邻上一行那条判据看不到它，于是「把已有注释升级成
 * gates-allow」这条路在 catch 类门禁上根本走不通。只给 catch 这类块状节点用；
 * 逐行的门继续用 allowWaived，两个函数各管各的边界。
 * @param lines - 原始文本按行切分（不得传去注释后的副本：理由就写在注释里）
 * @param from - 1 起起始行（含）
 * @param to - 1 起结束行（含）；越界自动截断
 * @returns 区间内是否有合法理由
 */
export function allowWaivedIn(lines: readonly string[], from: number, to: number): boolean {
  return waivedMarkerLineIn(lines, from, to) !== null;
}

/**
 * 区间版：第 from 到 to 行里第一个合法标记落在哪一行。
 *
 * 与 `allowWaivedIn` 同一条判据，只是把「有没有」换成「在哪一行」——
 * 失效豁免的记账要知道是哪一行标记被用掉了。
 * @param lines - 原始文本按行切分
 * @param from - 1 起起始行（含）
 * @param to - 1 起结束行（含）；越界自动截断
 * @returns 标记所在行号（1 起）；区间内没有合法理由时为 null
 */
export function waivedMarkerLineIn(
  lines: readonly string[],
  from: number,
  to: number,
): number | null {
  const start = Math.max(1, from);
  const end = Math.min(lines.length, to);
  if (start > end) {
    return null;
  }
  const slice = lines.slice(start - 1, end);
  const found = new Set<number>();
  // 只认扫描器在注释状态里看到的标记：逐行 indexOf 会把模板串续行里的
  // `// gates-allow: ...` 当成注释；块注释续行也只有保留状态才认得出。
  for (const line of commentMarkerLines(slice.join("\n"), ALLOW_MARKER)) {
    const candidate = slice[line - 1] ?? "";
    if (hasReason(candidate, ALLOW_MARKER)) {
      found.add(start + line - 1);
    }
  }
  return found.size === 0 ? null : Math.min(...found);
}

/** 注释扫描的跨行状态：当前行号、引号种类（null 表示不在字符串里）、是否在块注释里。 */
export interface MarkerState {
  readonly line: number;
  readonly quote: string | null;
  readonly block: boolean;
}

/** 走一步的结果：新状态、前进的字符数、这一步是否构成一处命中。 */
interface MarkerStep {
  readonly state: MarkerState;
  readonly skip: number;
  readonly hit: boolean;
}

/** 单引号：模板串是唯一允许跨行的引号。 */
const TEMPLATE_QUOTE = "\u0060";

/** 引号字符（模板串与两种引号）。 */
const QUOTE_CHARS = new Set(['"', "'", TEMPLATE_QUOTE]);

/** 行注释这一整段的步进：整段扫过去，段内有带理由的标记就算命中。
 *  整段一次跳过是为了省字符，不是为了省判据——标记正好住在行注释里，
 *  只跳到段尾不判内容，会把最常见的那种写法（`// gates-allow: 理由`）全漏掉。
 *  @param source - 原始源码
 *  @param marker - 理由标记（含冒号）
 *  @param index - `//` 的第一个斜杠下标
 *  @returns 下一步 */
function lineCommentStep(source: string, marker: string, index: number): MarkerStep {
  let cursor = index + 2;
  while (cursor < source.length && source[cursor] !== "\n") {
    cursor += 1;
  }
  const body = source.slice(index, cursor);
  return {
    state: { line: 1, quote: null, block: false },
    skip: cursor - index,
    hit: hasReason(body, marker),
  };
}

/** 字符串字面量里的一步：反斜杠转义跳两个字符，闭合引号清除引号态。
 *  @param char - 当前字符
 *  @param state - 当前状态
 *  @returns 下一步 */
function quoteMarkerStep(char: string, state: MarkerState): MarkerStep {
  if (char === "\\") {
    return { state, skip: 2, hit: false };
  }
  const closed = char === state.quote;
  return { state: { ...state, quote: closed ? null : state.quote }, skip: 1, hit: false };
}

/** 块注释里的一步：星号加斜杠收尾，其余位置判标记。
 *  @param source - 原始源码
 *  @param marker - 理由标记（含冒号）
 *  @param index - 当前下标
 *  @param state - 当前状态
 *  @returns 下一步 */
function blockMarkerStep(
  source: string,
  marker: string,
  index: number,
  state: MarkerState,
): MarkerStep {
  const char = source.charAt(index);
  if (char === "*" && source.charAt(index + 1) === "/") {
    return { state: { ...state, block: false }, skip: 2, hit: false };
  }
  // 理由长度上限 40 字符：标记后面的正文够不够，交给 hasReason 判，这里只定窗口。
  const hit =
    source.startsWith(marker, index) &&
    hasReason(source.slice(index, index + marker.length + 40), marker);
  return { state, skip: 1, hit };
}

/** 一个字符的一步：换行、引号、块注释、注释起始、引号起始各一条。
 *  @param source - 原始源码
 *  @param marker - 理由标记（含冒号）
 *  @param index - 当前下标
 *  @param state - 当前状态
 *  @returns 下一步 */
function markerStep(source: string, marker: string, index: number, state: MarkerState): MarkerStep {
  // charAt 而不是下标取值：越界时给空串，省掉一条永远走不到的兜底分支。
  const char = source.charAt(index);
  const next = source.charAt(index + 1);
  if (char === "\n") {
    // 行注释与单双引号串都在行末结束；模板串与块注释可以跨行。
    const quote = state.quote === TEMPLATE_QUOTE ? TEMPLATE_QUOTE : null;
    return { state: { line: state.line + 1, quote, block: state.block }, skip: 1, hit: false };
  }
  if (state.quote !== null) {
    return quoteMarkerStep(char, state);
  }
  if (state.block) {
    return blockMarkerStep(source, marker, index, state);
  }
  if (char === "/" && next === "*") {
    return { state: { ...state, block: true }, skip: 2, hit: false };
  }
  if (char === "/" && next === "/") {
    const step = lineCommentStep(source, marker, index);
    return { ...step, state: { ...state, quote: state.quote, block: state.block } };
  }
  if (QUOTE_CHARS.has(char)) {
    return { state: { ...state, quote: char }, skip: 1, hit: false };
  }
  return { state, skip: 1, hit: false };
}

/**
 * 扫出**写在注释里**的标记行号（1 起，升序）。
 *
 * 为什么需要：「这个标记有没有免掉任何命中」要比对「候选标记」与「用掉的标记」两份清单，
 * 候选面不能按「行里出现过这串字符」算——标记名本身会出现在常量定义、测试夹具、
 * CHANGELOG 行文里，那些都不是豁免。只有落在注释里的才算候选。
 *
 * 逐字符扫，字符串字面量（含模板串）里的标记不算；正则字面量里的不算同一份小心，
 * 这里只按「注释里没有代码」这一条判，正则里出现标记串的概率低到不值得引入词法器。
 * @param source - 原始源码
 * @param marker - 理由标记（含冒号）
 * @returns 1 起行号数组
 */
export function commentMarkerLines(source: string, marker: string): number[] {
  const found: number[] = [];
  let state: MarkerState = { line: 1, quote: null, block: false };
  let index = 0;
  while (index < source.length) {
    const { state: next, skip, hit } = markerStep(source, marker, index, state);
    if (hit) {
      found.push(state.line);
    }
    state = next;
    index += skip;
  }
  return found;
}

/** CSI 起始字节：ESC `[`。vitest 在管道里仍会着色，汇总行会被切成 `Tests \x1b[1m\x1b[32m881`。 */
const ESC = 27;
const CSI_INTRODUCER = 91;
/** CSI 的收尾字节区间（`@` 到 `~`），逐字节扫掉参数与中间字节。 */
const CSI_FINAL_MIN = 64;
const CSI_FINAL_MAX = 126;

/** 去掉终端着色，供需要匹配人类可读汇总行的门使用；不完整的 CSI 按到文本结尾处理。 */
export function stripAnsi(text: string): string {
  const output: string[] = [];
  let index = 0;
  while (index < text.length) {
    if (text.codePointAt(index) === ESC && text.codePointAt(index + 1) === CSI_INTRODUCER) {
      index += 2;
      while (index < text.length) {
        const code = Number(text.codePointAt(index));
        index += 1;
        if (code >= CSI_FINAL_MIN && code <= CSI_FINAL_MAX) {
          break;
        }
      }
    } else {
      output.push(text.charAt(index));
      index += 1;
    }
  }
  return output.join("");
}

/** 转义正则字面量。 */
export function escapeRegExp(text: string): string {
  return text.replaceAll(/[.*+?^${}()|[\]\\]/gu, String.raw`\$&`);
}

/** 从 `start`（开引号之后）跳到闭引号之后；处理反斜杠转义，未闭合返回 `text.length`。
 *  模板串可以跨行；单/双引号遇到未转义换行就结束，避免把下一行的代码吞进字符串。 */
function afterQuoted(text: string, start: number, quote: string): number {
  let index = start;
  while (index < text.length) {
    const char = text.charAt(index);
    if (char === "\\") {
      if (index + 1 >= text.length) {
        return text.length;
      }
      index += 2;
    } else if (char === quote) {
      return index + 1;
    } else if (char === "\n" || char === "\r") {
      return index;
    } else {
      index += 1;
    }
  }
  return text.length;
}

/** 模板嵌套的硬上限：递归下降在恶意/生成代码的深层模板上会栈溢出。
 *  超过上限时抛出可识别的 RangeError，由扫描门记成「扫描失败」而不是「读失败」；
 *  上限远高于真实源码（十仓最深的样式模板只有个位数层）。 */
export const MAX_TEMPLATE_DEPTH = 256;

function afterTemplateExpression(text: string, start: number, depth = 0): number {
  if (depth > MAX_TEMPLATE_DEPTH) {
    throw new RangeError(`模板嵌套超过 ${String(MAX_TEMPLATE_DEPTH)} 层，无法安全扫描`);
  }
  let index = start;
  let braces = 1;
  while (index < text.length) {
    const char = text.charAt(index);
    if (char === "\\") {
      if (index + 1 >= text.length) {
        return text.length;
      }
      index += 2;
    } else if (char === "'" || char === '"') {
      index = afterQuoted(text, index + 1, char);
    } else if (char === "`") {
      index = afterTemplate(text, index + 1, depth + 1);
    } else if (char === "{") {
      braces += 1;
      index += 1;
    } else if (char === "}") {
      braces -= 1;
      index += 1;
      if (braces === 0) {
        return index;
      }
    } else {
      index += 1;
    }
  }
  return text.length;
}

function afterTemplate(text: string, start: number, depth = 0): number {
  if (depth > MAX_TEMPLATE_DEPTH) {
    throw new RangeError(`模板嵌套超过 ${String(MAX_TEMPLATE_DEPTH)} 层，无法安全扫描`);
  }
  let index = start;
  while (index < text.length) {
    const char = text.charAt(index);
    if (char === "\\") {
      if (index + 1 >= text.length) {
        return text.length;
      }
      index += 2;
    } else if (char === "`") {
      return index + 1;
    } else if (char === "$" && text.charAt(index + 1) === "{") {
      index = afterTemplateExpression(text, index + 2, depth + 1);
    } else {
      index += 1;
    }
  }
  return text.length;
}

export function afterString(text: string, start: number, quote: string): number {
  return quote === "`" ? afterTemplate(text, start) : afterQuoted(text, start, quote);
}
