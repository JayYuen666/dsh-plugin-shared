import { describe, expect, it } from "vitest";

import {
  clampInt,
  createExecHostToolRunner,
  isRecord,
  markRemote,
  scanToolEvents,
  truncateCodePoints,
} from "../lib/tool.ts";
import {
  isRecord as browserIsRecord,
  truncateCodePoints as browserTruncateCodePoints,
} from "../lib/tool-browser.ts";

describe("工具侧单一入口", () => {
  it("node 入口聚合 21 个工具模块", () => {
    expect(clampInt(9, 0, 3, 0)).toBe(3);
    expect(truncateCodePoints("😀x", 1)).toBe("😀");
    expect(isRecord({})).toBe(true);
    expect(markRemote).toBeTypeOf("function");
    expect(scanToolEvents).toBeTypeOf("function");
    expect(createExecHostToolRunner).toBeTypeOf("function");
  });

  it("browser 条件只暴露纯件", () => {
    expect(browserIsRecord({})).toBe(true);
    expect(browserTruncateCodePoints("ab", 1)).toBe("a");
  });

  // 这两条钉的是 package.json 里 `./tool` 的条件导出：`types` 只有一份（node 全集），
  // 运行期按 `browser` 条件换成纯件。双用源里写 `import { deriveProjectKey } from ".../tool"`
  // 会类型检查通过、Node 构建通过，只在客户端打包时以"找不到该导出"这种与源码无关的形状失败
  // ——所以缺的不是类型，而是「浏览器那一面必须是 node 那一面的子集」这条关系本身没人看着。
  // 导出名清单用动态 import 取：namespace 导入（星号形式）会撞本仓 import(no-namespace)，
  // 而这个文件要判的恰恰是「整个 barrel 有哪些名字」，逐个具名 import 表达不出这层关系。
  it("browser barrel 的每个导出名都在 node barrel 里", async () => {
    const nodeBarrel: Record<string, unknown> = await import("../lib/tool.ts");
    const browserBarrel: Record<string, unknown> = await import("../lib/tool-browser.ts");
    const missing = Object.keys(browserBarrel).filter((name) => !(name in nodeBarrel));

    expect(missing).toStrictEqual([]);
  });

  it("node-only 的名字不进 browser barrel", async () => {
    // 这几枚的代表性：markRemote 静态 import optional peer（typert），deriveProjectKey / path-scope
    // 一族值导入 node:fs / node:crypto / node:path。任何一个出现在浏览器面都会让客户端 bundle
    // 去解析 Node 内置模块（UNRESOLVED_IMPORT），而类型面又恰好允许这么写。
    const nodeBarrel: Record<string, unknown> = await import("../lib/tool.ts");
    const browserBarrel: Record<string, unknown> = await import("../lib/tool-browser.ts");
    const nodeOnly = ["markRemote", "deriveProjectKey", "scanToolEvents", "registerSkill"] as const;
    for (const name of nodeOnly) {
      expect(name in nodeBarrel).toBe(true);
      expect(name in browserBarrel).toBe(false);
    }
  });
});
