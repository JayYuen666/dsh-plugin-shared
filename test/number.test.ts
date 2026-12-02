// test/number.test.ts —— 数值钳制与三段版本比较。
//
// 两条承重语义：NaN/Infinity 不能穿过 clamp（Math.min/max 会让 NaN 原样漏过去）；
// 版本逐段比数值，不是比字符串（0.10.0 与 0.9.0）。

import { describe, expect, it } from "vitest";
import { clampInt, versionAtLeast } from "../lib/number.ts";

describe("versionAtLeast", () => {
  const base = { major: 1, minor: 2, patch: 3 };

  it("major 不同时只看 major", () => {
    expect(versionAtLeast({ major: 2, minor: 0, patch: 0 }, base)).toBe(true);
    expect(versionAtLeast({ major: 0, minor: 99, patch: 99 }, base)).toBe(false);
  });

  it("major 相同时看 minor", () => {
    expect(versionAtLeast({ major: 1, minor: 3, patch: 0 }, base)).toBe(true);
    expect(versionAtLeast({ major: 1, minor: 1, patch: 99 }, base)).toBe(false);
  });

  it("major/minor 相同时看 patch，相等算满足", () => {
    expect(versionAtLeast({ major: 1, minor: 2, patch: 4 }, base)).toBe(true);
    expect(versionAtLeast(base, base)).toBe(true);
    expect(versionAtLeast({ major: 1, minor: 2, patch: 2 }, base)).toBe(false);
  });
});

describe("clampInt", () => {
  it("有限数先 trunc 再夹到闭区间", () => {
    expect(clampInt(4.9, 0, 10, 5)).toBe(4);
    expect(clampInt(-4.9, -3, 10, 5)).toBe(-3);
    expect(clampInt(99, 0, 10, 5)).toBe(10);
  });

  it("NaN 与两个方向的 Infinity 都落 fallback", () => {
    for (const value of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      expect(clampInt(value, 0, 10, 7)).toBe(7);
    }
  });

  it("fallback 自己也走同一条钳制：小数被 trunc、越界被夹", () => {
    // 直接返回 fallback 会让 `clampInt(NaN, 0, 10, 5.5)` 得到 5.5 —— 一个既不是整数、
    // 也没被夹过的值，与 JSDoc 承诺的返回形态不符。
    expect(clampInt(Number.NaN, 0, 10, 5.5)).toBe(5);
    expect(clampInt(Number.NaN, 0, 10, 99)).toBe(10);
    expect(clampInt(Number.NaN, 0, 10, -3)).toBe(0);
  });

  it("fallback 本身不是有限数时退回下界", () => {
    // 闭区间里唯一无争议的取值：至少还是个合法整数，不会把 NaN 继续传下去。
    expect(clampInt(Number.NaN, 2, 10, Number.NaN)).toBe(2);
    expect(clampInt(Number.POSITIVE_INFINITY, 2, 10, Number.NEGATIVE_INFINITY)).toBe(2);
  });

  it("上下界写反时当场抛，不静默交出上界", () => {
    // 旧实现经 `Math.min` 会返回 max —— 一个「看着合法、其实与意图相反」的数：
    // 分页上界写成 0 会整页空掉，超时上界写成 1 会让每次请求当场判超时。
    expect(() => clampInt(5, 10, 0, 0)).toThrow(/闭区间为空：min \(10\) 大于 max \(0\)/u);
    // 越界与非法输入也先撞这条：前置条件不满足时没有正确取值可给。
    expect(() => clampInt(Number.NaN, 10, 0, 1)).toThrow(TypeError);
  });
});
