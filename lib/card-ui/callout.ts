import { createElement } from "react";
import type { ReactElement, ReactNode } from "react";
import { hasContent } from "./empty.ts";

/** 警示条色调。 */
export type CalloutTone = "info" | "ok" | "warn" | "err";

const CALLOUT_CLASS: Record<CalloutTone, string> = {
  info: "dsu-callout dsu-calloutInfo",
  ok: "dsu-callout dsu-calloutOk",
  warn: "dsu-callout dsu-calloutWarn",
  err: "dsu-callout dsu-calloutErr",
};

const ICON_CLASS: Record<CalloutTone, string> = {
  info: "dsu-calloutIcon",
  ok: "dsu-calloutIcon dsu-calloutIconOk",
  warn: "dsu-calloutIcon dsu-calloutIconWarn",
  err: "dsu-calloutIcon dsu-calloutIconErr",
};

/** 各色调的图形符号。SVG 是图形不是文案，`aria-hidden` 后由正文承载语义。 */
const ICON_SVG: Record<CalloutTone, ReactElement> = {
  info: createElement(
    "svg",
    { width: 10, height: 10, viewBox: "0 0 12 12", "aria-hidden": true },
    createElement("path", {
      d: "M6 5.4v3.8",
      fill: "none",
      stroke: "currentColor",
      strokeWidth: 1.6,
      strokeLinecap: "round",
    }),
    createElement("circle", { cx: 6, cy: 3.2, r: 0.9, fill: "currentColor" }),
  ),
  ok: createElement(
    "svg",
    { width: 10, height: 10, viewBox: "0 0 12 12", "aria-hidden": true },
    createElement("path", {
      d: "M2.5 6.5 5 9l4.5-5.5",
      fill: "none",
      stroke: "currentColor",
      strokeWidth: 1.6,
      strokeLinecap: "round",
      strokeLinejoin: "round",
    }),
  ),
  warn: createElement(
    "svg",
    { width: 10, height: 10, viewBox: "0 0 12 12", "aria-hidden": true },
    createElement("path", {
      d: "M6 2.5v4.4",
      fill: "none",
      stroke: "currentColor",
      strokeWidth: 1.6,
      strokeLinecap: "round",
    }),
    createElement("circle", { cx: 6, cy: 9.3, r: 0.9, fill: "currentColor" }),
  ),
  err: createElement(
    "svg",
    { width: 10, height: 10, viewBox: "0 0 12 12", "aria-hidden": true },
    createElement("path", {
      d: "M3.2 3.2 8.8 8.8M8.8 3.2 3.2 8.8",
      fill: "none",
      stroke: "currentColor",
      strokeWidth: 1.6,
      strokeLinecap: "round",
    }),
  ),
};

/**
 * 色调归一：闭集外的值一律回落到 `info`。
 *
 * `tone` 在类型上是闭集，但这枚组件是公开 API，调用方可能把**数据**里的语气直接传进来
 * （Insights 的行级语气就是这种形状）。运行期漏进闭集外的值时，三个 `Record` 的下标会顺着
 * 原型链取到东西：`"constructor"` 取到函数、`"__proto__"` 取到对象，前者被 React 当子节点
 * 渲染、后者连 `className` 都成了非法值——实测直接抛 `Objects are not valid as a React child`。
 * 用 `switch` 而不是 `table[tone]`：它一次完成「判定 + 取默认值」，不需要类型断言。
 * @param tone - 调用方给的色调（可能来自数据；缺省由调用点折成空串）
 * @returns 闭集内的色调
 */
function normalizeTone(tone: string): CalloutTone {
  switch (tone) {
    case "ok":
    case "warn":
    case "err": {
      return tone;
    }
    default: {
      return "info";
    }
  }
}

/**
 * 警示条：提示、降级说明、越界原因这一类需要与正文区分的完整句子。
 *
 * 无障碍契约分两半：图标是装饰（`aria-hidden`），语义全在正文；**动态播报由调用方负责**——
 * 必须立刻念出来的失败用 `role="alert"` 包一层（dsh-scrapling 的保存失败就是这样），只作状态显示
 * 的用 `role="status"`，静态说明不加 live 区。组件不内置 role：同一份 Callout 既可能是首屏说明，
 * 也可能是每次保存都刷新一次的回执，内置任何一档都会在另一半里变成噪音。同理它也不承担字段错误的
 * aria 关联——那是输入组件自己的 `errorId` / `aria-errormessage`，而这里的 `field` 是 `data-field`
 * 测试锚点，不是 DOM id，不能当 `aria-describedby` 的目标。
 */
export function Callout(props: {
  tone?: CalloutTone | undefined;
  /** 设置键名锚点（`data-field`，供测试定位），不是 DOM id。 */
  field?: string | undefined;
  children?: ReactNode;
}): ReactElement | null {
  if (!hasContent(props.children)) {
    return null;
  }
  const tone = normalizeTone(props.tone ?? "");
  return createElement(
    "div",
    { className: CALLOUT_CLASS[tone], "data-field": props.field },
    createElement("span", { className: ICON_CLASS[tone], "aria-hidden": true }, ICON_SVG[tone]),
    // 正文必须自成一格：`.dsu-callout` 是 flex，裸文本节点与混排的 strong/link 会各自成为
    // 一个 flex 项，换行位置与行高都不再按一段连续文字算（实测 360px 宽下高度从 42 涨到 63）。
    createElement("div", { className: "dsu-calloutBody" }, props.children),
  );
}
