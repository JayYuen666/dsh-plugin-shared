/* oxlint-disable eslint/complexity, eslint/max-depth, eslint/max-lines, eslint/max-lines-per-function, eslint/max-statements, eslint/no-continue, eslint/no-nested-ternary, eslint/no-use-before-define, sonarjs/cognitive-complexity -- AST 事实层按节点类型展开的单一状态机：分支共享同一份遍历上下文，拆到阈值内只会把上下文变成参数搬运；逐节点提前结束用 continue 表达最直接 */
// lib/gates/catch-analysis.ts —— catch / try 的 AST 事实层。
//
// 这里只回答“源码在语义上能证明什么”，不替门禁做最终判断：
// - throw 的对象身份必须从 ThrowStatement.argument 读，不能拿 `cause: e` 的文本命中冒充；
// - catch 参数是词法绑定，属性名、字符串、内层同名声明、写入都不是“原样重抛”；
// - 只有当前异常处理路径上执行的语句才算，函数/类体、延迟回调默认不执行；
// - 内层 try 自己接住的异常不再向外交付，finally 的 return/throw 覆盖前面的出口；
// - 每条事实都带“是否覆盖全部可达路径”的证据，存在性不再等于已处置。
//
// 解析器节点按字段名读取，不依赖 oxc 类名；span 一律先校验再截文本，非法 span 返回
// “不知道”，不借用文件开头/结尾的文本。

import { isRecord } from "../record.ts";

import { arrayOf, lineOfNode, nodeAt, textOf, typeOf } from "./ast-utils.ts";

import type { AstNode } from "./ast-utils.ts";

/** 缺失类错误名；模块级避免每次判定重新编译。 */
const NOT_FOUND_NAME = /^(?:is)?(?:e?noent|e?notdir|not_?found|missing)$/u;

/** 日志方法名：精确匹配，不做前缀匹配（`login` 不是 `log`）。 */
const LOG_METHODS = new Set([
  "log",
  "warn",
  "error",
  "info",
  "debug",
  "trace",
  "dir",
  "table",
  "group",
  "groupCollapsed",
  "groupEnd",
  "time",
  "timeEnd",
  "assert",
  "report",
  "alert",
]);

/** 找不到模块来源时仍可单独作为强 I/O 线索的名字（fs/path 专属，不是 `get` 一类通用词）。 */
const STRONG_IO_CALLEES = new Set([
  "readFile",
  "readFileSync",
  "writeFile",
  "writeFileSync",
  "appendFile",
  "appendFileSync",
  "open",
  "openSync",
  "close",
  "closeSync",
  "stat",
  "statSync",
  "lstat",
  "lstatSync",
  "readdir",
  "readdirSync",
  "mkdir",
  "mkdirSync",
  "rm",
  "rmSync",
  "unlink",
  "unlinkSync",
  "rename",
  "renameSync",
  "copyFile",
  "copyFileSync",
  "access",
  "accessSync",
  "existsSync",
  "createReadStream",
  "createWriteStream",
  "fetch",
]);

/** 通用名：只有绑定到已知模块时才算 I/O（`new Map().get()` 不算）。 */
const GENERIC_IO_CALLEES = new Set([
  "get",
  "all",
  "run",
  "exec",
  "query",
  "execute",
  "prepare",
  "load",
  "save",
  "flush",
  "insert",
  "update",
  "delete",
  "select",
  "transaction",
  "connect",
  "end",
]);

/** 全部 I/O 方法名（强 + 泛），用于成员调用/别名还原。 */
const IO_CALLEES = new Set([...STRONG_IO_CALLEES, ...GENERIC_IO_CALLEES]);

/** 同步 DB 模块：`db.query()` 这种调用在该模块下是同步的。 */
const SYNC_DB_MODULES = new Set(["node:sqlite", "better-sqlite3", "sqlite3"]);

/** 构造时开库的已知 DB 构造器：`new Database(...)` 本身是 I/O。 */
const IO_CONSTRUCTORS = new Set(["Database", "DatabaseSync", "SQLite3"]);

/** 文件系统模块（含不带 `node:` 的写法）。 */
const FS_MODULES = new Set([
  "node:fs",
  "node:fs/promises",
  "fs",
  "fs/promises",
  "fs-extra",
  "graceful-fs",
]);

/** 数据库模块。 */
const DB_MODULES = new Set([
  "node:sqlite",
  "node:sqlite/promises",
  "better-sqlite3",
  "sqlite3",
  "knex",
  "drizzle-orm",
]);

/** 同步数组回调：回调在当前调用栈里执行，其中的 throw 会向外传播。 */
const SYNC_CALLBACKS = new Set([
  "forEach",
  "map",
  "filter",
  "reduce",
  "reduceRight",
  "some",
  "every",
  "find",
  "findIndex",
  "flatMap",
  "sort",
  "from",
]);

/** 测试文件：当前仓统一用 `test/`，同时接受 `tests/`、`__tests__/` 与 Windows 分隔符。 */
const TEST_FILE = /(?:^|\/)(?:test|tests|__tests__)\//u;
/** 不在 test/ 目录下、但按命名约定就是测试的文件（`src/foo.test.ts`）。 */
const TEST_SUFFIX = /\.(?:test|spec)\.[cm]?[jt]sx?$/u;

/** 断言调用：只认真正的断言入口，不把 `sinon.stub()` 当断言。 */
const ASSERTION_CALLEES = new Set(["expect", "assert", "should"]);

/** 未识别包装器的上限深度，超过后按“未知”处理，避免深表达式递归爆栈。 */
const MAX_DEPTH = 512;

/** throw 与捕获对象的关系。 */
export type ThrowRelation = "original" | "cause" | "message" | "unknown" | "none";

/** catch 的 AST 事实。 */
export interface CatchFacts {
  readonly empty: boolean;
  readonly statements: number;
  readonly parameter: string | null;
  readonly parameterUsed: boolean;
  readonly parameterWritten: boolean;
  /** 捕获值被交给非日志调用、或写进外层绑定：算“报出去了”，不是静默。 */
  readonly handled: boolean;
  /** catch 里按捕获值分类（条件读参数，某支 return/throw）。 */
  readonly guardsParameter: boolean;
  /** 条件出口之后还有状态推进（循环内继续上溯/清理）。 */
  readonly recovers: boolean;
  /** catch 里的 finally 用 return 覆盖了异常出口。 */
  readonly finallyReturn: boolean;
  readonly logs: boolean;
  readonly throws: boolean;
  readonly returns: boolean;
  readonly reraises: boolean;
  readonly rethrowsOriginal: boolean;
  readonly throwKeepsParameter: boolean;
  readonly mentionsNotFound: boolean;
  readonly completesNormally: boolean;
  readonly throwRelations: readonly ThrowRelation[];
  readonly line: number | undefined;
}

/** try 的 AST 事实。 */
export interface TryFacts {
  readonly ioCall: string | null;
  readonly ioModule: string | null;
  readonly ioModuleSpecifier: string | null;
  readonly ioCategory: string | null;
  readonly ioKind: "sync" | "asyncAwaited" | "asyncUnawaited" | null;
}

/** 一条 import 绑定：本地名、原导出名、模块来源与类型标记。 */
export interface ModuleBinding {
  readonly source: string;
  readonly imported: string;
  readonly kind: "default" | "named" | "namespace" | "side-effect";
  readonly typeOnly: boolean;
}

/** 既可按旧接口读“本地名 → 模块来源”，也能查别名与类型标记的绑定表。 */
export interface ModuleBindings extends ReadonlyMap<string, string> {
  /** 本地名对应的完整绑定；没有时返回 undefined。 */
  bindingOf: (local: string) => ModuleBinding | undefined;
}

/** 兼容旧接口的绑定表实现：Map 的 values 仍是模块来源字符串。 */
class BindingTable extends Map<string, string> implements ModuleBindings {
  readonly #details = new Map<string, ModuleBinding>();

  /** 记一条绑定；同名以第一次为准（import 冲突在语法层已报错）。 */
  public add(local: string, binding: ModuleBinding): void {
    if (!this.has(local)) {
      this.set(local, binding.source);
      this.#details.set(local, binding);
    }
  }

  /** 读完整绑定。 */
  public bindingOf(local: string): ModuleBinding | undefined {
    return this.#details.get(local);
  }
}

/** 节点类型名；读不出时为空串。 */
function typeOfNode(node: AstNode): string {
  return typeOf(node);
}

/** 一个值是否是 AST 节点（带字符串 type）。 */
function isNode(value: unknown): value is AstNode {
  return isRecord(value) && typeof value["type"] === "string";
}

/** 读一个子节点。 */
function child(node: AstNode, key: string): AstNode | null {
  return nodeAt(node, key);
}

/** 读一个节点数组。 */
function children(node: AstNode, key: string): AstNode[] {
  return arrayOf(node, key).filter((value) => isNode(value));
}

/** 读标识符/字面量的名字。 */
function nameOf(node: AstNode | null): string {
  if (node === null) {
    return "";
  }
  return textOf(node, "name") ?? textOf(node, "value") ?? "";
}

/** 是否是函数节点。 */
function isFunction(node: AstNode): boolean {
  const type = typeOfNode(node);
  return (
    type === "FunctionDeclaration" ||
    type === "FunctionExpression" ||
    type === "ArrowFunctionExpression"
  );
}

/** 是否是类节点。 */
function isClass(node: AstNode): boolean {
  const type = typeOfNode(node);
  return type === "ClassDeclaration" || type === "ClassExpression";
}

/** 剥掉不影响对象身份的 TS/链式/括号包装。 */
function unwrap(node: AstNode): AstNode {
  let current = node;
  for (;;) {
    const type = typeOfNode(current);
    if (
      type === "TSAsExpression" ||
      type === "TSTypeAssertion" ||
      type === "TSNonNullExpression" ||
      type === "TSSatisfiesExpression" ||
      type === "TSInstantiationExpression" ||
      type === "ChainExpression" ||
      type === "ParenthesizedExpression"
    ) {
      const inner = child(current, "expression");
      if (inner === null) {
        return current;
      }
      current = inner;
      continue;
    }
    return current;
  }
}

/** 读一个非计算属性名；计算属性只认字符串/数字字面量。 */
function staticKey(node: AstNode | null, computed: boolean): string {
  if (node === null) {
    return "";
  }
  if (typeOfNode(node) === "Identifier") {
    return nameOf(node);
  }
  const type = typeOfNode(node);
  if (type === "Literal" || type === "StringLiteral" || type === "NumericLiteral") {
    return nameOf(node);
  }
  if (computed) {
    return "";
  }
  return nameOf(node);
}

/** 读成员表达式的静态属性名；动态 `obj[key]` 返回空串。 */
function memberName(member: AstNode): string {
  const property = child(member, "property");
  if (property === null) {
    return "";
  }
  const computed = member["computed"] === true;
  if (computed && !isLiteral(property)) {
    return "";
  }
  return staticKey(property, computed);
}

/** 是否是字面量节点。 */
function isLiteral(node: AstNode): boolean {
  const type = typeOfNode(node);
  return type === "Literal" || type === "StringLiteral" || type === "NumericLiteral";
}

/** 取成员链的根对象名（`fs.promises.readFile` → `fs`）。 */
function rootObjectName(node: AstNode): string {
  let current = unwrap(node);
  for (;;) {
    if (typeOfNode(current) === "Identifier") {
      return nameOf(current);
    }
    if (typeOfNode(current) === "MemberExpression") {
      const object = child(current, "object");
      if (object === null) {
        return "";
      }
      current = unwrap(object);
      continue;
    }
    return "";
  }
}

/**
 * 被调名。只认 Identifier、静态成员与序列表达式最后一项；
 * `obj[readFile]()` 这类动态属性返回空串（不能按 `readFile` 归类）。
 * @param node - CallExpression / NewExpression
 * @returns 被调名，读不出时为空串
 */
export function calleeName(node: AstNode): string {
  const callee = child(node, "callee");
  if (callee === null) {
    return "";
  }
  const value = unwrap(callee);
  const type = typeOfNode(value);
  if (type === "Identifier") {
    return nameOf(value);
  }
  if (type === "MemberExpression") {
    return memberName(value);
  }
  if (type === "SequenceExpression") {
    const expressions = children(value, "expressions");
    const last = expressions.at(-1);
    return last === undefined ? "" : calleeName({ type: "CallExpression", callee: last });
  }
  return "";
}

/**
 * 成员调用的根对象名（`fs.promises.readFile` → `fs`）。
 * 直接调用返回空串。
 * @param node - CallExpression / NewExpression
 * @returns 根对象名或空串
 */
export function ownerName(node: AstNode): string {
  const callee = child(node, "callee");
  if (callee === null) {
    return "";
  }
  const value = unwrap(callee);
  if (typeOfNode(value) === "MemberExpression") {
    const object = child(value, "object");
    return object === null ? "" : rootObjectName(object);
  }
  if (typeOfNode(value) === "SequenceExpression") {
    const expressions = children(value, "expressions");
    const last = expressions.at(-1);
    return last === undefined ? "" : ownerName({ type: "CallExpression", callee: last });
  }
  return "";
}

/** 是否是日志调用：方法名精确命中，不按前缀。 */
export function isLogCall(node: AstNode): boolean {
  const callee = child(node, "callee");
  if (callee === null) {
    return false;
  }
  const value = unwrap(callee);
  if (typeOfNode(value) === "MemberExpression") {
    return LOG_METHODS.has(memberName(value));
  }
  // `assert(e)` 是测试断言入口，不是 `console.assert` 那类日志；只对成员调用放行 assert。
  return (
    typeOfNode(value) === "Identifier" &&
    nameOf(value) !== "assert" &&
    LOG_METHODS.has(nameOf(value))
  );
}

/** 读 import 说明符的绑定名：`import { readFile as rf }` 的本地名。 */
function importLocal(specifier: AstNode): string {
  return nameOf(child(specifier, "local"));
}

/** 读 import 说明符的原名：`import { readFile as rf }` 的 readFile。 */
function importImported(specifier: AstNode): string {
  const imported = child(specifier, "imported");
  return imported === null ? "default" : nameOf(imported) || "default";
}

/**
 * 收集顶层 import 绑定。
 *
 * 与旧实现的差别：保留原导出名、模块来源、default/named/namespace 与 `import type`
 * 标记；类型绑定仍记录（调用方可用 typeOnly 过滤），不会因为“类型导入”整条丢失。
 * @param ast - Program 节点
 * @returns 绑定表
 */
export function moduleBindings(ast: AstNode): ModuleBindings {
  const bindings = new BindingTable();
  if (typeOfNode(ast) !== "Program") {
    return bindings;
  }
  for (const statement of children(ast, "body")) {
    if (typeOfNode(statement) !== "ImportDeclaration") {
      continue;
    }
    const source = textOf(child(statement, "source") ?? {}, "value") ?? "";
    if (source === "") {
      continue;
    }
    const declarationTypeOnly = textOf(statement, "importKind") === "type";
    for (const raw of arrayOf(statement, "specifiers")) {
      if (!isRecord(raw)) {
        continue;
      }
      const specifier = raw;
      const local = importLocal(specifier);
      if (local === "") {
        continue;
      }
      const type = typeOfNode(specifier);
      const kind =
        type === "ImportDefaultSpecifier"
          ? "default"
          : type === "ImportNamespaceSpecifier"
            ? "namespace"
            : "named";
      const imported =
        kind === "default" ? "default" : kind === "namespace" ? "*" : importImported(specifier);
      bindings.add(local, {
        source,
        imported,
        kind,
        typeOnly: declarationTypeOnly || textOf(specifier, "importKind") === "type",
      });
    }
  }
  return bindings;
}

/**
 * 模块来源 → I/O 类别。`fs/promises` 不带 `node:` 也归 fs。
 * @param source - 模块说明符
 * @returns `"fs"` / `"db"` / null
 */
export function ioModule(source: string | null): string | null {
  if (source === null) {
    return null;
  }
  if (FS_MODULES.has(source)) {
    return "fs";
  }
  if (DB_MODULES.has(source)) {
    return "db";
  }
  return null;
}

/** 节点是否带合法 span，且落在同一份源码内。 */
function validSpan(
  code: string,
  node: AstNode,
): { readonly start: number; readonly end: number } | null {
  const { start, end } = node;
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
  return { start, end };
}

/** 取节点对应源码；span 非法时返回 null，不借用文件其他位置。 */
function sourceOf(code: string, node: AstNode): string | null {
  const span = validSpan(code, node);
  return span === null ? null : code.slice(span.start, span.end);
}

/** 节点是否包含一个对给定绑定名的读引用（简化版：用于 throw 表达式的分类）。 */
function referencesAny(node: AstNode, names: ReadonlySet<string>): boolean {
  const stack: AstNode[] = [node];
  while (stack.length > 0) {
    const current = stack.pop();
    if (current === undefined) {
      break;
    }
    if (typeOfNode(current) === "Identifier" && names.has(nameOf(current))) {
      return true;
    }
    for (const [key, value] of Object.entries(current)) {
      if (key === "parent" || key === "loc" || key === "range") {
        continue;
      }
      if (isNode(value)) {
        stack.push(value);
      } else if (Array.isArray(value)) {
        for (const item of value) {
          if (isNode(item)) {
            stack.push(item);
          }
        }
      }
    }
  }
  return false;
}

/** 取对象表达式里的 `cause` 值；计算属性只认字符串字面量。 */
function causeValue(node: AstNode): AstNode | null {
  if (typeOfNode(node) === "ObjectExpression") {
    for (const property of children(node, "properties")) {
      if (typeOfNode(property) !== "Property") {
        continue;
      }
      const key = child(property, "key");
      const computed = property["computed"] === true;
      const name = staticKey(key, computed);
      if (name === "cause") {
        return child(property, "value");
      }
    }
  }
  return null;
}

/** 在 new/call 的实参里找 `cause` 属性值。 */
function findCause(argument: AstNode): AstNode | null {
  for (const item of children(argument, "arguments")) {
    const value = causeValue(unwrap(item));
    if (value !== null) {
      return value;
    }
  }
  return null;
}

/** 是否是“整体就是 catch 参数”的表达式。 */
function isWholeBinding(node: AstNode, names: ReadonlySet<string>): boolean {
  const value = unwrap(node);
  return typeOfNode(value) === "Identifier" && names.has(nameOf(value));
}

/** 是否是“只取了参数的一个派生值”（e.message / e.code / String(e) 等）。 */
function isDerivedValue(node: AstNode, names: ReadonlySet<string>): boolean {
  const value = unwrap(node);
  const type = typeOfNode(value);
  if (type === "MemberExpression") {
    const object = child(value, "object");
    return object !== null && isWholeBinding(object, names);
  }
  if (type === "TemplateLiteral") {
    return referencesAny(value, names);
  }
  if (type === "BinaryExpression" || type === "UnaryExpression") {
    return referencesAny(value, names);
  }
  if (type === "CallExpression" || type === "NewExpression") {
    return referencesAny(value, names);
  }
  if (type === "ObjectExpression") {
    return referencesAny(value, names);
  }
  return false;
}

/**
 * 分类一个 throw 参数。
 *
 * - `original`：整个 catch 绑定被原样抛出（`throw e` / `throw e as Error` / `throw e!`）；
 * - `cause`：作为 `cause` 属性值原样保留（支持 `"cause"` 与括号）；
 * - `message`：只保留了 message/属性/字符串化结果（`e.message`、`new Error(e)`）；
 * - `unknown`：引用了捕获值，但无法证明是原对象还是派生值（`wrap(e)`、`e ?? fallback`）；
 * - `none`：没有引用捕获值。
 * @param argument - ThrowStatement.argument
 * @param names - catch 绑定名集合
 * @param written - catch 绑定是否被写入过（写入后不能再证明是原对象）
 * @returns 关系
 */
function classifyThrow(
  argument: AstNode,
  names: ReadonlySet<string>,
  written: boolean,
  whole: boolean,
): ThrowRelation {
  if (names.size === 0) {
    return "none";
  }
  const value = unwrap(argument);
  // 解构参数绑定的是派生值（如 `{ message }`），不是原错误对象；任何引用都只能算
  // 保留了信息，不能算原对象重抛或 cause。
  if (!whole) {
    return referencesAny(value, names) ? "message" : "none";
  }
  if (isWholeBinding(value, names)) {
    return written ? "unknown" : "original";
  }
  const type = typeOfNode(value);
  if (type === "NewExpression" || type === "CallExpression") {
    const cause = findCause(value);
    if (cause !== null) {
      if (isWholeBinding(cause, names)) {
        return written ? "unknown" : "cause";
      }
      if (referencesAny(cause, names)) {
        return isDerivedValue(cause, names) ? "message" : "unknown";
      }
    }
    const args = children(value, "arguments").map((arg) => unwrap(arg));
    if (args.some((arg) => isWholeBinding(arg, names))) {
      // `new Error(e)` 只把 e 字符串化；未知包装器的 e 不能证明保留了原对象。
      return calleeName(value) === "Error" ? "message" : "unknown";
    }
    if (args.some((arg) => isDerivedValue(arg, names))) {
      return "message";
    }
    return args.some((arg) => referencesAny(arg, names)) ? "unknown" : "none";
  }
  if (type === "MemberExpression") {
    const object = child(value, "object");
    return object !== null && isWholeBinding(object, names) ? "message" : "unknown";
  }
  if (type === "ObjectExpression") {
    const cause = causeValue(value);
    if (cause !== null) {
      if (isWholeBinding(cause, names)) {
        return written ? "unknown" : "cause";
      }
      if (referencesAny(cause, names)) {
        return isDerivedValue(cause, names) ? "message" : "unknown";
      }
    }
    return referencesAny(value, names) ? "unknown" : "none";
  }
  if (type === "SequenceExpression") {
    const expressions = children(value, "expressions");
    const last = expressions.at(-1);
    if (last !== undefined && isWholeBinding(last, names)) {
      return written ? "unknown" : "original";
    }
    return referencesAny(value, names) ? "unknown" : "none";
  }
  if (type === "ConditionalExpression" || type === "LogicalExpression") {
    return referencesAny(value, names) ? "unknown" : "none";
  }
  return referencesAny(value, names) ? "unknown" : "none";
}

/** 流摘要：当前语句/块是否能正常走到末尾，以及沿途逃出的 throw/return/log。 */
interface Flow {
  readonly completes: boolean;
  readonly throws: boolean;
  readonly returns: boolean;
  readonly logs: boolean;
  readonly relations: readonly ThrowRelation[];
}

/** 空流。 */
function emptyFlow(completes = true): Flow {
  return { completes, throws: false, returns: false, logs: false, relations: [] };
}

/** 合并两个分支的流。 */
function mergeFlow(left: Flow, right: Flow): Flow {
  return {
    completes: left.completes || right.completes,
    throws: left.throws || right.throws,
    returns: left.returns || right.returns,
    logs: left.logs || right.logs,
    relations: [...left.relations, ...right.relations],
  };
}

/** 把表达式扫描结果并入流。 */
interface ExprFlow {
  readonly completes: boolean;
  readonly throws: boolean;
  readonly logs: boolean;
  readonly relations: readonly ThrowRelation[];
}

/** 空表达式流。 */
function emptyExpr(): ExprFlow {
  return { completes: true, throws: false, logs: false, relations: [] };
}

/** 合并表达式流。 */
function mergeExpr(left: ExprFlow, right: ExprFlow): ExprFlow {
  return {
    completes: left.completes && right.completes,
    throws: left.throws || right.throws,
    logs: left.logs || right.logs,
    relations: [...left.relations, ...right.relations],
  };
}

/** 一个立即执行函数/同步回调的体摘要：throws/logs 向外，returns 只属于这个函数。 */
function scanFunctionBody(
  body: AstNode | null,
  relationOf: (arg: AstNode, at?: number) => ThrowRelation,
  depth: number,
): Flow {
  if (body === null || depth > MAX_DEPTH) {
    return emptyFlow();
  }
  if (typeOfNode(body) === "BlockStatement") {
    return flowStatements(children(body, "body"), relationOf, depth + 1);
  }
  const expr = scanExpression(body, relationOf, depth + 1);
  return {
    completes: expr.completes,
    throws: expr.throws,
    returns: false,
    logs: expr.logs,
    relations: expr.relations,
  };
}

/** async / generator 函数的 throw 不会同步传到调用方，不能按同步 IIFE/回调分析。 */
function isAsyncOrGenerator(node: AstNode): boolean {
  return node["async"] === true || node["generator"] === true;
}

/** 是否是同步回调名（数组方法等）。 */
function isSyncCallbackCall(node: AstNode): boolean {
  const name = calleeName(node);
  return SYNC_CALLBACKS.has(name);
}

/** 扫描表达式里的日志、立即执行函数/同步回调中的 throw，以及表达式能否正常完成。 */
function scanExpression(
  node: AstNode,
  relationOf: (arg: AstNode, at?: number) => ThrowRelation,
  depth: number,
): ExprFlow {
  if (depth > MAX_DEPTH) {
    return emptyExpr();
  }
  const type = typeOfNode(node);
  if (type === "ClassExpression") {
    const flow = scanClassStaticBlocks(node, relationOf, depth + 1);
    return {
      completes: flow.completes,
      throws: flow.throws,
      logs: flow.logs,
      relations: flow.relations,
    };
  }
  if (isFunction(node) || isClass(node)) {
    // 函数/类体默认不在当前路径执行；立即执行/同步回调由调用点单独处理。
    return emptyExpr();
  }
  if (type === "CallExpression" || type === "NewExpression") {
    const callee = child(node, "callee");
    const isIife =
      callee !== null && isFunction(unwrap(callee)) && !isAsyncOrGenerator(unwrap(callee));
    let result = isLogCall(node) ? { ...emptyExpr(), logs: true } : emptyExpr();
    if (isIife) {
      const body = scanFunctionBody(child(unwrap(callee), "body"), relationOf, depth + 1);
      result = mergeExpr(result, {
        completes: body.completes || body.returns,
        throws: body.throws,
        logs: body.logs,
        relations: body.relations,
      });
    } else if (type === "CallExpression" && isSyncCallbackCall(node)) {
      for (const arg of children(node, "arguments")) {
        const callback = unwrap(arg);
        if (!isFunction(callback) || isAsyncOrGenerator(callback)) {
          continue;
        }
        const body = scanFunctionBody(child(callback, "body"), relationOf, depth + 1);
        result = mergeExpr(result, {
          completes: true,
          throws: body.throws,
          logs: body.logs,
          relations: body.relations,
        });
      }
    }
    for (const item of children(node, "arguments")) {
      const value = unwrap(item);
      if (isFunction(value)) {
        continue;
      }
      result = mergeExpr(result, scanExpression(item, relationOf, depth + 1));
    }
    if (!isIife && callee !== null) {
      result = mergeExpr(result, scanExpression(callee, relationOf, depth + 1));
    }
    return result;
  }
  if (type === "AwaitExpression") {
    const argument = child(node, "argument");
    return argument === null ? emptyExpr() : scanExpression(argument, relationOf, depth + 1);
  }
  if (type === "ConditionalExpression") {
    const test = child(node, "test");
    const consequent = child(node, "consequent");
    const alternate = child(node, "alternate");
    const testFlow = test === null ? emptyExpr() : scanExpression(test, relationOf, depth + 1);
    const consFlow =
      consequent === null ? emptyExpr() : scanExpression(consequent, relationOf, depth + 1);
    const altFlow =
      alternate === null ? emptyExpr() : scanExpression(alternate, relationOf, depth + 1);
    return {
      // 条件表达式只要有一支走得完，整体就能完成；不能用 AND 把可完成的分支抹掉。
      completes: testFlow.completes && (consFlow.completes || altFlow.completes),
      throws: testFlow.throws || consFlow.throws || altFlow.throws,
      logs: testFlow.logs || consFlow.logs || altFlow.logs,
      relations: [...testFlow.relations, ...consFlow.relations, ...altFlow.relations],
    };
  }
  if (type === "SequenceExpression") {
    let result = emptyExpr();
    for (const item of children(node, "expressions")) {
      result = mergeExpr(result, scanExpression(item, relationOf, depth + 1));
    }
    return result;
  }
  if (type === "LogicalExpression") {
    const left = child(node, "left");
    const right = child(node, "right");
    const leftFlow = left === null ? emptyExpr() : scanExpression(left, relationOf, depth + 1);
    const rightFlow = right === null ? emptyExpr() : scanExpression(right, relationOf, depth + 1);
    return {
      // 左侧为假时右侧不执行，逻辑表达式仍能完成；左侧本身抛错才阻断。
      completes: leftFlow.completes,
      throws: leftFlow.throws || rightFlow.throws,
      logs: leftFlow.logs || rightFlow.logs,
      relations: [...leftFlow.relations, ...rightFlow.relations],
    };
  }
  if (type === "MemberExpression") {
    let result = emptyExpr();
    const object = child(node, "object");
    if (object !== null) {
      result = mergeExpr(result, scanExpression(object, relationOf, depth + 1));
    }
    if (node["computed"] === true) {
      const property = child(node, "property");
      if (property !== null) {
        result = mergeExpr(result, scanExpression(property, relationOf, depth + 1));
      }
    }
    return result;
  }
  if (type === "Property") {
    const value = child(node, "value");
    let result = value === null ? emptyExpr() : scanExpression(value, relationOf, depth + 1);
    if (node["computed"] === true) {
      const key = child(node, "key");
      if (key !== null) {
        result = mergeExpr(result, scanExpression(key, relationOf, depth + 1));
      }
    }
    return result;
  }
  if (type === "ArrayExpression" || type === "ObjectExpression") {
    let result = emptyExpr();
    const key = type === "ArrayExpression" ? "elements" : "properties";
    for (const item of children(node, key)) {
      result = mergeExpr(result, scanExpression(item, relationOf, depth + 1));
    }
    return result;
  }
  if (type === "SpreadElement") {
    const argument = child(node, "argument");
    return argument === null ? emptyExpr() : scanExpression(argument, relationOf, depth + 1);
  }
  if (type === "TemplateLiteral") {
    let result = emptyExpr();
    for (const item of children(node, "expressions")) {
      result = mergeExpr(result, scanExpression(item, relationOf, depth + 1));
    }
    return result;
  }
  if (type === "TaggedTemplateExpression") {
    const tag = child(node, "tag");
    const quasi = child(node, "quasi");
    let result = emptyExpr();
    if (tag !== null) {
      result = mergeExpr(result, scanExpression(tag, relationOf, depth + 1));
    }
    if (quasi !== null) {
      result = mergeExpr(result, scanExpression(quasi, relationOf, depth + 1));
    }
    return result;
  }
  if (type === "AssignmentExpression") {
    const right = child(node, "right");
    return right === null ? emptyExpr() : scanExpression(right, relationOf, depth + 1);
  }
  // 其余表达式按字段递归；跳过 parent/loc/range/start/end/type 这些非子节点字段。
  let result = emptyExpr();
  for (const [key, value] of Object.entries(node)) {
    if (key === "parent" || key === "loc" || key === "range" || key === "start" || key === "end") {
      continue;
    }
    if (isNode(value)) {
      result = mergeExpr(result, scanExpression(value, relationOf, depth + 1));
    } else if (Array.isArray(value)) {
      for (const item of value) {
        if (isNode(item)) {
          result = mergeExpr(result, scanExpression(item, relationOf, depth + 1));
        }
      }
    }
  }
  return result;
}

/** 扫描类静态块（类求值时执行）；方法体不执行。 */
function scanClassStaticBlocks(
  node: AstNode,
  relationOf: (arg: AstNode, at?: number) => ThrowRelation,
  depth: number,
): Flow {
  const body = child(node, "body");
  if (body === null) {
    return emptyFlow();
  }
  let result = emptyFlow();
  for (const element of children(body, "body")) {
    if (typeOfNode(element) !== "StaticBlock") {
      continue;
    }
    const block = flowStatements(children(element, "body"), relationOf, depth + 1);
    result = {
      completes: result.completes && block.completes,
      throws: result.throws || block.throws,
      returns: result.returns || false,
      logs: result.logs || block.logs,
      relations: [...result.relations, ...block.relations],
    };
  }
  return result;
}

/** 分析 try 语句：内层 try 自己接住的 throw 不再向外交付，finally 覆盖出口。 */
function flowTry(
  node: AstNode,
  relationOf: (arg: AstNode, at?: number) => ThrowRelation,
  depth: number,
): Flow {
  const block = child(node, "block");
  const tryFlow =
    block === null ? emptyFlow() : flowStatements(children(block, "body"), relationOf, depth + 1);
  const handler = child(node, "handler");
  const finalizer = child(node, "finalizer");
  const handlerBody = handler === null ? null : child(handler, "body");
  const handlerFlow =
    handlerBody === null
      ? null
      : flowStatements(children(handlerBody, "body"), relationOf, depth + 1);
  const finalFlow =
    finalizer === null ? null : flowStatements(children(finalizer, "body"), relationOf, depth + 1);

  const priorCompletes =
    handlerFlow === null ? tryFlow.completes : tryFlow.completes || handlerFlow.completes;
  const priorThrows = handlerFlow === null ? tryFlow.throws : handlerFlow.throws;
  const priorReturns =
    handlerFlow === null ? tryFlow.returns : tryFlow.returns || handlerFlow.returns;
  const priorRelations = handlerFlow === null ? tryFlow.relations : handlerFlow.relations;
  const priorLogs = handlerFlow === null ? tryFlow.logs : tryFlow.logs || handlerFlow.logs;

  if (finalFlow === null) {
    return {
      completes: priorCompletes,
      throws: priorThrows,
      returns: priorReturns,
      logs: priorLogs,
      relations: priorRelations,
    };
  }
  return {
    completes: priorCompletes && finalFlow.completes,
    throws: finalFlow.throws || (finalFlow.completes && priorThrows),
    returns: finalFlow.returns || (finalFlow.completes && priorReturns),
    logs: priorLogs || finalFlow.logs,
    relations: finalFlow.throws ? finalFlow.relations : finalFlow.completes ? priorRelations : [],
  };
}

/** 分析一条语句。 */
function flowStatement(
  node: AstNode,
  relationOf: (arg: AstNode, at?: number) => ThrowRelation,
  depth: number,
): Flow {
  if (depth > MAX_DEPTH) {
    return emptyFlow();
  }
  const type = typeOfNode(node);
  if (type === "ThrowStatement") {
    const argument = child(node, "argument");
    return {
      completes: false,
      throws: true,
      returns: false,
      logs: false,
      relations: [
        argument === null
          ? "none"
          : relationOf(argument, typeof node["start"] === "number" ? node["start"] : undefined),
      ],
    };
  }
  if (type === "ReturnStatement") {
    return { completes: false, throws: false, returns: true, logs: false, relations: [] };
  }
  if (type === "BlockStatement") {
    return flowStatements(children(node, "body"), relationOf, depth + 1);
  }
  if (type === "IfStatement") {
    const test = child(node, "test");
    const testFlow = test === null ? emptyExpr() : scanExpression(test, relationOf, depth + 1);
    const consequent = child(node, "consequent");
    const alternate = child(node, "alternate");
    const consFlow =
      consequent === null ? emptyFlow() : flowStatement(consequent, relationOf, depth + 1);
    const altFlow =
      alternate === null ? emptyFlow() : flowStatement(alternate, relationOf, depth + 1);
    const branch = mergeFlow(consFlow, altFlow);
    return {
      completes: testFlow.completes && branch.completes,
      throws: testFlow.throws || branch.throws,
      returns: branch.returns,
      logs: testFlow.logs || branch.logs,
      relations: [...testFlow.relations, ...branch.relations],
    };
  }
  if (type === "TryStatement") {
    return flowTry(node, relationOf, depth + 1);
  }
  if (type === "ExpressionStatement") {
    const expression = child(node, "expression");
    const expr =
      expression === null ? emptyExpr() : scanExpression(expression, relationOf, depth + 1);
    return {
      completes: expr.completes,
      throws: expr.throws,
      returns: false,
      logs: expr.logs,
      relations: expr.relations,
    };
  }
  if (type === "VariableDeclaration") {
    let result = emptyFlow();
    for (const declaration of children(node, "declarations")) {
      const init = child(declaration, "init");
      if (init === null) {
        continue;
      }
      const expr = scanExpression(init, relationOf, depth + 1);
      result = {
        completes: result.completes && expr.completes,
        throws: result.throws || expr.throws,
        returns: false,
        logs: result.logs || expr.logs,
        relations: [...result.relations, ...expr.relations],
      };
      if (!expr.completes) {
        break;
      }
    }
    return result;
  }
  if (type === "FunctionDeclaration") {
    return emptyFlow();
  }
  if (type === "ClassDeclaration" || type === "ClassExpression") {
    return scanClassStaticBlocks(node, relationOf, depth + 1);
  }
  if (type === "ForStatement" || type === "WhileStatement") {
    let result = emptyFlow();
    const init = type === "ForStatement" ? child(node, "init") : null;
    if (init !== null) {
      const flow =
        typeOfNode(init) === "VariableDeclaration"
          ? flowStatement(init, relationOf, depth + 1)
          : (() => {
              const expr = scanExpression(init, relationOf, depth + 1);
              return {
                completes: expr.completes,
                throws: expr.throws,
                returns: false,
                logs: expr.logs,
                relations: expr.relations,
              } satisfies Flow;
            })();
      result = {
        completes: result.completes && flow.completes,
        throws: result.throws || flow.throws,
        returns: false,
        logs: result.logs || flow.logs,
        relations: [...result.relations, ...flow.relations],
      };
    }
    const test = child(node, "test");
    let testCompletes = true;
    if (test !== null) {
      const expr = scanExpression(test, relationOf, depth + 1);
      testCompletes = expr.completes;
      result = {
        completes: result.completes,
        throws: result.throws || expr.throws,
        returns: false,
        logs: result.logs || expr.logs,
        relations: [...result.relations, ...expr.relations],
      };
    }
    const body = child(node, "body");
    if (body !== null) {
      const flow = flowStatement(body, relationOf, depth + 1);
      result = {
        // 先决条件（init/test）抛错时循环根本不会正常完成；普通循环可能一次都不跑；
        // 恒真循环至少跑一次，body 抛错时不会正常完成。
        completes:
          result.completes &&
          testCompletes &&
          (flow.completes || containsBreak(body) || !alwaysTrueLoop(test)),
        throws: result.throws || flow.throws,
        returns: result.returns || flow.returns,
        logs: result.logs || flow.logs,
        relations: [...result.relations, ...flow.relations],
      };
    }
    const update = child(node, "update");
    if (update !== null) {
      const expr = scanExpression(update, relationOf, depth + 1);
      result = {
        completes: result.completes && expr.completes,
        throws: result.throws || expr.throws,
        returns: false,
        logs: result.logs || expr.logs,
        relations: [...result.relations, ...expr.relations],
      };
    }
    return result;
  }
  if (type === "DoWhileStatement") {
    const body = child(node, "body");
    const bodyFlow = body === null ? emptyFlow() : flowStatement(body, relationOf, depth + 1);
    const test = child(node, "test");
    const testFlow = test === null ? emptyExpr() : scanExpression(test, relationOf, depth + 1);
    return {
      completes: bodyFlow.completes || containsBreak(body),
      throws: bodyFlow.throws || testFlow.throws,
      returns: bodyFlow.returns,
      logs: bodyFlow.logs || testFlow.logs,
      relations: [...bodyFlow.relations, ...testFlow.relations],
    };
  }
  if (type === "SwitchStatement") {
    // 分支合并按保守面处理：只要存在无匹配/可完成路径，就记 completes；throw/return 仍收集。
    const discriminant = child(node, "discriminant");
    let result = emptyFlow();
    if (discriminant !== null) {
      const expr = scanExpression(discriminant, relationOf, depth + 1);
      result = {
        completes: expr.completes,
        throws: expr.throws,
        returns: false,
        logs: expr.logs,
        relations: expr.relations,
      };
    }
    let hasDefault = false;
    let anyCompletes = false;
    for (const switchCase of children(node, "cases")) {
      if (child(switchCase, "test") === null) {
        hasDefault = true;
      }
      const caseFlow = flowStatements(children(switchCase, "consequent"), relationOf, depth + 1);
      anyCompletes ||= caseFlow.completes || containsBreak(switchCase);
      result = mergeFlow(result, { ...caseFlow, completes: false });
    }
    return {
      // 无 default 时总有一条“不匹配”路径；有 default 时必须至少一条分支能走完。
      completes: result.completes && (!hasDefault || anyCompletes),
      throws: result.throws,
      returns: result.returns,
      logs: result.logs,
      relations: result.relations,
    };
  }
  if (type === "LabeledStatement" || type === "WithStatement") {
    const body = child(node, "body");
    return body === null ? emptyFlow() : flowStatement(body, relationOf, depth + 1);
  }
  if (type === "BreakStatement" || type === "ContinueStatement") {
    return { completes: false, throws: false, returns: false, logs: false, relations: [] };
  }
  if (type === "DebuggerStatement" || type === "EmptyStatement") {
    return emptyFlow();
  }
  // 其余语句：扫描子表达式，但不把函数体当执行面。
  let result = emptyFlow();
  for (const [key, value] of Object.entries(node)) {
    if (key === "parent" || key === "loc" || key === "range" || key === "start" || key === "end") {
      continue;
    }
    if (isNode(value)) {
      if (isFunction(value) || isClass(value)) {
        continue;
      }
      const flow =
        typeOfNode(value).endsWith("Statement") || typeOfNode(value) === "VariableDeclaration"
          ? flowStatement(value, relationOf, depth + 1)
          : (() => {
              const expr = scanExpression(value, relationOf, depth + 1);
              return {
                completes: expr.completes,
                throws: expr.throws,
                returns: false,
                logs: expr.logs,
                relations: expr.relations,
              } satisfies Flow;
            })();
      result = {
        completes: result.completes && flow.completes,
        throws: result.throws || flow.throws,
        returns: result.returns || flow.returns,
        logs: result.logs || flow.logs,
        relations: [...result.relations, ...flow.relations],
      };
    } else if (Array.isArray(value)) {
      for (const item of value) {
        if (!isNode(item) || isFunction(item) || isClass(item)) {
          continue;
        }
        const flow = flowStatement(item, relationOf, depth + 1);
        result = {
          completes: result.completes && flow.completes,
          throws: result.throws || flow.throws,
          returns: result.returns || flow.returns,
          logs: result.logs || flow.logs,
          relations: [...result.relations, ...flow.relations],
        };
      }
    }
  }
  return result;
}

/** 顺序执行多条语句：一旦某条不能正常完成，后面的语句不可达。 */
function flowStatements(
  statements: readonly AstNode[],
  relationOf: (arg: AstNode, at?: number) => ThrowRelation,
  depth: number,
): Flow {
  let result = emptyFlow();
  for (const statement of statements) {
    if (!result.completes) {
      break;
    }
    const flow = flowStatement(statement, relationOf, depth + 1);
    result = {
      completes: flow.completes,
      throws: result.throws || flow.throws,
      returns: result.returns || flow.returns,
      logs: result.logs || flow.logs,
      relations: [...result.relations, ...flow.relations],
    };
  }
  return result;
}

// —— 作用域与引用 ——

/** 一个词法作用域。 */
interface Scope {
  readonly parent: Scope | null;
  readonly names: ReadonlySet<string>;
  readonly isCatch: boolean;
}

/** 收集绑定模式里的名字。 */
function bindingNames(pattern: AstNode | null, names: Set<string>): void {
  if (pattern === null) {
    return;
  }
  const type = typeOfNode(pattern);
  if (type === "Identifier") {
    names.add(nameOf(pattern));
  } else if (type === "ObjectPattern") {
    for (const property of children(pattern, "properties")) {
      if (typeOfNode(property) === "RestElement") {
        bindingNames(child(property, "argument"), names);
      } else {
        bindingNames(child(property, "value"), names);
      }
    }
  } else if (type === "ArrayPattern") {
    for (const element of children(pattern, "elements")) {
      bindingNames(element, names);
    }
  } else if (type === "AssignmentPattern") {
    bindingNames(child(pattern, "left"), names);
  } else if (type === "RestElement") {
    bindingNames(child(pattern, "argument"), names);
  }
}

/** 一个块/函数/类声明里直接声明的名字。 */
function declaredNames(node: AstNode): Set<string> {
  const names = new Set<string>();
  const type = typeOfNode(node);
  if (isFunction(node)) {
    for (const param of children(node, "params")) {
      bindingNames(param, names);
    }
    const id = child(node, "id");
    if (id !== null) {
      bindingNames(id, names);
    }
    return names;
  }
  if (type === "CatchClause") {
    bindingNames(child(node, "param"), names);
    return names;
  }
  if (type === "ClassDeclaration" || type === "ClassExpression") {
    const id = child(node, "id");
    if (id !== null) {
      bindingNames(id, names);
    }
    return names;
  }
  if (type === "VariableDeclaration") {
    for (const declaration of children(node, "declarations")) {
      bindingNames(child(declaration, "id"), names);
    }
    return names;
  }
  if (type === "Program" || type === "BlockStatement") {
    const body = children(node, "body");
    for (const statement of body) {
      const statementType = typeOfNode(statement);
      if (statementType === "VariableDeclaration") {
        for (const declaration of children(statement, "declarations")) {
          bindingNames(child(declaration, "id"), names);
        }
      } else if (statementType === "FunctionDeclaration" || statementType === "ClassDeclaration") {
        const id = child(statement, "id");
        if (id !== null) {
          bindingNames(id, names);
        }
      }
    }
  }
  return names;
}

/** 解析名字：最近一层声明；返回 null 表示没有局部绑定。 */
function resolve(scope: Scope, name: string): Scope | null {
  let current: Scope | null = scope;
  while (current !== null) {
    if (current.names.has(name)) {
      return current;
    }
    current = current.parent;
  }
  return null;
}

/** 引用收集结果。 */
interface Usage {
  used: boolean;
  written: boolean;
  readonly writePositions: number[];
}

/** 标识符是否处在“名字位置”而不是读引用。 */
function isNonReference(parent: AstNode | null, key: string): boolean {
  if (parent === null) {
    return false;
  }
  const parentType = typeOfNode(parent);
  if (parentType === "MemberExpression" && key === "property" && parent["computed"] !== true) {
    return true;
  }
  if (parentType === "Property" && key === "key" && parent["computed"] !== true) {
    return true;
  }
  if (
    (parentType === "MethodDefinition" || parentType === "PropertyDefinition") &&
    key === "key" &&
    parent["computed"] !== true
  ) {
    return true;
  }
  if (
    (parentType === "LabeledStatement" ||
      parentType === "BreakStatement" ||
      parentType === "ContinueStatement") &&
    key === "label"
  ) {
    return true;
  }
  if (
    (parentType === "VariableDeclarator" && key === "id") ||
    (isFunction(parent) && (key === "id" || key === "params")) ||
    (parentType === "CatchClause" && key === "param") ||
    (parentType === "ImportSpecifier" && (key === "local" || key === "imported")) ||
    (parentType === "ImportDefaultSpecifier" && key === "local") ||
    (parentType === "ImportNamespaceSpecifier" && key === "local") ||
    (parentType === "RestElement" && key === "argument") ||
    (parentType === "AssignmentPattern" && key === "left") ||
    parentType === "ArrayPattern" ||
    parentType === "ObjectPattern"
  ) {
    return true;
  }
  return false;
}

/** 把赋值目标里的 catch 绑定名标成写入。 */
function markWriteTarget(
  target: AstNode | null,
  scope: Scope,
  catchScope: Scope,
  names: ReadonlySet<string>,
  usage: Usage,
): void {
  if (target === null) {
    return;
  }
  const value = unwrap(target);
  const type = typeOfNode(value);
  if (type === "Identifier") {
    const name = nameOf(value);
    if (names.has(name) && resolve(scope, name) === catchScope) {
      usage.written = true;
      if (typeof value["start"] === "number") {
        usage.writePositions.push(value["start"]);
      }
    }
    return;
  }
  if (type === "ArrayPattern" || type === "ObjectPattern") {
    if (type === "ArrayPattern") {
      for (const element of children(value, "elements")) {
        markWriteTarget(element, scope, catchScope, names, usage);
      }
      return;
    }
    for (const property of children(value, "properties")) {
      if (typeOfNode(property) === "RestElement") {
        markWriteTarget(child(property, "argument"), scope, catchScope, names, usage);
      } else {
        markWriteTarget(child(property, "value"), scope, catchScope, names, usage);
      }
    }
    return;
  }
  if (type === "AssignmentPattern") {
    markWriteTarget(child(value, "left"), scope, catchScope, names, usage);
  }
}

/** 遍历 catch 体，区分真正的参数读引用与属性名/声明/写入。 */
function collectUsage(body: AstNode, param: AstNode | null): Usage {
  const names = new Set<string>();
  bindingNames(param, names);
  if (names.size === 0) {
    return { used: false, written: false, writePositions: [] };
  }
  const rootScope: Scope = { parent: null, names: new Set<string>(), isCatch: false };
  const catchScope: Scope = { parent: rootScope, names, isCatch: true };
  const usage: Usage = { used: false, written: false, writePositions: [] };
  const stack: {
    readonly node: AstNode;
    readonly parent: AstNode | null;
    readonly key: string;
    readonly scope: Scope;
    readonly functionDepth: number;
  }[] = [{ node: body, parent: null, key: "", scope: catchScope, functionDepth: 0 }];
  while (stack.length > 0) {
    const frame = stack.pop();
    if (frame === undefined) {
      break;
    }
    let { scope } = frame;
    const type = typeOfNode(frame.node);
    if (
      type === "Program" ||
      type === "BlockStatement" ||
      type === "CatchClause" ||
      isFunction(frame.node) ||
      isClass(frame.node)
    ) {
      const declared = declaredNames(frame.node);
      scope = { parent: scope, names: declared, isCatch: false };
    }
    if (type === "ForStatement") {
      const init = child(frame.node, "init");
      if (init !== null && typeOfNode(init) === "VariableDeclaration") {
        scope = { parent: scope, names: declaredNames(init), isCatch: false };
      }
    }
    if (type === "ForInStatement" || type === "ForOfStatement") {
      const left = child(frame.node, "left");
      if (left !== null && typeOfNode(left) === "VariableDeclaration") {
        scope = { parent: scope, names: declaredNames(left), isCatch: false };
      }
    }
    if (type === "Identifier") {
      const name = nameOf(frame.node);
      if (names.has(name) && !isNonReference(frame.parent, frame.key)) {
        const resolved = resolve(scope, name);
        if (resolved === catchScope) {
          usage.used = true;
        }
      }
    }
    if (frame.functionDepth === 0 && type === "AssignmentExpression") {
      const left = child(frame.node, "left");
      markWriteTarget(left, scope, catchScope, names, usage);
    }
    if (frame.functionDepth === 0 && type === "UpdateExpression") {
      const argument = child(frame.node, "argument");
      markWriteTarget(argument, scope, catchScope, names, usage);
    }
    if (frame.functionDepth === 0 && (type === "ForInStatement" || type === "ForOfStatement")) {
      const left = child(frame.node, "left");
      if (left !== null && typeOfNode(left) !== "VariableDeclaration") {
        markWriteTarget(left, frame.scope, catchScope, names, usage);
      }
    }
    for (const [key, value] of Object.entries(frame.node)) {
      if (
        key === "parent" ||
        key === "loc" ||
        key === "range" ||
        key === "start" ||
        key === "end"
      ) {
        continue;
      }
      if (isNode(value)) {
        stack.push({
          node: value,
          parent: frame.node,
          key,
          scope,
          functionDepth: isFunction(value) ? frame.functionDepth + 1 : frame.functionDepth,
        });
      } else if (Array.isArray(value)) {
        for (const item of value) {
          if (isNode(item)) {
            stack.push({
              node: item,
              parent: frame.node,
              key,
              scope,
              functionDepth: isFunction(item) ? frame.functionDepth + 1 : frame.functionDepth,
            });
          }
        }
      }
    }
  }
  return usage;
}

/** 纯转换调用：单独出现时只是把捕获值转成字符串/数字，不算“报出去”。 */
const PURE_CONVERTERS = new Set(["String", "Number", "Boolean", "parseInt", "parseFloat"]);

/** 只构造一个错误对象、不抛出也不上报，不能算已处置。 */
const ERROR_CONSTRUCTORS = new Set([
  "Error",
  "TypeError",
  "RangeError",
  "SyntaxError",
  "EvalError",
  "ReferenceError",
  "URIError",
  "AggregateError",
]);

/** catch 体里是否有把捕获值交给非日志/非纯转换调用的位置。 */
function containsHandlingCall(node: AstNode | null, names: ReadonlySet<string>): boolean {
  if (node === null || isFunction(node) || isClass(node) || typeOfNode(node) === "ThrowStatement") {
    return false;
  }
  const type = typeOfNode(node);
  // 条件分支里的调用不是“一定上报”：`if (debug) report(e)` 不能把吞掉异常洗成已处置。
  if (type === "LogicalExpression" || type === "ConditionalExpression") {
    return false;
  }
  if (type === "CallExpression" || type === "NewExpression") {
    const callee = calleeName(node);
    if (
      callee !== "" &&
      !isLogCall(node) &&
      !PURE_CONVERTERS.has(callee) &&
      !(type === "NewExpression" && ERROR_CONSTRUCTORS.has(callee)) &&
      !(ownerName(node) === "JSON" && callee === "stringify") &&
      children(node, "arguments").some((argument) => referencesAny(argument, names))
    ) {
      return true;
    }
  }
  for (const [key, value] of Object.entries(node)) {
    if (key === "parent" || key === "loc" || key === "range") {
      continue;
    }
    if (isNode(value) && containsHandlingCall(value, names)) {
      return true;
    }
    if (
      Array.isArray(value) &&
      value.some((item) => isNode(item) && containsHandlingCall(item, names))
    ) {
      return true;
    }
  }
  return false;
}

/** 只在 catch 顶层（含无条件块/ try 的 block/finally）执行的处置调用。 */
function hasUnconditionalHandling(body: AstNode, names: ReadonlySet<string>): boolean {
  const handlesExpression = (expression: AstNode | null): boolean =>
    expression !== null &&
    (containsHandlingCall(unwrap(expression), names) ||
      containsFailingAssertion(unwrap(expression)));
  const scan = (node: AstNode | null): boolean => {
    if (node === null || isFunction(node) || isClass(node)) {
      return false;
    }
    const type = typeOfNode(node);
    if (type === "BlockStatement") {
      return children(node, "body").some((statement) => scan(statement));
    }
    if (type === "ExpressionStatement") {
      const expression = child(node, "expression");
      return expression !== null && handlesExpression(expression);
    }
    if (type === "VariableDeclaration") {
      return children(node, "declarations").some((declaration) => {
        const init = child(declaration, "init");
        return init !== null && handlesExpression(init);
      });
    }
    if (type === "TryStatement") {
      const block = child(node, "block");
      const finalizer = child(node, "finalizer");
      return scan(block) || scan(finalizer);
    }
    // if / 循环 / switch 都可能完全不执行；handler 也只在抛错时执行。
    return false;
  };
  return scan(body);
}

/** `assert.fail(...)` 是测试里的终止断言，错误已被显式暴露。 */
function containsFailingAssertion(node: AstNode | null): boolean {
  if (node === null || isFunction(node) || isClass(node)) {
    return false;
  }
  const nodeType = typeOfNode(node);
  if (nodeType === "LogicalExpression" || nodeType === "ConditionalExpression") {
    return false;
  }
  if (
    nodeType === "CallExpression" &&
    calleeName(node) === "fail" &&
    ownerName(node) === "assert"
  ) {
    return true;
  }
  for (const [key, value] of Object.entries(node)) {
    if (key === "parent" || key === "loc" || key === "range") {
      continue;
    }
    if (isNode(value) && containsFailingAssertion(value)) {
      return true;
    }
    if (
      Array.isArray(value) &&
      value.some((item) => isNode(item) && containsFailingAssertion(item))
    ) {
      return true;
    }
  }
  return false;
}

/** 语句/分支里是否直接 break（不进入嵌套函数；嵌套循环里的 break 也保守算）。 */
function containsBreak(node: AstNode | null): boolean {
  if (node === null || isFunction(node) || isClass(node)) {
    return false;
  }
  if (typeOfNode(node) === "BreakStatement") {
    return true;
  }
  for (const [key, value] of Object.entries(node)) {
    if (key === "parent" || key === "loc" || key === "range") {
      continue;
    }
    if (isNode(value) && containsBreak(value)) {
      return true;
    }
    if (Array.isArray(value) && value.some((item) => isNode(item) && containsBreak(item))) {
      return true;
    }
  }
  return false;
}

/** 循环测试是否恒真（`while (true)` / `for (;;)`）。 */
function alwaysTrueLoop(test: AstNode | null): boolean {
  if (test === null) {
    return true;
  }
  const value = unwrap(test);
  return typeOfNode(value) === "Literal" && value["value"] === true;
}

/** 语句/分支里是否有 return 或 throw（不进入嵌套函数）。 */
function statementHasExit(node: AstNode | null): boolean {
  if (node === null || isFunction(node) || isClass(node)) {
    return false;
  }
  const type = typeOfNode(node);
  if (type === "ReturnStatement" || type === "ThrowStatement") {
    return true;
  }
  if (type === "BlockStatement") {
    return children(node, "body").some((statement) => statementHasExit(statement));
  }
  if (type === "IfStatement") {
    return (
      statementHasExit(child(node, "consequent")) || statementHasExit(child(node, "alternate"))
    );
  }
  return false;
}

/** 条件是否是“取反”的：`!isMissing(e)` / `e.code !== "ENOENT"`。 */
function isNegatedTest(test: AstNode): boolean {
  const value = unwrap(test);
  const type = typeOfNode(value);
  if (type === "UnaryExpression") {
    return value["operator"] === "!";
  }
  if (type === "BinaryExpression") {
    return value["operator"] === "!==" || value["operator"] === "!=";
  }
  if (type === "LogicalExpression") {
    const left = child(value, "left");
    const right = child(value, "right");
    return (left !== null && isNegatedTest(left)) || (right !== null && isNegatedTest(right));
  }
  return false;
}

/** catch 里是否按捕获值分类：取反条件读参数，且某支 return/throw（落到条件外的正是预期分支）。 */
function hasParameterGuard(statements: readonly AstNode[], names: ReadonlySet<string>): boolean {
  if (names.size === 0) {
    return false;
  }
  for (const statement of statements) {
    if (typeOfNode(statement) !== "IfStatement") {
      continue;
    }
    const test = child(statement, "test");
    if (
      test !== null &&
      isNegatedTest(test) &&
      referencesAny(test, names) &&
      (statementHasExit(child(statement, "consequent")) ||
        statementHasExit(child(statement, "alternate")))
    ) {
      return true;
    }
  }
  return false;
}

/** 目标节点最近的具名函数（用于识别“重试自身”的恢复路径）。 */
export function enclosingFunctionName(ast: AstNode, target: AstNode): string | null {
  // oxlint-disable-next-line eslint/no-use-before-define -- 回溯工具在 I/O 段之后，先调用保持本段顺序
  const path = pathToNode(ast, target);
  if (path === null) {
    return null;
  }
  for (let index = path.length - 1; index >= 0; index -= 1) {
    const node = path[index];
    if (node !== undefined) {
      const type = typeOfNode(node);
      if (
        type === "FunctionDeclaration" ||
        type === "FunctionExpression" ||
        type === "ArrowFunctionExpression"
      ) {
        const id = child(node, "id");
        return id !== null && typeOfNode(id) === "Identifier" ? nameOf(id) : null;
      }
    }
  }
  return null;
}

/** 条件出口之后还有状态推进（循环里继续上溯、清理后继续）。 */
/** 变量声明是否在条件出口后推进了捕获值的派生状态。 */
function declarationRecovers(
  statement: AstNode,
  sawExit: boolean,
  derived: Set<string>,
  broad: boolean,
): boolean {
  for (const declaration of children(statement, "declarations")) {
    const id = child(declaration, "id");
    const init = child(declaration, "init");
    if (init === null || id === null) {
      continue;
    }
    if (sawExit && (broad || referencesAny(init, derived))) {
      return true;
    }
    if (referencesAny(init, derived)) {
      bindingNames(id, derived);
    }
  }
  return false;
}

/** 表达式是否在条件出口后推进了状态，或递归重试自身。 */
function expressionRecovers(
  value: AstNode,
  sawExit: boolean,
  derived: Set<string>,
  enclosingName: string | null,
  broad: boolean,
): boolean {
  const type = typeOfNode(value);
  if (type === "AssignmentExpression") {
    const left = child(value, "left");
    const right = child(value, "right");
    if (sawExit && (broad || (right !== null && referencesAny(right, derived)))) {
      return true;
    }
    if (
      left !== null &&
      right !== null &&
      referencesAny(right, derived) &&
      typeOfNode(unwrap(left)) === "Identifier"
    ) {
      derived.add(nameOf(unwrap(left)));
    }
    return false;
  }
  if (!sawExit) {
    return false;
  }
  if (type === "UpdateExpression") {
    return broad;
  }
  if (enclosingName === null) {
    return false;
  }
  let target = value;
  if (type === "AwaitExpression") {
    const argument = child(target, "argument");
    target = argument === null ? target : unwrap(argument);
  }
  return typeOfNode(target) === "CallExpression" && calleeName(target) === enclosingName;
}

/** catch 是否在循环体里（循环里的状态推进是恢复；循环外的裸赋值不是）。 */
function insideLoop(ast: AstNode, target: AstNode): boolean {
  const path = pathToNode(ast, target);
  if (path === null) {
    return false;
  }
  return path.some((node) => {
    const type = typeOfNode(node);
    return (
      type === "ForStatement" ||
      type === "ForInStatement" ||
      type === "ForOfStatement" ||
      type === "WhileStatement" ||
      type === "DoWhileStatement"
    );
  });
}

/** 条件出口之后还有状态推进（循环里继续上溯、清理后继续、递归重试）。 */
function recoversAfterConditionalExit(
  statements: readonly AstNode[],
  names: ReadonlySet<string>,
  enclosingName: string | null,
  broad: boolean,
): boolean {
  const derived = new Set<string>(names);
  let sawExit = false;
  for (const statement of statements) {
    const type = typeOfNode(statement);
    if (type === "IfStatement" && statementHasExit(statement)) {
      sawExit = true;
    } else if (type === "VariableDeclaration") {
      if (declarationRecovers(statement, sawExit, derived, broad)) {
        return true;
      }
    } else if (type === "ExpressionStatement") {
      const expression = child(statement, "expression");
      if (
        expression !== null &&
        expressionRecovers(unwrap(expression), sawExit, derived, enclosingName, broad)
      ) {
        return true;
      }
    }
  }
  return false;
}

/** 节点里是否有 return（不进入嵌套函数）。 */
function containsReturn(node: AstNode | null): boolean {
  if (node === null || isFunction(node) || isClass(node)) {
    return false;
  }
  if (typeOfNode(node) === "ReturnStatement") {
    return true;
  }
  for (const [key, value] of Object.entries(node)) {
    if (key === "parent" || key === "loc" || key === "range") {
      continue;
    }
    if (isNode(value) && containsReturn(value)) {
      return true;
    }
    if (Array.isArray(value) && value.some((item) => isNode(item) && containsReturn(item))) {
      return true;
    }
  }
  return false;
}

/** catch 体里是否有 try/finally 的 return 覆盖异常出口。 */
function hasFinallyReturn(clause: AstNode): boolean {
  const body = child(clause, "body");
  if (body === null) {
    return false;
  }
  const stack: AstNode[] = [body];
  while (stack.length > 0) {
    const current = stack.pop();
    if (current === undefined) {
      break;
    }
    if (typeOfNode(current) === "TryStatement") {
      const finalizer = child(current, "finalizer");
      if (finalizer !== null && containsReturn(finalizer)) {
        return true;
      }
    }
    for (const [key, value] of Object.entries(current)) {
      if (key === "parent" || key === "loc" || key === "range") {
        continue;
      }
      if (isNode(value) && !isFunction(value) && !isClass(value)) {
        stack.push(value);
      } else if (Array.isArray(value)) {
        for (const item of value) {
          if (isNode(item) && !isFunction(item) && !isClass(item)) {
            stack.push(item);
          }
        }
      }
    }
  }
  return false;
}

/** 从 catch 体里收集 throw 关系。 */
function relationCollector(
  names: ReadonlySet<string>,
  written: boolean,
  whole: boolean,
  writePositions: readonly number[],
): (arg: AstNode, at?: number) => ThrowRelation {
  return (arg, at) => {
    const writtenAt = at === undefined ? written : writePositions.some((position) => position < at);
    return classifyThrow(arg, names, writtenAt, whole);
  };
}

/** 外层 try/catch 自己的 finally 里有 return：它同样会覆盖 catch 的 throw/return。 */
function enclosingFinallyReturn(ast: AstNode, clause: AstNode): boolean {
  const path = pathToNode(ast, clause);
  if (path === null) {
    return false;
  }
  for (let index = path.length - 1; index >= 0; index -= 1) {
    const node = path[index];
    if (node === undefined || typeOfNode(node) !== "TryStatement") {
      continue;
    }
    if (child(node, "handler") === clause) {
      const finalizer = child(node, "finalizer");
      return finalizer !== null && containsReturn(finalizer);
    }
  }
  return false;
}

/** 判断 catch 体内是否出现 ENOENT / NOT_FOUND / 404 的 AST 节点（注释不算）。 */
function mentionsNotFound(clause: AstNode): boolean {
  const body = child(clause, "body");
  if (body === null) {
    return false;
  }
  const stack: AstNode[] = [body];
  while (stack.length > 0) {
    const current = stack.pop();
    if (current === undefined) {
      break;
    }
    const type = typeOfNode(current);
    if (type === "Identifier") {
      const name = nameOf(current);
      const normalized = name.toLowerCase();
      if (
        name === "ENOENT" ||
        name === "NOT_FOUND" ||
        normalized === "notfound" ||
        NOT_FOUND_NAME.test(normalized)
      ) {
        return true;
      }
    }
    if (isLiteral(current)) {
      const { value } = current;
      if (value === "ENOENT" || value === "NOT_FOUND") {
        return true;
      }
    }
    for (const [key, value] of Object.entries(current)) {
      if (key === "parent" || key === "loc" || key === "range") {
        continue;
      }
      if (isNode(value)) {
        stack.push(value);
      } else if (Array.isArray(value)) {
        for (const item of value) {
          if (isNode(item)) {
            stack.push(item);
          }
        }
      }
    }
  }
  return false;
}

/**
 * 分析一个 catch 子句。
 * @param code - 与 AST 同一份源码
 * @param clause - CatchClause 节点
 * @returns catch 事实
 */
export function analyzeCatch(
  code: string,
  clause: AstNode,
  ast: AstNode | null = null,
): CatchFacts {
  const body = child(clause, "body");
  const param = child(clause, "param");
  const statements = body === null ? [] : children(body, "body");
  const names = new Set<string>();
  bindingNames(param, names);
  const usage =
    body === null ? { used: false, written: false, writePositions: [] } : collectUsage(body, param);
  const whole = param !== null && typeOfNode(unwrap(param)) === "Identifier";
  const relationOf = relationCollector(names, usage.written, whole, usage.writePositions);
  const flow = body === null ? emptyFlow() : flowStatements(children(body, "body"), relationOf, 0);
  const throwsOriginal =
    flow.throws &&
    flow.relations.length > 0 &&
    flow.relations.every((relation) => relation === "original");
  const reraises =
    flow.throws &&
    flow.relations.length > 0 &&
    flow.relations.every((relation) => relation === "original" || relation === "cause");
  // “catch 是否保留过原始错误”是存在量词：`if (isMissing) throw new FsError(...); throw error;`
  // 在非缺失路径仍原样重抛，不能因为另一条分支转换了缺失错误就判成整段丢弃。
  const keeps =
    flow.throws &&
    flow.relations.some((relation) => relation === "original" || relation === "cause");
  return {
    empty: statements.length === 0,
    statements: statements.length,
    parameter: whole ? nameOf(unwrap(param)) : null,
    parameterUsed: usage.used,
    parameterWritten: usage.written,
    handled: body !== null && hasUnconditionalHandling(body, names),
    guardsParameter: hasParameterGuard(statements, names),
    recovers: recoversAfterConditionalExit(
      statements,
      names,
      ast === null ? null : enclosingFunctionName(ast, clause),
      ast !== null && insideLoop(ast, clause),
    ),
    finallyReturn:
      hasFinallyReturn(clause) || (ast !== null && enclosingFinallyReturn(ast, clause)),
    logs: flow.logs,
    throws: flow.throws,
    returns: flow.returns,
    reraises,
    rethrowsOriginal: throwsOriginal,
    throwKeepsParameter: keeps,
    mentionsNotFound: mentionsNotFound(clause),
    completesNormally: flow.completes,
    throwRelations: flow.relations,
    line: lineOfNode(code, clause),
  };
}

// —— I/O 事实 ——

/** 一条 I/O 候选。 */
interface IoHit {
  readonly call: string;
  readonly specifier: string | null;
  readonly category: string | null;
  readonly kind: "sync" | "asyncAwaited" | "asyncUnawaited";
}

/** 读取本地声明（块/函数/类）里的名字，用于遮蔽 import。 */
function localDeclarations(node: AstNode, into: Set<string>): void {
  const declared = declaredNames(node);
  for (const name of declared) {
    into.add(name);
  }
}

/** 判断一个调用是否是同步 I/O。 */
function ioKindOf(
  name: string,
  specifier: string | null,
  category: string | null,
  awaited: boolean,
): "sync" | "asyncAwaited" | "asyncUnawaited" {
  if (name.endsWith("Sync") || name === "existsSync") {
    return "sync";
  }
  if (category === "db" && specifier !== null && SYNC_DB_MODULES.has(specifier)) {
    return "sync";
  }
  return awaited ? "asyncAwaited" : "asyncUnawaited";
}

/** 把一条 call/new 解析成 I/O 候选；不考虑执行边界。 */
function ioHitOf(
  node: AstNode,
  bindings: ReadonlyMap<string, string>,
  localNames: ReadonlySet<string>,
  awaited: boolean,
): IoHit | null {
  const details = bindings as Partial<ModuleBindings>;
  const callee = child(node, "callee");
  if (callee === null) {
    return null;
  }
  const value = unwrap(callee);
  const type = typeOfNode(value);
  if (typeOfNode(node) === "NewExpression" && type === "Identifier") {
    const name = nameOf(value);
    if (name !== "" && IO_CONSTRUCTORS.has(name) && !localNames.has(name)) {
      const binding = typeof details.bindingOf === "function" ? details.bindingOf(name) : undefined;
      const explicitSource = binding?.source ?? bindings.get(name);
      const source = explicitSource ?? null;
      const category = ioModule(source);
      // 从非 DB 模块导入的同名构造器不是开库 I/O；只有完全没有来源线索时才按
      // 已知 DB 构造器兜底（`new Database(...)` 直接来自 global/自带声明）。
      if (explicitSource !== undefined && category === null) {
        return null;
      }
      return {
        call: name,
        specifier: source,
        category: category ?? "db",
        kind: "sync",
      };
    }
  }
  if (type === "Identifier") {
    const name = nameOf(value);
    if (name === "" || localNames.has(name)) {
      return null;
    }
    const binding = typeof details.bindingOf === "function" ? details.bindingOf(name) : undefined;
    const source = binding?.source ?? bindings.get(name);
    if (source !== undefined) {
      if (binding?.typeOnly === true) {
        return null;
      }
      const imported = binding?.imported;
      const key =
        imported === undefined || imported === "*" || imported === "default" ? name : imported;
      if (!IO_CALLEES.has(key)) {
        return null;
      }
      const category = ioModule(source);
      return {
        call: name,
        specifier: source,
        category,
        kind: ioKindOf(key, source, category, awaited),
      };
    }
    if (!STRONG_IO_CALLEES.has(name)) {
      return null;
    }
    return {
      call: name,
      specifier: null,
      category: null,
      kind: ioKindOf(name, null, null, awaited),
    };
  }
  if (type === "MemberExpression") {
    const owner = rootObjectName(child(value, "object") ?? value);
    const property = memberName(value);
    if (owner === "" || property === "" || localNames.has(owner)) {
      return null;
    }
    const binding = typeof details.bindingOf === "function" ? details.bindingOf(owner) : undefined;
    const source = binding?.source ?? bindings.get(owner);
    if (source === undefined) {
      // `other.readFile()` 不能因为文件里导入过 readFile 就归到 fs；但 `fs.*` / `fsp.*`
      // 是模块命名空间的强线索，即使当前文件没写 import 也按 fs 认。
      if (owner === "fs" || owner === "fsp" || owner === "fsPromises") {
        if (!IO_CALLEES.has(property)) {
          return null;
        }
        return {
          call: property,
          specifier: null,
          category: "fs",
          kind: ioKindOf(property, null, "fs", awaited),
        };
      }
      return null;
    }
    if (binding?.typeOnly === true) {
      return null;
    }
    if (!IO_CALLEES.has(property)) {
      return null;
    }
    const category = ioModule(source);
    return {
      call: property,
      specifier: source,
      category,
      kind: ioKindOf(property, source, category, awaited),
    };
  }
  if (type === "SequenceExpression") {
    const expressions = children(value, "expressions");
    const last = expressions.at(-1);
    return last === undefined
      ? null
      : ioHitOf({ type: "CallExpression", callee: last }, bindings, localNames, awaited);
  }
  return null;
}

/** 选择一条最强 I/O 证据：有来源优先，同步/已 await 优先于未 await。 */
function betterIo(left: IoHit | null, right: IoHit | null): IoHit | null {
  if (left === null) {
    return right;
  }
  if (right === null) {
    return left;
  }
  const score = (hit: IoHit): number => {
    let value = 0;
    if (hit.category !== null) {
      value += 4;
    } else if (hit.specifier !== null) {
      value += 2;
    }
    if (hit.kind === "sync") {
      value += 3;
    } else if (hit.kind === "asyncAwaited") {
      value += 2;
    }
    return value;
  };
  return score(right) > score(left) ? right : left;
}

/** 扫描 try 块的执行面；嵌套 try 的 block 已被自己的 catch 保护，不再算外层 I/O。 */
function scanTryIo(
  node: AstNode,
  bindings: ReadonlyMap<string, string>,
  localNames: ReadonlySet<string>,
  awaited: boolean,
  depth: number,
): IoHit | null {
  if (depth > MAX_DEPTH) {
    return null;
  }
  const type = typeOfNode(node);
  if (type === "TryStatement") {
    let hit: IoHit | null = null;
    const handler = child(node, "handler");
    if (handler === null) {
      const block = child(node, "block");
      if (block !== null) {
        hit = betterIo(hit, scanTryIo(block, bindings, localNames, awaited, depth + 1));
      }
    } else {
      // try 块里的 I/O 由内层 catch 负责；handler/finalizer 里的 I/O 仍可能逃到外层。
      hit = betterIo(hit, scanTryIo(handler, bindings, localNames, awaited, depth + 1));
    }
    const finalizer = child(node, "finalizer");
    if (finalizer !== null) {
      hit = betterIo(hit, scanTryIo(finalizer, bindings, localNames, awaited, depth + 1));
    }
    return hit;
  }
  if (type === "AwaitExpression") {
    const argument = child(node, "argument");
    return argument === null ? null : scanTryIo(argument, bindings, localNames, true, depth + 1);
  }
  if (type === "CallExpression" || type === "NewExpression") {
    const callee = child(node, "callee");
    const isIife =
      callee !== null && isFunction(unwrap(callee)) && !isAsyncOrGenerator(unwrap(callee));
    let hit = ioHitOf(node, bindings, localNames, awaited);
    if (isIife) {
      const fn = unwrap(callee);
      const body = child(fn, "body");
      if (body !== null) {
        const inner = new Set<string>(localNames);
        for (const name of declaredNames(fn)) {
          inner.add(name);
        }
        hit = betterIo(hit, scanTryIo(body, bindings, inner, awaited, depth + 1));
      }
    } else if (type === "CallExpression" && isSyncCallbackCall(node)) {
      for (const arg of children(node, "arguments")) {
        const callback = unwrap(arg);
        if (isFunction(callback) && !isAsyncOrGenerator(callback)) {
          const body = child(callback, "body");
          if (body !== null) {
            const inner = new Set<string>(localNames);
            for (const name of declaredNames(callback)) {
              inner.add(name);
            }
            hit = betterIo(hit, scanTryIo(body, bindings, inner, awaited, depth + 1));
          }
        }
      }
    }
    for (const arg of children(node, "arguments")) {
      const value = unwrap(arg);
      if (isFunction(value)) {
        continue;
      }
      hit = betterIo(hit, scanTryIo(arg, bindings, localNames, awaited, depth + 1));
    }
    if (callee !== null && !isIife) {
      hit = betterIo(hit, scanTryIo(callee, bindings, localNames, awaited, depth + 1));
    }
    return hit;
  }
  if (isFunction(node) || isClass(node)) {
    // 函数/类体默认不执行；类静态块由下面的 Class 分支单独处理。
    if (isClass(node)) {
      const body = child(node, "body");
      if (body !== null) {
        let hit: IoHit | null = null;
        for (const element of children(body, "body")) {
          if (typeOfNode(element) === "StaticBlock") {
            for (const statement of children(element, "body")) {
              hit = betterIo(hit, scanTryIo(statement, bindings, localNames, awaited, depth + 1));
            }
          }
        }
        return hit;
      }
    }
    return null;
  }
  if (type === "ReturnStatement") {
    const argument = child(node, "argument");
    return argument === null ? null : scanTryIo(argument, bindings, localNames, false, depth + 1);
  }
  if (type === "BlockStatement" || type === "CatchClause") {
    const inner = new Set<string>(localNames);
    localDeclarations(node, inner);
    let hit: IoHit | null = null;
    for (const statement of children(node, "body")) {
      hit = betterIo(hit, scanTryIo(statement, bindings, inner, awaited, depth + 1));
    }
    return hit;
  }
  if (type === "ForStatement") {
    const inner = new Set<string>(localNames);
    const init = child(node, "init");
    if (init !== null && typeOfNode(init) === "VariableDeclaration") {
      localDeclarations(init, inner);
    }
    let hit: IoHit | null = null;
    for (const part of [init, child(node, "test"), child(node, "body"), child(node, "update")]) {
      if (part !== null) {
        hit = betterIo(hit, scanTryIo(part, bindings, inner, awaited, depth + 1));
      }
    }
    return hit;
  }
  if (type === "ForInStatement" || type === "ForOfStatement") {
    const inner = new Set<string>(localNames);
    const left = child(node, "left");
    if (left !== null && typeOfNode(left) === "VariableDeclaration") {
      localDeclarations(left, inner);
    }
    let hit: IoHit | null = null;
    for (const part of [child(node, "right"), child(node, "body")]) {
      if (part !== null) {
        hit = betterIo(hit, scanTryIo(part, bindings, inner, awaited, depth + 1));
      }
    }
    return hit;
  }
  let hit: IoHit | null = null;
  for (const [key, value] of Object.entries(node)) {
    if (key === "parent" || key === "loc" || key === "range" || key === "start" || key === "end") {
      continue;
    }
    if (isNode(value)) {
      hit = betterIo(hit, scanTryIo(value, bindings, localNames, awaited, depth + 1));
    } else if (Array.isArray(value)) {
      for (const item of value) {
        if (isNode(item)) {
          hit = betterIo(hit, scanTryIo(item, bindings, localNames, awaited, depth + 1));
        }
      }
    }
  }
  return hit;
}

/**
 * 取一个节点在词法上可见的局部名（沿祖先函数/块收集）。
 *
 * `analyzeTry` 只拿到 block，看不到外层函数参数；调用方在整棵 AST 上算出这份名字集，
 * 才能让 `function f(readFile) { try { readFile() } catch {} }` 不被当成 fs 调用。
 * @param ast - Program
 * @param target - 目标节点
 * @returns 祖先作用域里的声明名
 */
export function localNamesAt(ast: AstNode, target: AstNode): ReadonlySet<string> {
  const names = new Set<string>();
  const path = pathToNode(ast, target);
  if (path === null) {
    return names;
  }
  for (const node of path) {
    const type = typeOfNode(node);
    if (
      type === "Program" ||
      type === "BlockStatement" ||
      type === "CatchClause" ||
      isFunction(node) ||
      isClass(node)
    ) {
      for (const name of declaredNames(node)) {
        names.add(name);
      }
    }
    if (type === "ForStatement" || type === "ForInStatement" || type === "ForOfStatement") {
      const declaration = type === "ForStatement" ? child(node, "init") : child(node, "left");
      if (declaration !== null && typeOfNode(declaration) === "VariableDeclaration") {
        for (const name of declaredNames(declaration)) {
          names.add(name);
        }
      }
    }
  }
  return names;
}

/**
 * 分析一个 try 块里出现的 I/O。
 *
 * `ioKind` 区分同步、已 await 与未 await：只有前两者由这个 catch 负责；
 * 未 await 的 Promise 拒绝不会进入同步 catch，不能直接归因给外层。
 * @param block - TryStatement.block（或等价的 BlockStatement）
 * @param bindings - moduleBindings 的结果；也接受旧的 `Map<string,string>`
 * @returns try 事实
 */
export function analyzeTry(
  block: AstNode,
  bindings: ReadonlyMap<string, string>,
  outerNames: ReadonlySet<string> = new Set<string>(),
): TryFacts {
  const localNames = new Set<string>(outerNames);
  localDeclarations(block, localNames);
  const hit = scanTryIo(block, bindings, localNames, false, 0);
  return {
    ioCall: hit?.call ?? null,
    ioModule: hit?.category ?? hit?.specifier ?? null,
    ioModuleSpecifier: hit?.specifier ?? null,
    ioCategory: hit?.category ?? null,
    ioKind: hit?.kind ?? null,
  };
}

// —— 测试断言豁免 ——

/** 路径归一化：Windows 分隔符按 POSIX 看。 */
function normalizePath(file: string): string {
  return file.replaceAll("\\", "/");
}

/** 是否是测试文件。 */
export function isTestFile(file: string): boolean {
  const normalized = normalizePath(file);
  return TEST_FILE.test(normalized) || TEST_SUFFIX.test(normalized);
}

/** 从 AST 里找目标节点及其祖先链。 */
function pathToNode(ast: AstNode, target: AstNode): AstNode[] | null {
  const stack: { readonly node: AstNode; readonly path: readonly AstNode[] }[] = [
    { node: ast, path: [] },
  ];
  while (stack.length > 0) {
    const frame = stack.pop();
    if (frame === undefined) {
      break;
    }
    const path = [...frame.path, frame.node];
    if (frame.node === target) {
      return path;
    }
    for (const [key, value] of Object.entries(frame.node)) {
      if (
        key === "parent" ||
        key === "loc" ||
        key === "range" ||
        key === "start" ||
        key === "end"
      ) {
        continue;
      }
      if (isNode(value)) {
        stack.push({ node: value, path });
      } else if (Array.isArray(value)) {
        for (const item of value) {
          if (isNode(item)) {
            stack.push({ node: item, path });
          }
        }
      }
    }
  }
  return null;
}

/** 目标节点最近的祖先 CatchClause（promise .catch 的清理语义要看外层 catch）。 */
export function ancestorCatch(ast: AstNode, target: AstNode): AstNode | null {
  const path = pathToNode(ast, target);
  if (path === null) {
    return null;
  }
  for (let index = path.length - 1; index >= 0; index -= 1) {
    const node = path[index];
    if (node !== undefined && typeOfNode(node) === "CatchClause") {
      return node;
    }
  }
  return null;
}

/** 找最近的测试调用（it/test）或顶层 Program。 */
function testContainer(path: readonly AstNode[]): AstNode | null {
  for (let index = path.length - 1; index >= 0; index -= 1) {
    const node = path[index];
    if (node === undefined) {
      continue;
    }
    if (typeOfNode(node) === "CallExpression") {
      const name = calleeName(node);
      if (name === "it" || name === "test") {
        return node;
      }
      const callee = child(node, "callee");
      if (
        callee !== null &&
        typeOfNode(callee) === "CallExpression" &&
        (ownerName(callee) === "it" || ownerName(callee) === "test") &&
        ["each", "concurrent", "sequential", "skip", "only"].includes(calleeName(callee))
      ) {
        return node;
      }
    }
  }
  return path.find((node) => typeOfNode(node) === "Program") ?? null;
}

/** 最近的语句块（catch 所在的 try 外层块）。 */
function nearestBlock(path: readonly AstNode[]): AstNode | null {
  for (let index = path.length - 1; index >= 0; index -= 1) {
    const node = path[index];
    if (node === undefined) {
      continue;
    }
    const type = typeOfNode(node);
    if (type === "Program" || type === "BlockStatement") {
      return node;
    }
  }
  return null;
}

/** 测试回调的函数体块；Program 容器直接返回自身。 */
function containerBlock(container: AstNode): AstNode | null {
  if (typeOfNode(container) === "Program") {
    return container;
  }
  const callback = children(container, "arguments").find((argument) =>
    isFunction(unwrap(argument)),
  );
  if (callback === undefined) {
    return null;
  }
  const body = child(unwrap(callback), "body");
  return body !== null && typeOfNode(body) === "BlockStatement" ? body : null;
}

/** 判断一个表达式里是否读到了指定名字。 */
function expressionReads(node: AstNode, name: string): boolean {
  const stack: AstNode[] = [node];
  while (stack.length > 0) {
    const current = stack.pop();
    if (current === undefined) {
      break;
    }
    if (typeOfNode(current) === "Identifier" && nameOf(current) === name) {
      return true;
    }
    for (const [key, value] of Object.entries(current)) {
      if (key === "parent" || key === "loc" || key === "range") {
        continue;
      }
      if (isNode(value)) {
        stack.push(value);
      } else if (Array.isArray(value)) {
        for (const item of value) {
          if (isNode(item)) {
            stack.push(item);
          }
        }
      }
    }
  }
  return false;
}

/** 是否是断言入口：`expect` / 裸 `assert` / `assert.*`，不把 `sinon.stub` 当断言。 */
function isAssertionCall(node: AstNode): boolean {
  if (typeOfNode(node) !== "CallExpression") {
    return false;
  }
  const callee = calleeName(node);
  return ASSERTION_CALLEES.has(callee) || (callee !== "" && ownerName(node) === "assert");
}

/** 语句（含分支）里是否有断言调用，不进入嵌套函数。 */
function containsAssertion(node: AstNode | null): boolean {
  if (node === null || isFunction(node) || isClass(node)) {
    return false;
  }
  if (isAssertionCall(node)) {
    return true;
  }
  for (const [key, value] of Object.entries(node)) {
    if (key === "parent" || key === "loc" || key === "range") {
      continue;
    }
    if (isNode(value) && containsAssertion(value)) {
      return true;
    }
    if (Array.isArray(value) && value.some((item) => isNode(item) && containsAssertion(item))) {
      return true;
    }
  }
  return false;
}

/** 判断一条语句是否在断言捕获值：直接断言，或 `if (caught) assert.fail(...)` 这类守卫。 */
function statementAsserts(node: AstNode, name: string): boolean {
  if (typeOfNode(node) === "ExpressionStatement") {
    return statementReads(node, name);
  }
  if (typeOfNode(node) !== "IfStatement") {
    return false;
  }
  const test = child(node, "test");
  return (
    test !== null &&
    expressionReads(test, name) &&
    (containsAssertion(child(node, "consequent")) ||
      containsAssertion(child(node, "alternate")) ||
      statementHasExit(child(node, "consequent")) ||
      statementHasExit(child(node, "alternate")))
  );
}

/** 判断一条语句里是否读到指定名字，且不在嵌套函数里。 */
function statementReads(node: AstNode, name: string): boolean {
  if (isFunction(node) || isClass(node)) {
    return false;
  }
  if (isAssertionCall(node)) {
    return children(node, "arguments").some((arg) => expressionReads(arg, name));
  }
  for (const [key, value] of Object.entries(node)) {
    if (key === "parent" || key === "loc" || key === "range") {
      continue;
    }
    if (isNode(value) && !isFunction(value) && !isClass(value)) {
      if (statementReads(value, name)) {
        return true;
      }
    } else if (Array.isArray(value)) {
      for (const item of value) {
        if (isNode(item) && !isFunction(item) && !isClass(item) && statementReads(item, name)) {
          return true;
        }
      }
    }
  }
  return false;
}

/** 赋值目标是否就是指定绑定本身（`caught.x =` 不是重绑定）。 */
function targetsName(target: AstNode | null, name: string): boolean {
  if (target === null) {
    return false;
  }
  const value = unwrap(target);
  return typeOfNode(value) === "Identifier" && nameOf(value) === name;
}

/** 判断一条语句是否在写指定名字（只认直接赋值/更新，不进入嵌套函数）。 */
function statementWrites(node: AstNode, name: string): boolean {
  if (isFunction(node) || isClass(node)) {
    return false;
  }
  const type = typeOfNode(node);
  if (type === "AssignmentExpression") {
    return targetsName(child(node, "left"), name);
  }
  if (type === "UpdateExpression") {
    return targetsName(child(node, "argument"), name);
  }
  for (const [key, value] of Object.entries(node)) {
    if (key === "parent" || key === "loc" || key === "range") {
      continue;
    }
    if (isNode(value) && statementWrites(value, name)) {
      return true;
    }
    if (Array.isArray(value)) {
      for (const item of value) {
        if (isNode(item) && statementWrites(item, name)) {
          return true;
        }
      }
    }
  }
  return false;
}

/** 找 catch 体里把捕获值（或它的派生值）赋给外层绑定的目标名。 */
export function capturedName(clause: AstNode): string | null {
  const param = child(clause, "param");
  const whole = param !== null && typeOfNode(unwrap(param)) === "Identifier";
  // 解构形参绑定的是派生值，不能证明原错误被收下；无参 catch 允许“记一个失败标志”。
  if (param !== null && !whole) {
    return null;
  }
  const paramName = whole ? nameOf(unwrap(param)) : "";
  const body = child(clause, "body");
  if (body === null) {
    return null;
  }
  const localNames = new Set<string>();
  for (const statement of children(body, "body")) {
    if (typeOfNode(statement) === "VariableDeclaration") {
      for (const declaration of children(statement, "declarations")) {
        const id = child(declaration, "id");
        if (id !== null) {
          bindingNames(id, localNames);
        }
      }
    }
  }
  const derived = new Set<string>(whole ? [paramName] : []);
  let target: string | null = null;
  for (const statement of children(body, "body")) {
    if (typeOfNode(statement) === "VariableDeclaration") {
      for (const declaration of children(statement, "declarations")) {
        const id = child(declaration, "id");
        const init = child(declaration, "init");
        if (init !== null && referencesAny(init, derived)) {
          bindingNames(id, derived);
        }
      }
      continue;
    }
    if (typeOfNode(statement) !== "ExpressionStatement") {
      continue;
    }
    const expression = child(statement, "expression");
    if (expression === null) {
      continue;
    }
    const assignment = unwrap(expression);
    if (typeOfNode(assignment) !== "AssignmentExpression" || assignment["operator"] !== "=") {
      continue;
    }
    const left = child(assignment, "left");
    const right = child(assignment, "right");
    if (left === null || right === null || typeOfNode(unwrap(left)) !== "Identifier") {
      continue;
    }
    const leftName = nameOf(unwrap(left));
    const tracksError = referencesAny(right, derived);
    if (!tracksError && derived.size > 0) {
      // 外层目标已经被覆盖成与捕获值无关的值；后续断言看到的不是这次捕获。
      if (target === leftName) {
        return null;
      }
      continue;
    }
    if (!localNames.has(leftName)) {
      target = leftName;
    }
    derived.add(leftName);
  }
  return target;
}

/** 捕获值被外层函数返回（helper 把错误交给调用方的断言）。 */
function returnsCapturedValue(path: readonly AstNode[], name: string): boolean {
  const clause = path.at(-1);
  if (clause === undefined) {
    return false;
  }
  const clauseStart = typeof clause["start"] === "number" ? clause["start"] : -1;
  // 捕获可能发生在一个回调里，值由外层 helper 返回：从内到外每个包含函数都看，
  // 不能在最近一层（往往是同步回调）就停住。
  for (let index = path.length - 1; index >= 0; index -= 1) {
    const container = path[index];
    if (container === undefined || !isFunction(container)) {
      continue;
    }
    const body = child(container, "body");
    if (body === null) {
      continue;
    }
    if (typeOfNode(body) !== "BlockStatement") {
      if (expressionReads(body, name)) {
        return true;
      }
      continue;
    }
    const stack: AstNode[] = [body];
    while (stack.length > 0) {
      const current = stack.pop();
      if (current === undefined) {
        break;
      }
      if (isFunction(current) || isClass(current)) {
        continue;
      }
      if (typeOfNode(current) === "ReturnStatement") {
        const argument = child(current, "argument");
        const start = typeof current["start"] === "number" ? current["start"] : -1;
        if (argument !== null && start > clauseStart && expressionReads(argument, name)) {
          return true;
        }
      }
      for (const [key, value] of Object.entries(current)) {
        if (key === "parent" || key === "loc" || key === "range") {
          continue;
        }
        if (isNode(value) && !isFunction(value) && !isClass(value)) {
          stack.push(value);
        } else if (Array.isArray(value)) {
          for (const item of value) {
            if (isNode(item) && !isFunction(item) && !isClass(item)) {
              stack.push(item);
            }
          }
        }
      }
    }
  }
  return false;
}
/**
 * 测试文件里的“收下待断言”豁免。
 *
 * 只认可验证的形态：catch 把捕获值赋给外层绑定，同一测试/顶层块后续有断言读到该绑定，
 * 中间没有覆盖，且 catch 本身没有 throw/return/log。仅凭 60 行窗口里出现 `expect(` 不再放行。
 * @param code - 源码
 * @param ast - 与 code 同一份 Program
 * @param clause - CatchClause
 * @param facts - 对应事实
 * @param file - 仓内相对路径
 * @returns 是否构成可验证的捕获后断言
 */
export function capturesForAssertion(
  code: string,
  ast: AstNode,
  clause: AstNode,
  facts: CatchFacts,
  file: string,
): boolean {
  if (!isTestFile(file) || facts.throws || facts.returns || facts.logs || facts.finallyReturn) {
    return false;
  }
  if (sourceOf(code, clause) === null) {
    return false;
  }
  const target = capturedName(clause);
  if (target === null) {
    return false;
  }
  const path = pathToNode(ast, clause);
  if (path === null) {
    return false;
  }
  if (returnsCapturedValue(path, target)) {
    return true;
  }
  const container = testContainer(path);
  const blocks = [nearestBlock(path), container === null ? null : containerBlock(container)];
  for (const block of blocks) {
    if (block === null) {
      continue;
    }
    // catch 所在的 try 语句必须是这个块里的直接语句；断言只能从它后面找。
    const { body } = block;
    const statements: readonly unknown[] = Array.isArray(body) ? body : [];
    const tryIndex = statements.findIndex((item) => isNode(item) && path.includes(item));
    if (tryIndex === -1) {
      continue;
    }
    let sawWrite = false;
    for (let index = tryIndex + 1; index < statements.length; index += 1) {
      const statement = statements[index];
      if (!isNode(statement)) {
        continue;
      }
      if (statementWrites(statement, target)) {
        sawWrite = true;
        continue;
      }
      if (sawWrite) {
        continue;
      }
      if (statementAsserts(statement, target)) {
        return true;
      }
    }
  }
  return false;
}
