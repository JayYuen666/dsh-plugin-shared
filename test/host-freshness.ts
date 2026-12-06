// test/host-freshness.ts —— host 侧产物一致性检查（指纹比对）（各包共用，复制式分发；消费仓的
// 客户端侧有对应的 client-freshness.ts）。
// 本包副本形态：只提供**证据**（磁盘 host 产物 vs 当期内存构建产物 + 包名与包根），用例注册留在
// test/build-host.test.ts 的 describe 里。共享测试数据一旦自行 it()，它就变成用例文件，
// vitest 的结构类规则（require-hook / consistent-test-it / valid-title）全部落到它上面。
//
// 背景：host.ts / lib/*.ts 改后忘跑 node build-host.mjs，dsh 载入的仍是旧 host.js。消费仓的
// 客户端侧早就有这道检查（test/client-freshness.ts），host 侧缺这道检查时真实漏过一次：
// danger-guard/host.js 的生成时间早于 host.ts 的下一次改动——产物已过期，而没有任何检查会报出来。
// settings.js 由同一份 builder 的另一条导出产出，同样没人核对，所以它进的是同一道检查。
// mtime 断言在 git clone / touch 下不稳定，故用**指纹逐字节比对**：内存构建（build-host.mjs 的纯函数
// 导出，不写入磁盘）vs 磁盘产物逐字节比对。源任何变更未重建，字节必不同，检查即失败。
//
// 用法（各包 test/build-host.test.ts 的指纹用例里）：
//   const evidence = await hostFreshnessEvidence(import.meta.url)
//   —— 自动定位 ../host.js 与 ../build-host.mjs 的 buildHost()。第二个参数指名「另一条导出 +
//   另一个产物文件」：danger-guard 的设置半走 builder: buildSettings、artifact: settings.js，
//   两个产物各自比字节。导出名不在这里统一，因为改 builder 的导出名字比写清选项代价大。
//
// 形态自适应：构建函数返回字符串时按单文件逐字节比较；返回「待写入路径 → 正文」的 Map 时
// （shared 的多入口 dist 产物，它根本不产 host.js，检查不替它硬造一个），两侧都转换成按路径排序的
// 「相对路径 + 正文摘要」清单再比较。摘要只当字节身份（相同摘要即相同字节），失败时输出的是十来行、
// 每行写明一个产物的 diff，而不是几十 KB 正文并排。
//
// 注意：构建函数必须是确定性构建（同输入同输出）。各包的 build-host.mjs 实测同一进程内双跑
// 逐字节一致（rolldown 的 [hash] 是内容哈希，不含时间戳/随机数），逐字节相等成立；若未来构建
// 引入非确定性，改为规范哈希比较并在 build-host.mjs 里输出 canonical 形态。

import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

/** build-host.mjs 的导出返回形状：单文件正文，或「待写入的绝对路径 → 正文」的产物清单。 */
type BuiltArtifacts = string | Map<string, string>;

/** 指纹检查的两份产物 + 包名与包根（消息里标身份与修复命令，两侧同源）。 */
export interface HostFreshnessEvidence {
  readonly pkgName: string;
  readonly pkgDir: string;
  readonly onDisk: string;
  readonly built: string;
}

/** 检查认哪条导出、比哪个产物（缺省 buildHost() 与包根 host.js）。 */
export interface HostFreshnessOptions {
  /** build-host.mjs 里的具名导出（danger-guard 的设置半是 buildSettings）。 */
  readonly builder?: string;
  /** 包根下的产物文件（danger-guard 的设置半是 settings.js）。 */
  readonly artifact?: string;
}

const DEFAULT_BUILDER = "buildHost";
const DEFAULT_ARTIFACT = "host.js";

/** 磁盘上没有这份产物时的占位正文：让检查失败在比对里，而不是失败在 ENOENT 的栈里。 */
const ABSENT = "[产物缺失：运行 node build-host.mjs]";

/**
 * 读一份文本产物；不存在时交回缺失占位。
 * @param file - 绝对路径
 * @returns 正文，或 ABSENT
 */
function readText(file: string): string {
  if (existsSync(file)) {
    return readFileSync(file, "utf8");
  }
  return ABSENT;
}

/**
 * 一份正文的字节身份。
 * @param text - 产物正文
 * @returns sha256 十六进制
 */
function digestOf(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

/**
 * 取包名：用正则从 package.json 提取，不为此把整张依赖表拉进类型声明（同 client 侧测试数据的取法）。
 * @param pkgDir - 包根绝对路径
 * @returns package.json 的 name，取不到时为 unknown
 */
function packageNameOf(pkgDir: string): string {
  return (
    /"name":\s*"(?<pkgName>[^"]+)"/u.exec(readText(path.resolve(pkgDir, "package.json")))?.groups?.[
      "pkgName"
    ] ?? "unknown"
  );
}

/** 相对路径统一成 POSIX：Windows 的 `path.relative` 给反斜杠，清单键必须与构建器一致。 */
function toPosix(file: string): string {
  return file.split(path.sep).join("/");
}

/**
 * host 拥有、但可能不在产物清单里的 .js：dist 根层与 `build/` 子树。
 *
 * 刻意不扫 `config/` 与 `types/`：前者归 build-config，后者归 tsc；把它们算进
 * 「多余产物」会让这条检查在每个正常构建上误报。根层 `client.js` 归 build-client。
 * 递归是必需的：`dist/build/*-<hash>.js` 换哈希后旧 chunk 会留在子目录里，只看一层
 * 永远看不见它。
 * @param pkgDir - 包根绝对路径
 * @returns 相对 dist 的 POSIX 路径
 */
function hostOwnedJs(pkgDir: string): string[] {
  const distDir = path.resolve(pkgDir, "dist");
  const rows = readdirSync(distDir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".js"))
    .map((entry) => entry.name);
  const walk = (dir: string, prefix: string): void => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        return;
      }
      throw error;
    }
    for (const entry of entries) {
      const rel = `${prefix}${entry.name}`;
      if (entry.isDirectory()) {
        walk(path.join(dir, entry.name), `${rel}/`);
      } else if (entry.name.endsWith(".js")) {
        rows.push(rel);
      }
    }
  };
  walk(path.join(distDir, "build"), "build/");
  return rows;
}

/**
 * 多产物形态：把清单折成按路径排序的「相对路径 + 正文摘要」文本，两侧共用同一排序。
 * @param pkgDir - 包根绝对路径（相对化是为了清单不绑定装机位置）
 * @param files - 构建函数交回的「待写入的绝对路径 → 正文」
 * @param fromDisk - true 时逐个读盘算摘要（缺文件即摘要不同，行里已写明是哪个产物），
 *   并把磁盘上 host 拥有、却不在产物清单里的 .js 也算作一行（EXTRA-ON-DISK）——内容哈希
 *   chunk 换哈希后旧文件会残留，只比产物清单键的那一侧看不见它，运行期体积预算会被越垫越高。
 *   比对键按相对路径（不是 basename）：`dist/ast-walk.js` 与 `dist/build/ast-walk.js` 是两件产物。
 * @returns 可直接与另一侧逐字节相等的清单文本
 */
function manifestOf(pkgDir: string, files: Map<string, string>, fromDisk: boolean): string {
  // 空清单不算通过：零个产物时两侧都转换成 "\n"，逐字节相等的断言永远成立，一条永远通过的检查比
  // 没有检查更坏——它会让人以为多产物形态被覆盖了。builder 交回空 Map 是构建实现坏了。
  if (files.size === 0) {
    throw new Error(
      `[${packageNameOf(pkgDir)}] 构建函数交回空产物清单：多产物检查无从比较（不是"没有差异"）。`,
    );
  }
  const rows: string[] = [];
  for (const [file, code] of [...files.entries()].toSorted(([left], [right]) =>
    left.localeCompare(right),
  )) {
    const identity = fromDisk ? digestOf(readText(file)) : digestOf(code);
    rows.push(`${path.relative(pkgDir, file)}\t${identity}`);
  }
  if (fromDisk) {
    const distDir = path.resolve(pkgDir, "dist");
    const known = new Set(
      Array.from(files.keys(), (file) => toPosix(path.relative(distDir, file))),
    );
    const extras = hostOwnedJs(pkgDir)
      .filter(
        (rel) =>
          !known.has(rel) &&
          // client.js 归 build-client.mjs（另一条编排）管辖，不在这份清单的比对范围里。
          rel !== "client.js",
      )
      .toSorted();
    for (const rel of extras) {
      rows.push(`dist/${rel}\tEXTRA-ON-DISK`);
    }
  }
  return `${rows.join("\n")}\n`;
}

/**
 * 取指纹检查证据：磁盘 host 产物与当期内存构建产物（构建只在内存里跑，不写入磁盘）。
 * @param testFileUrl - 调用方用例文件的 import.meta.url
 * @param options - 指认 builder / artifact（缺省 buildHost() vs 包根 host.js）
 * @returns 两份产物文本 + 包名与包根
 */
export async function hostFreshnessEvidence(
  testFileUrl: string,
  options: HostFreshnessOptions = {},
): Promise<HostFreshnessEvidence> {
  const testDir = path.dirname(fileURLToPath(testFileUrl));
  const pkgDir = path.resolve(testDir, "..");
  const builder = options.builder ?? DEFAULT_BUILDER;
  const artifact = options.artifact ?? DEFAULT_ARTIFACT;
  const pkgName = packageNameOf(pkgDir);
  // 动态导入 .mjs 对 TS 为 any，先收窄到调用处再 await（避免 no-unsafe-*）。
  // type-escape: 负向用例故意构造不符合静态类型的运行期输入，验证门禁/运行期如实拒绝而不是被类型擦除骗过
  const mod = (await import(
    pathToFileURL(path.resolve(pkgDir, "build-host.mjs")).href
  )) as unknown as Record<string, (() => Promise<BuiltArtifacts>) | undefined>;
  const build = mod[builder];
  if (typeof build !== "function") {
    throw new TypeError(
      `[${pkgName}] build-host.mjs 没有可调用导出 ${builder}：检查的 builder 选项必须指它真实导出的名字。`,
    );
  }
  const built = await build();
  if (typeof built === "string") {
    return { pkgName, pkgDir, onDisk: readText(path.resolve(pkgDir, artifact)), built };
  }
  return {
    pkgName,
    pkgDir,
    onDisk: manifestOf(pkgDir, built, true),
    built: manifestOf(pkgDir, built, false),
  };
}
