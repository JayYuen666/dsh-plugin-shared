// lib/instance-lock.ts —— 「同一作用域里只让一份 apply 走注册面」的单实例锁。
//
// 为什么需要它：dshmarket 在运行期热装插件时，会在 `<profile>/.dsh-market/` 下造一棵
// market 自己的 Include 子树（条目 id 形如 `mkt-<包>`），把**同一份 host.js** 再挂一次；
// 而 profile 的 `dsh.profile.bundles` 那条 bundle 行仍会被宿主按 patch 重新组装。于是同一个
// 进程里 `apply` 跑两遍，注册面（工具 / prompt section / Typert Remote 服务 / skill / MCP）
// 在第二遍全部撞「同名已注册」而抛错；抛错穿出 `apply` ⇒ 那条 fiber 落 `failed`，用户在插件页
// 看到「启动失败」。这不是环境残留，是双路径装载的正常形态（market 侧只对「只有 client、没有
// bundle」的包做了防双挂，见 dshmarket 的 #1137）。market 的 `hot-*.yml` 每次 boot 被 wipe、
// 持久状态留在 `dsh.profile.bundles`，所以「后到者让路」与持久性天然一致：下一次启动只剩
// bundle 层一条，自己就会恢复。
//
// 为什么是「抢一把私有服务名」而不是「先看有没有同名工具就让路」：同名不等于同一个插件写的
// ——别的插件也可能注册同名 section 或遮蔽 `bash`；而这把锁的键是**只有本包会用的名字**，
// 不会把别人的注册误判成自己，且它天然随 fiber 卸载释放（`reflect.provide` 的 disposer 归
// 调用方 fiber 所有），不需要另写回收逻辑。
//
// 判据边界（都实测过）：① `reflect.provide` 对同一作用域的重复名字是在 effect 工厂里**同步**
// 抛错，所以 try/catch 能就地接住；② 接住之后同一 fiber 仍能继续注册别的服务，fiber 不会因此
// 落 failed；③ `ctx.get(锁名)` 在释放后回 `undefined`，所以卸载后下一次装配能重新抢到。
//
// 两条与「接住」有关的补丁（OCR 指出后落地）：① `provide` 抛错的原因不止重名（fiber 已 dispose、
// 键非法、cordis 内部错误都会抛），所以 catch 里要再读一次锁名——读得到才是被抢走（让路），
// 读不到就原样上抛，否则整份插件会安静关掉且没有任何诊断；② `ctx.get` 本身可能缺席或抛错
// （cordis 的 `get` 会触发服务初始化），读取因此走 `readService`，读不到按「没有在册实例」处理。
//
// 还有一条**刻意**不做的：`provide` 返回的 disposer 被丢弃。锁的释放依赖「disposer 归调用方 fiber
// 所有」这一 cordis 契约，本模块不自己保管、也不在卸载时手动释放——自己保管就要处理 fiber 已被
// dispose 之后再来释放的竞态，而那时锁本来就已随作用域消失。这条隐式契约若随宿主版本失效，症状是
// 「装了但不工作」，故记在这里，不要去猜。
//
// 调用侧有一条容易写错的地方：**`reflect` 要整个传进来，不要再包一层
// `{ provide: (n, v) => ctx.reflect.provide(n, v) }`**。包出来的箭头恒是函数，于是「这台上下文
// 根本没有注册口」这一档（单测替身、精简宿主）会被伪装成「有注册口但 provide 抛错」，让路判据
// 当场误判成「已有一份在册」而把整份插件关掉。缺注册口的判定归 `claimInstance` 自己做
// （按 `typeof provide !== "function"` 放行）。
//
// 只经 `./tool` barrel 取用（构建期解析为 `./internal/tool/instance-lock`），不进根 barrel：进 barrel 会让每个消费方都为这把锁多一次
// 导入，而它只有宿主侧 `apply` 用得到（`BARREL_EXEMPT` 与 build-host.mjs 的 entries 各登记一份）。

import { errorText } from "./errors.ts";

/** 抢锁需要的最小上下文面：读服务的 `get` + 注册服务的 `reflect.provide`。 */
export interface InstanceLockContext {
  /**
   * 官方 `Context["get"]`：服务不存在时回 `undefined`，不抛。
   *
   * 写成可选：精简替身可能根本没有这一位，而「读不到」在本模块里与「没有在册实例」同义。
   * 调用前还有一层 `typeof` 探测，见 `readService`。
   */
  readonly get?: ((name: string) => unknown) | undefined;
  /**
   * 官方 `Context["reflect"]`。写成可选：替身上下文未必给注册口，而「没有注册口」是能力缺席
   * 而不是重复装载 —— 那一档必须放行（拦下来等于把插件关掉）。
   */
  readonly reflect?:
    | { readonly provide?: ((name: string, value?: unknown) => unknown) | undefined }
    | undefined;
}

/**
 * 读一次锁名对应的服务。
 *
 * 两处防御：① 精简替身可能根本没有 `get`（`typeof` 探测）；② cordis 的 `get` 会触发服务初始化，
 * 某个服务的 getter 抛错时异常会直接穿出 `claimInstance` → 穿出 `apply` → fiber 落 failed，
 * 正是本模块要消除的形态。读不到一律按「没有在册实例」处理：能力缺席不拦功能。
 * @param ctx 宿主上下文
 * @param key 锁名
 * @returns 在册实例；读不到、读不动都是 `undefined`
 */
function readService(ctx: InstanceLockContext, key: string): unknown {
  // `?.` 兜「替身根本没有 get」，try 兜「get 抛出」：两条失败路径都收敛到同一个答案。
  // 写成可选调用 + 一个 try 而不是先 `typeof` 探测再调：探测那一支经变异验证不可观测
  // （把判据改掉，用例照样全绿），留着只是一条测不到的假分支，与「覆盖率门禁容不下测不到的分支」冲突。
  //
  // 结果先落局部变量再出函数，而不是在 try/catch 里各 `return` 一次：基线开着
  // `typescript/consistent-return` 的 `treatUndefinedAsUnspecified`，`return undefined` 会被读成
  // 「这条路径没有返回值」而与成功路径的 `unknown` 冲突。单出口对读代码也更有益——一眼能看到
  // 两条路径最终交给调用方的是同一个值。
  let found: unknown;
  try {
    found = ctx.get?.(key);
  } catch {
    // gates-allow: ctx.get 是服务读取而非 I/O，抛错按服务缺席处理
    found = undefined;
  }
  return found;
}

/**
 * 把「非 Error 的抛出值」渲染成一行诊断。
 *
 * `errorText` 只对 Error 与「带可读 message 的对象」有话说，普通对象交给它得到的是
 * `[object Object]`——`throw { code: "E_DISPOSED" }` 里唯一有用的那段字段就此消失，
 * 这条本意是「留下诊断」的包装反而把诊断抹平了。所以先试一次 `JSON.stringify`（对象与
 * 数组的字段都能照出来），失败（环引用、BigInt、抛错的 toJSON）再退回 `errorText`：
 * 那条路径承诺不抛，正是这里不能有第二个失败出口的原因。
 * @param value - catch 拿到的原始抛出值
 * @returns 可拼进错误信息的一行文本
 */
function thrownTextOf(value: unknown): string {
  try {
    const rendered = JSON.stringify(value);
    // `undefined` 与裸字符串的 stringify 结果分别是 undefined 与带引号的字面量；
    // 前者交给 errorText（它会交出 "undefined"），后者带引号反而更难读，也交回去。
    if (typeof rendered === "string" && !rendered.startsWith('"')) {
      return rendered;
    }
  } catch {
    // gates-allow: JSON.stringify 环引用/BigInt 时退回 errorText
    // 环引用 / BigInt / 抛错的 toJSON：交给 errorText 的不抛出口。
  }
  return errorText(value);
}

/**
 * 尝试成为本作用域里的唯一实例。
 *
 * @param ctx - 宿主上下文（只用到 `get` 与 `reflect.provide` 两位）
 * @param key - 只有本包会用的私有服务名；同一个 ctx 上用不同键抢锁互不影响
 * @returns true = 抢到（可以去注册）；false = 已有一份在册（本次装配应安静让路）
 */
export function claimInstance(ctx: InstanceLockContext, key: string): boolean {
  // 先读：已有一份在册就直接让路，连 provide 都不必试（它的报错文案会误导成「装配出错」）。
  if (readService(ctx, key) !== undefined) {
    return false;
  }
  const registry = ctx.reflect;
  // 没有注册口 = 这个上下文不提供该能力（替身 / 精简宿主）。此时无从判断是否重复，
  // 按「能力缺席不拦功能」放行 —— 与各 installer 对 `reflect.provide` 缺席的处理同档。
  if (registry === undefined || typeof registry.provide !== "function") {
    return true;
  }
  let failure: unknown;
  try {
    // 成员调用而不是先取出函数：cordis 的 reflect 是对象方法，取出来会丢 `this`。
    registry.provide(key, {});
  } catch (error) {
    // gates-allow: catch 只记录失败值，下方按是否重复注册统一上抛或让路
    failure = error;
  }
  if (failure === undefined) {
    return true;
  }
  // 走到了 catch。`provide` 抛错的原因不止「重名」：作用域/fiber 已 dispose、键非法、cordis 内部错误
  // 都会抛。把后者也读成「已有一份在册」，结果是整份插件安静关掉且没有任何诊断，比让 fiber 落 failed
  // 更难排查。判据回到「现在读得到这份服务吗」：读得到 = 名字在「读」与「写」之间被另一份抢走，
  // 结论与读到已有实例相同（让路）；读不到 = 这次 provide 失败与本模块要消除的重复装载无关，
  // 原样上抛，让 fiber 带着真实错因落 failed。
  if (readService(ctx, key) !== undefined) {
    return false;
  }
  // 非 Error 的抛出值（`throw "boom"`、`throw { code }`）统一包成 Error：`typescript/only-throw-error`
  // 不接受裸值，而调用方也不该因为对方抛了字符串就丢掉这条诊断。Error 实例原样上抛，
  // 保持「错因对象同一性」——用例按 `error === boom` 判。
  //
  // 文本走 `thrownTextOf`：`String(failure)` 对普通对象交出 `[object Object]`，而 `errorText`
  // 同样只认 Error 与带 message 的对象——`{ code: "E_DISPOSED" }` 这两条路都抹平。先 JSON
  // 序列化再回落到 `errorText`，诊断里才看得到那个字段。
  throw failure instanceof Error
    ? failure
    : new Error(`registering "${key}" failed with a non-Error value: ${thrownTextOf(failure)}`, {
        cause: failure,
      });
}
