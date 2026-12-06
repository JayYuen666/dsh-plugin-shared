/* oxlint-disable sonarjs/no-duplicate-string -- 测试夹具重复的源码片段是协议字面量，抽常量反而看不清每个用例的差异 */
// test/gates-runner.test.ts —— 调度层（lib/gates/runner.ts）的分支与一次真实编排。
//
// 纯函数部分用表驱动钉死每条判定；编排部分在 /tmp 空仓里真跑一遍 runGates：
// 「按配置声明不适用」与「真的跑一个门」两条分支都必须可达。
import { describe, it, onTestFinished } from "vitest";
import assert from "node:assert/strict";
import { chmod, mkdir, mkdtemp, rm } from "node:fs/promises";
import { writeRepoFile } from "../lib/gates/files.ts";
import { tmpdir } from "node:os";
import path from "node:path";
import { parseAst as rolldownParseAst } from "rolldown/parseAst";

import { ALLOW_MARKER } from "../lib/gates/text.ts";
import { presetOxfmt, presetOxlint } from "../lib/gates/presets.ts";

import {
  ALL_GATES,
  POST_GATES,
  PRE_GATES,
  failedOf,
  gatesForMode,
  normalizeResult,
  runGates,
  statusOf,
} from "../lib/gates/runner.ts";

import type {
  BaselineFile,
  CheckSpec,
  GateId,
  GateResult,
  GatesUserConfig,
  ParseAst,
} from "../lib/gates/types.ts";

const EMPTY: BaselineFile = { version: 1, gates: {} };
/** 夹具里的普通源码行：多处用例共用，避免同一字面量反复出现。 */
const SAMPLE_CODE = "export const a = 1;\n";
/** 一行带合法理由的注释标记；理由需 4 字符以上。 */
const MARKED = `// ${ALLOW_MARKER} 范例理由`;
/** 失效豁免的 issue id 前缀：多处断言共用。 */
const STALE_PREFIX = "stale-waiver:";
const GATE_ID = "typecheck";
const SKIPPED = "不适用";
const NOT_APPLICABLE = "not-applicable";
const parseAst: ParseAst = (code, options) => rolldownParseAst(code, { lang: options.lang });

/** 造一个结果；未给的字段走默认。 */
function gate(overrides: Partial<GateResult> = {}): GateResult {
  return {
    id: "typecheck",
    title: "类型检查",
    blocking: true,
    issues: [],
    notes: [],
    ...overrides,
  };
}

/** 一个空仓根；用例结束后删除。 */
async function emptyRepo(): Promise<string> {
  const root = await mkdtemp(path.join(tmpdir(), "gates-runner-"));
  onTestFinished(async () => {
    await rm(root, { recursive: true, force: true });
  });
  return root;
}

/** 写一个可执行的假检查器（node 脚本，POSIX 上带执行位）：探针样本含 BAD 退 1，正式面退 0。 */
async function fakeLint(root: string): Promise<CheckSpec> {
  const body = [
    'import { readFileSync } from "node:fs";',
    "const args = process.argv.slice(2);",
    'if (args.includes("--probe")) {',
    "  const sample = args.at(-1);",
    '  if (readFileSync(String(sample), "utf8").includes("BAD")) {',
    '    console.log("a.ts:1: 假诊断 (.ts)");',
    '    console.log("on 1 files");',
    "    process.exit(1);",
    "  }",
    '  console.log("on 1 files");',
    "  process.exit(0);",
    "}",
    'console.log("on " + args.filter((arg) => !arg.startsWith("--")).length + " files");',
    "process.exit(0);",
  ].join("\n");
  await writeRepoFile(root, "fake-lint.mjs", `#!/usr/bin/env node\n${body}\n`);
  await chmod(path.join(root, "fake-lint.mjs"), 0o755);
  if (process.platform === "win32") {
    // Windows 的 CreateProcess 不直接执行 `.mjs`；补同名 .cmd 包装，让 commandPath 找到入口。
    await writeRepoFile(root, "fake-lint.mjs.cmd", `@echo off\r\nnode "%~dp0fake-lint.mjs" %*\r\n`);
  }
  return {
    name: "fake-lint",
    command: "./fake-lint.mjs",
    args: [],
    scope: "files",
    extensions: [".ts"],
    errorPattern: String.raw`(?<file>[^\s:]+):(?<line>\d+): .*\(\.ts\)$`,
    scanned: String.raw`on (?<count>\d+) files?`,
    probe: {
      bad: { files: { "a.ts": "// BAD\n" }, args: ["--probe", "{dir}/a.ts"] },
      good: { files: { "a.ts": "export const ok = 1;\n" }, args: ["--probe", "{dir}/a.ts"] },
    },
  };
}

/** 仓入口配置：默认全部门声明不适用。 */
function userOf(root: string, notApplicable: readonly GateId[]): GatesUserConfig {
  return {
    repoRoot: root,
    parseAst,
    notApplicable,
    docsInclude: [],
    lintChecks: [presetOxlint()],
  };
}

describe("runner 判定表", () => {
  it("failedOf：skipped 与非阻塞门永远不失败", () => {
    assert.equal(failedOf(gate({ skipped: SKIPPED }), EMPTY), false);
    assert.equal(failedOf(gate({ blocking: false, status: "fail" }), EMPTY), false);
  });

  it("failedOf：无证据/部分证据不是通过，pass 且零命中才通过", () => {
    assert.equal(failedOf(gate({ status: "no-evidence" }), EMPTY), true);
    assert.equal(failedOf(gate({ status: "partial" }), EMPTY), true);
    assert.equal(failedOf(gate({ status: "pass" }), EMPTY), false);
  });

  it("failedOf：结构性错误不受基线保护", () => {
    const result = gate({
      status: "fail",
      issues: [{ id: "missing:a.ts", file: "a.ts", message: "读不到" }],
    });
    assert.equal(failedOf(result, { version: 1, gates: { [GATE_ID]: { count: 99 } } }), true);
  });

  it("failedOf：条数封顶，且正数基线下不允许换入新条目", () => {
    const baseline: BaselineFile = {
      version: 1,
      gates: { [GATE_ID]: { count: 2, reason: "存量", items: ["a", "b"] } },
    };
    const two = gate({
      status: "fail",
      issues: [
        { id: "a", file: "f", message: "m" },
        { id: "b", file: "g", message: "n" },
      ],
    });
    const replaced = gate({
      status: "fail",
      issues: [
        { id: "a", file: "f", message: "m" },
        { id: "new", file: "g", message: "n" },
      ],
    });
    const three = gate({
      status: "fail",
      issues: [
        { id: "a", file: "f", message: "m" },
        { id: "b", file: "g", message: "n" },
        { id: "c", file: "h", message: "o" },
      ],
    });
    assert.equal(failedOf(two, baseline), false);
    assert.equal(failedOf(replaced, baseline), true);
    assert.equal(failedOf(three, baseline), true);
  });

  it("failedOf：零基线仍按条数零容忍", () => {
    const result = gate({ status: "fail", issues: [{ id: "x", file: "f", message: "m" }] });
    assert.equal(failedOf(result, EMPTY), true);
    assert.equal(
      failedOf(result, {
        version: 1,
        gates: { [GATE_ID]: { count: 1, reason: "存量", items: ["x"] } },
      }),
      false,
    );
  });

  it("normalizeResult：显式状态原样返回", () => {
    const result = gate({ status: "report" });
    assert.equal(normalizeResult(result, EMPTY).status, "report");
  });

  it("normalizeResult：skipped 补 not-applicable，非阻塞补 report", () => {
    assert.equal(normalizeResult(gate({ skipped: SKIPPED }), EMPTY).status, NOT_APPLICABLE);
    assert.equal(normalizeResult(gate({ blocking: false }), EMPTY).status, "report");
  });

  it("normalizeResult：结构性错误补 no-evidence，其余按失败与否二分", () => {
    const structural = gate({ issues: [{ id: "missing:a.ts", file: "a.ts", message: "读不到" }] });
    assert.equal(normalizeResult(structural, EMPTY).status, "no-evidence");
    assert.equal(
      normalizeResult(gate({ issues: [{ id: "x", file: "f", message: "m" }] }), EMPTY).status,
      "fail",
    );
    assert.equal(normalizeResult(gate(), EMPTY).status, "pass");
  });

  it("statusOf 走 normalizeResult 的结果", () => {
    assert.equal(statusOf(gate({ skipped: SKIPPED }), EMPTY), NOT_APPLICABLE);
    assert.equal(statusOf(gate({ status: "pass" }), EMPTY), "pass");
  });

  it("gatesForMode：only/pre/post/close/report/all 六条分支", () => {
    assert.deepEqual(gatesForMode("only", "docs"), ["docs"]);
    assert.deepEqual(gatesForMode("pre"), PRE_GATES);
    assert.deepEqual(gatesForMode("post"), POST_GATES);
    assert.deepEqual(gatesForMode("close"), ["tests", "lockfile"]);
    assert.deepEqual(gatesForMode("report"), ["orphans", "colors", "backgrounds", "docs"]);
    assert.deepEqual(gatesForMode("all"), ALL_GATES);
  });
});

describe("runner 编排", () => {
  it("没有声明检查器时逐门产 not-applicable，退出码 0", async () => {
    const root = await emptyRepo();
    const outcome = await runGates({ repoRoot: root, parseAst, notApplicable: ALL_GATES }, "all");
    assert.equal(outcome.summary.exitCode, 0);
    assert.equal(outcome.summary.results.length, ALL_GATES.length);
    assert.equal(outcome.summary.failed, 0);
    assert.equal(outcome.summary.skipped, ALL_GATES.length);
    assert.equal(outcome.summary.blocking, 0);
    for (const result of outcome.summary.results) {
      assert.equal(result.status, NOT_APPLICABLE);
    }
  });

  it("声明了检查器的门不能列入 notApplicable，启动即退 2", async () => {
    const root = await emptyRepo();
    const outcome = await runGates(userOf(root, ALL_GATES), "all");
    assert.equal(outcome.summary.exitCode, 2);
    assert.match(outcome.startupProblem ?? "", /lint: 已声明 1 个检查器/u);
  });

  it("基线无效时不跑门，直接退 2 并点名路径", async () => {
    const root = await emptyRepo();
    await writeRepoFile(
      root,
      ".gates/baseline.json",
      JSON.stringify({ version: 1, gates: { secrets: { count: -1 } } }),
    );
    const outcome = await runGates(userOf(root, []), "all");
    assert.equal(outcome.summary.exitCode, 2);
    assert.deepEqual(outcome.summary.results, []);
    assert.match(outcome.baselineProblem ?? "", /baseline\.json/u);
  });

  it("只跑一个适用门时真的进 RUNNERS（相对引用越界在空仓通过）", async () => {
    const root = await emptyRepo();
    const outcome = await runGates(userOf(root, []), "only", "relative-escapes");
    assert.equal(outcome.summary.results.length, 1);
    assert.equal(outcome.summary.results[0]?.id, "relative-escapes");
    assert.equal(outcome.summary.results[0].status, "pass");
    assert.equal(outcome.summary.exitCode, 0);
  });

  it("dep-cycles 的未解析引用让整轮退出 2，而不是当作通过", async () => {
    const root = await emptyRepo();
    await writeRepoFile(root, "a.ts", 'import "./missing.ts";\n');
    const outcome = await runGates(userOf(root, []), "only", "dep-cycles");
    assert.equal(outcome.summary.exitCode, 2);
    assert.equal(outcome.summary.results[0]?.status, "no-evidence");
    assert.deepEqual(outcome.summary.noEvidenceGates, ["dep-cycles"]);
  });

  it("单门实现抛异常时折成 no-evidence，不拖垮整轮", async () => {
    const root = await emptyRepo();
    await writeRepoFile(root, "a.ts", SAMPLE_CODE);
    const hostile: unknown[] = [];
    Object.defineProperty(hostile, "entries", {
      value: () => {
        throw new Error("entries failed");
      },
    });
    const outcome = await runGates(
      { ...userOf(root, []), cycleAllowances: hostile as never },
      "only",
      "dep-cycles",
    );
    assert.equal(outcome.summary.exitCode, 2);
    const [result] = outcome.summary.results;
    assert.ok(result !== undefined);
    assert.equal(result.status, "no-evidence");
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      ["no-evidence:internal:dep-cycles"],
    );
    assert.match(result.notes[0] ?? "", /实现异常/u);
  });

  it("显式 notApplicable 的 dep-cycles 才退 0，且状态是不适用", async () => {
    const root = await emptyRepo();
    await writeRepoFile(root, "package.json", "{}\n");
    const outcome = await runGates(userOf(root, ["dep-cycles"]), "only", "dep-cycles");
    assert.equal(outcome.summary.exitCode, 0);
    assert.equal(outcome.summary.results[0]?.status, "not-applicable");
    assert.deepEqual(outcome.summary.noEvidenceGates, []);
  });

  it("report 模式下缺证据也不退 0", async () => {
    const root = await emptyRepo();
    // 让清单里有这一项、读取却失败：报告模式不能把「读不到」洗成 0。
    await writeRepoFile(root, "README.md", "hello\n");
    const readme = path.join(root, "README.md");
    const isWindows = process.platform === "win32";
    if (isWindows) {
      // Windows 的 chmod 不阻断读取；换成同名目录，让 readFile 稳定拿到 EISDIR。
      await rm(readme);
      await mkdir(readme);
    }
    if (!isWindows) {
      await chmod(readme, 0o000);
    }
    const outcome = await runGates({ ...userOf(root, []), docsInclude: ["README.md"] }, "report");
    if (isWindows) {
      await rm(readme, { recursive: true, force: true });
    }
    if (!isWindows) {
      await chmod(readme, 0o600);
    }
    assert.equal(outcome.summary.exitCode, 2);
    assert.deepEqual(outcome.summary.noEvidenceGates, ["docs"]);
    assert.equal(
      outcome.summary.results.find((result) => result.id === "docs")?.status,
      "no-evidence",
    );
  });

  it("report 模式下报告门不进退出码", async () => {
    const root = await emptyRepo();
    const outcome = await runGates(userOf(root, []), "report");
    assert.equal(outcome.summary.exitCode, 0);
    for (const result of outcome.summary.results) {
      assert.equal(result.blocking, false);
    }
  });

  it("report 模式下 docs 缺链是报告命中，不是无证据退 2", async () => {
    const root = await emptyRepo();
    await writeRepoFile(root, "README.md", "[gone](missing.md)\n");
    const outcome = await runGates({ ...userOf(root, []), docsInclude: ["README.md"] }, "report");
    assert.equal(outcome.summary.exitCode, 0);
    const docs = outcome.summary.results.find((result) => result.id === "docs");
    assert.equal(docs?.status, "report");
    assert.deepEqual(
      docs.issues.map((issue) => issue.id),
      ["link-missing:README.md:1:missing.md"],
    );
    assert.deepEqual(outcome.summary.noEvidenceGates, []);
    assert.deepEqual(outcome.summary.failedGates, []);
  });

  it("命中密钥时失败退 1", async () => {
    const root = await emptyRepo();
    // 键身分两段拼：源文件里不出现完整的 AWS key 形态，门禁扫自己时不会误报。
    const key = ["AKIA", "ABCDEFGHIJKLMNOP"].join("");
    await writeRepoFile(root, "a.ts", `export const key = "${key}";\n`);
    const outcome = await runGates(userOf(root, []), "only", "secrets");
    assert.equal(outcome.summary.failed, 1);
    assert.equal(outcome.summary.exitCode, 1);
  });

  it("格式门真的通过 ctx.run 起子进程", async () => {
    const root = await emptyRepo();
    await writeRepoFile(root, "a.ts", SAMPLE_CODE);
    const user = { ...userOf(root, []), formatChecks: [presetOxfmt()] };
    const outcome = await runGates(user, "only", "format");
    assert.equal(outcome.summary.results.length, 1);
    const [first] = outcome.summary.results;
    assert.ok(first !== undefined);
    assert.equal(first.id, "format");
  });

  it("失效豁免并进 lint 那一格：全门跑完才判，判红带点名", async () => {
    const root = await emptyRepo();
    await writeRepoFile(root, "a.ts", `${MARKED}\n${SAMPLE_CODE}`);
    // 全门里有门要读 package.json（test-registration 等），夹具仓补一份最小的。
    await writeRepoFile(
      root,
      "package.json",
      JSON.stringify({ name: "fixture", version: "1.0.0" }),
    );
    // 认领面要盖住夹具仓里的每一份文件（含 package.json 与假检查器本身），
    // 否则 lint 这一格在追加之前就已经因为「有文件没被认领」判红了。
    const spec: CheckSpec = {
      ...(await fakeLint(root)),
      extensions: [".ts", ".json", ".mjs"],
    };
    const user = { ...userOf(root, []), lintChecks: [spec] };
    const outcome = await runGates(user, "pre");
    const lint = outcome.summary.results.find((result) => result.id === "lint");
    assert.ok(lint !== undefined);
    assert.deepEqual(
      lint.issues.filter((issue) => issue.id.startsWith(STALE_PREFIX)).map((issue) => issue.id),
      ["stale-waiver:a.ts:1"],
    );
    assert.ok(lint.notes.includes("注释里 1 处 gates-allow，其中 1 处已失效"));
    assert.equal(lint.status, "fail");
    assert.equal(outcome.summary.exitCode, 1);
  });

  it("lint 本来就没通过时，失效豁免只追加，不再叠一次状态", async () => {
    const root = await emptyRepo();
    await writeRepoFile(root, "a.ts", `${MARKED}${SAMPLE_CODE}`);
    await writeRepoFile(root, "b.ts", `${MARKED}${SAMPLE_CODE}`);
    await writeRepoFile(
      root,
      "package.json",
      JSON.stringify({ name: "fixture", version: "1.0.0" }),
    );
    // 正式面也判红的假检查器：lint 这一格跑完就是 fail，追加失效豁免前状态已非 pass。
    const script = [
      "#!/usr/bin/env node",
      'import { readFileSync } from "node:fs";',
      "const args = process.argv.slice(2);",
      'if (args.includes("--probe")) {',
      "  const sample = args.at(-1);",
      '  if (readFileSync(String(sample), "utf8").includes("BAD")) {',
      '    console.log("a.ts:1: 假诊断 (.ts)");',
      '    console.log("on 1 files");',
      "    process.exit(1);",
      "  }",
      '  console.log("on 1 files");',
      "  process.exit(0);",
      "}",
      String.raw`process.stdout.write("a.ts:1: 假诊断 (.ts)\n");`,
      String.raw`process.stdout.write("on 2 files\n");`,
      "process.exit(1);",
    ].join("\n");
    await writeRepoFile(root, "fake-fail.mjs", `${script}\n`);
    await chmod(path.join(root, "fake-fail.mjs"), 0o755);
    if (process.platform === "win32") {
      await writeRepoFile(
        root,
        "fake-fail.mjs.cmd",
        `@echo off\r\nnode "%~dp0fake-fail.mjs" %*\r\n`,
      );
    }
    const spec: CheckSpec = {
      ...(await fakeLint(root)),
      name: "always-fail",
      command: "./fake-fail.mjs",
    };
    const outcome = await runGates({ ...userOf(root, []), lintChecks: [spec] }, "pre");
    const lint = outcome.summary.results.find((result) => result.id === "lint");
    assert.ok(lint !== undefined);
    assert.equal(lint.status, "fail");
    assert.deepEqual(
      lint.issues.filter((issue) => issue.id.startsWith(STALE_PREFIX)).map((issue) => issue.id),
      ["stale-waiver:a.ts:1", "stale-waiver:b.ts:1"],
    );
    assert.equal(outcome.summary.exitCode, 1);
  });

  it("单跑一门时不判失效（记账本缺其它门，判了是假红）", async () => {
    const root = await emptyRepo();
    await writeRepoFile(root, "a.ts", `${MARKED}\n${SAMPLE_CODE}`);
    const outcome = await runGates(userOf(root, []), "only", "lint");
    const [only] = outcome.summary.results;
    assert.ok(only !== undefined);
    // 记账本缺其它门，判失效必是假红：这一格不许出现任何 stale-waiver 点名。
    assert.deepEqual(
      only.issues.filter((issue) => issue.id.startsWith(STALE_PREFIX)),
      [],
    );
    assert.notEqual(only.status, "fail");
  });

  it("检查器跑不起来时按缺证据退 2", async () => {
    const root = await emptyRepo();
    await writeRepoFile(root, "host.ts", "export const host = 1;\n");
    const outcome = await runGates(userOf(root, []), "only", "assembly-smoke");
    assert.ok(outcome.summary.noEvidence > 0);
    assert.equal(outcome.summary.failed, 1);
    assert.equal(outcome.summary.failedGates.length, 1);
    assert.equal(outcome.summary.exitCode, 2);
  });
});
