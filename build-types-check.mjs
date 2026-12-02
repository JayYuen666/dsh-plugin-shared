#!/usr/bin/env node
/// <reference types="node" />
// 规范化并校验 dist/types 的声明产物：先改写，再验残余。
//
// 为什么有改写这半步：本包模块之间此前互不引用，声明里不会出现相对 `.ts` 形式的模块说明符；构建编排
// 模块（lib/build-*.ts）互相引用后，tsc 的声明产物会把 `./build-artifacts.ts` 原样抄进
// .d.ts，而包里没有那个文件（只有同名 .d.ts）——消费方解析类型声明时 ERR_MODULE_NOT_FOUND。
// 改写代码与各消费方 build-types.mjs 同源：lib/build-types.ts 的 canonicalizeDeclarationSpecifiers。
//
// 为什么改写之后还要校验：改写规则锚在句法位置上，rolldown/tsc 改了声明写法时可能整段
// 不命中——那时漏改的 `.ts` 引入必须被这道检查报出来，而不是就这么发布出去。
// `rewriteRelativeImportExtensions` 的主战场是 JS 产物，声明阶段是否同步重写取决于
// tsc 的版本行为，不能依赖它。
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { maskNonCode } from "./lib/build-artifacts.ts";
import { canonicalizeDeclarationSpecifiers, listDeclarations } from "./lib/build-types.ts";
import { isEnoent } from "./lib/errors.ts";

const typesDir = path.join(import.meta.dirname, "dist", "types");

// 声明里的相对说明符只出现在 from/import 的引号串中；`from "./x.ts"`、`export * from "../y.mts"`、
// `import("./z.cts")` 三种形态都收进同一条规则。
const RESIDUAL_SPECIFIER =
  /(?:from\s*|import\s*\(\s*)(?<quote>["'])(?<specifier>\.\.?\/[^"']*\.(?:ts|mts|cts))\k<quote>/gu;

// 目录遍历复用 lib/build-types.ts 的 listDeclarations：本文件原先自己写了一份同形递归，
// 两边的「哪些文件算声明」一旦漂移，改写面与校验面就会各看一份清单——漏改的文件正好绕过校验。
// 它产出的是相对路径（`/` 分隔），这里立刻拼回绝对路径。
// 目录整片缺失（先跑了 build-clean、或 tsc 那两步没跑）在此折成空清单：缺目录时 listDeclarations
// 会抛 ENOENT，脚本只剩一条裸 Node 栈，读不出这是哪一步没产出。空清单一律走下面那条判红。
// .catch(…) 换成 try/catch：catch 形参在上一种写法里必须挂一段行内 JSDoc 才不丢类型，
// 而那段注释本身就撞 no-inline-comments。语义一样，两种失败形态分开写更直白。
let found;
try {
  found = await listDeclarations(typesDir, "");
} catch (error) {
  if (!isEnoent(error)) {
    throw error;
  }
  found = [];
}
const files = found.map((file) => path.join(typesDir, file));
// 空清单不是「校验通过」：dist/types 一个 .d.ts 都没有时，下面那条 offenders 判据恒为空，
// 于是脚本打印「校验通过」并退 0，而消费方拿到的是一个没有类型面的包。tsc 那两步写空、
// 或输出目录被改名都会落到这一态，判据必须自己把它判红。
if (files.length === 0) {
  console.error(`dist/types 没有任何 .d.ts（${typesDir}）：tsc 那两步没产出声明，或输出目录被改名`);
  process.exitCode = 1;
}
await Promise.all(
  files.map(async (file) => {
    const content = await readFile(file, "utf8");
    const rewritten = canonicalizeDeclarationSpecifiers(content);
    if (rewritten !== content) {
      await writeFile(file, rewritten, "utf8");
    }
  }),
);
const inspected = await Promise.all(
  files.map(async (file) => {
    const content = await readFile(file, "utf8");
    // 注释与字面量类型里的 `from "./x.ts"` 是示例而不是模块说明符；改写与残余校验都只看
    // 正文位置（与 canonicalizeDeclarationSpecifiers 同一份遮蔽口径）。
    const masked = maskNonCode(content);
    const residuals = Array.from(content.matchAll(RESIDUAL_SPECIFIER), (match) => {
      const { quote, specifier } = match.groups;
      const quoteAt = match.index + match[0].lastIndexOf(specifier) - 1;
      return masked.charAt(quoteAt) === quote ? specifier : null;
    }).filter((specifier) => specifier !== null);
    return {
      file: path.relative(import.meta.dirname, file),
      residuals,
    };
  }),
);

const offenders = inspected.filter(({ residuals }) => residuals.length > 0);
if (offenders.length > 0) {
  console.error("dist/types 存在残留 .ts 系说明符的声明文件：");
  for (const { file, residuals } of offenders) {
    console.error("文件:", file);
    for (const residual of residuals) {
      console.error("说明符:", residual);
    }
  }
  process.exitCode = 1;
} else if (files.length > 0) {
  console.info("dist/types 声明说明符校验通过");
}
