// test/coverage-marker.test.ts —— reporter 只在成功的覆盖率运行后写标记。
//
// 真实 Vitest 在 `reportOnFailure:true` 时也会调用 onFinishedReportCoverage；
// 只靠「失败不回调」会在那种配置下留下可复用的旧标记。这里直接驱动两个钩子，
// 钉住 onTestRunStart 删除、失败不写、成功才写。

import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { CoverageMarkerReporter } from "../lib/gates/coverage-marker.ts";
import { writeRepoFile } from "../lib/gates/files.ts";

const roots: string[] = [];

const REPORT = JSON.stringify({
  total: {
    lines: { total: 1, covered: 1 },
    statements: { total: 1, covered: 1 },
    functions: { total: 1, covered: 1 },
    branches: { total: 1, covered: 1 },
  },
  "a.ts": {
    lines: { total: 1, covered: 1 },
    statements: { total: 1, covered: 1 },
    functions: { total: 1, covered: 1 },
    branches: { total: 1, covered: 1 },
  },
});

async function repo(): Promise<{ root: string; reporter: CoverageMarkerReporter }> {
  const root = await mkdtemp(path.join(os.tmpdir(), "dsh-coverage-marker-"));
  roots.push(root);
  await writeRepoFile(root, "a.ts", "export const a = 1;\n");
  await writeRepoFile(root, "coverage/coverage-summary.json", REPORT);
  const reporter = new CoverageMarkerReporter();
  reporter.onInit({ config: { root } } as never);
  return { root, reporter };
}

describe("coverage 运行标记 reporter", () => {
  afterEach(async () => {
    await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
  });

  it("成功运行写标记；同一 root 先删旧标记，失败运行不写", async () => {
    const { root, reporter } = await repo();
    const marker = path.join(root, "coverage/coverage-run.json");

    await reporter.onTestRunStart();
    reporter.onTestRunEnd([], [], "passed");
    await reporter.onFinishedReportCoverage();

    expect(existsSync(marker)).toBe(true);

    await reporter.onTestRunStart();

    expect(existsSync(marker)).toBe(false);

    reporter.onTestRunEnd([], [], "failed");
    await reporter.onFinishedReportCoverage();

    expect(existsSync(marker)).toBe(false);
  });
});
