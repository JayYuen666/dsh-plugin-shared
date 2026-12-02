// lib/cli-safety.ts —— 拼进 shell 命令的用户可控字符串的唯一转义处。
//
// 为什么值得单点定义：ocr-review 与 zvec-grep 各写了一份 `shq`，但两份各带一半保证：
//   - ocr 版只做 POSIX 单引号，**函数内拒 NUL**；
//   - zvec 版同时支持 POSIX 与 PowerShell 单引号，**不拒 NUL**，靠上游 `optionalText`/
//     `stringList` 先挡。
// 合并时不能二选一：NUL 检查必须进实现（「转义后的串一定能被 shell 完整读回」是函数
// 自己的保证，不是调用顺序的隐式前提）；平台参数保留 zvec 的 pwsh 写法，调用方按
// `runtimePlatform()` 传入，POSIX 调用点用缺省值即可。
//
// 单引号内容在两种 shell 里都不做变量展开，`$`、反引号、反斜杠都按字面量保留；差别只在
// 内嵌单引号的写法：POSIX `'\''`，PowerShell `''`。

/** shell 方言：posix = bash/sh，win32 = **PowerShell**（不是 cmd.exe）。 */
export type ShellPlatform = "posix" | "win32";

/**
 * 把任意字符串安全放进单引号内。
 *
 * NUL 一律拒绝：POSIX 命令串根本无法表示 NUL 字节，含 NUL 的值经 `bash -c '<inner>'`
 * 会被截断或报错，产出「看起来成功但 argv 被截断」的不确定行为。
 *
 * @remarks
 * `win32` 分支给出的是 **PowerShell** 的单引号语法。若这条命令最终由 `cmd.exe` 执行
 * （例如 `child_process.exec` 的默认 shell），单引号在 cmd 里根本不是引用符，返回值不提供
 * 任何保护——那种调用方必须换方言或改走 argv 数组，不能复用本函数。
 *
 * 引号只解决「空格 / 特殊字符 / 命令拼接」，**不解决选项注入**：
 * `shq("-rf")` 仍会被目标命令当成选项，调用方要自己加 `--` 之类分隔。
 *
 * 方言参数在运行期也是判据：传入闭集外的值（上游把 `"pwsh"`、`"cmd"`、`"win64"` 之流
 * 直接透传，或 JS 调用方被 `as` 断言过）会抛错，而不是静默按 POSIX 处理——在 Windows 上
 * 那等于完全没有转义。
 * @param value - 待转义的原文
 * @param platform - shell 方言（缺省 posix）
 * @returns 可直接拼进命令的单引号串
 */
export function shq(value: string, platform: ShellPlatform = "posix"): string {
  if (value.includes("\u0000")) {
    throw new Error("shq: value contains a NUL byte; the shell cannot read it back");
  }
  switch (platform) {
    case "posix": {
      return `'${value.replaceAll("'", String.raw`'\''`)}'`;
    }
    case "win32": {
      return `'${value.replaceAll("'", "''")}'`;
    }
    default: {
      // 类型上是闭集，运行期不是：上游把 `"pwsh"` / `"cmd"` / `"win64"` 直接透传、或被 `as`
      // 断言过的 JS 调用方都会走到这里。按 POSIX 静默处理等于在 Windows 上完全没有转义，
      // 所以宁可当场抛。
      throw new TypeError(
        `shq: unknown shell platform ${JSON.stringify(platform)}; expected "posix" or "win32"`,
      );
    }
  }
}
