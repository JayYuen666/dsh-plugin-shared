// @vitest-environment happy-dom
import { describe, it, vi } from "vitest";
import assert from "node:assert/strict";

/** `nextDomId` 的形状：前缀 + 8 位盐 + 自增序号。 */
const ID_SHAPE = /^dsu-field-[a-z0-9]{8}-1$/u;

/** 从「前缀-盐-序号」里取盐。 */
const saltOf = (id: string): string => id.split("-")[2] ?? "";

describe("card-ui DOM id 的命名空间", () => {
  it("两份模块实例各自带一份盐，第一个 id 不会互相撞车", async () => {
    // 为什么要两份实例：card-ui 是随各插件产物分别打包的，同一张宿主页面上同时装着两个插件时
    // 两份副本的序号都从 1 起。旧实现下两边都产出 `dsu-field-1`，`label[for]` 与
    // `aria-describedby` 会指到另一个插件的控件上。
    vi.resetModules();
    const first = await import("../lib/card-ui/ids.ts");
    vi.resetModules();
    const second = await import("../lib/card-ui/ids.ts");
    const one = first.nextDomId("dsu-field");
    const two = second.nextDomId("dsu-field");
    assert.match(one, ID_SHAPE);
    assert.match(two, ID_SHAPE);
    assert.notEqual(one, two);
    // 同一份实例内序号照旧递增，盐不变：形状是「前缀-盐-序号」。
    assert.match(first.nextDomId("dsu-field"), /^dsu-field-[a-z0-9]{8}-2$/u);
    assert.equal(saltOf(first.nextDomId("dsu-field")), saltOf(one));
  });

  it("crypto.randomUUID 缺席时退回 Math.random 的 36 进制尾巴", async () => {
    // 判据是「不抛、且仍然带盐」：老宿主与部分测试运行时没有 randomUUID，
    // 回退支一旦抛错，整张设置卡在模块求值期就炸了。
    vi.stubGlobal("crypto", undefined);
    try {
      vi.resetModules();
      const ids = await import("../lib/card-ui/ids.ts");
      assert.match(ids.nextDomId("dsu-tip"), /^dsu-tip-[a-z0-9]{1,8}-1$/u);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("randomUUID 交出空串时也不能拿空串当盐", async () => {
    // 有的受限运行时会装一个占位实现：函数在、返回空串。直接用它的前 8 位会让所有副本
    // 的盐都变成 ""，命名空间重新撞在一起——比完全没有 randomUUID 更隐蔽。
    vi.stubGlobal("crypto", { randomUUID: () => "" });
    try {
      vi.resetModules();
      const ids = await import("../lib/card-ui/ids.ts");
      assert.match(ids.nextDomId("dsu-tip"), /^dsu-tip-[a-z0-9]{1,8}-1$/u);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
