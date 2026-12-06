// lib/gates/ast-utils.ts —— 门禁共用的 AST 读取。
//
// 解析器由调用方注入（rolldown/parseAst），节点按字段名读取，不依赖 oxc 类名。
// 解析失败是**数据**（`ParseOutcome.ok === false`），既不是异常、也不是空记录：调用方必须
// 逐文件登记成 no-evidence，不能让「没分析」冒充「没问题」。
//
// 文件级接口只看 `Program.body` 的顶层语句：namespace 与 `declare module` 里的节点属于
// 它们自己的作用域，不是本文件的 ESM 接口，也不构成从本文件出发的模块依赖。

import { isArrayValue, isRecord } from "../record.ts";

import { lineIndex, type LineIndex } from "./text.ts";

import type { ParseAst, ParseLang } from "./types.ts";

export { lineAt } from "./text.ts";

/** AST 记录节点。 */
export type AstNode = Record<string, unknown>;

/** 声明文件后缀：这三个必须走 dts 解析，否则整门退化成「无证据」。 */
const DECLARATION_FILE = /\.d\.(?:ts|mts|cts)$/u;
/** .js / .mjs / .cjs。 */
const JS_FILE = /\.[mc]?js$/u;

/** 节点类型名；读不出时为空串。 */
export function typeOf(node: AstNode): string {
  const value = node["type"];
  return typeof value === "string" ? value : "";
}

/** 读一个记录成员；不是记录时返回 null。 */
export function nodeAt(node: AstNode, key: string): AstNode | null {
  const value = node[key];
  return isRecord(value) ? value : null;
}

/** 读一个数组成员；不是数组时返回空数组。 */
export function arrayOf(node: AstNode, key: string): readonly unknown[] {
  const value = node[key];
  return Array.isArray(value) ? value : [];
}

/** 读一个字符串成员；不是字符串时返回 undefined。 */
export function textOf(node: AstNode, key: string): string | undefined {
  const value = node[key];
  return typeof value === "string" ? value : undefined;
}

/**
 * 由文件名判定解析语言。
 *
 * 声明文件必须走 `dts`：`export const facets: readonly string[]` 在 .d.ts 里没有初始值，
 * 按 ts 解析会直接抛 "Missing initializer in const declaration"，于是整门退化成「解析失败、
 * 统计不完整」的无证据。`.tsx` / `.jsx` 走各自的 JSX 语言，`.js` / `.mjs` / `.cjs` 走 js；
 * 其余（含 `.mts` / `.cts`）走 ts。
 * @param file - 仓内相对路径
 * @returns 解析语言
 */
export function languageOf(file: string): ParseLang {
  if (DECLARATION_FILE.test(file)) {
    return "dts";
  }
  if (file.endsWith(".tsx")) {
    return "tsx";
  }
  if (file.endsWith(".jsx")) {
    return "jsx";
  }
  if (JS_FILE.test(file)) {
    return "js";
  }
  return "ts";
}

/** 解析成功或失败；失败时带上可直接写进报告的原因。 */
export type ParseOutcome =
  | { readonly ok: true; readonly ast: AstNode }
  | { readonly ok: false; readonly error: string };

/** 把任意抛出物折成一句可读原因；连 String 都失败的异常也不能让门禁崩掉。 */
function errorText(error: unknown): string {
  try {
    return error instanceof Error ? error.message : String(error);
  } catch {
    return "解析器抛出无法转成字符串的异常";
  }
}

/**
 * 解析一段 TS/TSX/JS/声明源码。
 *
 * 契约只有一条：**不抛异常**。解析器抛错、返回非记录、返回的记录不是带 `body` 数组的
 * `Program`，都折算成 `{ ok: false, error }`，由调用方逐文件登记「本次检查不完整」。
 * 不返回 `{}`：空记录与「解析成功但没有引用」在下游看起来完全一样，会把失败伪装成干净。
 * @param parseAst - 注入的解析器
 * @param code - 源码
 * @param lang - 解析语言（必填：漏传会让 .d.ts/.tsx 选错语法面）
 * @returns 解析结果
 */
export function parseProgram(parseAst: ParseAst, code: string, lang: ParseLang): ParseOutcome {
  let parsed: unknown;
  try {
    parsed = parseAst(code, { lang });
  } catch (error) {
    return { ok: false, error: errorText(error) };
  }
  // 验证也必须在 try 里：`isRecord` / `typeOf` / `body` 的读取可能触发宿主对象的 getter，
  // 抛出点不在 parseAst 调用内。契约写的是“不抛异常”，不能只包住解析器那一次调用。
  try {
    if (!isRecord(parsed) || typeOf(parsed) !== "Program" || !isArrayValue(parsed["body"])) {
      return { ok: false, error: "解析器返回的不是 Program（type/body 不符合 AST 契约）" };
    }
    return { ok: true, ast: parsed };
  } catch (error) {
    return { ok: false, error: errorText(error) };
  }
}

/** 用已建好的行索引读节点起始行；没有合法 `start` 时返回 undefined（不伪装成第 1 行）。 */
export function lineOfNodeAt(index: LineIndex, node: AstNode): number | undefined {
  const { start } = node;
  return typeof start === "number" ? index.lineAt(start) : undefined;
}

/** 节点的起始行（单次换算；热路径先建一次 {@link lineIndex}）。 */
export function lineOfNode(code: string, node: AstNode): number | undefined {
  return lineOfNodeAt(lineIndex(code), node);
}

/** 一条 import/export 引用。 */
export interface ModuleRef {
  readonly source: string;
  readonly line: number | undefined;
  /**
   * 整条声明被 `import type` / `export type` 标记：编译后整句擦除，不产生运行期依赖。
   * 依赖环只认这一种可以安全判软的边。
   */
  readonly declarationTypeOnly: boolean;
  /**
   * 说明符逐个被 `type` 修饰（如 `import { type T }`）。
   *
   * **不等于可擦除**：`verbatimModuleSyntax` 下 TypeScript 会保留模块求值，本仓的构建
   * （rolldown 读取仓库 tsconfig）实测会留下 `import "m"`。它只是源码标记，不能拿来判断
   * 运行期是否加载模块。
   */
  readonly specifierTypeOnly: boolean;
}

/** 一条声明的类型标记面。 */
interface TypeOnlyFlags {
  readonly declaration: boolean;
  readonly specifiers: boolean;
}

/**
 * 读一条 import/export 的类型标记。
 * @param node - import/export 节点
 * @param type - 节点类型名（调用方已判过是三者之一）
 * @returns 声明级与说明符级的类型标记
 */
function typeOnlyFlags(node: AstNode, type: string): TypeOnlyFlags {
  const key = type === "ImportDeclaration" ? "importKind" : "exportKind";
  if (textOf(node, key) === "type") {
    return { declaration: true, specifiers: false };
  }
  const specifiers = arrayOf(node, "specifiers");
  if (specifiers.length === 0) {
    return { declaration: false, specifiers: false };
  }
  for (const raw of specifiers) {
    // 读不出说明符（协议漂移）时按值边处理：宁可多报一条环，也不把未知折成「全类型」。
    if (!isRecord(raw) || textOf(raw, key) !== "type") {
      return { declaration: false, specifiers: false };
    }
  }
  return { declaration: false, specifiers: true };
}

/** 把一条顶层 import/export 节点折成 ModuleRef；没有合法 source 的节点不算引用。 */
function refOf(node: AstNode, index: LineIndex): ModuleRef | null {
  const type = typeOf(node);
  const isRef =
    type === "ImportDeclaration" ||
    type === "ExportAllDeclaration" ||
    type === "ExportNamedDeclaration";
  if (!isRef) {
    return null;
  }
  const sourceNode = nodeAt(node, "source");
  if (sourceNode === null) {
    return null;
  }
  const source = textOf(sourceNode, "value");
  if (source === undefined) {
    return null;
  }
  const flags = typeOnlyFlags(node, type);
  return {
    source,
    line: lineOfNodeAt(index, node),
    declarationTypeOnly: flags.declaration,
    specifierTypeOnly: flags.specifiers,
  };
}

/**
 * 收集本文件的模块引用（顶层 import / export from / export *）。
 *
 * 只遍历 `Program.body`：静态 import/export 在语法上只能出现在顶层；`declare module` 里的
 * 转导出属于那个 ambient 模块，不是本文件的依赖。
 *
 * 覆盖范围仅限静态 ESM 的 `import` / `export … from` / `export *`：`import()`、CommonJS
 * `require`、`import x = require()`、类型位置的 `import("m").T`、三斜线引用与 `export =`
 * 都不在这里。调用方不得把它当作完整模块图；需要完整图时应以构建产物或与构建一致的
 * resolver 为准。
 * @param ast - Program 节点
 * @param code - 与 AST 同一份源码
 * @returns 模块引用
 */
export function moduleRefs(ast: AstNode, code: string): ModuleRef[] {
  if (typeOf(ast) !== "Program") {
    return [];
  }
  const index = lineIndex(code);
  const refs: ModuleRef[] = [];
  for (const statement of arrayOf(ast, "body")) {
    const ref = isRecord(statement) ? refOf(statement, index) : null;
    if (ref !== null) {
      refs.push(ref);
    }
  }
  return refs;
}

/** 一个 Identifier 绑定名。 */
function identifierBinding(pattern: AstNode, names: string[]): void {
  const name = textOf(pattern, "name");
  if (name !== undefined) {
    names.push(name);
  }
}

/** 对象模式的绑定名：属性取 value，剩余项取 argument。 */
function objectBindingNames(pattern: AstNode, names: string[]): void {
  for (const raw of arrayOf(pattern, "properties")) {
    if (isRecord(raw)) {
      const target = typeOf(raw) === "RestElement" ? nodeAt(raw, "argument") : nodeAt(raw, "value");
      // oxlint-disable-next-line eslint/no-use-before-define -- 绑定模式递归：对象模式要回到总入口
      bindingNamesOf(target, names);
    }
  }
}

/** 数组模式的绑定名：跳过空位。 */
function arrayBindingNames(pattern: AstNode, names: string[]): void {
  for (const raw of arrayOf(pattern, "elements")) {
    if (isRecord(raw)) {
      // oxlint-disable-next-line eslint/no-use-before-define -- 绑定模式递归：数组元素要回到总入口
      bindingNamesOf(raw, names);
    }
  }
}

/**
 * 按绑定模式收集局部名。
 *
 * 对象属性取 `value`（不是 `key`），数组跳过空位，默认值只看左侧，剩余项取 `argument`；
 * 计算属性键与默认值里的引用都不会被当成绑定名。
 * @param pattern - 绑定模式
 * @param names - 就地累加的名字
 */
function bindingNamesOf(pattern: AstNode | null, names: string[]): void {
  if (pattern === null) {
    return;
  }
  const type = typeOf(pattern);
  if (type === "Identifier") {
    identifierBinding(pattern, names);
  } else if (type === "ObjectPattern") {
    objectBindingNames(pattern, names);
  } else if (type === "ArrayPattern") {
    arrayBindingNames(pattern, names);
  } else if (type === "AssignmentPattern") {
    bindingNamesOf(nodeAt(pattern, "left"), names);
  } else if (type === "RestElement") {
    bindingNamesOf(nodeAt(pattern, "argument"), names);
  }
}

/** 一个声明的名字面：变量声明逐 declarator 展开，其余声明只有一枚 id。 */
function declaredNames(declaration: AstNode): string[] {
  const names: string[] = [];
  if (typeOf(declaration) === "VariableDeclaration") {
    for (const raw of arrayOf(declaration, "declarations")) {
      if (isRecord(raw)) {
        bindingNamesOf(nodeAt(raw, "id"), names);
      }
    }
    return names;
  }
  bindingNamesOf(nodeAt(declaration, "id"), names);
  return names;
}

/** 读一个标识符/字面量名字：Identifier 读 name，StringLiteral 读 value。 */
function nameOfIdentifier(node: AstNode | null): string | null {
  if (node === null) {
    return null;
  }
  return textOf(node, "name") ?? textOf(node, "value") ?? null;
}

/** ExportNamedDeclaration 的 exported 名单（读不出名字的说明符跳过）。 */
function exportedSpecifierNames(node: AstNode): string[] {
  const names: string[] = [];
  for (const raw of arrayOf(node, "specifiers")) {
    const exported = isRecord(raw) ? nameOfIdentifier(nodeAt(raw, "exported")) : null;
    if (exported !== null) {
      names.push(exported);
    }
  }
  return names;
}

/** 一条 ExportNamedDeclaration 带来的全部导出名：先声明面，再说明符面。 */
function namedExportNames(node: AstNode): string[] {
  const declaration = nodeAt(node, "declaration");
  const declared = declaration === null ? [] : declaredNames(declaration);
  return [...declared, ...exportedSpecifierNames(node)];
}

/** 把一条顶层语句的导出名并入集合。 */
function collectExported(statement: AstNode, names: Set<string>): void {
  const type = typeOf(statement);
  if (type === "ExportDefaultDeclaration") {
    names.add("default");
  } else if (type === "ExportNamedDeclaration") {
    for (const name of namedExportNames(statement)) {
      names.add(name);
    }
  } else if (type === "ExportAllDeclaration") {
    const exported = nameOfIdentifier(nodeAt(statement, "exported"));
    if (exported !== null) {
      names.add(exported);
    }
  }
}

/**
 * 本文件对外的名字集合（含 `default`）。
 *
 * 只遍历 `Program.body`：`export namespace N { export const inner = 1 }` 对外只有 `N`，
 * `inner` 是命名空间成员，不是文件导出。字符串字面量名（`export { a as "x" }`）按 `value`
 * 读取；`export * as ns` 记 `ns`；普通 `export *` 无法仅凭本文件枚举，不贡献名字。
 *
 * 这是**语法名字集合**，不区分类型导出与值导出，也不提供逐项来源；需要按名字判断运行期
 * 语义的调用方应另建带类型标记的接口。重载/声明合并产生的同名项在这里去重。
 * @param ast - Program 节点
 * @returns 导出名（声明顺序，去重）
 */
export function exportedNames(ast: AstNode): string[] {
  if (typeOf(ast) !== "Program") {
    return [];
  }
  const names = new Set<string>();
  for (const statement of arrayOf(ast, "body")) {
    if (isRecord(statement)) {
      collectExported(statement, names);
    }
  }
  return [...names];
}
