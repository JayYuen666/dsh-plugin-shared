// test/typert-client.test.ts —— Typert 客户端骨架的单元判据。
//
// 收编的各消费仓分别保留自己的行为用例（descriptor 对质、挂载缓存、失败路径）；这里
// 只钉骨架本体的守卫判据。parseOrThrow 的 zod 出口由各仓自持：这里用假 schema 固定
// describe 注入与 TypeError 语义，不引 zod。
import { describe, expect, it } from "vitest";
import {
  isRemoteMounter,
  parseOrThrow,
  remoteMounterOf,
  remoteServiceKey,
} from "../lib/typert-client.ts";
import type { RemoteMounter } from "../lib/typert-client.ts";

// 注入的 describe 提到模块级成为具名函数：`promise/prefer-await-to-callbacks` 针对的是
// 「把回调当控制流」，而这里它是被测 API 的一个普通参数（同步返回字符串），具名化之后
// 判据自然不再命中，不必给它挂禁用指令。
const describeError = (error: Error): string => error.message;

describe("isRemoteMounter", () => {
  it("带 $mount 函数位的记录为真（数组、null、标量、缺位、非函数位全为假）", () => {
    const ok: RemoteMounter = { $mount: async () => ({}) };

    expect(isRemoteMounter(ok)).toBe(true);
    expect(isRemoteMounter({ $mount: () => Promise.resolve({}) })).toBe(true);
    expect(isRemoteMounter({ $mount: 42 })).toBe(false);
    expect(isRemoteMounter({})).toBe(false);
    expect(isRemoteMounter(null)).toBe(false);
    expect(isRemoteMounter(42)).toBe(false);
    expect(isRemoteMounter("remote")).toBe(false);
    expect(isRemoteMounter([ok])).toBe(false);
  });

  it("原型链上的 $mount 也算（cordis 服务对象把方法挂在原型上）", () => {
    const proto = { $mount: async () => ({}) };

    expect(isRemoteMounter(Object.create(proto))).toBe(true);
  });

  it("读 $mount 抛错的记录为假：读取异常不能越过守卫打断装配", () => {
    // 抛错的是 getter 本身，不是 `$mount` 的值。守卫不回 false 时，异常会从
    // `remoteMounterOf` 的 try（那段只包 ctx.get）外面穿出去。
    const throwing = Object.defineProperty({}, "$mount", {
      enumerable: true,
      get() {
        throw new Error("boom-getter");
      },
    });

    expect(isRemoteMounter(throwing)).toBe(false);
  });
});

describe("remoteMounterOf", () => {
  it("只按服务名调用 ctx.get，不传 alpha.1 起已移除的 strict 第二参", () => {
    const calls: unknown[][] = [];
    const mounter = { $mount: async () => ({}) };
    const ctx = {
      get: (...args: unknown[]) => {
        calls.push(args);
        return mounter;
      },
    };

    expect(remoteMounterOf(ctx)).toBe(mounter);
    expect(calls).toStrictEqual([["remote"]]);
  });

  it("每次调用重新读取 remote，不缓存首次缺席", () => {
    const mounter = { $mount: async () => ({}) };
    let ready = false;
    const ctx = {
      get: (name: string) => (name === "remote" && ready ? mounter : undefined),
    };

    expect(remoteMounterOf(ctx)).toBeUndefined();

    ready = true;

    expect(remoteMounterOf(ctx)).toBe(mounter);
  });

  it("ctx 缺席、get 缺席、形状不符都回 undefined", () => {
    expect(remoteMounterOf(undefined)).toBeUndefined();
    expect(remoteMounterOf({})).toBeUndefined();
    expect(remoteMounterOf({ get: () => ({}) })).toBeUndefined();
    expect(remoteMounterOf({ get: () => 1 })).toBeUndefined();
  });

  it("ctx.get 抛错按「没有远程通道」处理，不打断卡片装配", () => {
    expect(
      remoteMounterOf({
        get: () => {
          throw new Error("服务尚未就绪");
        },
      }),
    ).toBeUndefined();
  });

  it("取到的服务读 $mount 抛错，同样按「没有远程通道」处理", () => {
    // 这条钉的是守卫与读取器的契约一致性：get 成功、服务形状坏在 getter 上。
    const throwing = Object.defineProperty({}, "$mount", {
      enumerable: true,
      get() {
        throw new Error("boom-getter");
      },
    });

    expect(remoteMounterOf({ get: () => throwing })).toBeUndefined();
  });
});

describe("parseOrThrow", () => {
  const schema = {
    safeParse(value: unknown): { success: true; data: number } | { success: false; error: Error } {
      return value === 42
        ? { success: true, data: 42 }
        : { success: false, error: new Error("bad") };
    },
  };

  it("成功取 data；失败抛 TypeError，文本来自注入的 describe", () => {
    expect(parseOrThrow(schema, 42, () => "unused")).toBe(42);
    expect(() => parseOrThrow(schema, "x", describeError)).toThrow(TypeError);
    expect(() => parseOrThrow(schema, "x", describeError)).toThrow("bad");
  });
});

describe("remoteServiceKey", () => {
  it("命名空间拼成 remote:<namespace> 冒号键，不出现点号", () => {
    expect(remoteServiceKey("ocrReview")).toBe("remote:ocrReview");
    expect(remoteServiceKey("zvecGrepRebuild")).toBe("remote:zvecGrepRebuild");
    expect(remoteServiceKey("a.b")).toBe("remote:a.b");
    expect(remoteServiceKey("")).toBe("remote:");
  });
});
