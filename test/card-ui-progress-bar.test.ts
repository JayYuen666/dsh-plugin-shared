// @vitest-environment happy-dom
import { describe, it } from "vitest";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { CARD_UI_CSS, ProgressBar } from "../lib/card-ui.ts";

/** 渲染指定进度的进度条；省略 value 表示不确定进度。 */
function markup(value?: number): string {
  return renderToStaticMarkup(createElement(ProgressBar, { label: "重建进度", value }));
}

describe("progressBar", () => {
  it("确定进度带原生 progress 语义与完整 ARIA 值", () => {
    const html = markup(42.5);
    assert.ok(html.includes("<progress"));
    assert.ok(html.includes('max="100"'));
    assert.ok(html.includes('value="42.5"'));
    assert.ok(html.includes('role="progressbar"'));
    assert.ok(html.includes('aria-label="重建进度"'));
    assert.ok(html.includes('aria-valuemin="0"'));
    assert.ok(html.includes('aria-valuemax="100"'));
    assert.ok(html.includes('aria-valuenow="42.5"'));
  });

  it("不确定进度省略 value 与 aria-valuenow", () => {
    const html = markup();
    assert.ok(html.includes("<progress"));
    assert.ok(html.includes('aria-label="重建进度"'));
    assert.ok(html.includes('aria-valuemin="0"'));
    assert.ok(html.includes('aria-valuemax="100"'));
    assert.ok(!html.includes("value="));
    assert.ok(!html.includes("aria-valuenow"));
  });

  it("确定进度钳制到 0–100", () => {
    assert.ok(markup(-10).includes('value="0"'));
    assert.ok(markup(140).includes('value="100"'));
  });

  it("非有限数值按不确定进度处理", () => {
    for (const value of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      const html = markup(value);
      assert.ok(!html.includes("value="));
      assert.ok(!html.includes("aria-valuenow"));
    }
  });

  it("强调色走宿主主题 token", () => {
    assert.ok(CARD_UI_CSS.includes(".dsu-progress"));
    assert.ok(CARD_UI_CSS.includes("accent-color:var(--dsw-alias-state-business-primary)"));
  });
});
