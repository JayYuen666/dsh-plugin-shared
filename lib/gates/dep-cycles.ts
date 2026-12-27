/* oxlint-disable eslint/no-continue -- 依赖环是逐文件、逐引用推进的单遍状态机：跳过非相对引用、声明边与自环用 continue 表达最直接 */
// lib/gates/dep-cycles.ts —— 依赖环。
//
// 图上管的是包间成环；接入仓库各自独立发布，单仓内能成环的是源码模块图，因此这条门
// 判「仓内相对 import 的强连通分量」：>1 个文件一连通即红，2 节点互环可用
// cycleAllowances 逐对列名，或用带理由的 @tps/soft 标记；3 节点以上一律判红。
// 只收相对说明符；外部包不在同一张图里，不参与判定。

import { isRecord } from "../record.ts";

import { languageOf, moduleRefs, parseProgram } from "./ast-utils.ts";
import { parseFailureIssue, parseFailureNote } from "./parse-failure.ts";
import { isRelativeSpecifier, resolveRelativeSpecifier } from "./resolve.ts";
import { commentLineReason, compareText, linesOf } from "./text.ts";

import type { ModuleRef } from "./ast-utils.ts";
import type { CycleAllowance, GateContext, GateFacts, GateIssue, GateResult } from "./types.ts";

const GATE_ID = "dep-cycles" as const;
const TITLE = "依赖环";
const NO_EVIDENCE = "no-evidence" as const;
const SOFT_MARKER = "@tps/soft";
const SOFT_REASON_MIN = 4;

const SOURCE = /\.(?:ts|tsx|mts|cts)$/u;
/** 声明文件不产出 JS：其中的 import 不能算作从本文件出发的运行期边。 */
const DECLARATION = /\.d\.(?:ts|mts|cts)$/u;
const SOFT_AFTER = /^\s/u;
const SOFT_COLON = /^\s*:\s*/u;
const SOFT_TRAILING = /\s*\*\/\s*$/u;

/** 一条合法的 soft 边：保留在图中，等 SCC 算完后再决定是否豁免。 */
interface SoftEdge {
  readonly from: string;
  readonly to: string;
  readonly line?: number;
  readonly reason: string;
}

/** 被策略排除、但仍需留痕的相对引用（例如 test/ 文件）。 */
interface ExcludedRef {
  readonly from: string;
  readonly line?: number;
  readonly specifier: string;
  readonly target: string;
  readonly reason: string;
}

/** 真正解析不到的相对引用：这是证据缺口，不是策略边界。 */
interface UnresolvedRef {
  readonly from: string;
  readonly line?: number;
  readonly specifier: string;
  readonly reason: string;
}

/** 有 @tps/soft 文本、但不构成合法整行注释理由的标记。 */
interface SoftRejected {
  readonly from: string;
  readonly line?: number;
  readonly specifier: string;
  readonly reason: string;
}

/** 一个文件的出边与（解析失败时的）不完整证据。 */
interface EdgeScan {
  readonly edges: readonly string[];
  readonly softEdges: readonly SoftEdge[];
  readonly softRejected: readonly SoftRejected[];
  readonly unresolved: readonly UnresolvedRef[];
  readonly excluded: readonly ExcludedRef[];
  readonly issue: GateIssue | null;
  readonly readFailure: boolean;
  readonly parseFailure: boolean;
  readonly scanFailure: boolean;
}

/** 运行时异常折成一行；连 String 都失败的异常也不能让门禁崩掉。 */
function errorText(error: unknown): string {
  try {
    return error instanceof Error ? error.message : String(error);
  } catch {
    return "无法转成字符串的异常";
  }
}

function isTestPath(file: string): boolean {
  return file.includes("/test/") || file.startsWith("test/");
}

function isCandidate(file: string): boolean {
  return SOURCE.test(file) && !DECLARATION.test(file) && !isTestPath(file);
}

/** `@tps/soft` 必须落在整行注释里、后面有至少 4 个字符的理由，且标记本身不能是 `@tps/softly`。 */
function softReasonOnLine(line: string | undefined): string | null {
  if (line === undefined || !commentLineReason(line, SOFT_MARKER)) {
    return null;
  }
  const position = line.indexOf(SOFT_MARKER);
  const close = line.indexOf("*/");
  if (close !== -1 && line.slice(close + 2).trim() !== "") {
    return null;
  }
  const after = line.slice(position + SOFT_MARKER.length);
  if (after !== "" && !after.startsWith(":") && !SOFT_AFTER.test(after)) {
    return null;
  }
  const reason = after.replace(SOFT_COLON, "").replace(SOFT_TRAILING, "").trim();
  return reason.length < SOFT_REASON_MIN ? null : reason;
}

function softRejectedReason(onSameLine: boolean): string {
  return onSameLine
    ? "soft 必须写在说明符上一行，不能写在 import 行尾"
    : "带 @tps/soft 的上一行必须是整行注释，且标记后要有非空理由";
}

function readFailureIssue(file: string, error: unknown): GateIssue {
  return {
    id: `no-evidence:read:${file}`,
    file,
    message: `读不到源码，依赖图不完整：${errorText(error)}`,
  };
}

function scanFailureIssue(file: string, error: unknown): GateIssue {
  return {
    id: `no-evidence:scan:${file}`,
    file,
    message: `模块引用遍历失败，依赖图不完整：${errorText(error)}`,
  };
}

function unresolvedIssue(ref: UnresolvedRef): GateIssue {
  return {
    id: `no-evidence:unresolved:${ref.from}:${String(ref.line ?? "?")}:${encodeURIComponent(ref.specifier)}`,
    file: ref.from,
    ...(ref.line === undefined ? {} : { line: ref.line }),
    message: `相对引用未解析（${ref.reason}）：${ref.specifier}`,
  };
}

function excludedReason(target: string): string {
  if (isTestPath(target)) {
    return "test-path";
  }
  if (DECLARATION.test(target)) {
    return "declaration";
  }
  return "non-runtime-source";
}

function refText(ref: {
  readonly from: string;
  readonly line?: number;
  readonly specifier: string;
}): string {
  return `${ref.from}:${String(ref.line ?? "?")} ${ref.specifier}`;
}

/**
 * 解析一个文件的出边。
 *
 * `known` 是进入运行期图的候选文件；`allFiles` 是仓内完整清单。后者只用来区分
 * 「目标被 test/ 或声明文件过滤掉」与「目标真的不存在」——前者是策略边界，后者是证据缺口。
 */
// oxlint-disable-next-line eslint/max-lines-per-function, eslint/complexity, sonarjs/cognitive-complexity -- 单文件扫描：读、解析、逐引用分类与失败证据共享同一份错误出口
async function edgesOf(
  ctx: GateContext,
  file: string,
  known: ReadonlySet<string>,
  allFiles: ReadonlySet<string>,
): Promise<EdgeScan> {
  let source: string;
  try {
    source = await ctx.read(file);
  } catch (error) {
    return {
      edges: [],
      softEdges: [],
      softRejected: [],
      unresolved: [],
      excluded: [],
      issue: readFailureIssue(file, error),
      readFailure: true,
      parseFailure: false,
      scanFailure: false,
    };
  }
  if (typeof source !== "string") {
    return {
      edges: [],
      softEdges: [],
      softRejected: [],
      unresolved: [],
      excluded: [],
      issue: scanFailureIssue(file, "读取结果不是字符串"),
      readFailure: false,
      parseFailure: false,
      scanFailure: true,
    };
  }
  const lines = linesOf(source);
  const parsed = parseProgram(ctx.parseAst, source, languageOf(file));
  if (!parsed.ok) {
    return {
      edges: [],
      softEdges: [],
      softRejected: [],
      unresolved: [],
      excluded: [],
      issue: parseFailureIssue(file, parsed.error),
      readFailure: false,
      parseFailure: true,
      scanFailure: false,
    };
  }

  let refs: readonly ModuleRef[];
  try {
    refs = moduleRefs(parsed.ast, source);
  } catch (error) {
    return {
      edges: [],
      softEdges: [],
      softRejected: [],
      unresolved: [],
      excluded: [],
      issue: scanFailureIssue(file, error),
      readFailure: false,
      parseFailure: false,
      scanFailure: true,
    };
  }

  const edges: string[] = [];
  const softEdges: SoftEdge[] = [];
  const softRejected: SoftRejected[] = [];
  const unresolved: UnresolvedRef[] = [];
  const excluded: ExcludedRef[] = [];
  for (const ref of refs) {
    if (!isRelativeSpecifier(ref.source)) {
      continue;
    }
    const softLine = ref.line === undefined ? undefined : lines[ref.line - 2];
    const sameLine = ref.line === undefined ? undefined : lines[ref.line - 1];
    const softReason = ref.declarationTypeOnly ? null : softReasonOnLine(softLine);
    const markerOnPreviousLine = softLine?.includes(SOFT_MARKER) === true;
    const markerOnSameLine = sameLine?.includes(SOFT_MARKER) === true;
    if (
      !ref.declarationTypeOnly &&
      softReason === null &&
      (markerOnPreviousLine || markerOnSameLine)
    ) {
      softRejected.push({
        from: file,
        ...(ref.line === undefined ? {} : { line: ref.line }),
        specifier: ref.source,
        reason: softRejectedReason(!markerOnPreviousLine && markerOnSameLine),
      });
    }
    if (ref.declarationTypeOnly) {
      continue;
    }

    const target = resolveRelativeSpecifier(file, ref.source, known);
    if (target === null) {
      const anyTarget = resolveRelativeSpecifier(file, ref.source, allFiles, true);
      if (anyTarget !== null && !known.has(anyTarget)) {
        excluded.push({
          from: file,
          ...(ref.line === undefined ? {} : { line: ref.line }),
          specifier: ref.source,
          target: anyTarget,
          reason: excludedReason(anyTarget),
        });
      } else {
        unresolved.push({
          from: file,
          ...(ref.line === undefined ? {} : { line: ref.line }),
          specifier: ref.source,
          reason: anyTarget === null ? "没有可解析的候选文件" : "目标不在运行期图内",
        });
      }
      continue;
    }
    if (target === file) {
      continue;
    }
    edges.push(target);
    if (softReason !== null) {
      softEdges.push({
        from: file,
        to: target,
        ...(ref.line === undefined ? {} : { line: ref.line }),
        reason: softReason,
      });
    }
  }
  return {
    edges,
    softEdges,
    softRejected,
    unresolved,
    excluded,
    issue: null,
    readFailure: false,
    parseFailure: false,
    scanFailure: false,
  };
}

/** 迭代版 Tarjan；不依赖 JS 调用栈，超大链不会以 RangeError 结束。 */
// oxlint-disable-next-line eslint/complexity, eslint/max-statements, sonarjs/cognitive-complexity -- 迭代状态机需要同时维护栈、索引、lowlink 与帧
function componentsOf(graph: ReadonlyMap<string, readonly string[]>): string[][] {
  const indices = new Map<string, number>();
  const lows = new Map<string, number>();
  const stack: string[] = [];
  const onStack = new Set<string>();
  const components: string[][] = [];
  let counter = 0;

  interface Frame {
    readonly node: string;
    readonly neighbors: readonly string[];
    next: number;
  }

  for (const root of graph.keys()) {
    if (indices.has(root)) {
      continue;
    }
    indices.set(root, counter);
    lows.set(root, counter);
    counter += 1;
    stack.push(root);
    onStack.add(root);
    const frames: Frame[] = [{ node: root, neighbors: graph.get(root) ?? [], next: 0 }];
    while (frames.length > 0) {
      const frame = frames.at(-1);
      if (frame === undefined) {
        break;
      }
      if (frame.next < frame.neighbors.length) {
        const next = frame.neighbors[frame.next];
        frame.next += 1;
        if (next === undefined) {
          continue;
        }
        if (!indices.has(next)) {
          indices.set(next, counter);
          lows.set(next, counter);
          counter += 1;
          stack.push(next);
          onStack.add(next);
          frames.push({ node: next, neighbors: graph.get(next) ?? [], next: 0 });
        } else if (onStack.has(next)) {
          lows.set(frame.node, Math.min(lows.get(frame.node) ?? 0, indices.get(next) ?? 0));
        }
        continue;
      }

      frames.pop();
      const parent = frames.at(-1);
      if (parent !== undefined) {
        lows.set(parent.node, Math.min(lows.get(parent.node) ?? 0, lows.get(frame.node) ?? 0));
      }
      if (lows.get(frame.node) !== indices.get(frame.node)) {
        continue;
      }
      const component: string[] = [];
      for (;;) {
        const popped = stack.pop();
        if (popped === undefined) {
          break;
        }
        onStack.delete(popped);
        component.push(popped);
        if (popped === frame.node) {
          break;
        }
      }
      if (component.length > 1) {
        components.push(component);
      }
    }
  }
  return components;
}

/** 两个成员是否与某条白名单条目同集合（顺序无关，路径逐字比较）。 */
function allowanceFor(
  component: readonly string[],
  allowances: readonly CycleAllowance[],
): { readonly entry: CycleAllowance; readonly index: number } | null {
  for (const [index, entry] of allowances.entries()) {
    if (entry.files.every((file) => component.includes(file))) {
      return { entry, index };
    }
  }
  return null;
}

/** 在分量内找一条真实、确定的闭合路径；找不到时返回 null（由消息层标注）。 */
// oxlint-disable-next-line sonarjs/cognitive-complexity -- BFS 父链回溯与成员过滤在同一遍扫描里
function shortestPath(
  graph: ReadonlyMap<string, readonly string[]>,
  from: string,
  target: string,
  members: ReadonlySet<string>,
): string[] | null {
  const queue: string[] = [from];
  const parents = new Map<string, string | null>([[from, null]]);
  let head = 0;
  while (head < queue.length) {
    const node = queue[head];
    head += 1;
    if (node === undefined) {
      continue;
    }
    const nexts = [...(graph.get(node) ?? [])]
      .filter((next) => members.has(next))
      .toSorted(compareText);
    for (const next of nexts) {
      if (parents.has(next)) {
        continue;
      }
      parents.set(next, node);
      if (next === target) {
        const path: string[] = [target];
        let current: string | null = node;
        while (current !== null) {
          path.push(current);
          // oxlint-disable-next-line eslint/max-depth -- 回溯终止条件与 BFS 父链在同一层
          if (current === from) {
            break;
          }
          current = parents.get(current) ?? null;
        }
        return path.at(-1) === from ? path.toReversed() : null;
      }
      queue.push(next);
    }
  }
  return null;
}

function findRealCycle(
  component: readonly string[],
  graph: ReadonlyMap<string, readonly string[]>,
): string[] | null {
  const members = new Set(component);
  for (const start of component.toSorted(compareText)) {
    const neighbors = [...(graph.get(start) ?? [])]
      .filter((next) => members.has(next) && next !== start)
      .toSorted(compareText);
    for (const neighbor of neighbors) {
      const path = shortestPath(graph, neighbor, start, members);
      if (path !== null) {
        return [start, ...path];
      }
    }
  }
  return null;
}

/** 把强连通分量折成一条命中；message 用真实闭合路径，ID 对每个成员做可逆编码。 */
function cycleIssue(
  component: readonly string[],
  graph: ReadonlyMap<string, readonly string[]>,
): GateIssue {
  const members = component.toSorted(compareText);
  const realPath = findRealCycle(component, graph);
  const pathText = realPath === null ? "未找到闭合路径" : realPath.join(" → ");
  const message =
    members.length === 2
      ? `2 个文件成环：${pathText}`
      : `${String(members.length)} 个文件互相可达（成员按字典序：${members.join(", ")}；实际环：${pathText}）`;
  return {
    id: `cycle:${members.map((member) => encodeURIComponent(member)).join(",")}`,
    /* v8 ignore next -- 分量至少有一个成员 */
    file: members[0] ?? "",
    message,
  };
}

function invalidRepoPath(file: string): boolean {
  return (
    file.includes("\0") ||
    file.includes("\\") ||
    file.startsWith("/") ||
    file.split("/").includes("..")
  );
}

function validateAllowance(raw: unknown, index: number): string[] {
  if (!isRecord(raw)) {
    return [`[${String(index)}] 必须是对象`];
  }
  const errors: string[] = [];
  const { files, reason } = raw;
  if (!Array.isArray(files) || files.length !== 2) {
    return [`[${String(index)}].files 必须恰好包含两个仓内路径`];
  }
  const entries = files.map((entry: unknown) => entry);
  const [left, right] = entries;
  if (typeof left !== "string" || typeof right !== "string") {
    return [`[${String(index)}].files 的两项都必须是字符串`];
  }
  if (left === "" || right === "" || left === right) {
    return [`[${String(index)}].files 必须是两个不同且非空的路径`];
  }
  if (invalidRepoPath(left) || invalidRepoPath(right)) {
    return [`[${String(index)}].files 必须是仓内相对 POSIX 路径`];
  }
  if (typeof reason !== "string" || reason.trim().length < SOFT_REASON_MIN) {
    errors.push(`[${String(index)}].reason 必须写明至少 ${String(SOFT_REASON_MIN)} 个字符的理由`);
  }
  return errors;
}

/** 校验 cycleAllowances 的运行期形状；配置错误必须变成 no-evidence，而不是 TypeError。 */
function validateAllowances(value: unknown): string[] {
  if (value === undefined) {
    return [];
  }
  if (!Array.isArray(value)) {
    return ["cycleAllowances 必须是数组"];
  }
  const errors: string[] = [];
  for (const [index, raw] of value.entries()) {
    try {
      errors.push(...validateAllowance(raw, index));
    } catch (error) {
      errors.push(`[${String(index)}] 读取失败：${errorText(error)}`);
    }
  }
  return errors;
}

function emptyFacts(files: number): GateFacts {
  return {
    files,
    cycles: 0,
    readFailures: 0,
    parseFailures: 0,
    scanFailures: 0,
    unparsed: 0,
    unresolved: 0,
    excluded: 0,
    softEdges: 0,
    softRejected: 0,
    softIgnored: 0,
    waived: 0,
  };
}

/**
 * 运行 依赖环。
 * @param ctx - 门禁上下文
 * @returns 结果
 */
// oxlint-disable-next-line eslint/complexity, eslint/max-lines-per-function, eslint/max-statements, sonarjs/cognitive-complexity -- 门禁编排按候选、配置、图、SCC 与证据顺序推进，拆分会把上下文变成参数搬运
export async function runDepCycles(ctx: GateContext): Promise<GateResult> {
  const allFiles = new Set(ctx.files);
  const files = [...new Set(ctx.files.filter(isCandidate))].toSorted(compareText);
  if (files.length === 0) {
    return {
      id: GATE_ID,
      title: TITLE,
      blocking: true,
      issues: [
        {
          id: "no-evidence:candidates",
          file: "",
          message: "依赖环门禁没有候选源码文件；请确认仓根与过滤面，或显式声明 notApplicable",
        },
      ],
      notes: [
        "候选文件为 0，本次没有取得有效证据；若本仓确实没有 TS 源码，请在入口声明 notApplicable",
      ],
      status: NO_EVIDENCE,
      facts: emptyFacts(0),
    };
  }

  const allowances = ctx.config.cycleAllowances;
  const configErrors = validateAllowances(allowances);
  if (configErrors.length > 0) {
    return {
      id: GATE_ID,
      title: TITLE,
      blocking: true,
      issues: [
        {
          id: "no-evidence:config:cycle-allowances",
          file: "",
          message: `cycleAllowances 配置无效：${configErrors.join("；")}`,
        },
      ],
      notes: ["配置错误先于图分析报告，未把无效白名单当成有效证据"],
      status: NO_EVIDENCE,
      facts: { ...emptyFacts(files.length), configErrors },
    };
  }

  const known = new Set(files);
  const graph = new Map<string, string[]>();
  const parseIssues: GateIssue[] = [];
  const softEdges: SoftEdge[] = [];
  const softRejected: SoftRejected[] = [];
  const unresolved: UnresolvedRef[] = [];
  const excluded: ExcludedRef[] = [];
  let readFailures = 0;
  let parseFailures = 0;
  let scanFailures = 0;

  for (const file of files) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- 逐文件串行解析，避免同时打开大量源码文件
    const scan = await edgesOf(ctx, file, known, allFiles);
    if (scan.issue !== null) {
      parseIssues.push(scan.issue);
    }
    readFailures += scan.readFailure ? 1 : 0;
    parseFailures += scan.parseFailure ? 1 : 0;
    scanFailures += scan.scanFailure ? 1 : 0;
    softEdges.push(...scan.softEdges);
    softRejected.push(...scan.softRejected);
    unresolved.push(...scan.unresolved);
    excluded.push(...scan.excluded);
    graph.set(file, [...scan.edges]);
  }

  const issues: GateIssue[] = [];
  const notes: string[] = [];
  const waived: string[] = [];
  const softIgnored: SoftEdge[] = [];
  const usedAllowances = new Set<number>();
  for (const component of componentsOf(graph)) {
    const softInComponent = softEdges.filter(
      (edge) => component.includes(edge.from) && component.includes(edge.to),
    );
    if (component.length === 2) {
      const allowance = allowanceFor(component, allowances);
      if (allowance !== null) {
        usedAllowances.add(allowance.index);
      }
      const reasons: string[] = [];
      if (allowance !== null) {
        reasons.push(`cycleAllowances：${allowance.entry.reason}`);
      }
      for (const edge of softInComponent) {
        reasons.push(
          `@tps/soft（${edge.from}:${String(edge.line ?? "?")} → ${edge.to}）：${edge.reason}`,
        );
      }
      if (reasons.length > 0) {
        const cycle = component.toSorted(compareText).join(" ↔ ");
        waived.push(`${cycle}（${reasons.join("；")}）`);
        notes.push(`2 节点互环已豁免：${cycle}；${reasons.join("；")}`);
        continue;
      }
    }
    if (component.length > 1) {
      issues.push(cycleIssue(component, graph));
      if (component.length > 2) {
        softIgnored.push(...softInComponent);
      }
    }
  }

  const cycles = issues.length;
  issues.push(...parseIssues, ...unresolved.map((ref) => unresolvedIssue(ref)));

  const unusedAllowances = allowances.filter(
    (entry, index) => !usedAllowances.has(index) || entry.files.some((file) => !known.has(file)),
  );

  notes.push(
    [
      "软边约定：说明符上一行的整行注释必须含 @tps/soft 和至少 4 个字符的理由；只对 2 节点互环保留，3 节点以上仍判红",
      "2 节点互环也可在 cycleAllowances 里逐对列名并写理由",
      "# 别名在单仓无 imports 表时不参与建边",
    ].join("；"),
  );
  if (softEdges.length > 0) {
    notes.push(`${String(softEdges.length)} 条 soft 边已保留并记录，是否豁免在 SCC 之后判定`);
  }
  if (softIgnored.length > 0) {
    notes.push(
      `${String(softIgnored.length)} 条 soft 边位于 3 节点以上环，已按“只允许二元环”的政策忽略`,
    );
  }
  if (softRejected.length > 0) {
    notes.push(`${String(softRejected.length)} 条 @tps/soft 标记缺理由或不是整行注释，未生效`);
  }
  if (excluded.length > 0) {
    notes.push(
      `${String(excluded.length)} 条相对引用指向 test/ 或声明文件等策略排除面，未进入运行期图`,
    );
  }
  if (unresolved.length > 0) {
    notes.push(`${String(unresolved.length)} 条相对引用未解析，依赖图不完整`);
  }
  if (readFailures > 0) {
    notes.push(`${String(readFailures)} 个文件读不到源码，依赖图不完整`);
  }
  if (parseFailures > 0) {
    notes.push(parseFailureNote(parseFailures));
  }
  if (scanFailures > 0) {
    notes.push(`${String(scanFailures)} 个文件的模块引用遍历失败，依赖图不完整`);
  }
  if (unusedAllowances.length > 0) {
    notes.push(
      `${String(unusedAllowances.length)} 条 cycleAllowances 未被当前图使用，请检查路径或清理旧配置`,
    );
  }

  const complete = readFailures === 0 && parseFailures === 0 && scanFailures === 0;
  return {
    id: GATE_ID,
    title: TITLE,
    blocking: true,
    issues,
    notes,
    ...(complete && unresolved.length === 0 ? {} : { status: NO_EVIDENCE }),
    facts: {
      files: files.length,
      cycles,
      readFailures,
      parseFailures,
      scanFailures,
      unparsed: readFailures + parseFailures + scanFailures,
      unresolved: unresolved.length,
      excluded: excluded.length,
      softEdges: softEdges.length,
      softRejected: softRejected.length,
      softIgnored: softIgnored.length,
      waived: waived.length,
      ...(unresolved.length === 0 ? {} : { unresolvedRefs: unresolved.map((ref) => refText(ref)) }),
      ...(excluded.length === 0
        ? {}
        : {
            excludedRefs: excluded.map((ref) => `${refText(ref)} → ${ref.target}（${ref.reason}）`),
          }),
      ...(softEdges.length === 0
        ? {}
        : {
            softEdgeRefs: softEdges.map(
              (edge) => `${edge.from}:${String(edge.line ?? "?")} → ${edge.to}（${edge.reason}）`,
            ),
          }),
      ...(softRejected.length === 0
        ? {}
        : {
            softRejectedRefs: softRejected.map((ref) => `${refText(ref)}（${ref.reason}）`),
          }),
      ...(softIgnored.length === 0
        ? {}
        : {
            softIgnoredRefs: softIgnored.map(
              (edge) => `${edge.from}:${String(edge.line ?? "?")} → ${edge.to}（${edge.reason}）`,
            ),
          }),
      ...(waived.length === 0 ? {} : { waivedCycles: waived }),
      ...(unusedAllowances.length === 0
        ? {}
        : {
            unusedAllowances: unusedAllowances.map(
              (entry) => `${entry.files.join(" ↔ ")}（${entry.reason}）`,
            ),
          }),
    },
  };
}
