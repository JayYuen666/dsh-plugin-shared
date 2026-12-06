// build-tool-imports 防回归：官方 transform 不认识的 TypeScript `importKind` 必须先被收窄，
// 且 `/tool` 的每条值导入都必须能在 tool-map 里找到目标模块。
//
// 这里不重复验官方插件的重写规则；那一段由消费仓的 build-host 用例按「产物里只剩
// internal/tool/<module>」验证。本用例守的是共享切面自己的边界：type-only 剥离、
// 入口形状拒绝、再导出拒绝（两种写法）、tool-map 缺项与不可路由名字点名失败，
// 以及 `/tool` 仍然是传给官方插件的唯一说明符。
import { describe, expect, it } from "vitest";
import { parseAst } from "rolldown/parseAst";
import {
  SHARED_INTERNAL_TOOL_PREFIX,
  SHARED_TOOL_SPECIFIER,
  toolImportGuard,
  toolImportTransform,
  type ToolImportMap,
  type ToolImportRoute,
} from "../lib/build-tool-imports.ts";

type TransformHook = (code: string, id: string) => { code: string; map?: null } | null;

const SAMPLE_ID = "/tmp/sample.ts";

/** 从插件对象里取 transform 钩子：本切面的 guard 是函数形态，官方插件是对象形态。 */
function transformHookOf(plugin: unknown): TransformHook {
  const { transform } = plugin as {
    transform?: TransformHook | { handler?: TransformHook };
  };
  if (typeof transform === "function") {
    return transform;
  }
  if (transform !== undefined && typeof transform.handler === "function") {
    return transform.handler;
  }
  throw new Error("插件没有可调用的 transform 钩子");
}

/** 记录官方插件收到的路由配置，返回一个不参与构建的占位插件。 */
function recordingFactory(): {
  factory: (options: Record<string, ToolImportRoute>) => { name: string };
  calls: Record<string, ToolImportRoute>[];
} {
  const calls: Record<string, ToolImportRoute>[] = [];
  return {
    calls,
    factory: (options) => {
      calls.push(options);
      return { name: "test-transform-imports" };
    },
  };
}

/** 用固定映射构造 guard 的 transform 钩子。 */
function guardWithMap(toolMap: ToolImportMap): TransformHook {
  const { factory } = recordingFactory();
  const [guard] = toolImportTransform({ transformImports: factory, parseAst, toolMap });
  return transformHookOf(guard);
}

/** 用伪造 AST 覆盖 `parseAst` 不会产出的防御分支（模板元素形状、循环引用）。 */
function guardWithFakeAst(ast: Record<string, unknown>): TransformHook {
  const { factory } = recordingFactory();
  const [guard] = toolImportTransform({
    transformImports: factory,
    // type-escape: 负向用例故意构造不符合静态类型的运行期输入，验证门禁/运行期如实拒绝而不是被类型擦除骗过
    parseAst: (() => ast) as unknown as typeof parseAst,
    toolMap: { fillPlaceholders: "placeholder" },
  });
  return transformHookOf(guard);
}

/** 本文件大多数用例共用的最小映射。 */
function defaultGuard(): TransformHook {
  return guardWithMap({ fillPlaceholders: "placeholder" });
}

/**
 * 包一层计数：确认三条 AST 取值路径真的各走各的，而不是永远回落到注入的解析器。
 * 直接调用钩子时 `this` 是 undefined，`meta` 也可以不给。
 */
function countingGuard(): { transform: TransformHook; calls: { parse: number } } {
  const calls = { parse: 0 };
  const [guard] = toolImportTransform({
    transformImports: recordingFactory().factory,
    parseAst: (...args) => {
      calls.parse += 1;
      return parseAst(...args);
    },
    toolMap: { fillPlaceholders: "placeholder" },
  });
  const transform = transformHookOf(guard);
  return { transform, calls };
}

describe("toolImportTransform()", () => {
  it("把 tool-map 按导出名排序后交给官方插件，目标落在 internal/tool/<module>", () => {
    const { factory, calls } = recordingFactory();
    const [guard, transform] = toolImportTransform({
      transformImports: factory,
      parseAst,
      toolMap: { zeta: "value", alpha: "record" },
    });

    expect(guard).toBeDefined();
    expect(transform).toMatchObject({ name: "test-transform-imports" });

    const route = calls[0]?.[SHARED_TOOL_SPECIFIER];

    expect(route).toBeDefined();
    expect(route?.skipDefaultConversion).toBe(true);
    expect(route?.preventFullImport).toBe(true);
    expect(route?.transform).toStrictEqual([
      ["alpha", `${SHARED_INTERNAL_TOOL_PREFIX}/record`],
      ["zeta", `${SHARED_INTERNAL_TOOL_PREFIX}/value`],
    ]);
  });

  it("缺省读包内 dist/tool-map.json，isRecord 落到 record", () => {
    const { factory, calls } = recordingFactory();
    const plugins = toolImportTransform({ transformImports: factory, parseAst });

    expect(plugins).toHaveLength(2);

    const route = calls[0]?.[SHARED_TOOL_SPECIFIER];

    expect(route?.transform).toContainEqual(["isRecord", `${SHARED_INTERNAL_TOOL_PREFIX}/record`]);
    expect(route?.transform.length).toBeGreaterThan(40);
  });

  it("注入映射在创建时快照，调用方事后改表不影响路由", () => {
    const { factory, calls } = recordingFactory();
    const toolMap: Record<string, string> = { fillPlaceholders: "placeholder" };
    void toolImportTransform({ transformImports: factory, parseAst, toolMap });
    toolMap["fillPlaceholders"] = "record";

    expect(calls[0]?.[SHARED_TOOL_SPECIFIER]?.transform).toStrictEqual([
      ["fillPlaceholders", `${SHARED_INTERNAL_TOOL_PREFIX}/placeholder`],
    ]);
  });

  it("json 里的 __proto__ 是自有条目：路由与守卫都按普通名字处理", () => {
    const { factory, calls } = recordingFactory();
    const toolMap = JSON.parse('{"__proto__":"record","fillPlaceholders":"placeholder"}') as Record<
      string,
      string
    >;
    const [guard] = toolImportTransform({ transformImports: factory, parseAst, toolMap });

    expect(calls[0]?.[SHARED_TOOL_SPECIFIER]?.transform).toContainEqual([
      "__proto__",
      `${SHARED_INTERNAL_TOOL_PREFIX}/record`,
    ]);
    expect(
      transformHookOf(guard)(
        `import { __proto__ as p } from "${SHARED_TOOL_SPECIFIER}";`,
        SAMPLE_ID,
      )?.code,
    ).toBe(`import { __proto__ as p } from "${SHARED_TOOL_SPECIFIER}";`);
  });

  it("直接传 Map 也走同一套校验并复制", () => {
    const { factory, calls } = recordingFactory();
    const toolMap = new Map([["fillPlaceholders", "placeholder"]]);
    void toolImportTransform({ transformImports: factory, parseAst, toolMap });
    toolMap.set("fillPlaceholders", "record");

    expect(calls[0]?.[SHARED_TOOL_SPECIFIER]?.transform).toStrictEqual([
      ["fillPlaceholders", `${SHARED_INTERNAL_TOOL_PREFIX}/placeholder`],
    ]);
    expect(() => toolImportGuard({ parseAst, toolMap: new Map([["a-b", "record"]]) })).toThrow(
      /无法路由/u,
    );
    expect(() => toolImportGuard({ parseAst, toolMap: new Map() })).toThrow(/空表/u);
  });

  it.each([
    ["非标识符导出名", { "a-b": "record" }, /无法路由/u],
    ["正则元字符导出名", { foo$: "record" }, /无法路由/u],
  ])("注入映射出现%s时拒绝", (_label, toolMap, pattern) => {
    const { factory } = recordingFactory();

    expect(() =>
      toolImportTransform({
        transformImports: factory,
        parseAst,
        toolMap,
      }),
    ).toThrow(pattern);
  });

  it("直接构造 guard 时接受记录形态并做同一套校验", () => {
    const guard = toolImportGuard({ parseAst, toolMap: { fillPlaceholders: "placeholder" } });

    expect(
      transformHookOf(guard)(
        `import { fillPlaceholders } from "${SHARED_TOOL_SPECIFIER}";`,
        SAMPLE_ID,
      )?.code,
    ).toBe(`import { fillPlaceholders } from "${SHARED_TOOL_SPECIFIER}";`);
    expect(() => toolImportGuard({ parseAst, toolMap: { "a-b": "record" } })).toThrow(/无法路由/u);
  });
});

describe("toolImportGuard() 的导入收窄", () => {
  /** 用固定映射构造 guard 的 transform 钩子。 */
  it("剥掉 type-only 说明符，只把值说明符留给官方插件", () => {
    const result = defaultGuard()(
      `import { type MessagesCatalog, fillPlaceholders } from "${SHARED_TOOL_SPECIFIER}";\nconsole.log(fillPlaceholders);`,
      SAMPLE_ID,
    );

    expect(result?.code).toBe(
      `import { fillPlaceholders } from "${SHARED_TOOL_SPECIFIER}";\nconsole.log(fillPlaceholders);`,
    );
  });

  it("整条删除纯 type import 时留下空语句，保住前后语句边界", () => {
    const result = defaultGuard()(
      `import type { MessagesCatalog } from "${SHARED_TOOL_SPECIFIER}";\nconsole.log(1);`,
      SAMPLE_ID,
    );

    expect(result?.code).toBe(";\nconsole.log(1);");
  });

  it("删除声明不会让相邻语句因 ASI 拼接", () => {
    const result = defaultGuard()(
      `run()\nimport type { MessagesCatalog } from "${SHARED_TOOL_SPECIFIER}"\n[1].forEach(log)\n`,
      SAMPLE_ID,
    );

    expect(result?.code).toBe("run()\n;\n[1].forEach(log)\n");
  });

  // 显式 map: null 是「本插件不提供映射」的表态；省略这一位读起来像还没想。
  it("改写结果显式声明不提供 sourcemap 映射", () => {
    const result = defaultGuard()(
      `import { fillPlaceholders } from "${SHARED_TOOL_SPECIFIER}";`,
      SAMPLE_ID,
    );

    expect(result).not.toBeNull();
    expect(Object.hasOwn(result ?? {}, "map"), "map 必须是显式键").toBe(true);
    expect(result?.map).toBeNull();
  });

  it("一次替换多条 /tool 导入，倒序执行不移动前面的偏移", () => {
    const result = guardWithMap({ fillPlaceholders: "placeholder", isRecord: "record" })(
      `import { type MessagesCatalog } from "${SHARED_TOOL_SPECIFIER}";\nimport { fillPlaceholders } from "${SHARED_TOOL_SPECIFIER}";\nimport { isRecord } from "${SHARED_TOOL_SPECIFIER}";`,
      SAMPLE_ID,
    );

    expect(result?.code).toBe(
      `;\nimport { fillPlaceholders } from "${SHARED_TOOL_SPECIFIER}";\nimport { isRecord } from "${SHARED_TOOL_SPECIFIER}";`,
    );
  });

  it("非 TS、无 /tool 导入与无实际替换的源码直接放行", () => {
    const transform = defaultGuard();

    expect(transform(`const value = 1;`, "/tmp/sample.js")).toBeNull();
    expect(transform(`const value = 1;`, SAMPLE_ID)).toBeNull();
    expect(transform(`const marker = "${SHARED_TOOL_SPECIFIER}";`, SAMPLE_ID)).toBeNull();
    expect(transform(`import value from "elsewhere";`, SAMPLE_ID)).toBeNull();
    // query 串先剥掉再判扩展名：`.js?file=other.ts` 不是 TS 源，`.ts?raw` 是。
    expect(transform(`const value = 1;`, "/tmp/entry.js?file=other.ts")).toBeNull();
    expect(
      transform(`import { fillPlaceholders } from "${SHARED_TOOL_SPECIFIER}";`, "/tmp/a.ts?raw")
        ?.code,
    ).toBe(`import { fillPlaceholders } from "${SHARED_TOOL_SPECIFIER}";`);
  });

  it("只含类型说明符时返回空语句，并保留别名与字面量导入名", () => {
    const transform = defaultGuard();

    expect(
      transform(`import { type MessagesCatalog } from "${SHARED_TOOL_SPECIFIER}";`, SAMPLE_ID)
        ?.code,
    ).toBe(";");
    expect(
      transform(`import { fillPlaceholders as fill } from "${SHARED_TOOL_SPECIFIER}";`, SAMPLE_ID)
        ?.code,
    ).toBe(`import { fillPlaceholders as fill } from "${SHARED_TOOL_SPECIFIER}";`);
    expect(
      transform(`import { "fillPlaceholders" as fill } from "${SHARED_TOOL_SPECIFIER}";`, SAMPLE_ID)
        ?.code,
    ).toBe(`import { fillPlaceholders as fill } from "${SHARED_TOOL_SPECIFIER}";`);
  });

  it("转义说明符按 AST 的值处理，重建后写回字面说明符", () => {
    const escaped = `"@jayyuen66/dsh-plugin-shared/t\\u006fol"`;
    const transform = defaultGuard();

    expect(transform(`import { fillPlaceholders } from ${escaped};`, SAMPLE_ID)?.code).toBe(
      `import { fillPlaceholders } from "${SHARED_TOOL_SPECIFIER}";`,
    );
    expect(transform(`import type { MessagesCatalog } from ${escaped};`, SAMPLE_ID)?.code).toBe(
      ";",
    );
    expect(() => transform(`import * as ns from ${escaped};`, SAMPLE_ID)).toThrow(/非具名导入/u);
  });

  it("tsx 按 tsx 语法解析并保留 JSX", () => {
    const result = defaultGuard()(
      `const view = <div a={1} />;\nimport { fillPlaceholders } from "${SHARED_TOOL_SPECIFIER}";\n`,
      "/tmp/sample.tsx",
    );

    expect(result?.code).toBe(
      `const view = <div a={1} />;\nimport { fillPlaceholders } from "${SHARED_TOOL_SPECIFIER}";\n`,
    );
  });

  it("mts/cts 取值时点名官方插件的过滤面，类型导入仍可剥离", () => {
    const transform = defaultGuard();

    expect(() =>
      transform(`import { fillPlaceholders } from "${SHARED_TOOL_SPECIFIER}";`, "/tmp/a.mts"),
    ).toThrow(/只认 \[jt\]sx/u);
    expect(
      transform(`import type { MessagesCatalog } from "${SHARED_TOOL_SPECIFIER}";`, "/tmp/a.cts")
        ?.code,
    ).toBe(";");
  });

  // 官方插件的 id 过滤面是 `\.[jt]sx?(?:$|\?)`：`.js`/`.jsx` 它能认，`.mjs`/`.cjs` 它不认。
  // 只判 ts/tsx 时 `.js`/`.jsx` 会被静默跳过（守卫失效），`.mjs`/`.cjs` 也不会点名失败。
  it("js/jsx 与 ts/tsx 同等对待：正常改写", () => {
    const transform = defaultGuard();
    for (const id of ["/tmp/a.js", "/tmp/a.jsx", "/tmp/a.ts", "/tmp/a.tsx", "/tmp/a.ts?raw"]) {
      expect(
        transform(`import { fillPlaceholders } from "${SHARED_TOOL_SPECIFIER}";`, id),
      ).not.toBeNull();
    }
  });

  it("mjs/cjs 取值时同样点名失败，不静默跳过", () => {
    const transform = defaultGuard();
    for (const id of ["/tmp/a.mjs", "/tmp/a.cjs"]) {
      expect(() =>
        transform(`import { fillPlaceholders } from "${SHARED_TOOL_SPECIFIER}";`, id),
      ).toThrow(/只认 \[jt\]sx/u);
    }
    // 这两个扩展名按 JS 语法解析，`import type` 在 JS 里本来就是语法错误，
    // 所以「类型导入仍可剥离」这条豁免只对 .mts/.cts 成立。
  });

  // 认不出的扩展名（样式、模板、二进制 loader 等）必须整段放行：它们由别的插件处理，
  // 本守卫连解析都不该尝试——用 TS 语法去读一份 .css 只会抛出一个与 /tool 无关的假错。
  it("认不出的扩展名整段放行，不解析也不报错", () => {
    const transform = defaultGuard();
    for (const id of ["/tmp/a.css", "/tmp/a.vue", "/tmp/a.json", "/tmp/a.d.ts"]) {
      expect(
        transform(`import { fillPlaceholders } from "${SHARED_TOOL_SPECIFIER}";`, id),
      ).toBeNull();
    }
  });

  it("ast 三路取值：meta.ast → this.parse → 注入的解析器，各走各的", () => {
    const fromMeta = countingGuard();
    const marker = parseAst(`const value = 1;`, { lang: "ts" }, SAMPLE_ID);
    // type-escape: 负向用例故意构造不符合静态类型的运行期输入，验证门禁/运行期如实拒绝而不是被类型擦除骗过
    (fromMeta.transform as unknown as (code: string, id: string, meta: unknown) => unknown)(
      `const value = 1;`,
      SAMPLE_ID,
      { ast: marker },
    );

    expect(fromMeta.calls.parse, "给了 meta.ast 就不该再解析").toBe(0);

    const fromHost = countingGuard();
    let hostParses = 0;
    const hostAst = parseAst(`const value = 1;`, { lang: "ts" }, SAMPLE_ID);
    // type-escape: 负向用例故意构造不符合静态类型的运行期输入，验证门禁/运行期如实拒绝而不是被类型擦除骗过
    (fromHost.transform as unknown as (this: unknown, code: string, id: string) => unknown).call(
      {
        parse: () => {
          hostParses += 1;
          return hostAst;
        },
      },
      `const value = 1;`,
      SAMPLE_ID,
    );

    expect(hostParses, "没有 meta.ast 时应问钩子上下文").toBe(1);
    expect(fromHost.calls.parse, "上下文给过 AST 就不该再注入解析器解析").toBe(0);

    const fallback = countingGuard();
    fallback.transform(`const value = 1;`, SAMPLE_ID);

    expect(fallback.calls.parse, "两者都没有时才回落到注入的解析器").toBe(1);
  });

  it("声明文件整片跳过：里面没有运行期值，改坏比漏检更糟", () => {
    const transform = defaultGuard();
    for (const id of ["/tmp/a.d.ts", "/tmp/a.d.mts", "/tmp/a.d.cts"]) {
      expect(
        transform(`import { fillPlaceholders } from "${SHARED_TOOL_SPECIFIER}";`, id),
      ).toBeNull();
    }
  });
});

describe("toolImportGuard() 的入口形状与再导出拒绝", () => {
  it("未知导出、default、namespace 与 side-effect 都点名失败", () => {
    const transform = defaultGuard();

    expect(() =>
      transform(`import { missing } from "${SHARED_TOOL_SPECIFIER}";`, SAMPLE_ID),
    ).toThrow(/dist\/tool-map\.json 没有它/u);
    expect(() => transform(`import shared from "${SHARED_TOOL_SPECIFIER}";`, SAMPLE_ID)).toThrow(
      /非具名导入/u,
    );
    expect(() =>
      transform(`import * as shared from "${SHARED_TOOL_SPECIFIER}";`, SAMPLE_ID),
    ).toThrow(/非具名导入/u);
    expect(() => transform(`import "${SHARED_TOOL_SPECIFIER}";`, SAMPLE_ID)).toThrow(
      /side-effect import/u,
    );
    expect(() =>
      transform(
        `import { fillPlaceholders } from "${SHARED_TOOL_SPECIFIER}" with { type: "json" };`,
        SAMPLE_ID,
      ),
    ).toThrow(/import attributes/u);
  });

  it("原型链上的名字不算 tool-map 条目", () => {
    expect(() =>
      defaultGuard()(`import { toString as helper } from "${SHARED_TOOL_SPECIFIER}";`, SAMPLE_ID),
    ).toThrow(/dist\/tool-map\.json 没有它/u);
  });

  it("动态 import 的防御分支：非对象、错形模板与循环引用都不误报", () => {
    const noThrow: Record<string, unknown>[] = [
      { body: [], extra: { type: "ImportExpression", source: null } },
      { body: [], extra: { type: "ImportExpression", source: 1 } },
      {
        body: [],
        extra: {
          type: "ImportExpression",
          source: { type: "TemplateLiteral", expressions: [] },
        },
      },
      {
        body: [],
        extra: {
          type: "ImportExpression",
          source: { type: "TemplateLiteral", quasis: [] },
        },
      },
      {
        body: [],
        extra: {
          type: "ImportExpression",
          source: { type: "TemplateLiteral", quasis: [{}, {}], expressions: [] },
        },
      },
      {
        body: [],
        extra: {
          type: "ImportExpression",
          source: { type: "TemplateLiteral", quasis: [null], expressions: [] },
        },
      },
      {
        body: [],
        extra: {
          type: "ImportExpression",
          source: { type: "TemplateLiteral", quasis: [{}], expressions: [] },
        },
      },
      {
        body: [],
        extra: {
          type: "ImportExpression",
          source: {
            type: "TemplateLiteral",
            quasis: [{ value: { cooked: 1, raw: 2 } }],
            expressions: [],
          },
        },
      },
      {
        body: [],
        extra: {
          type: "ImportExpression",
          source: { type: "TemplateLiteral", quasis: [{}], expressions: [{}] },
        },
      },
      { body: [], extra: { type: "ImportExpression", source: { type: "Literal", value: 1 } } },
    ];
    for (const ast of noThrow) {
      expect(guardWithFakeAst(ast)(`const value = 1;`, SAMPLE_ID)).toBeNull();
    }

    expect(() =>
      guardWithFakeAst({
        body: [],
        extra: {
          type: "ImportExpression",
          source: {
            type: "TemplateLiteral",
            quasis: [{ value: { cooked: null, raw: SHARED_TOOL_SPECIFIER } }],
            expressions: [],
          },
        },
      })(`const value = 1;`, SAMPLE_ID),
    ).toThrow(/动态 import/u);

    const cyclic: Record<string, unknown> = { body: [] };
    cyclic["self"] = cyclic;

    expect(guardWithFakeAst(cyclic)(`const value = 1;`, SAMPLE_ID)).toBeNull();
  });

  // 三条拒绝路径各自还有「长得像、但不是」的相邻形态：它们必须放行，否则守卫会把
  // 与 /tool 无关的普通代码判红（`import A = B.C` 是别名，`arguments` 非数组是畸形 AST）。
  it("与 /tool 无关的相邻形态不被误判", () => {
    // `import A = B.C`：moduleReference 是普通实体名，不是 TSExternalModuleReference。
    expect(
      guardWithFakeAst({
        body: [
          { type: "TSImportEqualsDeclaration", moduleReference: { type: "Identifier", name: "B" } },
        ],
      })(`const value = 1;`, SAMPLE_ID),
    ).toBeNull();
    // `arguments` 不是数组：畸形 AST 只能当作「算不出说明符」，不能因此抛错。
    expect(
      guardWithFakeAst({
        body: [
          {
            type: "CallExpression",
            callee: { type: "Identifier", name: "require" },
            arguments: "oops",
          },
        ],
      })(`const value = 1;`, SAMPLE_ID),
    ).toBeNull();
  });

  it("静态可判的动态 import(/tool) 点名拒绝，其余动态导入放行", () => {
    const transform = defaultGuard();

    expect(() =>
      transform(`const loaded = import("${SHARED_TOOL_SPECIFIER}");`, SAMPLE_ID),
    ).toThrow(/动态 import/u);
    expect(() =>
      transform(
        `async function load() { return import(\`${SHARED_TOOL_SPECIFIER}\`); }`,
        SAMPLE_ID,
      ),
    ).toThrow(/动态 import/u);
    expect(() => {
      const escaped = String.raw`@jayyuen66/dsh-plugin-shared/t\u006fol`;
      return transform(`const loaded = import("${escaped}");`, SAMPLE_ID);
    }).toThrow(/动态 import/u);
    expect(transform(`const loaded = import("./local.ts");`, SAMPLE_ID)).toBeNull();
    expect(transform(`const loaded = import(specifier);`, SAMPLE_ID)).toBeNull();
  });

  // 官方插件只重写 ImportDeclaration / Export*Declaration / ImportExpression；
  // import=require 与 require() 它一个都不碰，产物里会留整条 /tool barrel。
  it("import … = require 与 require() 取值点名失败", () => {
    const transform = defaultGuard();

    expect(() =>
      transform(`import tool = require("${SHARED_TOOL_SPECIFIER}");`, SAMPLE_ID),
    ).toThrow(/import … = require/u);
    expect(() => transform(`const tool = require("${SHARED_TOOL_SPECIFIER}");`, SAMPLE_ID)).toThrow(
      /require\(/u,
    );
    // 静态算不出的说明符交给运行期：守卫不该为它报错。
    expect(transform(`const tool = require(name);`, SAMPLE_ID)).toBeNull();
    expect(transform(`const tool = require("./local.ts");`, SAMPLE_ID)).toBeNull();
  });

  it("非标识符的字面量导入名点名失败", () => {
    expect(() =>
      defaultGuard()(`import { "a-b" as value } from "${SHARED_TOOL_SPECIFIER}";`, SAMPLE_ID),
    ).toThrow(/字面量名 "a-b"/u);
  });

  // `foo$` 是合法标识符，解析器给的是 Identifier 而不是 Literal，可它带正则元字符，
  // 官方 transform 的 `new RegExp("^" + name + "$")` 匹配不到。只判字面量那一支时这条会
  // 掉进「tool-map 没有它」，把「永远路由不了」误报成「重跑 shared 构建就好」。
  it("带正则元字符的标识符导入名同样点名失败，不落到 tool-map 缺项", () => {
    expect(() =>
      defaultGuard()(`import { foo$ } from "${SHARED_TOOL_SPECIFIER}";`, SAMPLE_ID),
    ).toThrow(/不可路由的 shared\/tool 成员 "foo\$"/u);
  });

  it("export … from /tool 的值再导出拒绝，类型再导出整条删除", () => {
    const transform = defaultGuard();

    expect(() =>
      transform(`export { fillPlaceholders } from "${SHARED_TOOL_SPECIFIER}";`, SAMPLE_ID),
    ).toThrow(/再导出/u);
    expect(() => transform(`export * from "${SHARED_TOOL_SPECIFIER}";`, SAMPLE_ID)).toThrow(
      /再导出/u,
    );
    expect(() =>
      transform(
        `export { type MessagesCatalog, fillPlaceholders } from "${SHARED_TOOL_SPECIFIER}";`,
        SAMPLE_ID,
      ),
    ).toThrow(/再导出/u);
    expect(
      transform(`export type { MessagesCatalog } from "${SHARED_TOOL_SPECIFIER}";`, SAMPLE_ID)
        ?.code,
    ).toBe(";");
    expect(
      transform(`export { type MessagesCatalog } from "${SHARED_TOOL_SPECIFIER}";`, SAMPLE_ID)
        ?.code,
    ).toBe(";");
    expect(transform(`export {} from "${SHARED_TOOL_SPECIFIER}";`, SAMPLE_ID)?.code).toBe(";");
    expect(transform(`export type * from "${SHARED_TOOL_SPECIFIER}";`, SAMPLE_ID)?.code).toBe(";");
    expect(transform(`export type * as ns from "${SHARED_TOOL_SPECIFIER}";`, SAMPLE_ID)?.code).toBe(
      ";",
    );
    expect(() => transform(`export * as ns from "${SHARED_TOOL_SPECIFIER}";`, SAMPLE_ID)).toThrow(
      /再导出/u,
    );
  });

  it("先导入再导出同样拒绝，类型面转发放行", () => {
    const transform = defaultGuard();

    expect(() =>
      transform(
        `import { fillPlaceholders } from "${SHARED_TOOL_SPECIFIER}";\nexport { fillPlaceholders };`,
        SAMPLE_ID,
      ),
    ).toThrow(/把 shared\/tool 的值 fillPlaceholders 再导出/u);
    expect(() =>
      transform(
        `import { fillPlaceholders as fill } from "${SHARED_TOOL_SPECIFIER}";\nexport { fill };`,
        SAMPLE_ID,
      ),
    ).toThrow(/把 shared\/tool 的值 fill 再导出/u);
    expect(() =>
      transform(
        `import { fillPlaceholders } from "${SHARED_TOOL_SPECIFIER}";\nexport default fillPlaceholders;`,
        SAMPLE_ID,
      ),
    ).toThrow(/把 shared\/tool 的值 fillPlaceholders 再导出/u);
    expect(
      transform(
        `import type { MessagesCatalog } from "${SHARED_TOOL_SPECIFIER}";\nexport type { MessagesCatalog };`,
        SAMPLE_ID,
      )?.code,
    ).toBe(";\nexport type { MessagesCatalog };");
    expect(
      transform(
        `import { fillPlaceholders } from "${SHARED_TOOL_SPECIFIER}";\nexport const value = 1;`,
        SAMPLE_ID,
      )?.code,
    ).toBe(`import { fillPlaceholders } from "${SHARED_TOOL_SPECIFIER}";\nexport const value = 1;`);
    expect(
      transform(
        `import { fillPlaceholders } from "${SHARED_TOOL_SPECIFIER}";\nexport { other };`,
        SAMPLE_ID,
      )?.code,
    ).toBe(`import { fillPlaceholders } from "${SHARED_TOOL_SPECIFIER}";\nexport { other };`);
    // 默认导出不指向 shared 的值时放行：字面量、未转发的标识符两条都要有。
    expect(
      transform(
        `import { fillPlaceholders } from "${SHARED_TOOL_SPECIFIER}";\nexport default 1;`,
        SAMPLE_ID,
      )?.code,
    ).toBe(`import { fillPlaceholders } from "${SHARED_TOOL_SPECIFIER}";\nexport default 1;`);
    expect(
      transform(
        `import { fillPlaceholders } from "${SHARED_TOOL_SPECIFIER}";\nexport default other;`,
        SAMPLE_ID,
      )?.code,
    ).toBe(`import { fillPlaceholders } from "${SHARED_TOOL_SPECIFIER}";\nexport default other;`);

    // TS 只影响类型的包装擦除后仍是同一个值，默认导出的转发判定必须穿透它们。
    for (const wrapped of [
      "(fillPlaceholders)",
      "fillPlaceholders as unknown",
      "fillPlaceholders!",
      "fillPlaceholders satisfies unknown",
      "<unknown>fillPlaceholders",
    ]) {
      expect(() =>
        transform(
          `import { fillPlaceholders } from "${SHARED_TOOL_SPECIFIER}";\nexport default ${wrapped};`,
          SAMPLE_ID,
        ),
      ).toThrow(/把 shared\/tool 的值 fillPlaceholders 再导出/u);
    }

    expect(
      transform(
        `import { fillPlaceholders } from "${SHARED_TOOL_SPECIFIER}";\nexport default other as unknown;`,
        SAMPLE_ID,
      )?.code,
    ).toBe(
      `import { fillPlaceholders } from "${SHARED_TOOL_SPECIFIER}";\nexport default other as unknown;`,
    );
    // 整条 export type 与说明符级 type 都是类型面，不产生运行期转发。
    expect(
      transform(
        `import { fillPlaceholders } from "${SHARED_TOOL_SPECIFIER}";\nexport type { fillPlaceholders };`,
        SAMPLE_ID,
      )?.code,
    ).toBe(
      `import { fillPlaceholders } from "${SHARED_TOOL_SPECIFIER}";\nexport type { fillPlaceholders };`,
    );
    expect(
      transform(
        `import { fillPlaceholders } from "${SHARED_TOOL_SPECIFIER}";\nexport { type fillPlaceholders };`,
        SAMPLE_ID,
      )?.code,
    ).toBe(
      `import { fillPlaceholders } from "${SHARED_TOOL_SPECIFIER}";\nexport { type fillPlaceholders };`,
    );
  });
});
