import { createElement } from "react";
import type { ReactElement } from "react";

/** 原生进度条属性。省略 `value` 表示不确定进度。 */
export interface ProgressBarProps {
  /** 读屏名称，说明正在推进的任务。 */
  readonly label: string;
  /** 0–100 的进度；非有限数值按不确定进度处理。 */
  readonly value?: number | undefined;
}

/** 原生进度条：确定与不确定状态都由浏览器呈现，强调色跟随宿主主题。 */
export function ProgressBar(props: ProgressBarProps): ReactElement {
  const { value } = props;
  const percent =
    value !== undefined && Number.isFinite(value) ? Math.min(100, Math.max(0, value)) : undefined;
  return createElement("progress", {
    className: "dsu-progress",
    max: 100,
    value: percent,
    role: "progressbar",
    "aria-label": props.label,
    "aria-valuemin": 0,
    "aria-valuemax": 100,
    "aria-valuenow": percent,
  });
}
