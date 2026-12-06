// test/gates-ast-contract.test.ts —— AST 读取契约的纯函数面。
//
// 这里只测不依赖仓上下文的窄接口：语言映射、解析结果、行索引、解析失败记账与相对说明符
// 解析。门禁级联行为（no-evidence、孤儿、依赖环）在 gates.test.ts 里断言。

import { describe, it } from "vitest";
import assert from "node:assert/strict";
import { parseAst } from "rolldown/parseAst";

import {
  exportedNames,
  languageOf,
  lineAt,
  lineOfNode,
  moduleRefs,
  parseProgram,
} from "../lib/gates/ast-utils.ts";
import { isIncomplete, parseFailureIssue, parseFailureNote } from "../lib/gates/parse-failure.ts";
import { resolveRelativeSpecifier } from "../lib/gates/resolve.ts";
import { lineAtIndex, lineIndex, linesOf } from "../lib/gates/text.ts";

import type { ParseAst } from "../lib/gates/types.ts";

const parseOk: ParseAst = parseAst;

describe("languageOf", () => {
  it("声明文件、TSX、JSX 与 JS 各有独立语言", () => {
    assert.equal(languageOf("a.d.ts"), "dts");
    assert.equal(languageOf("a.d.mts"), "dts");
    assert.equal(languageOf("a.d.cts"), "dts");
    assert.equal(languageOf("a.tsx"), "tsx");
    assert.equal(languageOf("a.jsx"), "jsx");
    assert.equal(languageOf("a.js"), "js");
    assert.equal(languageOf("a.mjs"), "js");
    assert.equal(languageOf("a.cjs"), "js");
    assert.equal(languageOf("a.mts"), "ts");
    assert.equal(languageOf("a.cts"), "ts");
    assert.equal(languageOf("a.ts"), "ts");
  });
});

describe("parseProgram 的失败面", () => {
  it("抛出的非 Error 也能折成原因，String 失败时不崩", () => {
    const hostile = {
      toString(): string {
        throw new Error("no string");
      },
    };
    const outcome = parseProgram(
      () => {
        // oxlint-disable-next-line typescript/only-throw-error -- 故意抛非 Error，验证兜底
        throw hostile;
      },
      "x",
      "ts",
    );
    assert.deepEqual(outcome, { ok: false, error: "解析器抛出无法转成字符串的异常" });
  });

  it("返回非记录或 body 不是数组时都判失败", () => {
    assert.deepEqual(
      parseProgram(() => null, "x", "ts"),
      {
        ok: false,
        error: "解析器返回的不是 Program（type/body 不符合 AST 契约）",
      },
    );
    assert.deepEqual(
      parseProgram(() => ({ type: "Program", body: {} }), "x", "ts"),
      {
        ok: false,
        error: "解析器返回的不是 Program（type/body 不符合 AST 契约）",
      },
    );
  });

  it("返回对象的 type/body getter 抛错也不外溢", () => {
    const typeHostile = {
      get type(): string {
        throw new Error("type getter failed");
      },
      body: [],
    };
    assert.deepEqual(
      parseProgram(() => typeHostile, "x", "ts"),
      {
        ok: false,
        error: "type getter failed",
      },
    );
    const bodyHostile = {
      type: "Program",
      get body(): string[] {
        throw new Error("body getter failed");
      },
    };
    assert.deepEqual(
      parseProgram(() => bodyHostile, "x", "ts"),
      {
        ok: false,
        error: "body getter failed",
      },
    );
  });

  it("异常对象的 message getter 抛错时仍有可读原因", () => {
    const hostileError = new Error("unused");
    Object.defineProperty(hostileError, "message", {
      configurable: true,
      get(): string {
        throw new Error("message getter failed");
      },
    });
    assert.deepEqual(
      parseProgram(
        () => {
          throw hostileError;
        },
        "x",
        "ts",
      ),
      {
        ok: false,
        error: "解析器抛出无法转成字符串的异常",
      },
    );
  });
});

describe("行索引", () => {
  it("按 CRLF / CR / LS / PS 切行，行号与 linesOf 对齐", () => {
    const code = "a\r\nb\rc\u2028d\u2029e";
    assert.deepEqual(linesOf(code), ["a", "b", "c", "d", "e"]);
    const index = lineIndex(code);
    assert.equal(index.lineCount, 5);
    assert.equal(index.lineAt(0), 1);
    assert.equal(index.lineAt(3), 2);
    assert.equal(index.lineAt(code.indexOf("c")), 3);
    assert.equal(index.lineAt(code.indexOf("d")), 4);
    assert.equal(index.lineAt(code.indexOf("e")), 5);
    assert.equal(index.lineAt(code.length), 5);
  });

  it("非法偏移返回 undefined，lineAtIndex 仍按区间夹取", () => {
    const code = "a\nb\nc";
    const index = lineIndex(code);
    assert.equal(index.lineAt(-1), undefined);
    assert.equal(index.lineAt(1.5), undefined);
    assert.equal(index.lineAt(code.length + 1), undefined);
    assert.equal(lineAt(code, 99), undefined);
    assert.equal(lineOfNode(code, {}), undefined);
    assert.equal(lineAtIndex(code, -1), 1);
    assert.equal(lineAtIndex(code, 1.5), 1);
    assert.equal(lineAtIndex(code, 99), 3);
  });
});

describe("解析失败记账", () => {
  it("issue 带 no-evidence 前缀，原因压成一行", () => {
    assert.deepEqual(parseFailureIssue("a.ts", "line one\n  line two"), {
      id: "no-evidence:parse:a.ts",
      file: "a.ts",
      message: "解析失败，本次检查不完整：line one line two",
    });
    assert.equal(parseFailureNote(2), "2 个文件解析失败，本次检查的结论不完整");
  });

  it("isIncomplete：只要有一个读不出或解析失败就不完整", () => {
    assert.equal(isIncomplete(1, 0, 0), true);
    assert.equal(isIncomplete(1, 1, 0), true);
    assert.equal(isIncomplete(0, 0, 1), true);
    assert.equal(isIncomplete(0, 0, 0), false);
  });
});

describe("resolveRelativeSpecifier", () => {
  const main = "lib/main.ts";
  const files = new Set([
    "lib/a.ts",
    "lib/b.tsx",
    "lib/c.mts",
    "lib/d.cts",
    "lib/e/index.ts",
    "lib/e/index.tsx",
    "lib/f.js",
    "lib/g.mts",
    "lib/h.cts",
    "lib/i.tsx",
    "lib/j/index.mts",
    "lib/k/index.cts",
    "lib/l.ts",
    "lib/l.mts",
    "lib/l.cts",
  ]);

  it("绝对、裸与 .foo 说明符不参与", () => {
    assert.equal(resolveRelativeSpecifier(main, "pkg", files), null);
    assert.equal(resolveRelativeSpecifier(main, "/abs", files), null);
    assert.equal(resolveRelativeSpecifier(main, ".foo", files), null);
  });

  it("用 .js 说明符映射回 TS/TSX，真实 .js 优先", () => {
    assert.equal(resolveRelativeSpecifier(main, "./a.js", files), "lib/a.ts");
    assert.equal(resolveRelativeSpecifier(main, "./f.js", files), "lib/f.js");
    assert.equal(resolveRelativeSpecifier(main, "./b.js", files), "lib/b.tsx");
    assert.equal(resolveRelativeSpecifier(main, "./b.jsx", files), "lib/b.tsx");
  });

  it(".mjs/.cjs/.jsx 只落到对应 TS 扩展，不跨组猜", () => {
    assert.equal(resolveRelativeSpecifier(main, "./g.mjs", files), "lib/g.mts");
    assert.equal(resolveRelativeSpecifier(main, "./h.cjs", files), "lib/h.cts");
    assert.equal(resolveRelativeSpecifier(main, "./i.jsx", files), "lib/i.tsx");
    assert.equal(resolveRelativeSpecifier(main, "./l.mjs", files), "lib/l.mts");
    assert.equal(resolveRelativeSpecifier(main, "./l.cjs", files), "lib/l.cts");
    assert.equal(resolveRelativeSpecifier(main, "./a.mjs", files), null);
    assert.equal(resolveRelativeSpecifier(main, "./c.js", files), null);
    assert.equal(resolveRelativeSpecifier(main, "./a.jsx", files), null);
    // 显式文件名不按目录 index 再猜：NodeNext 对 ./e.js / ./j.mjs 不会落到 e/index.ts、j/index.mts。
    assert.equal(resolveRelativeSpecifier(main, "./e.js", files), null);
    assert.equal(resolveRelativeSpecifier(main, "./j.mjs", files), null);
    assert.equal(resolveRelativeSpecifier(main, "./k.cjs", files), null);
  });

  it("去 query、补扩展名与 index 都命中", () => {
    assert.equal(resolveRelativeSpecifier(main, "./a.ts?raw", files), "lib/a.ts");
    assert.equal(resolveRelativeSpecifier(main, "./c", files), "lib/c.mts");
    assert.equal(resolveRelativeSpecifier(main, "./d", files), "lib/d.cts");
    assert.equal(resolveRelativeSpecifier(main, "./e", files), "lib/e/index.ts");
    assert.equal(resolveRelativeSpecifier(main, "./j", files), "lib/j/index.mts");
    assert.equal(resolveRelativeSpecifier(main, "./k", files), "lib/k/index.cts");
  });

  it("解析不到时返回 null", () => {
    assert.equal(resolveRelativeSpecifier(main, "./missing", files), null);
  });
});

describe("导出名与顶层面", () => {
  it("非 Program 不产引用或导出名，非记录语句被跳过", () => {
    assert.deepEqual(moduleRefs({ type: "ExpressionStatement" }, ""), []);
    assert.deepEqual(exportedNames({ type: "ExpressionStatement" }), []);
    assert.deepEqual(moduleRefs({ type: "Program", body: [1] }, ""), []);
  });

  it("绑定模式对缺名字、非记录属性与未知类型都不抛", () => {
    const synthetic = {
      type: "Program",
      body: [
        1,
        {
          type: "ExportNamedDeclaration",
          declaration: {
            type: "VariableDeclaration",
            declarations: [
              42,
              { id: { type: "Identifier" } },
              {
                id: {
                  type: "ObjectPattern",
                  properties: [1, { type: "Property", value: { type: "Identifier", name: "ok" } }],
                },
              },
              { id: { type: "UnknownPattern" } },
            ],
          },
          specifiers: [],
        },
      ],
    };
    assert.deepEqual(exportedNames(synthetic), ["ok"]);
  });

  it("绑定模式覆盖对象剩余项、数组空位、默认值与类声明", () => {
    const code = [
      "export const { key: local, nested: [first, , second], ...rest } = obj;",
      "export const [head = fallback, ...tail] = list;",
      "export class C {}",
    ].join("\n");
    const parsed = parseProgram(parseOk, code, "ts");
    if (!parsed.ok) {
      throw new Error(parsed.error);
    }
    assert.deepEqual(exportedNames(parsed.ast), [
      "local",
      "first",
      "second",
      "rest",
      "head",
      "tail",
      "C",
    ]);
  });
});
