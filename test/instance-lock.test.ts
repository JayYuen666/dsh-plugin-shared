// lib/instance-lock.ts 单元测试：单实例锁的判定表 + 「能力缺席不拦功能」的边界。
//
// 本文件覆盖单实例锁的同步判定表。fiber 生命周期依赖真实 cordis 运行上下文，
// 本文件不构造该环境；这里的用例只钉本模块自身的判定分支，期望值独立写明。
import { describe, it } from "vitest";
import assert from "node:assert/strict";
import { claimInstance, hasCordisServiceRegistry } from "../lib/instance-lock.ts";
import { throwRaw } from "./raw-throw.ts";

const SERVICES_SYMBOL = Symbol.for("cordis.services");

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

describe("hasCordisServiceRegistry", () => {
  it("识别对象与函数形式的 symbol services host，拒绝缺席或畸形的形状", () => {
    const objectHost = { [SERVICES_SYMBOL]: { provide: (): undefined => undefined } };
    const functionHost = Object.assign((): null => null, objectHost);
    assert.equal(hasCordisServiceRegistry(objectHost), true);
    assert.equal(hasCordisServiceRegistry(functionHost), true);
    assert.equal(
      hasCordisServiceRegistry({ reflect: { provide: (): undefined => undefined } }),
      false,
    );
    assert.equal(hasCordisServiceRegistry({ [SERVICES_SYMBOL]: {} }), false);
    assert.equal(hasCordisServiceRegistry({ [SERVICES_SYMBOL]: 42 }), false);
    assert.equal(hasCordisServiceRegistry(null), false);
    assert.equal(hasCordisServiceRegistry("ctx"), false);
    assert.equal(hasCordisServiceRegistry(undefined), false);
  });
});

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

  it("优先走公开 ctx.provide，且保持成员接收者", () => {
    const services = new Map<string, unknown>();
    const trace: string[] = [];
    const ctx = {
      get: (name: string): unknown => services.get(name),
      provide(name: string): () => void {
        trace.push(`provide:${this === ctx ? "ctx" : "lost"}:${name}`);
        if (services.has(name)) {
          throw new Error(`service "${name}" has been registered`);
        }
        services.set(name, {});
        return () => {
          services.delete(name);
        };
      },
      reflect: {
        provide: (): undefined => {
          throw new Error("不应回落到 reflect");
        },
      },
    };

    assert.equal(claimInstance(ctx, KEY), true);
    assert.deepEqual(trace, [`provide:ctx:${KEY}`]);
    assert.notEqual(services.get(KEY), undefined);
    assert.equal(claimInstance(ctx, KEY), false);
  });

  it("没有 ctx.provide 时使用 cordis.services 符号 host，并保持注册表接收者", () => {
    const services = new Map<string, unknown>();
    const registry = {
      provide(this: { marker: string }, name: string): () => void {
        assert.equal(this.marker, "services");
        if (services.has(name)) {
          throw new Error(`service "${name}" has been registered`);
        }
        services.set(name, {});
        return () => {
          services.delete(name);
        };
      },
      marker: "services",
    };
    const ctx = {
      get: (name: string): unknown => services.get(name),
      [SERVICES_SYMBOL]: registry,
    };

    assert.equal(claimInstance(ctx, KEY), true);
    assert.notEqual(services.get(KEY), undefined);
    assert.equal(claimInstance(ctx, KEY), false);
  });

  it("services 符号 host 是函数对象且 provide 缺失时继续检查 reflect", () => {
    const services = new Map<string, unknown>();
    const ctx: Record<PropertyKey, unknown> = {
      get: (name: string): unknown => services.get(name),
      reflect: {
        provide: (name: string): (() => void) => {
          services.set(name, {});
          return () => {
            services.delete(name);
          };
        },
      },
      // 可调用但没有 provide 方法的注册表形状：应继续向旧别名回落。
      [SERVICES_SYMBOL]: (): null => null,
    };

    assert.equal(claimInstance(ctx, KEY), true);
    assert.notEqual(services.get(KEY), undefined);
  });

  it("symbol host 的 provide 抛错但名字仍读不到：原样上抛", () => {
    const boom = new Error("services closed");
    const ctx = {
      get: (): unknown => undefined,
      provide: undefined,
      [SERVICES_SYMBOL]: {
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
    assert.equal(caught, boom);
  });

  it("公开 ctx.provide 抛非 Error 裸值且读不到锁名：包装为 Error 上抛", () => {
    const drag = { code: "E_DISPOSED" };
    const ctx = {
      get: (): unknown => undefined,
      provide: (): undefined => {
        throwRaw(drag);
      },
    };
    let caught: unknown;
    try {
      claimInstance(ctx, KEY);
    } catch (error) {
      caught = error;
    }
    assert.ok(caught instanceof Error);
    assert.equal(caught.cause, drag);
  });

  it("锁名是调用方给的：两个不同键在同一作用域互不影响", () => {
    const { ctx } = makeCtx();
    assert.equal(claimInstance(ctx, KEY), true);
    assert.equal(claimInstance(ctx, "@scope/some-plugin/other"), true);
    assert.equal(claimInstance(ctx, KEY), false, "同一个键第二次必须让路");
  });
});
