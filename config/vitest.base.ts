// shared/config/vitest.base.ts —— 各包 vitest 配置的唯一来源。
//
// 为什么是 TS 而不是每包一份零 import 的 `.mjs` 纯对象：早年的理由是"vitest 会把配置复制到
// `node_modules/.vite-temp/` 再加载，从那里解析 `vitest` 会被 node_modules 边界截断"。近版
// （vitest 5.1.2 + Vite 8.4.4）实测三条都与该理由相反：`.mjs` 里 import `vitest/config` 通过、
// 改名 `.ts` 同样通过。TS 形态的净收益：判断能写理由、能被 `defineConfig` 的类型检查、能把
// 各份配置里逐字相同的公共部分收成一份。各包配置从此只留**自己的差异**：覆盖率 `include` 的
// 范围、确有必要的逐键覆盖项、以及与覆盖率无关的 test 字段。
//
// 覆盖率**不在这里判**：四项 100% 由 gates 的 coverage 门判（它读同一份
// coverage/coverage-summary.json，并按四项原始计数比较）。vitest 侧的 thresholds 已整体移除——
// 同一件事两处判，改一处忘另一处时，绿的那一处会让红的那一处看起来像误报。
//
// 三条承重约束，改动前先读对应段落：
//  1. 覆盖率统计范围必须真有测量对象 —— 空集下四项 100% 照常通过，vitest 不报错（见
//     `assertCoverageIncludeMatches`）。
//  2. 覆盖项里 `undefined` 表示"继承"，不是"清空" —— 覆盖发生在逐键合并处，运行期过滤（见
//     `inheritUndefined`）。
//  3. `test.server.deps.inline` 只增不减 —— 它决定 `vi.mock("react")` 能否作用到共享组件
//     （见 `mergeTest`）。

import { glob } from "node:fs/promises";
import { createRequire } from "node:module";
import { defineConfig } from "vitest/config";
import type { Plugin, ViteUserConfig } from "vitest/config";

import { COVERAGE_ALL_SOURCE, COVERAGE_SCOPE_EXCLUDES } from "../lib/gates/coverage-scope.ts";
import { createCoverageMarkerReporter } from "../lib/gates/coverage-marker.ts";

/**
 * 配置文件的返回形状。vitest 用模块声明合并给 `ViteUserConfig` 加了 `test?: VitestInlineConfig`，
 * 而 `defineConfig` 吃的正是这个形状。别的名义都不对：`UserConfig` 在 `vitest/config` 里
 * 就叫 `ViteUserConfig` 导出（再写一次别名等于没引到），`Parameters<typeof defineConfig>[0]`
 * 合出来是重载联合（函数类型，取 `.test` 直接落空），`TestUserConfig` 是 test 块本身的类型。
 */
type PackageConfig = ViteUserConfig;

type TestConfig = NonNullable<PackageConfig["test"]>;
type CoverageConfig = NonNullable<TestConfig["coverage"]>;

/**
 * 覆盖率覆盖项的形状。`include` 不在其中：统计范围由 `coverageInclude`（强调项）加上
 * `COVERAGE_ALL_SOURCE`（全源码）在工厂里合成，两处各写一份必然漂移。`thresholds` 也不在其中：
 * 覆盖率判据只有一处（gates 的 coverage 门），
 * 在包内再写一份 vitest 阈值会让同一个读数有两个裁判，改一处忘另一处就分叉。
 */
type CoverageOverride = Omit<Partial<CoverageConfig>, "include" | "thresholds">;

/**
 * `test` 覆盖项：类型面不允许 `coverage`。
 * 运行期另有 `Object.hasOwn` 一道（JS 调用方与断言构造出来的对象兜底）：`test.coverage`
 * 会整块替换公共覆盖率配置（reporter、排除表、统计目录），覆盖率产物就没了。
 */
type TestOverride = Omit<TestConfig, "coverage"> & { coverage?: never };

/** 公共覆盖率排除表；需要追加排除项的包在自己的配置里展开它，避免覆盖后丢掉公共项。 */
export const COVERAGE_EXCLUDES: readonly string[] = [
  ...COVERAGE_SCOPE_EXCLUDES,
  // 消费包的真实非源码树：客户端构建产物（build-client*.mjs 写 client.js）。
  // test / node_modules / scripts / agents / 声明文件 / 生成物已经在
  // COVERAGE_SCOPE_EXCLUDES 里，不在这里重复一份。
  "build-client*",
  "client.js",
];

/** 公共覆盖率配置；`include` 在工厂里由 `coverageInclude` 与全源码模式合成。 */
const COVERAGE_BASE: CoverageConfig = {
  provider: "v8",
  exclude: [...COVERAGE_EXCLUDES],
  // json-summary 是判据本体：gates 的 coverage 门只读它（四项原始计数都在里面）。
  // json 与 lcov 留着是给人看的（lcov 能被编辑器与覆盖率插件直接消费），不是门禁输入。
  reporter: ["text", "json-summary", "json", "lcov"],
  reportsDirectory: "coverage",
};

/** 共享包必须内联：外部化时它的 `import "react"` 交给 Node 加载器，绕开 dedupe 与 `vi.mock`。 */
const SHARED_INLINE = /@jayyuen66\/dsh-plugin-shared/u;

/** 客户端行的 Node 测试入口：`./client` 的 `node` 条件指向它，发布包里没有源码入口。 */
const CLIENT_NODE_ENTRY = createRequire(import.meta.url).resolve(
  "@jayyuen66/dsh-plugin-shared/client",
);

/** 公共 test 块；`include` 放宽到 spec 命名与全部 TS 扩展位，见下方原注释。 */
const TEST_BASE: TestConfig = {
  // 用例形态放宽到 spec 命名与全部 TS 扩展位（.tsx/.mts/.cts）：旧规则只认
  // `test/**/*.test.ts`，其余形态与命名的用例会被静默漏跑，且 vitest 不报错。
  // 目录仍收在 test/ 下——与源码同目录的用例不是本工作区的约定。
  include: ["test/**/*.{test,spec}.{ts,tsx,mts,cts}"],
  environment: "node",
  testTimeout: 20_000,
  // 覆盖率运行标记：只有成功跑完且报告落盘后才会写；onTestRunStart 先删旧标记，
  // 失败运行因此不会留下可复用的证据。这个 reporter 不产生终端输出。
  reporters: ["default", createCoverageMarkerReporter()],
  // node_modules 下的包默认被外部化，交给 Node 加载器：它按产物自己的位置解析
  // `import "react"`，绕开 dedupe 与 vi.mock。把 shared 内联进 Vite 流水线，
  // dist 里的 react 导入才走同一套解析，mock 才作用在同一个模块实例上。
  server: { deps: { inline: [SHARED_INLINE] } },
};

/** 公共覆盖率配置与 test 块里真正因包而异的那一项。 */
export interface PackageVitestOptions {
  /** `coverage.include` —— 本包该被统计的源文件（各包只有这里不同）；空数组/空串在工厂即抛。 */
  coverageInclude: string[];
  /** 覆盖率覆盖项：逐键合并到公共配置。要例外就在这里写，不要在 `test` 里塞 `coverage`。 */
  coverage?: CoverageOverride;
  /**
   * 追加/覆盖 test 字段（少用；出现即应在包内配置里写明为什么）。
   * `server.deps.inline` 例外：它只会被追加，不会被替换。
   */
  test?: TestOverride;
}

/**
 * 只保留值不为 `undefined` 也不为 `null` 的键：两者都表示"继承"，不是"清空"。
 *
 * 为什么运行期还要过滤：`exactOptionalPropertyTypes` 只挡得住字面量；JS 调用方、经断言或
 * 外部数据构造出来的对象仍可能带着 `undefined` / `null` 属性。`exclude: undefined` 会在
 * 启动期炸成 `resolved.coverage.exclude is not iterable`；`reporter: undefined` 则会让
 * 覆盖率产物整个不落盘，而 gates 的 coverage 门只能报「没有 coverage-summary.json」。
 *
 * `null` 走同一支是被实测逼出来的：`{ ...COVERAGE_BASE, ...{ exclude: null } }` 之后
 * `exclude` 就是 `null`（不是 `undefined`，`??` 不接），vitest 启动期才炸
 * `resolved.coverage.exclude is not iterable`；而写 `exclude: null` 的人想要的显然是"保留默认"。
 * 只删 `undefined` 就等于让同一语义的两种写法一个继承、一个炸。
 *
 * @param value - 覆盖项；`undefined` / `null` 时返回空对象
 * @returns 去掉 `undefined` 与 `null` 值之后的浅拷贝
 */
function inheritUndefined<Value extends object>(value: Value | undefined | null): Partial<Value> {
  if (value === undefined || value === null) {
    return {};
  }
  const inherited: Partial<Value> = { ...value };
  for (const key of Object.keys(inherited)) {
    const entry: unknown = Reflect.get(inherited, key);
    if (entry === undefined || entry === null) {
      Reflect.deleteProperty(inherited, key);
    }
  }
  return inherited;
}

/**
 * 合并 test 覆盖项。普通字段按调用方覆盖；`server.deps.inline` 特殊——它只增不减。
 *
 * 为什么必须保护 inline：`{ ...TEST_BASE, ...override }` 是键级展开，调用方只要写
 * `test.server`（哪怕只是加一条 fs 规则），整个 `deps` 都会被换掉，共享包退回 Node 加载器，
 * 它的 `require("react")` 绕过 `vi.mock("react")`，症状是卡片用例拿到真实 React 的 hook。
 * 一个决定 mock 语义的键不该能被"顺带"覆盖掉，所以这里把基线的 inline 追加回去，
 * 允许调用方只加自己的模式，不允许删掉共享包那一条。
 *
 * @param override - 已经过 `inheritUndefined` 的 test 覆盖项
 * @returns 合并后的 test 块
 */
function mergeTest(override: TestConfig | undefined): TestConfig {
  if (override === undefined) {
    return TEST_BASE;
  }
  const merged: TestConfig = { ...TEST_BASE, ...override };
  if (override.server !== undefined) {
    const ownInline = override.server.deps?.inline;
    // `true` 是"全部内联"，比基线名单更强，原样保留；数组则只许追加，不许删掉共享包那条。
    // 只认 `true` 与数组两种形态：其余取值（`false` 是最容易误写的一种，而
    // `ServerDepsOptions.inline` 的类型本来就是 `(string | RegExp)[] | true`）必须退回基线名单。
    // 直接展开一个非数组会抛 `ownInline is not iterable`，把「想关掉内联」的配置错误变成一张
    // 看不懂的启动栈；而真要关掉共享包内联又与这个文件存在的理由矛盾，所以这里静默保留基线，
    // 由类型检查去报那一处误写。
    const inline =
      ownInline === true ? true : [SHARED_INLINE, ...(Array.isArray(ownInline) ? ownInline : [])];
    merged.server = {
      ...override.server,
      deps: { ...override.server.deps, inline },
    };
  }
  return merged;
}

/**
 * 断言 `coverageInclude` 的每个模式都能在测试根下命中至少一个文件（按覆盖率排除表过滤后）。
 *
 * 为什么不能只查"非空字符串"：`coverage.include` 匹配不到任何文件时，v8 的汇总里没有测量
 * 对象，报告打出 `All files 0` ——"统计范围塌成空集"与"全部覆盖"在输出上不可区分。
 * 搬给 gates 之后这仍然要在配置期拦：coverage 门会把分母 0 判成「没量到」（`empty:` 前缀），
 * 但那时已经跑完一整轮测试，早一点炸能省一整条腿。
 * 检查点放在 `configResolved`：那里拿到的 `config.root` 是 CLI `--root` 解析后的真实根，
 * 既不依赖进程启动目录，也不会因为 `--root` 与 cwd 不同而查错目录。
 *
 * @param patterns - 原始 `coverageInclude`（未经 vitest 的 `/**` 归一化）
 * @param root - Vite 解析后的测试根
 * @param exclude - 生效的覆盖率排除表
 * @throws 任一模式零命中时抛出，点名模式与根
 */
export async function assertCoverageIncludeMatches(
  patterns: readonly string[],
  root: string,
  exclude: readonly string[],
): Promise<void> {
  // 每个模式逐个取命中，取到第一份**文件**就收工：这里判的是"有没有测量对象"，不是给覆盖率做统计。
  // 模式只有几条，串行足够快。
  //
  // 必须带 withFileTypes 并用 isFile() 过滤：不带时拿不到 Dirent 信息，`glob("dist/**")` 的
  // 首项就是目录 `dist` 自己——一个只匹配到目录的 include（比如把 `lib/**/*.ts` 误写成
  // `lib/**`）会在这里被判成"命中存在"，而 v8 侧一份文件都没有，四项 100% 照旧全绿。
  const missing: string[] = [];
  // 循环里的 await 是刻意的、也是这条判据唯一干净的写法：`glob` 只吐异步迭代器，
  // 而这里要「取到第一份文件就收工」——先展开成全量数组再 some(…) 会把整个命中面读进内存，
  // 而且 `Array.fromAsync` 不在本包 ES2024 的 lib 里。串行开销可忽略：模式只有几条。
  for (const pattern of patterns) {
    const iterator = glob(pattern, { cwd: root, exclude: [...exclude], withFileTypes: true });
    let hitFile = false;
    // oxlint-disable-next-line eslint/no-await-in-loop -- 见上：glob 只有异步迭代器，且要短路
    for await (const entry of iterator) {
      if (entry.isFile()) {
        hitFile = true;
        break;
      }
    }
    if (!hitFile) {
      missing.push(pattern);
    }
  }
  if (missing.length > 0) {
    throw new Error(`coverageInclude 在 ${root} 下没有命中任何文件：${missing.join("、")}。`);
  }
}

/** Vite 插件：配置解析完成时普查统计范围，抛错即启动失败（`config.root` 已含 `--root` 结果）。 */
function coverageIncludeCensus(patterns: readonly string[], exclude: readonly string[]): Plugin {
  return {
    name: "shared/census",
    configResolved: (config) => assertCoverageIncludeMatches(patterns, config.root, exclude),
  };
}

/**
 * 公共部分：各份配置里逐字相同的那部分，从今往后只有一处。
 * `testTimeout: 20_000` 是各包共同值（vitest 默认 5000）；继承它只会放宽不会收紧，
 * 故不会把任何已过用例变成不稳定。
 *
 * react 族不再有文件系统别名：`path.resolve(process.cwd(), "node_modules/react")` 绑定的是
 * 进程启动目录而不是测试根。实测从工作区根用 `--config <包>/vitest.config.ts --root <包>`
 * 跑时，别名指向一个不存在的目录，用例直接报 `Cannot find package 'react'`；而 cwd 下若
 * 恰有另一份 React，就会静默换成另一份实例。`resolve.dedupe` 在解析期按 Vite 根去重，
 * 不经过 cwd，且子路径（`react/jsx-runtime`、`react-dom/client`）仍走原包的 exports 映射
 * ——同一个模块 id 由 dedupe 保证，mock 与共享组件因此仍落在同一个实例上。
 *
 * rolldown 也进 dedupe：Vite 8.4.4 声明 rolldown ~1.5.0，不同安装布局下测试里经 Vite
 * 加载的构建编排（build-host.mjs 等）可能解析到 Vite 自己的嵌套副本，而磁盘构建脚本按
 * catalog 钉版解析；两份 rolldown 的压缩产物不一致时，同一份源码在 freshness 用例里会被
 * 误报为过期。dedupe 让两处都取包根的 rolldown，测试内的内存构建与磁盘产物回到同一版本。
 */
export function definePackageConfig(options: PackageVitestOptions): PackageConfig {
  const { coverageInclude, coverage, test } = options;
  // 统计范围 = 本包声明的模式 + 全源码模式。各仓的 coverageInclude 仍然保留为
  // 「显式强调项」（例如 host.ts / src 下的运行时面），但不再是分母上限：
  // 用户选择的验收口径是「仓内全部非测试 TS 源码」，排除项统一由
  // COVERAGE_EXCLUDES 表达，避免十个仓各写一份 include 时继续漏文件。
  const effectiveInclude = [...new Set([...coverageInclude, COVERAGE_ALL_SOURCE])];
  // 统计范围塌成空集/缺件时汇总里没有测量对象，vitest 对此不报错，只能在这里拦。
  if (coverageInclude.length === 0 || coverageInclude.some((entry) => entry.trim().length === 0)) {
    throw new Error("coverageInclude 不能为空或含空串：缺了测量对象，覆盖率读数是空的。");
  }
  // `test: null` 也要放过：`Object.hasOwn(null, …)` 抛的是 TypeErrors（`Cannot convert
  // undefined or null to object`），错误信息里既没有字段名也没有"覆盖项"三个字，读起来像是
  // 配置文件本身坏了。null 与 undefined 一样按"没写"处理。
  // 收成 `unknown` 再判：`test` 的静态类型已经排除 null（所以直接比 `!== null` 会被
  // no-unnecessary-condition 判成死分支），但这条判据存在的理由恰恰是「JS 调用方与断言
  // 构造出来的对象不信类型声明」——用 `typeof` 收窄才能既保住运行期兜底又不留死条件。
  const testExtra: unknown = options.test;
  if (typeof testExtra === "object" && testExtra !== null && Object.hasOwn(testExtra, "coverage")) {
    throw new Error("test.coverage 不允许：覆盖率请走 coverage 参数逐键合并。");
  }
  const coverageOverrides = inheritUndefined(coverage);
  // 类型面已 Omit 掉 thresholds，但仍要一道运行期的具名拒绝：JS 调用方与断言构造出来的
  // 对象不信类型声明，而 thresholds 一旦漏进来就成了第二个裁判——vitest 先按它判红/判绿，
  // gates 的 coverage 门随后按同一份 summary 给出相反结论，读报告的人无从判断该信哪一边。
  const coverageExtra: unknown = coverageOverrides;
  if (
    typeof coverageExtra === "object" &&
    coverageExtra !== null &&
    Object.hasOwn(coverageExtra, "thresholds")
  ) {
    throw new Error(
      "thresholds 不允许：覆盖率红线由 gates 的 coverage 门判，vitest 这层不再设阈值。",
    );
  }
  const coverageExclude = coverageOverrides.exclude ?? COVERAGE_BASE.exclude ?? [];
  return defineConfig({
    // 客户端行在浏览器里是 `__ModuleLoader__` UMD，Node 测试直接执行会在 window 处抛错。
    // 测试侧把公开说明符映射到 `./client` 的 node 条件产物（ESM）；宿主仍从
    // exports["./client"].default 取 UMD。映射目标必须是**发布产物**：`files` 只带 dist，
    // 源码路径（lib/client-entry.ts）在 registry 安装态里不存在，映射过去等于让消费仓无测试可跑。
    plugins: [coverageIncludeCensus(effectiveInclude, coverageExclude)],
    resolve: {
      alias: {
        "@jayyuen66/dsh-plugin-shared/client": CLIENT_NODE_ENTRY,
      },
      dedupe: ["react", "react-dom", "rolldown"],
    },
    test: {
      ...mergeTest(inheritUndefined(test)),
      coverage: {
        ...COVERAGE_BASE,
        ...coverageOverrides,
        include: effectiveInclude,
      },
    },
  });
}
