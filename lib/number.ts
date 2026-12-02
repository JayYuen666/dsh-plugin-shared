// lib/number.ts —— 数值钳制与三段版本比较（零依赖）。
//
// 为什么值得单点定义：dir-prep 的 `clampInt` 与 lesson-loop 的 `clampPageSize` 是同一类
// 「有限数才收、trunc 后夹在闭区间」的输入钳制；rtk 的 `isRtkVersionSupported` 与 zvec 的
// `versionAtLeast` 是同一套逐段比较。两族都不该在各仓各写一遍。
//
// 刻意不收的：shared/card-ui 与各卡里的 `Math.min(Math.max(...))` 布局计算。它们的值域是
// 像素/比例，不是用户输入，没有 fallback 语义；把它们也折进来只会让一个通用钳制函数
// 承担两种失败策略。

/** 三段版本号；只认非负安全整数的调用方负责先解析。 */
export interface VersionParts {
  readonly major: number;
  readonly minor: number;
  readonly patch: number;
}

/**
 * `actual` 是否 >= `minimum`：逐段比数值，不是比字符串。
 *
 * 字符串比较会把 `0.10.0` 判成小于 `0.9.0`；逐段数值比较没有这个坑。
 * @param actual - 实际版本
 * @param minimum - 下限版本
 * @returns actual >= minimum 时为 true
 */
export function versionAtLeast(actual: VersionParts, minimum: VersionParts): boolean {
  if (actual.major !== minimum.major) {
    return actual.major > minimum.major;
  }
  if (actual.minor !== minimum.minor) {
    return actual.minor > minimum.minor;
  }
  return actual.patch >= minimum.patch;
}

/**
 * 整数输入钳制：非有限数（NaN/±Infinity）落 fallback，其余先 trunc 再夹到闭区间。
 *
 * 为什么单独要一个函数：`Math.min(Math.max(NaN, min), max)` 的结果是 `NaN`，两个 clamp
 * 都不会把它救回来；而 `NaN` 进到下游定时器/分页参数会变成「看起来设了、实际没设」。
 * @param value - 用户输入
 * @param min - 闭区间下界
 * @param max - 闭区间上界
 * @param fallback - 非有限数时的回落值（同样会 trunc 并夹到闭区间）
 * @returns 夹在 [min, max] 的整数
 * @throws TypeError 当 `min > max`：上下界写反时旧实现会经 `Math.min` 静默交出 `max`，
 * 这是一个「看着像合法取值、其实与调用方意图相反」的数（分页上界写成 0 会让整页空掉，
 * 超时上界写成 1 会让每次请求当场超时）。闭区间为空时本函数没有正确取值可给，故拒绝。
 */
export function clampInt(value: number, min: number, max: number, fallback: number): number {
  if (min > max) {
    throw new TypeError(`clampInt 的闭区间为空：min (${min}) 大于 max (${max})`);
  }
  // fallback 走同一条钳制而不是直接返回：它是调用方给的「缺省档」，若原样回
  // `5.5` 或越界值，下游拿到的仍是「看着合法、其实没夹过」的数，等于把这一层
  // 的保证只兑现了一半。fallback 也不有限时退回下界（闭区间里唯一无争议的取值）。
  const chosen = Number.isFinite(value) ? value : fallback;
  if (!Number.isFinite(chosen)) {
    return min;
  }
  return Math.min(Math.max(Math.trunc(chosen), min), max);
}
