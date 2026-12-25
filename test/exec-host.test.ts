import { describe, expect, it } from "vitest";
import { HostUnavailableError, type ToolHostId } from "@deepseek-ai/dsh-tools";
import {
  createExecHostToolRunner,
  execHostRegistryOf,
  execHostResultOf,
  isExecHostRegistry,
  type ExecHostContextLike,
  type ExecHostRegistryLike,
} from "../lib/exec-host.ts";

interface ValueArgs {
  readonly value: number;
}

interface ValueResult {
  readonly value: number;
}

interface RecordedCall {
  readonly handle: unknown;
  readonly args: unknown;
  readonly options: unknown;
}

interface RegistryFixture {
  readonly registry: ExecHostRegistryLike;
  readonly definitions: { readonly options: unknown }[];
  readonly calls: RecordedCall[];
}

function hostId(id: string): ToolHostId {
  return id as ToolHostId;
}

function valueGuard(value: unknown): value is ValueResult {
  return typeof value === "object" && value !== null && "value" in value;
}

async function remoteValue(args: ValueArgs, host: ExecHostContextLike): Promise<ValueResult> {
  return { value: args.value + host.cwd.length };
}

async function identity(args: ValueArgs): Promise<ValueArgs> {
  return args;
}

async function invalidValue(): Promise<ValueResult> {
  // type-escape: 负向用例故意让远端函数返回不符合类型守卫的结果，验证解析失败信息会交给注册表
  return { notValue: 1 } as unknown as ValueResult;
}

function registryOf(): RegistryFixture {
  const definitions: { readonly options: unknown }[] = [];
  const calls: RecordedCall[] = [];
  const host: ExecHostContextLike = {
    platform: "linux",
    cwd: "/remote/work",
    sandbox: {},
    signal: new AbortController().signal,
    limits: { maxMessageBytes: 1024 },
    exec: async () => ({
      exitCode: 0,
      signal: null,
      stdout: "",
      stderr: "",
      stdoutTruncated: false,
      stderrTruncated: false,
    }),
  };
  const registry: ExecHostRegistryLike = {
    define(fn, options) {
      definitions.push({ options });

      return async (handle, args, runOptions) => {
        calls.push({ handle, args, options: runOptions });
        const value = await fn(args, host);
        const parsed = options.result.safeParse(value);

        if (!parsed.success) {
          throw new Error(`invalid exec-host result: ${parsed.error.message}`);
        }

        return value;
      };
    },
    handle(id) {
      return `handle:${id}`;
    },
  };

  return { registry, definitions, calls };
}

describe("exec-host 注册表读取", () => {
  it("只有同时带 define 与 handle 方法的对象才是注册表", () => {
    expect(isExecHostRegistry(null)).toBe(false);

    expect(isExecHostRegistry("execHosts")).toBe(false);

    expect(isExecHostRegistry({})).toBe(false);

    expect(isExecHostRegistry({ define: () => null })).toBe(false);

    const { registry } = registryOf();

    expect(isExecHostRegistry(registry)).toBe(true);
  });

  it("缺服务、服务形状不完整或读取抛错都返回 undefined", () => {
    expect(execHostRegistryOf({ get: () => null })).toBeUndefined();

    expect(execHostRegistryOf({ get: () => ({ define: () => null }) })).toBeUndefined();

    expect(
      execHostRegistryOf({
        get: () => {
          throw new Error("service unavailable");
        },
      }),
    ).toBeUndefined();
  });

  it("读取到完整服务时返回同一个实例", () => {
    const { registry } = registryOf();

    expect(execHostRegistryOf({ get: () => registry })).toBe(registry);
  });
});

describe("execHostResultOf", () => {
  it("守卫通过时交回 data，不通过时交回失败标记", () => {
    const parser = execHostResultOf(
      (value): value is { readonly ok: true } =>
        typeof value === "object" && value !== null && "ok" in value,
    );

    expect(parser.safeParse({ ok: true })).toStrictEqual({ success: true, data: { ok: true } });

    expect(parser.safeParse({})).toStrictEqual({
      success: false,
      error: { message: "result did not match the expected type guard" },
    });
  });

  it("远端结果不符合守卫时把解析错误交给注册表", async () => {
    const { registry } = registryOf();
    const run = createExecHostToolRunner(
      { get: () => registry },
      invalidValue,
      execHostResultOf(valueGuard),
    );

    await expect(
      run({ host: { id: hostId("host-a") }, signal: new AbortController().signal }, { value: 1 }),
    ).rejects.toThrow("invalid exec-host result: result did not match the expected type guard");
  });
});

describe("createExecHostToolRunner", () => {
  it("同一注册表只定义一次，服务换实例后重新定义", async () => {
    const first = registryOf();
    const second = registryOf();
    let current: ExecHostRegistryLike = first.registry;
    const ctx = { get: () => current };
    const fn = remoteValue;
    const parser = execHostResultOf(valueGuard);
    const run = createExecHostToolRunner(ctx, fn, parser);
    const { signal } = new AbortController();

    await expect(
      run(
        { host: { id: hostId("host-a") }, signal },
        { value: 3 },
        { sandbox: { mode: "read-only" }, awaitStop: true },
      ),
    ).resolves.toStrictEqual({ value: 15 });

    expect(first.definitions).toHaveLength(1);

    expect(first.definitions[0]?.options).toStrictEqual({ result: parser });

    expect(first.calls[0]).toStrictEqual({
      handle: "handle:host-a",
      args: { value: 3 },
      options: { signal, sandbox: { mode: "read-only" }, awaitStop: true },
    });

    await run({ host: { id: hostId("host-a") }, signal }, { value: 4 });

    expect(first.definitions).toHaveLength(1);

    expect(first.calls[1]?.options).toStrictEqual({ signal });

    current = second.registry;

    await expect(
      run({ host: { id: hostId("host-b") }, signal }, { value: 5 }, {}),
    ).resolves.toStrictEqual({ value: 17 });

    expect(first.definitions).toHaveLength(1);

    expect(second.definitions).toHaveLength(1);

    expect(second.calls[0]?.handle).toBe("handle:host-b");

    expect(second.calls[0]?.options).toStrictEqual({ signal });

    await run({ host: { id: hostId("host-b") }, signal }, { value: 1 });

    expect(second.calls[1]?.options).toStrictEqual({ signal });
  });

  it("缺少 exec.host 时拒绝调用，不触碰注册表", async () => {
    const { registry } = registryOf();
    const run = createExecHostToolRunner(
      { get: () => registry },
      identity,
      execHostResultOf(valueGuard),
    );

    await expect(run({ signal: new AbortController().signal }, { value: 1 })).rejects.toThrow(
      "createExecHostToolRunner requires ToolExecution.host",
    );
  });

  it("服务缺席或读取抛错时以 HostUnavailableError 拒绝", async () => {
    const parser = execHostResultOf(valueGuard);
    const missing = createExecHostToolRunner({ get: () => null }, identity, parser);
    const { signal } = new AbortController();
    const failed = await missing({ host: { id: hostId("host-a") }, signal }, { value: 1 }).catch(
      (error: unknown) => error,
    );

    expect(failed).toBeInstanceOf(HostUnavailableError);

    expect((failed as HostUnavailableError).host).toBe(hostId("host-a"));

    const throwing = createExecHostToolRunner(
      {
        get: () => {
          throw new Error("not ready");
        },
      },
      identity,
      parser,
    );

    await expect(
      throwing({ host: { id: hostId("host-b") }, signal }, { value: 1 }),
    ).rejects.toBeInstanceOf(HostUnavailableError);
  });
});
