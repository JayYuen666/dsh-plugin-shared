// isMainModule 的 realpath 回退：argv[1] 是符号链接时要比对真实路径，否则 `node <link>` 会被判成
// 「不是直接运行」。符号链接在 Windows 上要管理员权限，所以整份文件只在 POSIX 上收集——门控在
// vitest.config.ts 的配置层表达，源码里不出现 skipIf（仓内 silent-skip 门禁零容忍）。
import { mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { isMainModule } from "../../../build-shared.mjs";

describe("isMainModule 的 realpath 回退", () => {
  const originalArgv = [...process.argv];
  const roots: string[] = [];

  /** 建一个临时目录并登记清理。 */
  async function makeDir(): Promise<string> {
    const dir = await mkdtemp(path.join(tmpdir(), "dsh-build-shared-symlink-"));
    roots.push(dir);
    return dir;
  }

  /** 建一个真实文件（realpath 回退需要它存在）。 */
  async function makeFile(name: string): Promise<string> {
    const dir = await makeDir();
    const file = path.join(dir, name);
    await writeFile(file, "", "utf8");
    return file;
  }

  afterEach(() => {
    process.argv.splice(0, process.argv.length, ...originalArgv);
  });

  afterAll(async () => {
    await Promise.all(roots.map((dir) => rm(dir, { recursive: true, force: true })));
  });

  it("按真实路径比较符号链接", async () => {
    const file = await makeFile("entry.mjs");
    const link = `${file}.link`;
    await symlink(file, link);
    process.argv[1] = link;

    expect(isMainModule({ url: pathToFileURL(file).href })).toBe(true);
  });
});
