import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";

import { describe, expect, it } from "vitest";

import { presetSvgValidate } from "../lib/gates/presets.ts";

const TEMP_PREFIX = "dsh-svg-validate-";
// Node 的 promisify 重载选中了 execFile 的兼容签名，运行时返回的仍是完整结果。
// oxlint-disable-next-line typescript/strict-void-return
const execFileAsync = promisify(execFile);

function patternOf(pattern: string | undefined): string {
  if (pattern === undefined) {
    throw new Error("preset 缺少输出匹配规则");
  }
  return pattern;
}

async function run(
  spec: ReturnType<typeof presetSvgValidate>,
  args: string[],
): Promise<{ status: number | null; output: string }> {
  try {
    const result = await execFileAsync(spec.command, [...spec.args, ...args], {
      encoding: "utf8",
    });
    return { status: 0, output: `${result.stdout}\n${result.stderr}` };
  } catch (error: unknown) {
    if (error !== null && typeof error === "object" && "code" in error) {
      const stdout = "stdout" in error && typeof error.stdout === "string" ? error.stdout : "";
      const stderr = "stderr" in error && typeof error.stderr === "string" ? error.stderr : "";
      return {
        status: typeof error.code === "number" ? error.code : null,
        output: `${stdout}\n${stderr}`,
      };
    }
    throw error;
  }
}

describe("svglint 替代预设", () => {
  it("合法 SVG 退出 0 并报告实际扫描数", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), TEMP_PREFIX));

    try {
      const file = path.join(dir, "good.svg");
      await writeFile(file, '<svg xmlns="http://www.w3.org/2000/svg"><rect/></svg>\n');
      const spec = presetSvgValidate();
      const result = await run(spec, [file]);
      const scanned = [...result.output.matchAll(new RegExp(patternOf(spec.scanned), "gmu"))];

      expect(result.status).toBe(0);
      expect(scanned.map((match) => match.groups?.["count"])).toStrictEqual(["1"]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("结构错误返回诊断与退出 1，即使同时给了合法文件也不报成功扫描", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), TEMP_PREFIX));

    try {
      const good = path.join(dir, "good.svg");
      const bad = path.join(dir, "bad.svg");
      await writeFile(good, "<svg><rect/></svg>\n");
      await writeFile(bad, "<svg><rect></svg>\n");
      const spec = presetSvgValidate();
      const result = await run(spec, [good, bad]);
      const errors = [...result.output.matchAll(new RegExp(patternOf(spec.errorPattern), "gmu"))];

      expect(result.status).toBe(1);
      expect(errors.map((match) => match.groups?.["file"])).toStrictEqual([bad]);
      expect(result.output).not.toContain("✓");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("不存在的 SVG 路径退出 1，不再出现历史版本的零退出假绿", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), TEMP_PREFIX));

    try {
      const missing = path.join(dir, "missing.svg");
      const spec = presetSvgValidate();
      const result = await run(spec, [missing]);
      const errors = [...result.output.matchAll(new RegExp(patternOf(spec.errorPattern), "gmu"))];

      expect(result.status).toBe(1);
      expect(errors.map((match) => match.groups?.["file"])).toStrictEqual([missing]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
