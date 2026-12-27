// lib/placeholder.ts —— 宿主侧文案的 `{name}` 占位符插值（唯一一份实现）。
//
// 收编时，六个消费仓各有一份占位符插值实现（`fillTemplate` / `fill` / `format` /
// `renderTemplate`），实现均为正则全文替换并只读取自有属性。当时存在两种语义：
// 占位符没有值时保留原文（两处）或替换为空串（四处）。统一为「保留原文」：写错占位符时
// 可以直接从输出中发现，也不会把一句文案替换成缺主语的残句。
//
// 键名采用「花括号内任意不含花括号的内容」，而不是只认 `\w+`：收编时有一份旧实现
// （quality-gate 的 `renderTemplate`）支持 `{gate.command}` 这类带点的名字，并有测试固定。
// 较宽的键名形态与缺值保留原文的规则兼容：未提供的宽名字保持原样，提供后才替换。
//
// 值按 `String()` 原样插入，不做转义、不做换行归一：注入模型的调用点要自己定界（各包用
// fence/换行包裹不可信值）。原型链上的同名成员（`{constructor}` / `{toString}`）不取——
// 只认自有属性，否则模板里出现 `{toString}` 会把一个函数插进文案。
//
// `undefined` 与「没有这个键」同义，保留占位符原文（渲染成 "undefined" 只会把一句人读的
// 文案变成半句机器话）；**`null` 不是缺失**，按 `String(null)` 渲染成 "null"：它是调用方
// 明确交出来的一个值（`exitCode: number | null` 这种形状很常见），模板字符串里 `${null}`
// 也渲染成 "null"—把两者对齐，才不会让"命令没有退出码"与"模板里少传一个键"看起来一样。

/** 一次插值能接受的值域：字符串、数字、`null`，或缺失（只有 `undefined` 算缺失）。 */
export type PlaceholderValues = Readonly<Record<string, string | number | null | undefined>>;

/**
 * 占位符字形：一层花括号包住任意不含花括号的内容（键名可带点，见文件头）。
 *
 * 回调里的键名取自**第一个位置捕获组**，这是与正则字面量的唯一耦合点：本正则只有
 * `(?<key>…)` 一个捕获组，所以第二个实参就是键名（命名只是为了让正则自身可读）。
 * 曾把它写成「从末尾的 groups 实参取名并判 `typeof key !== "string"`」——`String.replace`
 * 的 groups 在类型上恒为可选，那条判据于是变成一段永远走不到的死分支（覆盖率门禁点名
 * 才暴露）。往这个正则里**加捕获组**时必须同步改 {@link fillPlaceholders} 的签名，
 * 否则键名会静默变成前一组的匹配——这条耦合写在这里，别指望类型检查能发现。
 */
const PLACEHOLDER = /\{(?<key>[^{}]+)\}/gu;

/** 取到的值是否可以插进文案（只有 `undefined` 算缺失，`null` 照实渲染）。 */
function textOf(value: string | number | null | undefined): string | undefined {
  return value === undefined ? undefined : String(value);
}

/**
 * 把 `template` 里的 `{name}` 换成 `values` 对应的值。
 *
 * 未出现在 `values` 自有属性里、或显式传 `undefined` 的占位符**原样留在输出里**
 * （写错占位符时肉眼可见）；`null` 照实渲染成 "null"（它是调用方交出来的值，见文件头）。
 * @param template - 含 `{name}` 占位符的文案模板。
 * @param values - 占位符名 → 值。
 * @returns 插值后的文本。
 */
export function fillPlaceholders(template: string, values: PlaceholderValues): string {
  // 第二个实参就是那个唯一的捕获组（见 PLACEHOLDER 的说明）：按位置取而不是判 groups，
  // 因为 `String.replace` 声明的 groups 恒为可选，判它只会得到一段走不到的分支。
  return template.replaceAll(PLACEHOLDER, (token: string, key: string): string => {
    const value = Object.hasOwn(values, key) ? values[key] : undefined;
    return textOf(value) ?? token;
  });
}
