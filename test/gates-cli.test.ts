// test/gates-cli.test.ts —— 入口实现（lib/gates/cli.ts）的参数、输出、基线与 record 回路。
//
// 这里不 mock 业务逻辑：每个用例都在 /tmp 真仓里调 gatesCli，stdout/stderr 用
// process.write 的 spy 收口。record 的 HTTP 探测用本机回环 server，成功与失败各走一遍。
import { describe, it, onTestFinished, vi } from "vitest";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { chmod, mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { parseAst as rolldownParseAst } from "rolldown/parseAst";

import { gatesCli, renderResult } from "../lib/gates/cli.ts";
import {
  ALL_GATES,
  CLOSE_GATES,
  POST_GATES,
  PRE_GATES,
  REPORT_GATES,
} from "../lib/gates/runner.ts";
import { writeRepoFile } from "../lib/gates/files.ts";

import type { GateId, GateResult, GatesUserConfig, ParseAst } from "../lib/gates/types.ts";

const BASELINE = ".gates/baseline.json";
const parseAst: ParseAst = (code, options) => rolldownParseAst(code, { lang: options.lang });

/** 一个空仓根；用例结束后删除。 */
async function repoWith(files: Record<string, string> = {}): Promise<string> {
  const root = await mkdtemp(path.join(tmpdir(), "gates-cli-"));
  onTestFinished(async () => {
    await rm(root, { recursive: true, force: true });
  });
  await Promise.all(
    Object.entries(files).map(([relativePath, content]) =>
      writeRepoFile(root, relativePath, content),
    ),
  );
  return root;
}

/** 仓入口配置；默认只声明 selected 之外的门不适用。 */
function userOf(root: string, selected: readonly GateId[]): GatesUserConfig {
  return {
    repoRoot: root,
    parseAst,
    notApplicable: [...ALL_GATES, ...CLOSE_GATES].filter((id) => !selected.includes(id)),
  };
}

/** 假仓里的装配文件内容：只要存在且有字节，哈希就算得出来。 */
const HOST_TS = "export const host = 1;\n";

/** 收口一次 gatesCli 的输出。 */
async function runCli(
  user: GatesUserConfig,
  argv: readonly string[],
): Promise<{ readonly code: number; readonly out: string; readonly err: string }> {
  const out: string[] = [];
  const err: string[] = [];
  const outSpy = vi
    .spyOn(process.stdout, "write")
    .mockImplementation((chunk: string | Uint8Array) => {
      out.push(String(chunk));
      return true;
    });
  const errSpy = vi
    .spyOn(process.stderr, "write")
    .mockImplementation((chunk: string | Uint8Array) => {
      err.push(String(chunk));
      return true;
    });
  try {
    const code = await gatesCli(user, argv);
    return { code, out: out.join(""), err: err.join("") };
  } finally {
    outSpy.mockRestore();
    errSpy.mockRestore();
  }
}

/** 起一个回环 HTTP server，返回地址与关闭函数。 */
async function loopback(
  handler: Parameters<typeof createServer>[1],
): Promise<{ readonly url: string; readonly close: () => Promise<void> }> {
  const server = createServer(handler);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address !== null && typeof address === "object");
  return {
    url: `http://127.0.0.1:${String(address.port)}/api/auth/ok`,
    close: async () => {
      server.close();
      await once(server, "close");
    },
  };
}

describe("gatesCli 参数", () => {
  it("--only 缺值或不在表里退 3", async () => {
    const root = await repoWith();
    const missing = await runCli(userOf(root, []), ["--only"]);
    const bogus = await runCli(userOf(root, []), ["--only", "bogus"]);
    assert.equal(missing.code, 3);
    assert.equal(bogus.code, 3);
  });

  it("文本选项缺值、数值选项非正整数都退 3，且选项不能跨子命令", async () => {
    const root = await repoWith();
    const cases = [
      ["--command"],
      ["--url"],
      ["--nonce"],
      ["--pid", "0"],
      ["--pid", "abc"],
      ["--port", "-1"],
    ];
    const runs = await Promise.all(cases.map((argv) => runCli(userOf(root, []), argv)));
    for (const [index, run] of runs.entries()) {
      assert.equal(run.code, 3, cases[index]?.join(" "));
    }
  });

  it("--update 与 --init 互斥退 3", async () => {
    const root = await repoWith();
    const run = await runCli(userOf(root, []), ["--update", "--init"]);
    assert.equal(run.code, 3);
    assert.match(run.err, /不能同时使用/u);
  });
});

describe("gatesCli 运行与输出", () => {
  it("全部不适用时逐门打行并退 0", async () => {
    const root = await repoWith();
    const run = await runCli(userOf(root, []), []);
    assert.equal(run.code, 0);
    assert.match(run.out, /汇总：未通过 0/u);
    assert.match(run.out, /\[typecheck\]/u);
  });

  it("单门自评失败但读数未超过基线时输出说明，不出现失败 0 的静默矛盾", () => {
    const result: GateResult = {
      id: "secrets",
      title: "密钥",
      blocking: true,
      status: "fail",
      issues: [],
      notes: [],
    };
    const lines = renderResult(result, false, 0, false);
    assert.match(lines.join("\n"), /\[secrets\].*自评失败（不阻塞）/u);
    assert.match(lines.join("\n"), /门自评失败，但读数未超过基线/u);
  });

  it("--json 只打汇总 JSON", async () => {
    const root = await repoWith();
    const run = await runCli(userOf(root, []), ["--json"]);
    assert.equal(run.code, 0);
    const parsed: unknown = JSON.parse(run.out);
    assert.ok(typeof parsed === "object" && parsed !== null);
    assert.equal((parsed as { exitCode?: number }).exitCode, 0);
  });

  it("--pre / --post / --close / --report 的模式优先级落在结果集上", async () => {
    const root = await repoWith();
    const pre = await runCli(userOf(root, []), ["--pre"]);
    const post = await runCli(userOf(root, []), ["--post"]);
    const close = await runCli(userOf(root, []), ["--close"]);
    const report = await runCli(userOf(root, []), ["--report"]);
    assert.equal((pre.out.match(/^\[/gmu) ?? []).length, PRE_GATES.length);
    assert.equal((post.out.match(/^\[/gmu) ?? []).length, POST_GATES.length);
    assert.equal((close.out.match(/^\[/gmu) ?? []).length, CLOSE_GATES.length);
    assert.equal((report.out.match(/^\[/gmu) ?? []).length, REPORT_GATES.length);
    // 两段之并才是一次完整的 --all：漏一门等于它在 check 链里彻底不跑。
    assert.equal(PRE_GATES.length + POST_GATES.length, ALL_GATES.length);
  });

  it("--init 写出基线文件，--json 时不打中文回执", async () => {
    const root = await repoWith();
    const run = await runCli(userOf(root, []), ["--init", "--json"]);
    assert.equal(run.code, 0);
    assert.equal(run.out.includes("基线已写入"), false);
    const raw = await readFile(path.join(root, BASELINE), "utf8");
    const parsed: unknown = JSON.parse(raw);
    assert.ok(typeof parsed === "object" && parsed !== null);
    assert.equal((parsed as { version?: number }).version, 1);
  });

  it("--init 把本次读数记进基线（首次建立不要求全绿）", async () => {
    const root = await repoWith({
      "a.ts": `export const key = "${["AKIA", "ABCDEFGHIJKLMNOP"].join("")}";\n`,
    });
    const run = await runCli(userOf(root, ["secrets"]), ["--init"]);
    assert.equal(run.code, 1);
    const raw = await readFile(path.join(root, BASELINE), "utf8");
    const parsed = JSON.parse(raw) as { gates?: Record<string, { count?: number }> };
    assert.ok((parsed.gates?.["secrets"]?.count ?? 0) > 0);
  });

  it("--init 只创建不覆盖：已有基线时退 3 且文件逐字节不变", async () => {
    const original = `${JSON.stringify({ version: 1, gates: { secrets: { count: 0 } } }, null, 2)}\n`;
    const root = await repoWith({ [BASELINE]: original });
    const run = await runCli(userOf(root, ["secrets"]), ["--init"]);
    assert.equal(run.code, 3);
    assert.match(run.err, /只允许创建不存在的基线/u);
    assert.equal(await readFile(path.join(root, BASELINE), "utf8"), original);
  });

  it("--init 不接受 --report / --only / --pre 等局部模式，退 3", async () => {
    const root = await repoWith();
    const report = await runCli(userOf(root, []), ["--report", "--init"]);
    const only = await runCli(userOf(root, ["secrets"]), ["--init", "--only", "secrets"]);
    const pre = await runCli(userOf(root, []), ["--init", "--pre"]);
    for (const run of [report, only, pre]) {
      assert.equal(run.code, 3);
      assert.match(run.err, /--init 只允许/u);
    }
  });

  it("--update 不接受 --report，退 3", async () => {
    const root = await repoWith();
    const run = await runCli(userOf(root, []), ["--update", "--report"]);
    assert.equal(run.code, 3);
    assert.match(run.err, /--update 不接受 --report/u);
  });

  it("普通运行遇到无效基线时不跑门并退 2", async () => {
    const root = await repoWith({
      ".gates/baseline.json": JSON.stringify({ version: 1, gates: { secrets: { count: -1 } } }),
    });
    const run = await runCli(userOf(root, []), []);
    assert.equal(run.code, 2);
    assert.match(run.err, /不跑门/u);
  });

  it("--init 遇到已有无效基线也拒绝覆盖，退 3", async () => {
    const original = JSON.stringify({ version: 1, gates: { secrets: { count: -1 } } });
    const root = await repoWith({ ".gates/baseline.json": original });
    const run = await runCli(userOf(root, ["secrets"]), ["--init"]);
    assert.equal(run.code, 3);
    assert.match(run.err, /已存在但无效/u);
    assert.equal(await readFile(path.join(root, BASELINE), "utf8"), original);
  });

  it("--update 不存在基线时退 3，不凭空创建", async () => {
    const root = await repoWith();
    const run = await runCli(userOf(root, ["secrets"]), ["--update"]);
    assert.equal(run.code, 3);
    assert.match(run.err, /请先用 --init/u);
    await assert.rejects(readFile(path.join(root, BASELINE), "utf8"));
  });

  it("--update 无拒绝时写回基线", async () => {
    const root = await repoWith({
      ".gates/baseline.json": JSON.stringify({ version: 1, gates: {} }),
    });
    const run = await runCli(userOf(root, ["secrets"]), ["--update", "--only", "secrets"]);
    assert.equal(run.code, 0);
    assert.match(run.out, /基线已写入/u);
    const raw = await readFile(path.join(root, BASELINE), "utf8");
    const parsed = JSON.parse(raw) as { gates?: Record<string, unknown> };
    assert.ok(parsed.gates?.["secrets"] !== undefined);
  });

  it("白名单摘要变了拒绝 --update", async () => {
    const root = await repoWith({
      ".gates/baseline.json": JSON.stringify({
        version: 1,
        gates: {},
        unchecked: { "yarn.lock": "deadbeefdeadbeef" },
      }),
      "yarn.lock": "lockfileVersion: 9\n",
    });
    const user: GatesUserConfig = {
      ...userOf(root, []),
      unchecked: [{ pattern: "yarn.lock", checkedBy: "npm audit", reason: "第三方锁文件" }],
    };
    const run = await runCli(user, ["--update"]);
    assert.equal(run.code, 1);
    assert.match(run.err, /内容已变/u);
  });

  it("白名单文件读不到时拒绝 --update，不把读不到当成没变化", async () => {
    const root = await repoWith({
      ".gates/baseline.json": JSON.stringify({
        version: 1,
        gates: {},
        unchecked: { "blocked.lock": "deadbeefdeadbeef" },
      }),
      "blocked.lock": "lockfileVersion: 9\n",
    });
    const blocked = path.join(root, "blocked.lock");
    const isWindows = process.platform === "win32";
    if (isWindows) {
      // Windows 的 chmod 不阻断读取；换成同名目录，让条目零命中、摘要表拒绝更新。
      await rm(blocked);
      await mkdir(blocked);
    }
    if (!isWindows) {
      await chmod(blocked, 0o000);
    }
    const user: GatesUserConfig = {
      ...userOf(root, []),
      unchecked: [{ pattern: "blocked.lock", checkedBy: "npm audit", reason: "第三方锁文件" }],
    };
    const run = await runCli(user, ["--update"]);
    assert.equal(run.code, 1);
    assert.match(run.err, isWindows ? /一个文件都没命中/u : /读不到正文/u);
  });

  it("白名单条目一个文件都没命中时也拒绝 --update", async () => {
    const root = await repoWith({
      ".gates/baseline.json": JSON.stringify({
        version: 1,
        gates: {},
        unchecked: { "gone.lock": "deadbeefdeadbeef" },
      }),
    });
    const user: GatesUserConfig = {
      ...userOf(root, []),
      unchecked: [{ pattern: "gone.lock", checkedBy: "npm audit", reason: "第三方锁文件" }],
    };
    const run = await runCli(user, ["--update"]);
    assert.equal(run.code, 1);
    assert.match(run.err, /一个文件都没命中/u);
  });

  it("报告门问题超过五条时折行", async () => {
    const root = await repoWith({
      "a.css": [
        ".a{background:#111111}",
        ".b{background:#222222}",
        ".c{background:#333333}",
        ".d{background:#444444}",
        ".e{background:#555555}",
        ".f{background:#666666}",
      ].join("\n"),
    });
    const run = await runCli(userOf(root, ["colors"]), ["--only", "colors"]);
    assert.equal(run.code, 0);
    assert.match(run.out, /…另有 1 条/u);
  });

  it("锁目录不可写时把写入失败报到 stderr 并退 1", async () => {
    const root = await repoWith({
      ".gates/baseline.json": JSON.stringify({ version: 1, gates: {} }),
    });
    const gateDir = path.join(root, ".gates");
    const baselineFile = path.join(gateDir, "baseline.json");
    // Windows 的目录 chmod 不改变写入权限；把基线文件设成只读，走同一条写入失败分支。
    const locked = process.platform === "win32" ? baselineFile : gateDir;
    await chmod(locked, process.platform === "win32" ? 0o444 : 0o500);
    try {
      const run = await runCli(userOf(root, ["secrets"]), ["--update", "--only", "secrets"]);
      assert.equal(run.code, 1);
      assert.match(run.err, /基线写入失败/u);
    } finally {
      await chmod(locked, process.platform === "win32" ? 0o644 : 0o700);
    }
  });

  it("--update 遇到损坏基线时退 2 且文件逐字节不变", async () => {
    const original =
      '{\n  "version": 1,\n  "gates": {\n    "secrets": {\n      "count": -1\n    }\n  }\n}\n';
    const root = await repoWith({ [BASELINE]: original });
    const run = await runCli(userOf(root, ["secrets"]), ["--update"]);
    assert.equal(run.code, 2);
    assert.match(run.err, /基线无效/u);
    assert.equal(await readFile(path.join(root, BASELINE), "utf8"), original);
  });

  it("--update 遇到上调拒绝并退 1", async () => {
    const root = await repoWith({
      ".gates/baseline.json": JSON.stringify({ version: 1, gates: { secrets: { count: 0 } } }),
      "a.ts": `export const key = "${["AKIA", "ABCDEFGHIJKLMNOP"].join("")}";\n`,
    });
    const run = await runCli(userOf(root, ["secrets"]), ["--update", "--only", "secrets"]);
    assert.equal(run.code, 1);
    assert.match(run.err, /上调|拒绝/u);
  });
});

describe("gatesCli record", () => {
  const args = ["record", "--command", "dsh start", "--ok"] as const;

  it("缺 --command / --ok / 定位参数都退 3", async () => {
    const root = await repoWith();
    const noCommand = await runCli(userOf(root, []), ["record"]);
    const noOk = await runCli(userOf(root, []), ["record", "--command", "x"]);
    const noLocation = await runCli(userOf(root, []), args);
    assert.equal(noCommand.code, 3);
    assert.equal(noOk.code, 3);
    assert.equal(noLocation.code, 3);
  });

  it("严格拒绝未知旗标、重复选项、模式冲突、跨子命令与多余位置参数", async () => {
    const root = await repoWith();
    const cases = [
      ["--bogus"],
      ["--all", "--pre"],
      ["--json", "--json"],
      ["--only", "secrets", "--only", "secrets"],
      ["run", "--command", "x"],
      ["record", "--all"],
      ["--all", "record"],
    ];
    const runs = await Promise.all(cases.map((argv) => runCli(userOf(root, []), argv)));
    for (const [index, run] of runs.entries()) {
      assert.equal(run.code, 3, cases[index]?.join(" "));
    }
  });

  it("裸值以 -- 开头时拒绝，--name=value 形式可传 -- 开头的命令", async () => {
    const root = await repoWith({ "host.ts": HOST_TS, "cordis.patch.yml": "[]\n" });
    const server = await loopback((_request, response) => {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ ok: true, nonce: "n" }));
    });
    onTestFinished(async () => {
      await server.close();
    });
    const location = [
      "--url",
      server.url,
      "--nonce",
      "n",
      "--pid",
      String(process.pid),
      "--port",
      "1",
    ];
    const bare = await runCli(userOf(root, []), [
      "record",
      "--command",
      "--foo",
      "--ok",
      ...location,
    ]);
    assert.equal(bare.code, 3);
    assert.match(bare.err, /需要一个值/u);

    const inline = await runCli(userOf(root, []), [
      "record",
      "--command=--foo",
      "--ok",
      ...location,
    ]);
    assert.equal(inline.code, 0);
    const evidence = JSON.parse(
      await readFile(path.join(root, ".gates/assembly.json"), "utf8"),
    ) as { command?: string };
    assert.equal(evidence.command, "--foo");
  });

  it("nonce 不回显、非回环 URL 与越界端口都在写证据前拒绝", async () => {
    const root = await repoWith({ "host.ts": HOST_TS, "cordis.patch.yml": "[]\n" });
    const server = await loopback((_request, response) => {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ ok: true, nonce: "other" }));
    });
    onTestFinished(async () => {
      await server.close();
    });
    const base = [
      "record",
      "--command",
      "dsh",
      "--ok",
      "--nonce",
      "n",
      "--pid",
      String(process.pid),
      "--port",
      "1",
    ];
    const mismatch = await runCli(userOf(root, []), [...base, "--url", server.url]);
    assert.equal(mismatch.code, 1);
    assert.match(mismatch.err, /nonceOk=false/u);

    const outside = await runCli(userOf(root, []), [...base, "--url", "http://192.0.2.1:1/api"]);
    assert.equal(outside.code, 3);
    assert.match(outside.err, /回环/u);

    const badPort = await runCli(userOf(root, []), [
      "record",
      "--command",
      "dsh",
      "--ok",
      "--nonce",
      "n",
      "--pid",
      String(process.pid),
      "--url",
      server.url,
      "--port",
      "65536",
    ]);
    assert.equal(badPort.code, 3);
    assert.match(badPort.err, /1-65535/u);
  });

  it("--live 与手动定位参数互斥，退 3", async () => {
    const root = await repoWith();
    const run = await runCli(userOf(root, []), ["record", "--live", "--command", "dsh", "--ok"]);
    assert.equal(run.code, 3);
    assert.match(run.err, /不接受手动定位参数/u);
  });

  it("http 探测失败退 1", async () => {
    const root = await repoWith();
    const run = await runCli(userOf(root, []), [
      ...args,
      "--url",
      "http://127.0.0.1:1/api/auth/ok",
      "--nonce",
      "n",
      "--pid",
      String(process.pid),
      "--port",
      "1",
    ]);
    assert.equal(run.code, 1);
    assert.match(run.err, /HTTP 检查失败/u);
  });

  it("http 非 200、json 不为 ok、子进程不在都退 1", async () => {
    const root = await repoWith({ "host.ts": HOST_TS });
    const badStatus = await loopback((_request, response) => {
      response.writeHead(500, { "content-type": "application/json" });
      response.end(JSON.stringify({ ok: true, nonce: "n" }));
    });
    const notOk = await loopback((_request, response) => {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ ok: false }));
    });
    onTestFinished(async () => {
      await badStatus.close();
      await notOk.close();
    });
    const base = ["--nonce", "n", "--port", "1"];
    const runBadStatus = await runCli(userOf(root, []), [
      ...args,
      "--url",
      badStatus.url,
      "--pid",
      String(process.pid),
      ...base,
    ]);
    const runNotOk = await runCli(userOf(root, []), [
      ...args,
      "--url",
      notOk.url,
      "--pid",
      String(process.pid),
      ...base,
    ]);
    const runDeadChild = await runCli(userOf(root, []), [
      ...args,
      "--url",
      badStatus.url,
      "--pid",
      "999999",
      ...base,
    ]);
    assert.equal(runBadStatus.code, 1);
    assert.equal(runNotOk.code, 1);
    assert.equal(runDeadChild.code, 1);
  });

  it("未配置装配文件退 2", async () => {
    const root = await repoWith();
    const server = await loopback((_request, response) => {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ ok: true, nonce: "n" }));
    });
    onTestFinished(async () => {
      await server.close();
    });
    const run = await runCli({ ...userOf(root, []), assemblyFiles: [] }, [
      ...args,
      "--url",
      server.url,
      "--nonce",
      "n",
      "--pid",
      String(process.pid),
      "--port",
      "1",
    ]);
    assert.equal(run.code, 2);
    assert.match(run.err, /未配置装配文件/u);
  });

  it("装配文件缺失或路径非法时拒绝记录并点名", async () => {
    const root = await repoWith({ "host.ts": HOST_TS });
    const server = await loopback((_request, response) => {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ ok: true, nonce: "n" }));
    });
    onTestFinished(async () => {
      await server.close();
    });
    const base = [
      ...args,
      "--url",
      server.url,
      "--nonce",
      "n",
      "--pid",
      String(process.pid),
      "--port",
      "1",
    ];
    const missing = await runCli(userOf(root, []), base);
    assert.equal(missing.code, 2);
    assert.match(missing.err, /cordis\.patch\.yml/u);
    assert.match(missing.err, /不在仓库清单里/u);
    const invalid = await runCli({ ...userOf(root, []), assemblyFiles: ["./host.ts"] }, base);
    assert.equal(invalid.code, 2);
    assert.match(invalid.err, /路径无效/u);
    assert.match(invalid.err, /\.\/host\.ts/u);
  });

  it("真实启动通过后写出证据并退 0", async () => {
    const root = await repoWith({ "host.ts": HOST_TS, "cordis.patch.yml": "[]\n" });
    const server = await loopback((_request, response) => {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ ok: true, nonce: "n" }));
    });
    onTestFinished(async () => {
      await server.close();
    });
    const run = await runCli(userOf(root, []), [
      ...args,
      "--url",
      server.url,
      "--nonce",
      "n",
      "--pid",
      String(process.pid),
      "--port",
      "1",
    ]);
    assert.equal(run.code, 0);
    assert.match(run.out, /已记录装配证据/u);
    const raw = await readFile(path.join(root, ".gates/assembly.json"), "utf8");
    const parsed: unknown = JSON.parse(raw);
    assert.ok(typeof parsed === "object" && parsed !== null);
    assert.equal((parsed as { ok?: boolean }).ok, true);
    assert.equal((parsed as { command?: string }).command, "dsh start");
    assert.equal(typeof (parsed as { hash?: unknown }).hash, "string");
  });

  it("--live 走现场取证那一支：未配置装配文件按配置缺失退 2，不去起宿主", async () => {
    const root = await repoWith();
    const user: GatesUserConfig = { repoRoot: root, parseAst, assemblyFiles: [] };
    const run = await runCli(user, ["record", "--live"]);
    assert.equal(run.code, 2);
    assert.match(run.out, /未配置装配文件/u);
  });

  it("--live 的自定义启动器不存在时在起宿主前退 3", async () => {
    const root = await repoWith({ "host.ts": HOST_TS });
    const user: GatesUserConfig = { repoRoot: root, parseAst };
    const run = await runCli(user, ["record", "--live", "--dsh", path.join(root, "no-such-dsh")]);
    assert.equal(run.code, 3);
    assert.match(run.err, /不存在/u);
  }, 40_000);

  it("--live 与 --dsh 都进得了参数表（--dsh 缺值才退 3）", async () => {
    const root = await repoWith();
    const missing = await runCli(userOf(root, []), ["record", "--live", "--dsh"]);
    assert.equal(missing.code, 3);
    assert.match(missing.err, /--dsh 需要一个值/u);
  });
});
