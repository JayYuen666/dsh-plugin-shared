// lib/job-outcome.ts —— 把已结束的子进程映射成官方作业注册表的结局（ctx.jobs 的 JobOutcome）。
//
// 为什么收进来：本仓有两个生产者（后台重建、后台评审），两处逐字相同即满足 README 的收录标准；
// 更硬的那条理由是两包都调、且行为必须一致，散着写两份就会漂。
//
// 语义的来源是宿主 bash 工具的 `processOutcome`（`@deepseek-ai/dsh-tool-bash`）——被信号终止
// 才算 killed，**任何自然退出都是 completed**（含 exit 127「命令根本没装」），退出码/信号名进
// detail。
//
// 为什么不能直接用它：**不可达，不是不存在**。它是 `export function processOutcome`、带完整
// JSDoc（`packages/shell/tool-bash/src/background.ts` 的 `processOutcome`），但那个包的 exports 只开根入口、files
// 只带 lib/index.js：`./background` 子路径没进 export map，src/ 也不随包发布，所以插件侧
// import 不到，走根入口也取不到这个符号。
//
// 耦合比原先记的更紧：killed 的两条 detail 文案与 completed 的那一条，都是**逐字相同**抄下来的。
// 所以"同一个注册表里本包的作业与宿主 bash 作业长得一样"只在当下成立：宿主哪天改措辞
//（`exit code: 0` → `exited with 0`）本仓不会报错，本包的测试断的是抄下来的字面量，而不是
// "与宿主一致"这件事本身。也就是说这句声称退为**本包自己的显示文案**；真要固定住一致性，
// 得把宿主那个函数按行为跑一遍台架，或者推动上游把子路径进 export map。
//
// 两件事刻意**不**放进这里，各自的理由写在调用点：
//  - **不带 kill reason**：注册表在 killed 时把 `kill(id, undefined, reason)` 的那个
//    reason 追加进 detail，生产者再带一遍就是同一句写两遍；
//  - **不拼沙箱事实**：两个消费包的文案要求不同（一处随界面语言走、一处进会话记录），
//    合并即改行为，与本包「只收逐字相同」的标准不符。

import type { ShellProcess } from "@deepseek-ai/dsh-shell";
import type { JobOutcome } from "@deepseek-ai/dsh-jobs";
// thenable 判断与 lesson-bus 是同一份（此前两处逐字相同、md5 一致）：`kill()` 的返回值只会
// 被丢弃或被接管，不需要 Promise 的其余部分。失败出口刻意不合——本模块静默吞（清理分支的
// 失败没有可行动的下一步），lesson-bus 要记日志或送回 onFailure，是两个模块各自的职责。
import { isThenable } from "./lesson-bus.ts";

/**
 * 把 `kill()` 返回的 Promise 的拒绝接管下来。单独成函数是因为 `killProc` 自己必须同步返回：
 * 写成 `async` 会让调用点拿到一个没人 await 的 Promise，问题只是换成另一条路径出现。
 * @param settled `kill()` 的返回值
 */
async function drainFailure(settled: PromiseLike<unknown>): Promise<void> {
  try {
    await settled;
  } catch {
    // gates-allow: drainFailure 的唯一职责是标记拒绝已处理，避免未处理拒绝
    // 忽略：见 killProc 的 JSDoc
  }
}

/**
 * 官方结局类型在这里再出一个具名出口。`jobOutcomeOf` 的返回类型就是它，消费方把它写进自己的
 * 签名（生产者回调、测试断言）时若没有具名出口，只能把结构重述一遍——而重述正是本包要消除的。
 */
export type { JobOutcome } from "@deepseek-ai/dsh-jobs";

/**
 * `jobOutcomeOf` 只接受**已结束**的进程；`SettledStatus` 是那两态的具名集合，供调用点标注用。
 *
 * 为什么闸门不在类型层：两个真实生产者都写成「`await proc.done` 之后直接交 `proc`」，而 `proc` 的
 * 静态类型是官方 `ShellExecution`、status 仍是三态联合——TypeScript 无法表达「await 过 done 之后
 * status 就只剩两态」，把入参收窄成 `Exclude<..., "running">` 只会让每一处调用点都补一次断言
 * （实测：两个消费仓的 `host.ts` 与 `lib/rebuild-remote.ts` 调用点都报 TS2345）。
 * 所以入参取 `OutcomeProcess`（三态照收），真正的闸门是运行期的 `assertSettled`：`exitCode` 在
 * `running` 时正是 `null`，`?? 0` 会把它静默写成 `completed` + `exit code: 0`，在作业列表里留下
 * 一条假的成功记录——这一条必须由运行期挡住，不能靠类型。
 */
export type SettledStatus = Exclude<ShellProcess["status"], "running">;

/** 已结束进程的形态：给调用点标注一个「done 已 resolve 过」的变量用。 */
export type SettledProcess = Pick<ShellProcess, "exitCode" | "signal"> & {
  readonly status: SettledStatus;
};

/** `jobOutcomeOf` 的入参：只取本函数读的三位，status 三态照收（理由见上）。 */
export type OutcomeProcess = Pick<ShellProcess, "status" | "exitCode" | "signal">;

/**
 * 运行期兜底，也是**唯一的**真闸门：类型层按上面那段理由刻意没有收窄，所以 JS 调用方、类型断言
 * 与「忘了 await done」都会把还在跑的句柄送到这里。判据与类型同源——只要不是这两个终态就当场
 * 拒绝，绝不猜。
 * @param status 句柄自报的状态
 */
function assertSettled(status: string): asserts status is SettledStatus {
  if (status !== "completed" && status !== "killed") {
    throw new TypeError(
      `jobOutcomeOf 只接受已结束的进程，收到 status=${status}；请先等 done resolve 再读`,
    );
  }
}

/**
 * 已结束进程 → 作业结局。
 * @param proc 已结束的子进程句柄（`done` 已 resolve 之后再读，值才是终态）
 * @returns 交给 {@link JobRegistry} 生产者的结局：killed / completed，理由在 detail；
 *          completed 同时带官方 `exitCode`（作业列表据此画非零退出码的警告点）
 */
export function jobOutcomeOf(proc: OutcomeProcess): JobOutcome {
  assertSettled(proc.status);
  if (proc.status === "killed") {
    // signal 是官方 d.ts 的 `NodeJS.Signals | null`（自然退出为 null），所以判 null 即穷尽。
    return {
      status: "killed",
      detail: proc.signal === null ? "killed before exit" : `signal: ${proc.signal}`,
    };
  }
  // `exitCode === null` 只在「被信号终止」或「还在跑」时出现；走到这一支说明 status 是
  // completed，故按宿主的 `processOutcome` 行为记 0（宿主对「跑完了但没报退出码」同样记 0）。
  const exitCode = proc.exitCode ?? 0;
  // 卡片侧继续读 `proc.exitCode` 原样下发；`exitCode` 这一位是给官方作业列表的
  // `JobView.exitCode`（alpha.1 起有），非零退出码会显示 warning dot。
  return { status: "completed", detail: `exit code: ${String(exitCode)}`, exitCode };
}

/**
 * 只用得到的那一个成员。**不按 `ShellProcess` 整个收**：官方 `ShellProcess.kill()` 的签名是
 * `boolean`（`packages/shell/shell/src/types.ts`），但调用点也接受测试替身与别的句柄实现，
 * 把返回类型写进签名会要求它们都得交回同一个形状；这里真正需要的只是「有一个可以试着调的
 * kill」——返回值要么被丢弃，要么把拒绝接管下来。
 */
export interface KillableProcess {
  kill: () => unknown;
}

/**
 * 终止子进程，**忽略失败**：进程可能已自然退出或已被系统回收，此时 kill 失败不是本包的失败。
 *
 * 为什么不向调用方通报：调用点都在清理分支（卸载、被拒、超时）上，那里没有可行动的下一步；
 * 把异常抛出去只会让清理链半途而废，留下更难处理的现场。
 *
 * 同步抛错与**异步拒绝**都要处理：官方 `ShellProcess.kill()` 返回 `boolean`，而本函数按
 * `() => unknown` 收（见 {@link KillableProcess}），替身或其它实现可能交回可等待对象；同步
 * try/catch 只拦得住前者，返回的 Promise 拒绝最终会变成进程级 unhandledRejection——清理分支
 * 不该有能力把宿主进程的未处理拒绝计数器推高。
 * @param proc 待清理的句柄
 */
export function killProc(proc: KillableProcess): void {
  try {
    const settled = proc.kill();
    if (isThenable(settled)) {
      // 出口在这个 Promise 自己身上：await 一下就把它标记为已处理。拒绝内容不进日志——
      // 清理分支的失败没有可行动的下一步，记下来只会污染宿主输出。
      void drainFailure(settled);
    }
  } catch {
    // gates-allow: kill() 同步抛错属清理失败，没有可行动下一步
    // 忽略
  }
}
