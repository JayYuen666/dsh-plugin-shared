// lib/record.ts —— unknown → Record 的窄化判断与单字段投影。
//
// 为什么值得单点定义：`isRecord` 与 `fieldOf` 在各包里原本是逐字相同的重复定义
// （`&&` 操作数换序的那几处与它们同余——三个子句都是无副作用的类型/相等判定），
// 满足 README「同一份样板在两处以上逐字相同地重复才收录进来」的标准。
// 领域判定（例：某包「缺字段即视为该卡不存在」）不在本文件，留在各插件。

/**
 * 数组守卫：撤销后的 Proxy 上 `Array.isArray` 会抛 TypeError，按「不是数组」处理。
 *
 * 这是 `isRecord` 的配套值守卫：AST 遍历、require 调用收集与前端载荷投影都需要同一份
 * 「数组 vs 记录」判定，不能一处用裸 `Array.isArray`、另一处用 `instanceof`。
 * @param value - 待判定的值
 * @returns 是否为数组
 */
export function isArrayValue(value: unknown): value is readonly unknown[] {
  try {
    return Array.isArray(value);
  } catch {
    // Proxy.revocable 撤销后 typeof 仍是 object，但 Array.isArray 会抛 TypeError。
    return false;
  }
}

/**
 * 未知值 → 数组：非数组一律空表，且不把撤销 Proxy 的异常抛穿。
 *
 * 这是收编时 `unknownArray` 一族（当时四个消费仓各有一份）的唯一实现。
 * 与 `isArrayValue` 的分工：那个回答「是不是数组」，这个回答「不是数组时拿什么继续读」。
 * @param value - 待判定的值
 * @returns 原数组（只读视图），或空表
 */
export function arrayOf(value: unknown): readonly unknown[] {
  return isArrayValue(value) ? value : [];
}

/**
 * 宽口径对象守卫：非 `null`、`typeof object` 且非数组。
 *
 * 它回答的是「能否按 `Record<string, unknown>` 索引读取」，不是「是不是服务」：
 * `Date` / `Map` / 类实例也会通过，函数不会通过。需要能力检查时用 {@link hasMethods}。
 *
 * 刻意不复用 {@link isArrayValue}：后者把撤销后的 Proxy 折成「不是数组」，而本函数需要把
 * 同一个异常折成「不可索引」；若直接取反会得到一个能骗过能力检查的撤销 Proxy。
 */
export function isRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  try {
    return !Array.isArray(value);
  } catch {
    // Proxy.revocable 撤销后 typeof 仍是 object，但 Array.isArray 会抛 TypeError。
    return false;
  }
}

/** 一次成员读取的结果：`failed` 为真表示**读取本身抛错**，而不是「值就是 undefined」。
 *
 * 两者必须分开：`{ get: undefined }` 是「这一位没装」，可以按缺席处理；而读取抛错的
 * 服务连问都问不了，之后 `service.get?.(…)` 一定再抛一次。折成同一个 undefined 会让
 * {@link hasOptionalMethods} 把坏服务判成「有这项能力」。 */
interface MemberRead {
  readonly failed: boolean;
  readonly member: unknown;
}

/** 读一次成员，把抛错折成 `failed` 标记（恶意 getter / Proxy 的 get trap / 撤销的 Proxy）。 */
function readMemberOf(value: object, key: string): MemberRead {
  try {
    return { failed: false, member: Reflect.get(value, key) };
  } catch {
    return { failed: true, member: undefined };
  }
}

/** 沿原型链走到 `null` 的前一站：那是该对象的**内建原型根**。
 *
 *  普通对象是本 realm 的 `Object.prototype`，外来 realm 的对象是**那个 realm** 的
 *  `Object.prototype`。默认成员的身份判定必须按后者算：`isRecord` 明确接受跨 realm 载荷，
 *  而写死本 realm 那一份会让 `hasMethods(runInNewContext("({})"), ["toString"])` 判真——
 *  普通对象于是冒充了服务接口，恰是这条守卫要挡的情形。沿链走而不是 `for..in` / `in`：
 *  只需要「最后一站」，且不能碰中途任何一环的 getter。 */
function prototypeRootOf(value: object): object | null {
  let node = value;
  try {
    for (;;) {
      // 用 `Reflect.getPrototypeOf` 而不是 `Object.getPrototypeOf`：前者在类型上就交回
      // `object | null`（后者是 `any`），于是不必再自带一条「父节点既不是 object 也不是
      // function」的防御判据——那条判据按规范不可达，只会变成一段永远走不到的分支。
      const parent: object | null = Reflect.getPrototypeOf(node);
      if (parent === null) {
        return node;
      }
      node = parent;
    }
  } catch {
    // 原型链上有抛错的 Proxy：拿不到根，交给调用方按「不是默认成员」继续判，不把异常抛穿。
    // 用 `null` 而不是 `undefined` 表示「查无此项」：基线的 `consistent-return` 在
    // `treatUndefinedAsUnspecified` 下把显式 undefined 当成「没返回值」，与成功路径的
    // `object` 冲突；`null` 是明确的缺席值（与 config/oxlint.base.ts 的 attemptResolution 同一条口径）。
    return null;
  }
}

/** 该成员是不是「内建原型根上的默认实现」（普通对象上是 `Object.prototype.toString` 那一个）。
 *
 *  两处守卫共用这一份实现：`hasMethods` 与 `hasOptionalMethods` 逐字重复过同一段判定，
 *  只修一处就会语义漂移（跨 realm 那条漏洞正是这么漏出来的）。 */
function isPrototypeDefaultMember(root: object | null, method: string, member: unknown): boolean {
  if (root === null) {
    return false;
  }
  const read = readMemberOf(root, method);
  return !read.failed && member === read.member;
}

/** 读取抛错时的共同结局：按「该成员取不到」处理（`fieldOf` 与 {@link hasMethods} 用）。 */
function readMember(value: object, key: string): unknown {
  return readMemberOf(value, key).member;
}

/**
 * 服务可用性校验：对象存在，且**本次读取到的每个声明成员都是函数**，同时不是
 * `Object.prototype` 的默认成员。
 *
 * 这是启发式检查，不是可调用性保证：类构造器也是 `function`，直接调用却会抛错；
 * getter 下一次读取可能变成别的值；getter / Proxy trap 执行时也可能有副作用。
 * 它不做试调用，也不承诺“检查通过后调用一定成功”。
 *
 * 空清单不证明任何能力，返回 `false`；只判断「是不是对象」请用 {@link isRecord}。
 *
 * 原型根上的默认成员不算服务实现：`hasMethods({}, ["toString"])` 若照单全收，一个普通对象
 * 就能冒充服务。判断是**身份**——解析到的函数正是**该对象自身原型链根**上的那一个才排除。
 * 根按对象自己算而不是写死本 realm 的 `Object.prototype`：外来 realm 的 `({})` 上读到的是
 * 那个 realm 的 `toString`，与本 realm 那份不是同一个引用，写死会让它冒充成功。所以类/中间
 * 原型上的真实实现（包括对原型成员的重写）照常可识别，cordis 方法挂在原型上的读取不受影响。
 *
 * 两处守卫（本函数与 {@link hasOptionalMethods}）共用同一条私有实现。
 * @param value 待验证的服务候选（来自 `ctx.get(...)` 的 unknown）
 * @param methods 该服务必须读到的函数成员名
 * @returns 本次检查是否通过
 */
export function hasMethods(value: unknown, methods: readonly string[]): boolean {
  if (!isRecord(value) || methods.length === 0) {
    return false;
  }
  // 原型根对整份清单是同一个，循环外算一次：成员读取在热路径上，不必每个名字重走一遍链。
  const root = prototypeRootOf(value);
  for (const method of methods) {
    const read = readMemberOf(value, method);
    if (read.failed) {
      return false;
    }
    const { member } = read;
    if (typeof member !== "function") {
      return false;
    }
    if (isPrototypeDefaultMember(root, method, member)) {
      return false;
    }
  }
  return true;
}

/**
 * 可选服务能力校验：每个声明成员要么缺席，要么是函数；`Object.prototype` 的默认成员不算。
 *
 * 与 {@link hasMethods} 的分工：那个要求每个成员**必须**存在（缺一位就 false），这个允许
 * 成员缺席。工作目录服务、`ctx.get("remote")` 这类「服务可能只装了一半」的读取面用这一版；
 * 缺席交给调用方的值守卫（`service.get?.(...)`）回落，而不是在守卫里判死。
 *
 * 「读取抛错」不算缺席：那是坏掉的服务（撤销的 Proxy、抛错 getter），之后调用它必然
 * 再抛一次，所以按判否处理。原型默认成员的排除与 {@link hasMethods} 共用同一条实现，
 * 判据是「该对象自身原型链根上的同名成员」——跨 realm 的普通对象同样冒充不了。
 *
 * 空清单仍返回 `false`：一份没有声明任何能力的清单不证明任何东西，与 `hasMethods` 同一条
 * 口径。`get` 这类名字不在 `Object.prototype` 上，原型成员排除对它们无影响；保留这一段是
 * 为了 `hasOptionalMethods({}, ["toString"])` 不被普通对象冒充。
 * @param value 待验证的服务候选
 * @param methods 允许缺席、但出现时必须是函数的成员名
 * @returns 本次检查是否通过
 */
export function hasOptionalMethods(value: unknown, methods: readonly string[]): boolean {
  if (!isRecord(value) || methods.length === 0) {
    return false;
  }
  const root = prototypeRootOf(value);
  for (const method of methods) {
    const read = readMemberOf(value, method);
    // 读取抛错不等于「这一位没装」：`{ get: undefined }` 是缺席，读一次就抛的服务连
    // 问都问不了，调用方的 `service.get?.()` 随后必然再抛一次——按「能力不可用」判否，
    // 让上游回落到 header.cwd 那条快照路径。
    if (read.failed) {
      return false;
    }
    const { member } = read;
    if (member !== undefined) {
      if (typeof member !== "function") {
        return false;
      }
      if (isPrototypeDefaultMember(root, method, member)) {
        return false;
      }
    }
  }
  return true;
}

/**
 * 从 `unknown` 投影单个字段；非 `Record` → `undefined`。
 *
 * 读取走原型链（自有键优先）：这是能力检查所需的契约，cordis 服务对象的方法挂在原型上，
 * 不是自有键。读取抛错（恶意 getter / Proxy trap）按「取不到」返回 `undefined`，异常不冒泡。
 *
 * 代价也是契约的一部分：键名为 `__proto__` / `constructor` 时会读到原型成员
 *（`fieldOf({}, "__proto__")` 交回 `Object.prototype`、`fieldOf({}, "constructor")` 交回 `Object`）。
 * 键名来自数据时，调用方应自行限制可接受的键。
 */
export function fieldOf(value: unknown, key: string): unknown {
  // 设计理由只留在源码：value[key] 刻意不做 hasOwn 判定，否则 cordis 服务原型上的方法
  // 会一律判否；具体消费点与回归在 test/record.test.ts。这个注释不应进入 .d.ts。
  return isRecord(value) ? readMember(value, key) : undefined;
}
