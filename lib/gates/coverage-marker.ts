// lib/gates/coverage-marker.ts —— 覆盖率运行标记。
//
// 修复的根因：mtime 只能证明「文件比报告新/旧」，不能证明报告由本次测试产出。
// 这里挂一个 Vitest reporter：
//  - `onTestRunStart` 先删旧标记：失败的测试运行不会留下可复用的标记；
//  - `onFinishedReportCoverage` 在覆盖率报告落盘之后写标记，记录报告哈希与
//    「目标源码 + 用例 + 配置」的内容哈希。`reportOnFailure:true` 时这个钩子
//    在失败运行里也会被调用，因此再加 `onTestRunEnd` 的 passed 位：只有成功运行
//    才写标记；旧标记在 run 开始时已删除，失败运行不会留下可复用证据。
//
// 标记不是信任边界（本机进程都能写），它解决的是「误用旧报告」而不是防伪造。

import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";

import { listRepoFiles, readRepoFile } from "./files.ts";
import { isCoverageInputFile, isCoverageTargetFile, normalizeRepoPath } from "./coverage-scope.ts";

import type { Reporter, Vitest } from "vitest/node";

export const COVERAGE_MARKER = "coverage/coverage-run.json";

/** 标记形状；schema 变化时 gate 直接判 no-evidence，不做向后兼容猜测。 */
export interface CoverageRunMarker {
  readonly schema: 1;
  readonly runId: string;
  readonly finishedAt: string;
  readonly reportSha256: string;
  readonly inputSha256: string;
  readonly inputCount: number;
  readonly targets: readonly string[];
}

/** 输入的排序与哈希：路径 + NUL + 正文 + NUL，配置与 gate 两侧必须逐字节同序。 */
export async function digestCoverageInputs(
  files: readonly string[],
  read: (file: string) => Promise<string>,
): Promise<{
  readonly sha256: string;
  readonly count: number;
  readonly targets: readonly string[];
}> {
  const inputs = files
    .map((file) => normalizeRepoPath(file))
    .filter((file) => isCoverageInputFile(file))
    .toSorted();
  const targets = inputs.filter((file) => isCoverageTargetFile(file));
  const hash = createHash("sha256");
  for (const file of inputs) {
    // 串行读取：输入面通常两三百份，顺序稳定比并发更重要；并发读取会把错误定位成
    // 一句没有文件名的 EACCES。读不到就让整次标记/gate 失败，不把文件静默跳过。
    // oxlint-disable-next-line eslint/no-await-in-loop -- 见上：必须按排序逐份更新同一个 Hash
    const content = await read(file);
    hash.update(file).update("\0").update(content).update("\0");
  }
  return { sha256: hash.digest("hex"), count: inputs.length, targets };
}

/** 报告正文哈希：只哈希 bytes，JSON 重新序列化会改变空白与键序，不能替代。 */
async function reportDigest(root: string): Promise<string> {
  const bytes = await readFile(path.join(root, "coverage", "coverage-summary.json"));
  return createHash("sha256").update(bytes).digest("hex");
}

/**
 * 生成覆盖率运行标记 reporter。
 *
 * 加进 `test.reporters` 后不会产生任何终端输出；没有开 coverage 的运行不会触发
 * `onFinishedReportCoverage`，因此也不会写出一个没有报告可对应的标记。
 */
export class CoverageMarkerReporter implements Reporter {
  private root = process.cwd();
  private passed = false;

  public onInit(vitest: Vitest): void {
    this.root = vitest.config.root;
  }

  public async onTestRunStart(): Promise<void> {
    // 先删旧标记：这次运行失败时，不会留下上一次成功运行的标记供 check:post 误用。
    this.passed = false;
    await rm(path.join(this.root, COVERAGE_MARKER), { force: true });
  }

  public onTestRunEnd(
    _testModules: readonly unknown[],
    unhandledErrors: readonly unknown[],
    reason: string,
  ): void {
    // `reportOnFailure:true` 时 reportCoverage 仍会调用 onFinishedReportCoverage；
    // 只有 onTestRunEnd 能拿到真实结果，所以标记在下一钩子里按这一位决定写不写。
    this.passed = reason === "passed" && unhandledErrors.length === 0;
  }

  public async onFinishedReportCoverage(): Promise<void> {
    if (!this.passed) {
      return;
    }
    const files = await listRepoFiles(this.root);
    const input = await digestCoverageInputs(files, (file) => readRepoFile(this.root, file));
    const marker: CoverageRunMarker = {
      schema: 1,
      runId: randomUUID(),
      finishedAt: new Date().toISOString(),
      reportSha256: await reportDigest(this.root),
      inputSha256: input.sha256,
      inputCount: input.count,
      targets: input.targets,
    };
    const file = path.join(this.root, COVERAGE_MARKER);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, `${JSON.stringify(marker)}\n`, "utf8");
  }
}

/** 配置侧只 new 一次：reporter 实例无状态，每个 Vitest 进程一份。 */
export function createCoverageMarkerReporter(): Reporter {
  return new CoverageMarkerReporter();
}
