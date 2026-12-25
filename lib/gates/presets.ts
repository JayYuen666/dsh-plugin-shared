// lib/gates/presets.ts —— 已实测的外部检查器声明（便利层，非必需）。
//
// 引擎只认 CheckSpec：命令、参数、认领面、探针全由仓入口注入，引擎里不出现语言名。这里把本栈
// 十仓真正在用的那几个检查器固化成工厂函数——省得每个仓各写一份、抄错一个正则就让门禁静默变绿。
// 每一条都亲自跑过正负样本（回执逐条记在 CHANGELOG 的取证段），被实测推翻过的写法都留在注释里：
// oxlint 默认只给 warning，必须 --deny-warnings；oxfmt 的语法错误是退 2 且只给一段 `,-[path:line:col]`
// 框；markdownlint 的逐条诊断走 stderr、`Finding:` 只是回显参数；SVG 校验器遇到不存在的路径必须判红；
// shellcheck-wasm 没有 bin 只能当库；ruff 空目录退 0；mypy 空目录退 2；tomllib 没有 CLI。

import { fileURLToPath } from "node:url";

import type { CheckSpec, ProbeCase } from "./types.ts";

/**
 * 共享 markdownlint 配置的绝对路径。
 * 源码在 lib/gates/、产物在 dist/tool/，两处都距包根两层，所以同一个相对路径对两边都成立——
 * 不依赖 exports 子路径，单仓独立安装态（registry 那份 shared）也一样解析得到。
 * @returns 配置文件的绝对路径
 */
export function markdownlintConfigPath(): string {
  return fileURLToPath(new URL("../../config/markdownlint.json", import.meta.url));
}

/** oxlint 的 GitHub 注解行：`::error file=...,line=...::path:line:col: 消息`。 */
const OXLINT_ERROR = String.raw`^::error file=(?<file>[^,]+),line=(?<line>\d+)`;
/** oxlint 收尾的 `on N files with ...`（单文件也写 `1 files`，故用 files? 兜住）。 */
const OXLINT_SCANNED = String.raw`on (?<count>\d+) files? with`;
/** oxfmt 收尾的 `on N files`；语法错误退 2 时这一行不出现。 */
const OXFMT_SCANNED = String.raw`on (?<count>\d+) files?`;
/** oxfmt 的两种逐条行：`<path> (0ms)` 与语法错误框的 `,-[<path>:line:col]`。 */
const OXFMT_ERROR = String.raw`^(?:,-\[)?(?<file>.+?)(?::(?<line>\d+):\d+\]| \(\d+ms\))$`;
/** markdownlint-cli2 的 `Linting: N files`（真实扫描数，`Finding:` 只是回显参数）。 */
const MARKDOWNLINT_SCANNED = String.raw`Linting: (?<count>\d+) files?`;
/** markdownlint-cli2 的逐条诊断：`<path>:line:col error MD0xx/rule 消息`，写在 stderr。
 * 列号**不是必有的**：MD040（围栏代码块缺语言）这类位置无关的规则只给 `file:line`；
 * 漏掉这一支会让整份回执抽不出诊断，把失败降级成无证据。
 */
const MARKDOWNLINT_ERROR = String.raw`^(?<file>\S+\.md):(?<line>\d+)(?::\d+)? error (?<code>MD\d+)`;
/** SVG 校验器收尾的 `✓ N valid files.`：只在没有坏文件时等于喂进去的个数。 */
const SVG_VALIDATE_SCANNED = String.raw`\u2713 (?<count>\d+) valid files`;
/** SVG 校验器的坏文件行：`x <path>`，紧跟缩进的规则说明。 */
const SVG_VALIDATE_ERROR = String.raw`^x (?<file>.+\.svg)$`;
/**
 * SVG 校验适配器。原 svglint 的默认规则已经只调用 fast-xml-parser，但它把 cheerio 全家装进
 * 运行路径，导致 domutils 告警无法在不破坏 API 的前提下升级；这里直接复用同一个 XML 校验器。
 */
const SVG_VALIDATE_SCRIPT = [
  String.raw`import { readFile } from "node:fs/promises";`,
  String.raw`import { XMLValidator } from "fast-xml-parser";`,
  String.raw`const files = process.argv.slice(1);`,
  String.raw`let invalid = 0;`,
  String.raw`for (const file of files) {`,
  String.raw`  let source;`,
  String.raw`  try {`,
  String.raw`    source = await readFile(file, "utf8");`,
  String.raw`  } catch (error) {`,
  String.raw`    invalid += 1;`,
  String.raw`    console.log("x " + file);`,
  String.raw`    console.log("  x valid " + (error instanceof Error ? error.message : String(error)));`,
  String.raw`    continue;`,
  String.raw`  }`,
  String.raw`  const result = XMLValidator.validate(source);`,
  String.raw`  if (result !== true) {`,
  String.raw`    invalid += 1;`,
  String.raw`    console.log("x " + file);`,
  String.raw`    console.log("  x valid " + result.err.msg + " (line " + result.err.line + ", col " + result.err.col + ")");`,
  String.raw`  }`,
  String.raw`}`,
  String.raw`if (invalid === 0) console.log("\u2713 " + files.length + " valid files.");`,
  String.raw`if (invalid > 0) process.exitCode = 1;`,
].join("\n");
/** SVG 校验脚本的固定参数前缀；靠 argv 直传，避免 Windows shell 拆坏多行脚本。 */
const SVG_VALIDATE_ARGS = ["--input-type=module", "-e", SVG_VALIDATE_SCRIPT];
/** shellcheck-wasm 适配脚本的输出：`<path>:line:col: SCxxxx 消息`。 */
const SHELLCHECK_ERROR = String.raw`^(?<file>[^:]+):(?<line>\d+):\d+: SC\d+`;
/** shellcheck-wasm 适配脚本收尾的 `scanned N files`。 */
const SHELLCHECK_SCANNED = String.raw`scanned (?<count>\d+) files`;
/** tsc 的诊断：`<path>(line,col): error TSxxxx: 消息`。 */
const TSC_ERROR = String.raw`^(?<file>[^(]+)\((?<line>\d+),\d+\): error TS\d+`;
/** tsc --diagnostics 的 `Files: N` 是项目级扫描数证据。 */
const TSC_DIAGNOSTICS = "--diagnostics";
/** ruff check 的 concise 诊断：`<path>:line:col: CODE 消息`。 */
const RUFF_ERROR = String.raw`^(?<file>[^:]+):(?<line>\d+):\d+: [A-Z]+\d+`;
/** ruff check 的 `Checked N files`（写在 stderr，故必须带 -v 才有这条正相证据）。 */
const RUFF_SCANNED = String.raw`Checked (?<count>\d+) files`;
/** ruff format --check 的 ` --> <path>:line:col` 行（真正的差异说明在它上面一行）。 */
const RUFF_FORMAT_ERROR = String.raw`^--> (?<file>[^:]+):(?<line>\d+):\d+`;
/** ruff format 的 `Formatted N files`（同样写在 stderr，只有 -v 才打）。 */
const RUFF_FORMAT_SCANNED = String.raw`Formatted (?<count>\d+) files`;
/** mypy 的诊断：`<path>:line: error: 消息  [code]`。 */
const MYPY_ERROR = String.raw`^(?<file>[^:]+):(?<line>\d+): (?:error|note):`;
/** mypy 收尾的 `(checked N source file)`，干净时是 `no issues found in N source file`。 */
const MYPY_SCANNED = String.raw`(?:checked|found in) (?<count>\d+) source files?`;
/** tomllib 适配脚本的逐条输出：`<path>:<line>: TOMLDecodeError: 消息`。 */
const TOML_ERROR = String.raw`^(?<file>[^:]+):(?<line>\d+): TOMLDecodeError:`;
/** tomllib 适配脚本收尾的 `scanned N files`。 */
const TOML_SCANNED = String.raw`scanned (?<count>\d+) files`;

/**
 * shellcheck-wasm 没有 bin：它只导出 `createShellCheck`，所以这一门靠一段内联适配脚本跑。
 * 脚本自己数文件并把总数打在末行（引擎据此交叉验证），发现任何一条就退 1。
 * 样本必须带 shebang：不带时连干净样本都会报 SC2148。
 */
const SHELLCHECK_SCRIPT = [
  String.raw`import { readFile } from "node:fs/promises";`,
  String.raw`import { createShellCheck } from "shellcheck-wasm";`,
  String.raw`const task = await createShellCheck({ runtime: "node" });`,
  String.raw`const selfCheck = await task.lint("#!/bin/sh\necho $x\n");`,
  String.raw`if (selfCheck.length === 0) {`,
  String.raw`  console.error("shellcheck 自检失败：已知违规样本返回 0 条（这个平台的 wasm 空扫描）");`,
  String.raw`  await task.terminate();`,
  String.raw`  process.exit(2);`,
  String.raw`}`,
  String.raw`const files = process.argv.slice(1).filter((file) => file !== "--");`,
  String.raw`let found = 0;`,
  String.raw`for (const file of files) {`,
  String.raw`  for (const item of await task.lint(await readFile(file, "utf8"))) {`,
  String.raw`    found += 1;`,
  String.raw`    console.log(file + ":" + item.line + ":" + item.column + ": SC" + item.code + " " + item.message);`,
  String.raw`  }`,
  String.raw`}`,
  String.raw`await task.terminate();`,
  String.raw`console.log("scanned " + files.length + " files");`,
  String.raw`if (found > 0) process.exitCode = 1;`,
].join("\n");

/**
 * tomllib 适配脚本：合法退 0，非法逐条打 `<path>:<line>: TOMLDecodeError: 原因` 并退 1。
 * 解析器由仓入口的启动器决定（本栈是 `py-launcher.mjs`），脚本本身只碰标准库。
 */
const TOML_SCRIPT = [
  String.raw`import sys, tomllib`,
  String.raw`failed = 0`,
  String.raw`for path in sys.argv[1:]:`,
  String.raw`    try:`,
  String.raw`        with open(path, "rb") as handle:`,
  String.raw`            tomllib.load(handle)`,
  String.raw`    except tomllib.TOMLDecodeError as error:`,
  String.raw`        failed += 1`,
  String.raw`        detail = str(error)`,
  String.raw`        line = detail.rsplit("(at line ", 1)[-1].split(",", 1)[0]`,
  String.raw`        print(path + ":" + line + ": TOMLDecodeError: " + detail.split(" (at line", 1)[0])`,
  String.raw`print("scanned " + str(len(sys.argv) - 1) + " files")`,
  String.raw`if failed > 0:`,
  String.raw`    sys.exit(1)`,
].join("\n");

/** oxlint 的固定参数：显式写出来，探针与正式面共用同一份。 */
const OXLINT_ARGS = ["--format=github", "--deny-warnings"];
/** shellcheck-wasm 适配脚本的固定参数前缀。 */
const SHELLCHECK_ARGS = ["--input-type=module", "-e", SHELLCHECK_SCRIPT];
/** markdownlint 的固定参数前缀（配置文件路径由调用方追加在后面）。 */
const MARKDOWNLINT_ARGS = ["--no-globs", "--config"];
/** Python 探针的两份样本文件名（ruff check / ruff format / mypy 共用）。 */
const BAD_PY = "{dir}/bad.py";
/** 干净样本。 */
const GOOD_PY = "{dir}/good.py";

/** 一条声明的可选覆盖项：只有认领面的排除前缀需要按仓调整。 */
export interface PresetOptions {
  /** 认领面里要排除的路径前缀（如 `agents/` 这类上游 vendored 数据）。 */
  readonly exclude?: readonly string[];
}

/**
 * 一对探针样本：违规样本必须被判红、干净样本必须被判绿。
 * @param bad - 违规样本
 * @param good - 干净样本
 * @returns 探针声明
 */
function probePair(bad: ProbeCase, good: ProbeCase): CheckSpec["probe"] {
  return { bad, good };
}

/**
 * 把覆盖项折进声明：排除面取并集，其余字段不接受覆盖。
 * @param spec - 原始声明
 * @param options - 覆盖项
 * @returns 合并后的声明
 */
function withExclude(spec: CheckSpec, options: PresetOptions): CheckSpec {
  const extra = options.exclude ?? [];
  if (extra.length === 0) {
    return spec;
  }
  return { ...spec, exclude: [...(spec.exclude ?? []), ...extra] };
}

/**
 * oxlint：JS/TS 面。默认只给 warning，必须 `--deny-warnings` 才会退非零。
 * @param options - 认领面覆盖项
 * @returns 检查器声明
 */
export function presetOxlint(options: PresetOptions = {}): CheckSpec {
  return withExclude(
    {
      name: "oxlint",
      command: "node_modules/.bin/oxlint",
      args: OXLINT_ARGS,
      scope: "files",
      extensions: [".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"],
      errorPattern: OXLINT_ERROR,
      scanned: OXLINT_SCANNED,
      probe: probePair(
        {
          files: { "bad.ts": "const unused = 1;\n" },
          args: [...OXLINT_ARGS, "{dir}/bad.ts"],
        },
        {
          files: { "good.ts": "export const used = 1;\n" },
          args: [...OXLINT_ARGS, "{dir}/good.ts"],
        },
      ),
    },
    options,
  );
}

/**
 * oxfmt：JS/TS 与 json/css/yml 面（Markdown 交给 markdownlint，故不在认领面里）。
 * 退 0/1/2 三态：2 是语法错误（只给一段 `,-[path:line:col]` 框）。
 * `pnpm-lock.yaml` 被 oxfmt 内置忽略，喂进去会让扫描数少一，故默认剔除。
 * @param options - 认领面覆盖项
 * @returns 检查器声明
 */
export function presetOxfmt(options: PresetOptions = {}): CheckSpec {
  return withExclude(
    {
      name: "oxfmt",
      command: "node_modules/.bin/oxfmt",
      args: ["--check"],
      scope: "files",
      extensions: [
        ".ts",
        ".tsx",
        ".mts",
        ".cts",
        ".js",
        ".jsx",
        ".mjs",
        ".cjs",
        ".json",
        ".css",
        ".scss",
        ".yml",
        ".yaml",
      ],
      exclude: ["pnpm-lock.yaml"],
      errorPattern: OXFMT_ERROR,
      scanned: OXFMT_SCANNED,
      probe: probePair(
        {
          files: { "bad.ts": "export const a =    1;\n" },
          args: ["--check", "{dir}/bad.ts"],
        },
        {
          files: { "good.ts": "export const a = 1;\n" },
          args: ["--check", "{dir}/good.ts"],
        },
      ),
    },
    options,
  );
}

/**
 * markdownlint-cli2：只认 Markdown。逐条诊断走 stderr，`Linting: N files` 才是真实扫描数。
 * @param configFile - 规则配置文件的绝对路径（由 `./config/markdownlint.json` 解析而来）
 * @param options - 认领面覆盖项
 * @returns 检查器声明
 */
export function presetMarkdownlint(configFile: string, options: PresetOptions = {}): CheckSpec {
  return withExclude(
    {
      name: "markdownlint",
      command: "node_modules/.bin/markdownlint-cli2",
      args: [...MARKDOWNLINT_ARGS, configFile],
      scope: "files",
      extensions: [".md"],
      errorPattern: MARKDOWNLINT_ERROR,
      scanned: MARKDOWNLINT_SCANNED,
      probe: probePair(
        {
          files: { "bad.md": "#Title\n\nSome text.\n" },
          args: [...MARKDOWNLINT_ARGS, configFile, "{dir}/bad.md"],
        },
        {
          files: { "good.md": "# Title\n\nSome text.\n" },
          args: [...MARKDOWNLINT_ARGS, configFile, "{dir}/good.md"],
        },
      ),
    },
    options,
  );
}

/**
 * SVG 面校验：只判 XML 结构合法，依赖由调用仓提供。
 * @param options - 认领面覆盖项
 * @returns 检查器声明
 */
export function presetSvgValidate(options: PresetOptions = {}): CheckSpec {
  return withExclude(
    {
      name: "svg-validate",
      command: process.execPath,
      args: SVG_VALIDATE_ARGS,
      // `-e` 里是整段多行脚本，必须走 argv 直传（探针与正式面共用这一条）。
      shell: false,
      scope: "files",
      extensions: [".svg"],
      errorPattern: SVG_VALIDATE_ERROR,
      scanned: SVG_VALIDATE_SCANNED,
      probe: probePair(
        {
          files: { "bad.svg": '<svg xmlns="http://www.w3.org/2000/svg"><rect></svg>\n' },
          args: [...SVG_VALIDATE_ARGS, "{dir}/bad.svg"],
        },
        {
          files: {
            "good.svg":
              '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><rect width="1" height="1"/></svg>\n',
          },
          args: [...SVG_VALIDATE_ARGS, "{dir}/good.svg"],
        },
      ),
    },
    options,
  );
}

/**
 * 兼容历史导出名；行为委托给 `presetSvgValidate`。
 * @param options - 认领面覆盖项
 * @returns 检查器声明
 */
export function presetSvglint(options: PresetOptions = {}): CheckSpec {
  return presetSvgValidate(options);
}

/**
 * shellcheck（wasm 版）：Shell 面。包本身没有 bin，靠内联适配脚本跑，脚本自己报扫描数。
 * @param options - 认领面覆盖项
 * @returns 检查器声明
 */
export function presetShellcheck(options: PresetOptions = {}): CheckSpec {
  return withExclude(
    {
      name: "shellcheck",
      command: process.execPath,
      args: SHELLCHECK_ARGS,
      // `-e` 里是整段多行脚本：Windows 的 shell 拼接会把引号与换行拆坏，
      // 必须走 argv 直传（探针与正式面共用这一条）。
      shell: false,
      scope: "files",
      extensions: [".sh"],
      errorPattern: SHELLCHECK_ERROR,
      scanned: SHELLCHECK_SCANNED,
      probe: probePair(
        {
          files: { "bad.sh": "#!/bin/sh\necho $x\n" },
          args: [...SHELLCHECK_ARGS, "{dir}/bad.sh"],
        },
        {
          files: { "good.sh": '#!/bin/sh\nx=1\necho "$x"\n' },
          args: [...SHELLCHECK_ARGS, "{dir}/good.sh"],
        },
      ),
    },
    options,
  );
}

/**
 * tsc：按一份 tsconfig 整仓跑（scope=project，不喂文件）。
 * 干净的工程零输出退 0；`include` 空匹配时退 2 并打 TS18003——那是「没有输入」而不是通过。
 * @param configFile - 相对仓根的 tsconfig 路径
 * @param options - 认领面覆盖项（project 作用域用不到，保留以统一签名）
 * @returns 检查器声明
 */
export function presetTsc(configFile: string, options: PresetOptions = {}): CheckSpec {
  return withExclude(
    {
      name: `tsc:${configFile}`,
      command: "node_modules/.bin/tsc",
      args: ["--noEmit", "-p", configFile, TSC_DIAGNOSTICS],
      scope: "project",
      evidence: "count",
      scanned: String.raw`(?:^|\n)Files:\s+(?<count>\d+)`,
      // tsc 的输入由 tsconfig 的 include 决定；这里声明它实际覆盖的扩展名，
      // 不把整仓（含 md/py）都算成类型检查的覆盖面。
      coverage: { extensions: [".ts", ".tsx", ".mts", ".cts"] },
      errorPattern: TSC_ERROR,
      probe: probePair(
        {
          files: {
            "tsconfig.json": JSON.stringify(
              { compilerOptions: { strict: true, noEmit: true }, include: ["bad.ts"] },
              null,
              2,
            ),
            "bad.ts": 'export const value: number = "s";\n',
          },
          args: ["--noEmit", "-p", "{dir}/tsconfig.json", TSC_DIAGNOSTICS],
        },
        {
          files: {
            "tsconfig.json": JSON.stringify(
              { compilerOptions: { strict: true, noEmit: true }, include: ["good.ts"] },
              null,
              2,
            ),
            "good.ts": "export const value: number = 1;\n",
          },
          args: ["--noEmit", "-p", "{dir}/tsconfig.json", TSC_DIAGNOSTICS],
        },
      ),
    },
    options,
  );
}

/**
 * ruff check：Python 静态检查。空目录退 0，所以候选数为 0 时必须由引擎判「不适用」。
 * `-v` 是为了拿到 `Checked N files` 这条正相证据——没有它，干净退 0 与「一个文件都没读」长得一样。
 * @param launcher - 相对仓根的 Python 启动器（本栈是 `py-launcher.mjs`）
 * @param options - 认领面覆盖项
 * @returns 检查器声明
 */
export function presetRuffCheck(launcher: string, options: PresetOptions = {}): CheckSpec {
  const args = [launcher, "-m", "ruff", "check", "--output-format", "concise", "-v"];
  return withExclude(
    {
      name: "ruff",
      command: process.execPath,
      args,
      scope: "files",
      extensions: [".py"],
      errorPattern: RUFF_ERROR,
      scanned: RUFF_SCANNED,
      probe: probePair(
        {
          files: { "bad.py": "import os\n" },
          args: [...args, BAD_PY],
        },
        {
          files: { "good.py": "import os\n\nprint(os.sep)\n" },
          args: [...args, GOOD_PY],
        },
      ),
    },
    options,
  );
}

/**
 * ruff format --check：Python 格式。差异行是 ` --> <path>:line:col`（上一行才是说明）。
 * @param launcher - 相对仓根的 Python 启动器
 * @param options - 认领面覆盖项
 * @returns 检查器声明
 */
export function presetRuffFormat(launcher: string, options: PresetOptions = {}): CheckSpec {
  const args = [launcher, "-m", "ruff", "format", "--check", "-v"];
  return withExclude(
    {
      name: "ruff-format",
      command: process.execPath,
      args,
      scope: "files",
      extensions: [".py"],
      errorPattern: RUFF_FORMAT_ERROR,
      scanned: RUFF_FORMAT_SCANNED,
      probe: probePair(
        {
          files: { "bad.py": "x=1\n" },
          args: [...args, BAD_PY],
        },
        {
          files: { "good.py": "x = 1\n" },
          args: [...args, GOOD_PY],
        },
      ),
    },
    options,
  );
}

/**
 * mypy：Python 类型检查。空目录退 2 打「There are no .py[i] files」，不当作通过。
 * `--cache-dir` 指进 `node_modules/.cache`：缺省会在仓根留一个 `.mypy_cache`，那是门禁自己造的脏。
 * @param launcher - 相对仓根的 Python 启动器
 * @param options - 认领面覆盖项
 * @returns 检查器声明
 */
export function presetMypy(launcher: string, options: PresetOptions = {}): CheckSpec {
  const args = [launcher, "-m", "mypy", "--cache-dir", "node_modules/.cache/mypy-gates"];
  return withExclude(
    {
      name: "mypy",
      command: process.execPath,
      args,
      scope: "files",
      extensions: [".py"],
      errorPattern: MYPY_ERROR,
      scanned: MYPY_SCANNED,
      probe: probePair(
        {
          files: { "bad.py": 'def f(x: int) -> int:\n    return "s"\n' },
          args: [...args, BAD_PY],
        },
        {
          files: { "good.py": "def f(x: int) -> int:\n    return x\n" },
          args: [...args, GOOD_PY],
        },
      ),
    },
    options,
  );
}

/**
 * TOML 面（pyproject.toml 一类）：标准库 tomllib 没有 CLI，靠内联脚本解析。
 * npm 侧的 smol-toml 只有 API 没有 bin，@taplo/cli 已两年不更新——所以不引第三方包。
 * @param launcher - 相对仓根的 Python 启动器
 * @param options - 认领面覆盖项
 * @returns 检查器声明
 */
export function presetToml(launcher: string, options: PresetOptions = {}): CheckSpec {
  return withExclude(
    {
      name: "toml",
      command: process.execPath,
      args: [launcher, "-c", TOML_SCRIPT],
      scope: "files",
      extensions: [".toml"],
      errorPattern: TOML_ERROR,
      scanned: TOML_SCANNED,
      probe: probePair(
        {
          files: { "bad.toml": "a = \n" },
          args: [launcher, "-c", TOML_SCRIPT, "{dir}/bad.toml"],
        },
        {
          files: { "good.toml": "a = 1\n" },
          args: [launcher, "-c", TOML_SCRIPT, "{dir}/good.toml"],
        },
      ),
    },
    options,
  );
}
