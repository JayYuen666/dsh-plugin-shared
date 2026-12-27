// test/session-projection.test.ts —— 新旧两代注册协议判别件的单元判据。
//
// 判序（先 handle 后 disposer）与「可调用性不当 handle 排除条件」由 lib/session-projection.ts
// 的契约和调用方测试共同覆盖；本文件固定判别函数的输入类别与防御行为：属性读取抛错
// （惰性 getter 或 Proxy 陷阱）时返回 null，不把异常抛给调用方。收编前的历史调用仓曾有
// fail-open 与 fail-fast 两种处理取向，具体调用行为以各仓测试为准。
import { describe, expect, it } from "vitest";
import {
  discriminateProjection,
  isDisposer,
  isProjectionHandle,
} from "../lib/session-projection.ts";
import type { ProjectionHandle } from "../lib/session-projection.ts";

const handle: ProjectionHandle = {
  stateOf: () => null,
  dispose: () => Promise.resolve(),
};

/**
 * 造一个「读 stateOf/dispose 就抛」的 handle 形状。
 * @returns 带抛错 getter 的候选值
 */
function explodingHandle(): unknown {
  return {
    get stateOf() {
      throw new Error("stateOf blew up");
    },
    get dispose() {
      throw new Error("dispose blew up");
    },
  };
}

describe("discriminateProjection", () => {
  it("handle（对象）与 handle（可调用的合成值，可调用性不是排除条件）都判 handle", () => {
    expect(discriminateProjection(handle)).toBe("handle");

    // 可调用 + 带 stateOf/dispose 的合成值：判序把它判进新协议那一支，而不是旧协议的双参 stateOf。
    const callable = Object.assign(() => null, handle);

    expect(discriminateProjection(callable)).toBe("handle");
  });

  it("disposer（纯函数）判 disposer", () => {
    expect(discriminateProjection(() => null)).toBe("disposer");
  });

  it("null、缺方法的对象、只带单边方法的形状判 null（处置归调用方）", () => {
    expect(discriminateProjection(null)).toBeNull();
    expect(discriminateProjection({})).toBeNull();
    expect(discriminateProjection({ dispose: () => Promise.resolve() })).toBeNull();
    expect(discriminateProjection({ stateOf: () => null })).toBeNull();
  });

  it("属性读取本身抛错时判 null，不把异常抛给调用方", () => {
    // handle 的 stateOf/dispose 在未注册或已释放时会抛（惰性 getter 或带 get 陷阱的 Proxy）。
    // 本判别件的契约是「都判不上交回 null」，让一次属性读取击穿 fail-open 调用方的方向正好相反。
    expect(() => discriminateProjection(explodingHandle())).not.toThrow();
    expect(discriminateProjection(explodingHandle())).toBeNull();
    expect(isProjectionHandle(explodingHandle())).toBe(false);
  });

  it("谓词与判别函数同判据", () => {
    expect(isProjectionHandle(handle)).toBe(true);
    expect(isDisposer(() => null)).toBe(true);
    expect(isProjectionHandle(() => null)).toBe(false);
    expect(isDisposer(handle)).toBe(false);
  });

  it("可调用 + handle 形状的合成值不算 disposer（单独调用谓词也不进旧协议）", () => {
    // 单独导出的谓词必须自己守住这条，否则消费方只调 isDisposer 时会去调已弃用的双参 stateOf。
    const callable = Object.assign(() => null, handle);

    expect(isDisposer(callable)).toBe(false);
    expect(discriminateProjection(callable)).toBe("handle");
  });
});
