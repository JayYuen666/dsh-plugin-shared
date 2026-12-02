import { createElement } from "react";
import type { ReactElement, ReactNode } from "react";
import { Badge } from "./badge.ts";
import { hasContent } from "./empty.ts";
import { InfoTip } from "./field.ts";
import { hasText } from "./text.ts";

/** 设置卡根容器：无外框、纵向排列。 */
export function CardForm(props: { children?: ReactNode | undefined }): ReactElement {
  return createElement("div", { className: "dsu-form" }, props.children);
}

/** 小节：分隔线 + 标题（可带说明按钮、计数徽章、节级开关与右侧动作位）。
 *
 *  标题恒是 `h2`：宿主把插件设置卡挂在 `section.detailSection[data-plugin-config]` 里，那一层没有 `h1`，
 *  官方插件（`dsh-timeline`）的设置面同样用 `h2` 作小节标题，同档不构成跳级。宿主自己的设置面本来就
 *  混用到 `h4`，所以这里不引入可配置的层级——那样每个调用点都要自己猜上下文，跳级只会散得更开。
 *
 *  三个可选位（`hint` / `count` / `actions`）都用「说得出话」判空，而不是 `!== undefined`：
 *  `t()` 缺键回的是键名（只有两条路径会给空串——注册表里显式写了 `""`，或调用方自己拼了空串），
 *  一旦哪天真给了空串，`!== undefined` 会画出一枚 20×4 的空胶囊、一个吃掉标题 8px 宽度的空动作位。
 */
export function Section(props: {
  title: string;
  /** 小节说明：只进标题旁 ⓘ 的上方浮层，不占正文行。空串/纯空白视为未提供。 */
  hint?: string | undefined;
  /** 标题旁的计数徽章文案（如 "4 Provider"）。空串/纯空白视为未提供。 */
  count?: string | undefined;
  /** 节级开关（如“启用自动续跑”）放在标题行右侧。 */
  toggle?: ReactNode;
  /** 标题右侧的动作位（刷新、恢复默认这一类小按钮）。 */
  actions?: ReactNode;
  children?: ReactNode | undefined;
}): ReactElement {
  // 动作位：`false` / `null` / 空串 / 纯空白都算「没给」。空节点仍会占掉标题行的 8px gap，
  // 长标题因此在传了空位时少 8px 可用宽度（实测 200px 容器下 h2 从 200 掉到 192）。
  const hasActions = hasContent(props.toggle) || hasContent(props.actions);
  return createElement(
    "section",
    { className: "dsu-section" },
    createElement(
      "div",
      { className: "dsu-sectionHead" },
      createElement("h2", { className: "dsu-sectionTitle" }, props.title),
      // 空白 hint 不算说明：点开只会得到一个空浮层。
      hasText(props.hint)
        ? createElement(InfoTip, {
            label: props.title,
            detail: props.hint,
            showLabel: false,
            placement: "above",
          })
        : null,
      // 计数徽章同理：`count="   "` 原来会画出 20×4 的可见空胶囊（正常徽章是 27×22）。
      hasText(props.count) ? createElement(Badge, { tone: "business" }, props.count) : null,
      hasActions
        ? createElement("div", { className: "dsu-sectionActions" }, props.toggle, props.actions)
        : null,
    ),
    props.children,
  );
}

/** 紧凑栅格：只用于工具开关这类重复布尔项。 */
export function FieldGrid(props: { children?: ReactNode | undefined }): ReactElement {
  return createElement("div", { className: "dsu-grid" }, props.children);
}

/** 双列字段栅格：并排两组 Field（标签在上、控件在下），窄屏折单列。
 *  只放 Field 系组件——栅格假定子项是 `.dsu-field`，别的节点会失去 `margin: 0 -8px` 那一档对齐。 */
export function FieldTwoCol(props: { children?: ReactNode | undefined }): ReactElement {
  return createElement("div", { className: "dsu-fieldCols" }, props.children);
}

/** 一行状态 chips，以 `·` 分隔。
 *
 *  分隔符是 `aria-hidden` 的，且必须是**前一条目的尾随子节点**——读屏会把拼进正文的间隔号念出来
 *  （「候选 1 点 生效 2」），而独立的 flex 子项在换行时会跟着跑到行首（实测 120px 宽下三行里有两行
 *  以 `· ` 开头）。改成尾随子节点后，条目与它的分隔符只有一个换行单元，行首不会再出现孤立间隔号；
 *  前侧的 8px 间距由 `.dsu-statusItem` 的 `margin-left` 给（原来由 flex `gap` 给），视觉与原来一致。
 *  间隔号里那个 `\u2060`（WORD JOINER）不是装饰：没有它时，超长条目会让 `· ` 的尾随空格单独折断，
 *  分隔符仍会落到下一行行首（40→420px × 六组条目实测 4 次）。
 *
 *  空串与纯空白条目按「没说」丢掉，且丢在**拼装之前**：先拼后丢会留下 `A· · B` 两个相邻间隔号。
 *  过滤后一条不剩时整条不画，与空清单同解。
 */
export function StatusBar(props: { items: readonly string[] }): ReactElement | null {
  const items = props.items.filter((item) => hasText(item));
  if (items.length === 0) {
    return null;
  }
  const children: ReactElement[] = [];
  for (const [index, item] of items.entries()) {
    children.push(
      createElement(
        "span",
        { key: `item-${index}`, className: "dsu-statusItem" },
        item,
        // 末条目不带分隔符：行尾的 `·` 只会让人以为后面还有内容。
        index === items.length - 1
          ? null
          : createElement(
              "span",
              { key: "sep", className: "dsu-statusSep", "aria-hidden": true },
              "\u2060· ",
            ),
      ),
    );
  }
  return createElement("div", { className: "dsu-statusbar" }, ...children);
}
