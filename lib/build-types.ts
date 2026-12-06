// lib/build-types.ts —— 插件包声明产物（types/）的统一编排：先让 tsc 出声明，再把声明里
// 的相对说明符从源码后缀改写成产物后缀。
//
// 为什么需要后处理：源码按 NodeNext 约定写 `./lib/x.ts` 这种显式 `.ts` 后缀（基线 tsconfig
// 的 allowImportingTsExtensions + verbatimModuleSyntax 都要求它），而 tsc 的**声明**产物会把
// 说明符原样抄进 .d.ts——于是 `types/host.d.ts` 里留着 `from "./lib/x.ts"`，而包里根本没有
// 那个文件（只有 `types/lib/x.d.ts`）。`rewriteRelativeImportExtensions` 解决不了这里的问题：它只作用于
// JS 产物，不动声明。改成 `.js` 才是对的：TypeScript 把 `.js` 形式的说明符解析到同名 `.d.ts`，
// 消费方因此解析到本包发出去的那份声明。
//
// 两阶段：先编译进 scratch 临时目录、改写完成后再整体换上 types/。tsc 没开 noEmitOnError，有类型
// 错误时它照样写出一部分声明；直接编译进 types/ 的失败现场就是「既非完整也非空」的目录，
// 而调用方（测试）可能立刻读它。两阶段之后，编译期失败留下的只是 scratch；换入期失败会先把
// 旧 types/ 挪到备份再尝试恢复，恢复也失败时备份目录会保留并在错误信息里点名。
//
// tsc 入口由调用方解析注入（typescript 是各包自己的 devDependency；按调用方的依赖图
// resolve 才不依赖提升布局）。
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile, readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { maskNonCode, renameWithRetry } from "./build-artifacts.ts";

/** 删除可回收目录，把「删没删掉」如实交给调用方。
 *  清理失败不抛：它既不能把一次已经成功的换入报成失败，也不能盖掉失败路径上的原始 error。
 *  @param target - 要删除的绝对路径
 *  @returns true = 已删除；false = 删除失败，目录留给 OS 的临时目录清理
 */
async function cleanupQuietly(target: string): Promise<boolean> {
  try {
    await rm(target, { recursive: true, force: true });
    return true;
  } catch {
    return false;
  }
}

/** 声明构建的配置。 */
export interface TypesBuildOptions {
  /** 包根绝对路径（调用方的 `import.meta.dirname`）。 */
  readonly root: string;
  /** tsc 入口脚本的绝对路径（用 `process.execPath` 跑它，跨平台且不经 PATH / npx）。 */
  readonly tscEntry: string;
  /** tsconfig 项目名（相对包根）。缺省 `tsconfig.types.json`。 */
  readonly tsconfig?: string;
  /** scratch 临时目录的绝对路径。缺省 `<root>/.tmp/types-<pid>-<uuid>`：`.tmp/` 在各包统一被
   *  git 忽略，带 pid 与 uuid 让并发/中断残留互不踩踏，且与 types/ 同一文件系统——最后一步
   *  rename 原子且不跨设备。注入的路径跨卷时 rename 会以 EXDEV 失败，本文件不退化为拷贝。 */
  readonly scratch?: string;
  /** 产物目录绝对路径。缺省 `<root>/types`。 */
  readonly outDir?: string;
  /** 目录换入用的 rename（缺省走 Windows 退避重试）。注入点供测试制造换入失败，
   *  以及让不支持 rename 的宿主替换实现。 */
  readonly rename?: (from: string, to: string) => Promise<void>;
}

/**
 * 说明符位置的三种句法锚点：`… from "…"`、`import("…")` 与 `declare module "…"`。
 *
 * 判断必须锚在关键字上，不能按「引号里像路径」来认：`export type P = "./lib/foo.ts"` 里
 * 的字符串是一个字面量类型，它的值就是那串字符，改成 `.js` 等于悄悄改掉类型；JSDoc 示例
 * 里的路径同理。裸说明符（`node:fs`、`@deepseek-ai/…`）不命中相对段判断，一概不碰。
 *
 * 字符类不含 `\n`（跨行匹配会把两个相邻说明符并成一个）；后缀认 `mts`/`cts`（它们同样
 * 要改成对侧产物后缀）；`(?<!\.d)` 把 `.d.ts` 排除在外（那是声明文件自己的后缀）。
 */
const FROM_SPECIFIER = /(?<=\bfrom\s*)["']\.{1,2}\/[^"'\n]*?(?<!\.d)\.(?:mts|cts|ts)["']/gu;
const IMPORT_TYPE_SPECIFIER =
  /(?<=\bimport\(\s*)["']\.{1,2}\/[^"'\n]*?(?<!\.d)\.(?:mts|cts|ts)["']/gu;
const AUGMENTED_MODULE_SPECIFIER =
  /(?<=\bdeclare\s+module\s*)["']\.{1,2}\/[^"'\n]*?(?<!\.d)\.(?:mts|cts|ts)["']/gu;

/** 源码后缀 → 声明里该写的产物后缀（`.mts`/`.cts` 各自对侧，其余走 `.js`）。 */
const OUTPUT_EXTENSIONS = { cts: "cjs", mts: "mjs", ts: "js" } as const;

/** tsc 子进程的两个上限：诊断量大的包会突破 Node 默认的 1 MB 缓冲，
 * 而 `ENOBUFS` 丢掉的是**尾部**诊断（最关键的那几条），错误信息反而不指向真实原因。
 * 同一处补超时：tsc 被文件系统锁住时同步构建会把整条 check 无限期挂起。 */
const TOOL_MAX_BUFFER = 64 * 1024 * 1024;
const TOOL_TIMEOUT_MS = 10 * 60 * 1000;

/** 声明产物的后缀：`.d.ts` 与 `.d.mts` / `.d.cts`。
 *
 *  只收 `.d.ts` 会让 `.mts`/`.cts` 源产出的 `.d.mts`/`.d.cts` 静默漏改：它们既不在改写清单里，
 *  也不在调用方的声明清单核对里，而 `OUTPUT_EXTENSIONS` 明确支持这两个后缀对侧映射——
 *  支持一半等于给「有 `.mts` 源的包」留一条永远绿的错路。 */
const DECLARATION_SUFFIXES = [".d.ts", ".d.mts", ".d.cts"] as const;

/** 说明符尾部（源码后缀 + 收尾引号）。 */
const SOURCE_SUFFIX = /\.(?<extension>mts|cts|ts)(?=["']$)/u;

/**
 * 把一处说明符里的源码后缀换成对侧产物后缀，引号与其内其余字符原样保留。
 * @param specifier - 带引号的说明符原文
 * @returns 改写后的说明符
 */
function withOutputSuffix(specifier: string): string {
  return specifier.replace(
    SOURCE_SUFFIX,
    (_match, extension: "cts" | "mts" | "ts") => `.${OUTPUT_EXTENSIONS[extension]}`,
  );
}

/**
 * 把一段声明正文里带源码后缀的相对说明符改写成对侧产物后缀。
 *
 * 三处 replace 各自收一种句法位置，互不依赖；同一个文件里三种都出现时不漏也不重。
 * 三处正则都会在**注释与字符串内部**命中，所以替换前先用 {@link maskNonCode} 取一份
 * 等长的正文遮蔽文本，只有“说明符起始引号在正文位置上”的命中才改写：JSDoc 示例里的
 * `from "./x.ts"` 与字面量类型 `type P = 'from "./x.ts"'` 因此原样保留。
 * 遮蔽器只对**声明文本**承诺（声明里没有正则字面量）；它不能反过来用于判断源码里
 * 有没有某段语法——那个判断走解析器（见 decorator-lowering 的门槛）。
 * @param text - 声明文件正文
 * @returns 改写后的正文
 */
export function canonicalizeDeclarationSpecifiers(text: string): string {
  const masked = maskNonCode(text);
  const replaceSpecifier = (match: string, offset: number): string =>
    masked.charAt(offset) === '"' || masked.charAt(offset) === "'"
      ? withOutputSuffix(match)
      : match;
  return text
    .replaceAll(FROM_SPECIFIER, replaceSpecifier)
    .replaceAll(IMPORT_TYPE_SPECIFIER, replaceSpecifier)
    .replaceAll(AUGMENTED_MODULE_SPECIFIER, replaceSpecifier);
}

/**
 * 把子进程的一路输出读成文本。
 *
 * `execFileSync` 不给 `encoding` 时两路都是 Buffer；按形态显式分支：文本原样用、Buffer
 * 按 UTF-8 解、其余形态返回空串。写成 `String(stream)` 会把 Buffer 送进默认字符串化，
 * 类型检查也会因为「可能是任意对象」而判定失败。
 * @param stream - 子进程的一路输出
 * @returns 文本
 */
export function textOf(stream: unknown): string {
  if (typeof stream === "string") {
    return stream;
  }
  if (Buffer.isBuffer(stream)) {
    return stream.toString("utf8");
  }
  return "";
}

/**
 * 跑一条命令；失败时抛出的信息取子进程自己的诊断文本，而不是包装层的壳。
 *
 * 用同步版：这是构建步骤，阻塞等 tsc 跑完完全够用，异步包装在这里只会为了一个用不上
 * 的并发度引入回调与 Promise 两种形态。两路都得读：tsc 把编译诊断写 **stdout**，工具
 * 自身崩溃与 node 的用法错误写在 stderr，任取一路都会丢一半。
 * @param file - 可执行文件（用 `process.execPath` 跑入口 JS，不经 npx：Windows 上 `npx`
 * 实际是 `npx.cmd`，`execFileSync` 不带 `shell` 不按 PATHEXT 解析，一律 ENOENT）
 * @param args - 参数
 * @param cwd - 工作目录
 */
export function runTool(file: string, args: readonly string[], cwd: string): void {
  try {
    execFileSync(file, args, {
      cwd,
      stdio: ["ignore", "pipe", "pipe"],
      encoding: "utf8",
      maxBuffer: TOOL_MAX_BUFFER,
      timeout: TOOL_TIMEOUT_MS,
    });
  } catch (error) {
    const streams =
      error instanceof Error && "stdout" in error && "stderr" in error
        ? [error.stdout, error.stderr]
        : [];
    const detail = streams
      .map((stream) => textOf(stream))
      .join("\n")
      .trim();
    throw new Error(detail === "" ? String(error) : detail, { cause: error });
  }
}

/**
 * 递归列出目录下的声明文件（`/` 分隔，路径相对 `dir`）。
 *
 * 文件与目录分成两支再汇总：混在一个 map 里时，只有文件的那一支会变成一个没有 `await`
 * 的 `async` 回调；拆开后两支各自理由完整。导出而非私藏：调用方的声明检查要按同一规则
 * 列 types/，在调用方重写一份遍历逻辑只会让两边的目录清单悄悄分叉。
 * @param dir - 当前目录绝对路径
 * @param prefix - 已走过的相对前缀（顶层调用传空串）
 * @returns 命中的文件清单
 */
export async function listDeclarations(dir: string, prefix: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const files = entries
    .filter(
      (entry) =>
        !entry.isDirectory() && DECLARATION_SUFFIXES.some((suffix) => entry.name.endsWith(suffix)),
    )
    .map((entry) => `${prefix}${entry.name}`);
  const nested = await Promise.all(
    entries
      .filter((entry) => entry.isDirectory())
      .map((entry) => listDeclarations(path.join(dir, entry.name), `${prefix}${entry.name}/`)),
  );
  return [...files, ...nested.flat()];
}

/**
 * 产出 types/：跑 tsc 出声明，再逐个改写相对说明符，成功后整体换上。
 * @param options - 见 {@link TypesBuildOptions}
 * @returns 改写过的声明文件清单（相对 outDir、`/` 分隔）
 */
export async function buildDeclarations(options: TypesBuildOptions): Promise<string[]> {
  // 缺省 scratch 带上 pid + uuid：两次声明构建并发跑（或上一次被中断留下残骸）时，固定路径
  // 会让后启动者开头的 rm 删掉前者正在编译的目录，两个 rename 互相踩踏出半成品。备份目录
  // 本来就是这个形状，两侧对齐。跨卷情形见下方 renameDir 的注释。
  const scratch =
    options.scratch ?? path.join(options.root, ".tmp", `types-${process.pid}-${randomUUID()}`);
  const outDir = options.outDir ?? path.join(options.root, "types");
  const tsconfig = options.tsconfig ?? "tsconfig.types.json";
  // 上一轮失败留在 scratch 里的声明不该参与这次编译（tsc 不清 outDir，旧声明会被当成这次的结果）。
  await rm(scratch, { recursive: true, force: true });
  try {
    // tsc 没开 noEmitOnError，类型错误时照样写出一部分声明——编译这一步必须在 try 里，
    // 失败时那批半成品声明才会被下面的 catch 清掉。
    runTool(
      process.execPath,
      [options.tscEntry, "-p", tsconfig, "--outDir", scratch],
      options.root,
    );
    // tsc 在「没有任何东西要产出」时连 `--outDir` 都不建（本机 TS 7.0.2 实测：只 include 一个 .d.ts
    // 时退出码 0、目录不存在）。此时 `listDeclarations` 抛的是裸 ENOENT——报错文本指向一个
    // 临时路径的 scandir 失败，读不出「声明构建其实什么都没产出」，而且下面那条「不许换入空目录」
    // 的判据根本走不到。目录缺席按空清单读，让诊断落在真正的成因上。
    const files = existsSync(scratch) ? await listDeclarations(scratch, "") : [];
    // 空清单不能照常换入：tsconfig 的 include/files 配错、或 `emitDeclarationOnly` 没生效时
    // tsc 仍可能退 0，换入一个空目录等于把上一轮完好的 types/ 抹掉，而消费方随后一个声明都
    // 解析不到。定期望是「产出至少一份声明」，不符就在这里点名。
    if (files.length === 0) {
      throw new Error(
        `tsc 在 ${scratch} 下没有产出任何声明产物（${DECLARATION_SUFFIXES.join(" / ")} 一份都没有）；` +
          "检查 tsconfig 的 include / files 与 emitDeclarationOnly 是否真的启用了声明产出",
      );
    }
    await Promise.all(
      files.map(async (file) => {
        const full = path.join(scratch, file);
        const text = await readFile(full, "utf8");
        await writeFile(full, canonicalizeDeclarationSpecifiers(text), "utf8");
      }),
    );
    // tsc 不清 outDir，删掉源文件后旧 .d.ts 会留在原地，而 `files` 里的 `types` 是整目录，
    // 陈旧声明照样发出去——所以替换而不是合并。换入走「旧目录 → 备份，新目录 → outDir」：
    // 第二步失败时把备份挪回去，失败保住上一轮 types/ 对 rename 失败也成立（旧实现先 rm
    // 再 rename，第二步失败会让两代产物一起消失）。
    // renameDir 的两个前提：scratch 与 outDir 同一文件系统（EXDEV 时 rename 直接失败，
    // 本文件不退回递归拷贝——那会让「换入」变成非原子操作，失败现场更难判定）。
    // 缺省 scratch 落在 `<root>/.tmp/` 与 outDir 同卷，注入跨卷路径是调用方的选择。
    const renameDir = options.rename ?? renameWithRetry;
    let backup: string | null = null;
    if (existsSync(outDir)) {
      backup = `${outDir}.backup-${process.pid}-${randomUUID()}`;
      await renameDir(outDir, backup);
    }
    try {
      await renameDir(scratch, outDir);
    } catch (error) {
      if (backup === null) {
        throw error;
      }
      try {
        await renameDir(backup, outDir);
      } catch (restoreError) {
        throw new Error(
          `声明产物换入失败，且备份目录未能恢复（备份留在 ${backup}）：${String(error)}；恢复失败：${String(restoreError)}`,
          { cause: restoreError },
        );
      }
      throw error;
    }
    if (backup !== null) {
      // 备份清理失败不能把一次**已经成功**的换入报成构建失败：外层 catch 会把这条路走成
      // 「声明产物换入失败」，而磁盘上的 types/ 其实是新的。清理是可回收动作，失败就留着，
      // 名字带 pid 与 uuid，不会覆盖任何东西，也不会进 git（`types.backup-*` 已随包忽略）。
      await cleanupQuietly(backup);
    }
    return files;
  } catch (error) {
    // 失败：清掉半成品，让上一次的 types/ 原样留着。带 pid + uuid 的 scratch 尤其不能漏——
    // 那是每次构建新建的目录，漏一次就在 `.tmp/` 里留一份完整声明树，且没有任何门禁看得见。
    // 清理自身失败时保留原始错因：把 `throw error` 换成清理异常等于丢掉真正的成因。
    await cleanupQuietly(scratch);
    throw error;
  }
}
