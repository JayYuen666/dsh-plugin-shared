// lib/gates/runtime-ddl.ts —— 运行期 DDL。
//
// 数据库只许「定义」：建表/改表/补列/加索引必须走显式迁移脚本，
// 运行期代码里出现 DDL 就意味着升级顺序、回滚与旧库兼容都没有确定答案。
// 零容忍：本仓的存量 DDL 已按用户口径搬进迁移入口。

import { fixturesNote, splitFixtures, waiverUse, waivedNote } from "./exempt.ts";
import { lineAtIndex, linesOf, stripComments } from "./text.ts";

import type { GateContext, GateFacts, GateIssue, GateResult, GateStatus } from "./types.ts";

const TITLE = "运行期 DDL";
const SOURCE = /\.(?:ts|tsx|mts|cts|js|mjs|cjs)$/u;
const DDL =
  // gates-allow: 本行是 DDL 判据自身的正则，扫描到自己是假阳性
  /\b(?:CREATE\s+(?:(?:OR\s+REPLACE|TEMP|TEMPORARY|UNIQUE|MATERIALIZED)\s+)*(?:TABLE|INDEX|VIEW|EXTENSION|TYPE|SCHEMA|TRIGGER)|ALTER\s+TABLE|DROP\s+(?:COLUMN|SCHEMA|FUNCTION|SEQUENCE|TABLE|INDEX|VIEW|TRIGGER)|model\.(?:dbsysnc|dbsync)|repair_column)/giu;

/** 迁移脚本或 schema 定义文件（相对仓根）。 */
function isAllowedDdl(
  file: string,
  migrations: readonly string[],
  definitions: readonly string[],
): boolean {
  return (
    migrations.includes(file) || definitions.includes(file) || file.startsWith("scripts/migrate")
  );
}

/** 一个文件里的 DDL 命中（行号按去注释后的文本换算）。
 *  @param source - 原始源码：行号从去注释副本换算，但 gates-allow 理由写在注释里，
 *  只能回原始行去读（stripComments 保留换行，两边的行号因此一一对应）
 *  @returns 未豁免的 issue 与被免掉的条数 */
function ddlIssues(
  ctx: GateContext,
  file: string,
  source: string,
): { readonly issues: readonly GateIssue[]; readonly waived: number } {
  const stripped = stripComments(source);
  const lines = linesOf(source);
  const issues: GateIssue[] = [];
  let waived = 0;
  for (const match of stripped.matchAll(DDL)) {
    const line = lineAtIndex(stripped, match.index);
    if (waiverUse(ctx, file, lines, line, "runtime-ddl")) {
      waived += 1;
    } else {
      issues.push({
        id: `ddl:${file}:${String(line)}`,
        file,
        line,
        message: `运行期出现 DDL（${match[0].replaceAll(/\s+/gu, " ")}）：搬到显式迁移入口`,
      });
    }
  }
  return { issues, waived };
}

/** 证据状态：没取得证据优先，其次看有没有命中。 */
function statusFor(noEvidence: boolean, failing: boolean): GateStatus {
  if (noEvidence) {
    return "no-evidence";
  }
  return failing ? "fail" : "pass";
}

/**
 * 运行 运行期 DDL。
 * @param ctx - 门禁上下文
 * @returns 结果
 */
export async function runRuntimeDdl(ctx: GateContext): Promise<GateResult> {
  const issues: GateIssue[] = [];
  let noEvidence = false;
  const scanned: string[] = [];
  // 夹具文件整份都是故意写坏的样本，不进扫描面；剔掉的数量要记账，不能无声消失。
  const fixtures = splitFixtures(
    ctx.files.filter(
      (file) =>
        SOURCE.test(file) &&
        !isAllowedDdl(file, ctx.config.migrationFiles, ctx.config.definitionFiles),
    ),
    [...ctx.config.fixtures, ...(ctx.config.runtimeDdlFixtures ?? [])],
  );
  const files = fixtures.kept;
  let waived = 0;
  const outcomes = await Promise.all(
    files.map(async (file) => ({ file, source: await ctx.read(file).catch(() => null) })),
  );
  for (const { file, source } of outcomes) {
    if (source === null) {
      noEvidence = true;
      issues.push({ id: `read:${file}`, file, message: "读不到源码，本次 DDL 扫描不完整" });
    } else {
      scanned.push(file);
      const collected = ddlIssues(ctx, file, source);
      issues.push(...collected.issues);
      waived += collected.waived;
    }
  }
  const facts: GateFacts = {
    scanned: scanned.length,
    migrationFiles: ctx.config.migrationFiles,
    definitionFiles: ctx.config.definitionFiles,
    ...(waived > 0 ? { waived } : {}),
    ...(fixtures.count > 0 ? { fixtures: fixtures.count } : {}),
  };
  // 两条照会都只在确有发生时出现：零豁免的仓，report 与改动前逐字节相同。
  const notes = [
    ...(waived > 0 ? [waivedNote(waived)] : []),
    ...(fixtures.count > 0 ? [fixturesNote(fixtures.count)] : []),
  ];
  return {
    id: "runtime-ddl",
    title: TITLE,
    blocking: true,
    status: statusFor(noEvidence, issues.length > 0),
    issues,
    notes,
    facts,
  };
}
