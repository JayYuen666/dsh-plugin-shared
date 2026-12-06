// @vitest-environment happy-dom
import { describe, it, vi } from "vitest";
import assert from "node:assert/strict";
import { act, createElement, useEffect, useState } from "react";
import type { ReactElement } from "react";
import {
  CARD_UI_CSS,
  CardForm,
  Field,
  FieldGrid,
  InfoTip,
  ListField,
  NumberField,
  SaveBar,
  Section,
  SectionToggle,
  SecretField,
  SelectField,
  StatusBar,
  TextField,
  ToggleCell,
  ToggleField,
  ToggleGrid,
  splitHint,
} from "../lib/card-ui.ts";
import {
  ANCHOR_BLOCK_GAP,
  ANCHOR_PLACEMENT_TOLERANCE,
  anchorPlacementOff,
} from "../lib/card-ui/anchor.ts";
import { click, fire, mount, noop, textOf, typeInto } from "./card-ui-helpers.ts";

/**
 * 在临时视图尺寸下跑一段用例，并还原原始属性描述符。
 * @param width - 临时 innerWidth
 * @param height - 临时 innerHeight
 * @param run - 用例主体
 */
async function withViewport(
  width: number,
  height: number,
  run: () => Promise<void>,
): Promise<void> {
  const scope = globalThis as { innerWidth?: number; innerHeight?: number };
  const saved = (["innerWidth", "innerHeight"] as const).map(
    (key) => [key, Object.getOwnPropertyDescriptor(scope, key)] as const,
  );
  Object.defineProperty(scope, "innerWidth", { value: width, configurable: true });
  Object.defineProperty(scope, "innerHeight", { value: height, configurable: true });
  try {
    await run();
  } finally {
    // 只见值不见描述符的还原会把构造成员（可写性、可枚举性）一起抹掉。
    for (const [key, descriptor] of saved) {
      if (descriptor === undefined) {
        Reflect.deleteProperty(scope, key);
      } else {
        Object.defineProperty(scope, key, descriptor);
      }
    }
  }
}

/**
 * 在「happyDOM 标记缺席」的状态下跑一段用例。
 *
 * anchor.ts 用 `"happyDOM" in globalThis` 判定平台，`in` 认自有属性：旧写法还原时
 * 无条件赋值，本机原本没有该属性时会留下一个值为 undefined 的自有属性，于是之后
 * 所有 cssAnchorSupported() 恒为 false。
 * @param run - 用例主体
 * @returns 用例返回值
 */
async function withoutHappyDom<T>(run: () => Promise<T>): Promise<T> {
  const scope = globalThis as { happyDOM?: unknown };
  const had = Reflect.has(scope, "happyDOM");
  const original = Reflect.get(scope, "happyDOM");
  Reflect.deleteProperty(scope, "happyDOM");
  try {
    return await run();
  } finally {
    if (had) {
      Reflect.set(scope, "happyDOM", original);
    } else {
      Reflect.deleteProperty(scope, "happyDOM");
    }
  }
}

/**
 * 渲染即抛错的组件：钉「挂载失败时容器必须被撤掉」。
 *
 * 放模块级而不是用例内：本仓 unicorn(consistent-function-scoping) 要求不捕获父作用域的
 * 函数下沉到模块级；这两枚本来就只依赖各自内部常量，写在这里是如实反映。
 */
function renderBoom(): ReactElement {
  throw new Error("render boom");
}

/** 清理函数抛错的组件：钉「卸载失败时容器仍被撤掉，异常照旧上抛」。 */
function cleanupBoom(): ReactElement {
  // 测试辅助组件在组件树外直接驱动 hook，调用次数与顺序由用例固定。
  // oxlint-disable-next-line react/rules-of-hooks -- 组件树外的测试驱动
  useEffect(
    () => () => {
      throw new Error("cleanup boom");
    },
    [],
  );
  return createElement("div", null, "x");
}

// 夹具自己也要有判据：它退化时症状全在别的用例上（视口还原成 undefined、
// happyDOM 留成自有属性），这里把两种退化形态各钉一次。
describe("用例夹具的全局态还原", () => {
  it("withViewport 结束时把原描述符整份放回", async () => {
    const before = Object.getOwnPropertyDescriptor(globalThis, "innerWidth");
    Object.defineProperty(globalThis, "innerWidth", {
      value: 111,
      writable: false,
      enumerable: true,
      configurable: true,
    });
    try {
      await withViewport(400, 300, async () => {
        assert.equal(globalThis.innerWidth, 400);
        assert.equal(globalThis.innerHeight, 300);
      });
      const after = Object.getOwnPropertyDescriptor(globalThis, "innerWidth");
      if (after === undefined) {
        assert.fail("innerWidth 的描述符被整份删掉了，不是还原");
      }
      assert.equal(after.value, 111, "值要还原成用例开始前的那一份");
      assert.equal(after.writable, false, "可写性丢了，说明只还原了值");
      assert.equal(after.enumerable, true);
      assert.equal(after.configurable, true);
    } finally {
      if (before === undefined) {
        Reflect.deleteProperty(globalThis, "innerWidth");
      } else {
        Object.defineProperty(globalThis, "innerWidth", before);
      }
    }
  });

  it("withoutHappyDom 在原本没有该属性时不留下自有属性", async () => {
    const before = Object.getOwnPropertyDescriptor(globalThis, "happyDOM");
    Reflect.deleteProperty(globalThis, "happyDOM");
    try {
      await withoutHappyDom(async () => {
        assert.equal(Reflect.has(globalThis, "happyDOM"), false);
      });
      assert.equal(
        Reflect.has(globalThis, "happyDOM"),
        false,
        "还原时无条件赋值会留下一个值为 undefined 的自有属性，`in` 会认它",
      );
    } finally {
      if (before !== undefined) {
        Object.defineProperty(globalThis, "happyDOM", before);
      }
    }
  });

  it("withoutHappyDom 把原本存在的标记原值放回", async () => {
    const before = Object.getOwnPropertyDescriptor(globalThis, "happyDOM");
    const marker = { happyDOM: "marker" };
    Object.defineProperty(globalThis, "happyDOM", {
      value: marker,
      writable: true,
      enumerable: true,
      configurable: true,
    });
    try {
      await withoutHappyDom(async () => {
        assert.equal(Reflect.has(globalThis, "happyDOM"), false);
      });
      assert.equal((globalThis as { happyDOM?: unknown }).happyDOM, marker);
    } finally {
      if (before === undefined) {
        Reflect.deleteProperty(globalThis, "happyDOM");
      } else {
        Object.defineProperty(globalThis, "happyDOM", before);
      }
    }
  });

  it("mount 在渲染抛错时不把失败容器留在 body 里", async () => {
    // 夹具退化的症状落在**别的**用例上：常驻的残骸容器让 `document.querySelector` 先命中
    // 上一次的 DOM，也让 `body.children.length` 一类计数偏大。失败的挂载因此必须自己收尾，
    // 并把原始渲染错误抛出去（诊断要指向渲染，而不是指向 `root.unmount()`）。
    const before = document.body.children.length;
    await assert.rejects(
      mount(createElement(renderBoom)),
      /render boom/u,
      "失败的挂载要把原始渲染错误抛给调用方",
    );
    assert.equal(document.body.children.length, before, "失败挂载的容器必须被撤掉");
  });

  it("unmount 在清理函数抛错时仍撤掉容器，并把异常交给调用方", async () => {
    // React 把 effect 清理函数抛出的异常穿出 `act`。容器已经在 finally 里撤掉，否则一个
    // 「卸载失败」会连带污染后续用例的 DOM；异常本身照旧往外抛，调用方才有机会判它。
    const view = await mount(createElement(cleanupBoom));
    await assert.rejects(view.unmount(), /cleanup boom/u);
    assert.equal(document.body.contains(view.container), false, "卸载失败也要撤掉容器");
  });

  it("typeInto 在原型上没有 value setter 时抛错，而不是静默跳过写入", async () => {
    // 可选链写法的失败形态：值没写进去、input 事件照发，用例于是断言「那个从未改变的
    // 值」——报错点落在断言上，看起来像组件缺陷。这里把原型上的 value 描述符临时摘掉逼出
    // 那条分支，再原样放回（happy-dom 里它是 configurable 的访问器）。
    const input = document.createElement("input");
    document.body.append(input);
    const descriptor = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value");
    assert.ok(descriptor !== undefined, "前提：原型上确实有 value 描述符");
    try {
      Reflect.deleteProperty(HTMLInputElement.prototype, "value");
      await assert.rejects(typeInto(input, "x"), /没有 value setter/u);
    } finally {
      Object.defineProperty(HTMLInputElement.prototype, "value", descriptor);
      input.remove();
    }
  });
});

describe("card-ui 样式表", () => {
  it("包含行式字段、开关、下拉与保存条的关键规则", () => {
    for (const needle of [
      ".dsu-field",
      ".dsu-fieldRow{flex-direction:row;align-items:center;justify-content:space-between;gap:16px}",
      ".dsu-field:hover",
      ".dsu-switch",
      '.dsu-switch[aria-checked="true"]{background:var(--dsw-alias-state-business-primary)}',
      ".dsu-input:disabled{color:var(--dsu-text-tertiary);cursor:not-allowed}",
      ".dsu-menu",
      ".dsu-menu{box-sizing:border-box;position:fixed;position-area:block-end span-inline-end",
      ".dsu-option>span{min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}",
      ".dsu-tip{width:280px;max-width:min(280px,calc(100vw - 16px));height:max-content;position:fixed",
      ".dsu-tipBody{max-height:min(60vh,320px);overflow:auto",
      '.dsu-tip[data-side="right"]::before',
      '.dsu-tip[data-side="above"]::before',
      ".dsu-tipError{--dsu-tip-edge:var(--dsu-err)",
      ".dsu-toggleGrid{display:grid;grid-template-columns:1fr 1fr",
      ".dsu-savebar",
      ".dsu-saveInfo{display:flex;flex:1",
      ".dsu-btnPrimary{background:var(--dsw-alias-button-primary-fill)",
      ".dsu-badge",
      ".dsu-fieldCols{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px 14px}",
      ".dsu-tblEllip{display:block;max-width:320px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;border-radius:4px}",
      ".dsu-tblFixed .dsu-tblEllip{max-width:none}",
      ".dsu-tbl th.dsu-tblNum{text-align:right}",
      ".dsu-tblTip{position:fixed;z-index:90;",
      ".dsu-tblSticky th:first-child,.dsu-tblSticky td:first-child{position:sticky;left:0;",
      ".dsu-statusDirty{color:var(--dsu-warn-text)}",
      ".dsu-dirtyPill{flex:none;font-size:11px;font-weight:600;",
      "@property --dsu-count-target",
      // 计数动画整套必须待在上面的 @supports 里：引擎不认替代文本语法时，
      // 外面的 `font-size:0` 会把 KPI 数值彻底藏掉（连原文都没了）。
      '@supports (content: counter(dsu-count) / ""){',
      ".dsu-kpiNum[data-count]{font-size:0;",
      ".dsu-actions",
      ".dsu-callout",
      ".dsu-kpi",
      ".dsu-tbl",
      ".dsu-tblFixed{table-layout:fixed}",
      ".dsu-dotOk{background:var(--dsu-ok)}",
      ".dsu-dotWarn{background:var(--dsu-warn)}",
      ".dsu-meter",
      ".dsu-log",
      ".dsu-seg",
      ".dsu-empty",
      ".dsu-toolrow",
      "@media (max-width:640px)",
      "@media (prefers-reduced-motion:reduce)",
    ]) {
      assert.ok(CARD_UI_CSS.includes(needle), `缺少规则：${needle}`);
    }
  });

  it("颜色只引用主题令牌", () => {
    assert.ok(!/#[0-9a-f]{3,8}/iu.test(CARD_UI_CSS), "样式表里不得写死十六进制颜色");
  });

  it("浮层投影走宿主 elevation 令牌，不写死纯黑投影", () => {
    // 写死 `rgb(0 0 0 / 50%)` 在浅色主题下明显偏重，而宿主已给出 --dsw-elevation-prominent。
    assert.ok(!/box-shadow:0 12px 32px rgb\(/u.test(CARD_UI_CSS), "投影不该写死颜色");
    assert.ok(CARD_UI_CSS.includes("box-shadow:var(--dsw-elevation-prominent)"));
  });

  it("语义色 token 挂在 body，Setting 卡之外也能取到", () => {
    // Callout / KpiTile 会被 Insights 这类整页直接使用，不在 .dsu-form 里；
    // token 若只挂在表单上，页面上的 warn 圆底与 KPI 涨跌胶囊都会静默失色。
    const body = /(?:^|\n)body\{(?<rules>[^}]*)\}/u.exec(CARD_UI_CSS)?.groups?.["rules"] ?? "";
    const dark =
      /(?:^|\n)body\[data-ds-dark-theme\]\{(?<rules>[^}]*)\}/u.exec(CARD_UI_CSS)?.groups?.[
        "rules"
      ] ?? "";
    for (const token of ["--dsu-ok-text", "--dsu-warn-text", "--dsu-err-text"]) {
      assert.ok(body.includes(`${token}:`), `body 缺 ${token}`);
      assert.ok(dark.includes(`${token}:`), `dark body 缺 ${token}`);
    }
    for (const token of ["--dsu-ok", "--dsu-warn", "--dsu-err"]) {
      assert.ok(body.includes(`${token}:`), `body 缺 ${token}`);
    }
    for (const token of [
      "--dsu-surface",
      "--dsu-tile",
      "--dsu-line",
      "--dsu-line-soft",
      "--dsu-text-tertiary",
      "--dsu-hover",
      "--dsu-chart-grid",
      "--dsu-chart-text",
      "--dsu-chart-line",
      "--dsu-card-shadow",
    ]) {
      assert.ok(body.includes(`${token}:`), `body 缺 ${token}`);
      assert.ok(dark.includes(`${token}:`), `dark body 缺 ${token}`);
    }
    assert.ok(
      !/\.dsu-form\{[^}]*--dsu-(?:ok|warn|err)-text/u.test(CARD_UI_CSS),
      "语义文字色不得退回 .dsu-form 作用域",
    );
  });

  it("表格与 KPI 走 shared 面层 token，而不是宿主的近白瓦片", () => {
    for (const needle of [
      ".dsu-tbl th{position:sticky;top:0;z-index:1;background:var(--dsu-tile)",
      ".dsu-tbl td{padding:8px 10px;border-bottom:.5px solid var(--dsu-line-soft)",
      ".dsu-kpi{min-width:0;background:var(--dsu-tile);border:.5px solid var(--dsu-line)",
      ".dsu-tblSticky tbody td:first-child{box-shadow:inset -1px 0 0 var(--dsu-line)}",
      "body:not([data-ds-dark-theme]) .dsu-kpi",
    ]) {
      assert.ok(CARD_UI_CSS.includes(needle), `缺少 shared 面层规则：${needle}`);
    }
  });

  it("表格内的量条用主题色渐变填充", () => {
    for (const needle of [
      ".dsu-meterFill{display:block;height:100%;border-radius:999px;background:linear-gradient(90deg,color-mix(in srgb,var(--dsw-alias-label-primary-foreground) 55%,transparent),transparent),var(--dsw-alias-state-business-primary)",
      ".dsu-meterFillOk{background:linear-gradient(90deg,color-mix(in srgb,var(--dsw-alias-label-primary-foreground) 55%,transparent),transparent),var(--dsu-ok-text)",
      ".dsu-meterFillWarn{background:linear-gradient(90deg,color-mix(in srgb,var(--dsw-alias-label-primary-foreground) 55%,transparent),transparent),var(--dsu-warn-text)",
    ]) {
      assert.ok(CARD_UI_CSS.includes(needle), `缺少量条渐变：${needle}`);
    }
  });
});

describe("splitHint", () => {
  it("介绍文字一律走浮层详情（设计稿口径：行内不放介绍）", () => {
    assert.deepEqual(splitHint("留空跟随会话模型。"), { detail: "留空跟随会话模型。" });
    const long = "这不是一句能在行内放下的话，因为它确实超过了三十个字符的上限。";
    assert.deepEqual(splitHint(long), { detail: long });
  });

  it("空串与纯空白交出空对象：展开后不长出点开什么都没有的 ⓘ", () => {
    // 判据落在「字段身上有没有 ⓘ」而不是只看返回值：`...splitHint(t("x"))` 在翻译表缺键时
    // 展开的是 `{}`，`FieldLabel` 的 `hasTip` 必须因此为假。
    for (const blank of ["", "   ", "\t\n"]) {
      assert.deepEqual(splitHint(blank), {});
    }
  });
});

describe("布局组件", () => {
  it("cardForm 渲染无外框容器，并把嵌套的 children 数组摊平", async () => {
    const view = await mount(
      createElement(CardForm, null, createElement("span", null, "x"), [
        createElement("span", null, "y"),
        [createElement("span", null, "z")],
      ]),
    );
    const root = view.container.querySelector(".dsu-form");
    assert.ok(root);
    assert.equal(root.children.length, 3);
    await view.unmount();
  });

  it("section 渲染标题、说明按钮与子节点", async () => {
    const view = await mount(
      createElement(
        Section,
        { title: "门禁", hint: "一句话" },
        createElement("div", { className: "dsu-sectionChild" }, "field"),
      ),
    );
    assert.equal(textOf(view.container, ".dsu-sectionTitle"), "门禁");
    assert.equal(view.container.querySelector(".dsu-sectionHint"), null);
    assert.equal(textOf(view.container, ".dsu-tip"), "一句话");
    assert.ok(view.container.querySelector(".dsu-helpBtn"));
    assert.equal(textOf(view.container, ".dsu-sectionChild"), "field");
    await view.unmount();
  });

  it("section 无说明时不渲染说明节点", async () => {
    const view = await mount(createElement(Section, { title: "门禁" }));
    assert.equal(view.container.querySelector(".dsu-sectionHint"), null);
    assert.equal(view.container.querySelector(".dsu-helpBtn"), null);
    await view.unmount();
  });

  it("fieldGrid 与 StatusBar 渲染", async () => {
    const view = await mount(
      createElement(
        "div",
        null,
        createElement(FieldGrid, null, createElement("span", null, "a")),
        createElement(StatusBar, { items: ["候选 1", "生效 2"] }),
      ),
    );
    assert.equal(textOf(view.container, ".dsu-grid"), "a");
    // 间隔号前多一个 `\u2060`（WORD JOINER）：它把「·」与后随空格粘成一个不可折行单元，
    // 否则超长条目会让分隔符单独折到下一行行首。
    assert.equal(textOf(view.container, ".dsu-statusbar"), "候选 1\u2060· 生效 2");
    await view.unmount();
  });

  it("statusBar 空清单不渲染节点", async () => {
    const view = await mount(createElement(StatusBar, { items: [] }));
    assert.equal(view.container.querySelector(".dsu-statusbar"), null);
    await view.unmount();
  });

  it("statusBar 的分隔号挂在前一条目内部，且末条不带", async () => {
    // 独立的 flex 间隔项在换行时会跑到行首（120px 宽实测两行以「· 」开头）；挂进前一条目后，
    // 条目与它的分隔符共用一个折行单元。这里钉的是结构：每条最多一枚间隔号、末条没有。
    const view = await mount(createElement(StatusBar, { items: ["候选 1", "生效 2", "归档 0"] }));
    const bar = view.container.querySelector(".dsu-statusbar");
    assert.ok(bar !== null);
    assert.equal(bar.children.length, 3);
    for (const [index, child] of [...bar.children].entries()) {
      const seps = [...child.querySelectorAll(".dsu-statusSep")];
      const isLast = index === 2;
      assert.equal(seps.length, isLast ? 0 : 1, `第 ${index} 条的间隔号数量不对`);
      if (isLast) {
        assert.equal(seps.length, 0);
      } else {
        // 间隔号必须是条目的**后代**：直接子节点就是回到旧结构，换行又会落到行首。
        // 断言里比对布尔值，绝不把 DOM 节点交给 `assert.equal`：判定不相等时它会调用
        // `util.inspect` 打印两侧的 diff，而 happy-dom 的节点图父子互指、挂着整套事件与
        // 样式对象，一次失败就能把序列化膨胀到数 GB（实测 1.4 亿字符 / 1.1 秒 / 632 MB），
        // 把测试 worker 拖到 OOM 被 SIGKILL。本轮那次「内存涨到上百 G」正是这条断言
        // 对末条目取到 `undefined` 造成的。
        assert.equal(seps[0]?.parentElement === child, true, `第 ${index} 条的间隔号不在条目内部`);
      }
    }
    assert.equal(textOf(view.container, ".dsu-statusbar"), "候选 1\u2060· 生效 2\u2060· 归档 0");
    await view.unmount();
  });

  it("statusBar 过滤空白条目：不留相邻间隔号，也不画空 span", async () => {
    // 先拼后丢会得到 `A· · B`；纯空白条目与空串同解（t() 缺键、拼接残留都会走这一档）。
    const view = await mount(createElement(StatusBar, { items: ["A", "", "   ", "B"] }));
    assert.equal(textOf(view.container, ".dsu-statusbar"), "A\u2060· B");
    assert.equal(view.container.querySelectorAll(".dsu-statusSep").length, 1);
    await view.unmount();
  });

  it("statusBar 全是空白条目时整条不画", async () => {
    const view = await mount(createElement(StatusBar, { items: ["", " ", "\t"] }));
    assert.equal(view.container.querySelector(".dsu-statusbar"), null);
    await view.unmount();
  });
});

describe("field 与说明浮层", () => {
  it("field 渲染标签、提示与控件", async () => {
    const view = await mount(
      createElement(Field, { label: "启用", hint: "一句话" }, createElement("button", null, "ctl")),
    );
    assert.equal(textOf(view.container, ".dsu-label"), "启用");
    assert.equal(textOf(view.container, ".dsu-srOnly"), "一句话");
    assert.equal(textOf(view.container, ".dsu-control"), "ctl");
    await view.unmount();
  });

  it("field 无提示时不渲染提示节点，wide 加整宽类", async () => {
    const view = await mount(createElement(Field, { label: "启用", wide: true }));
    assert.equal(view.container.querySelector(".dsu-hint"), null);
    assert.ok(view.container.querySelector(".dsu-fieldWide"));
    await view.unmount();
  });

  it("field 同时给 detail 与 hint 时两者合并进同一条浮层", async () => {
    const view = await mount(
      createElement(
        Field,
        { label: "启用", hint: "一句话", detail: "完整说明" },
        createElement("button", null, "ctl"),
      ),
    );
    assert.equal(textOf(view.container, ".dsu-srOnly"), "完整说明 一句话");
    assert.ok(view.container.querySelector(".dsu-help") !== null);
    await view.unmount();
  });

  it("field 的空白 detail 与 hint 既不画 ⓘ 也不留空的读屏节点", async () => {
    const view = await mount(
      createElement(
        Field,
        { label: "启用", hint: "  ", detail: "" },
        createElement("button", null, "ctl"),
      ),
    );
    // 翻译表缺键时 t() 回空串：按 ! == undefined 判会得到一枚点开什么都没有的按钮。
    assert.equal(view.container.querySelector(".dsu-help"), null);
    assert.equal(view.container.querySelector(".dsu-srOnly"), null);
    await view.unmount();
  });

  it("field 的空白 invalidText 不画错误徽标", async () => {
    const view = await mount(
      createElement(
        Field,
        { label: "启用", invalidText: "   " },
        createElement("button", null, "ctl"),
      ),
    );
    assert.equal(view.container.querySelector(".dsu-errBadge"), null);
    assert.equal(view.container.querySelector('[role="alert"]'), null);
    await view.unmount();
  });

  it("field 只有 hint 时读屏文本不带前导空格", async () => {
    const view = await mount(
      createElement(Field, { label: "启用", hint: "一句话", detail: "" }, createElement("span")),
    );
    assert.equal(textOf(view.container, ".dsu-srOnly"), "一句话");
    await view.unmount();
  });

  it("section 的空白 hint 不画说明按钮", async () => {
    const view = await mount(createElement(Section, { title: "小节", hint: " " }));
    assert.equal(view.container.querySelector(".dsu-help"), null);
    await view.unmount();
  });

  it("控件 id 在重渲染后保持不变", async () => {
    const view = await mount(
      createElement(ToggleField, { label: "启用", checked: false, onChange: noop }),
    );
    const first = view.container.querySelector<HTMLButtonElement>('button[role="switch"]')!;
    const before = first.id;
    await view.render(createElement(ToggleField, { label: "启用", checked: true, onChange: noop }));
    const again = view.container.querySelector<HTMLButtonElement>('button[role="switch"]')!;
    assert.equal(again.id, before);
    // label[for] 与控件的 id 必须仍是同一对：换了 id 就等于把标签关联打断。
    assert.equal(view.container.querySelector("label")?.getAttribute("for"), before);
    await view.unmount();
  });

  it("文本框的 hint 与 error id 在重渲染后仍指向同一节点", async () => {
    const view = await mount(
      createElement(TextField, {
        label: "路径",
        hint: "一句话",
        invalidText: "必填",
        value: "a",
        onChange: noop,
      }),
    );
    const input = view.container.querySelector<HTMLInputElement>("input")!;
    const described = (input.getAttribute("aria-describedby") ?? "").split(" ").filter(Boolean);
    assert.deepEqual(described, [`${input.id}-hint`, `${input.id}-err`]);
    const before = input.id;
    await view.render(
      createElement(TextField, {
        label: "路径",
        hint: "一句话",
        invalidText: "必填",
        value: "ab",
        onChange: noop,
      }),
    );
    const again = view.container.querySelector<HTMLInputElement>("input")!;
    assert.equal(again.id, before);
    for (const id of described) {
      assert.ok(view.container.querySelector(`#${id}`) !== null, `${id} 必须仍能解析到节点`);
    }
    await view.unmount();
  });

  it("infoTip 悬停显示、离开延迟隐藏", async () => {
    vi.useFakeTimers();
    const view = await mount(createElement(InfoTip, { label: "启用", detail: "完整说明" }));
    const wrap = view.container.querySelector<HTMLElement>(".dsu-help")!;
    const tip = view.container.querySelector<HTMLElement>(".dsu-tip")!;
    assert.equal(tip.hidden, true);
    await fire(wrap, new MouseEvent("mouseover", { bubbles: true }));
    assert.equal(tip.hidden, false);
    assert.equal(tip.textContent, "完整说明");
    await fire(wrap, new MouseEvent("mouseout", { bubbles: true, relatedTarget: document.body }));
    await act(async () => {
      vi.advanceTimersByTime(120);
    });
    assert.equal(tip.hidden, true);
    vi.useRealTimers();
    await view.unmount();
  });

  it("infoTip above 在顶部空间不足时翻到下方", async () => {
    const view = await mount(
      createElement(InfoTip, { label: "启用", detail: "完整说明", placement: "above" }),
    );
    const btn = view.container.querySelector<HTMLButtonElement>(".dsu-helpBtn")!;
    const tip = view.container.querySelector<HTMLElement>(".dsu-tip")!;
    Object.defineProperty(tip, "offsetWidth", { value: 280, configurable: true });
    Object.defineProperty(tip, "offsetHeight", { value: 100, configurable: true });
    Object.defineProperty(btn, "getBoundingClientRect", {
      configurable: true,
      value: () => ({ left: 100, right: 124, top: 10, bottom: 34, width: 24, height: 24 }),
    });
    await click(btn);
    assert.equal(tip.dataset["side"], "below");
    await view.unmount();
  });

  it("infoTip above 顶部空间足够时留在上方", async () => {
    const view = await mount(
      createElement(InfoTip, { label: "启用", detail: "完整说明", placement: "above" }),
    );
    const btn = view.container.querySelector<HTMLButtonElement>(".dsu-helpBtn")!;
    const tip = view.container.querySelector<HTMLElement>(".dsu-tip")!;
    Object.defineProperty(tip, "offsetWidth", { value: 280, configurable: true });
    Object.defineProperty(tip, "offsetHeight", { value: 100, configurable: true });
    Object.defineProperty(btn, "getBoundingClientRect", {
      configurable: true,
      value: () => ({ left: 100, right: 124, top: 500, bottom: 524, width: 24, height: 24 }),
    });
    await click(btn);
    assert.equal(tip.dataset["side"], "above");
    await view.unmount();
  });

  it("infoTip 侧开时右侧与左侧都放不下，翻到上方", async () => {
    await withViewport(320, 600, async () => {
      const view = await mount(createElement(InfoTip, { label: "启用", detail: "完整说明" }));
      const btn = view.container.querySelector<HTMLButtonElement>(".dsu-helpBtn")!;
      const tip = view.container.querySelector<HTMLElement>(".dsu-tip")!;
      Object.defineProperty(tip, "offsetWidth", { value: 280, configurable: true });
      Object.defineProperty(tip, "offsetHeight", { value: 100, configurable: true });
      Object.defineProperty(btn, "getBoundingClientRect", {
        configurable: true,
        value: () => ({ left: 20, right: 44, top: 300, bottom: 324, width: 24, height: 24 }),
      });
      await click(btn);
      assert.equal(tip.dataset["side"], "above");
      await view.unmount();
    });
  });

  it("infoTip 侧开时翻到上方仍放不下，落到下方", async () => {
    await withViewport(320, 600, async () => {
      const view = await mount(createElement(InfoTip, { label: "启用", detail: "完整说明" }));
      const btn = view.container.querySelector<HTMLButtonElement>(".dsu-helpBtn")!;
      const tip = view.container.querySelector<HTMLElement>(".dsu-tip")!;
      Object.defineProperty(tip, "offsetWidth", { value: 280, configurable: true });
      Object.defineProperty(tip, "offsetHeight", { value: 100, configurable: true });
      Object.defineProperty(btn, "getBoundingClientRect", {
        configurable: true,
        value: () => ({ left: 20, right: 44, top: 10, bottom: 34, width: 24, height: 24 }),
      });
      await click(btn);
      assert.equal(tip.dataset["side"], "below");
      await view.unmount();
    });
  });

  it("infoTip 侧开时底部夹紧到视口内", async () => {
    await withViewport(1300, 600, async () => {
      const view = await mount(createElement(InfoTip, { label: "启用", detail: "完整说明" }));
      const btn = view.container.querySelector<HTMLButtonElement>(".dsu-helpBtn")!;
      const tip = view.container.querySelector<HTMLElement>(".dsu-tip")!;
      Object.defineProperty(tip, "offsetWidth", { value: 280, configurable: true });
      Object.defineProperty(tip, "offsetHeight", { value: 100, configurable: true });
      Object.defineProperty(btn, "getBoundingClientRect", {
        configurable: true,
        value: () => ({ left: 100, right: 124, top: 550, bottom: 574, width: 24, height: 24 }),
      });
      await click(btn);
      assert.equal(tip.dataset["side"], "right");
      assert.ok(Number(tip.style.top.replace(/px$/u, "")) <= 600 - 100 - 8);
      await view.unmount();
    });
  });

  it("点击钉住后离开不隐藏，Esc 关闭", async () => {
    const view = await mount(createElement(InfoTip, { label: "启用", detail: "完整说明" }));
    const wrap = view.container.querySelector<HTMLElement>(".dsu-help")!;
    const btn = view.container.querySelector<HTMLButtonElement>(".dsu-helpBtn")!;
    const tip = view.container.querySelector<HTMLElement>(".dsu-tip")!;
    await click(btn);
    assert.equal(tip.hidden, false);
    await fire(wrap, new MouseEvent("mouseout", { bubbles: true, relatedTarget: document.body }));
    assert.equal(tip.hidden, false);
    await fire(document, new KeyboardEvent("keydown", { key: "Escape" }));
    assert.equal(tip.hidden, true);
    await view.unmount();
  });

  it("InfoTip 用 aria-expanded 与 aria-controls 表示展开态", async () => {
    const view = await mount(createElement(InfoTip, { label: "启用", detail: "完整说明" }));
    const wrap = view.container.querySelector<HTMLElement>(".dsu-help")!;
    const btn = view.container.querySelector<HTMLButtonElement>(".dsu-helpBtn")!;
    const tip = view.container.querySelector<HTMLElement>(".dsu-tip")!;
    assert.equal(btn.getAttribute("aria-expanded"), "false");
    assert.equal(btn.getAttribute("aria-controls"), tip.id);
    assert.equal(btn.getAttribute("aria-pressed"), null);
    // 关闭时不能挂描述源：IDREF 指向 hidden 节点，读屏既念不出来又会被当成断链。
    assert.equal(btn.getAttribute("aria-describedby"), null);
    await fire(wrap, new MouseEvent("mouseover", { bubbles: true }));
    assert.equal(btn.getAttribute("aria-expanded"), "true");
    await view.unmount();
  });

  it("InfoTip 展开时把浮层正文挂成 aria-describedby 的描述源", async () => {
    const view = await mount(createElement(InfoTip, { label: "启用", detail: "完整说明" }));
    const wrap = view.container.querySelector<HTMLElement>(".dsu-help")!;
    const btn = view.container.querySelector<HTMLButtonElement>(".dsu-helpBtn")!;
    const tip = view.container.querySelector<HTMLElement>(".dsu-tip")!;
    await fire(wrap, new MouseEvent("mouseover", { bubbles: true }));
    // aria-controls 只说「谁受我控制」，读屏不会因此朗读浮层；描述关系必须显式挂上。
    assert.equal(btn.getAttribute("aria-describedby"), tip.id);
    assert.equal(tip.getAttribute("role"), "tooltip");
    await fire(document, new KeyboardEvent("keydown", { key: "Escape" }));
    assert.equal(btn.getAttribute("aria-describedby"), null);
    await view.unmount();
  });

  it("InfoTip 与它生成的 id 在重渲染后保持不变", async () => {
    const view = await mount(createElement(InfoTip, { label: "启用", detail: "完整说明" }));
    const btn = view.container.querySelector<HTMLButtonElement>(".dsu-helpBtn")!;
    const tip = view.container.querySelector<HTMLElement>(".dsu-tip")!;
    const first = { tip: tip.id, controls: btn.getAttribute("aria-controls") };
    // 换一个 detail 逼出真实重渲染：若 id 在渲染体里现取，这里会换成下一个序号。
    await view.render(createElement(InfoTip, { label: "启用", detail: "改过的说明" }));
    const again = view.container.querySelector<HTMLElement>(".dsu-tip")!;
    const againBtn = view.container.querySelector<HTMLButtonElement>(".dsu-helpBtn")!;
    assert.equal(again.id, first.tip);
    assert.equal(againBtn.getAttribute("aria-controls"), first.controls);
    assert.equal(textOf(view.container, ".dsu-tip"), "改过的说明");
    await view.unmount();
  });

  it("InfoTip 的空白 detail 与 errorText 不算正文", async () => {
    const view = await mount(
      createElement(InfoTip, { label: "启用", detail: "   ", errorText: "" }),
    );
    const tip = view.container.querySelector<HTMLElement>(".dsu-tip")!;
    // 空白正文折成 undefined：正文格里不能躺 0 高的空 span，类名也不该升到错误档。
    // 外壳里的 .dsu-tipBody 是布局容器（padding/滚动都挂在它上面），空着是正常的。
    assert.equal(tip.querySelector(".dsu-tipBody")?.childElementCount, 0);
    assert.equal(tip.className, "dsu-tip");
    await view.unmount();
  });

  it("点击外部关闭钉住的说明浮层，点击浮层内部不关闭", async () => {
    const view = await mount(createElement(InfoTip, { label: "启用", detail: "完整说明" }));
    const btn = view.container.querySelector<HTMLButtonElement>(".dsu-helpBtn")!;
    const tip = view.container.querySelector<HTMLElement>(".dsu-tip")!;
    await click(btn);
    await fire(tip, new MouseEvent("pointerdown", { bubbles: true }));
    assert.equal(tip.hidden, false);
    await fire(document.body, new MouseEvent("pointerdown", { bubbles: true }));
    assert.equal(tip.hidden, true);
    await view.unmount();
  });

  it("聚焦显示、失焦延迟隐藏", async () => {
    vi.useFakeTimers();
    const view = await mount(createElement(InfoTip, { label: "启用", detail: "完整说明" }));
    const wrap = view.container.querySelector<HTMLElement>(".dsu-help")!;
    const tip = view.container.querySelector<HTMLElement>(".dsu-tip")!;
    await fire(wrap, new FocusEvent("focusin", { bubbles: true }));
    assert.equal(tip.hidden, false);
    await fire(wrap, new FocusEvent("focusout", { bubbles: true }));
    await act(async () => {
      vi.advanceTimersByTime(120);
    });
    assert.equal(tip.hidden, true);
    vi.useRealTimers();
    await view.unmount();
  });

  it("滚动关闭未钉住的浮层，resize 保持显示", async () => {
    const view = await mount(createElement(InfoTip, { label: "启用", detail: "完整说明" }));
    const wrap = view.container.querySelector<HTMLElement>(".dsu-help")!;
    const tip = view.container.querySelector<HTMLElement>(".dsu-tip")!;
    await fire(wrap, new MouseEvent("mouseover", { bubbles: true }));
    await fire(globalThis, new Event("resize"));
    assert.equal(tip.hidden, false);
    await fire(globalThis, new Event("scroll"));
    assert.equal(tip.hidden, true);
    await view.unmount();
  });

  it("卸载时清理未触发的隐藏定时器", async () => {
    vi.useFakeTimers();
    const view = await mount(createElement(InfoTip, { label: "启用", detail: "完整说明" }));
    const wrap = view.container.querySelector<HTMLElement>(".dsu-help")!;
    await fire(wrap, new MouseEvent("mouseover", { bubbles: true }));
    await fire(wrap, new MouseEvent("mouseout", { bubbles: true, relatedTarget: document.body }));
    await view.unmount();
    assert.equal(vi.getTimerCount(), 0);
    vi.useRealTimers();
  });
});

describe("输入字段", () => {
  it("toggleField 点击取反并透传 data-field", async () => {
    let next: boolean | null = null;
    const view = await mount(
      createElement(ToggleField, {
        label: "启用",
        field: "enabled",
        checked: true,
        onChange: (value: boolean) => {
          next = value;
        },
      }),
    );
    const sw = view.container.querySelector<HTMLButtonElement>(".dsu-switch")!;
    assert.equal(sw.getAttribute("aria-checked"), "true");
    assert.equal(sw.dataset["field"], "enabled");
    await click(sw);
    assert.equal(next, false);
    await view.unmount();
  });

  it("toggleField 禁用时不触发", async () => {
    let called = false;
    const view = await mount(
      createElement(ToggleField, {
        label: "启用",
        checked: false,
        disabled: true,
        onChange: () => {
          called = true;
        },
      }),
    );
    const sw = view.container.querySelector<HTMLButtonElement>(".dsu-switch")!;
    assert.equal(sw.disabled, true);
    await click(sw);
    assert.equal(called, false);
    await view.unmount();
  });

  it("listField 新行分隔、错误 ARIA 与禁用态", async () => {
    const seen: string[][] = [];
    const view = await mount(
      createElement(ListField, {
        label: "名单",
        hint: "每行一条",
        invalidText: "至少一条",
        field: "allow",
        separator: "newline",
        value: ["a", "b"],
        placeholder: "一行一条",
        disabled: true,
        onChange: (next: string[]) => {
          seen.push(next);
        },
      }),
    );
    const area = view.container.querySelector<HTMLTextAreaElement>("textarea")!;
    assert.equal(area.value, "a\nb");
    assert.equal(area.className.includes("dsu-textarea"), true);
    assert.equal(area.getAttribute("aria-invalid"), "true");
    assert.match(area.getAttribute("aria-errormessage") ?? "", /-err/u);
    assert.equal(area.disabled, true);
    assert.equal(seen.length, 0);
    await view.unmount();
  });

  it("toggleField 有错误时带 aria-invalid 与错误文案锚点", async () => {
    const view = await mount(
      createElement(ToggleField, {
        label: "启用",
        field: "enabled",
        checked: false,
        invalidText: "必须启用",
        onChange: noop,
      }),
    );
    const sw = view.container.querySelector<HTMLButtonElement>(".dsu-switch")!;
    assert.equal(sw.getAttribute("aria-invalid"), "true");
    assert.match(sw.getAttribute("aria-errormessage") ?? "", /-err/u);
    assert.match(sw.getAttribute("aria-describedby") ?? "", /-err/u);
    await view.unmount();
  });

  it("textField 多行等宽与错误 ARIA", async () => {
    const view = await mount(
      createElement(TextField, {
        label: "配置",
        field: "config",
        hint: "一段文本",
        invalidText: "格式不对",
        value: "{}",
        multiline: true,
        monospace: true,
        onChange: noop,
      }),
    );
    const area = view.container.querySelector<HTMLTextAreaElement>("textarea")!;
    assert.equal(area.className.includes("dsu-textarea"), true);
    assert.equal(area.className.includes("dsu-mono"), true);
    assert.equal(area.getAttribute("aria-invalid"), "true");
    assert.match(area.getAttribute("aria-errormessage") ?? "", /-err/u);
    assert.match(area.getAttribute("aria-describedby") ?? "", /-hint/u);
    await view.unmount();
  });

  it("numberField 合法值写回、越界显示错误、清空回 undefined", async () => {
    const seen: (number | undefined)[] = [];
    const view = await mount(
      createElement(NumberField, {
        label: "预算",
        field: "budget",
        value: 10,
        min: 1,
        max: 20,
        step: 1,
        unit: "秒",
        invalidHint: "越界",
        onChange: (value: number | undefined): void => {
          seen.push(value);
        },
      }),
    );
    const input = view.container.querySelector<HTMLInputElement>("input")!;
    assert.equal(input.type, "text");
    assert.equal(input.inputMode, "numeric");
    assert.equal(input.getAttribute("min"), null);
    assert.equal(input.getAttribute("max"), null);
    assert.equal(input.getAttribute("step"), null);
    assert.equal(textOf(view.container, ".dsu-unit"), "秒");
    await typeInto(input, "12");
    assert.deepEqual(seen, [12]);
    await typeInto(input, "99");
    assert.equal(input.getAttribute("aria-invalid"), null);
    assert.equal(view.container.querySelector(".dsu-errBadge"), null);
    await fire(input, new FocusEvent("focusout", { bubbles: true }));
    assert.equal(input.getAttribute("aria-invalid"), "true");
    assert.equal(textOf(view.container, ".dsu-errBadge"), "越界");
    await typeInto(input, "");
    assert.deepEqual(seen, [12, undefined]);
    assert.equal(input.getAttribute("aria-invalid"), null);
    assert.equal(view.container.querySelector(".dsu-errBadge"), null);
    await view.unmount();
  });

  it("numberField 外部值与禁用态同步", async () => {
    const view = await mount(
      createElement(NumberField, {
        label: "预算",
        value: 10,
        invalidHint: "越界",
        onChange: noop,
      }),
    );
    const input = view.container.querySelector<HTMLInputElement>("input")!;
    await view.render(
      createElement(NumberField, {
        label: "预算",
        value: 30,
        disabled: true,
        invalidHint: "越界",
        onChange: noop,
      }),
    );
    assert.equal(input.value, "30");
    assert.equal(input.disabled, true);
    await view.unmount();
  });

  it("numberField 聚焦中不采纳外部值，失焦后跟随父值（与 textField 同一契约）", async () => {
    const view = await mount(
      createElement(NumberField, {
        label: "预算",
        field: "budget",
        value: 10,
        min: 1,
        max: 20,
        invalidHint: "越界",
        onChange: noop,
      }),
    );
    const input = view.container.querySelector<HTMLInputElement>("input")!;
    // 聚焦后输入一个越界草稿：越界不发射 onChange，父值与草稿就此脱节。
    await fire(input, new FocusEvent("focusin", { bubbles: true }));
    await typeInto(input, "99");
    assert.equal(input.value, "99");
    // 外部刷新父值：聚焦中草稿保留，不被远端值覆盖。
    await view.render(
      createElement(NumberField, {
        label: "预算",
        field: "budget",
        value: 30,
        min: 1,
        max: 20,
        invalidHint: "越界",
        onChange: noop,
      }),
    );
    assert.equal(input.value, "99");
    // 失焦后草稿跟随父值（与未聚焦字段的受控语义一致）。
    await fire(input, new FocusEvent("focusout", { bubbles: true }));
    assert.equal(input.value, "30");
    await view.unmount();
  });

  it("textField 聚焦期间不被外部值覆盖", async () => {
    const seen: string[] = [];
    const view = await mount(
      createElement(TextField, {
        label: "地址",
        value: "a",
        onChange: (value: string): void => {
          seen.push(value);
        },
      }),
    );
    const input = view.container.querySelector<HTMLInputElement>("input")!;
    await fire(input, new FocusEvent("focusin", { bubbles: true }));
    await typeInto(input, "b");
    assert.deepEqual(seen, ["b"]);
    await view.render(
      createElement(TextField, {
        label: "地址",
        value: "c",
        onChange: (value: string): void => {
          seen.push(value);
        },
      }),
    );
    assert.equal(input.value, "b");
    await fire(input, new FocusEvent("focusout", { bubbles: true }));
    await view.render(
      createElement(TextField, {
        label: "地址",
        value: "d",
        onChange: (value: string): void => {
          seen.push(value);
        },
      }),
    );
    assert.equal(input.value, "d");
    await view.unmount();
  });

  it("textField 多行与等宽", async () => {
    const view = await mount(
      createElement(TextField, {
        label: "正文",
        value: "x",
        multiline: true,
        monospace: true,
        onChange: noop,
      }),
    );
    const area = view.container.querySelector<HTMLTextAreaElement>("textarea")!;
    assert.ok(area.classList.contains("dsu-textarea"));
    assert.ok(area.classList.contains("dsu-mono"));
    await view.unmount();
  });

  it("listField 逗号分隔", async () => {
    const seen: string[][] = [];
    const view = await mount(
      createElement(ListField, {
        label: "名单",
        value: [],
        separator: "comma",
        onChange: (value: string[]): void => {
          seen.push(value);
        },
      }),
    );
    const input = view.container.querySelector<HTMLInputElement>("input")!;
    await typeInto(input, "a, b ,c");
    assert.deepEqual(seen.at(-1), ["a", "b", "c"]);
    await view.unmount();
  });

  it("listField 换行分隔", async () => {
    const seen: string[][] = [];
    const view = await mount(
      createElement(ListField, {
        label: "正则",
        value: ["a"],
        separator: "newline",
        onChange: (value: string[]): void => {
          seen.push(value);
        },
      }),
    );
    const area = view.container.querySelector<HTMLTextAreaElement>("textarea")!;
    assert.equal(area.value, "a");
    await typeInto(area, "a\nb\n");
    assert.deepEqual(seen.at(-1), ["a", "b"]);
    await view.unmount();
  });
});

/** 凭据字段的受控壳：值、遮蔽与撤销 token 都由宿主侧状态驱动。 */
function SecretHarness(): ReactElement {
  const [value, setValue] = useState("secret");
  const [token, setToken] = useState(0);
  return createElement(
    "div",
    null,
    createElement(SecretField, {
      label: "API Key",
      field: "apiKey",
      hint: "说明",
      detail: "详情",
      invalidText: "必填",
      value,
      placeholder: "sk-…",
      revealToken: token,
      onChange: (next: string) => {
        setValue(next);
      },
    }),
    createElement(
      "button",
      {
        type: "button",
        id: "bump",
        onClick: () => {
          setToken((previous) => previous + 1);
        },
      },
      "撤销",
    ),
  );
}

describe("v3 节级开关、成组布尔与凭据字段", () => {
  it("sectionToggle 带可见标签与 aria-label，点击取反；禁用时不触发", async () => {
    const seen: boolean[] = [];
    const view = await mount(
      createElement(SectionToggle, {
        field: "enabled",
        label: "启用",
        checked: true,
        onChange: (next: boolean) => {
          seen.push(next);
        },
      }),
    );
    const label = view.container.querySelector(".dsu-sectionToggleLabel");
    assert.equal(label?.textContent, "启用");
    const sw = view.container.querySelector<HTMLButtonElement>(".dsu-switch")!;
    assert.equal(sw.getAttribute("aria-label"), "启用");
    assert.equal(sw.getAttribute("aria-checked"), "true");
    assert.equal(sw.dataset["field"], "enabled");
    await click(sw);
    assert.deepEqual(seen, [false]);
    await view.unmount();

    let called = false;
    const disabled = await mount(
      createElement(SectionToggle, {
        field: "enabled",
        label: "启用",
        checked: false,
        disabled: true,
        onChange: () => {
          called = true;
        },
      }),
    );
    const off = disabled.container.querySelector<HTMLButtonElement>(".dsu-switch")!;
    assert.equal(off.disabled, true);
    await click(off);
    assert.equal(called, false);
    await disabled.unmount();
  });

  it("toggleGrid/toggleCell 保留说明与错误 ARIA，点击取反", async () => {
    const seen: boolean[] = [];
    const view = await mount(
      createElement(
        ToggleGrid,
        null,
        createElement(ToggleCell, {
          label: "抓取",
          hint: "静态抓取",
          detail: "详情",
          field: "fetch",
          checked: true,
          invalidText: "坏了",
          onChange: (next: boolean) => {
            seen.push(next);
          },
        }),
        createElement(ToggleCell, {
          label: "定位",
          checked: false,
          disabled: true,
          onChange: () => {
            seen.push(true);
          },
        }),
      ),
    );
    const cells = view.container.querySelectorAll(".dsu-toggleCell");
    assert.equal(cells.length, 2);
    const sw = cells[0]!.querySelector<HTMLButtonElement>(".dsu-switch")!;
    assert.equal(cells[0]!.querySelector("label")?.textContent, "抓取");
    assert.match(sw.getAttribute("aria-describedby") ?? "", /-hint/u);
    assert.match(sw.getAttribute("aria-describedby") ?? "", /-err/u);
    assert.equal(sw.getAttribute("aria-invalid"), "true");
    assert.equal(sw.dataset["field"], "fetch");
    await click(sw);
    assert.deepEqual(seen, [false]);
    const off = cells[1]!.querySelector<HTMLButtonElement>(".dsu-switch")!;
    assert.equal(off.disabled, true);
    await click(off);
    assert.deepEqual(seen, [false]);
    await view.unmount();
  });

  it("secretField 默认遮蔽、眼睛按钮两态切换、撤销回到遮蔽", async () => {
    const view = await mount(createElement(SecretHarness));
    const input = view.container.querySelector<HTMLInputElement>(".dsu-secretInput")!;
    const eye = view.container.querySelector<HTMLButtonElement>(".dsu-secretEye")!;
    assert.equal(input.type, "password");
    assert.equal(input.value, "secret");
    assert.equal(input.placeholder, "sk-…");
    assert.equal(input.getAttribute("aria-invalid"), "true");
    assert.match(input.getAttribute("aria-errormessage") ?? "", /-err/u);
    assert.equal(eye.getAttribute("aria-label"), "API Key，显示");
    assert.equal(eye.getAttribute("aria-pressed"), "false");
    assert.equal(eye.textContent, "");
    await click(eye);
    assert.equal(input.type, "text");
    assert.equal(eye.getAttribute("aria-label"), "API Key，隐藏");
    assert.equal(eye.getAttribute("aria-pressed"), "true");
    await typeInto(input, "next");
    assert.equal(input.value, "next");
    input.focus();
    await typeInto(input, "while-focused");
    input.blur();
    assert.equal(input.value, "while-focused");
    const bump = view.container.querySelector<HTMLButtonElement>("#bump")!;
    await click(bump);
    assert.equal(input.type, "password");
    assert.equal(eye.getAttribute("aria-pressed"), "false");
    await view.unmount();

    const bare = await mount(
      createElement(SecretField, {
        label: "API Key",
        value: "",
        disabled: true,
        onChange: noop,
      }),
    );
    const bareInput = bare.container.querySelector<HTMLInputElement>(".dsu-secretInput")!;
    const bareEye = bare.container.querySelector<HTMLButtonElement>(".dsu-secretEye")!;
    assert.equal(bareInput.getAttribute("aria-describedby"), null);
    assert.equal(bareInput.getAttribute("aria-invalid"), null);
    assert.equal(bareInput.disabled, true);
    assert.equal(bareEye.disabled, true);
    assert.equal(bareEye.textContent, "");
    await bare.unmount();
  });
});

describe("selectField", () => {
  const options = [
    { value: "a", label: "甲" },
    { value: "b", label: "乙" },
    { value: "c", label: "丙", disabled: true },
  ];

  it("bare 变体不包 Field，触发器自带 aria-label 与 invalid 语义", async () => {
    const view = await mount(
      createElement(SelectField, {
        label: "形态",
        field: "kind",
        value: "a",
        options,
        bare: true,
        invalidText: "选一个",
        onChange: (): void => {
          /* 本用例只断言 DOM 形状 */
        },
      }),
    );
    const wrap = view.container.querySelector<HTMLElement>(".dsu-selectWrap")!;
    const trigger = view.container.querySelector<HTMLButtonElement>(".dsu-select")!;
    assert.equal(wrap.classList.contains("dsu-selectBare"), true);
    assert.equal(trigger.getAttribute("aria-label"), "形态");
    assert.equal(trigger.getAttribute("aria-invalid"), "true");
    // bare 不渲染 Field，`${controlId}-err` 这个元素根本不存在：给一个指向不存在的 id 只是无效
    // IDREF（读屏静默丢弃），所以裸触发器只声明 aria-invalid，不给 errormessage / describedby。
    assert.equal(trigger.getAttribute("aria-errormessage"), null);
    assert.equal(trigger.getAttribute("aria-describedby"), null);
    assert.equal(view.container.querySelector(".dsu-field"), null);
    await view.unmount();
  });

  it("非 bare 变体：invalidText 与 hint 存在时才挂 errormessage / describedby", async () => {
    // 这两条引用必须与 Field 真画出来的节点同源：Field 把空串与纯空白当成没给、不画 srOnly
    // 节点，于是「给了但为空白」的 invalidText 会留下一个指向空处的 IDREF。
    const view = await mount(
      createElement(SelectField, {
        label: "形态",
        field: "kind",
        value: "a",
        options,
        hint: "选一个形态",
        invalidText: "必填",
        onChange: noop,
      }),
    );
    const trigger = view.container.querySelector<HTMLButtonElement>(".dsu-select")!;
    const described = (trigger.getAttribute("aria-describedby") ?? "").split(" ");
    assert.ok(
      described.some((part) => part.endsWith("-hint")),
      "说明节点要进 describedby",
    );
    assert.ok(
      described.some((part) => part.endsWith("-err")),
      "错误节点也要进 describedby",
    );
    assert.match(trigger.getAttribute("aria-errormessage") ?? "", /-err/u);
    await view.unmount();

    const blank = await mount(
      createElement(SelectField, {
        label: "形态",
        field: "kind",
        value: "a",
        options,
        invalidText: "   ",
        onChange: noop,
      }),
    );
    const bareTrigger = blank.container.querySelector<HTMLButtonElement>(".dsu-select")!;
    assert.equal(
      bareTrigger.getAttribute("aria-errormessage"),
      null,
      "空白错误文案不画节点，也就不引用",
    );
    assert.equal(bareTrigger.getAttribute("aria-describedby"), null);
    await blank.unmount();
  });

  it("候选项标签为空时补 aria-label=值，不给读屏留一颗没有名字的选项", async () => {
    // 空 label 的 `role="option"` 在 axe 里是 button-name critical（内容只有一个空 span）。
    // 九仓标签来自宿主 locale（缺键回 key 本身），当前触发不到；这里是防上游给空串的防线。
    const view = await mount(
      createElement(SelectField, {
        label: "形态",
        field: "kind",
        value: "a",
        options: [
          { value: "a", label: "" },
          { value: "b", label: "乙" },
        ],
        onChange: noop,
      }),
    );
    await click(view.container.querySelector<HTMLButtonElement>(".dsu-select")!);
    const blank = view.container.querySelector<HTMLElement>('[role="option"][data-value="a"]')!;
    assert.equal(blank.getAttribute("aria-label"), "a", "空标签的选项要拿值兜底");
    const named = view.container.querySelector<HTMLElement>('[role="option"][data-value="b"]')!;
    assert.equal(named.getAttribute("aria-label"), null, "有文案的选项不写多余的名字");
    await view.unmount();
  });

  it("打开、键盘移动、回车选中", async () => {
    const seen: string[] = [];
    const view = await mount(
      createElement(SelectField, {
        label: "形态",
        field: "kind",
        value: "a",
        options,
        onChange: (value: string): void => {
          seen.push(value);
        },
      }),
    );
    const trigger = view.container.querySelector<HTMLButtonElement>(".dsu-select")!;
    await click(trigger);
    assert.equal(trigger.getAttribute("aria-expanded"), "true");
    const menu = view.container.querySelector<HTMLElement>(".dsu-menu")!;
    assert.equal(menu.hidden, false);
    await fire(trigger, new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    await fire(trigger, new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    assert.deepEqual(seen, ["b"]);
    assert.equal(trigger.getAttribute("aria-expanded"), "false");
    await view.unmount();
  });

  it("触发器与浮层带 CSS anchor 定位样式（抗缩放/平移）", async () => {
    const view = await mount(
      createElement(SelectField, {
        label: "形态",
        field: "kind",
        value: "a",
        options,
        onChange: (): void => {
          /* 本用例只断言 anchor 样式 */
        },
      }),
    );
    const trigger = view.container.querySelector<HTMLButtonElement>(".dsu-select")!;
    const menu = view.container.querySelector<HTMLElement>(".dsu-menu")!;
    const triggerStyle = trigger.getAttribute("style") ?? "";
    const menuStyle = menu.getAttribute("style") ?? "";
    assert.match(triggerStyle, /anchor-name:\s*--dsu-/u);
    assert.match(menuStyle, /position-anchor:\s*--dsu-/u);
    assert.match(menuStyle, /position-try-fallbacks:/u);
    await view.unmount();
  });

  // 下面四条钉 cssAnchorSupported 的平台分支：happy-dom 标记存在时该函数恒走
  // false（现有用例已覆盖），真实浏览器的「标记缺席 + CSS anchor 可用」只能在
  // 临时摘掉标记、替换全局 CSS 之后才到得了。
  /** 在「无 happyDOM 标记」的平台上挂一次 SelectField 并打开浮层。 */
  async function mountWithoutHappyDom(css: unknown): Promise<{
    menu: HTMLElement;
    unmount: () => Promise<void>;
  }> {
    return withoutHappyDom(async () => {
      vi.stubGlobal("CSS", css);
      const view = await mount(
        createElement(SelectField, {
          label: "形态",
          field: "kind",
          value: "a",
          options,
          onChange: (): void => {
            /* 本用例只断言定位分支 */
          },
        }),
      );
      const trigger = view.container.querySelector<HTMLButtonElement>(".dsu-select")!;
      const menu = view.container.querySelector<HTMLElement>(".dsu-menu")!;
      await click(trigger);
      return { menu, unmount: view.unmount };
    });
  }

  it("环境没有 CSS 对象时回退 JS 矩形定位", async () => {
    const { menu, unmount } = await mountWithoutHappyDom(undefined);
    assert.match(menu.style.left, /px$/u);
    assert.match(menu.style.top, /px$/u);
    assert.equal(menu.style.marginTop, "0px");
    await unmount();
  });

  it("css.supports 缺席时回退 JS 矩形定位", async () => {
    const { menu, unmount } = await mountWithoutHappyDom({});
    assert.match(menu.style.left, /px$/u);
    assert.equal(menu.style.marginTop, "0px");
    await unmount();
  });

  it("css.supports 对 anchor 返回 false 时回退 JS 矩形定位", async () => {
    const { menu, unmount } = await mountWithoutHappyDom({ supports: () => false });
    assert.match(menu.style.top, /px$/u);
    assert.equal(menu.style.marginTop, "0px");
    await unmount();
  });

  // 只认识 position-area、还不认 position-try-fallbacks 的半档引擎：翻不动时浮层会被顶出
  // 视口边缘。组件实际依赖四条声明（anchor-name / position-anchor / position-try-fallbacks），
  // 探测必须覆盖它们，缺一条就走 JS 回退。
  it("任一 anchor 声明不被支持时回退 JS 矩形定位", async () => {
    const partial = {
      supports: (condition: string): boolean => condition.startsWith("position-area"),
    };
    const { menu, unmount } = await mountWithoutHappyDom(partial);
    assert.match(menu.style.left, /px$/u);
    assert.match(menu.style.top, /px$/u);
    assert.equal(menu.style.marginTop, "0px");
    await unmount();
  });

  // 宿主 WebView 或被替换的 CSS.supports 可能抛异常；能力探测失败只能回退，不能让
  // 打开浮层的流程炸在这里。
  it("css.supports 抛异常时回退 JS 矩形定位", async () => {
    const { menu, unmount } = await mountWithoutHappyDom({
      supports: (): boolean => {
        throw new Error("supports exploded");
      },
    });
    assert.match(menu.style.left, /px$/u);
    assert.match(menu.style.top, /px$/u);
    await unmount();
  });

  // 引擎「支持」与「真的照做」是两件事：0.2.5–0.2.6 的 span-inline-start 被浏览器毫无
  // 意见地执行，然后把浮层钉在视口左边缘，而 cssAnchorSupported() 一路返回 true，没有
  // 任何一层报错。下面把浮层矩形的形态逐种钉一次，判据都在 anchorPlacementOff 里。
  describe("锚定兑现自检", () => {
    const trigger = new DOMRect(810, 120, 360, 34);

    it("左右边缘对齐、块向间距在允许范围内时算贴住", () => {
      assert.equal(anchorPlacementOff(trigger, new DOMRect(810, 160, 360, 100)), false);
    });

    it("flip-inline 改成右边缘对齐时仍算贴住", () => {
      assert.equal(anchorPlacementOff(trigger, new DOMRect(880, 160, 290, 100)), false);
    });

    it("flip-block 翻到触发器上方时仍算贴住", () => {
      assert.equal(anchorPlacementOff(trigger, new DOMRect(810, 20, 360, 100)), false);
    });

    it("两条轴都对不上时判为没贴住", () => {
      assert.equal(anchorPlacementOff(trigger, new DOMRect(0, 300, 360, 100)), true);
      assert.equal(anchorPlacementOff(trigger, new DOMRect(0, 160, 360, 100)), true);
    });

    it("容差内的亚像素偏差不算没贴住", () => {
      const jitter = ANCHOR_PLACEMENT_TOLERANCE;
      assert.equal(
        anchorPlacementOff(trigger, new DOMRect(810 + jitter, 160 - jitter, 360, 100)),
        false,
      );
      assert.equal(anchorPlacementOff(trigger, new DOMRect(810 + jitter + 1, 160, 360, 100)), true);
    });

    // 行内恰好对齐、块向隔了很远：只判「不重叠」会把这种形态当成贴住，而它恰恰是
    // position-area 没生效、元素落回静态位置时最可能出现的形状。
    it("块向间隙超过上限时判为没贴住", () => {
      const boundary = ANCHOR_BLOCK_GAP + ANCHOR_PLACEMENT_TOLERANCE;
      // 下方：触发器下缘 154，浮层顶边 154 + boundary + 1 就超了。
      assert.equal(anchorPlacementOff(trigger, new DOMRect(810, 1000, 360, 100)), true);
      assert.equal(
        anchorPlacementOff(trigger, new DOMRect(810, 120 + 34 + boundary + 1, 360, 100)),
        true,
      );
      // 上方：浮层下缘离触发器上缘 120 也有同样的上限。
      assert.equal(
        anchorPlacementOff(trigger, new DOMRect(810, 120 - boundary - 1 - 100, 360, 100)),
        true,
      );
    });

    it("间隙正好落在 maxBlockGap + tolerance 边界上仍算贴住", () => {
      const boundary = ANCHOR_BLOCK_GAP + ANCHOR_PLACEMENT_TOLERANCE;
      assert.equal(
        anchorPlacementOff(trigger, new DOMRect(810, 120 + 34 + boundary, 360, 100)),
        false,
      );
      assert.equal(
        anchorPlacementOff(trigger, new DOMRect(810, 120 - boundary - 100, 360, 100)),
        false,
      );
    });

    // 零矩形（还没布局、display:none、hidden 尚未落位）四边全部「重合」，是最容易被
    // 误判成贴住的形态。判不了就回退，宁多回退一次也不要让浮层钉错位置。
    it("任一侧是零矩形时判为没贴住", () => {
      const zero = new DOMRect(0, 0, 0, 0);
      assert.equal(anchorPlacementOff(zero, zero), true);
      assert.equal(anchorPlacementOff(trigger, zero), true);
      assert.equal(anchorPlacementOff(zero, new DOMRect(810, 160, 360, 100)), true);
    });

    it("只有一条边退化（零宽或零高）时也判为没贴住", () => {
      assert.equal(anchorPlacementOff(trigger, new DOMRect(810, 160, 0, 100)), true);
      assert.equal(anchorPlacementOff(trigger, new DOMRect(810, 160, 360, 0)), true);
    });

    it("矩形含 NaN 或 Infinity 时判为没贴住", () => {
      const nan = new DOMRect(Number.NaN, Number.NaN, Number.NaN, Number.NaN);
      const infinite = new DOMRect(
        Number.POSITIVE_INFINITY,
        Number.POSITIVE_INFINITY,
        Number.POSITIVE_INFINITY,
        Number.POSITIVE_INFINITY,
      );
      assert.equal(anchorPlacementOff(trigger, nan), true);
      assert.equal(anchorPlacementOff(infinite, trigger), true);
    });

    it("门槛参数非法时判为没贴住", () => {
      const below = new DOMRect(810, 160, 360, 100);
      assert.equal(anchorPlacementOff(trigger, below, { tolerance: Number.NaN }), true);
      assert.equal(anchorPlacementOff(trigger, below, { maxBlockGap: -1 }), true);
      assert.equal(
        anchorPlacementOff(trigger, below, { maxBlockGap: Number.POSITIVE_INFINITY }),
        true,
      );
    });

    it("门槛参数可覆盖默认值", () => {
      const farBelow = new DOMRect(810, 400, 360, 100);
      assert.equal(anchorPlacementOff(trigger, farBelow), true);
      assert.equal(anchorPlacementOff(trigger, farBelow, { maxBlockGap: 300 }), false);
      assert.equal(
        anchorPlacementOff(trigger, new DOMRect(810 + 4, 160, 360, 100), { tolerance: 4 }),
        false,
      );
    });
  });

  /** 在「无 happyDOM 标记」的平台上挂 SelectField，并给触发器与浮层各桩一个矩形。 */
  async function mountWithRects(
    triggerRect: DOMRect,
    floatingRect: DOMRect,
  ): Promise<{ menu: HTMLElement; unmount: () => Promise<void> }> {
    return withoutHappyDom(async () => {
      vi.stubGlobal("CSS", { supports: () => true });
      const view = await mount(
        createElement(SelectField, {
          label: "形态",
          field: "kind",
          value: "a",
          options,
          onChange: (): void => {
            /* 本用例只断言定位分支 */
          },
        }),
      );
      const trigger = view.container.querySelector<HTMLButtonElement>(".dsu-select")!;
      const menu = view.container.querySelector<HTMLElement>(".dsu-menu")!;
      trigger.getBoundingClientRect = () => triggerRect;
      menu.getBoundingClientRect = () => floatingRect;
      await click(trigger);
      return { menu, unmount: view.unmount };
    });
  }

  it("锚定真的把浮层贴在触发器上时不写 JS 矩形坐标", async () => {
    const { menu, unmount } = await mountWithRects(
      new DOMRect(810, 120, 360, 34),
      new DOMRect(810, 160, 360, 100),
    );
    assert.equal(menu.style.left, "");
    assert.equal(menu.style.top, "");
    assert.equal(menu.style.marginTop, "");
    assert.notEqual(menu.style.positionArea, "none");
    await unmount();
  });

  it("锚定把浮层钉到视口左侧时改用 JS 矩形定位并关掉 position-area", async () => {
    const { menu, unmount } = await mountWithRects(
      new DOMRect(810, 120, 360, 34),
      new DOMRect(0, 160, 360, 100),
    );
    assert.match(menu.style.left, /px$/u);
    assert.match(menu.style.top, /px$/u);
    assert.equal(menu.style.marginTop, "0px");
    // 这一步是承重的：position-area 在场时 left/top 只覆盖行内那一半，块向仍由锚定决定。
    assert.equal(menu.style.positionArea, "none");
    await unmount();
  });

  // 引擎支持不等于布局已经发生：刚挂上的浮层可能还是零矩形（尚未布局 / display:none）。
  // 拿零矩形与触发器比，四边都不「重合」以外的形态全靠这一步挡掉，旧判据会当成贴住
  // 而放弃回退——浮层于是停在静态位置（视口左上）。
  it("支持 CSS anchor 但浮层还是零矩形时回退 JS 矩形定位", async () => {
    const { menu, unmount } = await mountWithRects(
      new DOMRect(810, 120, 360, 34),
      new DOMRect(0, 0, 0, 0),
    );
    assert.match(menu.style.left, /px$/u);
    assert.match(menu.style.top, /px$/u);
    assert.equal(menu.style.marginTop, "0px");
    await unmount();
  });

  // 行内对齐但块向离得很远：position-area 没生效、元素落回静态位置时的典型形状。
  it("锚定把浮层留在了远处时改用 JS 矩形定位", async () => {
    const { menu, unmount } = await mountWithRects(
      new DOMRect(810, 120, 360, 34),
      new DOMRect(810, 600, 360, 100),
    );
    assert.match(menu.style.left, /px$/u);
    assert.match(menu.style.top, /px$/u);
    assert.equal(menu.style.positionArea, "none");
    await unmount();
  });

  it("曾经回退过的浮层不会再尝试锚定", async () => {
    const { menu, unmount } = await mountWithRects(
      new DOMRect(810, 120, 360, 34),
      new DOMRect(0, 160, 360, 100),
    );
    // 把浮层矩形改回贴住触发器：若 place() 会重新试锚定，position-area 就会被恢复成空，
    // 而这条回退是单向的——来回试会让浮层在缩放时闪回左侧。
    menu.getBoundingClientRect = () => new DOMRect(810, 160, 360, 100);
    await fire(globalThis, new Event("resize"));
    assert.equal(menu.style.positionArea, "none");
    assert.match(menu.style.left, /px$/u);
    await unmount();
  });

  it("选中项显示勾，禁用项不可选", async () => {
    const view = await mount(
      createElement(SelectField, {
        label: "形态",
        value: "a",
        options,
        onChange: noop,
      }),
    );
    const trigger = view.container.querySelector<HTMLButtonElement>(".dsu-select")!;
    await click(trigger);
    const opts = [...view.container.querySelectorAll(".dsu-option")] as HTMLButtonElement[];
    assert.equal(opts[0]?.getAttribute("aria-selected"), "true");
    assert.equal(opts[1]?.getAttribute("aria-selected"), "false");
    assert.equal(opts[2]?.disabled, true);
    await view.unmount();
  });

  it("点外部关闭，Esc 关闭", async () => {
    const view = await mount(
      createElement(SelectField, {
        label: "形态",
        value: "a",
        options,
        onChange: noop,
      }),
    );
    const trigger = view.container.querySelector<HTMLButtonElement>(".dsu-select")!;
    await click(trigger);
    await fire(document.body, new MouseEvent("pointerdown", { bubbles: true }));
    assert.equal(trigger.getAttribute("aria-expanded"), "false");
    await click(trigger);
    // 设置卡常嵌在对话框里：Escape 不消费掉，外层 modal 会同时收到并一起关闭。
    let reachedDocument = false;
    const onDocumentKey = (): void => {
      reachedDocument = true;
    };
    document.addEventListener("keydown", onDocumentKey);
    try {
      await fire(trigger, new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      assert.equal(reachedDocument, false);
      assert.equal(trigger.getAttribute("aria-expanded"), "false");
      // 菜单已经收起时不能再拦这一下：靠冒泡收外层的对话框要能收到第二次 Escape。
      // 旧实现无条件 stopPropagation，症状是「第一次收起下拉、第二次关不掉弹窗」。
      await fire(trigger, new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      assert.equal(reachedDocument, true);
    } finally {
      document.removeEventListener("keydown", onDocumentKey);
    }
    await view.unmount();
  });

  it("展开期间候选重排：回车提交的仍是用户看见的那一项", async () => {
    const seen: string[] = [];
    const render = (list: readonly { value: string; label: string }[]): ReactElement =>
      createElement(SelectField, {
        label: "形态",
        value: "a",
        options: list,
        onChange: (value: string): void => {
          seen.push(value);
        },
      });
    const view = await mount(
      render([
        { value: "a", label: "甲" },
        { value: "b", label: "乙" },
        { value: "c", label: "丙" },
      ]),
    );
    const trigger = view.container.querySelector<HTMLButtonElement>(".dsu-select")!;
    await click(trigger);
    await fire(trigger, new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    // 活动项此时是「乙」。把列表重排成 [甲, 丙, 乙]：下标 1 仍然合法且可用，
    // 但那个位置换成了「丙」——按下标保存活动项的旧实现会把「丙」提交出去。
    await view.render(
      render([
        { value: "a", label: "甲" },
        { value: "c", label: "丙" },
        { value: "b", label: "乙" },
      ]),
    );
    const active = view.container.querySelector<HTMLElement>('[data-active="true"]')!;
    assert.equal(active.dataset["value"], "b");
    await fire(trigger, new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    assert.deepEqual(seen, ["b"]);
    await view.unmount();
  });

  it("空白 invalidText 不算无效态：边框不标红、也不引用不存在的错误节点", async () => {
    const view = await mount(
      createElement(SelectField, {
        label: "形态",
        field: "kind",
        value: "a",
        options,
        invalidText: "   ",
        onChange: noop,
      }),
    );
    const trigger = view.container.querySelector<HTMLButtonElement>(".dsu-select")!;
    assert.equal(trigger.getAttribute("aria-invalid"), null);
    assert.equal(trigger.getAttribute("aria-errormessage"), null);
    await view.unmount();
  });

  it("视口装不下时按可用高度截断菜单，交给内部滚动", async () => {
    const view = await mount(
      createElement(SelectField, {
        label: "形态",
        value: "a",
        options,
        onChange: noop,
      }),
    );
    const trigger = view.container.querySelector<HTMLButtonElement>(".dsu-select")!;
    trigger.getBoundingClientRect = () => new DOMRect(100, 700, 200, 32);
    const menu = view.container.querySelector<HTMLElement>(".dsu-menu")!;
    // 菜单本身 400px 高，而触发器下缘离视口底只剩 100 出头：钳 top 无法让底部可达，
    // 只能把可用高度写进 max-height，超出的部分由 overflow:auto 自己滚。
    const viewport = globalThis.innerHeight;
    Object.defineProperty(menu, "offsetHeight", { configurable: true, get: () => viewport * 2 });
    await click(trigger);
    assert.notEqual(menu.style.maxHeight, "");
    assert.match(menu.style.maxHeight, /^\d+px$/u);
    assert.equal(Number(menu.style.maxHeight.slice(0, -2)) < viewport, true);
    await view.unmount();
  });

  it("收起时不摊开候选节点，但 listbox 外壳仍在（aria-controls 不能悬空）", async () => {
    const view = await mount(
      createElement(SelectField, {
        label: "形态",
        value: "a",
        options,
        onChange: noop,
      }),
    );
    const list = view.container.querySelector<HTMLElement>(".dsu-menu")!;
    assert.equal(list.hidden, true);
    assert.equal(view.container.querySelectorAll(".dsu-option").length, 0);
    const trigger = view.container.querySelector<HTMLButtonElement>(".dsu-select")!;
    assert.equal(trigger.getAttribute("aria-controls"), list.id);
    await click(trigger);
    assert.equal(view.container.querySelectorAll(".dsu-option").length, 3);
    await view.unmount();
  });

  it("空选项时触发器不可展开", async () => {
    const view = await mount(
      createElement(SelectField, {
        label: "形态",
        value: "",
        options: [],
        onChange: noop,
      }),
    );
    const trigger = view.container.querySelector<HTMLButtonElement>(".dsu-select")!;
    assert.equal(trigger.disabled, true);
    await click(trigger);
    assert.equal(trigger.getAttribute("aria-expanded"), "false");
    await view.unmount();
  });

  it("分组选项渲染组标题，键盘跳过禁用项", async () => {
    const view = await mount(
      createElement(SelectField, {
        label: "模型",
        value: "a",
        options: [
          { value: "a", label: "甲", group: "本地" },
          { value: "b", label: "乙", group: "本地", disabled: true },
          { value: "c", label: "丙", group: "远端" },
        ],
        onChange: noop,
      }),
    );
    const trigger = view.container.querySelector<HTMLButtonElement>(".dsu-select")!;
    await click(trigger);
    const headings = [...view.container.querySelectorAll<HTMLElement>(".dsu-optionGroup")];
    assert.equal(headings.length, 2);
    // 组名必须真的是所属选项的可访问名来源：只画标题、让 option 平铺在列表里等于把分组信息丢掉。
    const groups = [...view.container.querySelectorAll<HTMLElement>('[role="group"]')];
    assert.equal(groups.length, 2);
    for (const [index, group] of groups.entries()) {
      const heading = headings[index]!;
      assert.notEqual(heading.id, "");
      assert.equal(group.getAttribute("aria-labelledby"), heading.id);
      assert.equal(group.contains(heading), true);
    }
    assert.equal(groups[0]!.querySelectorAll('[role="option"]').length, 2);
    assert.equal(groups[1]!.querySelectorAll('[role="option"]').length, 1);
    await fire(trigger, new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    const active = view.container.querySelector<HTMLElement>('.dsu-option[data-active="true"]')!;
    assert.equal(active.textContent, "丙");
    await view.unmount();
  });

  it("home/End 与空格选中", async () => {
    const seen: string[] = [];
    const view = await mount(
      createElement(SelectField, {
        label: "形态",
        value: "a",
        options,
        onChange: (value: string): void => {
          seen.push(value);
        },
      }),
    );
    const trigger = view.container.querySelector<HTMLButtonElement>(".dsu-select")!;
    await click(trigger);
    await fire(trigger, new KeyboardEvent("keydown", { key: "End", bubbles: true }));
    await fire(trigger, new KeyboardEvent("keydown", { key: "Home", bubbles: true }));
    await fire(trigger, new KeyboardEvent("keydown", { key: " ", bubbles: true }));
    assert.deepEqual(seen, ["a"]);
    await view.unmount();
  });

  it("鼠标悬停改 active，点击选项选中", async () => {
    const seen: string[] = [];
    const view = await mount(
      createElement(SelectField, {
        label: "形态",
        value: "a",
        options,
        onChange: (value: string): void => {
          seen.push(value);
        },
      }),
    );
    const trigger = view.container.querySelector<HTMLButtonElement>(".dsu-select")!;
    await click(trigger);
    const opts = [...view.container.querySelectorAll(".dsu-option")] as HTMLButtonElement[];
    await fire(opts[1]!, new MouseEvent("mouseover", { bubbles: true }));
    assert.equal(opts[1]?.dataset["active"], "true");
    await click(opts[1]);
    assert.deepEqual(seen, ["b"]);
    await view.render(
      createElement(SelectField, {
        label: "形态",
        value: "b",
        options,
        onChange: (value: string): void => {
          seen.push(value);
        },
      }),
    );
    assert.equal(trigger.textContent.includes("乙"), true);
    await view.unmount();
  });

  it("滚动关闭、resize 保持展开", async () => {
    const view = await mount(
      createElement(SelectField, {
        label: "形态",
        value: "a",
        options,
        onChange: noop,
      }),
    );
    const trigger = view.container.querySelector<HTMLButtonElement>(".dsu-select")!;
    await click(trigger);
    await fire(globalThis, new Event("resize"));
    assert.equal(trigger.getAttribute("aria-expanded"), "true");
    await fire(globalThis, new Event("scroll"));
    assert.equal(trigger.getAttribute("aria-expanded"), "false");
    await view.unmount();
  });

  it("值不在选项里时触发器回退显示原值", async () => {
    const view = await mount(
      createElement(SelectField, {
        label: "形态",
        value: "zzz",
        options,
        onChange: noop,
      }),
    );
    const trigger = view.container.querySelector<HTMLButtonElement>(".dsu-select")!;
    assert.equal(trigger.textContent.includes("zzz"), true);
    await view.unmount();
  });

  it("全部禁用时不可展开", async () => {
    const view = await mount(
      createElement(SelectField, {
        label: "形态",
        value: "a",
        options: [{ value: "a", label: "甲", disabled: true }],
        onChange: noop,
      }),
    );
    const trigger = view.container.querySelector<HTMLButtonElement>(".dsu-select")!;
    // 「可聚焦能点、点了毫无反应」比禁用更糟：读屏与键盘用户都不知道为什么没反应，
    // 所以全禁用要和空列表一样把触发器本身置成 disabled。
    assert.equal(trigger.disabled, true);
    await click(trigger);
    assert.equal(trigger.getAttribute("aria-expanded"), "false");
    await view.unmount();
  });

  it("disabled 属性阻止展开", async () => {
    const view = await mount(
      createElement(SelectField, {
        label: "形态",
        value: "a",
        options,
        disabled: true,
        onChange: noop,
      }),
    );
    const trigger = view.container.querySelector<HTMLButtonElement>(".dsu-select")!;
    assert.equal(trigger.disabled, true);
    await fire(trigger, new MouseEvent("click", { bubbles: true }));
    assert.equal(trigger.getAttribute("aria-expanded"), "false");
    await view.unmount();
  });

  it("空间不足时翻到上方并右移", async () => {
    const view = await mount(
      createElement(SelectField, {
        label: "形态",
        value: "a",
        options,
        onChange: noop,
      }),
    );
    const trigger = view.container.querySelector<HTMLButtonElement>(".dsu-select")!;
    trigger.getBoundingClientRect = () => ({
      x: globalThis.innerWidth,
      y: 760,
      left: globalThis.innerWidth,
      top: 760,
      right: globalThis.innerWidth + 300,
      bottom: 768,
      width: 300,
      height: 8,
      toJSON: noop,
    });
    await click(trigger);
    const menu = view.container.querySelector<HTMLElement>(".dsu-menu")!;
    assert.equal(menu.style.width, "300px");
    assert.equal(menu.style.top, "754px");
    assert.equal(menu.style.left, `${globalThis.innerWidth - 300 - 8}px`);
    await view.unmount();
  });

  it("浮层按候选内容的自然宽度展开，而不是被窄触发器压成多行", async () => {
    const view = await mount(
      createElement(SelectField, {
        label: "时间范围",
        value: "week",
        options: [
          { value: "week", label: "最近 7 天" },
          { value: "month", label: "最近 30 天" },
          { value: "quarter", label: "最近 90 天" },
        ],
        onChange: noop,
      }),
    );
    const trigger = view.container.querySelector<HTMLButtonElement>(".dsu-select")!;
    trigger.getBoundingClientRect = () => new DOMRect(1030, 75, 85, 28);
    const menu = view.container.querySelector<HTMLElement>(".dsu-menu")!;
    menu.getBoundingClientRect = () =>
      new DOMRect(1030, 109, menu.style.width === "max-content" ? 118 : 85, 112);
    await click(trigger);
    assert.equal(menu.style.width, "118px");
    await view.unmount();
  });

  it("选项缩短后活动项回退到首个可用项", async () => {
    const seen: string[] = [];
    const view = await mount(
      createElement(SelectField, {
        label: "形态",
        value: "c",
        options,
        onChange: (value: string): void => {
          seen.push(value);
        },
      }),
    );
    const trigger = view.container.querySelector<HTMLButtonElement>(".dsu-select")!;
    await click(trigger);
    await fire(trigger, new KeyboardEvent("keydown", { key: "End", bubbles: true }));
    await view.render(
      createElement(SelectField, {
        label: "形态",
        value: "c",
        options: [{ value: "a", label: "甲" }],
        onChange: (value: string): void => {
          seen.push(value);
        },
      }),
    );
    const active = view.container.querySelector<HTMLElement>('[data-active="true"]')!;
    assert.equal(active.id, trigger.getAttribute("aria-activedescendant"));
    await fire(trigger, new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    assert.deepEqual(seen, ["a"]);
    await view.unmount();
  });

  it("active 变成禁用后回退到首个可用项", async () => {
    const seen: string[] = [];
    const view = await mount(
      createElement(SelectField, {
        label: "形态",
        value: "a",
        options,
        onChange: (value: string): void => {
          seen.push(value);
        },
      }),
    );
    const trigger = view.container.querySelector<HTMLButtonElement>(".dsu-select")!;
    await click(trigger);
    await view.render(
      createElement(SelectField, {
        label: "形态",
        value: "a",
        options: [
          { value: "a", label: "甲", disabled: true },
          { value: "b", label: "乙" },
        ],
        onChange: (value: string): void => {
          seen.push(value);
        },
      }),
    );
    const active = view.container.querySelector<HTMLElement>('[data-active="true"]')!;
    assert.equal(active.textContent, "乙");
    await fire(trigger, new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    assert.deepEqual(seen, ["b"]);
    await view.unmount();
  });

  it("全部选项在打开后禁用时方向键不移动", async () => {
    const view = await mount(
      createElement(SelectField, {
        label: "形态",
        value: "a",
        options,
        onChange: noop,
      }),
    );
    const trigger = view.container.querySelector<HTMLButtonElement>(".dsu-select")!;
    await click(trigger);
    await view.render(
      createElement(SelectField, {
        label: "形态",
        value: "a",
        options: [
          { value: "a", label: "甲", disabled: true },
          { value: "b", label: "乙", disabled: true },
        ],
        onChange: noop,
      }),
    );
    assert.equal(trigger.getAttribute("aria-expanded"), "false");
    await view.render(
      createElement(SelectField, {
        label: "形态",
        value: "a",
        options,
        disabled: true,
        onChange: noop,
      }),
    );
    assert.equal(trigger.getAttribute("aria-expanded"), "false");
    await view.unmount();
  });
});

describe("saveBar", () => {
  const labels = {
    saveLabel: "保存",
    savingLabel: "保存中",
    revertLabel: "撤销",
    dirtyLabel: "已修改 2 项",
    cleanLabel: "无未保存的修改",
    readOnlyLabel: "只读",
  };

  it("dirty 时吸底、按钮可用", async () => {
    let saved = 0;
    let reverted = 0;
    const view = await mount(
      createElement(SaveBar, {
        ...labels,
        dirty: true,
        busy: false,
        writable: true,
        error: null,
        onSave: () => {
          saved += 1;
        },
        onDiscard: () => {
          reverted += 1;
        },
      }),
    );
    const bar = view.container.querySelector<HTMLElement>(".dsu-savebar")!;
    assert.equal(bar.dataset["dirty"], "true");
    assert.equal(textOf(view.container, ".dsu-dirtyPill"), "已修改 2 项");
    assert.equal(view.container.querySelector(".dsu-status"), null);
    const buttons = [...view.container.querySelectorAll("button")] as HTMLButtonElement[];
    await click(buttons[0]!);
    await click(buttons[1]!);
    assert.equal(saved, 1);
    assert.equal(reverted, 1);
    await view.unmount();
  });

  it("clean 时不吸底、按钮禁用", async () => {
    const view = await mount(
      createElement(SaveBar, {
        ...labels,
        dirty: false,
        busy: false,
        writable: true,
        error: null,
        onSave: noop,
        onDiscard: noop,
      }),
    );
    const bar = view.container.querySelector<HTMLElement>(".dsu-savebar")!;
    assert.equal(bar.dataset["dirty"], "false");
    assert.equal(textOf(view.container, ".dsu-status"), "无未保存的修改");
    const buttons = [...view.container.querySelectorAll("button")] as HTMLButtonElement[];
    assert.equal(buttons[0]!.disabled, true);
    assert.equal(buttons[1]!.disabled, true);
    await view.unmount();
  });

  it("只读显示只读文案", async () => {
    const view = await mount(
      createElement(SaveBar, {
        ...labels,
        dirty: false,
        busy: false,
        writable: false,
        error: null,
        onSave: noop,
        onDiscard: noop,
      }),
    );
    assert.equal(textOf(view.container, ".dsu-status"), "只读");
    await view.unmount();
  });

  it("错误优先显示并带错误类", async () => {
    const view = await mount(
      createElement(SaveBar, {
        ...labels,
        dirty: true,
        busy: false,
        writable: false,
        error: "写入失败",
        onSave: noop,
        onDiscard: noop,
      }),
    );
    // 脏态 + 错误：计数胶囊（承载 role=status）与红色错误字并存。
    const pill = view.container.querySelector<HTMLElement>(".dsu-dirtyPill")!;
    assert.equal(pill.getAttribute("role"), "status");
    const status = view.container.querySelector<HTMLElement>(".dsu-status")!;
    assert.equal(status.textContent, "写入失败");
    assert.ok(status.classList.contains("dsu-statusError"));
    await view.unmount();
  });

  it("非脏态带错误时状态字显示错误并带错误类", async () => {
    const view = await mount(
      createElement(SaveBar, {
        ...labels,
        dirty: false,
        busy: false,
        writable: true,
        error: "保存未生效",
        onSave: noop,
        onDiscard: noop,
      }),
    );
    const status = view.container.querySelector<HTMLElement>(".dsu-status")!;
    assert.equal(status.textContent, "保存未生效");
    assert.ok(status.classList.contains("dsu-statusError"));
    assert.equal(view.container.querySelector(".dsu-dirtyPill"), null);
    await view.unmount();
  });

  it("busy 时按钮显示保存中并禁用", async () => {
    const view = await mount(
      createElement(SaveBar, {
        ...labels,
        dirty: true,
        busy: true,
        writable: true,
        error: null,
        onSave: noop,
        onDiscard: noop,
      }),
    );
    const save = view.container.querySelector<HTMLButtonElement>("[data-field='save']")!;
    assert.equal(save.textContent, "保存中");
    assert.equal(save.disabled, true);
    await view.unmount();
  });

  it("越界封住保存、但撤销仍可点（撤销就是那条出路）", async () => {
    let saved = 0;
    let reverted = 0;
    const view = await mount(
      createElement(SaveBar, {
        ...labels,
        // dirty 与 blocked 各来一份：只算 dirty 的卡片（保存亮着却点不动）与
        // 只算 blocked 的卡片（撤销一起灰掉）都在这一格里被钉住。
        dirty: true,
        blocked: true,
        busy: false,
        writable: true,
        error: "有字段超出范围",
        onSave: () => {
          saved += 1;
        },
        onDiscard: () => {
          reverted += 1;
        },
      }),
    );
    const bar = view.container.querySelector<HTMLElement>(".dsu-savebar")!;
    assert.equal(bar.dataset["dirty"], "true", "越界时也要吸底，否则那句提示滚出视野就没人看得到");
    const save = view.container.querySelector<HTMLButtonElement>("[data-field='save']")!;
    const discard = view.container.querySelector<HTMLButtonElement>("[data-field='discard']")!;
    assert.equal(save.disabled, true, "写不进去就别让点");
    assert.equal(discard.disabled, false, "撤销必须留着：界面上明明写着「先修正或撤销后再保存」");
    await click(save);
    assert.equal(saved, 0, "灰着就点不动");
    await click(discard);
    assert.equal(reverted, 1);
    await view.unmount();
  });

  it("只有越界、没有改动时撤销也可点", async () => {
    let reverted = 0;
    const view = await mount(
      createElement(SaveBar, {
        ...labels,
        dirty: false,
        blocked: true,
        busy: false,
        writable: true,
        error: "有字段超出范围",
        onSave: noop,
        onDiscard: () => {
          reverted += 1;
        },
      }),
    );
    const save = view.container.querySelector<HTMLButtonElement>("[data-field='save']")!;
    const discard = view.container.querySelector<HTMLButtonElement>("[data-field='discard']")!;
    assert.equal(save.disabled, true);
    assert.equal(discard.disabled, false);
    await click(discard);
    assert.equal(reverted, 1);
    await view.unmount();
  });

  it("只读但有改动时，胶囊与「只读」说明并存", async () => {
    // 旧实现把两者写成互斥的一支：只读时只剩一枚「已修改 2 项」，两个按钮同时灰着，
    // 界面上没有任何一句解释它为什么不给写。
    const view = await mount(
      createElement(SaveBar, {
        ...labels,
        dirty: true,
        busy: false,
        writable: false,
        error: null,
        onSave: noop,
        onDiscard: noop,
      }),
    );
    assert.equal(textOf(view.container, ".dsu-dirtyPill"), "已修改 2 项");
    assert.equal(textOf(view.container, ".dsu-status"), "只读");
    await view.unmount();
  });

  it("可写且有改动、没有错时只画胶囊，不再补一句废话", async () => {
    const view = await mount(
      createElement(SaveBar, {
        ...labels,
        dirty: true,
        busy: false,
        writable: true,
        error: null,
        onSave: noop,
        onDiscard: noop,
      }),
    );
    assert.equal(textOf(view.container, ".dsu-dirtyPill"), "已修改 2 项");
    assert.equal(view.container.querySelector(".dsu-status"), null);
    await view.unmount();
  });

  it("blocked 却不给 error 文案时构造期就抛，不画自相矛盾的状态行", async () => {
    // 本组件不知道这张卡把「越界」叫什么，拿不到文案时状态行会退成「无未保存的修改」
    // 或「只读」，与灰掉的保存按钮直接矛盾。没有正确表示的状态就当场报错。
    await assert.rejects(async () => {
      await mount(
        createElement(SaveBar, {
          ...labels,
          dirty: false,
          blocked: true,
          busy: false,
          writable: true,
          error: null,
          onSave: noop,
          onDiscard: noop,
        }),
      );
    }, /有字段越界时必须同时给出 error 文案/u);
  });

  it("只读或忙碌时撤销一并灰掉，越界也不例外", async () => {
    // 两种状态的期望值**独立写死**（不从实现里的 locked 表达式推导）：只读与忙碌都该把
    // 两个按钮一起灰掉，且这条优先于「越界时撤销要留着」那条出路。
    const readOnly = await mount(
      createElement(SaveBar, {
        ...labels,
        dirty: true,
        blocked: true,
        busy: false,
        writable: false,
        // blocked 时必须给一句越界说明：没有它，本组件没有任何真话可写（见下面的专用负例）。
        error: "有字段超出范围",
        onSave: noop,
        onDiscard: noop,
      }),
    );
    const readOnlyButtons = [
      ...readOnly.container.querySelectorAll("button"),
    ] as HTMLButtonElement[];
    assert.equal(readOnlyButtons[0]!.disabled, true, "只读时不写");
    assert.equal(readOnlyButtons[1]!.disabled, true, "只读与忙碌优先于越界那条出路");
    await readOnly.unmount();

    const busy = await mount(
      createElement(SaveBar, {
        ...labels,
        dirty: true,
        blocked: true,
        busy: true,
        writable: true,
        error: "有字段超出范围",
        onSave: noop,
        onDiscard: noop,
      }),
    );
    const busyButtons = [...busy.container.querySelectorAll("button")] as HTMLButtonElement[];
    assert.equal(busyButtons[0]!.disabled, true, "保存中不给再点");
    assert.equal(busyButtons[1]!.disabled, true, "只读与忙碌优先于越界那条出路");
    await busy.unmount();
  });
});

describe("卡片边界交互", () => {
  it("InfoTip 右侧放不下时翻到左侧", async () => {
    const view = await mount(createElement(InfoTip, { label: "启用", detail: "完整说明" }));
    const wrap = view.container.querySelector<HTMLElement>(".dsu-help")!;
    const btn = view.container.querySelector<HTMLButtonElement>(".dsu-helpBtn")!;
    const tip = view.container.querySelector<HTMLElement>(".dsu-tip")!;
    await fire(wrap, new MouseEvent("mouseover", { bubbles: true }));
    btn.getBoundingClientRect = () => new DOMRect(globalThis.innerWidth, 760, 16, 8);
    await fire(globalThis, new Event("resize"));
    assert.equal(tip.dataset["side"], "left");
    assert.equal(tip.style.left, `${globalThis.innerWidth - 8}px`);
    assert.equal(tip.style.marginTop, "0px");
    assert.ok(Number(tip.style.top.replace(/px$/u, "")) <= globalThis.innerHeight - 8);
    await view.unmount();
  });

  it("InfoTip 使用 JS 矩形定位，不依赖 CSS anchor", async () => {
    const view = await mount(createElement(InfoTip, { label: "启用", detail: "完整说明" }));
    const wrap = view.container.querySelector<HTMLElement>(".dsu-help")!;
    const btn = view.container.querySelector<HTMLButtonElement>(".dsu-helpBtn")!;
    const tip = view.container.querySelector<HTMLElement>(".dsu-tip")!;
    btn.getBoundingClientRect = () => new DOMRect(40, 60, 24, 24);
    await fire(wrap, new MouseEvent("mouseover", { bubbles: true }));
    assert.equal(tip.dataset["side"], "right");
    assert.equal(tip.style.left, "72px");
    assert.equal(tip.style.top, "60px");
    assert.equal(btn.getAttribute("style"), null);
    assert.match(tip.getAttribute("style") ?? "", /^margin-top: 0px; left: 72px; top: 60px/mu);
    await view.unmount();
  });

  it("关闭状态下滚动/缩放/Esc 不改变状态", async () => {
    const view = await mount(createElement(InfoTip, { label: "启用", detail: "完整说明" }));
    const tip = view.container.querySelector<HTMLElement>(".dsu-tip")!;
    await fire(globalThis, new Event("scroll"));
    await fire(globalThis, new Event("resize"));
    await fire(document, new KeyboardEvent("keydown", { key: "Escape" }));
    assert.equal(tip.hidden, true);
    await view.unmount();
  });

  it("离开后重新悬停会取消隐藏定时器", async () => {
    vi.useFakeTimers();
    const view = await mount(createElement(InfoTip, { label: "启用", detail: "完整说明" }));
    const wrap = view.container.querySelector<HTMLElement>(".dsu-help")!;
    const tip = view.container.querySelector<HTMLElement>(".dsu-tip")!;
    await fire(wrap, new MouseEvent("mouseover", { bubbles: true }));
    await fire(wrap, new MouseEvent("mouseout", { bubbles: true, relatedTarget: document.body }));
    await fire(wrap, new MouseEvent("mouseover", { bubbles: true }));
    await act(async () => {
      vi.advanceTimersByTime(200);
    });
    assert.equal(tip.hidden, false);
    vi.useRealTimers();
    await view.unmount();
  });

  it("再次点击说明按钮取消钉住", async () => {
    const view = await mount(createElement(InfoTip, { label: "启用", detail: "完整说明" }));
    const btn = view.container.querySelector<HTMLButtonElement>(".dsu-helpBtn")!;
    const tip = view.container.querySelector<HTMLElement>(".dsu-tip")!;
    await click(btn);
    assert.equal(tip.hidden, false);
    await click(btn);
    assert.equal(tip.hidden, true);
    await view.unmount();
  });

  it("Field 带 detail 时渲染说明按钮", async () => {
    const view = await mount(
      createElement(Field, { label: "启用", detail: "说明" }, createElement("span", null, "x")),
    );
    assert.ok(view.container.querySelector(".dsu-helpBtn"));
    await view.unmount();
  });

  it("Field 紧凑模式使用等宽标签", async () => {
    const view = await mount(
      createElement(
        Field,
        { label: "scrapling_fetch", compact: true },
        createElement("span", null, "x"),
      ),
    );
    const label = view.container.querySelector<HTMLElement>(".dsu-label")!;
    assert.ok(label.classList.contains("dsu-labelMono"));
    await view.unmount();
  });

  it("NumberField 空值与无边界时接受任意有限数", async () => {
    const seen: (number | undefined)[] = [];
    const view = await mount(
      createElement(NumberField, {
        label: "预算",
        value: undefined,
        invalidHint: "越界",
        onChange: (value: number | undefined): void => {
          seen.push(value);
        },
      }),
    );
    const input = view.container.querySelector<HTMLInputElement>("input")!;
    assert.equal(input.value, "");
    await typeInto(input, "5");
    assert.deepEqual(seen, [5]);
    await view.unmount();
  });

  it("NumberField 无单位时不渲染后缀", async () => {
    const view = await mount(
      createElement(NumberField, {
        label: "预算",
        value: 1,
        invalidHint: "越界",
        onChange: noop,
      }),
    );
    assert.equal(view.container.querySelector(".dsu-unit"), null);
    await view.unmount();
  });

  it("TextField 单行等宽", async () => {
    const view = await mount(
      createElement(TextField, {
        label: "路径",
        value: "x",
        monospace: true,
        onChange: noop,
      }),
    );
    const input = view.container.querySelector<HTMLInputElement>("input")!;
    assert.ok(input.classList.contains("dsu-mono"));
    assert.ok(!input.classList.contains("dsu-textarea"));
    await view.unmount();
  });

  it("ListField 聚焦期间不被外部值覆盖，失焦后同步", async () => {
    const view = await mount(
      createElement(ListField, {
        label: "名单",
        value: ["a"],
        onChange: noop,
      }),
    );
    const input = view.container.querySelector<HTMLInputElement>("input")!;
    await fire(input, new FocusEvent("focusin", { bubbles: true }));
    await view.render(
      createElement(ListField, {
        label: "名单",
        value: ["b"],
        onChange: noop,
      }),
    );
    assert.equal(input.value, "a");
    await fire(input, new FocusEvent("focusout", { bubbles: true }));
    await view.render(
      createElement(ListField, {
        label: "名单",
        value: ["c"],
        onChange: noop,
      }),
    );
    assert.equal(input.value, "c");
    await view.unmount();
  });

  it.each(["ArrowDown", "ArrowUp", "Home", "Enter"])("SelectField 关闭时 %s 打开", async (key) => {
    const view = await mount(
      createElement(SelectField, {
        label: "形态",
        value: "a",
        options: [
          { value: "a", label: "甲" },
          { value: "b", label: "乙" },
        ],
        onChange: noop,
      }),
    );
    const trigger = view.container.querySelector<HTMLButtonElement>(".dsu-select")!;
    await fire(trigger, new KeyboardEvent("keydown", { key, bubbles: true }));
    assert.equal(trigger.getAttribute("aria-expanded"), "true", key);
    await view.unmount();
  });

  it("SelectField 上下键在候选项间移动", async () => {
    const seen: string[] = [];
    const view = await mount(
      createElement(SelectField, {
        label: "形态",
        value: "a",
        options: [
          { value: "a", label: "甲" },
          { value: "b", label: "乙" },
        ],
        onChange: (value: string): void => {
          seen.push(value);
        },
      }),
    );
    const trigger = view.container.querySelector<HTMLButtonElement>(".dsu-select")!;
    await click(trigger);
    await fire(trigger, new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    await fire(trigger, new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true }));
    await fire(trigger, new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    assert.deepEqual(seen, ["a"]);
    await view.unmount();
  });

  it("SelectField Esc 关闭，其它按键不关闭", async () => {
    const view = await mount(
      createElement(SelectField, {
        label: "形态",
        value: "a",
        options: [{ value: "a", label: "甲" }],
        onChange: noop,
      }),
    );
    const trigger = view.container.querySelector<HTMLButtonElement>(".dsu-select")!;
    await click(trigger);
    await fire(trigger, new KeyboardEvent("keydown", { key: "PageDown", bubbles: true }));
    assert.equal(trigger.getAttribute("aria-expanded"), "true");
    await fire(trigger, new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    assert.equal(trigger.getAttribute("aria-expanded"), "false");
    await view.unmount();
  });

  it("SelectField 在菜单/触发器上按下不关闭", async () => {
    const view = await mount(
      createElement(SelectField, {
        label: "形态",
        value: "a",
        options: [{ value: "a", label: "甲" }],
        onChange: noop,
      }),
    );
    const trigger = view.container.querySelector<HTMLButtonElement>(".dsu-select")!;
    const menu = view.container.querySelector<HTMLElement>(".dsu-menu")!;
    await click(trigger);
    await fire(menu, new MouseEvent("pointerdown", { bubbles: true }));
    assert.equal(trigger.getAttribute("aria-expanded"), "true");
    await fire(trigger, new MouseEvent("pointerdown", { bubbles: true }));
    assert.equal(trigger.getAttribute("aria-expanded"), "true");
    await view.unmount();
  });

  it("SelectField 从浮层里的后代节点按下也不关闭（合成路径含浮层本身）", async () => {
    const view = await mount(
      createElement(SelectField, {
        label: "形态",
        value: "a",
        options: [{ value: "a", label: "甲" }],
        onChange: noop,
      }),
    );
    const trigger = view.container.querySelector<HTMLButtonElement>(".dsu-select")!;
    await click(trigger);
    assert.equal(trigger.getAttribute("aria-expanded"), "true");
    // 候选节点只在展开时摊开（收起态留一个空的 listbox 外壳），所以这里必须展开后再取。
    const option = view.container.querySelector<HTMLElement>(".dsu-option")!;
    // 判据走 `composedPath()`：从选项节点派发时路径里带上了 `.dsu-menu`，按身份比对直接命中，
    // 不必把 `event.target` 断言成 Node，也就没有需要忽略的空值分支。
    await fire(option, new MouseEvent("pointerdown", { bubbles: true }));
    assert.equal(trigger.getAttribute("aria-expanded"), "true");
    await view.unmount();
  });

  it("SelectField 悬停禁用项不改变 active", async () => {
    const view = await mount(
      createElement(SelectField, {
        label: "形态",
        value: "a",
        options: [
          { value: "a", label: "甲" },
          { value: "b", label: "乙", disabled: true },
        ],
        onChange: noop,
      }),
    );
    const trigger = view.container.querySelector<HTMLButtonElement>(".dsu-select")!;
    await click(trigger);
    const opts = [...view.container.querySelectorAll<HTMLButtonElement>(".dsu-option")];
    await fire(opts[1]!, new MouseEvent("mouseover", { bubbles: true }));
    assert.equal(opts[0]?.dataset["active"], "true");
    const seen: string[] = [];
    await view.render(
      createElement(SelectField, {
        label: "形态",
        value: "a",
        options: [
          { value: "a", label: "甲" },
          { value: "b", label: "乙", disabled: true },
        ],
        onChange: (value: string): void => {
          seen.push(value);
        },
      }),
    );
    await click(opts[1]!);
    assert.deepEqual(seen, []);
    await view.unmount();
  });

  it("SelectField 关闭状态下滚动/缩放不展开", async () => {
    const view = await mount(
      createElement(SelectField, {
        label: "形态",
        value: "a",
        options: [{ value: "a", label: "甲" }],
        onChange: noop,
      }),
    );
    const trigger = view.container.querySelector<HTMLButtonElement>(".dsu-select")!;
    await fire(globalThis, new Event("scroll"));
    await fire(globalThis, new Event("resize"));
    assert.equal(trigger.getAttribute("aria-expanded"), "false");
    await view.unmount();
  });

  it("SelectField 打开后全部禁用时按键不再展开", async () => {
    const view = await mount(
      createElement(SelectField, {
        label: "形态",
        value: "a",
        options: [
          { value: "a", label: "甲" },
          { value: "b", label: "乙" },
        ],
        onChange: noop,
      }),
    );
    const trigger = view.container.querySelector<HTMLButtonElement>(".dsu-select")!;
    await click(trigger);
    await view.render(
      createElement(SelectField, {
        label: "形态",
        value: "a",
        options: [
          { value: "a", label: "甲", disabled: true },
          { value: "b", label: "乙", disabled: true },
        ],
        onChange: noop,
      }),
    );
    assert.equal(trigger.getAttribute("aria-expanded"), "false");
    await fire(trigger, new KeyboardEvent("keydown", { key: "Home", bubbles: true }));
    assert.equal(trigger.getAttribute("aria-expanded"), "false");
    await view.unmount();
  });

  it("SelectField 再点触发器关闭", async () => {
    const view = await mount(
      createElement(SelectField, {
        label: "形态",
        value: "a",
        options: [{ value: "a", label: "甲" }],
        onChange: noop,
      }),
    );
    const trigger = view.container.querySelector<HTMLButtonElement>(".dsu-select")!;
    await click(trigger);
    await click(trigger);
    assert.equal(trigger.getAttribute("aria-expanded"), "false");
    await view.unmount();
  });
});

/** 受控数字字段：父组件同步回写 value，用于验证草稿不被回写打断。 */
function ControlledNumber(): ReactElement {
  const [value, setValue] = useState<number | undefined>(1);
  return createElement(NumberField, {
    label: "数字",
    value,
    invalidHint: "越界",
    onChange: (next: number | undefined): void => {
      setValue(next);
    },
  });
}

describe("评审修复", () => {
  it("聚焦时鼠标移出不会关闭，失焦后才关闭", async () => {
    vi.useFakeTimers();
    const view = await mount(createElement(InfoTip, { label: "启用", detail: "完整说明" }));
    const wrap = view.container.querySelector<HTMLElement>(".dsu-help")!;
    const tip = view.container.querySelector<HTMLElement>(".dsu-tip")!;
    await fire(wrap, new FocusEvent("focusin", { bubbles: true }));
    await fire(wrap, new MouseEvent("mouseover", { bubbles: true }));
    await fire(wrap, new MouseEvent("mouseout", { bubbles: true, relatedTarget: document.body }));
    await act(async () => {
      vi.advanceTimersByTime(200);
    });
    assert.equal(tip.hidden, false);
    await fire(wrap, new FocusEvent("focusout", { bubbles: true }));
    await act(async () => {
      vi.advanceTimersByTime(120);
    });
    assert.equal(tip.hidden, true);
    vi.useRealTimers();
    await view.unmount();
  });

  it("悬停时失焦不会关闭，移出后才关闭", async () => {
    vi.useFakeTimers();
    const view = await mount(createElement(InfoTip, { label: "启用", detail: "完整说明" }));
    const wrap = view.container.querySelector<HTMLElement>(".dsu-help")!;
    const tip = view.container.querySelector<HTMLElement>(".dsu-tip")!;
    await fire(wrap, new MouseEvent("mouseover", { bubbles: true }));
    await fire(wrap, new FocusEvent("focusin", { bubbles: true }));
    await fire(wrap, new FocusEvent("focusout", { bubbles: true }));
    await act(async () => {
      vi.advanceTimersByTime(200);
    });
    assert.equal(tip.hidden, false);
    await fire(wrap, new MouseEvent("mouseout", { bubbles: true, relatedTarget: document.body }));
    await act(async () => {
      vi.advanceTimersByTime(120);
    });
    assert.equal(tip.hidden, true);
    vi.useRealTimers();
    await view.unmount();
  });

  it("连续离开/失焦只保留一个隐藏计时器", async () => {
    vi.useFakeTimers();
    const view = await mount(createElement(InfoTip, { label: "启用", detail: "完整说明" }));
    const wrap = view.container.querySelector<HTMLElement>(".dsu-help")!;
    const tip = view.container.querySelector<HTMLElement>(".dsu-tip")!;
    await fire(wrap, new MouseEvent("mouseover", { bubbles: true }));
    await fire(wrap, new MouseEvent("mouseout", { bubbles: true, relatedTarget: document.body }));
    await fire(wrap, new FocusEvent("focusin", { bubbles: true }));
    await fire(wrap, new FocusEvent("focusout", { bubbles: true }));
    assert.equal(vi.getTimerCount(), 1);
    await act(async () => {
      vi.advanceTimersByTime(120);
    });
    assert.equal(tip.hidden, true);
    vi.useRealTimers();
    await view.unmount();
  });

  it("等待关闭期间重新悬停会取消计时器", async () => {
    vi.useFakeTimers();
    const view = await mount(createElement(InfoTip, { label: "启用", detail: "完整说明" }));
    const wrap = view.container.querySelector<HTMLElement>(".dsu-help")!;
    const tip = view.container.querySelector<HTMLElement>(".dsu-tip")!;
    await fire(wrap, new MouseEvent("mouseover", { bubbles: true }));
    await fire(wrap, new MouseEvent("mouseout", { bubbles: true, relatedTarget: document.body }));
    await fire(wrap, new MouseEvent("mouseover", { bubbles: true }));
    await act(async () => {
      vi.advanceTimersByTime(200);
    });
    assert.equal(tip.hidden, false);
    vi.useRealTimers();
    await view.unmount();
  });

  it("等待关闭期间点击钉住不会被旧计时器关掉", async () => {
    vi.useFakeTimers();
    const view = await mount(createElement(InfoTip, { label: "启用", detail: "完整说明" }));
    const wrap = view.container.querySelector<HTMLElement>(".dsu-help")!;
    const btn = view.container.querySelector<HTMLButtonElement>(".dsu-helpBtn")!;
    const tip = view.container.querySelector<HTMLElement>(".dsu-tip")!;
    await fire(wrap, new MouseEvent("mouseover", { bubbles: true }));
    await fire(wrap, new MouseEvent("mouseout", { bubbles: true, relatedTarget: document.body }));
    await click(btn);
    await act(async () => {
      vi.advanceTimersByTime(200);
    });
    assert.equal(tip.hidden, false);
    vi.useRealTimers();
    await view.unmount();
  });

  it("钉住后滚动仍跟随按钮", async () => {
    const view = await mount(createElement(InfoTip, { label: "启用", detail: "完整说明" }));
    const btn = view.container.querySelector<HTMLButtonElement>(".dsu-helpBtn")!;
    const tip = view.container.querySelector<HTMLElement>(".dsu-tip")!;
    await click(btn);
    btn.getBoundingClientRect = () => new DOMRect(20, 30, 16, 8);
    await fire(globalThis, new Event("scroll"));
    assert.equal(tip.style.left, "44px");
    assert.equal(tip.style.top, "30px");
    await view.unmount();
  });

  it("滚动浮层自身不会关闭", async () => {
    const view = await mount(createElement(InfoTip, { label: "启用", detail: "完整说明" }));
    const btn = view.container.querySelector<HTMLButtonElement>(".dsu-helpBtn")!;
    const tip = view.container.querySelector<HTMLElement>(".dsu-tip")!;
    await click(btn);
    await fire(tip, new Event("scroll", { bubbles: true }));
    assert.equal(tip.hidden, false);
    await view.unmount();
  });

  it("打开期间 detail 变化会重新定位", async () => {
    const view = await mount(createElement(InfoTip, { label: "启用", detail: "旧说明" }));
    const btn = view.container.querySelector<HTMLButtonElement>(".dsu-helpBtn")!;
    const tip = view.container.querySelector<HTMLElement>(".dsu-tip")!;
    await click(btn);
    btn.getBoundingClientRect = () => new DOMRect(10, 10, 16, 8);
    await view.render(createElement(InfoTip, { label: "启用", detail: "新说明" }));
    assert.equal(tip.style.left, "34px");
    assert.equal(tip.style.top, "10px");
    await view.unmount();
  });

  it("失焦到组件内部不关闭", async () => {
    const view = await mount(createElement(InfoTip, { label: "启用", detail: "完整说明" }));
    const wrap = view.container.querySelector<HTMLElement>(".dsu-help")!;
    const btn = view.container.querySelector<HTMLButtonElement>(".dsu-helpBtn")!;
    const tip = view.container.querySelector<HTMLElement>(".dsu-tip")!;
    await fire(wrap, new FocusEvent("focusin", { bubbles: true }));
    assert.equal(tip.hidden, false);
    await fire(wrap, new FocusEvent("focusout", { bubbles: true, relatedTarget: btn }));
    assert.equal(tip.hidden, false);
    await view.unmount();
  });

  it("InfoTip showLabel=false 不渲染重复字段名", async () => {
    const view = await mount(
      createElement(InfoTip, { label: "启用", detail: "完整说明", showLabel: false }),
    );
    assert.equal(view.container.querySelector(".dsu-label"), null);
    assert.ok(view.container.querySelector(".dsu-helpBtn"));
    await view.unmount();
  });

  it("Field 用 controlId 建立 label 关联并给 hint 分配 id", async () => {
    const view = await mount(
      createElement(
        Field,
        { label: "用户名", controlId: "ctl-user", hint: "一行提示" },
        createElement("input", { id: "ctl-user" }),
      ),
    );
    const label = view.container.querySelector<HTMLLabelElement>("label")!;
    const hint = view.container.querySelector<HTMLElement>(".dsu-srOnly")!;
    const input = view.container.querySelector<HTMLInputElement>("input")!;
    assert.equal(label.htmlFor, "ctl-user");
    assert.equal(label.textContent, "用户名");
    assert.equal(hint.id, "ctl-user-hint");
    assert.equal(input.id, "ctl-user");
    await view.unmount();
  });

  it("Field 带 detail 与 compact 时标签仍只有一份并保留等宽类", async () => {
    const view = await mount(
      createElement(
        Field,
        { label: "scrapling_fetch", detail: "说明", compact: true, controlId: "ctl-x" },
        createElement("span", null, "x"),
      ),
    );
    const labels = view.container.querySelectorAll(".dsu-label");
    assert.equal(labels.length, 1);
    const [label] = labels;
    assert.ok(label);
    assert.equal(label.classList.contains("dsu-labelMono"), true);
    assert.equal(label.textContent, "scrapling_fetch");
    await view.unmount();
  });

  it("控件 id 与描述关联（开关/数字/下拉）", async () => {
    const view = await mount(
      createElement(
        "div",
        null,
        createElement(ToggleField, {
          label: "开关",
          hint: "提示",
          checked: true,
          onChange: noop,
        }),
        createElement(NumberField, {
          label: "数字",
          hint: "范围",
          value: 1,
          invalidHint: "越界",
          onChange: noop,
        }),
        createElement(SelectField, {
          label: "下拉",
          hint: "选择",
          value: "a",
          options: [{ value: "a", label: "甲" }],
          onChange: noop,
        }),
      ),
    );
    const controls = [
      view.container.querySelector<HTMLButtonElement>(".dsu-switch")!,
      view.container.querySelector<HTMLInputElement>("input")!,
      view.container.querySelector<HTMLButtonElement>(".dsu-select")!,
    ];
    for (const control of controls) {
      assert.ok(control.id !== "");
      assert.equal(control.getAttribute("aria-describedby"), `${control.id}-hint`);
      const label = view.container.querySelector<HTMLLabelElement>(`label[for="${control.id}"]`);
      assert.ok(label, control.id);
    }
    await view.unmount();
  });

  it("NumberField 越界时 aria-describedby 同时包含提示与错误", async () => {
    const view = await mount(
      createElement(NumberField, {
        label: "预算",
        hint: "范围提示",
        value: 1,
        min: 1,
        max: 10,
        invalidHint: "越界",
        onChange: noop,
      }),
    );
    const input = view.container.querySelector<HTMLInputElement>("input")!;
    await typeInto(input, "99");
    await fire(input, new FocusEvent("focusout", { bubbles: true }));
    const describedBy = input.getAttribute("aria-describedby")?.split(" ") ?? [];
    assert.equal(describedBy.length, 2);
    assert.ok(describedBy.includes(`${input.id}-hint`));
    assert.ok(describedBy.includes(`${input.id}-err`));
    assert.equal(input.getAttribute("aria-errormessage"), `${input.id}-err`);
    const error = view.container.querySelector<HTMLElement>(".dsu-errBadge")!;
    assert.equal(error.textContent, "越界");
    await view.unmount();
  });

  it("numberField 不把调用方传入的 invalidText 当常驻错误", async () => {
    const view = await mount(
      createElement(NumberField, {
        label: "预算",
        value: 5,
        min: 1,
        max: 10,
        invalidHint: "越界",
        // 调用方误把「字段级错误」写在 invalidText 上：合法值不该因此长出徽标。
        invalidText: "填错了",
        onChange: noop,
      }),
    );
    assert.equal(view.container.querySelector(".dsu-errBadge"), null);
    const input = view.container.querySelector<HTMLInputElement>("input")!;
    assert.equal(input.getAttribute("aria-invalid"), null);
    await view.unmount();
  });

  it("NumberField 通过 onInvalidChange 报告越界与恢复", async () => {
    const seen: boolean[] = [];
    const view = await mount(
      createElement(NumberField, {
        label: "预算",
        value: 1,
        min: 1,
        max: 10,
        invalidHint: "越界",
        onInvalidChange: (invalid: boolean): void => {
          seen.push(invalid);
        },
        onChange: noop,
      }),
    );
    const input = view.container.querySelector<HTMLInputElement>("input")!;
    // 挂载时先报一次 false，父组件不必把「初始有效」写成第二个默认值。
    assert.deepEqual(seen, [false]);
    await typeInto(input, "99");
    assert.deepEqual(seen, [false, true]);
    await typeInto(input, "5");
    assert.deepEqual(seen, [false, true, false]);
    await view.unmount();
  });

  // 卸载不是一次 onChange：父卡片的保存门禁是「有字段非法」这枚集合非空，字段被 React 摘掉
  // 时没有任何事件能把它清回来。缺这一步的表现是「改过一个小节里越界的数字，切走后整张卡
  // 永远保存不了」，而页面上找不到任何东西指向成因——所以卸载必须补报一次 false。
  it("NumberField 卸载时把非法标记收回 false", async () => {
    const seen: boolean[] = [];
    const view = await mount(
      createElement(NumberField, {
        label: "预算",
        value: 1,
        min: 1,
        max: 10,
        invalidHint: "越界",
        onInvalidChange: (invalid: boolean): void => {
          seen.push(invalid);
        },
        onChange: noop,
      }),
    );
    const input = view.container.querySelector<HTMLInputElement>("input")!;
    await typeInto(input, "99");
    assert.deepEqual(seen, [false, true]);
    await view.unmount();
    assert.deepEqual(seen, [false, true, false]);
  });

  // 同一条命门的另一条路径：实例没被卸载，只是 `field` 改了名（「同一个格子换了语义」）。
  // 上报回调是闭包，闭包里捕获的是它自己那一轮的字段名——所以改完名之后拿新回调去补救，
  // 收回的是**新**键，旧键会永久留在父卡片的 `invalidFields` 里：那张卡从此保存不了，
  // 界面上也没有任何东西指向成因（卸载 cleanup 在这种情形下不会跑）。
  it("NumberField 在 field 改名时先收回旧键、再按新键补报", async () => {
    const reports: string[] = [];
    const render = (field: string): ReactElement =>
      createElement(NumberField, {
        field,
        label: "预算",
        value: 1,
        min: 1,
        max: 10,
        invalidHint: "越界",
        onInvalidChange: (invalid: boolean): void => {
          reports.push(`${field}:${String(invalid)}`);
        },
        onChange: noop,
      });
    const view = await mount(render("alpha"));
    const input = view.container.querySelector<HTMLInputElement>("input")!;
    await typeInto(input, "99");
    assert.deepEqual(reports, ["alpha:false", "alpha:true"]);
    // 改名前旧键是 alpha；改名后必须出现「收回 alpha」与「按 beta 补报现状」两条。
    await view.render(render("beta"));
    assert.deepEqual(reports, ["alpha:false", "alpha:true", "alpha:false", "beta:true"]);
    await typeInto(input, "5");
    assert.deepEqual(reports.at(-1), "beta:false");
    // 卸载取的是与当时键配套的闭包，所以收的是 beta。
    await view.unmount();
    assert.deepEqual(reports.at(-1), "beta:false");
    assert.equal(
      reports.filter((entry) => entry === "alpha:false").length,
      2,
      "alpha 只该有一次挂载上报与一次改名收回",
    );
  });

  it("NumberField resetToken 清掉越界草稿与错误", async () => {
    const seen: boolean[] = [];
    const view = await mount(
      createElement(NumberField, {
        label: "预算",
        value: 1,
        min: 1,
        max: 10,
        invalidHint: "越界",
        resetToken: 0,
        onInvalidChange: (invalid: boolean): void => {
          seen.push(invalid);
        },
        onChange: noop,
      }),
    );
    const input = view.container.querySelector<HTMLInputElement>("input")!;
    await typeInto(input, "99");
    await fire(input, new FocusEvent("focusout", { bubbles: true }));
    assert.equal(input.value, "99");
    assert.ok(view.container.querySelector(".dsu-errBadge"));
    await view.render(
      createElement(NumberField, {
        label: "预算",
        value: 1,
        min: 1,
        max: 10,
        invalidHint: "越界",
        resetToken: 1,
        onInvalidChange: (invalid: boolean): void => {
          seen.push(invalid);
        },
        onChange: noop,
      }),
    );
    assert.equal(input.value, "1");
    assert.equal(view.container.querySelector(".dsu-errBadge"), null);
    assert.equal(input.getAttribute("aria-invalid"), null);
    assert.equal(seen.at(-1), false);
    await view.unmount();
  });

  it("numberField 空白输入按清空处理，不把空格写成 0", async () => {
    const seen: (number | undefined)[] = [];
    const view = await mount(
      createElement(NumberField, {
        label: "预算",
        value: 10,
        min: 1,
        max: 20,
        invalidHint: "越界",
        onChange: (value: number | undefined): void => {
          seen.push(value);
        },
      }),
    );
    const input = view.container.querySelector<HTMLInputElement>("input")!;
    // 只敲一个空格：`Number(" ") === 0` 会把它静默写成 0，而框里看起来还是空的。
    await typeInto(input, " ");
    assert.deepEqual(seen, [undefined]);
    assert.equal(input.value, " ");
    await view.unmount();
  });

  it("resetToken 不把越界位抹成 false，保存门禁不被打开", async () => {
    const seen: boolean[] = [];
    const render = (resetToken: number): ReactElement =>
      createElement(NumberField, {
        label: "预算",
        value: 150,
        min: 1,
        max: 100,
        invalidHint: "越界",
        resetToken,
        onInvalidChange: (invalid: boolean): void => {
          seen.push(invalid);
        },
        onChange: noop,
      });
    const view = await mount(render(0));
    assert.deepEqual(seen, [false, true]);
    // 重置后草稿与约束都没变（还是 150 / 1..100），派生 effect 的依赖不重跑。
    // 若重置那一支顺手 setInvalid(false)，越界位就永久停在 false：框里 150、上限 100，
    // 父卡片的保存门禁却被打开了。
    await view.render(render(1));
    assert.equal(seen.at(-1), true);
    await view.unmount();
  });

  it("错误出口同源：无错误时不拼 -err，有错误时 aria-invalid 与 errormessage 一起出现", async () => {
    const view = await mount(
      createElement(
        "div",
        null,
        createElement(ToggleField, {
          label: "开关",
          field: "a",
          checked: false,
          hint: "说明",
          onChange: noop,
        }),
        createElement(ToggleCell, {
          label: "节",
          field: "b",
          checked: false,
          invalidText: "必须开",
          onChange: noop,
        }),
        // 纯空白错误文案：`Field` 用 hasText 判它「没说话」，于是 srOnly 节点不会画；
        // 这里若不同源判空，就会拼出一条指向不存在节点的 IDREF。
        createElement(ToggleField, {
          label: "开关二",
          field: "c",
          checked: false,
          invalidText: "   ",
          onChange: noop,
        }),
      ),
    );
    const [plain, broken, blank] = [
      view.container.querySelector<HTMLElement>('[role="switch"][data-field="a"]')!,
      view.container.querySelector<HTMLElement>('[role="switch"][data-field="b"]')!,
      view.container.querySelector<HTMLElement>('[role="switch"][data-field="c"]')!,
    ];
    assert.equal(blank.getAttribute("aria-invalid"), null);
    assert.equal(blank.getAttribute("aria-errormessage"), null);
    assert.doesNotMatch(blank.getAttribute("aria-describedby") ?? "", /-err/u);
    // 没有错误：不拼 -err（那个 srOnly 节点根本不会被画出来，拼出来是条无效 IDREF），
    // aria-invalid 也保持缺席而不是显式写 false。
    assert.equal(plain.getAttribute("aria-invalid"), null);
    assert.equal(plain.getAttribute("aria-errormessage"), null);
    assert.doesNotMatch(plain.getAttribute("aria-describedby") ?? "", /-err/u);
    // 有错误：三处出口必须同时到位，且指向同一个节点。
    assert.equal(broken.getAttribute("aria-invalid"), "true");
    const errorId = broken.getAttribute("aria-errormessage")!;
    assert.match(errorId, /-err$/u);
    assert.ok((broken.getAttribute("aria-describedby") ?? "").includes(errorId));
    assert.equal(view.container.querySelector(`#${errorId}`)?.textContent, "必须开");
    await view.unmount();
  });

  it("numberField 带首尾空白的十进制照常提交，失焦后归一", async () => {
    const seen: (number | undefined)[] = [];
    const view = await mount(
      createElement(NumberField, {
        label: "预算",
        value: 10,
        min: 1,
        max: 20,
        invalidHint: "越界",
        onChange: (value: number | undefined): void => {
          seen.push(value);
        },
      }),
    );
    const input = view.container.querySelector<HTMLInputElement>("input")!;
    // 输入法、粘贴与 autocomplete 都可能带出首尾空白。「算不算空」走 hasText（trim 过），
    // 「是不是十进制」若不一起 trim，同一个 " 12" 就一边不算空、一边不是数字，落进越界分支。
    await typeInto(input, " 12");
    assert.deepEqual(seen, [12]);
    assert.equal(input.getAttribute("aria-invalid"), null);
    await fire(input, new FocusEvent("focusout", { bubbles: true }));
    assert.equal(input.value, "12");
    assert.equal(view.container.querySelector(".dsu-errBadge"), null);
    await view.unmount();
  });

  it("numberField 纯空白草稿失焦后不僵在框里", async () => {
    const view = await mount(
      createElement(NumberField, {
        label: "预算",
        value: 10,
        min: 1,
        max: 20,
        invalidHint: "越界",
        onChange: noop,
      }),
    );
    const input = view.container.querySelector<HTMLInputElement>("input")!;
    await typeInto(input, "   ");
    // 打字途中保留用户敲下的原样，不在输入过程中改写光标位置。
    assert.equal(input.value, "   ");
    await fire(input, new FocusEvent("focusout", { bubbles: true }));
    // 失焦时落成空串而不是把空格留在框里：空白与空值在语义上是同一件事（父层收到的
    // 也是 undefined），而留着空格会让下一次外部同步多绕一圈。
    assert.equal(input.value, "");
    await view.unmount();
  });

  it("numberField 只认十进制写法，十六进制与指数不写回", async () => {
    const seen: (number | undefined)[] = [];
    const view = await mount(
      createElement(NumberField, {
        label: "预算",
        value: 10,
        min: 0,
        max: 100_000,
        invalidHint: "越界",
        onChange: (value: number | undefined): void => {
          seen.push(value);
        },
      }),
    );
    const input = view.container.querySelector<HTMLInputElement>("input")!;
    await typeInto(input, "0x1A");
    assert.deepEqual(seen, []);
    await fire(input, new FocusEvent("focusout", { bubbles: true }));
    assert.equal(textOf(view.container, ".dsu-errBadge"), "越界");
    await view.unmount();
  });

  it("numberField 边界放宽后重算越界，不让保存被永久封死", async () => {
    const seen: boolean[] = [];
    const view = await mount(
      createElement(NumberField, {
        label: "预算",
        value: 150,
        min: 1,
        max: 100,
        invalidHint: "越界",
        onInvalidChange: (invalid: boolean): void => {
          seen.push(invalid);
        },
        onChange: noop,
      }),
    );
    // 挂载时外部值就超范围：没人触发过 change，也必须报到 true。
    // 第一次的 false 是报告 effect 的初值（声明早于派生 effect），随后派生判定把它翻成 true。
    assert.deepEqual(seen, [false, true]);
    const input = view.container.querySelector<HTMLInputElement>("input")!;
    await view.render(
      createElement(NumberField, {
        label: "预算",
        value: 150,
        min: 1,
        max: 200,
        invalidHint: "越界",
        onInvalidChange: (invalid: boolean): void => {
          seen.push(invalid);
        },
        onChange: noop,
      }),
    );
    assert.equal(seen.at(-1), false);
    assert.equal(input.getAttribute("aria-invalid"), null);
    await view.unmount();
  });

  it("SecretField 的控件 id 每个实例各自唯一且可选中", async () => {
    const view = await mount(
      createElement(
        "div",
        null,
        createElement(SecretField, {
          label: "API Key",
          field: "apiKey",
          value: "a",
          onChange: noop,
        }),
        createElement(SecretField, {
          label: "API Key",
          field: "apiKey",
          value: "b",
          onChange: noop,
        }),
      ),
    );
    const inputs = [...view.container.querySelectorAll<HTMLInputElement>(".dsu-secretInput")];
    assert.equal(inputs.length, 2);
    assert.notEqual(inputs[0]?.id, inputs[1]?.id);
    // label[for] 必须指到自己那一份实例上，而不是共享同一个 id 指错位置。
    for (const input of inputs) {
      const { id } = input;
      assert.ok(id !== "");
      // 比对布尔值：把两个 DOM 节点交给 assert.equal，判定不等时它会打印整棵节点图的 diff，
      // happy-dom 的父子互指结构能把一次失败撑到数 GB（见 statusBar 那条的说明）。
      assert.equal(view.container.querySelector(`#${id}`) === input, true);
    }
    await view.unmount();
  });

  it("ToggleCell 把 compact 透给标签，且空说明不生成无效 IDREF", async () => {
    const view = await mount(
      createElement(ToggleCell, {
        label: "strict_mode",
        compact: true,
        hint: "   ",
        checked: true,
        onChange: noop,
      }),
    );
    const label = view.container.querySelector<HTMLElement>(".dsu-label")!;
    assert.ok(label.classList.contains("dsu-labelMono"));
    const button = view.container.querySelector<HTMLButtonElement>("button")!;
    assert.equal(button.getAttribute("aria-describedby"), null);
    assert.equal(view.container.querySelector(".dsu-srOnly"), null);
    await view.unmount();
  });

  it("打开时按非 Esc 键不关闭", async () => {
    const view = await mount(createElement(InfoTip, { label: "启用", detail: "完整说明" }));
    const btn = view.container.querySelector<HTMLButtonElement>(".dsu-helpBtn")!;
    const tip = view.container.querySelector<HTMLElement>(".dsu-tip")!;
    await click(btn);
    await fire(document, new KeyboardEvent("keydown", { key: "Tab" }));
    assert.equal(tip.hidden, false);
    await view.unmount();
  });

  it("InfoTip compact 标签保留等宽类", async () => {
    const view = await mount(
      createElement(InfoTip, { label: "scrapling_fetch", detail: "说明", compact: true }),
    );
    const label = view.container.querySelector<HTMLElement>(".dsu-label")!;
    assert.ok(label.classList.contains("dsu-labelMono"));
    assert.equal(label.textContent, "scrapling_fetch");
    await view.unmount();
  });

  it("TextField 与 ListField 也把 hint 关联到控件", async () => {
    const view = await mount(
      createElement(
        "div",
        null,
        createElement(TextField, {
          label: "文本",
          hint: "文本提示",
          value: "",
          onChange: noop,
        }),
        createElement(ListField, {
          label: "名单",
          hint: "名单提示",
          value: [],
          onChange: noop,
        }),
      ),
    );
    const controls = [
      view.container.querySelector<HTMLInputElement>('input[id]:not([type="hidden"])')!,
      view.container.querySelector<HTMLInputElement>("input + input"),
    ];
    const inputs = [...view.container.querySelectorAll<HTMLInputElement>("input")];
    for (const input of inputs) {
      assert.ok(input.id !== "");
      assert.equal(input.getAttribute("aria-describedby"), `${input.id}-hint`);
    }
    assert.equal(controls.length, 2);
    await view.unmount();
  });

  it("SelectField 重新打开时优先激活当前选中项", async () => {
    const seen: string[] = [];
    const view = await mount(
      createElement(SelectField, {
        label: "形态",
        value: "b",
        options: [
          { value: "a", label: "甲" },
          { value: "b", label: "乙" },
          { value: "c", label: "丙" },
        ],
        onChange: (value: string): void => {
          seen.push(value);
        },
      }),
    );
    const trigger = view.container.querySelector<HTMLButtonElement>(".dsu-select")!;
    await click(trigger);
    const active = view.container.querySelector<HTMLElement>('[data-active="true"]')!;
    assert.equal(active.textContent, "乙");
    await fire(trigger, new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    assert.deepEqual(seen, ["b"]);
    await view.unmount();
  });

  it.each([
    ["End", "丙"],
    ["Home", "甲"],
  ] as const)("SelectField 关闭态 %s 打开并落到末项/首项", async (key, expected) => {
    const view = await mount(
      createElement(SelectField, {
        label: "形态",
        value: "b",
        options: [
          { value: "a", label: "甲" },
          { value: "b", label: "乙" },
          { value: "c", label: "丙" },
        ],
        onChange: noop,
      }),
    );
    const trigger = view.container.querySelector<HTMLButtonElement>(".dsu-select")!;
    await fire(trigger, new KeyboardEvent("keydown", { key, bubbles: true }));
    const active = view.container.querySelector<HTMLElement>('[data-active="true"]')!;
    assert.equal(active.textContent, expected, key);
    await view.unmount();
  });

  it("SelectField Tab 关闭、焦点移出组件关闭", async () => {
    const view = await mount(
      createElement(SelectField, {
        label: "形态",
        value: "a",
        options: [{ value: "a", label: "甲" }],
        onChange: noop,
      }),
    );
    const trigger = view.container.querySelector<HTMLButtonElement>(".dsu-select")!;
    const wrap = view.container.querySelector<HTMLElement>(".dsu-selectWrap")!;
    const menu = view.container.querySelector<HTMLElement>(".dsu-menu")!;
    await click(trigger);
    await fire(trigger, new KeyboardEvent("keydown", { key: "Tab", bubbles: true }));
    assert.equal(trigger.getAttribute("aria-expanded"), "false");
    await click(trigger);
    await fire(wrap, new FocusEvent("focusout", { bubbles: true, relatedTarget: document.body }));
    assert.equal(trigger.getAttribute("aria-expanded"), "false");
    await click(trigger);
    await fire(wrap, new FocusEvent("focusout", { bubbles: true, relatedTarget: menu }));
    assert.equal(trigger.getAttribute("aria-expanded"), "true");
    await view.unmount();
  });

  it("SelectField 浮层内部滚动不关闭，listbox 带字段名", async () => {
    const view = await mount(
      createElement(SelectField, {
        label: "形态",
        value: "a",
        options: [{ value: "a", label: "甲" }],
        onChange: noop,
      }),
    );
    const trigger = view.container.querySelector<HTMLButtonElement>(".dsu-select")!;
    const menu = view.container.querySelector<HTMLElement>(".dsu-menu")!;
    await click(trigger);
    assert.equal(menu.getAttribute("aria-label"), "形态");
    await fire(menu, new Event("scroll", { bubbles: true }));
    assert.equal(trigger.getAttribute("aria-expanded"), "true");
    await view.unmount();
  });

  it("SelectField 活动项滚进菜单可视区", async () => {
    const view = await mount(
      createElement(SelectField, {
        label: "形态",
        value: "a",
        options: [
          { value: "a", label: "甲" },
          { value: "b", label: "乙" },
          { value: "c", label: "丙" },
        ],
        onChange: noop,
      }),
    );
    const trigger = view.container.querySelector<HTMLButtonElement>(".dsu-select")!;
    const menu = view.container.querySelector<HTMLElement>(".dsu-menu")!;
    await click(trigger);
    const nodes = [...menu.querySelectorAll<HTMLElement>(".dsu-option")];
    Object.defineProperty(nodes[2]!, "offsetTop", { value: 300 });
    Object.defineProperty(nodes[2]!, "offsetHeight", { value: 34 });
    Object.defineProperty(menu, "clientHeight", { value: 280 });
    await fire(trigger, new KeyboardEvent("keydown", { key: "End", bubbles: true }));
    assert.equal(menu.scrollTop, 54);
    menu.scrollTop = 120;
    await fire(trigger, new KeyboardEvent("keydown", { key: "Home", bubbles: true }));
    assert.equal(menu.scrollTop, 0);
    await view.unmount();
  });

  it("SelectField 相同分组分段出现两次也有不同 key", async () => {
    const view = await mount(
      createElement(SelectField, {
        label: "形态",
        value: "a",
        options: [
          { value: "a", label: "甲", group: "G" },
          { value: "b", label: "乙" },
          { value: "c", label: "丙", group: "G" },
        ],
        onChange: noop,
      }),
    );
    const trigger = view.container.querySelector<HTMLButtonElement>(".dsu-select")!;
    await click(trigger);
    const headings = [...view.container.querySelectorAll<HTMLElement>(".dsu-optionGroup")];
    assert.equal(headings.length, 2);
    await view.unmount();
  });

  it("数字草稿不被父组件回写打断，失焦才规范化", async () => {
    const view = await mount(createElement(ControlledNumber));
    const input = view.container.querySelector<HTMLInputElement>("input")!;
    await typeInto(input, "1.");
    assert.equal(input.value, "1.");
    await typeInto(input, "1.5");
    assert.equal(input.value, "1.5");
    await fire(input, new FocusEvent("focusout", { bubbles: true }));
    assert.equal(input.value, "1.5");
    await typeInto(input, "01");
    assert.equal(input.value, "01");
    await fire(input, new FocusEvent("focusout", { bubbles: true }));
    assert.equal(input.value, "1");
    await view.unmount();
  });

  it("step 参与校验：不合步长视为无效", async () => {
    const seen: (number | undefined)[] = [];
    const view = await mount(
      createElement(NumberField, {
        label: "数字",
        value: 1,
        min: 1,
        max: 10,
        step: 0.5,
        invalidHint: "越界",
        onChange: (next: number | undefined): void => {
          seen.push(next);
        },
      }),
    );
    const input = view.container.querySelector<HTMLInputElement>("input")!;
    await typeInto(input, "1.2");
    assert.deepEqual(seen, []);
    assert.equal(input.getAttribute("aria-invalid"), null);
    await fire(input, new FocusEvent("focusout", { bubbles: true }));
    assert.equal(input.getAttribute("aria-invalid"), "true");
    await typeInto(input, "1.5");
    assert.deepEqual(seen, [1.5]);
    assert.equal(input.getAttribute("aria-invalid"), null);
    await view.unmount();
  });

  it("step 无 min 时以 0 为基准，step<=0 不约束", async () => {
    const seen: (number | undefined)[] = [];
    const view = await mount(
      createElement(NumberField, {
        label: "数字",
        value: 0,
        step: 0.5,
        invalidHint: "越界",
        onChange: (next: number | undefined): void => {
          seen.push(next);
        },
      }),
    );
    const input = view.container.querySelector<HTMLInputElement>("input")!;
    await typeInto(input, "0.5");
    assert.deepEqual(seen, [0.5]);
    await view.unmount();
    const seen2: (number | undefined)[] = [];
    const view2 = await mount(
      createElement(NumberField, {
        label: "数字",
        value: 0,
        step: 0,
        invalidHint: "越界",
        onChange: (next: number | undefined): void => {
          seen2.push(next);
        },
      }),
    );
    const input2 = view2.container.querySelector<HTMLInputElement>("input")!;
    await typeInto(input2, "1.5");
    assert.deepEqual(seen2, [1.5]);
    await view2.unmount();
  });

  it("数字失焦不改动空值与越界草稿", async () => {
    const view = await mount(
      createElement(NumberField, {
        label: "数字",
        value: 1,
        min: 1,
        max: 10,
        invalidHint: "越界",
        onChange: noop,
      }),
    );
    const input = view.container.querySelector<HTMLInputElement>("input")!;
    await typeInto(input, "");
    await fire(input, new FocusEvent("focusout", { bubbles: true }));
    assert.equal(input.value, "");
    await typeInto(input, "99");
    await fire(input, new FocusEvent("focusout", { bubbles: true }));
    assert.equal(input.value, "99");
    assert.equal(input.getAttribute("aria-invalid"), "true");
    await view.unmount();
  });

  it("组件禁用时键盘路径也无法打开", async () => {
    const view = await mount(
      createElement(SelectField, {
        label: "形态",
        value: "a",
        options: [{ value: "a", label: "甲" }],
        disabled: true,
        onChange: noop,
      }),
    );
    const trigger = view.container.querySelector<HTMLButtonElement>(".dsu-select")!;
    await fire(trigger, new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    assert.equal(trigger.getAttribute("aria-expanded"), "false");
    await view.unmount();
  });

  it("选项上按下鼠标不转移焦点", async () => {
    const view = await mount(
      createElement(SelectField, {
        label: "形态",
        value: "a",
        options: [{ value: "a", label: "甲" }],
        onChange: noop,
      }),
    );
    const trigger = view.container.querySelector<HTMLButtonElement>(".dsu-select")!;
    const menu = view.container.querySelector<HTMLElement>(".dsu-menu")!;
    await click(trigger);
    const option = menu.querySelector<HTMLButtonElement>(".dsu-option")!;
    trigger.focus();
    await fire(option, new MouseEvent("mousedown", { bubbles: true }));
    assert.equal(document.activeElement, trigger);
    await view.unmount();
  });

  it("样式表限制浮层尺寸并允许内部滚动", () => {
    assert.ok(CARD_UI_CSS.includes("max-height:min(60vh,320px)"));
    assert.ok(CARD_UI_CSS.includes("max-width:min(280px,calc(100vw - 16px))"));
    assert.ok(CARD_UI_CSS.includes("overflow-wrap:anywhere"));
    assert.ok(CARD_UI_CSS.includes(".dsu-tipBody"));
  });
});
