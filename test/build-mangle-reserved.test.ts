import assert from "node:assert/strict";
import { describe, it } from "vitest";
import { rolldown } from "rolldown";
import { minifyOptionOf } from "../lib/build-artifacts.ts";
import type { MinifyOption } from "../lib/build-artifacts.ts";

/**
 * 真 rolldown 的回归靶：`mangle.reserved` 必须让形参名原样留下。
 *
 * 这条不能只靠 stub 断言「对象被透传」——那只能证明我们把键交出去了，证明不了 rolldown
 * 认这个键。Typert 网关在没有 strict 定义时按 `Function.prototype.toString` 读形参名当
 * 参数键，所以名字一旦被压，设置卡写路径会在真宿主里 `gateway/arguments-invalid`，而构建
 * 与全部门禁都是绿的。对照组不列 `reserved`，用来证明 mangle 确实生效、上一条不是空转。
 */
const SOURCE = `export class S {
  installPack(request) { return request.name; }
  helper(value) { return value + 1; }
}`;

/** 用当期 rolldown 压一份源码，返回产物文本。 */
async function buildMinified(minify: MinifyOption): Promise<string> {
  const bundle = await rolldown({
    input: "virtual",
    plugins: [
      {
        name: "virtual",
        resolveId: (id) => (id === "virtual" ? id : null),
        load: (id) => (id === "virtual" ? SOURCE : null),
      },
    ],
  });
  try {
    const { minify: forwarded } = minifyOptionOf(minify);
    const { output } = await bundle.generate({
      format: "esm",
      ...(forwarded === undefined ? {} : { minify: forwarded }),
    });
    const chunk = output.find((item) => item.type === "chunk");
    assert.ok(chunk !== undefined, "fixture 应产出一个 chunk");
    return chunk.code;
  } finally {
    await bundle.close();
  }
}

describe("mangle.reserved 保住 Typert wire 名", () => {
  it("列进 reserved 的形参名原样保留，其余标识符照压", async () => {
    const code = await buildMinified({ compress: true, mangle: { reserved: ["request"] } });
    assert.match(code, /installPack\(request\)/u, "被 reserved 点名的形参必须保持原名");
    assert.match(code, /request\.name/u, "函数体里对它的引用同样保持原名");
    // 同文件里没被点名的形参被压掉，说明这一档确实在 mangle，而不是整档没开。
    assert.doesNotMatch(code, /helper\(value\)/u, "未列 reserved 的形参应被压成短名");
  });

  it("不列 reserved 时形参名会被压掉（对照，证明上一条不是空转）", async () => {
    const code = await buildMinified({ compress: true, mangle: true });
    assert.doesNotMatch(code, /installPack\(request\)/u, "裸 mangle 必须压掉形参名");
    assert.match(code, /installPack\([A-Za-z$_]\)/u, "形参应变成单字母");
  });
});
