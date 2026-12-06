// test/gates-hardening.test.ts —— 门禁引擎的边界加固。
//
// 这些用例只打「越界输入」：仓内路径 containment、输出上限、超时与信号收尾。
// 它们与正常判据分开放，失败时能直接指出是哪一道边界松了。

import { mkdtemp, readFile, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { describe, expect, it, onTestFinished } from "vitest";

import { checkSpecProblems } from "../lib/gates/checks.ts";
import { resolveConfig } from "../lib/gates/config.ts";
import { runCommand } from "../lib/gates/exec.ts";
import { readRepoFile, writeRepoFile } from "../lib/gates/files.ts";
import { presetOxlint, presetTsc } from "../lib/gates/presets.ts";

const POSIX = process.platform !== "win32";

async function repoRoot(): Promise<string> {
  const root = await mkdtemp(path.join(tmpdir(), "gates-hardening-"));
  onTestFinished(async () => {
    await rm(root, { recursive: true, force: true });
  });
  return root;
}

describe("仓内路径 containment", () => {
  it("读路径拒绝绝对路径、NUL 与 ../ 越界", async () => {
    const root = await repoRoot();

    await expect(readRepoFile(root, "/etc/passwd")).rejects.toThrow(/必须是仓内相对路径/u);
    await expect(readRepoFile(root, "a\0b")).rejects.toThrow(/NUL/u);
    await expect(readRepoFile(root, "../outside.txt")).rejects.toThrow(/越出仓根/u);
  });

  it("写路径拒绝越界，仓内相对路径照常写", async () => {
    const root = await repoRoot();

    await expect(writeRepoFile(root, "../escape.txt", "x")).rejects.toThrow(/越出仓根/u);

    await writeRepoFile(root, "nested/a.txt", "ok");

    await expect(readRepoFile(root, "nested/a.txt")).resolves.toBe("ok");

    // `..foo` 是仓内合法名字，不能因为以两个点开头被当成越界。
    await writeRepoFile(root, "..keep/a.txt", "ok");

    await expect(readRepoFile(root, "..keep/a.txt")).resolves.toBe("ok");
  });

  it("符号链接把 .gates 指向仓外时，读与写都拒绝，且不在仓外落文件", async () => {
    if (!POSIX) {
      return;
    }
    const root = await repoRoot();
    const outside = await mkdtemp(path.join(tmpdir(), "gates-outside-"));
    onTestFinished(async () => {
      await rm(outside, { recursive: true, force: true });
    });
    await symlink(outside, path.join(root, ".gates"), "dir");

    await expect(writeRepoFile(root, ".gates/assembly.json", "x")).rejects.toThrow(
      /真实位置越出仓根/u,
    );
    await expect(readRepoFile(root, ".gates/assembly.json")).rejects.toThrow(/真实位置越出仓根/u);
    await expect(readFile(path.join(outside, "assembly.json"), "utf8")).rejects.toThrow(/ENOENT/u);
  });
});

describe("子进程收尾", () => {
  it("输出超过上限时标记 truncated 并收掉进程", async () => {
    const result = await runCommand(
      process.execPath,
      ["-e", 'process.stdout.write("x".repeat(6 * 1024 * 1024))'],
      { timeoutMs: 10_000 },
    );

    expect(result.truncated).toBe(true);

    expect(result.error).toMatch(/输出超过/u);
    expect(result.code).toBeNull();
  });

  it("超时返点名为超时，不留裸 code/null", async () => {
    const result = await runCommand(process.execPath, ["-e", "setInterval(() => {}, 1000)"], {
      timeoutMs: 200,
    });

    expect(result.error).toMatch(/超时/u);

    expect(result.code).toBeNull();
  });

  it("被信号终止时点名信号，不再返回 code/error 双 null", async () => {
    if (!POSIX) {
      return;
    }
    const result = await runCommand(process.execPath, [
      "-e",
      'process.kill(process.pid, "SIGTERM")',
    ]);

    expect(result.code).toBeNull();

    expect(result.error).toMatch(/被信号 SIGTERM 终止/u);
  });

  it("Windows 拼接口径把 & 包进引号，不执行后面的命令", async () => {
    const marker = path.join(await repoRoot(), "injected");
    const result = await runCommand(
      process.execPath,
      ["-e", "process.stdout.write('ok')", "&", `touch ${marker}`],
      { windows: true, timeoutMs: 10_000 },
    );

    expect(result.stdout).toBe("ok");

    await expect(readFile(marker, "utf8")).rejects.toThrow(/ENOENT/u);
  });
});

describe("检查器声明", () => {
  it("名称允许路径分隔（tsc 配置路径），但拒绝换行以免截断报告行", () => {
    const config = resolveConfig({
      repoRoot: "/tmp",
      parseAst: () => null,
      typecheckChecks: [presetTsc("src/tsconfig.json")],
    });

    expect(checkSpecProblems(config)).toStrictEqual([]);

    const invalid = {
      ...config,
      lintChecks: [{ ...presetOxlint(), name: "bad\nname" }],
    };

    expect(checkSpecProblems(invalid).join("")).toMatch(/不能含 NUL 或换行/u);
  });

  it("docsInclude 只接受精确 .md 文件或目录前缀，尾斜杠归一，非法写法启动即点名", () => {
    const valid = resolveConfig({
      repoRoot: "/tmp",
      parseAst: () => null,
      docsInclude: ["docs/", "README.md", "docs/"],
    });

    expect(valid.docsInclude).toStrictEqual(["docs", "README.md"]);

    expect(checkSpecProblems(valid)).toStrictEqual([]);

    const invalid = resolveConfig({
      repoRoot: "/tmp",
      parseAst: () => null,
      docsInclude: ["docs/**/*.md", ".", "..", "/abs", "README.md/", String.raw`a\b`, ""],
    });
    const problems = checkSpecProblems(invalid).join("\n");

    expect(problems).toMatch(/docsInclude\[0\].*glob/u);
    expect(problems).toMatch(/docsInclude\[1\].*\. 或 \.\./u);
    expect(problems).toMatch(/docsInclude\[2\].*\. 或 \.\./u);
    expect(problems).toMatch(/docsInclude\[3\].*仓内相对路径/u);
    expect(problems).toMatch(/docsInclude\[4\].*不能以 \/ 结尾/u);
    expect(problems).toMatch(/docsInclude\[5\].*POSIX/u);
    expect(problems).toMatch(/docsInclude\[6\].*路径为空/u);
  });

  it("拒绝未知 evidence 与形状错误的 coverage 选择器", () => {
    const config = resolveConfig({
      repoRoot: "/tmp",
      parseAst: () => null,
      typecheckChecks: [presetTsc("tsconfig.json")],
    });

    // type-escape: 负向用例故意构造不符合静态类型的运行期输入，验证门禁如实拒绝而不是被类型擦除骗过
    const badEvidence = {
      ...config,
      lintChecks: [
        {
          ...presetOxlint(),
          scope: "project",
          evidence: "bogus",
          coverage: { extensions: [".ts"] },
        },
      ],
    } as unknown as typeof config;

    expect(checkSpecProblems(badEvidence).join("")).toMatch(/evidence 必须是/u);

    // type-escape: 负向用例故意构造不符合静态类型的运行期输入，验证门禁如实拒绝而不是被类型擦除骗过
    const badCoverage = {
      ...config,
      typecheckChecks: [{ ...presetTsc("tsconfig.json"), coverage: { extensions: ["ts"] } }],
    } as unknown as typeof config;

    expect(checkSpecProblems(badCoverage).join("")).toMatch(/coverage\.extensions/u);
  });
});
