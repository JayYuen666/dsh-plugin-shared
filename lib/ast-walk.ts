// lib/ast-walk.ts —— 解析器 AST 的公共结构遍历。
//
// 为什么存在：装饰器判据（decorator-lowering）与 require 调用收集（require-calls）原本各写
// 一份「seen 防环 + 数组递归 + 记录值下钻」的骨架。两份骨架对代理、数组与环的处理一旦漂移，
// 两条构建期判据就会对同一棵 AST 给出不同答案；这里只保留一份。
//
// 只做结构遍历，不依赖 oxc 的具体节点类名：调用方在 visitor 里按字段名判定。
// 遍历用显式栈而不是递归：目标 AST 由任意消费方的源码解析而来，超长的嵌套二元/条件表达式
// 会让递归逐节点占栈帧，超过调用栈上限就是一条 RangeError——栈溢出不是「单个节点读取失败」，
// 兜在节点级 try/catch 里接不住它，整个构建判据会以未捕获异常收场。显式栈只吃堆内存。
// 防环用 `seen`，解析器可能在节点上挂 parent 之类的反向引用。

import { isArrayValue, isRecord } from "./record.ts";

/** 访问一个 AST 记录节点；返回 `true` 表示已得出结论，后续节点不再访问。 */
export type AstVisitor = (node: Record<string, unknown>) => boolean | undefined;

/** 待访问的值。 */
interface ValueStep {
  readonly kind: "value";
  readonly value: unknown;
}

/** 记录节点的成员游标：按 `Object.keys` 的顺序惰性产出下一个兄弟节点。 */
interface MembersStep {
  readonly kind: "members";
  readonly node: Record<string, unknown>;
  readonly keys: Iterator<string>;
}

/** 数组的游标：按下标推进。 */
interface ItemsStep {
  readonly kind: "items";
  readonly node: readonly unknown[];
  readonly next: number;
  readonly length: number;
}

/** 显式栈上的一项：要么是一个待访问的值，要么是「继续产出兄弟节点」的游标。 */
type WalkStep = ValueStep | MembersStep | ItemsStep;

/**
 * 记录节点的成员名序列。
 *
 * `Object.keys` 会触发 Proxy 的 `ownKeys` / `getOwnPropertyDescriptor` trap：活着的 Proxy 上
 * 它们可以抛错（撤销后的 Proxy 早在 {@link isRecord} 那一关就被折成「不是记录」）。读不出成员
 * 名时按「没有成员」处理，与本文件其余读取的口径一致：节点本身仍会被 visitor 看到。
 * @param node - 记录节点
 * @returns 成员名迭代器
 */
function memberKeysOf(node: Record<string, unknown>): Iterator<string> {
  try {
    return Object.keys(node).values();
  } catch {
    return [].values();
  }
}

/**
 * 读记录节点的一个成员。
 *
 * 恶意 getter 或 Proxy 的 `get` trap 抛错时按「取不到」处理——与 `record.ts` 里 `readMember`
 * 的统一口径相同（那一份是模块私有的，为它新增一个公开导出会让 barrel 多一个运行期名字，
 * 所以这里留一份同形的局部实现）。
 *
 * 收尾是单出口而不是 `catch { return undefined; }`：本仓的 `typescript(consistent-return)`
 * 把裸 `return undefined` 当成「无返回值」，与 `return node[key]` 混在同一个函数里会判红。
 * @param node - 记录节点
 * @param key - 成员名
 * @returns 成员值；读取抛错时为 undefined
 */
function memberOf(node: Record<string, unknown>, key: string): unknown {
  let value: unknown;
  try {
    value = node[key];
  } catch {
    // gates-allow: Proxy/getter 读取可能抛错，本函数承诺返回 undefined
    value = undefined;
  }
  return value;
}

/**
 * 数组的 `length`：活着的 Proxy 数组中它是 `get` trap，可以抛错；读不出时按空数组处理。
 * @param value - 数组
 * @returns 长度
 */
function lengthOf(value: readonly unknown[]): number {
  try {
    return value.length;
  } catch {
    return 0;
  }
}

/**
 * 数组的第 index 项：同理，`get` trap 抛错时按「取不到」处理。
 * @param value - 数组
 * @param index - 下标
 * @returns 该项；读取抛错时为 undefined
 */
function itemAt(value: readonly unknown[], index: number): unknown {
  let item: unknown;
  try {
    item = value[index];
  } catch {
    // gates-allow: Proxy/getter 读取可能抛错，本函数承诺返回 undefined
    item = undefined;
  }
  return item;
}

/**
 * 处理一个「值」项：记录节点交给 visitor 并压入成员游标，数组压入下标游标，其余跳过。
 *
 * 撤销后的 Proxy 既不是数组也不是记录，按「无节点」跳过，异常不冒泡。
 * @param pending - 显式栈
 * @param node - 待访问的值
 * @param seen - 已访问对象的集合（防环）
 * @param visit - 记录节点的访问器
 * @returns visitor 是否返回了 true（true 时整次遍历短路）
 */
function enterValue(
  pending: WalkStep[],
  node: unknown,
  seen: Set<object>,
  visit: AstVisitor,
): boolean {
  if (node === null || typeof node !== "object" || seen.has(node)) {
    return false;
  }
  seen.add(node);
  if (isArrayValue(node)) {
    pending.push({ kind: "items", node, next: 0, length: lengthOf(node) });
    return false;
  }
  if (!isRecord(node)) {
    // 撤销后的 Proxy 是唯一能走到这里的对象：typeof 仍报 object，两个守卫都拒绝它。
    return false;
  }
  if (visit(node) === true) {
    return true;
  }
  pending.push({ kind: "members", node, keys: memberKeysOf(node) });
  return false;
}

/**
 * 处理一个游标项：产出下一个兄弟节点（游标与节点一次压栈），游标用尽时什么也不做。
 *
 * 一次 `push` 两个参数而不是连着两次调用：本仓 `unicorn(prefer-single-call)` 把连续两次
 * `push` 判成可以通过一次调用表达的同构写法。压栈顺序决定遍历顺序——后进先出，于是这一项
 * 整棵子树先走完。
 * @param pending - 显式栈
 * @param step - 成员游标或数组游标
 */
function expandCursor(pending: WalkStep[], step: MembersStep | ItemsStep): void {
  if (step.kind === "members") {
    const key = step.keys.next();
    // `done` 在旧版 lib 声明里是 `boolean | undefined`，必须显式比 true：本仓
    // `typescript(strict-boolean-expressions)` 不接受把可空布尔直接放进条件。
    if (key.done === true) {
      return;
    }
    pending.push(step, { kind: "value", value: memberOf(step.node, key.value) });
    return;
  }
  if (step.next >= step.length) {
    return;
  }
  pending.push(
    { ...step, next: step.next + 1 },
    { kind: "value", value: itemAt(step.node, step.next) },
  );
}

/**
 * 遍历 AST：先访问记录节点本身，再按成员顺序下钻；数组逐项下钻。
 *
 * 短路只保证不再访问后续节点：同一个记录节点上，靠后的成员在第一个子节点被访问之前不会
 * 被读取（成员游标是惰性的），所以那之后的 getter 不会执行，也不会因为短路就漏读一次。
 * 每一步的处理拆成 `expandCursor` / `enterValue` 两个单出口函数：本循环只负责「取一项、
 * 交给它、看结论」，既有显式栈（不吃栈帧）又不靠 `continue` 跳步（本仓 `eslint(no-continue)`）。
 * @param ast - 整棵树的根节点；传子树时 `parent` 类反向引用会把遍历带出目标范围
 * @param visit - 记录节点的访问器；返回 true 时短路
 * @returns visitor 是否曾返回 true
 */
export function walkAst(ast: unknown, visit: AstVisitor): boolean {
  const seen = new Set<object>();
  const pending: WalkStep[] = [{ kind: "value", value: ast }];
  for (;;) {
    const step = pending.pop();
    if (step === undefined) {
      return false;
    }
    if (step.kind === "value") {
      if (enterValue(pending, step.value, seen, visit)) {
        return true;
      }
    } else {
      expandCursor(pending, step);
    }
  }
}
