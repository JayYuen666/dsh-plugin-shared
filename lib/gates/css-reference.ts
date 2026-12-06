// lib/gates/css-reference.ts —— CSS 引用函数（url/element/paint）的定位。
// 从 color-context.ts 拆出：这些函数只做括号与字符串词法，不参与颜色属性判定，
// 独立文件让颜色语境主文件保持在行数上限内，也让颜色 gate 的调用面更清楚。

import { afterString } from "./text.ts";

const URL_FUNCTIONS: readonly string[] = ["url("];
const OPAQUE_CSS_FUNCTIONS: readonly string[] = ["url(", "element(", "paint("];
const WORD_BOUNDARY = /[\w$.-]/u;

/** 从 cursor 起匹配一个完整函数名；抽成函数避免在扫描循环里创建闭包。 */
function functionNameAt(line: string, cursor: number, names: readonly string[]): string {
  for (const name of names) {
    if (line.slice(cursor, cursor + name.length).toLowerCase() === name) {
      return name;
    }
  }
  return "";
}

/** 引用函数内部的括号状态。 */
interface ReferenceState {
  open: boolean;
  depth: number;
}

/** 吃掉引用函数内部的一个字符；返回步进长度。 */
function stepInsideReference(state: ReferenceState, char: string): number {
  if (char === "\\") {
    return 2;
  }
  if (char === "(") {
    state.depth += 1;
  } else if (char === ")") {
    state.depth -= 1;
    if (state.depth <= 0) {
      state.open = false;
    }
  }
  return 1;
}

/** 目标列在这个字符串里，且字符串内容仍有一个未闭合的引用函数名。 */
function stringReferenceAt(
  line: string,
  cursor: number,
  targetColumn: number,
  names: readonly string[],
): boolean {
  const lower = line.slice(cursor + 1, targetColumn).toLowerCase();
  return names.some((name) => {
    const at = lower.lastIndexOf(name);
    return at !== -1 && !lower.slice(at).includes(")");
  });
}

/** 扫一行；返回 true 表示目标列落在未闭合的引用函数里。
 *  `targetColumn` 只在目标行为实际列号，其余行传 -1。 */
function scanReferenceLine(
  line: string,
  end: number,
  targetColumn: number,
  names: readonly string[],
  state: ReferenceState,
): boolean {
  let cursor = 0;
  while (cursor < end) {
    const char = line.charAt(cursor);
    if (char === '"' || char === "'" || char === "`") {
      const stringEnd = afterString(line, cursor + 1, char);
      if (
        targetColumn > cursor &&
        targetColumn <= stringEnd &&
        (state.open || stringReferenceAt(line, cursor, targetColumn, names))
      ) {
        return true;
      }
      cursor = stringEnd;
    } else if (state.open) {
      cursor += stepInsideReference(state, char);
    } else {
      const matched = functionNameAt(line, cursor, names);
      if (matched.length > 0 && (cursor === 0 || !WORD_BOUNDARY.test(line.charAt(cursor - 1)))) {
        state.open = true;
        state.depth = 1;
        cursor += matched.length;
      } else {
        cursor += 1;
      }
    }
  }
  return false;
}

/** CSS 里参数不是颜色的函数族：`element(#id)` 是元素 ID，`paint(name)` 是
 *  worklet 名，`url(#id)` 是引用；它们的参数都长得像颜色但不是颜色。
 *  名字匹配按完整函数名做，避免把 `my-url(` 当成 `url(`。 */
function isInsideFunctionAt(
  lines: readonly string[],
  lineIndex: number,
  column: number,
  names: readonly string[],
): boolean {
  if (!Number.isInteger(lineIndex) || lineIndex < 0 || lineIndex >= lines.length) {
    return false;
  }
  if (!Number.isFinite(column) || column <= 0) {
    return false;
  }
  const targetLine = lines[lineIndex] ?? "";
  const targetColumn = Math.min(Math.floor(column - 1), targetLine.length);
  const startLine = Math.max(0, lineIndex - 64);
  const targetLower = targetLine.slice(0, targetColumn).toLowerCase();
  if (
    !names.some((name) => targetLower.includes(name)) &&
    !lines.slice(startLine, lineIndex).some((item) => {
      const lower = item.toLowerCase();
      return names.some((name) => lower.includes(name));
    })
  ) {
    return false;
  }
  const state: ReferenceState = { open: false, depth: 0 };
  for (let index = startLine; index <= lineIndex; index += 1) {
    const line = lines[index] ?? "";
    const end = index === lineIndex ? targetColumn : line.length;
    if (scanReferenceLine(line, end, index === lineIndex ? targetColumn : -1, names, state)) {
      return true;
    }
  }
  return state.open;
}

/** 颜色是否落在 `url(...)` 里；字符串里的 `url(` 也算（`fill="url(#fff)"`）。 */
export function isInsideUrlAt(
  lines: readonly string[],
  lineIndex: number,
  column: number,
): boolean {
  return isInsideFunctionAt(lines, lineIndex, column, URL_FUNCTIONS);
}

/** `url(...)` / `element(...)` / `paint(...)`：参数是引用或名字，不是颜色。 */
export function isInsideOpaqueCssAt(
  lines: readonly string[],
  lineIndex: number,
  column: number,
): boolean {
  return isInsideFunctionAt(lines, lineIndex, column, OPAQUE_CSS_FUNCTIONS);
}

/** 单行版本：给 helper 测试与同一行的快速判定用。 */
export function isInsideUrl(line: string, column: number): boolean {
  return isInsideUrlAt([line], 0, column);
}
