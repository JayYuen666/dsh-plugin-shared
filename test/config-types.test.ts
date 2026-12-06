// test/config-types.test.ts —— 配置面的声明产物必须逐份落盘。
//
// 为什么要有：`tsconfig.build.config.json` 把 `config/**/*.ts` 的声明发到 `dist/types/`，
// 其中 `vitest.base.ts` 运行期 import 了 `lib/gates/coverage-{scope,marker}.ts`，于是这两份
// 依赖的声明也会被带进 `dist/types/lib/gates/`。它们不在 `package.json` 的 exports 里，
// 但少了就会让 `dist/types/config/vitest.base.d.ts` 在「声明里出现这些类型」的那天变成悬空引用。
// 这里断言入口声明含预期导出，且两份依赖声明确实随构建落盘；缺失时点名先跑 build-config。
import { describe, it } from "vitest";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";

const pkgDir = path.resolve(import.meta.dirname, "..");
const typesDir = path.join(pkgDir, "dist", "types");
const configTypes = path.join(typesDir, "config", "vitest.base.d.ts");
const gatesDir = path.join(typesDir, "lib", "gates");

describe("config 声明产物", () => {
  it("入口声明与 gates 依赖声明逐份落盘", () => {
    const source = readFileSync(configTypes, "utf8");
    assert.match(source, /definePackageConfig/u);
    assert.match(source, /COVERAGE_EXCLUDES/u);

    const emitted = readdirSync(gatesDir);
    for (const name of ["coverage-scope.d.ts", "coverage-marker.d.ts"]) {
      assert.ok(
        emitted.includes(name),
        `dist/types/lib/gates/${name} 缺失：先跑 node build-config.mjs`,
      );
      const declaration = readFileSync(path.join(gatesDir, name), "utf8");
      assert.ok(declaration.length > 0, `dist/types/lib/gates/${name} 是空文件`);
      assert.match(declaration, /export declare/u);
    }
  });
});
