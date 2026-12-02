/**
 * 卡片层共用的「这段文案到底说没说」判据：**空串与纯空白都算没说**。
 *
 * 为什么单立一枚：徽章、状态点、空态、字段标签、帮助浮层原来各写一份
 * `value !== undefined` 或 `value !== ""`，于是「程序拼出来的空串」与
 * 「翻译表缺键」这两种最常见的空文案会自动变成**有效内容**——一枚没有名字的
 * `role="img"`、一个 0 高却带着外边距的标题位、一个只有图标的 aria-hidden 空态。
 * 判据本身只有一条，分散在各模块里就一定会漂移。
 */

/**
 * 这段文案是否有可读内容（空串与纯空白都算「没说」）。
 * @param value - 待判的文案
 * @returns 有内容时为 true，并收窄成 string
 */
export function hasText(value: string | undefined): value is string {
  return value !== undefined && value.trim() !== "";
}

/**
 * 把若干段文案用空格拼成一条（空的段落整段丢掉，不留多余空格）。
 *
 * 读屏与浮层共用同一条拼法：`joinText(undefined, "一句话")` 给出 `"一句话"`，
 * 而不是 `"undefined 一句话"` 或 `" 一句话"`。
 * @param parts - 候选段落，顺序即输出顺序
 * @returns 用单个空格连接的已过滤文本
 */
export function joinText(...parts: readonly (string | undefined)[]): string {
  return parts.filter((part) => hasText(part)).join(" ");
}
