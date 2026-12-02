// test/tool-events-message-keys.ts —— `tool/result.message` 字段名的编译期断言。
//
// `lib/tool-events.ts` 把 message 按 `unknown` 读（重放/跨进程边界送来的坏形状不在类型声明
// 内），代价是官方字段改名不会在运行期之前暴露：`message.source.callId` 与
// `message.isError` 都只是字符串索引。这个文件把两个名字钉到官方 `ToolResultMessage` 上，
// 字段被挪走/改名时 tsc 先在 shared 自己的 typecheck 报错，而不是让消费方静默读成
// undefined（那会把失败当成功，或让结算永远配不上调用）。
//
// 本文件不跑测试，只由 `tsc --noEmit -p tsconfig.json` 兑现（test/**/*.ts 在 include 里）。
import type { ToolResultMessage } from "@deepseek-ai/dsh-llm";

type Assert<Value extends true> = Value;

type SourceCallId = ToolResultMessage["source"]["callId"];
type IsError = ToolResultMessage["isError"];

/** 外层的 `source.callId` 必须仍是字符串（官方 `ToolCallId`，运行期就是 string）。 */
export type SourceCallIdIsString = Assert<SourceCallId extends string ? true : false>;

/** `isError` 必须是 boolean 与 undefined 的并集——不是「能赋给 `boolean | undefined` 就算」。
 *
 * 旧写法 `Assert<IsError extends boolean | undefined ? true : false>` 只能排除「多出 string 这类」，
 * **判不出可选性**：官方哪天把它改成必填 `boolean`，`boolean extends boolean | undefined` 仍为真，
 * 这条断言照绿，而 shared 的读法前提（缺省即成功）已经作废。两端都要钉： */
export type IsErrorKeepsUndefined = Assert<undefined extends IsError ? true : false>;
/** 另一端：它也不能变成 `unknown` / `any`（那会让 `undefined extends IsError` 为真却毫无约束）。 */
export type IsErrorStaysBoolean = Assert<IsError extends boolean | undefined ? true : false>;
