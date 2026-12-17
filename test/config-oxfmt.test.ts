import { describe, it } from "vitest";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { DEFAULT_IGNORE_PATTERNS, definePackageOxfmtConfig } from "../config/oxfmt.base.ts";

const pkgDir = path.resolve(import.meta.dirname, "..");

describe("definePackageOxfmtConfig", () => {
  it("默认忽略 Markdown 与 jsonc，并显式钉统一 LF 行尾", () => {
    assert.deepEqual(definePackageOxfmtConfig(), {
      ignorePatterns: ["**/*.md", "**/*.jsonc"],
      endOfLine: "lf",
    });
  });

  it("ignorePatterns 整体替换默认表，空数组保留；缺省字段回退默认表", () => {
    assert.deepEqual(definePackageOxfmtConfig({ ignorePatterns: [] }), {
      ignorePatterns: [],
      endOfLine: "lf",
    });
    assert.deepEqual(definePackageOxfmtConfig({}).ignorePatterns, [...DEFAULT_IGNORE_PATTERNS]);
    assert.deepEqual(definePackageOxfmtConfig({ ignorePatterns: ["**/*.md", "/host.js"] }), {
      ignorePatterns: ["**/*.md", "/host.js"],
      endOfLine: "lf",
    });
  });

  it("每次返回独立数组，调用方修改结果不会串到默认值", () => {
    const first = definePackageOxfmtConfig();
    const second = definePackageOxfmtConfig();
    assert.notEqual(first.ignorePatterns, second.ignorePatterns);
    assert.notEqual(first.ignorePatterns, DEFAULT_IGNORE_PATTERNS);
  });

  it("声明产物随构建落盘并可被消费方按 ./config/oxfmt 解析", () => {
    const declaration = readFileSync(
      path.join(pkgDir, "dist", "types", "config", "oxfmt.base.d.ts"),
      "utf8",
    );
    assert.match(declaration, /definePackageOxfmtConfig/u);
    assert.match(declaration, /DEFAULT_IGNORE_PATTERNS/u);
  });
});
