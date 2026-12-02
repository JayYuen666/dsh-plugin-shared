import { hasText } from "./text.ts";

/**
 * 字段的设置值介绍统一送进 ⓘ 悬浮提示（设计稿口径：行内不放介绍文字，标签下只有控件，
 * 说明随 ⓘ 按钮 hover/键盘聚焦/点击钉住时展开）。
 *
 * 返回体只有一个 `detail` 位：`hint` 位**已废弃**——设计稿改版后所有说明都进浮层，行内不再
 * 承载介绍文字，留着那个字段只会让调用方以为「短文本走 hint、长文本走 detail」的拆分还在。
 * 类型收窄成单字段属于 patch 级改动（不删导出名、不改调用形状，展开进 props 后仍是同一位）。
 *
 * 空串与纯空白返回**空对象**而不是 `{ detail: "" }`：调用方一律用 `...splitHint(...)` 展开，
 * 交出空串会让 `FieldLabel` 长出一枚点开什么都没有的 ⓘ（翻译表缺键时 `t()` 就回空串）。
 * 下游 `hasText` 那条判据仍在，两处不是二选一：这里是「根本不产生这一位」，那里是「传进来的
 * 空串不算内容」。
 * @param text - 完整说明
 * @returns 浮层详情（`detail` 位，FieldLabel 渲染成 ⓘ 按钮）；没有可读内容时是空对象
 */
export function splitHint(text: string): { readonly detail?: string } {
  return hasText(text) ? { detail: text } : {};
}
