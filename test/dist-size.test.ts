// test/dist-size.test.ts —— 产物体积上限检查。
//
// 为什么要有：`npm run check` 的顺序是 build 在 test 之前，所以这道检查读到的是**当轮刚产出**的
// dist，不是上一次遗留的。它挡的是两类回退：
//   1. 有人关掉 build-host.mjs / build-config.mjs 的 minify —— 运行期体积弹回未压缩态；
//   2. 有人在某个构建切面里塞进大对象字面量或整段查表。
// 两类都不会让任何现有用例变红（体积不是行为），所以必须单独有一道按字节数的检查。
//
// 预算原则是按实测留余量：正常演进（加一个导出、改一条错误文案）不该立刻要人改预算，
// 但翻倍一定会顶穿。真正需要突破时，改对应常量并写明这次增长来自哪里。
//
// 刻意不单独设限的一项：barrel 不单独一条线。压缩后它反而变大，因为打包器把
// re-export 的具名清单展开了；单看它会得出「压缩有害」的错误结论，所以按总量算。
import { describe, it } from "vitest";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";

const pkgDir = path.resolve(import.meta.dirname, "..");

// 远端执行主机适配作为独立工具侧模块发布，实测产物约 0.8 KB。
const RUNTIME_BUDGET_BYTES = 93_000;

const GATES_BUDGET_BYTES = 220_000;

const CLIENT_BUDGET_BYTES = 73_200;
/** 宿主运行期不装载客户端 bundle：UMD 由模块图在浏览器侧按行提供，ESM 只是 Node 测试与类型声明的入口。 */
const HOST_RUNTIME_EXCLUDE = new Set(["client.js", "client-entry.js"]);
// 0.3.8 新增 remoteServiceKey 导出后当前构建实测 1899 B；预算给到 2200 B 覆盖该导出与后续小幅演进。
const CLIENT_ENTRY_BUDGET_BYTES = 2200;

// 配置面现在包含覆盖率运行标记 reporter（目标集 + 输入哈希 + 报告哈希）。
// 它必须在 vitest 配置进程内可用，因此随 config bundle 发布；实测 41.0 KB，
// 预算给到 42 KB，超过时先确认没有把 gate 引擎或客户端代码带进配置面。
const CONFIG_BUDGET_BYTES = 42_000;

const BUILD_BUDGET_BYTES = 44_200;

/**
 * 某目录下所有 .js 的字节合计（**不递归**）。
 *
 * 不递归是刻意的：dist/ 一层就是运行期产物，dist/config 是配置产物，两者本来就分开记录。
 * 这里曾经写成「dist 总量 - dist/config 总量」，而 dist/ 一层本来就不含 config，于是相减
 * 得到负数、断言永远成立——一条永远绿的检查比不做检查更坏，它让人以为有护栏。
 * @param relDir - 相对包根的目录
 * @returns 字节合计
 */
function jsBytesUnder(relDir: string, exclude: ReadonlySet<string> = new Set()): number {
  const dir = path.join(pkgDir, relDir);
  return readdirSync(dir)
    .filter((name) => name.endsWith(".js") && !exclude.has(name))
    .reduce((sum, name) => sum + readFileSync(path.join(dir, name)).byteLength, 0);
}

describe("dist 体积上限", () => {
  it("运行期切面总量在预算内", () => {
    const bytes = jsBytesUnder("dist", HOST_RUNTIME_EXCLUDE);
    assert.ok(
      bytes <= RUNTIME_BUDGET_BYTES,
      `运行期切面 ${bytes} B 超预算 ${RUNTIME_BUDGET_BYTES} B。若是关掉了 minify 请改回；` +
        "若确实需要变大，请改 test/dist-size.test.ts 的常量并写明理由。",
    );
  });

  it("门禁引擎在独立预算内", () => {
    const bytes = readFileSync(path.join(pkgDir, "dist", "tool", "gates.js")).byteLength;
    assert.ok(bytes > 0, "dist/tool/gates.js 是空文件：门禁引擎的产物没写出来");
    assert.ok(
      bytes <= GATES_BUDGET_BYTES,
      `门禁引擎 ${bytes} B 超预算 ${GATES_BUDGET_BYTES} B。它是 node-only 子路径，` +
        "不进宿主运行期；确实变大请改 GATES_BUDGET_BYTES 并写明理由。",
    );
  });

  it("客户端行在独立预算内", () => {
    const bytes = readFileSync(path.join(pkgDir, "dist", "client.js")).byteLength;
    assert.ok(
      bytes <= CLIENT_BUDGET_BYTES,
      `客户端行 ${bytes} B 超预算 ${CLIENT_BUDGET_BYTES} B；改预算前先确认没有把宿主运行期代码打进这条行。`,
    );
  });

  it("客户端 ESM 门面在独立预算内", () => {
    const bytes = readFileSync(path.join(pkgDir, "dist", "client-entry.js")).byteLength;
    assert.ok(
      bytes <= CLIENT_ENTRY_BUDGET_BYTES,
      `客户端门面 ${bytes} B 超预算 ${CLIENT_ENTRY_BUDGET_BYTES} B。` +
        '这一份是 exports["./client"].node/import 的真实目标：门面里出现实现（而不是转出）就是设计走偏，' +
        "该进 dist/client.js 或某个 chunk，别抬这张表。",
    );
    assert.ok(bytes > 0, "dist/client-entry.js 是空文件：构建链的门面产物没写出来");
  });

  it("配置表总量在预算内", () => {
    const bytes = jsBytesUnder("dist/config");
    assert.ok(bytes <= CONFIG_BUDGET_BYTES, `配置面 ${bytes} B 超预算 ${CONFIG_BUDGET_BYTES} B。`);
  });

  it("构建编排切面总量在预算内", () => {
    const bytes = jsBytesUnder("dist/build");
    assert.ok(
      bytes <= BUILD_BUDGET_BYTES,
      `构建编排切面 ${bytes} B 超预算 ${BUILD_BUDGET_BYTES} B。` +
        "若数字主要来自陌生 chunk，先 node build-clean.mjs 清掉旧 dist/build 残留；确实是当期产物变大再改预算。",
    );
  });
});
