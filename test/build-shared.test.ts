// build-shared 的两个导出各对应一类「静默失败」：入口判断错了会 exit 0 却什么都不建；
// 清单结构读松了会把应外部化的依赖打进产物。这里直接钉住原生 main 优先、回退边界与清单校验。
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { createExternalPatterns, isMainModule } from "../build-shared.mjs";

const originalArgv = [...process.argv];
const roots: string[] = [];

/** 建一个临时目录并登记清理。 */
async function makeDir(): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), "dsh-build-shared-"));
  roots.push(dir);
  return dir;
}

/** 建一个只含 package.json 的临时包根；manifest 原文由调用方给，便于造非法 JSON。 */
async function makeRoot(manifest: string): Promise<string> {
  const dir = await makeDir();
  await writeFile(path.join(dir, "package.json"), manifest, "utf8");
  return dir;
}

/** 建一个真实文件（realpath 回退需要它存在）。 */
async function makeFile(name: string): Promise<string> {
  const dir = await makeDir();
  const file = path.join(dir, name);
  await writeFile(file, "", "utf8");
  return file;
}

const VALID_MANIFEST = JSON.stringify({
  dependencies: { "@scope/pkg": "^1.0.0", plain: "^2.0.0" },
  peerDependencies: { "@scope/peer": "^3.0.0" },
});

/** 按 rolldown 的数组规则求值：任一条正则命中即视为 external。 */
function matchesExternal(patterns: readonly RegExp[], id: string): boolean {
  return patterns.some((pattern) => pattern.test(id));
}

describe("build-shared", () => {
  afterEach(() => {
    process.argv.splice(0, process.argv.length, ...originalArgv);
  });

  afterAll(async () => {
    await Promise.all(roots.map((dir) => rm(dir, { recursive: true, force: true })));
  });

  describe("isMainModule", () => {
    it("原生 main 为 false 时不走 argv 回退（node -e 误判）", async () => {
      const file = await makeFile("entry.mjs");
      process.argv[1] = file;

      expect(isMainModule({ url: pathToFileURL(file).href, main: false })).toBe(false);
    });

    it("原生 main 为 true 时直接判入口", () => {
      expect(isMainModule({ url: "file:///does-not-exist.mjs", main: true })).toBe(true);
    });

    it("没有原生值时按 realpath 比较 argv[1] 与调用方 URL", async () => {
      const file = await makeFile("entry.mjs");
      process.argv[1] = file;

      expect(isMainModule({ url: pathToFileURL(file).href })).toBe(true);
    });

    it("没有原生值且 argv[1] 指向别的文件时为 false", async () => {
      const entry = await makeFile("entry.mjs");
      const other = await makeFile("other.mjs");
      process.argv[1] = other;

      expect(isMainModule({ url: pathToFileURL(entry).href })).toBe(false);
    });

    it("argv[1] 缺失时直接判 false", async () => {
      const file = await makeFile("entry.mjs");
      process.argv.length = 1;

      expect(isMainModule({ url: pathToFileURL(file).href })).toBe(false);
    });

    it("argv[1] 指不到真实文件时判 false", async () => {
      const file = await makeFile("entry.mjs");
      const dir = await makeDir();
      process.argv[1] = path.join(dir, "missing.mjs");

      expect(isMainModule({ url: pathToFileURL(file).href })).toBe(false);
    });

    it("调用方不是 file: URL 时判 false", async () => {
      const file = await makeFile("entry.mjs");
      process.argv[1] = file;

      expect(isMainModule({ url: "data:text/javascript,export{}" })).toBe(false);
    });
  });

  describe("createExternalPatterns", () => {
    it("返回按包名段外部化 dependencies 与 peerDependencies 的正则数组", async () => {
      const patterns = await createExternalPatterns(await makeRoot(VALID_MANIFEST));

      expect(patterns.length).toBeGreaterThan(0);
      expect(patterns.every((pattern) => pattern instanceof RegExp)).toBe(true);
      expect(matchesExternal(patterns, "@scope/pkg/sub")).toBe(true);
      expect(matchesExternal(patterns, "plain/anything")).toBe(true);
      expect(matchesExternal(patterns, "@scope/peer")).toBe(true);
      expect(matchesExternal(patterns, "other")).toBe(false);
      expect(matchesExternal(patterns, "plain-other")).toBe(false);
      expect(matchesExternal(patterns, "@scope/pkg-other")).toBe(false);
    });

    it("extraNames 归一到包名段：整包与子路径都命中", async () => {
      const patterns = await createExternalPatterns(await makeRoot(VALID_MANIFEST), [
        "react-dom",
        "vitest/config",
        "@scope/extra/sub",
      ]);

      expect(matchesExternal(patterns, "react-dom/client")).toBe(true);
      expect(matchesExternal(patterns, "vitest")).toBe(true);
      expect(matchesExternal(patterns, "vitest/config")).toBe(true);
      expect(matchesExternal(patterns, "@scope/extra/anything")).toBe(true);
      expect(matchesExternal(patterns, "vitest-other")).toBe(false);
    });

    it.each([
      ["根为 null", "null", /根值必须是对象/u],
      ["根为数组", "[]", /根值必须是对象/u],
      ["dependencies 为数组", JSON.stringify({ dependencies: [] }), /dependencies 必须是对象/u],
      [
        "peerDependencies 为字符串",
        JSON.stringify({ peerDependencies: "x" }),
        /peerDependencies 必须是对象/u,
      ],
      [
        "依赖值不是字符串",
        JSON.stringify({ dependencies: { broken: 1 } }),
        /dependencies\.broken 必须是字符串/u,
      ],
      ["空包名", JSON.stringify({ dependencies: { "": "1.0.0" } }), /空包名/u],
    ])("清单异常直接拒绝：%s", async (_label, manifest, pattern) => {
      await expect(createExternalPatterns(await makeRoot(manifest))).rejects.toThrow(pattern);
    });

    it("清单读不到时错误里带文件路径", async () => {
      await expect(createExternalPatterns(await makeDir())).rejects.toThrow(
        /读不出 .*package\.json/u,
      );
    });

    it("清单不是合法 JSON 时错误里带文件路径", async () => {
      await expect(createExternalPatterns(await makeRoot("{not json"))).rejects.toThrow(
        /读不出 .*package\.json/u,
      );
    });

    it.each([
      "",
      "/abs/pkg",
      "./rel",
      "pkg/../x",
      String.raw`C:\pkg`,
      "has space",
      "@scope",
      "pkg@1.0.0",
    ])("extraNames 非法说明符直接拒绝：%s", async (name) => {
      await expect(createExternalPatterns(await makeRoot(VALID_MANIFEST), [name])).rejects.toThrow(
        /包说明符/u,
      );
    });

    it("extraNames 非字符串也拒绝", async () => {
      await expect(
        // type-escape: 负向用例故意构造不符合静态类型的运行期输入，验证门禁/运行期如实拒绝而不是被类型擦除骗过
        createExternalPatterns(await makeRoot(VALID_MANIFEST), [42 as unknown as string]),
      ).rejects.toThrow(/包说明符/u);
    });
  });
});
