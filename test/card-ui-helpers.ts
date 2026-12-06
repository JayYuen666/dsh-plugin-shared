import { act } from "react";
import type { ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { setTimeout as delay } from "node:timers/promises";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** 挂载后的视图句柄。 */
export interface MountedView {
  container: HTMLDivElement;
  render: (next: ReactElement) => Promise<void>;
  unmount: () => Promise<void>;
}

/** 测试桩：明确的空回调。 */
export function noop(): void {
  /* 有意为空：测试桩。 */
}

/**
 * 挂载一个 React 元素到 happy-dom 容器。
 * @param element - 要渲染的元素
 * @returns 容器、重渲染与卸载函数
 */
export async function mount(element: ReactElement): Promise<MountedView> {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  try {
    await act(async () => {
      root.render(element);
    });
  } catch (error) {
    // 渲染失败时容器已经 append 进 body 了：不在这里撤，失败的容器会留到后续用例里——
    // `document.querySelector` 命中上一次的残骸、`body.children.length` 计数偏大，症状
    // 出现在别的用例上而报错点在 mount。卸载本身也可能抛（React 在错误边界外重抛同一个
    // 异常），所以先吞掉它，再把原始失败抛出去：诊断要指向真正的渲染错误。
    try {
      root.unmount();
    } catch {
      // gates-allow: 卸载失败只保留原始渲染错误，随后重新抛出
      // 有意为空：见上，保留原始渲染错误。
    }
    container.remove();
    throw error;
  }
  return {
    container,
    async render(next: ReactElement): Promise<void> {
      await act(async () => {
        root.render(next);
      });
    },
    async unmount(): Promise<void> {
      // `container.remove()` 放在 finally 里：effect 清理函数抛错、或组件在卸载途中抛错时，
      // React 会把异常穿出 `act`，而容器已经不再需要——留着一个空 div 会让后续用例的
      // 选择器命中残骸。先保证 DOM 干净，再把异常交给调用方判。
      try {
        await act(async () => {
          root.unmount();
        });
      } finally {
        container.remove();
      }
    },
  };
}

/**
 * 取容器内第一个匹配节点的文本。
 * @param container - 容器
 * @param selector - 选择器
 * @returns 文本
 */
export function textOf(container: HTMLElement, selector: string): string {
  const found = container.querySelector(selector);
  // 节点缺失时不能回空串：选择器写错、组件少渲染一个 span，都会让断言沿「文本恰好是空」
  // 的那一侧静默通过，而用例本来要证的往往是「这个值确实被清空了」。区分「没有节点」与
  // 「文本为空」只有抛错这一条路——它把一次静默误绿换成一条点名选择器的失败。
  if (found === null) {
    throw new Error(
      `找不到节点：${selector}（textOf 只读已存在的节点，缺席请用 querySelector 自判）`,
    );
  }
  // 走到这里节点必然存在，`textContent` 在 `Element` 上是 `string`（null 只属于 Document 与
  // Node 的旧形态），再挂一层 `?? ""` 只会让类型守卫报「这条件不可能成立」。
  return found.textContent;
}

/**
 * 在 act 中派发一个事件，让 React 的状态更新生效。
 * @param target - 事件目标
 * @param event - 事件
 */
export async function fire(target: EventTarget, event: Event): Promise<void> {
  await act(async () => {
    target.dispatchEvent(event);
  });
}

/**
 * 触发一次点击。
 * @param element - 目标节点
 */
export async function click(element: Element): Promise<void> {
  await fire(element, new MouseEvent("click", { bubbles: true }));
}

/**
 * 让出一个宏任务，把已排队的 effect / 定时器 / 事件回调放完。
 *
 * 用 `node:timers/promises` 的 `setTimeout` 而不是 `new Promise((resolve) => setTimeout(resolve, 0))`：
 * 后者每出现一次就多一处 `promise(avoid-new)` 与 `eslint(no-promise-executor-return)` 的例外，
 * 而库函数版表达的是同一件事（「等一个宏任务」），不需要任何禁用指令。
 */
export async function settle(): Promise<void> {
  await delay(0);
}

/**
 * 绕开 React 的 value tracker 写入新值并派发 input 事件。
 * @param element - 输入框或文本域
 * @param value - 新值
 */
export async function typeInto(
  element: HTMLInputElement | HTMLTextAreaElement,
  value: string,
): Promise<void> {
  const proto =
    element instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;
  // 取不到原型上的 value setter 时**抛错**，不静默跳过：可选链会把「原型被换掉 / 元素不是
  // 真的 input」这一态变成「值没写进去但 input 事件照发」，用例于是在断言一个从未改变的
  // 值——失败点落在断言上，而不是夹具上。
  // 用 Reflect.get 取而不是 `descriptor?.set`：首尾两条（属性访问式的方法引用）会撞本仓
  // typescript(unbound-method)，而那一位在这里恰恰是**要**拿去 `.call(element)` 绑定的。
  const setter = Reflect.get(Object.getOwnPropertyDescriptor(proto, "value") ?? {}, "set") as
    | ((this: HTMLInputElement | HTMLTextAreaElement, value: string) => void)
    | undefined;
  if (setter === undefined) {
    throw new Error(
      `写不进值：${proto.constructor.name}.prototype 上没有 value setter（元素可能不是真的输入框）`,
    );
  }
  setter.call(element, value);
  await fire(element, new Event("input", { bubbles: true }));
}
