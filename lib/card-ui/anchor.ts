/// <reference lib="dom" />

/** 组件实际依赖的 CSS anchor 声明。能力探测要覆盖它们全部：只认识 `position-area` 的引擎
 *  可能还不认 `position-try-fallbacks`，那时翻不动只会把浮层顶出视口边缘——这种半档实现
 *  走 JS 回退更稳。`position-area` 排第一，因为 0.2.5–0.2.6 的事故就是它自己没生效。 */
const ANCHOR_CSS_PROBES = [
  "position-area: block-end",
  "anchor-name: --dsu-anchor-probe",
  "position-anchor: --dsu-anchor-probe",
  "position-try-fallbacks: flip-block",
] as const;

/** 浏览器是否支持 CSS anchor 定位（宿主 webview 支持，与宿主 Menu 同一套平台 API）。
 *  支持时浮层位置由 `position-area` 跟随触发器，缩放/平移不漂；happy-dom 等不支持处回退 JS 矩形。
 *  探测的是本组件实际依赖的四条声明（见 `ANCHOR_CSS_PROBES`），不是更早出现的 `anchor-name` 单条，
 *  因为只支持半档的引擎里浮层不会被真正定位。happy-dom 的 CSS.supports 对这些声明一律误返
 *  true，但它并不真做 anchor 布局；happy-dom 在 window 上暴露 happyDOM 属性，据此排除
 *  （真实浏览器没有该属性）。本函数只回答「引擎认识这些声明」，不回答「布局照做了」——
 *  后者由 `anchorPlacementOff()` 用实测矩形判。宿主 WebView 或被替换的 `CSS.supports()`
 *  抛错时一律当作不支持，绝不让打开浮层的流程炸在能力探测上。 */
export function cssAnchorSupported(): boolean {
  if ("happyDOM" in globalThis) {
    return false;
  }
  if (typeof CSS === "undefined" || typeof CSS.supports !== "function") {
    return false;
  }
  try {
    return ANCHOR_CSS_PROBES.every((probe) => CSS.supports(probe));
  } catch {
    return false;
  }
}
/** 几何判据的容差（px）：亚像素舍入、1px 边框与缩放都不该触发回退。 */
export const ANCHOR_PLACEMENT_TOLERANCE = 2;

/** 浮层与触发器在块方向上的允许间隙（px）。样式表给 `.dsu-menu` 的 `margin-top` 是 6px，
 *  回退路径也按 `rect.bottom + 6` 落位，两侧同源。实测间隙更大说明 `position-area` 没生效
 *  （元素落到了静态位置），此时必须回退。 */
export const ANCHOR_BLOCK_GAP = 6;

/** 几何判据可调的两个门槛；缺省取上面两个常量。 */
export interface AnchorPlacementOptions {
  /** 像素容差。 */
  readonly tolerance?: number;
  /** 块方向允许的最大间隙。 */
  readonly maxBlockGap?: number;
}

const RECT_EDGES = ["left", "top", "right", "bottom"] as const;

/** 矩形是否可拿来比距离：四条边都是有限数，且两个方向都有正面积。
 *  零矩形（元素还没布局、`display:none`、`hidden` 尚未落位）与 NaN 都必须挡掉：
 *  两个零矩形四边全部「重合」，那是最容易被误判成贴住的一种形态。 */
function usableRect(rect: DOMRect): boolean {
  return (
    RECT_EDGES.every((edge) => Number.isFinite(rect[edge])) &&
    rect.right > rect.left &&
    rect.bottom > rect.top
  );
}

/** 门槛参数只接受非负有限数；被喂进 NaN 或负数时按「判不了」处理。 */
function validLimit(value: number): boolean {
  return Number.isFinite(value) && value >= 0;
}

/**
 * 锚定之后浮层是否真的落在触发器上。
 *
 * cssAnchorSupported() 只回答「这个引擎认识这套 CSS」，不回答「这条规则最终有没有生效」。
 * 0.2.5–0.2.6 的事故形态就是后者：规则写法（span-inline-start）把浮层钉到视口左边缘，
 * 而引擎完全支持它，于是没有任何一层会报错——只有实测矩形看得见。宿主若用更高优先级的
 * 规则覆盖 position-area，症状相同（元素仍是 position:fixed，没有 left/top 时落到静态
 * 位置即视口左侧）。
 *
 * 判据用「对齐」而不是「坐标相等」：flip-inline 会把浮层改成与触发器右边缘对齐，所以
 * 行内起始边或结束边任一重合即算贴住；块向则要求浮层在触发器正下方或正上方，且间隙落在
 * `[-tolerance, maxBlockGap + tolerance]` 之内。只判「不重叠」不够：行内恰好对齐、块向
 * 隔了几百像素的形态在真实布局里存在，那时浮层已经离开触发器，必须回退。
 *
 * 只认物理方向（行内 = 左右，块向 = 上下），因此判据以 `writing-mode: horizontal-tb` 为前提：
 * 本仓样式表不声明竖排，卡片跟随宿主横排。将来若要支持竖排，得先读计算样式里的 `writing-mode`
 * 再换轴，不能只靠这里改常数。
 * @param trigger - 触发器（下拉按钮 / 说明按钮）的矩形
 * @param floating - 浮层（候选列表 / 说明浮层）的矩形
 * @param options - 容差与最大块向间隙，缺省取两个导出的常量
 * @returns 浮层没有贴住触发器时为 true（无法测量时也算 true，宁可多回退）
 */
export function anchorPlacementOff(
  trigger: DOMRect,
  floating: DOMRect,
  options: AnchorPlacementOptions = {},
): boolean {
  const { tolerance = ANCHOR_PLACEMENT_TOLERANCE, maxBlockGap = ANCHOR_BLOCK_GAP } = options;
  if (!validLimit(tolerance) || !validLimit(maxBlockGap)) {
    return true;
  }
  if (!usableRect(trigger) || !usableRect(floating)) {
    return true;
  }
  const inlineAligned =
    Math.abs(floating.left - trigger.left) <= tolerance ||
    Math.abs(floating.right - trigger.right) <= tolerance;
  if (!inlineAligned) {
    return true;
  }
  const gapBelow = floating.top - trigger.bottom;
  const gapAbove = trigger.top - floating.bottom;
  const near = (gap: number): boolean => gap >= -tolerance && gap <= maxBlockGap + tolerance;
  return !near(gapBelow) && !near(gapAbove);
}
