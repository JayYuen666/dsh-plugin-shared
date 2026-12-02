import { createElement } from "react";
import type { ReactElement, ReactNode } from "react";
import { hasText } from "./text.ts";

/** 空态统一用的「空托盘」线性图标：20px、1.5 描边、currentColor（画板 D 的空状态规范）。
 *  各仓共用一个图形，不各画各的；空态不是错误，所以图形不取语义色。 */
function EmptyTrayIcon(): ReactElement {
  return createElement(
    "span",
    { className: "dsu-emptyIcon", "aria-hidden": true },
    createElement(
      "svg",
      {
        viewBox: "0 0 24 24",
        width: 20,
        height: 20,
        fill: "none",
        stroke: "currentColor",
        strokeWidth: 1.5,
        strokeLinecap: "round",
        strokeLinejoin: "round",
      },
      createElement("polyline", { points: "22 12 16 12 14 15 10 15 8 12 2 12" }),
      createElement("path", {
        d: "M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z",
      }),
    ),
  );
}

/**
 * 节点是否有可读内容：空串、纯空白、`true`、`false`、`null`、`undefined` 都算「没说」。
 *
 * 判据逐值列，不用 `!children`：`0` 是合法正文（计数类空态会走到），而 `false` 是 React 的「不渲染」，
 * 两者在真值判断下同号。数组按元素递归判——`[]`、`[false]` 都没有可读内容。
 *
 * 为什么与 `hasText` 分家：`hasText` 只收字符串（文案判空），这里收整个 `ReactNode`（插槽判空）。
 * 两者共用同一条「空白算没说」的口径，但收窄方向相反——`hasText` 收窄成 string，这里收窄成「说了话」。
 * `true` 也算没说：React 把它渲染成空注释 `<!-- -->`，读屏读不到任何字。单字符的空白串同样如此，
 * 所以字符串一律 trim 后再判。
 * @param children - 待判的节点（可含数组与嵌套数组）
 * @returns 至少有一个节点说得出话时为 true
 */
export function hasContent(children: ReactNode): boolean {
  if (children === undefined || children === null || children === true || children === false) {
    return false;
  }
  if (typeof children === "string") {
    return children.trim() !== "";
  }
  if (Array.isArray(children)) {
    return children.some((child: ReactNode) => hasContent(child));
  }
  return true;
}

/** 空态：空窗口、空列表、无数据。空数据不画空壳，替换整块内容。
 *  图标 + 标题 + 一句指路（为什么空、下一步做什么），不渲染骨架占位。
 *
 *  放置层级：根是 `div`，**不要直接放进 `tbody` / `tr`**。表格的空态由 `DataTable` 在外层整张换掉
 *  （见 table.ts 的 `empty` 分支），嵌进表格结构是非法嵌套。
 *
 *  可读性契约：图标是装饰（`aria-hidden`），语义全在标题与正文的文本上，所以**没有可读文本时整条不画**——
 *  只剩一颗 `aria-hidden` 的图标，对读屏用户等于一片空白。动态播报（「刚刚清空」这类）由调用方用
 *  `role="status"` 包一层负责，组件本身不建 live 区：同一份空态既可能是首屏说明，也可能是每次筛选都刷新
 *  的回执，内置任何一档都会在另一半场景里变成噪音。
 */
export function EmptyState(props: {
  // 三个可选位都显式写 `| undefined`：仓库开了 `exactOptionalPropertyTypes`，
  // 只写 `?` 时调用方传 `title={maybeTitle}`、`plain={cond ? true : undefined}` 会直接类型报错。
  title?: string | undefined;
  children?: ReactNode;
  /** 外层已有卡片/表格边框时用无边框形态（画板 D：块级空态在卡内不再画第二层虚线）。 */
  plain?: boolean | undefined;
}): ReactElement | null {
  // 标题与正文共用同一条判据（text.ts 的 hasText）：空串与纯空白都不留占位。
  const title = hasText(props.title) ? props.title : undefined;
  const body = hasContent(props.children);
  if (title === undefined && !body) {
    return null;
  }
  const children: ReactNode[] = [createElement(EmptyTrayIcon, { key: "icon" })];
  if (title !== undefined) {
    children.push(createElement("span", { key: "title", className: "dsu-emptyTitle" }, title));
  }
  if (body) {
    // 正文容器是 `div` 而不是 `span`：调用方会把段落、列表这类块级元素当正文传进来，
    // `span` 里套 `p`/`div`/`ul` 是非法嵌套（浏览器解析器会把它们挪到 `span` 之外）。
    children.push(
      createElement("div", { key: "body", className: "dsu-emptyBody" }, props.children),
    );
  }
  return createElement(
    "div",
    { className: props.plain === true ? "dsu-empty dsu-emptyPlain" : "dsu-empty" },
    ...children,
  );
}
