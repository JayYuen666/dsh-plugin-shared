// lib/package-name.ts —— 包名这一枚字面量的单一真源。
//
// Loader 是按 `name` 与已安装的包对上的（`./client` 的供应行同样靠它），而它此前在
// lib/plugin.ts、lib/client-entry.ts 与 package.json 三处各写一遍：任何一处漏改都会让
// 那个入口的插件行匹配不到包（症状是「装上了但整条行不激活」，且构建、类型、用例全绿）。
// package.json 只能各写一份（它是清单，不能 import TS），所以那一条由
// test/publish-manifest.test.ts 的清单一致性兜着；两个运行期入口从这里取值。

/** 本包在 registry 上的完整名字（与 package.json 的 `name` 同值）。 */
export const PACKAGE_NAME = "@jayyuen66/dsh-plugin-shared";
