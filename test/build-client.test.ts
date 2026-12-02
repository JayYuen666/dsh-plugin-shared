import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { buildClient } from "../build-client.mjs";
import { CARD_UI_CSS } from "../lib/card-ui/styles.ts";
import type { TipPlacement } from "../lib/client-entry.ts";

const CLIENT_SURFACE = [
  "CARD_UI_CSS",
  "CARD_UI_STYLE_ID",
  "Badge",
  "Callout",
  "CardForm",
  "DataTable",
  "EmptyState",
  "Field",
  "FieldGrid",
  "FieldLabel",
  "FieldTwoCol",
  "InfoTip",
  "KpiGrid",
  "KpiTile",
  "ListField",
  "LogPanel",
  "Meter",
  "NumberField",
  "ProgressBar",
  "SaveBar",
  "Section",
  "Segmented",
  "SelectField",
  "StatusBar",
  "StatusDot",
  "TextField",
  "ToggleField",
  "ToolRow",
  "ToolRowGrid",
  "ToolRowItem",
  "ensureCardUiCss",
  "splitHint",
  "useInvalidFields",
  "withInvalidField",
  "diffTouched",
  "claimApply",
  "fieldOf",
  "isRecord",
  "errorText",
  "clampInt",
  "raceTimeout",
  "parseOrThrow",
  "remoteMounterOf",
];

describe("shared 客户端行", () => {
  it("入口自己导出 Cordis 插件接口与全部客户端具名", async () => {
    const mod = (await import("../lib/client-entry.ts")) as Record<string, unknown>;

    expect(mod["name"]).toBe("@jayyuen66/dsh-plugin-shared");
    expect(mod["apply"]).toBeTypeOf("function");

    const missing = CLIENT_SURFACE.filter((name) => mod[name] === undefined);

    expect(missing).toStrictEqual([]);
  });

  it("两个入口的 apply 都能被 Cordis 直接调用", async () => {
    const plugin = (await import("../lib/plugin.ts")) as Record<string, unknown>;
    const client = (await import("../lib/client-entry.ts")) as Record<string, unknown>;

    expect(() => {
      (plugin["apply"] as () => void)();
    }).not.toThrow();
    expect(() => {
      (client["apply"] as () => void)();
    }).not.toThrow();
  });

  it("包描述提醒 shared 客户端供应行必须保持开启", () => {
    const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as {
      description?: string;
    };

    expect(pkg.description).toContain("必须保持开启");
    expect(pkg.description).toContain("停用后");
  });

  it("产物通过 meta.stylesheets 注册共享卡片样式", async () => {
    interface Registration {
      readonly meta?: () => {
        readonly stylesheets?: Readonly<Record<string, { readonly text: () => string }>>;
      };
      readonly factory?: (require: (id: string) => unknown) => Record<string, unknown>;
    }
    let registration: Registration | undefined;
    const out = await buildClient();
    const context = {
      window: {
        __ModuleLoader__: {
          load(value: Registration): void {
            registration = value;
          },
        },
      },
    };

    expect(() => {
      runInNewContext(out, context);
    }).not.toThrow();
    expect(() => {
      runInNewContext(out, context);
    }).not.toThrow();

    const sheets = registration?.meta?.().stylesheets;

    expect(sheets).toBeDefined();
    expect(Object.keys(sheets ?? {})).toStrictEqual(["card-ui.css"]);
    expect(sheets?.["card-ui.css"]?.text()).toBe(CARD_UI_CSS);
    expect(out).toContain("const __DSH_CARD_UI_CSS__ =");

    // 样式字面量额外转义了 <、>、U+2028/U+2029；运行期必须还原成原字符。
    const marker = "const __DSH_CARD_UI_CSS__ = ";
    const start = out.indexOf(marker);

    expect(start).toBeGreaterThanOrEqual(0);

    const end = out.indexOf(";\n", start);

    expect(JSON.parse(out.slice(start + marker.length, end))).toBe(CARD_UI_CSS);
    expect(out.split("__DSH_CARD_UI_CSS__")).toHaveLength(4);

    // 折叠必须落在**节点边界**上：只替换字面量内容、把引号留下的那种写法，meta 那一路照样绿，
    // 而 factory 导出的 `CARD_UI_CSS` 变成一个 19 字符的占位符字符串——样式表整个空掉。
    // 所以运行期取值必须与源码逐字相等，这是这条用例的承重判据。
    // 工厂体里的 `require` 在这里只可能被调用到「取自身」为止；用 Proxy 让任何道具路径都回到自己，
    // 免得为一个纯形状断言写一棵假的模块表。目标给箭头函数：它同时是可 get 的对象与可调用的函数，
    // 而普通函数表达式会被 prefer-arrow-callback 判红。
    const moduleStub: (id: string) => unknown = new Proxy((): unknown => moduleStub, {
      get: () => moduleStub,
      apply: () => moduleStub,
    });
    const factoryExports = registration?.factory?.(moduleStub);

    expect(factoryExports?.["CARD_UI_CSS"]).toBe(CARD_UI_CSS);
    expect(out).not.toContain("</script");
    expect(out).not.toContain("\u2028");
    expect(out).not.toContain("\u2029");
    expect(out.split(CARD_UI_CSS)).toHaveLength(1);
  });

  it("产物是宿主模块图的 UMD 行，id 与包名一致", async () => {
    const out = await buildClient();

    expect(out).toContain("__ModuleLoader__.load");
    expect(out).toContain('"@jayyuen66/dsh-plugin-shared"');
    expect(out).toMatch(/exports\.apply\s*=/u);

    const absent = [
      "CARD_UI_CSS",
      "CARD_UI_STYLE_ID",
      "ensureCardUiCss",
      "useInvalidFields",
      "withInvalidField",
      "diffTouched",
      "claimApply",
      "isRecord",
      "errorText",
    ].filter((name) => !out.includes(name));

    expect(absent).toStrictEqual([]);
  });

  // 类型转出没有任何运行期痕迹：`Object.keys` 看得见的只有值，`TipPlacement` 就这么一直缺在
  // `./client` 的类型清单里，而 `FieldBase.placement` 用的正是它。消费方要给自建 InfoTip 标注
  // 方位时只能去 import `./lib/card-ui`——而那个子路径 0.3.0 已经删了。上面那行 `import type`
  // 是判据本体：少了这条转出，tsc 立刻 TS2305，本文件编译不过（运行期名单抓不到这一位）。
  it("client 入口转出 FieldBase.placement 用的 TipPlacement", () => {
    const placements: TipPlacement[] = ["side", "above"];

    expect(placements).toStrictEqual(["side", "above"]);
  });
});
