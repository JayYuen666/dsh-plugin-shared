// lib/gates/type-escapes.ts —— 类型逃逸单向基线。
//
// 四类独立计数：`as any`（含 `satisfies any`）、`as unknown as`、`@ts-ignore`、`@ts-expect-error`。
// `x as unknown as T` 只算一次（外层那一处），内层不再重复计；`satisfies` 不是强制断言，只有右侧是 any 才计入 any。
// 每处都必须写在同一条真实注释里的 `type-escape: <理由>`；缺理由即红，四类基线各自只降不升。

import { walkAst } from "../ast-walk.ts";
import { languageOf, lineOfNode, nodeAt, parseProgram, typeOf } from "./ast-utils.ts";
import { fixturesNote, splitFixtures, waiverUse, waivedNote } from "./exempt.ts";
import { parseFailureIssue } from "./parse-failure.ts";
import { commentLineReason, hasReason, lineField, lineKey, linesOf } from "./text.ts";

import type { AstNode } from "./ast-utils.ts";
import type { GateContext, GateFacts, GateIssue, GateResult, GateStatus } from "./types.ts";

const TITLE = "类型逃逸";
const SOURCE = /\.(?:ts|tsx|mts|cts)$/u;
const BUCKETS = ["any", "as-unknown-as", "ts-ignore", "ts-expect-error"] as const;
const BLOCK_END = "*/";
/** 注释正文开头的空白与星号；静态正则，避免每行注释重新编译。 */
const COMMENT_HEAD = /^[\s*]+/u;
type Bucket = (typeof BUCKETS)[number];

/** 注释扫描状态：是否在块注释里、当前字符串引号。 */
interface CommentState {
  readonly block: boolean;
  readonly quote: string | null;
}

/** 一行里的一段扫描结果：新状态、累积文本、额外跳过的字符数、是否结束本行。 */
interface Step {
  readonly state: CommentState;
  readonly text: string;
  readonly skip: number;
  readonly stop: boolean;
}

/** 块注释内的一步：遇到星号加斜杠就收尾，其余字符进文本。 */
function blockStep(char: string, next: string, state: CommentState): Step {
  if (char === "*" && next === "/") {
    return { state: { block: false, quote: state.quote }, text: "", skip: 1, stop: false };
  }
  return { state, text: char, skip: 0, stop: false };
}

/** 字符串内的一步：反斜杠跳过一个字符，引号收尾；内容不进注释文本。 */
function quoteStep(char: string, state: CommentState): Step {
  if (char === "\\") {
    return { state, text: "", skip: 1, stop: false };
  }
  if (char === state.quote) {
    return { state: { block: state.block, quote: null }, text: "", skip: 0, stop: false };
  }
  return { state, text: "", skip: 0, stop: false };
}

/** 普通代码里的一步：进字符串、开块注释、或把两个斜杠之后整段当注释。 */
function codeStep(line: string, at: number, state: CommentState): Step {
  const char = line.charAt(at);
  const next = line.charAt(at + 1);
  if (char === '"' || char === "'" || char === "`") {
    return { state: { block: state.block, quote: char }, text: "", skip: 0, stop: false };
  }
  if (char === "/" && next === "/") {
    return { state, text: line.slice(at + BLOCK_END.length), skip: 0, stop: true };
  }
  if (char === "/" && next === "*") {
    return { state: { block: true, quote: state.quote }, text: "", skip: 1, stop: false };
  }
  return { state, text: "", skip: 0, stop: false };
}

/** 按当前状态推进一步。 */
function step(line: string, at: number, state: CommentState): Step {
  if (state.block) {
    return blockStep(line.charAt(at), line.charAt(at + 1), state);
  }
  if (state.quote !== null) {
    return quoteStep(line.charAt(at), state);
  }
  return codeStep(line, at, state);
}

/** 注释文本：同一行内跳过字符串与模板字面量，跨行块注释持续累积。 */
function commentTexts(source: string): string[] {
  const texts: string[] = [];
  let block = false;
  for (const line of linesOf(source)) {
    let state: CommentState = { block, quote: null };
    let text = "";
    let at = 0;
    while (at < line.length) {
      const { state: nextState, text: chunk, skip, stop } = step(line, at, state);
      state = nextState;
      text += chunk;
      at += 1 + skip;
      if (stop) {
        break;
      }
    }
    ({ block } = state);
    texts.push(text);
  }
  return texts;
}

/** 同一行或上一行是否有非空理由（只认真实注释）。
 *  本行允许行尾注释；上一行必须是整行注释，行尾理由不外溢到下一行。 */
function justified(scan: FileScan, line: number | undefined): boolean {
  if (line === undefined) {
    return false;
  }
  /* v8 ignore next -- 逃逸行一定落在 texts 范围内 */
  const same = scan.texts[line - 1] ?? "";
  if (hasReason(same, "type-escape:")) {
    return true;
  }
  return commentLineReason(scan.lines[line - 2] ?? "", "type-escape:");
}

/** 节点是否某种关键字类型。 */
function keyword(node: Record<string, unknown> | null, type: string): boolean {
  return node !== null && typeOf(node) === type;
}

/** 读节点 start 偏移。 */
function startOf(node: Record<string, unknown>): number | null {
  const value = node["start"];
  return typeof value === "number" ? value : null;
}

/** 一次断言命中的分类与行号。 */
interface Escape {
  readonly bucket: Bucket;
  readonly line: number | undefined;
  readonly offset: number;
}

/** 造一条 Escape。 */
function escapeOf(bucket: Bucket, source: string, node: Record<string, unknown>): Escape {
  return { bucket, line: lineOfNode(source, node), offset: startOf(node) ?? 0 };
}

/**
 * TSAsExpression 的分类：`as any`、`as unknown as`，或 null。
 * 内层 `as unknown` 的偏移记进 nested，外层已计数，内层不再重复。
 * @param node - TSAsExpression 节点
 * @param nested - 已由外层计数的内层偏移
 * @returns 分类或 null
 */
function asBucket(node: Record<string, unknown>, nested: Set<number>): Bucket | null {
  if (keyword(nodeAt(node, "typeAnnotation"), "TSAnyKeyword")) {
    return "any";
  }
  const inner = nodeAt(node, "expression");
  if (
    inner === null ||
    typeOf(inner) !== "TSAsExpression" ||
    !keyword(nodeAt(inner, "typeAnnotation"), "TSUnknownKeyword")
  ) {
    return null;
  }
  const innerStart = startOf(inner);
  if (innerStart !== null) {
    nested.add(innerStart);
  }
  return "as-unknown-as";
}

/** 一个节点上的逃逸分类（`satisfies any` 也算 any）；不是逃逸时返回 null。 */
function bucketOf(node: Record<string, unknown>, nested: Set<number>): Bucket | null {
  const type = typeOf(node);
  if (type === "TSAsExpression") {
    return asBucket(node, nested);
  }
  if (type === "TSSatisfiesExpression" && keyword(nodeAt(node, "typeAnnotation"), "TSAnyKeyword")) {
    return "any";
  }
  return null;
}

/** 用 AST 收集 as any / as unknown as / satisfies any。 */
function astEscapes(ast: AstNode, source: string): Escape[] {
  const escapes: Escape[] = [];
  const nested = new Set<number>();
  walkAst(ast, (node) => {
    const start = startOf(node);
    if (start !== null && nested.has(start)) {
      return;
    }
    const bucket = bucketOf(node, nested);
    if (bucket !== null) {
      escapes.push(escapeOf(bucket, source, node));
    }
  });
  return escapes;
}

/** 注释文本里的 @ts-ignore / @ts-expect-error。
 *  只认注释正文**开头**的指令：注释里顺口提到 `@ts-ignore` 是在说明它为什么不用，
 *  按全文 matchAll 会把这类说明也算成一处逃逸。 */
function directiveTexts(text: string, line: number): Escape[] {
  const head = text.replace(COMMENT_HEAD, "");
  const directives: readonly [string, Bucket][] = [
    ["@ts-ignore", "ts-ignore"],
    ["@ts-expect-error", "ts-expect-error"],
  ];
  return directives
    .filter(([directive]) => head.startsWith(directive))
    .map(([, bucket]) => ({ bucket, line, offset: line - 1 }));
}

/** 用注释文本收集 @ts-ignore / @ts-expect-error。 */
function directiveEscapes(texts: readonly string[]): Escape[] {
  return texts.flatMap((text, index) => directiveTexts(text, index + 1));
}

/** 一个文件的扫描结果。 */
interface FileScan {
  readonly escapes: readonly Escape[];
  readonly texts: readonly string[];
  /** 原始文本按行切分：gates-allow 理由写在注释里，只能从原始行读。 */
  readonly lines: readonly string[];
  /** 源码读到了就计入 scanned；解析失败另由 issue 把整门降为 no-evidence。 */
  readonly counted: boolean;
  readonly issue: GateIssue | null;
}

/** 扫一个文件；读不到或解析失败各自折成一条 no-evidence issue。 */
async function scanFile(ctx: GateContext, file: string): Promise<FileScan> {
  const source = await ctx.read(file).catch(() => null);
  if (source === null) {
    return {
      escapes: [],
      texts: [],
      lines: [],
      counted: false,
      issue: { id: `read:${file}`, file, message: "读不到源码，本次类型逃逸统计不完整" },
    };
  }
  const texts = commentTexts(source);
  const parsed = parseProgram(ctx.parseAst, source, languageOf(file));
  if (!parsed.ok) {
    return {
      escapes: [],
      texts,
      lines: linesOf(source),
      counted: true,
      issue: parseFailureIssue(file, parsed.error),
    };
  }
  return {
    escapes: [...astEscapes(parsed.ast, source), ...directiveEscapes(texts)],
    texts,
    lines: linesOf(source),
    counted: true,
    issue: null,
  };
}

/** 一个文件的逃逸计数、未豁免的点名与被 gates-allow 免掉的条数。 */
function escapeIssues(
  ctx: GateContext,
  file: string,
  scan: FileScan,
  counts: Record<string, number>,
): { readonly issues: readonly GateIssue[]; readonly waived: number } {
  const issues: GateIssue[] = [];
  let waived = 0;
  for (const escape of scan.escapes) {
    /* v8 ignore next -- counts 初始化时已放齐四个桶 */
    counts[escape.bucket] = (counts[escape.bucket] ?? 0) + 1;
    // type-escape: 是这条门原本要求的理由；gates-allow 是后加的第二套出口，
    // 两者都只看「报不报」，都不改 counts——那是对基线的单向比较面。
    if (justified(scan, escape.line)) {
      // type-escape: 理由命中即放行，且不算 gates-allow 的豁免账。
    } else if (
      escape.line !== undefined &&
      waiverUse(ctx, file, scan.lines, escape.line, "type-escapes")
    ) {
      waived += 1;
    } else {
      issues.push({
        id: `escape:${file}:${lineKey(escape.line)}:${escape.bucket}`,
        file,
        ...lineField(escape.line),
        message: `类型逃逸（${escape.bucket}）缺少 type-escape: 理由`,
      });
    }
  }
  return { issues, waived };
}

/** 门状态：无证据优先，其次看有没有未豁免的点名。 */
function statusOf(noEvidence: boolean, issueCount: number): GateStatus {
  if (noEvidence) {
    return "no-evidence";
  }
  return issueCount > 0 ? "fail" : "pass";
}

/**
 * 运行 类型逃逸。
 * @param ctx - 门禁上下文
 * @returns 结果
 */
export async function runTypeEscapes(ctx: GateContext): Promise<GateResult> {
  // 夹具文件整份都是故意写坏的样本，不进扫描面；剔掉的数量要记账，不能无声消失。
  const fixtures = splitFixtures(
    ctx.files.filter((file) => SOURCE.test(file)),
    ctx.config.fixtures,
  );
  const files = fixtures.kept;
  const scans = await Promise.all(files.map((file) => scanFile(ctx, file)));
  const issues: GateIssue[] = [];
  const counts: Record<string, number> = Object.fromEntries(BUCKETS.map((bucket) => [bucket, 0]));
  let noEvidence = false;
  let scanned = 0;
  let waived = 0;
  for (const [index, scan] of scans.entries()) {
    scanned += scan.counted ? 1 : 0;
    if (scan.issue !== null) {
      noEvidence = true;
      issues.push(scan.issue);
    }
    /* v8 ignore next -- scans 与 files 由同一个数组 map 出来，下标必对齐 */
    const collected = escapeIssues(ctx, files[index] ?? "", scan, counts);
    issues.push(...collected.issues);
    waived += collected.waived;
  }
  // 两条照会都只在确有发生时出现：零豁免的仓，report 与改动前逐字节相同。
  const notes = [
    ...(waived > 0 ? [waivedNote(waived)] : []),
    ...(fixtures.count > 0 ? [fixturesNote(fixtures.count)] : []),
  ];
  const facts: GateFacts = {
    scanned,
    counts: JSON.stringify(counts),
    ...(waived > 0 ? { waived } : {}),
    ...(fixtures.count > 0 ? { fixtures: fixtures.count } : {}),
  };
  return {
    id: "type-escapes",
    title: TITLE,
    blocking: true,
    status: statusOf(noEvidence, issues.length),
    issues,
    notes,
    counts,
    facts,
  };
}
