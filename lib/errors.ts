// lib/errors.ts —— 把 `unknown` 的错误归一成界面可显示的文本。
//
// 语义对齐官方 `@deepseek-ai/dsh-llm` 的 `errorChain`，但本地实现而不依赖它。
// 不依赖的理由是实测的，不是偏好：本文件的调用点包含客户端部分，而宿主把 dsh-llm
// 整包拖进浏览器产物时，rolldown 在 platform:"browser" 下即便强制 moduleSideEffects:false
// 也仍是数百 KB 的浏览器产物（zod 与 schemastery 占其中大头），
// 且残留一个浏览器解析不了的 node:module；改成动态 import 只是把它推迟成同样大的异步块。
// 官方自己也不这么做——packages/client/* 对 dsh-llm 一律 import type，零值导入。
//
// 下面这几条**就是官方 `errorChain` 自己的语义**，本文件逐条对齐（packages/llm/llm/src/error.ts
// 的同名函数，与这里的 render 逐行同构）。写成"相对『单层 message』多出的"会误导：读的人会
// 以为上游缺这五条能力，于是既不查官方件，也不推动上游统一。
//   1. cause 链：`new Error("外", { cause: inner })` 渲染成 "外: 内"；
//   2. AggregateError 的成员以 `[e1; e2]` 附在 message 之后；
//   3. message 为空串时回退 Error.name，否则界面只拿到一个空字符串；
//   4. 非 Error 但带可读 message 属性的值取该属性，不靠 instanceof——跨 realm 的 Error
//      正是这种形状，此时 instanceof 恒为 false。**这改变了跨 realm 的渲染**：
//      另一个 realm 造的 Error 从 "Error: boom" 变成 "boom"。
//   5. 恶意的 getter 或 toString 抛错时改用占位文本，绝不把异常从这里抛出去。
//
// 收录依据：本仓多个包里逐字相同的 messageOf/errorText 各有一份实现。
// 刻意不含三处行为不同的实现，它们的回退值就是各自语义，合并即改行为：
//   quality-gate/host.ts 的 messageOf —— 非 Error 走 "unknown error"，不是 String(error)；
//   ctx-observe/host.ts 的 describeError —— 多一层 try，防 String() 自己抛；
//   session-rescue/host.ts 的 errorText —— 同名但读 message 的方式不同，不吃 instanceof。
//
// 本文件不碰文件、不读环境变量、不发外部请求。

import { fieldOf } from "./record.ts";

/** message 与 name 都读不出内容时的最后回退：至少让界面拿到一个字面量标题。 */
const FALLBACK_ERROR_NAME = "Error";

/** 单次渲染允许展开的帧数上限。
 *
 *  为什么需要：`new AggregateError([shared, shared], …)` 叠 n 层时，同一个子树会在每条支路上
 *  被完整渲染一遍，节点数是 2^n——一个自动聚合出来的错误树就能把 `errorText` 变成耗时与内存
 *  炸弹，而它的调用点全在 catch 之后的界面通知与日志路径上。环检测（`seen`）挡不住这个：
 *  菱形共享的每一层都不是环。这里只限流、不缓存渲染结果——缓存会让「某个对象在某条路径上
 *  已被环检测截短」的结果漏给另一条本可以完整展开的路径，正确性比省几次遍历更要紧。 */
const MAX_RENDERED_FRAMES = 4096;

/** 超过帧数上限之后每一帧的文本。点名是截断，不让读者把半棵树当成完整错因。 */
const TRUNCATED_FRAME = "<更多 cause 已省略>";

/** 渲染一帧要用的三位：标题、聚合成员、cause。三者都只在这里各读一次。 */
interface ErrorFrame {
  readonly title: string;
  readonly members: unknown;
  readonly cause: unknown;
}

/** 一次 `errorText` 调用的状态：环检测集合 + 剩余可展开帧数。 */
interface RenderState {
  readonly seen: Set<unknown>;
  remaining: number;
}

/** 帧标题：`message` 非空就用它，否则回退 `name`，两者都空再回退字面量。
 *
 *  三层而不是两层：子类把 `name` 置空、或运行时取不到 `name` 都很常见，只做
 *  「message 空 → name」会渲染出空串（或 "undefined"），正是文件头第 3 条要避免的形态。
 *  `name` 不是字符串时同样走字面量——那时它已经是坏数据，不该被拼进界面文本。
 */
function errorTitleOf(message: unknown, name: unknown): string {
  if (typeof message === "string" && message !== "") {
    return message;
  }
  return typeof name === "string" && name !== "" ? name : FALLBACK_ERROR_NAME;
}

/** 取对象**自有**的 message 属性；不是可读字符串则回 undefined。 */
function ownMessage(value: object): string | undefined {
  const descriptor = Object.getOwnPropertyDescriptor(value, "message");
  // 单一 return：本仓 lint 开了 consistent-return 且 treatUndefinedAsUnspecified，
  // 与带值 return 混写的 `return undefined` 会被判定失败。
  return descriptor !== undefined && "value" in descriptor && typeof descriptor.value === "string"
    ? descriptor.value
    : undefined;
}

/** 把一个值读成 Error 帧；读不成（原始值、不带 message 的普通对象）时回 null，交给 `String()`。
 *
 *  **跨 realm 的 Error 也走这一支**（`instanceof` 恒为 false）：按「自有 message + 可选
 *  cause / errors」的形状认帧，而不是直接 `String()`。第 4 条语义之所以不在这里提前 return，
 *  是因为提前 return 会让第 1、2 条（cause 链、AggregateError 成员）在 vm / worker / iframe
 *  抛出的错误上整条失效——那恰好是第 4 条要覆盖的场景。
 *
 *  识别门槛是「有可读标题或有聚合成员」：只看 cause 会让每个 `{ cause: x }` 形状的普通数据
 *  都被当成错误帧，从而改掉「普通对象按 String() 渲染」这条既有语义。
 */
function frameOf(value: unknown): ErrorFrame | null {
  if (typeof value !== "object" || value === null) {
    return null;
  }
  if (value instanceof Error) {
    // 每个属性**只读一次**：`message` / `name` / `cause` / `errors` 都可能是 getter 或
    // Proxy trap，同一表达式里读两遍既可能返回不同值（判定与渲染脱钩），也可能第二遍抛错，
    // 让整帧退化成 `<unrenderable value>`——外层 message 明明可读却被一并丢掉。
    const message: unknown = value.message;
    const name: unknown = value.name;
    // `AggregateError` 是 ES2021 才进全局的：裸引用它会在没有该全局的环境里抛
    // ReferenceError，而外层 catch 会把它变成 `<unrenderable value>`——整条 message 一起丢掉。
    const members: unknown =
      typeof globalThis.AggregateError === "function" && value instanceof AggregateError
        ? value.errors
        : undefined;
    const cause: unknown = value.cause;
    return { title: errorTitleOf(message, name), members, cause };
  }
  // 非本 realm 的错误：经 `fieldOf` 读——那条路径把恶意 getter / Proxy trap 的抛错折成「取不到」。
  const owned = ownMessage(value);
  const members: unknown = fieldOf(value, "errors");
  const hasMembers = Array.isArray(members) && members.length > 0;
  if ((owned === undefined || owned === "") && !hasMembers) {
    return null;
  }
  return {
    title: errorTitleOf(owned, fieldOf(value, "name")),
    members,
    cause: fieldOf(value, "cause"),
  };
}

/** 渲染一个值，沿 cause 链递归；环上回访改用占位文本，超出帧数上限改用截断文本。 */
function render(value: unknown, state: RenderState): string {
  if (state.seen.has(value)) {
    return "<circular cause>";
  }
  state.seen.add(value);
  try {
    const frame = frameOf(value);
    if (frame === null) {
      // 原始值、以及不带 message/cause/errors 的普通对象：交给它们的 toString，
      // 抛错由下面的 catch 收口。
      return String(value);
    }
    if (state.remaining <= 0) {
      return TRUNCATED_FRAME;
    }
    state.remaining -= 1;
    const { title, members, cause } = frame;
    const memberText =
      Array.isArray(members) && members.length > 0
        ? ` [${members.map((member) => render(member, state)).join("; ")}]`
        : "";
    const causeText = cause === undefined || cause === null ? "" : render(cause, state);
    // 包装层常写成 new Error(String(cause), { cause })，把 cause 再渲染一遍只会重复内容。
    const suffix = causeText === "" || causeText === title ? "" : `: ${causeText}`;
    return `${title}${memberText}${suffix}`;
  } catch {
    // 恶意的 toString、message/name/cause/errors getter：这份文本要进界面通知与日志，
    // 任何异常都不能从这里抛出。内层帧各自捕获自己的抛错，只把出错的那一节变成占位文本。
    return "<unrenderable value>";
  } finally {
    // 只删当前这一节：菱形共享的同一个 cause 在另一条支路上仍能被完整渲染。
    state.seen.delete(value);
  }
}

/**
 * 把捕获到的值渲染成一段人读文本。
 * `Error` 取 message（空串时回退 name）并接上 cause 链；`AggregateError` 附上成员；
 * 非 Error 但带可读 message 属性的取该属性，其余按 `String()` 处理。
 * 全程不抛异常：恶意输入改用占位文本。
 * @param error - 捕获到的值（catch 里的 `unknown`）。
 * @returns 可直接进界面通知或日志的文本。
 */
export function errorText(error: unknown): string {
  return render(error, { seen: new Set<unknown>(), remaining: MAX_RENDERED_FRAMES });
}

/**
 * 是不是「设置冲突」那一类失败（宿主在两个界面同时改同一份设置时抛出的那种失败）。
 *
 * 认两处痕迹而不是 `instanceof`：跨 realm 抛过来的错误类不是同一个构造函数，而
 * `code`/`name` 是宿主两边都写的那两个值。经 `fieldOf` 读——它的带保护出口把恶意
 * getter / Proxy trap 的抛错变成「取不到」，判定因此天然只回答是/否，不外抛。
 * @param error 捕获到的值
 * @returns 该失败是否应当按「设置已被别处改动」处理
 */
export function isSettingsConflict(error: unknown): boolean {
  return (
    fieldOf(error, "code") === "SETTINGS_CONFLICT" ||
    fieldOf(error, "name") === "SettingsConflictError"
  );
}

/**
 * 错误对象的 `code` 是否等于给定值（大小写敏感，与 Node 的 errno 约定一致）。
 *
 * 经 `fieldOf` 读：恶意 getter / 撤销 Proxy 的抛错会折成「取不到」，判定只回答是/否。
 * 跨 realm 的 Error 不是同一个构造函数，但 `code` 是字符串，仍然认得。
 * @param error - 捕获到的值
 * @param code - 目标 errno 码（如 `"ENOENT"`）
 * @returns 该错误的 code 是否精确等于目标值
 */
export function isErrnoCode(error: unknown, code: string): boolean {
  return fieldOf(error, "code") === code;
}

/**
 * 是不是「文件确实不在」的 ENOENT。
 *
 * 这是 `isErrnoCode(error, "ENOENT")` 的薄包装，只为调用点读起来像自然语言；
 * 需要别的 errno 时直接用 {@link isErrnoCode}。
 * @param error - 捕获到的值
 * @returns code 为 ENOENT 时为 true
 */
export function isEnoent(error: unknown): boolean {
  return isErrnoCode(error, "ENOENT");
}
