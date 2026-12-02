// test/raw-throw.ts —— 「刻意抛出非 Error 值」的测试支撑。
//
// `typescript/only-throw-error` 与 `eslint/no-throw-literal` 要拦的是「手滑抛了个裸值」；
// 而在这些用例里，抛裸值本身才是被测形状（被测函数必须看到原样的非 Error 拒绝值）。
// 把这一句 throw 收进一个函数体之后，规则的对象（调用点上的 throw 语句）不再出现，
// 用例里也就不用逐处挂禁用指令。

/**
 * 抛出一个不是 Error 的值。
 *
 * 唯一用途是测试「被测方拿到非 Error 拒绝值时会怎么处理」；业务代码不该引用它。
 * @param value - 原样抛出的值（字符串、`{ code }` 对象、环引用对象等）
 */
export function throwRaw(value: unknown): never {
  throw value;
}
