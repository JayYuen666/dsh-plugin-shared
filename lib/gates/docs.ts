// lib/gates/docs.ts —— 文档引用。
//
// Markdown 里的相对链接/图片必须落在仓内且真实存在；带 #锚点的还要在目标文档里有对应标题。
// 绝对 URL、mailto、纯锚点不在此门范围内（它们不指向仓库路径）。
// 根相对 `/...` 按仓库根解析（不是 GitHub 的站点根），`//host` 按外部链接跳过；`..` 越出
// 仓库根单独记 escape。`docsInclude` 只接受精确 .md 文件或目录前缀，不展开 glob。
//
// 解析用 markdown-it 的 token，而不是对原文跑行内正则：围栏/缩进代码块、行内代码、HTML
// 注释、转义字符、引用式定义和跨行链接都由解析器先分类，门只处理真正渲染出来的链接与标题。
// 标题 ID 用 github-slugger 的规则（GitHub 页面自己的锚点就是这一套）；显式 HTML id 按
// GitHub sanitizer 的小写 + `user-content-` 规则处理，两种前缀写法都接受。
// 这是报告门（blocking:false）：缺链在正常与 --report 模式都只报，不改变退出码；读不到
// 文档或解析失败才升级为 no-evidence。

import MarkdownIt, { type Token } from "markdown-it";
import GithubSlugger from "github-slugger";
import nodePath from "node:path";

import { fixturesNote, splitFixtures, waiverUse, waivedNote } from "./exempt.ts";
import { linesOf } from "./text.ts";

import type { GateContext, GateIssue, GateResult } from "./types.ts";

const TITLE = "文档引用";
/** docsInclude 里的精确文档只认 `.md`；目录前缀不带这个后缀。 */
const MARKDOWN_DOC = /\.md$/iu;
const SOURCE_BATCH = 8;
const EXTERNAL = /^[a-z][a-z0-9+.-]*:/iu;
const HTML_TAG = /<\s*(?<tag>a|img)\b(?<attrs>[^>]*)>/giu;
const HTML_HEADING = /<h(?<level>[1-6])\b(?<attrs>[^>]*)>(?<inner>[\s\S]*?)<\/h\k<level>\s*>/giu;
const HTML_ATTRIBUTE =
  /(?<name>[:\w-]+)\s*=\s*(?:"(?<double>[^"]*)"|'(?<single>[^']*)'|(?<bare>[^\s"'=<>`]+))/gu;
const HTML_ANCHOR_TAG = /<[a-z][^>]*>/giu;
const HTML_TAG_NAME = /^<(?<name>[a-z][\w-]*)/iu;
const HTML_COMMENT = /<!--[\s\S]*?(?:-->|$)/gu;
const COMMENT_BODY = /[^\n\r\u2028\u2029]/gu;
const HTML_TAG_STRIP = /<[^>]*>/gu;
const LINE_BREAK = /\r\n|[\n\r\u2028\u2029]/gu;
const LINE_ENDING = /\r\n?|[\u2028\u2029]/gu;
const DEFINITION_LINE = /^\s*\[[^\]]+\]:\s*/u;
const INLINE_PREFIX = /\]\(\s*<?$/u;
const HTML_PREFIX = /(?:href|src)\s*=\s*["']?$/iu;
const TRAILING_SLASH = /\/+$/u;
// oxlint-disable-next-line eslint/no-control-regex -- 消息里的控制字符与行分隔符必须转义后再打印
const DISPLAY_CONTROL = /[\u0000-\u001F\u007F-\u009F\u2028\u2029]/gu;
const WHITESPACE = /\s/u;

const md = new MarkdownIt({ html: true });
const { posix } = nodePath;

/** 一个链接/图片目标。行号是 1 起。 */
interface LinkRef {
  readonly raw: string;
  readonly line: number;
}

/** 一条引用的解析结论：直接出问题、待查路径，或无需处理。 */
type Resolution =
  | { readonly kind: "issue"; readonly issue: GateIssue }
  | {
      readonly kind: "path";
      readonly path: string;
      readonly fragment: string;
      readonly raw: string;
      readonly line: number;
      readonly trailingSlash: boolean;
    }
  | { readonly kind: "skip" };

/** 一个 Markdown 标题候选；显式 id 优先于文本 slug。 */
interface HeadingCandidate {
  readonly text: string;
  readonly id: string | null;
}

/** 一个文档文件里的引用问题与被 gates-allow 免掉的条数。 */
interface DocScan {
  readonly issues: readonly GateIssue[];
  readonly waived: number;
}

/** 一次 run 内共享的扫描状态：文件清单、目录索引、锚点缓存与不可读文档去重。 */
interface ScanState {
  readonly known: ReadonlySet<string>;
  readonly directories: ReadonlySet<string>;
  readonly anchorsByDoc: Map<string, Promise<ReadonlySet<string> | null>>;
  readonly unreadableDocs: Set<string>;
}

const SKIP: Resolution = { kind: "skip" };

/** 百分号转义解不开时按原样使用。 */
function decodeTarget(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/** 把 HTML 注释抹成同长度空格，保留换行；防止注释里的链接被当成真实引用。 */
function maskHtmlComments(raw: string): string {
  return raw.replaceAll(HTML_COMMENT, (comment) => comment.replaceAll(COMMENT_BODY, " "));
}

/** 取 HTML 属性值；属性值里的实体按 HTML 规则解码。 */
function attributeValue(attributes: string, name: string): string | null {
  for (const match of attributes.matchAll(HTML_ATTRIBUTE)) {
    if ((match.groups?.["name"] ?? "").toLowerCase() === name) {
      return md.utils.unescapeAll(
        match.groups?.["double"] ?? match.groups?.["single"] ?? match.groups?.["bare"] ?? "",
      );
    }
  }
  return null;
}

/** 去掉 HTML 标签并解码实体；用于 HTML 标题的文本。 */
function htmlText(raw: string): string {
  let text = maskHtmlComments(raw);
  // 单次替换会把 `<scr<script>ipt>` 这类嵌套标签拼回新的 `<script`；循环到稳定，
  // 再删掉残留的尖括号，保证输出里不可能留下可被重新解释的标签片段。
  for (;;) {
    const next = text.replaceAll(HTML_TAG_STRIP, "");
    if (next === text) {
      break;
    }
    text = next;
  }
  return md.utils.unescapeAll(text.replaceAll(/[<>]/gu, ""));
}

/** 行内 token 的纯文本：文本、行内代码、图片 alt；HTML 标签只取可见文本。 */
function inlineText(token: Token): string {
  let text = "";
  for (const child of token.children ?? []) {
    switch (child.type) {
      case "text":
      case "code_inline":
      case "image": {
        text += child.content;
        break;
      }
      case "softbreak":
      case "hardbreak": {
        text += " ";
        break;
      }
      case "html_inline": {
        text += htmlText(child.content);
        break;
      }
      default: {
        break;
      }
    }
  }
  return text;
}

/** 标题 token 的行号（1 起）；没有 map 时退回父 token 的起点。 */
function lineOf(token: Token, fallback?: Token): number {
  const start = token.map?.[0] ?? fallback?.map?.[0] ?? 0;
  return start + 1;
}

/** 从 HTML 片段里找出 `<h1 id=...>` 或 `<h1>文本</h1>` 标题候选。 */
function addHtmlHeadingCandidates(raw: string, into: HeadingCandidate[]): void {
  const masked = maskHtmlComments(raw);
  for (const match of masked.matchAll(HTML_HEADING)) {
    const attributes = match.groups?.["attrs"] ?? "";
    const inner = match.groups?.["inner"] ?? "";
    const id = attributeValue(attributes, "id");
    into.push({ id: id === null || id.length === 0 ? null : id, text: htmlText(inner) });
  }
}

/** 收集任意 HTML 标签上的 id / name：GitHub 会把它们变成可链接锚点。 */
function addHtmlAnchors(raw: string, into: HeadingCandidate[]): void {
  const masked = maskHtmlComments(raw);
  for (const match of masked.matchAll(HTML_ANCHOR_TAG)) {
    const space = match[0].search(WHITESPACE);
    const attributes = space === -1 ? "" : match[0].slice(space);
    const tag = HTML_TAG_NAME.exec(match[0])?.groups?.["name"]?.toLowerCase() ?? "";
    const names = tag === "a" ? (["id", "name"] as const) : (["id"] as const);
    for (const name of names) {
      const value = attributeValue(attributes, name);
      if (value !== null && value.length > 0) {
        into.push({ id: value, text: "" });
      }
    }
  }
}

/** 把 CR / CRLF / Unicode 行分隔符统一成 LF，保证解析器与行号表使用同一套行边界。 */
function normalizeLineEndings(source: string): string {
  return source.replaceAll(LINE_ENDING, "\n");
}

/** 按文档顺序收集 Markdown 标题与 HTML 标题/显式锚点；HTML 注释里的不算。 */
function headingCandidates(tokens: readonly Token[]): HeadingCandidate[] {
  const headings: HeadingCandidate[] = [];
  for (const [index, token] of tokens.entries()) {
    if (token.type === "heading_open") {
      const inline = tokens[index + 1];
      if (inline?.type === "inline") {
        headings.push({ id: null, text: inlineText(inline) });
      }
    } else if (token.type === "html_block") {
      addHtmlHeadingCandidates(token.content, headings);
      addHtmlAnchors(token.content, headings);
    } else if (token.type === "inline") {
      // 只看 markdown-it 判成 html_inline 的子 token；token.content 里还包含行内代码，
      // 直接扫原文会把代码示例里的 `<div id=...>` 当成真锚点。
      for (const child of token.children ?? []) {
        if (child.type === "html_inline") {
          addHtmlAnchors(child.content, headings);
        }
      }
    }
  }
  return headings;
}

/** 一个文档的锚点集合；读不到时返回 null。 */
async function anchorsOf(ctx: GateContext, doc: string): Promise<ReadonlySet<string> | null> {
  let source: string;
  try {
    source = await ctx.read(doc);
  } catch {
    return null;
  }
  const parseSource = normalizeLineEndings(source.startsWith("\uFEFF") ? source.slice(1) : source);
  let tokens: Token[];
  try {
    tokens = md.parse(parseSource, {});
  } catch {
    return null;
  }
  const slugger = new GithubSlugger();
  const anchors = new Set<string>();
  for (const heading of headingCandidates(tokens)) {
    // 有显式 id 的标题仍推进 slugger 的重复计数，但锚点只认 id：GitHub 不会把
    // `<h2 id="Intro">` 再生成一个文本 slug。
    // 显式 id 不参与 github-slugger 的自动 slug 计数；否则任意一个
    // `<div id=...>` 都会推高空字符串的计数，污染后续无文本标题。
    const generated = heading.id === null ? slugger.slug(heading.text) : "";
    if (heading.id !== null) {
      // GitHub 的 sanitizer 会把显式 id 统一小写并加上 `user-content-` 前缀；页面
      // 自身的 permalink 仍用去掉前缀的那一段，所以两种写法都接受。
      const normalized = heading.id.toLowerCase();
      anchors.add(`user-content-${normalized}`);
      anchors.add(normalized);
    } else if (generated.length > 0) {
      anchors.add(generated);
      anchors.add(`user-content-${generated}`);
    }
  }
  return anchors;
}

/** 取一批 HTML 标签里的 a[href] / img[src]；注释已被抹掉。 */
function collectHtmlRefs(raw: string, baseLine: number, into: LinkRef[]): void {
  const masked = maskHtmlComments(raw);
  for (const match of masked.matchAll(HTML_TAG)) {
    const tag = (match.groups?.["tag"] ?? "").toLowerCase();
    const attributes = match.groups?.["attrs"] ?? "";
    const target = attributeValue(attributes, tag === "a" ? "href" : "src");
    if (target !== null && target.length > 0) {
      const before = masked.slice(0, match.index);
      const line = baseLine + (before.match(LINE_BREAK)?.length ?? 0);
      into.push({ line, raw: target });
    }
  }
}

/** 收集一个 inline token 里的链接、图片与内联 HTML 引用。 */
function collectInlineRefs(token: Token, into: LinkRef[]): void {
  for (const child of token.children ?? []) {
    if (child.type === "link_open") {
      const href = child.attrGet("href");
      if (href !== null) {
        into.push({ line: lineOf(child, token), raw: String(href) });
      }
    } else if (child.type === "image") {
      const src = child.attrGet("src");
      if (src !== null) {
        into.push({ line: lineOf(child, token), raw: String(src) });
      }
    } else if (child.type === "html_inline") {
      collectHtmlRefs(child.content, lineOf(child, token), into);
    }
  }
}

/** 收集所有渲染出来的链接/图片；代码块、代码 span、注释与未使用的引用定义不会进来。 */
function collectRefs(tokens: readonly Token[]): LinkRef[] {
  const refs: LinkRef[] = [];
  for (const token of tokens) {
    if (token.type === "html_block") {
      collectHtmlRefs(token.content, lineOf(token), refs);
    } else if (token.type === "inline") {
      collectInlineRefs(token, refs);
    }
  }
  return refs;
}

/** 原文里同一目标的几种等义写法（markdown-it 会把空格转成 `%20`）。 */
function variantsOf(raw: string): string[] {
  const variants = [raw];
  const decoded = decodeTarget(raw);
  if (decoded !== raw) {
    variants.push(decoded);
  }
  if (raw.includes(" ")) {
    variants.push(raw.replaceAll(" ", "%20"));
  }
  if (raw.includes("&")) {
    variants.push(raw.replaceAll("&", "&amp;"));
  }
  return variants;
}

/** 列表最后一个元素；空列表回 undefined。 */
function lastOf(list: readonly number[]): number | undefined {
  return list.at(-1);
}

/** 消息里的原始目标可能带控制字符；转义后再交给 CLI，避免污染终端。 */
function displayValue(value: string): string {
  return value.replaceAll(DISPLAY_CONTROL, (character) => {
    const hex = (character.codePointAt(0) ?? 0).toString(16).padStart(4, "0");
    return `\\u${hex}`;
  });
}

/** 行内 token 的 map 只到段落起点；用原文按出现顺序补回每条引用的实际行号。 */
function locateRefs(source: string, tokens: readonly Token[], refs: readonly LinkRef[]): LinkRef[] {
  const masked = maskHtmlComments(source);
  const lines = masked.split(LINE_BREAK);
  for (const token of tokens) {
    if (token.type === "fence" || token.type === "code_block") {
      const start = token.map?.[0];
      const end = token.map?.[1];
      if (start !== undefined && end !== undefined) {
        for (let index = start; index < end; index += 1) {
          lines[index] = " ".repeat(lines[index]?.length ?? 0);
        }
      }
    }
  }
  return refs.map((ref) => {
    const variants = variantsOf(ref.raw);
    const inline: number[] = [];
    const html: number[] = [];
    const definition: number[] = [];
    const other: number[] = [];
    for (const [index, line] of lines.entries()) {
      for (const variant of variants) {
        const at = line.indexOf(variant);
        if (at !== -1) {
          const prefix = line.slice(0, at);
          if (INLINE_PREFIX.test(prefix)) {
            inline.push(index);
          } else if (HTML_PREFIX.test(prefix)) {
            html.push(index);
          } else if (DEFINITION_LINE.test(line)) {
            definition.push(index);
          } else {
            other.push(index);
          }
          break;
        }
      }
    }
    const after = (index: number): boolean => index >= ref.line - 1;
    const firstAfter = (list: readonly number[]): number | undefined =>
      list.find((index) => after(index));
    // 行内链接优先认 `](target)`；HTML 认 href/src；引用式链接才落到定义行。
    // 同一目标有多份定义时取最后一份（markdown-it 也按最后一份解析）。
    const found =
      firstAfter(inline) ??
      firstAfter(html) ??
      lastOf(definition.filter((index) => after(index))) ??
      firstAfter(other) ??
      lastOf(inline) ??
      lastOf(html) ??
      lastOf(definition) ??
      lastOf(other) ??
      -1;
    if (found === -1) {
      return ref;
    }
    return { line: found + 1, raw: ref.raw };
  });
}

/** 目标路径在仓库里的实际类型；目录索引让目录链接不再靠遍历整个清单。 */
function targetKind(
  target: string,
  files: ReadonlySet<string>,
  directories: ReadonlySet<string>,
): "file" | "directory" | "missing" {
  const lookup =
    target.length > 1 && target.endsWith("/") ? target.replace(TRAILING_SLASH, "") : target;
  if (files.has(lookup)) {
    return "file";
  }
  if (directories.has(lookup)) {
    return "directory";
  }
  return "missing";
}

/** 一条引用的路径解析；根相对按仓根，`..` 越界单独判。 */
function resolveTarget(file: string, ref: LinkRef): Resolution {
  const raw = ref.raw.trim();
  if (raw.length === 0 || raw.startsWith("#") || raw.startsWith("//") || EXTERNAL.test(raw)) {
    return SKIP;
  }
  const hashAt = raw.indexOf("#");
  const beforeHash = hashAt === -1 ? raw : raw.slice(0, hashAt);
  const fragment = hashAt === -1 ? "" : raw.slice(hashAt + 1);
  const queryAt = beforeHash.indexOf("?");
  const targetPath = decodeTarget(queryAt === -1 ? beforeHash : beforeHash.slice(0, queryAt));
  if (targetPath.length === 0) {
    return SKIP;
  }
  const resolved = targetPath.startsWith("/")
    ? posix.normalize(targetPath.slice(1))
    : posix.normalize(posix.join(posix.dirname(file), targetPath));
  if (resolved === ".." || resolved.startsWith("../")) {
    return {
      kind: "issue",
      issue: {
        id: `escape:${file}:${String(ref.line)}:${raw}`,
        file,
        line: ref.line,
        message: `相对链接越出仓库：${displayValue(raw)}`,
      },
    };
  }
  return {
    kind: "path",
    path: resolved,
    fragment: decodeTarget(fragment),
    raw,
    line: ref.line,
    trailingSlash: targetPath.endsWith("/"),
  };
}

/** 文档是否在配置的包含面里；精确 .md 文件或目录前缀，不展开 glob。 */
function included(file: string, patterns: readonly string[]): boolean {
  const lower = file.toLowerCase();
  return patterns.some((pattern) => {
    if (pattern.toLowerCase().endsWith(".md")) {
      return file === pattern;
    }
    return file.startsWith(`${pattern}/`) && lower.endsWith(".md");
  });
}

/** 每个文件的父目录索引（含仓根 `.`）。 */
function directoriesOf(files: readonly string[]): ReadonlySet<string> {
  const directories = new Set<string>(["."]);
  for (const file of files) {
    const parts = file.split("/");
    let directory = "";
    for (let index = 0; index < parts.length - 1; index += 1) {
      const part = parts[index];
      if (part !== undefined) {
        directory = directory.length === 0 ? part : `${directory}/${part}`;
        directories.add(directory);
      }
    }
  }
  return directories;
}

/** 分批并发读源文档：保留输入顺序，同时给文件句柄一个上限。 */
async function mapInBatches<Result>(
  items: readonly string[],
  batchSize: number,
  worker: (item: string) => Promise<Result>,
): Promise<Result[]> {
  const results: Result[] = [];
  for (let start = 0; start < items.length; start += batchSize) {
    const batch = items.slice(start, start + batchSize);
    // oxlint-disable-next-line eslint/no-await-in-loop -- 分批的目的就是限制并发；批次必须串行推进
    results.push(...(await Promise.all(batch.map((item) => worker(item)))));
  }
  return results;
}

/** 读锚点集；同一目标在一次 run 里只读一次。 */
async function anchorsFor(
  ctx: GateContext,
  state: ScanState,
  doc: string,
): Promise<ReadonlySet<string> | null> {
  const cached = state.anchorsByDoc.get(doc);
  if (cached !== undefined) {
    return cached;
  }
  const pending = anchorsOf(ctx, doc);
  state.anchorsByDoc.set(doc, pending);
  return pending;
}

/** 分类一条引用并记账；record 负责 gates-allow 与 issue 顺序。 */
async function inspectRef(
  ctx: GateContext,
  file: string,
  ref: LinkRef,
  state: ScanState,
  record: (issue: GateIssue) => void,
): Promise<void> {
  const resolution = resolveTarget(file, ref);
  if (resolution.kind === "skip") {
    return;
  }
  if (resolution.kind === "issue") {
    record(resolution.issue);
    return;
  }
  const kind = targetKind(resolution.path, state.known, state.directories);
  if (kind === "missing" || (resolution.trailingSlash && kind === "file")) {
    record({
      id: `link-missing:${file}:${String(resolution.line)}:${resolution.raw}`,
      file,
      line: resolution.line,
      message: `链接目标不存在：${displayValue(resolution.raw)}`,
    });
    return;
  }
  if (resolution.fragment.length === 0) {
    return;
  }
  if (kind === "directory") {
    record({
      id: `anchor-target:${file}:${String(resolution.line)}:${resolution.path}:${resolution.fragment}`,
      file,
      line: resolution.line,
      message: `目标不是 Markdown 文档：${displayValue(resolution.path)}`,
    });
    return;
  }
  if (!resolution.path.toLowerCase().endsWith(".md")) {
    return;
  }
  const anchors = await anchorsFor(ctx, state, resolution.path);
  if (anchors === null) {
    if (!state.unreadableDocs.has(resolution.path)) {
      state.unreadableDocs.add(resolution.path);
      record({
        id: `no-evidence:read:${resolution.path}`,
        file: resolution.path,
        message: "读不到锚点目标文档，锚点检查不完整",
      });
    }
    return;
  }
  if (!anchors.has(resolution.fragment)) {
    record({
      id: `anchor:${file}:${String(resolution.line)}:${resolution.path}:${resolution.fragment}`,
      file,
      line: resolution.line,
      message: `目标文档 ${displayValue(resolution.path)} 没有锚点 #${displayValue(resolution.fragment)}（来自 ${displayValue(resolution.raw)}）`,
    });
  }
}

/** 一个文档文件里的全部引用问题；锚点目标按 run 级缓存读取。 */
async function issuesOfFile(ctx: GateContext, file: string, state: ScanState): Promise<DocScan> {
  let source: string;
  try {
    source = await ctx.read(file);
  } catch {
    if (state.unreadableDocs.has(file)) {
      return { issues: [], waived: 0 };
    }
    state.unreadableDocs.add(file);
    return {
      issues: [
        {
          id: `no-evidence:read:${file}`,
          file,
          message: "读不到文档，引用检查不完整",
        },
      ],
      waived: 0,
    };
  }
  const parseSource = normalizeLineEndings(source.startsWith("\uFEFF") ? source.slice(1) : source);
  let tokens: Token[];
  try {
    tokens = md.parse(parseSource, {});
  } catch {
    return {
      issues: [
        {
          id: `no-evidence:parse:${file}`,
          file,
          message: "Markdown 解析失败，引用检查不完整",
        },
      ],
      waived: 0,
    };
  }
  const lines = linesOf(parseSource);
  const refs = locateRefs(parseSource, tokens, collectRefs(tokens));
  const issues: GateIssue[] = [];
  const occurrences = new Map<string, number>();
  let waived = 0;

  const record = (issue: GateIssue): void => {
    if (issue.line !== undefined && waiverUse(ctx, file, lines, issue.line, "docs")) {
      waived += 1;
      return;
    }
    // 同一行可能有两条一模一样的引用；ID 必须能唯一定位，否则外部工具会覆盖。
    const count = (occurrences.get(issue.id) ?? 0) + 1;
    occurrences.set(issue.id, count);
    issues.push(count === 1 ? issue : { ...issue, id: `${issue.id}#${String(count)}` });
  };

  for (const ref of refs) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- 引用按文档顺序处理，issue 顺序必须稳定
    await inspectRef(ctx, file, ref, state, record);
  }
  return { issues, waived };
}

/**
 * 运行 文档引用。
 * @param ctx - 门禁上下文
 * @returns 结果
 */
export async function runDocs(ctx: GateContext): Promise<GateResult> {
  const known = new Set(ctx.files);
  const directories = directoriesOf(ctx.files);
  // 精确声明的文档读不到时必须判无证据：目录替换、文件被删、权限剥除都会让
  // `ctx.files` 里没有它，若只按文件清单过滤就会静默当成「没有文档要检查」。
  const exactDocs = ctx.config.docsInclude.filter(
    (pattern) =>
      MARKDOWN_DOC.test(pattern) &&
      !ctx.files.includes(pattern) &&
      !ctx.files.some((file) => file.startsWith(`${pattern}/`)),
  );
  const unreadable: GateIssue[] = [];
  for (const file of exactDocs) {
    try {
      // oxlint-disable-next-line eslint/no-await-in-loop -- 精确文档数量很少，逐份读才能指名哪一份读不到
      await ctx.read(file);
    } catch {
      unreadable.push({
        id: `no-evidence:read:${file}`,
        file,
        message: `文档读不到：${file}`,
      });
    }
  }
  if (unreadable.length > 0) {
    return {
      id: "docs",
      title: TITLE,
      blocking: false,
      status: "no-evidence",
      issues: unreadable,
      notes: [],
    };
  }
  // 夹具文件整份都是故意写坏的样本，不进扫描面；剔掉的数量要记账，不能无声消失。
  const docs = splitFixtures(
    ctx.files.filter((file) => included(file, ctx.config.docsInclude)),
    ctx.config.fixtures,
  );
  const state: ScanState = {
    known,
    directories,
    anchorsByDoc: new Map<string, Promise<ReadonlySet<string> | null>>(),
    unreadableDocs: new Set<string>(),
  };
  const perFile = await mapInBatches(docs.kept, SOURCE_BATCH, (file) =>
    issuesOfFile(ctx, file, state),
  );
  const issues = perFile.flatMap((scan) => [...scan.issues]);
  const waived = perFile.reduce((total, scan) => total + scan.waived, 0);
  // 文档引用 是报告门（图第 4 节）：文档链接问题要被人看到，但命令本身不因此失败。
  // 两条照会都只在确有发生时出现：零豁免的仓，report 与改动前逐字节相同。
  const extraNotes = [
    ...(waived > 0 ? [waivedNote(waived)] : []),
    ...(docs.count > 0 ? [fixturesNote(docs.count)] : []),
  ];
  const extraFacts = {
    ...(waived > 0 ? { waived } : {}),
    ...(docs.count > 0 ? { fixtures: docs.count } : {}),
  };
  return {
    id: "docs",
    title: TITLE,
    blocking: false,
    issues,
    notes: extraNotes,
    ...(Object.keys(extraFacts).length === 0 ? {} : { facts: extraFacts }),
  };
}

/** GitHub 风格的单个标题 slug；保留前导/尾随空格对应的连字符。 */
export function slugify(text: string): string {
  return new GithubSlugger().slug(text);
}
