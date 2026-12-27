// test/gates-exempt.test.ts —— 两套豁免（单行 gates-allow 与整文件夹具 fixtures）的行为测试。
//
// 期望值逐条写死：issue id、facts 计数与 notes 文案都不从实现推导，实现与用例一起写错时才可能一起绿。
// 夹具仓一律是 /tmp 下的真实目录；三门 adapter 检查器用假可执行文件跑真 spawn，
// 不注入替身假装跑过——「fixtures 对它们无效」这件事必须是真跑一遍得出的。
import { describe, it, onTestFinished } from "vitest";
import assert from "node:assert/strict";
import { chmod, mkdtemp, rm, utimes } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { parseAst as rolldownParseAst } from "rolldown/parseAst";

import { runBackgrounds } from "../lib/gates/backgrounds.ts";
import { runColors } from "../lib/gates/colors.ts";
import { resolveConfig } from "../lib/gates/config.ts";
import { runDocs } from "../lib/gates/docs.ts";
import { runCommand } from "../lib/gates/exec.ts";
import {
  createWaiverLedger,
  fixturesNote,
  isFixture,
  splitFixtures,
  waivedNote,
} from "../lib/gates/exempt.ts";
import { listRepoFiles, readRepoFile, writeRepoFile } from "../lib/gates/files.ts";
import { runFormat } from "../lib/gates/format.ts";
import { runIoCatch } from "../lib/gates/io-catch.ts";
import { runLint } from "../lib/gates/lint.ts";
import { runOrphans } from "../lib/gates/orphans.ts";
import { runRuntimeDdl } from "../lib/gates/runtime-ddl.ts";
import { runSecrets } from "../lib/gates/secrets.ts";
import { runSilentCatch } from "../lib/gates/silent-catch.ts";
import { runSilentSkip } from "../lib/gates/silent-skip.ts";
import { ALLOW_MARKER, allowWaived, allowWaivedIn } from "../lib/gates/text.ts";
import { runTypeEscapes } from "../lib/gates/type-escapes.ts";
import { runTypecheck } from "../lib/gates/typecheck.ts";

import type {
  BaselineFile,
  CheckSpec,
  GateContext,
  GatesUserConfig,
  ParseAst,
  ParseLang,
  ProbeCase,
} from "../lib/gates/types.ts";

/** 运行时拼出夹具文本：门禁扫描的是源码字面量，夹具不应把自己算成缺陷。 */
const sql = (...parts: readonly string[]): string => parts.join(" ");
const concat = (...parts: readonly string[]): string => parts.join("");

const FIXTURES_DIR = "test/fixtures/";
const FIXTURE_A = "test/fixtures/a.ts";
const FIXTURES = "test/fixtures";
const EXPORT_A = "export const a = 1;\n";
const CATCH_SAMPLE = "try { run(); } catch (error) {}";
const FS_IMPORT = 'import fs from "node:fs/promises";';
const THEME_CSS = "color: #123456;\n";
const THEME_CSS_ISSUE = "colors:theme.css:1:8:#123456";

/** rolldown 的 parseAst 适配到引擎的窄接口。 */
const parseAst: ParseAst = (code: string, options: { readonly lang: ParseLang }) =>
  rolldownParseAst(code, { lang: options.lang });

const EMPTY_BASELINE: BaselineFile = { version: 1, gates: {} };

/** 两套豁免的照会文案：写死成字面量，从 waivedNote/fixturesNote 取值等于拿被测实现当期望值。 */
const MISSING_DOC = "docs/missing.md";
const WAIVED_ONE = "1 处命中由 gates-allow 豁免";
const FIXTURES_ONE = "1 个夹具文件不参与判定";
const FIXTURES_TWO = "2 个夹具文件不参与判定";
const SCAN_ONE = "扫描 1 个文件（跟踪面 + 未忽略的未跟踪面）；运行期 .env* 以同一份清单为准";
const SCAN_TWO = "扫描 2 个文件（跟踪面 + 未忽略的未跟踪面）；运行期 .env* 以同一份清单为准";
const SCAN_FOUR = "扫描 4 个文件（跟踪面 + 未忽略的未跟踪面）；运行期 .env* 以同一份清单为准";

/** 样本密钥拆两段拼接：整串字面量会被上网的密钥扫描器当真（与 gates.test.ts 同一做法）。 */
const AWS_KEY = ["AKIA", "ABCDEFGHIJKLMNOP"].join("");

/** 四个逃逸分类里 any 计三次、其余为零，按 facts.counts 的 JSON 报名。 */
const ANY_THREE = JSON.stringify({
  any: 3,
  "as-unknown-as": 0,
  "ts-ignore": 0,
  "ts-expect-error": 0,
});

/** 建一个临时仓并写入初始文件（键是仓内相对路径）。 */
async function newRepo(files: Record<string, string> = {}): Promise<string> {
  const root = await mkdtemp(path.join(tmpdir(), "gates-exempt-"));
  onTestFinished(async () => {
    await rm(root, { recursive: true, force: true });
  });
  const entries = Object.entries(files);
  await Promise.all(
    entries.map(([relativePath, content]) => writeRepoFile(root, relativePath, content)),
  );
  // 写入顺序并发，但 mtime 必须按声明顺序单调递增：覆盖率等门禁靠「产物旧于源码」判 stale。
  const base = Date.now();
  await Promise.all(
    entries.map(([relativePath], index) =>
      utimes(path.join(root, relativePath), new Date(base + index), new Date(base + index)),
    ),
  );
  return root;
}

/** 组装一个门禁上下文；未给的 read 走真实文件，run 走真实子进程。 */
interface ContextOptions {
  readonly files?: readonly string[];
  readonly entries?: readonly string[];
  readonly migrationFiles?: readonly string[];
  readonly definitionFiles?: readonly string[];
  readonly fixtures?: readonly string[];
  readonly colorFixtures?: readonly string[];
  readonly runtimeDdlFixtures?: readonly string[];
  readonly typecheckChecks?: readonly CheckSpec[];
  readonly lintChecks?: readonly CheckSpec[];
  readonly formatChecks?: readonly CheckSpec[];
  readonly docsInclude?: readonly string[];
  readonly baseline?: BaselineFile;
  readonly read?: (relativePath: string) => Promise<string>;
  readonly run?: GateContext["run"];
}

async function contextOf(root: string, options: ContextOptions = {}): Promise<GateContext> {
  const user: GatesUserConfig = {
    repoRoot: root,
    parseAst,
    ...(options.entries === undefined ? {} : { entries: options.entries }),
    ...(options.migrationFiles === undefined ? {} : { migrationFiles: options.migrationFiles }),
    ...(options.definitionFiles === undefined ? {} : { definitionFiles: options.definitionFiles }),
    ...(options.fixtures === undefined ? {} : { fixtures: options.fixtures }),
    ...(options.colorFixtures === undefined ? {} : { colorFixtures: options.colorFixtures }),
    ...(options.runtimeDdlFixtures === undefined
      ? {}
      : { runtimeDdlFixtures: options.runtimeDdlFixtures }),
    ...(options.typecheckChecks === undefined ? {} : { typecheckChecks: options.typecheckChecks }),
    ...(options.lintChecks === undefined ? {} : { lintChecks: options.lintChecks }),
    ...(options.formatChecks === undefined ? {} : { formatChecks: options.formatChecks }),
    ...(options.docsInclude === undefined
      ? { docsInclude: ["README.md", "docs"] }
      : { docsInclude: options.docsInclude }),
  };
  const config = resolveConfig(user);
  const files = options.files ?? (await listRepoFiles(root));
  const read = options.read ?? ((relativePath: string) => readRepoFile(root, relativePath));
  const run =
    options.run ??
    ((
      file: string,
      args: readonly string[],
      queued?: { readonly cwd?: string; readonly timeoutMs?: number },
    ) => runCommand(file, args, queued));
  return {
    repoRoot: root,
    files,
    config,
    parseAst,
    run,
    read,
    baseline: options.baseline ?? EMPTY_BASELINE,
    waivers: createWaiverLedger(),
  };
}

/** 写一个可执行的假命令（node 脚本，POSIX 上带执行位；Windows 上补同名 .cmd 包装）。 */
async function fakeExecutable(root: string, relativePath: string, body: string): Promise<void> {
  await writeRepoFile(root, relativePath, `#!/usr/bin/env node\n${body}\n`);
  await chmod(path.join(root, relativePath), 0o755);
  if (process.platform === "win32") {
    await writeRepoFile(
      root,
      `${relativePath}.cmd`,
      `@echo off\r\nnode "%~dp0${path.basename(relativePath)}" %*\r\n`,
    );
  }
}

/** 假检查器正文：探针样本里出现 BAD 就退 1，正式面一律退 0（只回答「有没有违规」这一个信号）。 */
function checkerBody(): string {
  return [
    'const fs = require("node:fs");',
    "const args = process.argv.slice(2);",
    'if (args.includes("--probe")) {',
    "  const sample = args.at(-1);",
    '  const text = fs.readFileSync(String(sample), "utf8");',
    '  if (text.includes("BAD")) {',
    '    console.log("a.ts(1,5): error TS2322: bad");',
    '    console.log("a.ts:1:1: bad [Warning/x]");',
    '    console.log("unformatted: File would be reformatted --> a.ts:1:1");',
    '    console.log("on 1 files");',
    "    process.exit(1);",
    "  }",
    '  console.log("on 1 files");',
    "  process.exit(0);",
    "}",
    'console.log("on 2 files");',
    "process.exit(0);",
  ].join("\n");
}

/** 探针样本：违规样本带 BAD 标记，干净样本不带。 */
const PROBE_BAD: ProbeCase = { files: { "a.ts": "// BAD\n" }, args: ["--probe", "{dir}/a.ts"] };
const PROBE_GOOD: ProbeCase = {
  files: { "a.ts": "export const ok = 1;\n" },
  args: ["--probe", "{dir}/a.ts"],
};

/** 一个 tsc 形状的检查器声明（认领 .ts，靠探针与正式面的退出码判）。 */
function tscSpec(): CheckSpec {
  return {
    name: "tsc",
    scanned: String.raw`on (?<count>\d+) files?`,
    command: "node_modules/.bin/tsc",
    args: ["--noEmit"],
    scope: "files",
    extensions: [".ts"],
    errorPattern: String.raw`(?<file>[^\s:]+)\((?<line>\d+),\d+\): error TS\d+`,
    probe: { bad: PROBE_BAD, good: PROBE_GOOD },
  };
}

function lintSpec(): CheckSpec {
  return {
    name: "oxlint",
    scanned: String.raw`on (?<count>\d+) files?`,
    command: "node_modules/.bin/oxlint",
    args: ["--deny-warnings"],
    scope: "files",
    extensions: [".ts"],
    errorPattern: String.raw`(?<file>[^\s:]+):(?<line>\d+):\d+: .*\[(?:Error|Warning)/.+\]$`,
    probe: { bad: PROBE_BAD, good: PROBE_GOOD },
  };
}

function formatSpec(): CheckSpec {
  return {
    name: "oxfmt",
    scanned: String.raw`on (?<count>\d+) files?`,
    command: "node_modules/.bin/oxfmt",
    args: ["--check"],
    scope: "files",
    extensions: [".ts"],
    errorPattern: String.raw`^unformatted: File would be reformatted --> (?<file>[^:]+):(?<line>\d+)`,
    probe: { bad: PROBE_BAD, good: PROBE_GOOD },
  };
}

describe("exempt 判据（夹具匹配与照会文案）", () => {
  it("精确路径只命中那一份，不误伤同名前缀的兄弟文件", () => {
    assert.equal(isFixture(FIXTURE_A, [FIXTURE_A]), true);
    assert.equal(isFixture("test/fixtures/b.ts", [FIXTURE_A]), false);
    assert.equal(isFixture("test/fixtures/a.ts.bak", [FIXTURE_A]), false);
  });

  it("目录前缀两种写法都认，且不会把 test/fixtures.ts 当成目录", () => {
    assert.equal(isFixture(FIXTURE_A, [FIXTURES_DIR]), true);
    assert.equal(isFixture("test/fixtures/deep/b.ts", [FIXTURES]), true);
    assert.equal(isFixture("test/fixtures.ts", [FIXTURES]), false);
    assert.equal(isFixture("a.ts", [""]), false);
  });

  it("splitFixtures 给出保留面与被剔除的份数，空清单原样放行", () => {
    assert.deepEqual(splitFixtures(["a.ts", "test/fixtures/x.ts"], [FIXTURES]), {
      kept: ["a.ts"],
      count: 1,
    });
    assert.deepEqual(splitFixtures(["a.ts"], []), { kept: ["a.ts"], count: 0 });
  });

  it("两条照会文案按条数报名，不含别的修饰", () => {
    assert.equal(waivedNote(3), "3 处命中由 gates-allow 豁免");
    assert.equal(fixturesNote(2), "2 个夹具文件不参与判定");
  });
});

describe("text 的单行免罚判据", () => {
  const LINES = [
    "const a = 1; // gates-allow: 文档示例",
    "// gates-allow: 上一行写的理由",
    "const b = 2;",
    "const c = 3; // gates-allow:",
    "const d = 4;",
    "// gates-allow: 写在命中行的下一行",
  ];

  it("同一行有理由即豁免", () => {
    assert.equal(allowWaived(LINES, 1), true);
  });

  it("紧邻上一行有理由也豁免", () => {
    assert.equal(allowWaived(LINES, 3), true);
  });

  it("理由不足四个字符仍命中（标记写了等于没写）", () => {
    assert.equal(allowWaived(LINES, 4), false);
  });

  it("理由只写在下一行时仍命中", () => {
    assert.equal(allowWaived(LINES, 5), false);
  });

  it("本行标记写了一半，不能借上一行的完整理由", () => {
    const mixed = ["// gates-allow: 上一行的理由足够长", "const x = 1; // gates-allow:"];
    assert.equal(allowWaived(mixed, 2), false);
  });

  it("区间版看整段，逐行版只看到节点起始行", () => {
    const block = ["try {", "  run();", "} catch (error) {", "  // gates-allow: 区间内的理由", "}"];
    assert.equal(allowWaivedIn(block, 3, 5), true);
    assert.equal(allowWaivedIn(block, 1, 3), false);
    assert.equal(allowWaivedIn(block, 3, 3), false);
    // 正是这一格促使 catch 类门禁改用区间版：节点起始行看不到写在体内的理由。
    assert.equal(allowWaived(block, 3), false);
  });

  it("字符串与模板串里的标记不算理由", () => {
    assert.equal(allowWaived(['const s = "gates-allow: 这不是注释";'], 1), false);
    assert.equal(allowWaived(["const s = `gates-allow: 这不是注释`;"], 1), false);
    assert.equal(allowWaived(['const s = "<!-- gates-allow: 这不是注释 -->";'], 1), false);
    assert.equal(
      allowWaived(["const s = `", "// gates-allow: 模板续行里的字面量", "`;"], 2),
      false,
    );
  });

  it("区间版也不认模板串续行里的标记", () => {
    const template = ["const s = `", "// gates-allow: 这不是注释", "`;"];
    assert.equal(allowWaivedIn(template, 1, 3), false);
  });

  it("区间版里的标记也必须带足四个字符的理由", () => {
    assert.equal(allowWaivedIn(["// gates-allow:", "run();"], 1, 2), false);
  });

  it("标记常量就是 gates-allow:", () => {
    assert.equal(ALLOW_MARKER, "gates-allow:");
  });
});

describe("secrets 的 gates-allow", () => {
  it("被豁免的那行不产 issue，facts 记 waived、notes 照会一句", async () => {
    const root = await newRepo({
      "a.ts": `const key = "${AWS_KEY}";\n`,
      "b.ts": `// gates-allow: 文档示例\nconst key = "${AWS_KEY}";\n`,
    });
    const result = await runSecrets(await contextOf(root));
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      ["aws-key:a.ts:1"],
    );
    assert.deepEqual(result.facts, { files: 2, errors: 1, waived: 1 });
    assert.deepEqual(result.notes, [SCAN_TWO, WAIVED_ONE]);
  });

  it("同一行的理由只免掉那一行，下一行照报", async () => {
    const root = await newRepo({
      "a.ts": `const first = "${AWS_KEY}"; // gates-allow: 文档示例\nconst second = "${AWS_KEY}";\n`,
    });
    const result = await runSecrets(await contextOf(root));
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      ["aws-key:a.ts:2"],
    );
    assert.deepEqual(result.facts, { files: 1, errors: 1, waived: 1 });
  });
});

describe("silent-catch 的 gates-allow", () => {
  it("理由写在 catch 体内也豁免（区间版），未写的照报", async () => {
    const root = await newRepo({
      "a.ts": [
        CATCH_SAMPLE,
        "try { run(); } catch (error) {",
        "  // gates-allow: 清理失败与主流程无关",
        "}",
      ].join("\n"),
    });
    const result = await runSilentCatch(await contextOf(root));
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      ["catch-empty:a.ts:1"],
    );
    assert.deepEqual(result.facts, { scanned: 1, skipped: 0, errors: 1, waived: 1 });
    assert.deepEqual(result.notes, [WAIVED_ONE]);
  });

  it("理由只写在 catch 之外时不算豁免", async () => {
    const root = await newRepo({
      "a.ts": ["// gates-allow: 写在块外不算数", CATCH_SAMPLE].join("\n"),
    });
    const result = await runSilentCatch(await contextOf(root));
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      ["catch-empty:a.ts:2"],
    );
    assert.deepEqual(result.facts, { scanned: 1, skipped: 0, errors: 1 });
    assert.deepEqual(result.notes, []);
  });
});

describe("io-catch 的 gates-allow", () => {
  it("理由写在 catch 体内即豁免，同一文件另一处照报", async () => {
    const root = await newRepo({
      "a.ts": [
        FS_IMPORT,
        'try { await fs.readFile("x"); } catch (error) {',
        "  // gates-allow: 读不到就走空清单",
        "}",
        'try { await fs.readFile("y"); } catch (error) { console.log(error); }',
      ].join("\n"),
    });
    const result = await runIoCatch(await contextOf(root));
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      ["io-catch:a.ts:5"],
    );
    assert.deepEqual(result.facts, {
      scanned: 1,
      ioCatches: 2,
      skipped: 0,
      errors: 1,
      waived: 1,
    });
    assert.deepEqual(result.notes, [WAIVED_ONE]);
  });
});

describe("silent-skip 的 gates-allow", () => {
  it("豁免不产 issue，但分类计数照旧（跳过语义仍在源码里）", async () => {
    const root = await newRepo({
      "test/a.test.ts": [
        'it.skip("a", () => {}); // gates-allow: 平台不支持该用例',
        concat("it.", "skip", '("b", () => {});'),
      ].join("\n"),
    });
    const result = await runSilentSkip(await contextOf(root));
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      ["skip:test/a.test.ts:2:.skip"],
    );
    assert.deepEqual(result.counts, { ".skip": 2 });
    assert.deepEqual(result.facts, { ".skip": 2, errors: 1, unreadable: 0, waived: 1 });
    assert.deepEqual(result.notes, [
      "静态命中 1 处；实际 skipped/focused 数量由 全量测试 的测试汇总另行报告",
      WAIVED_ONE,
    ]);
  });
});

describe("runtime-ddl 的 gates-allow", () => {
  it("上一行的理由覆盖本行 DDL", async () => {
    const root = await newRepo({
      "a.ts": [
        `await db.query("${sql("CREATE", "TABLE t (id INT)")}");`,
        "// gates-allow: 该表由测试夹具自己建",
        `await db.query("${sql("CREATE", "TABLE u (id INT)")}");`,
      ].join("\n"),
    });
    const result = await runRuntimeDdl(await contextOf(root));
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      ["ddl:a.ts:1"],
    );
    assert.deepEqual(result.facts, {
      scanned: 1,
      migrationFiles: ["scripts/migrate.mjs", "scripts/migrate.ts"],
      definitionFiles: [],
      waived: 1,
    });
    assert.deepEqual(result.notes, [WAIVED_ONE]);
  });
});

describe("type-escapes 的 gates-allow", () => {
  it("counts 照旧累加，只把报不报交给 gates-allow", async () => {
    const root = await newRepo({
      "a.ts": [
        "const a = value as any; // type-escape: 第三方库缺类型",
        "const b = value as any; // gates-allow: 演示样本",
        "const c = value as any;",
      ].join("\n"),
    });
    const result = await runTypeEscapes(await contextOf(root));
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      ["escape:a.ts:3:any"],
    );
    assert.deepEqual(result.counts, {
      any: 3,
      "as-unknown-as": 0,
      "ts-ignore": 0,
      "ts-expect-error": 0,
    });
    // type-escape: 放行的那条不算 gates-allow 的账：waived 只数后者。
    assert.deepEqual(result.facts, { scanned: 1, counts: ANY_THREE, waived: 1 });
    assert.deepEqual(result.notes, [WAIVED_ONE]);
  });
});

describe("colors 的 gates-allow", () => {
  it("主题定义不产 issue，未豁免的字面量照旧记账", async () => {
    const root = await newRepo({
      "theme.css": ["  --brand: #ff0000;", "color: #123456; /* gates-allow: 设计稿固定色 */"].join(
        "\n",
      ),
    });
    const result = await runColors(await contextOf(root));
    assert.deepEqual(result.issues, []);
    assert.deepEqual(result.counts, { "theme-definition": 1, "token-fallback": 0, literal: 1 });
    assert.deepEqual(result.facts, {
      "theme-definition": 1,
      "token-fallback": 0,
      literal: 1,
      eligible: 1,
      scanned: 1,
      waived: 1,
    });
    assert.deepEqual(result.notes, ["共 2 处颜色字面量", WAIVED_ONE]);
  });
});

describe("colors 的按门/按列 gates-allow", () => {
  it("列选择器只免指定列，同一行另一处照报", async () => {
    const root = await newRepo({
      "card.css": "color: #111; color: #222; /* gates-allow: [colors:21] 仅第二处 */",
    });
    const result = await runColors(await contextOf(root));
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      ["colors:card.css:1:8:#111"],
    );
    assert.deepEqual(result.facts, {
      "theme-definition": 0,
      "token-fallback": 0,
      literal: 2,
      eligible: 1,
      scanned: 1,
      waived: 1,
    });
  });

  it("畸形选择器不静默扩成整行豁免", async () => {
    const root = await newRepo({
      "card.css": "color: #111; /* gates-allow: [colors 缺右括号 */",
    });
    const result = await runColors(await contextOf(root));
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      ["colors:card.css:1:8:#111"],
    );
    assert.equal(result.facts?.["waived"] ?? 0, 0);
  });

  it("门选择器只免 colors，backgrounds 仍报同一行", async () => {
    const root = await newRepo({
      "card.ts": 'const background = "#fff"; // gates-allow: [colors] 只免颜色门',
    });
    const colors = await runColors(await contextOf(root));
    assert.deepEqual(colors.issues, []);
    assert.equal(colors.facts?.["waived"], 1);
    const backgrounds = await runBackgrounds(await contextOf(root));
    assert.deepEqual(
      backgrounds.issues.map((issue) => issue.id),
      ["backgrounds:card.ts:1:21:#fff"],
    );
    assert.equal(backgrounds.facts?.["waived"], undefined);
  });
});

describe("backgrounds 的 gates-allow", () => {
  it("只免掉背景行，非背景行的字面量本来就不进账", async () => {
    const root = await newRepo({
      "card.ts": [
        'const color = "#00ff00";',
        'const background = "#ff0000";',
        'const backgroundColor = "rgb(1, 2, 3)"; // gates-allow: 兼容旧主题',
      ].join("\n"),
    });
    const result = await runBackgrounds(await contextOf(root));
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      ["backgrounds:card.ts:2:21:#ff0000"],
    );
    assert.deepEqual(result.counts, { "theme-definition": 0, "token-fallback": 0, literal: 2 });
    assert.deepEqual(result.facts, {
      "theme-definition": 0,
      "token-fallback": 0,
      literal: 2,
      eligible: 1,
      scanned: 1,
      waived: 1,
    });
    assert.deepEqual(result.notes, ["共 2 处底色字面量", WAIVED_ONE]);
  });
});

describe("docs 的 gates-allow", () => {
  it("豁免的链接不产 issue，facts 只挂 waived", async () => {
    const root = await newRepo({
      "README.md": [
        `[gone](${MISSING_DOC})`,
        "[gone2](docs/missing2.md) <!-- gates-allow: 发布流程生成 -->",
      ].join("\n"),
    });
    const result = await runDocs(await contextOf(root));
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      [`link-missing:README.md:1:${MISSING_DOC}`],
    );
    assert.deepEqual(result.facts, { waived: 1 });
    assert.deepEqual(result.notes, [WAIVED_ONE]);
  });

  it("上一行整行 HTML 注释能免，行尾注释不外溢到下一行", async () => {
    const root = await newRepo({
      "README.md": [
        "<!-- gates-allow: 上一行说明 -->",
        `[gone](${MISSING_DOC})`,
        "[ok](README.md) <!-- gates-allow: 行尾说明 -->",
        "[gone2](docs/missing2.md)",
      ].join("\n"),
    });
    const result = await runDocs(await contextOf(root));
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      ["link-missing:README.md:4:docs/missing2.md"],
    );
    assert.deepEqual(result.facts, { waived: 1 });
  });
});

/** 夹具清单：精确路径一条、目录前缀一条，两条都在同一个仓里，好看出它们是各自生效还是互相覆盖。 */
const TWO_FIXTURES = ["test/gates-allow.ts", FIXTURES_DIR];

describe("fixtures 配置校验", () => {
  it("非法夹具项抛出带位置的 TypeError，不落到 endsWith 的裸栈", () => {
    assert.throws(
      // type-escape: 构造非法运行时输入，验证启动期配置校验会给出点名错误
      () => splitFixtures(["a.ts"], [null as unknown as string]),
      /fixtures\[0\]: 必须是仓内相对路径字符串/u,
    );
    assert.throws(
      () => splitFixtures(["a.ts"], ["../outside"]),
      /fixtures\[0\]: 路径含 \. 或 \.\./u,
    );
  });
});

describe("fixtures 整文件夹具", () => {
  it("secrets：夹具不进扫描面，facts.files 与 notes 按剩余面报", async () => {
    const root = await newRepo({
      "lib/a.ts": EXPORT_A,
      "test/gates-allow.ts": `const key = "${AWS_KEY}";\n`,
      "test/fixtures/aws.ts": `const key = "${AWS_KEY}";\n`,
      "test/fixtures/deep/github.ts": `const key = "${AWS_KEY}";\n`,
    });
    const result = await runSecrets(await contextOf(root, { fixtures: TWO_FIXTURES }));
    assert.deepEqual(result.issues, []);
    assert.deepEqual(result.facts, { files: 1, errors: 0, fixtures: 3 });
    assert.deepEqual(result.notes, [SCAN_ONE, "3 个夹具文件不参与判定"]);
  });

  it("secrets：没有 fixtures 时同一批文件全部进扫描面", async () => {
    const root = await newRepo({
      "lib/a.ts": EXPORT_A,
      "test/gates-allow.ts": `const key = "${AWS_KEY}";\n`,
      "test/fixtures/aws.ts": `const key = "${AWS_KEY}";\n`,
      "test/fixtures/deep/github.ts": `const key = "${AWS_KEY}";\n`,
    });
    const result = await runSecrets(await contextOf(root));
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      [
        "aws-key:test/fixtures/aws.ts:1",
        "aws-key:test/fixtures/deep/github.ts:1",
        "aws-key:test/gates-allow.ts:1",
      ],
    );
    assert.deepEqual(result.facts, { files: 4, errors: 3 });
    assert.deepEqual(result.notes, [SCAN_FOUR]);
  });

  it("silent-catch：夹具文件的命中与扫描数一起消失", async () => {
    const root = await newRepo({
      "a.ts": `${CATCH_SAMPLE}\n`,
      "test/fixtures/catch.ts": `${CATCH_SAMPLE}\n`,
    });
    const result = await runSilentCatch(await contextOf(root, { fixtures: [FIXTURES_DIR] }));
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      ["catch-empty:a.ts:1"],
    );
    assert.deepEqual(result.facts, { scanned: 1, skipped: 0, errors: 1, fixtures: 1 });
    assert.deepEqual(result.notes, [FIXTURES_ONE]);
  });

  it("io-catch：夹具文件的 ioCatches 计数不进 facts", async () => {
    const root = await newRepo({
      "a.ts": [
        FS_IMPORT,
        'try { await fs.readFile("x"); } catch (error) { console.log(error); }',
      ].join("\n"),
      "test/fixtures/io.ts": [
        FS_IMPORT,
        'try { await fs.readFile("x"); } catch (error) { console.log(error); }',
      ].join("\n"),
    });
    const result = await runIoCatch(await contextOf(root, { fixtures: [FIXTURES_DIR] }));
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      ["io-catch:a.ts:2"],
    );
    assert.deepEqual(result.facts, {
      scanned: 1,
      ioCatches: 1,
      skipped: 0,
      errors: 1,
      fixtures: 1,
    });
  });

  it("silent-skip：夹具文件的 .skip 既不报也不进分类计数", async () => {
    const root = await newRepo({
      "test/a.test.ts": concat("it.", "skip", '("a", () => {});\n'),
      "test/fixtures/b.test.ts": concat("it.", "skip", '("b", () => {});\n'),
    });
    const result = await runSilentSkip(await contextOf(root, { fixtures: [FIXTURES_DIR] }));
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      ["skip:test/a.test.ts:1:.skip"],
    );
    assert.deepEqual(result.counts, { ".skip": 1 });
    assert.deepEqual(result.facts, { ".skip": 1, errors: 1, unreadable: 0, fixtures: 1 });
    assert.deepEqual(result.notes, [
      "静态命中 1 处；实际 skipped/focused 数量由 全量测试 的测试汇总另行报告",
      FIXTURES_ONE,
    ]);
  });

  it("runtime-ddl：夹具不进 scanned 计数", async () => {
    const root = await newRepo({
      "a.ts": `await db.query("${sql("CREATE", "TABLE t (id INT)")}");\n`,
      "test/fixtures/ddl.ts": `await db.query("${sql("CREATE", "TABLE u (id INT)")}");\n`,
    });
    const result = await runRuntimeDdl(await contextOf(root, { fixtures: [FIXTURES_DIR] }));
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      ["ddl:a.ts:1"],
    );
    assert.deepEqual(result.facts, {
      scanned: 1,
      migrationFiles: ["scripts/migrate.mjs", "scripts/migrate.ts"],
      definitionFiles: [],
      fixtures: 1,
    });
    assert.deepEqual(result.notes, [FIXTURES_ONE]);
  });

  it("type-escapes：夹具文件的逃逸不进 counts", async () => {
    const root = await newRepo({
      "a.ts": "const a = value as any;\n",
      "test/fixtures/escape.ts": "const b = value as any;\nconst c = value as any as string;\n",
    });
    const result = await runTypeEscapes(await contextOf(root, { fixtures: [FIXTURES_DIR] }));
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      ["escape:a.ts:1:any"],
    );
    assert.deepEqual(result.counts, {
      any: 1,
      "as-unknown-as": 0,
      "ts-ignore": 0,
      "ts-expect-error": 0,
    });
    assert.deepEqual(result.facts, {
      scanned: 1,
      counts: JSON.stringify({ any: 1, "as-unknown-as": 0, "ts-ignore": 0, "ts-expect-error": 0 }),
      fixtures: 1,
    });
    assert.deepEqual(result.notes, [FIXTURES_ONE]);
  });

  it("colors 与 backgrounds：同一份夹具清单对两门都生效", async () => {
    const root = await newRepo({
      "theme.css": THEME_CSS,
      "test/fixtures/theme.css": "  --brand: #ff0000;\nbackground: #00ff00;\n",
    });
    const colors = await runColors(await contextOf(root, { fixtures: [FIXTURES_DIR] }));
    assert.deepEqual(
      colors.issues.map((issue) => issue.id),
      [THEME_CSS_ISSUE],
    );
    assert.deepEqual(colors.counts, { "theme-definition": 0, "token-fallback": 0, literal: 1 });
    assert.deepEqual(colors.notes, ["共 1 处颜色字面量", FIXTURES_ONE]);
    const backgrounds = await runBackgrounds(await contextOf(root, { fixtures: [FIXTURES_DIR] }));
    assert.deepEqual(backgrounds.issues, []);
    assert.deepEqual(backgrounds.counts, {
      "theme-definition": 0,
      "token-fallback": 0,
      literal: 0,
    });
    assert.deepEqual(backgrounds.notes, ["共 0 处底色字面量", FIXTURES_ONE]);
  });

  it("colorFixtures 只剔颜色扫描面，其他门仍看 test/", async () => {
    const root = await newRepo({
      "theme.css": THEME_CSS,
      "test/demo.test.ts": ['const color = "#ff0000";', "const value = input as any;"].join("\n"),
    });
    const colors = await runColors(
      await contextOf(root, { fixtures: [], colorFixtures: ["test"] }),
    );
    assert.deepEqual(
      colors.issues.map((issue) => issue.id),
      [THEME_CSS_ISSUE],
    );
    assert.deepEqual(colors.facts, {
      "theme-definition": 0,
      "token-fallback": 0,
      literal: 1,
      eligible: 2,
      scanned: 1,
      fixtures: 1,
    });
    const backgrounds = await runBackgrounds(
      await contextOf(root, { fixtures: [], colorFixtures: ["test"] }),
    );
    assert.deepEqual(backgrounds.issues, []);
    assert.deepEqual(backgrounds.facts, {
      "theme-definition": 0,
      "token-fallback": 0,
      literal: 0,
      eligible: 2,
      scanned: 1,
      fixtures: 1,
    });
    const escapes = await runTypeEscapes(
      await contextOf(root, { fixtures: [], colorFixtures: ["test"] }),
    );
    assert.deepEqual(
      escapes.issues.map((issue) => issue.id),
      ["escape:test/demo.test.ts:2:any"],
    );
  });

  it("runtimeDdlFixtures 只剔 runtime-ddl，不隐藏其他门的文件", async () => {
    const root = await newRepo({
      "prompt.ts": `const text = "${["DROP", "TABLE users"].join(" ")}";\n`,
      "run.ts": `await db.query("${["DROP", "TABLE users"].join(" ")}");\n`,
    });
    const result = await runRuntimeDdl(
      await contextOf(root, { fixtures: [], runtimeDdlFixtures: ["prompt.ts"] }),
    );
    assert.deepEqual(
      result.issues.map((issue) => issue.file),
      ["run.ts"],
    );
    assert.equal(result.facts?.["fixtures"], 1);
  });

  it("colorFixtures 与 fixtures 合并，不覆盖仓里已有的夹具", async () => {
    const root = await newRepo({
      "theme.css": THEME_CSS,
      "legacy/bad.ts": 'const legacy = "#abcdef";\n',
      "test/demo.test.ts": 'const color = "#ff0000";\n',
    });
    const colors = await runColors(
      await contextOf(root, { fixtures: ["legacy"], colorFixtures: ["test"] }),
    );
    assert.deepEqual(
      colors.issues.map((issue) => issue.id),
      [THEME_CSS_ISSUE],
    );
    assert.deepEqual(colors.facts, {
      "theme-definition": 0,
      "token-fallback": 0,
      literal: 1,
      eligible: 3,
      scanned: 1,
      fixtures: 2,
    });
  });

  it("docs：夹具文档不进检查面", async () => {
    const root = await newRepo({
      "README.md": `[gone](${MISSING_DOC})\n`,
      "docs/fixture/README.md": "[gone](docs/missing2.md)\n",
    });
    const result = await runDocs(await contextOf(root, { fixtures: ["docs/fixture/"] }));
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      [`link-missing:README.md:1:${MISSING_DOC}`],
    );
    assert.deepEqual(result.facts, { fixtures: 1 });
    assert.deepEqual(result.notes, [FIXTURES_ONE]);
  });

  it("orphans：夹具文件不进分类面，但被真实入口引用时仍是可达链的一环", async () => {
    const root = await newRepo({
      "host.ts": 'import "./lib/a.ts";\nimport "./test/fixtures/used.ts";\n',
      "lib/a.ts": "",
      "test/fixtures/lonely.ts": "",
      "test/fixtures/used.ts": "",
    });
    const result = await runOrphans(
      await contextOf(root, { entries: ["host.ts"], fixtures: [FIXTURES_DIR] }),
    );
    assert.deepEqual(result.issues, []);
    // 到达数仍把夹具算进去（它们确实在 import 链上），分类面只数剩下的代码文件。
    assert.deepEqual(result.notes, [
      "从 1 个入口到达 3 个文件",
      "分类：代码 1、声明 0、资产 0",
      FIXTURES_TWO,
    ]);
    assert.deepEqual(result.facts, { code: 1, declaration: 0, asset: 0, fixtures: 2 });
  });
});

describe("fixtures 与 gates-allow 同时在场", () => {
  it("两套照会各占一句，计数各自独立", async () => {
    const root = await newRepo({
      "a.ts": `const first = "${AWS_KEY}"; // gates-allow: 文档示例\n`,
      "test/fixtures/x.ts": `const key = "${AWS_KEY}";\n`,
    });
    const result = await runSecrets(await contextOf(root, { fixtures: [FIXTURES_DIR] }));
    assert.deepEqual(result.issues, []);
    assert.deepEqual(result.facts, { files: 1, errors: 0, waived: 1, fixtures: 1 });
    assert.deepEqual(result.notes, [SCAN_ONE, WAIVED_ONE, FIXTURES_ONE]);
  });
});

describe("fixtures 不改变 adapter 三门的认领面", () => {
  /** 一条 .ts 认领 + 真跑假检查器；夹具清单只喂给 config，三门都不读它。 */
  it("typecheck / lint / format 的 facts 与不给 fixtures 时逐字段相同", async () => {
    const root = await newRepo({
      "lib/a.ts": EXPORT_A,
      "test/fixtures/b.ts": "export const b = 1;\n",
    });
    await Promise.all([
      fakeExecutable(root, "node_modules/.bin/tsc", checkerBody()),
      fakeExecutable(root, "node_modules/.bin/oxlint", checkerBody()),
      fakeExecutable(root, "node_modules/.bin/oxfmt", checkerBody()),
    ]);
    const plain = await contextOf(root, {
      typecheckChecks: [tscSpec()],
      lintChecks: [lintSpec()],
      formatChecks: [formatSpec()],
    });
    const decorated = await contextOf(root, {
      typecheckChecks: [tscSpec()],
      lintChecks: [lintSpec()],
      formatChecks: [formatSpec()],
      fixtures: [FIXTURES_DIR],
    });
    const before = await Promise.all([runTypecheck(plain), runLint(plain), runFormat(plain)]);
    const after = await Promise.all([
      runTypecheck(decorated),
      runLint(decorated),
      runFormat(decorated),
    ]);
    for (const [index, plainResult] of before.entries()) {
      const decoratedResult = after[index];
      assert.equal(decoratedResult?.id, plainResult.id);
      assert.deepEqual(decoratedResult.facts, plainResult.facts);
      assert.deepEqual(decoratedResult.issues, plainResult.issues);
    }
    // 写死一份读数：两个源文件都落在认领面里，fixtures 清单没有削掉其中任何一个文件。
    assert.deepEqual(
      before.map((result) => result.facts),
      [
        { checks: 1, operators: "tsc", files: 2, issues: 0 },
        { checks: 1, operators: "oxlint", files: 2, issues: 0 },
        { checks: 1, operators: "oxfmt", files: 2, issues: 0 },
      ],
    );
  });
});
