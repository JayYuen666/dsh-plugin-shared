// test/gates-more.test.ts —— secrets / silent-catch / silent-skip 的注释态与坏节点边界。
import { describe, it, onTestFinished } from "vitest";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { parseAst as rolldownParseAst } from "rolldown/parseAst";

import { resolveConfig } from "../lib/gates/config.ts";
import { listRepoFiles, writeRepoFile } from "../lib/gates/files.ts";
import { runSecrets } from "../lib/gates/secrets.ts";
import { runSilentCatch } from "../lib/gates/silent-catch.ts";
import { runSilentSkip } from "../lib/gates/silent-skip.ts";
import { runDocs } from "../lib/gates/docs.ts";
import { runOrphans } from "../lib/gates/orphans.ts";
import { createWaiverLedger } from "../lib/gates/exempt.ts";
import { runTests } from "../lib/gates/tests.ts";

import type { GateContext, GatesUserConfig, ParseAst } from "../lib/gates/types.ts";

const parseAst: ParseAst = (code, options) => rolldownParseAst(code, { lang: options.lang });
const KEY = ["AKIA", "ABCDEFGHIJKLMNOP"].join("");
const throwingParse: ParseAst = () => {
  throw new Error("bad");
};

async function repoWith(files: Record<string, string>): Promise<string> {
  const root = await mkdtemp(path.join(tmpdir(), "gates-more-"));
  onTestFinished(async () => {
    await rm(root, { recursive: true, force: true });
  });
  await Promise.all(
    Object.entries(files).map(([relativePath, content]) =>
      writeRepoFile(root, relativePath, content),
    ),
  );
  return root;
}

async function contextOf(
  root: string,
  overrides: Partial<GatesUserConfig> = {},
): Promise<GateContext> {
  const parser = overrides.parseAst ?? parseAst;
  const config = resolveConfig({ repoRoot: root, parseAst: parser, ...overrides });
  const files = await listRepoFiles(root);
  return {
    repoRoot: root,
    files,
    config,
    parseAst: parser,
    run: async () => ({ code: 0, stdout: "", stderr: "", error: null }),
    read: (file: string) => readFile(path.join(root, file), "utf8"),
    baseline: { version: 1, gates: {} },
    waivers: createWaiverLedger(),
  };
}

describe("secrets 的注释态", () => {
  it("块注释跨行时注释内的密钥不报，注释结束后的密钥照报", async () => {
    const root = await repoWith({
      "a.ts": ["/*", `const hidden = "${KEY}";`, "*/", `const real = "${KEY}";`].join("\n"),
    });
    const result = await runSecrets(await contextOf(root));
    assert.equal(result.issues.length, 1);
    assert.equal(result.issues[0]?.line, 4);
  });
});

describe("silent-catch 的回调边界", () => {
  it("缺回调、非记录回调与豁免回调分别记账", async () => {
    const root = await repoWith({
      "a.ts": [
        "promise.catch();",
        "promise.catch(42);",
        "promise.catch(() => {}); // gates-allow: 失败即忽略",
      ].join("\n"),
    });
    const result = await runSilentCatch(await contextOf(root));
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      ["promise-catch-missing:a.ts:1"],
    );
    assert.equal(result.facts?.["waived"], 1);
  });
});

describe("silent-skip 的节点与解析失败", () => {
  it("非 Property、缺少 key/value、skip:false 都不算跳过", async () => {
    const root = await repoWith({
      "test/a.test.ts": [
        'it("a", () => {}, { skip: false });',
        'it("b", () => {}, { skip: enabled });',
        'it("c", () => {}, { ...options });',
      ].join("\n"),
    });
    const result = await runSilentSkip(await contextOf(root));
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      ["skip:test/a.test.ts:2:option.skip"],
    );
  });

  it("解析器报错时记 parseFailed 仍保留字形命中", async () => {
    const root = await repoWith({
      // 测试夹具故意构造 skip 字形
      "test/a.test.ts": 'it.skip("a", () => {});\n',
    });
    const result = await runSilentSkip(await contextOf(root, { parseAst: throwingParse }));
    assert.match(result.notes.join(""), /解析失败/u);
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      ["skip:test/a.test.ts:1:.skip", "no-evidence:parse:test/a.test.ts"],
    );
    assert.equal(result.status, "no-evidence");
  });
});

describe("文档与入口的降级路径", () => {
  it("目标文档读不到时锚点集合为空且不抛", async () => {
    const root = await repoWith({
      "docs/a.md": "[x](b.md#top)\n",
      "docs/b.md": "# Top\n",
    });
    const ctx = await contextOf(root);
    const result = await runDocs({
      ...ctx,
      read: async (file: string) => {
        if (file === "docs/b.md") {
          throw new Error("denied");
        }
        return ctx.read(file);
      },
    });
    assert.equal(result.id, "docs");
    assert.ok(Array.isArray(result.issues));
  });

  it("入口清单缺文件时点名 entry-missing", async () => {
    const root = await repoWith({});
    const result = await runOrphans({
      ...(await contextOf(root)),
      config: resolveConfig({ repoRoot: root, parseAst, entries: ["missing.ts"] }),
    });
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      ["entry-missing:missing.ts"],
    );
  });

  it("package.json 的 scripts 不是记录时按缺少 test 脚本处理", async () => {
    const root = await repoWith({ "package.json": '{"scripts":[]}\n' });
    const result = await runTests(await contextOf(root));
    assert.equal(result.status, "no-evidence");
    assert.equal(result.issues[0]?.id, "no-test-script");
  });
});
