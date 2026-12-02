// lib/lesson-bus.ts 单测：两条失败路径（同步抛错 / 异步拒绝）都要落到同一个出口，
// 而「成功」「返回非对象」「返回没有 then 的对象」都不该被当成失败。
import { setImmediate as yieldToMacrotask } from "node:timers/promises";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { isThenable, settleLessonCall } from "../lib/lesson-bus.ts";
import { logged } from "./setup-logs.ts";

interface Sink {
  readonly reasons: unknown[];
  readonly take: (reason: unknown) => void;
}

/** 收集 onFailure 收到的原因（不用 vi.fn：它推断成值返回，会被 strict-void-return 判违规）。 */
function collector(): Sink {
  const reasons: unknown[] = [];
  const take = (reason: unknown): void => {
    reasons.push(reason);
  };
  return { reasons, take };
}

/** 异步拒绝这一路共用的失败文案，避免同一字面量散在多处。 */
const ASYNC_DOWN = "async down";

/** 没给 onRejected 时的回退出口：await 只接 fulfil 一路，拒绝路要自己造。 */
const rejectDirectly = (reason: unknown): never => {
  throw reason;
};

/**
 * 放完整条微任务链再回来。`await` 一个 thenable 要经三步：排队调用 `then` → 拒绝 → catch 里
 * 交给出口。固定次数的 `await Promise.resolve()` 数不准，用一个宏任务边界把队列排空。
 */
async function flushMicrotasks(): Promise<void> {
  await yieldToMacrotask();
}

/** 空壳可调用体：被测的只有 then 的存在与否，以及它把拒绝交给哪个出口。 */
const callableShell = (): void => {
  // 见上方说明：函数体本身不参与判定
};

/**
 * 一个**函数**同时也是 thenable。函数型 thenable 是脚手架生成代码里容易出现的形态，本仓 lint 默认禁它
 * （只在下面造形状的两处按行定向放行，见 `unicorn/no-thenable` 的 disable 注释）。但 `isThenable` 必须认它——
 * 漏判的方向是不安全的：不挂出口的 rejection 会变成进程级未处理拒绝。
 */
function functionThenable(): (() => void) & PromiseLike<never> {
  const thenable = callableShell;
  // 这里必须真的把 then 挂到函数对象上，才能复现被测的函数型 thenable。
  // oxlint-disable-next-line unicorn/no-thenable -- 造出被测形状，不是公开 API
  Object.defineProperty(thenable, "then", {
    value: (_onFulfilled?: unknown, onRejected?: (reason: unknown) => unknown): unknown =>
      (onRejected ?? rejectDirectly)(new Error("function-thenable down")),
  });
  return thenable as (() => void) & PromiseLike<never>;
}

/** 失败处理自己抛错——用来验证它不会把异常分叉到调用方或变成未处理拒绝。 */
const explodingSink = (): never => {
  throw new Error("onFailure 自己炸了");
};

/**
 * 失败处理自己**异步**失败。签名 `(reason) => void` 拦不住它：TypeScript 允许把
 * 返回 Promise<void> 的函数赋给 `() => void`，而本模块的典型失败处理正是异步落库/回退。
 */
const asyncExplodingSink = async (): Promise<void> => {
  await Promise.resolve();
  throw new Error("async onFailure 也炸了");
};

describe("settleLessonCall", () => {
  it("调用同步抛错 ⇒ onFailure 收到那个原因", () => {
    const sink = collector();
    settleLessonCall(() => {
      throw new Error("bus down");
    }, sink.take);

    expect(sink.reasons).toStrictEqual([expect.objectContaining({ message: "bus down" })]);
  });

  it("返回 rejected Promise ⇒ 拒绝原因进 onFailure，不留未处理拒绝", async () => {
    const sink = collector();
    settleLessonCall(() => Promise.reject(new Error(ASYNC_DOWN)), sink.take);
    await Promise.resolve();

    expect(sink.reasons).toStrictEqual([expect.objectContaining({ message: ASYNC_DOWN })]);
  });

  it("返回 resolved Promise ⇒ 不算失败", async () => {
    const sink = collector();
    settleLessonCall(() => Promise.resolve("persisted"), sink.take);
    await Promise.resolve();

    expect(sink.reasons).toStrictEqual([]);
  });

  it("返回非对象或 null ⇒ 按成功处理（含 typeof 那一支与 null 单独判那一支）", () => {
    const sink = collector();
    for (const value of [undefined, "rules-not-persisted", null, 0]) {
      settleLessonCall(() => value, sink.take);
    }

    expect(sink.reasons).toStrictEqual([]);
  });

  it("返回没有 then 方法的对象 ⇒ 不当成可等待，也不挂出口", () => {
    const sink = collector();
    settleLessonCall(() => ({ receipt: "persisted" }), sink.take);

    expect(sink.reasons).toStrictEqual([]);
  });

  it("函数型 thenable 也算可等待——漏判会让 rejection 变成进程级未处理拒绝", async () => {
    const reasons: unknown[] = [];
    // 传的是**工厂**：first 参数是「怎么拿到返回值」的函数，不是返回值本身
    settleLessonCall(functionThenable, (reason) => {
      reasons.push(reason);
    });
    await flushMicrotasks();

    expect(reasons).toHaveLength(1);
  });

  it("onFailure 自己抛错时两条失败都不外抛（同步抛给调用方 / 异步变未处理拒绝）", async () => {
    // 同步抛错这一路：settleLessonCall 自身不把异常抛给调用方
    expect(() => {
      settleLessonCall(() => {
        throw new Error("call down");
      }, explodingSink);
    }).not.toThrow();
    // 异步拒绝这一路：不得变成未处理拒绝
    expect(() => {
      settleLessonCall(() => Promise.reject(new Error(ASYNC_DOWN)), explodingSink);
    }).not.toThrow();

    await flushMicrotasks();
    // 两条失败路径都必须**留下记录**：失败处理自己抛错若被静默丢弃，排查时连"它抛过"都看不到。
    // 记录清单（test/setup-logs.ts）把 console 接管成记录，所以这里既断言得到、又不会把栈
    // 打印进测试报告——那正是这条用例当初留下的干扰输出。
    const records = logged();

    expect(records).toHaveLength(2);

    for (const record of records) {
      expect(record.level).toBe("error");
      expect(record.text).toContain("onFailure threw:");
      // 实参里带着失败处理自己抛的那个 Error（它不在拼接的首参里）。
      expect((record.extra[0] as Error).message).toBe("onFailure 自己炸了");
    }
  });

  it("onFailure 是 async 且自己失败 ⇒ 也只剩一条日志，不留未处理拒绝", async () => {
    // 这条护的是「失败处理自己异步失败」那条路：report 若不接管返回值，rejection 会逃逸成
    // 进程级未处理拒绝，而本模块存在的理由恰恰是消灭这一类。两条失败路径都走一遍。
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown): void => {
      unhandled.push(reason);
    };
    process.on("unhandledRejection", onUnhandled);
    try {
      settleLessonCall(() => {
        throw new Error("call down");
      }, asyncExplodingSink);
      settleLessonCall(() => Promise.reject(new Error(ASYNC_DOWN)), asyncExplodingSink);
      await flushMicrotasks();
      await flushMicrotasks();
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }

    expect(unhandled).toStrictEqual([]);

    const records = logged();

    expect(records).toHaveLength(2);

    for (const record of records) {
      expect(record.level).toBe("error");
      expect(record.text).toContain("onFailure threw:");
      expect((record.extra[0] as Error).message).toBe("async onFailure 也炸了");
    }
  });

  it("then 是敌意 getter（读它就抛）⇒ 当作可等待值挂出口，失败只报一次", async () => {
    // isThenable 用 Reflect.get 读 then，这一读可能抛（抛错 getter / 带 get 陷阱的 Proxy）。
    // 判据把这种值**当成 thenable**：抛错说明这个对象上确实有人写了会执行逻辑的 then，
    // 而漏挂出口的方向才是不安全的。于是它走异步那条路——await 再读一次 then 继续抛，
    // 由 drainRejection 的 catch 接住，落到同一个 onFailure，且只报一次。
    const sink = collector();
    const hostile: object = {
      // 敌意 getter 是被测形状本身：读 then 就抛，用来验证探测抛错时仍判成 thenable。
      // oxlint-disable-next-line unicorn/no-thenable -- 造出被测形状，不是公开 API
      get then(): never {
        throw new Error("then getter 炸了");
      },
    };

    // 判据本体先单独钉一次：抛错时**不向外抛**且**判成 thenable**。只由 settleLessonCall 观察
    // 最终报一次是不够的——探测抛错被同步那条路接住时也「只报一次」，两种实现长得一样。
    expect(() => isThenable(hostile)).not.toThrow();
    expect(isThenable(hostile)).toBe(true);
    expect(() => {
      settleLessonCall(() => hostile, sink.take);
    }).not.toThrow();
    // 走的是异步那条路：调用返回时还没有结论，落定后才报。
    expect(sink.reasons).toHaveLength(0);

    await flushMicrotasks();

    expect(sink.reasons).toHaveLength(1);
    expect(String(sink.reasons[0])).toContain("then getter 炸了");

    // 再排空一轮：不得二次发送。
    await flushMicrotasks();

    expect(sink.reasons).toHaveLength(1);
  });

  it("另一份 realm 的 Promise 拒绝也接得住（判据认 then，不认 instanceof）", async () => {
    // 模块注释写明的成因：宿主给的 Promise 可能来自 iframe / worker / vm 上下文，
    // 那时 instanceof Promise 恒为 false，isThenable 若靠它判就会漏挂出口。
    const sink = collector();
    const foreign: unknown = runInNewContext("Promise.reject(new Error(1))");
    settleLessonCall(() => foreign, sink.take);
    await flushMicrotasks();

    expect(sink.reasons).toHaveLength(1);
    expect((sink.reasons[0] as Error).message).toBe("1");
  });
});
