import { createElement } from "react";
import type { ReactElement } from "react";
import { hasText } from "./text.ts";

/** 进度上限：`max`、`aria-valuemax` 与钳制上界必须同源，三处各写一遍迟早对不上。 */
const PROGRESS_MAX = 100;

/** 原生进度条属性。省略 `value` 表示不确定进度。 */
export interface ProgressBarProps {
  /** 读屏名称，说明正在推进的任务。**调用方必须给出真文案**：空串/纯空白不会被兜底成
   *  别的词，属性整条省掉（见 {@link ProgressBar}）。 */
  readonly label: string;
  /** 0–100 的进度；非有限数值按不确定进度处理。 */
  readonly value?: number | undefined;
}

/** 原生进度条：确定与不确定状态都由浏览器呈现，强调色跟随宿主主题。
 *
 *  空串/纯空白 label 的处理：**省掉 `aria-label` 整条属性**，不写 `aria-label=""`。
 *  这里刻意不兜底成「进度」这类词——本库是跨语言共用的组件层（九个消费仓各自把文案从自己
 *  的语言表里取），在库里写死一句中文会让英文界面冒出中文读屏名，比缺名字更难解释。
 *  省掉属性与写空串的差别在于：空串是一条显式声明「本元素没有名字」，会压掉浏览器本该
 *  从 title/内容推导出的名字；省掉则是「未声明」，推导链照常走。
 *  调用方那侧的正解是 `t(key)` 必须命中语言表——官方 `ctx.locale.bind()` 在 miss 时交回
 *  key 本身而不是空串，所以拿到空串一定是调用处显式写的空值，该在那里修。
 */
export function ProgressBar(props: ProgressBarProps): ReactElement {
  const { value } = props;
  const percent =
    value !== undefined && Number.isFinite(value)
      ? Math.min(PROGRESS_MAX, Math.max(0, value))
      : undefined;
  return createElement("progress", {
    className: "dsu-progress",
    max: PROGRESS_MAX,
    value: percent,
    role: "progressbar",
    ...(hasText(props.label) ? { "aria-label": props.label } : {}),
    "aria-valuemin": 0,
    "aria-valuemax": PROGRESS_MAX,
    "aria-valuenow": percent,
  });
}
