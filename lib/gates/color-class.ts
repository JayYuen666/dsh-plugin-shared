// lib/gates/color-class.ts —— Tailwind 颜色 class token 的识别。
// 从 color-context.ts 拆出：同一份 `[...]` 深度扫描同时服务 @apply、className、
// 数组元素与对象键，独立文件避免颜色语境主文件越过行数上限。

/** Tailwind 的任意值颜色 class：bg-[...] / text-[...] / border-[...] 等。 */
export const TAILWIND_COLOR =
  /(?:^|:)!?(?:bg|text|border(?:-[trblxyse])?|ring(?:-offset)?|shadow|outline|fill|stroke|accent|caret|decoration|divide|placeholder|from|via|to)-\[|(?:^|:)!?\[(?:color|background(?:-color|-image)?|border(?:-(?:color|top|right|bottom|left|[trblxyse])(?:-color)?)?|outline(?:-color)?|text-decoration(?:-color)?|caret-color|accent-color):/u;

/** 空白与 `@apply` 前缀的静态正则：class token 识别是热路径，避免每次调用重编译。 */
const WHITESPACE = /\s/u;
const APPLY_PREFIX = /(?:^|[^\w$])@apply\b/u;

/** 字符串里颜色前面最后一个 Tailwind 颜色 class token；不是 class 语境时为空串。
 *  只认 `className` 这类宿主的字符串，且颜色必须在 `[...]` 里面；`bg-[red]#fff`
 *  的 `#fff` 在括号外，不算。 */
export function classTokenAt(content: string, index: number): string {
  let depth = 0;
  let tokenStart = 0;
  for (let cursor = 0; cursor < index; cursor += 1) {
    const char = content.charAt(cursor);
    if (char === "[") {
      depth += 1;
    } else if (char === "]") {
      depth = Math.max(0, depth - 1);
    } else if (WHITESPACE.test(char) && depth === 0) {
      tokenStart = cursor + 1;
    }
  }
  if (depth === 0) {
    return "";
  }
  const token = content.slice(tokenStart, index);
  return TAILWIND_COLOR.test(token) ? token : "";
}

/** `@apply ${cond ? "bg-[#fff]" : ""}` 里的 class 值：目标列在内层引号里，
 *  而 `stringAt` 看到的是外层 CSS 模板；只从内层引号后的内容取 token。 */
export function applyInterpolationToken(content: string): string {
  const quote = Math.max(
    content.lastIndexOf('"'),
    content.lastIndexOf("'"),
    content.lastIndexOf("`"),
  );
  if (quote === -1 || !APPLY_PREFIX.test(content.slice(0, quote))) {
    return "";
  }
  const inner = content.slice(quote + 1);
  return classTokenAt(inner, inner.length);
}
