import type { OxfmtConfig } from "oxfmt";

/**
 * 默认忽略 Markdown 与带注释的 JSON：双语文档与 CHANGELOG 按语义人工折行，
 * 注释型 JSON 不在稳定格式化范围。需要格式化 Markdown 的包显式传 `ignorePatterns: []`。
 */
export const DEFAULT_IGNORE_PATTERNS: readonly string[] = ["**/*.md", "**/*.jsonc"];

export interface PackageOxfmtOptions {
  /** 整体替换默认忽略表；传空数组表示不忽略任何路径。 */
  readonly ignorePatterns?: readonly string[];
}

/**
 * 各包 oxfmt 配置的统一入口。oxfmt 的 TS 配置没有 extends/合并语义，
 * 公共默认值与显式 `endOfLine: "lf"` 收在这里，包内只保留自己的忽略差异。
 */
export function definePackageOxfmtConfig(options: PackageOxfmtOptions = {}): OxfmtConfig {
  return {
    ignorePatterns: [...(options.ignorePatterns ?? DEFAULT_IGNORE_PATTERNS)],
    endOfLine: "lf",
  };
}
