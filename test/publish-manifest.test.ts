// test/publish-manifest.test.ts —— 发布形态检查：入口必须**与发布器无关**地可解析。
//
// 为什么值得一条测试：其余检查都在源码侧（内存构建 vs 磁盘 dist），而真实故障都发生在装出去
// 之后。两类问题分别是：入口指向没随包发出去的文件；入口覆盖写在 `publishConfig` 里——
// pnpm 发布时把它合并到顶层，npm 不合并，同一个仓库换个发布器就发出一个 import 必失败的包，
// 而构建全部通过、测试全部通过。这里不模仿任何发布器的实现，而是把不变式写成断言：**顶层入口自己就
// 完整可解析，且 publishConfig 不再承载入口字段**，于是两套发布器语义的差恒为空。
import { existsSync } from "node:fs";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";

const pkgDir = path.join(import.meta.dirname, "..");

/**
 * 两类文件都禁止出现的内容：日期、只在"这一轮/下一轮"语境里成立的措辞、绝对路径、家目录。
 * 这些内容对任何读者都没有信息量。
 */
const FORBIDDEN_EVERYWHERE: readonly RegExp[] = [
  /\/Users\/\S+/u,
  /~\/\.dsh/u,
  /\b20\d\d-\d\d-\d\d\b/u,
  /四轮|本轮未|第\s?\d\s?轮|已作废/u,
];

/**
 * 只在**发布产物**里禁止的：兄弟包标识符。源码注释里列"哪些卡片已用这个 helper"是有用的
 * 消费方清单；但产物会被装进只装了 shared 的消费方，留下那些名字等于暗示一个并不存在的依赖。
 * 构建时注释会被移除，所以这条本来就只在产物里有意义。
 */
const FORBIDDEN_IN_ARTIFACTS: readonly RegExp[] = [
  ...FORBIDDEN_EVERYWHERE,
  /\b(?:quality-gate|danger-guard|zvec-grep|ocr-review|lesson-loop|session-rescue|ctx-observe|dir-prep|memory-insight|plugin-hot-reload)\b/u,
];

/** `publishConfig` 里唯一允许出现的字段：可见性与源，都不是入口字段。 */
const ALLOWED_PUBLISH_CONFIG = new Set(["access", "registry"]);

/** package.json 里与入口有关的那部分形状；其余字段本测试不关心。 */
interface Manifest {
  readonly version?: string;
  readonly main?: string;
  readonly types?: string;
  readonly exports?: Record<string, unknown>;
  readonly files?: readonly string[];
  /** false，或一份「有副作用的文件」清单；客户端 UMD 必须落在后者里。 */
  readonly sideEffects?: boolean | readonly string[];
  readonly publishConfig?: Record<string, unknown>;
  readonly dependencies?: Record<string, string>;
  readonly devDependencies?: Record<string, string>;
  readonly peerDependencies?: Record<string, string>;
  readonly peerDependenciesMeta?: Record<string, { readonly optional?: boolean }>;
  readonly engines?: Record<string, string>;
  readonly dsh?: {
    readonly client?: { readonly platform?: string; readonly immediately?: boolean };
  };
}

/** 一条 `files` 模式归类后的两种形态。 */
type PatternShape =
  /** 目录或后缀模式：列该目录（可递归）下以 `extension` 结尾的文件。 */
  | { readonly kind: "glob"; readonly dir: string; readonly extension: string }
  /** 精确文件名：带点号又无通配的条目是**文件名**（`README.zh-CN.md`），不是后缀过滤。 */
  | { readonly kind: "exact"; readonly file: string };

/**
 * 把 `files` 的一条模式归类。本包实际用到的只有三种写法：裸文件名、目录名、`dir/*.ext`。
 *
 * 「精确文件名」这一类不能和后缀过滤混为一谈，而且必须是**判别联合**而不是一个布尔开关：
 * 开关方案下两种形态挤在同一个 `extension` 字段里 —— 精确形态要存的是完整文件名，
 * 后缀形态要存的是 `.svg`，一个字段装不下两者，于是实现只能二选一。旧实现选了后缀，
 * 于是 `icon.svg` 被读成「收所有 `.svg` 的文件」：精确条目因此**完全失效**，
 * `expand` 一条文件都没返回。
 *
 * 集合虚高或虚低都会让「入口都在 files 覆盖内」这条断言失真。实测两种方向都出现过：
 * 虚高时未列入 files 的 `CHANGELOG.md` 也被算进去（`tar tzf` 确认它并不随包发布）；
 * 虚低时同一套检查复制到兄弟包，第一版就把 `main: "host.js"` 误报成「不在 files 覆盖内」，
 * 而那个包的文件确实随包发布。判别联合让两者在类型上就分得开，不必靠注释提醒。
 *
 * @param entry - `files` 数组里的一项
 * @returns 该模式要列的目录与后缀过滤，或一个精确文件名
 */
function shapeOf(entry: string): PatternShape {
  const dot = entry.lastIndexOf(".");
  const star = entry.indexOf("*");
  if (star !== -1) {
    return {
      kind: "glob",
      dir: entry.slice(0, star).replace(/\/$/u, ""),
      extension: entry.slice(dot),
    };
  }
  if (!entry.includes(".")) {
    return { kind: "glob", dir: entry, extension: "" };
  }
  return { kind: "exact", file: entry };
}

/**
 * 按 `files` 模式列出包内确实存在的文件（相对包根、`/` 分隔）。
 * @param shape - 见 {@link shapeOf}
 * @returns 命中的文件清单
 */
async function expand(shape: PatternShape): Promise<string[]> {
  if (shape.kind === "exact") {
    return existsSync(path.join(pkgDir, shape.file)) ? [shape.file] : [];
  }
  const names = await readdir(path.join(pkgDir, shape.dir), { recursive: shape.dir !== "." });
  return names
    .map((name) => name.split(path.sep).join("/"))
    .filter((name) => shape.extension === "" || name.endsWith(shape.extension))
    .map((name) => path.posix.join(shape.dir, name));
}

/**
 * 递归收集一条 `exports` 值里的具体目标文件。通配条目（值含 `*`）没有可验证的固定文件，跳过。
 * @param value - `exports` 里某一键的值（字符串或条件对象）
 * @returns 该条目要求存在的包内路径
 */
function filesOf(value: unknown): string[] {
  if (typeof value === "string") {
    return value.includes("*") ? [] : [value];
  }
  if (typeof value === "object" && value !== null) {
    return Object.values(value as Record<string, unknown>).flatMap((nested) => filesOf(nested));
  }
  return [];
}

/** 入口目标的相对形态（去掉 `./` 前缀）。 */
function asRelative(target: string): string {
  return target.replace(/^\.\//u, "");
}

/**
 * 入口目标允许的三种形态。dist 是编译产物；`config/*.json` 是给消费方 `extends` 用的
 * 数据文件（tsconfig 基线），本来就该按原样发；`package.json` 是宿主读展示元数据要的出口。
 * 除此之外都算源码形态泄漏。
 * @param file - 入口目标的原始串
 * @returns 该目标是否属于允许的形态
 */
function isArtifactForm(file: string): boolean {
  return (
    file.startsWith("./dist/") ||
    (file.startsWith("./config/") && file.endsWith(".json")) ||
    file === "./package.json"
  );
}

/**
 * manifest 里全部需要落地的入口文件：main、types 与每个 exports 具体目标。
 * @param manifest - 解析后的 package.json
 * @returns 目标清单，每项带来源标签以便失败时指出出处
 */
function entryFiles(manifest: Manifest): readonly { label: string; file: string }[] {
  const flat = Object.entries(manifest.exports ?? {}).flatMap(([specifier, value]) =>
    filesOf(value).map((file) => ({ label: specifier, file })),
  );
  const scalars = [
    ...(typeof manifest.main === "string" ? [{ label: "main", file: manifest.main }] : []),
    ...(typeof manifest.types === "string" ? [{ label: "types", file: manifest.types }] : []),
  ];
  return [...scalars, ...flat];
}

/**
 * 发布器无条件附带的文件：这三件不受 `files` 约束（README/LICENSE 是法定附带，package.json
 * 是包身份本身）。检查要按真实语义建，而不是把这三件塞进 `files` 去迁就断言。
 */
const ALWAYS_SHIPPED = ["package.json", "README.md", "LICENSE"];

/**
 * 读 manifest 与它应当发出去的文件清单。
 * @returns manifest 本体与 `files` 展开后的集合（含发布器无条件附带的三件）
 */
async function readSurface(): Promise<{ manifest: Manifest; shipped: Set<string> }> {
  // type-escape: 负向用例故意构造不符合静态类型的运行期输入，验证门禁/运行期如实拒绝而不是被类型擦除骗过
  const manifest = JSON.parse(
    await readFile(path.join(pkgDir, "package.json"), "utf8"),
  ) as unknown as Manifest;
  const groups = await Promise.all((manifest.files ?? []).map((entry) => expand(shapeOf(entry))));
  return { manifest, shipped: new Set([...groups.flat(), ...ALWAYS_SHIPPED]) };
}

describe("发布形态", () => {
  it("files 覆盖全部入口目标（换个发布器也不会发出悬空入口）", async () => {
    const { manifest, shipped } = await readSurface();
    const targets = entryFiles(manifest);

    expect(targets.length, "入口面不该是空的").toBeGreaterThan(0);

    for (const target of targets) {
      expect(
        shipped.has(asRelative(target.file)),
        `${target.label} 指向 ${target.file}，但它不在 files 覆盖范围内`,
      ).toBe(true);
    }
  });

  it("入口一律指向构建产物，源码目录不参与发布", async () => {
    const { manifest } = await readSurface();
    for (const target of entryFiles(manifest)) {
      expect(target.file, `${target.label} 不该指源码`).not.toMatch(/(?<lead>^|\/)lib\//u);
      expect(isArtifactForm(target.file), `${target.label} 形态不对：${target.file}`).toBe(true);
    }
  });

  it("客户端行声明与 ./client 入口同源", async () => {
    const { manifest } = await readSurface();

    expect(manifest.dsh?.client?.platform).toBe("web");
    expect(manifest.exports?.["./client"]).toBeDefined();
    expect(manifest.exports?.["."]).toMatchObject({ default: "./dist/plugin.js" });
  });

  it("sideEffects 只把客户端 UMD 标成有副作用，其余产物照旧交给 tree shaking", async () => {
    // dist/client.js 不是 ES 模块：顶层直接调 window.__ModuleLoader__.load(...)。包级
    // `sideEffects: false` 会让打包器认为这个文件可以整份丢掉，而它一旦被丢，宿主模块表里
    // 就没有这条客户端行，各消费方对 `@jayyuen66/dsh-plugin-shared/client` 的 require 全部
    // 失去供应、设置卡整块不激活（"missed the module table"）。所以清单必须专指这一个文件。
    const { manifest } = await readSurface();

    expect(manifest.sideEffects, "客户端 UMD 必须被标成有副作用").toStrictEqual([
      "./dist/client.js",
    ]);
  });

  it("根入口的 types 与运行期同一个 barrel，声明真的带 name/apply", async () => {
    // 只看 exports["."].default 不够：types 曾指向手写的 dist/index.d.ts，而运行期是
    // dist/plugin.js（多 name/apply），两边是两份清单。现在由 tsc 从 lib/plugin.ts 产出
    // dist/types/plugin.d.ts，必须与运行期同源。
    const { manifest } = await readSurface();

    expect(manifest.types).toBe("./dist/types/plugin.d.ts");
    expect(manifest.exports?.["."]).toMatchObject({
      types: "./dist/types/plugin.d.ts",
      default: "./dist/plugin.js",
    });

    const declaration = await readFile(path.join(pkgDir, "dist", "types", "plugin.d.ts"), "utf8");

    expect(declaration).toMatch(/export \* from "\.\/index\.js"/u);
    // name 改成从 package-name.ts 转发（单一真源）之后，声明产物是 re-export 形态而不是
    // `export declare const name`；两者对 Loader 等价，断言的意图是「name 在这份声明里可见」。
    expect(declaration).toMatch(/export (?:declare const name\b|\{ PACKAGE_NAME as name \})/u);
    expect(declaration).toMatch(/export declare function apply\b/u);
    // 不再有第二份根运行期产物：它没有 exports 指向，只会白占发布体积。
    expect(existsSync(path.join(pkgDir, "dist", "index.js"))).toBe(false);
    expect(existsSync(path.join(pkgDir, "dist", "index.d.ts"))).toBe(false);
  });

  it("files 里的精确文件名条目确实被算进发布集合（shapeOf/expand 的回归防线）", async () => {
    // 单独钉住这两件事，因为它们坏掉时**上面那道入口覆盖断言不会响**：
    //   · 精确条目没被算进来 → 集合虚低 → 入口一旦靠精确条目承载就会误报；
    //   · 精确条目被当成后缀过滤 → 集合虚高 → 门禁对自己的约束放松。
    // 旧实现正是后者：`icon.svg` 被读成「收所有 .svg」，于是把未列入 files 的
    // `CHANGELOG.md` 之类的文件也算进去，而上面那道断言照样全绿。
    const { manifest, shipped } = await readSurface();
    const exact = (manifest.files ?? []).filter(
      (entry) => !entry.includes("*") && entry.includes("."),
    );

    expect(exact.length, "本包的 files 里应当有精确文件名条目可供验证").toBeGreaterThan(0);

    for (const entry of exact) {
      // 一条断言同时钉住 kind 与 file：精确形态必须携带完整文件名。这是旧实现唯一失效的
      // 那一位，而上面那道「入口覆盖」断言对它毫无反应。
      expect(shapeOf(entry), `${entry} 应归类为精确文件名并携带完整文件名`).toStrictEqual({
        kind: "exact",
        file: entry,
      });
      expect(shipped.has(entry), `${entry} 是精确条目，却没被算进发布集合`).toBe(true);
    }
  });

  it("publishConfig 只留可见性与源，不留入口覆盖", async () => {
    const { manifest } = await readSurface();
    for (const key of Object.keys(manifest.publishConfig ?? {})) {
      expect(ALLOWED_PUBLISH_CONFIG.has(key), `publishConfig.${key} 会被 npm 忽略`).toBe(true);
    }
  });

  it("dist 里没有内部指涉（绝对路径、家目录、日期、兄弟包名）", async () => {
    const { shipped } = await readSurface();
    const artifacts = [...shipped].filter(
      (file) => file.endsWith(".js") || file.endsWith(".d.ts") || file.endsWith(".json"),
    );

    expect(artifacts.length, "至少要扫到产物文件").toBeGreaterThan(0);

    const texts = await Promise.all(
      artifacts.map(async (file) => ({
        file,
        text: await readFile(path.join(pkgDir, file), "utf8"),
      })),
    );
    for (const artifact of texts) {
      for (const pattern of FORBIDDEN_IN_ARTIFACTS) {
        expect(pattern.test(artifact.text), `${artifact.file} 命中内部指涉 ${pattern}`).toBe(false);
      }
    }
  });

  it("源码同样没有内部指涉——产物检查看不见注释里的编号与日期", async () => {
    // 产物那条检查只读 dist，而 rolldown 构建时会移除注释：源文件里写着的工单号、日期、
    // "下一轮"这类只在协作当时有意义、对任何读者都没有信息量的措辞，会整条漏过产物检查。
    // 同一组规则必须再扫一遍源码与文档，否则"清理"只是一次性动作，没有回归保护。
    const listed = await readdir(path.join(pkgDir, "lib"), { recursive: true });
    const libSources = listed
      .filter((name): name is string => typeof name === "string" && name.endsWith(".ts"))
      .map((name) => path.join("lib", name));
    const configNames = await readdir(path.join(pkgDir, "config"));
    const configSources = configNames
      .filter((name) => name.endsWith(".ts"))
      .map((name) => path.join("config", name));
    const docs = ["README.md", "README.zh-CN.md", "CHANGELOG.md"].filter((name) =>
      existsSync(path.join(pkgDir, name)),
    );
    const sources = [...libSources, ...configSources, ...docs];

    expect(sources.length, "至少要扫到源码文件").toBeGreaterThan(0);

    const texts = await Promise.all(
      sources.map(async (file) => ({
        file,
        text: await readFile(path.join(pkgDir, file), "utf8"),
      })),
    );
    for (const source of texts) {
      for (const pattern of FORBIDDEN_EVERYWHERE) {
        expect(pattern.test(source.text), `${source.file} 命中内部指涉 ${pattern}`).toBe(false);
      }
    }
  });
});

/** 宿主 dsh 家族的包名前缀（本组三条判据都要按它筛，收常量）。 */
const DSH_FAMILY_PREFIX = "@deepseek-ai/dsh-";

describe("宿主依赖的版本形状（升级保护）", () => {
  it("@deepseek-ai/* 除纯解析器外一律不进 dependencies：其余宿主包会装出第二份", async () => {
    // 固定的是「检查全部通过但宿主瘫痪」这一类问题。本包只要被消费方声明成普通依赖，profile 的 hoisted
    // 安装就会把这批 @deepseek-ai/* 安装成**真实目录**，与宿主进程里已有的那份并存在一起。
    // 而 `@deepseek-ai/dsh-tools` 的 TOOL_RUNTIME_SCHEDULER 是普通 Symbol（不是 Symbol.for），
    // 符号身份按模块实例计算：宿主 dsh-agent-loop 用自己那份的 Symbol 去读由副本挂载出来的
    // ToolRuntime，得到 undefined，于是每一次原生工具调用都抛
    // "Cannot read properties of undefined (reading 'prepare')"，整个 profile 的工具一起失效。
    // 构建、类型检查与本包测试在此之前全部通过，检查只能落在 manifest 上。
    const { manifest } = await readSurface();
    // `dsh-fs-patch` 是唯一允许的例外：纯解析器，没有服务实例、没有模块级状态，
    // 多一份也不会像 dsh-tools 那样按 Symbol 身份分裂。它必须随本包一起装出去，
    // 因为支持窗口内并非每个宿主都自带这个包，而 apply_patch 的语法必须与执行它的
    // 宿主同源。
    const PURE_HOST_DEPENDENCIES = new Set(["@deepseek-ai/dsh-fs-patch"]);
    const leaked = Object.keys(manifest.dependencies ?? {}).filter(
      (name) => name.startsWith("@deepseek-ai/") && !PURE_HOST_DEPENDENCIES.has(name),
    );

    expect(leaked, "这些宿主包会随消费方装进 profile，产生第二份实例").toStrictEqual([]);
  });

  it("每一条 peer 都在 peerDependenciesMeta 里显式标注过", async () => {
    // 缺省即「必需」——而必需 peer 在 npm 7+ 是装不上就 ERESOLVE，不是一条警告。本包只有一条
    // 真是必需（`dsh-output-retention` 被 lib/text.ts 值导入），其余都要 optional: true，
    // 否则消费方会被这个库替宿主包要一份它本来自带的东西。「加 peer 忘了加 meta」这种不对称
    // 别的检查都看不见：类型、构建、用例、exports 一致性全部通过。
    const { manifest } = await readSurface();
    const peers = Object.keys(manifest.peerDependencies ?? {});

    expect(peers.length, "至少要有一条 peer 才有可检查的对象").toBeGreaterThan(0);

    const silent = peers.filter((name) => manifest.peerDependenciesMeta?.[name] === undefined);

    expect(silent, "这些 peer 没写 optional，会被消费方的安装器读成硬要求").toStrictEqual([]);
  });

  it("PTC 类型包是 optional peer，dev 线仍精确锁定官方版本", async () => {
    // shared 的 d.ts 会裸 import `@deepseek-ai/dsh-tool-registry-ptc/types`；把它声明成
    // optional peer，才能让不碰 PTC 载荷的消费方不被安装器要求装它。真正引用载荷类型或
    // 自建 PTC 事件的消费方，仍要在自己的 devDependencies 里钉同一枚精确版本。
    // alpha.3 把宿主包从 `dsh-tool-executor-ptc` 改名为 `dsh-tool-registry-ptc`；旧包在
    // registry 上停在 alpha.2，新包自 alpha.3 起发布。
    const { manifest } = await readSurface();

    expect(
      manifest.peerDependencies?.["@deepseek-ai/dsh-tool-registry-ptc"],
      "PTC 包的 peer 窗口应与宿主族同一条",
    ).toBe("^0.4.1-alpha.1");
    expect(
      manifest.peerDependenciesMeta?.["@deepseek-ai/dsh-tool-registry-ptc"]?.optional,
      "PTC 包不是所有 ./tool 消费方都需要的，peer 必须 optional",
    ).toBe(true);
    expect(
      manifest.devDependencies?.["@deepseek-ai/dsh-tool-registry-ptc"],
      "dev 线必须精确锁定 shared 自己编译用的那一版",
    ).toBe("0.4.1-alpha.1");
    expect(
      manifest.peerDependencies?.["@deepseek-ai/dsh-tool-executor-ptc"],
      "旧 PTC 包名不得残留：alpha.3 起 registry 不再发布它",
    ).toBeUndefined();
  });

  it("devDependencies 里的 dsh-* 家族一律精确锁定版本，不留任何范围算子", async () => {
    // registry 上的 dist-tag 是实测发现过的易错点（复跑：`npm view @deepseek-ai/dsh-session dist-tags`）：
    // `latest` 指向的是一个**远早于宿主 ABI** 的版本，本包在用的那一支走 `next`。精确锁定版本是让「不带版本地
    // `pnpm add @deepseek-ai/dsh-session` 装成远古版本」这件事不可能发生的最小条件；
    // 一旦放宽成 `^`/`~`，宿主某天发 0.3.0 就会自动跟上去，而插件与宿主 ABI 耦合，
    // 那等于让本包在没有测试的情况下换掉编译用的宿主类型声明。
    // 只判 dev这一侧 段：它才是本包真正装下来的那一份。peer 记录的是「运行期由宿主提供」，
    // 装什么版本由宿主决定，判据在下面那条。
    const { manifest } = await readSurface();
    const dshDev = Object.entries(manifest.devDependencies ?? {}).filter(([name]) =>
      name.startsWith(DSH_FAMILY_PREFIX),
    );

    expect(dshDev.length, "至少要锁定一个 dsh-* 开发依赖").toBeGreaterThan(0);

    for (const [name, range] of dshDev) {
      expect(range, `${name} 必须是精确版本，实际 ${range}`).toMatch(
        /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.+-]+)?$/u,
      );
    }
  });

  it("devDependencies 里的 dsh-* 全部同版本（不许装出第二份宿主类型）", async () => {
    // 宿主类型被这些包以 type-only 方式消费；同一次安装里出现两个 dsh-session 的拷贝，
    // nominal 类型（官方加标识的字符串、投影状态）会开始互相不认，而那不报编译错、只报运行期
    // 「认不出这个 callId」。同版本是让这件事不发生的最小条件。
    const { manifest } = await readSurface();
    const versions = Object.entries(manifest.devDependencies ?? {})
      .filter(([name]) => name.startsWith(DSH_FAMILY_PREFIX))
      .map(([, range]) => range);

    expect(versions.length, "至少要有一个 dsh-* 开发依赖").toBeGreaterThan(0);
    expect(
      new Set(versions).size,
      `dsh-* 开发依赖出现多个版本，nominal 类型会互相不认：${versions.join(", ")}`,
    ).toBe(1);
  });

  it("peerDependencies 里的 dsh 家族写支持窗口范围，且与 engines.dsh 是同一条", async () => {
    // peer 由宿主拿自己安装的那版去满足：钉成精确版本等于要求两者版本号完全相等；
    // 滚动支持范围由宿主线规则统一生成。宿主侧只在 manifest 没有 engines.dsh 时才读 peer
    // （app-boot 的 plugin-compatibility 里 engines.dsh 存在即独判），所以这一位是发布元数据的
    // 含义问题——让它与真正起作用的那一条写成同一个范围，两处规则说的才是同一件事。
    const { manifest } = await readSurface();
    const bare = manifest.peerDependencies?.["@deepseek-ai/dsh"];

    expect(bare, "裸 dsh 的 peer 缺失：支持窗口就失去基准了").toMatch(/^\^/u);

    const family = Object.entries(manifest.peerDependencies ?? {}).filter(([name]) =>
      name.startsWith(DSH_FAMILY_PREFIX),
    );

    expect(family.length, "至少要有一条 dsh-* peer").toBeGreaterThan(0);

    for (const [name, range] of family) {
      expect(range, `${name} 的 peer 范围与裸 dsh 不是同一条`).toBe(bare);
    }

    expect(manifest.engines?.["dsh"], "engines.dsh 与 peer 范围必须说同一个窗口").toBe(bare);
  });

  it("react / react-dom 的 optional peer 跟宿主 alpha.3 的客户端运行时同一条线", async () => {
    // alpha.3 的客户端运行时是 React 19.3.1（官方 react-19-client-runtime 迁移指南要求
    // `>=19.3.1`，宿主 PLATFORM_MODULES 也只供 19 线）。shared 的组件只用 React 18 已有的
    // API，运行期不用改；但 peer 再留着 `^18.2.0 || ^19.0.0` 就会对一个已经不存在的运行时
    // 做承诺，`skipLibCheck` 与类型检查都看不见这种漂移。react-dom 与 react 同一条
    // 「./client 值导入 ⇒ peer」的规则：card-ui 的省略格浮层经 createPortal 值导入它。
    const { manifest } = await readSurface();

    expect(manifest.peerDependencies?.["react"], "react peer 必须跟宿主客户端运行时同线").toBe(
      "^19.3.1",
    );
    expect(
      manifest.peerDependenciesMeta?.["react"]?.optional,
      "react 只被 ./client 值导入，peer 必须 optional",
    ).toBe(true);
    expect(manifest.peerDependencies?.["react-dom"], "react-dom peer 必须跟 react 同一条线").toBe(
      "^19.3.1",
    );
    expect(
      manifest.peerDependenciesMeta?.["react-dom"]?.optional,
      "react-dom 只被 ./client 的浮层 portal 值导入，peer 必须 optional",
    ).toBe(true);
  });

  it("cordis 的 peer 跟宿主线写同一条窗口", async () => {
    // 单线 alpha 决策之后，cordis 由 `FAMILY_TARGETS` 逐枚给值、peer 走窗口规则；
    // 旧 rc 线的并集不再保留，否则对外窗口与安装器各说一套。
    const { manifest } = await readSurface();

    expect(manifest.peerDependencies?.["@deepseek-ai/cordis"], "cordis 的 peer 范围丢了窗口").toBe(
      "^4.3.1-alpha.1",
    );
    // dev 线要的是**精确**：范围操作符会让构建与测试对着一个会漂移的副本跑，而 peer 那一条
    // 承载的是对外声明的窗口，两者不是一个东西。宿主线发正式版后这一位不再带预发布尾巴。
    expect(
      manifest.devDependencies?.["@deepseek-ai/cordis"],
      "dev 线仍要精确锁定构建与测试用的那一版",
    ).toMatch(/^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.+-]+)?$/u);
  });
});

describe("模块与 exports 的一致性（新增/改名模块时的静默失败点）", () => {
  it("公开运行期入口收敛为 ./tool、./tool/gates 与 ./client，内部产物通配面与构建期子路径按用途保留", async () => {
    // 0.2.x 的 `./tool/<module>` 与 `./lib/<module>` 运行期别名已经删除：消费方统一
    // `/tool` / `/client`。这里逐条钉住旧别名删除、内部通配面和构建期子路径仍在，避免下一次
    // 把某个模块又悄悄加回 manifest、或把 build-* 一起删掉。
    const { manifest } = await readSurface();
    const exports = manifest.exports ?? {};

    expect(exports).toHaveProperty("./tool");
    expect(exports).toHaveProperty("./client");
    expect(exports).toHaveProperty("./internal/tool/*");
    expect(exports["./internal/tool/*"]).toMatchObject({ default: "./dist/*.js" });
    // `./tool/gates` 是唯一的 ./tool/* 子路径，且刻意不并进 ./tool barrel：
    // 引擎引 node:fs / node:child_process，并进去会让每个运行期消费方都拉起它们。
    expect(Object.keys(exports).filter((key) => key.startsWith("./tool/"))).toStrictEqual([
      "./tool/gates",
    ]);
    expect(exports["./tool/gates"]).toMatchObject({ default: "./dist/tool/gates.js" });

    const BUILD_LIB_MODULES = [
      "canonicalize-region-paths",
      "build-artifacts",
      "build-host",
      "build-client",
      "build-types",
      "build-tool-imports",
      "decorator-lowering",
    ];
    const libSubpaths = Object.keys(exports)
      .filter((key) => key.startsWith("./lib/"))
      .toSorted();

    expect(libSubpaths).toStrictEqual(BUILD_LIB_MODULES.map((name) => `./lib/${name}`).toSorted());
  });

  it("exports 里的构建期 lib 子路径都有对应源文件", async () => {
    const { manifest } = await readSurface();
    const libNames = await readdir(path.join(pkgDir, "lib"));
    const onDisk = new Set(
      libNames
        .filter((name) => name.endsWith(".ts"))
        .map((name) => `./lib/${name.replace(/\.ts$/u, "")}`),
    );
    const libSubpaths = Object.keys(manifest.exports ?? {}).filter((key) =>
      key.startsWith("./lib/"),
    );
    for (const key of libSubpaths) {
      expect(onDisk.has(key), `exports 里的 ${key} 在 lib/ 下没有对应源文件`).toBe(true);
    }
  });

  it("canonicalize-region-paths 在 exports 里却不在 barrel：这条一致性是关键的", async () => {
    // 单独写出来，因为 lib/canonicalize-region-paths.ts 的文件头一度写着「不进出 exports」，
    // 而那是**错的**：各兄弟包的 build-*.mjs 正靠这条子路径引它。照着错误注释去「清理」
    // exports，会一次性打断所有依赖它的包的构建，而本包自己的检查毫无反应。
    const { manifest } = await readSurface();
    const barrel = await readFile(path.join(pkgDir, "lib", "index.ts"), "utf8");
    const subpath = "./lib/canonicalize-region-paths";

    expect(manifest.exports).toHaveProperty(subpath);
    // 不在 barrel：进了根 barrel 的导入名单，每个运行期消费方都要为它多一次导入。
    expect(barrel).not.toContain("canonicalize");
  });
});

describe("版本与变更记录", () => {
  it("变更记录顶部版本与 package.json 的 version 一致", async () => {
    // 只抬 version 不写条目时，发出去的新版本没有变更记录，而其余门禁全绿。
    const { manifest } = await readSurface();
    if (manifest.version === undefined) {
      throw new Error("package.json 没有 version");
    }
    const changelog = await readFile(path.join(pkgDir, "CHANGELOG.md"), "utf8");
    const top = /^## (?<version>\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)/mu.exec(changelog)?.groups?.[
      "version"
    ];
    if (top === undefined) {
      throw new Error("CHANGELOG.md 里没有任何版本标题");
    }

    expect(top, "CHANGELOG 顶部版本必须与 package.json 的 version 一致").toBe(manifest.version);
  });
});
