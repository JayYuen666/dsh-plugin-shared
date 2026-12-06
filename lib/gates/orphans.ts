// lib/gates/orphans.ts —— 孤儿源码（报告门）。
//
// 从装配入口、构建入口与包入口出发做相对 import 可达性；没有一个入口能到达的 TS/TSX
// 文件就是孤儿。报告门不阻塞，义务是被看见：确属有意保留的文件应在入口清单里说明。

import { languageOf, moduleRefs, parseProgram } from "./ast-utils.ts";
import { fixturesNote, isFixture, splitFixtures } from "./exempt.ts";
import { parseFailureIssue, parseFailureNote } from "./parse-failure.ts";
import { resolveRelativeSpecifier } from "./resolve.ts";

import type { GateContext, GateIssue, GateResult } from "./types.ts";

const TITLE = "孤儿源码";

const SOURCE = /\.(?:ts|tsx|mts|cts)$/u;
const ENTRY_SOURCE = /\.(?:ts|tsx|mts|cts|js|mjs|cjs)$/u;
const DECLARATION = /\.d\.(?:ts|mts|cts)$/u;
const TEST_PATH = /^(?:test\/|.*\/test\/)/u;

/** 入口清单里不存在的那几条。 */
function missingEntries(entries: readonly string[], known: ReadonlySet<string>): GateIssue[] {
  return entries
    .filter((entry) => !known.has(entry))
    .map((entry) => ({
      id: `entry-missing:${entry}`,
      file: entry,
      message: "入口清单里的文件不存在",
    }));
}

/** 一个已入队的文件解析出的全部相对引用目标与（解析失败时的）不完整证据。 */
function targetsOf(
  ctx: GateContext,
  file: string,
  source: string,
  known: ReadonlySet<string>,
): { readonly targets: string[]; readonly issue: GateIssue | null } {
  const parsed = parseProgram(ctx.parseAst, source, languageOf(file));
  if (!parsed.ok) {
    return { targets: [], issue: parseFailureIssue(file, parsed.error) };
  }
  const targets = moduleRefs(parsed.ast, source).flatMap((ref) => {
    const target = resolveRelativeSpecifier(file, ref.source, known);
    return target === null ? [] : [target];
  });
  return { targets, issue: null };
}

/** 一层的入队文件读完之后的下一层目标与解析失败证据。 */
async function nextLevel(
  ctx: GateContext,
  known: ReadonlySet<string>,
  frontier: readonly string[],
  reached: Set<string>,
): Promise<{ readonly next: string[]; readonly issues: readonly GateIssue[] }> {
  const fresh = frontier.filter(
    (file) => !reached.has(file) && known.has(file) && ENTRY_SOURCE.test(file),
  );
  if (fresh.length === 0) {
    return { next: [], issues: [] };
  }
  for (const file of fresh) {
    reached.add(file);
  }
  const sources = await Promise.all(fresh.map((file) => ctx.read(file).catch(() => null)));
  const scans = fresh.map((file, index) => {
    const source = sources[index];
    return source === null || source === undefined
      ? {
          targets: [],
          issue: {
            id: `no-evidence:read:${file}`,
            file,
            message: "读不到源码，入口可达性不完整",
          },
        }
      : targetsOf(ctx, file, source, known);
  });
  return {
    next: scans.flatMap((scan) => scan.targets).filter((target) => !reached.has(target)),
    issues: scans.flatMap((scan) => (scan.issue === null ? [] : [scan.issue])),
  };
}

/**
 * 从入口出发做广度优先可达性；同一层的读并发，层与层之间按层推进。
 * @param ctx - 门禁上下文
 * @param known - 仓内跟踪文件清单
 * @param frontier - 本层待展开的文件
 * @param reached - 已到达的文件（就地累积）
 */
async function expandLevel(
  ctx: GateContext,
  known: ReadonlySet<string>,
  frontier: readonly string[],
  reached: Set<string>,
  parseIssues: GateIssue[],
): Promise<void> {
  const level = await nextLevel(ctx, known, frontier, reached);
  parseIssues.push(...level.issues);
  if (level.next.length > 0) {
    await expandLevel(ctx, known, level.next, reached, parseIssues);
  }
}

/** 候选文件的分类：声明 / 资产 / 代码；不在孤儿候选面里时为 null。 */
function categoryOf(
  file: string,
  roots: readonly string[],
): "declaration" | "asset" | "code" | null {
  const inScope =
    !TEST_PATH.test(file) && roots.some((root) => root.length === 0 || file.startsWith(`${root}/`));
  if (!inScope) {
    return null;
  }
  if (DECLARATION.test(file)) {
    return "declaration";
  }
  return SOURCE.test(file) ? "code" : "asset";
}

/**
 * 运行 孤儿源码。
 * @param ctx - 门禁上下文
 * @returns 结果
 */
export async function runOrphans(ctx: GateContext): Promise<GateResult> {
  const known = new Set(ctx.files);
  const missing = missingEntries(ctx.config.entries, known);
  const issues: GateIssue[] = [...missing];
  const notes: string[] = [];
  const counts: Record<"code" | "declaration" | "asset", number> = {
    code: 0,
    declaration: 0,
    asset: 0,
  };
  const reached = new Set<string>();
  const parseIssues: GateIssue[] = [];
  await expandLevel(ctx, known, ctx.config.entries, reached, parseIssues);
  // 入口清单缺文件时可达性同样不完整：不能再把其余文件说成孤儿。
  const incomplete = parseIssues.length > 0 || missing.length > 0;
  // 夹具文件不进分类面：整份都是故意写坏的样本，没人引用它是设计而不是缺陷。
  // 但可达性遍历仍走完整的 known——夹具若被真实入口 import，它依旧是那条链上的一环。
  const fixtures = ctx.files.filter((file) => isFixture(file, ctx.config.fixtures));
  const { kept } = splitFixtures(ctx.files, ctx.config.fixtures);
  const categorized = kept.flatMap((file) => {
    const category = categoryOf(file, ctx.config.orphanRoots);
    return category === null ? [] : [{ file, category }];
  });
  for (const { file, category } of categorized) {
    counts[category] += 1;
    if (category === "code" && !reached.has(file) && !incomplete) {
      issues.push({ id: `orphan:${file}`, file, message: "没有任何入口能到达这个文件" });
    }
  }
  notes.push(
    `从 ${String(ctx.config.entries.length)} 个入口到达 ${String(reached.size)} 个文件`,
    `分类：代码 ${String(counts["code"])}、声明 ${String(counts["declaration"])}、资产 ${String(counts["asset"])}`,
  );
  // 照会只在确有夹具时出现：零夹具的仓，notes 与改动前逐字节相同。
  if (fixtures.length > 0) {
    notes.push(fixturesNote(fixtures.length));
  }
  issues.push(...parseIssues);
  if (parseIssues.length > 0) {
    notes.push(parseFailureNote(parseIssues.length));
  }
  return {
    id: "orphans",
    title: TITLE,
    blocking: false,
    issues,
    notes,
    counts,
    // 报告门默认是 report；解析失败时必须显式降级，否则「没走完」会被读成「没有孤儿」。
    ...(incomplete ? { status: "no-evidence" as const } : {}),
    facts: {
      ...counts,
      ...(fixtures.length > 0 ? { fixtures: fixtures.length } : {}),
      ...(parseIssues.length > 0 ? { unparsed: parseIssues.length } : {}),
    },
  };
}
