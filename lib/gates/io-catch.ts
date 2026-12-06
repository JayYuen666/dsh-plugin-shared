/* oxlint-disable eslint/no-use-before-define -- 分析辅助互为引用，函数声明提升保证运行期顺序 */
// lib/gates/io-catch.ts —— I/O 容错：文件与数据库读写失败的降级判据。
//
// 文件与数据库读失败时，catch 只能：重抛、如实响应（return 明确结果），或区分 ENOENT/NOT_FOUND。
// 只分析确实调用 I/O 面的 try 块；按 import 绑定识别接收者是 fs 还是 db，不靠方法名猜。

import { walkAst } from "../ast-walk.ts";
import { isRecord } from "../record.ts";

import {
  analyzeCatch,
  analyzeTry,
  capturesForAssertion,
  isTestFile,
  localNamesAt,
  moduleBindings,
} from "./catch-analysis.ts";
import { languageOf, lineOfNode, parseProgram, typeOf } from "./ast-utils.ts";
import { fixturesNote, splitFixtures, waiverUseIn, waivedNote } from "./exempt.ts";
import { isIncomplete, parseFailureIssue } from "./parse-failure.ts";
import { lineAtIndex, lineField, lineKey, linesOf } from "./text.ts";

import type { AstNode } from "./ast-utils.ts";
import type { GateContext, GateFacts, GateIssue, GateResult } from "./types.ts";

const TITLE = "读写容错";
const SOURCE = /\.(?:ts|tsx|mts|cts|js|mjs|cjs)$/u;

/** 读 block 字段。 */
function blockOf(node: AstNode, key: string): AstNode | null {
  const value = node[key];
  return isRecord(value) ? value : null;
}

/** 单文件扫描结果；`scanned` 为 false 表示该文件不进统计（不适用 / 读不出 / 解析为空）。 */
interface FileScan {
  readonly scanned: boolean;
  readonly ioCatches: number;
  readonly issues: GateIssue[];
  /** 本文件里由 gates-allow 免掉的命中条数（免掉≠没发生，要进 facts）。 */
  readonly waived: number;
  /** 解析失败：本次检查对该文件没有完成，不能计成「读不出」。 */
  readonly unparsed: boolean;
}

/** 一个 try 节点的读数：是否碰 I/O，（碰 I/O 且 catch 未处置时的）命中，以及是否被 gates-allow 免掉。 */
interface TryScan {
  readonly io: boolean;
  readonly issue: GateIssue | null;
  readonly waived: boolean;
}

/** 读一个 try 节点：碰 I/O 才算进 ioCatches；catch 未重抛/未返回/未区分 NOT_FOUND 才产出命中。 */
// oxlint-disable-next-line eslint/max-params -- 六个参数是同一份扫描上下文的固定字段，拆对象会在每个调用点重复构造
function scanTry(
  ctx: GateContext,
  node: AstNode,
  ast: AstNode,
  source: string,
  file: string,
  bindings: ReadonlyMap<string, string>,
): TryScan {
  const block = blockOf(node, "block");
  const handler = blockOf(node, "handler");
  if (block === null || handler === null) {
    return { io: false, issue: null, waived: false };
  }
  const tryFacts = analyzeTry(block, bindings, localNamesAt(ast, node));
  if (tryFacts.ioCall === null && tryFacts.ioModule === null) {
    return { io: false, issue: null, waived: false };
  }
  // 未 await 的异步 I/O，其拒绝不会进入这个同步 catch；不能把「出现 I/O」直接归因给
  // 这个 catch。同步 I/O 与已 await 的调用才由它负责。
  if (tryFacts.ioKind === "asyncUnawaited") {
    return { io: false, issue: null, waived: false };
  }
  const facts = analyzeCatch(source, handler, ast);
  const line = lineOfNode(source, handler);
  // 理由写在 catch 体内（`} catch (error) {` 的下一行起），所以按 handler 的合法区间找；
  // 非法 span 不扩到整份文件。
  if (waiverUseInAt(ctx, file, source, handler)) {
    return { io: true, issue: null, waived: true };
  }
  // 用例里「收下抛出物、随后自己断言」与静默吞异常门同一条判据：不重抛不等于没处置。
  if (capturesForAssertion(source, ast, handler, facts, file)) {
    return { io: true, issue: null, waived: false };
  }
  if (facts.finallyReturn) {
    return {
      io: true,
      waived: false,
      issue: {
        id: `io-catch:${file}:${lineKey(line)}`,
        file,
        ...lineField(line),
        message: `catch 的 finally 用 return 覆盖了异常出口（I/O: ${stringifyIo(tryFacts)}）`,
      },
    };
  }
  // 测试辅助里把失败收进 `skipped`/`failures` 再统一断言/抛出，属于已上报；生产面
  // 仍要求显式 throw/return。按参数分类（`if (isEnoent(error)) ...`）与条件出口后
  // 继续状态推进（循环上溯）同样是显式处置。
  if (isTestFile(file) && facts.handled) {
    return { io: true, issue: null, waived: false };
  }
  if (facts.guardsParameter || facts.recovers) {
    return { io: true, issue: null, waived: false };
  }
  // 只有「所有可达路径都以 throw/return 收口」才算处置。`if (debug) throw e` 或
  // `if (ENOENT) return null` 仍有一条路径落回调用方，不能凭存在性放行。
  if (facts.completesNormally) {
    return {
      io: true,
      waived: false,
      issue: {
        id: `io-catch:${file}:${lineKey(line)}`,
        file,
        ...lineField(line),
        message:
          facts.throws || facts.returns
            ? `catch 存在未处置路径（I/O: ${stringifyIo(tryFacts)}）`
            : `catch 未重抛、未如实返回，也未区分 ENOENT/NOT_FOUND（I/O: ${stringifyIo(tryFacts)}）`,
      },
    };
  }
  if (facts.throws || facts.returns) {
    return { io: true, issue: null, waived: false };
  }
  return {
    io: true,
    waived: false,
    issue: {
      id: `io-catch:${file}:${lineKey(line)}`,
      file,
      ...lineField(line),
      message: `catch 未重抛、未如实返回，也未区分 ENOENT/NOT_FOUND（I/O: ${stringifyIo(tryFacts)}）`,
    },
  };
}

/** I/O 文案：类别优先，其次调用名。 */
function stringifyIo(facts: {
  readonly ioModule: string | null;
  readonly ioCall: string | null;
}): string {
  return String(facts.ioModule ?? facts.ioCall);
}

/** 合法 span 才允许按区间找豁免；非法 span 不扩到整份文件。 */
function waiverUseInAt(ctx: GateContext, file: string, source: string, handler: AstNode): boolean {
  const line = lineOfNode(source, handler);
  if (line === undefined) {
    return false;
  }
  const { start, end } = handler;
  if (typeof start !== "number" || typeof end !== "number") {
    return false;
  }
  const from = lineAtIndex(source, Math.min(Math.max(start, 0), source.length));
  const to = lineAtIndex(source, Math.min(Math.max(end, start), source.length));
  return waiverUseIn(ctx, file, linesOf(source), from, to, "io-catch");
}

function scanSource(ctx: GateContext, file: string, source: string): FileScan {
  const lang = languageOf(file);
  const parsed = parseProgram(ctx.parseAst, source, lang);
  if (!parsed.ok) {
    return {
      scanned: false,
      ioCatches: 0,
      issues: [parseFailureIssue(file, parsed.error)],
      waived: 0,
      unparsed: true,
    };
  }
  const bindings = moduleBindings(parsed.ast);
  const issues: GateIssue[] = [];
  let ioCatches = 0;
  let waived = 0;
  walkAst(parsed.ast, (node) => {
    if (typeOf(node) !== "TryStatement") {
      return false;
    }
    const scan = scanTry(ctx, node, parsed.ast, source, file, bindings);
    if (scan.io) {
      ioCatches += 1;
    }
    if (scan.waived) {
      waived += 1;
    }
    if (scan.issue !== null) {
      issues.push(scan.issue);
    }
    // 不能返回 true：walkAst 的 true 是「整次遍历短路」（lib/ast-walk.ts 契约），那样每个文件
    // 只会分析第一个 TryStatement，后面的 try 全部静默不计（engine-tests 夹具实测 ioCatches 少计）。
    // 继续下钻无害：子节点里不会再出现 TryStatement 之外被这里当候选的东西。
    return false;
  });
  return { scanned: true, ioCatches, issues, waived, unparsed: false };
}

/** 读一个文件的源码；读不出来返回 null。 */
async function readSource(ctx: GateContext, file: string): Promise<string | null> {
  try {
    return await ctx.read(file);
  } catch {
    return null;
  }
}

/** 门禁自用的文件（本门与 scripts/gates）不参与判定。 */
function appliesTo(file: string): boolean {
  return SOURCE.test(file) && !file.startsWith("lib/gates/") && !file.startsWith("scripts/gates");
}

/** 一个文件的最终读数：扫描结果 + 是否跳过。 */
interface FileOutcome extends FileScan {
  readonly skipped: boolean;
}

/** 读并扫一个文件；读不出与解析失败都折成 skipped（解析失败另带一条结构性 issue）。 */
async function scanFile(ctx: GateContext, file: string): Promise<FileOutcome> {
  const source = await readSource(ctx, file);
  if (source === null) {
    return {
      scanned: false,
      ioCatches: 0,
      issues: [],
      waived: 0,
      unparsed: false,
      skipped: true,
    };
  }
  const scan = scanSource(ctx, file, source);
  return { ...scan, skipped: !scan.scanned };
}

/** facts 汇总的入参。 */
interface FactInput {
  readonly scanned: number;
  readonly ioCatches: number;
  readonly skipped: number;
  readonly issueCount: number;
  readonly unparsed: number;
  readonly extra: GateFacts;
}

/** 汇总 facts；只在确有发生时写入 errors / unparsed，保持零问题仓的既有输出。 */
function factsOf(input: FactInput): GateFacts {
  const errors = input.skipped > 0 && input.issueCount === 0 ? {} : { errors: input.issueCount };
  return {
    scanned: input.scanned,
    ioCatches: input.ioCatches,
    skipped: input.skipped,
    ...errors,
    ...(input.unparsed > 0 ? { unparsed: input.unparsed } : {}),
    ...input.extra,
  };
}

/**
 * 运行 I/O 容错。
 * @param ctx - 门禁上下文
 * @returns 结果
 */
export async function runIoCatch(ctx: GateContext): Promise<GateResult> {
  const issues: GateIssue[] = [];
  // 夹具文件整份都是故意写坏的样本，不进扫描面；剔掉的数量要记账，不能无声消失。
  const fixtures = splitFixtures(ctx.files.filter(appliesTo), ctx.config.fixtures);
  let scanned = 0;
  let ioCatches = 0;
  let waived = 0;
  let skipped = 0;
  let unparsed = 0;
  for (const file of fixtures.kept) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- 逐文件串行读取，避免同时打开大量源码文件
    const outcome = await scanFile(ctx, file);
    scanned += outcome.scanned ? 1 : 0;
    skipped += outcome.skipped ? 1 : 0;
    ioCatches += outcome.ioCatches;
    waived += outcome.waived;
    unparsed += outcome.unparsed ? 1 : 0;
    issues.push(...outcome.issues);
  }
  // 两条照会都只在确有发生时出现：零豁免的仓，report 与改动前逐字节相同。
  const extraNotes = [
    ...(waived > 0 ? [waivedNote(waived)] : []),
    ...(fixtures.count > 0 ? [fixturesNote(fixtures.count)] : []),
  ];
  const extraFacts = {
    ...(waived > 0 ? { waived } : {}),
    ...(fixtures.count > 0 ? { fixtures: fixtures.count } : {}),
  };
  const noEvidence = isIncomplete(skipped, issues.length, unparsed);
  return {
    id: "io-catch",
    title: TITLE,
    blocking: true,
    issues,
    notes: extraNotes,
    ...(noEvidence ? { status: "no-evidence" as const } : {}),
    facts: factsOf({
      scanned,
      ioCatches,
      skipped,
      issueCount: issues.length,
      unparsed,
      extra: extraFacts,
    }),
  };
}
