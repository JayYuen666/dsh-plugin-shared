import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { buildClient } from "../build-client.mjs";
import { CARD_UI_CSS } from "../lib/card-ui/styles.ts";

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
    expect(sheets?.["card-ui.css"]?.text()).toContain(".dsu-");
    expect(out).toContain("const __DSH_CARD_UI_CSS__ =");
    expect(out.split(JSON.stringify(CARD_UI_CSS))).toHaveLength(2);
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
});
