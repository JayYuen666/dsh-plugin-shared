// lib/remote-marker.ts —— 标准装饰器的**程序化调用**：把 `@Remote("x")` 的标记打到类原型上，
// 源码因此不必引装饰器语法，消费方的构建与测试两条流水线都不必挂装饰器降级插件。
//
// 为什么值得单点定义：`markRemote` 此前在五个仓各有一份逐字或近逐字副本（剥注释后 md5 相同）。
// dsh-lesson-loop / dsh-scrapling / dsh-dir-prep-organize / dsh-session-rescue / dsh-ocr-review
// 都改从这里取用，dsh-quality-gate 现在也走这一份；dsh-danger-guard / dsh-rtk / dsh-zvec-grep
// 走真装饰器语法（build-host 的 decorator-lowering 流水线）。五份历史副本只剩这里一份。
//
// 为什么是程序化调用而不是装饰器语法：`@Remote` 的全部作用就是往类原型写一枚描述符，而标准
// 装饰器语法需要一条 tsc 降级流水线（每个文件一次 tsc 子进程）。走程序化调用的消费方不需要
// 那条流水线，也不需要在 vitest.config.ts 里换掉 `definePackageConfig`。两者等价：这里
// `Reflect.apply` 的就是同一个 decorator 函数，落到同一个原型上。
//
// ⚠ 值导入：`Remote` 是个**函数**（不是纯类型），所以本模块的外部依赖落 peer（optional）而不是
// dependencies —— `dependencies` 由 test/publish-manifest.test.ts 钉着，插件运行期的宿主包一律
// 走 peer。产物里保持**裸说明符**（shared 的 build-host.mjs 按 dependencies ∪ peerDependencies
// 外部化），由消费方自己声明的那一份满足。
//
// ⚠ 只经 `./tool` 取用，**不进根 barrel**：根 barrel 的消费方不都需要 typert，把 typert 塞进
// barrel 等于逼只取根入口的宿主解析一枚用不到的包。

import { Remote } from "@deepseek-ai/dsh-typert-protocol";

/**
 * 把 {@link Remote} 的标记程序化地打到 `prototype[methodName]` 上。
 *
 * 官方 `Remote` 的运行时只读 `name` / `private` / `static` 与 `addInitializer`（TC39 的
 * `access` 与 `metadata` 它一概不读），故这里只给这四位到底。初始器只做
 * `Object.getPrototypeOf(this)` 后落标记，所以用原型造一枚替身实例即可。
 *
 * `Reflect.apply` 让装饰器工厂保持未类型化的调用签名 —— `Remote(name)` 的类型是
 * `RemoteMethodDecorator`，它要求第二个参数是真 `ClassMethodDecoratorContext`，而这里喂的是
 * 同形状的手写对象（平台类型不可构造）。
 * @param prototype - 目标类原型（`X.prototype`）
 * @param methodName - 要标记的实例方法名
 */
export function markRemote(prototype: object, methodName: string): void {
  const context = {
    kind: "method",
    name: methodName,
    static: false,
    private: false,
    addInitializer: (initializer: (this: unknown) => void): void => {
      Reflect.apply(initializer, Object.create(prototype), []);
    },
  };
  // `Remote` 的大写开头来自官方的装饰器工厂命名，而它的调用位置是「工厂 + 立即调用」而不是
  // 构造调用：写 `new Remote(…)` 会拿不到装饰器函数。转成本地小写别名再调一次，既保留官方
  // 命名（类型导出仍叫 `Remote`），又不触发 `eslint/new-cap`——那一条无法分辨「大写工厂」与
  // 「构造函数」，给它加一行禁用指令等于让下一个人以为这里真有问题。
  const remoteFactory = Remote;
  const decorate = remoteFactory(methodName);
  // 只取**自有**属性的值，不走 `Reflect.get`：后者沿原型链读，且会把原型上同名的 getter
  // 以 `this = prototype` 执行一遍——标一个方法名就触发别人 getter 的副作用不是本函数的语义。
  // 方法不在自有属性上（例如标在继承来的方法名上）时交回 undefined，官方 `Remote` 对非函数
  // 输入的行为就是「照样标记」，与调用一个尚未实现的方法名同一条口径。
  // 描述符的 `value` 位在类型上是 `any`（`PropertyDescriptor` 的 lib 声明），落成局部量前先
  // 收窄成 `unknown`：装饰器工厂本来就要一个未类型化的值，而 `any` 会顺着 `markRemote` 的
  // 出口污染调用方（基线的 `no-unsafe-assignment` 正是拦这个）。
  const descriptor: PropertyDescriptor | undefined = Object.getOwnPropertyDescriptor(
    prototype,
    methodName,
  );
  const method: unknown = descriptor?.value;
  Reflect.apply(decorate, undefined, [method, context]);
}
