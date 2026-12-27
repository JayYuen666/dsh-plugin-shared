// test/gates-live.test.ts —— 现场取证（lib/gates/live.ts）：不装真 dsh，用假宿主把三段判据都走一遍。
//
// 本文件用假宿主覆盖现场取证分支：启动行读不到、探针不通、探针不是 ok、宿主提前退出、
// add 失败、装配文件缺失等情况分别有对应用例。真实 dsh 启动与回环探针需在安装宿主的验收环境验证。
import { describe, it, onTestFinished } from "vitest";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import {
  PROBE_ID,
  activationProblem,
  PROBE_NAME,
  PROBE_PATH,
  PROFILE,
  defaultLauncher,
  isLoopbackUrl,
  parseBootUrl,
  probeFiles,
  probeOnce,
  launcherFrom,
  removeQuietly,
  resolveLiveOptions,
  runLive,
  saveEvidence,
} from "../lib/gates/live.ts";
import { resolveConfig } from "../lib/gates/config.ts";
import { parseAst as rolldownParseAst } from "rolldown/parseAst";
import { writeRepoFile } from "../lib/gates/files.ts";

import type { ParseAst } from "../lib/gates/types.ts";

const FAKE = path.resolve(import.meta.dirname, "fixtures/fake-dsh.mjs");
/** 假仓里的装配文件内容：只要存在且有字节，哈希就算得出来。 */
const HOST_TS = "export const host = 1;\n";
const PATCH_YML = "[]\n";
/** 没有装配文件的仓：只放一份普通源码。 */
const A_TS = "export const a = 1;\n";
const EVIDENCE = ".gates/assembly.json";
const FIELDS = {
  startedAt: "s",
  endedAt: "e",
  command: "c",
  url: "u",
  nonce: "n",
  pid: 1,
  port: 1,
  httpStatus: 200,
  jsonOk: true,
  childAlive: true,
};
const parseAst: ParseAst = (code, options) => rolldownParseAst(code, { lang: options.lang });

/** 一个带装配文件的临时仓根；用完删。 */
async function repoWith(files: Record<string, string>): Promise<string> {
  const root = await mkdtemp(path.join(tmpdir(), "gates-live-"));
  onTestFinished(async () => {
    await rm(root, { recursive: true, force: true });
  });
  await Promise.all(
    Object.entries(files).map(async ([relativePath, content]) => {
      await writeRepoFile(root, relativePath, content);
    }),
  );
  return root;
}

/** 把假宿主装成启动器（`node fake-dsh.mjs` 前面那段由 process.execPath 承担）。 */
function fakeLauncher(): { readonly file: string; readonly args: readonly string[] } {
  return { file: process.execPath, args: [FAKE] };
}

describe("live 现场取证", () => {
  it("默认启动器在 POSIX 上是 dsh，参数为空", () => {
    const launcher = defaultLauncher();
    assert.deepEqual(launcher.args, []);
    assert.match(launcher.file, /^dsh(?:\.cmd)?$/u);
  });

  it("启动行解析：端口与地址，读不懂给 null", () => {
    assert.deepEqual(parseBootUrl("dsh web: http://127.0.0.1:53871/?token=abc\n"), {
      url: "http://127.0.0.1:53871",
      port: 53_871,
    });
    assert.equal(parseBootUrl("dsh web: http://127.0.0.1:0/?token=x\n"), null);
    assert.equal(parseBootUrl("nothing here\n"), null);
  });

  it("启动行只接受回环地址，公网与非 http(s) 一律 null", () => {
    assert.equal(parseBootUrl("dsh web: http://192.0.2.1:53871/?token=abc\n"), null);
    assert.equal(parseBootUrl("dsh web: http://localhost.evil:53871/?token=abc\n"), null);
    assert.equal(parseBootUrl("dsh web: ftp://127.0.0.1:53871/?token=abc\n"), null);
    assert.equal(isLoopbackUrl("http://[::1]:53871/"), true);
    assert.equal(isLoopbackUrl("http://localhost:53871/"), true);
    assert.equal(isLoopbackUrl("http://0.0.0.0:53871/"), false);
  });

  it("不给选项时用默认启动器与默认超时", () => {
    const resolved = resolveLiveOptions();
    assert.equal(resolved.launcher.args.length, 0);
    assert.equal(resolved.timeoutMs, 180_000);
    assert.equal(resolved.probeDir, undefined);
  });

  it("--dsh 给了就用它，没给走 PATH，非法路径拒绝", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "gates-launcher-"));
    onTestFinished(async () => {
      await rm(dir, { recursive: true, force: true });
    });
    const executable = path.join(dir, "mydsh");
    await writeFile(executable, "#!/bin/sh\n", "utf8");
    await chmod(executable, 0o755);
    assert.deepEqual(await launcherFrom(executable, dir), {
      file: executable,
      args: [],
      shell: false,
    });
    const fallback = await launcherFrom(undefined, dir);
    if (typeof fallback === "string") {
      throw new TypeError(fallback);
    }
    assert.match(fallback.file, /^dsh(?:\.cmd)?$/u);
    const missing = await launcherFrom(path.join(dir, "missing"), dir);
    if (typeof missing !== "string") {
      throw new TypeError("missing launcher should be rejected");
    }
    assert.match(missing, /不存在/u);
    const metachar = await launcherFrom(`${executable};touch /tmp/x`, dir);
    if (typeof metachar !== "string") {
      throw new TypeError("shell metachar should be rejected");
    }
    assert.match(metachar, /shell 元字符/u);
    if (process.platform !== "win32") {
      const plain = path.join(dir, "plain");
      await writeFile(plain, "x", "utf8");
      await chmod(plain, 0o644);
      const nonExecutable = await launcherFrom(plain, dir);
      if (typeof nonExecutable !== "string") {
        throw new TypeError("non-executable launcher should be rejected");
      }
      assert.match(nonExecutable, /可执行权限/u);
    }
  });

  it("探针插件的三份文件自带 id、名字与路由", () => {
    const files = probeFiles();
    assert.deepEqual(Object.keys(files).toSorted(), [
      "cordis.patch.yml",
      "index.js",
      "package.json",
    ]);
    const manifest: unknown = JSON.parse(files["package.json"] ?? "{}");
    assert.equal(
      typeof manifest === "object" && manifest !== null ? Reflect.get(manifest, "name") : null,
      PROBE_NAME,
    );
    assert.match(
      files["index.js"] ?? "",
      new RegExp(PROBE_PATH.replaceAll("/", String.raw`\/`), "u"),
    );
    assert.match(files["cordis.patch.yml"] ?? "", new RegExp(PROBE_ID, "u"));
    assert.equal(PROFILE, "web");
  });

  it("宿主 stderr 里没有未激活读数时 activationProblem 给 null", () => {
    assert.equal(activationProblem(""), null);
    assert.equal(activationProblem("dsh web: http://127.0.0.1:1/?token=x\n"), null);
  });

  it("宿主 stderr 报「没激活 / 跳过 bundle」时 activationProblem 原样带出", () => {
    const inactive = "dsh: warning: 1 entry did not activate\nfake (x): failed to import\n";
    assert.equal(activationProblem(inactive), inactive.trim());
    const skipped = 'dsh: skipping profile bundle "@local/fake": 版本不符\n';
    assert.equal(activationProblem(skipped), skipped.trim());
  });

  it("探针连不上时 probeOnce 给 null", async () => {
    assert.equal(await probeOnce("http://127.0.0.1:9/gone", "n"), null);
  });

  it("probeOnce 只认回显本次 nonce 的成功", async () => {
    const server = createServer((_request, response) => {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ ok: true, nonce: "n" }));
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    assert.ok(address !== null && typeof address === "object");
    try {
      const url = `http://127.0.0.1:${String(address.port)}/probe`;
      assert.deepEqual(await probeOnce(url, "n"), {
        httpStatus: 200,
        jsonOk: true,
        nonceMatches: true,
      });
      const other = await probeOnce(url, "other");
      assert.equal(other?.nonceMatches, false);
    } finally {
      server.close();
      await once(server, "close");
    }
  });

  it("回收失败不外抛", async () => {
    let called = 0;
    await removeQuietly(async () => {
      called += 1;
      throw new Error("EBUSY");
    }, "/tmp/whatever");
    assert.equal(called, 1);
  });

  it("saveEvidence 未配置装配文件时返回提示且不写文件", async () => {
    const root = await repoWith({ "a.ts": A_TS });
    const config = resolveConfig({ repoRoot: root, parseAst, assemblyFiles: [] });
    const saved = await saveEvidence(config, ["a.ts"], FIELDS);
    assert.deepEqual(saved, { hash: null, problems: ["未配置装配文件"] });
  });

  it("装配文件不在清单里时 saveEvidence 不写证据并给出问题清单", async () => {
    const root = await repoWith({ "a.ts": A_TS });
    const config = resolveConfig({ repoRoot: root, parseAst });
    const saved = await saveEvidence(config, ["a.ts"], FIELDS);
    assert.equal(saved.hash, null);
    assert.equal(saved.problems.length, 2);
    assert.match(saved.problems.join("\n"), /host\.ts/u);
    assert.match(saved.problems.join("\n"), /cordis\.patch\.yml/u);
  });

  it("真回路：起假宿主、打探针、写证据、回收临时目录", async () => {
    const root = await repoWith({
      "host.ts": HOST_TS,
      "cordis.patch.yml": PATCH_YML,
    });
    const config = resolveConfig({ repoRoot: root, parseAst });
    const outcome = await runLive(config, { launcher: fakeLauncher(), timeoutMs: 20_000 });
    assert.equal(outcome.code, 0, outcome.err);
    assert.match(outcome.out, /已记录装配证据/u);
    const saved: unknown = JSON.parse(await readFile(path.join(root, EVIDENCE), "utf8"));
    assert.ok(typeof saved === "object" && saved !== null);
    const evidence = saved as Record<string, unknown>;
    assert.equal(evidence["version"], 1);
    assert.equal(evidence["ok"], true);
    assert.equal(evidence["httpStatus"], 200);
    assert.equal(evidence["jsonOk"], true);
    assert.equal(evidence["childAlive"], true);
    assert.match(String(evidence["command"]), /DSH_HOME=/u);
    assert.match(String(evidence["url"]), /\/__gates_probe$/u);
  });

  it("SIGTERM 不生效时补 SIGKILL 收尾", async () => {
    const root = await repoWith({ "host.ts": HOST_TS, "cordis.patch.yml": PATCH_YML });
    const config = resolveConfig({ repoRoot: root, parseAst });
    process.env["FAKE_DSH_MODE"] = "ignore-term";
    try {
      const outcome = await runLive(config, { launcher: fakeLauncher(), timeoutMs: 20_000 });
      assert.equal(outcome.code, 0, outcome.err);
    } finally {
      delete process.env["FAKE_DSH_MODE"];
    }
  }, 25_000);

  it("宿主报有插件没激活时退 1，且不写证据（探针 200 不算数）", async () => {
    const root = await repoWith({ "host.ts": HOST_TS });
    const config = resolveConfig({ repoRoot: root, parseAst });
    process.env["FAKE_DSH_MODE"] = "inactive";
    try {
      const outcome = await runLive(config, { launcher: fakeLauncher(), timeoutMs: 20_000 });
      assert.equal(outcome.code, 1);
      assert.match(outcome.err, /没有激活/u);
      assert.match(outcome.err, /did not activate/u);
    } finally {
      delete process.env["FAKE_DSH_MODE"];
    }
    await assert.rejects(readFile(path.join(root, EVIDENCE), "utf8"));
  }, 20_000);

  it("宿主给不出启动行时退 1，且不写证据", async () => {
    const root = await repoWith({ "host.ts": HOST_TS });
    const config = resolveConfig({ repoRoot: root, parseAst });
    process.env["FAKE_DSH_MODE"] = "no-boot";
    try {
      const outcome = await runLive(config, { launcher: fakeLauncher(), timeoutMs: 1000 });
      assert.equal(outcome.code, 1);
      assert.match(outcome.err, /启动行/u);
    } finally {
      delete process.env["FAKE_DSH_MODE"];
    }
    await assert.rejects(readFile(path.join(root, EVIDENCE), "utf8"));
  }, 20_000);

  it("宿主一起就退出时退 1", async () => {
    const root = await repoWith({ "host.ts": HOST_TS });
    const config = resolveConfig({ repoRoot: root, parseAst });
    process.env["FAKE_DSH_MODE"] = "exit-immediately";
    try {
      const outcome = await runLive(config, { launcher: fakeLauncher(), timeoutMs: 5000 });
      assert.equal(outcome.code, 1);
    } finally {
      delete process.env["FAKE_DSH_MODE"];
    }
  }, 20_000);

  it("探针连不上时退 1", async () => {
    const root = await repoWith({ "host.ts": HOST_TS });
    const config = resolveConfig({ repoRoot: root, parseAst });
    process.env["FAKE_DSH_MODE"] = "ghost";
    try {
      const outcome = await runLive(config, { launcher: fakeLauncher(), timeoutMs: 1500 });
      assert.equal(outcome.code, 1);
      assert.match(outcome.err, /httpStatus=no-response/u);
    } finally {
      delete process.env["FAKE_DSH_MODE"];
    }
  }, 20_000);

  it("探针不是 200 或 ok 不为真时退 1", async () => {
    const root = await repoWith({ "host.ts": HOST_TS });
    const config = resolveConfig({ repoRoot: root, parseAst });
    process.env["FAKE_DSH_MODE"] = "probe-500";
    try {
      const outcome = await runLive(config, { launcher: fakeLauncher(), timeoutMs: 2000 });
      assert.equal(outcome.code, 1);
      assert.match(outcome.err, /httpStatus=500/u);
    } finally {
      delete process.env["FAKE_DSH_MODE"];
    }
  }, 20_000);

  it("add 失败时退 1 并带出工具 stderr", async () => {
    const root = await repoWith({ "host.ts": HOST_TS });
    const config = resolveConfig({ repoRoot: root, parseAst });
    process.env["FAKE_DSH_MODE"] = "add-fail";
    try {
      const outcome = await runLive(config, { launcher: fakeLauncher(), timeoutMs: 5000 });
      assert.equal(outcome.code, 1);
      assert.match(outcome.err, /plugin add/u);
      assert.match(outcome.err, /fake add failed/u);
    } finally {
      delete process.env["FAKE_DSH_MODE"];
    }
  }, 20_000);

  it("第二次 add（探针）失败时退 1", async () => {
    const root = await repoWith({ "host.ts": HOST_TS });
    const config = resolveConfig({ repoRoot: root, parseAst });
    process.env["FAKE_DSH_MODE"] = "probe-add-fail";
    try {
      const outcome = await runLive(config, { launcher: fakeLauncher(), timeoutMs: 5000 });
      assert.equal(outcome.code, 1);
    } finally {
      delete process.env["FAKE_DSH_MODE"];
    }
  }, 20_000);

  it("给了探针目录时 add 失败照样退 1，且只清自己的临时 HOME", async () => {
    const root = await repoWith({ "host.ts": HOST_TS });
    const probeDir = await mkdtemp(path.join(tmpdir(), "gates-probe-fail-"));
    onTestFinished(async () => {
      await rm(probeDir, { recursive: true, force: true });
    });
    const config = resolveConfig({ repoRoot: root, parseAst });
    process.env["FAKE_DSH_MODE"] = "probe-add-fail";
    try {
      const outcome = await runLive(config, {
        launcher: fakeLauncher(),
        timeoutMs: 5000,
        probeDir,
      });
      assert.equal(outcome.code, 1);
      assert.match(outcome.err, /plugin add/u);
    } finally {
      delete process.env["FAKE_DSH_MODE"];
    }
    // 探针目录是调用方给的，引擎不许删它。
    assert.match(
      await readFile(path.join(probeDir, "package.json"), "utf8"),
      /gates-assembly-probe/u,
    );
  }, 20_000);

  it("未配置装配文件时按配置缺失退 2", async () => {
    const root = await repoWith({ "a.ts": A_TS });
    const config = resolveConfig({ repoRoot: root, parseAst, assemblyFiles: [] });
    const outcome = await runLive(config, { launcher: fakeLauncher(), timeoutMs: 1000 });
    assert.equal(outcome.code, 2);
    assert.match(outcome.out, /未配置装配文件/u);
  });

  it("装配文件不在当前工作树时退 2 并点名缺失项", async () => {
    const root = await repoWith({ "a.ts": A_TS });
    const config = resolveConfig({ repoRoot: root, parseAst });
    const outcome = await runLive(config, { launcher: fakeLauncher(), timeoutMs: 20_000 });
    assert.equal(outcome.code, 2);
    assert.match(outcome.err, /装配文件不完整/u);
    assert.match(outcome.err, /host\.ts/u);
    assert.match(outcome.err, /cordis\.patch\.yml/u);
  }, 25_000);

  it("给了探针目录就沿用，收尾不删它", async () => {
    const root = await repoWith({ "host.ts": HOST_TS, "cordis.patch.yml": PATCH_YML });
    const probeDir = await mkdtemp(path.join(tmpdir(), "gates-probe-keep-"));
    onTestFinished(async () => {
      await rm(probeDir, { recursive: true, force: true });
    });
    const config = resolveConfig({ repoRoot: root, parseAst });
    const outcome = await runLive(config, {
      launcher: fakeLauncher(),
      timeoutMs: 20_000,
      probeDir,
    });
    assert.equal(outcome.code, 0, outcome.err);
    const written = await readFile(path.join(probeDir, "cordis.patch.yml"), "utf8");
    assert.match(written, new RegExp(PROBE_ID, "u"));
  }, 25_000);
});
