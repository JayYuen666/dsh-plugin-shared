// test/gates-branches.test.ts —— 门禁引擎的边界分支。
//
// 这些用例专门打「正常路径之外」的那一侧：防御分支、空扫描、坏回执、配置形状不对。
// 夹具文本用运行期拼接，避免门禁扫描到测试自己。

import path from "node:path";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";

import { parseAst as rolldownParseAst } from "rolldown/parseAst";
import { describe, expect, it, onTestFinished } from "vitest";

import { exportedNames, languageOf, moduleRefs } from "../lib/gates/ast-utils.ts";
import type { AstNode } from "../lib/gates/ast-utils.ts";
import { analyzeCatch, analyzeTry, calleeName, ioModule } from "../lib/gates/catch-analysis.ts";
import { commandPath, runCheckGate, scanSpec, selectFiles } from "../lib/gates/checks.ts";
import { gatesCli } from "../lib/gates/cli.ts";
import { ALL_GATES } from "../lib/gates/runner.ts";
import { runCoverage } from "../lib/gates/coverage.ts";
import { writeCoverageMarker } from "./coverage-fixture.ts";
import { runDepCycles } from "../lib/gates/dep-cycles.ts";
import { runDocs } from "../lib/gates/docs.ts";
import { runIoCatch } from "../lib/gates/io-catch.ts";
import { runLockfile } from "../lib/gates/lockfile.ts";
import { runOrphans } from "../lib/gates/orphans.ts";
import { runRelativeEscapes } from "../lib/gates/relative-escapes.ts";
import { runSecrets } from "../lib/gates/secrets.ts";
import { runSilentCatch } from "../lib/gates/silent-catch.ts";
import { scanSilentSkip } from "../lib/gates/silent-skip.ts";
import { runTestRegistration } from "../lib/gates/test-registration.ts";
import { runTypeEscapes } from "../lib/gates/type-escapes.ts";
import { createWaiverLedger } from "../lib/gates/exempt.ts";
import { listRepoFiles, readRepoFile, writeRepoFile } from "../lib/gates/files.ts";
import { resolveConfig } from "../lib/gates/config.ts";
import type { CheckSpec, GateContext, GatesUserConfig, ParseAst } from "../lib/gates/types.ts";

const parseAst: ParseAst = (code, options) => rolldownParseAst(code, { lang: options.lang });
const emptyBaseline = { version: 1, gates: {} } as const;

async function newRepo(files: Record<string, string> = {}): Promise<string> {
  const root = await mkdtemp(path.join(tmpdir(), "gates-br-"));
  onTestFinished(async () => {
    await rm(root, { recursive: true, force: true });
  });
  await Promise.all(
    Object.entries(files).map(([file, content]) => writeRepoFile(root, file, content)),
  );
  return root;
}

async function contextOf(
  root: string,
  options: {
    readonly files?: readonly string[];
    readonly read?: (file: string) => Promise<string>;
    readonly run?: GateContext["run"];
    readonly parseAst?: GateContext["parseAst"];
    readonly orphanRoots?: readonly string[];
    readonly docsInclude?: readonly string[];
    readonly entries?: readonly string[];
  } = {},
): Promise<GateContext> {
  const user: GatesUserConfig = {
    repoRoot: root,
    parseAst,
    ...(options.entries === undefined ? {} : { entries: options.entries }),
    ...(options.orphanRoots === undefined ? {} : { orphanRoots: options.orphanRoots }),
    ...(options.docsInclude === undefined ? {} : { docsInclude: options.docsInclude }),
  };
  return {
    repoRoot: root,
    files: options.files ?? (await listRepoFiles(root)),
    config: resolveConfig(user),
    parseAst: options.parseAst ?? parseAst,
    run: options.run ?? (async () => ({ code: 0, stdout: "", stderr: "", error: null })),
    read: options.read ?? ((file: string) => readRepoFile(root, file)),
    baseline: emptyBaseline,
    waivers: createWaiverLedger(),
  };
}

const ok = { code: 0, stdout: "", stderr: "", error: null };
const PKG = "package.json";
const LIB_A = "lib/a.ts";
const SOURCE_A = "const a = 1;\n";
const COVERAGE = "coverage/coverage-summary.json";
const VITEST_CONFIG = "vitest.config.ts";
const VITEST_EMPTY = "export default {};\n";
const TEST_A = "test/a.test.ts";
const NODE_CHILD = "node:child_process";
const NO_EVIDENCE = "no-evidence";
const LIST_OUTPUT = "test/a.test.ts > a.test.ts\ntest/a.test.ts > case\n";
const VITEST_RUN_CONFIG = "vitest run -c vitest.config.ts";
const CONFIG_FLAG = "--input-type=module";
const SCANNED = String.raw`Scanned (?<count>\d+)`;

const specOf = (over: Partial<CheckSpec>): CheckSpec => ({
  name: "demo",
  command: "demo",
  args: [],
  scope: "files",
  probe: { bad: { files: {}, args: [] }, good: { files: {}, args: [] } },
  ...over,
});

/** coverage-summary.json 夹具：四项一律按 [covered, total]，pct 不参与判定。 */
const summaryOf = (
  lines: readonly [number, number],
  branches: readonly [number, number],
): string => {
  const metrics = {
    lines: { total: lines[1], covered: lines[0] },
    statements: { total: lines[1], covered: lines[0] },
    functions: { total: lines[1], covered: lines[0] },
    branches: { total: branches[1], covered: branches[0] },
  };
  return JSON.stringify({ total: metrics, [LIB_A]: metrics });
};

const ioAst = (): AstNode => ({
  type: "Program",
  body: [
    {
      type: "TryStatement",
      block: {
        type: "BlockStatement",
        body: [
          {
            type: "ExpressionStatement",
            expression: {
              type: "AwaitExpression",
              argument: {
                type: "CallExpression",
                callee: { type: "Identifier", name: "readFile" },
                arguments: [],
              },
            },
          },
        ],
      },
      handler: {
        type: "CatchClause",
        body: { type: "BlockStatement", body: [] },
      },
    },
  ],
});

describe("ast-utils 边界", () => {
  it("声明文件与 tsx 各走自己的解析语言", () => {
    expect(languageOf("a.d.ts")).toBe("dts");
    expect(languageOf("a.tsx")).toBe("tsx");
    expect(languageOf("a.ts")).toBe("ts");
  });

  it("手工 AST 覆盖空导入名、缺 local/exported 与坏 declarator", () => {
    const ast: AstNode = {
      type: "Program",
      body: [
        {
          type: "ImportDeclaration",
          source: { type: "StringLiteral", value: "" },
          specifiers: [
            { type: "ImportSpecifier", imported: { type: "StringLiteral", value: "x" } },
            { type: "ImportSpecifier", imported: {} },
            { type: "ImportSpecifier" },
            { type: "ImportNamespaceSpecifier" },
          ],
        },
        {
          type: "ImportDeclaration",
          source: {},
          specifiers: [],
        },
        {
          type: "ExportNamedDeclaration",
          source: null,
          declaration: {
            type: "VariableDeclaration",
            declarations: [42, {}, { id: { type: "Identifier", name: "a" } }],
          },
          specifiers: [42, { local: null, exported: null }, { local: {}, exported: {} }],
        },
      ],
    };

    // 空串是合法的字符串字面量 source；`{}` 读不出 value，必须整条跳过而不是折成 ""。
    expect(moduleRefs(ast, "").map((ref) => ref.source)).toStrictEqual([""]);
    expect(exportedNames(ast)).toContain("a");
  });
});

describe("catch-analysis 直接面", () => {
  it("calleeName 读不出名字时给空串", () => {
    expect(calleeName({ type: "Identifier" })).toBe("");
    expect(calleeName({ type: "Literal", value: 42 })).toBe("");
    expect(calleeName({ type: "ObjectExpression" })).toBe("");
    expect(calleeName({ type: "CallExpression", callee: { type: "Identifier" } })).toBe("");
    expect(calleeName({ type: "CallExpression", callee: { type: "Literal", value: 42 } })).toBe("");
    expect(calleeName({ type: "CallExpression", callee: { type: "ObjectExpression" } })).toBe("");
  });

  it("无实参的 throw 不读区间", () => {
    const facts = analyzeCatch("throw;", {
      type: "CatchClause",
      start: 0,
      end: 6,
      body: {
        type: "BlockStatement",
        body: [{ type: "ThrowStatement", start: 0, end: 6 }],
      },
    });

    expect(facts.throws).toBe(true);
  });

  it("绑定到非 I/O 模块时落到说明符本身", () => {
    const call: AstNode = {
      type: "CallExpression",
      callee: {
        type: "MemberExpression",
        object: { type: "Identifier", name: "x" },
        property: { type: "Identifier", name: "readFile" },
      },
      arguments: [],
    };
    const facts = analyzeTry(
      { type: "Program", body: [{ type: "ExpressionStatement", expression: call }] },
      new Map([["x", NODE_CHILD]]),
    );

    expect(facts.ioCall).toBe("readFile");
    expect(facts.ioModule).toBe(NODE_CHILD);
    expect(ioModule(NODE_CHILD)).toBeNull();
  });
});

describe("checks 边界", () => {
  it("绝对命令原样返回，项目面不认领文件", async () => {
    const root = await newRepo();
    const ctx = await contextOf(root);

    expect(commandPath(ctx, "/tmp/demo")).toBe("/tmp/demo");
    expect(selectFiles(specOf({ scope: "project" }), ["a.ts"])).toStrictEqual([]);
    expect(selectFiles(specOf({ filenames: ["a.ts"] }), ["a.ts"])).toStrictEqual(["a.ts"]);
  });

  it("项目面不声明扩展名也能扫描", async () => {
    const seen: string[][] = [];
    const ctx = await contextOf(await newRepo(), {
      run: async (_file, args) => {
        seen.push([...args]);
        return { ...ok, stdout: "Scanned 1 files" };
      },
    });
    const scan = await scanSpec(
      ctx,
      specOf({
        scope: "project",
        coverage: { filenames: ["a.ts"] },
        scanned: String.raw`Scanned (?<count>\d+)`,
      }),
    );

    expect(scan.problem).toBeNull();
    expect(seen).toHaveLength(1);
  });

  it("files 面零文件时直接返回，不启动子进程", async () => {
    let called = false;
    const ctx = await contextOf(await newRepo(), {
      run: async () => {
        called = true;
        return ok;
      },
    });
    const scan = await scanSpec(ctx, specOf({ extensions: [".ts"] }));

    expect(scan.files).toStrictEqual([]);
    expect(called).toBe(false);
  });

  it("spawn 失败与扫描数不符都折成问题", async () => {
    const root = await newRepo({ "a.ts": "" });
    const errorCtx = await contextOf(root, {
      run: async () => ({ code: null, stdout: "", stderr: "", error: "ENOENT" }),
    });

    await expect(
      scanSpec(errorCtx, specOf({ extensions: [".ts"], scanned: SCANNED })),
    ).resolves.toMatchObject({
      problem: "spawn:demo: ENOENT",
    });

    const missing = await contextOf(root, { run: async () => ({ ...ok, stdout: "no count" }) });

    await expect(
      scanSpec(missing, specOf({ extensions: [".ts"], scanned: SCANNED })),
    ).resolves.toMatchObject({ problem: "scan:demo: 回执里读不到扫描数" });

    const short = await contextOf(await newRepo({ "a.ts": "", "a.tsx": "" }), {
      run: async () => ({ ...ok, stdout: "Scanned 1 files" }),
    });

    await expect(
      scanSpec(short, specOf({ extensions: [".ts", ".tsx"], scanned: SCANNED })),
    ).resolves.toMatchObject({ problem: "scan:demo: 工具只扫了 1 个文件，引擎喂了 2 个" });
  });

  it("干净样本没跑起来时探针判无证据", async () => {
    const ctx = await contextOf(await newRepo({ "a.ts": "" }), {
      run: async (_file, args) =>
        args.includes("good")
          ? { code: null, stdout: "", stderr: "", error: "ENOENT" }
          : { ...ok, code: 1, stdout: "bad.ts:1:1: E1 bad" },
    });
    const result = await runCheckGate(ctx, {
      id: "lint",
      title: "Lint",
      specs: [
        specOf({
          extensions: [".ts"],
          errorPattern: String.raw`^(?<file>\S+):(?<line>\d+):\d+: E\d+`,
          scanned: SCANNED,
          probe: {
            bad: { files: { "bad.ts": "" }, args: ["bad"] },
            good: { files: { "good.ts": "" }, args: ["good"] },
          },
        }),
      ],
      emptyReason: "none",
    });

    expect(String(result.facts?.["problems"])).toContain("干净样本没跑起来");
  });

  it("项目面扫描也记成整仓", async () => {
    const ctx = await contextOf(await newRepo({ "a.ts": "" }), {
      run: async (_file, args) =>
        args.includes("bad")
          ? { ...ok, code: 1, stdout: "Scanned 1 file\nbad.ts:1:1: E1 bad" }
          : { ...ok, stdout: "Scanned 1 file" },
    });
    const result = await runCheckGate(ctx, {
      id: "lint",
      title: "Lint",
      specs: [
        specOf({
          scope: "project",
          evidence: "count",
          scanned: String.raw`Scanned (?<count>\d+)`,
          coverage: { extensions: [".ts"] },
          errorPattern: String.raw`^(?<file>\S+):(?<line>\d+):\d+: E\d+`,
          probe: {
            bad: { files: { "bad.ts": "" }, args: ["bad"] },
            good: { files: { "good.ts": "" }, args: ["good"] },
          },
        }),
      ],
      emptyReason: "none",
    });

    expect(result.notes.join(" ")).toContain("整仓");
  });

  it("零检查器且额外 issue 全是结构性的，整门判无证据", async () => {
    const ctx = await contextOf(await newRepo({ "a.ts": "" }));
    const result = await runCheckGate(ctx, {
      id: "lint",
      title: "Lint",
      specs: [],
      emptyReason: "none",
      extra: [{ id: "no-evidence:lint:unreadable", file: "a.ts", message: "读不到" }],
    });

    expect(result.status).toBe(NO_EVIDENCE);
  });

  it("零文件且有额外 issue 时仍判红", async () => {
    const ctx = await contextOf(await newRepo({ "a.ts": "" }), {
      files: ["a.ts"],
      run: async (_file, args) => ({
        ...ok,
        stdout: "Scanned 0 files",
        code: args.includes("bad") ? 1 : 0,
      }),
    });
    const spec = specOf({
      extensions: [".md"],
      scanned: String.raw`Scanned (?<count>\d+)`,
      probe: {
        bad: { files: { "bad.md": "" }, args: ["bad"] },
        good: { files: { "good.md": "" }, args: ["good"] },
      },
    });
    const result = await runCheckGate(ctx, {
      id: "lint",
      title: "Lint",
      specs: [spec],
      emptyReason: "none",
      extra: [{ id: "x", file: "a.ts", message: "extra" }],
    });

    expect(result.status).toBe("fail");
  });
});

describe("coverage 边界", () => {
  it("标记之后源码再改动时判 no-evidence；旧读数不能当本次证据", async () => {
    const root = await newRepo({ [LIB_A]: SOURCE_A });
    const summary = summaryOf([1, 2], [3, 4]);
    await writeRepoFile(root, COVERAGE, summary);
    await writeCoverageMarker(root, summary);
    await writeRepoFile(root, LIB_A, `${SOURCE_A}// changed\n`);
    const result = await runCoverage(await contextOf(root));

    expect(result.status).toBe(NO_EVIDENCE);
    expect(result.issues).toStrictEqual([]);
    expect(result.notes.join("\n")).toMatch(/输入哈希与当前工作树不一致/u);
  });

  it("summary 里仓内绝对路径的记录不算仓外：反斜杠先归一化，再按仓根前缀折成相对路径", async () => {
    // istanbul 在 include 给绝对模式时会直接写绝对路径键。它们指向本仓文件，
    // 与仓外绝对路径是两回事：混为一谈会让每一次正常读数都多一条假点名。
    const root = await newRepo({ [LIB_A]: SOURCE_A });
    await writeRepoFile(
      root,
      COVERAGE,
      JSON.stringify({
        total: {
          lines: { total: 1, covered: 1 },
          statements: { total: 1, covered: 1 },
          functions: { total: 1, covered: 1 },
          branches: { total: 1, covered: 1 },
        },
        [path.join(root, LIB_A)]: {
          lines: { total: 1, covered: 1 },
          statements: { total: 1, covered: 1 },
          functions: { total: 1, covered: 1 },
          branches: { total: 1, covered: 1 },
        },
      }),
    );
    await writeCoverageMarker(root, await readRepoFile(root, COVERAGE));
    const result = await runCoverage(await contextOf(root));

    expect(result.notes).toStrictEqual([
      "四项读数：行 1/1、语句 1/1、函数 1/1、分支 1/1",
      "四项覆盖率均完整：100%",
    ]);
  });

  it("summary 里的文件全在仓外时判 no-evidence，不再只点名后继续读数", async () => {
    const root = await newRepo({ [LIB_A]: SOURCE_A });
    const summary = JSON.stringify({
      total: {
        lines: { total: 1, covered: 1 },
        statements: { total: 1, covered: 1 },
        functions: { total: 1, covered: 1 },
        branches: { total: 1, covered: 1 },
      },
      "/outside/missing.ts": {
        lines: { total: 1, covered: 0 },
        statements: { total: 1, covered: 0 },
        functions: { total: 1, covered: 0 },
        branches: { total: 1, covered: 0 },
      },
    });
    await writeRepoFile(root, COVERAGE, summary);
    await writeCoverageMarker(root, summary);
    const result = await runCoverage(await contextOf(root));

    expect(result.status).toBe(NO_EVIDENCE);
    expect(result.issues).toStrictEqual([]);
    expect(result.notes.join("\n")).toMatch(/仓外路径/u);
  });
});

describe("dep-cycles / orphans / relative-escapes", () => {
  it("解析不到的相对 import 判无证据，而不是静默丢边", async () => {
    const root = await newRepo({ [LIB_A]: 'import "./missing.ts";\n' });
    const result = await runDepCycles(await contextOf(root));

    expect(result.status).toBe("no-evidence");
    expect(result.issues.map((issue) => issue.id)).toStrictEqual([
      "no-evidence:unresolved:lib/a.ts:1:.%2Fmissing.ts",
    ]);
    expect(result.facts?.["unresolved"]).toBe(1);
  });

  it("指向已完成分量的横叉不误判成环", async () => {
    const root = await newRepo({
      [LIB_A]: 'import "./b.ts";\nimport "./c.ts";\n',
      "lib/b.ts": 'import "./d.ts";\n',
      "lib/c.ts": 'import "./d.ts";\n',
      "lib/d.ts": "export const d = 1;\n",
    });
    const result = await runDepCycles(await contextOf(root));

    expect(result.issues).toStrictEqual([]);
  });

  it("孤儿门也忽略解析不到的相对 import", async () => {
    const root = await newRepo({ [LIB_A]: 'import "./missing.ts";\n' });
    const result = await runOrphans(
      await contextOf(root, { entries: [LIB_A], orphanRoots: ["lib"] }),
    );

    expect(result.issues).toStrictEqual([]);
  });

  it("没有根 package.json 时向上找不到就落回仓根", async () => {
    const root = await newRepo({ "lib/deep/a.ts": 'export * from "../../../outside";\n' });
    const result = await runRelativeEscapes(await contextOf(root));

    expect(result.issues.length).toBeGreaterThan(0);
  });
});

describe("docs 边界", () => {
  it("引用式链接与锚点失配各有命中", async () => {
    const root = await newRepo({
      "README.md": "[a][ref]\n\n[ref]: ./guide.md\n\n[b](./guide.md#missing)\n",
      "guide.md": "# 标题\n",
    });
    const result = await runDocs(await contextOf(root, { docsInclude: ["README.md", "guide.md"] }));

    expect(result.issues.some((issue) => issue.id.startsWith("anchor:"))).toBe(true);
  });
});

describe("exec / io-catch 边界", () => {
  it("handler 没有区间时仍能定位到 catch 行", async () => {
    const root = await newRepo({ [LIB_A]: "" });
    const result = await runIoCatch(await contextOf(root, { parseAst: ioAst }));

    expect(result.issues.some((issue) => issue.id.startsWith("io-catch:"))).toBe(true);
  });
});

describe("lockfile 边界", () => {
  it("依赖段不是对象、锁文件缺名字都记问题", async () => {
    const root = await newRepo({
      [PKG]: JSON.stringify({
        dependencies: "bad",
        devDependencies: { missing: "1" },
        optionalDependencies: { present: "1" },
      }),
      "pnpm-lock.yaml": "lockfileVersion: 9\npresent: 1\n",
    });
    const result = await runLockfile(
      await contextOf(root, {
        run: async () => ({ code: null, stdout: "", stderr: "", error: "ENOENT" }),
      }),
    );

    expect(result.issues.some((issue) => issue.id === "missing:devDependencies.missing")).toBe(
      true,
    );
  });
});

describe("secrets 边界", () => {
  it("样例里的占位符与行首跨行引号", async () => {
    const key = ["API", "KEY"].join("_");
    const root = await newRepo({
      ".env.example": `${key}=<your-key>\nOTHER=abc # note\n`,
      [LIB_A]: "const t = `\nconst x = 1;\n",
    });
    const result = await runSecrets(await contextOf(root));

    expect(result.issues).toStrictEqual([]);
  });
});

describe("silent-catch 边界", () => {
  it("空 catch 实参、非空块与解析成空 AST", async () => {
    const root = await newRepo({
      [LIB_A]: "p.catch();\np.catch((e) => { console.log(e); });\n",
    });
    const result = await runSilentCatch(await contextOf(root));

    expect(result.issues.some((issue) => issue.id.startsWith("promise-catch-missing:"))).toBe(true);

    const empty = await runSilentCatch(await contextOf(root, { parseAst: () => ({}) }));

    expect(empty.facts?.["skipped"]).toBeGreaterThan(0);
  });

  it("实参不是记录节点时直接放过", async () => {
    const root = await newRepo({ [LIB_A]: "" });
    const fake: AstNode = {
      type: "Program",
      body: [
        {
          type: "ExpressionStatement",
          expression: {
            type: "CallExpression",
            callee: {
              type: "MemberExpression",
              object: { type: "Identifier", name: "p" },
              property: { type: "Identifier", name: "catch" },
            },
            arguments: [42],
          },
        },
      ],
    };
    const result = await runSilentCatch(await contextOf(root, { parseAst: () => fake }));

    expect(result.issues).toStrictEqual([]);
  });

  it("catch 子句没有起止偏移时按 0 与文件末处理", async () => {
    const root = await newRepo({ [LIB_A]: "" });
    const fake: AstNode = {
      type: "Program",
      body: [
        {
          type: "TryStatement",
          block: { type: "BlockStatement", body: [] },
          handler: { type: "CatchClause", body: { type: "BlockStatement", body: [] } },
        },
      ],
    };
    const result = await runSilentCatch(await contextOf(root, { parseAst: () => fake }));

    expect(result.issues.length).toBeGreaterThan(0);
  });
});

describe("silent-skip 边界", () => {
  it("坏属性节点与非字符串键名都按不生效处理", () => {
    const ast: AstNode = {
      type: "Program",
      body: [
        {
          type: "ExpressionStatement",
          expression: {
            type: "CallExpression",
            arguments: [
              {
                type: "ObjectExpression",
                properties: [
                  42,
                  {},
                  { type: "Property", key: null, value: null },
                  {
                    type: "Property",
                    key: { type: "Literal", value: 42 },
                    value: { type: "Literal", value: true },
                  },
                  {
                    type: "Property",
                    key: { type: "Identifier", name: "skip" },
                    value: { type: "Literal", value: false },
                  },
                ],
              },
            ],
          },
        },
      ],
    };
    const scan = scanSilentSkip("it();", LIB_A, () => ast);

    expect(scan.hits).toStrictEqual([]);
  });

  it("skip 对象没有 start 时保留命中，行号为 undefined", () => {
    const skipProperty = {
      type: "Property",
      key: { type: "Identifier", name: "skip" },
      value: { type: "Literal", value: true },
    };
    const call = (start?: number): AstNode => ({
      type: "CallExpression",
      arguments: [
        {
          type: "ObjectExpression",
          ...(start === undefined ? {} : { start }),
          properties: [skipProperty],
        },
      ],
    });
    const ast: AstNode = {
      type: "Program",
      body: [
        { type: "ExpressionStatement", expression: call() },
        { type: "ExpressionStatement", expression: call(9) },
      ],
    };
    const scan = scanSilentSkip("it('a');\nit('b');", LIB_A, () => ast);

    expect(scan.hits).toStrictEqual([
      { name: "option.skip", line: undefined },
      { name: "option.skip", line: 2 },
    ]);
  });
});

describe("test-registration 边界", () => {
  it("scripts 不是记录时直接空表", async () => {
    const root = await newRepo({ [PKG]: JSON.stringify({ scripts: [] }) });
    const result = await runTestRegistration(await contextOf(root));

    expect(result.status).not.toBe("fail");
  });

  it("scripts 里的非字符串值被跳过", async () => {
    const root = await newRepo({ [PKG]: JSON.stringify({ scripts: { test: 42 } }) });
    const result = await runTestRegistration(await contextOf(root));

    expect(result.status).not.toBe("fail");
  });

  it("配置层排除为空时不写照会", async () => {
    const root = await newRepo({
      [PKG]: JSON.stringify({ scripts: { test: VITEST_RUN_CONFIG } }),
      [VITEST_CONFIG]: VITEST_EMPTY,
    });
    const ctx = await contextOf(root, {
      files: [PKG, VITEST_CONFIG],
      run: async (_file, args) =>
        args.includes(CONFIG_FLAG)
          ? { ...ok, stdout: JSON.stringify({ exclude: [] }) }
          : { ...ok, stdout: "" },
    });
    const result = await runTestRegistration(ctx);

    expect(result.notes.join(" ")).not.toContain("配置层排除");
  });

  it("包装器正文出现 vitest 也算登记，并读配置的排除项", async () => {
    const root = await newRepo({
      [PKG]: JSON.stringify({ scripts: { test: "node scripts/run.mjs run" } }),
      "scripts/run.mjs": 'const x = "vitest";\n',
      [VITEST_CONFIG]: VITEST_EMPTY,
    });
    const ctx = await contextOf(root, {
      files: [PKG, "scripts/run.mjs", VITEST_CONFIG, TEST_A],
      run: async (_file, args) => {
        if (args.includes(CONFIG_FLAG)) {
          return {
            ...ok,
            stdout: JSON.stringify({ exclude: ["test/skip/**", 42] }),
          };
        }
        return { ...ok, stdout: LIST_OUTPUT };
      },
    });
    const result = await runTestRegistration(ctx);

    expect(result.notes.join(" ")).toContain("配置层排除 1 条 glob");
  });

  it("配置层 include 命中但 vitest 只列 skip 的文件不算漏测", async () => {
    const skipped = "test/e2e/only-skipped.test.ts";
    const root = await newRepo({
      [PKG]: JSON.stringify({ scripts: { test: VITEST_RUN_CONFIG } }),
      [VITEST_CONFIG]: VITEST_EMPTY,
      [skipped]: 'describe.skipIf(true)("s", () => {\n  it("skipped", () => {});\n});\n',
    });
    const ctx = await contextOf(root, {
      files: [PKG, VITEST_CONFIG, skipped],
      run: async (_file, args) =>
        args.includes(CONFIG_FLAG)
          ? { ...ok, stdout: JSON.stringify({ include: ["test/**/*.test.ts"], exclude: [] }) }
          : { ...ok, stdout: "" },
    });
    const result = await runTestRegistration(ctx);

    expect(result.status).not.toBe("fail");
    expect(result.issues.map((issue) => issue.id)).not.toContain(`uncollected:${skipped}`);
  });

  it("配置读取失败与形状不对都判无证据，不再按未排除继续", async () => {
    const root = await newRepo({
      [PKG]: JSON.stringify({ scripts: { test: VITEST_RUN_CONFIG } }),
      [VITEST_CONFIG]: VITEST_EMPTY,
    });
    const failed = await contextOf(root, {
      files: [PKG, VITEST_CONFIG],
      run: async (_file, args) =>
        args.includes(CONFIG_FLAG)
          ? { code: 1, stdout: "", stderr: "", error: null }
          : { ...ok, stdout: LIST_OUTPUT },
    });

    const failedResult = await runTestRegistration(failed);

    expect(failedResult.status).toBe(NO_EVIDENCE);
    expect(failedResult.issues.map((issue) => issue.id)).toContain("no-evidence:config:test");
    expect(failedResult.notes.join(" ")).toContain("收集面不完整");

    const badShape = await contextOf(root, {
      files: [PKG, VITEST_CONFIG],
      run: async (_file, args) =>
        args.includes(CONFIG_FLAG)
          ? { ...ok, stdout: JSON.stringify({ exclude: "bad" }) }
          : { ...ok, stdout: LIST_OUTPUT },
    });

    const badShapeResult = await runTestRegistration(badShape);

    expect(badShapeResult.status).toBe(NO_EVIDENCE);
    expect(badShapeResult.issues.map((issue) => issue.id)).toContain("no-evidence:config:test");
    expect(badShapeResult.notes.join(" ")).toContain("收集面不完整");
  });
});

describe("type-escapes 边界", () => {
  it("解析器抛非 Error 时仍折成 no-evidence", async () => {
    const root = await newRepo({ [LIB_A]: SOURCE_A });
    const result = await runTypeEscapes(
      await contextOf(root, {
        parseAst: () => {
          const failure = new Error("bad");
          Object.setPrototypeOf(failure, null);
          throw failure;
        },
      }),
    );

    expect(result.status).toBe(NO_EVIDENCE);
  });

  it("字符串里的反斜杠不让注释扫描提前收尾", async () => {
    const root = await newRepo({ [LIB_A]: 'const s = "a\\\\b";\n' });
    const result = await runTypeEscapes(await contextOf(root));

    expect(result.status).not.toBe(NO_EVIDENCE);
  });

  it("手工 AST 覆盖缺 start 的 as unknown as", async () => {
    const root = await newRepo({ [LIB_A]: "" });
    const ast: AstNode = {
      type: "Program",
      body: [
        {
          type: "ExpressionStatement",
          expression: {
            type: "TSAsExpression",
            typeAnnotation: { type: "StringKeyword" },
            expression: {
              type: "TSAsExpression",
              typeAnnotation: { type: "TSUnknownKeyword" },
            },
          },
        },
        {
          type: "ExpressionStatement",
          expression: { type: "TSAsExpression", expression: {}, typeAnnotation: {} },
        },
        {
          type: "ExpressionStatement",
          expression: { type: "TSAsExpression", typeAnnotation: { type: "TSAnyKeyword" } },
        },
      ],
    };
    const result = await runTypeEscapes(await contextOf(root, { parseAst: () => ast }));

    expect(result.counts?.["any"]).toBe(1);
    expect(result.counts?.["as-unknown-as"]).toBe(1);
  });
});

describe("cli 边界", () => {
  it("init / update 在没有 unchecked 摘要时也能写基线", async () => {
    const root = await newRepo({ [PKG]: "{}" });
    const base = {
      repoRoot: root,
      parseAst,
      notApplicable: ALL_GATES.filter((id) => id !== "docs"),
      docsInclude: [],
    };
    const init = await gatesCli({ ...base, entries: [] }, ["run", "--init"]);

    expect(init).toBe(0);

    const update = await gatesCli({ ...base, entries: [] }, ["run", "--update"]);

    expect(update).toBe(0);
  });

  it("孤儿 issue 没有行号时只印文件名；unchecked 摘要非空时也写进基线", async () => {
    const root = await newRepo({ [LIB_A]: SOURCE_A, ".gitignore": "node_modules/\n" });
    const unchecked = [
      { pattern: ".gitignore", checkedBy: "摘要锁", reason: "没有语法检查器" },
    ] as const;
    const init = await gatesCli(
      {
        repoRoot: root,
        parseAst,
        entries: [],
        orphanRoots: ["lib"],
        unchecked,
        notApplicable: ALL_GATES.filter((id) => id !== "orphans"),
      },
      ["run", "--init"],
    );

    expect(init).toBe(0);

    const update = await gatesCli(
      {
        repoRoot: root,
        parseAst,
        entries: [],
        orphanRoots: ["lib"],
        unchecked,
        notApplicable: ALL_GATES.filter((id) => id !== "orphans"),
      },
      ["run", "--update"],
    );

    expect(update).toBe(0);
  });

  it("record 遇到非 Error 的 fetch 拒绝时返回 1", async () => {
    const root = await newRepo();
    const original = globalThis.fetch;
    globalThis.fetch = () => {
      const failure = new Error("bad");
      Object.setPrototypeOf(failure, { toString: () => "bad" });
      return Promise.reject(failure);
    };
    onTestFinished(() => {
      globalThis.fetch = original;
    });
    const code = await gatesCli({ repoRoot: root, parseAst, assemblyFiles: [] }, [
      "record",
      "--command",
      "dsh",
      "--ok",
      "--url",
      "http://127.0.0.1:1/api",
      "--nonce",
      "n",
      "--pid",
      String(process.pid),
      "--port",
      "1",
    ]);

    expect(code).toBe(1);
  });
});
