// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import assert from "node:assert/strict";
import { act, createElement } from "react";
import type { ReactElement } from "react";
import {
  Badge,
  Callout,
  DataTable,
  EmptyState,
  Field,
  FieldTwoCol,
  KpiGrid,
  KpiTile,
  LogPanel,
  Meter,
  Section,
  Segmented,
  StatusDot,
  ToolRow,
  ToolRowGrid,
  ToolRowItem,
} from "../lib/card-ui.ts";
import type { CalloutTone } from "../lib/card-ui/callout.ts";
import type { ToolRowValueTone } from "../lib/card-ui/tool-row.ts";
import { renderToStaticMarkup } from "react-dom/server";
import { CARD_UI_CSS } from "../lib/card-ui/styles.ts";
import { click, fire, mount, noop, textOf } from "./card-ui-helpers.ts";

/** 首字母大写（色调 → 类名拼接用）。charAt 在 noUncheckedIndexedAccess 下不产生 undefined。 */
const cap = (tone: string): string => tone.charAt(0).toUpperCase() + tone.slice(1);

/** 纯展示组件的静态渲染：无 hooks 无交互的用例不需要挂载，也就不需要并发 act。 */
function markup(element: ReactElement): string {
  return renderToStaticMarkup(element);
}

/** 动作位的类名：多档用例共用（空位不画 / 只给开关 / 只给动作都要断言它）。 */
const ACTIONS_CLS = "dsu-sectionActions";

const BADGE_TONES = ["neutral", "business", "ok", "warn", "err"] as const;
const DOT_TONES = ["ok", "warn", "err", "mute"] as const;
const CALLOUT_TONES = ["info", "ok", "warn", "err"] as const;
/** 闭集外的语气怎么流进来：调用方把**数据**里的语气直接透传（Insights 的行级语气就是这种形状）。
 *  组件是公开 API，运行期漏进闭集外的值时不能让三个 Record 顺着原型链取到 constructor。 */
const castTone = (tone: string): CalloutTone => tone as CalloutTone;
/** 同样的形状用在 ToolRowItem 的色调上：调用方把数据里的语气直接透传。 */
const castValTone = (tone: string): ToolRowValueTone => tone as ToolRowValueTone;
const METER_TONES = ["business", "ok", "warn"] as const;

const TBL_NUM_CLS = "dsu-tblNum";
const TOOLROW_VAL_CLS = "dsu-toolrowVal";
const TOOLROW_VAL_SEL = ".dsu-toolrowVal";
const TIP_SEL = ".dsu-tblTip";
const ELLIPSIS_SEL = ".dsu-tblEllip";
/** 三条定位用例共用的省略文本：长到必然被裁，且与断言里的读数同源。 */
const ELLIPSIS_TEXT = "/a/very/long/path";
/** 让 happy-dom 里的省略格表现为「真的被裁掉」：组件按 scrollWidth > clientWidth 判是否弹浮层，
 *  happy-dom 不跑布局，两者默认都是 0。 */
function markTruncated(cell: HTMLElement): void {
  Object.defineProperty(cell, "scrollWidth", { value: 400, configurable: true });
  Object.defineProperty(cell, "clientWidth", { value: 260, configurable: true });
}
const ROLE_IMG = 'role="img"';
const ARIA_HIDDEN = 'aria-hidden="true"';

describe("badge 与状态点", () => {
  it("badge 五种色调各渲染对应类名", () => {
    for (const tone of BADGE_TONES) {
      assert.ok(
        markup(createElement(Badge, { tone }, "x")).includes(
          `class="dsu-badge dsu-badge${cap(tone)}"`,
        ),
      );
    }
  });

  it("badge 缺省色调是 neutral，无子节点也渲染", () => {
    const html = markup(createElement(Badge, null));
    assert.ok(html.includes('class="dsu-badge dsu-badgeNeutral"'));
    assert.equal(html, '<span class="dsu-badge dsu-badgeNeutral"></span>');
  });

  it("badge 的子节点是数字 0 时照样渲染，不因假值被吞", () => {
    const html = markup(createElement(Badge, null, 0));
    assert.equal(html, '<span class="dsu-badge dsu-badgeNeutral">0</span>');
  });

  it("badge 可带状态点与 data-field，点的色调独立于底色", () => {
    const html = markup(
      createElement(Badge, { tone: "warn", dot: "warn", field: "cli-badge" }, "版本偏离"),
    );
    assert.ok(html.includes('data-field="cli-badge"'));
    assert.ok(html.includes('class="dsu-dot dsu-dotWarn"'));
    assert.ok(html.endsWith("版本偏离</span>"));
  });

  it("状态点四种色调各渲染对应类名", () => {
    for (const tone of DOT_TONES) {
      assert.ok(
        markup(createElement(StatusDot, { tone })).includes(`class="dsu-dot dsu-dot${cap(tone)}"`),
      );
    }
  });

  it("状态点缺省色调是 mute", () => {
    assert.ok(markup(createElement(StatusDot, null)).includes('class="dsu-dot dsu-dotMute"'));
  });

  it("状态点带 label 时是可读的状态而不是装饰", () => {
    const html = markup(createElement(StatusDot, { tone: "warn", label: "非规范档位形状" }));
    assert.ok(html.includes(ROLE_IMG));
    assert.ok(html.includes('aria-label="非规范档位形状"'));
    assert.ok(html.includes('title="非规范档位形状"'));
    assert.ok(!html.includes("aria-hidden"));
  });

  it("状态点的 label 是空串时仍按装饰处理", () => {
    const html = markup(createElement(StatusDot, { tone: "warn", label: "" }));
    assert.ok(html.includes(ARIA_HIDDEN));
    assert.ok(!html.includes(ROLE_IMG));
    assert.ok(!html.includes("aria-label"));
  });

  it("状态点的 label 只有空白时仍按装饰处理", () => {
    const html = markup(createElement(StatusDot, { tone: "err", label: " \t\n " }));
    assert.ok(html.includes(ARIA_HIDDEN));
    assert.ok(!html.includes(ROLE_IMG));
  });
});

describe("callout", () => {
  it("四种色调各渲染对应类名与图形符号", () => {
    for (const tone of CALLOUT_TONES) {
      const html = markup(createElement(Callout, { tone }, "正文"));
      assert.ok(
        html.includes(`class="dsu-callout dsu-callout${cap(tone)}"`),
        `色调 ${tone} 缺类名`,
      );
      assert.ok(html.includes("dsu-calloutIcon"), `色调 ${tone} 缺图标槽`);
      assert.ok(html.includes("<svg"), `色调 ${tone} 缺图形`);
    }
  });

  it("缺省色调是 info，图标槽不带文字", () => {
    const html = markup(createElement(Callout, null, "正文"));
    assert.ok(html.includes('class="dsu-callout dsu-calloutInfo"'));
    assert.ok(html.includes('class="dsu-calloutIcon"'));
    // 正文自成一格：外壳的直接子节点是「图标槽 + 正文块」两项，文字不会与图标同层参与 flex 布局。
    assert.ok(html.endsWith('<div class="dsu-calloutBody">正文</div></div>'));
  });

  it("闭集外的色调回落到 info，不顺着原型链取到构造器", () => {
    // `"__proto__"` 与 `"constructor"` 是最狠的两个：前者让 className 成对象、后者让图标槽
    // 拿到函数当子节点，React 直接抛 "Objects are not valid as a React child"。
    for (const tone of ["error", "", "WARN", "constructor", "__proto__"]) {
      const html = markup(createElement(Callout, { tone: castTone(tone) }, "正文"));
      assert.ok(html.includes('class="dsu-callout dsu-calloutInfo"'), `色调 ${tone} 未回落到 info`);
      assert.ok(html.includes("<svg"), `色调 ${tone} 丢了图形`);
    }
  });

  it("没有正文时不画外壳（纯空白、true、空数组也算没说）", () => {
    const bodies = [undefined, null, false, "", "   ", "\t\n", true, []];
    for (const children of bodies) {
      assert.equal(markup(createElement(Callout, { tone: "err" }, children)), "");
    }
  });

  it("0 是合法正文，不当成没有正文", () => {
    const html = markup(createElement(Callout, { tone: "warn" }, 0));
    assert.ok(html.includes('class="dsu-callout dsu-calloutWarn"'));
    assert.ok(html.endsWith('<div class="dsu-calloutBody">0</div></div>'));
  });
});

describe("kpi 瓦片", () => {
  it("栅格容器渲染子节点", () => {
    const html = markup(createElement(KpiGrid, null, createElement("span", null, "格")));
    assert.ok(html.includes('class="dsu-kpiGrid"'));
    assert.ok(html.includes(">格</span>"));
  });

  it("只带必填项时可选位都不渲染", () => {
    const html = markup(createElement(KpiTile, { label: "改写次数", value: "128" }));
    assert.ok(html.includes(">改写次数</div>"));
    assert.ok(html.includes(">128</div>"));
    for (const absent of ["dsu-kpiUnit", "dsu-kpiSub", "dsu-kpiDelta"]) {
      assert.ok(!html.includes(absent), `${absent} 不该出现`);
    }
  });

  it("可选位齐全时逐个渲染", () => {
    const html = markup(
      createElement(KpiTile, {
        label: "节省 token",
        value: "46.2",
        unit: "k",
        sub: "窗口内 14 天",
        delta: { direction: "up", text: "↑ 8.4%" },
      }),
    );
    assert.ok(html.includes('>46.2<span class="dsu-kpiUnit">k</span></div>'));
    assert.ok(html.includes('>窗口内 14 天</div><span class="dsu-kpiDelta dsu-kpiDeltaUp">↑ 8.4%'));
  });

  it("下跌增量用下行色", () => {
    const html = markup(
      createElement(KpiTile, {
        label: "改写",
        value: 24,
        delta: { direction: "down", text: "−6" },
      }),
    );
    assert.ok(html.includes('class="dsu-kpiDelta dsu-kpiDeltaDown"'));
  });

  it("count 让数值格带 data-count 与动画目标变量", () => {
    const html = markup(createElement(KpiTile, { label: "改写", value: "128", count: 128 }));
    assert.ok(html.includes('data-count="128"'));
    assert.ok(html.includes("--dsu-count-target:128"));
  });

  it("count 与 unit 同给时计数在前、单位在后", () => {
    // 伪元素 ::after 永远排在子节点之后：动画锚点若挂在 .dsu-kpiValue 上，
    // unit 会先被画出来、计数落在它右边（「128k」变成「k128」）。
    const html = markup(
      createElement(KpiTile, { label: "改写", value: "128", unit: "k", count: 128 }),
    );
    const num = html.indexOf('class="dsu-kpiNum"');
    const unit = html.indexOf('class="dsu-kpiUnit"');
    assert.ok(num > 0 && unit > 0);
    assert.ok(num < unit, "计数锚点必须排在 unit 之前");
    assert.ok(
      !html.includes('class="dsu-kpiValue" data-count'),
      "动画锚点不许挂在 .dsu-kpiValue 上",
    );
  });

  it("不给 count 时不渲染动画锚点", () => {
    const html = markup(createElement(KpiTile, { label: "节省", value: "46.2k" }));
    assert.ok(!html.includes("data-count"));
  });

  // `--dsu-count-target` 在样式表里声明成 `syntax: "<integer>"`：小数、NaN、Infinity 与
  // 超出安全范围的整数都会被 CSS 判非法、回落 initial-value 0，同时原文本被 font-size:0
  // 藏起来——卡片上会印出一个「0」，既不报错也看不出错。这类值必须退回普通文本。
  it("count 不是非负安全整数时不开动画锚点，保留原文本", () => {
    for (const count of [1.5, Number.NaN, Number.POSITIVE_INFINITY, -1, 2 ** 53]) {
      const html = markup(createElement(KpiTile, { label: "改写", value: "x", count }));
      assert.ok(!html.includes("data-count"), `${String(count)} 不该带 data-count`);
      assert.ok(!html.includes("--dsu-count-target"), `${String(count)} 不该带动画变量`);
      assert.ok(html.includes(">x<"), `${String(count)} 仍要把 value 原样渲染出来`);
    }
  });
});

describe("dataTable", () => {
  const columns = [
    { key: "name", label: "命令族", strong: true, mono: true },
    { key: "count", label: "次数", numeric: true },
    { key: "ratio", label: "节省率", numeric: true },
  ];
  const rows = [
    { key: "r1", cells: ["git commit", 412, "62%"] },
    { key: "r2", cells: ["pnpm test", 208] },
  ];

  it("渲染表头与数据行，列修饰各自落类", () => {
    const html = markup(createElement(DataTable, { columns, rows }));
    assert.ok(html.includes('<th scope="col" class="">命令族</th>'));
    assert.ok(html.includes(`<th scope="col" class="${TBL_NUM_CLS}">次数</th>`));
    assert.ok(html.includes('<td class="dsu-tblMono dsu-tblId">git commit</td>'));
    assert.ok(html.includes(`<td class="${TBL_NUM_CLS}">412</td>`));
  });

  it("行数据缺列时该格补空不抛错", () => {
    const html = markup(createElement(DataTable, { columns, rows }));
    assert.ok(
      html.includes(
        '<tr><td class="dsu-tblMono dsu-tblId">pnpm test</td><td class="dsu-tblNum">208</td><td class="dsu-tblNum"></td></tr>',
      ),
    );
  });

  it("foot 与 scroll 可选位生效", () => {
    const html = markup(
      createElement(DataTable, { columns, rows, foot: "窗口 14 天", scroll: true }),
    );
    // 纵向滚动壳只包表体：foot 是常驻口径说明，塞进滚动容器就跟着表体一起滚走。
    assert.ok(html.includes('<div class="dsu-tblWrap"><div class="dsu-tblScroll"><table'));
    assert.ok(html.includes('<div class="dsu-tblFoot">窗口 14 天</div></div>'));
    assert.ok(
      html.includes('</table></div><div class="dsu-tblFoot">窗口 14 天</div>'),
      "口径说明是滚动壳的兄弟节点，不是它的子节点",
    );
  });

  it("caption 只做读屏表名，视觉由 srOnly 隐藏", () => {
    const html = markup(createElement(DataTable, { columns, rows, caption: "跳过原因构成完整表" }));
    assert.ok(html.includes('<caption class="dsu-srOnly">跳过原因构成完整表</caption>'));
    const plain = markup(createElement(DataTable, { columns, rows }));
    assert.ok(!plain.includes("<caption"));
  });

  it("列宽可选：声明时生成 colgroup 并切 fixed 布局，不声明时保持自动布局", () => {
    const auto = markup(createElement(DataTable, { columns, rows }));
    assert.ok(!auto.includes("<colgroup"), "未声明列宽不生成 colgroup");
    assert.ok(!auto.includes("dsu-tblFixed"), "未声明列宽不切 fixed");

    const sized = markup(
      createElement(DataTable, {
        columns: [
          { key: "name", label: "命令族", strong: true, width: 168 },
          { key: "count", label: "次数", numeric: true, width: "6rem" },
          { key: "ratio", label: "节省率", numeric: true },
        ],
        rows,
      }),
    );
    assert.ok(sized.includes("dsu-tblFixed"), "声明列宽后切 fixed 布局");
    assert.ok(
      sized.includes(
        '<colgroup><col style="width:168px"/><col style="width:6rem"/><col/></colgroup>',
      ),
    );
  });

  it("ellipsis 列的字符串格带单行省略、aria-label 全文，悬停弹出全文浮层", async () => {
    const LONG_PATH = "/Users/you/projects/很长的路径/xxx";
    const ellipsisColumns = [{ key: "path", label: "目录", strong: true, ellipsis: true }];
    const ellipsisRows = [{ key: "r1", cells: [LONG_PATH] }];
    const html = markup(
      createElement(DataTable, { columns: ellipsisColumns, rows: ellipsisRows, stickyFirst: true }),
    );
    assert.ok(html.includes('class="dsu-tblEllip"'));
    assert.ok(html.includes(`aria-label="${LONG_PATH}"`));
    assert.ok(!html.includes("dsu-tblTip"), "未悬停时不画浮层");
    const plain = markup(createElement(DataTable, { columns, rows }));
    assert.ok(!plain.includes("dsu-tblEllip"));

    // 悬停浮层：原生 title 在宿主 webview 不渲染，全文由自绘浮层承担（portal 到 body——
    // 冻结列是 sticky 定位元素，格内 fixed 会被它劫持成包含块）。
    // 定位分支按真实布局量：把格子按到视口右缘与底缘，三条钳位路径各走一遍。
    const view = await mount(
      createElement(DataTable, { columns: ellipsisColumns, rows: ellipsisRows }),
    );
    const cell = view.container.querySelector<HTMLElement>(ELLIPSIS_SEL)!;
    markTruncated(cell);
    const realWidth = globalThis.innerWidth;
    const realHeight = globalThis.innerHeight;
    try {
      // 常规位：浮层在格下方，左缘即格子左缘。
      cell.getBoundingClientRect = () =>
        ({ left: 40, right: 300, top: 100, bottom: 130, width: 260, height: 30 }) as DOMRect;
      await fire(cell, new MouseEvent("mouseover", { bubbles: true, clientX: 100, clientY: 110 }));
      const tip = document.body.querySelector<HTMLElement>(TIP_SEL);
      assert.ok(tip !== null, "悬停后出现全文浮层");
      assert.equal(tip.textContent, LONG_PATH);
      assert.ok(tip.style.left === "40px" && tip.style.top === "136px");
      await fire(cell, new MouseEvent("mouseout", { bubbles: true }));
      assert.equal(document.body.querySelector(TIP_SEL), null, "移开后浮层收起");

      // 贴右缘：左缘回收到视口内。
      Object.defineProperty(globalThis, "innerWidth", { value: 420, configurable: true });
      cell.getBoundingClientRect = () =>
        ({ left: 300, right: 400, top: 100, bottom: 130, width: 100, height: 30 }) as DOMRect;
      await fire(cell, new MouseEvent("mouseover", { bubbles: true, clientX: 350, clientY: 110 }));
      assert.equal(
        document.body.querySelector<HTMLElement>(TIP_SEL)?.style.left,
        "52px",
        "贴右缘时左缘回收（420-360-8）",
      );

      // 贴底缘：浮层翻到格子上方（translateY(-100%)）。
      Object.defineProperty(globalThis, "innerHeight", { value: 180, configurable: true });
      await fire(cell, new MouseEvent("mouseover", { bubbles: true, clientX: 350, clientY: 110 }));
      const flipped = document.body.querySelector<HTMLElement>(TIP_SEL);
      assert.ok(flipped !== null);
      assert.equal(flipped.style.top, "94px", "贴底缘时锚在格子上沿");
      assert.equal(flipped.style.transform, "translateY(-100%)");

      // 贴左缘：回收后的左缘为负时再钉到 8px。
      Object.defineProperty(globalThis, "innerWidth", { value: 120, configurable: true });
      cell.getBoundingClientRect = () =>
        ({ left: 2, right: 60, top: 100, bottom: 130, width: 58, height: 30 }) as DOMRect;
      await fire(cell, new MouseEvent("mouseover", { bubbles: true, clientX: 20, clientY: 110 }));
      assert.equal(
        document.body.querySelector<HTMLElement>(TIP_SEL)?.style.left,
        "8px",
        "左缘越出视口时钉在 8px",
      );
    } finally {
      Object.defineProperty(globalThis, "innerWidth", { value: realWidth, configurable: true });
      Object.defineProperty(globalThis, "innerHeight", { value: realHeight, configurable: true });
      // type-escape: 负向用例故意构造不符合静态类型的运行期输入，验证门禁/运行期如实拒绝而不是被类型擦除骗过
      delete (cell as unknown as { getBoundingClientRect?: unknown }).getBoundingClientRect;
      await view.unmount();
    }
  });

  it("没超出一行的格子悬停/聚焦都不弹提示", async () => {
    // 只有真的被裁掉才需要全文：没省略的短命令名悬停时弹一个一模一样的浮层只是噪音。
    const view = await mount(
      createElement(DataTable, {
        columns: [{ key: "path", label: "目录", ellipsis: true }],
        rows: [{ key: "r1", cells: ["/tmp"] }],
      }),
    );
    const cell = view.container.querySelector<HTMLElement>(ELLIPSIS_SEL)!;
    cell.getBoundingClientRect = () =>
      ({ left: 40, right: 300, top: 100, bottom: 130, width: 260, height: 30 }) as DOMRect;
    // happy-dom 不跑布局：scrollWidth/clientWidth 默认都是 0，即「没有溢出」。
    await fire(cell, new MouseEvent("mouseover", { bubbles: true, clientX: 100, clientY: 110 }));
    assert.equal(document.body.querySelector(TIP_SEL), null, "未溢出时鼠标悬停不弹");
    await fire(cell, new FocusEvent("focusin", { bubbles: true }));
    assert.equal(document.body.querySelector(TIP_SEL), null, "未溢出时键盘聚焦也不弹");
    await view.unmount();
  });

  it("列变宽后不再溢出时，已打开的浮层收起", async () => {
    const view = await mount(
      createElement(DataTable, {
        columns: [{ key: "path", label: "目录", ellipsis: true }],
        rows: [{ key: "r1", cells: [ELLIPSIS_TEXT] }],
      }),
    );
    const cell = view.container.querySelector<HTMLElement>(ELLIPSIS_SEL)!;
    markTruncated(cell);
    cell.getBoundingClientRect = () =>
      ({ left: 40, right: 300, top: 100, bottom: 130, width: 260, height: 30 }) as DOMRect;
    try {
      await fire(cell, new MouseEvent("mouseover", { bubbles: true, clientX: 100, clientY: 110 }));
      assert.ok(document.body.querySelector(TIP_SEL) !== null, "溢出时正常弹出");
      Object.defineProperty(cell, "clientWidth", { value: 400, configurable: true });
      await fire(globalThis, new Event("resize"));
      assert.equal(document.body.querySelector(TIP_SEL), null, "不再溢出后收起");
    } finally {
      await view.unmount();
    }
  });

  it("省略格可聚焦：键盘用户也能看到被裁掉的全文", async () => {
    const ellipsisColumns = [{ key: "path", label: "目录", ellipsis: true }];
    const ellipsisRows = [{ key: "r1", cells: [ELLIPSIS_TEXT] }];
    const view = await mount(
      createElement(DataTable, { columns: ellipsisColumns, rows: ellipsisRows }),
    );
    const cell = view.container.querySelector<HTMLElement>(ELLIPSIS_SEL)!;
    markTruncated(cell);
    // 不可聚焦的 span 让键盘用户永远看不到省略内容（WCAG 2.1.1）。
    assert.equal(cell.getAttribute("tabindex"), "0");
    cell.getBoundingClientRect = () =>
      ({ left: 40, right: 300, top: 100, bottom: 130, width: 260, height: 30 }) as DOMRect;
    // React 把 onFocus/onBlur 挂在 focusin/focusout 上（冒泡版），与 field.ts 的用例同一口径。
    await fire(cell, new FocusEvent("focusin", { bubbles: true }));
    assert.ok(document.body.querySelector(TIP_SEL) !== null, "聚焦后弹出全文");
    await fire(cell, new FocusEvent("focusout", { bubbles: true }));
    assert.equal(document.body.querySelector(TIP_SEL), null, "失焦后收起");
    assert.equal(document.body.querySelector(TIP_SEL), null, "失焦后收起");
    await view.unmount();
  });

  it("浮层打开期间滚动会重新定位，不留在旧坐标上", async () => {
    const ellipsisColumns = [{ key: "path", label: "目录", ellipsis: true }];
    const ellipsisRows = [{ key: "r1", cells: [ELLIPSIS_TEXT] }];
    const view = await mount(
      createElement(DataTable, { columns: ellipsisColumns, rows: ellipsisRows }),
    );
    const cell = view.container.querySelector<HTMLElement>(ELLIPSIS_SEL)!;
    markTruncated(cell);
    let bottom = 130;
    cell.getBoundingClientRect = () =>
      ({ left: 40, right: 300, top: bottom - 30, bottom, width: 260, height: 30 }) as DOMRect;
    try {
      await fire(cell, new FocusEvent("focusin", { bubbles: true }));
      assert.equal(document.body.querySelector<HTMLElement>(TIP_SEL)?.style.top, "136px");
      // 表格自己就是滚动容器：键盘聚焦后滚列表，浏览器不保证补发 mouseout，
      // 浮层必须跟着锚点走，否则会与格子脱钩、盖住无关内容。
      // 派发必须走 act：裸 dispatch + `settle()` 只等一个宏任务，React 的更新在机器负载高时
      // 可以晚于那一拍落地（实测全量跑时这条用例读到旧坐标），而 act 返回即已 flush 完。
      bottom = 230;
      await fire(document, new Event("scroll", { bubbles: true }));
      assert.equal(
        document.body.querySelector<HTMLElement>(TIP_SEL)?.style.top,
        "236px",
        "滚动后重新按新矩形落位",
      );
    } finally {
      // 断言失败时也必须把浮层收掉：portal 到 body 的节点会活到用例结束之后，
      // 后续用例的 `body.querySelector(TIP_SEL)` 就会命中这个残骸。
      await fire(cell, new MouseEvent("mouseout", { bubbles: true }));
      await view.unmount();
    }
  });

  it("滚动把格子移出指针下方时浮层收起，不跟着滚动留在页面上", async () => {
    // 悬停后滚动列表，浏览器不保证补发 mouseout：浮层若只按锚点重定位，会一路跟着格子
    // 移到视口外还留着（实测 rtk 页面上能同时堆出十几个）。指针已不在格上时必须主动收起。
    const ellipsisColumns = [{ key: "path", label: "目录", ellipsis: true }];
    const ellipsisRows = [{ key: "r1", cells: [ELLIPSIS_TEXT] }];
    const view = await mount(
      createElement(DataTable, { columns: ellipsisColumns, rows: ellipsisRows }),
    );
    const cell = view.container.querySelector<HTMLElement>(ELLIPSIS_SEL)!;
    markTruncated(cell);
    let top = 100;
    cell.getBoundingClientRect = () =>
      ({ left: 40, right: 300, top, bottom: top + 30, width: 260, height: 30 }) as DOMRect;
    try {
      await fire(cell, new MouseEvent("mouseover", { bubbles: true, clientX: 100, clientY: 110 }));
      assert.ok(document.body.querySelector(TIP_SEL) !== null);
      // 指针在格内移动也要更新最后位置，滚动判据用的是移动后的坐标。
      await fire(cell, new MouseEvent("mousemove", { bubbles: true, clientX: 200, clientY: 120 }));
      top = 300;
      await fire(document, new Event("scroll", { bubbles: true }));
      assert.equal(document.body.querySelector(TIP_SEL), null, "指针已不在格上时收起");
      await fire(document, new Event("scroll", { bubbles: true }));
      assert.equal(document.body.querySelector(TIP_SEL), null, "关闭后滚动不能把它按回打开态");
    } finally {
      await fire(cell, new MouseEvent("mouseout", { bubbles: true }));
      await view.unmount();
    }
  });

  it("关闭后同一拍到达的滚动不会把浮层按回打开态", async () => {
    // 真实浏览器里 mouseout 之后的滚动事件可能在同一批更新提交前到达；滚动回调若只看
    // 已渲染的浮层节点，会把刚 hide 掉的浮层重新 setTip 回来。openRef 在 hide 里同步置 false。
    const ellipsisColumns = [{ key: "path", label: "目录", ellipsis: true }];
    const ellipsisRows = [{ key: "r1", cells: [ELLIPSIS_TEXT] }];
    const view = await mount(
      createElement(DataTable, { columns: ellipsisColumns, rows: ellipsisRows }),
    );
    const cell = view.container.querySelector<HTMLElement>(ELLIPSIS_SEL)!;
    markTruncated(cell);
    cell.getBoundingClientRect = () =>
      ({ left: 40, right: 300, top: 100, bottom: 130, width: 260, height: 30 }) as DOMRect;
    try {
      await fire(cell, new MouseEvent("mouseover", { bubbles: true, clientX: 100, clientY: 110 }));
      assert.ok(document.body.querySelector(TIP_SEL) !== null);
      await act(async () => {
        cell.dispatchEvent(
          new MouseEvent("mouseout", { bubbles: true, relatedTarget: document.body }),
        );
        document.dispatchEvent(new Event("scroll", { bubbles: true }));
      });
      assert.equal(document.body.querySelector(TIP_SEL), null);
    } finally {
      await fire(cell, new MouseEvent("mouseout", { bubbles: true }));
      await view.unmount();
    }
  });

  it("浮层还没量到尺寸（offsetWidth/Height 为 0）时按兜底尺寸落位", async () => {
    // 打开的那一轮浮层刚 portal 出去，样式还没生效/布局还没跑，量到的是 0。此时拿 0 去算钳位
    // 会让浮层左缘钉在最左、翻转判据永远为假；必须回落到 TIP_MAX_WIDTH / TIP_EST_HEIGHT。
    const ellipsisColumns = [{ key: "path", label: "目录", ellipsis: true }];
    const ellipsisRows = [{ key: "r1", cells: [ELLIPSIS_TEXT] }];
    const view = await mount(
      createElement(DataTable, { columns: ellipsisColumns, rows: ellipsisRows }),
    );
    const cell = view.container.querySelector<HTMLElement>(ELLIPSIS_SEL)!;
    markTruncated(cell);
    cell.getBoundingClientRect = () =>
      ({ left: 40, right: 300, top: 100, bottom: 130, width: 260, height: 30 }) as DOMRect;
    const realWidth = globalThis.innerWidth;
    const realHeight = globalThis.innerHeight;
    // 视口只比兜底宽度宽一点点：只要宽度被当成 0，右缘钳位就退化成「视口-8」，读数对不上。
    Object.defineProperty(globalThis, "innerWidth", { value: 400, configurable: true });
    Object.defineProperty(globalThis, "innerHeight", { value: 600, configurable: true });
    try {
      await fire(cell, new MouseEvent("mouseover", { bubbles: true, clientX: 100, clientY: 110 }));
      const tip = document.body.querySelector<HTMLElement>(TIP_SEL)!;
      // happy-dom 不跑布局，offsetWidth/offsetHeight 天然是 0——正是这条回落路径。
      assert.equal(tip.offsetWidth, 0, "前提：量不到真实宽度");
      assert.equal(tip.style.left, "32px", "按 360 宽钳位：400-8-360=32，把 40 的左缘收进来");
      // 高度按 72 估算：130+6+72 > 592 为假，所以不翻转，top = bottom+6。
      assert.equal(tip.style.top, "136px");
      assert.equal(tip.style.transform, "", "兜底高度下不翻转");
      // 量到真实尺寸之后必须改用真实值：100 宽在 200 视口里放得下（不钳到 8），
      // 500 高则让翻转判据成立（按 72 估算不会翻）。两处读数各由一段常量分叉。
      Object.defineProperty(tip, "offsetWidth", { value: 100, configurable: true });
      Object.defineProperty(tip, "offsetHeight", { value: 500, configurable: true });
      await fire(document, new Event("scroll", { bubbles: true }));
      assert.equal(tip.style.left, "40px", "真实宽度放得下时跟锚点左缘");
      assert.equal(tip.style.top, "508px", "翻转后 top 是浮层底边：高度 + 留白");
      assert.equal(tip.style.transform, "translateY(-100%)");
      await fire(cell, new MouseEvent("mouseout", { bubbles: true }));
    } finally {
      Object.defineProperty(globalThis, "innerWidth", { value: realWidth, configurable: true });
      Object.defineProperty(globalThis, "innerHeight", { value: realHeight, configurable: true });
      // type-escape: 负向用例故意构造不符合静态类型的运行期输入，验证门禁/运行期如实拒绝而不是被类型擦除骗过
      delete (cell as unknown as { getBoundingClientRect?: unknown }).getBoundingClientRect;
      await view.unmount();
    }
  });

  it("纵向滚动的表格预留滚动条槽位", () => {
    // 表体有无纵向滚动条时，`clientWidth` 必须一致；否则列宽会在 9px 的两种状态间跳。
    // CSS 的 `scrollbar-gutter:stable` 是这条口径的承重件，不能只靠浏览器默认的 overlay 滚条。
    assert.match(
      CARD_UI_CSS,
      /\.dsu-tblScroll\{[^}]*scrollbar-gutter:stable/u,
      "滚动表体必须预留滚动条槽位",
    );
    // 只留槽位还不够：槽位会露出卡片底色，让表头看起来被截断。
    // 表头最后一格用绝对定位补上槽位宽度，滚动条压在上面时才不会出现白色缺口。
    assert.match(
      CARD_UI_CSS,
      /\.dsu-tblScroll thead th:last-child\{[^}]*box-shadow:9px 0 0 var\(--dsu-tile\)/u,
      "滚动表头的槽位必须补成表头底色，且不能撑出横向滚动",
    );
    assert.match(
      CARD_UI_CSS,
      /\.dsu-tblScroll tbody td:last-child\{[^}]*box-shadow:9px 0 0 var\(--dsu-surface\)/u,
      "滚动表体的槽位必须补成行底色，且不能撑出横向滚动",
    );
  });

  it("浮层钳位用的宽度就是样式表声明的 max-width", async () => {
    // 两处各写一遍，CSS 一改 JS 钳位就静默失准，浮层会溢出视口。这里先从样式表反读那个数，
    // 再跑一次真实定位：视口只比它宽一点点，右缘钳位的结果必须是「视口 - 留白 - max-width」。
    // 若 JS 侧的常量与 CSS 分叉，读数就会差出那段差值。
    const declared = /\.dsu-tblTip\{[^}]*max-width:(?<px>\d+)px/u.exec(CARD_UI_CSS)?.groups?.["px"];
    assert.ok(declared !== undefined, "样式表里必须显式写出浮层最大宽度");
    const maxWidth = Number(declared);
    const viewport = maxWidth + 40;
    const realWidth = globalThis.innerWidth;
    const view = await mount(
      createElement(DataTable, {
        columns: [{ key: "path", label: "目录", ellipsis: true }],
        rows: [{ key: "r1", cells: ["/x"] }],
      }),
    );
    const cell = view.container.querySelector<HTMLElement>(ELLIPSIS_SEL)!;
    markTruncated(cell);
    try {
      Object.defineProperty(globalThis, "innerWidth", { value: viewport, configurable: true });
      // 锚点远在右侧：不钳位的话浮层会整个探出视口。
      cell.getBoundingClientRect = () =>
        ({
          left: viewport - 20,
          right: viewport,
          top: 100,
          bottom: 130,
          width: 20,
          height: 30,
        }) as DOMRect;
      await fire(
        cell,
        new MouseEvent("mouseover", { bubbles: true, clientX: viewport - 10, clientY: 110 }),
      );
      assert.equal(
        document.body.querySelector<HTMLElement>(TIP_SEL)?.style.left,
        `${viewport - 8 - maxWidth}px`,
        "右缘钳位用的是样式表声明的那个宽度",
      );
      await fire(cell, new MouseEvent("mouseout", { bubbles: true }));
    } finally {
      Object.defineProperty(globalThis, "innerWidth", { value: realWidth, configurable: true });
      await view.unmount();
    }
  });

  it("stickyFirst 冻结首列", () => {
    const html = markup(createElement(DataTable, { columns, rows, stickyFirst: true }));
    assert.ok(html.includes('class="dsu-tbl dsu-tblSticky"'));
    const plain = markup(createElement(DataTable, { columns, rows }));
    assert.ok(plain.includes('class="dsu-tbl"'));
    assert.ok(!plain.includes("dsu-tblSticky"));
  });

  it("无 foot 无 scroll 时两者都不出现", () => {
    const html = markup(createElement(DataTable, { columns, rows }));
    assert.ok(html.includes('<div class="dsu-tblWrap">'));
    assert.ok(!html.includes("dsu-tblScroll"));
    assert.ok(!html.includes("dsu-tblFoot"));
    assert.ok(html.includes('<div class="dsu-tblWrap"><table'), "不滚动时表直接挂在 wrap 里");
  });

  it("空行带 empty 节点时只渲染空态", () => {
    const html = markup(
      createElement(DataTable, {
        columns,
        rows: [],
        empty: createElement("div", { className: "dsu-empty" }, "没有数据"),
      }),
    );
    assert.ok(!html.includes("<table"));
    assert.ok(html.includes(">没有数据</div></div>"));
  });

  it("空行无 empty 节点时整块不渲染", () => {
    assert.equal(markup(createElement(DataTable, { columns, rows: [] })), "");
  });
});

describe("meter 量条", () => {
  it("缺省标签按百分比显示", () => {
    const html = markup(createElement(Meter, { ratio: 0.256 }));
    assert.ok(html.includes('class="dsu-meterFill" style="width:26%"'));
    assert.ok(html.includes('<span class="dsu-meterNum">26%</span>'));
  });

  it("自定义标签与三种色调", () => {
    for (const tone of METER_TONES) {
      const html = markup(createElement(Meter, { ratio: 0.5, label: "62%", tone }));
      const fillCls =
        tone === "business" ? "dsu-meterFill" : `dsu-meterFill dsu-meterFill${cap(tone)}`;
      assert.ok(html.includes(`class="${fillCls}" style="width:50%"`), `色调 ${tone} 缺类名`);
      assert.ok(html.includes(">62%</span>"));
    }
  });

  it("非法与越界比例一律钳回 0–1", () => {
    assert.ok(markup(createElement(Meter, { ratio: Number.NaN })).includes("width:0%"));
    assert.ok(markup(createElement(Meter, { ratio: -0.4 })).includes("width:0%"));
    assert.ok(markup(createElement(Meter, { ratio: 1.7 })).includes("width:100%"));
  });
});

describe("日志面板", () => {
  const ACTION = ".dsu-logAction";
  const ACTIONS = ".dsu-logActions";
  const OCR_VERSION = "ocr version";

  it("头部带状态点、说明与动作，动作可点击", async () => {
    const onCopy = vi.fn<() => void>();
    const view = await mount(
      createElement(
        LogPanel,
        {
          label: "重建作业 #a3f2",
          tone: "ok",
          actions: [{ id: "copy-external", label: "复制", onClick: onCopy }],
        },
        "第 1 行",
      ),
    );
    assert.ok(view.container.querySelector(".dsu-dotOk"));
    assert.equal(textOf(view.container, ".dsu-logHead"), "重建作业 #a3f2复制");
    await click(view.container.querySelector(ACTION)!);

    expect(onCopy).toHaveBeenCalledExactlyOnceWith(expect.anything());

    assert.equal(textOf(view.container, ".dsu-logBody"), "第 1 行");
    await view.unmount();
  });

  it("命令型输出在头部给复制动作，复制成功后换成已复制", async () => {
    const writeText = vi.fn<(text: string) => Promise<void>>().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    try {
      const command = "dsh-scrapling setup --feature browser --apply";
      const view = await mount(
        createElement(
          LogPanel,
          {
            label: "安装命令",
            copyText: command,
            copyLabel: "复制",
            copiedLabel: "已复制",
          },
          command,
        ),
      );
      assert.equal(textOf(view.container, ACTIONS), "复制");
      await click(view.container.querySelector(ACTION)!);

      expect(writeText).toHaveBeenCalledExactlyOnceWith(command);

      assert.equal(textOf(view.container, ACTIONS), "已复制");
      await view.unmount();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("没有剪贴板时复制动作不谎报成功", async () => {
    vi.stubGlobal("navigator", {});
    try {
      const command = OCR_VERSION;
      const view = await mount(
        createElement(
          LogPanel,
          { label: "命令", copyText: command, copyLabel: "复制", copiedLabel: "已复制" },
          command,
        ),
      );
      await click(view.container.querySelector(ACTION)!);
      assert.equal(textOf(view.container, ACTIONS), "复制");
      await view.unmount();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("剪贴板拒绝时保持复制标签", async () => {
    const writeText = vi
      .fn<(text: string) => Promise<void>>()
      .mockRejectedValue(new Error("denied"));
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    try {
      const command = OCR_VERSION;
      const view = await mount(
        createElement(
          LogPanel,
          { label: "命令", copyText: command, copyLabel: "复制", copiedLabel: "已复制" },
          command,
        ),
      );
      await click(view.container.querySelector(ACTION)!);
      await Promise.resolve();
      assert.equal(textOf(view.container, ACTIONS), "复制");
      await view.unmount();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("没有 copiedLabel 时沿用 copyLabel，不凭空造词", async () => {
    const writeText = vi.fn<(text: string) => Promise<void>>().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    try {
      const command = OCR_VERSION;
      const view = await mount(
        createElement(LogPanel, { label: "命令", copyText: command, copyLabel: "COPY" }, command),
      );
      await click(view.container.querySelector(ACTION)!);
      assert.equal(textOf(view.container, ACTIONS), "COPY");
      await view.unmount();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("换一段命令时「已复制」撤回，不对新命令谎报", async () => {
    const writeText = vi.fn<(text: string) => Promise<void>>().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    try {
      const first = "dsh-scrapling setup --feature browser";
      const view = await mount(
        createElement(
          LogPanel,
          { label: "命令", copyText: first, copyLabel: "复制", copiedLabel: "已复制" },
          first,
        ),
      );
      await click(view.container.querySelector(ACTION)!);
      assert.equal(textOf(view.container, ACTIONS), "已复制");
      const second = "zg --rebuild";
      await view.render(
        createElement(
          LogPanel,
          { label: "命令", copyText: second, copyLabel: "复制", copiedLabel: "已复制" },
          second,
        ),
      );
      assert.equal(textOf(view.container, ACTIONS), "复制", "换了命令就不能还挂着上一段的已复制");
      await view.unmount();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("复制动作换了标签也不换实例：焦点留在那颗按钮上", async () => {
    // key 里拼 label 时，点一次复制（标签变「已复制」）就换一个 button：旧节点连同焦点一起
    // 被卸载，`document.activeElement` 掉回 body，Tab 序列从头开始。
    const writeText = vi.fn<(text: string) => Promise<void>>().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    try {
      const command = OCR_VERSION;
      const view = await mount(
        createElement(
          LogPanel,
          { label: "命令", copyText: command, copyLabel: "复制", copiedLabel: "已复制" },
          command,
        ),
      );
      const before = view.container.querySelector<HTMLButtonElement>(ACTION)!;
      before.focus();
      await click(before);
      const after = view.container.querySelector<HTMLButtonElement>(ACTION)!;
      assert.equal(after.textContent, "已复制", "标签要换");
      assert.equal(before === after, true, "换标签不能把 button 也换掉");
      assert.equal(document.activeElement === after, true, "焦点要留在那颗按钮上");
      await view.unmount();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("两个同名动作不会撞成重复 key", () => {
    // 只用 label 当 key 时，两个「重试」会撞 key，React 复用错实例、点击落到另一个按钮上。
    const html = markup(
      createElement(LogPanel, {
        label: "作业",
        actions: [
          { id: "retry-a", label: "重试", onClick: noop },
          { id: "retry-b", label: "重试", onClick: noop },
        ],
      }),
    );
    assert.equal(html.split(">重试</button>").length - 1, 2);
  });

  it("无动作时动作区不渲染", () => {
    const html = markup(createElement(LogPanel, { label: "输出" }, "正文"));
    assert.ok(html.includes('class="dsu-logHead"'));
    assert.ok(!html.includes("dsu-logActions"));
  });

  it("semanticLines 只给可识别的状态行上色，不动正文", () => {
    const html = markup(
      createElement(
        LogPanel,
        { label: "作业", semanticLines: true },
        "roots: 3 个工作区已登记\n[12:04:16] 跳过 node_modules\nERROR: zg exited\n普通一行",
      ),
    );
    assert.ok(html.includes('class="dsu-logOk"'));
    assert.ok(html.includes('class="dsu-logWarn"'));
    assert.ok(html.includes('class="dsu-logErr"'));
    assert.ok(!html.includes('class="dsu-logOk">普通一行'));
    assert.ok(html.includes("普通一行"));
  });

  it("semanticLines 不把路径里的 error 当成失败", () => {
    const html = markup(
      createElement(
        LogPanel,
        { label: "路径", semanticLines: true },
        "/tmp/error.log\n/var/log/warnings",
      ),
    );
    assert.ok(!html.includes("dsu-logErr"));
    assert.ok(!html.includes("dsu-logWarn"));
  });

  it("semanticLines 关闭时不把命令原文按关键词染色", () => {
    const html = markup(createElement(LogPanel, { label: "命令" }, "echo error > error.log"));
    assert.ok(!html.includes("dsu-logErr"));
  });

  it("头部三项全缺省时不渲染头部（空串与纯空白标签也算缺省）", () => {
    const html = markup(createElement(LogPanel, null, "只有正文"));
    assert.ok(!html.includes("dsu-logHead"));
    assert.ok(html.includes('<pre class="dsu-logBody">只有正文</pre>'));
    // `label=""` 与 `label="   "` 会渲染成空文本，头部只剩一颗 8px 的灰点与两条 padding：
    // 判据走 hasContent 之后与「没给」同解，不再画那条没有字的横线。
    for (const label of ["", "   ", "\t\n"]) {
      assert.ok(!markup(createElement(LogPanel, { label }, "正文")).includes("dsu-logHead"));
    }
  });
});

describe("分段页签", () => {
  const options = [
    { value: "prefix", label: "命令改写" },
    { value: "pipe", label: "结果压缩" },
  ];

  it("渲染选项并标出选中项", () => {
    const html = markup(
      createElement(Segmented, { options, value: "pipe", onChange: noop, ariaLabel: "形态" }),
    );
    assert.ok(html.includes('role="group"'));
    assert.ok(html.includes('aria-label="形态"'));
    assert.ok(html.includes('aria-pressed="false" data-value="prefix"'));
    assert.ok(html.includes('aria-pressed="true" data-value="pipe"'));
    // 这排按钮没有对应面板，不该冒充 tabs：读屏会宣布「选项卡」却找不到内容。
    assert.ok(!html.includes('role="tab'));
    assert.ok(html.includes(">命令改写</button>"));
    assert.ok(html.includes(">结果压缩</button>"));
  });

  it("点击选项回调对应值", async () => {
    const onChange = vi.fn<(next: string) => void>();
    const view = await mount(createElement(Segmented, { options, value: "prefix", onChange }));
    await click(view.container.querySelector("[data-value='pipe']")!);
    // 点已选中项不发第二次：下游常把它直接接到重新拉取上。
    await click(view.container.querySelector("[data-value='prefix']")!);

    expect(onChange).toHaveBeenCalledExactlyOnceWith("pipe");

    await view.unmount();
  });

  it("选项标签为空时补 aria-label=值，不给读屏留一颗没有名字的按钮", () => {
    // 空 label 的按钮在 axe 里是 button-name critical：读屏只念「按钮」。消费方的标签来自
    // 宿主 locale（缺键回 key 本身），当前触发不到；这里是防「上游给空串」的防线。
    const html = markup(
      createElement(Segmented, {
        options: [
          { value: "pipe", label: "" },
          { value: "prefix", label: "命令改写" },
        ],
        value: "pipe",
        onChange: noop,
      }),
    );
    assert.ok(html.includes('aria-label="pipe"'), "空标签的按钮要拿值兜底");
    assert.ok(!html.includes('aria-label="命令改写"'), "有文案的按钮不写多余的名字");
  });

  it("组名是空串或纯空白时不写空 aria-label", () => {
    for (const ariaLabel of ["", "   "]) {
      const html = markup(
        createElement(Segmented, { options, value: "prefix", onChange: noop, ariaLabel }),
      );
      assert.ok(html.includes('role="group"'));
      assert.ok(!html.includes("aria-label"));
    }
  });
});

describe("空态", () => {
  const EMPTY_ICON = 'class="dsu-emptyIcon"';
  const EMPTY_TITLE = '<span class="dsu-emptyTitle">窗口内没有数据</span>';

  it("图标、标题与正文都渲染", () => {
    const html = markup(createElement(EmptyState, { title: "窗口内没有数据" }, "调整范围后重试"));
    assert.ok(html.includes(EMPTY_ICON));
    assert.ok(html.includes(EMPTY_TITLE));
    assert.ok(html.includes('<div class="dsu-emptyBody">调整范围后重试</div>'));
  });

  it("只有正文时仍带空托盘图标，不渲染标题位", () => {
    const html = markup(createElement(EmptyState, null, "暂无数据"));
    assert.ok(html.includes(EMPTY_ICON));
    assert.ok(!html.includes("dsu-emptyTitle"));
    assert.ok(html.includes('<div class="dsu-emptyBody">暂无数据</div>'));
  });

  it("正文容器是 div，块级元素能合法嵌进来", () => {
    // 调用方会把段落、列表当正文传：`span` 里套 `p`/`div`/`ul` 是非法嵌套。
    const html = markup(
      createElement(
        EmptyState,
        { title: "窗口内没有数据" },
        createElement("p", null, "调整范围后重试"),
      ),
    );
    assert.ok(html.includes('<div class="dsu-emptyBody"><p>调整范围后重试</p></div>'));
    assert.ok(!html.includes('<span class="dsu-emptyBody"'));
  });

  it("标题是空串或纯空白时不留空的标题位", () => {
    // 判据是 `!== undefined` 时，`title=""` 会留下一个高度 0、margin-bottom 4px 的节点。
    for (const title of ["", "   ", "\t\n"]) {
      const html = markup(createElement(EmptyState, { title }, "调整范围后重试"));
      assert.ok(!html.includes("dsu-emptyTitle"), `标题 ${JSON.stringify(title)} 仍留了标题位`);
    }
  });

  it("没有可读文本时整条不画，不留一颗 aria-hidden 图标", () => {
    // 只有图标时读屏用户什么都听不到；动态播报由调用方用 role=status 负责。
    // `true` 与纯空白串同样算「没说」：前者被 React 渲染成空注释、后者读屏读不出任何字，
    // 两者都只会在空态里留下一颗 aria-hidden 图标。
    for (const children of [undefined, null, false, true, "", "   ", "\t\n", []]) {
      assert.equal(markup(createElement(EmptyState, null, children)), "");
      assert.equal(markup(createElement(EmptyState, { title: "  " }, children)), "");
    }
  });

  it("正文是 0 或 false 之外的假值时仍照画", () => {
    // `0` 是合法正文（计数类空态会走到）；`false` / `true` / `null` / `undefined` / 空白串才是「没说」。
    const html = markup(createElement(EmptyState, { title: "窗口内没有数据" }, 0));
    assert.ok(html.includes('<div class="dsu-emptyBody">0</div>'));
  });

  it("正文是数组时按元素递归判有没有可读内容", () => {
    // 调用方常写 `{cond && <p/>}{text}` 这种形状，拼出来就是数组；`[false]` 与 `[]` 一样不能说。
    assert.equal(markup(createElement(EmptyState, null, [false, null])), "");
    const html = markup(createElement(EmptyState, null, [false, "调整范围后重试"]));
    assert.ok(html.includes('<div class="dsu-emptyBody">调整范围后重试</div>'));
  });

  it("只有标题时不渲染正文位", () => {
    const html = markup(createElement(EmptyState, { title: "窗口内没有数据" }));
    assert.ok(html.includes(EMPTY_ICON));
    assert.ok(html.includes(EMPTY_TITLE));
    assert.ok(!html.includes("dsu-emptyBody"));
  });

  it("plain 只去掉底色，图标与文案照旧", () => {
    const html = markup(createElement(EmptyState, { title: "窗口内没有数据", plain: true }));
    assert.ok(html.includes('class="dsu-empty dsu-emptyPlain"'));
    assert.ok(html.includes(EMPTY_ICON));
    assert.ok(html.includes(EMPTY_TITLE));
  });
});

describe("工具行", () => {
  it("头部状态点、名称、徽章、相位与脚部动作齐全", async () => {
    const urlItem = createElement(ToolRowItem, { label: "URL", value: "https://example.com" });
    const noteItem = createElement(ToolRowItem, { label: "说明", value: "要求登录", tone: "warn" });
    const grid = createElement(ToolRowGrid, null, urlItem, noteItem);
    const badge = createElement(Badge, { tone: "warn" }, "403");
    const foot = createElement("button", { type: "button" }, "查看轨迹");
    const row = createElement(
      ToolRow,
      { name: "scrape_get", tone: "warn", phase: "result", badge, foot },
      grid,
    );
    const view = await mount(row);
    assert.ok(view.container.querySelector(".dsu-dotWarn"));
    assert.equal(textOf(view.container, ".dsu-toolrowName"), "scrape_get");
    assert.equal(textOf(view.container, ".dsu-toolrowPhase"), "result");
    assert.equal(view.container.querySelectorAll(".dsu-badge").length, 1);
    assert.equal(view.container.querySelectorAll(".dsu-toolrowKey").length, 2);
    assert.ok(
      view.container.querySelectorAll(TOOLROW_VAL_SEL)[1]!.classList.contains("dsu-toolrowValWarn"),
    );
    assert.equal(textOf(view.container, ".dsu-toolrowFoot"), "查看轨迹");
    await view.unmount();
  });

  it('闭集外的色调回落到主文字色，不拼出 class="undefined"', async () => {
    // tone 可能来自数据（Insights 的行级语气就是这样透传进来的）：裸索引 Record 会让
    // 越界值取到 undefined，className 整块丢失，值也跟着变成无样式。
    const bogus = createElement(ToolRowItem, {
      label: "怪值",
      value: "x",
      tone: castValTone("broken"),
    });
    const view = await mount(createElement(ToolRowGrid, null, bogus));
    assert.equal(view.container.querySelector(TOOLROW_VAL_SEL)?.className, TOOLROW_VAL_CLS);
    await view.unmount();
  });

  it("缺省色调的状态点与键值都走中性色", async () => {
    const hitItem = createElement(ToolRowItem, { label: "命中数", value: 3 });
    const errItem = createElement(ToolRowItem, { label: "错误", value: "超时", tone: "err" });
    const grid = createElement(ToolRowGrid, null, hitItem, errItem);
    const row = createElement(ToolRow, { name: "curl_html" }, grid);
    const view = await mount(row);
    assert.equal(view.container.querySelector(".dsu-dot")?.className, "dsu-dot dsu-dotMute");
    assert.equal(view.container.querySelector(".dsu-toolrowPhase"), null);
    assert.equal(view.container.querySelector(".dsu-toolrowFoot"), null);
    assert.equal(view.container.querySelector(TOOLROW_VAL_SEL)?.className, TOOLROW_VAL_CLS);
    assert.ok(
      view.container.querySelectorAll(TOOLROW_VAL_SEL)[1]!.classList.contains("dsu-toolrowValErr"),
    );
    await view.unmount();
  });
});

describe("双列字段栅格", () => {
  it("渲染栅格容器与子字段", () => {
    const html = markup(
      createElement(FieldTwoCol, null, createElement(Field, { label: "续跑延迟" }, null)),
    );
    assert.ok(html.includes('class="dsu-fieldCols"'));
    assert.ok(html.includes('class="dsu-field"'));
  });
});

describe("section 计数与动作位", () => {
  it("count 渲染业务色徽章，actions 渲染右侧动作位", () => {
    const refresh = createElement("button", { type: "button" }, "刷新");
    const html = markup(
      createElement(
        Section,
        { title: "429 重试策略", count: "4 Provider", actions: refresh },
        createElement("div", { className: "dsu-sectionChild" }, "字段"),
      ),
    );
    assert.ok(html.includes('<h2 class="dsu-sectionTitle">429 重试策略</h2>'));
    assert.ok(html.includes('class="dsu-badge dsu-badgeBusiness">4 Provider'));
    assert.ok(html.includes(`class="${ACTIONS_CLS}"><button type="button">刷新</button>`));
  });

  it("缺省不渲染计数与动作位", () => {
    const html = markup(createElement(Section, { title: "门禁" }));
    assert.ok(html.includes('<h2 class="dsu-sectionTitle">门禁</h2>'));
    assert.ok(!html.includes("dsu-badge"));
    assert.ok(!html.includes(ACTIONS_CLS));
  });

  it('空白的 count 不画空胶囊，仍保留 "0" 这种合法计数', () => {
    // `count="   "` 曾经画出一枚 20×4 的可见空胶囊（正常徽章 27×22）：判据是 `!== undefined`。
    for (const count of ["", "   ", "\t\n"]) {
      const html = markup(createElement(Section, { title: "门禁", count }));
      assert.ok(!html.includes("dsu-badge"), `count ${JSON.stringify(count)} 仍画了徽章`);
    }
    const zero = markup(createElement(Section, { title: "门禁", count: "0" }));
    assert.ok(zero.includes('class="dsu-badge dsu-badgeBusiness">0'), 'count "0" 是合法计数');
  });

  it("空的 toggle / actions 不建空动作位，也不吃掉标题的 8px 宽度", () => {
    // 空节点仍会占掉 `.dsu-sectionHead` 的 8px gap：长标题在传了空位时少 8px 可用宽度
    // （200px 容器实测 h2 从 200 掉到 192）。`false` / `null` / `""` / 纯空白都算「没给」。
    for (const empty of [false, null, "", "   ", undefined] as const) {
      const html = markup(createElement(Section, { title: "门禁", toggle: empty, actions: empty }));
      assert.ok(!html.includes(ACTIONS_CLS), `${String(empty)} 仍建了空动作位`);
      assert.ok(html.includes('<h2 class="dsu-sectionTitle">门禁</h2>'));
    }
    // 只要有一位说得出话，动作位照画，另一位缺席不影响。
    const toggleOnly = markup(
      createElement(Section, {
        title: "门禁",
        toggle: createElement("button", { type: "button" }, "开关"),
      }),
    );
    assert.ok(toggleOnly.includes(ACTIONS_CLS));
    const actionsOnly = markup(
      createElement(Section, {
        title: "门禁",
        actions: createElement("button", { type: "button" }, "刷新"),
      }),
    );
    assert.ok(actionsOnly.includes(ACTIONS_CLS));
  });
});

describe("savebar 面板顺序", () => {
  it("状态在最前，撤销在保存之前", async () => {
    const { SaveBar } = await import("../lib/card-ui.ts");
    const view = await mount(
      createElement(SaveBar, {
        dirty: true,
        busy: false,
        writable: true,
        error: null,
        saveLabel: "保存",
        savingLabel: "保存中",
        revertLabel: "撤销",
        dirtyLabel: "已修改",
        cleanLabel: "一致",
        readOnlyLabel: "只读",
        onSave: noop,
        onDiscard: noop,
      }),
    );
    const order = Array.from(
      view.container.querySelectorAll<HTMLElement>("[data-field], .dsu-status, .dsu-dirtyPill"),
      (node) => node.dataset["field"] ?? "status",
    );
    assert.deepEqual(order, ["status", "discard", "save"]);
    const info = view.container.querySelector<HTMLElement>(".dsu-saveInfo");
    assert.ok(info);
    assert.equal(info.textContent, "已修改");
    assert.equal(info.querySelector("button"), null);
    // 同 statusBar 那条：DOM 节点不进 assert.equal，只比布尔值，避免失败路径序列化整棵节点图。
    assert.equal(view.container.querySelector(".dsu-savebar")?.firstElementChild === info, true);
    await view.unmount();
  });
});
