// test/coverage-fixture.ts —— 覆盖率门禁测试用的运行标记夹具。
//
// 真实的标记由 Vitest reporter 在报告落盘后写；单测不跑 coverage 时用这里
// 按同一份输入/哈希规则补一份，保证测的是 gate 的校验，不是「解析一个手写 JSON」。

import { createHash, randomUUID } from "node:crypto";

import { COVERAGE_MARKER, digestCoverageInputs } from "../lib/gates/coverage-marker.ts";
import { listRepoFiles, readRepoFile, writeRepoFile } from "../lib/gates/files.ts";

/** 写入与真实 reporter 同形状的标记：报告哈希 + 输入哈希 + 目标集。 */
export async function writeCoverageMarker(root: string, report: string): Promise<void> {
  const files = await listRepoFiles(root);
  const input = await digestCoverageInputs(files, (file) => readRepoFile(root, file));
  const marker = {
    schema: 1,
    runId: randomUUID(),
    finishedAt: new Date().toISOString(),
    reportSha256: createHash("sha256").update(report).digest("hex"),
    inputSha256: input.sha256,
    inputCount: input.count,
    targets: input.targets,
  };
  await writeRepoFile(root, COVERAGE_MARKER, `${JSON.stringify(marker)}\n`);
}
