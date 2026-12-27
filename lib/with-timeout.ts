// lib/with-timeout.ts —— 「限时等待、到点不再等但底层操作继续跑」的竞速骨架。
//
// 收编时，dsh-scrapling（lib/url-policy.ts）与 dsh-dir-prep-organize（src/client-entry.ts）
// 各有一份超时竞速实现；README 的收录标准是逐字相同，二者仅在拒绝值构造上不同。
// 拒绝值按回调参数化——scrapling 的 label 拼串与 dir-prep 的本地化错误类型都是
// 用户可见文案，属领域判断留在调用方；骨架只保证两件共有的语义：计时器在两端
// （成功与超时）都清掉，不给事件循环留空转定时器；到点只是不再等待。
//
// 零依赖（setTimeout / Promise.withResolvers 浏览器与 Node 都可用）：宿主侧消费方从
// `./tool` 取、客户端侧从 `./client` 取；两端都不需要新的依赖面。

// `setTimeout` 的延时上限是 2^31-1（32 位有符号）。超过它时运行时把它折成 **1ms** 并打一条
// `TimeoutOverflowWarning`——即调用方写 `Infinity` 想表达「不限时」，实际拿到的是几乎立刻超时，
// 而且没有任何报错。下面把越界值钳到上限、把非有限值读成「不限时」（不挂计时器）。
const MAX_TIMEOUT_MS = 2_147_483_647;

/**
 * 给一次异步操作加超时保护。
 *
 * `timeoutMs` 的三段语义（判据在函数体内，不在调用方）：有限正数按原值；有限且 <= 0 表示
 * 立即超时；`NaN` / `Infinity` / `-Infinity` 表示不限时，此时不挂计时器、直接等原操作。
 * 大于 `2^31-1` 的有限值钳到上限（`setTimeout` 的原生上限），不再被折成 1ms。
 * @param promise - 要等的那次操作
 * @param timeoutMs - 超时毫秒数（非有限值表示不限时）
 * @param onTimeout - 到点时构造拒绝值的回调；底层操作不可中止，到点后它仍在后台跑完
 * @returns 带超时保护的同一个结果
 */
export async function raceTimeout<Value>(
  promise: Promise<Value>,
  timeoutMs: number,
  onTimeout: () => Error,
): Promise<Value> {
  if (!Number.isFinite(timeoutMs)) {
    return promise;
  }
  const { promise: limit, reject } = Promise.withResolvers<never>();
  const timer = setTimeout(
    () => {
      // `onTimeout` 是调用方给的构造器。它抛错时若直接穿出去，异常就发生在定时器回调里——
      // 没有 catch、也没有 promise 承接，于是变成进程级 uncaughtException，而 `limit` 永不
      // settle，调用方永远等不到这次竞速的结果（既不 resolve 也不 reject）。
      // 折成拒绝值：本函数的约定是「到点就拒绝」，构造失败改不了这个约定，只换拒绝理由。
      try {
        reject(onTimeout());
      } catch (error) {
        // gates-allow: onTimeout 构造失败折成拒绝值，避免定时器回调里的未捕获异常
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    },
    Math.min(Math.max(timeoutMs, 0), MAX_TIMEOUT_MS),
  );
  try {
    return await Promise.race([promise, limit]);
  } finally {
    clearTimeout(timer);
  }
}
