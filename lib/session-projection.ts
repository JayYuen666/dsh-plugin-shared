// lib/session-projection.ts —— `ctx.sessionProjections` 新旧两代注册协议的判别件。
//
// 收编标准见 README「逐字相同是收录标准」：三个单元此前在 dsh-danger-guard 与
// dsh-session-rescue 的 projection-reader 里逐字相同（md5 一致，含注释），判序
// （先判 handle 后判 disposer）也逐字一致——判序是两份注释各自强调的承重点：把
// 可调用性同时当成 handle 的排除条件时，一份「可调用 + 带 stateOf/dispose」的合成值
// 会按旧协议（disposer）那一支处理，去调注册表上已弃用的双参 `stateOf(session, key)`，
// 读错来源且不报错。
//
// 两仓的挂载主体（发布/撤下/卸载收尾）**不在**收编范围：danger-guard 全 fail-open
// （register 抛错退回日志扫描），session-rescue 全 fail-fast（抛给调用方）——失败语义
// 相反，正是收录标准点名的「留在原地」情形。
//
// ⚠ 只经 `./tool` 取用，不进根 barrel：消费方只有两个，进 barrel 只会让其余运行期
// 消费方为它多一次导入。

/** 新版注册的结果：可读、可释放。 */
export interface ProjectionHandle {
  readonly stateOf: (session: unknown) => unknown;
  readonly dispose: () => Promise<void> | undefined;
}

/**
 * 读一个方法位，读不到时回 `undefined`。
 *
 * 为什么不直接点号：宿主把 handle 的 `stateOf` / `dispose` 做成惰性 getter 或来自带 `get`
 * 陷阱的 Proxy 时（未注册、已释放两个窗口里都可能），读属性本身就会抛。判别件的契约是
 * 「都判不上就交回 null」，让一次属性读取把 fail-open 调用方变成崩溃，方向正好相反。
 * @param value 已确认是对象或函数的候选值
 * @param key 要探测的方法位
 * @returns 该位的值；读取抛错时为 `undefined`
 */
function memberOf(value: object, key: "stateOf" | "dispose"): unknown {
  // 单出口：`consistent-return` 的 `treatUndefinedAsUnspecified` 会把 catch 里的
  // `return undefined` 读成「这条路径没有返回值」，与成功路径的 `unknown` 冲突。
  let member: unknown;
  try {
    member = Reflect.get(value, key);
  } catch {
    // gates-allow: Reflect.get 可能被 Proxy 抛错，按成员缺席处理
    member = undefined;
  }
  return member;
}

/** 新版注册的结果：可读、可释放。判据只看这两位方法在不在，**不看可调用性**——宿主当前的
 *  handle 是对象，但可调用性本是旧协议（disposer）的唯一判据，把它同时当成排除条件时，
 *  一份「可调用 + 带 stateOf/dispose」的合成值会被当成旧协议的 disposer，去调注册表上已弃用的
 *  `stateOf(session, key)`，读错来源且不报错。 */
export const isProjectionHandle = (value: unknown): value is ProjectionHandle => {
  if (value === null || (typeof value !== "object" && typeof value !== "function")) {
    return false;
  }
  return (
    typeof memberOf(value, "stateOf") === "function" &&
    typeof memberOf(value, "dispose") === "function"
  );
};

/**
 * 旧版注册的结果就是 disposer 本身。
 *
 * 判据是「可调用**且**不像新版 handle」：只看 `typeof === "function"` 时，一份
 * 「可调用 + 带 stateOf/dispose」的合成值会被单独调用本谓词的消费方当成旧协议，
 * 去调注册表上已弃用的双参 `stateOf(session, key)`——那正是文件头点名的坑，而本谓词
 * 既然单独导出，就不能把这条防线只留在 `discriminateProjection` 里。
 *
 * 收窄到零参函数只是书写便利：TS 无法表达元数，class 构造器与带参函数同样能通过
 * `typeof === "function"`。调用方按零参调用是它自己的契约。
 */
export const isDisposer = (value: unknown): value is () => void =>
  typeof value === "function" && !isProjectionHandle(value);

/**
 * 按两仓逐字一致的判序分派注册结果：先 handle 后 disposer，都判不上交回 null。
 * `null` 的处置是各仓自己的失败策略（fail-open / fail-fast），本模块不代答。
 */
export function discriminateProjection(value: unknown): "handle" | "disposer" | null {
  if (isProjectionHandle(value)) {
    return "handle";
  }
  if (isDisposer(value)) {
    return "disposer";
  }
  return null;
}
