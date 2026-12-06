// lib/gates/resolve.ts —— 相对说明符 → 仓内文件。
//
// 依赖环与孤儿检查必须用同一份解析规则：两边各写一份时，`./x.js` 在一处映射到 `x.ts`、
// 在另一处解析不到，就会对同一份源码给出两张不同的模块图。
//
// 这里按 NodeNext 的“说明符后缀决定候选组”实现，而不是把所有 JS 后缀剥掉后共用一组
// `.ts/.tsx/.mts/.cts`：`.mjs` 只能落到 `.mts`，`.cjs` 只能落到 `.cts`，`.jsx` 只能落到
// `.tsx`。共用候选组会让 `./b.mjs` 命中同目录的 `b.ts`（漏掉真正的 b.mts 环），也会让
// `./b.js` 命中 `b.mts`（造出运行期不存在的边）。

import path from "node:path";

/** 说明符去掉 ?query 后的路径面。 */
const QUERY = /\?.*$/u;
/** 需要映射回 TS 源码的运行时后缀。 */
const JS_SUFFIX = /\.(?:js|jsx|mjs|cjs)$/u;

/** 相对说明符：只认 `.` / `..` / `./` / `../`；`.foo` 是裸包名，不是相对路径。 */
export function isRelativeSpecifier(specifier: string): boolean {
  return (
    specifier === "." ||
    specifier === ".." ||
    specifier.startsWith("./") ||
    specifier.startsWith("../")
  );
}

/** 在候选组里找第一个已知文件；`base` 排第一，保留真实 `.js` / `.mjs` 文件的优先权。 */
function firstKnown(candidates: readonly string[], files: ReadonlySet<string>): string | null {
  for (const candidate of candidates) {
    if (files.has(candidate)) {
      return candidate;
    }
  }
  return null;
}

/** 仅用于“目标存在但被声明文件过滤”的证据分类；运行期图仍用默认候选组。 */
function declarationCandidates(suffix: string, stripped: string): string[] {
  if (suffix === ".mjs") {
    return [`${stripped}.d.mts`];
  }
  if (suffix === ".cjs") {
    return [`${stripped}.d.cts`];
  }
  if (suffix === ".js" || suffix === ".jsx") {
    return [`${stripped}.d.ts`];
  }
  if (suffix === "") {
    return [
      `${stripped}.d.ts`,
      `${stripped}.d.mts`,
      `${stripped}.d.cts`,
      `${stripped}/index.d.ts`,
      `${stripped}/index.d.mts`,
      `${stripped}/index.d.cts`,
    ];
  }
  return [];
}

/**
 * 解析相对说明符到已知文件。
 *
 * 候选按 NodeNext 的说明符后缀分派；原路径始终排第一，因为清单里可能真有 `.js` /
 * `.mjs` 文件，只有它不存在时才把 JS 后缀映射回 TS 源码。无后缀说明符保留历史行为：
 * 同时尝试 `.ts` / `.tsx` / `.mts` / `.cts` 与对应的 `index` 文件。
 * @param from - 发起引用的仓内相对路径
 * @param specifier - 源码里的说明符
 * @param files - 已知文件清单（仓内相对路径）
 * @param includeDeclarations - 为 true 时追加 `.d.ts` / `.d.mts` / `.d.cts` 候选，只用于“目标存在但被声明文件过滤”的证据分类
 * @returns 命中的路径；非相对说明符或解析不到时为 null
 */
export function resolveRelativeSpecifier(
  from: string,
  specifier: string,
  files: ReadonlySet<string>,
  includeDeclarations = false,
): string | null {
  if (!isRelativeSpecifier(specifier)) {
    return null;
  }
  const specifierPath = specifier.replace(QUERY, "");
  const base = path.posix.join(path.posix.dirname(from), specifierPath);
  const suffix = path.posix.extname(base);
  const stripped = base.replace(JS_SUFFIX, "");
  const withDeclarations = (candidates: readonly string[]): readonly string[] =>
    includeDeclarations ? [...candidates, ...declarationCandidates(suffix, stripped)] : candidates;

  if (suffix === ".js") {
    return firstKnown(withDeclarations([base, `${stripped}.ts`, `${stripped}.tsx`]), files);
  }
  if (suffix === ".jsx") {
    return firstKnown(withDeclarations([base, `${stripped}.tsx`]), files);
  }
  if (suffix === ".mjs") {
    return firstKnown(withDeclarations([base, `${stripped}.mts`]), files);
  }
  if (suffix === ".cjs") {
    return firstKnown(withDeclarations([base, `${stripped}.cts`]), files);
  }
  if (suffix === ".ts" || suffix === ".tsx" || suffix === ".mts" || suffix === ".cts") {
    return files.has(base) ? base : null;
  }
  if (suffix !== "") {
    // 未知扩展名（.json / .css / .wasm 等）不是 TS 模块，原路径存在则返回，否则不猜。
    return files.has(base) ? base : null;
  }
  return firstKnown(
    withDeclarations([
      base,
      `${base}.ts`,
      `${base}.tsx`,
      `${base}.mts`,
      `${base}.cts`,
      `${base}/index.ts`,
      `${base}/index.tsx`,
      `${base}/index.mts`,
      `${base}/index.cts`,
    ]),
    files,
  );
}
