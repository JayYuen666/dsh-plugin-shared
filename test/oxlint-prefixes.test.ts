// test/oxlint-prefixes.test.ts —— 本仓 `titlePrefixes` 与 `test/` 里真实标题的双向守卫。
//
// 为什么需要：`titlePrefixes` 每多一条就多一片免检范围——`vitest/prefer-lowercase-title` 的
// `allowedPrefixes` 一命中前缀，整条标题就不再查大小写。所以陈旧的条目留着不是无害的冗余，
// 而是把一片标题悄悄移出检查；而删掉组件或改用例又不会让任何门变红（oxlint 只查现存的标题，
// 查不出「名单里有、标题里没有」）。
//
// 判据独立取得，不从名单反推：解析范围与基线 `CASE_FILE_PATTERNS` / `SPEC_FILE_PATTERNS` 同形状
// （`*.test.ts(x)`、`*.test-d.ts(x)` 与 `test/`、`__tests__/` 下的 `*.spec.ts`、`*.spec-d.ts`），
// 标题只认字面量实参，模板串以
// `${` 起头的视为小写起步、不进比对。名单本身从 `oxlint.config.ts` 的真实配置项读，不解析源码文本。
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import oxlintConfig from "../oxlint.config.ts";

const pkgDir = path.join(import.meta.dirname, "..");

const SKIP_DIRS = new Set(["node_modules", "coverage", "dist", ".git"]);

/** 用例文件的形状（与基线 CASE_FILE_PATTERNS / SPEC_FILE_PATTERNS 同口径）。 */
const CASE_FILE =
  /(?:^|\/)[^/]*\.test(?:-d)?\.tsx?$|(?:^|\/)(?:test|__tests__)\/[^/]*\.spec(?:-d)?\.ts$/u;

/** 基线只收裸标识符；带点、带通配、带空格的条目会在 definePluginConfig 里直接抛错。 */
const BARE_IDENTIFIER = /^[A-Za-z_$][\w$]*$/u;

/** 标题的第一个字母串（describe/it/test 的首个字面量实参）。 */
const TITLE_CALL =
  /\b(?:describe|it|test)(?:\.each)?(?:<[^>]*>)?\s*\(\s*(?<literal>"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`[^`]*`)/gu;

/** 标题里第一个大写起头的标识符形 run（术语、组件名或常量名）；没有则 undefined。 */
function leadingTitleRun(title: string): string | undefined {
  return /^[A-Z][\w$]*/u.exec(title)?.[0];
}

/** 递归收集用例文件（相对包根、`/` 分隔）。 */
async function collectCaseFiles(dir: string, prefix: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const nested = await Promise.all(
    entries.map(async (entry) => {
      const rel = prefix === "" ? entry.name : `${prefix}/${entry.name}`;
      if (entry.isDirectory()) {
        return SKIP_DIRS.has(entry.name) ? [] : collectCaseFiles(path.join(dir, entry.name), rel);
      }
      return entry.isFile() && CASE_FILE.test(rel) ? [rel] : [];
    }),
  );
  return nested.flat();
}

/** 从任意规则设置里取出 `allowedPrefixes`；不是 `[severity, { allowedPrefixes }]` 形态时 undefined。 */
function allowedPrefixesOf(setting: unknown): string[] | undefined {
  const options =
    Array.isArray(setting) && typeof setting[1] === "object" && setting[1] !== null
      ? (setting[1] as { allowedPrefixes?: unknown })
      : undefined;
  const { allowedPrefixes } = options ?? {};
  return Array.isArray(allowedPrefixes)
    ? allowedPrefixes.filter((name): name is string => typeof name === "string")
    : undefined;
}

/** 配置里真正下发给 `vitest/prefer-lowercase-title` 的那份 `allowedPrefixes`。 */
function configuredPrefixes(): string[] {
  const found = (oxlintConfig.overrides ?? [])
    .map((override) => allowedPrefixesOf(override.rules?.["vitest/prefer-lowercase-title"]))
    .filter((prefixes): prefixes is string[] => prefixes !== undefined);

  expect(found, "配置里应恰好有一处 titlePrefixes（否则本用例量到的不是那一条）").toHaveLength(1);

  return found[0] ?? [];
}

/** 全部用例标题里出现的大写起头 run。 */
async function prefixesInTitles(): Promise<Set<string>> {
  const files = await collectCaseFiles(pkgDir, "");

  expect(files.length, "扫描范围不该是空的：一个用例文件都没找到").toBeGreaterThan(0);

  const sources = await Promise.all(
    files.map(async (rel) => readFile(path.join(pkgDir, rel), "utf8")),
  );
  const found = new Set<string>();
  for (const text of sources) {
    for (const match of text.matchAll(TITLE_CALL)) {
      const literal = match.groups?.["literal"] ?? "";
      const prefix = leadingTitleRun(literal.slice(1, -1));
      if (prefix !== undefined) {
        found.add(prefix);
      }
    }
  }
  return found;
}

describe("titlePrefixes 与用例标题互为镜像", () => {
  it("名单里没有失效条目：每一项都是某个用例标题的开头", async () => {
    const [configured, inTitles] = [configuredPrefixes(), await prefixesInTitles()];
    const dead = configured.filter((name) => !inTitles.has(name));

    expect(dead, `名单里这些条目已无对应标题，应删掉：${dead.join("、")}`).toStrictEqual([]);
  });

  it("名单没有缺漏：每个大写起头的标题 run 都已登记", async () => {
    const [configured, inTitles] = [new Set(configuredPrefixes()), await prefixesInTitles()];
    const missing = [...inTitles].filter((name) => !configured.has(name));

    expect(
      missing,
      `这些标题前缀不在 titlePrefixes 里，oxlint 会判红；确认是术语后加进名单：${missing.join("、")}`,
    ).toStrictEqual([]);
  });

  it("名单条目都是裸标识符且不重复（基线的 Set 会静默去重，重复写等于以为多了其实没有）", () => {
    const configured = configuredPrefixes();
    const illegal = configured.filter((name) => !BARE_IDENTIFIER.test(name));

    expect(illegal, `这些条目不是裸标识符：${illegal.join("、")}`).toStrictEqual([]);

    const seen = new Set<string>();
    const duplicated = configured.filter((name) =>
      seen.has(name) ? true : (seen.add(name), false),
    );

    expect(duplicated, `名单里重复的条目：${duplicated.join("、")}`).toStrictEqual([]);
  });
});
