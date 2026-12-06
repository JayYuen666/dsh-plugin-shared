// test/gates-baseline.test.ts —— 基线读取三态、单向判据与 --update 拒绝面的直接单测。
import { describe, it, onTestFinished, vi } from "vitest";
import assert from "node:assert/strict";
import {
  mkdir,
  mkdtemp,
  open,
  readFile,
  readdir,
  rm,
  stat,
  utimes,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import {
  BaselineLockError,
  baselineCount,
  baselineItems,
  baselineNewItems,
  entryFromIssues,
  entryFromResult,
  loadBaselineState,
  planUpdate,
  saveBaseline,
  withBaselineLock,
} from "../lib/gates/baseline.ts";
import { writeRepoFile } from "../lib/gates/files.ts";

import type { BaselineEntry, BaselineFile, GateIssue, GateResult } from "../lib/gates/types.ts";

const BASELINE = ".gates/baseline.json";
const EMPTY: BaselineFile = { version: 1, gates: {} };
const DIGEST = "0123456789abcdef";

async function repoWith(files: Record<string, string>): Promise<string> {
  const root = await mkdtemp(path.join(tmpdir(), "gates-baseline-"));
  onTestFinished(async () => {
    await rm(root, { recursive: true, force: true });
  });
  await Promise.all(
    Object.entries(files).map(([relativePath, content]) =>
      writeRepoFile(root, relativePath, content),
    ),
  );
  return root;
}

const issue = (id: string): GateIssue => ({ id, file: "a.ts", message: id });

describe("loadBaselineState", () => {
  it("区分缺失、有效与无效，不再把坏文件折成空基线", async () => {
    const root = await repoWith({
      [BASELINE]: JSON.stringify({
        version: 1,
        gates: { a: { count: 1, reason: "存量", items: ["a:1"] } },
        unchecked: { "a.lock": DIGEST },
      }),
      "bad/json.json": "{",
      "bad/version.json": JSON.stringify({ version: 2, gates: {} }),
      "bad/gates.json": JSON.stringify({ version: 1, gates: [] }),
      "bad/entry.json": JSON.stringify({ version: 1, gates: { a: { count: 1 } } }),
      "bad/items.json": JSON.stringify({
        version: 1,
        gates: { a: { count: 1, reason: "x", items: ["a", "b"] } },
      }),
      "bad/digest.json": JSON.stringify({ version: 1, gates: {}, unchecked: { "a.lock": "abcd" } }),
    });
    const missing = await loadBaselineState(root, "missing.json");
    assert.equal(missing.status, "missing");
    const valid = await loadBaselineState(root, BASELINE);
    assert.ok(valid.status === "valid");
    assert.deepEqual(valid.baseline.gates["a"], {
      count: 1,
      reason: "存量",
      items: ["a:1"],
    });
    const badFiles = [
      "bad/json.json",
      "bad/version.json",
      "bad/gates.json",
      "bad/entry.json",
      "bad/items.json",
      "bad/digest.json",
    ];
    const loads = await Promise.all(
      badFiles.map(async (file) => ({ file, loaded: await loadBaselineState(root, file) })),
    );
    for (const { file, loaded } of loads) {
      assert.ok(loaded.status === "invalid", file);
      assert.ok(loaded.problem.detail.length > 0, file);
    }
  });

  it("兼容入口把缺失/无效折成空基线，只给零容忍读数", async () => {
    const root = await repoWith({
      "bad.json": JSON.stringify({ version: 1, gates: { a: { count: -1 } } }),
    });
    const missingAgain = await loadBaselineState(root, "missing.json");
    const badAgain = await loadBaselineState(root, "bad.json");
    assert.equal(missingAgain.status, "missing");
    assert.equal(badAgain.status, "invalid");
  });

  it("unchecked 为空对象时仍是有效基线；读目录等非 ENOENT 错误判无效", async () => {
    const root = await repoWith({
      "empty-unchecked.json": JSON.stringify({ version: 1, gates: {}, unchecked: {} }),
    });
    await mkdir(path.join(root, "a-directory"));
    const empty = await loadBaselineState(root, "empty-unchecked.json");
    assert.ok(empty.status === "valid");
    assert.equal(empty.baseline.unchecked, undefined);
    const unreadable = await loadBaselineState(root, "a-directory");
    assert.ok(unreadable.status === "invalid");
    assert.match(unreadable.problem.detail, /读取失败/u);
  });

  it("旧文件的 counts 只校验形状，不进入新基线对象", async () => {
    const root = await repoWith({
      [BASELINE]: JSON.stringify({
        version: 1,
        gates: { a: { count: 0, counts: { x: 2 } } },
      }),
    });
    const loaded = await loadBaselineState(root, BASELINE);
    assert.ok(loaded.status === "valid");
    assert.equal(loaded.baseline.gates["a"]?.counts, undefined);
  });

  it("负小数、非安全整数与坏摘要都判无效", async () => {
    const root = await repoWith({
      "negative.json": JSON.stringify({ version: 1, gates: { a: { count: -1 } } }),
      "fraction.json": JSON.stringify({ version: 1, gates: { a: { count: 1.5 } } }),
      "huge.json": '{"version":1,"gates":{"a":{"count":1e999}}}',
      "digest.json": JSON.stringify({ version: 1, gates: {}, unchecked: { "a.lock": "ABC" } }),
    });
    const loads = await Promise.all(
      ["negative.json", "fraction.json", "huge.json", "digest.json"].map(async (file) => ({
        file,
        loaded: await loadBaselineState(root, file),
      })),
    );
    for (const { file, loaded } of loads) {
      assert.equal(loaded.status, "invalid", file);
    }
  });

  it("顶层、门、条目、items、counts、摘要路径的每种坏形状都判无效", async () => {
    const malformed: Record<string, string> = {
      "bad/top.json": "[]",
      "bad/empty-gate.json": JSON.stringify({ version: 1, gates: { "": { count: 0 } } }),
      "bad/entry-not-object.json": JSON.stringify({ version: 1, gates: { a: [] } }),
      "bad/reason-type.json": JSON.stringify({ version: 1, gates: { a: { count: 0, reason: 1 } } }),
      "bad/reason-empty.json": JSON.stringify({
        version: 1,
        gates: { a: { count: 0, reason: " " } },
      }),
      "bad/items-not-array.json": JSON.stringify({
        version: 1,
        gates: { a: { count: 0, items: "x" } },
      }),
      "bad/items-empty.json": JSON.stringify({
        version: 1,
        gates: { a: { count: 1, reason: "x", items: [""] } },
      }),
      "bad/items-missing-positive.json": JSON.stringify({
        version: 1,
        gates: { a: { count: 1, reason: "x" } },
      }),
      "bad/reason-missing-positive.json": JSON.stringify({
        version: 1,
        gates: { a: { count: 1, items: ["a"] } },
      }),
      "bad/counts-not-object.json": JSON.stringify({
        version: 1,
        gates: { a: { count: 0, counts: [] } },
      }),
      "bad/counts-bad.json": JSON.stringify({
        version: 1,
        gates: { a: { count: 0, counts: { x: "1" } } },
      }),
      "bad/unchecked-not-object.json": JSON.stringify({ version: 1, gates: {}, unchecked: [] }),
      "bad/unchecked-empty-path.json": JSON.stringify({
        version: 1,
        gates: {},
        unchecked: { "": DIGEST },
      }),
      "bad/unchecked-space-path.json": JSON.stringify({
        version: 1,
        gates: {},
        unchecked: { " a.lock": DIGEST },
      }),
      "bad/unchecked-backslash.json": JSON.stringify({
        version: 1,
        gates: {},
        unchecked: { "a\\b": DIGEST },
      }),
      "bad/unchecked-absolute.json": JSON.stringify({
        version: 1,
        gates: {},
        unchecked: { "/a.lock": DIGEST },
      }),
      "bad/unchecked-drive.json": JSON.stringify({
        version: 1,
        gates: {},
        unchecked: { "C:/a.lock": DIGEST },
      }),
      "bad/unchecked-dot.json": JSON.stringify({
        version: 1,
        gates: {},
        unchecked: { "a/../b": DIGEST },
      }),
      "bad/unchecked-empty-segment.json": JSON.stringify({
        version: 1,
        gates: {},
        unchecked: { "a//b": DIGEST },
      }),
    };
    const root = await repoWith(malformed);
    const loads = await Promise.all(
      Object.keys(malformed).map(async (file) => ({
        file,
        loaded: await loadBaselineState(root, file),
      })),
    );
    for (const { file, loaded } of loads) {
      assert.equal(loaded.status, "invalid", file);
    }
  });
});

describe("读数与条目", () => {
  it("缺门读 0，条目按多重集比较", () => {
    assert.equal(baselineCount(EMPTY, "a"), 0);
    assert.deepEqual(baselineItems(EMPTY, "a"), []);
    assert.equal(baselineCount(EMPTY, "__proto__"), 0);
    assert.deepEqual(baselineItems(EMPTY, "__proto__"), []);
    const present: BaselineFile = {
      version: 1,
      gates: { a: { count: 2, reason: "x", items: ["a", "a"] } },
    };
    assert.equal(baselineCount(present, "a"), 2);
    assert.deepEqual(baselineItems(present, "a"), ["a", "a"]);
    const withoutItems: BaselineFile = { version: 1, gates: { a: { count: 0 } } };
    assert.deepEqual(baselineItems(withoutItems, "a"), []);
    const baseline: BaselineFile = {
      version: 1,
      gates: { a: { count: 2, reason: "x", items: ["a", "a"] } },
    };
    assert.deepEqual(baselineNewItems(baseline, "a", ["a"]), []);
    assert.deepEqual(baselineNewItems(baseline, "a", ["a", "a", "b"]), ["b"]);
  });

  it("条目记录排序后的 id；counts 不进入基线", () => {
    assert.deepEqual(entryFromIssues([]), { count: 0, items: [] });
    assert.deepEqual(entryFromIssues([issue("b"), issue("a")]), { count: 2, items: ["a", "b"] });
    const result: GateResult = {
      id: "secrets",
      title: "t",
      blocking: true,
      status: "pass",
      issues: [issue("i1")],
      notes: [],
      counts: { x: 1 },
    };
    assert.deepEqual(entryFromResult(result), { count: 1, items: ["i1"] });
  });
});

const baseline = (entry: BaselineEntry): BaselineFile => ({
  version: 1,
  gates: { a: entry },
});

describe("planUpdate", () => {
  it("上调拒绝；下降且是旧条目的子集才写回", () => {
    const base = baseline({ count: 2, reason: "存量", items: ["a", "b"] });
    const up = planUpdate(base, { a: [issue("a"), issue("b"), issue("c")] });
    assert.ok(!up.ok);
    assert.match(up.refusals[0] ?? "", /高于基线 2，拒绝上调/u);

    const down = planUpdate(base, { a: [issue("a")] });
    assert.ok(down.ok);
    assert.deepEqual(down.entries["a"], {
      count: 1,
      reason: "存量",
      items: ["a"],
    });
  });

  it("总数持平但换入新条目也拒绝", () => {
    const base = baseline({ count: 1, reason: "旧问题", items: ["old"] });
    const plan = planUpdate(base, { a: [issue("new")] });
    assert.ok(!plan.ok);
    assert.match(plan.refusals[0] ?? "", /新增条目 new/u);
  });

  it("计数归零时丢掉 reason；非零但无可沿用理由时拒绝", () => {
    const base = baseline({ count: 1, reason: "存量", items: ["old"] });
    const zero = planUpdate(base, { a: [] });
    assert.ok(zero.ok);
    assert.deepEqual(zero.entries["a"], { count: 0, items: [] });

    const bare = planUpdate(base, { a: { count: 0 } });
    assert.ok(bare.ok);
    assert.deepEqual(bare.entries["a"], { count: 0 });

    const noReason = planUpdate(
      { version: 1, gates: { a: { count: 1, items: ["old"] } } },
      {
        a: [issue("old")],
      },
    );
    assert.ok(!noReason.ok);
    assert.match(noReason.refusals[0] ?? "", /基线无效/u);
  });

  it("新增条目超过五条时用省略号点名，不把六条全铺开", () => {
    const oldItems = ["a0", "a1", "a2", "a3", "a4", "a5"];
    const base = baseline({ count: 6, reason: "存量", items: oldItems });
    const plan = planUpdate(base, {
      a: oldItems.map((item) => issue(`new-${item}`)),
    });
    assert.ok(!plan.ok);
    assert.match(plan.refusals[0] ?? "", /等 6 条/u);
  });

  it("当前条目非法时拒绝，不把坏数值写回", () => {
    const base = baseline({ count: 0 });
    const plan = planUpdate(base, {
      a: { count: Number.NaN, items: [] },
    });
    assert.ok(!plan.ok);
    assert.match(plan.refusals[0] ?? "", /count 必须是非负安全整数/u);
  });

  it("当前条目的 items/reason 形状不合法时逐条拒绝", () => {
    const base = baseline({ count: 1, reason: "存量", items: ["old"] });
    const cases: readonly (readonly [string, BaselineEntry, RegExp])[] = [
      ["空 id", { count: 1, items: [""] }, /items 含空条目 id/u],
      ["长度", { count: 2, items: ["old"] }, /items 长度 1 与 count 2 不一致/u],
      ["缺 items", { count: 1 }, /非零读数缺少 items/u],
      ["空 reason", { count: 0, reason: " " }, /reason 为空字符串/u],
    ];
    for (const [name, entry, pattern] of cases) {
      const plan = planUpdate(base, { a: entry });
      assert.ok(!plan.ok, name);
      assert.match(plan.refusals[0] ?? "", pattern, name);
    }
  });

  it("基线自身无效时整次拒绝", () => {
    const plan = planUpdate({ version: 1, gates: { a: { count: 1 } } }, { a: [] });
    assert.ok(!plan.ok);
    assert.match(plan.refusals[0] ?? "", /基线无效/u);
    const emptyGate = planUpdate({ version: 1, gates: { "": { count: 0 } } }, {});
    assert.ok(!emptyGate.ok);
    assert.match(emptyGate.refusals[0] ?? "", /空门编号/u);
  });
});

describe("writeRepoFile 原子替换", () => {
  it("目标不可替换时清掉临时文件并抛错，不留下半成品", async () => {
    const root = await repoWith({});
    await mkdir(path.join(root, "target"));
    await assert.rejects(writeRepoFile(root, "target", "x"));
    assert.deepEqual(await readdir(root), ["target"]);
  });
});

describe("withBaselineLock", () => {
  const LOCK = `${BASELINE}.lock`;

  it("成功后释放锁，并返回 action 的结果", async () => {
    const root = await repoWith({});
    const result = await withBaselineLock(root, BASELINE, async () => 7);
    assert.equal(result, 7);
    await assert.rejects(stat(path.join(root, LOCK)), { code: "ENOENT" });
  });

  it("过期锁会被清掉再重试", async () => {
    const root = await repoWith({});
    const lock = path.join(root, LOCK);
    await mkdir(path.dirname(lock), { recursive: true });
    await writeFile(lock, "stale");
    const old = new Date(Date.now() - 11 * 60_000);
    await utimes(lock, old, old);
    const result = await withBaselineLock(root, BASELINE, async () => "ok");
    assert.equal(result, "ok");
  });

  it("锁在重试间隙被释放时继续抢锁", async () => {
    const root = await repoWith({});
    const lock = path.join(root, LOCK);
    await mkdir(path.dirname(lock), { recursive: true });
    await writeFile(lock, "held");
    setTimeout(() => {
      void rm(lock, { force: true });
    }, 20);
    const result = await withBaselineLock(root, BASELINE, async () => "released");
    assert.equal(result, "released");
  });

  it("非 EEXIST 的打开错误直接抛出", async () => {
    const root = await repoWith({});
    await assert.rejects(
      withBaselineLock(root, ".gates/bad\0.json", async () => "never"),
      /Invalid|null|ERR_INVALID_ARG_VALUE/u,
    );
  });

  it("锁文件写入失败时关闭句柄并清掉半成品", async () => {
    const root = await repoWith({});
    const probe = await open(path.join(root, "probe"), "w");
    const prototype: unknown = Object.getPrototypeOf(probe);
    assert.ok(typeof prototype === "object" && prototype !== null);
    const spy = vi
      .spyOn(prototype as { writeFile: () => Promise<void> }, "writeFile")
      .mockRejectedValueOnce(new Error("disk full"));
    try {
      await assert.rejects(
        withBaselineLock(root, BASELINE, async () => "never"),
        /disk full/u,
      );
      await assert.rejects(stat(path.join(root, `${BASELINE}.lock`)), { code: "ENOENT" });
    } finally {
      spy.mockRestore();
      await probe.close();
    }
  });

  it("等待超过截止时间时报出锁路径", async () => {
    const root = await repoWith({});
    const lock = path.join(root, LOCK);
    await mkdir(path.dirname(lock), { recursive: true });
    await writeFile(lock, "held");
    const now = Date.now();
    const spy = vi.spyOn(Date, "now");
    spy.mockReturnValueOnce(now);
    spy.mockReturnValue(now + 10_000);
    try {
      await assert.rejects(
        withBaselineLock(root, BASELINE, async () => "never"),
        (error: unknown) =>
          error instanceof BaselineLockError && /无法获取基线锁/u.test(error.message),
      );
    } finally {
      spy.mockRestore();
    }
  });
});

describe("saveBaseline", () => {
  it("按 key 排序、排序 items、写摘要表并去掉 counts", async () => {
    const root = await repoWith({});
    await saveBaseline(root, BASELINE, {
      version: 1,
      gates: {
        beta: { count: 0 },
        alpha: { count: 2, reason: "x", items: ["b", "a"], counts: { x: 2 } },
      },
      unchecked: { "z.lock": DIGEST, "a.lock": DIGEST },
    });
    const raw = await readFile(path.join(root, BASELINE), "utf8");
    const parsed = JSON.parse(raw) as {
      gates: Record<string, unknown>;
      unchecked: Record<string, string>;
    };
    assert.deepEqual(Object.keys(parsed.gates), ["alpha", "beta"]);
    assert.deepEqual(parsed.gates["alpha"], { count: 2, reason: "x", items: ["a", "b"] });
    assert.equal("counts" in (parsed.gates["alpha"] as object), false);
    assert.deepEqual(Object.keys(parsed.unchecked), ["a.lock", "z.lock"]);
    assert.equal(raw.endsWith("\n"), true);
  });

  it("saveBaseline 对顶层/version/gates/条目/摘要的坏形状都拒绝", async () => {
    const root = await repoWith({});
    const bads: unknown[] = [
      null,
      { version: 2, gates: {} },
      { version: 1, gates: null },
      { version: 1, gates: { a: null } },
      { version: 1, gates: { "": { count: 0 } } },
      { version: 1, gates: {}, unchecked: { "../a": DIGEST } },
    ];
    await Promise.all(
      bads.map(async (bad) =>
        assert.rejects(saveBaseline(root, BASELINE, bad as BaselineFile), /拒绝写入无效基线/u),
      ),
    );
  });

  it("拒绝写入正数但没有 items/reason 的基线", async () => {
    const root = await repoWith({});
    await assert.rejects(
      saveBaseline(root, BASELINE, { version: 1, gates: { a: { count: 1 } } }),
      /拒绝写入无效基线/u,
    );
  });

  it("单元素 items 内联；多元素保持多行", async () => {
    const root = await repoWith({});
    await saveBaseline(root, BASELINE, {
      version: 1,
      gates: {
        one: { count: 1, reason: "x", items: ["io-catch:a.ts:1"] },
        two: { count: 2, reason: "y", items: ["a", "b"] },
      },
    });
    const raw = await readFile(path.join(root, BASELINE), "utf8");
    assert.equal(raw.includes('"items": ["io-catch:a.ts:1"]'), true);
    assert.equal(raw.includes('"items": []'), false);
    assert.equal(raw.includes('"a",\n        "b"'), true);
  });
});
