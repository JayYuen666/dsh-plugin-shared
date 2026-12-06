// test/platform/posix/gates-exec-signal.test.ts —— POSIX 的 signal 收尾。
//
// Windows 的 Git Bash 把 SIGTERM 折成退出码 3840，child.signalCode 是 null；这条
// 前提在 win32 上不成立。平台门控由 vitest.config.ts 的 test.exclude 表达
// （test/platform/posix/** 整份不进 Windows 的收集面），源码里不出现 skipIf。

import { describe, expect, it } from "vitest";

import { runCommand } from "../../../lib/gates/exec.ts";

describe("exec / POSIX 信号", () => {
  it("被子进程信号终止时退出码是 null", async () => {
    const result = await runCommand("sh", ["-c", "kill -TERM $$"]);

    expect(result.code).toBeNull();
  });
});
