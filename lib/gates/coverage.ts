// lib/gates/coverage.ts —— 覆盖率判据（coverage-summary.json + 运行标记）。
//
// 判据：
// ① 必须有 coverage/coverage-run.json，且标记里的报告哈希、输入哈希、目标集与当前
//    工作树一致；标记由 Vitest reporter 在成功跑完且报告落盘后写，失败的运行不会留下它。
// ② 报告必须逐文件描述「仓内全部非测试 TS 源码」（排除 test/config/scripts/生成物/
//    声明文件/gate 引擎），并逐个文件校验计数：安全整数、非负、covered <= total。
// ③ 顶层 total 必须等于逐文件求和；没有逐文件条目、仓外路径、幽灵文件、已删除文件、
//    非目标文件都判无证据，不把损坏的报告折成一句提示后继续读数。
// ④ 行 / 语句 / 函数 / 分支四项各自 100%；单文件 0/0 合法，全仓总量 0 判红。
//
// 为什么不再用 mtime：mtime 只能证明「文件比报告新/旧」，不能证明报告来自本次运行；
// 内容哈希 + 运行标记才能同时挡住「旧报告」「失败测试留下旧报告」「mtime 相等」。
// 也不判百分比：istanbul 的 pct 向下取整、分母 0 时给 100，判据只比原始计数。

import { createHash } from "node:crypto";
import path from "node:path";

import { digestCoverageInputs, COVERAGE_MARKER } from "./coverage-marker.ts";
import { normalizeRepoPath } from "./coverage-scope.ts";

import type { GateContext, GateFacts, GateIssue, GateResult } from "./types.ts";

const TITLE = "覆盖率";
const SUMMARY = "coverage/coverage-summary.json";
const NO_EVIDENCE = "no-evidence";
const LEADING_DOT_SLASH = /^\.\//u;
const TRAILING_SLASHES = /\/+$/u;
const SHA256_HEX = /^[0-9a-f]{64}$/u;
/** 必须各自完整的四项：键是 summary 里的字段名，值是对外显示的中文名。 */
const METRICS = [
  ["lines", "行"],
  ["statements", "语句"],
  ["functions", "函数"],
  ["branches", "分支"],
] as const;
/** 问题 id 的分类前缀：渲染「未达 100% 的项」时要剥掉它们只留中文指标名。 */
const ISSUE_PREFIX = /^(?:below|empty):/u;
/** 兜底读数：只在 metricMapOf 已保证四项都在时被 v8 的静态分析用到。 */
const ZERO_METRIC: Metric = { total: 0, covered: 0 };

/** 一项指标的原始计数（只有这两位数参与判定）。 */
interface Metric {
  readonly total: number;
  readonly covered: number;
}

/** 一项指标在 METRICS 里的登记项：名字、中文标签与读数。 */
interface MetricReadingEntry {
  readonly name: string;
  readonly label: string;
  readonly reading: MetricReading;
}

/** 一项指标的读数、问题与说明。 */
interface MetricReading {
  readonly total: number;
  readonly covered: number;
  readonly issue: GateIssue | null;
}

/** 运行标记；与 `coverage-marker.ts` 的写出形状逐字段一致。 */
interface RunMarker {
  readonly schema: 1;
  readonly runId: string;
  readonly finishedAt: string;
  readonly reportSha256: string;
  readonly inputSha256: string;
  readonly inputCount: number;
  readonly targets: readonly string[];
}

/** 逐文件校验的失败项。 */
interface CoverageInvalid {
  readonly notes: readonly string[];
  readonly files: number;
  readonly total: number;
}

/** 绝对/相对路径折成仓内路径；仓外绝对路径、`..` 与空路径返回 null。 */
function relativePath(root: string, file: string): string | null {
  const normalizedRoot = root.replaceAll("\\", "/").replace(TRAILING_SLASHES, "") || "/";
  const prefix = normalizedRoot === "/" ? "/" : `${normalizedRoot}/`;
  let normalized = normalizeRepoPath(file);
  if (normalized === normalizedRoot) {
    return null;
  }
  if (normalized.startsWith(prefix)) {
    normalized = normalized.slice(prefix.length);
  } else if (path.posix.isAbsolute(normalized) || path.win32.isAbsolute(normalized)) {
    return null;
  }
  if (normalized.split("/").includes("..")) {
    return null;
  }
  normalized = path.posix.normalize(normalized).replace(LEADING_DOT_SLASH, "");
  // 根前缀之后若还以 `/` 开头（例如 `/root//etc/a.ts`），normalize 会把它留成绝对路径；
  // 这不是仓内相对路径，必须拒绝，否则目标集会混进一个无法按仓根比对的名字。
  if (normalized.startsWith("/") || normalized === "." || normalized.length === 0) {
    return null;
  }
  return normalized;
}

/** 一项指标：只认数字字段，缺一不可（pct 不读，见文件头）。 */
function metricOf(raw: unknown): Metric | null {
  if (typeof raw !== "object" || raw === null) {
    return null;
  }
  const total: unknown = Reflect.get(raw, "total");
  const covered: unknown = Reflect.get(raw, "covered");
  if (typeof total !== "number" || typeof covered !== "number") {
    return null;
  }
  if (!Number.isFinite(total) || !Number.isFinite(covered)) {
    return null;
  }
  return { total, covered };
}

/** 一项计数是否合法：安全整数、非负、covered 不超过 total。 */
function validMetric(metric: Metric): boolean {
  return (
    Number.isSafeInteger(metric.total) &&
    Number.isSafeInteger(metric.covered) &&
    metric.total >= 0 &&
    metric.covered >= 0 &&
    metric.covered <= metric.total
  );
}

/** 单指标的判定：分母为 0 不算通过（istanbul 的 pct 在这一支给 100）。 */
function readingOf(name: string, metric: Metric): MetricReading {
  if (metric.total === 0) {
    return {
      total: 0,
      covered: 0,
      issue: {
        id: `empty:${name}`,
        file: SUMMARY,
        message: `${name}没有可统计的对象：分母 0 的覆盖率不是满分，是没量到`,
      },
    };
  }
  if (metric.covered < metric.total) {
    // 用向下取整到两位，避免 99.999… 被 toFixed 四舍五入成「100.00% 低于 100%」。
    const percent = (Math.floor((metric.covered / metric.total) * 10_000) / 100).toFixed(2);
    return {
      total: metric.total,
      covered: metric.covered,
      issue: {
        id: `below:${name}`,
        file: SUMMARY,
        message: `${name}覆盖 ${String(metric.covered)}/${String(metric.total)}（${percent}%），低于 100%`,
      },
    };
  }
  return { total: metric.total, covered: metric.covered, issue: null };
}

/** 无证据结果的共用形状。 */
function noEvidenceResult(notes: readonly string[], facts: GateFacts): GateResult {
  return {
    id: "coverage",
    title: TITLE,
    blocking: true,
    issues: [],
    notes: [...notes],
    status: NO_EVIDENCE,
    facts,
  };
}

/** 把 total 折成「指标名 → 计数」；缺任一项都算形状不对。 */
function metricMapOf(raw: unknown): Readonly<Record<string, Metric>> | null {
  if (typeof raw !== "object" || raw === null) {
    return null;
  }
  const map: Record<string, Metric> = {};
  for (const [name] of METRICS) {
    const metric = metricOf(Reflect.get(raw, name));
    if (metric === null) {
      return null;
    }
    map[name] = metric;
  }
  return map;
}

/** 解析 summary：顶层 total 与每个文件条目；形状坏只返回 null，细节留给 validate。 */
function parseSummary(
  root: string,
  raw: string,
): {
  readonly total: Readonly<Record<string, Metric>>;
  readonly files: ReadonlyMap<string, Readonly<Record<string, Metric>>>;
  readonly notes: readonly string[];
} | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null) {
    return null;
  }
  const total = metricMapOf(Reflect.get(parsed, "total"));
  if (total === null) {
    return null;
  }
  const files = new Map<string, Readonly<Record<string, Metric>>>();
  const notes: string[] = [];
  for (const [file, value] of Object.entries(parsed)) {
    if (file !== "total") {
      const relative = relativePath(root, file);
      const metrics = relative === null ? null : metricMapOf(value);
      if (relative === null) {
        notes.push(`coverage-summary.json 里有仓外路径：${JSON.stringify(file)}`);
      } else if (metrics === null) {
        notes.push(`coverage-summary.json 的文件条目缺少四项计数：${JSON.stringify(file)}`);
      } else if (files.has(relative)) {
        notes.push(`coverage-summary.json 里同一文件出现多次：${JSON.stringify(relative)}`);
      } else {
        files.set(relative, metrics);
      }
    }
  }
  return { total, files, notes };
}

/** 解析运行标记；形状不合法返回 null。 */
function parseMarker(raw: string): RunMarker | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null) {
    return null;
  }
  const schema: unknown = Reflect.get(parsed, "schema");
  const runId: unknown = Reflect.get(parsed, "runId");
  const finishedAt: unknown = Reflect.get(parsed, "finishedAt");
  const reportSha256: unknown = Reflect.get(parsed, "reportSha256");
  const inputSha256: unknown = Reflect.get(parsed, "inputSha256");
  const inputCount: unknown = Reflect.get(parsed, "inputCount");
  const targets: unknown = Reflect.get(parsed, "targets");
  if (
    schema !== 1 ||
    typeof runId !== "string" ||
    typeof finishedAt !== "string" ||
    typeof reportSha256 !== "string" ||
    !SHA256_HEX.test(reportSha256) ||
    typeof inputSha256 !== "string" ||
    !SHA256_HEX.test(inputSha256) ||
    typeof inputCount !== "number" ||
    !Number.isSafeInteger(inputCount) ||
    inputCount < 0 ||
    !Array.isArray(targets) ||
    !targets.every((target): target is string => typeof target === "string")
  ) {
    return null;
  }
  return { schema, runId, finishedAt, reportSha256, inputSha256, inputCount, targets };
}

/** 两个路径集合是否逐项相同（两边都按字典序）。 */
function sameStrings(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

/** 把逐文件计数求和；调用方已保证每项都合法。 */
function sumMetrics(
  files: ReadonlyMap<string, Readonly<Record<string, Metric>>>,
): Record<string, Metric> {
  const sums: Record<string, Metric> = {};
  for (const [name] of METRICS) {
    let covered = 0;
    let total = 0;
    for (const metrics of files.values()) {
      const metric = metrics[name] ?? ZERO_METRIC;
      covered += metric.covered;
      total += metric.total;
    }
    sums[name] = { covered, total };
  }
  return sums;
}

/** 逐文件校验：目标集、计数合法性、total 与求和的等式。 */
function validateSummary(
  expected: readonly string[],
  parsed: {
    readonly total: Readonly<Record<string, Metric>>;
    readonly files: ReadonlyMap<string, Readonly<Record<string, Metric>>>;
    readonly notes: readonly string[];
  },
): CoverageInvalid {
  const notes = [...parsed.notes];
  if (parsed.files.size === 0) {
    notes.push("coverage-summary.json 没有逐文件条目：total-only 报告不能证明目标源码覆盖面");
  }
  const actual = [...parsed.files.keys()].toSorted();
  const missing = expected.filter((file) => !parsed.files.has(file));
  const extra = actual.filter((file) => !expected.includes(file));
  if (missing.length > 0) {
    notes.push(`报告缺少 ${String(missing.length)} 个目标源码：${missing.slice(0, 5).join("、")}`);
  }
  if (extra.length > 0) {
    notes.push(`报告包含 ${String(extra.length)} 个非目标文件：${extra.slice(0, 5).join("、")}`);
  }
  for (const [file, metrics] of parsed.files) {
    for (const [name] of METRICS) {
      const metric = metrics[name] ?? ZERO_METRIC;
      if (!validMetric(metric)) {
        notes.push(
          `文件 ${file} 的 ${name} 计数不合法：${String(metric.covered)}/${String(metric.total)}`,
        );
      }
    }
  }
  for (const [name] of METRICS) {
    const metric = parsed.total[name] ?? ZERO_METRIC;
    if (!validMetric(metric)) {
      notes.push(`total 的 ${name} 计数不合法：${String(metric.covered)}/${String(metric.total)}`);
    }
  }
  const sums = sumMetrics(parsed.files);
  for (const [name] of METRICS) {
    const total = parsed.total[name] ?? ZERO_METRIC;
    const sum = sums[name] ?? ZERO_METRIC;
    if (total.total !== sum.total || total.covered !== sum.covered) {
      notes.push(
        `total 的 ${name} 与逐文件求和不一致：${String(total.covered)}/${String(total.total)} ≠ ${String(sum.covered)}/${String(sum.total)}`,
      );
    }
  }
  return { notes, files: parsed.files.size, total: expected.length };
}

/** 读一个仓内文件；缺失时返回 null。 */
async function readText(ctx: GateContext, file: string): Promise<string | null> {
  try {
    return await ctx.read(file);
  } catch {
    return null;
  }
}

/** 逐指标渲染一份读数表（facts 与 notes 共用同一口径）。 */
function readingFacts(readings: readonly MetricReadingEntry[]): GateFacts {
  const facts: Record<string, string | number> = { file: SUMMARY };
  for (const { name, reading } of readings) {
    facts[name] = `${String(reading.covered)}/${String(reading.total)}`;
  }
  return facts;
}

/**
 * 运行 覆盖率。
 * @param ctx - 门禁上下文
 * @returns 结果
 */
export async function runCoverage(ctx: GateContext): Promise<GateResult> {
  const raw = await readText(ctx, SUMMARY);
  if (raw === null) {
    return noEvidenceResult(["没有 coverage/coverage-summary.json：测试没跑或 reporter 未产出"], {
      file: SUMMARY,
      exists: false,
    });
  }
  const parsed = parseSummary(ctx.repoRoot, raw);
  if (parsed === null) {
    return noEvidenceResult(["coverage-summary.json 形状不对：读不到 total 里的四项计数"], {
      file: SUMMARY,
      shape: "bad",
    });
  }
  const markerRaw = await readText(ctx, COVERAGE_MARKER);
  if (markerRaw === null) {
    return noEvidenceResult(
      ["没有 coverage/coverage-run.json：报告不是本次成功测试产出，不能当本次覆盖率证据"],
      { file: SUMMARY, marker: false },
    );
  }
  const marker = parseMarker(markerRaw);
  if (marker === null) {
    return noEvidenceResult(["coverage-run.json 形状不对：读不到本次运行标记"], {
      file: COVERAGE_MARKER,
      shape: "bad",
    });
  }
  let input: Awaited<ReturnType<typeof digestCoverageInputs>>;
  try {
    input = await digestCoverageInputs(ctx.files, ctx.read);
  } catch {
    return noEvidenceResult(["coverage-run.json 的输入哈希算不出来：有输入文件读不到"], {
      file: COVERAGE_MARKER,
      inputs: "unreadable",
    });
  }
  if (!sameStrings(input.targets, marker.targets)) {
    return noEvidenceResult(
      [
        `运行标记的目标集与当前工作树不一致：标记 ${String(marker.targets.length)} 个，当前 ${String(input.targets.length)} 个`,
      ],
      { file: COVERAGE_MARKER, targets: "mismatch" },
    );
  }
  if (input.count !== marker.inputCount || input.sha256 !== marker.inputSha256) {
    return noEvidenceResult(["运行标记的输入哈希与当前工作树不一致：源码/用例/配置已变"], {
      file: COVERAGE_MARKER,
      inputs: "stale",
    });
  }
  const summarySha = createHash("sha256").update(raw).digest("hex");
  if (summarySha !== marker.reportSha256) {
    return noEvidenceResult(["运行标记与 coverage-summary.json 的哈希不一致：报告被替换或改写过"], {
      file: COVERAGE_MARKER,
      report: "mismatch",
    });
  }
  // 目标集直接取 marker 同源的 input.targets：再过滤一次 ctx.files 会多一条与
  // digestCoverageInputs 分叉的路径（同源是校验的前提）。
  const expected = input.targets;
  const invalid = validateSummary(expected, parsed);
  if (invalid.notes.length > 0) {
    return noEvidenceResult(
      [
        `覆盖率报告不可信：${String(invalid.notes.length)} 处问题`,
        ...invalid.notes.slice(0, 5),
        ...(invalid.notes.length > 5 ? [`其余 ${String(invalid.notes.length - 5)} 处省略`] : []),
      ],
      { file: SUMMARY, files: invalid.files, targets: invalid.total },
    );
  }
  const sums = sumMetrics(parsed.files);
  const readings = METRICS.map(([name, label]) => {
    const metric = sums[name] ?? ZERO_METRIC;
    return { name, label, reading: readingOf(label, metric) };
  });
  const notes: string[] = [];
  const facts = readingFacts(readings);
  const line = readings.map(
    ({ label, reading }) => `${label} ${String(reading.covered)}/${String(reading.total)}`,
  );
  notes.push(`四项读数：${line.join("、")}`);
  const issues = readings.flatMap(({ reading }) => (reading.issue === null ? [] : [reading.issue]));
  if (issues.length === 0) {
    notes.push("四项覆盖率均完整：100%");
  } else {
    notes.push(
      `未达 100% 的项：${issues.map((issue) => issue.id.replace(ISSUE_PREFIX, "")).join("、")}`,
    );
  }
  return { id: "coverage", title: TITLE, blocking: true, issues, notes, facts };
}
