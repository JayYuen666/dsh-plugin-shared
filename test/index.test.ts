// test/index.test.ts —— 入口 barrel 冒烟检查：根导出是留给「一次引入全部模块」的调用方
// （含外部插件作者）的；宿主/工具侧消费方一律按 `@jayyuen66/dsh-plugin-shared/tool` barrel 取，
// 浏览器侧按 `/client` 取。某条 re-export 断了要在装载期就暴露出来，而不是等运行时 "xxx is not a function"。

import { readdir } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  claimApply,
  deriveProjectKey,
  diffTouched,
  editPathOf,
  errorText,
  fieldOf,
  hasMethods,
  isRecord,
  isSettingsConflict,
  jobOutcomeOf,
  killProc,
  messagesFor,
  resolveLocale,
  scanToolEvents,
  settleLessonCall,
  shrinkJsonlTail,
  truncateEnd,
  truncateStart,
} from "../lib/index.ts";

const pkgDir = path.join(import.meta.dirname, "..");

/** barrel 自己那一份源文件（它是被比较的那一份，不进模块清单）。 */
const BARREL_FILE = "index.ts";

/**
 * 不进 barrel 的模块：构建期代码按设计只给子路径（`canonicalize-region-paths` 是产物规范化，
 * `build-*`（含 `build-tool-imports`）是各包 build-*.mjs 的统一编排）——运行期消费方不该为它们多一次导入。
 * 同一条限制由 `test/publish-manifest.test.ts` 固定着。
 */
const BARREL_EXEMPT = new Set([
  "canonicalize-region-paths.ts",
  "build-artifacts.ts",
  "build-host.ts",
  "build-client.ts",
  "build-types.ts",
  // 官方 transform 的共享编排：只被各包 build-host.mjs 取用，运行期消费方不需要它。
  "build-tool-imports.ts",
  "decorator-lowering.ts",
  // 构建期专用：产物 require 调用的 AST 判据只被 build-client 取用，运行期消费方不需要它。
  "require-calls.ts",
  // 两条构建期 AST 判据共用的结构遍历，同样不进运行期 barrel。
  "ast-walk.ts",
  // 只经 ./tool barrel 的 remote-marker 导出：值导入 typert，根 barrel 的消费方不都需要这枚值面。
  "remote-marker.ts",
  // 客户端专用子模块：只在插件客户端 bundle 里按子路径取用，根 barrel 不得把 react 带进来。
  "card-ui.ts",
  // 宿主入口在 barrel 之外再补 apply；客户端行是独立 bundle，不进根 barrel。
  // 包名的单一真源：只被两个入口取值，根 barrel 没有通用消费方。
  "package-name.ts",
  "plugin.ts",
  "client-entry.ts",
  // 工具侧单一入口：由 `./tool` 承载，不是根 barrel 的成员。
  "tool.ts",
  // `./tool` 的浏览器条件实现：只由 package.json 的 browser 条件取用。
  "tool-browser.ts",
  // 远端工具 runner 值导入官方 HostUnavailableError，只走工具侧 barrel。
  "exec-host.ts",
  // 码点截断的零依赖实现：由 text.ts 与 tool-browser.ts 共同取用，不是独立 API。
  "code-points.ts",
  // 单实例锁只给宿主侧 apply 用：进 barrel 会让每个消费方为它多一次导入。
  "instance-lock.ts",
  // 虚拟 skill 注册同理：技能名与正文都是各包自己的数据，根 barrel 没有通用消费方。
  "skill.ts",
  // 占位符插值：消费方是各包自己的 messages 表，根 barrel 没有通用消费方。
  "placeholder.ts",
  // Typert 客户端读取器的公共骨架：类型面引用 typert-protocol，根 barrel 的消费方不都需要
  // 这枚值面，不该被 barrel 逼着解析它。
  "typert-client.ts",
  // sessionProjections 注册协议判别件不属于根 barrel 面向的通用导出面，按需通过子路径取用。
  "session-projection.ts",
  // 限时竞速骨架：消费方按子路径取用（客户端内联 / 宿主外置两种取法）。
  "with-timeout.ts",
  // 门禁引擎只走 `./tool/gates` 子路径：内部引 node:fs / node:child_process，
  // 根 barrel 与客户端 bundle 都不得经它被拖进这些依赖。
  "gates.ts",
]);

describe("lib/index 聚合导出", () => {
  it("根 barrel 把每个模块的公开成员都作为函数导出", () => {
    for (const fn of [
      scanToolEvents,
      editPathOf,
      claimApply,
      deriveProjectKey,
      messagesFor,
      resolveLocale,
      settleLessonCall,
      truncateEnd,
      truncateStart,
      isRecord,
      fieldOf,
      errorText,
      shrinkJsonlTail,
      jobOutcomeOf,
      killProc,
      diffTouched,
      hasMethods,
      isSettingsConflict,
    ]) {
      expect(fn).toBeTypeOf("function");
    }
  });

  // 上面那份名单是手写的，所以它只证「列出来的成员确实还在」，证不到「该列的没被漏列」：
  // 新增一个 lib/<模块>.ts 时，publish-manifest 的一致性查的是「模块 ↔ exports 子路径」，
  // 这条查的是「名字 ↔ 那份手写清单」，两边都不会因为 barrel 少一条 re-export 而失败。
  // 被漏掉的那一项于是只在消费方 `import { x } from "@jayyuen66/dsh-plugin-shared"` 那天
  // 以运行期 undefined 现形——正是本文件开头要防的那件事。
  it("barrel 覆盖 lib/ 下每个模块的每一个值导出（清单不许自己腐烂）", async () => {
    const listed = await readdir(path.join(pkgDir, "lib"));
    const facetFiles = listed
      .filter((name) => name.endsWith(".ts"))
      .filter((name) => name !== BARREL_FILE && !BARREL_EXEMPT.has(name));

    // 空集不算通过：整片扫不到模块时这条检查什么都没量。
    expect(facetFiles.length, "lib/ 下没扫到切面").toBeGreaterThan(0);

    // 一次 Promise.all 取齐（基线 no-await-in-loop）；动态 import 对 TS 是 any，逐个收窄成取值形态。
    const surfaces = await Promise.all(
      [BARREL_FILE, ...facetFiles].map(async (file) => ({
        file,
        names: Object.keys(
          (await import(path.join(pkgDir, "lib", file))) as Record<string, unknown>,
        ),
      })),
    );
    // barrel 固定是第一个（上面那个数组由我们自己排），所以不必 find；读空了要写明原因并判失败，
    // 否则下面整片短路成"真空为真"。
    const [barrelSide, ...facetSides] = surfaces;

    expect(barrelSide?.names.length, "lib/index.ts 没读到任何值导出").toBeGreaterThan(0);

    const barrelNames = new Set(barrelSide?.names);
    const facetNames = new Set<string>();
    for (const surface of facetSides) {
      for (const exported of surface.names) {
        facetNames.add(exported);

        expect(
          barrelNames.has(exported),
          `lib/${surface.file} 导出了 ${exported}，但 lib/index.ts 的 barrel 里没有它`,
        ).toBe(true);
      }
    }
    // 反向也要查：`export *` 打错文件名时 tsc 会红，但多写/写错的**名字**只有这条管得住。
    // 少查这一半，barrel 可以导出任何东西（例如把已迁走的模块名留成一条悬空 re-export），
    // 而上面那圈单向断言照样全绿——消费方拿到的是 `undefined` 而不是装载失败。
    for (const exported of barrelNames) {
      expect(
        facetNames.has(exported),
        `lib/index.ts 导出了 ${exported}，但没有任何切面模块导出它（清单自己腐烂了）`,
      ).toBe(true);
    }
  });
});
