// test/coverage-scope.test.ts —— 覆盖率目标面与输入面的判据表。
//
// 这两套谓词必须与 config/vitest.base.ts 的 include/exclude 模式逐项对齐：
// 模式排掉而谓词收回来，报告就会多出“非目标文件”；谓词排掉而模式收进来，
// 报告就会缺少“目标源码”。两种都会让一次正常运行被判无证据。

import { describe, expect, it } from "vitest";

import {
  isCoverageInputFile,
  isCoverageTargetFile,
  normalizeRepoPath,
} from "../lib/gates/coverage-scope.ts";

describe("normalizeRepoPath", () => {
  it("反斜杠折成斜杠并去掉开头的 ./，其余部分保持原样", () => {
    expect(normalizeRepoPath(String.raw` .\src\a.ts`.trim())).toBe("src/a.ts");
    expect(normalizeRepoPath("././lib/a.ts")).toBe("lib/a.ts");
    expect(normalizeRepoPath("src/a.ts")).toBe("src/a.ts");
  });
});

describe("isCoverageTargetFile", () => {
  it("收运行期/客户端/共享库里的 TS 家族源码", () => {
    for (const file of [
      "host.ts",
      "src/client-entry.ts",
      "lib/card-ui/field.ts",
      "src/a.mts",
      "src/a.cts",
    ]) {
      expect(isCoverageTargetFile(file)).toBe(true);
    }
  });

  it("排掉用例、声明、配置、生成物、gate 引擎与目录型非源码树", () => {
    for (const file of [
      "test/a.ts",
      "tests/a.ts",
      "__tests__/a.ts",
      "src/a.test.ts",
      "src/a.spec.ts",
      "src/a.d.ts",
      "src/a.d.mts",
      "src/a.d.cts",
      "vitest.config.ts",
      "oxlint.config.ts",
      "src/a.config.ts",
      "src/a.generated.ts",
      "lib/gates/coverage.ts",
      "node_modules/a.ts",
      "dist/a.ts",
      "coverage/a.ts",
      ".gates/a.ts",
      "scripts/a.ts",
      "config/a.ts",
      "docs/a.ts",
      "agents/a.ts",
      "README.md",
    ]) {
      expect(isCoverageTargetFile(file)).toBe(false);
    }
  });
});

describe("isCoverageInputFile", () => {
  it("目标源码、任意位置的用例与覆盖率相关配置都进输入哈希", () => {
    for (const file of [
      "host.ts",
      "test/a.ts",
      "tests/a.ts",
      "__tests__/a.ts",
      "src/a.test.ts",
      "package.json",
      "pnpm-lock.yaml",
      "pnpm-workspace.yaml",
      ".npmrc",
      "tsconfig.json",
      "tsconfig.build.json",
      "tsconfig.build.config.json",
      "vitest.config.ts",
      "config/vitest.base.ts",
      "build-host.mjs",
      "build-client.mjs",
      "build-config.mjs",
      "build-types.mjs",
    ]) {
      expect(isCoverageInputFile(file)).toBe(true);
    }
  });

  it("非 TS 产物与无关目录不进输入哈希", () => {
    for (const file of ["README.md", "node_modules/a.ts", "dist/a.ts", "coverage/a.ts"]) {
      expect(isCoverageInputFile(file)).toBe(false);
    }
  });
});
