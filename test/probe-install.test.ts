// probe-install.mjs 的子进程级测试：PATH 注入假 npm（sh 脚本），验证说明符契约、manifest
// 形状校验、npm 版本 / lockfile-only / ci 的调用顺序与参数、第一步失败不跑 ci、npm 无法启动
// 的诊断。
// 平台/运行时门控在配置层：Windows 的 spawnSync 不经 shell 解析不到 sh 脚本，所以
// vitest.config.ts 在 win32 上把本文件与 test/platform/posix/** 一起排除出收集面；探针自身
// 拒绝不在 Node 支持范围 ^24.22.3 || >=26.13.1 内的运行时，这类运行时也由配置整份移出收集面。
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";

const SCRIPT = path.resolve(import.meta.dirname, "../probe-install.mjs");
const MANIFEST = "package.json";
const FIXTURE_NAME = "probe-fixture";
const BASE_MANIFEST = `${JSON.stringify({ name: FIXTURE_NAME, version: "1.0.0" })}\n`;
const INSTALL_ARGS = "install --package-lock-only --include=dev --no-audit --no-fund";
const CI_ARGS = "ci --include=dev --no-audit --no-fund";
const VERSION_ARGS = "--version";
const MARKER = ".probe-install-ok";

interface FixtureManifest {
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
}

interface Fixture {
  dir: string;
  run: (args: string[]) => ReturnType<typeof spawnSync>;
  calls: () => Promise<string[]>;
  cleanup: () => Promise<void>;
}

/** 假 npm 的 lockfile 形态：ok 带 integrity 并按锁名造 node_modules/<name>/package.json
 *  （供探针的收尾回读）；no-integrity 缺哈希（git / http tarball 的形状）；no-entry 里根本
 *  没有条目（"装了个寂寞"）；none 干脆不写锁。 */
type LockMode = "ok" | "no-integrity" | "no-entry" | "none";

/** 假 npm 把收到的参数按行追加到 $FAKE_NPM_LOG；对 --version 固定回 11.0.0（满足探针的
 *  npm >= 9），install 步的退出码由 FAKE_NPM_INSTALL_EXIT 控制。锁文件与 node_modules 由
 *  lockgen 按当次 package.json 现造——被测脚本的收尾校验读的就是这两份。 */
async function makeFixture(
  installExit?: number,
  npmMissing = false,
  lockMode: LockMode = "ok",
): Promise<Fixture> {
  const dir = await mkdtemp(path.join(tmpdir(), "probe-install-test-"));
  const bin = path.join(dir, "bin");
  const logPath = path.join(dir, "calls.log");
  await mkdir(bin);
  const lockgen = path.join(dir, "lockgen.mjs");
  await writeFile(
    lockgen,
    [
      'import { mkdirSync, readFileSync, writeFileSync } from "node:fs";',
      'if (process.env["FAKE_NPM_LOCK_MODE"] === "none") { process.exit(0); }',
      'const m = JSON.parse(readFileSync("package.json", "utf8"));',
      'const packages = { "": { name: m.name, version: m.version } };',
      'for (const key of ["dependencies", "devDependencies"]) {',
      "  for (const name of Object.keys(m[key] ?? {})) {",
      '    if (process.env["FAKE_NPM_LOCK_MODE"] === "no-entry") { continue; }',
      '    const entry = { version: "1.0.0", resolved: "https://registry.npmjs.org/" + name };',
      '    if (process.env["FAKE_NPM_LOCK_MODE"] !== "no-integrity") { entry.integrity = "sha512-fake"; }',
      '    packages["node_modules/" + name] = entry;',
      '    if (process.env["FAKE_NPM_LOCK_MODE"] === "ok") {',
      '      const dir = "node_modules/" + name;',
      "      mkdirSync(dir, { recursive: true });",
      String.raw`      writeFileSync(dir + "/package.json", JSON.stringify({ name, version: "1.0.0" }) + "\n");`,
      "    }",
      "  }",
      "}",
      String.raw`writeFileSync("package-lock.json", JSON.stringify({ name: m.name, lockfileVersion: 3, packages }, null, 2) + "\n");`,
      "",
    ].join("\n"),
  );
  const npm = path.join(bin, "npm");
  const shim = [
    "#!/bin/sh",
    String.raw`printf '%s\n' "$*" >> "$FAKE_NPM_LOG"`,
    'if [ "$1" = "--version" ]; then',
    '  echo "11.0.0"',
    "  exit 0",
    "fi",
    'if [ "$1" = "install" ] && [ -n "$FAKE_NPM_INSTALL_EXIT" ]; then',
    "  exit $FAKE_NPM_INSTALL_EXIT",
    "fi",
    'if [ "$1" = "install" ] || [ "$1" = "ci" ]; then',
    `  "${process.execPath}" "${lockgen}" || exit 1`,
    "fi",
    "exit 0",
    "",
  ].join("\n");
  await writeFile(npm, shim);
  if (!npmMissing) {
    await chmod(npm, 0o755);
  }
  await writeFile(path.join(dir, MANIFEST), BASE_MANIFEST);
  await writeFile(path.join(dir, MARKER), "");
  return {
    dir,
    run: (args) =>
      // oxlint-disable-next-line node/no-sync -- 被测对象是同步编排的 CLI，测试必须以子进程同步形态调用它
      spawnSync(process.execPath, [SCRIPT, ...args], {
        cwd: dir,
        encoding: "utf8",
        // 子进程必须自己到时：几步假 npm 都真起 node 进程，任何一步卡住（或将来夹具里多一步）
        // 都会让 CI 在这一格挂到 job 级超时。到时被杀后 status/signal 与「脚本报错」可区分，
        // 断言读的是 calls/status，不是时长。
        timeout: 120_000,
        killSignal: "SIGKILL",
        env: {
          ...process.env,
          // PATH 只含 bin，**两种夹具都一样**：这样「假 npm 没执行位」与「假 npm 起不来」
          // 才都确定性地落成 spawn 失败（libuv 找不到别的候选，不会跳到机器上真实的 npm）。
          // 以前只在 npmMissing 分支裁掉宿主 PATH，正常分支保留它——那一半等于允许 libuv 在
          // 假 npm 启动失败时继续搜下去，于是本该红的用例可能拿真 npm 跑绿。
          PATH: bin,
          FAKE_NPM_LOG: logPath,
          FAKE_NPM_INSTALL_EXIT: installExit === undefined ? "" : String(installExit),
          FAKE_NPM_LOCK_MODE: lockMode,
        },
      }),
    calls: async () => {
      try {
        return readFileSync(logPath, "utf8")
          .split("\n")
          .filter((line) => line !== "");
      } catch {
        return [];
      }
    },
    cleanup: async () => {
      await rm(dir, { recursive: true, force: true });
    },
  };
}

const readManifest = (dir: string): FixtureManifest =>
  JSON.parse(readFileSync(path.join(dir, MANIFEST), "utf8")) as FixtureManifest;

describe("probe-install.mjs（假 npm 子进程）", () => {
  it("调用顺序与参数：先查 npm 版本，再 lockfile-only，最后 ci，install 与 ci 都带 --include=dev", async () => {
    const fx = await makeFixture();
    try {
      const result = fx.run(["ms"]);

      expect(result.status).toBe(0);
      await expect(fx.calls()).resolves.toStrictEqual([VERSION_ARGS, INSTALL_ARGS, CI_ARGS]);
    } finally {
      await fx.cleanup();
    }
  });

  it("POSIX 忽略继承的 npm_execpath，按 PATH 找 npm", async () => {
    const fx = await makeFixture();
    const foreignCli = path.join(fx.dir, "foreign-npm-cli.js");
    await writeFile(foreignCli, "");
    const previous = process.env["npm_execpath"];
    process.env["npm_execpath"] = foreignCli;
    try {
      const result = fx.run(["ms"]);

      expect(result.status).toBe(0);
      await expect(fx.calls()).resolves.toStrictEqual([VERSION_ARGS, INSTALL_ARGS, CI_ARGS]);
    } finally {
      if (previous === undefined) {
        delete process.env["npm_execpath"];
      } else {
        process.env["npm_execpath"] = previous;
      }
      await fx.cleanup();
    }
  });

  it("说明符写入：裸包名视为 *，scoped 包名与范围逐字保留", async () => {
    const fx = await makeFixture();
    try {
      expect(fx.run(["ms", "@scope/pkg@^1.2.3"]).status).toBe(0);
      expect(readManifest(fx.dir).devDependencies).toStrictEqual({
        ms: "*",
        "@scope/pkg": "^1.2.3",
      });
    } finally {
      await fx.cleanup();
    }
  });

  it("tarball 阶段契约：--prod 写 dependencies，file: 说明符放行", async () => {
    const fx = await makeFixture();
    try {
      const tarball = path.join(fx.dir, "x.tgz");
      await writeFile(tarball, "");

      expect(fx.run(["--prod", `@jayyuen66/dsh-plugin-shared@file:${tarball}`]).status).toBe(0);
      expect(readManifest(fx.dir).dependencies).toStrictEqual({
        "@jayyuen66/dsh-plugin-shared": `file:${tarball}`,
      });
    } finally {
      await fx.cleanup();
    }
  });

  it("工作区协议的范围（catalog:/workspace:）当场拒绝，不碰 npm、不写 manifest", async () => {
    const fx = await makeFixture();
    try {
      for (const spec of ["react-dom@catalog:", "ms@workspace:^"]) {
        const result = fx.run([spec]);

        expect(result.status).toBe(2);
        expect(result.stderr).toContain("工作区协议");
      }

      expect(readManifest(fx.dir).devDependencies).toBeUndefined();
      await expect(fx.calls()).resolves.toStrictEqual([]);
    } finally {
      await fx.cleanup();
    }
  });

  it("未知选项直接拒绝，不碰 npm", async () => {
    const fx = await makeFixture();
    try {
      const result = fx.run(["--prdo", "ms"]);

      expect(result.status).toBe(2);
      expect(result.stderr).toContain("未知选项");
      await expect(fx.calls()).resolves.toStrictEqual([]);
    } finally {
      await fx.cleanup();
    }
  });

  it("无说明符拒绝", async () => {
    const fx = await makeFixture();
    try {
      expect(fx.run([]).status).toBe(2);
      await expect(fx.calls()).resolves.toStrictEqual([]);
    } finally {
      await fx.cleanup();
    }
  });

  it("依赖字段不是对象（数组）就拒绝改写", async () => {
    const fx = await makeFixture();
    try {
      await writeFile(
        path.join(fx.dir, MANIFEST),
        `${JSON.stringify({ name: FIXTURE_NAME, version: "1.0.0", devDependencies: [] })}\n`,
      );
      const result = fx.run(["ms"]);

      expect(result.status).toBe(2);
      expect(result.stderr).toContain("不是对象");
      expect(readManifest(fx.dir).devDependencies).toStrictEqual([]);
    } finally {
      await fx.cleanup();
    }
  });

  it("package.json 带 workspaces 就拒绝（探针目录必须是独立工程）", async () => {
    const fx = await makeFixture();
    try {
      await writeFile(
        path.join(fx.dir, MANIFEST),
        `${JSON.stringify({ name: FIXTURE_NAME, version: "1.0.0", workspaces: ["a"] })}\n`,
      );
      const result = fx.run(["ms"]);

      expect(result.status).toBe(2);
      expect(result.stderr).toContain("workspace");
    } finally {
      await fx.cleanup();
    }
  });

  it("祖先目录带 workspaces 也拒绝（探针按隔离策略拒绝）", async () => {
    const fx = await makeFixture();
    const parent = path.join(fx.dir, "..", `probe-install-ws-${String(Date.now())}`);
    try {
      const inner = path.join(parent, "probe");
      await mkdir(inner, { recursive: true });
      await writeFile(
        path.join(parent, MANIFEST),
        `${JSON.stringify({ name: "ws-root", version: "1.0.0", workspaces: ["probe"] })}\n`,
      );
      await writeFile(path.join(inner, MANIFEST), BASE_MANIFEST);
      await writeFile(path.join(inner, MARKER), "");
      // oxlint-disable-next-line node/no-sync -- 被测对象是同步编排的 CLI
      const result = spawnSync(process.execPath, [SCRIPT, "ms"], {
        cwd: inner,
        encoding: "utf8",
        env: { ...process.env, PATH: `${path.join(fx.dir, "bin")}:${process.env["PATH"]}` },
      });

      expect(result.status).toBe(2);
      expect(result.stderr).toContain("祖先");
      // 原样保留：探针目录的 manifest 一个字节都不该被改写。
      expect(readFileSync(path.join(inner, MANIFEST), "utf8")).toBe(BASE_MANIFEST);
    } finally {
      await rm(parent, { recursive: true, force: true });
      await fx.cleanup();
    }
  });

  it("保留名（__proto__ / constructor / prototype）与非法包名当场拒绝", async () => {
    const fx = await makeFixture();
    try {
      for (const spec of ["__proto__@1.0.0", "constructor@1.0.0", "prototype@1.0.0"]) {
        const result = fx.run([spec]);

        expect(result.status).toBe(2);
        expect(result.stderr).toContain("保留名");
      }
      // 包名文法：npm 不接受的名字写进依赖表只会让解析期报错，探针要在这里先拒。
      for (const spec of ["带中文@1.0.0", "a b@1.0.0"]) {
        const result = fx.run([spec]);

        expect(result.status).toBe(2);
        expect(result.stderr).toContain("包名不符合");
      }

      expect(readManifest(fx.dir).devDependencies).toBeUndefined();
      await expect(fx.calls()).resolves.toStrictEqual([]);
    } finally {
      await fx.cleanup();
    }
  });

  it("锁条目缺 integrity 就判红（npm ci 不会做哈希校验）", async () => {
    const fx = await makeFixture(undefined, false, "no-integrity");
    try {
      const result = fx.run(["ms"]);

      expect(result.status).toBe(1);
      expect(result.stderr).toContain("没有非空 integrity");
      expect(result.stderr).toContain("ms");
    } finally {
      await fx.cleanup();
    }
  });

  it("锁里没有 node_modules/<name> 条目就判红（声明的依赖等于没装）", async () => {
    const fx = await makeFixture(undefined, false, "no-entry");
    try {
      const result = fx.run(["ms"]);

      expect(result.status).toBe(1);
      expect(result.stderr).toContain("没有 node_modules");
    } finally {
      await fx.cleanup();
    }
  });

  it("npm ci 之后读不出 lockfile 就判红", async () => {
    const fx = await makeFixture(undefined, false, "none");
    try {
      const result = fx.run(["ms"]);

      expect(result.status).toBe(1);
      expect(result.stderr).toContain("package-lock.json");
    } finally {
      await fx.cleanup();
    }
  });

  it("第一步失败不跑 ci", async () => {
    const fx = await makeFixture(1);
    try {
      const result = fx.run(["ms"]);

      expect(result.status).toBe(1);
      await expect(fx.calls()).resolves.toStrictEqual([VERSION_ARGS, INSTALL_ARGS]);
    } finally {
      await fx.cleanup();
    }
  });

  it("npm 无法启动时点名启动失败，而不是打印退出码", async () => {
    const fx = await makeFixture(undefined, true);
    try {
      const result = fx.run(["ms"]);

      expect(result.status).toBe(2);
      expect(result.stderr).toContain("npm 无法启动");
      await expect(fx.calls()).resolves.toStrictEqual([]);
    } finally {
      await fx.cleanup();
    }
  });
});
