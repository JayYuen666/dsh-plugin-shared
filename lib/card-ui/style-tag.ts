import { CARD_UI_CSS } from "./styles.ts";

/** 统一设置卡样式在宿主文档里的固定 id。 */
export const CARD_UI_STYLE_ID = "dsh-card-ui-css";

/** 旧版插件用固定 id 占住 `#dsh-card-ui-css` 时，当前版本的样式改注入这个 id。
 *  不替换旧元素：旧插件的 disposer 只摘自己那份，两代样式共存时由双类名选择器决定胜者。 */
export const CARD_UI_OVERRIDE_STYLE_ID = "dsh-card-ui-css-override";

/** 样式内容版本。`CARD_UI_CSS` 发生需要压过旧样式表的变化时递增；0 表示旧版未标记。
 *
 *  之所以是**整数**：这个值要与其它 bundle 写进 style 元素上的标记比较大小，而小数版本号有
 *  一个静默失效——`3.10` 与 `3.1` 在 IEEE-754 下相等，维护者按「3.1 → 3.10」的习惯递增时
 *  版本不会变大，旧正文会被当成当前版本继续用，正好是这条标记要防的那种失效。
 *  递增规则沿用整数序号（3.1 那条对应 4），每次内容变化 +1 即可。 */
export const CARD_UI_CSS_VERSION = 4;

/** 版本写在 style 元素上，跨 bundle 共享；同一个 style 元素只保留最高版本的正文。 */
export const CARD_UI_VERSION_KEY = Symbol.for("@jayyuen66/dsh-plugin-shared/card-ui-css/version");

/** 引用计数写在 style 元素自己身上。消费方的 `client.js` 把 `@jayyuen66/dsh-plugin-shared/client`
 *  外置成宿主供应行，正常只有一份模块实例；但内联了自己那份 shared 的旧产物、或两代版本
 *  同时在场的页面，模块级变量并不共享——DOM 元素是唯一可靠的共享判定面。 */
export const CARD_UI_REFS_KEY = Symbol.for("@jayyuen66/dsh-plugin-shared/card-ui-css/refs");

/** 本模块注入样式所需的 document 面。 */
export interface CardUiDocument {
  readonly querySelector: (selector: string) => unknown;
  readonly createElement: (tag: string) => CardUiStyleTag;
  readonly head: { readonly append: (node: CardUiStyleTag) => void };
}

/** 注入的 style 元素：只需要设 id 与正文，以及摘掉自己。 */
export interface CardUiStyleTag {
  id: string;
  textContent: string | null;
  remove: () => void;
}

/** 某个 id 在文档里的三种状态：缺席、是可操作的 style 元素、被外部元素占着。 */
type Slot =
  | { readonly state: "absent" }
  | { readonly state: "foreign" }
  | { readonly state: "tag"; readonly tag: CardUiStyleTag };

function noop(): void {
  // 没有可操作的 document，或这段样式不归本 helper 管。
}

function isCardUiDocument(value: unknown): value is CardUiDocument {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const head: unknown = Reflect.get(value, "head");
  return (
    typeof Reflect.get(value, "querySelector") === "function" &&
    typeof Reflect.get(value, "createElement") === "function" &&
    typeof head === "object" &&
    head !== null &&
    typeof Reflect.get(head, "append") === "function"
  );
}

function activeDocument(doc: unknown): CardUiDocument | undefined {
  if (doc !== undefined) {
    return isCardUiDocument(doc) ? doc : undefined;
  }
  const candidate: unknown = typeof document === "undefined" ? undefined : document;
  return isCardUiDocument(candidate) ? candidate : undefined;
}

function isStyleTag(value: unknown): value is CardUiStyleTag {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof Reflect.get(value, "remove") === "function"
  );
}

function slotOf(target: CardUiDocument, id: string): Slot {
  const found: unknown = target.querySelector(`#${id}`);
  if (found === null || found === undefined) {
    return { state: "absent" };
  }
  return isStyleTag(found) ? { state: "tag", tag: found } : { state: "foreign" };
}

function versionOf(tag: object): number {
  const value: unknown = Reflect.get(tag, CARD_UI_VERSION_KEY);
  return typeof value === "number" && value > 0 ? value : 0;
}

function setVersion(tag: object, version: number): void {
  Reflect.set(tag, CARD_UI_VERSION_KEY, version);
}

function refsOf(tag: object): number {
  const value: unknown = Reflect.get(tag, CARD_UI_REFS_KEY);
  return typeof value === "number" && value > 0 ? value : 0;
}

/** 把正文与版本抬到当前这一代（只升不降）。 */
function upgrade(tag: CardUiStyleTag): void {
  tag.textContent = CARD_UI_CSS;
  setVersion(tag, CARD_UI_CSS_VERSION);
}

function createTag(doc: CardUiDocument, id: string): CardUiStyleTag {
  const tag = doc.createElement("style");
  tag.id = id;
  upgrade(tag);
  doc.head.append(tag);
  return tag;
}

function makeDisposer(tag: CardUiStyleTag): () => void {
  let released = false;
  return (): void => {
    if (released) {
      return;
    }
    released = true;
    const refs = refsOf(tag);
    if (refs <= 1) {
      Reflect.deleteProperty(tag, CARD_UI_REFS_KEY);
      tag.remove();
      return;
    }
    Reflect.set(tag, CARD_UI_REFS_KEY, refs - 1);
  };
}

/** 共享一份已存在的 style 元素：认领与否只看它有没有本 helper 写的引用计数。
 *
 *  `refs === 0` 是**外来元素**（另一份插件注入的、或旧产物留下的）：正文落后就升级到当前这一代，
 *  但不认领——它的生命周期归注入方，摘掉会让别人的卡片失去样式。
 *  归属判定刻意与版本号无关：同一份元素不能「版本新时算外人、版本旧时算自己的」。
 * @param tag - 已存在的 style 元素
 * @returns 释放本次引用；外来元素返回空操作
 */
function adopt(tag: CardUiStyleTag): () => void {
  if (versionOf(tag) < CARD_UI_CSS_VERSION) {
    upgrade(tag);
  }
  const refs = refsOf(tag);
  if (refs === 0) {
    return noop;
  }
  Reflect.set(tag, CARD_UI_REFS_KEY, refs + 1);
  return makeDisposer(tag);
}

/**
 * 向文档注入统一的设置卡样式，重复调用只保留一个 style 元素。
 *
 * 为什么计数不在模块里：正常情况下消费方把 shared 外部化、由宿主模块表共用一份；但旧产物
 * 或特殊打包形态可能各自内联一份，模块级变量不跨 bundle 共享。style 元素本身才是所有副本
 * 都能看到的判定面。
 *
 * 旧版插件可能先占住固定 id `#dsh-card-ui-css`，而那一代 CSS 里还有不透明底色。
 * 所以已有同 id 元素时不能只看 id：版本低于当前就说明它是旧一代，当前版本要另注入一份
 * `#dsh-card-ui-css-override`，两代共存，靠样式里的双类名选择器压过旧规则。
 * 旧元素不认领也不移除——它可能由另一份插件或旧版本注入，摘掉会让别人的卡片失去样式。
 *
 * 覆盖样式带内容版本：任何一份新 bundle 只把正文升级到更高版本，不会被后来加载的
 * 旧版本 bundle 降级；引用计数仍然按 style 元素共享，最后一个引用释放时才移除。
 * `CARD_UI_CSS` 变化时必须同步递增 `CARD_UI_CSS_VERSION`，否则版本相同的旧正文会被当成当前版本。
 *
 * 固定 id 缺席时先回头看覆盖元素：旧插件卸载会摘掉它自己占的那份固定 id，而本 helper 之前
 * 注入的覆盖元素还在页面上——此时再建一份固定 id 就是两份内容相同的样式表、两份互不相干的
 * 引用计数。复用已有覆盖元素是这条路径上唯一的正确选择。
 * @param doc - 宿主文档；缺省用全局 document，Node 环境下没有文档时返回空操作
 * @returns 释放本次引用；最后一个引用释放时移除本 helper 管理的 style 元素
 */
export function ensureCardUiCss(doc?: unknown): () => void {
  const target = activeDocument(doc);
  if (target === undefined) {
    return noop;
  }
  const primary = slotOf(target, CARD_UI_STYLE_ID);
  if (primary.state === "foreign") {
    // 固定 id 被一个不是 style 元素的物件占着：插什么都压不过它，也不该往同一 id 上再塞一份。
    return noop;
  }
  if (primary.state === "tag" && versionOf(primary.tag) >= CARD_UI_CSS_VERSION) {
    // 页面上已经是当前或更高版本的样式：不回退，也不另插一份。
    return adopt(primary.tag);
  }
  const override = slotOf(target, CARD_UI_OVERRIDE_STYLE_ID);
  if (override.state === "foreign") {
    return noop;
  }
  if (override.state === "tag") {
    return adopt(override.tag);
  }
  // 两个 id 都没被可操作的元素占着：固定 id 还空着就建固定 id，被旧样式占着就建覆盖元素。
  const tag = createTag(
    target,
    primary.state === "tag" ? CARD_UI_OVERRIDE_STYLE_ID : CARD_UI_STYLE_ID,
  );
  Reflect.set(tag, CARD_UI_REFS_KEY, 1);
  return makeDisposer(tag);
}
