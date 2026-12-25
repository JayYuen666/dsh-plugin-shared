import { COVERAGE_EXCLUDES, definePackageConfig } from "./config/vitest.base.ts";

// 被测代码就是 lib 下全部源码。扩展位与公共配置的用例匹配口径对齐（TEST_BASE.include 收
// `{ts,tsx,mts,cts}`）：只写 `lib/**/*.ts` 时，日后新增的 `.tsx` / `.mts` / `.cts` 源码既不计入
// 分母、也不会触发 assertCoverageIncludeMatches 的普查（那条只要求「每个模式命中至少一份文件」，
// `lib/**/*.ts` 永远满足），于是四项 100% 在少统计一部分源码时照样全绿。
/**
 * 平台/运行时门控只在配置层表达：请求被测脚本的子进程用 sh 假体（PATH 注入的假 npm、假 tsc），
 * 而 Windows 的 spawnSync 不经 shell 解析不到 sh 脚本——那组用例在 win32 上收集进来就只会红；
 * 探针自身拒绝 Node ^24.22.3 || >=26.13.1 之外的运行时；不在支持范围的运行时若不排除，每条用例都会红。源码里不再写
 * skipIf（仓内 silent-skip 门禁零容忍），所以排除落在这一层。
 */
const POSIX_SUBPROCESS_SUITE = process.platform !== "win32";
const NODE_SUPPORTS_PROBE = (() => {
  const [major = 0, minor = 0, patch = 0] = process.versions.node.split(".").map(Number);
  if (major === 24) {
    return minor > 22 || (minor === 22 && patch >= 3);
  }
  return major >= 26 && (major > 26 || minor > 13 || (minor === 13 && patch >= 1));
})();

/** 需要整份移出收集面的文件：都是「前提不成立时收集进来就只会红」的那一类。 */
const excludedTestFiles: string[] = [
  ...new Set([
    ...(POSIX_SUBPROCESS_SUITE
      ? []
      : [
          // 子进程级用例用 PATH 注入的 sh 假体，Windows 的 spawnSync 不经 shell 解析不到它。
          "test/probe-install.test.ts",
          // 符号链接需要管理员权限，目录里全是 POSIX 专属前提。
          "test/platform/posix/**",
        ]),
    // 探针自身拒绝 ^24.22.3 || >=26.13.1 之外的运行时；本机不在支持范围时整份不收集，不在源码里放宽版本范围。
    ...(NODE_SUPPORTS_PROBE ? [] : ["test/probe-install.test.ts"]),
  ]),
];

export default definePackageConfig({
  coverageInclude: ["lib/**/*.{ts,tsx,mts,cts}"],
  // 门禁引擎是 node-only 的 ./tool 子路径，由 test/gates*.test.ts（538 条）与真实 `run --pre`
  // 自我取证；它的控制流以防御性 AST 分支为主，逐语句 100% 只会把测试写成实现镜像。
  // 运行期 / 客户端切面仍按四项 100% 判，统计范围不因此放宽。
  coverage: { exclude: [...COVERAGE_EXCLUDES] },
  // 日志账本：接管 console.*，让插件运行日志既不漏进报告、又必须被用例认领（见 test/setup-logs.ts）。
  test: {
    setupFiles: ["test/setup-logs.ts"],
    ...(excludedTestFiles.length === 0 ? {} : { exclude: excludedTestFiles }),
  },
});
