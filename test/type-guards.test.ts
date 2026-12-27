// test/type-guards.test.ts —— 编译期保护：这些断言由 tsc 判定，不由 vitest 判定。
//
// 为什么需要独立一个文件：config/vitest.base.ts 的四项 100% 覆盖率只看得到「某行跑过没有」，
// 看不到「某个非法调用编不过」。lib/locale.ts 的值域漏洞就是这样漏掉的——它零错误通过，
// 覆盖率却是满的。@ts-expect-error 是 TS 自带的负向断言：约束还在时它压住一条真错误；
// 约束一旦被撤掉，那行不再报错，tsc 立刻报 unused directive，本文件判定失败。
//
// 每条负向断言都配一条正向断言：正向负责「别把合法的也挡了」，负向负责「非法的还在挡」。
// 只写负向的话，一次把 Messages 约束改成 never 的误改也会让它全部通过。

import { describe, expect, it } from "vitest";
import { messagesFor } from "../lib/locale.ts";
import type { MessagesCatalog } from "../lib/locale.ts";
import type { CardDraft } from "../lib/card-ui/draft.ts";

// 消费方的标准写法：interface + readonly。映射类型约束必须对它成立——
// extends Record<string, string> 会在这里失败（interface 拿不到隐式索引签名）。
interface Messages {
  readonly greeting: string;
}

const catalog: MessagesCatalog<Messages> = {
  zh: { greeting: "你好" },
  en: { greeting: "hello" },
};

describe("messagesFor 的值域护栏", () => {
  it("interface 声明的 Messages 仍可正常取用（正向：别把合法的挡了）", () => {
    expect(messagesFor(catalog, "zh").greeting).toBe("你好");
    expect(messagesFor(catalog, "en").greeting).toBe("hello");
  });
});

// 负向断言：下面每一行都必须编不过，否则本文件失去意义。
//
// 写法约束：@ts-expect-error 只压制**紧邻的下一行**，所以这两条表达式必须各自单行、
// 且短到 oxfmt 不会把它折开——折开一次，指令就落到没有错误的那一行，于是变成 TS2578。

// type-escape: 负向用例故意构造不符合静态类型的运行期输入，验证门禁/运行期如实拒绝而不是被类型擦除骗过
// @ts-expect-error 值域钉在 string 上：zh 那一支的值是 number，必须被拒。
export const rejectsNonStringValue = messagesFor({ zh: { a: 1 }, en: { a: "x" } }, "zh");

// type-escape: 负向用例故意构造不符合静态类型的运行期输入，验证门禁/运行期如实拒绝而不是被类型擦除骗过
// @ts-expect-error 键集绑 Locale：少一门语言必须被拒（防止有人改回二元分派）。
export const rejectsMissingLocale = messagesFor({ zh: { a: "你好" } }, "en");

// 草稿层的类型诚实性：touched 是**稀疏**的（只含碰过的键），所以点号读出来的值
// 可能是 undefined，setField 也不接受与字段值域不符的值。这两条一起钉住——
// 只钉一条的话，把 touched 改回 Draft（谎称满的）仍会有一条通过。
//
// 正向那一侧不在这里写：test/card-draft.test.ts 的草稿行为用例覆盖这些分支。
declare const draft: CardDraft<{ port: number }>;

// 放在函数体里而不是模块顶层：顶层 export const 会被真的求值（happy-dom 里 `draft` 是
// `declare` 的，运行期不存在，于是整个测试文件当场 ReferenceError）；函数体只由 tsc 看，
// 用例从不调用它们。

/** 负向断言：点号读草稿字段必须编不过。 */
export function rejectsDottedDraftRead(): unknown {
  // type-escape: 负向用例故意构造不符合静态类型的运行期输入，验证门禁/运行期如实拒绝而不是被类型擦除骗过
  // @ts-expect-error touched 是 Partial<Draft>：port 可能没有键，点号读必须编不过。
  return draft.touched.port.toFixed(0);
}

/** 负向断言：setField 写错值域必须编不过。 */
export function rejectsWrongDraftValue(): void {
  // type-escape: 负向用例故意构造不符合静态类型的运行期输入，验证门禁/运行期如实拒绝而不是被类型擦除骗过
  // @ts-expect-error setField 的键值由同一个 K 关联：port 的值域是 number，写 string 必须被拒。
  draft.setField("port", "abc");
}
