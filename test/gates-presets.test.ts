// test/gates-presets.test.ts —— 已实测检查器声明（lib/gates/presets.ts）的形状测试。
//
// 这里只钉「仓入口拿到的是什么」：名字、命令、认领面、探针样本与排除项合并。
// 真实回执的取证在 test/gates*.test.ts 的 adapter 用例里，不在这里重复跑第三方命令。
import { describe, expect, it } from "vitest";
import { existsSync } from "node:fs";

import {
  markdownlintConfigPath,
  presetMarkdownlint,
  presetMypy,
  presetOxlint,
  presetOxfmt,
  presetRuffCheck,
  presetRuffFormat,
  presetShellcheck,
  presetSvglint,
  presetSvgValidate,
  presetToml,
  presetTsc,
} from "../lib/gates/presets.ts";

const DIR_BAD = "{dir}/bad.ts";
const DIR_GOOD = "{dir}/good.ts";
const PY_LAUNCHER = "py-launcher.mjs";

/** 探针样本必须同时给违规与干净两份，且参数里带上夹具目录占位符。 */
function expectProbePair(spec: ReturnType<typeof presetOxlint>): void {
  expect(spec.probe.bad.args).toContain(DIR_BAD);
  expect(spec.probe.good.args).toContain(DIR_GOOD);
  expect(Object.keys(spec.probe.bad.files).length).toBeGreaterThan(0);
  expect(Object.keys(spec.probe.good.files).length).toBeGreaterThan(0);
}

describe("gates/presets 检查器声明", () => {
  it("oxlint 用 --deny-warnings 把 warning 抬成失败", () => {
    const spec = presetOxlint();

    expect(spec.name).toBe("oxlint");
    expect(spec.command).toBe("node_modules/.bin/oxlint");
    expect(spec.args).toContain("--deny-warnings");
    expect(spec.scope).toBe("files");
    expect(spec.extensions).toContain(".ts");

    expectProbePair(spec);
  });

  it("oxfmt 默认剔除 pnpm-lock.yaml，并接受额外排除项", () => {
    const spec = presetOxfmt({ exclude: ["dist/**"] });

    expect(spec.exclude).toStrictEqual(["pnpm-lock.yaml", "dist/**"]);
    expect(spec.args).toStrictEqual(["--check"]);
    expect(spec.extensions).toContain(".json");
    expect(spec.extensions).not.toContain(".md");
  });

  it("markdownlint 的配置路径指向仓内真实文件", () => {
    const configFile = markdownlintConfigPath();

    expect(configFile.replaceAll("\\", "/").endsWith("config/markdownlint.json")).toBe(true);
    expect(existsSync(configFile)).toBe(true);

    const spec = presetMarkdownlint(configFile);

    expect(spec.args).toContain(configFile);
    expect(spec.extensions).toStrictEqual([".md"]);
  });

  it("svg 校验、shellcheck、toml 各自只认自己的扩展名", () => {
    expect(presetSvgValidate().extensions).toStrictEqual([".svg"]);
    expect(presetSvglint().extensions).toStrictEqual([".svg"]);
    expect(presetShellcheck().extensions).toStrictEqual([".sh"]);
    expect(presetToml(PY_LAUNCHER).extensions).toStrictEqual([".toml"]);
  });

  it("tsc 按工程跑，名字带配置文件名", () => {
    const spec = presetTsc("tsconfig.build.json");

    expect(spec.name).toBe("tsc:tsconfig.build.json");
    expect(spec.scope).toBe("project");
    expect(spec.args).toStrictEqual(["--noEmit", "-p", "tsconfig.build.json", "--diagnostics"]);
    expect(spec.evidence).toBe("count");
    expect(spec.scanned).toContain("Files:");
    expect(spec.probe.bad.files).toHaveProperty("tsconfig.json");
  });

  it("三个 Python 检查器都用同一个启动器与各自的子命令", () => {
    const ruff = presetRuffCheck(PY_LAUNCHER);
    const format = presetRuffFormat(PY_LAUNCHER);
    const mypy = presetMypy(PY_LAUNCHER);

    expect(ruff.args.slice(0, 5)).toStrictEqual([
      PY_LAUNCHER,
      "-m",
      "ruff",
      "check",
      "--output-format",
    ]);
    expect(format.args.slice(0, 4)).toStrictEqual([PY_LAUNCHER, "-m", "ruff", "format"]);
    expect(mypy.args.slice(0, 2)).toStrictEqual([PY_LAUNCHER, "-m"]);
    expect(ruff.extensions).toStrictEqual([".py"]);
    expect(format.extensions).toStrictEqual([".py"]);
    expect(mypy.extensions).toStrictEqual([".py"]);
  });

  it("排除项为空时原样返回，不凭空造 exclude 字段", () => {
    expect("exclude" in presetOxlint({ exclude: [] })).toBe(false);
    expect("exclude" in presetSvglint()).toBe(false);
    expect("exclude" in presetOxlint({ exclude: ["dist/**"] })).toBe(true);
  });

  it("排除项非空时与声明自带排除项取并集", () => {
    const spec = presetOxfmt({ exclude: ["coverage/**"] });

    expect(spec.exclude).toStrictEqual(["pnpm-lock.yaml", "coverage/**"]);
  });
});
