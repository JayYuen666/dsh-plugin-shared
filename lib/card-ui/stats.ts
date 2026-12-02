import { createElement } from "react";
import type { ReactElement, ReactNode } from "react";

/** KPI 瓦片栅格的入参。 */
export interface KpiGridProps {
  children?: ReactNode;
}

/** KPI 瓦片栅格：auto-fit 排布，窄容器自动折行。 */
export function KpiGrid(props: KpiGridProps): ReactElement {
  return createElement("div", { className: "dsu-kpiGrid" }, props.children);
}

/** 瓦片内的涨跌标注；涨跌方向只决定着色，文案由调用方给全。 */
export interface KpiDelta {
  direction: "up" | "down";
  text: string;
}

/** 单格 KPI 的入参；导出成具名类型，方便调用方包装或用 `Omit<>` 扩展。 */
export interface KpiTileProps {
  label: string;
  value: ReactNode;
  unit?: string | undefined;
  sub?: string | undefined;
  delta?: KpiDelta | undefined;
  /**
   * 可数整数的原始值：给了就渲染 `data-count`，由样式表播一次数字滚动动画。
   * 只有「次数」这类可数整数才传——格式化串（`4.0k`/`62%`）反解析是近似值，
   * 拿去当动画目标是把近似当精确。
   */
  count?: number | undefined;
}

/** 单格 KPI：数值一律 tabular-nums；`value` 建议传已格式化的字符串（如 "46.2k"）。 */
export function KpiTile(props: KpiTileProps): ReactElement {
  const children: ReactNode[] = [createElement("div", { className: "dsu-kpiLabel" }, props.label)];
  // 只有非负安全整数才开动画：`@property --dsu-count-target` 声明的是 `syntax: "<integer>"`，
  // 小数 / NaN / Infinity / 超出安全范围的整数都会被 CSS 判成非法值、按 initial-value 回落 0，
  // 而 `.dsu-kpiNum[data-count]` 又把原文本 `font-size: 0` 藏掉，最后靠 `counter()` 画出来——
  // 结果是卡片上赫然印着 0，既没有报错也没有对不上的痕迹。这类值退回普通文本渲染。
  const counted =
    props.count !== undefined && Number.isSafeInteger(props.count) && props.count >= 0;
  const countStyle = counted ? ({ "--dsu-count-target": String(props.count) } as const) : undefined;
  // 计数动画的锚点必须只包住 value 本身：伪元素 ::after 永远排在所有子节点之后，
  // 若把 data-count 挂在 .dsu-kpiValue 上，unit 会先被画出来、计数落在它右边，
  // 于是「128k」变成「k128」。包一层只装 value 的 span，unit 仍是它的兄弟节点。
  const valueNode = counted
    ? createElement(
        "span",
        { key: "count", className: "dsu-kpiNum", "data-count": props.count, style: countStyle },
        props.value,
      )
    : props.value;
  const valueChildren: ReactNode[] = [valueNode];
  if (props.unit !== undefined) {
    valueChildren.push(createElement("span", { className: "dsu-kpiUnit" }, props.unit));
  }
  children.push(createElement("div", { className: "dsu-kpiValue" }, ...valueChildren));
  if (props.sub !== undefined) {
    children.push(createElement("div", { className: "dsu-kpiSub" }, props.sub));
  }
  if (props.delta !== undefined) {
    children.push(
      createElement(
        "span",
        {
          className: `dsu-kpiDelta ${
            props.delta.direction === "up" ? "dsu-kpiDeltaUp" : "dsu-kpiDeltaDown"
          }`,
        },
        props.delta.text,
      ),
    );
  }
  return createElement("div", { className: "dsu-kpi" }, ...children);
}
