import { definePackageOxfmtConfig } from "./config/oxfmt.base.ts";

// 默认忽略 Markdown 与 jsonc；本包没有额外忽略项。配置只从这份默认导出取值，
// 键名写错由类型检查当场拦下，而不是等下一次格式化才发现规则没有生效。
export default definePackageOxfmtConfig();
