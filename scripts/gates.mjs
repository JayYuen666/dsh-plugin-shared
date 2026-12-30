import path from "node:path";

import { parseAst } from "rolldown/parseAst";
import {
  gatesCli,
  markdownlintConfigPath,
  presetMarkdownlint,
  presetOxfmt,
  presetOxlint,
  presetShellcheck,
  presetSvgValidate,
  presetTsc,
} from "@jayyuen66/dsh-plugin-shared/tool/gates";

const repoRoot = path.resolve(import.meta.dirname, "..");
// shellcheck-wasm 在 Windows 上会初始化成功却返回空扫描（适配器自检已把它判成
// 检查器未工作）。Windows 不执行 POSIX shell，`.sh` 面由 ubuntu 腿覆盖（macOS 由本地验证）；
// Windows 不启用 shellcheck，`.github/scripts/npm-token.sh` 在所有平台统一登记为
// unchecked（摘要表是单份，按平台增删条目会让另一平台判成 stale）。
const isWindows = process.platform === "win32";

process.exitCode = await gatesCli({
  repoRoot,
  parseAst,
  // 入口分三类，缺哪一类都会把真实入口报成孤儿：
  // - 运行期：根 barrel、工具侧 barrel（含浏览器条件实现）、客户端 barrel；
  // - 发布面：package.json exports 暴露的 gates / build-* / canonicalize 子路径；
  // - 构建期：本仓自己的构建脚本（build-client / build-types-check 直接 import lib 源码）。
  entries: [
    "lib/plugin.ts",
    "lib/index.ts",
    "lib/client-entry.ts",
    "lib/tool.ts",
    "lib/tool-browser.ts",
    "lib/gates.ts",
    "lib/canonicalize-region-paths.ts",
    "lib/build-host.ts",
    "lib/build-tool-imports.ts",
    "lib/build-types.ts",
    "build-client.mjs",
    "build-types-check.mjs",
  ],
  assemblyFiles: [],
  orphanRoots: ["lib"],
  docsInclude: ["README.md", "README.zh-CN.md", "docs"],
  colorFixtures: ["test"],
  notApplicable: [],
  typecheckChecks: [presetTsc("tsconfig.json")],
  lintChecks: [
    presetOxlint(),
    presetMarkdownlint(markdownlintConfigPath()),
    presetSvgValidate(),
    ...(isWindows ? [] : [presetShellcheck()]),
  ],
  formatChecks: [presetOxfmt()],
  unchecked: [
    {
      pattern: ".gitattributes",
      checkedBy: "本引擎的摘要锁（.gates/baseline.json 的 unchecked 表）",
      reason: "各仓同形的 eol 属性声明，没有任何活跃第三方检查器能判语法；字节一变摘要锁即红",
    },
    {
      pattern: ".gitignore",
      checkedBy: "本引擎的摘要锁（.gates/baseline.json 的 unchecked 表）",
      reason:
        "git 的忽略语法没有严格校验器（git check-ignore 对非法行静默退 0、ignore 包静默接受）；字节一变摘要锁即红",
    },
    {
      pattern: ".npmrc",
      checkedBy: "根 pnpm run sync --check（逐仓核对 .npmrc 与真源逐字节一致）",
      reason: "根模板投影的生成物，不许手改；偏离真源由 sync --check 判红",
    },
    {
      pattern: "LICENSE",
      checkedBy: "package.json 的 license 字段（MIT）加本引擎的摘要锁",
      reason: "许可证正文是法律文本，没有检查器能判它对不对；只锁字节，防止被无声替换",
    },
    {
      pattern: "pnpm-lock.yaml",
      checkedBy: "lockfile 门（重跑 pnpm install --lockfile-only 并比对摘要）",
      reason: "oxfmt 内置忽略它，格式由 pnpm 自己决定；内容漂移由锁文件门判红",
    },
    {
      pattern: ".github/CODEOWNERS",
      checkedBy: "GitHub 服务端 CODEOWNERS 解析",
      reason: "codeowners 这个包只做所有者映射、不做语法校验（非法行静默退 0）",
    },
    {
      pattern: ".github/scripts/npm-token.sh",
      checkedBy:
        "ubuntu CI 的 shellcheck 门（macOS 由本地验证） + 本引擎的摘要锁（.gates/baseline.json 的 unchecked 表）",
      reason:
        "shellcheck-wasm 在 win32 上返回空扫描（适配器自检判检查器未工作）；Windows 不执行 POSIX shell，该文件由 POSIX 平台覆盖。摘要在所有平台一致，字节一变即红",
    },
  ],
});
