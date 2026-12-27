// lib/gates/files.ts —— 仓库文件清单与读写。
//
// 清单优先用 `git ls-files`（接入仓库都是独立 git 仓）：`--cached` 收已跟踪面，`--others --exclude-standard`
// 收「还没 git add、但也没被 .gitignore 忽略」的新文件。少了后一半，一个刚写坏的文件在 add 之前
// 不进任何门的扫描面——那正是最该被拦下的时刻。
// 没有 .git 时（verify:published 的 git archive 导出面、/tmp 夹具）退回递归遍历。
// 两条路径都跳过产物目录：门禁不该为 node_modules / dist / coverage 里的代码判红。

import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, readdir, realpath, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";

import { isErrnoCode } from "../errors.ts";
import { compareText } from "./text.ts";

import { runCommand } from "./exec.ts";

const SKIP_DIRS = new Set([".git", "node_modules", "dist", "coverage", ".gates"]);

/** 仓库相对路径里是否落在任一产物目录下（两条清单路径共用同一条判据）。 */
function skippedPath(relativePath: string): boolean {
  return relativePath.split("/").some((segment) => SKIP_DIRS.has(segment));
}

/** readdir 目录项里用到的三个面（属性签名，便于直接把 Dirent 传进来）。 */
interface DirEntry {
  readonly name: string;
  readonly isDirectory: () => boolean;
  readonly isFile: () => boolean;
}

/** 绝对路径转仓库相对的 POSIX 路径。 */
export function toRepoPath(repoRoot: string, absolutePath: string): string {
  return path.relative(repoRoot, absolutePath).split("\\").join("/");
}

/** 把仓库相对路径解析成绝对路径。 */
export function resolveRepoPath(repoRoot: string, relativePath: string): string {
  return path.resolve(repoRoot, relativePath);
}

/** 写/读的 containment：路径必须落在仓根内，`../` 与绝对路径都拒绝。 */
function containedRepoPath(repoRoot: string, relativePath: string): string {
  if (relativePath.includes("\0")) {
    throw new Error(`仓库路径含 NUL：${JSON.stringify(relativePath)}`);
  }
  if (path.isAbsolute(relativePath)) {
    throw new Error(`仓库路径必须是仓内相对路径：${JSON.stringify(relativePath)}`);
  }
  const absolute = resolveRepoPath(repoRoot, relativePath);
  const relative = path.relative(repoRoot, absolute);
  const escaped = relative === ".." || relative.startsWith(`..${path.sep}`);
  if (relative.length === 0 || escaped || path.isAbsolute(relative)) {
    throw new Error(`仓库路径越出仓根：${JSON.stringify(relativePath)}`);
  }
  return absolute;
}

/** 真实路径是否仍在仓根内；`path.relative` 的 `..` 与绝对路径都算逃逸。 */
function realPathEscapes(repoRoot: string, realPath: string): boolean {
  const relative = path.relative(repoRoot, realPath);
  return relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative);
}

/**
 * 在词法 containment 之后再做一次真实路径 containment。
 *
 * 只做词法判断时，`.gates` 指向仓外的符号链接会让 `writeRepoFile` / `readRepoFile`
 * 实际落在仓外。这里从目标往上找到最近一个真实存在的祖先（目标不存在时就是父目录），
 * 用它的 realpath 与仓根比较；`mkdir` 之前先查，避免先在仓外建出目录再拒绝。
 */
async function assertRealPathInside(repoRoot: string, absolute: string): Promise<void> {
  const realRoot = await realpath(repoRoot);
  let candidate = absolute;
  for (;;) {
    try {
      // oxlint-disable-next-line eslint/no-await-in-loop -- 要按最近存在祖先逐级回退，必须拿到上一级的结果才能决定下一级
      const resolved = await realpath(candidate);
      if (realPathEscapes(realRoot, resolved)) {
        throw new Error(`仓库路径的真实位置越出仓根：${JSON.stringify(absolute)}`);
      }
      return;
    } catch (error) {
      if (!isErrnoCode(error, "ENOENT")) {
        throw error;
      }
      const parent = path.dirname(candidate);
      if (parent === candidate) {
        return;
      }
      candidate = parent;
    }
  }
}

/** 递归遍历的产物面清单。 */
async function walkFiles(repoRoot: string, relativeDir: string, output: string[]): Promise<void> {
  const absoluteDir = path.join(repoRoot, relativeDir);
  // 读不到目录就是「清单不完整」，必须上抛；把它折成空目录会让漏网文件静默消失。
  const entries: DirEntry[] = await readdir(absoluteDir, {
    withFileTypes: true,
    encoding: "utf8",
  });
  for (const entry of entries) {
    const child = relativeDir.length === 0 ? entry.name : `${relativeDir}/${entry.name}`;
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) {
        // oxlint-disable-next-line eslint/no-await-in-loop -- 递归遍历逐目录串行，避免深层树同时打开过多目录句柄
        await walkFiles(repoRoot, child, output);
      }
    } else if (entry.isFile()) {
      output.push(child);
    }
  }
}

/**
 * 列出仓库文件（仓库相对 POSIX 路径，按字典序）。
 * @param repoRoot - 仓根绝对路径
 * @returns 文件清单
 */
export async function listRepoFiles(repoRoot: string): Promise<string[]> {
  if (!existsSync(repoRoot)) {
    throw new Error(`仓根不存在：${repoRoot}`);
  }
  const tracked = await runCommand(
    "git",
    ["-C", repoRoot, "ls-files", "-z", "--cached", "--others", "--exclude-standard"],
    { cwd: repoRoot },
  );
  if (tracked.code === 0) {
    if (tracked.truncated === true) {
      throw new Error("git ls-files 输出超过上限被截断：文件清单不完整，不能当扫描面");
    }
    return (
      tracked.stdout
        .split("\u0000")
        // git 路径也要过 SKIP_DIRS：进了索引或落在未跟踪面的产物目录（`git add coverage/` 这类误操作）
        // 一旦进入清单，就会在 lint 门里变成「没有检查器认领」的结构性红。
        .filter(
          (entry) =>
            entry.length > 0 &&
            !skippedPath(entry) &&
            // git 索引会保留 tracked-but-deleted 的路径；清单是「工作区里现在有什么」，
            // 不能把已删文件继续算进扫描面，否则 docs 的存在性检查会对着索引放行一条死链。
            existsSync(path.join(repoRoot, entry)),
        )
        .toSorted(compareText)
    );
  }
  // 有真实 git 索引却读不到是枚举失败，不是「空仓」；退回 walk 会把已跟踪面静默换成半份清单。
  // 只认 `.git/HEAD`：夹具里可能放一个空的 `.git/config`，那不是可用的仓库。
  if (existsSync(path.join(repoRoot, ".git", "HEAD"))) {
    throw new Error(
      `git ls-files 失败（exit ${String(tracked.code)}）：${tracked.error ?? tracked.stderr.slice(-300)}`,
    );
  }
  const output: string[] = [];
  await walkFiles(repoRoot, "", output);
  return output.toSorted(compareText);
}

/**
 * 读一个仓库文件。
 * @param repoRoot - 仓根
 * @param relativePath - 仓库相对路径
 * @returns UTF-8 正文
 */
export async function readRepoFile(repoRoot: string, relativePath: string): Promise<string> {
  const absolute = containedRepoPath(repoRoot, relativePath);
  await assertRealPathInside(repoRoot, absolute);
  return readFile(absolute, "utf8");
}

/**
 * 写一个仓库文件（自动建父目录，先写同目录临时文件再 rename）。
 *
 * rename 只保证「读者看到的是完整旧文件或完整新文件」，不保证「读过旧文件的人不能覆盖新文件」；
 * 需要条件写入的调用方必须自己把读取、比较与这次写入放进同一把锁（见 baseline 的 withBaselineLock）。
 * @param repoRoot - 仓根
 * @param relativePath - 仓库相对路径
 * @param content - 正文
 */
export async function writeRepoFile(
  repoRoot: string,
  relativePath: string,
  content: string,
): Promise<void> {
  const absolute = containedRepoPath(repoRoot, relativePath);
  const directory = path.dirname(absolute);
  await assertRealPathInside(repoRoot, absolute);
  await mkdir(directory, { recursive: true });
  await assertRealPathInside(repoRoot, absolute);
  const temporary = path.join(
    directory,
    `.${path.basename(absolute)}.${String(process.pid)}.${randomUUID()}.tmp`,
  );
  try {
    await writeFile(temporary, content, "utf8");
    // rename 前再确认一次：父目录在校验与写入之间被换成符号链接时，第二次检查会把它挡下。
    await assertRealPathInside(repoRoot, absolute);
    await rename(temporary, absolute);
  } catch (error) {
    await rm(temporary, { force: true }).catch(
      /* v8 ignore next -- 清理临时文件失败时只能保留原始错误，没有第二条上报路径 */
      () => null,
    );
    throw error;
  }
}

/**
 * 文件 mtime；文件不存在时为 null。
 * @param repoRoot - 仓根
 * @param relativePath - 仓库相对路径
 * @returns 毫秒时间戳或 null
 */
export async function mtimeOf(repoRoot: string, relativePath: string): Promise<number | null> {
  try {
    const absolute = containedRepoPath(repoRoot, relativePath);
    await assertRealPathInside(repoRoot, absolute);
    const metadata = await stat(absolute);
    return metadata.mtimeMs;
  } catch {
    return null;
  }
}
