// test/with-timeout.test.ts —— 限时竞速骨架的单元判据。
//
// 「到点只是不再等、底层操作继续跑」与「计时器两端都清」的语义由消费仓的领域用例
// 各自覆盖；这里钉骨架本体的三类结局与拒绝值来源（回调构造的 Error 原样成为拒绝值）。
import { describe, expect, it, vi } from "vitest";
import { raceTimeout } from "../lib/with-timeout.ts";
import { throwRaw } from "./raw-throw.ts";

describe("raceTimeout", () => {
  it("操作先到：交回操作的结果，且不触发拒绝值构造", async () => {
    let constructed = false;
    const done = Promise.withResolvers<string>();
    setTimeout(() => {
      done.resolve("done");
    }, 0);
    const value = await raceTimeout(done.promise, 5000, () => {
      constructed = true;
      return new Error("timeout");
    });

    expect(value).toBe("done");
    expect(constructed).toBe(false);
  });

  it("到点先到：以回调构造的 Error 拒绝，原操作的最终结果被放弃", async () => {
    const error = new Error("超时");
    const late = Promise.withResolvers<string>();
    setTimeout(() => {
      late.resolve("late");
    }, 20);

    await expect(raceTimeout(late.promise, 5, () => error)).rejects.toBe(error);
  });

  it("原操作拒绝：拒绝原样透传（不是超时形状）", async () => {
    const failure = new Error("boom");

    await expect(
      raceTimeout(Promise.reject(failure), 5000, () => new Error("timeout")),
    ).rejects.toBe(failure);
  });

  it("拒绝值构造器抛错：折成拒绝值，不让异常逃成未捕获、也不能让竞速永不结算", async () => {
    // 抛错发生在定时器回调里：没有 catch 也没有 promise 承接时，它是进程级
    // uncaughtException，而 limit 永不 settle——调用方既等不到 resolve 也等不到 reject。
    const late = Promise.withResolvers<string>();
    const boom = new Error("ctor boom");

    await expect(
      raceTimeout(late.promise, 5, () => {
        throw boom;
      }),
    ).rejects.toBe(boom);
  });

  it("timeoutMs 非有限数表示不限时：不挂计时器，操作照常结算", async () => {
    // 直接把 Infinity 交给 setTimeout 会被折成 1ms 并打 TimeoutOverflowWarning，
    // 即「不限时」变成「立刻超时」。非有限值必须在函数内被读成不限时。
    const done = Promise.withResolvers<string>();
    const pending = raceTimeout(
      done.promise,
      Number.POSITIVE_INFINITY,
      () => new Error("不该超时"),
    );
    done.resolve("done");

    await expect(pending).resolves.toBe("done");
  });

  it("超过 setTimeout 上限的有限延时被钳到上限，不被折成 1ms", async () => {
    // 变异判据：不钳时 3e9 溢出成 1ms，推进 1ms 就会拿到超时拒绝值。
    vi.useFakeTimers();
    try {
      const done = Promise.withResolvers<string>();
      const pending = raceTimeout(done.promise, 3_000_000_000, () => new Error("超时"));
      await vi.advanceTimersByTimeAsync(5);
      done.resolve("done");

      await expect(pending).resolves.toBe("done");
    } finally {
      vi.useRealTimers();
    }
  });

  it("拒绝值构造器抛出非 Error 值：包成 Error 再拒绝，形状对调用方恒定", async () => {
    const late = Promise.withResolvers<string>();

    await expect(
      raceTimeout(late.promise, 5, () => {
        // 故意丢非 Error：throw 字面量的写法在调用方很常见，竞速面不能因此交出非 Error 拒绝值。
        throwRaw("text");
      }),
    ).rejects.toThrow("text");
  });
});
