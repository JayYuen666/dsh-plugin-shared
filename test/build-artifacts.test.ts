// test/build-artifacts.test.ts —— 构建机械代码（lib/build-artifacts.ts）的行为测试。
//
// 这些代码此前散在各包 build-utils.mjs 的近似副本里，各仓只测自己那一半；收进 shared 之后
// 判断在这里一份测全：输出检查的负形状、原子写入的失败与重试路径、直跑判断的两种失败
// 分工，以及 bundle 释放不让清理日志盖掉错因。
import { describe, it, vi } from "vitest";
import assert from "node:assert/strict";
import { throwRaw } from "./raw-throw.ts";
import { mkdtemp, readdir, rename, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  asRecord,
  closeQuietly,
  invokedDirectly,
  isCompressingMinify,
  isRecord,
  maskNonCode,
  minifyOptionOf,
  packageNameOf,
  readManifest,
  singleEntryChunk,
  writeArtifact,
} from "../lib/build-artifacts.ts";
import type { OutputItem } from "../lib/build-artifacts.ts";

// rename / writeFile / rm 的受控故障计划：默认全部直通真实实现，用例按需塞故障。
// vi.hoisted 让它在 vi.mock 工厂提升执行时就已经存在。
const writePlan = vi.hoisted(() => ({
  renameFailures: [] as { code: string }[],
  renameRawThrow: false,
  writeFileFails: false,
  rmFails: false,
}));

vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs/promises")>();
  return {
    ...actual,
    rename: vi.fn<typeof actual.rename>(async (...args: Parameters<typeof actual.rename>) => {
      const failure = writePlan.renameFailures.shift();
      if (failure !== undefined) {
        const error = new Error(`synthetic ${failure.code}`);
        Object.assign(error, failure);
        throw error;
      }
      if (writePlan.renameRawThrow) {
        // 非 Error 形态的失败：重试判据只认「带 code 的对象」，这一类必须原样上抛。
        throwRaw("raw rename failure");
      }
      return actual.rename(...args);
    }),
    writeFile: vi.fn<typeof actual.writeFile>(
      async (...args: Parameters<typeof actual.writeFile>) => {
        if (writePlan.writeFileFails) {
          throw new Error("synthetic write failure");
        }
        return actual.writeFile(...args);
      },
    ),
    rm: vi.fn<typeof actual.rm>(async (...args: Parameters<typeof actual.rm>) => {
      if (writePlan.rmFails) {
        throw new Error("synthetic rm failure");
      }
      return actual.rm(...args);
    }),
  };
});

/**
 * 备份并替换 argv[1]；用例体跑完恢复。
 * @param value - 新的 argv[1]（undefined 表示截掉）
 * @param body - 用例体
 */
async function withArgv1(
  value: string | undefined,
  body: () => void | Promise<void>,
): Promise<void> {
  const original = [...process.argv];
  if (value === undefined) {
    process.argv.length = 1;
  } else {
    process.argv[1] = value;
  }
  try {
    await body();
  } finally {
    process.argv.splice(0, process.argv.length, ...original);
  }
}

/** 造一个最小 chunk；判断只看 type/fileName/isEntry/code。 */
function chunk(extra: Partial<OutputItem> = {}): OutputItem {
  return { type: "chunk", fileName: "a.js", isEntry: true, code: "export {};", ...extra };
}

/** 每条用例后的计划复位（rm/writeFile 直通、故障清空）。 */
function resetPlan(): void {
  writePlan.renameFailures.length = 0;
  writePlan.renameRawThrow = false;
  writePlan.writeFileFails = false;
  writePlan.rmFails = false;
}

/**
 * 在用例体执行期间把 `process.platform` 换成指定值：rename 的退避判据按平台分档
 * （Windows 才重试占用码），而用例要能分别验两档。
 * @param platform - 目标平台
 * @param body - 用例体
 */
async function withPlatform(platform: NodeJS.Platform, body: () => Promise<void>): Promise<void> {
  const original = Object.getOwnPropertyDescriptor(process, "platform");
  Object.defineProperty(process, "platform", { value: platform, configurable: true });
  try {
    await body();
  } finally {
    if (original !== undefined) {
      Object.defineProperty(process, "platform", original);
    }
  }
}

/** 造一个临时目录当包根。 */
async function freshDir(): Promise<string> {
  return mkdtemp(path.join(tmpdir(), "build-artifacts-"));
}

describe("packageNameOf", () => {
  it("四种形态：只有包名、只有包名带子路径、带 scope 的名字、带 scope 的名字带子路径", () => {
    assert.equal(packageNameOf("pkg"), "pkg");
    assert.equal(packageNameOf("pkg/sub"), "pkg");
    assert.equal(packageNameOf("@scope"), "@scope");
    assert.equal(packageNameOf("@scope/pkg/sub"), "@scope/pkg");
  });
});

describe("maskNonCode", () => {
  it("行注释与块注释按正文长度遮蔽，换行原样保留", () => {
    assert.equal(maskNonCode("a // @x"), "a      ");
    assert.equal(maskNonCode("a // @x\nb"), "a      \nb");
    assert.equal(maskNonCode("a /* @x */ b"), "a          b");
    assert.equal(maskNonCode("a /* @x\n@y */ b"), "a      \n      b");
    assert.equal(maskNonCode("a /* @x"), "a      ");
  });

  it("三种字符串只保留引号，转义与换行不泄漏内容", () => {
    assert.equal(maskNonCode('"@x"'), '"  "');
    assert.equal(maskNonCode("'@x'"), "'  '");
    assert.equal(maskNonCode("`@x`"), "`  `");
    // 转义引号不结束字符串；反斜杠后的换行属于行延续，换行位置必须保留。
    assert.equal(maskNonCode(String.raw`"a\"@x"`), '"     "');
    assert.equal(maskNonCode('"a\\\n@x"'), '"  \n  "');
    assert.equal(maskNonCode('"a\nb"'), '" \n "');
  });

  it("未闭合字符串吃到文件尾", () => {
    assert.equal(maskNonCode('"@x'), '"  ');
    assert.equal(maskNonCode("'@x"), "'  ");
  });

  it("行终止符包含 CR 与 CRLF：行注释不再吃掉其后的代码", () => {
    assert.equal(maskNonCode("// note\r@dec\rclass C {}"), `${" ".repeat(7)}\r@dec\rclass C {}`);
    assert.equal(maskNonCode("a // x\r\nb"), `a${" ".repeat(5)}\r\nb`);
  });

  it("模板字面量按表达式递归：内层反引号不结束外层模板", () => {
    // `${` 在普通字符串里会被 lint 判成模板占位符，拼出来才是那段源码文本。
    const source = ["const t = `", "$", "{`@fake`}`;\n@dec\nclass C {}"].join("");
    // 内层 `@fake` 属于模板正文；它之后的 `@dec` 仍在程序正文里。
    assert.equal(maskNonCode(source).includes("@dec\nclass C {}"), true);
    assert.equal(maskNonCode(source).length, source.length);
  });

  it("模板的转义、未闭合模板与表达式里的嵌套花括号都按原长处理", () => {
    // `${` 直接写成一段字面量会触发 `no-template-curly-in-string`（它确实像写漏的模板），
    // 用数组 join 拼出来既是字面量又不触发任何规则，也不必挂禁用指令。
    const dollarBrace = ["$", "{"].join("");
    const samples = [
      "`a\\nb`",
      "`abc",
      ["`", dollarBrace, "{a: 1}}`"].join(""),
      ["`", dollarBrace, "`", dollarBrace, "a}`}`"].join(""),
      ["`", dollarBrace, "a"].join(""),
    ];
    for (const sample of samples) {
      assert.equal(maskNonCode(sample).length, sample.length, JSON.stringify(sample));
    }
  });

  it("逐字符等长：末尾孤立的反斜杠不会多出一个字符", () => {
    const samples = ['"abc\\', "// x\r\n@dec", '"a\\\n@x"', "// 注释未换行"];
    for (const sample of samples) {
      assert.equal(maskNonCode(sample).length, sample.length, JSON.stringify(sample));
    }
  });
});

describe("对象守卫", () => {
  it("isRecord：普通对象为真，数组与 null 与标量为假", () => {
    assert.equal(isRecord({}), true);
    assert.equal(isRecord([]), false);
    assert.equal(isRecord(null), false);
    assert.equal(isRecord("x"), false);
  });

  it("asRecord：非对象折成空对象", () => {
    assert.deepEqual(asRecord([1, 2]), {});
    assert.deepEqual(asRecord({ a: 1 }), { a: 1 });
  });
});

describe("readManifest", () => {
  it("读包根 package.json", async () => {
    const dir = await freshDir();
    try {
      await writeFile(path.join(dir, "package.json"), `{"name":"x"}`, "utf8");
      assert.deepEqual(await readManifest(dir), { name: "x" });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("坏 JSON 报点名文件的信息", async () => {
    const dir = await freshDir();
    try {
      await writeFile(path.join(dir, "package.json"), "{oops", "utf8");
      await assert.rejects(readManifest(dir), /package\.json/u);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("文件缺失同样报点名文件的信息", async () => {
    const dir = await freshDir();
    try {
      await assert.rejects(readManifest(dir), /package\.json/u);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("单文件产物的输出守卫", () => {
  it("拒绝零项与多项输出", () => {
    assert.throws(() => singleEntryChunk([], "entry.ts"), /0 项输出/u);
    assert.throws(
      () => singleEntryChunk([chunk(), chunk({ fileName: "b.js" })], "entry.ts"),
      /2 项输出/u,
    );
  });

  it("多项输出里的洞元素不会盖掉诊断：错误信息带项数与 <洞元素>", () => {
    // 修前这里读 item.type 会抛 TypeError，把「产出了 2 项输出」的诊断换成一条
    // Cannot read properties of undefined，排障时看不到输出清单。
    // type-escape: 负向用例故意构造不符合静态类型的运行期输入，验证门禁/运行期如实拒绝而不是被类型擦除骗过
    const hole = [chunk(), undefined] as unknown as readonly OutputItem[];
    assert.throws(() => singleEntryChunk(hole, "entry.ts"), /2 项输出.*chunk:a\.js, <洞元素>/u);
  });

  it("拒绝 asset 与非 entry 的单个 chunk", () => {
    assert.throws(
      () => singleEntryChunk([{ type: "asset", fileName: "x.css" }], "entry.ts"),
      /entry chunk/u,
    );
    assert.throws(() => singleEntryChunk([chunk({ isEntry: false })], "entry.ts"), /entry chunk/u);
  });

  it("拒绝空正文与纯空白正文", () => {
    assert.throws(() => singleEntryChunk([chunk({ code: "" })], "entry.ts"), /带正文/u);
    assert.throws(() => singleEntryChunk([chunk({ code: " \n\t " })], "entry.ts"), /带正文/u);
  });

  it("拒绝只有注释、指令序言或空语句的正文（加载成功但什么都不做）", () => {
    const blankBodies = [
      "// only comment",
      "/* only comment */",
      "/* unclosed",
      '"use strict";',
      "'use strict'\n// tail",
      ";;;",
      "`plain template`;",
      "// tail with whitespace\n   ",
      String.raw`"a\"b";`,
      // 正文以 `/*/` 开头：块注释的闭合标记必须从注释开头之后找。从 0 起找会在第 1 个
      // 字符上把 `*/` 算成闭合，留下 " note */" 这段残文，纯注释正文于是被判成有正文。
      "/*/ note */",
      "/*/ unclosed",
    ];
    for (const code of blankBodies) {
      assert.throws(() => singleEntryChunk([chunk({ code })], "entry.ts"), /没有可执行语句/u, code);
    }
  });

  it("注释与指令序言之后的真实语句照常放行", () => {
    const code = '// note\n"use strict";\nexport {};';
    assert.equal(singleEntryChunk([chunk({ code })], "entry.ts").code, code);
    // 正则里带引号不能让判据把后面的正文误当成字符串：空形态只列举文件头允许的几类。
    const withRegex = String.raw`const re = /"/; export { re };`;
    assert.equal(singleEntryChunk([chunk({ code: withRegex })], "entry.ts").code, withRegex);
  });

  it("读不懂的字符串/模板形态按有正文放行（判空只拒绝可判定的空形态）", () => {
    // 这三种形态都不是可执行的产物，但判空只负责拒绝「确定为空」的正文；
    // 读不懂时放行，避免把合法产物误判为空。
    // 第一项对判空器是一段带插值的模板字面量。
    const bodies = [`\`\${x}\`;`, '"use strict\n', '"use strict'];
    for (const code of bodies) {
      assert.equal(singleEntryChunk([chunk({ code })], "entry.ts").code, code);
    }
  });

  it("接受唯一的 entry chunk 并交回正文", () => {
    assert.equal(singleEntryChunk([chunk()], "entry.ts").code, "export {};");
  });

  it("输出项缺席（洞元素）按非 chunk 处理", () => {
    // type-escape: 负向用例故意构造不符合静态类型的运行期输入，验证门禁/运行期如实拒绝而不是被类型擦除骗过
    const hole = [undefined] as unknown as readonly OutputItem[];
    assert.throws(() => singleEntryChunk(hole, "entry.ts"), /entry chunk/u);
  });
});

/**
 * 读一份文本文件（readFile 未被 mock 替换，直通真实实现）。
 * @param file - 绝对路径
 * @returns 文件正文
 */
async function readFileOf(file: string): Promise<string> {
  const { readFile } = await import("node:fs/promises");
  return readFile(file, "utf8");
}

describe("writeArtifact", () => {
  it("成功路径：正文落目标，草稿不残留", async () => {
    resetPlan();
    const dir = await freshDir();
    try {
      const target = path.join(dir, "host.js");
      await writeArtifact(target, "payload");
      assert.equal(await readFileOf(target), "payload");
      const scratchDir = path.join(dir, ".tmp");
      assert.deepEqual(await readdir(scratchDir), []);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("目录准备失败也带产物路径：不是裸 EEXIST", async () => {
    resetPlan();
    const dir = await freshDir();
    try {
      // `.tmp` 被占成普通文件：mkdir(recursive) 会以 EEXIST 失败。修前这一步在 try 之外，
      // 抛出的错误里没有目标产物路径，读者只看得到 `.tmp` 这个目录名。
      await writeFile(path.join(dir, ".tmp"), "occupied", "utf8");
      await assert.rejects(
        writeArtifact(path.join(dir, "host.js"), "x"),
        /写产物失败：.*host\.js.*EEXIST/su,
      );
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("Windows 占用码退避后重试成功", async () => {
    resetPlan();
    writePlan.renameFailures.push({ code: "EPERM" }, { code: "EBUSY" });
    const dir = await freshDir();
    try {
      await withPlatform("win32", async () => {
        const target = path.join(dir, "client.js");
        await writeArtifact(target, "payload");
        assert.equal(await readFileOf(target), "payload");
      });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("POSIX 上占用码不进退避：EACCES 只调一次 rename 就抛", async () => {
    resetPlan();
    writePlan.renameFailures.push({ code: "EACCES" });
    const dir = await freshDir();
    try {
      const target = path.join(dir, "host.js");
      const before = vi.mocked(rename).mock.calls.length;
      await withPlatform("darwin", async () => {
        await assert.rejects(writeArtifact(target, "x"), /EACCES/u);
      });
      assert.equal(vi.mocked(rename).mock.calls.length - before, 1);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("退避耗尽后抛出，草稿已清", async () => {
    resetPlan();
    // 初次 + 三次退避重试 = 四次 rename 都失败，第四次已无退避时间可等。
    writePlan.renameFailures.push(
      { code: "EACCES" },
      { code: "EACCES" },
      { code: "EACCES" },
      { code: "EACCES" },
    );
    const dir = await freshDir();
    try {
      await withPlatform("win32", async () => {
        const target = path.join(dir, "host.js");
        await assert.rejects(writeArtifact(target, "x"), /写产物失败：.*EACCES/su);
        assert.deepEqual(await readdir(path.join(dir, ".tmp")), []);
      });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("非对象形态的失败原样上抛（不带 code 就不是可重试的形状）", async () => {
    resetPlan();
    writePlan.renameRawThrow = true;
    const dir = await freshDir();
    try {
      await assert.rejects(
        writeArtifact(path.join(dir, "host.js"), "x"),
        /写产物失败：.*raw rename failure/su,
      );
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("非占用码立即抛出，不进退避", async () => {
    resetPlan();
    writePlan.renameFailures.push({ code: "ENOENT" });
    const dir = await freshDir();
    try {
      await assert.rejects(writeArtifact(path.join(dir, "host.js"), "x"), /ENOENT/u);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("写草稿失败：清草稿（清失败也不盖错因）后抛出", async () => {
    resetPlan();
    writePlan.writeFileFails = true;
    writePlan.rmFails = true;
    const dir = await freshDir();
    try {
      await assert.rejects(
        writeArtifact(path.join(dir, "host.js"), "x"),
        /synthetic write failure/u,
      );
    } finally {
      // 复位必须在 finally 的第一行：断言先失败时上面那行不会执行，而这之后 finally 要用的 rm
      // 正被 writePlan.rmFails 接管——故障开着不仅会盖掉真正的失败原因，还会把临时目录留在盘上。
      resetPlan();
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("closeQuietly", () => {
  it("正常释放", async () => {
    resetPlan();
    let closed = false;
    await closeQuietly({
      close: async () => {
        closed = true;
      },
    });
    assert.equal(closed, true);
  });

  it("释放失败只记日志，不抛", async () => {
    resetPlan();
    const seen: string[] = [];
    const original = console.error;
    console.error = (...args: unknown[]) => {
      seen.push(args.map(String).join(" "));
    };
    try {
      await closeQuietly({
        close: async () => {
          throw new Error("close boom");
        },
      });
    } finally {
      console.error = original;
    }
    assert.equal(seen.length, 1);
    assert.match(seen[0] ?? "", /释放 rolldown bundle 失败/u);
  });
});

describe("invokedDirectly", () => {
  it("argv[1] 缺席或为空串：非直跑", async () => {
    resetPlan();
    await withArgv1(undefined, () => {
      assert.equal(invokedDirectly("/x/build-host.mjs"), false);
    });
    await withArgv1("", () => {
      assert.equal(invokedDirectly("/x/build-host.mjs"), false);
    });
  });

  it("argv[1] 是另一个存在的脚本：非直跑", async () => {
    resetPlan();
    const dir = await freshDir();
    try {
      const other = path.join(dir, "build-client.mjs");
      await writeFile(other, "", "utf8");
      await withArgv1(other, () => {
        assert.equal(invokedDirectly(import.meta.filename), false);
      });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("argv[1] 是异名软链、指向本文件：直跑（不按基名预筛）", async () => {
    resetPlan();
    const dir = await freshDir();
    try {
      const link = path.join(dir, "build-plugin.mjs");
      await symlink(import.meta.filename, link);
      await withArgv1(link, () => {
        assert.equal(invokedDirectly(import.meta.filename), true);
      });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("argv[1] 即本文件：直跑", async () => {
    resetPlan();
    await withArgv1(import.meta.filename, () => {
      assert.equal(invokedDirectly(import.meta.filename), true);
    });
  });

  it("argv[1] 解不出 realpath：抛「构建未发生」", async () => {
    resetPlan();
    const dir = await freshDir();
    try {
      const gone = path.join(dir, "gone.mjs");
      await withArgv1(gone, () => {
        assert.throws(() => invokedDirectly(import.meta.filename), /构建未发生/u);
      });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("moduleFile 解不出 realpath：同样抛，不静默返回 false", async () => {
    resetPlan();
    const dir = await freshDir();
    try {
      const other = path.join(dir, "other.mjs");
      await writeFile(other, "", "utf8");
      await withArgv1(other, () => {
        assert.throws(() => invokedDirectly(path.join(dir, "missing.mjs")), /构建未发生/u);
      });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("minify 档位", () => {
  it("isCompressingMinify：只看 minify 键下不下发，与 compress 取值无关", () => {
    // 期望值独立写明，不从实现推导。判据是「产物会不会进 rolldown 的 minify 通道」，
    // 实测依据（rolldown 1.5.1，esm 输出）：收到任何 minify 键，jsdoc 就降到 legal-only
    // （{compress:false} / {compress:true,mangle:false} / {} 三种形态都留法律注释）；普通块注释与
    // 行注释连省掉 minify 键也不保留，省掉只多回 jsdoc 与 @__PURE__ 标注。1.5.1 实测
    // {compress:false} 因不内联而仍带 @__PURE__，与 {} / {compress:true,mangle:false} 产物不同。
    // 所以 compress:false 也是「进了 minify 通道」，注释照降。
    assert.equal(isCompressingMinify(true), true);
    assert.equal(isCompressingMinify(false), false);
    assert.equal(isCompressingMinify({ compress: true, mangle: false }), true);
    assert.equal(isCompressingMinify({ mangle: false }), true);
    assert.equal(isCompressingMinify({ compress: false }), true);
    assert.equal(isCompressingMinify({}), true);
  });

  it("minifyOptionOf：true 显式、false 省略、对象原样", () => {
    // true 必须保持**显式** true：各仓产物字节是逐字节比对的基线，省略键在 rolldown 里
    // 不承诺同形。对象档逐字透传，那是 mangle:false 唯一的表达方式。
    assert.deepEqual(minifyOptionOf(true), { minify: true });
    assert.deepEqual(minifyOptionOf(false), {});
    assert.deepEqual(minifyOptionOf({ compress: true, mangle: false }), {
      minify: { compress: true, mangle: false },
    });
  });
});
