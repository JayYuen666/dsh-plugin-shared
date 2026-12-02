import type { OxfmtConfig } from "oxfmt";

// 本包对共享 oxfmt 基线的唯一差异：Markdown 与带注释的 JSON 由写作者排版，不进格式化。
// 手写完整对象而不是 extends：oxfmt 的 TS 配置没有合并语义，基线演进来需人工跟。
//
// `satisfies OxfmtConfig`（与九个消费仓同形）：`format` 与 `fmt:check` 只从这份默认导出取值，
// 键名写错的唯一暴露点就是「那条规则悄悄不生效」，而 oxfmt 对未知键不报错。本文件在
// tsconfig.json 的 include 里，所以拼错会被 tsc 当场红，而不是等下一次格式化重排才发现。
//
// `**/*.jsonc` 在本仓一份都匹配不到（带注释的 JSON 全是 .json，本来就走不进 oxfmt）；
// 留着是守卫，与消费仓那九份的注释同口径。`**/*.md` 才是真差异：双语文档与 CHANGELOG
// 是交付物，重排会打散中文长段、改写历史条目，「格式检查全绿」刻意不含文档。
export default {
  ignorePatterns: ["**/*.md", "**/*.jsonc"],
} satisfies OxfmtConfig;
