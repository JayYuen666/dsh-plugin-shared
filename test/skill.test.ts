// lib/skill.ts 单元测试：虚拟 skill 注册的判据全集（这里刻意不写条数——写死的数字第二天就会失真）。
//
// 为什么这七条要分开钉：`registerSkill` 的返回布尔是调用方**唯一的**反馈通道（它不抛），
// 而四种失败里「服务缺席」与「形状不对」在调用方看来都是 false——若不在这里逐格验证，
// 把 `ctx.get` 写成 `ctx.get("skill")`、或把收窄判成「非 null 即可」，都不会有任何用例变红。
//
// 受影响的公共面：本文件只钉 `lib/skill.ts` 的 `registerSkill`（经 `./tool` barrel 导出，
// 构建期解析为 `./internal/tool/skill`，不进根 barrel）；同步面：`test/index.test.ts`（BARREL_EXEMPT）、
// `test/build-host.test.ts`（entries ↔ lib/ 的一一对应）各登记了本模块，那两条管的是清单
// 漂移，行为判据只在这里。
import { describe, it } from "vitest";
import assert from "node:assert/strict";
import { registerSkill } from "../lib/skill.ts";

/** 一次 register 调用的记录：名字/说明/正文/来源，便于断言「原样转发、没有被改写」。
 *  `source` 是宿主 `validateDefinition()` 的必填项，独立成一名是为了让「少转发了它」
 *  在类型层就红，而不是等到宿主 `skill({ name })` 加载时抛 `source must be a string`。 */
interface Recorded {
  readonly name: string;
  readonly description: string;
  readonly content: string;
  readonly source: string;
}

/** 造一枚 skills 服务替身：`register` 记下每次调用并交回 disposer。
 *  `disposed` 记「撤销真的被调了」，`throwOnRegister` 造宿主同名二次注册那种抛错。 */
function skillsService(
  recorded: Recorded[],
  options: { readonly disposed?: string[]; readonly throwOnRegister?: string } = {},
): { register: (skill: Recorded) => () => void } {
  return {
    register(skill: Recorded): () => void {
      if (options.throwOnRegister !== undefined) {
        throw new Error(options.throwOnRegister);
      }
      recorded.push(skill);
      return () => {
        options.disposed?.push(skill.name);
      };
    },
  };
}

/** 造一个只有 `get` 的上下文替身；`provided` 决定 `ctx.get("skills")` 交回什么。 */
function contextOf(provided: unknown): { readonly get: (name: string) => unknown } {
  return {
    get: (name: string): unknown => (name === "skills" ? provided : undefined),
  };
}

const SPEC = { name: "zvec-grep", description: "检索规则", content: "正文" } as const;

/** 一次 `effect` 调用的账：次数、标签、以及工厂交回的 disposer（何时撤由用例决定）。
 *  好几格都在问「effect 到底有没有被调、标签是什么」，各自手写一遍只会各漏一格；账本收成
 *  一处之后，新增用例不必再复制那段 `calls += 1`。 */
interface EffectLog {
  calls: number;
  readonly labels: string[];
  readonly disposers: (() => void)[];
}

function effectLog(): EffectLog {
  return { calls: 0, labels: [], disposers: [] };
}

/**
 * 造一个「有 effect」的上下文替身：`get` 交回给定服务，`effect` 记账并在 `throwOnEffect`
 * 给了值时抛（模拟已经 disposed 的 fiber）。
 *
 * `get` 复用 {@link contextOf} 而不是各写一遍 `name === "skills"`：分散写时只有被改到的
 * 那一格会跟着旧名字走，其余用例仍在替 `get("skills")` 辩护——「取错服务名」这个真实
 * 失败形态就只在部分用例里可见。
 */
function contextWithEffect(
  provided: unknown,
  log: EffectLog,
  options: { readonly throwOnEffect?: string } = {},
): {
  readonly get: (name: string) => unknown;
  readonly effect: (execute: () => () => void, label?: string) => void;
} {
  return {
    ...contextOf(provided),
    effect: (execute: () => () => void, label?: string): void => {
      log.calls += 1;
      log.labels.push(label ?? "");
      if (options.throwOnEffect !== undefined) {
        throw new Error(options.throwOnEffect);
      }
      log.disposers.push(execute());
    },
  };
}

describe("registerSkill", () => {
  it("服务在场时把四个字段原样转发（含宿主必填的 source），并回 true", () => {
    const recorded: Recorded[] = [];
    const ctx = contextOf(skillsService(recorded));
    assert.equal(registerSkill(ctx, SPEC), true);
    assert.deepEqual(recorded, [
      { name: "zvec-grep", description: "检索规则", content: "正文", source: "runtime" },
    ]);
  });

  it("转发的字段集满足宿主 validateDefinition 的必需面：四个键齐全且 source 是非空字符串", () => {
    // 这条不是「转发三字段」的重述，它是**针对宿主契约的守卫**：宿主的 `register()` 只补
    // `invocation` 与 `provider`，`source` 原样落进 candidate；`get()` 才走
    // `validateDefinition()`，那里对 source 有 `typeof !== "string"` 就抛。少这一位时注册
    // 照样成功、目录里照样能看到，只有模型真的去加载全文才炸——门禁与首屏都看不出来。
    const recorded: Recorded[] = [];
    const ctx = contextOf(skillsService(recorded));
    assert.equal(registerSkill(ctx, SPEC), true);
    const [forwarded] = recorded;
    assert.ok(forwarded !== undefined, "一次成功的注册必须真的调用 register");
    for (const required of ["name", "description", "content", "source"] as const) {
      assert.ok(required in forwarded, `转发对象缺少宿主必填字段 ${required}`);
    }
    assert.equal(typeof forwarded.source, "string");
    assert.notEqual(forwarded.source, "");
  });

  it("调用方给了 source 就用它，不覆盖成默认值", () => {
    const recorded: Recorded[] = [];
    const ctx = contextOf(skillsService(recorded));
    assert.equal(registerSkill(ctx, { ...SPEC, source: "@jayyuen66/dsh-zvec-grep" }), true);
    assert.equal(recorded[0]?.source, "@jayyuen66/dsh-zvec-grep");
  });

  it("source 的缺省只挡 null/undefined：空串原样转发，不被改写成 runtime", () => {
    // `spec.source ?? DEFAULT_SKILL_SOURCE` 的语义边界必须钉死，否则「改成 `||` 兜底」和
    // 「改成 `source.trim() || default`」两种改写都不会让任何用例变红，而它们改的是**转发
    // 给宿主的取值**：宿主 `validateDefinition()` 只判 `typeof === "string"`，空串照样入库。
    // 空串落在 `SkillSpec.source` 声明域之外（那里写的是「任意非空字符串」），所以这里断言
    // 的不是「空串合法」，而是「本函数只补缺省、不改写调用方给的值」。
    const recorded: Recorded[] = [];
    const ctx = contextOf(skillsService(recorded));
    assert.equal(registerSkill(ctx, { ...SPEC, source: "" }), true);
    assert.equal(recorded[0]?.source, "");
  });

  it("source 显式给 undefined 时按缺省 runtime 转发（与「没写这一位」同一条路径）", () => {
    // 可选属性的两种「没给」在运行期是两条不同的输入：`{}` 里根本没有这个键，
    // `{ source: undefined }` 里有键但值为 undefined。`??` 对两者一视同仁，这条钉住它；
    // 换成 `"source" in spec ? spec.source : default` 时这一格会红。
    const recorded: Recorded[] = [];
    const ctx = contextOf(skillsService(recorded));
    assert.equal(registerSkill(ctx, { ...SPEC, source: undefined }), true);
    assert.equal(recorded[0]?.source, "runtime");
  });

  it("服务缺席（精简 profile）时回 false 且不抛", () => {
    assert.equal(registerSkill(contextOf(undefined), SPEC), false);
  });

  it("ctx.get 自身抛错时也回 false，不把异常穿给 apply", () => {
    // 「服务缺席」与「取服务就炸」是两条不同的通道：前者 get 正常回 undefined，后者
    // 精简 profile 的 ctx、proxy 化的 ctx、或已 disposed 的 ctx 会直接抛。契约是
    // 「任何失败形态都回 false」，所以 get 也要在 try 里。
    const ctx = {
      get: (): unknown => {
        throw new Error("ctx disposed");
      },
    };
    assert.equal(registerSkill(ctx, SPEC), false);
  });

  it("交回来的东西形状不对时回 false：null、字符串、空对象、register 不是函数", () => {
    // 四格各自成一条是必要的：把收窄写成「非 null 即可」时只有后两条会红，
    // 写成「只要 typeof === object」时前两条仍然绿——它们量的是不同的东西。
    // 断言信息用下标而不是把值拼进字符串：`String(对象)` 会走默认的 [object Object]，
    // lint 会把那类插值判成「拿到的是你并不了解的形状」。
    const impostors: readonly unknown[] = [null, "skills", {}, { register: "not-a-function" }];
    for (const [index, bogus] of impostors.entries()) {
      assert.equal(registerSkill(contextOf(bogus), SPEC), false, `冒充形态 #${String(index)}`);
    }
  });

  it("正文为空时不注册：一次 register 都不该发生", () => {
    // 「空正文」出现在两种正常装配里（诊断全关 / 降级装配），此时注册一枚点开什么都没有的
    // skill 只会污染模型目录，所以这一格必须是「不调用」，而不是「调用但内容为空」。
    const recorded: Recorded[] = [];
    const ctx = contextOf(skillsService(recorded));
    assert.equal(registerSkill(ctx, { ...SPEC, content: "" }), false);
    assert.deepEqual(recorded, []);
  });

  it("正文只有空白（换行/空格/制表符拼出来的）时也不注册", () => {
    // 降级装配里正文常见形态是把若干段落 join("\n")：诊断全关时那几段就是空串，
    // 拼完长度不为 0 而模型点开什么都读不到。判据必须是去空白后为空。
    for (const blank of ["\n", "   ", "\t\n \n", "\r\n"]) {
      const recorded: Recorded[] = [];
      const ctx = contextOf(skillsService(recorded));
      assert.equal(registerSkill(ctx, { ...SPEC, content: blank }), false, JSON.stringify(blank));
      assert.deepEqual(recorded, [], JSON.stringify(blank));
    }
  });

  it("服务的 register 是抛错 getter 时回 false，不把异常穿给 apply", () => {
    // 收窄判定要读 `register` 这一位，而它是访问器属性或带 get 陷阱的 Proxy 时这一读就抛。
    // 契约是「任何失败形态都回 false」，所以读取本身也要在 try 里。
    const hostile = {
      get register(): never {
        throw new Error("register getter 炸了");
      },
    };
    assert.equal(registerSkill(contextOf(hostile), SPEC), false);
  });

  it("注册抛错时回 false，不把异常穿给 apply", () => {
    // 宿主 `register` 会抛两种：同名二次注册（卸载后重新装配 / 双挂）与 validateDefinition
    // 拒绝。调用点在 apply 里，异常穿出去会让整条 fiber 落 failed —— 一枚提示词组织用的
    // skill 不值得让插件装不上。
    const recorded: Recorded[] = [];
    const ctx = contextOf(skillsService(recorded, { throwOnRegister: "already registered" }));
    assert.equal(registerSkill(ctx, SPEC), false);
    assert.deepEqual(recorded, []);
  });

  it("有 effect 时把注册的撤销权交给调用方 fiber", () => {
    // 不接管就是「卸载后 skill 还在目录里」：下一次装配再注册同名条目只会被 first-wins
    // 忽略，而目录里那一条其实是上一轮的。
    const recorded: Recorded[] = [];
    const disposed: string[] = [];
    const log = effectLog();
    const ctx = contextWithEffect(skillsService(recorded, { disposed }), log);
    assert.equal(registerSkill(ctx, SPEC), true);
    assert.deepEqual(log.labels, ['registerSkill("zvec-grep")']);
    assert.equal(log.disposers.length, 1);
    // 交出去的只是**撤销权**，工厂里那句 `() => dispose` 不该被当场执行：
    // 什么时候撤由调用方 fiber 决定。少了这一条，把 disposer 直接跑一遍的实现也是绿的。
    assert.deepEqual(disposed, []);
    log.disposers[0]?.();
    assert.deepEqual(disposed, ["zvec-grep"]);
  });

  it("effect 缺席时照旧注册成功（精简宿主 / 测试替身）", () => {
    const recorded: Recorded[] = [];
    const service = skillsService(recorded);
    assert.equal(registerSkill(contextOf(service), SPEC), true);
    assert.equal(recorded.length, 1);
  });

  it("注册没交回 disposer 时照旧回 true，也不去调 effect", () => {
    // 宿主的契约是「register 交回 disposer」，但精简实现或替身可能什么都不交。
    // 那一格不该被当成注册失败（skill 确实进目录了），也不该拿 undefined 去 effect。
    const recorded: Recorded[] = [];
    const log = effectLog();
    // 交回 undefined 的服务：`register` 的声明说给 disposer，替身可以什么都不给。
    const service = {
      register(skill: Recorded): (() => void) | undefined {
        recorded.push(skill);
        return undefined;
      },
    };
    assert.equal(registerSkill(contextWithEffect(service, log), SPEC), true);
    assert.equal(recorded.length, 1);
    assert.equal(log.calls, 0);
  });

  it("effect 抛错时立刻撤销注册并回 false", () => {
    // effect 挂不上通常意味着 ctx 已经 disposed：注册已经发生，但撤销永远不会执行。
    // 不在这里退掉，skill 就会留在目录里，下一次装配再注册同名条目只会被 first-wins 忽略。
    const recorded: Recorded[] = [];
    const disposed: string[] = [];
    const log = effectLog();
    const ctx = contextWithEffect(skillsService(recorded, { disposed }), log, {
      throwOnEffect: "fiber already disposed",
    });
    assert.equal(registerSkill(ctx, SPEC), false);
    assert.equal(recorded.length, 1);
    // effect 真被调过才谈得上「挂不上」；只断言 disposed 非空时，一个不调 effect 就直接
    // 撤销的实现也会绿。
    assert.equal(log.calls, 1);
    assert.deepEqual(disposed, ["zvec-grep"]);
  });

  it("effect 抛错且 dispose 也抛错时仍回 false，不外抛", () => {
    // 宿主已经不可用时 dispose 也可能失败；不能让异常穿出 apply。
    // 三件事分别计数：effect 真被调过、dispose 真被尝试过、异常没外抛。只断言
    // 「回 false + register 调过一次」时，「effect 抛错后直接 return false、根本不试
    // dispose」这种泄漏实现也是绿的。
    const recorded: Recorded[] = [];
    let disposeCalls = 0;
    const service = {
      register(skill: Recorded): () => void {
        recorded.push(skill);
        return () => {
          disposeCalls += 1;
          throw new Error("host gone");
        };
      },
    };
    const log = effectLog();
    const ctx = contextWithEffect(service, log, { throwOnEffect: "fiber already disposed" });
    assert.equal(registerSkill(ctx, SPEC), false);
    assert.equal(recorded.length, 1);
    assert.equal(log.calls, 1);
    assert.equal(disposeCalls, 1);
  });

  it("每次调用只注册一枚，回执是布尔而不是 disposer", () => {
    const recorded: Recorded[] = [];
    const ctx = contextOf(skillsService(recorded));
    const first = registerSkill(ctx, SPEC);
    const second = registerSkill(ctx, { ...SPEC, name: "other" });
    assert.equal(first, true);
    assert.equal(second, true);
    assert.deepEqual(
      recorded.map((skill) => skill.name),
      ["zvec-grep", "other"],
    );
  });
});
