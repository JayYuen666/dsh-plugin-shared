// test/card-ui-surface.test.ts —— 客户端两个出口（`lib/card-ui.ts` 与 `lib/client-entry.ts`）与
// `lib/card-ui/*.ts` 各模块的一致性判据。
//
// 为什么需要它：`package.json` 已经没有 `./lib/card-ui*` 子路径，`lib/card-ui.ts` 是唯一出口，
// 而 `lib/client-entry.ts` 只是从它再转出一份。子模块新增一个值导出、两个出口都没跟上时，
// 消费方只会在 `import { x } from ".../client"` 那天拿到 undefined——没有任何门禁会因此变红。
// 这份清单不许靠人手维护（手写名单只证「列出来的还在」，证不到「该列的没被漏列」）。

import { readdir } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";

const pkgDir = path.join(import.meta.dirname, "..");
const CARD_UI_DIR = path.join(pkgDir, "lib", "card-ui");

/**
 * 刻意不进两个客户端出口的子模块。每一条都要写明理由——这里不是「忘了转出」的收容所。
 */
const SURFACE_EXEMPT = new Map<string, string>([
  [
    "anchor.ts",
    "CSS anchor 几何判据是 SelectField 的内部实现细节（消费方拿不到锚点名，也拼不出它的 DOM），" +
      "把它摆进公共出口只会锁死这套几何算法的形状。",
  ],
]);

/**
 * 刻意不进公共出口的**单个名字**：`CARD_UI_VERSION_KEY` / `CARD_UI_REFS_KEY` 是注入层记在 style
 * 元素上的两个 `Symbol.for` 键，属于 `ensureCardUiCss` 的内部账本。摆出来只会鼓励外部代码去动它。
 */
const SURFACE_NAME_EXEMPT = new Set(["CARD_UI_REFS_KEY", "CARD_UI_VERSION_KEY"]);

/**
 * `lib/client-entry.ts` 除 card-ui 之外还转出的运行期面（`card-diff` / `record` / `errors` 等）。
 * 它们不来自 `lib/card-ui/*`，反向比对时要先排除，否则这条判据会对着正确实现报红。
 */
const NOT_FROM_CARD_UI = new Set([
  "name",
  "apply",
  "arrayOf",
  "asDisplayText",
  "asText",
  "claimApply",
  "clampInt",
  "diffTouched",
  "effectiveField",
  "errorText",
  "escapeRegExp",
  "fieldOf",
  "formValueEquals",
  "hasOptionalMethods",
  "isRecord",
  "numberBoundsOf",
  "parseOrThrow",
  "raceTimeout",
  "remoteMounterOf",
  "remoteServiceKey",
  "withDraftField",
]);

interface Surface {
  readonly file: string;
  readonly names: readonly string[];
}

interface SurfacedName {
  readonly file: string;
  readonly name: string;
}

/**
 * 动态导入拿模块的具名导出。先落成 `unknown` 再判形状：裸的 `await import(变量)` 在类型上是
 * `any`，直接 `Object.keys` 会把「导入失败返回了怪东西」也算成零导出——那种情况下这条判据
 * 会因为「一个名字都没比到」而判红，但红因指向的是断言而不是导入。
 */
async function namesOf(modulePath: string): Promise<readonly string[]> {
  const loaded: unknown = await import(modulePath);
  if (typeof loaded !== "object" || loaded === null) {
    throw new TypeError(`动态导入 ${modulePath} 没有拿到模块对象（实为 ${typeof loaded}）`);
  }
  return Object.keys(loaded);
}

async function surfaceOf(file: string): Promise<Surface> {
  return { file, names: await namesOf(path.join(CARD_UI_DIR, file)) };
}

/**
 * 正向清单：每个子模块的值导出（去掉刻意豁免的名字）都必须能在两个出口里读到。
 * 只把**缺的那些**拼成字符串返回，交回调用处一次断言——逐条 `expect` 在缺几十个名字时
 * 会刷出一屏「expected false to be true」，而红因其实只有一份。
 */
function missingFrom(
  label: string,
  exported: readonly SurfacedName[],
  available: readonly string[],
): string[] {
  const present = new Set(available);
  return exported
    .filter((entry) => !present.has(entry.name))
    .map((entry) => `${label} 缺 lib/card-ui/${entry.file} 的 ${entry.name}`);
}

async function main(): Promise<void> {
  const entries = await readdir(CARD_UI_DIR);
  const files = entries
    .filter((name) => name.endsWith(".ts"))
    .toSorted((left, right) => left.localeCompare(right));

  // 空集不算通过：整片扫不到模块时这条什么都没量。
  expect(files.length, "lib/card-ui/ 下没扫到任何模块").toBeGreaterThan(0);

  const surfaces = await Promise.all(files.map((file) => surfaceOf(file)));
  const checked = surfaces
    .filter((surface) => !SURFACE_EXEMPT.has(surface.file))
    .flatMap((surface) =>
      surface.names
        .filter((name) => !SURFACE_NAME_EXEMPT.has(name))
        .map((name) => ({ file: surface.file, name })),
    );

  expect(checked.length, "一个值导出都没比到").toBeGreaterThan(0);

  const barrel = await namesOf(path.join(pkgDir, "lib", "card-ui.ts"));
  const client = await namesOf(path.join(pkgDir, "lib", "client-entry.ts"));

  expect(missingFrom("lib/card-ui.ts", checked, barrel)).toStrictEqual([]);
  expect(missingFrom("lib/client-entry.ts", checked, client)).toStrictEqual([]);

  // 反向：两个出口不许比子模块多出名字（多出来的只能是悬空 re-export，消费方会拿到 undefined）。
  const known = new Set(surfaces.flatMap((surface) => surface.names));
  const extras = [
    ["lib/card-ui.ts", barrel],
    ["lib/client-entry.ts", client],
  ] as const;
  for (const [label, exported] of extras) {
    const stray = exported.filter((name) => !known.has(name) && !NOT_FROM_CARD_UI.has(name));

    expect(
      stray,
      `${label} 多出了不是任何 card-ui 子模块导出的名字（悬空 re-export 会让消费方拿到 undefined）`,
    ).toStrictEqual([]);
  }
}

describe("客户端出口面", () => {
  it("card-ui.ts 与 client-entry.ts 都转出了每个子模块的全部值导出", main);
});
