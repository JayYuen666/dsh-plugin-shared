// lib/gates/relative-escapes.ts —— 相对引用越界。
//
// 包内引用必须落包内：`../` 或绝对路径把模块解析到仓外，单仓独立安装时会解析到别的 checkout。

import nodePath from "node:path";

import { languageOf, moduleRefs, parseProgram } from "./ast-utils.ts";
import { parseFailureIssue } from "./parse-failure.ts";
import { lineField, lineKey } from "./text.ts";

import type { GateContext, GateIssue, GateResult } from "./types.ts";

const TITLE = "相对引用越界";
const SOURCE = /\.(?:ts|tsx|mts|cts|js|mjs|cjs)$/u;
const WINDOWS_DRIVE = /^[A-Za-z]:[\\/]/u;
const FRAGMENT = /[?#]/u;
const GATES_DIR = "lib/gates/";

const { posix } = nodePath;

/** 文件所属包根：最近的含 package.json 的祖先目录。 */
function packageRootOf(file: string, known: ReadonlySet<string>): string {
  if (known.has("package.json")) {
    return ".";
  }
  let dir = posix.dirname(file);
  while (dir !== ".") {
    if (known.has(posix.join(dir, "package.json"))) {
      return dir;
    }
    dir = posix.dirname(dir);
  }
  return ".";
}

/** 是否绝对说明符（POSIX 斜杠开头或 Windows 盘符）。 */
function isAbsoluteSpecifier(specifier: string): boolean {
  return specifier.startsWith("/") || WINDOWS_DRIVE.test(specifier);
}

/** 是否相对说明符。 */
function isRelativeSpecifier(specifier: string): boolean {
  return specifier.startsWith("./") || specifier.startsWith("../");
}

/** 剥掉相对说明符上的 ?raw / #fragment；以 # 开头的包别名不是片段。 */
function pathPartOf(specifier: string): string {
  const at = specifier.search(FRAGMENT);
  return at === -1 ? specifier : specifier.slice(0, at);
}

/** 解析后的路径是否落在包根之外（含退化到包根本身）。 */
function escapesPackage(file: string, specifier: string, packageRoot: string): boolean {
  const resolved = posix.normalize(posix.join(posix.dirname(file), pathPartOf(specifier)));
  const outside = posix.relative(packageRoot, resolved);
  return outside.startsWith("../") || posix.isAbsolute(outside) || outside.length === 0;
}

/** 一条说明符上的 issue（绝对引用或越界引用）；都不命中时为 null。 */
function specifierIssue(
  file: string,
  line: number | undefined,
  specifier: string,
  known: ReadonlySet<string>,
): GateIssue | null {
  if (isAbsoluteSpecifier(specifier)) {
    return {
      id: `absolute:${file}:${lineKey(line)}`,
      file,
      ...lineField(line),
      message: `绝对引用：${specifier}`,
    };
  }
  if (!isRelativeSpecifier(specifier)) {
    return null;
  }
  const packageRoot = packageRootOf(file, known);
  if (!escapesPackage(file, specifier, packageRoot)) {
    return null;
  }
  return {
    id: `escape:${file}:${lineKey(line)}`,
    file,
    ...lineField(line),
    message: `引用越出所属包（${packageRoot}）：${specifier}`,
  };
}

/** 一个文件的相对引用 issue。 */
function sourceIssues(
  ctx: GateContext,
  file: string,
  source: string,
  known: ReadonlySet<string>,
): GateIssue[] {
  const parsed = parseProgram(ctx.parseAst, source, languageOf(file));
  if (!parsed.ok) {
    return [parseFailureIssue(file, parsed.error)];
  }
  return moduleRefs(parsed.ast, source).flatMap((ref) => {
    const issue = specifierIssue(file, ref.line, ref.source, known);
    return issue === null ? [] : [issue];
  });
}

/** 扫一个文件；不在扫描面、门禁自身给空结果，读不到给结构性 issue。 */
async function scanFile(
  ctx: GateContext,
  file: string,
  known: ReadonlySet<string>,
): Promise<GateIssue[]> {
  if (!SOURCE.test(file) || file.startsWith(GATES_DIR)) {
    return [];
  }
  const source = await ctx.read(file).catch(() => null);
  if (source === null) {
    return [
      {
        id: `no-evidence:read:${file}`,
        file,
        message: "读不到源码，相对引用扫描不完整",
      },
    ];
  }
  return sourceIssues(ctx, file, source, known);
}

/**
 * 运行 相对引用越界。
 * @param ctx - 门禁上下文
 * @returns 结果
 */
export async function runRelativeEscapes(ctx: GateContext): Promise<GateResult> {
  const known = new Set(ctx.files);
  const scans = await Promise.all(ctx.files.map((file) => scanFile(ctx, file, known)));
  const issues = scans.flat();
  return { id: "relative-escapes", title: TITLE, blocking: true, issues, notes: [] };
}
