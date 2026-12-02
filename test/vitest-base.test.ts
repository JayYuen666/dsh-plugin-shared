// test/vitest-base.test.ts —— definePackageConfig 的合并行为。
//
// 覆盖率公共配置是四项 100% 阈值的关键保障：覆盖项必须逐键合并、`test` 里不许塞 `coverage`，
// 这两条一旦松动，某个包的一次局部改配就会静默变成整组检查失效。这里把两条固定在运行期；
// 统计范围的唯一来源约束（include 只由 coverageInclude 供给）固定在文末的编译期负向断言上。

import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { assertCoverageIncludeMatches, definePackageConfig } from "../config/vitest.base.ts";
import type { PackageVitestOptions } from "../config/vitest.base.ts";

const SHARED_INCLUDE = ["lib/**/*.ts"];

const testBlockOf = (
  options: PackageVitestOptions,
): ReturnType<typeof definePackageConfig>["test"] => definePackageConfig(options).test;

describe("definePackageConfig 的合并行为", () => {
  it("公共配置完整：v8 provider、include 来自 coverageInclude、四项 100% 阈值", () => {
    expect(testBlockOf({ coverageInclude: SHARED_INCLUDE })?.coverage).toMatchObject({
      provider: "v8",
      include: SHARED_INCLUDE,
      thresholds: { lines: 100, statements: 100, functions: 100, branches: 100 },
    });
  });

  it("coverage 覆盖项逐键合并：改 reporter 不动 exclude 与阈值", () => {
    const coverage = testBlockOf({
      coverageInclude: SHARED_INCLUDE,
      coverage: { reporter: ["text"] },
    })?.coverage;

    expect(coverage?.reporter).toStrictEqual(["text"]);
    expect(coverage?.exclude).toContain("test/**");
    expect(coverage?.thresholds).toStrictEqual({
      lines: 100,
      statements: 100,
      functions: 100,
      branches: 100,
    });
  });

  it("thresholds 之内也逐键合并：改一项不动其余三项", () => {
    expect(
      testBlockOf({
        coverageInclude: SHARED_INCLUDE,
        coverage: { thresholds: { lines: 90 } },
      })?.coverage?.thresholds,
    ).toStrictEqual({ lines: 90, statements: 100, functions: 100, branches: 100 });
  });

  it("test 字段照常透传，公共 include 不被挤掉", () => {
    const testBlock = testBlockOf({
      coverageInclude: SHARED_INCLUDE,
      test: { setupFiles: ["test/setup-logs.ts"] },
    });

    expect(testBlock?.setupFiles).toStrictEqual(["test/setup-logs.ts"]);
    expect(testBlock?.include).toStrictEqual(["test/**/*.{test,spec}.{ts,tsx,mts,cts}"]);
  });

  it("客户端行指向发布产物，react 族靠 dedupe 而不是 cwd 绝对路径，shared 内联进 Vite", () => {
    const config = definePackageConfig({ coverageInclude: SHARED_INCLUDE });
    // 映射目标必须是 exports 里的包内说明符：发布包的 files 只有 dist，源码路径在
    // registry 安装态不存在，指过去会让消费仓的测试装载期就找不到模块。
    // react / react-dom 刻意不在这里：文件系统别名绑定 process.cwd()，从工作区根用
    // `--root <包>` 跑会指到不存在的目录（实测 Cannot find package 'react'），
    // 子路径也会被改写、绕开 exports。模块唯一性交给解析期的 dedupe。
    const alias = config.resolve?.alias;

    expect(alias).toBeTypeOf("object");
    expect(alias).not.toBeNull();
    expect((alias as Record<string, string>)["@jayyuen66/dsh-plugin-shared/client"]).toMatch(
      /[\\/]dist[\\/]client-entry\.js$/u,
    );
    expect(config.resolve?.dedupe).toStrictEqual(["react", "react-dom"]);

    const inline = config.test?.server?.deps?.inline;
    if (!Array.isArray(inline)) {
      throw new TypeError("inline 规则不是数组：字符串形态按子串匹配，白名单会随路径漂移");
    }

    expect(inline).toHaveLength(1);

    const [pattern] = inline;
    if (!(pattern instanceof RegExp)) {
      throw new TypeError("inline 规则不是正则：字符串形态按子串匹配，会把同名的其它路径一并内联");
    }

    // 外部化交给 Node 加载器时，产物里的 import "react" 绕开 alias 与 vi.mock；
    // 内联这条规则让 shared 走 Vite 流水线，mock 才作用在同一个模块实例上。
    expect(pattern.test("@jayyuen66/dsh-plugin-shared/client")).toBe(true);
    expect(
      pattern.test("/tmp/node_modules/@jayyuen66/dsh-plugin-shared/dist/client-entry.js"),
    ).toBe(true);
    expect(pattern.test("other-package")).toBe(false);
  });

  it("用例形态放宽：spec 命名与 tsx/mts/cts 扩展位不再被静默漏跑，目录仍收在 test/ 下", () => {
    // 旧规则只认 test/**/*.test.ts：.spec.ts 与其余扩展位写了也不跑，vitest 对此不报错，
    // 套件可能以「无测试」通过。目录范围刻意不放宽——与源码同目录的用例不是本工作区的约定。
    expect(testBlockOf({ coverageInclude: SHARED_INCLUDE })?.include).toStrictEqual([
      "test/**/*.{test,spec}.{ts,tsx,mts,cts}",
    ]);
  });

  it("排除表补齐声明文件与嵌套的测试/依赖树（声明文件无可执行语句，不进统计范围）", () => {
    const exclude = testBlockOf({ coverageInclude: SHARED_INCLUDE })?.coverage?.exclude ?? [];

    // 空数组不算通过：排除表读不到时下面的循环什么都没量。
    expect(exclude.length, "覆盖率排除表是空的").toBeGreaterThan(0);

    for (const pattern of [
      "**/*.d.ts",
      "**/*.d.mts",
      "**/*.d.cts",
      "**/test/**",
      "**/node_modules/**",
    ]) {
      expect(exclude, `排除表缺 ${pattern}`).toContain(pattern);
    }
  });

  it("覆盖项试图塞 include 也盖不掉统计范围：唯一来源仍是 coverageInclude", () => {
    // 类型面已 Omit 掉 include（见文末负向断言）；这里用断言构造绕过类型，钉合并顺序。
    const sneaky = { include: ["other/**/*.ts"] } as unknown as NonNullable<
      PackageVitestOptions["coverage"]
    >;

    expect(
      testBlockOf({ coverageInclude: SHARED_INCLUDE, coverage: sneaky })?.coverage?.include,
    ).toStrictEqual(SHARED_INCLUDE);
  });

  it("coverageInclude 为空数组即抛：统计范围塌成空集后四项 100% 照常通过，看似达标", () => {
    expect(() => definePackageConfig({ coverageInclude: [] })).toThrow(/coverageInclude/u);
  });

  it("coverageInclude 含空串同样即抛（路径写错最常见的形态是少一层目录后剩下空段）", () => {
    expect(() => definePackageConfig({ coverageInclude: ["lib/**/*.ts", "  "] })).toThrow(
      /coverageInclude/u,
    );
  });

  it("覆盖项里显式的 undefined 表示继承：lines 仍是 100，不会被当成「没有阈值」", () => {
    // 类型层 exactOptionalPropertyTypes 会拒绝字面量（见文末负向断言），但 JS 调用方与
    // 经断言构造出来的对象仍会带 undefined。vitest 对 undefined 值是 skip，不是回退 100：
    // 实测 66.66% 的行覆盖照常 exit 0，所以过滤必须发生在合并处。
    const thresholds = {
      lines: undefined,
    } as unknown as NonNullable<PackageVitestOptions["coverage"]>;

    expect(
      testBlockOf({ coverageInclude: SHARED_INCLUDE, coverage: thresholds })?.coverage?.thresholds,
    ).toStrictEqual({ lines: 100, statements: 100, functions: 100, branches: 100 });
  });

  it("exclude 显式 undefined 同样按继承处理：否则启动期炸成 exclude is not iterable", () => {
    const withUndefinedExclude = {
      exclude: undefined,
    } as unknown as NonNullable<PackageVitestOptions["coverage"]>;
    const exclude =
      testBlockOf({ coverageInclude: SHARED_INCLUDE, coverage: withUndefinedExclude })?.coverage
        ?.exclude ?? [];

    expect(exclude).toContain("test/**");
    expect(exclude).toContain("**/*.d.ts");
  });

  // `null` 与 `undefined` 是同一个"没写"的两种写法，但合并层只认 `??` 与 `=== undefined`，
  // 于是 null 一路穿透：`exclude: null` 让排除表整张消失（阈值却全留，是最危险的一档），
  // `coverage: null` / `thresholds: null` 被静默当成没写，`test: null` 则在 `Object.hasOwn`
  // 上抛一句跟字段名无关的 `Cannot convert undefined or null to object`。
  it("coverage / thresholds / exclude / test 显式 null 都按继承处理", () => {
    const allNull = {
      exclude: null,
      thresholds: null,
    } as unknown as NonNullable<PackageVitestOptions["coverage"]>;
    const config = definePackageConfig({
      coverageInclude: SHARED_INCLUDE,
      coverage: allNull,
      test: null as unknown as NonNullable<PackageVitestOptions["test"]>,
    });
    const coverage = config.test?.coverage;

    // 排除表整张消失等于把 test/ 与 node_modules/ 一起算进分母，四项 100% 立刻不成立。
    // 期望值独立写死（不从实现读），逐条钉住基线那一份。
    expect(coverage?.exclude, "排除表被 null 顶掉了").toStrictEqual([
      "test/**",
      "node_modules/**",
      "**/test/**",
      "**/node_modules/**",
      "build-client*",
      "client.js",
      "agents/**",
      "scripts/**",
      "**/*.d.ts",
      "**/*.d.mts",
      "**/*.d.cts",
    ]);
    expect(coverage?.thresholds).toStrictEqual({
      lines: 100,
      statements: 100,
      functions: 100,
      branches: 100,
    });
  });

  it("test.server 覆盖不会挤掉共享包的内联规则：inline 只增不减", () => {
    const server = testBlockOf({
      coverageInclude: SHARED_INCLUDE,
      test: { server: { deps: { inline: ["other-pkg"] } } },
    })?.server;
    const inline = server?.deps?.inline;
    if (!Array.isArray(inline)) {
      throw new TypeError("inline 不是数组：true 表示全部内联，这里测的是名单追加");
    }

    // 基线那条 + 调用方那条：调用方只允许加模式，不允许把 mock 依赖的解析路径换掉。
    expect(inline).toHaveLength(2);
    expect(inline[0]).toBeInstanceOf(RegExp);
    expect(inline).toContain("other-pkg");
  });

  // `ServerDepsOptions.inline` 的类型是 `(string | RegExp)[] | true`，但配置对象常从 JS 侧拼出来，
  // 误写 `inline: false` 完全没有编译期提示。旧实现直接展开这个值，抛的是 `ownInline is not iterable`：
  // 报错指向 `mergeTest` 的内部变量名，读配置的人无从得知是自己写错了这一位。
  it("非数组非 true 的 inline 退回基线名单，不抛展开错误", () => {
    const server = testBlockOf({
      coverageInclude: SHARED_INCLUDE,
      test: { server: { deps: { inline: false as unknown as true } } },
    })?.server;
    const inline = server?.deps?.inline;
    if (!Array.isArray(inline)) {
      throw new TypeError(`inline 应是基线数组，实际是 ${String(inline)}`);
    }

    expect(inline).toHaveLength(1);
    expect(inline[0]).toBeInstanceOf(RegExp);
  });

  it("inline: true 原样保留（全部内联比基线名单更强）", () => {
    const server = testBlockOf({
      coverageInclude: SHARED_INCLUDE,
      test: { server: { deps: { inline: true } } },
    })?.server;

    expect(server?.deps?.inline).toBe(true);
  });

  it("coverageInclude 的每个模式都要在测试根下命中文件，零命中点名报错", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "dsh-vitest-base-"));
    try {
      await mkdir(path.join(root, "lib"), { recursive: true });
      await writeFile(path.join(root, "lib", "a.ts"), "export const a = 1;\n");
      await writeFile(path.join(root, "lib", "types.d.ts"), "declare const x: number;\n");

      await expect(
        assertCoverageIncludeMatches(SHARED_INCLUDE, root, ["**/*.d.ts"]),
      ).resolves.toBeUndefined();
      // 模式本身能匹配到文件、但全部落在排除表里：统计对象仍是空的，必须同样判红。
      await expect(
        assertCoverageIncludeMatches(["lib/**/*.d.ts"], root, ["**/*.d.ts"]),
      ).rejects.toThrow(/没有命中任何文件/u);
      await expect(
        assertCoverageIncludeMatches(["does-not-exist/**/*.ts"], root, []),
      ).rejects.toThrow(/does-not-exist/u);
      // 只匹配到目录不算命中：`lib` 这一条在 v8 侧一份文件都量不到（统计对象为空），
      // 阈值却照旧全绿。不带 withFileTypes 时 `glob()` 的首项就是目录 `lib` 自己，
      // 判据会在这一条上假通过——这正是要把"命中"定义成"命中到一个普通文件"的原因。
      await expect(assertCoverageIncludeMatches(["lib"], root, [])).rejects.toThrow(/lib/u);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  // 普查函数自己有判据（上一条），但它**接没接进 plugins** 是另一件事：`plugins` 被整块
  // 覆盖掉时函数照样正确、阈值照样全绿，测量对象却一个都没查。这里直接驱动插件本体，
  // 并顺带钉住「排除表也真传下去了」。
  it("普查插件真挂在 config.plugins 上，且把排除表一起传下去", async () => {
    const config = definePackageConfig({ coverageInclude: SHARED_INCLUDE });
    // `VitePluginOption` 是「插件 | 插件数组 | 假值 | Promise」的联合，直接 `"name" in plugin`
    // 在类型层就过不去（原始值不能做 in 的右操作数）。这里先只留非空对象，再取 name。
    const plugins = (config.plugins ?? []).flat() as unknown[];
    const named = plugins.filter(
      (plugin): plugin is { name: string; configResolved?: unknown } =>
        typeof plugin === "object" && plugin !== null && "name" in plugin,
    );
    const census = named.find((plugin) => plugin.name === "shared/census");

    expect(census, "config.plugins 里找不到 shared/census，普查等于没挂").toBeTypeOf("object");

    // 钩子挂在对象上，取出来直接当普通函数驱动：config.root 就是 --root 的结果。
    const hook = (census as { configResolved?: unknown }).configResolved;
    if (typeof hook !== "function") {
      throw new TypeError("shared/census 没有 configResolved：它永远不会有被调用的时刻");
    }
    const runCensus = async (root: string): Promise<void> => {
      await (hook as (cfg: { root: string }) => unknown)({ root });
    };
    const root = await mkdtemp(path.join(os.tmpdir(), "dsh-vitest-census-"));
    try {
      await mkdir(path.join(root, "lib"), { recursive: true });
      await writeFile(path.join(root, "lib", "a.ts"), "export const a = 1;\n");

      await expect(runCensus(root)).resolves.toBeUndefined();

      // 换个只有声明文件的根：命中存在但全被排除表挡掉，必须判红——
      // 说明 coverageInclude 与 exclude 两条都真传进了插件，不是只挂了名字。
      const onlyDeclarations = await mkdtemp(path.join(os.tmpdir(), "dsh-vitest-census-d-"));
      try {
        await mkdir(path.join(onlyDeclarations, "lib"), { recursive: true });
        await writeFile(path.join(onlyDeclarations, "lib", "b.d.ts"), "declare const x: number;\n");

        await expect(runCensus(onlyDeclarations)).rejects.toThrow(/没有命中任何文件/u);
      } finally {
        await rm(onlyDeclarations, { recursive: true, force: true });
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("test.coverage 被拒绝：整块替换会让阈值与排除表静默消失", () => {
    expect(() =>
      definePackageConfig({
        coverageInclude: SHARED_INCLUDE,
        // @ts-expect-error 类型面已拒绝；这里故意绕过，钉运行期那一道具名报错
        test: { coverage: { reporter: ["json"] } },
      }),
    ).toThrow(/coverage 参数/u);
  });
});

// 编译期负向断言：覆盖项不接受 include。约束一旦撤掉，下面这行不再报错，
// tsc 报 unused directive，本文件判定失败。指令只压紧邻一行，所以目标必须单行。
export const rejectsIncludeInCoverage: PackageVitestOptions = {
  coverageInclude: [],
  // @ts-expect-error include 不在覆盖项形状里：统计范围由 coverageInclude 单独供给
  coverage: { include: ["x"] },
};

// 显式 undefined 也被类型挡住：运行期按「继承」处理，但调用方不该有这个写法。
export const rejectsUndefinedThreshold: PackageVitestOptions = {
  coverageInclude: [],
  // @ts-expect-error exactOptionalPropertyTypes 不接受显式的 undefined 值
  coverage: { thresholds: { lines: undefined } },
};

// test 覆盖项不收 coverage：运行期另有一道具名拒绝。
export const rejectsCoverageInTest: PackageVitestOptions = {
  coverageInclude: [],
  // @ts-expect-error coverage 只能走顶层 coverage 参数，test 里不许出现
  test: { coverage: { reporter: ["json"] } },
};
