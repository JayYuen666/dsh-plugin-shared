// lib/gates/silent-catch.ts —— 静默吞异常（并入原先单列的 unlogged-throws 判据）。
//
// `catch {}`、只记日志不重抛/不返回、`promise.catch(() => {})` 都属于「错误发生了但没人知道」。
// 判据看处置与原始错误保留：catch 体里必须有 throw 或 return；throw 必须带上原始错误或 cause；
// 只记日志不算处置。

import { walkAst } from "../ast-walk.ts";
import { isRecord } from "../record.ts";

import {
  analyzeCatch,
  ancestorCatch,
  capturedName,
  capturesForAssertion,
  isTestFile,
} from "./catch-analysis.ts";
import {
  arrayOf,
  languageOf,
  lineOfNode,
  nodeAt,
  parseProgram,
  textOf,
  typeOf,
} from "./ast-utils.ts";
import { fixturesNote, splitFixtures, waiverUse, waiverUseIn, waivedNote } from "./exempt.ts";
import { isIncomplete, parseFailureIssue } from "./parse-failure.ts";
import { lineAtIndex, lineField, lineKey, linesOf } from "./text.ts";

import type { AstNode } from "./ast-utils.ts";
import type { GateContext, GateIssue, GateResult } from "./types.ts";

const GATE = "silent-catch" as const;

const TITLE = "静默吞异常";
const SOURCE = /\.(?:ts|tsx|mts|cts|js|mjs|cjs)$/u;

/** catch 子句的合法行区间；span 非法时返回 null（不扩到整份文件找理由）。 */
function clauseRange(
  code: string,
  clause: AstNode,
): { readonly from: number; readonly to: number } | null {
  const { start, end } = clause;
  if (
    typeof start !== "number" ||
    typeof end !== "number" ||
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(end) ||
    start < 0 ||
    end < start ||
    end > code.length
  ) {
    return null;
  }
  return { from: lineAtIndex(code, start), to: lineAtIndex(code, end) };
}

/** 检查一个 catch 子句；返回该处命中是否被 gates-allow 免掉（免掉的仍要计数，不静默放过）。 */
// oxlint-disable-next-line eslint/max-params, eslint/complexity, sonarjs/cognitive-complexity -- catch 分类需要同时读源码、AST、子句与问题账本
function checkCatch(
  ctx: GateContext,
  file: string,
  code: string,
  ast: AstNode,
  clause: AstNode,
  issues: GateIssue[],
): boolean {
  const facts = analyzeCatch(code, clause, ast);
  const range = clauseRange(code, clause);
  if (range !== null && waiverUseIn(ctx, file, linesOf(code), range.from, range.to, GATE)) {
    return true;
  }
  if (capturesForAssertion(code, ast, clause, facts, file)) {
    return false;
  }
  if (facts.empty) {
    issues.push({
      id: `catch-empty:${file}:${lineKey(facts.line)}`,
      file,
      ...lineField(facts.line),
      message: "空 catch：异常被吞",
    });
    return false;
  }
  if (facts.finallyReturn) {
    issues.push({
      id: `catch-finally-return:${file}:${lineKey(facts.line)}`,
      file,
      ...lineField(facts.line),
      message: "catch 的 finally 用 return 覆盖了异常出口",
    });
    return false;
  }
  if (!facts.throws && !facts.returns) {
    if (facts.handled) {
      return false;
    }
    issues.push({
      id: `catch-swallow:${file}:${lineKey(facts.line)}`,
      file,
      ...lineField(facts.line),
      message: facts.logs ? "catch 只记日志，没有重抛或返回" : "catch 没有重抛/返回，异常被吞",
    });
    return false;
  }
  if (facts.completesNormally && !facts.guardsParameter && !facts.recovers && !facts.handled) {
    issues.push({
      id: `catch-partial:${file}:${lineKey(facts.line)}`,
      file,
      ...lineField(facts.line),
      message: "catch 存在未处置路径，异常可能被静默吞掉",
    });
  }
  if (facts.throws && !facts.reraises && !facts.throwKeepsParameter) {
    issues.push({
      id: `catch-discard:${file}:${lineKey(facts.line)}`,
      file,
      ...lineField(facts.line),
      message: "catch 抛出新错误但没有保留原始错误（缺 cause 或原对象）",
    });
  }
  if (
    facts.throws &&
    !facts.logs &&
    !facts.handled &&
    !facts.rethrowsOriginal &&
    !facts.throwKeepsParameter
  ) {
    issues.push({
      id: `unlogged-throw:${file}:${lineKey(facts.line)}`,
      file,
      ...lineField(facts.line),
      message: "catch 抛出错误但没有记录原始错误（既没写日志，也没有把原始错误带进新错误里）",
    });
  }
  return false;
}

/** 找本文件里的具名函数处理器的定义（function 或 const = function/arrow）。 */
function localHandler(ast: AstNode, name: string): AstNode | null {
  let found: AstNode | null = null;
  walkAst(ast, (node) => {
    if (found !== null) {
      return true;
    }
    const type = typeOf(node);
    if (type === "FunctionDeclaration") {
      const id = nodeAt(node, "id");
      if (id !== null && typeOf(id) === "Identifier" && id["name"] === name) {
        found = node;
      }
      return false;
    }
    if (type === "VariableDeclarator") {
      const id = nodeAt(node, "id");
      const init = nodeAt(node, "init");
      if (
        id !== null &&
        typeOf(id) === "Identifier" &&
        id["name"] === name &&
        init !== null &&
        (typeOf(init) === "FunctionExpression" || typeOf(init) === "ArrowFunctionExpression")
      ) {
        found = init;
      }
    }
    return false;
  });
  return found;
}

/** 检查一个 `.catch(cb)`；返回该处命中是否被 gates-allow 免掉。 */
// oxlint-disable-next-line eslint/max-params, eslint/complexity, sonarjs/cognitive-complexity, eslint/max-statements, eslint/max-lines-per-function -- promise 回调的处置分类是一个长状态机，拆分会把 AST 上下文变成参数搬运
function checkPromiseCatch(
  ctx: GateContext,
  file: string,
  code: string,
  ast: AstNode,
  call: AstNode,
  issues: GateIssue[],
): boolean {
  const args = arrayOf(call, "arguments");
  const line = lineOfNode(code, call);
  if (line !== undefined && waiverUse(ctx, file, linesOf(code), line, GATE)) {
    return true;
  }
  if (args.length === 0) {
    issues.push({
      id: `promise-catch-missing:${file}:${lineKey(line)}`,
      file,
      ...lineField(line),
      message: "promise .catch 缺回调",
    });
    return false;
  }
  const [candidate] = args;
  if (!isRecord(candidate)) {
    return false;
  }
  let callback: AstNode = candidate;
  const callbackName = callback["name"];
  if (
    typeOf(callback) === "Identifier" &&
    typeof callbackName === "string" &&
    callbackName !== "undefined"
  ) {
    const resolved = localHandler(ast, callbackName);
    if (resolved !== null) {
      callback = resolved;
    }
  }
  if (typeOf(callback) === "Identifier" && callback["name"] === "undefined") {
    issues.push({
      id: `promise-catch-empty:${file}:${lineKey(line)}`,
      file,
      ...lineField(line),
      message: "promise .catch 回调为 undefined，异常被吞",
    });
    return false;
  }
  if (typeOf(callback) === "Literal" && callback["value"] === null) {
    issues.push({
      id: `promise-catch-empty:${file}:${lineKey(line)}`,
      file,
      ...lineField(line),
      message: "promise .catch 回调为 null，异常被吞",
    });
    return false;
  }
  const callbackType = typeOf(callback);
  if (
    callbackType !== "ArrowFunctionExpression" &&
    callbackType !== "FunctionExpression" &&
    callbackType !== "FunctionDeclaration"
  ) {
    return false;
  }
  const callbackBody = nodeAt(callback, "body");
  if (callbackBody === null) {
    return false;
  }
  if (typeOf(callbackBody) !== "BlockStatement") {
    if (typeOf(callbackBody) === "Identifier" && callbackBody["name"] === "undefined") {
      issues.push({
        id: `promise-catch-empty:${file}:${lineKey(line)}`,
        file,
        ...lineField(line),
        message: "promise .catch 返回 undefined，异常被吞",
      });
    } else if (
      !isTestFile(file) &&
      typeOf(callbackBody) === "Identifier" &&
      (() => {
        const [first] = arrayOf(callback, "params");
        return (
          isRecord(first) &&
          typeOf(first) === "Identifier" &&
          first["name"] === callbackBody["name"]
        );
      })()
    ) {
      issues.push({
        id: `promise-catch-swallow:${file}:${lineKey(line)}`,
        file,
        ...lineField(line),
        message: "promise .catch 把异常原样返回，调用方看到的仍是失败值",
      });
    }
    return false;
  }
  const params = arrayOf(callback, "params");
  const clause: AstNode = {
    type: "CatchClause",
    param: params[0],
    body: callbackBody,
    start: callback["start"],
    end: callback["end"],
  };
  const facts = analyzeCatch(code, clause, ast);
  const param = isRecord(params[0]) ? params[0] : null;
  if (
    !isTestFile(file) &&
    param !== null &&
    typeOf(param) === "Identifier" &&
    // oxlint-disable-next-line eslint/no-use-before-define -- 函数声明提升，调用发生在模块初始化之后
    returnsOnlyParameter(callbackBody, textOf(param, "name") ?? "")
  ) {
    issues.push({
      id: `promise-catch-swallow:${file}:${lineKey(line)}`,
      file,
      ...lineField(line),
      message: "promise .catch 把异常原样返回，调用方看到的仍是失败值",
    });
    return false;
  }
  if (facts.empty) {
    issues.push({
      id: `promise-catch-empty:${file}:${lineKey(line)}`,
      file,
      ...lineField(line),
      message: "promise .catch 回调为空，异常被吞",
    });
    return false;
  }
  if (facts.finallyReturn) {
    issues.push({
      id: `promise-catch-finally-return:${file}:${lineKey(line)}`,
      file,
      ...lineField(line),
      message: "promise .catch 的 finally 用 return 覆盖了异常出口",
    });
    return false;
  }
  if (
    facts.completesNormally &&
    (facts.throws || facts.returns) &&
    !facts.guardsParameter &&
    !facts.recovers &&
    !facts.handled
  ) {
    issues.push({
      id: `promise-catch-partial:${file}:${lineKey(line)}`,
      file,
      ...lineField(line),
      message: "promise .catch 存在未处置路径，异常可能被静默吞掉",
    });
    return false;
  }
  if (!facts.throws && !facts.returns) {
    if (facts.handled) {
      return false;
    }
    // 测试里用无参回调记一个失败标志，后面再断言；与 catch 的无参标志同一判据。
    if (isTestFile(file) && capturedName(clause) !== null) {
      return false;
    }
    // 外层 catch 正在重抛原始错误时，清理 Promise 的失败只记日志是刻意的：
    // 清理失败不能盖住原始失败。
    const outer = ancestorCatch(ast, call);
    if (facts.logs && outer !== null) {
      const outerFacts = analyzeCatch(code, outer, ast);
      if (outerFacts.throws && (outerFacts.reraises || outerFacts.throwKeepsParameter)) {
        return false;
      }
    }
    issues.push({
      id: `promise-catch-swallow:${file}:${lineKey(line)}`,
      file,
      ...lineField(line),
      message: facts.logs
        ? "promise .catch 只记日志，异常被吞"
        : "promise .catch 没有重抛/返回，异常被吞",
    });
    return false;
  }
  if (facts.throws && !facts.reraises && !facts.throwKeepsParameter) {
    issues.push({
      id: `promise-catch-discard:${file}:${lineKey(line)}`,
      file,
      ...lineField(line),
      message: "promise .catch 抛出新错误但没有保留原始错误（缺 cause 或原对象）",
    });
  }
  if (
    facts.throws &&
    !facts.logs &&
    !facts.handled &&
    !facts.rethrowsOriginal &&
    !facts.throwKeepsParameter
  ) {
    issues.push({
      id: `promise-catch-unlogged:${file}:${lineKey(line)}`,
      file,
      ...lineField(line),
      message:
        "promise .catch 抛出错误但没有记录原始错误（既没写日志，也没有把原始错误带进新错误里）",
    });
  }
  return false;
}

/** 回调体是否只有一条 `return 参数;`（块体 identity；表达式体另判）。 */
function returnsOnlyParameter(body: AstNode, name: string): boolean {
  const statements = arrayOf(body, "body");
  const [only] = statements;
  if (statements.length !== 1 || name === "" || !isRecord(only)) {
    return false;
  }
  if (typeOf(only) !== "ReturnStatement") {
    return false;
  }
  const value = nodeAt(only, "argument");
  return value !== null && typeOf(value) === "Identifier" && textOf(value, "name") === name;
}

/** 是否 `.catch(...)` 调用：被调是成员表达式、属性名恰为 catch。 */
function isPromiseCatch(node: AstNode): boolean {
  const callee = nodeAt(node, "callee");
  if (callee === null || typeOf(callee) !== "MemberExpression") {
    return false;
  }
  const property = nodeAt(callee, "property");
  return property !== null && typeOf(property) === "Identifier" && property["name"] === "catch";
}

/** 一个文件的扫描现场：判据要的四件东西 + 累加器。 */
interface FileScan {
  readonly ctx: GateContext;
  readonly file: string;
  readonly code: string;
  readonly ast: AstNode;
  readonly issues: GateIssue[];
  readonly waived: { count: number };
}

/** 一个节点对 静默吞异常 的贡献：catch 子句与 promise .catch 各走一条。
 *  waived 是本次扫描的豁免计数（就地累加）：被 gates-allow 免掉的命中不产 issue，但要进
 *  facts.waived 并在 notes 里照会一句——门禁不许静默放过。 */
function checkNode(scan: FileScan, node: AstNode): void {
  const type = typeOf(node);
  let hit = false;
  if (type === "CatchClause") {
    hit = checkCatch(scan.ctx, scan.file, scan.code, scan.ast, node, scan.issues);
  } else if (type === "CallExpression" && isPromiseCatch(node)) {
    hit = checkPromiseCatch(scan.ctx, scan.file, scan.code, scan.ast, node, scan.issues);
  }
  if (hit) {
    scan.waived.count += 1;
  }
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

/** 一个文件的扫描结果：是否计入、是否跳过、是否解析失败。 */
interface FileOutcome {
  readonly scanned: boolean;
  readonly skipped: boolean;
  readonly unparsed: boolean;
}

/** 扫一个文件：读不出与解析失败各自记账，解析失败同时产出一条结构性 issue。 */
async function scanFile(
  ctx: GateContext,
  file: string,
  issues: GateIssue[],
  waived: { count: number },
): Promise<FileOutcome> {
  const source = await readSource(ctx, file);
  if (source === null) {
    return { scanned: false, skipped: true, unparsed: false };
  }
  const parsed = parseProgram(ctx.parseAst, source, languageOf(file));
  if (parsed.ok) {
    const scan: FileScan = { ctx, file, code: source, ast: parsed.ast, issues, waived };
    walkAst(parsed.ast, (node) => {
      checkNode(scan, node);
      return false;
    });
    return { scanned: true, skipped: false, unparsed: false };
  }
  issues.push(parseFailureIssue(file, parsed.error));
  return { scanned: false, skipped: true, unparsed: true };
}

/**
 * 运行 静默吞异常。
 * @param ctx - 门禁上下文
 * @returns 结果
 */
export async function runSilentCatch(ctx: GateContext): Promise<GateResult> {
  const issues: GateIssue[] = [];
  // 夹具文件整份都是故意写坏的样本，不进扫描面；剔掉的数量要记账，不能无声消失。
  const fixtures = splitFixtures(ctx.files.filter(appliesTo), ctx.config.fixtures);
  const waived = { count: 0 };
  let scanned = 0;
  let skipped = 0;
  let unparsed = 0;
  for (const file of fixtures.kept) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- 逐文件串行读取，避免同时打开大量源码文件
    const outcome = await scanFile(ctx, file, issues, waived);
    scanned += outcome.scanned ? 1 : 0;
    skipped += outcome.skipped ? 1 : 0;
    unparsed += outcome.unparsed ? 1 : 0;
  }
  // 两条照会都只在确有发生时出现：零豁免的仓，report 与改动前逐字节相同。
  const extraNotes = [
    ...(waived.count > 0 ? [waivedNote(waived.count)] : []),
    ...(fixtures.count > 0 ? [fixturesNote(fixtures.count)] : []),
  ];
  const extraFacts = {
    ...(waived.count > 0 ? { waived: waived.count } : {}),
    ...(fixtures.count > 0 ? { fixtures: fixtures.count } : {}),
  };
  const noEvidence = isIncomplete(skipped, issues.length, unparsed);
  return {
    id: GATE,
    title: TITLE,
    blocking: true,
    issues,
    notes: extraNotes,
    ...(noEvidence ? { status: "no-evidence" as const } : {}),
    facts: {
      scanned,
      skipped,
      ...(skipped > 0 && issues.length === 0 ? {} : { errors: issues.length }),
      ...(unparsed > 0 ? { unparsed } : {}),
      ...extraFacts,
    },
  };
}
