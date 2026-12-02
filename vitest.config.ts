import { definePackageConfig } from "./config/vitest.base.ts";

// 被测代码就是 lib 下全部源码。扩展位与公共配置的用例匹配口径对齐（TEST_BASE.include 收
// `{ts,tsx,mts,cts}`）：只写 `lib/**/*.ts` 时，日后新增的 `.tsx` / `.mts` / `.cts` 源码既不计入
// 分母、也不会触发 assertCoverageIncludeMatches 的普查（那条只要求「每个模式命中至少一份文件」，
// `lib/**/*.ts` 永远满足），于是四项 100% 在少统计一部分源码时照样全绿。
export default definePackageConfig({
  coverageInclude: ["lib/**/*.{ts,tsx,mts,cts}"],
  // 日志账本：接管 console.*，让插件运行日志既不漏进报告、又必须被用例认领（见 test/setup-logs.ts）。
  test: { setupFiles: ["test/setup-logs.ts"] },
});
