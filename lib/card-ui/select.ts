/// <reference lib="dom" />
import { useDomId } from "./ids.ts";
import {
  createElement,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type {
  FocusEvent as ReactFocusEvent,
  KeyboardEvent as ReactKeyboardEvent,
  MouseEvent as ReactMouseEvent,
  ReactElement,
  ReactNode,
} from "react";
import { Field } from "./field.ts";
import type { FieldBase } from "./field.ts";
import { hasText } from "./text.ts";
import { anchorPlacementOff, cssAnchorSupported } from "./anchor.ts";

/** 一个候选项。`value` 必须在整份 options 里唯一：它同时是 React key 与选中判断依据。 */
export interface SelectOption {
  value: string;
  label: string;
  disabled?: boolean;
  group?: string;
}

/** 一个可选项在整份 options 里的位置。
 *
 *  `index` 保留原始下标：它同时是选项 DOM id 的尾段与 `active` 的取值，而 `active` 必须能
 *  定位到「第几个可选项」（键盘上下移动靠它），所以两份下标不能混用。
 */
interface EnabledOption {
  readonly option: SelectOption;
  readonly index: number;
}

/** 走一遍 options 挑出可选项。放在组件外：它是纯函数，写进组件只会多一条每轮重建的依赖。
 * @param options - 候选项
 * @returns 可选项清单，`index` 是它在原表里的下标
 */
function enabledOf(options: readonly SelectOption[]): EnabledOption[] {
  const enabled: EnabledOption[] = [];
  for (const [index, option] of options.entries()) {
    if (option.disabled !== true) {
      enabled.push({ option, index });
    }
  }
  return enabled;
}

/** 本控件的 `aria-describedby` 与 `aria-errormessage` 目标。
 *
 *  bare 变体不渲染 Field，`${controlId}-hint` / `${controlId}-err` 这两个元素**不存在**；
 *  照旧拼引用会得到无效 IDREF（读屏静默丢弃）。非 bare 时还要按「Field 真的画了那个节点」判：
 *  Field 把空串与纯空白当成没给、不画 srOnly 节点，这里若只判 `!== undefined`，同样指向空处。
 *  两处判据必须同源，所以这里也走 `hasText`。
 * @param props - 字段属性
 * @param controlId - 控件 id
 * @param bare - 是否不画 Field 外壳
 *  第三个出口 `invalid` 按**文案**判（`hasText`），不能按 `errorId !== undefined` 推：bare 变体
 *  从不渲染错误节点，可这不代表字段一定有效——它的无效态只由调用方给的文案表达。
 *  旧实现判 `invalidText !== undefined`，于是传空串或纯空白的调用方会得到「读屏读不出错误、
 *  边框却标红」的控件（`Field` 已按 `hasText` 判、不画节点），两边各说一套。
 * @param props - 字段属性
 * @param controlId - 控件 id
 * @param bare - 是否不画 Field 外壳
 * @returns 描述串（可能为空串）、错误节点 id 与无效态
 */
function describedIdsOf(
  props: FieldBase,
  controlId: string,
  bare: boolean,
): {
  readonly describedBy: string;
  readonly errorId: string | undefined;
  readonly invalid: boolean;
} {
  const hasNote = hasText(props.hint) || hasText(props.detail);
  const hintId = bare || !hasNote ? undefined : `${controlId}-hint`;
  const errorId = bare || !hasText(props.invalidText) ? undefined : `${controlId}-err`;
  return {
    describedBy: [hintId, errorId].filter((part) => part !== undefined).join(" "),
    errorId,
    invalid: hasText(props.invalidText),
  };
}

/** 单个候选项的按钮。 */
interface OptionNodeArgs {
  readonly option: SelectOption;
  readonly index: number;
  readonly baseId: string;
  readonly activeValue: string | null;
  readonly selected: string;
  readonly onPick: (value: string) => void;
  readonly onHover: (value: string) => void;
}

/** 画一个候选项。
 *
 *  `aria-selected` 必须按「本项的值是否等于当前值」判，不能按 `active` 判：`active` 只是键盘
 *  光标，选中态在确认之前不变。`tabIndex: -1` 与 `onMouseDown` 的 preventDefault 一起把焦点
 *  锁在触发器上（aria-activedescendant 模型），否则点击选项会先把焦点移进浮层。
 * @param args - 候选项、下标、id 前缀、活动项、当前值、选中与悬停回调
 * @returns 选项按钮
 */
function createOptionNode(args: OptionNodeArgs): ReactNode {
  const { option, index, baseId, activeValue, selected, onPick, onHover } = args;
  return createElement(
    "button",
    {
      key: `option-${option.value}`,
      type: "button",
      role: "option",
      id: `${baseId}-${index}`,
      className: "dsu-option",
      tabIndex: -1,
      "data-value": option.value,
      "aria-selected": option.value === selected,
      "data-active": option.value === activeValue,
      ...(hasText(option.label) ? {} : { "aria-label": option.value }),
      disabled: option.disabled === true,
      onMouseDown: (event: ReactMouseEvent<HTMLButtonElement>): void => {
        // 指针按下不转移焦点：键盘交互始终留在触发器上（aria-activedescendant 模型）。
        event.preventDefault();
      },
      onClick: () => {
        onPick(option.value);
      },
      onMouseEnter: () => {
        /* v8 ignore next -- happy-dom 对 disabled 元素不派发 mouse 事件；浏览器实现各有差异，保留禁用检查 */
        if (option.disabled !== true) {
          onHover(option.value);
        }
      },
    },
    createElement("span", null, option.label),
    createElement(
      "svg",
      {
        className: "dsu-check",
        width: 14,
        height: 14,
        viewBox: "0 0 14 14",
        "aria-hidden": true,
      },
      createElement("path", {
        d: "M2.5 7.5l3 3 6-7",
        fill: "none",
        stroke: "currentColor",
        strokeWidth: 1.5,
        strokeLinecap: "round",
        strokeLinejoin: "round",
      }),
    ),
  );
}

interface OptionListArgs {
  readonly options: readonly SelectOption[];
  readonly baseId: string;
  readonly activeValue: string | null;
  readonly selected: string;
  readonly onPick: (value: string) => void;
  readonly onHover: (value: string) => void;
}

/** 把候选项摊成节点树，分组要真的包进 `role="group"` + `aria-labelledby`。
 *
 *  只画一个 `role="presentation"` 的标题时，`SelectOption.group` 的语义在读屏里完全丢失
 *  （读出来只是一串平铺的 option，听不出归属）。同名组连续出现算一段；同名组重复出现
 *  在两处时各成独立一段（key 带该段起始下标）。
 * @param args - 候选项、id 前缀、活动项、当前值与两个回调
 * @returns 顶层节点清单
 */
function optionNodesOf(args: OptionListArgs): ReactNode[] {
  const { options, baseId, activeValue, selected, onPick, onHover } = args;
  const nodes: ReactNode[] = [];
  let lastGroup: string | undefined;
  // 一段正在收的组把标签与 children 存在同一个值里：分成两个变量时会出现「children 在、
  // 标签不在」的中间态，那个状态永远走不到，却逼出一句 `lastGroup ?? ""` 的假兜底
  // （覆盖率门禁点名才暴露）。合起来之后类型上就不存在「有 children 没标签」。
  let group: { readonly label: string; readonly children: ReactNode[] } | null = null;
  let groupStart = 0;
  const flushGroup = (): void => {
    if (group === null) {
      return;
    }
    const { label, children } = group;
    const groupId = `${baseId}-group-${groupStart}`;
    nodes.push(
      createElement(
        "div",
        { key: `group-${groupStart}-${label}`, role: "group", "aria-labelledby": groupId },
        createElement("div", { key: "label", id: groupId, className: "dsu-optionGroup" }, label),
        ...children,
      ),
    );
    group = null;
  };
  for (const [index, option] of options.entries()) {
    if (option.group !== lastGroup) {
      flushGroup();
      lastGroup = option.group;
      groupStart = index;
      group = option.group === undefined ? null : { label: option.group, children: [] };
    }
    // 有分组时选项进该组的 children，否则留在顶层列表里。
    const target = group === null ? nodes : group.children;
    target.push(
      createOptionNode({ option, index, baseId, activeValue, selected, onPick, onHover }),
    );
  }
  flushGroup();
  return nodes;
}

/** 一次按键要走的那一段：分支体单独成函数，`SelectField` 里只留「取上下文再调用」。 */
interface SelectKeyArgs {
  readonly event: ReactKeyboardEvent<HTMLButtonElement>;
  readonly open: boolean;
  readonly enabled: readonly EnabledOption[];
  readonly openMenu: () => void;
  readonly move: (delta: number) => void;
  readonly selectActive: () => void;
  readonly close: () => void;
  readonly setActiveValue: (value: string) => void;
}

/** 触发器上的键盘交互（WAI-ARIA combobox + listbox 的键盘惯例）。
 *
 *  Escape 只在菜单开着时消费：收起态还 `stopPropagation`，会把这层 keydown 从外层对话框里
 *  一起吞掉——用户第一次按收起下拉、第二次却关不掉弹窗。开着时仍要拦下，否则外层 modal
 *  同一次按键会把两层一起关掉。
 * @param args - 按键事件与当前状态、四个动作回调
 */
function handleSelectKey(args: SelectKeyArgs): void {
  const { event, open, enabled, openMenu, move, selectActive, close, setActiveValue } = args;
  if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    event.preventDefault();
    if (!open) {
      openMenu();
      return;
    }
    move(event.key === "ArrowDown" ? 1 : -1);
    return;
  }
  if (event.key === "Home" || event.key === "End") {
    event.preventDefault();
    if (!open) {
      openMenu();
    }
    const entry = event.key === "Home" ? enabled.at(0) : enabled.at(-1);
    /* v8 ignore next 2 -- enabled 为空时 openMenu 不会打开；打开态由归一 effect 保证非空 */
    if (entry === undefined) {
      return;
    }
    setActiveValue(entry.option.value);
    return;
  }
  if (event.key === "Enter" || event.key === " ") {
    event.preventDefault();
    if (open) {
      selectActive();
      return;
    }
    openMenu();
    return;
  }
  if (event.key === "Escape") {
    if (!open) {
      // 收起态不消费：外层对话框还要靠这次 Escape 收自己那一层。
      return;
    }
    event.stopPropagation();
    event.preventDefault();
    close();
    return;
  }
  if (event.key === "Tab") {
    close();
  }
}

/** 浮层与触发器的块向间隙（px）：与样式表 `.dsu-menu` 的 `margin-top` 同源。 */
const MENU_BLOCK_GAP = 6;
/** 浮层距视口边缘的最小留白（px）。 */
const VIEWPORT_MARGIN = 8;

/** 无事可做的清理函数：只在关闭态那一支用，让 effect 的两条出口形状一致。 */
const NOOP_DESTRUCTOR = (): void => {
  /* 关闭时没有注册任何监听器，也没有需要复位的定位。 */
};

/** 自定义下拉：浮层固定定位，键盘可选，点击外部关闭。 */
export function SelectField(
  props: FieldBase & {
    value: string;
    options: readonly SelectOption[];
    onChange: (next: string) => void;
    /** 表格单元格、页头筛选这类紧凑场景：不画 Field 外壳（标签行与说明位都不占高）。 */
    bare?: boolean;
  },
): ReactElement {
  const [open, setOpen] = useState(false);
  // 活动项存**值**而不是下标：同一段 options 重排（异步刷新、筛选、插队）之后，下标仍然合法
  // 却指向了另一个候选，回车提交的就不再是用户看见的那一项。值不会漂。
  const [activeValue, setActiveValue] = useState<string | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  // 控件 id 跨渲染稳定后，它的 `-hint` / `-err` 与锚点名 `anchorId` 也跟着稳定：锚点名每轮换，
  // `position-anchor` 就会指向一个刚被摘掉的旧名，浮层在重渲染之后失去锚点。
  // 只申请一个 id：触发器、listbox、选项与两个 srOnly 节点都在同一个前缀下，第二个 id 白占序号。
  const controlId = useDomId("dsu-select");
  const anchorId = `--dsu-${controlId.replaceAll(/[^a-zA-Z0-9]/gu, "")}`;
  const bare = props.bare === true;
  const { describedBy, errorId, invalid } = describedIdsOf(props, controlId, bare);
  const { disabled, value, options, onChange } = props;
  const enabled = useMemo(() => enabledOf(options), [options]);
  const selected = options.find((option) => option.value === value);
  const selectedLabel = selected?.label ?? value;
  // 活动项每次渲染从 options 现算：值还在可选项里才算有效，它的原表下标同时给 DOM id 与
  // `aria-activedescendant` 用。两个出口取自同一份推导，不会一个指向上次的位置。
  const activeEntry = enabled.find((entry) => entry.option.value === activeValue);
  const activeValid = activeEntry !== undefined;

  const place = useCallback((): void => {
    const trigger = triggerRef.current;
    const menu = menuRef.current;
    /* v8 ignore next 3 -- place 只在 open 的 layout effect 里调用；refs 为空只可能是卸载竞态 */
    if (trigger === null || menu === null) {
      return;
    }
    const rect = trigger.getBoundingClientRect();
    // 每次定位都先把上一轮的宽高上限清掉再重量：候选变少、窗口变高之后，残留的 max-height
    // 会继续把菜单截短，而用户无从知道它本来还能再长出来。
    menu.style.maxHeight = "";
    // 浮层至少与触发器同宽，但不再把宽度死锁在触发器上：`最近 30 天` 这类候选比筛选框
    // 宽，按 85px 裁会把标签折成两行、把每一项撑到 52px。先量一次 `max-content`，再取
    // 两者较大值；视口装不下时仍收到 `innerWidth - 16`，由选项文字单行省略兜底。
    menu.style.width = "max-content";
    const available = Math.max(0, window.innerWidth - VIEWPORT_MARGIN * 2);
    const naturalWidth = menu.getBoundingClientRect().width;
    const contentWidth = Math.min(Math.max(rect.width, naturalWidth), available);
    menu.style.width = `${contentWidth}px`;
    // 高度也没有「装不下就翻」的退路：菜单比可用空间高时，光把 top 钳进视口只会让底部
    // 永远露在视口外（`max-height:280px` 只是上限，不是按剩余空间算的）。这里先按上下
    // 两侧里更宽裕的那一边算出可用高度，超出就截断，交给 `overflow:auto` 自己滚。
    const roomBelow = window.innerHeight - rect.bottom - MENU_BLOCK_GAP - VIEWPORT_MARGIN;
    const roomAbove = rect.top - MENU_BLOCK_GAP - VIEWPORT_MARGIN;
    const room = Math.max(roomBelow, roomAbove, 0);
    if (menu.offsetHeight > room) {
      menu.style.maxHeight = `${room}px`;
    }
    // CSS anchor 支持时位置由 position-area 跟随触发器（抗缩放/平移），不写 JS 矩形坐标；
    // 间距由样式表的 margin-top 提供。已经回退过的浮层（position-area 被显式关成 none）
    // 不再重新尝试锚定，否则每次 resize 都会在「锚定 → 回退」之间来回跳。
    const anchored = cssAnchorSupported() && menu.style.positionArea !== "none";
    // 支持不等于生效：0.2.5–0.2.6 的 span-inline-start 让浮层钉在视口左边缘，而引擎对这套
    // CSS 毫无意见。只有实测矩形能分辨这两种情况，贴不住就落回 JS 矩形。
    if (anchored && !anchorPlacementOff(rect, menu.getBoundingClientRect())) {
      return;
    }
    if (anchored) {
      // 锚定没兑现：先把它关掉。position-area 在场时 left/top 只覆盖行内那一半，块向仍由
      // 锚定决定（实测浮层被摆到 y=314 而不是 rect.bottom + 6）。
      menu.style.positionArea = "none";
    }
    menu.style.marginTop = "0px";
    let { left } = rect;
    if (left + contentWidth > window.innerWidth - VIEWPORT_MARGIN) {
      left = window.innerWidth - contentWidth - VIEWPORT_MARGIN;
    }
    const height = menu.offsetHeight;
    let top = rect.bottom + MENU_BLOCK_GAP;
    if (top + height > window.innerHeight - VIEWPORT_MARGIN) {
      top = rect.top - height - MENU_BLOCK_GAP;
    }
    const maxLeft = Math.max(VIEWPORT_MARGIN, window.innerWidth - contentWidth - VIEWPORT_MARGIN);
    const maxTop = Math.max(VIEWPORT_MARGIN, window.innerHeight - height - VIEWPORT_MARGIN);
    menu.style.left = `${Math.min(Math.max(VIEWPORT_MARGIN, left), maxLeft)}px`;
    menu.style.top = `${Math.min(Math.max(VIEWPORT_MARGIN, top), maxTop)}px`;
  }, []);

  const close = useCallback((): void => {
    setOpen(false);
    // 收起即丢弃键盘光标：下次打开由 openMenu 按当前选中值重新落位，而不是接着上次的位置。
    setActiveValue(null);
  }, []);

  const openMenu = useCallback((): void => {
    if (disabled === true) {
      return;
    }
    const initial = enabled.find((entry) => entry.option.value === value) ?? enabled.at(0);
    if (initial === undefined) {
      return;
    }
    setActiveValue(initial.option.value);
    setOpen(true);
  }, [disabled, value, enabled]);

  const pick = useCallback(
    (next: string): void => {
      /* v8 ignore next 3 -- 浮层只能经由 openMenu 打开；组件禁用时打不开 */
      if (disabled === true) {
        return;
      }
      onChange(next);
      close();
      triggerRef.current?.focus();
    },
    [disabled, onChange, close],
  );

  const selectActive = useCallback((): void => {
    const entry = enabled.find((item) => item.option.value === activeValue);
    /* v8 ignore next 3 -- 打开态由归一 effect 保证活动项落在可用项上 */
    if (entry === undefined) {
      return;
    }
    pick(entry.option.value);
  }, [activeValue, enabled, pick]);

  const move = useCallback(
    (delta: number): void => {
      const position = enabled.findIndex((entry) => entry.option.value === activeValue);
      /* v8 ignore next 5 -- open 时归一 effect 已保证 enabled 非空且 active 落在可用项上 */
      if (position === -1 || enabled.length === 0) {
        return;
      }
      const next = (position + delta + enabled.length) % enabled.length;
      const entry = enabled[next];
      /* v8 ignore next 3 -- next 由取模保证在界内 */
      if (entry === undefined) {
        return;
      }
      setActiveValue(entry.option.value);
    },
    [activeValue, enabled],
  );

  useLayoutEffect(() => {
    if (!open) {
      // 关闭状态没有需要清理的定位或监听器，但仍交一个清理函数：两条出口的形状必须一致
      // （`typescript/consistent-return` 在 `treatUndefinedAsUnspecified` 下不认裸 `return`
      // 与「返回清理函数」混用，而显式 `return undefined` 又撞 `unicorn/no-useless-undefined`）。
      return NOOP_DESTRUCTOR;
    }
    place();
    const onPointerDown = (event: PointerEvent): void => {
      // 判「按在浮层 / 触发器里面」用的是合成事件的传播路径，不是 `event.target`：
      // `target` 的静态类型是 `EventTarget | null`，喂给 `contains` 要么断言成 Node（跨 realm、
      // 另一份 DOM 实现时静默失效），要么写一条 `instanceof Node` 的空值分支——而这条监听挂在
      // `document` 的捕获相位上，能到达的 target 本来就恒为节点，那条分支永远走不到。
      // `composedPath()` 直接给出「事件经过了哪些节点」，按身份比对即可：点中浮层子节点时
      // 浮层本身也在路径里，点中页面其它位置时它不在。全链路没有断言、也没有不可达分支。
      const path = event.composedPath();
      const inside = path.some((node) => node === menuRef.current || node === triggerRef.current);
      if (!inside) {
        close();
      }
    };
    const onScroll = (event: Event): void => {
      const { target } = event;
      if (target instanceof Node && menuRef.current?.contains(target) === true) {
        return;
      }
      close();
    };
    const onResize = (): void => {
      place();
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onResize);
    return (): void => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onResize);
    };
  }, [open, props.options, place, close]);

  useEffect(() => {
    if (!open) {
      return;
    }
    if (disabled === true || enabled.length === 0) {
      close();
      return;
    }
    if (activeValid) {
      return;
    }
    const selectedEntry = enabled.find((entry) => entry.option.value === value);
    const fallback = selectedEntry ?? enabled.at(0);
    /* v8 ignore next 3 -- enabled 非空在上一分支已保证 */
    if (fallback === undefined) {
      return;
    }
    setActiveValue(fallback.option.value);
  }, [open, disabled, value, activeValue, activeValid, close, enabled]);

  // 把活动选项滚进菜单可视区：只调整菜单自身 scrollTop，避免 scrollIntoView 连带滚动外部容器。
  // 用 `offsetTop` 而不是包围盒差值，是因为它相对 `offsetParent`，而菜单是最近的定位祖先——
  // 选项与菜单之间只隔着一个 `role="group"` 的普通 `div`，不构成新的偏移基准。
  useLayoutEffect(() => {
    if (!open) {
      return;
    }
    const menu = menuRef.current;
    /* v8 ignore next 2 -- 同上，menu 在 open 的 commit 之后必然已挂上 */
    if (menu === null) {
      return;
    }
    const node = menu.querySelector<HTMLElement>('[data-active="true"]');
    /* v8 ignore next 2 -- active 已由归一 effect 保证落在可用项上 */
    if (node === null) {
      return;
    }
    if (node.offsetTop < menu.scrollTop) {
      menu.scrollTop = node.offsetTop;
      return;
    }
    if (node.offsetTop + node.offsetHeight > menu.scrollTop + menu.clientHeight) {
      menu.scrollTop = node.offsetTop + node.offsetHeight - menu.clientHeight;
    }
  }, [open, activeValue, options]);

  const onKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>): void => {
    handleSelectKey({
      event,
      open,
      enabled,
      openMenu,
      move,
      selectActive,
      close,
      setActiveValue,
    });
  };

  const control = createElement(
    "div",
    {
      className: `dsu-selectWrap${props.bare === true ? " dsu-selectBare" : ""}`,
      onBlur: (event: ReactFocusEvent<HTMLDivElement>): void => {
        const next = event.relatedTarget;
        if (next instanceof Node && event.currentTarget.contains(next)) {
          return;
        }
        close();
      },
    },
    createElement(
      "button",
      {
        ref: triggerRef,
        type: "button",
        id: controlId,
        style: { anchorName: anchorId },
        className: "dsu-select dsu-input",
        role: "combobox",
        "aria-haspopup": "listbox",
        "aria-expanded": open,
        "aria-controls": `${controlId}-list`,
        "aria-activedescendant": activeValid ? `${controlId}-${activeEntry.index}` : undefined,
        "aria-describedby": describedBy.length === 0 ? undefined : describedBy,
        "aria-invalid": invalid || undefined,
        "aria-errormessage": errorId,
        "aria-label": props.bare === true ? props.label : undefined,
        "data-field": props.field,
        "data-value": value,
        // 全禁用与空列表同义：此时 openMenu 会静默 return，按钮却仍可聚焦可点，
        // 用户只会得到「按下毫无反应」，读屏也无从知道原因。
        disabled: disabled === true || enabled.length === 0,
        onClick: () => {
          if (open) {
            close();
            return;
          }
          openMenu();
        },
        onKeyDown,
      },
      createElement("span", { className: "dsu-selectValue" }, selectedLabel),
      createElement(
        "svg",
        {
          className: "dsu-chevron",
          width: 14,
          height: 14,
          viewBox: "0 0 14 14",
          "aria-hidden": true,
        },
        createElement("path", {
          d: "M3 5l4 4 4-4",
          fill: "none",
          stroke: "currentColor",
          strokeWidth: 1.5,
          strokeLinecap: "round",
          strokeLinejoin: "round",
        }),
      ),
    ),
    createElement(
      "div",
      {
        ref: menuRef,
        id: `${controlId}-list`,
        role: "listbox",
        className: "dsu-menu",
        style: { positionAnchor: anchorId, positionTryFallbacks: "flip-block, flip-inline" },
        "aria-label": props.label,
        // 收起时仍保留这条 listbox 外壳（`aria-controls` 是恒挂的 IDREF，摘掉就成了悬空引用），
        // 但不再摊开候选节点：表格里一行一个下拉、收起后仍挂着几十个按钮与对勾图标，
        // 那才是这类控件的节点大头。
        hidden: !open,
      },
      ...(open
        ? optionNodesOf({
            options,
            baseId: controlId,
            activeValue,
            selected: value,
            onPick: pick,
            onHover: setActiveValue,
          })
        : []),
    ),
  );
  return props.bare === true ? control : createElement(Field, { ...props, controlId }, control);
}
