import { createElement } from "react";
import type { ReactElement } from "react";
import { hasText } from "./text.ts";

/** 页签选项。 */
export interface SegmentedOption {
  value: string;
  label: string;
}

/** 分段页签：视图切换（如统计形态、时间粒度）。选中态由 `value` 控制。
 *
 *  ARIA 语义刻意用 `group` + `aria-pressed`，不是 `tablist` / `tab`：这排按钮只换「看哪一种」，
 *  背后没有 `tabpanel` 元素，也不做 roving tabindex。声称 tabs 却给不出面板时，读屏会宣布
 *  「选项卡」然后找不到对应内容；而做全套 Tabs 键盘模型（方向键、单一 Tab 停靠点、
 *  aria-controls 指向面板）在本组件不知道面板 id 的前提下只能靠编。
 *  `group` + `aria-pressed` 表达的是「一组互斥的开关按钮」，正是这里的实际形态，
 *  Tab 键逐个停靠对只有两三枚按钮的开关组也合理。
 */
export function Segmented(props: {
  options: readonly SegmentedOption[];
  value: string;
  onChange: (next: string) => void;
  /** 无障碍组名（group 的 aria-label）。空串/纯空白视为未提供，不写空名。 */
  ariaLabel?: string | undefined;
}): ReactElement {
  return createElement(
    "div",
    {
      className: "dsu-seg",
      role: "group",
      ...(hasText(props.ariaLabel) ? { "aria-label": props.ariaLabel } : {}),
    },
    ...props.options.map((option) =>
      createElement(
        "button",
        {
          key: option.value,
          type: "button",
          className: "dsu-segBtn",
          "aria-pressed": option.value === props.value,
          "data-value": option.value,
          ...(hasText(option.label) ? {} : { "aria-label": option.value }),
          onClick: () => {
            // 点已选中项不该再发一次：下游常把它直接接到重新拉取上，
            // 多出来的这次回调会变成一次看不见的重复请求。
            if (option.value === props.value) {
              return;
            }
            props.onChange(option.value);
          },
        },
        option.label,
      ),
    ),
  );
}
