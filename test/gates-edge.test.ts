// test/gates-edge.test.ts —— 装配证据字段、非 git 目录遍历与子进程事件边界的直接单测。
import { describe, it, onTestFinished, vi } from "vitest";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { runAssemblySmoke } from "../lib/gates/assembly-smoke.ts";
import { resolveConfig } from "../lib/gates/config.ts";
import { createWaiverLedger } from "../lib/gates/exempt.ts";
import { listRepoFiles, writeRepoFile } from "../lib/gates/files.ts";

import type { GateContext } from "../lib/gates/types.ts";

const HOST = "export const host = 1;\n";
const EVIDENCE = ".gates/assembly.json";

async function repoWith(files: Record<string, string>): Promise<string> {
  const root = await mkdtemp(path.join(tmpdir(), "gates-edge-"));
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

async function readFixture(root: string, file: string): Promise<string> {
  const { readFile } = await import("node:fs/promises");
  return readFile(path.join(root, file), "utf8");
}

function contextOf(root: string, files: string[]): GateContext {
  const config = resolveConfig({
    repoRoot: root,
    parseAst: () => ({}),
    assemblyFiles: ["host.ts"],
    notApplicable: ["typecheck"],
  });
  return {
    repoRoot: root,
    files,
    config,
    parseAst: () => ({}),
    run: async () => ({ code: 0, stdout: "", stderr: "", error: null }),
    read: (file: string) => readFixture(root, file),
    baseline: { version: 1, gates: {} },
    waivers: createWaiverLedger(),
  };
}

describe("装配证据字段", () => {
  it("非字符串 hash 在 facts 里记 missing", async () => {
    const root = await repoWith({
      "host.ts": HOST,
      [EVIDENCE]: JSON.stringify({ version: 1, hash: 1, ok: true }),
    });
    const result = await runAssemblySmoke(contextOf(root, ["host.ts", EVIDENCE]));
    assert.equal(result.facts?.["evidenceHash"], "missing");
  });
});

describe("非 git 目录遍历", () => {
  it("符号链接与产物目录不进清单", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "gates-walk-"));
    onTestFinished(async () => {
      await rm(root, { recursive: true, force: true });
    });
    await mkdir(path.join(root, "src"), { recursive: true });
    await mkdir(path.join(root, "node_modules"), { recursive: true });
    await writeFile(path.join(root, "src", "a.ts"), "a\n");
    await writeFile(path.join(root, "node_modules", "b.ts"), "b\n");
    await symlink(path.join(root, "src", "a.ts"), path.join(root, "link.ts"));
    const files = await listRepoFiles(root);
    assert.deepEqual(files, ["src/a.ts"]);
  });
});

describe("子进程 close 事件的非 Error 拒绝", () => {
  it("非 Error 拒绝走 String 分支", async () => {
    vi.resetModules();
    vi.doMock("node:events", () => ({
      once: () => {
        const reject = Promise.reject.bind(Promise);
        return reject("boom");
      },
    }));
    const { runCommand } = await import("../lib/gates/exec.ts");
    const result = await runCommand("echo", ["ok"], { cwd: tmpdir() });
    assert.equal(result.code, null);
    assert.equal(result.error, "boom");
    vi.doUnmock("node:events");
  });
});
