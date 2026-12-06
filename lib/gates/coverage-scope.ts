// lib/gates/coverage-scope.ts —— 覆盖率目标面的唯一判据。
//
// 两处必须同源：
//  1. `config/vitest.base.ts` 把 `COVERAGE_ALL_SOURCE` 追加进 coverage.include；
//  2. `lib/gates/coverage.ts` 用 `isCoverageTargetFile` 从 ctx.files 重建目标集。
// 只写 pattern 不写谓词，或只写谓词不写 pattern，都会让「报告里的文件」与
// 「门禁眼里的源码」各说一套。这里刻意不 import vitest / config，保持纯函数，
// 配置 bundle 与 gate bundle 都能安全引用。

/** 全源码 include：只收 TS 家族，排除项由 `COVERAGE_SCOPE_EXCLUDES` 统一表达。 */
export const COVERAGE_ALL_SOURCE = "**/*.{ts,tsx,mts,cts}";

/**
 * 覆盖率目标面的排除项。
 *
 * 目录型排除用两套前缀：不带 `**\/` 的按配置根命中，带 `**\/` 的覆盖嵌套同名树。
 * `lib/gates/**` 是 gate 引擎本身（工具面，不是插件的运行期/客户端源码）；
 * `**\/*.generated.*` 是生成物，生成器与数据才是源，生成物不按手写源码验收。
 */
export const COVERAGE_SCOPE_EXCLUDES: readonly string[] = [
  "test/**",
  "**/test/**",
  "tests/**",
  "**/tests/**",
  "__tests__/**",
  "**/__tests__/**",
  "node_modules/**",
  "**/node_modules/**",
  "dist/**",
  "**/dist/**",
  "coverage/**",
  "**/coverage/**",
  ".gates/**",
  "**/.gates/**",
  "scripts/**",
  "**/scripts/**",
  "config/**",
  "**/config/**",
  "docs/**",
  "**/docs/**",
  "agents/**",
  "**/agents/**",
  "vitest.config.ts",
  "**/vitest.config.ts",
  "**/*.config.ts",
  "**/*.d.ts",
  "**/*.d.mts",
  "**/*.d.cts",
  "**/*.test.*",
  "**/*.spec.*",
  "**/*.generated.*",
  "lib/gates/**",
];

/** TS 家族源文件；`.d.*` 在下面先挡掉，避免声明文件进分母。 */
const SOURCE = /\.(?:ts|tsx|mts|cts)$/u;
/** 声明文件没有可执行语句，三种扩展名都排除。 */
const DECLARATION = /\.d\.(?:ts|mts|cts)$/u;
/** 用例文件：即使不在 test/ 下，也不该进覆盖率分母。 */
const TEST_FILE = /\.(?:test|spec)\.(?:ts|tsx|mts|cts)$/u;

/** 生成物：`*.generated.*` 对应到 TS 家族文件名。 */
const GENERATED_FILE = /\.generated\./u;
/** 目录段排除：与 COVERAGE_SCOPE_EXCLUDES 的目录型条目保持同一张表。 */
const EXCLUDED_SEGMENTS = new Set([
  "test",
  "tests",
  "__tests__",
  "node_modules",
  "dist",
  "coverage",
  ".gates",
  "scripts",
  "config",
  "docs",
  "agents",
]);

/** 仓内路径归一：反斜杠折成 `/`，去掉开头的 `./`，不做 realpath。 */
export function normalizeRepoPath(file: string): string {
  let normalized = file.replaceAll("\\", "/");
  while (normalized.startsWith("./")) {
    normalized = normalized.slice(2);
  }
  return normalized;
}

/**
 * 是否是覆盖率目标源码。
 *
 * 这是「全部非测试 TS 源码」的落地定义：运行期 `host.ts`、`src/**`、`lib/**`
 * 全收；test / 配置 / 脚本 / 生成物 / 声明文件 / gate 引擎不收。`lib/config-reader.ts`
 * 这类纯类型模块会进目标集，但每项计数都是 0/0，合法且不影响全局四项。
 */
export function isCoverageTargetFile(file: string): boolean {
  const normalized = normalizeRepoPath(file);
  if (
    !SOURCE.test(normalized) ||
    DECLARATION.test(normalized) ||
    TEST_FILE.test(normalized) ||
    normalized.endsWith(".config.ts") ||
    GENERATED_FILE.test(normalized)
  ) {
    return false;
  }
  const segments = normalized.split("/");
  if (segments.some((segment) => EXCLUDED_SEGMENTS.has(segment))) {
    return false;
  }
  if (normalized.startsWith("lib/gates/")) {
    return false;
  }
  return true;
}

/**
 * 覆盖率输入面：目标源码 + 用例 + 会改变覆盖率读数的仓内配置。
 *
 * 运行标记要对这份输入做内容哈希；只哈希目标源码会漏掉「测试改了、源码没改」，
 * 只哈希源码和测试又会漏掉「配置/依赖改了」。
 */
const INPUT_EXACT = new Set([
  "package.json",
  "pnpm-lock.yaml",
  "pnpm-workspace.yaml",
  ".npmrc",
  "tsconfig.json",
  "tsconfig.build.json",
  "tsconfig.build.config.json",
  "vitest.config.ts",
  "config/vitest.base.ts",
  "build-host.mjs",
  "build-client.mjs",
  "build-config.mjs",
  "build-types.mjs",
]);

/** 用例文件（含平台门控目录）：用 `test/` 段或 test/spec 文件名识别。 */
function isTestSourceFile(file: string): boolean {
  const normalized = normalizeRepoPath(file);
  if (!SOURCE.test(normalized) || DECLARATION.test(normalized)) {
    return false;
  }
  return (
    normalized.startsWith("test/") ||
    normalized.startsWith("tests/") ||
    normalized.startsWith("__tests__/") ||
    TEST_FILE.test(normalized)
  );
}

/** 是否需要进入运行标记的输入哈希。 */
export function isCoverageInputFile(file: string): boolean {
  const normalized = normalizeRepoPath(file);
  return (
    isCoverageTargetFile(normalized) || isTestSourceFile(normalized) || INPUT_EXACT.has(normalized)
  );
}
