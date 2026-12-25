// lib/tool.ts —— 工具侧单一入口。
//
// 宿主 / 工具侧代码只从这里取运行期件：`@jayyuen66/dsh-plugin-shared/tool`。
// 各模块仍各自产出 dist/<module>.js（构建期 entry / 测试用），但包 exports 不再暴露
// `./tool/<module>`；消费方只按这条 barrel 取。
//
// 为什么不把客户端件放进来：浏览器半只认 `./client` 那一条 UMD 行；把
// card-ui / typert-client 混进这里会让宿主侧 import 到浏览器实现。
//
// ⚠ 写进这里 ≠ 双用源可用：`package.json` 的 `./tool` 只有一份 `types`（就是本 barrel），
// 运行期按 `browser` 条件换成 `tool-browser.ts` 的纯件子集。双用源（同一文件同时被 host 与
// client 编译）里取用这里独有的名字时，类型检查与 Node 构建都会通过，只在客户端打包阶段以
// "找不到该导出 / UNRESOLVED_IMPORT"这种与源码无关的形状失败。要新增双用源可用的名字，先加进
// `tool-browser.ts`；两者必须保持「浏览器面 ⊆ 本 barrel」的关系，由 test/tool-entry.test.ts 钉住。
export * from "./tool-events.ts";
export * from "./project-key.ts";
export * from "./locale.ts";
export * from "./lesson-bus.ts";
export * from "./text.ts";
export * from "./record.ts";
export * from "./errors.ts";
export * from "./jsonl.ts";
export * from "./job-outcome.ts";
export * from "./path-scope.ts";
export * from "./value.ts";
export * from "./session-cwd.ts";
export * from "./number.ts";
export * from "./cli-safety.ts";
export * from "./remote-marker.ts";
export * from "./instance-lock.ts";
export * from "./skill.ts";
export * from "./placeholder.ts";
export * from "./session-projection.ts";
export * from "./with-timeout.ts";
export * from "./exec-host.ts";
