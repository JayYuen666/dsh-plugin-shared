// lib/exec-host.ts —— 插件工具调用远端执行主机的共享骨架。
//
// 为什么不让消费方各自接 `execHosts`：注册表按服务实例保存定义，重复定义同一
// 函数会让宿主拒绝；服务重载后旧 runner 也不再属于新注册表。这里把「按当前服务
// 实例定义一次、目标 id 换成 handle、透传调用信号与沙箱策略」收在一处，工具自身
// 只保留远端函数与结果校验器。远端函数会被转成源码交给 daemon 执行，因此它必须
// 自包含：只能引用自己的参数，不能闭包住模块变量或 import 绑定的名字。

import type { ToolHostId } from "@deepseek-ai/dsh-tools";

/** `ExecHostRegistry.define` 对远端结果期望的零依赖校验器；官方 zod schema 也可直接传入。 */
export interface ExecHostResultParser<Result> {
  readonly safeParse: (
    value: unknown,
  ) =>
    | { readonly success: true; readonly data: Result }
    | { readonly success: false; readonly error: { readonly message: string } };
}

/** 远端 `host.exec` 回执中工具层实际消费的字段。 */
export interface ExecHostExecResultLike {
  readonly exitCode: number | null;
  readonly signal: string | null;
  readonly stdout: string;
  readonly stderr: string;
  readonly stdoutTruncated: boolean;
  readonly stderrTruncated: boolean;
}

/** 远端函数收到的执行上下文；只声明本骨架消费的字段，类型对齐官方 `ExecHostContext`。 */
export interface ExecHostContextLike {
  readonly platform: string;
  readonly cwd: string;
  readonly sandbox: unknown;
  readonly signal: AbortSignal;
  readonly limits: { readonly maxMessageBytes: number };
  readonly exec: (
    argv: readonly string[],
    options?: { readonly cwd?: string; readonly input?: string },
  ) => Promise<ExecHostExecResultLike>;
}

/** `ExecHostRunner` 调用参数里本骨架透传的部分。 */
export interface ExecHostRunOptions {
  readonly signal: AbortSignal;
  readonly sandbox?: unknown;
  readonly awaitStop?: boolean;
}

/** 注册表返回的远端函数 runner。 */
export type ExecHostRunnerLike<Args, Result> = (
  handle: unknown,
  args: Args,
  options?: ExecHostRunOptions,
) => Promise<Result>;

/** `execHosts` 服务中本骨架使用的两个成员。 */
export interface ExecHostRegistryLike {
  readonly define: <Args, Result>(
    fn: (args: Args, host: ExecHostContextLike) => Promise<Result>,
    options: { readonly result: ExecHostResultParser<Result> },
  ) => ExecHostRunnerLike<Args, Result>;
  readonly handle: (id: string) => unknown;
}

/** 能读取 Cordis 服务的上下文。 */
export interface ExecHostReaderLike {
  readonly get: (name: string) => unknown;
}

/** `ToolExecution.host` 中识别目标与转发 handle 所需的字段。 */
export interface ToolHostTargetLike {
  readonly id: ToolHostId;
  /** 目标机器上的绝对工作目录；未设置时由远端函数的 host.cwd 提供默认目录。 */
  readonly cwd?: string;
}

/** 一次工具调用的主机目标与取消信号。 */
export interface ToolExecutionHostLike {
  readonly host?: ToolHostTargetLike;
  readonly signal: AbortSignal;
}

/** 在远端 daemon 中执行的远端函数。它必须自包含。 */
export type ExecHostFunction<Args, Result> = (
  args: Args,
  host: ExecHostContextLike,
) => Promise<Result>;

/** 工具调用侧可选的 runner 参数。 */
export interface ExecHostToolOptions {
  readonly sandbox?: unknown;
  readonly awaitStop?: boolean;
}

/** 一次远端工具调用：目标来自 `exec.host`，信号来自 `exec.signal`。 */
export type ExecHostToolRunner<Args, Result> = (
  exec: ToolExecutionHostLike,
  args: Args,
  options?: ExecHostToolOptions,
) => Promise<Result>;

/** 判断任意服务值是否具备本骨架所需的注册表成员。 */
export function isExecHostRegistry(value: unknown): value is ExecHostRegistryLike {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const candidate = value as { readonly define?: unknown; readonly handle?: unknown };
  return typeof candidate.define === "function" && typeof candidate.handle === "function";
}

/**
 * 读取当前 `execHosts` 服务；服务缺席、形状不完整或读取抛错都返回 `undefined`。
 * 服务按插件装配期出现，调用时再取可以跟随服务重载，不在闭包里钉住旧实例。
 */
export function execHostRegistryOf(ctx: ExecHostReaderLike): ExecHostRegistryLike | undefined {
  const service: unknown = (() => {
    try {
      return ctx.get("execHosts");
    } catch {
      return null;
    }
  })();
  return isExecHostRegistry(service) ? service : undefined;
}

/** 由类型守卫构造结果校验器，避免只为校验远端结果引入 zod。 */
export function execHostResultOf<Result>(
  guard: (value: unknown) => value is Result,
): ExecHostResultParser<Result> {
  return {
    safeParse(value) {
      return guard(value)
        ? { success: true, data: value }
        : { success: false, error: { message: "result did not match the expected type guard" } };
    },
  };
}

/**
 * 为一个工具建立远端 runner。同一服务实例上只定义一次；服务换实例后重新定义，
 * 因为旧 runner 不能跨注册表使用。`exec.host` 缺席表示调用方误在本地分支使用，
 * 这里直接拒绝而不是把本地路径伪装成远端目标。
 */
export function createExecHostToolRunner<Args, Result>(
  ctx: ExecHostReaderLike,
  fn: ExecHostFunction<Args, Result>,
  result: ExecHostResultParser<Result>,
): ExecHostToolRunner<Args, Result> {
  let definition:
    | { readonly registry: ExecHostRegistryLike; readonly runner: ExecHostRunnerLike<Args, Result> }
    | undefined;
  return async (exec, args, options) => {
    const target = exec.host;
    if (target === undefined) {
      throw new Error("createExecHostToolRunner requires ToolExecution.host");
    }
    const registry = execHostRegistryOf(ctx);
    if (registry === undefined) {
      const { HostUnavailableError } = await import("@deepseek-ai/dsh-tools");
      throw new HostUnavailableError(target.id);
    }
    if (definition?.registry !== registry) {
      definition = { registry, runner: registry.define(fn, { result }) };
    }
    const runOptions: ExecHostRunOptions = {
      signal: exec.signal,
      ...(options?.sandbox === undefined ? {} : { sandbox: options.sandbox }),
      ...(options?.awaitStop === undefined ? {} : { awaitStop: options.awaitStop }),
    };
    return definition.runner(registry.handle(target.id), args, runOptions);
  };
}
