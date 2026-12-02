/// <reference lib="dom" />
import { useRef } from "react";

/**
 * 每份模块实例一个随机盐，拼进每一个 DOM id。
 *
 * 为什么需要它：card-ui 是**随各插件产物分别打包**的（样式表那段引用计数逻辑正是为「各自
 * 打包的消费者共用一份」而写的），每份副本的计数器都从 0 起，于是两个插件在同一张宿主页面
 * 里渲染设置卡时各产出 `dsu-field-1`、`dsu-tip-1`……文档级 id 重复，`label[for]` 与
 * `aria-describedby` 会指向另一个插件里的控件。加盐之后每份副本的命名空间互不相交。
 *
 * 盐只算一次、且不依赖任何运行期探测：`crypto.randomUUID` 在宿主与测试运行时里都有，
 * 取不到就退回 `Math.random` 的 36 进制尾巴（同进程内多次加载仍然是不同的值）。
 * @returns 8 位左右的随机盐
 */
function makeIdSalt(): string {
  const randomUuid = (globalThis.crypto as { randomUUID?: () => string } | undefined)?.randomUUID;
  if (typeof randomUuid === "function") {
    const uuid = randomUuid.call(globalThis.crypto);
    if (uuid.length > 0) {
      return uuid.slice(0, 8);
    }
  }
  return Math.random().toString(36).slice(2, 10);
}

const ID_SALT = makeIdSalt();

/** 单片模块实例内的自增序号（与 {@link ID_SALT} 一起构成文档级唯一 id）。 */
let sequence = 0;

/** 生成下一个卡片控件 id，形如 `dsu-field-<盐>-<序号>`。 */
export function nextDomId(prefix: string): string {
  sequence += 1;
  return `${prefix}-${ID_SALT}-${sequence}`;
}

/**
 * 组件实例的稳定 DOM id：首次渲染分配，之后历次渲染都是同一个字符串。
 *
 * 为什么不直接在渲染体里调 `nextDomId`：那样每次渲染都换 id，`label[for]`、
 * `aria-describedby`、`aria-errormessage` 与外部的 IDREF 会在下一次渲染后指向空节点。
 * 同一轮渲染内这些引用取自同一个值，所以「立刻错」不会发生——错的是**跨渲染**：
 * 任何把 id 记下来（宿主检查器、消费方自己的 `aria-describedby`、DOM 锚点、
 * 自动化用例）的一方都会在组件重渲染后失去目标。
 *
 * 为什么用 `useRef` 惰性持有、不用 `useState(() => ...)`：消费仓把 `react` 换成轻量 hook
 * 跑组件树时，`useState` 的函数初始值不一定被调用（有的桩直接把初始值当渲染值，于是拿到的
 * 会是函数本身）；`useRef` 的桩要么跨渲染持久，要么每轮新建——后者退化成旧行为，不会比
 * 现在更差。两类桩在消费仓的卡片用例里都有现成例子。
 *
 * 也刻意**不做**「传进来的 hook 是不是真的 useState」这类运行期探测：真 `useState`
 * 会把函数参数当 updater 求值，探测本身就是那个坑。
 * @param prefix - id 前缀（`dsu-tip`、`dsu-field` 这类）
 * @returns 本次实例生命周期内恒定的 id
 */
export function useDomId(prefix: string): string {
  const held = useRef<string | null>(null);
  held.current ??= nextDomId(prefix);
  return held.current;
}
