// test/build-types-facet.test.ts —— 声明产物编排（lib/build-types.ts）的行为测试。
//
// 说明符改写是纯函数，负形状（字符串字面量类型、.d.ts 自身后缀、跨行、mts/cts 对侧）逐条
// 固定；buildDeclarations 用真 tsc 跑一遍最小测试数据（成功换目录、失败保住上一轮产物），
// 子进程诊断透传（runTool）用真 node 进程造正负两路。
import { describe, it, vi } from "vitest";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdtemp, mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import {
  buildDeclarations,
  canonicalizeDeclarationSpecifiers,
  listDeclarations,
  runTool,
  textOf,
} from "../lib/build-types.ts";
import { throwRaw } from "./raw-throw.ts";

/** 每轮换入时 tsc 写出的 tsconfig 名，以及换入成功后要清掉的备份目录前缀。
 *  两处各写一遍会让「改一边、漏一边」变成读不出来的静默失准，所以收成常量。 */
const TYPES_TSCONFIG = "tsconfig.types.json";
const BACKUP_PREFIX = "types.backup-";

// execFileSync 的受控故障计划：默认直通，用例按需让它抛非 Error 形态。
const execPlan = vi.hoisted(() => ({ rawThrow: false }));

vi.mock("node:child_process", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:child_process")>();
  return {
    ...actual,
    execFileSync: ((...args: Parameters<typeof actual.execFileSync>) => {
      if (execPlan.rawThrow) {
        // 刻意抛非 Error 形态：runTool 的形态守卫需要走到这一分支的用例。
        throwRaw("raw exec failure");
      }
      return actual.execFileSync(...args);
    }) as typeof actual.execFileSync,
  };
});

// rm 的受控故障计划：路径里含 `mark` 时把命中的那一次（`failOnHit`）换成抛错，其余直通。
// 两条清理路径（备份目录、失败时的 scratch）都只在 rm 自己失败时才可观测，没有别的注入点。
const rmPlan = vi.hoisted(() => ({ mark: null as string | null, hits: 0, failOnHit: 0 }));

function resetRmPlan(mark: string | null, failOnHit = 0): void {
  rmPlan.mark = mark;
  rmPlan.hits = 0;
  rmPlan.failOnHit = failOnHit;
}

vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs/promises")>();
  return {
    ...actual,
    rm: (async (target: string, options?: unknown): Promise<void> => {
      if (rmPlan.mark !== null && target.includes(rmPlan.mark)) {
        rmPlan.hits += 1;
        if (rmPlan.hits === rmPlan.failOnHit) {
          throw new Error(`synthetic rm failure: ${target}`);
        }
      }
      await actual.rm(target, options as Parameters<typeof actual.rm>[1]);
    }) as typeof actual.rm,
  };
});

/** 本包依赖图里的 tsc 入口（与各消费方 build-types.mjs 的定位法相同）。 */
function tscEntryOf(): string {
  const require = createRequire(import.meta.url);
  const manifestPath = require.resolve("typescript/package.json");
  return path.join(path.dirname(manifestPath), "bin", "tsc");
}

describe("canonicalizeDeclarationSpecifiers", () => {
  it("from / import() / declare module 三种句法位置都改写", () => {
    const text = [
      'import { a } from "./lib/a.ts";',
      'export type B = import("./lib/b.ts").B;',
      'declare module "./lib/m.ts" {};',
    ].join("\n");
    const out = canonicalizeDeclarationSpecifiers(text);
    assert.ok(out.includes('from "./lib/a.js"'));
    assert.ok(out.includes('import("./lib/b.js")'));
    assert.ok(out.includes('declare module "./lib/m.js"'));
  });

  it("mts / cts 改成对侧产物后缀", () => {
    const out = canonicalizeDeclarationSpecifiers(
      'import { a } from "./a.mts";\nimport { b } from "./b.cts";\nimport { c } from "./c.ts";',
    );
    assert.ok(out.includes('from "./a.mjs"'));
    assert.ok(out.includes('from "./b.cjs"'));
    assert.ok(out.includes('from "./c.js"'));
  });

  it("字符串字面量类型与 .d.ts 后缀不动", () => {
    const text = 'export type P = "./lib/foo.ts";\nimport { x } from "./types/x.d.ts";';
    const out = canonicalizeDeclarationSpecifiers(text);
    assert.ok(out.includes('export type P = "./lib/foo.ts";'));
    assert.ok(out.includes('from "./types/x.d.ts"'));
  });

  it("注释与字面量里的 from / import() / declare module 不改写", () => {
    const text = [
      '/** 示例：import { x } from "./lib/foo.ts" */',
      "export type P = 'from \"./lib/foo.ts\"';",
      "export type Q = 'import(\"./lib/bar.ts\")';",
      "export type R = 'declare module \"./lib/baz.ts\"';",
      'import { x } from "./lib/real.ts";',
    ].join("\n");
    const out = canonicalizeDeclarationSpecifiers(text);
    assert.ok(out.includes('import { x } from "./lib/foo.ts"'));
    assert.ok(out.includes("export type P = 'from \"./lib/foo.ts\"'"));
    assert.ok(out.includes("export type Q = 'import(\"./lib/bar.ts\")'"));
    assert.ok(out.includes("export type R = 'declare module \"./lib/baz.ts\"'"));
    assert.ok(out.includes('from "./lib/real.js"'));
  });

  it("裸说明符不动；非贪婪不吃掉 .d 段", () => {
    const text = 'import { f } from "node:fs";\nimport { g } from "./x.d.ts";';
    const out = canonicalizeDeclarationSpecifiers(text);
    assert.equal(out, text);
  });

  it("单引号同样认", () => {
    const out = canonicalizeDeclarationSpecifiers("import { a } from './lib/a.ts';");
    assert.ok(out.includes("from './lib/a.js';"));
  });
});

describe("textOf", () => {
  it("三种形态：字符串原样、Buffer 解码、其余空串", () => {
    assert.equal(textOf("diag"), "diag");
    assert.equal(textOf(Buffer.from("buf-diag", "utf8")), "buf-diag");
    assert.equal(textOf(42), "");
  });
});

describe("runTool", () => {
  it("成功：静默返回", () => {
    assert.doesNotThrow(() => {
      runTool(process.execPath, ["-e", ""], tmpdir());
    });
  });

  it("失败：stdout 诊断进错误信息", () => {
    assert.throws(() => {
      runTool(process.execPath, ["-e", "console.log('boom-diag'); process.exit(1)"], tmpdir());
    }, /boom-diag/u);
  });

  it("失败：stderr 诊断进错误信息", () => {
    assert.throws(() => {
      runTool(process.execPath, ["-e", "console.error('boom-stderr'); process.exit(2)"], tmpdir());
    }, /boom-stderr/u);
  });

  it("失败：子进程抛非 Error 形态时退回字符串化错误", () => {
    execPlan.rawThrow = true;
    try {
      assert.throws(() => {
        runTool(process.execPath, ["-e", ""], tmpdir());
      }, /raw exec failure/u);
    } finally {
      execPlan.rawThrow = false;
    }
  });

  it("失败：两路都空时退回包装层错误串", () => {
    assert.throws(() => {
      runTool(process.execPath, ["-e", "process.exit(3)"], tmpdir());
    }, /Command failed/u);
  });
});

describe("listDeclarations", () => {
  it("递归收 .d.ts 与 .d.mts / .d.cts，其余文件与目录不进清单", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "list-decl-"));
    try {
      await writeFile(path.join(dir, "host.d.ts"), "", "utf8");
      // .mts/.cts 源的声明产物：漏收时它们既不进改写清单、也不进调用方的核对面，
      // 而 OUTPUT_EXTENSIONS 明确支持这两个后缀对侧映射（支持一半等于留一条永远绿的错路）。
      await writeFile(path.join(dir, "esm.d.mts"), "", "utf8");
      await writeFile(path.join(dir, "cjs.d.cts"), "", "utf8");
      await writeFile(path.join(dir, "noise.js"), "", "utf8");
      await mkdir(path.join(dir, "lib"));
      await writeFile(path.join(dir, "lib", "a.d.ts"), "", "utf8");
      const files = await listDeclarations(dir, "");
      assert.deepEqual(files.toSorted(), ["cjs.d.cts", "esm.d.mts", "host.d.ts", "lib/a.d.ts"]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

/** 缺省 scratch 现在带 pid + uuid，路径不可预知：断言 `.tmp/` 下没有任何残留条目。
 *
 *  原先四处断言的是一条固定的 `.tmp/types`——改名之后那条断言**恒真**（目录名已经变了），
 *  等于把「scratch 泄漏」这条唯一的观测点关掉。这里改判目录内容。
 *  @param root - 被测包根
 */
async function assertNoScratchLeft(root: string): Promise<void> {
  const metaDir = path.join(root, ".tmp");
  const left = existsSync(metaDir) ? await readdir(metaDir) : [];
  assert.deepEqual(left, [], `.tmp/ 里留下了 scratch 残骸：${left.join(", ")}`);
}

/** 最小测试数据应产出的声明清单（多处共用，避免字面量重复）。 */
const EXPECTED_DECLS = ["host.d.ts", "lib/a.d.ts"] as const;
/** 上一轮产物里的哨兵文件与正文（失败路径多条用例共用）。 */
const SENTINEL_DECL = "sentinel.d.ts";
const SENTINEL_TEXT = "export {};\n";
/** 换入必失败的 rename 注入（没有旧产物可恢复的用例）。 */
const renameToNothing = async (): Promise<void> => {
  throw new Error("synthetic no-target failure");
};

/** 造一个最小声明测试数据：host.ts 从 ./lib/a.ts 值导入。 */
async function typesFixture(): Promise<string> {
  const root = await mkdtemp(path.join(tmpdir(), "build-types-"));
  await mkdir(path.join(root, "lib"));
  await writeFile(path.join(root, "lib", "a.ts"), "export const a = 1;\n", "utf8");
  await writeFile(
    path.join(root, "host.ts"),
    'export { a } from "./lib/a.ts";\nexport const b = 1;\n',
    "utf8",
  );
  await writeFile(
    path.join(root, TYPES_TSCONFIG),
    JSON.stringify({
      compilerOptions: {
        declaration: true,
        emitDeclarationOnly: true,
        allowImportingTsExtensions: true,
        module: "nodenext",
        moduleResolution: "nodenext",
        target: "es2022",
        skipLibCheck: true,
      },
      include: ["host.ts", "lib/**/*.ts"],
    }),
    "utf8",
  );
  return root;
}

describe("buildDeclarations", () => {
  it("成功：清单、改写与目录替换", async () => {
    const root = await typesFixture();
    try {
      const files = await buildDeclarations({ root, tscEntry: tscEntryOf() });
      assert.deepEqual(files.toSorted(), [...EXPECTED_DECLS]);
      const hostDecl = await readFile(path.join(root, "types", "host.d.ts"), "utf8");
      assert.ok(hostDecl.includes('from "./lib/a.js"'), `说明符未改写：\n${hostDecl}`);
      assert.ok(!hostDecl.includes('from "./lib/a.ts"'));
      await assertNoScratchLeft(root);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("失败：scratch 目录被清掉，上一轮 types/ 原样保留", async () => {
    const root = await typesFixture();
    // 造一个必然的类型错误：导入不存在的成员。
    await writeFile(
      path.join(root, "host.ts"),
      'import { a } from "./lib/missing.ts";\nexport const b = a;\n',
      "utf8",
    );
    await mkdir(path.join(root, "types"));
    await writeFile(path.join(root, "types", SENTINEL_DECL), SENTINEL_TEXT, "utf8");
    try {
      await assert.rejects(buildDeclarations({ root, tscEntry: tscEntryOf() }), /TS2307|missing/u);
      await assertNoScratchLeft(root);
      const kept = await readdir(path.join(root, "types"));
      assert.deepEqual(kept, [SENTINEL_DECL]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("成功：已有 types/ 时旧目录进备份，换入后备份被删除", async () => {
    const root = await typesFixture();
    await mkdir(path.join(root, "types"));
    await writeFile(path.join(root, "types", SENTINEL_DECL), SENTINEL_TEXT, "utf8");
    try {
      const files = await buildDeclarations({ root, tscEntry: tscEntryOf() });
      assert.deepEqual(files.toSorted(), [...EXPECTED_DECLS]);
      assert.equal(existsSync(path.join(root, "types", SENTINEL_DECL)), false);
      const entries = await readdir(root);
      assert.equal(
        entries.some((name) => name.startsWith(BACKUP_PREFIX)),
        false,
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("换入失败且没有旧产物：直接抛原错误，scratch 清掉", async () => {
    const root = await typesFixture();
    try {
      await assert.rejects(
        buildDeclarations({ root, tscEntry: tscEntryOf(), rename: renameToNothing }),
        /synthetic no-target failure/u,
      );
      assert.equal(existsSync(path.join(root, "types")), false);
      await assertNoScratchLeft(root);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("换入失败：旧 types/ 被恢复，scratch 清掉", async () => {
    const root = await typesFixture();
    await mkdir(path.join(root, "types"));
    await writeFile(path.join(root, "types", SENTINEL_DECL), SENTINEL_TEXT, "utf8");
    let calls = 0;
    const renameOnceFails = async (from: string, to: string): Promise<void> => {
      calls += 1;
      if (calls === 2) {
        throw new Error("synthetic rename failure");
      }
      await rename(from, to);
    };
    try {
      await assert.rejects(
        buildDeclarations({ root, tscEntry: tscEntryOf(), rename: renameOnceFails }),
        /synthetic rename failure/u,
      );
      assert.equal(calls, 3, "旧目录挪备份、新目录换入失败、备份恢复各一次");
      const kept = await readdir(path.join(root, "types"));
      assert.deepEqual(kept, [SENTINEL_DECL]);
      await assertNoScratchLeft(root);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("换入失败且恢复也失败：错误点名备份目录，备份仍在磁盘上", async () => {
    const root = await typesFixture();
    await mkdir(path.join(root, "types"));
    await writeFile(path.join(root, "types", SENTINEL_DECL), SENTINEL_TEXT, "utf8");
    let calls = 0;
    const renameAlwaysFails = async (from: string, to: string): Promise<void> => {
      calls += 1;
      if (calls >= 2) {
        throw new Error("synthetic rename failure");
      }
      await rename(from, to);
    };
    try {
      await assert.rejects(
        buildDeclarations({ root, tscEntry: tscEntryOf(), rename: renameAlwaysFails }),
        /备份目录未能恢复/u,
      );
      assert.equal(
        existsSync(path.join(root, "types")),
        false,
        "换入与恢复都失败后旧目录仅在备份里",
      );
      const entries = await readdir(root);
      const backups = entries.filter((name) => name.startsWith(BACKUP_PREFIX));
      assert.equal(backups.length, 1);
      assert.equal(existsSync(path.join(root, backups[0] ?? "")), true);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("tsc 退 0 却一份声明都没产出：点名拒绝，不换入空目录", async () => {
    // 只 include 一个 .d.ts 时 tsc 退 0、`--outDir` 连目录都不建（本机 TS 7.0.2 实测）。
    // 照常换入就会把上一轮完好的 types/ 换成空目录，而消费方随后一个声明都解析不到；
    // 更糟的是这一步会「成功」，构建报告里看不出任何异常。
    const root = await typesFixture();
    await mkdir(path.join(root, "types"));
    await writeFile(path.join(root, "types", SENTINEL_DECL), SENTINEL_TEXT, "utf8");
    await writeFile(path.join(root, "kinds.d.ts"), 'export type Kind = "a" | "b";\n', "utf8");
    await writeFile(
      path.join(root, TYPES_TSCONFIG),
      JSON.stringify({
        compilerOptions: {
          declaration: true,
          emitDeclarationOnly: true,
          module: "nodenext",
          moduleResolution: "nodenext",
          target: "es2022",
          skipLibCheck: true,
        },
        include: ["kinds.d.ts"],
      }),
      "utf8",
    );
    try {
      await assert.rejects(
        buildDeclarations({ root, tscEntry: tscEntryOf() }),
        /没有产出任何声明产物/u,
      );
      await assertNoScratchLeft(root);
      const kept = await readdir(path.join(root, "types"));
      assert.deepEqual(kept, [SENTINEL_DECL], "上一轮的 types/ 必须原样留着");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  // 两条清理动作失败都不可观测（一个已成功的换入被报成失败、一个真错因被清理异常盖掉），
  // 只能靠注入 rm 故障证明它们**不影响结论**。
  it("备份目录清理失败：换入已经成功，构建仍报成功", async () => {
    const root = await typesFixture();
    await mkdir(path.join(root, "types"));
    await writeFile(path.join(root, "types", SENTINEL_DECL), SENTINEL_TEXT, "utf8");
    resetRmPlan(BACKUP_PREFIX, 1);
    try {
      const files = await buildDeclarations({ root, tscEntry: tscEntryOf() });
      assert.deepEqual(files.toSorted(), [...EXPECTED_DECLS]);
      assert.equal(existsSync(path.join(root, "types", SENTINEL_DECL)), false, "新产物已换入");
      const entries = await readdir(root);
      const leftovers = entries.filter((name) => name.startsWith(BACKUP_PREFIX));
      assert.equal(leftovers.length, 1, "清理失败就留着，不进 git 也不覆盖任何东西");
    } finally {
      resetRmPlan(null);
      await rm(root, { recursive: true, force: true });
    }
  });

  it("失败时的 scratch 清理也失败：上抛的仍是原始错因", async () => {
    const root = await typesFixture();
    // 第 1 次命中是开头那次「清掉上一轮残留」（必须成功，它在 try 之外）；第 2 次是 catch 里的清理。
    resetRmPlan(".tmp", 2);
    try {
      await assert.rejects(
        buildDeclarations({ root, tscEntry: tscEntryOf(), rename: renameToNothing }),
        /synthetic no-target failure/u,
      );
      const left = await readdir(path.join(root, ".tmp"));
      assert.equal(left.length, 1, "清理失败的 scratch 留在磁盘上，是可见的残骸而不是静默消失");
    } finally {
      resetRmPlan(null);
      await rm(root, { recursive: true, force: true });
    }
  });

  it("自定义 outDir / scratch / tsconfig 生效", async () => {
    const root = await typesFixture();
    const altOut = path.join(root, "decls");
    const altScratch = path.join(root, "draft");
    try {
      const files = await buildDeclarations({
        root,
        tscEntry: tscEntryOf(),
        tsconfig: TYPES_TSCONFIG,
        outDir: altOut,
        scratch: altScratch,
      });
      assert.deepEqual(files.toSorted(), [...EXPECTED_DECLS]);
      assert.equal(existsSync(altOut), true);
      assert.equal(existsSync(altScratch), false);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
