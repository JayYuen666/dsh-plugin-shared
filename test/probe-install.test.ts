// probe-install.mjs 的子进程级测试：PATH 注入假 npm（sh 脚本），验证说明符契约、manifest
// 形状校验、两步调用的顺序与参数、第一步失败不跑 ci、npm 无法启动的诊断。Windows 的
// spawnSync 不经 shell 解析不到 sh 脚本，整组按平台跳过（先例：build-shared 的符号链接用例）。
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

/** 假 npm 把收到的参数按行追加到 $FAKE_NPM_LOG；install 步的退出码由 FAKE_NPM_INSTALL_EXIT 控制。 */
async function makeFixture(installExit?: number, npmMissing = false): Promise<Fixture> {
  const dir = await mkdtemp(path.join(tmpdir(), "probe-install-test-"));
  const bin = path.join(dir, "bin");
  const logPath = path.join(dir, "calls.log");
  await mkdir(bin);
  const npm = path.join(bin, "npm");
  const shim = [
    "#!/bin/sh",
    String.raw`printf '%s\n' "$*" >> "$FAKE_NPM_LOG"`,
    'if [ "$1" = "install" ] && [ -n "$FAKE_NPM_INSTALL_EXIT" ]; then',
    "  exit $FAKE_NPM_INSTALL_EXIT",
    "fi",
    "exit 0",
    "",
  ].join("\n");
  await writeFile(npm, shim);
  if (!npmMissing) {
    await chmod(npm, 0o755);
  }
  await writeFile(path.join(dir, MANIFEST), BASE_MANIFEST);
  return {
    dir,
    run: (args) =>
      // oxlint-disable-next-line node/no-sync -- 被测对象是同步编排的 CLI，测试必须以子进程同步形态调用它
      spawnSync(process.execPath, [SCRIPT, ...args], {
        cwd: dir,
        encoding: "utf8",
        env: {
          ...process.env,
          // PATH 只含 bin：无执行位的假 npm 是唯一候选，spawnSync 才确定性地报启动失败
          // （否则 libuv 会跳过它继续搜 PATH，跑到机器上真实的 npm，错误路径根本触发不了）。
          PATH: npmMissing ? bin : `${bin}:${process.env["PATH"]}`,
          FAKE_NPM_LOG: logPath,
          FAKE_NPM_INSTALL_EXIT: installExit === undefined ? "" : String(installExit),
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

describe.skipIf(process.platform === "win32")("probe-install.mjs（假 npm 子进程）", () => {
  it("两步调用顺序与参数：先 lockfile-only 再 ci，两步都带 --include=dev", async () => {
    const fx = await makeFixture();
    try {
      const result = fx.run(["ms"]);
      expect(result.status).toBe(0);
      await expect(fx.calls()).resolves.toStrictEqual([INSTALL_ARGS, CI_ARGS]);
    } finally {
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
      expect(fx.run(["--prod", "@jayyuen66/dsh-plugin-shared@file:/tmp/pkg/x.tgz"]).status).toBe(0);
      expect(readManifest(fx.dir).dependencies).toStrictEqual({
        "@jayyuen66/dsh-plugin-shared": "file:/tmp/pkg/x.tgz",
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

  it("第一步失败不跑 ci", async () => {
    const fx = await makeFixture(1);
    try {
      const result = fx.run(["ms"]);
      expect(result.status).toBe(1);
      await expect(fx.calls()).resolves.toStrictEqual([INSTALL_ARGS]);
    } finally {
      await fx.cleanup();
    }
  });

  it("npm 无法启动时点名启动失败，而不是打印退出码", async () => {
    const fx = await makeFixture(undefined, true);
    try {
      const result = fx.run(["ms"]);
      expect(result.status).toBe(1);
      expect(result.stderr).toContain("npm 无法启动");
      await expect(fx.calls()).resolves.toStrictEqual([]);
    } finally {
      await fx.cleanup();
    }
  });
});
