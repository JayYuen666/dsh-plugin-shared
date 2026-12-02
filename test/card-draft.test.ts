// @vitest-environment happy-dom
// lib/card-ui/draft.ts 的 `useCardDraft()` 行为判据：草稿优先、差异计数、丢弃与收窄。
//
// 这套状态原先在七张设置卡上各写一遍；收进 shared 后，真正会出错的地方都不是类型能拦的：
// `eff` 读错来源会让受控输入吞键击、`pendingCount` 漏掉越界字段会让保存条显示「没有修改」、
// `discard` 不清越界集会留下红框。本文件用最小探针把这几条逐条钉住。
import { describe, it } from "vitest";
import assert from "node:assert/strict";
import { createElement } from "react";
import type { ReactElement } from "react";
import { useCardDraft } from "../lib/card-ui/draft.ts";
import { click, mount, textOf } from "./card-ui-helpers.ts";

const VALUE = { alpha: "base", beta: 2, constructor: "ctor-base" } as const;

/** 探针：把草稿层摊到 DOM 上，让用例从外面读写。 */
function Probe(props: {
  readonly onReady: (ready: ReturnType<typeof useCardDraft>) => void;
  readonly parseField?: (field: string, value: unknown) => unknown;
  /** 外部快照；缺省用本文件的 VALUE。要测「快照更新后草稿的行为」时由用例重渲染。 */
  readonly snapshot?: Record<string, unknown>;
}): ReactElement {
  const state = useCardDraft(props.snapshot ?? VALUE, {
    ...(props.parseField === undefined ? {} : { parseField: props.parseField }),
    onDiscard: () => {
      Reflect.set(globalThis, "__draftDiscarded", true);
    },
  });
  props.onReady(state);
  const effAlpha = String(state.eff("alpha"));
  const effBeta = String(state.eff("beta"));
  // `constructor` 在 `{}` 上沿原型链可读；`field in touched` 会把它误当成草稿。
  const effConstructor = String(state.eff("constructor"));
  const effDelta = String(state.eff("delta"));
  const dirty = state.dirtyKeys.join(",");
  const pending = String(state.pendingCount);
  return createElement(
    "div",
    null,
    createElement("span", { className: "effAlpha" }, effAlpha),
    createElement("span", { className: "effBeta" }, effBeta),
    createElement("span", { className: "effConstructor" }, effConstructor),
    // `delta` 不在快照里：用来钉「清空一个本就没有值的字段」这一态（差异为 0，撤销入口灰着）。
    createElement("span", { className: "effDelta" }, effDelta),
    createElement("span", { className: "dirty" }, dirty),
    createElement("span", { className: "pending" }, pending),
    createElement(
      "button",
      {
        type: "button",
        className: "setAlpha",
        onClick: () => {
          state.setField("alpha", "draft");
        },
      },
      "setAlpha",
    ),
    createElement(
      "button",
      {
        type: "button",
        className: "clearAlpha",
        onClick: () => {
          state.clearField("alpha");
        },
      },
      "clearAlpha",
    ),
    createElement(
      "button",
      {
        type: "button",
        className: "setBeta",
        onClick: () => {
          state.setField("beta", "4");
        },
      },
      "setBeta",
    ),
    createElement(
      "button",
      {
        type: "button",
        className: "markBeta",
        onClick: () => {
          state.invalid.reportInvalid("beta", true);
        },
      },
      "markBeta",
    ),
    createElement(
      "button",
      {
        type: "button",
        className: "clearDelta",
        onClick: () => {
          state.clearField("delta");
        },
      },
      "clearDelta",
    ),
    createElement(
      "button",
      { type: "button", className: "discard", onClick: state.discard },
      "discard",
    ),
  );
}

/**
 * 挂载探针并记录最近一次句柄。
 * @param parseField - 可选的草稿收窄函数
 * @returns 容器与句柄
 */
async function mountProbe(
  parseField?: (field: string, value: unknown) => unknown,
  snapshot?: Record<string, unknown>,
): Promise<{
  readonly container: HTMLElement;
  readonly latest: () => ReturnType<typeof useCardDraft>;
  /** 换一份外部快照重渲染（同一组件实例，模拟宿主推送新值）。 */
  readonly rerender: (next: Record<string, unknown>) => Promise<void>;
}> {
  let latest: ReturnType<typeof useCardDraft> | undefined;
  const elementOf = (current: Record<string, unknown> | undefined): ReactElement =>
    createElement(Probe, {
      onReady: (ready) => {
        latest = ready;
      },
      ...(parseField === undefined ? {} : { parseField }),
      ...(current === undefined ? {} : { snapshot: current }),
    });
  const view = await mount(elementOf(snapshot));
  return {
    container: view.container,
    latest: (): ReturnType<typeof useCardDraft> => {
      if (latest === undefined) {
        throw new Error("探针还没渲染过");
      }
      return latest;
    },
    rerender: (next: Record<string, unknown>): Promise<void> => view.render(elementOf(next)),
  };
}

/**
 * 取必然存在的节点。
 * @param container - 容器
 * @param selector - 选择器
 * @returns 节点
 */
function nodeOf(container: HTMLElement, selector: string): Element {
  const found = container.querySelector(selector);
  assert.ok(found !== null, `找不到节点：${selector}`);
  return found;
}

describe("useCardDraft", () => {
  it("起始态：eff 读快照、没有差异、没有越界", async () => {
    const { container } = await mountProbe();
    assert.equal(textOf(container, ".effAlpha"), "base");
    assert.equal(textOf(container, ".effBeta"), "2");
    assert.equal(textOf(container, ".effConstructor"), "ctor-base", "继承键不算草稿");
    assert.equal(textOf(container, ".dirty"), "");
    assert.equal(textOf(container, ".pending"), "0");
  });

  it("setField 后 eff 优先读草稿，dirty 只列改过的键", async () => {
    const { container } = await mountProbe();
    await click(nodeOf(container, ".setAlpha"));
    assert.equal(textOf(container, ".effAlpha"), "draft");
    assert.equal(textOf(container, ".effBeta"), "2", "未改过的字段必须继续跟随快照");
    assert.equal(textOf(container, ".effConstructor"), "ctor-base", "改其它键不影响继承键读取");
    assert.equal(textOf(container, ".dirty"), "alpha");
  });

  it("clearField 写 undefined：键仍在草稿里（unset 语义，不是恢复快照）", async () => {
    const { container, latest } = await mountProbe();
    await click(nodeOf(container, ".clearAlpha"));
    assert.equal(textOf(container, ".effAlpha"), "undefined");
    assert.equal(textOf(container, ".dirty"), "alpha", "快照侧有值，清空计一次差异");
    // 关键：不能只断言读取值。删键也会让 eff 变成 undefined（跟随快照恰好也是空），
    // 但删键是「恢复跟随」，写 undefined 是「unset」，两者后续行为完全不同——
    // 快照一更新，前者跟着变、后者仍遮着。
    assert.equal(Object.hasOwn(latest().touched, "alpha"), true, "自有键必须仍然存在");
    latest().setTouched({ alpha: undefined });
    assert.equal(textOf(container, ".pending"), "1");
  });

  it("越界字段计入 pendingCount（按字段去重，不重复计一次草稿 + 一次越界）", async () => {
    const { container } = await mountProbe();
    await click(nodeOf(container, ".setAlpha"));
    await click(nodeOf(container, ".markBeta"));
    assert.equal(textOf(container, ".pending"), "2");
    await click(nodeOf(container, ".markBeta"));
    assert.equal(textOf(container, ".pending"), "2", "同一字段重复上报不重复计数");
  });

  it("discard 清空草稿、越界集并跑 onDiscard；resetToken 推进", async () => {
    Reflect.set(globalThis, "__draftDiscarded", false);
    const { container, latest } = await mountProbe();
    await click(nodeOf(container, ".setAlpha"));
    await click(nodeOf(container, ".markBeta"));
    const tokenBefore = latest().invalid.resetToken;
    await click(nodeOf(container, ".discard"));
    assert.equal(textOf(container, ".effAlpha"), "base");
    assert.equal(textOf(container, ".pending"), "0");
    assert.equal(latest().invalid.blocked, false);
    assert.equal(latest().invalid.resetToken, tokenBefore + 1);
    assert.equal(Reflect.get(globalThis, "__draftDiscarded"), true);
  });

  it("parseField 只作用于草稿值，未改过的字段仍读快照原值", async () => {
    const { container } = await mountProbe((field, value) =>
      field === "beta" ? Number(value) + 1 : value,
    );
    await click(nodeOf(container, ".setAlpha"));
    await click(nodeOf(container, ".setBeta"));
    assert.equal(textOf(container, ".effAlpha"), "draft");
    assert.equal(textOf(container, ".effBeta"), "5", "草稿值 beta=4 经 parseField +1 后渲染成 5");
  });

  it("外部快照更新：碰过的字段仍读草稿，没碰过的字段跟着快照走", async () => {
    const { container, rerender } = await mountProbe();
    await click(nodeOf(container, ".setAlpha"));
    assert.equal(textOf(container, ".effAlpha"), "draft");
    await rerender({ alpha: "pushed", beta: 7, constructor: "ctor-base" });
    assert.equal(textOf(container, ".effAlpha"), "draft", "改过的字段不能被外部快照盖回去");
    assert.equal(textOf(container, ".effBeta"), "7", "没碰过的字段必须跟随新快照");
  });

  it("清空快照里没有的字段：不产生差异，撤销入口保持灰着（有意的 unset 语义）", async () => {
    // 这是用户报的「输入框空、pendingCount 却是 0」那一态。判定为**符合设计**：
    // 快照侧本来就没有该键，清空它并没有改变任何已提交值，因此没有可撤销的差异；
    // `touched` 里留一个显式 undefined 只是遮住快照（这里快照也没有），不会提交任何东西。
    const { container, latest } = await mountProbe();
    await click(nodeOf(container, ".clearDelta"));
    assert.equal(textOf(container, ".effDelta"), "undefined");
    assert.equal(Object.hasOwn(latest().touched, "delta"), true, "键仍写进草稿层");
    assert.deepEqual(latest().dirtyKeys, [], "与快照一致（undefined ≡ 缺失）→ 无差异");
    assert.equal(textOf(container, ".pending"), "0", "没有差异也没有越界");
  });

  it("快照引用没变的重渲交回同一个 dirtyKeys 数组", async () => {
    // `dirtyKeys` 是递归深比较的产物，而各卡常把它写进 useEffect / useMemo 的依赖数组。
    // 每轮新数组会让依赖「每次渲染都变」，轻则白跑、重则自激。
    const { latest, rerender } = await mountProbe(undefined, VALUE);
    const before = latest().dirtyKeys;
    await rerender(VALUE);
    assert.equal(latest().dirtyKeys, before, "依赖没变时必须交回同一份");
  });

  it("同一字段既在 dirtyKeys 又在 invalid.fields 时 pendingCount 只计一次", async () => {
    const { container, latest } = await mountProbe();
    // beta 先改（进入 dirtyKeys），再被标为越界——这正是 NumberField 保留上次合法草稿、
    // 同时把该字段判成非法的形态。两条派生值各自如实，计数靠 Set 去重。
    await click(nodeOf(container, ".setBeta"));
    await click(nodeOf(container, ".markBeta"));
    assert.deepEqual(latest().dirtyKeys, ["beta"], "dirtyKeys 只看值，不因越界而剔除");
    assert.equal(latest().invalid.fields.has("beta"), true);
    assert.equal(textOf(container, ".pending"), "1", "同一字段在两侧只计一次");
  });
});
