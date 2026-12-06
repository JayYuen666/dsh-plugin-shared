// lib/gates/types.ts —— 门禁引擎的公共类型面。
//
// 只声明结构，不做 I/O：调用方（各仓 scripts/gates.mjs）在这里拿到配置与结果形状，
// 实现细节留在 runner 与各门模块。类型面随 ./tool/gates 发布，消费方构建期只读它。

/** 门禁标识：与设计文档的清单一一对应，取语义短名而非编号（编号会被误读成执行顺序）。 */
export type GateId =
  | "typecheck"
  | "lint"
  | "format"
  | "test-registration"
  | "dep-cycles"
  | "secrets"
  | "orphans"
  | "colors"
  | "backgrounds"
  | "docs"
  | "tests"
  | "silent-skip"
  | "silent-catch"
  | "lockfile"
  | "coverage"
  | "relative-escapes"
  | "runtime-ddl"
  | "io-catch"
  | "type-escapes"
  | "assembly-smoke";

/** 一条门禁发现。`id` 是稳定标识：基线与 --update 都按它比较。 */
export interface GateIssue {
  readonly id: string;
  readonly file: string;
  readonly line?: number;
  /** 1 起的列号；行内有多个同类命中时用它定位具体字面量。 */
  readonly column?: number;
  readonly message: string;
}

/** 单门的证据状态：没取得证据必须与「查过且干净」分开。 */
export type GateStatus = "pass" | "fail" | "report" | "partial" | "no-evidence" | "not-applicable";

/** 单门证据：命令、退出码、输入路径等可复跑事实。 */
export type GateFacts = Readonly<
  Record<string, string | number | boolean | null | readonly string[]>
>;

/** 单门结果。report 门的普通 issues 只用于渲染；结构性 issue 仍按无证据退 2（report 模式除外）。 */
export interface GateResult {
  readonly id: GateId;
  readonly title: string;
  readonly blocking: boolean;
  readonly issues: readonly GateIssue[];
  readonly notes: readonly string[];
  /** 证据状态；缺省由 runner 按 blocking / issues / 基线推导。 */
  readonly status?: GateStatus;
  /** 可复跑证据；`--json` 原样输出。 */
  readonly facts?: GateFacts;
  /** 分类计数（类型逃逸 的四类逃逸各自成一项）：报告/事实用，不参与单向基线比较。 */
  readonly counts?: Readonly<Record<string, number>>;
  /** 有值时表示本门未启用：报告里显示为「不适用」而不是绿。 */
  readonly skipped?: string;
}

/** 解析语言：TS / TSX / JS / JSX，以及声明文件（`.d.ts`）——五者语法面不同，声明文件缺初始值，按 ts 解析会直接失败。 */
export type ParseLang = "ts" | "tsx" | "js" | "jsx" | "dts";

/** rolldown parseAst 的最小型别面：引擎只读结构字段，不依赖 oxc 的类。 */
export type ParseAst = (code: string, options: { readonly lang: ParseLang }) => unknown;

/** 探针的一次调用：写进临时目录的样本文件，以及跑它们用的参数（`{dir}` 替换成临时目录）。 */
export interface ProbeCase {
  /** 临时目录内的样本文件（键是相对路径，可含子目录）。 */
  readonly files: Readonly<Record<string, string>>;
  /** 探针参数；`{dir}` 是临时目录的绝对路径。 */
  readonly args: readonly string[];
}

/** 项目级检查器的覆盖声明：它声明自己实际检查哪些文件，而不是默认认领整仓。 */
export interface CoverageSelectors {
  /** 覆盖的扩展名（小写带点，如 `.tsx`）。 */
  readonly extensions?: readonly string[];
  /** 覆盖的文件名（精确的 basename，如 `pyproject.toml`）。 */
  readonly filenames?: readonly string[];
  /** 覆盖面里要排除的路径；按路径段边界匹配，不把 `src/api` 误当成 `src/api-v2`。 */
  readonly exclude?: readonly string[];
}

/**
 * 一条外部检查器的声明（由仓入口注入）。
 *
 * 引擎不认识语言，只认识「命令 + 参数 + 它认领哪些文件」：候选文件由引擎从 ctx.files 里挑，
 * 显式传给命令；工具只负责「有没有违规」这一个信号。
 */
export interface CheckSpec {
  /** 显示名（出现在 issue id、facts 与 notes 里），全部检查器里须唯一，如 `oxlint`。 */
  readonly name: string;
  /** 可执行文件：PATH 上的名字，或相对仓根的路径（含 node_modules/.bin）。 */
  readonly command: string;
  /** 参数前缀；scope=files 时候选文件追加在末尾。 */
  readonly args: readonly string[];
  /**
   * 是否经平台 shell 拼成一条命令再 spawn。默认按平台（Windows 走 shell）。
   * 用 `-e` 传多行脚本的检查器必须显式 `false`：cmd 的引号/换行规则会把脚本拆坏，
   * 表现是子进程读不到配置或空扫描。
   */
  readonly shell?: boolean;
  /** files=引擎按认领面喂文件并定位到文件；project=整仓一次跑、不给文件。 */
  readonly scope: "files" | "project";
  /**
   * 本次通过需要什么证据：
   * - `files`：文件级必须命中扫描数且等于候选文件数；
   * - `count`：项目级命中扫描数，按非负安全整数校验（不要求等于仓库文件数）。
   * 缺省：files 作用域按 `files`，project 作用域按 `count`。`files` 与 `count` 不接受互换。
   */
  readonly evidence?: "files" | "count";
  /** scope=files 认领的扩展名（小写带点，如 `.tsx`）。 */
  readonly extensions?: readonly string[];
  /** scope=files 认领的文件名（精确的 basename，如 `pyproject.toml`）。 */
  readonly filenames?: readonly string[];
  /** 认领面里要排除的路径；按路径段边界匹配，不把 `src/api` 误当成 `src/api-v2`。 */
  readonly exclude?: readonly string[];
  /** scope=project 的覆盖声明；project 不默认认领整仓。 */
  readonly coverage?: CoverageSelectors;
  /** 从回执里抽诊断的口径：正则，命名组 file / line 可选；不声明时不解析逐条诊断。 */
  readonly errorPattern?: string;
  /** 正负两支探针：违规样本必须产生可识别诊断，干净样本必须被判绿，否则判定「没在检查」。 */
  readonly probe: { readonly bad: ProbeCase; readonly good: ProbeCase };
  /** 正相证据：回执里「本次扫描了几个文件」的抓取口径（命名组 count）。 */
  readonly scanned?: string;
  /** 超时毫秒；必须是正安全整数；缺省按 300s。 */
  readonly timeoutMs?: number;
}

/** 两个文件互引的显式豁免：`files` 必须恰好两个不同仓内相对 POSIX 路径，`reason` 至少 4 个字符写清为什么不拆环；运行期形状非法按配置 `no-evidence` 处理。 */
export interface CycleAllowance {
  readonly files: readonly [string, string];
  readonly reason: string;
}

/** 未认领文件的出口：这些文件不由内置检查器覆盖，而由 `checkedBy` 指明的机制覆盖。 */
export interface UncheckedEntry {
  /** 匹配口径：`.svg` 扩展名、`LICENSE` basename、`agents/` 目录前缀、`a/b.md` 精确路径。 */
  readonly pattern: string;
  /** 谁在检查它（必须写具体机制，不能写「人工」两字了事）。 */
  readonly checkedBy: string;
  /** 为什么把它排除在引擎覆盖之外。 */
  readonly reason: string;
}

/** 各仓入口注入的配置。未给项按仓库默认值推导。 */
export interface GatesUserConfig {
  /** 仓根绝对路径。 */
  readonly repoRoot: string;
  /** 注入的 TS/TSX 解析器（rolldown/parseAst）。 */
  readonly parseAst: ParseAst;
  /** 孤儿检查的入口（相对仓根）：构建入口、装配入口、客户端入口。 */
  readonly entries?: readonly string[];
  /** 装配文件（相对仓根）：变化时要求 evidence 记录一次真实启动。已去重，声明顺序保留；哈希与读取按码位排序，顺序不表达语义。 */
  readonly assemblyFiles?: readonly string[];
  /** 孤儿检查的扫描根（相对仓根），默认 lib/、src/ 与根级 *.ts。 */
  readonly orphanRoots?: readonly string[];
  /** 文档检查包含的路径，默认 README.md、README.zh-CN.md 与 docs 目录。 */
  readonly docsInclude?: readonly string[];
  /** 允许出现 DDL 的显式迁移脚本（相对仓根）。 */
  readonly migrationFiles?: readonly string[];
  /** 允许存放 schema 定义（SQL 常量/迁移函数）的文件（相对仓根）；运行期不得调用其中的迁移入口。 */
  readonly definitionFiles?: readonly string[];
  /** 额外的密钥正则（字符串形式，避免配置文件里出现真实密钥）。 */
  readonly extraSecretPatterns?: readonly string[];
  /**
   * 测试 helper 白名单（相对仓根）：这些文件把 it()/test() 写在导出函数里，由真正的用例文件
   * 调用后注册，因此自己不会出现在 `vitest list` 里。逐个列名而不是按目录放行。
   */
  readonly testHelpers?: readonly string[];
  /** 声明不适用、报告里显示原因的门。 */
  readonly notApplicable?: readonly GateId[];
  /** 类型检查的外部检查器（tsc、mypy 等）。 */
  readonly typecheckChecks?: readonly CheckSpec[];
  /** 代码规范检查的外部检查器（oxlint、ruff、markdownlint 等）。 */
  readonly lintChecks?: readonly CheckSpec[];
  /** 格式检查的外部检查器（oxfmt、ruff format 等）。 */
  readonly formatChecks?: readonly CheckSpec[];
  /** 未被内置检查器覆盖的文件类：每一类都必须写明覆盖它的机制与理由。 */
  readonly unchecked?: readonly UncheckedEntry[];
  /**
   * 两文件互环的白名单：不列进来的两节点强连通分量一律判红。
   * 逐对列名而不是按目录放行，理由必须写清「为什么不拆环」——互引是最容易悄悄长出来的结构债。
   * 运行期会校验数组形状、两个不同仓内路径与非空理由；非法配置返回 `no-evidence`，不会崩。
   */
  readonly cycleAllowances?: readonly CycleAllowance[];
  /**
   * 整文件夹具登记（仓内相对路径）：整份文件都是故意写坏的样本，不进「内容判据」门的扫描面。
   * 以 `/` 结尾或是已有目录前缀的按目录前缀匹配，其余按精确路径匹配。
   */
  readonly fixtures?: readonly string[];
  /**
   * 颜色扫描面（硬编码颜色 / 硬编码底色）在 `fixtures` 之外**追加**的夹具清单；只影响颜色门。
   * 例如把 `test` 放进来：测试文件不进颜色报告，但 orphan / secrets / type-escapes 仍照常看它们。
   */
  readonly colorFixtures?: readonly string[];
  /**
   * 运行期 DDL 扫描面在 `fixtures` 之外**追加**的夹具清单；只影响 runtime-ddl。
   * 生成器产物里的提示词可能包含 `DROP TABLE` 这类示例文本，不该被当成运行期 DDL，
   * 但它仍要参与 orphan / secrets / 类型逃逸等门。
   */
  readonly runtimeDdlFixtures?: readonly string[];
}

/**
 * 运行阶段：pre 不需要任何构建产物（构建前即可判定），post 依赖测试与构建产物（测试后判定）。
 * 两段式是为了让「带问题的代码不进构建」与「构建完仍要判产物」互不重叠、也不重复跑同一门。
 */
export type GatePhase = "pre" | "post";

/** 运行模式。 */
export type GatesMode = "all" | "pre" | "post" | "close" | "report" | "only";

/** 一次运行的汇总。 */
export interface GatesSummary {
  readonly results: readonly GateResult[];
  /** 造成非零退出的门数：`status=fail`、`partial` 与 `no-evidence` 都算。 */
  readonly failed: number;
  readonly blocking: number;
  readonly skipped: number;
  /** 本次完全没取得有效证据的门。 */
  readonly noEvidence: number;
  readonly noEvidenceGates: readonly GateId[];
  /** 本次只取得部分证据的门（有文件读不到/扫描失败，但并非零证据）。 */
  readonly partial: number;
  readonly partialGates: readonly GateId[];
  /** 本次实际给出的退出码：0 通过、1 阻塞违规、2 证据不完整。 */
  readonly exitCode: 0 | 1 | 2;
  readonly updated: boolean;
  /** 本次造成非零退出的门编号（fail、partial 与 no-evidence 都算）。 */
  readonly failedGates: readonly GateId[];
}
/** 子进程回执。code 为 null 表示没跑起来、被信号终止或超时。 */
export interface ExecResult {
  readonly code: number | null;
  readonly stdout: string;
  readonly stderr: string;
  readonly error: string | null;
  /** 输出超过上限时置 true：截断后的回执不能作为完整通过的证据。 */
  readonly truncated?: boolean;
}

/** 单个门的单向基线：只允许原地下降；上调必须人工改并写 reason。
 *  count 是未豁免 issue 的条数上限；count > 0 时必须同时有 items（长度等于 count）与非空 reason，
 *  当前 issue id 必须是 items 的子多重集——旧问题修掉可以，换一条新问题不行。 */
export interface BaselineEntry {
  readonly count: number;
  readonly reason?: string;
  readonly items?: readonly string[];
  /** 旧文件的分类计数：只为兼容读取而校验，不参与比较，也不写回。 */
  readonly counts?: Readonly<Record<string, number>>;
}

/** `.gates/baseline.json` 的形状。 */
export interface BaselineFile {
  readonly version: 1;
  readonly gates: Readonly<Record<string, BaselineEntry>>;
  /**
   * 未认领文件的摘要锁：白名单命中的每个文件 → 内容 sha256 前 16 位。
   * 白名单里的文件没有第三方检查器覆盖，改一个字节没人看得见——所以按内容钉死，
   * 变化即红，放宽要人改这一格并写 reason。
   */
  readonly unchecked?: Readonly<Record<string, string>>;
}

/** 解析后的仓配置：入口注入项已与默认值合并。 */
export interface GatesResolvedConfig {
  readonly repoRoot: string;
  readonly entries: readonly string[];
  /** 已去重；声明顺序保留，哈希与读取按码位排序（顺序不表达语义）。 */
  readonly assemblyFiles: readonly string[];
  readonly orphanRoots: readonly string[];
  readonly docsInclude: readonly string[];
  readonly migrationFiles: readonly string[];
  readonly definitionFiles: readonly string[];
  readonly extraSecretPatterns: readonly string[];
  readonly testHelpers: readonly string[];
  readonly notApplicable: readonly GateId[];
  readonly typecheckChecks: readonly CheckSpec[];
  readonly lintChecks: readonly CheckSpec[];
  readonly formatChecks: readonly CheckSpec[];
  readonly unchecked: readonly UncheckedEntry[];
  /** 两文件互环白名单：已被解析（缺省空表），未列名的一律判红。 */
  readonly cycleAllowances: readonly CycleAllowance[];
  /** 整文件夹具登记：已被解析（缺省空表），内容判据门据此把它们剔出扫描面。 */
  readonly fixtures: readonly string[];
  /** 颜色扫描面的追加夹具；与 fixtures 合并后交给 collectColors。 */
  readonly colorFixtures: readonly string[] | undefined;
  /** 运行期 DDL 扫描面的追加夹具；与 fixtures 合并后交给 runtime-ddl。 */
  readonly runtimeDdlFixtures: readonly string[] | undefined;
  readonly baselinePath: string;
  readonly evidencePath: string;
  /**
   * 本次运行实际要跑的门（由 runner 在构造上下文时填写；单跑 --only 时是那一条）。
   * 为 null 表示「不知道跑哪些」——测试夹具与直接调单门都走这一档，
   * 那时依赖运行面的判据（如失效豁免）不出结论，而不是拿半份证据判红。
   */
  readonly ranGates: readonly GateId[] | null;
}

/**
 * 单行免罚的记账本：门在判「这一处被 gates-allow 免掉」时顺手登记标记行，
 * 供 lint 门的失效判据比对「注释里写了哪些标记」与「哪些真被用掉了」。
 *
 * 只记批而不改判据：记账漏掉一条的后果是那条标记被判成失效（红），不是漏放行。
 */
export interface WaiverRecord {
  readonly file: string;
  /** 标记所在行（1 起）。 */
  readonly line: number;
  /** 使用该标记的门；旧调用点未传时记为 `*`（整行标记，门无关）。 */
  readonly gate: string;
  /** 被免掉的命中列号（1 起）；区间门没有列号时省略。 */
  readonly column?: number;
}

export interface WaiverLedger {
  /**
   * 登记一处用掉的标记。
   * @param file - 仓内相对路径
   * @param line - 标记所在行（1 起）
   * @param gate - 使用标记的门；缺省为 `*`
   * @param column - 被免掉的命中列号（1 起）
   */
  readonly use: (file: string, line: number, gate?: string, column?: number) => void;
  /**
   * 用掉的标记行清单：文件名到行号集合的映射（失效审计的兼容面）。
   * @returns 只读快照
   */
  readonly used: () => ReadonlyMap<string, ReadonlySet<number>>;
  /**
   * 按门/列粒度记录的使用明细；同一标记行被多门/多列使用会有多条。
   * @returns 只读快照
   */
  readonly records: () => readonly WaiverRecord[];
}

/** 每个门模块拿到的上下文。 */
export interface GateContext {
  readonly repoRoot: string;
  /** 仓库完整文件清单（`git ls-files` 口径），不是本次变更文件列表；装配快照按它判断清单缺失。 */
  readonly files: readonly string[];
  readonly config: GatesResolvedConfig;
  readonly parseAst: ParseAst;
  readonly run: (
    file: string,
    args: readonly string[],
    options?: {
      readonly cwd?: string;
      readonly timeoutMs?: number;
      /** 在继承的环境上追加/覆盖的变量；配置路径这类参数走它，不依赖 argv 位置。 */
      readonly env?: Readonly<Record<string, string>>;
      /** 是否经平台 shell 拼接；用 `-e` 传多行脚本时必须显式 false。 */
      readonly shell?: boolean;
    },
  ) => Promise<ExecResult>;
  readonly read: (relativePath: string) => Promise<string>;
  readonly baseline: BaselineFile;
  /** 单行免罚的记账本：判豁免时必须登记，否则那条标记会被 lint 门判成失效。 */
  readonly waivers: WaiverLedger;
}
