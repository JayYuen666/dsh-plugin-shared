/// <reference lib="dom" />
import { useDomId } from "./ids.ts";
import { hasText, joinText } from "./text.ts";
import { createElement, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { FocusEvent as ReactFocusEvent, ReactElement, ReactNode } from "react";

/** 浮层方位：字段说明从帮助图标右侧展开；小节标题的说明从上方展开（设计稿 `.sec-tip`）。 */
export type TipPlacement = "side" | "above";

/** 所有字段共享的文案与状态位。 */
export interface FieldBase {
  label: string;
  hint?: string | undefined;
  detail?: string | undefined;
  /**
   * 设置键名：写到控件的 `data-field`（检查与测试的稳定锚点，不是 DOM id），同时充当
   * `onInvalidChange` 上报的键（经父卡片的 `reportInvalid` 进 `invalid.fields`）。
   *
   * 因此它**必须在同一个组件实例的生命周期内保持不变**：卸载时的「收回越界位」用的是
   * 最新一次渲染捕获的键，中途改名会让旧键永久留在 `invalid.fields` 里，那张卡从此保存不了
   * 且没有任何东西指向成因。要改名就换 `key` 或换组件类型，让实例重挂载。
   */
  field?: string | undefined;
  disabled?: boolean | undefined;
  wide?: boolean | undefined;
  compact?: boolean | undefined;
  /** 校验错误：只进标签行的错误徽标与帮助浮层，不在字段下方另起一行。 */
  invalidText?: string | undefined;
  /** 标签与控件的排布；成组布尔项用 `row`（设计稿 `.toggle-cell`）。 */
  layout?: "stack" | "row" | undefined;
  /** 控件的 DOM id；字段组件用 `useDomId` 生成（实例内跨渲染恒定），FieldLabel 用它建立
   *  label↔control 关联，并由它派生 `${controlId}-hint` / `${controlId}-err` 两个描述源 id。
   *  直接用 `Field` 而不经过字段组件时，调用方要么传这一位，要么自己写 `aria-describedby`。 */
  controlId?: string | undefined;
}

/** 说明按钮与浮层：悬停/聚焦显示，点击钉住，Esc 或点击外部关闭。
 *
 *  无障碍：按钮是 disclosure（`aria-expanded` + `aria-controls`），展开时再把浮层挂成
 *  `aria-describedby` 的描述源——`aria-controls` 只说「谁受我控制」，读屏不会因此朗读正文。
 *  浮层正文里的错误文本另有 `.dsu-tipErrorText` 一档，与字段行的错误徽标、`.dsu-srOnly`
 *  的 `role="alert"` 三处并存是刻意的：alert 负责错误出现那一刻播报，描述关系负责用户
 *  回头聚焦按钮时仍能重新读到全文。
 *
 *  关闭语义：Esc、点击外部、失焦都会把「钉住」与开合置回关闭，但**不清** hover/focus 标记——
 *  光标仍停在按钮上时不自动重开，否则 Esc 会被下一次 mousemove 立刻撤销，等于关不掉。
 *  移开再回来（或重新聚焦）才重新展开。
 *
 *  定位前提：浮层是 `position: fixed`，坐标按视口算（见 styles.ts 的 `.dsu-tip`）。祖先上
 *  出现 `transform` / `contain: layout` / `backdrop-filter` 会把它变成包含块并让坐标失真——
 *  宿主与各插件的样式表里都没有这三样（`container-type: inline-size` 经 Chrome 实测不构成
 *  包含块），新增样式时别引入。 */
export function InfoTip(props: {
  label: string;
  detail: string;
  /** 是否渲染可见字段名；FieldLabel 自己渲染标签时传 false，避免重复。 */
  showLabel?: boolean;
  compact?: boolean;
  /** 错误态：帮助按钮与浮层换成 error 语义色。 */
  error?: boolean;
  /** 错误正文；与说明同处一个浮层，错误排在说明之前。 */
  errorText?: string;
  /** 字段默认在右侧；小节标题使用 above，箭头向下。 */
  placement?: TipPlacement;
}): ReactElement {
  const id = useDomId("dsu-tip");
  const placement = props.placement ?? "side";
  /* 浮层正文先归一到「有就是说、空就是没说」：下面 place 的依赖数组、`tipBody` 与帮助按钮的
   * ARIA 关系全部取自这两个值，判据只此一处。空串或纯空白在这里就被折成 undefined——
   * 否则 `hidden` 的浮层里会躺着一个 0 高的空 span，读屏点开光标却什么都拿不到。 */
  const tipDetail = hasText(props.detail) ? props.detail : undefined;
  const tipError = hasText(props.errorText) ? props.errorText : undefined;
  const [open, setOpen] = useState(false);
  const hoveredRef = useRef(false);
  const focusedRef = useRef(false);
  const pinnedRef = useRef(false);
  const wrapRef = useRef<HTMLSpanElement>(null);
  const anchorRef = useRef<HTMLButtonElement>(null);
  const tipRef = useRef<HTMLDivElement>(null);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const cancelHide = useCallback((): void => {
    if (hideTimer.current !== null) {
      clearTimeout(hideTimer.current);
      hideTimer.current = null;
    }
  }, []);

  const place = useCallback((): void => {
    const anchor = anchorRef.current;
    const tip = tipRef.current;
    /* v8 ignore next 3 -- place 只在 open 的 layout effect 与挂载期监听器里调用；refs 为空只可能是卸载竞态 */
    if (anchor === null || tip === null) {
      return;
    }
    tip.style.marginTop = "0px";
    const width = tip.offsetWidth;
    const height = tip.offsetHeight;
    const rect = anchor.getBoundingClientRect();
    const edge = 8;
    let left: number;
    let top: number;
    let side: "right" | "left" | "above" | "below";
    if (placement === "above") {
      // 小节标题：浮层在按钮上方居中，箭头向下（设计稿 `.tip.sec-tip`）。
      left = rect.left + rect.width / 2 - width / 2;
      top = rect.top - height - edge;
      side = "above";
      if (top < edge) {
        top = rect.bottom + edge;
        side = "below";
      }
    } else {
      // 字段说明：浮层贴在帮助图标右侧，顶部对齐；右侧放不下时翻到左侧，再退到上方。
      left = rect.right + edge;
      top = Math.max(edge, rect.top);
      side = "right";
      if (left + width > window.innerWidth - edge) {
        const onLeft = rect.left - width - edge;
        if (onLeft >= edge) {
          left = onLeft;
          side = "left";
        } else {
          left = rect.left + rect.width / 2 - width / 2;
          top = rect.top - height - edge;
          side = "above";
          if (top < edge) {
            top = rect.bottom + edge;
            side = "below";
          }
        }
      }
      if (top + height > window.innerHeight - edge) {
        top = Math.max(edge, window.innerHeight - height - edge);
      }
    }
    const maxLeft = Math.max(edge, window.innerWidth - width - edge);
    const maxTop = Math.max(edge, window.innerHeight - height - edge);
    tip.dataset["side"] = side;
    tip.style.left = `${Math.min(Math.max(edge, left), maxLeft)}px`;
    tip.style.top = `${Math.min(Math.max(edge, top), maxTop)}px`;
  }, [placement]);

  const close = useCallback((): void => {
    cancelHide();
    pinnedRef.current = false;
    setOpen(false);
  }, [cancelHide]);

  const show = useCallback((): void => {
    cancelHide();
    setOpen(true);
  }, [cancelHide]);

  const scheduleHide = useCallback((): void => {
    cancelHide();
    if (hoveredRef.current || focusedRef.current || pinnedRef.current) {
      return;
    }
    hideTimer.current = setTimeout(() => {
      hideTimer.current = null;
      /* v8 ignore next 3 -- 任何重新进入/钉住都会 cancelHide；这次复查只防未来的异步路径 */
      if (!hoveredRef.current && !focusedRef.current && !pinnedRef.current) {
        setOpen(false);
      }
    }, 120);
  }, [cancelHide]);

  const updatePinned = useCallback((next: boolean): void => {
    pinnedRef.current = next;
  }, []);

  useLayoutEffect(() => {
    if (!open) {
      return () => {
        /* 关闭状态没有需要清理的定位或监听器。 */
      };
    }
    place();
    const onScroll = (event: Event): void => {
      const { target } = event;
      if (target instanceof Node && tipRef.current?.contains(target) === true) {
        return;
      }
      if (pinnedRef.current) {
        place();
        return;
      }
      close();
    };
    const onResize = (): void => {
      place();
    };
    const onPointerDown = (event: PointerEvent): void => {
      // 与 onScroll 同一条判据：先 `instanceof Node` 收窄，不用 `as`。PointerEvent.target 在
      // 正常派发下恒为 Node，但事件可以被脚本以任意 EventTarget 复投（消费方的自动化用例、
      // 跨 realm 的 iframe），而 `contains(null)` 与 `contains(Window)` 都不该被当成「点在外部」。
      if (event.target instanceof Node && wrapRef.current?.contains(event.target) === true) {
        return;
      }
      close();
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onResize);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onResize);
    };
    // 依赖里必须带上 errorText 与 error 两位：错误态浮层多一条 `.dsu-tipErrorText`、类名也换一档，
    // 高度与配色都会变；只盯 detail 的话，`invalidText` 在中途出现时浮层停在旧坐标上。
  }, [open, tipDetail, tipError, place, close]);

  useEffect(() => {
    if (!open) {
      return () => {
        /* 关闭状态没有需要清理的键盘监听器。 */
      };
    }
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        close();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
    };
  }, [open, close]);

  useEffect(() => cancelHide, [cancelHide]);

  const button = createElement(
    "button",
    {
      ref: anchorRef,
      type: "button",
      className: `dsu-helpBtn${props.error === true ? " dsu-helpBtnError" : ""}`,
      "aria-label": props.error === true ? `${props.label}，错误详情与说明` : `${props.label} 说明`,
      "aria-expanded": open,
      "aria-controls": id,
      // 展开时把浮层挂成描述源：`aria-controls` 只说「谁受我控制」，读屏不会因此朗读浮层正文，
      // 而浮层里的说明与错误全文正是这个按钮存在的理由。关闭时摘掉，免得指向 `hidden` 节点。
      "aria-describedby": open ? id : undefined,
      onClick: () => {
        if (pinnedRef.current) {
          close();
          return;
        }
        updatePinned(true);
        show();
      },
    },
    createElement(
      "svg",
      { width: 12, height: 12, viewBox: "0 0 14 14", "aria-hidden": true },
      createElement("circle", {
        cx: 7,
        cy: 7,
        r: 6,
        fill: "none",
        stroke: "currentColor",
        strokeWidth: 1.2,
      }),
      createElement("path", {
        d: "M7 6.2v4",
        stroke: "currentColor",
        strokeWidth: 1.3,
        strokeLinecap: "round",
      }),
      createElement("circle", { cx: 7, cy: 4.3, r: 0.8, fill: "currentColor" }),
    ),
  );

  const tipBody: ReactNode[] = [];
  if (tipError !== undefined) {
    tipBody.push(createElement("span", { key: "error", className: "dsu-tipErrorText" }, tipError));
  }
  if (tipDetail !== undefined) {
    tipBody.push(createElement("span", { key: "detail" }, tipDetail));
  }

  const tip = createElement(
    "div",
    {
      ref: tipRef,
      id,
      role: "tooltip",
      className: `dsu-tip${props.error === true ? " dsu-tipError" : ""}`,
      "data-side": placement === "above" ? "above" : "right",
      hidden: !open,
    },
    createElement("div", { className: "dsu-tipBody" }, ...tipBody),
  );

  const labelNode =
    props.showLabel === false
      ? null
      : createElement(
          "span",
          { className: `dsu-label${props.compact === true ? " dsu-labelMono" : ""}` },
          props.label,
        );

  return createElement(
    "span",
    {
      ref: wrapRef,
      className: "dsu-help",
      onMouseEnter: (): void => {
        hoveredRef.current = true;
        show();
      },
      onMouseLeave: (): void => {
        hoveredRef.current = false;
        scheduleHide();
      },
      onFocus: (): void => {
        focusedRef.current = true;
        show();
      },
      onBlur: (event: ReactFocusEvent<HTMLSpanElement>): void => {
        const next = event.relatedTarget;
        if (next instanceof Node && event.currentTarget.contains(next)) {
          return;
        }
        focusedRef.current = false;
        scheduleHide();
      },
    },
    labelNode,
    button,
    tip,
  );
}

/** 字段名 + 可选说明按钮。 */
export function FieldLabel(props: {
  label: string;
  detail?: string | undefined;
  compact?: boolean | undefined;
  controlId?: string | undefined;
  invalidText?: string | undefined;
}): ReactElement {
  const labelClass = `dsu-label${props.compact === true ? " dsu-labelMono" : ""}`;
  const labelNode =
    props.controlId === undefined
      ? createElement("span", { className: labelClass }, props.label)
      : createElement("label", { className: labelClass, htmlFor: props.controlId }, props.label);
  /* 空白文案不算内容：消费方的翻译表缺键时 `t()` 会回空串，若按 `!== undefined` 判，
   * 标签行就会长出一枚点开什么都没有的 ⓘ、以及一枚宽度为零却仍占位的错误徽标。 */
  const tipDetail = hasText(props.detail) ? props.detail : undefined;
  const tipError = hasText(props.invalidText) ? props.invalidText : undefined;
  const hasTip = tipDetail !== undefined || tipError !== undefined;
  return createElement(
    "div",
    { className: "dsu-labelRow" },
    labelNode,
    hasTip
      ? createElement(InfoTip, {
          label: props.label,
          detail: tipDetail ?? "",
          showLabel: false,
          error: tipError !== undefined,
          ...(tipError === undefined ? {} : { errorText: tipError }),
        })
      : null,
    tipError === undefined ? null : createElement("span", { className: "dsu-errBadge" }, tipError),
  );
}

/** 字段的基础布局：标签行在上、控件在下；说明只进帮助浮层，错误另在标签行显示截断徽标。
 *  两者还各有一份 `.dsu-srOnly` 文本供读屏，视觉上都不占第三行。
 *
 *  **责任边界**：`Field` 只排版，它生成的 `${controlId}-hint` / `${controlId}-err` 由**控件**
 *  取走写进 `aria-describedby` / `aria-errormessage`（`inputs.ts` 与 `select.ts` 里的每个字段
 *  组件都自己做了这件事）。`Field` 不往 `children` 上注入属性——children 可以是任意节点树，
 *  往里塞 ARIA 位会落到错误的元素上。所以直接用 `Field` 包自建控件时，调用方必须自己接这两个
 *  id（`dsh-scrapling/src/settings-card.ts` 就是这么写的）。`field` / `disabled` 同理，由控件
 *  消费成 `data-field` 与 `disabled`，`Field` 不重复渲染。 */
export function Field(props: FieldBase & { children?: ReactNode }): ReactElement {
  const hintId = props.controlId === undefined ? undefined : `${props.controlId}-hint`;
  const errorId = props.controlId === undefined ? undefined : `${props.controlId}-err`;
  /* 三处文案统一过同一条判据：空串/纯空白当成没给。`joinText` 顺手替掉原来手写的
   * 「两段都在才拼空格」分支——那份写法把 `detail=""` 与「只有 hint」拼成了前导空格。 */
  const detail = hasText(props.detail) ? props.detail : undefined;
  const hint = hasText(props.hint) ? props.hint : undefined;
  const invalidText = hasText(props.invalidText) ? props.invalidText : undefined;
  const tipDetail = joinText(detail, hint);
  return createElement(
    "div",
    {
      className: `dsu-field${props.wide === true ? " dsu-fieldWide" : ""}${props.layout === "row" ? " dsu-fieldRow" : ""}`,
    },
    createElement(
      "div",
      { className: "dsu-fieldMeta" },
      createElement(FieldLabel, {
        label: props.label,
        detail: tipDetail,
        compact: props.compact,
        controlId: props.controlId,
        invalidText,
      }),
      hint === undefined && detail === undefined
        ? null
        : createElement("span", { className: "dsu-srOnly", id: hintId }, joinText(detail, hint)),
      invalidText === undefined
        ? null
        : createElement(
            "span",
            { className: "dsu-srOnly", id: errorId, role: "alert" },
            invalidText,
          ),
    ),
    createElement("div", { className: "dsu-control" }, props.children),
  );
}
