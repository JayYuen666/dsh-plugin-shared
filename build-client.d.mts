// build-client.mjs 的声明（供 test/build-client.test.ts 侧类型化导入）。
// 只声明测试直接消费的那一个面：UMD 包装、CARD_UI_CSS 的 AST 折叠与元数据落位都在实现里。

/** 生成客户端行的 UMD 文本（不写盘）。 */
export function buildClient(): Promise<string>;
