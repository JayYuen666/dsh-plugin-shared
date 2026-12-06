// lib/gates/config.ts —— 用户配置与仓库默认值的合并。
//
// 十个仓的差异只在入口清单、装配文件、迁移脚本这几项；默认值给出的是本栈九仓的共同形状，
// 各仓入口只需覆盖真正不同的那一项。解析纯函数，不读磁盘。

import type {
  CheckSpec,
  CycleAllowance,
  GateId,
  GatesResolvedConfig,
  GatesUserConfig,
  UncheckedEntry,
} from "./types.ts";

export const BASELINE_PATH = ".gates/baseline.json";
export const EVIDENCE_PATH = ".gates/assembly.json";

/** 门禁不适用时的默认原因表；notApplicable 里没有给原因的门一律按「不适用」并带上这一句。 */
export const NOT_APPLICABLE_REASON = "本仓没有该门禁的适用面（由仓入口声明）";

const DEFAULTS = {
  entries: [] as readonly string[],
  assemblyFiles: ["host.ts", "cordis.patch.yml"] as readonly string[],
  orphanRoots: ["lib", "src"] as readonly string[],
  docsInclude: ["README.md", "README.zh-CN.md", "docs"] as readonly string[],
  migrationFiles: ["scripts/migrate.mjs", "scripts/migrate.ts"] as readonly string[],
  definitionFiles: [] as readonly string[],
  extraSecretPatterns: [] as readonly string[],
  testHelpers: [] as readonly string[],
  notApplicable: [] as readonly GateId[],
  typecheckChecks: [] as readonly CheckSpec[],
  lintChecks: [] as readonly CheckSpec[],
  formatChecks: [] as readonly CheckSpec[],
  unchecked: [] as readonly UncheckedEntry[],
  cycleAllowances: [] as readonly CycleAllowance[],
  fixtures: [] as readonly string[],
};

const DRIVE_LETTER = /^[A-Za-z]:/u;
const MARKDOWN_SUFFIX = /\.md$/iu;
const GLOB_CHARACTER = /[*?[\]{}]/u;
const CONTROL_CHARACTER = /[\0\n\r\u2028\u2029]/u;
const TRAILING_SLASHES = /\/+$/u;

/**
 * 装配路径的形状问题；null 表示是仓内 POSIX 相对路径。
 *
 * 这里只回答「写法是否合法」，不回答「文件是否存在」：后者要读仓库清单，
 * 由 assembly 门在快照里归类。非法项必须留在清单里被点名——静默剔除正是要避免的失败形态。
 * @param file - 配置里的装配文件路径
 * @returns 问题描述；合法时为 null
 */
export function assemblyPathProblem(file: string): string | null {
  if (file.length === 0) {
    return "路径为空";
  }
  if (file !== file.trim()) {
    return "路径首尾有空白";
  }
  if (file.includes("\\")) {
    return "只接受 POSIX 分隔符（/）";
  }
  if (file.startsWith("/")) {
    return "必须是仓内相对路径";
  }
  if (DRIVE_LETTER.test(file)) {
    return "必须是仓内相对路径";
  }
  const segments = file.split("/");
  if (segments.some((segment) => segment.length === 0)) {
    return "路径含空段";
  }
  if (segments.some((segment) => segment === "." || segment === "..")) {
    return "路径含 . 或 ..";
  }
  return null;
}

/**
 * 装配文件清单的规范化：去重并保留声明顺序。
 *
 * 顺序不表达语义——哈希与读取都在快照里按码位排序；去重则避免同一文件被算两次。
 * 非法路径不在这里剔除：门与 record 都要把它们逐条报出来。
 * @param files - 入口声明的装配文件
 * @returns 去重后的清单（保持首次出现的顺序）
 */
export function normalizeAssemblyFiles(files: readonly string[]): readonly string[] {
  return [...new Set(files)];
}

/**
 * 文档包含面的形状问题；null 表示是精确 .md 文件或目录前缀。
 *
 * 这里不展开 glob：带星号的通配写法在 `included` 里没有匹配器，静默扫 0 篇
 * 比配置写错更难查。目录尾斜杠由 {@link normalizeDocsInclude} 归一，文件尾斜杠直接拒绝。
 * @param pattern - 配置里的文档路径
 * @returns 问题描述；合法时为 null
 */
export function docsIncludeProblem(pattern: string): string | null {
  if (pattern.length === 0) {
    return "路径为空";
  }
  if (pattern !== pattern.trim()) {
    return "路径首尾有空白";
  }
  if (CONTROL_CHARACTER.test(pattern)) {
    return "不能含 NUL 或换行";
  }
  if (pattern.includes("\\")) {
    return "只接受 POSIX 分隔符（/）";
  }
  if (pattern.startsWith("/")) {
    return "必须是仓内相对路径";
  }
  if (DRIVE_LETTER.test(pattern)) {
    return "必须是仓内相对路径";
  }
  if (GLOB_CHARACTER.test(pattern)) {
    return "不支持 glob；只接受精确 .md 文件或目录前缀（尾斜杠会归一）";
  }
  if (pattern.endsWith(".md/") || pattern.endsWith(".MD/")) {
    return "Markdown 文件不能以 / 结尾";
  }
  const normalized = pattern.replace(TRAILING_SLASHES, "");
  if (normalized.length === 0) {
    return "路径为空";
  }
  if (normalized !== pattern && MARKDOWN_SUFFIX.test(normalized)) {
    return "Markdown 文件不能以 / 结尾";
  }
  const segments = normalized.split("/");
  if (segments.some((segment) => segment.length === 0)) {
    return "路径含空段";
  }
  if (segments.some((segment) => segment === "." || segment === "..")) {
    return "路径含 . 或 ..";
  }
  return null;
}

/** 目录尾斜杠归一成不带斜杠的前缀；非法项原样保留，交给 checkSpecProblems 点名。 */
export function normalizeDocsInclude(patterns: readonly string[]): readonly string[] {
  return [
    ...new Set(
      patterns.map((pattern) =>
        docsIncludeProblem(pattern) === null ? pattern.replace(TRAILING_SLASHES, "") : pattern,
      ),
    ),
  ];
}

/**
 * 合并用户配置与默认值。
 * @param user - 仓入口给的配置
 * @returns 解析后的配置
 */
export function resolveConfig(user: GatesUserConfig): GatesResolvedConfig {
  return {
    repoRoot: user.repoRoot,
    entries: user.entries ?? DEFAULTS.entries,
    assemblyFiles: normalizeAssemblyFiles(user.assemblyFiles ?? DEFAULTS.assemblyFiles),
    orphanRoots: user.orphanRoots ?? DEFAULTS.orphanRoots,
    docsInclude: normalizeDocsInclude(user.docsInclude ?? DEFAULTS.docsInclude),
    migrationFiles: user.migrationFiles ?? DEFAULTS.migrationFiles,
    definitionFiles: user.definitionFiles ?? DEFAULTS.definitionFiles,
    extraSecretPatterns: user.extraSecretPatterns ?? DEFAULTS.extraSecretPatterns,
    testHelpers: user.testHelpers ?? DEFAULTS.testHelpers,
    notApplicable: user.notApplicable ?? DEFAULTS.notApplicable,
    typecheckChecks: user.typecheckChecks ?? DEFAULTS.typecheckChecks,
    lintChecks: user.lintChecks ?? DEFAULTS.lintChecks,
    formatChecks: user.formatChecks ?? DEFAULTS.formatChecks,
    unchecked: user.unchecked ?? DEFAULTS.unchecked,
    cycleAllowances: user.cycleAllowances ?? DEFAULTS.cycleAllowances,
    fixtures: user.fixtures ?? DEFAULTS.fixtures,
    colorFixtures: user.colorFixtures,
    runtimeDdlFixtures: user.runtimeDdlFixtures,
    baselinePath: BASELINE_PATH,
    evidencePath: EVIDENCE_PATH,
    ranGates: null,
  };
}
