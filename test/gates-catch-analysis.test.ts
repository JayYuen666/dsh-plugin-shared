/* oxlint-disable sonarjs/no-duplicate-string, eslint/no-inline-comments -- 测试夹具重复的源码片段是协议字面量，抽常量反而看不清每个用例的差异 */
// test/gates-catch-analysis.test.ts —— catch/try 分析的节点形状边界。
import { describe, it } from "vitest";
import assert from "node:assert/strict";
import { parseAst as rolldownParseAst } from "rolldown/parseAst";

import { walkAst } from "../lib/ast-walk.ts";

import {
  analyzeCatch,
  analyzeTry,
  calleeName,
  capturesForAssertion,
  isLogCall,
  moduleBindings,
  ownerName,
  isTestFile,
} from "../lib/gates/catch-analysis.ts";

import type { AstNode } from "../lib/gates/ast-utils.ts";

const ident = (name: string, span?: [number, number]): AstNode => ({
  type: "Identifier",
  name,
  ...(span === undefined ? {} : { start: span[0], end: span[1] }),
});
const member = (object: AstNode, property: AstNode): AstNode => ({
  type: "MemberExpression",
  object,
  property,
});
const call = (callee: AstNode): AstNode => ({ type: "CallExpression", callee });
const memberOf = (name: string, property: AstNode): AstNode => member(ident(name), property);

/** 真实 rolldown AST：手写节点无法验证 throw 参数、对象属性与作用域。 */
// type-escape: rolldown/parseAst 的公开返回类型不是结构化的 AstNode，测试夹具只读节点字段。
const parse = (code: string): AstNode =>
  rolldownParseAst(code, { lang: "ts" }) as unknown as AstNode; // type-escape: rolldown/parseAst 的公开返回类型不是结构化的 AstNode，测试夹具只读节点字段。
/** 找第 index 个 CatchClause（默认第一个）。 */
const clauseOf = (code: string, index = 0): AstNode => {
  const clauses: AstNode[] = [];
  walkAst(parse(code), (node) => {
    if (node["type"] === "CatchClause") {
      clauses.push(node);
    }
    return false;
  });
  const found = clauses[index];
  assert.notEqual(found, undefined, "测试夹具里没有 catch");
  return found ?? {};
};
/** 用真实 AST 算 catch 事实。 */
const factsOf = (code: string, index = 0): ReturnType<typeof analyzeCatch> =>
  analyzeCatch(code, clauseOf(code, index));

describe("calleeName / ownerName", () => {
  it("非调用、缺 callee、属性名不是标识符或字符串都返回空", () => {
    assert.equal(calleeName(ident("x")), "");
    assert.equal(calleeName({ type: "CallExpression" }), "");
    const literalCall = call(memberOf("a", { type: "Literal", value: 1 }));
    assert.equal(calleeName(literalCall), "");
    const errorCall = call(memberOf("a", ident("error")));
    assert.equal(calleeName(errorCall), "error");
    assert.equal(ownerName(ident("x")), "");
    assert.equal(ownerName({ type: "CallExpression" }), "");
    const runCall = call(ident("run"));
    assert.equal(ownerName(runCall), "");
  });

  it("日志调用按 owner 或 callee 识别", () => {
    assert.equal(isLogCall({ type: "Identifier" }), false);
    const consoleError = call(memberOf("console", ident("error")));
    assert.equal(isLogCall(consoleError), true);
    const warnCall = call(ident("warn"));
    assert.equal(isLogCall(warnCall), true);
    const assertCall = call(ident("assert"));
    assert.equal(isLogCall(assertCall), false);
    const consoleAssert = call(memberOf("console", ident("assert")));
    assert.equal(isLogCall(consoleAssert), true);
  });
});

describe("moduleBindings", () => {
  it("source 缺失、specifier 形状不对时都跳过", () => {
    assert.equal(moduleBindings({ type: "Program", body: [] }).size, 0);
    const ast = {
      type: "Program",
      body: [
        { type: "ImportDeclaration", specifiers: [null, { type: "ImportSpecifier" }] },
        {
          type: "ImportDeclaration",
          source: { type: "Literal", value: "fs" },
          specifiers: [
            { type: "ImportSpecifier", local: ident("readFile") },
            { type: "ImportSpecifier" },
          ],
        },
      ],
    };
    const bindings = moduleBindings(ast);
    assert.deepEqual([...bindings.entries()], [["readFile", "fs"]]);
  });
});

describe("isTestFile", () => {
  it("识别根级、包内 test/tests/__tests__ 与 .test/.spec 命名", () => {
    assert.equal(isTestFile("test/a.ts"), true);
    assert.equal(isTestFile("packages/x/test/a.ts"), true);
    assert.equal(isTestFile("packages/x/tests/a.ts"), true);
    assert.equal(isTestFile("src/a.test.ts"), true);
    assert.equal(isTestFile("src/a.spec.tsx"), true);
    assert.equal(isTestFile("src/contest.ts"), false);
    assert.equal(isTestFile("src/test-utils.ts"), false);
  });
});

describe("analyzeCatch 边界", () => {
  it("无 body、无参数、无 start/end 时给出空读数", () => {
    const facts = analyzeCatch("catch", { type: "CatchClause" });
    assert.equal(facts.empty, true);
    assert.equal(facts.parameter, null);
    assert.equal(facts.line, undefined);
  });

  it("throw 原对象、cause、message、未知包装器分别记账", () => {
    assert.deepEqual(factsOf("try { f(); } catch (err) { throw err; }").throwRelations, [
      "original",
    ]);
    assert.deepEqual(
      factsOf('try { f(); } catch (err) { throw new Error("x", { cause: err }); }').throwRelations,
      ["cause"],
    );
    assert.deepEqual(
      factsOf('try { f(); } catch (err) { throw new Error("x", { "cause": err }); }')
        .throwRelations,
      ["cause"],
    );
    assert.deepEqual(
      factsOf('try { f(); } catch (err) { throw new Error("x", { cause: (err) }); }')
        .throwRelations,
      ["cause"],
    );
    assert.deepEqual(
      factsOf('try { f(); } catch (err) { throw new Error("x", { cause: err.message }); }')
        .throwRelations,
      ["message"],
    );
    assert.deepEqual(factsOf("try { f(); } catch (err) { throw err.message; }").throwRelations, [
      "message",
    ]);
    assert.deepEqual(factsOf("try { f(); } catch (err) { throw wrap(err); }").throwRelations, [
      "unknown",
    ]);
  });

  it("字符串/注释里的 cause: e 不能冒充保留原对象", () => {
    const text = factsOf('try { f(); } catch (e) { throw new Error("cause: e"); }');
    assert.equal(text.reraises, false);
    assert.equal(text.rethrowsOriginal, false);
    assert.equal(text.throwKeepsParameter, false);
    const comment = factsOf('try { f(); } catch (e) { throw new Error(/* cause: e */ "x"); }');
    assert.equal(comment.reraises, false);
    assert.equal(comment.throwKeepsParameter, false);
  });

  it("类型断言包装不改变对象身份，解构参数只保留派生信息", () => {
    assert.deepEqual(factsOf("try { f(); } catch (e) { throw e as Error; }").throwRelations, [
      "original",
    ]);
    assert.deepEqual(factsOf("try { f(); } catch (e) { throw e!; }").throwRelations, ["original"]);
    const destructured = factsOf(
      'try { f(); } catch ({ message }) { throw new Error("x", { cause: message }); }',
    );
    assert.equal(destructured.parameter, null);
    assert.deepEqual(destructured.throwRelations, ["message"]);
    assert.equal(destructured.reraises, false);
  });

  it("写入 catch 绑定后不再把 throw e 当原样重抛；属性写入不算", () => {
    const rebound = factsOf("try { f(); } catch (e) { e = new Error(); throw e; }");
    assert.equal(rebound.parameterWritten, true);
    assert.equal(rebound.rethrowsOriginal, false);
    assert.equal(rebound.reraises, false);
    const afterThrow = factsOf("try { f(); } catch (e) { throw e; e = new Error(); }");
    assert.equal(afterThrow.rethrowsOriginal, true);
    assert.equal(afterThrow.reraises, true);
    const property = factsOf('try { f(); } catch (e) { e.message = "x"; throw e; }');
    assert.equal(property.parameterWritten, false);
    assert.equal(property.rethrowsOriginal, true);
  });

  it("嵌套函数里的参数写入不算 catch 路径上的改写", () => {
    const facts = factsOf(
      "try { f(); } catch (e) { function inner() { e = new Error(); } throw e; }",
    );
    assert.equal(facts.rethrowsOriginal, true);
    assert.equal(facts.parameterWritten, false);
  });

  it("属性名、字符串与内层同名绑定不是参数使用", () => {
    assert.equal(factsOf("try { f(); } catch (e) { obj.e; }").parameterUsed, false);
    assert.equal(factsOf("try { f(); } catch (e) { const x = { e: 1 }; }").parameterUsed, false);
    assert.equal(factsOf('try { f(); } catch (e) { console.error("e"); }').parameterUsed, false);
    assert.equal(
      factsOf("try { f(); } catch (e) { { const e = 1; console.log(e); } }").parameterUsed,
      false,
    );
    assert.equal(factsOf("try { f(); } catch (e) { const f = () => e; }").parameterUsed, true);
  });

  it("延迟函数不执行；立即执行函数与同步数组回调执行", () => {
    assert.equal(
      factsOf("try { f(); } catch (e) { const later = () => { throw e; }; }").throws,
      false,
    );
    assert.equal(
      factsOf("try { f(); } catch (e) { setTimeout(() => { throw e; }); }").throws,
      false,
    );
    assert.equal(
      factsOf("try { f(); } catch (e) { (() => { throw e; })(); }").rethrowsOriginal,
      true,
    );
    assert.equal(
      factsOf("try { f(); } catch (e) { [1].forEach(() => { throw e; }); }").rethrowsOriginal,
      true,
    );
  });

  it("async / generator 回调里的 throw 不同步传播", () => {
    assert.equal(factsOf("try { f(); } catch (e) { (async () => { throw e; })(); }").throws, false);
    assert.equal(
      factsOf("try { f(); } catch (e) { [1].forEach(async () => { throw e; }); }").throws,
      false,
    );
  });

  it("未处置路径与 finally 覆盖单独记账", () => {
    const partial = factsOf("try { f(); } catch (e) { if (debug) throw e; }");
    assert.equal(partial.throws, true);
    assert.equal(partial.reraises, true);
    assert.equal(partial.completesNormally, true);
    const full = factsOf(
      "function f(){ try { f(); } catch (e) { if (debug) throw e; else return null; } }",
    );
    assert.equal(full.completesNormally, false);
    const swallowed = factsOf(
      "function f(){ try { f(); } catch (e) { try { throw e; } catch {} } }",
    );
    assert.equal(swallowed.throws, false);
    assert.equal(swallowed.completesNormally, true);
    const rethrow = factsOf("try { f(); } catch (e) { try { throw e; } catch { throw e; } }");
    assert.equal(rethrow.throws, true);
    assert.equal(rethrow.rethrowsOriginal, true);
    const finallyReturn = factsOf(
      "function f(){ try { f(); } catch (e) { try { throw e; } finally { return 1; } } }",
    );
    assert.equal(finallyReturn.throws, false);
    assert.equal(finallyReturn.returns, true);
  });
});

const TEST_FILE = "test/a.test.ts";
const inTest = (body: string): string => `it("a", () => {\n${body}\n});\n`;

const captures = (code: string, file = TEST_FILE): boolean => {
  const ast = parse(code);
  const clauses: AstNode[] = [];
  walkAst(ast, (node) => {
    if (node["type"] === "CatchClause") {
      clauses.push(node);
    }
    return false;
  });
  const [clause] = clauses;
  if (clause === undefined) {
    return false;
  }
  return capturesForAssertion(code, ast, clause, analyzeCatch(code, clause), file);
};

describe("capturesForAssertion", () => {
  it("同一测试里收下抛出物、随后断言读取该绑定才算已处置", () => {
    const code = inTest(
      [
        "let caught;",
        "try { run(); } catch (error) { caught = error; }",
        "expect(caught).toBeTruthy();",
      ].join("\n"),
    );
    assert.equal(captures(code), true);
  });

  it("没有收取、断言无关或写在注释里都不算", () => {
    assert.equal(
      captures(inTest("try { run(); } catch { cleanup(); } expect(total).toBe(1);")),
      false,
    );
    assert.equal(
      captures(inTest("try { run(); } catch (error) { } expect(error).toBeTruthy();")),
      false,
    );
    assert.equal(captures(inTest("try { run(); } catch { ; } expect(1).toBe(1);")), false);
    assert.equal(
      captures(inTest("try { run(); } catch (error) { caught = error; } // expect(caught)")),
      false,
    );
    assert.equal(
      captures(inTest("try { run(); } catch (error) { caught = error; } sinon.stub();")),
      false,
    );
  });

  it("断言读取另一个绑定、另一个测试或覆盖后再断言都不算", () => {
    const otherBinding = inTest(
      [
        "let caught;",
        "try { run(); } catch (error) { caught = error; }",
        "expect(other).toBeTruthy();",
      ].join("\n"),
    );
    assert.equal(captures(otherBinding), false);
    const twoTests = [
      'it("a", () => {',
      "  let caught;",
      "  try { run(); } catch (error) { caught = error; }",
      "});",
      'it("b", () => { expect(caught).toBeTruthy(); });',
    ].join("\n");
    assert.equal(captures(twoTests), false);
    const overwritten = inTest(
      [
        "let caught;",
        "try { run(); } catch (error) { caught = error; }",
        "caught = new Error();",
        "expect(caught).toBeTruthy();",
      ].join("\n"),
    );
    assert.equal(captures(overwritten), false);
  });

  it("生产文件、catch 里已经 throw/return/log、解构 catch 都不走这条", () => {
    const code = inTest(
      [
        "let caught;",
        "try { run(); } catch (error) { caught = error; }",
        "expect(caught).toBeTruthy();",
      ].join("\n"),
    );
    assert.equal(captures(code, "lib/a.ts"), false);
    assert.equal(
      captures(inTest("try { run(); } catch (error) { throw error; } expect(error).toBeTruthy();")),
      false,
    );
    assert.equal(
      captures(
        inTest("try { run(); } catch (error) { console.log(error); } expect(error).toBeTruthy();"),
      ),
      false,
    );
    assert.equal(
      captures(
        inTest(
          "try { run(); } catch ({ message }) { caught = message; } expect(caught).toBeTruthy();",
        ),
      ),
      false,
    );
  });
});

describe("analyzeTry", () => {
  it("非调用、非 IO、IO 带绑定三条路径", () => {
    const block = {
      type: "BlockStatement",
      body: [ident("x"), call(ident("other")), call(memberOf("fs", ident("readFile")))],
    };
    const facts = analyzeTry(block, new Map([["fs", "node:fs"]]));
    assert.equal(facts.ioCall, "readFile");
    assert.equal(facts.ioModule, "fs");
  });
});
