// lib/gates/lockfile.ts —— 锁文件（收口单跑）。
//
// lockfile 与 package.json 不得漂移。首选 `pnpm install --lockfile-only --frozen-lockfile --ignore-scripts`：
// 它只做解析、不写文件（不匹配就非零退出）。没有 pnpm 时降级为结构比对并如实记警告，不装绿。

import { isRecord } from "../record.ts";
import { createHash } from "node:crypto";

import type { GateContext, GateFacts, GateIssue, GateResult } from "./types.ts";

const TITLE = "锁文件";
const LOCKFILE = "pnpm-lock.yaml";
const NO_EVIDENCE = "no-evidence";

/** 结构比对：依赖段的名字都得在锁文件里出现。 */
function structural(manifest: unknown, lock: string): string[] {
  const missing: string[] = [];
  if (!isRecord(manifest)) {
    return ["package.json 不是对象"];
  }
  for (const section of ["dependencies", "devDependencies", "optionalDependencies"]) {
    const deps = manifest[section];
    if (isRecord(deps)) {
      for (const name of Object.keys(deps)) {
        if (!lock.includes(name)) {
          missing.push(`${section}.${name}`);
        }
      }
    }
  }
  return missing;
}

/** 输出末尾若干行。 */
function tail(text: string, lines = 6): string {
  return text.trim().split("\n").slice(-lines).join(" / ");
}

/** 内容指纹：用来证明那次复核没改写被检查的文件。 */
function digest(text: string): string {
  return createHash("sha256").update(text).digest("hex").slice(0, 16);
}

/**
 * 运行 锁文件。
 * @param ctx - 门禁上下文
 * @returns 结果
 */
export async function runLockfile(ctx: GateContext): Promise<GateResult> {
  const issues: GateIssue[] = [];
  const notes: string[] = [];
  let lock: string;
  try {
    lock = await ctx.read(LOCKFILE);
  } catch {
    return {
      id: "lockfile",
      title: TITLE,
      blocking: true,
      status: NO_EVIDENCE,
      facts: { reason: "no-lockfile" },
      issues: [{ id: "no-lockfile", file: LOCKFILE, message: "缺少 pnpm-lock.yaml" }],
      notes: [],
    };
  }
  const manifestSource = await ctx.read("package.json");
  const manifest: unknown = JSON.parse(manifestSource);
  const beforeLock = digest(lock);
  const beforeManifest = digest(manifestSource);
  const pnpm = process.platform === "win32" ? "pnpm.cmd" : "pnpm";
  const command = `${pnpm} install --lockfile-only --frozen-lockfile --ignore-scripts`;
  const result = await ctx.run(
    pnpm,
    ["install", "--lockfile-only", "--frozen-lockfile", "--ignore-scripts"],
    {
      cwd: ctx.repoRoot,
      timeoutMs: 180_000,
    },
  );
  const facts: GateFacts = {
    command,
    exitCode: result.code ?? "null",
    lockfile: beforeLock,
    manifest: beforeManifest,
  };
  if (result.error === null && result.code === 0) {
    const afterLock = digest(await ctx.read(LOCKFILE));
    const afterManifest = digest(await ctx.read("package.json"));
    if (afterLock !== beforeLock || afterManifest !== beforeManifest) {
      notes.push("pnpm 复核期间改写了锁文件或 package.json，本次证据被污染");
      issues.push({
        id: "changed:lockfile",
        file: LOCKFILE,
        message: `复核前后内容不一致（lock ${beforeLock}→${afterLock}，manifest ${beforeManifest}→${afterManifest}）`,
      });
      return {
        id: "lockfile",
        title: TITLE,
        blocking: true,
        status: NO_EVIDENCE,
        issues,
        notes,
        facts,
      };
    }
    notes.push("pnpm --frozen-lockfile 复核通过（前后字节未变）");
    return { id: "lockfile", title: TITLE, blocking: true, status: "pass", issues, notes, facts };
  }
  if (result.error === null) {
    issues.push({
      id: "drift",
      file: LOCKFILE,
      message: `lockfile 与 package.json 漂移（exit ${String(result.code)}）：${tail(result.stderr)}`,
    });
    return { id: "lockfile", title: TITLE, blocking: true, status: "fail", issues, notes, facts };
  }
  notes.push(`pnpm 不可用，降级为结构比对：${result.error}`);
  for (const name of structural(manifest, lock)) {
    issues.push({ id: `missing:${name}`, file: LOCKFILE, message: `锁文件里找不到 ${name}` });
  }
  return {
    id: "lockfile",
    title: TITLE,
    blocking: true,
    status: NO_EVIDENCE,
    issues,
    notes,
    facts: { ...facts, degraded: true, reason: result.error },
  };
}
