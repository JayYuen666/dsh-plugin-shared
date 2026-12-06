// lib/gates/exit-codes.ts —— 门禁 CLI 的退出码唯一来源。
//
// 0 通过；1 阻塞违规或业务失败；2 没有可用证据/配置缺失；3 用法错误。
// 参数、guard、record 与 runner 都从这里取，避免同一个数字在四处各写一遍。

export const EXIT_CODE = {
  ok: 0,
  blocking: 1,
  noEvidence: 2,
  usage: 3,
} as const;

export type ExitCode = (typeof EXIT_CODE)[keyof typeof EXIT_CODE];
