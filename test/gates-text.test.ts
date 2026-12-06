// test/gates-text.test.ts —— 文本判据、单行豁免与白名单摘要的直接单测。
import { describe, it } from "vitest";
import assert from "node:assert/strict";

import { resolveConfig } from "../lib/gates/config.ts";
import { applyWaiver, isFixture, splitFixtures, waivedAt } from "../lib/gates/exempt.ts";
import { scanUnchecked } from "../lib/gates/unchecked.ts";
import {
  ALLOW_MARKER,
  allowWaived,
  allowWaivedIn,
  commentLineReason,
  commentMarkerLines,
  compareText,
  linesOf,
  stripComments,
  stripAnsi,
  waivedMarkerLine,
  waivedMarkerLineIn,
} from "../lib/gates/text.ts";

import type { BaselineFile } from "../lib/gates/types.ts";

/** 被豁免覆盖的那一行代码。 */
const WAIVED_CODE = "const x = 1;";
/** 行尾带合法理由的同一行（行尾理由按设计不作数，只用于 applyWaiver 的同行判据）。 */
const WAIVED = `${WAIVED_CODE} // ${ALLOW_MARKER} 文档示例`;
/** 上一行整行注释里的合法理由（与行尾理由区分开，后者按设计不作数）。 */
const REASON_ABOVE = `// ${ALLOW_MARKER} 上一行理由`;
/** 上一行是行尾注释（前面有代码）：这种位置不算整行理由。 */
const TRAILING_ABOVE = `const y = 1; // ${ALLOW_MARKER} 行尾理由`;

describe("stripComments 与行号", () => {
  it("未闭合块注释吃到结尾，不丢换行", () => {
    const stripped = stripComments("a /* b\nc");
    assert.equal(stripped.includes("b"), false);
    assert.equal(stripped.split("\n").length, 2);
  });

  it("行注释遇到 CR、LS、PS 也保留行结构", () => {
    assert.equal(linesOf(stripComments("a // b\rc")).length, 2);
    assert.equal(linesOf(stripComments("a /* b\u2028c */ d")).length, 2);
    assert.equal(linesOf(stripComments("a // b\u2029c")).length, 2);
  });

  it("url / glob / 正则里的斜杠不当注释，块注释保列宽", () => {
    const source = [
      'const u = "https://example.com/a";',
      'const g = "dist/**";',
      "const r = /[/*]/;",
      "background: url(   //cdn.example/x) #fff;",
      "background: url(https://x/a) #fff;",
      "background: /* c */ #fff;",
    ].join("\n");
    const stripped = stripComments(source);
    assert.equal(stripped.includes('"https://example.com/a"'), true);
    assert.equal(stripped.includes('"dist/**"'), true);
    assert.equal(stripped.includes("/[/*]/"), true);
    assert.equal(stripped.includes("url(https://x/a)"), true);
    assert.equal(stripped.length, source.length);
    assert.equal(stripped.indexOf("#fff"), source.indexOf("#fff"));
    assert.equal(stripped.lastIndexOf("#fff"), source.lastIndexOf("#fff"));
  });

  it("jsx 文本里的撇号不会把下一行注释吞进字符串", () => {
    const source = "const view = <div>Don't stop</div>;\n// background: #fff\n";
    const stripped = stripComments(source);
    assert.equal(stripped.includes("#fff"), false);
    assert.equal(stripped.split("\n").length, source.split("\n").length);
  });

  it("crlf 续行反斜杠不被当成字符串结束", () => {
    const source = 'const s = "a\\\r\nb";\n// background: #fff\n';
    const stripped = stripComments(source);
    assert.equal(stripped.includes("a\\"), true);
    assert.equal(stripped.includes('b"'), true);
    assert.equal(stripped.includes("#fff"), false);
    assert.equal(linesOf(stripped).length, linesOf(source).length);
  });

  it("行注释与块注释都抹成空格", () => {
    assert.equal(
      stripComments("a // b\nc")
        .split("\n")
        .map((line) => line.trimEnd())
        .join("\n"),
      "a\nc",
    );
    assert.equal(stripComments("a /* b */ c").includes("b"), false);
  });
});

describe("compareText", () => {
  it("按码位比较，相等、前后缀与补充平面字符都稳定", () => {
    assert.equal(compareText("a", "a"), 0);
    assert.equal(compareText("a", "b"), -1);
    assert.equal(compareText("b", "a"), 1);
    assert.equal(compareText("a", "ab"), -1);
    assert.equal(compareText("😀", "\uFFFF"), 1);
    assert.equal(compareText("😀", "😁"), -1);
  });
});

describe("stripAnsi", () => {
  const ESC = String.fromCodePoint(27);

  it("去掉完整 CSI，保留普通文本", () => {
    assert.equal(
      stripAnsi(`${ESC}[2mTests${ESC}[22m ${ESC}[1m${ESC}[32m881 passed`),
      "Tests 881 passed",
    );
  });

  it("孤立 ESC 与未完成 CSI 都不吞后续普通文本", () => {
    assert.equal(stripAnsi(`a${ESC}b`), `a${ESC}b`);
    assert.equal(stripAnsi(`a${ESC}[31`), "a");
  });
});

describe("commentLineReason", () => {
  it("没有注释起点、注释前有代码都不算整行理由", () => {
    assert.equal(commentLineReason("gates-allow: x", ALLOW_MARKER), false);
    assert.equal(commentLineReason(`${WAIVED_CODE} // ${ALLOW_MARKER} x`, ALLOW_MARKER), false);
  });

  it("块注释续行的标记仍可作整行理由", () => {
    assert.equal(commentLineReason(" * gates-allow: 文档示例", ALLOW_MARKER), true);
    assert.equal(commentLineReason("* gates-allow: /* x", ALLOW_MARKER), false);
    assert.equal(commentLineReason("// gates-allow: 文档示例", ALLOW_MARKER), true);
  });
});

describe("allowWaived / allowWaivedIn", () => {
  it("本行理由优先，上一行必须是整行注释", () => {
    assert.equal(allowWaived([WAIVED], 1), true);
    assert.equal(allowWaived([REASON_ABOVE, WAIVED_CODE], 2), true);
    assert.equal(allowWaived([TRAILING_ABOVE, WAIVED_CODE], 2), false);
    assert.equal(allowWaived([], 1), false);
    assert.equal(allowWaived([], 9), false);
  });

  it("区间判据覆盖首尾并截断越界", () => {
    assert.equal(allowWaivedIn([WAIVED, "b"], 1, 2), true);
    assert.equal(allowWaivedIn(["a", WAIVED], 1, 2), true);
    assert.equal(allowWaivedIn(["a", "b"], 9, 99), false);
    assert.equal(allowWaivedIn([], 1, 9), false);
  });
});

describe("commentMarkerLines 与标记行定位", () => {
  it("只认注释里的标记：字符串、模板串与常量定义都不算", () => {
    const source = [
      'const marker = "gates-allow: 这是字符串";',
      "// gates-allow: 行注释里",
      "const t = `gates-allow: 模板串`;",
      "/**",
      " * gates-allow: 块注释里",
      " */",
    ].join("\n");
    assert.deepEqual(commentMarkerLines(source, ALLOW_MARKER), [2, 5]);
  });

  it("字符串里的反斜杠转义不会把引号当成闭合", () => {
    // 第二行的字符串以反斜杠引号收尾：(行内出现 gates-allow，但它仍在字符串里，不是注释。
    const source = [
      String.raw`const a = "x\"gates-allow: 仍是字符串";`,
      "// gates-allow: 真注释位置",
    ].join("\n");
    assert.deepEqual(commentMarkerLines(source, ALLOW_MARKER), [2]);
  });

  it("跨行模板串里的标记不算候选，串结束后注释照常认", () => {
    const source = [
      "const t = `第一行",
      "gates-allow: 跨行模板串里",
      "第三行`;",
      "// gates-allow: 串结束后的真注释",
    ].join("\n");
    assert.deepEqual(commentMarkerLines(source, ALLOW_MARKER), [4]);
  });

  it("理由不足 4 字符的标记不算候选", () => {
    assert.deepEqual(commentMarkerLines("// gates-allow: 短\n", ALLOW_MARKER), []);
    assert.deepEqual(commentMarkerLines("", ALLOW_MARKER), []);
  });

  it("标记行定位：本行优先、上一行必须是整行注释、越界给 null", () => {
    assert.equal(waivedMarkerLine(["// gates-allow: 本行理由"], 1), 1);
    assert.equal(waivedMarkerLine([REASON_ABOVE, WAIVED_CODE], 2), 1);
    assert.equal(waivedMarkerLine([TRAILING_ABOVE, WAIVED_CODE], 2), null);
    assert.equal(waivedMarkerLine([], 3), null);
  });

  it("区间定位取第一处命中，区间外与空区间都判 null", () => {
    const lines = ["// gates-allow: 第一处理由", "b", "// gates-allow: 第二处理由"];
    assert.equal(waivedMarkerLineIn(lines, 1, 3), 1);
    assert.equal(waivedMarkerLineIn(lines, 2, 3), 3);
    assert.equal(waivedMarkerLineIn(lines, 2, 2), null);
    assert.equal(waivedMarkerLineIn(lines, 4, 9), null);
  });
});

describe("applyWaiver 与夹具", () => {
  it("没有行号的保留，按行命中按标记放行", () => {
    const result = applyWaiver(WAIVED, [
      { line: 1, id: "hit" },
      { id: "file-level" },
      { line: 9, id: "outside" },
    ]);
    assert.deepEqual(
      result.kept.map((entry) => entry.id),
      ["file-level", "outside"],
    );
    assert.equal(result.waived, 1);
    assert.equal(waivedAt(WAIVED, 1), true);
  });

  it("夹具支持精确、目录前缀与尾斜杠三种写法", () => {
    assert.equal(isFixture("test/a.test.ts", ["test/a.test.ts"]), true);
    assert.equal(isFixture("test/fixtures/a.ts", ["test/fixtures/"]), true);
    assert.equal(isFixture("test/fixtures/a.ts", ["test/fixtures"]), true);
    assert.equal(isFixture("test/fixture.ts.bak", ["test/fixture.ts"]), false);
    assert.equal(isFixture("a.ts", [""]), false);
    assert.deepEqual(splitFixtures(["a.ts"], []), { kept: ["a.ts"], count: 0 });
    assert.deepEqual(splitFixtures(["a.ts", "f/x.ts"], ["f/"]), { kept: ["a.ts"], count: 1 });
  });
});

describe("scanUnchecked", () => {
  const baseline: BaselineFile = {
    version: 1,
    gates: {},
    unchecked: { "z.lock": "old", "a.lock": "old" },
  };

  it("空白检查者与两条残留摘要都点名", async () => {
    const scan = await scanUnchecked({
      config: resolveConfig({
        repoRoot: "/tmp",
        parseAst: () => ({}),
        notApplicable: [],
        unchecked: [{ pattern: "missing.lock", checkedBy: " ", reason: "第三方锁" }],
      }),
      files: [],
      baseline: { version: 1, gates: {}, unchecked: { "z.lock": "old", "a.lock": "old" } },
      read: async () => "",
    });
    assert.deepEqual(
      scan.issues.map((issue) => issue.id),
      [
        "unchecked:blank-checked-by:0",
        "unchecked:stale-entry:missing.lock",
        "unchecked:digest-stale:a.lock",
        "unchecked:digest-stale:z.lock",
      ],
    );
  });

  it("多个残留摘要按字典序报，多个命中按字典序读", async () => {
    const content: Record<string, string> = { "a.lock": "one", "z.lock": "two" };
    const scan = await scanUnchecked({
      config: resolveConfig({
        repoRoot: "/tmp",
        parseAst: () => ({}),
        notApplicable: [],
        entries: ["a.ts"],
        assemblyFiles: ["host.ts"],
        unchecked: [
          { pattern: "a.lock", checkedBy: "npm audit", reason: "第三方锁" },
          { pattern: "z.lock", checkedBy: "npm audit", reason: "第三方锁" },
        ],
      }),
      files: ["a.lock", "z.lock"],
      baseline,
      read: async (file: string) => content[file] ?? "",
    });
    assert.deepEqual(scan.current, {
      "a.lock": scan.current["a.lock"],
      "z.lock": scan.current["z.lock"],
    });
    assert.deepEqual(
      scan.issues.map((issue) => issue.id),
      ["unchecked:digest-changed:a.lock", "unchecked:digest-changed:z.lock"],
    );
  });
});
