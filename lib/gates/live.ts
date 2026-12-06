// lib/gates/live.ts —— 装配冒烟的现场取证（`record --live`）。
//
// 证据绑的是装配文件**当次**的字节，提交进仓库第二天就过期；所以它不入库，由 CI（或人）
// 在 check:post 之前跑这一步：起一个临时 DSH_HOME、装本仓与一个只读探针插件、真起宿主、
// 带 nonce 打一次回环请求、记录 pid 与端口，随后回收进程与临时目录。
//
// 判据不在这里：这一步只负责真跑并留下读数，是否通过由 assembly-smoke 门核对。
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { once } from "node:events";
import { setTimeout as sleep } from "node:timers/promises";
import { access, mkdir, mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { isRecord } from "../record.ts";
import { assemblyProblemLines, assemblySnapshot } from "./assembly-smoke.ts";
import { runCommand } from "./exec.ts";
import { EXIT_CODE } from "./exit-codes.ts";
import { listRepoFiles, readRepoFile, writeRepoFile } from "./files.ts";

import type { ChildProcess } from "node:child_process";
import type { GatesResolvedConfig } from "./types.ts";

/** 起宿主的命令：可执行文件 + 固定前置参数（测试用假启动器替换真实 dsh）。 */
export interface LiveLauncher {
  readonly file: string;
  readonly args: readonly string[];
  /** Windows 的 dsh.cmd 垫片需要 shell；用户给的 .exe / POSIX 启动器一律不走 shell。 */
  readonly shell?: boolean;
}

/** 现场取证的选项。 */
export interface LiveOptions {
  /** 覆盖自动解析的 dsh 可执行文件。 */
  readonly launcher?: LiveLauncher;
  /** 两次 add、启动与探针的总超时。 */
  readonly timeoutMs?: number;
  /** 探针插件的落盘目录；缺省新建临时目录并在收尾时删除（测试可给固定目录）。 */
  readonly probeDir?: string;
  /** 与手动 record 一致：成功回执按 JSON 输出。 */
  readonly json?: boolean;
}

/** 一次现场取证的结局：输出与退出码由 CLI 原样转达。 */
export interface LiveOutcome {
  readonly code: number;
  readonly out: string;
  readonly err: string;
}

/** 写进 `.gates/assembly.json` 的读数（人工 `record` 与 `record --live` 共用一份形状）。 */
export interface EvidenceFields {
  readonly startedAt: string;
  readonly endedAt: string;
  readonly command: string;
  readonly url: string;
  readonly nonce: string;
  readonly pid: number;
  readonly port: number;
  readonly httpStatus: number;
  readonly jsonOk: boolean;
  readonly childAlive: boolean;
}

/** 一次回环探针的读数。 */
export interface HttpProbe {
  readonly httpStatus: number;
  readonly jsonOk: boolean;
  /** 响应里的 nonce 是否与本次请求一致；只认回显，不接受任意 ok。 */
  readonly nonceMatches: boolean;
}

export const PROFILE = "web";
export const PROBE_PATH = "/__gates_probe";
export const PROBE_NAME = "@local/gates-assembly-probe";
export const PROBE_ID = "gates-assembly-probe";

const NONCE_HEADER = "x-gates-nonce";
const DEFAULT_TIMEOUT_MS = 180_000;
const ADD_TIMEOUT_MS = 120_000;
const PROBE_TIMEOUT_MS = 10_000;
const POLL_MS = 100;
const KILL_WAIT_MS = 3000;
const HOME_PREFIX = "gates-live-";
const PROBE_DIR_PREFIX = "gates-probe-";
const BOOT_LINE = /dsh web: (?<url>http:\/\/\S+?)\?token=/u;
// 宿主把「有插件没激活」写在 stderr 上，而启动行照样会打印（实测：坏掉的 host.js 仍起得来）。
// 所以探针 200 只证明探针自己活着，不证明本仓的插件装配成功——这两句才是那件事的判据。
const ACTIVATION_WARNINGS = [/did not activate/u, /skipping profile bundle/u] as const;
const TRAILING_SLASH = /\/$/u;
const WINDOWS_BATCH = /\.(?:cmd|bat)$/iu;
const ADD_ARGS = ["plugin", "--profile", PROFILE, "add"] as const;
const HOST_ARGS = ["--profile", PROFILE, "--no-open", "--port", "0"] as const;

/** 一次启动的宿主句柄。 */
interface HostHandle {
  readonly child: ChildProcess;
  readonly pid: number;
  readonly read: () => string;
  readonly failure: () => string;
}

/** 默认启动器：PATH 上的 dsh（Windows 由 npm 落成 dsh.cmd，必须经 shell 才能起）。 */
export function defaultLauncher(): LiveLauncher {
  /* v8 ignore next -- 「Windows 用 dsh.cmd 垫片」的另一半只在 win32 上成立 */
  const win = process.platform === "win32";
  return { file: win ? "dsh.cmd" : "dsh", args: [], shell: win };
}

/** shell 元字符：自定义启动器是路径，不允许把解释器语法带进来。 */
const SHELL_METACHARACTERS = /[;&|<>`$^%!\r\n]/u;

/**
 * 由 `--dsh` 的取值解析启动器。
 *
 * 自定义启动器必须是仓内相对路径或绝对路径，且真实存在；POSIX 还要求可执行位。
 * Windows 自定义项只接受 .exe，`.cmd` / `.bat` 一律拒绝——默认启动器已经覆盖 dsh.cmd，
 * 自定义批处理必须经 shell，正是要消掉的注入面。
 * @param file - `--dsh` 的值；undefined 表示默认启动器
 * @param repoRoot - 相对路径的解析根
 * @returns 启动器；路径不合法时返回错误文案
 */
export async function launcherFrom(
  file: string | undefined,
  repoRoot: string,
): Promise<LiveLauncher | string> {
  if (file === undefined) {
    return defaultLauncher();
  }
  if (file.length === 0 || SHELL_METACHARACTERS.test(file)) {
    return "--dsh 必须是可执行文件路径，且不能包含 shell 元字符";
  }
  const resolved = path.isAbsolute(file) ? file : path.resolve(repoRoot, file);
  let metadata: Awaited<ReturnType<typeof stat>>;
  try {
    metadata = await stat(resolved);
  } catch {
    return `--dsh 指向的启动器不存在：${resolved}`;
  }
  if (!metadata.isFile()) {
    return `--dsh 不是普通文件：${resolved}`;
  }
  if (process.platform === "win32" && WINDOWS_BATCH.test(resolved)) {
    return "--dsh 在 Windows 上不接受 .cmd/.bat；请使用默认启动器或 .exe";
  }
  if (process.platform !== "win32") {
    try {
      await access(resolved, constants.X_OK);
    } catch {
      return `--dsh 没有可执行权限：${resolved}`;
    }
  }
  return { file: resolved, args: [], shell: false };
}

/** 只接受 http(s) 且主机为回环地址的 URL。 */
export function isLoopbackUrl(raw: string): boolean {
  try {
    const url = new URL(raw);
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      return false;
    }
    const host = url.hostname.replaceAll("[", "").replaceAll("]", "").toLowerCase();
    return host === "localhost" || host === "127.0.0.1" || host === "::1";
  } catch {
    return false;
  }
}

/** 从宿主 stdout 里读出监听地址与端口；读不到或不是回环地址时为 null。 */
export function parseBootUrl(
  stdout: string,
): { readonly url: string; readonly port: number } | null {
  const url = BOOT_LINE.exec(stdout)?.groups?.["url"];
  if (url === undefined || !isLoopbackUrl(url)) {
    return null;
  }
  const port = Number(new URL(url).port);
  if (!Number.isInteger(port) || port <= 0) {
    return null;
  }
  // 去掉尾斜杠：调用方要拼 `${url}${PROBE_PATH}`，留着会拼出双斜杠。
  return { url: url.replace(TRAILING_SLASH, ""), port };
}

/**
 * 宿主 stderr 里有没有「插件没激活」的读数；没有则为 null。
 * @param stderr - 宿主的 stderr 全文
 * @returns 命中的那一行（带上下文交给调用方原样转达）
 */
export function activationProblem(stderr: string): string | null {
  const hit = ACTIVATION_WARNINGS.some((pattern) => pattern.test(stderr));
  return hit ? stderr.trim() : null;
}

/** 起一次带 nonce 的回环检查；网络层失败给 null（调用方负责写原因）。 */
export async function probeOnce(url: string, nonce: string): Promise<HttpProbe | null> {
  try {
    const response = await fetch(url, {
      headers: { [NONCE_HEADER]: nonce },
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    });
    const body: unknown = await response.json();
    const record = isRecord(body) ? body : null;
    return {
      httpStatus: response.status,
      jsonOk: record?.["ok"] === true,
      nonceMatches: record?.["nonce"] === nonce,
    };
  } catch {
    return null;
  }
}

/** 探针插件的三份文件：一个只读路由，把请求头 nonce 原样写回。 */
export function probeFiles(): Readonly<Record<string, string>> {
  const manifest = {
    name: PROBE_NAME,
    version: "1.0.0",
    private: true,
    type: "module",
    main: "index.js",
    dsh: { bundle: { patch: "cordis.patch.yml" } },
  };
  const index = [
    `export const name = ${JSON.stringify(PROBE_ID)};`,
    'export const inject = ["webServer"];',
    "",
    "export function apply(ctx) {",
    "  ctx.effect(() =>",
    "    ctx.webServer.register({",
    '      kind: "exact",',
    `      path: ${JSON.stringify(PROBE_PATH)},`,
    '      auth: "anonymous",',
    "      handler(request, response) {",
    `        const nonce = String(request.headers[${JSON.stringify(NONCE_HEADER)}] ?? "");`,
    '        response.writeHead(200, { "content-type": "application/json" });',
    "        response.end(JSON.stringify({ ok: nonce.length > 0, nonce }));",
    "      },",
    "    }),",
    "  );",
    "}",
    "",
  ].join("\n");
  const patch = `- insert:\n    - id: ${PROBE_ID}\n      name: ${JSON.stringify(PROBE_NAME)}\n`;
  return {
    "package.json": `${JSON.stringify(manifest, null, 2)}\n`,
    "index.js": index,
    "cordis.patch.yml": patch,
  };
}

/** 写一份启动证据的结局：哈希非空才算写成，问题清单用于向人解释为什么没写。 */
export interface SaveEvidenceResult {
  readonly hash: string | null;
  readonly problems: readonly string[];
}

/** 写一份启动证据；清单不完整时返回问题清单，调用方据此报错。 */
export async function saveEvidence(
  config: GatesResolvedConfig,
  files: readonly string[],
  fields: EvidenceFields,
): Promise<SaveEvidenceResult> {
  const snapshot = await assemblySnapshot({
    config,
    files,
    read: (relativePath: string) => readRepoFile(config.repoRoot, relativePath),
  });
  if (snapshot.configured.length === 0) {
    return { hash: null, problems: ["未配置装配文件"] };
  }
  if (snapshot.hash === null) {
    return { hash: null, problems: assemblyProblemLines(snapshot) };
  }
  const body = { version: 1, hash: snapshot.hash, ok: true, ...fields };
  await writeRepoFile(config.repoRoot, config.evidencePath, `${JSON.stringify(body, null, 2)}\n`);
  return { hash: snapshot.hash, problems: [] };
}

/** 起宿主并把 stdout/stderr 攒起来；不等待退出（启动行要边跑边读）。 */
function startHost(launcher: LiveLauncher, cwd: string, home: string): HostHandle {
  // 只有默认的 Windows dsh.cmd 需要 shell；自定义启动器在 launcherFrom 里已校验并固定为 false。
  const shell = launcher.shell ?? false;
  const child = spawn(launcher.file, [...launcher.args, ...HOST_ARGS], {
    cwd,
    env: { ...process.env, DSH_HOME: home },
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
    shell,
  });
  const out: string[] = [];
  const err: string[] = [];
  child.stdout.on("data", (chunk: Buffer) => {
    out.push(chunk.toString("utf8"));
  });
  child.stderr.on("data", (chunk: Buffer) => {
    err.push(chunk.toString("utf8"));
  });
  return {
    child,
    /* v8 ignore next -- spawn 成功时 pid 一定有；0 只挡类型上可能为 undefined 的那一档 */
    pid: child.pid ?? 0,
    read: () => out.join(""),
    failure: () => err.join("").trim(),
  };
}

/** 轮询启动行；超时或宿主提前退出给 null。 */
async function waitBoot(
  host: HostHandle,
  timeoutMs: number,
): Promise<{ url: string; port: number } | null> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const parsed = parseBootUrl(host.read());
    if (parsed !== null) {
      return parsed;
    }
    if (host.child.exitCode !== null) {
      return null;
    }
    // oxlint-disable-next-line eslint/no-await-in-loop -- 轮询天生是串行的：每次都要先看上一轮的输出再决定要不要再等
    await sleep(POLL_MS);
  }
  return null;
}

/** 轮询探针直到 200 且 ok===true，或超时；返回最后一次读数。 */
async function waitProbe(url: string, nonce: string, timeoutMs: number): Promise<HttpProbe | null> {
  const deadline = Date.now() + timeoutMs;
  let last: HttpProbe | null = null;
  while (Date.now() < deadline) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- 轮询语义同上：上一轮没通才发下一轮
    last = await probeOnce(url, nonce);
    if (last?.httpStatus === 200 && last.jsonOk && last.nonceMatches) {
      return last;
    }
    // oxlint-disable-next-line eslint/no-await-in-loop -- 同上
    await sleep(POLL_MS);
  }
  return last;
}

/** 等子进程退出；超时给 false（调用方据此补 SIGKILL）。 */
async function waitExit(child: ChildProcess, ms: number): Promise<boolean> {
  if (child.exitCode !== null) {
    return true;
  }
  try {
    await once(child, "exit", { signal: AbortSignal.timeout(ms) });
    return true;
  } catch {
    // 只有 AbortSignal 到点会抛：先退的那一支由 once 直接兑现。
    return false;
  }
}

/** 回收宿主：先礼后兵，SIGTERM 不走在 KILL_WAIT_MS 之后补 SIGKILL。 */
async function stopHost(host: HostHandle): Promise<void> {
  // 已经退出的子进程 kill 是空操作，收尾路径不必分两岔：waitExit 第一眼就会给出 true。
  host.child.kill("SIGTERM");
  if (await waitExit(host.child, KILL_WAIT_MS)) {
    return;
  }
  host.child.kill("SIGKILL");
  await waitExit(host.child, KILL_WAIT_MS);
}

/** 把探针插件的三份文件落盘（临时目录由 mkdtemp 建，或沿用调用方给的目录）。 */
async function materializeProbe(existing?: string): Promise<{ dir: string; owned: boolean }> {
  const dir = existing ?? (await mkdtemp(path.join(tmpdir(), PROBE_DIR_PREFIX)));
  await mkdir(dir, { recursive: true });
  await Promise.all(
    Object.entries(probeFiles()).map(([name, body]) =>
      writeFile(path.join(dir, name), body, "utf8"),
    ),
  );
  return { dir, owned: existing === undefined };
}

/** 装一个包进临时 profile；失败时给错因文本。 */
async function addPackage(
  launcher: LiveLauncher,
  cwd: string,
  home: string,
  target: string,
): Promise<string | null> {
  const result = await runCommand(launcher.file, [...launcher.args, ...ADD_ARGS, target], {
    cwd,
    timeoutMs: ADD_TIMEOUT_MS,
    env: { DSH_HOME: home },
    shell: launcher.shell ?? false,
  });
  if (result.code === 0) {
    return null;
  }
  // 超时（code 为 null）与退出非零在这里不必分开写：两者都只是「没装上」的不同读数。
  return `dsh plugin add ${target} 失败：退出码 ${String(result.code)} ${result.error ?? ""}\n${result.stderr.trim()}`;
}

/** 删掉一棵临时目录。 */
type DirRemover = (dir: string) => Promise<void>;

const removeTree: DirRemover = async (dir) => {
  await rm(dir, { recursive: true, force: true });
};

/**
 * 清一个临时目录；失败不抛（回收失败不该掩盖真正的结局）。
 * @param remove - 删除实现（测试注入拒绝，钉住「回收失败不外抛」）
 * @param dir - 待删目录
 */
export async function removeQuietly(remove: DirRemover, dir: string): Promise<void> {
  try {
    await remove(dir);
  } catch {
    // 回收期出错只说明临时目录可能残留，与证据是否成立无关。
  }
}

/** 逐个清掉目录（串行即可，数量只有两个）。 */
async function cleanup(...dirs: readonly string[]): Promise<void> {
  for (const dir of dirs) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- 两个临时目录逐个删，串行即可
    await removeQuietly(removeTree, dir);
  }
}

/** 收尾需要的现场读数（合成一个参数，别把 7 个位置参数一路传下去）。 */
interface FinishContext {
  readonly host: HostHandle;
  readonly launcher: LiveLauncher;
  readonly home: string;
  readonly nonce: string;
  readonly startedAt: string;
  readonly timeoutMs: number;
  readonly json: boolean;
}

/** 启动之后的收尾：等启动行、打探针、写证据。 */
async function finish(config: GatesResolvedConfig, context: FinishContext): Promise<LiveOutcome> {
  const { host, launcher, home, nonce, startedAt, timeoutMs, json } = context;
  const boot = await waitBoot(host, timeoutMs);
  if (boot === null) {
    const tail = host.failure();
    return {
      code: EXIT_CODE.blocking,
      out: "",
      err: `宿主没有在 ${String(timeoutMs)}ms 内给出启动行\n${tail}\n`,
    };
  }
  // 启动行出来了不等于装上了：先看宿主有没有报「有插件没激活」，再打探针。
  // 顺序是判据的一部分——坏插件也能让探针回 200，反过来不成立。
  const inactive = activationProblem(host.failure());
  if (inactive !== null) {
    return {
      code: EXIT_CODE.blocking,
      out: "",
      err: `宿主报告有插件没有激活，证据不成立：\n${inactive}\n`,
    };
  }
  const probe = await waitProbe(`${boot.url}${PROBE_PATH}`, nonce, timeoutMs);
  // 宿主是自己起的子进程，exitCode 就是最准的存活读数（不必再发信号 0 去探）。
  const childAlive = host.child.exitCode === null;
  if (probe?.httpStatus !== 200 || !probe.jsonOk || !probe.nonceMatches || !childAlive) {
    const status = probe === null ? "no-response" : String(probe.httpStatus);
    return {
      code: EXIT_CODE.blocking,
      out: "",
      err: `record 拒绝：httpStatus=${status} jsonOk=${String(probe?.jsonOk ?? false)} nonceOk=${String(probe?.nonceMatches ?? false)} childAlive=${String(childAlive)}\n`,
    };
  }
  let saved: Awaited<ReturnType<typeof saveEvidence>>;
  try {
    saved = await saveEvidence(config, await listRepoFiles(config.repoRoot), {
      startedAt,
      endedAt: new Date().toISOString(),
      command: `DSH_HOME=${home} ${launcher.file} ${[...launcher.args, ...HOST_ARGS].join(" ")}`,
      url: `${boot.url}${PROBE_PATH}`,
      nonce,
      pid: host.pid,
      port: boot.port,
      httpStatus: probe.httpStatus,
      jsonOk: probe.jsonOk,
      childAlive,
    });
  } catch (error) {
    return {
      code: EXIT_CODE.noEvidence,
      out: "",
      err: `装配证据写入失败：${error instanceof Error ? error.message : String(error)}\n`,
    };
  }
  if (saved.hash === null) {
    return {
      code: EXIT_CODE.noEvidence,
      out: "",
      err: `装配文件不完整，无法计算哈希：\n${saved.problems.join("\n")}\n`,
    };
  }
  return {
    code: EXIT_CODE.ok,
    out: json
      ? `${JSON.stringify({ ok: true, hash: saved.hash })}\n`
      : `已记录装配证据（${saved.hash.slice(0, 12)}…）\n`,
    err: "",
  };
}

/** 现场取证的默认值；单独成函数是为了「不给任何选项」这一档也有可复跑的判据。 */
export function resolveLiveOptions(options: LiveOptions = {}): {
  readonly launcher: LiveLauncher;
  readonly timeoutMs: number;
  readonly probeDir: string | undefined;
  readonly json: boolean;
} {
  return {
    launcher: options.launcher ?? defaultLauncher(),
    timeoutMs: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    probeDir: options.probeDir,
    json: options.json ?? false,
  };
}

/**
 * 现场取证：起临时宿主、打探针、写证据、回收。
 * @param config - 解析后的门禁配置
 * @param options - 启动器与超时
 * @returns 退出码与输出
 */
export async function runLive(
  config: GatesResolvedConfig,
  options: LiveOptions = {},
): Promise<LiveOutcome> {
  if (config.assemblyFiles.length === 0) {
    // 与 assembly-smoke 门同一口径：未配置装配文件是配置缺失，不是成功。
    return { code: EXIT_CODE.noEvidence, out: "未配置装配文件，无需现场取证\n", err: "" };
  }
  const { launcher, timeoutMs, probeDir: probeDirOption, json } = resolveLiveOptions(options);
  const home = await mkdtemp(path.join(tmpdir(), HOME_PREFIX));
  const probe = await materializeProbe(probeDirOption);
  const probeDir = probe.dir;
  const addFailure =
    (await addPackage(launcher, config.repoRoot, home, config.repoRoot)) ??
    (await addPackage(launcher, config.repoRoot, home, probeDir));
  if (addFailure !== null) {
    await cleanup(...(probe.owned ? [home, probeDir] : [home]));
    return { code: EXIT_CODE.blocking, out: "", err: `${addFailure}\n` };
  }
  const startedAt = new Date().toISOString();
  const nonce = `asm-${randomUUID()}`;
  const host = startHost(launcher, config.repoRoot, home);
  try {
    return await finish(config, { host, launcher, home, nonce, startedAt, timeoutMs, json });
  } finally {
    await stopHost(host);
    await cleanup(...(probe.owned ? [home, probeDir] : [home]));
  }
}
