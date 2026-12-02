#!/usr/bin/env node
/// <reference types="node" />
// 清空 dist/，让 `files` 里的 `dist` 只含当期各模块的产出。
//
// 为什么必须有这一步：`files` 整目录收 dist/，而每条产出只覆盖写自己这一轮的文件名：
//   · build-host 按相对路径 prune 自己拥有的产物：dist/ 根层 .js（client.js 除外）、
//     历史根声明 index.d.ts 与 dist/build/ 整棵子树；config/ 与 types/ 归别的构建步骤，它不碰；
//   · build-config 只写 dist/config/ 下的产物；
//   · 两份 tsc 只覆盖 dist/types 下同名 .d.ts，不清 declarationDir；
//   · build-client 只写 dist/client.js。
// 模块一旦改名或下掉，上一代的 .d.ts、config 产物、build chunk 会作为孤儿继续被发出去。
// 残留文件本身会随包发布；能否按旧说明符 import 取决于 exports（当前只有 `./internal/tool/*`
// 是通配，其余是显式清单），所以不要把这里写成“旧说明符一定还能导入”。
//
// 目标固定为**本脚本所在包根**的 dist，不是 process.cwd()：脚本从任何工作目录调用都清同一处；
// 日志打印绝对路径，便于与 `npm pack` 的实际内容对照。本脚本不在 `files` 里，消费方拿不到。
// 只有完整 `npm run build` 走这里；`build:client` 是单文件增量，刻意不清空 dist。
import { rm } from "node:fs/promises";
import path from "node:path";
import { isMainModule } from "./build-shared.mjs";

const outDir = path.join(import.meta.dirname, "dist");

/**
 * 把任意值按 `unknown` 交出来：给「运行期可能是任何东西」的入参守卫用。
 *
 * 为什么要一个函数而不是行内类型注解：把类型注解放进表达式里（与代码同一行）会撞 oxlint 的
 * no-inline-comments；而直接拿 JSDoc 声明的 `string` 去比又会被 no-unnecessary-condition 判成
 * 死分支。收成一个单参数函数，两边都干净，调用点也只多一次赋值。
 * @param {unknown} value 任意值
 * @returns {unknown} 同一个值，类型面上是 unknown
 */
function asUnknown(value) {
  return value;
}

/**
 * 清空一个目录；目录不存在视为成功（force 只忽略 ENOENT，EPERM/EBUSY/EACCES 会抛出）。
 *
 * 入参先判：本函数是整棵 dist 的 `rm -rf`，把空串、相对路径或不是字符串的值喂进来时，
 * Node 会按进程 cwd 解析——调用点从别的工作目录起脚本，删掉的就不是本包的 dist。判定放在
 * rm 之前，抛 TypeError 点名收到的值，而不是让它在文件系统层变成一次误删。
 *
 * 重试只为 Windows 那格：杀毒/索引服务短暂占用目录时 rm 会抛 EPERM/EBUSY，Node 只在给了
 * maxRetries 时才重试（默认 0 次）。Linux/macOS 上是空转，不影响 ENOENT 的被忽略语义。
 * @param {string} dir 目标目录的绝对路径
 * @returns {Promise<void>}
 */
export async function cleanDist(dir) {
  // 先收回 `unknown`：JSDoc 声明的是 string，但这条守卫的存在理由恰恰是「运行期可能是任何值」，
  // 拿声明类型直接比会被判成死分支。收窄之后再拼报错串，String() 才不是多余的转换。
  // 类型注解放独立一行：行内 JSDoc（`const x = /** @type {unknown} */ (dir)`）撞 no-inline-comments。
  const value = asUnknown(dir);
  if (typeof value !== "string" || value === "" || !path.isAbsolute(value)) {
    const shown = typeof value === "string" ? value : String(value);
    throw new TypeError(`cleanDist 只接受绝对路径，收到：${shown}`);
  }
  await rm(value, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
}

/**
 * CLI 入口：清理失败只报告一次并以非零退出，让 build 链中止；成功才打印 cleaned。
 * @param {{ clean?: (dir: string) => Promise<void>, log?: { info: (...args: unknown[]) => void, error: (...args: unknown[]) => void } }} [options]
 * @returns {Promise<0 | 1>} 退出码
 */
export async function runClean(options = {}) {
  const clean = options.clean ?? cleanDist;
  const log = options.log ?? console;
  try {
    await clean(outDir);
  } catch (error) {
    log.error("dist 清理失败:", outDir, error instanceof Error ? error.message : String(error));
    return 1;
  }
  log.info("dist cleaned:", outDir);
  return 0;
}

if (isMainModule(import.meta)) {
  process.exitCode = await runClean();
}
