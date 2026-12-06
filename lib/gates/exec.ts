// lib/gates/exec.ts —— 门禁引擎的子进程出口。
//
// 类型检查/全量测试/锁文件 必须真跑外部命令（tsc / vitest / pnpm），「没跑不能算通过」；这里只做一件事：
// 起一个进程、收 stdout/stderr、给出退出码。超时按失败处理而不是挂住整条门禁。

import { spawn } from "node:child_process";
import { once } from "node:events";

import type { ChildProcess } from "node:child_process";
import type { ExecResult } from "./types.ts";

/** 子进程选项。 */
export interface ExecOptions {
  readonly cwd?: string;
  readonly timeoutMs?: number;
  /** 仅测试用：强制走 Windows 的 shell 拼接口径（生产由 process.platform 决定）。 */
  readonly windows?: boolean;
  /** 显式覆盖 shell 模式；不给时按平台决定。自定义启动器一律传 false。 */
  readonly shell?: boolean;
  /** 在继承的环境上追加/覆盖的变量（现场取证要换 DSH_HOME；不给则原样继承）。 */
  readonly env?: Readonly<Record<string, string>>;
}

const DEFAULT_TIMEOUT_MS = 120_000;
/** 单个子进程保留的输出上限；超过即标记截断，不能拿截断结果判完整通过。 */
const MAX_OUTPUT_BYTES = 5 * 1024 * 1024;
/** shell 拼接口径下要包引号的字符：空白、双引号与 cmd 的元字符。 */
const NEEDS_QUOTING = /[\s"&|<>^()%!]/u;
/**
 * shell 把「找不到命令」写成 stderr 而不是 spawn error：cmd 退 1、POSIX sh 退 127。
 * 两种平台文案都要认，否则调用方会把「检查器没装」误判成「代码违规」。
 */
const MISSING_COMMAND =
  /is not recognized as an internal or external command|不是内部或外部命令|command not found|: not found$|The system cannot find the path specified|系统找不到指定的路径|Access is denied|拒绝访问/imu;

/** Windows 走 shell 时把每个参数包起来；POSIX 直接 argv 传递，不做二次解析。 */
function quoteForShell(text: string): string {
  if (!NEEDS_QUOTING.test(text)) {
    return text;
  }
  return `"${text.replaceAll('"', String.raw`\"`)}"`;
}

/** 杀 POSIX 进程组；Windows 没有 POSIX 进程组，退回直接子进程，孙进程由平台矩阵与超时兜底。 */
function killTree(child: ChildProcess, signal: NodeJS.Signals): void {
  try {
    if (process.platform !== "win32" && child.pid !== undefined) {
      process.kill(-child.pid, signal);
      return;
    }
  } catch {
    // 进程组已经消失时退回单进程 kill。
  }
  try {
    child.kill(signal);
  } catch {
    // 已经退出。
  }
}

/**
 * 一次收尾：退出码或 spawn 失败的错误文本。
 * `close` 与 `error` 两路都收敛在这里：`once` 在 `error` 先到时按拒绝收场。
 * @param child - 已启动的子进程
 * @returns 退出码与错误文本
 */
async function exitOf(
  child: ChildProcess,
): Promise<{ readonly code: number | null; readonly error: string | null }> {
  try {
    const events: unknown = await once(child, "close");
    /* v8 ignore next -- once 的 close 事件参数总是数组 */
    const list: unknown[] = Array.isArray(events) ? events : [];
    const first: unknown = list[0];
    const second: unknown = list[1];
    if (typeof first === "number") {
      return { code: first, error: null };
    }
    if (typeof second === "string" && second.length > 0) {
      return { code: null, error: `被信号 ${second} 终止` };
    }
    return { code: null, error: null };
  } catch (error) {
    return { code: null, error: error instanceof Error ? error.message : String(error) };
  }
}

/** 收输出时的可变状态：截断标记必须跨 data 回调共享。 */
interface CaptureState {
  bytes: number;
  truncated: boolean;
}

/** 收一块输出；超过上限就标记截断并回调收进程。 */
function captureChunk(
  state: CaptureState,
  target: string[],
  chunk: Buffer,
  onOverflow: () => void,
): void {
  if (state.truncated) {
    return;
  }
  state.bytes += chunk.byteLength;
  if (state.bytes > MAX_OUTPUT_BYTES) {
    state.truncated = true;
    onOverflow();
    return;
  }
  target.push(chunk.toString("utf8"));
}

/** 把退出回执、超时与截断折成最终结果。 */
function finishResult(
  state: CaptureState,
  capture: { readonly stdout: readonly string[]; readonly stderr: readonly string[] },
  exit: { readonly code: number | null; readonly error: string | null },
  timedOut: boolean,
  timeoutMs: number,
): ExecResult {
  let { code, error } = exit;
  if (timedOut) {
    code = null;
    error = `超时（${String(timeoutMs)}ms）`;
  } else if (state.truncated) {
    code = null;
    error = `输出超过 ${String(MAX_OUTPUT_BYTES)} 字节上限`;
  }
  return {
    code,
    stdout: capture.stdout.join(""),
    stderr: capture.stderr.join(""),
    error,
    ...(state.truncated ? { truncated: true } : {}),
  };
}

/** shell 找不到命令时把 stderr 文案折成 spawn 失败；其余回执原样返回。 */
function missingCommandResult(file: string, result: ExecResult, shell: boolean): ExecResult {
  if (result.error === null && result.code !== 0 && shell && MISSING_COMMAND.test(result.stderr)) {
    return { ...result, code: null, error: `命令不存在：${file}` };
  }
  return result;
}

/**
 * 运行一个命令并收集回执。
 * @param file - 可执行文件
 * @param args - 参数
 * @param options - cwd 与超时
 * @returns 退出码、输出与错误
 */
export async function runCommand(
  file: string,
  args: readonly string[],
  options: ExecOptions = {},
): Promise<ExecResult> {
  const windows = options.windows ?? process.platform === "win32";
  const shell = options.shell ?? windows;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs <= 0) {
    return { code: null, stdout: "", stderr: "", error: "timeoutMs 必须是正安全整数" };
  }
  const command = shell ? [file, ...args].map((token) => quoteForShell(token)).join(" ") : file;
  // 超时交给 spawn 自己收尾：AbortSignal.timeout 到点按 SIGTERM 结束子进程，
  // 且那个定时器不挂住事件循环——比原先 setTimeout + kill + clearTimeout 少一条收尾路径。
  const signal = AbortSignal.timeout(timeoutMs);
  // 覆盖项叠在继承面上：换 DSH_HOME 时 PATH 之类必须还在，否则连 dsh 自己都找不到。
  const env = options.env === undefined ? undefined : { ...process.env, ...options.env };
  let child: ChildProcess;
  try {
    child = spawn(command, shell ? [] : [...args], {
      cwd: options.cwd,
      ...(env === undefined ? {} : { env }),
      shell,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
      signal,
      // POSIX 下单独成组，超时/截断时才能连同孙进程一起收掉。
      detached: !windows,
    });
  } catch (error) {
    return {
      code: null,
      stdout: "",
      stderr: "",
      error: error instanceof Error ? error.message : String(error),
    };
  }
  const stdout: string[] = [];
  const stderr: string[] = [];
  const state: CaptureState = { bytes: 0, truncated: false };
  const overflow = (): void => {
    killTree(child, "SIGKILL");
  };
  child.stdout?.on("data", (chunk: Buffer) => {
    captureChunk(state, stdout, chunk, overflow);
  });
  child.stderr?.on("data", (chunk: Buffer) => {
    captureChunk(state, stderr, chunk, overflow);
  });
  const exit = await exitOf(child);
  const timedOut = signal.aborted;
  if (timedOut || state.truncated) {
    // 直接子进程可能已经被 AbortSignal 收掉；再按进程组补一刀，避免孙进程继续写。
    killTree(child, "SIGKILL");
  }
  const result = finishResult(state, { stdout, stderr }, exit, timedOut, timeoutMs);
  // shell 找不到命令时不会触发 spawn 的 error 事件：cmd 退 1、POSIX sh 退 127，
  // 只在 stderr 里写一句「not recognized / command not found」。不折成 spawn 失败，
  // 调用方会把「检查器没装」判成「代码违规」——这正是 no-evidence 要区分的两态。
  return missingCommandResult(file, result, shell);
}
