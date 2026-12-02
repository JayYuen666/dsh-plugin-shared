// lib/instance-lock.ts 单元测试：单实例锁的判定表 + 「能力缺席不拦功能」的边界。
//
// 这里**刻意不测 fiber 生命周期**：那一段由 /tmp 探针在真 cordis 上验过（重复 provide 同步
// 抛错、catch 之后同 fiber 仍健康、卸载后锁释放），而单测里没有真 cordis 上下文可造。本文件
// 钉的是本模块自己的判定表——每一格都独立写明期望，不从实现派生。
import { describe, it } from "vitest";
import assert from "node:assert/strict";
import { claimInstance } from "../lib/instance-lock.ts";
import { throwRaw } from "./raw-throw.ts";

const KEY = "@scope/some-plugin/instance";

/** 记录型替身：用一次「已存在的服务表」复刻 `ctx.get` 与 `reflect.provide` 的重复语义。 */
interface LockFixture {
  readonly ctx: {
    readonly get: (name: string) => unknown;
    readonly reflect: { readonly provide: (name: string) => () => void };
  };
  readonly services: Map<string, unknown>;
  readonly trace: { readonly provided: string[] };
}

function makeCtx(
  options: { readonly occupied?: boolean; readonly provideThrows?: boolean } = {},
): LockFixture {
  const services = new Map<string, unknown>();
  if (options.occupied === true) {
    services.set(KEY, {});
  }
  const trace = { provided: [] as string[] };
  const ctx = {
    get: (name: string): unknown => services.get(name),
    reflect: {
      provide: (name: string): (() => void) => {
        trace.provided.push(name);
        // 复刻 cordis 的「同作用域同名再 provide 即抛」；occupancy 由调用方用 services 表达。
        if (options.provideThrows === true || services.has(name)) {
          throw new Error(`service "${name}" has been registered`);
        }
        services.set(name, {});
        return () => {
          services.delete(name);
        };
      },
    },
  };
  return { ctx, services, trace };
}

describe("claimInstance", () => {
  it("空作用域：抢到，且真的把锁写进了服务表", () => {
    const { ctx, services, trace } = makeCtx();
    assert.equal(claimInstance(ctx, KEY), true);
    assert.deepEqual(trace.provided, [KEY], "抢到锁就该 provide 一次");
    assert.notEqual(services.get(KEY), undefined, "锁要落在服务表上才可能被后来者读到");
  });

  it("已有一份在册：让路，且不再尝试 provide（避免误导性的重复注册报错）", () => {
    const { ctx, trace } = makeCtx({ occupied: true });
    assert.equal(claimInstance(ctx, KEY), false);
    assert.deepEqual(trace.provided, [], "读到在册就该直接返回，不必再试一次 provide");
  });

  it("读与写之间被另一份抢走（provide 抛错，且锁名现在读得到）：让路，不抛", () => {
    // 竞态形态：provide 抛「已注册」，同时服务表里确实有这份锁 —— 那是真的被抢走。
    const services = new Map<string, unknown>();
    const ctx = {
      get: (name: string): unknown => services.get(name),
      reflect: {
        provide: (name: string): undefined => {
          // 先写进表再抛：模拟「别人刚好在这一瞬间注册成功」。
          services.set(name, {});
          throw new Error(`service "${name}" has been registered`);
        },
      },
    };
    assert.equal(claimInstance(ctx, KEY), false);
  });

  it("provide 因别的原因失败（锁名读不到）：原样上抛，不安静关掉插件", () => {
    // fiber 已 dispose / 键非法 / cordis 内部错误都走这条。读成「已有一份在册」会让整份插件
    // 一个能力都不注册、且没有诊断，比让 fiber 带真实错因落 failed 更难排查。
    const services = new Map<string, unknown>();
    const boom = new Error("context has been disposed");
    const ctx = {
      get: (name: string): unknown => services.get(name),
      reflect: {
        provide: (): undefined => {
          throw boom;
        },
      },
    };
    let caught: unknown;
    try {
      claimInstance(ctx, KEY);
    } catch (error) {
      caught = error;
    }
    assert.equal(caught, boom, "抛出的必须是 provide 那一手的原始错因，不是包装件");
  });

  it("provide 抛的不是 Error：包成 Error 上抛，原值留在 cause 上", () => {
    // `throw { code: "E_DISPOSED" }` 这类形态不带 message：直接上抛会让 `only-throw-error` 之后
    // 的调用方拿到一个没有栈也没有文案的值，日志里只剩 [object Object]。包一层但保留 cause，
    // 既留住诊断，也不丢原本的对象。
    const drag = { code: "E_DISPOSED" };
    const ctx = {
      get: (): unknown => undefined,
      reflect: {
        provide: (): undefined => {
          // 「provide 抛了非 Error 的裸值」正是本用例的被测形状。
          throwRaw(drag);
        },
      },
    };
    let caught: unknown;
    try {
      claimInstance(ctx, KEY);
    } catch (error) {
      caught = error;
    }
    assert.ok(caught instanceof Error, "上抛的必须是 Error 实例");
    assert.equal(caught.cause, drag, "原始抛出值留在 cause 上，不丢内容");
    assert.match(caught.message, /non-Error value/u);
    assert.match(caught.message, /E_DISPOSED/u, "诊断里要看得到原值的字段，不是 [object Object]");
  });

  it("provide 抛的是环引用对象：序列化失败也要给出行文本，不让诊断变空", () => {
    // `JSON.stringify` 对环引用当场抛 TypeError。那条回落路径必须存在：本模块的包装本意是
    // 「留住诊断」，若序列化失败就整条抛穿，等于把一次可读的失败换成一次读不出成因的失败。
    const loop: { self?: unknown } = {};
    loop.self = loop;
    const ctx = {
      get: (): unknown => undefined,
      reflect: {
        provide: (): undefined => {
          // 环引用对象正是本用例的被测形状。
          throwRaw(loop);
        },
      },
    };
    let caught: unknown;
    try {
      claimInstance(ctx, KEY);
    } catch (error) {
      caught = error;
    }
    assert.ok(caught instanceof Error);
    assert.equal(caught.cause, loop);
    assert.ok(caught.message.length > "registering".length, "消息里必须有能读的文本");
  });

  it("上下文没有注册口（替身 / 精简宿主）：放行，因为「没有注册口」是能力缺席而不是重复", () => {
    const bare = { get: (): unknown => undefined };
    assert.equal(claimInstance(bare, KEY), true);
  });

  it("上下文连 get 都没有：同样放行（读不到与没有在册同义）", () => {
    assert.equal(claimInstance({}, KEY), true);
  });

  it("get 自己抛错时按「没有在册」处理，不把异常穿给 apply", () => {
    const services = new Map<string, unknown>();
    const ctx = {
      get: (): unknown => {
        throw new Error("get boom");
      },
      reflect: {
        provide: (name: string): (() => void) => {
          services.set(name, {});
          return () => {
            services.delete(name);
          };
        },
      },
    };
    assert.equal(claimInstance(ctx, KEY), true);
  });

  it("reflect 在但没有 provide 方法：同样放行（只探可不可调这一位）", () => {
    const odd = { get: (): unknown => undefined, reflect: {} };
    assert.equal(claimInstance(odd, KEY), true);
  });

  it("锁名是调用方给的：两个不同键在同一作用域互不影响", () => {
    const { ctx } = makeCtx();
    assert.equal(claimInstance(ctx, KEY), true);
    assert.equal(claimInstance(ctx, "@scope/some-plugin/other"), true);
    assert.equal(claimInstance(ctx, KEY), false, "同一个键第二次必须让路");
  });
});
