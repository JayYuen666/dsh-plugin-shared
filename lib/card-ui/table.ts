import { createElement, useCallback, useLayoutEffect, useRef, useState } from "react";
import type { ReactElement, ReactNode } from "react";
import { createPortal } from "react-dom";

/** 表格列描述。`numeric` 右对齐 + tabular-nums，`mono` 等宽，`strong` 加粗主列，
 * `ellipsis` 单行省略（悬停弹出全文浮层；只作用于字符串格）。 */
export interface DataTableColumn {
  key: string;
  label: string;
  numeric?: boolean;
  mono?: boolean;
  strong?: boolean;
  ellipsis?: boolean;
  /** 列宽：数字按 px，字符串按 CSS 长度。任一行声明后整表切到 `table-layout:fixed`，
   *  未声明宽度的列平分剩余空间；一列都不声明时保持原来的自动布局。 */
  width?: number | string;
}

/** 一行数据：`cells` 按列序对应 `columns`；不足的列补空。 */
export interface DataTableRow {
  key: string;
  cells: readonly ReactNode[];
}

/** 表头单元格类名。 */
function headClass(column: DataTableColumn): string {
  return column.numeric === true ? "dsu-tblNum" : "";
}

/** 浮层还没量到真实尺寸时的兜底宽度（与 `styles.ts` 里 `.dsu-tblTip{max-width:360px}` 同值，
 *  `test/card-ui-v2.test.ts` 有一条断言钉住两处一致）。真实宽度优先用渲染后量到的值。 */
const TIP_MAX_WIDTH = 360;
/** 同上，浮层高度没有固定值（随文本行数变），量不到时才用这个估算。 */
const TIP_EST_HEIGHT = 72;
/** 浮层与格子之间的间距（与设计稿的 6px 一致）。 */
const TIP_ANCHOR_GAP = 6;
/** 浮层与视口边缘的最小留白。 */
const TIP_EDGE_GAP = 8;

/** 格子的文字是否真的被裁掉：没超出一行时不弹全文——悬停一个没省略的短命令名，
 *  弹出一模一样的提示只是噪音。`scrollWidth`/`clientWidth` 是整数，严格大于即可。 */
function isTruncated(el: HTMLElement): boolean {
  return el.scrollWidth > el.clientWidth;
}

interface TipPlacement {
  readonly left: number;
  readonly top: number;
  readonly flip: boolean;
}

/** 按锚点矩形与实际浮层尺寸算出视口内的位置。
 *
 *  为什么要把宽度/高度传进来而不是只看锚点：旧实现拿「最大宽度 360」当实际宽度做右侧钳位，
 *  短文案的浮层实际只有一百多像素，却仍被推到 `innerWidth - 368`——浮层会突然飞离格子左缘。
 *  同理，翻转判据用估算高度会把单行浮层在远未贴底时就翻到上方；翻转后的 `translateY(-100%)`
 *  让 `top` 变成浮层**底边**，所以底边至少要压在 `高度 + 间隙` 之下，否则上半截出视口。
 * @param rect - 锚点（省略格）的视口矩形
 * @param width - 浮层实际宽度
 * @param height - 浮层实际高度
 * @returns 视口内的位置与是否翻到上方
 */
function placementFor(rect: DOMRect, width: number, height: number): TipPlacement {
  // 左缘：先跟锚点左缘，放不下再回收；回收后为负（窄视口）才钉到边缘留白。
  const maxLeft = Math.max(TIP_EDGE_GAP, window.innerWidth - TIP_EDGE_GAP - width);
  const left = Math.min(Math.max(TIP_EDGE_GAP, rect.left), maxLeft);
  // 下方放不下就翻到上方；翻转后 `top` 是浮层底边，所以要保证「高度 + 留白」也在视口内。
  const flip = rect.bottom + TIP_ANCHOR_GAP + height > window.innerHeight - TIP_EDGE_GAP;
  const top = flip
    ? Math.max(height + TIP_EDGE_GAP, rect.top - TIP_ANCHOR_GAP)
    : Math.min(rect.bottom + TIP_ANCHOR_GAP, window.innerHeight - TIP_EDGE_GAP);
  return { left, top, flip };
}

/** 省略格：字符串值包一层单行省略，全文由自绘浮层承担。
 *
 *  原生 `title` 在宿主的 webview 里不渲染，所以浮层是自己画的；同时保留 `aria-label`：
 *  读屏读到的是全文，不依赖浮层。键盘与触屏用户走 `tabIndex` + focus/blur 打开同一套浮层——
 *  只挂 mouseenter/mouseleave 的话，不可聚焦的 span 让键盘用户永远看不到被省略的部分。
 *
 *  浮层**必须 portal 到 body**：表格的冻结列是 `position:sticky`（定位元素），会成为
 *  fixed 后代的包含块——浮层留在格内会被按格子原点重新解释坐标、再被表格的滚动壳裁掉，
 *  实测只剩一条窄缝。挂到 body 之后 fixed 坐标才是真正的视口坐标。
 *
 *  打开期间挂 `scroll`(capture) 与 `resize` 重新定位：表格自己就是滚动容器，
 *  用户悬停后滚列表，浮层若钉在旧坐标上会与格子脱钩；而浏览器在元素移出光标下时
 *  并不保证补发 `mouseout`。
 */
function EllipsisCell(props: { text: string }): ReactElement {
  const [tip, setTip] = useState<TipPlacement | null>(null);
  const anchorRef = useRef<HTMLSpanElement | null>(null);
  const tipRef = useRef<HTMLSpanElement | null>(null);
  /** 浮层是否处于打开态。与 `tip` 分开：滚动回调可能在 `setTip(null)` 提交前跑，
   *  只看 `tip` 会把刚关掉的浮层又按回打开态。 */
  const openRef = useRef(false);
  /** 打开时指针的视口坐标；键盘 focus 打开时为 null（没有指针可判）。 */
  const pointerRef = useRef<{ readonly x: number; readonly y: number } | null>(null);
  const open = tip !== null;
  // 只在真的变了才 setState：滚动事件每秒几十次，无差别写回会让整张表反复重渲。
  const apply = useCallback((): void => {
    if (!openRef.current) {
      return;
    }
    const anchor = anchorRef.current;
    const node = tipRef.current;
    // 这两个 ref 由同一次提交挂上、并由同一次提交的清理摘掉；滚动/改尺寸的监听器也在那次清理里
    // 移除，所以「监听器还在、ref 已空」只可能出现在卸载竞态里——没有可注入的测试点。
    /* v8 ignore next 3 -- 卸载竞态：监听器与 ref 同生同灭，构造不出「回调仍在而 ref 已空」的中间态 */
    if (anchor === null || node === null) {
      return;
    }
    const rect = anchor.getBoundingClientRect();
    if (!isTruncated(anchor)) {
      // 列变宽/文本改短后不再溢出：已经打开的浮层也要收起，提示的是「被省略的全文」，
      // 全文已经完整显示时它就没有意义了。
      openRef.current = false;
      setTip(null);
      return;
    }
    const pointer = pointerRef.current;
    if (
      pointer !== null &&
      (pointer.x < rect.left ||
        pointer.x > rect.right ||
        pointer.y < rect.top ||
        pointer.y > rect.bottom)
    ) {
      // 滚动把格子移出指针下方时，浏览器不保证补发 mouseout（悬停后滚列表就是这种形状）。
      // 指针已经不在格子上就主动收起，而不是把浮层重定位到页面外继续留着。
      openRef.current = false;
      setTip(null);
      return;
    }
    const width = node.offsetWidth > 0 ? node.offsetWidth : TIP_MAX_WIDTH;
    const height = node.offsetHeight > 0 ? node.offsetHeight : TIP_EST_HEIGHT;
    const next = placementFor(rect, width, height);
    setTip((prev) =>
      prev !== null && prev.left === next.left && prev.top === next.top && prev.flip === next.flip
        ? prev
        : next,
    );
  }, []);
  // 打开的那一轮先按兜底尺寸落位，提交阶段量到真实尺寸后再校正一次（只校正一次）。
  // 关闭态交回一个**空**清理函数而不是裸 return：`typescript/consistent-return` 不接受
  // 「一支裸退出、一支交回清理函数」的推断形态。与 InfoTip 的同形写法保持一致。
  useLayoutEffect(() => {
    if (!open) {
      return () => {
        /* 关闭状态没有需要清理的定位或监听器。 */
      };
    }
    apply();
    window.addEventListener("scroll", apply, true);
    window.addEventListener("resize", apply);
    return (): void => {
      window.removeEventListener("scroll", apply, true);
      window.removeEventListener("resize", apply);
    };
  }, [open, apply]);
  const show = useCallback(
    (event: { readonly clientX?: number; readonly clientY?: number }): void => {
      openRef.current = false;
      pointerRef.current =
        typeof event.clientX === "number" && typeof event.clientY === "number"
          ? { x: event.clientX, y: event.clientY }
          : null;
      const anchor = anchorRef.current;
      // 处理函数挂在这次渲染画出的那个 span 上：它能被触发就说明那个节点还在，ref 不会为空。
      /* v8 ignore next 3 -- 处理函数与 ref 指向同一个节点，构造不出「节点在而 ref 空」的中间态 */
      if (anchor === null) {
        return;
      }
      // 没超出一行的格子不弹：全文本来就完整可见，弹出来只是噪音。
      if (!isTruncated(anchor)) {
        return;
      }
      openRef.current = true;
      setTip(placementFor(anchor.getBoundingClientRect(), TIP_MAX_WIDTH, TIP_EST_HEIGHT));
    },
    [],
  );
  const hide = useCallback((): void => {
    openRef.current = false;
    setTip(null);
  }, []);
  /** 指针在格内移动时更新最后位置：滚动判据不能只看进入点，宽格的左缘进、右缘停会被误判。 */
  const track = useCallback(
    (event: { readonly clientX: number; readonly clientY: number }): void => {
      pointerRef.current = { x: event.clientX, y: event.clientY };
    },
    [],
  );
  return createElement(
    "span",
    {
      ref: anchorRef,
      className: "dsu-tblEllip",
      // 全文对读屏直接可读，不依赖浮层。
      "aria-label": props.text,
      // 键盘入口：省略内容被裁掉了，不给焦点路径等于键盘用户永远看不到全文。
      tabIndex: 0,
      onMouseEnter: show,
      onMouseLeave: hide,
      onMouseMove: track,
      onFocus: show,
      onBlur: hide,
    },
    props.text,
    tip === null
      ? null
      : createPortal(
          createElement(
            "span",
            {
              ref: tipRef,
              className: "dsu-tblTip",
              style: {
                left: `${tip.left}px`,
                top: `${tip.top}px`,
                ...(tip.flip ? { transform: "translateY(-100%)" } : {}),
              },
            },
            props.text,
          ),
          document.body,
        ),
  );
}

/** 数据单元格类名。 */
function cellClass(column: DataTableColumn): string {
  const classes = [
    column.numeric === true ? "dsu-tblNum" : "",
    column.mono === true ? "dsu-tblMono" : "",
    column.strong === true ? "dsu-tblId" : "",
  ].filter((entry) => entry !== "");
  return classes.join(" ");
}

/** 统一数据表：sticky 表头、行悬停、空数据不画空壳。 */
export function DataTable(props: {
  columns: readonly DataTableColumn[];
  rows: readonly DataTableRow[];
  /** 表格下方的窗口/口径说明行。**不跟随表体滚动**：它挂在滚动壳外面。 */
  foot?: ReactNode;
  /** 长表加纵向滚动（表头 sticky 依赖这个滚动容器）。 */
  scroll?: boolean | undefined;
  /** 首列冻结：横向滚动时身份列钉在左边（长表行数多、身份列窄的明细表用）。 */
  stickyFirst?: boolean | undefined;
  /** 读屏用的表名（设计稿要求每张全量表带 caption）；视觉上由 `.dsu-srOnly` 隐藏。 */
  caption?: string | undefined;
  /** `rows` 为空时替代整张表的内容；缺省什么都不渲染。 */
  empty?: ReactNode;
}): ReactElement | null {
  if (props.rows.length === 0) {
    if (props.empty === undefined) {
      return null;
    }
    return createElement("div", { className: "dsu-tblWrap" }, props.empty);
  }
  const caption =
    props.caption === undefined
      ? null
      : createElement("caption", { className: "dsu-srOnly" }, props.caption);
  const head = createElement(
    "thead",
    null,
    createElement(
      "tr",
      null,
      ...props.columns.map((column) =>
        createElement(
          "th",
          { key: column.key, scope: "col", className: headClass(column) },
          column.label,
        ),
      ),
    ),
  );
  const body = createElement(
    "tbody",
    null,
    ...props.rows.map((row) =>
      createElement(
        "tr",
        { key: row.key },
        ...props.columns.map((column, index) => {
          const raw = row.cells[index] ?? null;
          const cell =
            column.ellipsis === true && typeof raw === "string"
              ? createElement(EllipsisCell, { key: "cell", text: raw })
              : raw;
          return createElement("td", { key: column.key, className: cellClass(column) }, cell);
        }),
      ),
    ),
  );
  // 列宽只在显式声明时生效：生成 colgroup 并切到 fixed 布局；一列都没声明就保持
  // 原来的自动布局（现有调用方的列宽分配一个像素都不变）。
  const fixed = props.columns.some((column) => column.width !== undefined);
  const colgroup = fixed
    ? createElement(
        "colgroup",
        null,
        ...props.columns.map((column) =>
          createElement("col", {
            key: column.key,
            ...(column.width === undefined
              ? {}
              : {
                  style: {
                    width: typeof column.width === "number" ? `${column.width}px` : column.width,
                  },
                }),
          }),
        ),
      )
    : null;
  const tableClass = `dsu-tbl${props.stickyFirst === true ? " dsu-tblSticky" : ""}${
    fixed ? " dsu-tblFixed" : ""
  }`;
  const table = createElement("table", { className: tableClass }, colgroup, caption, head, body);
  // 纵向滚动只包表体：`foot` 是「窗口 14 天」这类常驻口径说明，塞进滚动壳就跟着表体一起滚走，
  // 长表默认状态下根本看不见。横向滚动的 `overflow-x` 留在 `.dsu-tblWrap` 上，两者互不影响。
  return createElement(
    "div",
    { className: "dsu-tblWrap" },
    props.scroll === true ? createElement("div", { className: "dsu-tblScroll" }, table) : table,
    props.foot === undefined
      ? null
      : createElement("div", { className: "dsu-tblFoot" }, props.foot),
  );
}

/** 量条色调。 */
export type MeterTone = "business" | "ok" | "warn";

const METER_FILL_CLASS: Record<MeterTone, string> = {
  business: "dsu-meterFill",
  ok: "dsu-meterFill dsu-meterFillOk",
  warn: "dsu-meterFill dsu-meterFillWarn",
};

/** 列内相对量条：`ratio` 任意数（非法/越界一律钳回 0–1），右侧数值可自定义。 */
export function Meter(props: {
  ratio: number;
  label?: string | undefined;
  tone?: MeterTone | undefined;
}): ReactElement {
  const finite = Number.isFinite(props.ratio) ? props.ratio : 0;
  const clamped = Math.min(1, Math.max(0, finite));
  const percent = Math.round(clamped * 100);
  return createElement(
    "span",
    { className: "dsu-meter" },
    createElement(
      "span",
      { className: "dsu-meterTrack", "aria-hidden": true },
      createElement("span", {
        className: METER_FILL_CLASS[props.tone ?? "business"],
        style: { width: `${percent}%` },
      }),
    ),
    createElement("span", { className: "dsu-meterNum" }, props.label ?? `${percent}%`),
  );
}
