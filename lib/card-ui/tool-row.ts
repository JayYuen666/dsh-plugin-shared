import { Fragment, createElement } from "react";
import type { ReactElement, ReactNode } from "react";
import { StatusDot } from "./badge.ts";
import type { DotTone } from "./badge.ts";

/** 工具调用摘要行：toolview 里一个工具的一次执行。
 *
 *  状态点（`StatusDot`）刻意**不带读屏名**：它在这张行里是纯装饰的视觉锚点，
 *  成败由旁边的相位文字与徽章（HTTP 状态码、`失败`/`完成` 文案）承担——
 *  给点再补一个名字，读屏会把同一件事念两遍。
 *  调用方若要在这张行里表达 ok/warn/err，请把文字放进 `badge` 或 `phase`，
 *  不要只靠颜色（WCAG 1.4.1）；使用该组件的消费方按此约定提供文字状态。
 */
export function ToolRow(props: {
  /** 工具名（等宽呈现）。 */
  name: string;
  tone?: DotTone | undefined;
  /** 右侧相位标注（preparing / start / result）。 */
  phase?: string | undefined;
  /** 头部附加徽章（如 HTTP 状态码）；**状态语义应当落在这里或 `phase` 上**。 */
  badge?: ReactNode;
  children?: ReactNode;
  /** 底部动作区（如「查看轨迹」）。 */
  foot?: ReactNode;
}): ReactElement {
  return createElement(
    "div",
    { className: "dsu-toolrow" },
    createElement(
      "div",
      { className: "dsu-toolrowHead" },
      createElement(StatusDot, { tone: props.tone }),
      createElement("span", { className: "dsu-toolrowName" }, props.name),
      props.badge,
      props.phase === undefined
        ? null
        : createElement("span", { className: "dsu-toolrowPhase" }, props.phase),
    ),
    props.children,
    props.foot === undefined
      ? null
      : createElement("div", { className: "dsu-toolrowFoot" }, props.foot),
  );
}

/** 键值对栅格容器：`ToolRowItem` 必须放进它里面。 */
export function ToolRowGrid(props: { children?: ReactNode }): ReactElement {
  return createElement("div", { className: "dsu-toolrowKv" }, props.children);
}

/** 值的语义色调；缺省与 ok 都用主文字色，warn/err 才着语义色。 */
export type ToolRowValueTone = "ok" | "warn" | "err";

/** 色调 → 类名。用比较而不是裸索引：闭集外的运行期值（数据驱动的 tone）落到末尾那档，
 *  而不是拼出 `class="undefined"`。`ok` 与缺省都是主文字色，因此不必各写一支。 */
function valueClassOf(tone: ToolRowValueTone | undefined): string {
  if (tone === "warn") {
    return "dsu-toolrowVal dsu-toolrowValWarn";
  }
  if (tone === "err") {
    return "dsu-toolrowVal dsu-toolrowValErr";
  }
  return "dsu-toolrowVal";
}

/** 一对键值。等宽呈现，长值折行。 */
export function ToolRowItem(props: {
  label: string;
  value: ReactNode;
  tone?: ToolRowValueTone;
}): ReactElement {
  return createElement(
    Fragment,
    null,
    createElement("span", { className: "dsu-toolrowKey" }, props.label),
    createElement("span", { className: valueClassOf(props.tone) }, props.value),
  );
}
