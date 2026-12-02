// @vitest-environment happy-dom
import { describe, it } from "vitest";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { CARD_UI_CSS, ProgressBar } from "../lib/card-ui.ts";

/** 进度条的读屏名（两条用例共用）。 */
const LABEL_HTML = 'aria-label="重建进度"';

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
    assert.ok(html.includes(LABEL_HTML));
    assert.ok(html.includes('aria-valuemin="0"'));
    assert.ok(html.includes('aria-valuemax="100"'));
    assert.ok(html.includes('aria-valuenow="42.5"'));
  });

  it("不确定进度省略 value 与 aria-valuenow", () => {
    const html = markup();
    assert.ok(html.includes("<progress"));
    assert.ok(html.includes(LABEL_HTML));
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

  it("label 是空串或纯空白时整条 aria-label 省掉，不写空串也不硬编码中文兜底", () => {
    // 写 `aria-label=""` 是显式声明「本元素没有名字」，会压掉浏览器从内容推导的名字；
    // 省掉整条属性则是「未声明」。而兜底成「进度」这类词在英文界面会变成中文读屏名——
    // 本库是跨语言共用的组件层，文案一律由消费仓自己的语言表提供。
    for (const blank of ["", "   ", "\t\n"]) {
      const html = renderToStaticMarkup(createElement(ProgressBar, { label: blank }));
      assert.ok(!html.includes("aria-label"), `${JSON.stringify(blank)} 不该产出任何 aria-label`);
      assert.ok(html.includes('role="progressbar"'), "属性省了，角色还在");
    }
    // 正常文案原样保留，不被这条判据影响。
    assert.ok(markup().includes('aria-label="重建进度"'));
  });

  it("强调色走宿主主题 token", () => {
    assert.ok(CARD_UI_CSS.includes(".dsu-progress"));
    assert.ok(CARD_UI_CSS.includes("accent-color:var(--dsw-alias-state-business-primary)"));
  });
});
