// lib/gates/tests.ts —— 全量测试（收口单跑）。
//
// 必须真的跑完并拿到 exit 0；`failed > 0`、超时、非零退出、退出码 124（有句柄未释放）都判红。
// 这条门不在 `run --all` 里，单独收口时跑——它是最贵的一条，也是唯一能证明整套用例真跑过的信号。

import { isRecord } from "../record.ts";
import { stripAnsi } from "./text.ts";

import type { GateContext, GateFacts, GateIssue, GateResult } from "./types.ts";

const TITLE = "全量测试";
const FAILED = /(?:Tests?|Test Files?)\s+(?<count>\d+)\s+failed/iu;
const SUMMARY = /(?:Tests?|Test Files?)\s+(?<count>\d+)/u;
const PACKAGE_JSON = "package.json";
const NO_EVIDENCE = "no-evidence";

/** 读 scripts.test。 */
function testScript(source: string): string | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(source);
  } catch {
    return null;
  }
  if (!isRecord(parsed) || !isRecord(parsed["scripts"])) {
    return null;
  }
  const value = parsed["scripts"]["test"];
  return typeof value === "string" ? value : null;
}

/** 结论：没证据优先，其次看有没有命中。 */
function verdictOf(noEvidence: boolean, issueCount: number): "no-evidence" | "fail" | "pass" {
  if (noEvidence) {
    return NO_EVIDENCE;
  }
  return issueCount > 0 ? "fail" : "pass";
}

/**
 * 运行 全量测试。
 * @param ctx - 门禁上下文
 * @returns 结果
 */
export async function runTests(ctx: GateContext): Promise<GateResult> {
  const script = testScript(await ctx.read(PACKAGE_JSON));
  if (script === null) {
    return {
      id: "tests",
      title: TITLE,
      blocking: true,
      status: "no-evidence",
      facts: { reason: "no-test-script" },
      issues: [
        { id: "no-test-script", file: PACKAGE_JSON, message: "缺少 test 脚本：全量测试没跑" },
      ],
      notes: [],
    };
  }
  const pnpm = process.platform === "win32" ? "pnpm.cmd" : "pnpm";
  const command = `${pnpm} --config.verify-deps-before-run=false run test`;
  const result = await ctx.run(pnpm, ["--config.verify-deps-before-run=false", "run", "test"], {
    cwd: ctx.repoRoot,
    timeoutMs: 900_000,
  });
  const output = stripAnsi(`${result.stdout}\n${result.stderr}`);
  const issues: GateIssue[] = [];
  const notes: string[] = [`exit ${String(result.code)}`];
  const failed = FAILED.exec(output);
  const failedText = failed?.groups?.["count"] ?? null;
  const failedCount = failedText === null ? null : Number(failedText);
  const summarySeen = SUMMARY.exec(output) !== null;
  // 全绿的 vitest 只打「Tests N passed」，不会写「0 failed」。退出 0 且拿到了汇总行时，
  // 失败数就是 0；只有「没汇总」或「非零退出却没说几个失败」才真的 unreported。
  const failedFact = failedCount ?? (result.code === 0 && summarySeen ? 0 : "unreported");
  let noEvidence = false;
  const facts: GateFacts = {
    command,
    exitCode: result.code ?? "null",
    timedOut: result.error !== null,
    failed: failedFact,
  };
  if (result.error !== null) {
    noEvidence = true;
    issues.push({ id: "spawn", file: PACKAGE_JSON, message: result.error });
  }
  if (result.code === 124) {
    issues.push({ id: "exit-124", file: PACKAGE_JSON, message: "退出码 124：有 ref 句柄未释放" });
  } else if (result.code !== 0) {
    issues.push({ id: "exit", file: PACKAGE_JSON, message: `测试退出 ${String(result.code)}` });
  }
  if (failedCount !== null && failedCount > 0) {
    issues.push({
      id: "failed",
      file: PACKAGE_JSON,
      message: `有 ${String(failedCount)} 个用例失败`,
    });
  }
  if (result.code === 0 && !summarySeen) {
    noEvidence = true;
    issues.push({
      id: "no-summary",
      file: PACKAGE_JSON,
      message: "测试退出 0 但输出里没有 Tests / Test Files 汇总行：没有证据证明用例真跑过",
    });
  }
  notes.push(`输出末尾：${output.trim().split("\n").slice(-3).join(" / ")}`);
  return {
    id: "tests",
    title: TITLE,
    blocking: true,
    status: verdictOf(noEvidence, issues.length),
    issues,
    notes,
    facts,
  };
}
