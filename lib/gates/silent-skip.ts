// lib/gates/silent-skip.ts —— 静默跳过。
//
// 测试不得静默跳过：skip / todo / only / 条件挂起 / skipIf 都是「没用例也报绿」的入口。
// 用户口径是严格执行：源码不再出现 skipIf，平台门控移到 vitest 配置层表达。
//
// `skip:` 选项只认**调用实参里的对象字面量**。早期按行正则判，把 `skip: boolean` 这类形参
// 与 `skip: ReadonlySet<string>` 这类解构默认值也判成跳过（dsh-dir-prep-organize/host.ts:1170、
// dsh-ocr-review/lib/provider-projection.ts:244 都是假红）。跳过语义只存在于用例注册的实参里，
// 所以这一条走 AST；其余几种是纯字形，留在逐行扫描。

import { walkAst } from "../ast-walk.ts";
import { isRecord } from "../record.ts";
import {
  arrayOf,
  languageOf,
  lineOfNode,
  nodeAt,
  parseProgram,
  textOf,
  typeOf,
} from "./ast-utils.ts";
import { fixturesNote, splitFixtures, waiverUse, waivedNote } from "./exempt.ts";
import { parseFailureIssue } from "./parse-failure.ts";
import { lineField, lineKey, linesOf, stripNonCode } from "./text.ts";

import type { AstNode } from "./ast-utils.ts";
import type { GateContext, GateFacts, GateIssue, GateResult } from "./types.ts";

const TITLE = "静默跳过";
const SOURCE = /\.(?:ts|tsx|mts|cts|js|mjs|cjs)$/u;
/** 纯字形形态：这些名字出现即意味着一条用例被挂起或收窄。 */
const SUSPECT = [
  { name: ".skip", pattern: /\b(?:it|test|describe|suite|context)(?:\.[\w$]+)*\.skip\s*\(/u },
  { name: "context.skip", pattern: /\bcontext\.skip\s*\(/u },
  { name: ".todo", pattern: /\b(?:it|test|describe)(?:\.[\w$]+)*\.todo\s*\(/u },
  { name: ".only", pattern: /\b(?:it|test|describe)(?:\.[\w$]+)*\.only\s*\(/u },
  { name: "skipIf", pattern: /\b(?:skipIf|runIf)\s*\(/u },
  { name: "x-prefix", pattern: /\b(?:xit|xtest|xdescribe)\s*\(/u },
];
/** 门禁自身与门禁脚本不算被测面。 */
const SELF = "lib/gates/";
const SELF_SCRIPT = "scripts/gates";
/** 对象字面量里表示跳过的键名。 */
const SKIP_KEY = "skip";
/** 走 AST 的那一类。 */
const OPTION_SKIP = "option.skip";

/** 一处可疑调用：命中哪一类、在第几行。 */
interface SkipHit {
  readonly name: string;
  readonly line: number | undefined;
}

/** 单文件扫描结果：命中列表与「解析失败」。 */
export type SilentSkipScan =
  | { readonly hits: readonly SkipHit[]; readonly parseFailed: false; readonly error: null }
  | { readonly hits: readonly SkipHit[]; readonly parseFailed: true; readonly error: string };

/** 按节点类型读一个记录节点；不是记录时为 null。 */
function recordOf(value: unknown): AstNode | null {
  return isRecord(value) ? value : null;
}

/** 属性键名：标识符读 name，字符串/数字字面量读 value。 */
function keyNameOf(node: AstNode): string {
  return textOf(node, "name") ?? textOf(node, "value") ?? "";
}

/** 一条 `skip:` 属性是否生效（`skip: false` 是显式不禁用，不算跳过）。 */
function isActiveSkipProperty(property: AstNode): boolean {
  if (typeOf(property) !== "Property") {
    return false;
  }
  const key = nodeAt(property, "key");
  const value = nodeAt(property, "value");
  if (key === null || value === null || keyNameOf(key) !== SKIP_KEY) {
    return false;
  }
  return value["value"] !== false;
}

/** 对象字面量里有没有生效的 `skip:` 开关。 */
function hasSkipProperty(object: AstNode): boolean {
  return arrayOf(object, "properties").some((raw) => {
    const property = recordOf(raw);
    return property !== null && isActiveSkipProperty(property);
  });
}

/** 排序键：未知行号按 0 排在最前，不伪装成第 1 行。 */
function lineKeyOf(hit: SkipHit): number {
  return hit.line ?? 0;
}

/** 按行号稳定排序；未知行号的命中仍保留，不能被排序丢掉。 */
function sortedHits(hits: readonly SkipHit[]): SkipHit[] {
  return [...hits].toSorted((left, right) => lineKeyOf(left) - lineKeyOf(right));
}

/** 只把**调用实参**里的对象字面量算作 skip 选项：形参、解构默认值都在别处。 */
function optionSkipLines(ast: AstNode, code: string): (number | undefined)[] {
  const lines: (number | undefined)[] = [];
  walkAst(ast, (node) => {
    if (typeOf(node) === "CallExpression") {
      for (const raw of arrayOf(node, "arguments")) {
        const argument = recordOf(raw);
        if (
          argument !== null &&
          typeOf(argument) === "ObjectExpression" &&
          hasSkipProperty(argument)
        ) {
          lines.push(lineOfNode(code, argument));
        }
      }
    }
    // false：继续遍历。walkAst 返回 true 会短路整次遍历。
    return false;
  });
  return lines;
}

/**
 * 扫描一个文件的静默跳过形态。
 * @param source - 文件正文
 * @param file - 仓内相对路径（决定解析语言）
 * @param parseAst - 注入的解析器
 * @returns 命中列表与「解析失败」标志
 */
export function scanSilentSkip(
  source: string,
  file: string,
  parseAst: GateContext["parseAst"],
): SilentSkipScan {
  const hits: SkipHit[] = [];
  for (const [index, line] of linesOf(stripNonCode(source)).entries()) {
    for (const suspect of SUSPECT) {
      if (suspect.pattern.test(line)) {
        hits.push({ name: suspect.name, line: index + 1 });
      }
    }
  }
  const parsed = parseProgram(parseAst, source, languageOf(file));
  if (!parsed.ok) {
    return {
      hits: sortedHits(hits),
      parseFailed: true,
      error: parsed.error,
    };
  }
  for (const line of optionSkipLines(parsed.ast, source)) {
    hits.push({ name: OPTION_SKIP, line });
  }
  return {
    hits: sortedHits(hits),
    parseFailed: false,
    error: null,
  };
}

/** 一个文件的命中折成 issue 并累加分类计数。
 *  gates-allow 免掉的命中不产 issue，但**仍进分类计数**：跳过语义确实存在于源码里，
 *  报告不该因为一处豁免就假装那行没写过 skip。免掉的条数另记在 facts.waived。
 *  @param source - 原始源码（理由写在注释里；stripComments 之后的副本里没有它）
 *  @returns 未豁免的 issue 与被免掉的条数 */
function collectFile(
  ctx: GateContext,
  file: string,
  source: string,
  scan: SilentSkipScan,
  counts: Record<string, number>,
): { readonly issues: readonly GateIssue[]; readonly waived: number } {
  const issues: GateIssue[] = [];
  let waived = 0;
  for (const hit of scan.hits) {
    counts[hit.name] = (counts[hit.name] ?? 0) + 1;
    if (hit.line !== undefined && waiverUse(ctx, file, linesOf(source), hit.line, "silent-skip")) {
      waived += 1;
    } else {
      issues.push({
        id: `skip:${file}:${lineKey(hit.line)}:${hit.name}`,
        file,
        ...lineField(hit.line),
        message: `测试不得静默跳过（${hit.name}）`,
      });
    }
  }
  return { issues, waived };
}

/**
 * 运行 静默跳过。
 * @param ctx - 门禁上下文
 * @returns 结果
 */
export async function runSilentSkip(ctx: GateContext): Promise<GateResult> {
  const counts: Record<string, number> = {};
  const candidates = ctx.files.filter(
    (file) => SOURCE.test(file) && !file.startsWith(SELF) && !file.startsWith(SELF_SCRIPT),
  );
  // 夹具文件整份都是故意写坏的样本，不进扫描面；剔掉的数量要记账，不能无声消失。
  const fixtures = splitFixtures(candidates, ctx.config.fixtures);
  const perFile = await Promise.all(
    fixtures.kept.map(async (file) => {
      const source = await ctx.read(file).catch(() => null);
      return {
        file,
        source,
        scan: source === null ? null : scanSilentSkip(source, file, ctx.parseAst),
      };
    }),
  );
  const issues: GateIssue[] = [];
  let waived = 0;
  let unreadable = 0;
  for (const { file, source, scan } of perFile) {
    if (scan === null || source === null) {
      unreadable += 1;
    } else {
      const collected = collectFile(ctx, file, source, scan, counts);
      issues.push(...collected.issues);
      waived += collected.waived;
      if (scan.parseFailed) {
        unreadable += 1;
        issues.push(parseFailureIssue(file, scan.error));
      }
    }
  }
  const extraFacts = {
    ...(waived > 0 ? { waived } : {}),
    ...(fixtures.count > 0 ? { fixtures: fixtures.count } : {}),
  };
  const facts: GateFacts = { ...counts, errors: issues.length, unreadable, ...extraFacts };
  return {
    id: "silent-skip",
    title: TITLE,
    blocking: true,
    issues,
    notes: [
      `静态命中 ${String(issues.length)} 处；实际 skipped/focused 数量由 全量测试 的测试汇总另行报告`,
      ...(unreadable === 0 ? [] : [`${String(unreadable)} 个文件读不到或解析失败，本次扫描不完整`]),
      ...(waived > 0 ? [waivedNote(waived)] : []),
      ...(fixtures.count > 0 ? [fixturesNote(fixtures.count)] : []),
    ],
    counts,
    facts,
    ...(unreadable === 0 ? {} : { status: "no-evidence" as const }),
  };
}
