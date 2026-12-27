// lib/locale.ts 单测：文案语言归一的每一条出口 + 两份消息表各自可达。
// 键集一致由 tsc 保证（zh / en 都标注同一个 Messages 类型），所以这里不需要
// 运行时比对——那种测试只会替编译期已经能守的东西占覆盖率。
import { describe, it } from "vitest";
import assert from "node:assert/strict";
import {
  DEFAULT_LOCALE,
  LOCALE_PREFERENCE_FIELD,
  LOCALE_SETTINGS_NAMESPACE,
  messagesFor,
  resolveLocale,
  resolveLocalePreference,
} from "../lib/locale.ts";
import type { MessagesCatalog } from "../lib/locale.ts";
// 官方常量在**测试期**值导入。lib/locale.ts 的文件头拒绝在运行期引它（会把 schemastery+zod
// 拖进宿主侧），但那条顾虑只对运行期成立：测试期引一次不产生任何产物字节，却把文件头自认的
// "官方改名本包必须同步改"从口头承诺变成会失败的那道检查。值已实测一致（'locale' / 'preference'）。
import {
  LOCALE_IDS,
  LOCALE_PREFERENCE_FIELD as OFFICIAL_PREFERENCE_FIELD,
  LOCALE_SETTINGS_NAMESPACE as OFFICIAL_SETTINGS_NAMESPACE,
} from "@deepseek-ai/dsh-client-locale";

interface TestMessages {
  readonly greeting: string;
  readonly refusal: string;
}

const catalog: MessagesCatalog<TestMessages> = {
  zh: { greeting: "你好", refusal: "已拦截" },
  en: { greeting: "hello", refusal: "blocked" },
};

describe("resolveLocale", () => {
  it("认得的字面量原样生效，并容忍大小写与首尾空白", () => {
    assert.equal(resolveLocale("en"), "en");
    assert.equal(resolveLocale("zh"), "zh");
    assert.equal(resolveLocale(" EN "), "en");
    assert.equal(resolveLocale("Zh"), "zh");
  });

  it("非字符串与不认得的值都退默认，而不是抛", () => {
    assert.equal(resolveLocale(""), DEFAULT_LOCALE);
    assert.equal(resolveLocale("fr"), DEFAULT_LOCALE);
    assert.equal(resolveLocale(undefined), DEFAULT_LOCALE);
    assert.equal(resolveLocale(42), DEFAULT_LOCALE);
    assert.equal(resolveLocale({ locale: "en" }), DEFAULT_LOCALE);
  });

  it("默认语言是中文", () => {
    assert.equal(DEFAULT_LOCALE, "zh");
  });

  // 官方偏好是 BCP 47 风格的自由串（dsh-client-locale 的 LOCALE_ID_PATTERN 容得下
  // zh-CN / en-US），而客户端的解析规则是「先完整标签、再主语言子标签」。宿主侧
  // 必须同规则，否则选了 en-US 的人是英文界面 + 中文拒绝理由。
  it("完整标签不认得时按主语言子标签落位", () => {
    assert.equal(resolveLocale("en-US"), "en");
    assert.equal(resolveLocale("en-GB"), "en");
    assert.equal(resolveLocale("zh-CN"), DEFAULT_LOCALE);
    assert.equal(resolveLocale("zh-Hans-CN"), DEFAULT_LOCALE);
    assert.equal(resolveLocale("  EN-us  "), "en");
  });

  it("主语言子标签也不认得才退默认", () => {
    assert.equal(resolveLocale("fr-FR"), DEFAULT_LOCALE);
    assert.equal(resolveLocale("-"), DEFAULT_LOCALE);
    assert.equal(resolveLocale("en-"), "en");
  });

  it("分隔符只有连字符：下划线不是子标签分隔符（en_US 落默认）", () => {
    // 归一走 text.split("-") 取首段，所以只有 BCP-47 的连字符算数。下划线是 Windows 与
    // 若干系统 API 的历史写法；本函数按 BCP-47 判断，en_US 整体不认得，落默认语言。
    // 固定它是为了让"要不要额外认下划线"成为一个有意识的决定，而不是某天顺手加的。
    assert.equal(resolveLocale("en_US"), DEFAULT_LOCALE);
    assert.equal(resolveLocale("zh_Hans_CN"), DEFAULT_LOCALE);
    // 前导连字符让首段为空，判不出主语言；尾随连字符不影响首段。
    assert.equal(resolveLocale("-en"), DEFAULT_LOCALE);
    assert.equal(resolveLocale("en-"), "en");
    assert.equal(resolveLocale("--"), DEFAULT_LOCALE);
    // 繁体落 zh（与 DEFAULT_LOCALE 同值，但走的是"认得"那条路，故用字面量而非常量）。
    assert.equal(resolveLocale("zh-Hant-TW"), "zh");
  });

  it("非字符串一律退默认，不抛（设置里的原始值类型不可信）", () => {
    for (const raw of [undefined, null, 7, true, {}, [], Symbol("x"), Number.NaN]) {
      assert.equal(resolveLocale(raw), DEFAULT_LOCALE);
    }
    // 空串与纯空白同样退默认，而不是落成一个空标签。
    assert.equal(resolveLocale(""), DEFAULT_LOCALE);
    assert.equal(resolveLocale("   "), DEFAULT_LOCALE);
  });
});

describe("resolveLocalePreference", () => {
  it("读官方 locale 命名空间里的 preference 字段", () => {
    assert.equal(resolveLocalePreference({ preference: "en" }), "en");
    assert.equal(resolveLocalePreference({ preference: "en-US" }), "en");
    assert.equal(resolveLocalePreference({ preference: "zh-CN" }), DEFAULT_LOCALE);
  });

  // 上游 `describe` 的返回形状由别的包拥有，这里不能假设它一定是对象。
  it("字段缺失、非对象与数组一律退默认", () => {
    assert.equal(resolveLocalePreference({}), DEFAULT_LOCALE);
    assert.equal(resolveLocalePreference(undefined), DEFAULT_LOCALE);
    assert.equal(resolveLocalePreference(null), DEFAULT_LOCALE);
    assert.equal(resolveLocalePreference(["en"]), DEFAULT_LOCALE);
    assert.equal(resolveLocalePreference("en"), DEFAULT_LOCALE);
  });

  it("只认自有键：原型上的 preference 不得改掉界面语言", () => {
    // 本函数读的是 settings 的**用户配置值**，不是 cordis 服务对象——后者才需要沿原型链
    // 探测方法（lib/record.ts 的 fieldOf，那边的原型链读取是有意为之的）。这里带上原型读取时，
    // 一次原型污染（`Object.prototype.preference = "en"`）就能把所有插件的界面语言翻成英文。
    const polluted = Object.create({ preference: "en" }) as Record<string, unknown>;
    assert.equal(
      resolveLocalePreference(polluted),
      DEFAULT_LOCALE,
      "原型上的 preference 不是配置值，必须当缺席处理",
    );
    // 自有键优先于原型键：加 hasOwn 不能反过来把合法的自有配置挡掉。
    const own = Object.assign(Object.create({ preference: "zh" }) as object, {
      preference: "en",
    });
    assert.equal(resolveLocalePreference(own), "en", "自有键照常生效");
  });

  it("Proxy 陷阱抛错时退默认，不把异常漏出函数", () => {
    // hasOwn 会触发 getOwnPropertyDescriptor trap、下标会触发 get trap；两者都可能抛。
    // 本函数的契约是「判不出来就退默认语言」，文案语言不该成为报错来源。
    const hostile = new Proxy(
      {},
      {
        getOwnPropertyDescriptor: () => {
          throw new Error("descriptor trap");
        },
        get: () => {
          throw new Error("get trap");
        },
      },
    );
    assert.equal(resolveLocalePreference(hostile), DEFAULT_LOCALE);
    const { proxy, revoke } = Proxy.revocable({}, {});
    revoke();
    assert.equal(resolveLocalePreference(proxy), DEFAULT_LOCALE);
  });

  // 断言对象是**官方导出的常量本身**，不是本包抄下来的字面量。写成后者时，用例名说的是
  // "与官方一致"，实际断言的却是本包自己——官方改名它照样通过，等于把要守的耦合排除在检查之外。
  it("命名空间与字段名与 dsh-client-locale 的常量一致", () => {
    assert.equal(LOCALE_SETTINGS_NAMESPACE, OFFICIAL_SETTINGS_NAMESPACE);
    assert.equal(LOCALE_PREFERENCE_FIELD, OFFICIAL_PREFERENCE_FIELD);
  });
});

describe("messagesFor", () => {
  it("两种语言各取到自己那份表", () => {
    assert.equal(messagesFor(catalog, "zh").refusal, "已拦截");
    assert.equal(messagesFor(catalog, "en").refusal, "blocked");
  });

  it("按引用返回，不复制表（每回合取文案不该有分配开销）", () => {
    assert.equal(messagesFor(catalog, "en"), catalog.en);
    assert.equal(messagesFor(catalog, "zh"), catalog.zh);
  });
});

describe("升级兼容：resolveLocale 的可认集合必须跟着官方 LOCALE_IDS 走", () => {
  it("官方 LOCALE_IDS 里每一门语言都能被 resolveLocale 认出来", () => {
    // 官方新增语言时，这个循环会把“类型已经放宽、显式解析尚未覆盖”的情况暴露为失败。
    // 这里不直接从 LOCALE_IDS 派生解析取值，因为那会让宿主侧解析模块在运行期依赖
    // dsh-client-locale；是否扩展语言集合由维护者结合客户端兼容范围决定。
    // 不额外断言元组长度：空集合会使下方默认值成员断言失败。
    for (const id of LOCALE_IDS) {
      // 主语言子标签写法同样要落位（en-US / zh-Hans-CN 都归到主语言）。
      assert.equal(resolveLocale(id), id, `官方支持的 ${id} 却选不中`);
      assert.equal(resolveLocale(`${id}-XX`), id, `${id}-XX 应当落到 ${id}`);
    }
  });

  it("dEFAULT_LOCALE 必须是官方 LOCALE_IDS 里的成员", () => {
    // 回退键不能落在官方语言集合之外，否则某次升级移除 zh 之后它会变成一个没人认识的值。
    assert.ok(LOCALE_IDS.includes(DEFAULT_LOCALE), `${DEFAULT_LOCALE} 不在官方 LOCALE_IDS 里`);
  });
});
