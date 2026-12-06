// test/gates-waiver-audit.test.ts —— 失效豁免判据（lib/gates/waiver-audit.ts）的直接单测。
//
// 期望值逐条写死：issue id、计数与照会文案都不从实现推导，实现与用例一起写错时才可能一起绿。
// 夹具全是 /tmp 下的真实目录，read 走真实文件——候选面要不要读一个文件，本身就是要钉住的行为。
import { describe, it, onTestFinished } from "vitest";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { resolveConfig } from "../lib/gates/config.ts";
import { createWaiverLedger } from "../lib/gates/exempt.ts";
import { listRepoFiles, readRepoFile, writeRepoFile } from "../lib/gates/files.ts";
import { ALLOW_MARKER } from "../lib/gates/text.ts";
import {
  WAIVER_GATES,
  auditWaivers,
  waiverAuditNote,
  waiversComplete,
} from "../lib/gates/waiver-audit.ts";

import type { GateContext, GatesUserConfig, ParseAst } from "../lib/gates/types.ts";

/** 不解析任何东西：本组用例只判标记，不碰 AST。 */
const parseAst: ParseAst = () => ({});

/** 一行带合法理由的注释标记；理由 4 字符以上，否则 hasReason 不认。 */
const MARKED = `// ${ALLOW_MARKER} 范例理由`;

/** 每个夹具文件都带这一行代码，标记要落在一个真文件里才算候选。 */
const CODE = "export const a = 1;\n";

/** 一个空仓根；用例结束后删除。 */
async function emptyRepo(): Promise<string> {
  const root = await mkdtemp(path.join(tmpdir(), "gates-waiver-"));
  onTestFinished(async () => {
    await rm(root, { recursive: true, force: true });
  });
  return root;
}

/** 组装上下文：未给的字段走默认，记账本默认是空的。 */
async function contextOf(
  root: string,
  options: {
    readonly fixtures?: readonly string[];
    readonly read?: (relativePath: string) => Promise<string>;
  } = {},
): Promise<GateContext> {
  const user: GatesUserConfig = {
    repoRoot: root,
    parseAst,
    ...(options.fixtures === undefined ? {} : { fixtures: options.fixtures }),
  };
  return {
    repoRoot: root,
    files: await listRepoFiles(root),
    config: resolveConfig(user),
    parseAst,
    run: () => Promise.reject(new Error("本组用例不跑子进程")),
    read: options.read ?? ((relativePath: string) => readRepoFile(root, relativePath)),
    baseline: { version: 1, gates: {} },
    waivers: createWaiverLedger(),
  };
}

describe("waiversComplete", () => {
  it("会读标记的门全在就算完整，缺一门就不完整", () => {
    assert.equal(waiversComplete(WAIVER_GATES), true);
    const missing = WAIVER_GATES.filter((id) => id !== "type-escapes");
    assert.equal(waiversComplete(missing), false);
    assert.equal(waiversComplete([]), false);
  });

  it("只多跑别的门不算完整（多出来的门不解缺的账）", () => {
    assert.equal(waiversComplete([...WAIVER_GATES, "coverage", "assembly-smoke"]), true);
    assert.equal(waiversComplete(["coverage", "assembly-smoke"]), false);
  });
});

describe("auditWaivers", () => {
  it("行注释里用掉的标记不算失效（整段跳过的行注释也要判内容）", async () => {
    const root = await emptyRepo();
    await writeRepoFile(root, "a.ts", `${MARKED}\n${CODE}`);
    const ctx = await contextOf(root);
    ctx.waivers.use("a.ts", 1);
    assert.deepEqual(ctx.waivers.records(), [{ file: "a.ts", line: 1, gate: "*" }]);
    ctx.waivers.use("a.ts", 2, "colors", 7);
    assert.deepEqual(ctx.waivers.records(), [
      { file: "a.ts", line: 1, gate: "*" },
      { file: "a.ts", line: 2, gate: "colors", column: 7 },
    ]);
    const audit = await auditWaivers(ctx);
    assert.deepEqual(audit.issues, []);
    assert.equal(audit.markers, 1);
    assert.equal(audit.used, 1);
  });

  it("行注释里没被用掉的标记判失效，id 带仓内路径与行号", async () => {
    const root = await emptyRepo();
    await writeRepoFile(root, "src/a.ts", `${CODE}${MARKED}\nexport const b = 2;\n`);
    const audit = await auditWaivers(await contextOf(root));
    assert.deepEqual(
      audit.issues.map((issue) => ({ id: issue.id, file: issue.file, line: issue.line })),
      [{ id: "stale-waiver:src/a.ts:2", file: "src/a.ts", line: 2 }],
    );
    assert.equal(audit.markers, 1);
    assert.equal(audit.used, 0);
  });

  it("块注释里的标记同样是候选", async () => {
    const root = await emptyRepo();
    await writeRepoFile(root, "a.ts", `/**\n * ${ALLOW_MARKER} 范例理由\n */\n${CODE}`);
    const audit = await auditWaivers(await contextOf(root));
    assert.deepEqual(
      audit.issues.map((issue) => issue.id),
      ["stale-waiver:a.ts:2"],
    );
  });

  it("字符串字面量里的标记不是候选", async () => {
    const root = await emptyRepo();
    await writeRepoFile(root, "a.ts", 'export const marker = "gates-allow: 这只是字符串";\n');
    const audit = await auditWaivers(await contextOf(root));
    assert.deepEqual(audit.issues, []);
    assert.equal(audit.markers, 0);
  });

  it("理由不足 4 字符的标记不是候选", async () => {
    const root = await emptyRepo();
    await writeRepoFile(root, "a.ts", "// gates-allow: 短\nexport const a = 1;\n");
    const audit = await auditWaivers(await contextOf(root));
    assert.deepEqual(audit.issues, []);
    assert.equal(audit.markers, 0);
  });

  it("夹具整份不参与：标记不判失效，但夹具数照会", async () => {
    const root = await emptyRepo();
    await writeRepoFile(root, "test/fixtures/bad.ts", `${MARKED}\n${CODE}`);
    const audit = await auditWaivers(await contextOf(root, { fixtures: ["test/fixtures/"] }));
    assert.deepEqual(audit.issues, []);
    assert.equal(audit.markers, 0);
    assert.equal(audit.fixtures, 1);
  });

  it("引擎自身文件不参与（它们的注释在讲规则，不是豁免）", async () => {
    const root = await emptyRepo();
    await writeRepoFile(root, "lib/gates/self.ts", `${MARKED}\n${CODE}`);
    await writeRepoFile(root, "scripts/gates.mjs", `${MARKED}\nexport const b = 1;\n`);
    const audit = await auditWaivers(await contextOf(root));
    assert.deepEqual(audit.issues, []);
    assert.equal(audit.markers, 0);
  });

  it("读不出来的文件判无证据，不静默跳过", async () => {
    const root = await emptyRepo();
    await writeRepoFile(root, "a.ts", `${MARKED}\n${CODE}`);
    const audit = await auditWaivers(
      await contextOf(root, { read: (file) => Promise.reject(new Error(`读不到：${file}`)) }),
    );
    assert.deepEqual(
      audit.issues.map((issue) => issue.id),
      ["no-evidence:read:a.ts"],
    );
    assert.equal(audit.markers, 0);
    assert.equal(audit.unreadable, 1);
  });
});

describe("waiverAuditNote", () => {
  it("点名总数与失效条数", () => {
    const note = waiverAuditNote({
      issues: [{ id: "stale-waiver:a.ts:2", file: "a.ts", line: 2, message: "m" }],
      markers: 3,
      used: 2,
      fixtures: 0,
      unreadable: 0,
    });
    assert.equal(note, "注释里 3 处 gates-allow，其中 1 处已失效");
    const incomplete = waiverAuditNote({
      issues: [
        {
          id: "no-evidence:read:b.ts",
          file: "b.ts",
          message: "读不到源码，gates-allow 失效审计不完整",
        },
      ],
      markers: 0,
      used: 0,
      fixtures: 0,
      unreadable: 2,
    });
    assert.match(incomplete, /其中 0 处已失效/u);
    assert.match(incomplete, /2 个文件读不到/u);
  });
});
