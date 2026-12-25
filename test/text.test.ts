// lib/text 单元测试：截断不得把代理对切成半。
// 为什么单独测：宿主把工具结果持久化进会话日志，一个孤立高代理会让该会话之后的
// 每次 Messages 请求都失败（上游同缺陷见 dsh PR #4827）。这里用字面量固定两端的截断行为。
import { describe, it } from "vitest";
import assert from "node:assert/strict";
import { truncateCodePoints, truncateEnd, truncateStart } from "../lib/text.ts";

// 四个边界即代理区：高代理 0xD800–0xDBFF、低代理 0xDC00–0xDFFF（按升序）。写十进制是因为
// oxfmt 小写 hex 数字、oxlint 又要求大写，两条检查在 hex 字面量上互斥（实测）。
const LONE_HIGH = 55_296;
const HIGH_CE = 56_319;
const LOW_START = 56_320;
const LOW_CE = 57_343;
// BMP 上界 0xFFFF：合法代理对被 codePointAt 合成一个越过它的码点，逐个扫描时要连下半个一起
// 跳过，否则那个正常的低代理会被读成"孤立低代理"而误判失败。
const BMP_CE = 65_535;

describe("truncateEnd（前切，防尾部孤立高代理）", () => {
  it("切点落在高代理之后 ⇒ 丢掉该高代理", () => {
    const out = truncateEnd("审查结论：有问题\u{1F468}‍\u{1F469}", 9);
    assert.equal(out, "审查结论：有问题");
    const last = out.codePointAt(out.length - 1);
    assert.ok(
      !(last !== undefined && last >= LONE_HIGH && last <= HIGH_CE),
      `尾部仍是孤立高代理: 0x${last?.toString(16)}`,
    );
  });

  it("不超长 ⇒ 原样返回", () => {
    assert.equal(truncateEnd("短文本", 500), "短文本");
  });

  it("切点落在合法位置 ⇒ 保留完整代理对", () => {
    // 切点 4 正落在代理对**之后**（原文 6 码元，确实发生了截断），完整对原样保留。
    assert.equal(truncateEnd("ab\u{1F600}cd", 4), "ab\u{1F600}");
  });

  it("零/负预算 ⇒ 空串（`maxChars <= 0` 时切点就是空串，不是整串）", () => {
    assert.equal(truncateEnd("abc", 0), "");
    assert.equal(truncateEnd("abc", -5), "");
    assert.equal(truncateEnd("", 0), "");
    // 下面三条里只有前两条是改用官方件后的守卫检查：官方裸函数实测
    // truncate("abcdefgh", -5) === "abc"、(-1) === "abcdefg"（slice 把负数解释成
    // "从尾部倒数"），去掉 Math.max(0, ·) 后这两条立即失败。第三条不是检查点——
    // 实测 off("abcdefgh", -Infinity) === ""，与约定值相同，去掉守卫也不失败；
    // 它固定的是"负无穷预算与负有限预算同样返回空串"这条约定边界，别把它当证据。
    assert.equal(truncateEnd("abcdefgh", -5), "");
    assert.equal(truncateEnd("abcdefgh", -1), "");
    assert.equal(truncateEnd("abcdefgh", Number.NEGATIVE_INFINITY), "");
  });

  it("NaN 预算 ⇒ 空串（与 truncateStart 同做法，文件头那句声明靠这一条成立）", () => {
    // 调用方把预算算成 `余量 - 已用量` 就可能交出 NaN（0/0、Infinity-Infinity）。
    // 这里不是在找规则漏洞：NaN 走不进 `text.length <= maxChars`，也不走 `slice(0, 0)`，
    // 它是**第三条**通路；两端必须逐条对上。
    assert.equal(truncateEnd("abc", Number.NaN), "");
    assert.equal(truncateEnd("abc\u{1F600}", Number.NaN), "");
  });
});

describe("truncateCodePoints（按码点预算，不是码元）", () => {
  it("emoji 各算一个码点：切 2 个码点保留 2 个完整 emoji", () => {
    // 每个 emoji 是 2 个 UTF-16 码元；按码元预算的 truncateEnd(s, 2) 只能留一个。
    assert.equal(truncateCodePoints("\u{1F600}\u{1F601}\u{1F602}", 2), "\u{1F600}\u{1F601}");
  });

  it("预算够长 ⇒ 一个码点都不少", () => {
    assert.equal(truncateCodePoints("短文本", 500), "短文本");
  });

  it("零 / 负 / NaN 预算返回空串；Infinity 交回整串", () => {
    // 消费方是「给模板留 N 个字」，预算算错时宁可不留也不能整段泄出去。
    assert.equal(truncateCodePoints("abc", 0), "");
    assert.equal(truncateCodePoints("abc", -5), "");
    assert.equal(truncateCodePoints("abc", Number.NaN), "");
    assert.equal(truncateCodePoints("abc", Number.POSITIVE_INFINITY), "abc");
  });

  it("小数预算向下取整，不多放行一个码点", () => {
    // 不取整时 `counted >= 2.5` 要到 3 才成立，2.5 个码点的预算会切出 3 个码点。
    assert.equal(truncateCodePoints("abcde", 2.5), "ab");
    assert.equal(truncateCodePoints("abcde", 0.5), "");
  });

  it("切点永远落在码点边界上：结果里不会出现孤立代理", () => {
    const out = truncateCodePoints("a\u{1F600}b", 2);
    assert.equal(out, "a\u{1F600}");
    assert.equal(out.length, 3, "一个 ASCII + 一个占两码元的 emoji");
  });

  it("与 truncateEnd 的差别就体现在预算单位上（同一输入两种结果）", () => {
    const text = "\u{1F600}\u{1F601}";
    assert.equal(truncateCodePoints(text, 2).length, 4, "按码点：两个 emoji 全留");
    assert.equal(truncateEnd(text, 2).length, 2, "按码元：只留一个 emoji");
  });
});

describe("truncateStart（后切，防首部孤立低代理）", () => {
  it("切点落在高代理与低代理之间 ⇒ 丢掉首部低代理，且保留量不塌陷", () => {
    const out = truncateStart("前置内容\u{1F468}‍\u{1F469}尾部内容", 8);
    assert.ok(
      out.length > 0,
      "返回空串会让下面的 codePointAt 取到 undefined 而假绿（vacuous pass）",
    );
    const first = out.codePointAt(0);
    assert.ok(
      !(first !== undefined && first >= LOW_START && first <= LOW_CE),
      `首部仍是孤立低代理: 0x${first?.toString(16)}`,
    );
    // 这条固定"确实保留了尾部内容"的断言，而不是只验证没坏
    assert.ok(out.includes("尾部内容"), `应保留尾部可见内容，实得 ${JSON.stringify(out)}`);
  });

  it("切点落在合法位置 ⇒ 预算原样保住", () => {
    // 与 truncateEnd 的合法截断位置用例对称：截断位置没切开代理对时一个码元也不少。
    assert.equal(truncateStart("前置内容\u{1F468}‍\u{1F469}尾部内容", 4), "尾部内容");
  });

  it("不超长 ⇒ 原样返回", () => {
    assert.equal(truncateStart("短文本", 500), "短文本");
  });

  it("零/负预算 ⇒ 空串，与 truncateEnd 同做法（不是把整串吐回去）", () => {
    assert.equal(truncateStart("abc", 0), "");
    assert.equal(truncateStart("abc", -5), "");
    assert.equal(truncateStart("", 0), "");
  });

  it("NaN 预算 ⇒ 空串，与 truncateEnd(text, NaN) 同做法", () => {
    // 改动前这里是"整串"：`NaN <= 0` 为 false 走不进守卫，`slice(-NaN)` 即 `slice(0)`。
    // 判定力度：把守卫写成 `minChars <= 0` 这条就会失败（两端"行为相同"那句话又变成假话）。
    assert.equal(truncateStart("abc", Number.NaN), "");
    assert.equal(truncateStart("abc\u{1F600}", Number.NaN), "");
  });

  it("不足一枚码元的正预算 ⇒ 空串（slice 的取整会把它变成 slice(0) 的整串）", () => {
    // 0 < minChars < 1 是第三个"预算不可用"的形态：ToIntegerOrInfinity(-0.5) 得 -0，
    // 于是 slice(-0.5) 等价 slice(0)，返回整串。按比例算出来的预算就可能落进这一类。
    assert.equal(truncateStart("0123456789abcdef", 0.5), "");
    assert.equal(truncateStart("0123456789abcdef", 0.999999), "");
    // 反向的一侧：够一个码元时照常后切，不因这次收紧被误伤。
    assert.equal(truncateStart("0123456789abcdef", 1), "f");
  });
});

describe("两端拼接（failureDetail 的用法）", () => {
  // 周期 24 个码元的串，预算取 41 与 55：41 的截断位置落在高代理上、55 的落在低代理上，
  // 两端都得被削掉一个。旧的 40/40 两个截断位置都落在合法边界上，对**没截断过的原串**同样
  // 成立，把被测实现换成空操作，下面那条扫描也照样通过，完全约束不住实现。
  const detail = "错误：路径 /repo 校验失败\u{1F6D1}请修正后重试".repeat(30);

  it("预算各切进一枚半代理 ⇒ 两端长度各少 1（钉住确实动了刀）", () => {
    assert.equal(truncateEnd(detail, 41).length, 40, "尾部孤立高代理没被削掉");
    assert.equal(truncateStart(detail, 55).length, 54, "首部孤立低代理没被削掉");
  });

  it("头切 + 尾切拼起来后整串无孤立代理", () => {
    const joined = `${truncateEnd(detail, 41)}|${truncateStart(detail, 55)}`;
    let i = 0;
    while (i < joined.length) {
      const code = joined.codePointAt(i)!;
      if (code >= LONE_HIGH && code <= HIGH_CE) {
        assert.fail(`位置 ${i} 是孤立高代理`);
      }
      if (code >= LOW_START && code <= LOW_CE) {
        assert.fail(`位置 ${i} 是孤立低代理`);
      }
      i += code > BMP_CE ? 2 : 1;
    }
  });

  it("两端在无限预算下同做法：整串原样返回（而不是空串）", () => {
    // NaN 的两条路径已经各有用例钉住；Infinity 是另一种"预算不可用"的形态：
    // truncateStart 走 `text.length <= Infinity` 直接交回整串，truncateEnd 交给官方件
    // 的 slice(0, Infinity) 也交回整串。两者必须同向，否则"预算取自配置"时两端会分叉。
    const text = "abc\u{1F600}def";
    assert.equal(truncateStart(text, Number.POSITIVE_INFINITY), text);
    assert.equal(truncateEnd(text, Number.POSITIVE_INFINITY), text);
    // 负无穷归入"预算 ≤ 0"一类，返回空串，与零预算行为相同。
    assert.equal(truncateStart(text, Number.NEGATIVE_INFINITY), "");
    assert.equal(truncateEnd(text, Number.NEGATIVE_INFINITY), "");
  });

  it("空串与「预算恰好等于串长」两端都原样返回", () => {
    assert.equal(truncateEnd("", 0), "");
    assert.equal(truncateStart("", 0), "");
    assert.equal(truncateStart("", 5), "");
    assert.equal(truncateEnd("abc", 3), "abc");
    assert.equal(truncateStart("abc", 3), "abc");
    // 只有超出时才截断，且截断位置落在合法位置时保留量不受影响。
    assert.equal(truncateEnd("abcd", 3), "abc");
    assert.equal(truncateStart("abcd", 3), "bcd");
  });
});

describe("兼容：truncateEnd 依赖的官方件仍在装着的 DSH 里", () => {
  it("官方 truncateWithoutSplittingSurrogatePair 存在且可调用", async () => {
    // lib/text.ts 的文件头记着：官方件在 0.2.0-rc.2 存在、在 0.1.7-alpha.1 不存在。
    // 类型检查挡得住"导出被删"（tsc 会报错），但挡不住**运行期拿到 undefined**——例如
    // 消费插件装在另一份更老的 DSH 上。那种情况下 truncateEnd 会在第一次调用时抛
    // TypeError，而它的调用点全在把工具结果写进会话日志的路径上。
    // 本包把 DSH 依赖钉在开发基线（`0.4.0-alpha.1`），但各消费插件自己的 DSH 由宿主决定，
    // 而 peer 窗口是按 `0.4.0-alpha.1` 线吃的，所以这里把"符号存在且是函数"当成一条要固定的约定。
    const official = await import("@deepseek-ai/dsh-output-retention");
    assert.equal(typeof official.truncateWithoutSplittingSurrogatePair, "function");
    // 顺带固定它确实是我们以为的那件事：截断位置切开代理对时丢的是尾部那个孤立高代理。
    assert.equal(official.truncateWithoutSplittingSurrogatePair("a\u{1F600}", 1), "a");
    assert.equal(official.truncateWithoutSplittingSurrogatePair("a\u{1F600}b", 3), "a\u{1F600}");
  });
});
