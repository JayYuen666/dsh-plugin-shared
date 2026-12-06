// lib/gates/secrets.ts —— 密钥。
//
// 三条：真实密钥不入库、运行期 .env* 不进 git、*.sample 的密钥必须是占位。
// 命中的值一律不回显——报告里只写规则名，避免门禁自己把密钥带进 CI 日志。

import { fixturesNote, splitFixtures, waiverUse, waivedNote } from "./exempt.ts";
import { linesOf } from "./text.ts";

import type { GateContext, GateIssue, GateResult } from "./types.ts";

const TITLE = "密钥";

const SCAN = /\.(?:ts|tsx|mts|cts|js|mjs|cjs|json|yml|yaml|md|py|toml|txt|sh)$/u;
const PRIVATE_KEY = /-----BEGIN [A-Z ]*PRIVATE KEY-----/u;
const AWS_KEY = /\bAKIA[0-9A-Z]{16}\b/u;
const GITHUB_TOKEN = /\bgh[pousr]_[A-Za-z0-9]{30,}\b/u;
const GOOGLE_KEY = /\bAIza[\w-]{35}\b/u;
const SLACK_TOKEN = /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/u;
const URL_CREDENTIAL =
  /(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis):\/\/[^\s:@/]+:[^\s:@/]+@/iu;
const ASSIGNED_SECRET =
  /(?:password|passwd|secret|api[_-]?key|access[_-]?key|auth[_-]?token|client[_-]?secret)\s*[:=]\s*["'](?<value>[^"']{12,})["']/iu;
const PLACEHOLDER =
  /^(?:<.*>|\$\{.*\}|x{3,}|your[_-]|changeme|change-me|example|placeholder|dummy|test|todo|none|null|undefined|sample)/iu;
const IDENTIFIER = /^[A-Za-z_]\w*$/u;
const SAMPLE_SEPARATOR = /[#\s]/u;
const SAMPLE = /\.(?:sample|example|template)$/u;

/** 一条行内密钥规则：命中就报 issue，顺序即 issue 顺序。 */
interface Rule {
  readonly pattern: RegExp;
  readonly id: string;
  readonly message: string;
}

/** 无捕获组的整行规则，按此顺序判定。 */
const RULES: readonly Rule[] = [
  { pattern: PRIVATE_KEY, id: "private-key", message: "私钥块不得入库" },
  { pattern: AWS_KEY, id: "aws-key", message: "AWS access key 不得入库" },
  { pattern: GITHUB_TOKEN, id: "github-token", message: "GitHub token 不得入库" },
  { pattern: GOOGLE_KEY, id: "google-key", message: "Google API key 不得入库" },
  { pattern: SLACK_TOKEN, id: "slack-token", message: "Slack token 不得入库" },
  { pattern: URL_CREDENTIAL, id: "url-credential", message: "连接串内嵌凭据不得入库" },
];

/** 值是否是占位符。 */
function isPlaceholder(value: string): boolean {
  return PLACEHOLDER.test(value.trim());
}

/** 运行期环境文件（不是样例）。 */
function isRuntimeEnv(file: string): boolean {
  const name = file.slice(file.lastIndexOf("/") + 1);
  return (
    name === ".env" || (name.startsWith(".env.") && !SAMPLE.test(name) && !name.endsWith(".md"))
  );
}

/** 造一条带行号的 issue。 */
function issueOf(id: string, file: string, lineNumber: number, message: string): GateIssue {
  return { id: `${id}:${file}:${String(lineNumber)}`, file, line: lineNumber, message };
}

/** 赋值的密钥字面量不是占位。 */
function assignedIssueOf(file: string, lineNumber: number, line: string): GateIssue | null {
  const value = ASSIGNED_SECRET.exec(line)?.groups?.["value"] ?? "";
  if (value.length === 0 || isPlaceholder(value)) {
    return null;
  }
  return issueOf("assigned-secret", file, lineNumber, "赋值的密钥字面量不得入库（值不回显）");
}

/**
 * 样例赋值行的值；不是 `KEY=VALUE` 形状时为 null。
 * 与原正则等价：键是标识符、值不含空白与 '#'（带注释的行整行不匹配）。
 * @param line - 单行文本
 * @returns 值（可能为空串）或 null
 */
function sampleValueOf(line: string): string | null {
  const separator = line.indexOf("=");
  if (separator === -1 || !IDENTIFIER.test(line.slice(0, separator).trim())) {
    return null;
  }
  const value = line.slice(separator + 1).trim();
  return SAMPLE_SEPARATOR.test(value) ? null : value;
}

/** 样例文件的密钥值必须是明确占位。 */
function sampleIssueOf(file: string, lineNumber: number, line: string): GateIssue | null {
  const value = sampleValueOf(line) ?? "";
  if (value.length === 0 || isPlaceholder(value)) {
    return null;
  }
  return issueOf("sample-value", file, lineNumber, "样例文件的密钥值不是明确占位（值不回显）");
}

/** 去注释扫描的跨行状态：块注释与字符串引号互斥。 */
interface CodeState {
  readonly block: boolean;
  readonly quote: string | null;
}

/** 走一步的结果：输出的字符、前进的字符数与下一步的状态。 */
interface StripStep {
  readonly text: string;
  readonly skip: number;
  readonly state: CodeState;
}

/** 模板串：唯一允许跨行的引号。 */
const TEMPLATE = "`";

/** 引号字符（模板串与两种引号）。 */
const QUOTES = new Set(['"', "'", TEMPLATE]);

/** 块注释里的一步：星号加斜杠收尾，其余换成空格。 */
function blockStep(char: string, next: string, state: CodeState): StripStep {
  const closed = char === "*" && next === "/";
  return {
    text: closed ? "  " : " ",
    skip: closed ? 2 : 1,
    state: { block: !closed, quote: state.quote },
  };
}

/** 字符串字面量里的一步：反斜杠转义与闭合引号各判一次。 */
function quoteStep(char: string, previous: string | null, state: CodeState): StripStep {
  const closed = char === state.quote && previous !== "\\";
  return { text: char, skip: 1, state: { block: false, quote: closed ? null : state.quote } };
}

/** 代码态的一步：注释起点进入对应态，引号进入字符串态，其余原样输出。 */
function codeStep(line: string, at: number, state: CodeState): StripStep {
  const char = line.charAt(at);
  const next = line.charAt(at + 1);
  if (char === "/" && next === "*") {
    return { text: "  ", skip: 2, state: { block: true, quote: null } };
  }
  if (char === "/" && next === "/") {
    return { text: " ".repeat(line.length - at), skip: line.length - at, state };
  }
  return { text: char, skip: 1, state: { block: false, quote: QUOTES.has(char) ? char : null } };
}

/** 按当前状态走一步。 */
function step(line: string, at: number, state: CodeState): StripStep {
  if (state.block) {
    return blockStep(line.charAt(at), line.charAt(at + 1), state);
  }
  if (state.quote !== null) {
    return quoteStep(line.charAt(at), at === 0 ? null : line.charAt(at - 1), state);
  }
  return codeStep(line, at, state);
}

/**
 * 去掉一行里的注释，长度与换行位置不变。
 * 字符串里的 `//`、`/*` 不算注释起点——`postgres://user:pass@host` 这类连接串
 * 因此仍能被 URL 凭据规则看到，而注释里的示例不会被当成真密钥。
 * 普通引号的未闭合在行末复位（正则里的引号不该把状态带到下一行），模板串才跨行。
 * @param line - 单行文本
 * @param start - 进入本行时的状态（块注释、未闭合引号）
 * @returns 去注释后的行文本与下一行的状态
 */
function stripLineComments(
  line: string,
  start: CodeState,
): { readonly text: string; readonly state: CodeState } {
  let text = "";
  let index = 0;
  let current = start;
  while (index < line.length) {
    const moved = step(line, index, current);
    text += moved.text;
    index += moved.skip;
    ({ state: current } = moved);
  }
  const carried = current.quote === TEMPLATE ? current : { block: current.block, quote: null };
  return { text, state: carried };
}

/** 一行上的全部 issue，以及这一行是否被 gates-allow 免掉。 */
function lineIssues(
  ctx: GateContext,
  file: string,
  lineNumber: number,
  lines: readonly string[],
  code: string,
): { readonly issues: readonly GateIssue[]; readonly waived: boolean } {
  // 豁免看原始行（理由写在注释里，可能在命中行或紧邻上一行），
  // 密钥规则看去注释但保留字符串的行（注释里的示例不算，连接串里的凭据算）。
  // 先算命中再判豁免：没有命中的注释行不能被记成「豁免了一条」。
  const found = RULES.map((rule) =>
    rule.pattern.test(code) ? issueOf(rule.id, file, lineNumber, rule.message) : null,
  ).filter((issue): issue is GateIssue => issue !== null);
  const assigned = assignedIssueOf(file, lineNumber, code);
  if (assigned !== null) {
    found.push(assigned);
  }
  if (SAMPLE.test(file)) {
    const sample = sampleIssueOf(file, lineNumber, code);
    if (sample !== null) {
      found.push(sample);
    }
  }
  if (found.length > 0 && waiverUse(ctx, file, lines, lineNumber, "secrets")) {
    return { issues: [], waived: true };
  }
  return { issues: found, waived: false };
}

/** 一个文件正文的扫描结果：issue 与被 gates-allow 免掉的条数。 */
interface SourceScan {
  readonly issues: readonly GateIssue[];
  readonly waived: number;
}

/** 一个文件正文里的全部 issue：原始行与去注释行都按同一行号对齐。 */
function lineIssuesOfSource(ctx: GateContext, file: string, source: string): SourceScan {
  const lines = linesOf(source);
  let state: CodeState = { block: false, quote: null };
  const code = lines.map((line) => {
    const stripped = stripLineComments(line, state);
    ({ state } = stripped);
    return stripped.text;
  });
  const issues: GateIssue[] = [];
  let waived = 0;
  for (const [index, codeLine] of code.entries()) {
    const found = lineIssues(ctx, file, index + 1, lines, codeLine);
    issues.push(...found.issues);
    waived += found.waived ? 1 : 0;
  }
  return { issues, waived };
}

/** 一个文件的扫描结果。 */
interface FileScan {
  readonly issues: readonly GateIssue[];
  /** 样例文件且读成功时为 true——notes 里要记一笔「已检查占位」。 */
  readonly sampleChecked: boolean;
  /** 本文件里被 gates-allow 免掉的行数。 */
  readonly waived: number;
}

/** 扫一个文件；不可扫描、读失败都给空结果。 */
async function scanFile(ctx: GateContext, file: string): Promise<FileScan> {
  const skipped = { issues: [], sampleChecked: false, waived: 0 };
  if (file.startsWith("lib/gates/") || file.startsWith("scripts/gates")) {
    return skipped;
  }
  if (isRuntimeEnv(file)) {
    return {
      issues: [{ id: `runtime-env:${file}`, file, message: "运行期 .env* 不得进 git" }],
      sampleChecked: false,
      waived: 0,
    };
  }
  if (!SCAN.test(file) && !SAMPLE.test(file)) {
    return skipped;
  }
  const source = await ctx.read(file).catch(() => null);
  if (source === null) {
    // 扫描面内的源码读不到：不能当成「没有密钥」，也不能安静跳过。
    return {
      issues: [
        {
          id: `no-evidence:read:${file}`,
          file,
          message: "读不到源码，本次密钥扫描不完整",
        },
      ],
      sampleChecked: false,
      waived: 0,
    };
  }
  const body = lineIssuesOfSource(ctx, file, source);
  return { issues: body.issues, sampleChecked: SAMPLE.test(file), waived: body.waived };
}

/**
 * 运行 密钥。
 * @param ctx - 门禁上下文
 * @returns 结果
 */
export async function runSecrets(ctx: GateContext): Promise<GateResult> {
  // 夹具文件整份都是故意写坏的样本，不进扫描面；剔掉的数量要记账，不能无声消失。
  const fixtures = splitFixtures(ctx.files, ctx.config.fixtures);
  const scans = await Promise.all(fixtures.kept.map((file) => scanFile(ctx, file)));
  const issues = scans.flatMap((scan) => [...scan.issues]);
  const waived = scans.reduce((total, scan) => total + scan.waived, 0);
  const notes = fixtures.kept.flatMap((file, index) =>
    scans[index]?.sampleChecked === true ? [`已检查样例文件 ${file} 的占位`] : [],
  );
  notes.push(
    `扫描 ${String(fixtures.kept.length)} 个文件（跟踪面 + 未忽略的未跟踪面）；运行期 .env* 以同一份清单为准`,
  );
  // 两条照会都只在确有发生时出现：零豁免的仓，report 与改动前逐字节相同。
  if (waived > 0) {
    notes.push(waivedNote(waived));
  }
  if (fixtures.count > 0) {
    notes.push(fixturesNote(fixtures.count));
  }
  return {
    id: "secrets",
    title: TITLE,
    blocking: true,
    issues,
    notes,
    facts: {
      files: fixtures.kept.length,
      errors: issues.length,
      ...(waived > 0 ? { waived } : {}),
      ...(fixtures.count > 0 ? { fixtures: fixtures.count } : {}),
    },
  };
}
