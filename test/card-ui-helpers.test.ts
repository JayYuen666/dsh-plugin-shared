// @vitest-environment happy-dom
// test/card-ui-helpers.ts 里 `textOf` 的判据：缺席节点必须报错，而不是回空串。
//
// 为什么值得单独钉：卡片用例里绝大多数断言的期望值就是 ""（「清空后不该有文字」），
// 于是「选择器写错 / 组件少渲染一个 span」与「文本确实被清空」在断言那一侧完全同形。
// 一个只读 querySelector 的辅助函数会把这类误绿一路带到 CI 绿里。
import { describe, it } from "vitest";
import assert from "node:assert/strict";
import { textOf } from "./card-ui-helpers.ts";

describe("textOf", () => {
  it("节点存在时读它的文本，空文本就回空串", () => {
    const container = document.createElement("div");
    container.innerHTML = '<span class="present"></span><span class="filled">有字</span>';
    assert.equal(textOf(container, ".present"), "");
    assert.equal(textOf(container, ".filled"), "有字");
  });

  it("节点缺席时抛错，并点名那个选择器", () => {
    const container = document.createElement("div");
    container.innerHTML = '<span class="filled">有字</span>';
    assert.throws(
      () => textOf(container, ".absent"),
      /\.absent/u,
      "缺席节点若静默回空串，与「文本恰好为空」无法区分",
    );
  });
});
