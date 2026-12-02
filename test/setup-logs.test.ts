// test/setup-logs.test.ts —— setupFile 的**全局态兜底**判据。
//
// 为什么需要它：test/setup-logs.ts 的 afterEach 会在每条用例之后归还假时钟与 stubGlobal 全局，
// 那条钩子的失效形态是「下一条用例才炸，且炸在完全无关的地方」（定时器永不触发、CSS 能力探测
// 恒 false）。这里按顺序造一次残留，再由下一条用例读回来——钩子一旦被删，红的是第二条。
import { describe, expect, it, vi } from "vitest";

/** 造残留用的假全局名；用不可能与生产代码撞车的形状，断言也读它。 */
const PROBE = "__dsh_setup_probe__";

describe("setupFile 的全局态兜底", () => {
  it("第一条用例故意留下假时钟与 stub 全局", () => {
    vi.useFakeTimers();
    vi.stubGlobal(PROBE, 1);

    expect(vi.isFakeTimers()).toBe(true);
    expect(Reflect.get(globalThis, PROBE)).toBe(1);
  });

  it("第二条用例看到的是已还原的干净全局态", () => {
    expect(vi.isFakeTimers()).toBe(false);
    expect(Reflect.has(globalThis, PROBE)).toBe(false);
  });
});
