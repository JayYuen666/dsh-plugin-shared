# Changelog

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html). The deviations below are deliberate: version headings carry no release date (publish times are recorded by the registry — `npm view <package> time`), and a release may add sections beyond the standard six, such as `Notes`, `Tests`, `How this release was verified` and `Not changed, deliberately`.

## 0.3.12

### dsh `0.4.1-alpha.2` 宿主线适配与 Cordis 服务注册兼容

#### Changed

- **宿主线前移到 `0.4.1-alpha.2`。** `engines.dsh` 与全部 `@deepseek-ai/dsh-*` peer 窗口统一为 `^0.4.1-alpha.2`，精确开发钉版同步到 `0.4.1-alpha.2`；运行期依赖 `@deepseek-ai/dsh-fs-patch` 同到 `0.4.1-alpha.2`；`@deepseek-ai/cordis` 的开发钉版与 peer 窗口改为 `4.3.1-alpha.3` / `^4.3.1-alpha.3`，其余 cordis 家族与 schemastery 同步到 `alpha.3` 线。根 `pnpm-workspace.yaml`、锁文件与生成物随根真源投影。
- **适配 `ctx.get` 单参契约。** `lib/typert-client.ts` 的 `RemoteHost.get` / `RemoteReaderContext.get` 与 `remoteMounterOf(ctx)` 去掉已移除的 `strict` 第二参，只按服务名调用 `ctx.get(name)`；调用方每次需要时重新读取，不再依赖 `strict=false` 的提前读取语义。
- **服务注册口探测收敛到 Cordis 符号宿主。** `lib/instance-lock.ts` 新增 `hasCordisServiceRegistry(ctx)`，探测 `Symbol.for("cordis.services")`；`claimInstance` 优先使用公开 `ctx.provide`，其次使用符号服务注册表宿主，最后保留旧 `ctx.reflect` 兼容兜底，并保持成员的 `this` 接收者。
- **无状态宿主工具迁入 `dependencies`。** 按官方「无状态 dsh 工具放 dependencies、仅共享实例放 peerDependencies」口径，将 `@deepseek-ai/dsh-output-retention` 与 `@deepseek-ai/dsh-typert-protocol` 从 `peerDependencies`/`devDependencies` 移入 `dependencies`，与已有的 `@deepseek-ai/dsh-fs-patch` 同组；peer 表中剩余的宿主服务/类型契约包与 `react`/`react-dom` 全部保留为 optional。`test/publish-manifest.test.ts` 的允许清单、双语文档与相关注释同步。
- **测试与文档同步。** `test/card-apply.test.ts` 改为 `await fiber`；`test/typert-client.test.ts`、`test/instance-lock.test.ts` 覆盖单参读取、晚绑定、公开 `provide`、符号宿主与旧 `reflect` 兜底分支；两份 README、`test/publish-manifest.test.ts` 与 `test/text.test.ts` 同步到 `0.4.1-alpha.2` / `4.3.1-alpha.3` 宿主窗口，并更新 `typert-client` 的公开签名说明。

## 0.3.11

### 宿主线切到 dsh 0.4.1-alpha.1

#### Changed

- **宿主契约前移到 `0.4.1-alpha.1`。** `engines.dsh` 与全部 `@deepseek-ai/dsh-*` peer 窗口统一为 `^0.4.1-alpha.1`，精确开发钉版同步到 `0.4.1-alpha.1`；运行期依赖 `@deepseek-ai/dsh-fs-patch` 同到 `0.4.1-alpha.1`；`@deepseek-ai/cordis` 的开发钉版与 peer 窗口改为 `4.3.1-alpha.1` / `^4.3.1-alpha.1`。`pnpm-workspace.yaml`、`pnpm-lock.yaml` 与 `.gates/baseline.json` 随根真源重新投影。
- **适配 Cordis 生命周期错误。** `test/card-apply.test.ts` 的插件装载改用 `ctx.use`，已卸载上下文上的预期改为 `FiberError.is(...)` 且 `code` 为 `NOT_LIVE`；共享仓生产源码只使用 `ctx.effect`、`ctx.get` 等稳定接口，无需功能性修改。宿主 `0.4.1-alpha.1` 升级指南涉及的 `ctx.bail` / `ctx.serial` 监听器返回值、`CordisError`、`INACTIVE_EFFECT`、`fiber.uid`、`assertActive` 等 API 在共享仓源码中均无命中。
- **文档与测试期望同步。** 两份 README 的 dsh 徽章、支持窗口与依赖边界说明改到 `0.4.1-alpha.1`；`test/publish-manifest.test.ts` 的 peer/dev/cordis 断言与 `test/text.test.ts` 的基线说明同步。`lib/tool-events.ts` 的宿主窗口注释更新；公开导出面与子路径形状不变。
- **修复 minimatch 安全告警的 override 与 CI 矩阵。** 根真源的 `minimatch` override 从 `11.0.23` 抬到 `11.0.31`（GHSA-p9q2-3w37-w9wr 的最低修复版本为 `11.0.25`），本仓 `pnpm-workspace.yaml`、`pnpm-lock.yaml` 与 `.gates/baseline.json` 随根真源同步；`ci.yml` 移除 `macos-15` 矩阵格，CI 只保留 ubuntu 与 windows，macOS 由本地验证，两份 README 与门禁注释同步。

## 0.3.10

### 宿主线切到 dsh 0.4.0-rc.1

#### Changed

- **宿主契约前移到 `0.4.0-rc.1`。** `engines.dsh` 与全部 `@deepseek-ai/dsh-*` peer 窗口统一为 `^0.4.0-rc.1`，精确开发钉版同步到 `0.4.0-rc.1`；运行期依赖 `@deepseek-ai/dsh-fs-patch` 同到 `0.4.0-rc.1`；`@deepseek-ai/cordis` 的开发钉版与 peer 窗口改为 `4.3.0` / `^4.3.0`。`pnpm-workspace.yaml` 与 `pnpm-lock.yaml` 随根真源重新投影。
- **文档与测试期望同步。** 两份 README 的 dsh 徽章、支持窗口与依赖边界说明改到 rc.1；`test/publish-manifest.test.ts` 的 peer/dev/cordis 断言与 `test/text.test.ts` 的基线说明同步。`lib/tool-events.ts` 的宿主窗口注释更新；公开导出面与子路径形状不变。

## 0.3.9

### 宿主线切到 dsh 0.4.0-alpha.2

本版只迁移宿主依赖窗口与对应文档、测试期望，公开导出面与子路径保持 0.3.8 的形状。

#### Changed

- **宿主契约钉版前移到 `0.4.0-alpha.2`。** `engines.dsh` 与全部 `@deepseek-ai/dsh-*` peer 窗口统一为 `^0.4.0-alpha.2`，精确开发钉版同步到 `0.4.0-alpha.2`；运行期依赖 `@deepseek-ai/dsh-fs-patch` 同到 `0.4.0-alpha.2`；`@deepseek-ai/cordis` 的开发钉版与 peer 窗口改为 `4.2.2-alpha.4` / `^4.2.2-alpha.4`。`pnpm-workspace.yaml` 与 `pnpm-lock.yaml` 随根真源重新投影。
- **文档与测试期望同步。** 两份 README 的 dsh 徽章、支持窗口与依赖边界说明改到 alpha.2；`test/publish-manifest.test.ts` 的 peer/dev/cordis 断言与 `test/text.test.ts` 的基线说明同步。两份 README 中 `remoteServiceKey` 冒号分隔符自 `0.4.0-alpha.1` 起生效的历史说明保持不变。

## 0.3.8

### 客户端远程服务键构造

#### Added

- **新增客户端远程服务键构造 `remoteServiceKey(namespace)`。** `./client` 导出该函数，返回 `remote:<namespace>`，收口各消费仓重复的模板串写法；分隔符自 dsh 0.4.0-alpha.1 起为冒号（升级指南 `cordis-associate-colon`），旧点号键将被移除。宿主服务注册名仍是裸命名空间，该键只在客户端 `$mount` 之后使用。消费仓声明下限需为 `^0.3.8`；发布顺序上须先发布本版，消费仓的单仓 CI 与 `verify:published` 才能解析到含该导出的 shared。

#### Tests

- 新增 `remoteServiceKey` 单元测试；`card-ui-surface` 的非 card-ui 导出白名单与 `dist-size` 的客户端 ESM 门面预算（2100→2200 B，当前构建实测 1899 B）随新导出同步。

### 工具链与依赖升级

#### Changed

- **开发工具链与第三方依赖升到 registry 最新。** 根 catalog 的 `oxfmt` 0.83.0→0.84.0、`oxlint` 1.98.0→1.99.0、`oxlint-tsgolint` 7.0.2009→7.1.2000、`typescript` 7.0.2→7.1.2、`vite` 8.4.4→8.4.6、`rolldown` 1.5.1→1.6.0、`eslint-plugin-zod` 5.5.0→5.6.2、`markdownlint-cli2` 0.24.2→0.25.0；运行期 `markdown-it` 15.1.0→15.2.1，开发依赖 `fast-check` 5.0.0→5.0.1。本仓 overrides 的 `glob` 14.0.6→15.0.12、`katex` 0.18.2→0.19.1、`minimatch` 11.0.10→11.0.23、`ws` 8.23.0→8.23.4 同步；`@deepseek-ai/cordis` 家族与 `schemastery` 继续钉在宿主 0.4.0-alpha.1 对应的 `-alpha.3` 预发布线（registry `latest` 为较低的稳定版）。Node 与 pnpm 工具版本 Pin 升到 Node 26.15.1 / pnpm 12.30.1，CI Node 矩阵覆盖 24.22.3 与 26.15.1，`engines.node` 对齐宿主支持范围 `^24.22.3 || >=26.13.1`（24.x 线为 24.22.3 及以上，或 26.13.1 及以上）；`codeql-action` 锁版升到 v4.39.7。
- **README 双语文档同步。** Node 与 dsh 徽章、支持范围说明、CI 节点矩阵与 PTC 消费方描述更新到当前宿主线与本工作区现状。

## 0.3.7

### 宿主线切到 dsh 0.4.0-alpha.1

本版把宿主契约钉版从 `0.3.0-rc.3` 抬到 `0.4.0-alpha.1`，并在工具侧入口补充远端执行主机适配骨架。

#### Added

- **新增远端工具执行骨架。** `./tool` 导出 `exec-host`：`createExecHostToolRunner` 负责按 `execHosts` 服务实例定义一次远端函数、解析宿主目标并经 `HostUnavailableError` 报告服务缺席，`execHostRegistryOf`、`isExecHostRegistry` 与 `execHostResultOf` 提供结构守卫。调用参数透传必填的 `exec.signal`，并在提供时携带 `sandbox` 与 `awaitStop`；调用方从 `exec.host.cwd` 取相对路径基准。该模块仅从工具侧 barrel 导出，不进入根 barrel 或浏览器入口。

#### Changed

- **宿主契约钉版前移到 `0.4.0-alpha.1`。** `engines.dsh`、全部 `@deepseek-ai/dsh-*` peer 与精确开发钉版统一到 `0.4.0-alpha.1`，运行期依赖 `@deepseek-ai/dsh-fs-patch` 同版；`@deepseek-ai/cordis` 到 `4.2.2-alpha.3`（peer `^4.2.2-alpha.3`）；Node 地板保持 `>=24.22.3`。
- **`pnpm-workspace.yaml` 随根真源重新投影。** 各仓生成物由根 catalog 与 overrides 同步，未手改生成文件。

## 0.3.6

### 宿主线与共享工具链对齐

本版把宿主线从 `0.3.0-rc.2` 抬到 `0.3.0-rc.3`，并补齐 oxc、vitest 与 fast-check 的工具链对齐；运行期公开导出面除新增 `./config/oxfmt` 外保持不变。

#### Changed

- **宿主契约钉版前移到 `0.3.0-rc.3`。** `engines.dsh`、全部 `@deepseek-ai/dsh-*` peer 与精确开发钉版统一到 `0.3.0-rc.3`，`@deepseek-ai/cordis` 到 `4.2.1`（peer `^4.2.1`），`@deepseek-ai/dsh-fs-patch` 到 `0.3.0-rc.3`；Node 地板保持 `>=24.22.3`。
- **新增共享 `oxfmt` 配置基线。** 导出 `./config/oxfmt`（`definePackageOxfmtConfig`、`DEFAULT_IGNORE_PATTERNS`、`PackageOxfmtOptions`），统一显式 `endOfLine: "lf"` 与默认 `**/*.md` / `**/*.jsonc` 忽略表，各包只保留差异项；`build-config.mjs` 同步产出 `config/oxfmt.base` 并纳入 `verify:link` 新鲜度判据。
- **工具链依赖升级。** 根 catalog 的 `vite` 到 `8.4.4`，各仓开发依赖 `fast-check` 到 `5.0.0`；`oxlint` `1.98.0`、`oxfmt` `0.83.0`、`vitest` `5.1.2` 维持 registry 最新。fast-check 5 的属性测试全部改为具名导入、`property` 与异步 `await fc.assert`。
- **清退已弃用 API 用法。** 会话观察读取迁移到官方 `observation.data.readEvents()`（涉及 lesson-loop、quality-gate、session-rescue、sentinel），scrapling 的低层 MCP `Server` 与 transport DNS 重绑定弃用选项改为 `McpServer` 加本地 `requestAllowed` 头校验；不再新增弃用字段使用点。
- **同步生成物与门禁基线。** 11 个仓的 `pnpm-workspace.yaml`、`pnpm-lock.yaml` 与 `.gates/baseline.json` 摘要随根真源同步重算；共享 `oxfmt` 基线与 vitest/Vite 说明文档、测试同步更新。

## 0.3.5

### rc.2 host adaptation

本版把宿主线从 `0.2.3-alpha.4` 抬到 `0.3.0-rc.2`。宿主线适配本身不改运行期导出面；安装探针与伞根真源的重新同步是本版另一项独立变更。

#### Host baseline

- **宿主契约钉版整体前移。** `engines.dsh`、每条 `@deepseek-ai/dsh-*` peer 与精确开发钉版都改到 `0.3.0-rc.2`；cordis 跟着宿主家族到 `4.2.0`（peer 窗口 `^4.2.0`），运行期依赖 `@deepseek-ai/dsh-fs-patch` 同为 `0.3.0-rc.2`。Node 地板保持 `>=24.22.3`。
- **逐项对照 rc.2 源码核对后，本包不需要运行期改动。** 四个 tool 事件（`tool/call`、`tool/result`、`tool/ptc-dispatch-start`、`tool/ptc-dispatch`）的字段与 `meta` / `error` 位置未变；`ToolErrorInfo` 仍在 `dsh-tools` 根导出；`parsePatch` 的操作形状（`kind` / `path` / `moveTo`）未变；`ctx.sessionProjections.register()` 仍是「thenable + 可调 disposer，await 得 handle」的双协议；`ctx.skills.register(SkillRegistration): () => void`、`ctx.workingDirectory.get(session)`、`ctx.remote.$mount(TypertRemoteContribution)`、`Remote` 装饰器读取的四位上下文、`truncateWithoutSplittingSurrogatePair`、`BuiltInLocaleId` 与 `locale` 设置命名空间、`JobOutcome` 与 `ShellProcess` 的三态结局也都在原形状上。
- **0.3.0 线的契约变化不触及本包。** 工具执行环境改名为 exec-host（`ToolDefinition.environment` → `host` 等）、`SessionOrigin` 增加 `'rewind'`、客户端会话面板活动类型改名、`SessionObservation.events` 标为 deprecated，都是消费仓使用、本包未引用的面；本包对 `dsh-tools` 的唯一导入是 `ToolErrorInfo`。
- 消费方经根 catalog 的 `^0.3.5` 取本版。

### Changed

- **第三方依赖与伞根工具链抬到 registry 最新。** 运行期依赖 `markdown-it` `15.0.3` → `15.1.0`；catalog 里的 `@types/node` `26.6.11` → `26.6.12`、`@types/react` `19.3.3` → `19.3.4`、`eslint-plugin-zod` `5.4.0` → `5.5.0`、`oxfmt` `0.81.0` → `0.83.0`、`oxlint` `1.96.0` → `1.98.0`、`rolldown` `1.3.4` → `1.5.0`、`vite` `8.4.1` → `8.4.3`。catalog 是伞根真源，同步投影到 11 个仓的生成物。`github-slugger` `2.0.0`、`fast-check` `4.11.0`、`typescript` `7.0.2`、`vitest` `5.1.2`、`react` / `react-dom` `19.3.1` 等其余第三方查 registry 已是最新，未动；`@deepseek-ai/*` 宿主线不在本次范围。
- **`LogPanelAction` 新增必填 `id`，React key 改用它。** oxlint `1.98.0` 的 `react/no-array-index-key` 在旧的 `log-action-${index}` 上报错；修复取「动作有稳定身份」这一条，不用禁用指令或下标兜底：身份由调用方给的 `id` 承担，内置复制动作固定为 `copy`。`actions` 除本仓测试夹具外没有调用点（各个消费仓都没用这条 prop），但它是公开类型，按破坏性变更记录。
- **rolldown 升到 `1.5.0` 后重新实测了 `minify` 键与注释档位的关系。** `lib/build-artifacts.ts` 与 `test/build-artifacts.test.ts` 的实测注记改到 `1.5.0`，并纠正旧结论：`{}` 与 `{compress:false}` 产物逐字节相同，`{compress:true,mangle:false}` 因启用压缩而不同；判据本身仍成立——只要下发 `minify` 键，jsdoc 与普通块注释就降到 legal-only，只有省掉该键才整份保留，代码不变。
- **安装探针与伞根真源重新同步（`probe-install.mjs`）。** 探针现在要求目标目录带 `.probe-install-ok` 标记，并拒绝 `package.json` 带 `workspaces` 或落在工作区树里的目录；校验 Node `>=24.22.3` 与 npm `>=9`（POSIX 按 PATH 找 npm）；说明符仍按发布名 / semver 范围 / dist-tag / `file:` tarball 收，工作区协议与 git、http(s)、ssh 来源当场拒绝；全部输入校验通过后才原子改写 manifest，再依次跑 `npm install --package-lock-only` 与 `npm ci`。锁覆盖检查要求每条 `node_modules/` 条目带非空 integrity（`inBundle` 由父包摘要覆盖，`link` 一律拒绝），`npm ci` 之后逐条回读 `node_modules/<name>/package.json` 的名字与版本，与锁不一致即判红。
- **`typecheck` 增加探针的 JS 检查。** 新增 `tsconfig.probe.json`（`allowJs` / `checkJs`），`typecheck` 脚本先跑正式面再跑探针，探针的 JSDoc 类型因此进入本仓类型检查。
- **CI 探针目录先写标记。** install-matrix 在 `npm init` 前 `touch .probe-install-ok`，作为「允许改写并清空该目录」的显式放行。
- **`vitest.config.ts` 把 Node 地板并入收集面门控。** 低于 `24.22.3` 的运行时整份移出 `test/probe-install.test.ts`，与 win32 的 POSIX 子进程门控同一层表达。

### Fixed

- **两份 README 的 dsh 徽章更新到 `^0.3.0-rc.2`，caret 窗口的表述同步纠正。** 正文的钉版说明此前已随宿主线更新，徽章仍停在 `^0.2.3-alpha.4`；窗口原文把 `^0.2.3-alpha.4` 说成收得进 `0.2` 线上更晚的正式版与预发布，实际只收 `0.3.0` 元组的预发布，`0.3.1-rc.1` 这类更晚 patch 的预发布落在默认窗口外。同段末尾对宿主装载门的解释也改了：`{includePrerelease:true}` 的效果是更晚 patch 的预发布也同样通过，不再写成只有同元组预发布参与。
- **两处宿主线注释同步前移。** `lib/tool-events.ts` 的 PTC 段与 `test/text.test.ts` 的「开发基线」注释从 `^0.2.3-alpha.4` 改到 `^0.3.0-rc.2`。
- **`lib/job-outcome.ts` 的 `KillableProcess` 注释改回官方签名。** 官方 `ShellProcess.kill()` 返回 `boolean`，此前写成 `Promise<boolean>`；接收 `unknown` 并接管 thenable 的理由改为「替身与其它实现可能交回可等待对象」，代码不变。

### Tests

- `pnpm --config.verify-deps-before-run=false run check` 通过：84 个测试文件 / 1822 条测试，覆盖率四项 100%（行 2737/2737、语句 2783/2783、函数 555/555、分支 2095/2095）。
- `./tool` 的发布声明图在 `skipLibCheck: false` 下解析通过（TypeScript 7.0.2，`@deepseek-ai/dsh-package-manifest` 0.3.0-rc.2 与 Node 类型在场，`lib` 含 `ESNext.Disposable`）。

## 0.3.4

### alpha.4 host adaptation

This change set follows the dsh `0.2.3-alpha.4` host line. The host-line adaptation itself introduces no runtime surface change; the gate engine added below is a separate addition.

#### Host baseline

- **Node.js floor unified to `>=24.22.3`.** `engines.node` moves from `^24.22.3 || >=26.13.1` to `>=24.22.3`; both READMEs and the generated files follow. The host's own `engines.node` still decides whether the host starts.
- **Host contract pins move together.** `engines.dsh`, every `@deepseek-ai/dsh-*` peer and the exact development pins now sit on `0.2.3-alpha.4`; cordis / schemastery follow the host family at `4.2.0-alpha.3` / `3.20.0-alpha.3`. Both READMEs and the type-graph notes were updated with the same numbers.
- The host-line adaptation itself introduces no new subpath, export or client component; the gate engine's `./tool/gates` is recorded under `Added`. Consumers keep their `^0.3.3` range, which already admits `0.3.4`.

### Added

- **门禁引擎（新子路径 `./tool/gates`）。** 把「构建前门禁 / 构建后门禁 / 收口单跑 / 报告门禁」四层共 20 道门（`--pre` 跑 16 道只要源码的门、`--post` 跑 coverage 与 assembly-smoke 两道必须有产物的门、`--all` 跑 18 道其中 4 道报告门（`status=report` 只报不阻塞；`no-evidence` / `partial` 仍退 2）、`--close` 另跑 tests 与 lockfile）收成一处实现，供十个仓各自的 `scripts/gates.mjs` 调用。主入口是 `gatesCli(config)`：它解析 `run --all` / `--pre` / `--post` / `--close` / `--report` / `--only <门标识>` / `--update` / `--init` / `--json` 与 `record --command … --ok --url … --nonce … --pid … --port …`，按 `.gates/baseline.json` 判棘轮，并按 `0` 通过 / `1` 阻塞违规 / `2` 无有效证据或部分证据退出。每道门回 `status`（`pass` / `fail` / `report` / `no-evidence` / `partial` / `not-applicable`）与机器可读的 `facts`：探针失败、配置坏、命令没跑起来都落 `no-evidence`，不会被当成通过；`status=report` 的报告门不进退出码，`no-evidence` / `partial` 是非 `--report` 模式的退出码 2。`PRE_GATES` 与 `POST_GATES` 就是 `check` 链两段式的地基：`check:pre` 排在 `build` 之前，所以带着类型错误、lint 违规或格式差异的树不会先被打成产物；`check:post` 排在 `test` 之后，只有这时 `coverage/coverage-summary.json` 与装配证据才存在。两段并集等于 `ALL_GATES`，每道门每轮只跑一次。

  引擎不引用 rolldown 与 typescript：`parseAst` 由调用方经 `GatesUserConfig` 注入，`tsc` / `pnpm` / `vitest` 以子进程起，产物是单条 `dist/tool/gates.js`（独立 bundle，落 `dist/tool/` 因而不进 `dist/` 一层那笔运行期体积预算）。它**不进** `./tool` barrel——门禁要 spawn 子进程、读 `.gates/`，混进 barrel 会把 `node:child_process` 拖到每个只 import `isRecord` 的宿主产物后面。因此这是本包唯一的逐模块运行期子路径，随它一起收敛的还有 `test/publish-manifest.test.ts` 里那条「`./tool/*` 子键必须为空」的断言，改成「只允许 `./tool/gates`」。

  门清单（按 `GateId` 语义短名）：`typecheck` / `lint` / `format` 三门由 adapter 驱动（仓入口注入 `typecheckChecks` / `lintChecks` / `formatChecks` 三张 `CheckSpec` 表，引擎里不出现语言名；每门自己数认领面文件数，为 0 判 `not-applicable` 而不是通过，再拿负向探针证明检查器真在判，最后用工具自报的扫描数交叉验证）、`test-registration` 测试登记（以各测试项目 `vitest list` 的收集结果为真源）、`dep-cycles` 依赖环（只认值边——`import type` 与逐项 `type` 修饰被编译器擦除、不产生运行期依赖；`@tps/soft` **保留边**，SCC 后只豁免 2 节点互环且要求整行注释与至少 4 个字符的理由，3 节点以上忽略并报告 `softIgnored`；2 节点互环也可在 `cycleAllowances` 里逐对列名并写清为什么不拆环；未解析的相对引用按来源分流——目标落在 `test/`、声明文件或非运行期源时记 `excluded` 不阻断，其余记 `unresolved` 并 `no-evidence`/退出 2；零候选必须由入口显式声明 `notApplicable`，否则不静默打绿；环 message 写真实闭合路径，issue id 对每个成员做可逆编码）、`secrets` 密钥（内容扫描与 `git ls-files` 的跟踪面分开，样例文件只认明确占位）、`orphans` 孤儿源码、`colors` 颜色字面量、`backgrounds` 硬编码底色、`docs` 文档相对链接与锚点、`silent-skip` 静默跳过、`silent-catch` 静默吞异常、`lockfile` 锁文件漂移、`coverage` 覆盖率（读 `coverage-summary.json` 的四项原始计数与 `coverage-run.json` 运行标记；报告文件集必须等于全源码目标集，`covered === total` 才算通过，缺标记/旧报告/仓外路径一律 no-evidence）、`relative-escapes` 相对引用越界（按所属包根判）、`runtime-ddl` 运行期 DDL、`io-catch` I/O 故障容错、`type-escapes` 类型逃逸（四类各自计数、各自基线）、`assembly-smoke` 装配冒烟（证据文件带本次 PID / 端口 / nonce 与 HTTP 结果）。

- **`docs` 文档引用门的初始契约（随 `./tool/gates` 一并新增）。** 它是报告门：相对链接缺失或锚点不符以 `link-missing:` / `anchor:` / `anchor-target:` / `escape:` 记录，正常模式与 `--report` 模式都不改变退出码；只有源文档或目标文档读不到、解析失败才升级为 `no-evidence`。ID 刻意避开 `hard-issues.ts` 的 `HARD_PREFIXES`（`missing` 等），同一行重复引用得到唯一后缀。解析用 `markdown-it` 的 token 流而不是行内正则：围栏/缩进代码、行内代码、HTML 注释、转义、引用式定义、Setext/缩进/引用块/列表标题、跨行链接、嵌套图片与空 inline 都由解析器分类；锚点用 `github-slugger` 按渲染文本生成，原始 HTML 标题与任意元素的 `id`/`name` 按 GitHub sanitizer 的小写 + `user-content-` 规则接受，BOM、CRLF、U+2028/U+2029 使用同一套行边界。路径语义：根相对 `/...` 按仓库根解析（不是 GitHub 站点根），`//host` 与带 scheme 的 URL 按外部链接跳过，`..` 越出仓根记 `escape:`，目录索引区分文件/目录，query、编码、`<my file.md>`、大小写 `.md` 与尾斜杠分别在文件/锚点判定前归类。`docsInclude` 只接受精确 `.md` 文件或目录前缀：尾斜杠归一，glob / `.` / `..` / 绝对路径 / 反斜杠 / NUL / 换行在启动期点名，精确文件名区分大小写。读失败按 run 级缓存并全局去重，上一行整行 HTML 注释可豁免（行尾注释不外溢），消息里的控制字符转义；`listRepoFiles` 不再把 tracked-but-deleted 算进扫描面。
- **`./config/markdownlint.json` 成为共享基线的一部分。** `presetMarkdownlint()` 交给各仓 `lint` 门的那份配置随包发布；每条关掉的规则都显式列名，消费方想开回去就在自己的 `markdownlint` 配置里覆盖。
- **`docs` 门新增两个运行期依赖。** `markdown-it@15.0.3` 与 `github-slugger@2.0.0` 进入 `dependencies`；`build-host` 仍把它们外部化，不内联进 `dist/tool/gates.js`。

### Changed

- **数组 children 不再触发 React 列表 key 警告，也不改变兄弟顺序。** `CardForm` / `Section` / `FieldGrid` / `FieldTwoCol` 现在把数组 children 包进带 key 的 `Fragment`，而不是摊平到父级；摊平会让消费方的条件面板在列表增长时被当成新节点重挂，局部状态随之丢失。DOM 层级、更新顺序与状态保持位置不变。
- **覆盖率判据整体搬到 `coverage` 门，`config/vitest.base.ts` 不再下发四项 100% 阈值。** 原来同一份读数有两个裁判：vitest 的 `thresholds` 与门禁的地板。现在 `thresholds` 从 `CoverageOverride` 的形状里删掉，包内传进来会在装载时抛错（`thresholds 不允许：覆盖率红线由 gates 的 coverage 门判，vitest 这层不再设阈值。`）；vitest 只负责按 reporter 组合产出读数（`text` / `json-summary` / `json` / `lcov` / 运行标记，其中 `json-summary` 与标记是判据本体）。`coverage` 门改读 `coverage/coverage-summary.json` 与 `coverage/coverage-run.json`：报告文件集必须恰好等于全源码目标集（仓内全部非测试 TS，排除 gate 引擎/构建脚本/配置/生成物/声明/测试），缺文件、多文件、重复、仓外或已删除路径都判 no-evidence；行 / 语句 / 函数 / 分支四项逐文件要求合法安全整数且 `covered <= total`，顶层 total 必须等于逐文件求和，单项分母为 0 合法（纯类型模块）、全仓总量为 0 判红。运行标记在测试通过且报告落盘后写入，含目标集与输入/报告 SHA-256；缺标记、旧标记或被改写的报告一律 no-evidence，不再依赖 mtime。istanbul 写下的 `pct` 一律不读（它向下取整到两位，且空分母直接给 100）。同时删掉旧的 74% 行覆盖率地板与行级未覆盖棘轮：四项 100% 之后它们既冗余又会把 `lcov` 缺语句面的短板带进来。
- **两份 README 的子路径面补 `./tool/gates`。** 导入面互斥那段、贡献规则、自检项、子路径表与模块表各补一处，写明它是唯一保留的逐模块运行期子路径、只供 `scripts/gates.mjs` 使用、插件运行期源码不得 import。

### Notes

`./tool/gates` 是 0.3.4 首次发布的新子路径。下面这些边界属于初始契约，按 `Added` 记录；`Fixed` 段见上：

- **颜色 / 底色扫描。** hex 支持 3 / 4 / 6 / 8 位并检查后缀边界（`#abcxyz` 不再截成 `#abc`）；颜色函数支持完整、跨行参数，函数名按 CSS ASCII 大小写不敏感；左边界排除 `myrgb` / `obj.hsl` / `theme.color`；空参数、`from` 相对颜色、`var()` / `$` 动态参数与 `calc()` 非静态分量不按字面量处理。CSS 转义、SCSS `$red` 与 `$var: #fff` 按 CSS/SCSS 语义处理；`image(red)` 是有效纯色，`image-set(red 1x)` / `cross-fade(red, blue)` 不报。命名色只认明确的样式属性、`.css` / `.scss` 裸值或 `bg-[red]` / `[color:red]`，`bg-red-500`、变量引用与未知函数参数不报。`colorFixtures` 只追加颜色扫描面，`runtimeDdlFixtures` 只剔除 runtime-ddl 的扫描面。
- **证据状态。** 新增 `partial`：有成功也有失败为 `partial`，零成功为 `no-evidence`；读失败与扫描失败分别点名 `colors:read` / `colors:scan`、`backgrounds:read` / `backgrounds:scan`；`facts` 始终带 `eligible` / `scanned`。`no-evidence` / `partial` 在所有模式（包括 `--report`）都退 2，并计入 `failed` / `failedGates`；`status=report` 的报告门本身不进退出码。`failedOf` 与汇总的“非绿即非零”口径一致，但退出码仍把阻塞失败、没证据、部分证据分成三组计数，不会把缺证据误算成阻塞违规 1。
- **豁免与配置。** `gates-allow: [colors]` / `[colors:12]` 按门/列收窄，无选择器保留历史的整行语义；以 `[` 开头但语法坏掉的选择器按无效处理，不再放宽。`fixtures` 的空串、绝对路径、反斜杠、空段、`.`/`..` 和非字符串项在启动期报配置错误。模板嵌套超过 256 层显式报扫描失败；颜色读取并发上限为 8，缓存键包含文件清单与夹具。
- **命令行与证据。** 未知旗标、多余位置参数、跨子命令选项、重复值、`--only` 与模式旗标冲突都退 3。`record` 只接受回环 URL，要求响应 200、`ok` 为真、nonce 一致且子进程仍存活；仓库路径做 realpath containment；子进程输出超过 5 MiB 即截断并收掉进程组。装配证据只接受完整、可读、连续两遍一致的清单，哈希按码位排序后对 JSON 取 sha256；证据是本地留痕，不是防伪证明。
- **验证。** 83 个测试文件 / 1815 条测试通过，覆盖率四项 100%；`dist/tool/gates.js` 实测 215132 B，预算 220000 B（docs 门改用 token 解析与 GitHub 锚点规则后，两个依赖仍外部化，增长来自路径 / 锚点 / 消息处理代码）。

## 0.3.3

一轮 OCR 全量审查（源码面 93 文件 + 测试面 65 文件）的根因修复。除注明者外，每条都在落地后做过变异验证：把修复还原成旧写法，确认对应用例转红，再改回来复绿。

### Fixed

- **`CARD_UI_CSS` 在客户端产物里曾是 19 字符的占位符字符串（critical，0.3.2 起存在）。** `build-client.mjs` 的折叠按字面量文本做 `split` / `join`，第一段换掉的是带引号的整串（meta 那一路正确），第二段只换掉了引号**里面**的正文，外层引号留在原地——`dist/client.js` 于是导出 `const n = "__DSH_CARD_UI_CSS__"`，`ensureCardUiCss` 注入的 `<style>` 里就是这 19 个字符，九仓设置卡的样式全靠宿主走 `meta.stylesheets` 那一份才没塌。折叠改为用 `parseAst` + `walkAst` 取「值是 `CARD_UI_CSS` 的字符串字面量」的节点边界整段替换，并要求恰好命中两处（少一处或多一处都抛错），`Literal` 与 minify 后的无插值 `TemplateLiteral` 都认。`test/build-client.test.ts` 补「factory 返回值里的 `CARD_UI_CSS` 等于源样式」这条断言——旧用例只查 meta 一路与占位符出现次数，两种写法都能过。
- **样式字面量补一层转义（`jsStringLiteral`）。** `JSON.stringify` 负责引号、反斜杠与控制字符，之后再把 `<`、`>`、U+2028、U+2029 写成 `\u003C`、`\u003E`、`\u2028`、`\u2029`；运行期 `text()` 仍返回原字符。样式正文进入生成的 JS 源码时不再被 CodeQL `js/bad-code-sanitization` 判为未净化值（#36 / #37 两条 medium），同时堵住产物被内联进 HTML 时 `</script>` 提前闭合脚本块这一类问题。`registration` 的 `id` / `chunk` / `deps` 三个位一并改走该函数。
- **`raceTimeout` 的超时构造器抛错不再变成进程级异常。** 定时器回调里直接 `reject(onTimeout())`，构造器一抛错就既没有 catch 也没有 promise 承接：进程收到 uncaughtException，而竞速的 promise 永不 settle，调用方永远等不到结果。改为把构造失败折成拒绝理由。
- **`registerSkill` 不再把 `ctx.get("skills")` 的异常穿给 `apply`。** 文件头与 JSDoc 都写着「任何失败形态都回 false、本函数不抛」，而取服务那一行在 try 之外——ctx 已 disposed 或 proxy 化时 `get` 会抛，精简 profile 里就成了装载期的硬错误。
- **`isRemoteMounter` 读 `$mount` 触发的 getter 抛错时回 false。** `remoteMounterOf` 的 try 只包 `ctx.get`，抛错的 getter 会越过它直接打断卡片装配，与本模块「任何读取异常都折成没有远程通道」的契约相反。
- **`tool-events` 的参数快照失败现在置 `badArguments`。** `structuredClone` 拒绝函数、Proxy 等值，旧写法把它吞成 `{}` 且标记仍是 false——消费方看到的是「这通调用没有参数」而不是「参数读不出来」，编辑台账会因此记下一条没有路径的编辑。`snapshotArguments` 改回 `{ arguments, cloned }`，`readCallArguments` / `readPtcArguments` 把 `cloned === false` 折进 `badArguments`；行为收紧处已由用户确认。
- **`buildHostEntries` 在开跑前校验 `entry.header` 以换行结尾。** 正文按 `${entry.header}${code}` 直接拼，header 缺 `\n` 时第一行注释会把整段代码吞掉，产物语法合法、构建 exit 0，只有运行期才发现这个包什么都没导出。多个入口时也不会「第一个构建成功、第二个才报错」。
- **`build-tool-imports` 对标识符形态的导出名也判可否路由。** 官方 transform 把成员名原样编进 `new RegExp("^" + name + "$")` 且重建导入时不补引号，所以 `foo$`（合法标识符、带正则元字符）同样表达不出来；只判字面量形态时，它被误报成「tool-map 没有它，请重新构建 shared」。
- **`build-config` 的 `bundle.close()` 移进 `finally`。** `generate` 抛错时旧写法执行不到关闭，rolldown 的 worker 与文件句柄会活到进程退出。
- **`config/vitest.base.ts` 的 `inline` 误写成非数组时退回基线名单。** 消费方传 `false`（最容易被「关掉内联」这句话误导的一处）会撞 `ownInline is not iterable`，把配置错误变成一张看不懂的启动栈；现在只认 `true` 与数组，其余静默保留共享包那条。
- **`KpiTile` 的 `count` 只接受非负安全整数。** `@property --dsu-count-target` 声明 `syntax: "<integer>"`，小数 / NaN / Infinity 会被 CSS 判非法、回落 0，而原文本又被 `font-size: 0` 藏掉——卡片上印一个没有来历的 0。这类值现在退回普通文本渲染。
- **六个字段组件的错误出口收成一条判据（high）。** `ToggleField` / `ToggleCell` 用 `hasText(props.invalidText)` 判「有没有错」、`NumberField` 另用 `showError`（失焦后才报）判，同一个组件族给出两种答案：前者在没有文案时也拼 `<id>-err` 并挂 `aria-errormessage`，而那个 srOnly 节点由 `Field` 按同一条文案决定画不画——拼出来就是一条指向不存在节点的 IDREF，读屏会静默丢弃。新增私有 `errorWiringOr(controlId, invalidText)`，`invalidText` / `errorId` / `aria-invalid` / `aria-errormessage` / `aria-describedby` 五处出口全部从它派生；纯空白文案与缺席同解，`aria-invalid` 一律写 `true | undefined`（旧写法只在内层 `input` 上写，开关控件那一支干脆没有）。`test/card-ui.test.ts` 的「错误出口同源」用例同时钉住三态：无错不拼 `-err`、有错三处指向同一个节点、纯空白文案按无错处理。
- **`NumberField` 的空白与首尾空白草稿走同一条解析。** 判「草稿空不空」的 `hasText` 会 `trim`，而十进制字面量正则不会——`" 12"`（输入法、粘贴、`autocomplete` 都可能带出来）于是「不算空」又「不是十进制」，落进越界分支：用户看着一个合法的 12，标签行报越界，值永远不提交。新增私有 `parseDecimal()` 统一 `trim` 后再比字面量，提交、派生越界、失焦归一三处共用；失焦时空白草稿落成空串（`"   "` 与空串语义上是同一件事，父层收到的都是 `undefined`），留着空格会让下一次外部同步多绕一圈。
- **`NumberField` 的 `resetToken` 不再把越界位抹成 `false`。** 那一支原本连 `invalid` 一起归零，而派生 effect 的依赖是 `[draft, min, max, step]`——重置后草稿与约束都没变时它不重跑，越界位就永久停在 `false`：框里仍是 150、上限仍是 100，父卡片的保存门禁却被打开了。现在只收起错误徽标（`showInvalid`），越界位交给派生 effect 的唯一判据。
- **`NumberField` 卸载时收回 `invalidFields` 的那一位。** 父卡片的保存门禁是 `invalidFields.size > 0`，而卸载（切小节、收起条件字段、换 tab）不触发 `onChange`，于是一个越界过的字段消失之后那张卡片永久保存不了，页面上没有任何东西指向成因。
- **`useInvalidFields.clear()` 可以在「发起保存那一刻的越界集」上设守卫，在途保存不再抹掉新输入（high）。** 保存期间仍可编辑的四个仓（RTK、quality-gate、danger-guard、session-rescue 的字段只按 `writable` 而非 `busy` 决定可用性）会撞上同一段竞态：用户敲进一个越界值、点保存、请求回来之前又改了别的格子，`clear()` 一 unconditional 就同时把 `resetToken` 推进一格——输入框被重置回已提交值，刚敲的越界草稿连同保存门禁一起静默消失。`clear` 现在收一个可选选项对象 `{ guard }`，传进来的集合与当前 `fields` 引用不同（= 在途期间有人上报过）就整次作废：集合与信号都不动。用选项对象而不是位置参数是因为 `<button onClick={state.clear}>` 会把 React 事件对象当第一位传进去，位置参数版会让每次点击都静默作废（红框永远清不掉）。内部状态从两枚 `useState`（集合 + 信号）收成一份，因为「清不清」与「推不推进」必须在同一次更新里决定——两个更新器都可能延后到重渲才跑，谁也没法读到另一支被守卫挡下，症状是集合保住了、数字框仍被重置。五个保存站点改成在 `await` 之前捕获 `invalid.fields`、成功后 `clear({ guard })`；`discard()` 那一支继续无参清空。`test/use-invalid-fields.test.ts` 三条用例钉住「在途有人上报 → 不动」「无人上报 → 照常推进」「空集上也推进信号」。
- **`NumberField` 在 `field` 改名时先收回旧键。** 上报用的是闭包，闭包捕获了它自己那一轮的字段名；而 `onInvalidChange` 那只 ref 每轮同步成新回调。实例不重挂载、只换 `field` 时，旧键（连同它的「越界」状态）会永久留在父卡片的 `invalidFields` 里——那张卡从此保存不了，界面上还没有任何东西指向成因，卸载 cleanup 在这种情形下也不会跑。现在单独留一份「上次上报用的闭包 + 它绑的键」，键变了就先用旧闭包收回、再按新键补报现状。`FieldBase.field` 的 JSDoc 同时写明它在实例生命周期内必须保持不变（要改名就换 `key` 或换组件类型，让实例重挂载）。`test/card-ui.test.ts` 的改名用例钉住四条上报的顺序；把收回那行去掉会立刻转红。
- **两处导出面补齐。** `./tool` 的浏览器条件补 `discriminateProjection`（Node 侧经 `export *` 早就有，浏览器侧没有）；`./client` 的类型转出补 `TipPlacement`（`FieldBase` 的 `placement` 用它，而 `card-ui.ts` 不在 `exports` 里）。
- **`jobOutcomeOf` 的入参从 `SettledProcess` 放宽成 `OutcomeProcess`。** 上一版把入参收紧成「status 只有两种结局」的类型，意图是让调用方在读 `exitCode` 之前先过 `assertSettled`；但 TypeScript 表达不了「`await proc.done` 之后 `proc.status` 就只剩两态」，两个消费仓在 `await proc.done` 之后直接交 `proc`（静态类型是官方 `ShellExecution`）全部撞 `TS2345`。入参改成 `Pick<ShellProcess, "status" | "exitCode" | "signal">`，运行期闸门仍是 `assertSettled`（它现在是唯一的真判据，JSDoc 里写明类型层为什么刻意没收窄）；`SettledStatus` / `SettledProcess` 保留给调用点自己标注用。
- **`lib/card-ui/anchor.ts` 的锚定兑现判据接受三种「看着贴住、其实没贴住」的形态（high）。** 旧写法只判「两个矩形不重叠」，于是 ① 两个零矩形（浮层还没布局、`display:none` 中、`hidden` 尚未落位）四边全部「重合」，被当成贴住而放弃 JS 回退；② 行内对齐、块向隔了几百像素（`position-area` 没生效、元素落回静态位置时的典型形状）同样被当成贴住。现在要求四边都是有限数且两个方向都有正面积，块向间隙必须落在 `[-容差, 6px + 容差]` 之内（`ANCHOR_BLOCK_GAP`，与样式表的 `margin-top` 及回退路径的 `rect.bottom + 6` 同源）。门槛可通过新的 `AnchorPlacementOptions` 覆盖，喂进 NaN / 负数时按「判不了」处理；判据以 `horizontal-tb` 为前提这一点写进了注释（全仓没有 `writing-mode` 声明）。
- **`cssAnchorSupported()` 覆盖组件真正依赖的四条声明，并对探针抛错兜底（high）。** 组件自己写 `anchor-name`、`position-anchor`、`position-try-fallbacks` 三条，只探 `position-area` 那一档的半实现会被判成「支持」，于是翻不动时浮层被顶出视口边缘而不是走回退。四条一起探（`ANCHOR_CSS_PROBES`），`CSS.supports()` 抛错一律当作不支持——能力探测失败不该让打开浮层的流程炸在这里。
- **`test/card-ui-helpers.ts` 的 `textOf` 对缺席节点抛错。** 旧写法回空串，选择器写错或组件少渲染一个 span 都会让「文本恰好是空的」那一侧静默通过，而用例本来要证的通常是「这个值确实被清空了」。
- **`StatusDot` 的 `label` 为空串或纯空白时按装饰处理（high）。** 旧判据只认 `undefined`，于是 `aria-label=""` 配 `role="img"`——读屏读到一个无名图形，比 `aria-hidden` 更糟。九仓里唯一传 label 的位置是 session-rescue 重试表的状态列（`t("retryStateCanonical")`），语言包缺键时正好落进这一档。判据改在组件内（`label.trim() !== ""`），调用点不必各自防御。
- **`Callout` 的正文自成一格，不再与图标争抢 flex 布局（high）。** `.dsu-callout` 是 `display: flex`，旧写法把 `children` 直接挂在图标旁边，于是一段中文混排 `<strong>` 会变成三个 flex 项各自换行、一个超长路径会被行内拆成三块——360px 宽实测高度 63px（单块应为 42px），句子被拦腰截断。正文现在包在 `.dsu-calloutBody` 里，该规则补 `min-width: 0` 与 `overflow-wrap: anywhere`（与 `.dsu-tip` / `.dsu-tblTip` 同档，Callout 里最常见的长串是文件路径与命令）。九仓没有针对 Callout 直接子节点的选择器，也没有测试断言子节点结构，故这是一条纯内部结构变更。
- **`Callout` 的 `tone` 落在闭集外时回落到 `info`，不再顺着原型链取到脏值（high）。** 三张 `Record` 用字符串下标取值，运行期漏进 `"constructor"` 会取到函数（React 把函数当子节点渲染）、`"__proto__"` 会取到对象（`className` 直接成非法值），实测抛 `Objects are not valid as a React child`；`"error"` / `"WARN"` 这类拼写偏差则让主类名与图标一起消失，只剩一个裸 `div`。归一改用 `switch`（一次完成判定与取默认值，不需要类型断言）。九仓现有 24 处调用都传字面量或已归一的二选一，此路径当前不可达，但组件是公开 API，数据里的语气迟早会被人直接透传。
- **`Callout` 没有正文时整条不画。** 底色块加一个图标而没有任何文字，只是一段读屏与视觉都拿不到信息的装饰。判据逐值列（`undefined` / `null` / `false` / 空串），**不用** `!children`——`0` 是合法正文（计数与百分比都会走到），在真值判断下会与 `false` 同号。
- **`EmptyState` 的正文容器从 `span` 改成 `div`，空白标题与空正文不再留空节点（high）。** 三条同源：① `span` 里套段落、列表这类块级元素是非法嵌套（浏览器解析器会把它们挪到 `span` 之外），而组件本来就把「一句指路」和更长的说明都算正文——容器改成 `div`，样式补 `max-width: 100%` 与首末子元素的外边距归零，段落进来不会把空态高度顶开；② 判据是 `!== undefined` 时 `title=""` 会留下一个高度 0、`margin-bottom: 4px` 的节点，`children` 为 `null` / `false` / 空数组时同理，现在标题按 `trim()` 判、正文逐值递归判（`0` 仍是合法正文），两者都说不出话时整条不画——只剩一颗 `aria-hidden` 的图标，对读屏用户等于一片空白；③ 组件 JSDoc 写明根是 `div`、不要直接放进 `tbody` / `tr`（表格的空态由 `DataTable` 在外层整张换掉，`lib/card-ui/table.ts` 的 `empty` 分支），以及动态播报留给调用方的 `role="status"`。九仓 8 处调用全部传字符串正文与 `plain: true`，没有一处传块级元素，故这是一条纯内部结构变更。`test/card-ui-v2.test.ts` 的空态面补一组用例：块级元素能合法嵌进来、空白标题不留标题位、无可读文本整条不画（含 `[]` 与 `[false]`）、`0` 仍是正文、数组按元素递归判。
- **`package.json` 的 `sideEffects` 从包级 `false` 收窄成只标 `./dist/client.js`。** `dist/client.js` 不是 ES 模块：它的顶层直接执行 `window.__ModuleLoader__.load({ id, meta, factory })`，被 tree shaking 整份丢掉时宿主模块表里就没有这条客户端行，九个消费者的 `require("@jayyuen66/dsh-plugin-shared/client")` 全部失去供应、设置卡整块不激活。宿主每次装载只读这一份 UMD（`dsh-client-modules/lib/index.js` 的 `clientExportOf` 取 `exports["./client"].default`），所以「这条文件有副作用」是发布形态的一部分，`test/publish-manifest.test.ts` 新增一条断言钉住它。
- **`Field` 系列生成的 DOM id 在同一挂载内不再随重渲染改变（high）。** `InfoTip` 与六个字段组件都在渲染函数顶部调 `nextDomId`，每帧换一个新 id——同一次渲染内 `htmlFor` / `aria-controls` / `${controlId}-hint` / `${controlId}-err` 全部取自同一个值，所以单帧自洽，但跨渲染的 IDREF 当场失效：外部若持有「上一次的」说明按钮 id、或用 `getElementById` 记住某个字段的控件，重渲染后指向空气；`SelectField` 更糟，锚点名 `anchorId` 每轮都换，`position-anchor` 指的永远是刚被摘掉的那个名字。新增 `useDomId`（`lib/card-ui/ids.ts`，`useRef` 惰性持有 + `nextDomId` 分配），九个调用点全部换过。**没有**改成 `useState(() => …)` 惰性初始化：消费仓的轻量 hook 层把 `useState` 桩成「初始值即值」，函数初始值根本不会被调用，会拿到函数本身。
- **`InfoTip` 展开时把浮层挂成 `aria-describedby` 的描述源。** 旧写法只有 `aria-expanded` 与 `aria-controls`——`aria-controls` 说的是「谁受我控制」，读屏不会因此朗读正文，于是帮助按钮对屏幕阅读器用户等于一个只会说「展开/收起」的空按钮，而 `detail` / `errorText` 全在浮层里。现在开着时补 `aria-describedby={id}`，关闭时摘掉（关闭态的浮层是 `hidden`，描述源指过去只会读到空）。
- **`InfoTip` 的重定位依赖补上错误正文。** `useLayoutEffect` 的依赖里没有 `errorText` / `error`：校验错误出现或改文案时浮层高度与配色都会变，而位置不会重算——浮层会从下面溢出屏幕，或在 `above` 位被顶出视口顶部。判据取自归一的 `tipError`，与 `tipBody` 同源。
- **`Field` / `FieldLabel` / `InfoTip` / `Section` 的空白文案按「没说」处理。** `detail` / `hint` / `invalidText` 的判据原本是 `!== undefined`：一个空串会让标签行凭空长出一枚 ⓘ（点开是空浮层）、让 `.dsu-srOnly` 留下一个读屏读不出字的节点、让错误徽标画出空框；空白与空串混排时 `joinText` 还会留下前导空格。判据收敛到新的私有模块 `lib/card-ui/text.ts`（`hasText` / `joinText`），与先前的 `StatusDot` 标签、`EmptyState` 标题同一处定义——这三份实现此前各写各的，迟早漂移。
- **`InfoTip` 判定「点在我自己身上」改用 `instanceof Node`。** 旧写法把 `event.target` 断言成 `Node | null` 再用 `contains`，断言绕过类型检查（同文件 `onScroll` 一直用的是 `instanceof` 判据）；换成运行期判据后那条 `oxlint-disable` 也一并删掉。
- **`buildClientArtifacts` 补产物依赖图的环判据（长度 ≥ 2 的环）。** `chunkDepsOf` 只挡得住自指；`A → B` 与 `B → A` 各自都是合法声明，能从校验里全身而过。而宿主是在运行某个 chunk 的 factory **之前**才注册它声明的 deps，所以注册 B 时 A 还没进模块表，B 里那条同步 `require("./client.a.js")` 必在加载期 miss——构建、类型检查与打包三步全绿，运行时整张卡片不渲染。新增的 `assertNoDependencyCycles` 用一个显式路径栈做 DFS，命中栈上节点就把整条环路打进报错（`client.charts.js → client.detail.js → client.charts.js`）；**每份产物都当一次起点**，只在入口可达的半边走会漏掉「入口不直接引用、两个 chunk 互相声明」的环。
- **chunk 产物名撞 `client.node.*` 保留名改为大小写不敏感。** `CLIENT_CHUNK_FILE` 带 `i` 标志，`CLIENT.NODE.CHARTS.JS` 在构建期是合法名；宿主侧那条 `client.node.` 判据不带 `i`，于是 macOS / Windows 落盘后这个文件既不被当成 chunk（正则不匹配），也没被当成 Node 入口（前缀不匹配），加载期直接 miss。判据现在先 `toLowerCase()` 再比前缀，同时删掉一条被前缀覆盖的死等值分支。
- **客户端样式表的键改成计算键（`[expr]: value`）。** 旧写法把样式路径当静态键拼进对象字面量，路径若恰好是 `__proto__`（消费方的 CSS 文件名由调用方给）就把对象原型设成那份样式描述：`Object.entries` 读不到它（样式静默消失），还留下一处原型链污染面。计算键走普通自有属性语义，与宿主 `DocumentStyles` 的读法一致。
- **样式只挂在入口产物的 `meta` 上，chunk 产物不再各存一份。** 宿主 `DocumentStyles.collectStyles()` 按 `ownerId` 分组收集，同一个包的所有 record 共享 ownerId，入口那一份就够；旧写法把整批 CSS 内联进 N+1 份产物（`dsh-rtk` 实测每份 53997 字符），包体积随 chunk 数线性放大。
- **`build-clean.mjs` 的 `cleanDist` 先验入参再动手。** 它内部是一条 `rm -rf`，旧写法接受任何字符串：传相对路径就按**进程 cwd** 解析（在错误目录里跑一次清空脚本就是灾难），传空串会直接抛一条看不懂的 `ERR_INVALID_ARG_VALUE`。现在只接受绝对路径，空串 / 非字符串一律先抛一句点名问题的 `TypeError`，不触发任何文件系统动作；`rm` 另补 `maxRetries` / `retryDelay`（Windows 上句柄未释放时的 EPERM/EBUSY）。
- **`build-types-check.mjs` 不再静默放过空声明目录，也不再自带一份 `readdir`。** 旧写法在 `dist/types` 一份 `.d.ts` 都没有时打印「校验通过」——`tsc` 那两步没产出声明或输出目录被改名，门禁照绿。现在空清单判红并点名；遍历改用 `lib/build-types.ts` 的 `listDeclarations`（同一份递归逻辑此前在脚本里重复了一份，两边的忽略规则迟早漂移）。
- **`config/vitest.base.ts` 补三处。** ① 覆盖率排除表补 `**/*.d.cts`（CommonJS 形态声明文件同样只有类型，进分母会让 100% 门槛随依赖的类型面浮动）；② 统计范围的 include 普查改带 `withFileTypes`，只命中目录不再算「有测量对象」——`glob()` 不带它时首项就是目录自己，一个只匹配目录的 include 会被判成有分母而 v8 侧一份文件都没有；③ `inheritUndefined` 一并处理 `null`：`exclude: null` 会让排除表长度变 0 而阈值全留（最危险的一档）、`coverage: null` / `thresholds: null` 被静默吞掉、`test: null` 直接抛 `TypeError: Cannot convert undefined or null to object`。
- **`config/oxlint.base.ts` 的 `excludeFiles` 覆盖整棵测试树。** 旧写法只挡 `*.test.ts` 与 `*.spec.ts`，`test/` 下的辅助与夹具文件仍按生产规则判（`prefer-static-regex` 这类只对生产代码有意义）。三处文档同步纠正：`resolveBundledJsPlugins` 与 `resolveJsPlugins` 的生产/保留关系、zod 推荐集的真实条数（25 条里去掉一条剩 24）、`typescript/no-empty-object-type` 来自 `categories.restriction` 而不是 `BASE_RULES` 里的显式条目。
- **`probe-install` 的用例不再允许回退到宿主的真 `npm`。** 夹具的 `PATH` 旧写法只在「npm 缺席」那支裁掉宿主 PATH，正常支等于允许 libuv 在假 npm 启动失败时（chmod 被 umask 抹掉、解释器缺失、文件写坏）继续搜到机器上真实的 npm，于是 `npm install --package-lock-only` 真的联网跑起来；`spawnSync` 也没有 `timeout`，同步阻塞不受 vitest 用例超时约束。现在 `PATH` 只给假 bin，并补 120 秒超时与 `SIGKILL`。
- **`.gitignore` / `.gitattributes` 补齐凭据与二进制面。** 忽略表补 `.tmp/`、`.env*`（保留 `!.env.example`）、`.npmrc.*`、`.netrc`、`*.pem` / `*.key` / `*.p12` / `*.pfx`、`id_rsa*` / `id_ed25519*` 等；属性表补图片、字体、压缩包的 `binary`，以及 `.bat` / `.cmd` 的大小写不敏感 `eol=crlf`（Git 的路径匹配区分大小写，只写小写会让 `FOO.BAT` 落进自动检测）。
- **`.github/workflows` 三处门禁形状修正。** `codeql.yml` 的 `analyze` 加 `id`，其后追加一条 `if: always()` 的步骤按 `steps.analyze.outcome` 打 `::warning::`——原先 fork PR 上 403 失败后 job 仍是 success 而 SARIF 一个字节都没上传，正是上方注释自己点名要避免的「未扫描即绿」；同一步上方那句「后续步骤会执行依赖里的脚本」也改掉了，本工作流只有 `init` 与 `analyze`。`scorecard.yml` 的默认分支判据从短名 `github.ref_name` 改成完整 ref（同名 tag 会通过），权限从 `read-all` 收到 `contents: read`，并补 `concurrency`。`ci.yml` 的矩阵统一只跑 Node 24.22.3（Node 26 不在本仓验证面内），macOS 从 `macos-latest` 固定到 `macos-15`——`macos-latest` 已迁到 macOS 26 arm64，新镜像池排队严重，GitHub 也建议用具体版本避免 `latest` 迁移；并把三处工具链字面版本改成从 `pnpm-workspace.yaml` 的 catalog 读——原先 workflow 与 catalog 是两套真源；`install-matrix` 的消费方类型检查步骤补回 `probe-install` 调用的行尾反斜杠——原先换行即结束，探针收到零说明符并以 2 退出；并把类型诊断判据收窄到本包与两份探针文件——`skipLibCheck=false` 会连依赖包 `.d.ts` 一起看，dsh-llm 0.2.3-alpha.3 的 `.d.ts` 引了只写在它 `devDependencies` 里的 `@deepseek-ai/dsh-package-manifest`，第三方 TS2307 不再误判成本包缺陷；「门禁真跑出测试」的判据从人类可读的 `Test Files` 行改成读 `coverage/coverage-summary.json` 的结构化数字；两枚 tarball 的清单做逐行比对；子路径 import 的核对从只取 `default` 改成遍历全部条件目标。
- **`useCardDraft` 的 `touched` 与 `setField` 类型改成与运行期一致（high）。** 声明的 `touched: Draft` 承诺「快照里每个字段都有一份可读的草稿值」，而运行期它一开始是 `{}`、`clearField` 之后是显式 `undefined`——`d.touched.port.toFixed()` 与 `d.setField("port", "abc")` 都能过类型检查，首渲染就抛 `TypeError`。`touched` 改 `Partial<Draft>`、`setTouched` 跟着改 `Partial<Draft>`、`setField` 用 `<K extends keyof Draft & string>(field: K, value: Draft[K] | undefined)` 把键与值绑在同一个 `K` 上；`test/type-guards.test.ts` 用两条 `@ts-expect-error` 把这两个越界形状钉住。同一批把 `clearField` 与 `dirtyKeys` 的文档改写成实情：`clearField` 写的是显式 `undefined`（unset 语义，`diffTouched` 视它与缺失等同），**不是**恢复快照；`dirtyKeys` 既不补进越界字段也不把它们剔出去，同一字段可能同时出现在 `dirtyKeys` 与 `invalid.fields` 里（`pendingCount` 靠 `Set` 去重），它不是「可安全提交的键」。`test/card-draft.test.ts` 补三条行为用例：外部快照更新后碰过的字段仍读草稿、清空快照里没有的字段不产生差异、同一字段的差异与越界只计一次。
- **`SelectField` 的三处交互缺陷与两处布局缺陷（high）。** 一起收：
① **菜单收起时仍吞掉 Escape。** 旧写法在 keydown 里无条件 `preventDefault()` + `stopPropagation()` 再 `close()`，`open` 为 false 时也照做——设置卡嵌在对话框里时，用户按第一下收起下拉、按第二下本应关掉弹窗，事件却仍被下拉吞掉。现在只在展开时消费，收起时直接放行。
② **展开期间候选重排会让回车提交错项。** 活动项存的是**原表下标**，而 `[甲,乙,丙]` 重排成 `[甲,丙,乙]` 后下标 1 仍然合法且可用，只是它指向了「丙」。活动项改存 `value`，每次渲染按值反查下标（`activeEntry` / `activeValid`），DOM 的 `id` 与 `aria-selected` 语义不变；`pick` 也只收值，不再按下标回读 `options`。
③ **`aria-invalid` 与错误文案是两套判据。** 旧写法判 `invalidText !== undefined`，而 `Field` 那边按 `hasText` 决定画不画 `${controlId}-err`：传空串或纯空白的调用方会得到「边框标红、读屏读不出错误」。`describedIdsOf` 现在一次算出 `{describedBy, errorId, invalid}`，`invalid` 与 `errorId` 同源；不能改用 `errorId !== undefined`——bare 变体从不渲染错误节点，但那不代表字段一定有效。
④ **菜单高度只钳坐标、不钳可用空间。** 旧实现把 `top` 钳进视口就停手，菜单比剩余空间高时底部永远够不到，而 `overflow:auto` 又因为 `max-height:280px` 定死而不会缩。`place()` 现在先清掉上一轮的 `max-height`，按 `innerHeight`、触发器上下缘与 `MENU_BLOCK_GAP` / `VIEWPORT_MARGIN` 算出可用高度，装不下就把 `max-height` 写成那个值（内部滚动接管）。
⑤ **收起态仍摊开整棵候选树。** `.dsu-menu` 带 `hidden`，但选项节点一直在 DOM 里——九仓一屏常有 5~8 个下拉，每个都把整份候选项解析进文档，且它们对 `querySelector('.dsu-option')` 这类调用方可见。现在 `hidden` 的外壳恒在（`aria-controls` 是恒挂 IDREF，不能悬空），children 只在展开时铺。`test/card-ui.test.ts` 补四条用例（重排后回车仍是用户看见的那一项、空白文案不算无效态、视口装不下时写 `max-height`、收起态零候选但外壳与 `aria-controls` 仍在），另三条既有用例改成「先展开再取候选节点」。
- **`lib/card-ui` 剩余组件的四处实测缺陷（high）。** 真 Chrome 探针逐条复现：
① **日志面板的复制按钮每点一次换一个实例，键盘焦点掉回 `body`。** actions 的 key 原写成 `` `${index}-${action.label}` ``，而内置复制动作点一下就把标签换成「已复制」——等于每次点击都卸载旧 `button`、建新的，`document.activeElement` 落回 `BODY`，按 Tab 的用户要从头再走一遍；key 只取位置（`log-action-<index>`），标签变化不再影响实例身份。
② **`.dsu-toggleMeta` 用了但从未定义。** 类名交叉核对（CSS 定义 145 个、TS 使用 150 个）里唯一真实缺失的一条：标签列没有 `flex:1;min-width:0`，260px 卡片上 35 字符的英文键名把 `ToggleCell` 的内容宽撑到 374 > 260，开关整个被推出卡片右缘（实测 `switchRight=406 > cellRight=292`）；补上规则后回到卡片内。
③ **触屏上帮助按钮仍是 20px。** `@media (pointer:coarse)` 里的 `.dsu-helpBtn{width:32px}` 特异性 (0,1,0) 压不过同文件 `.dsu-toggleCell .dsu-helpBtn{width:20px}` 的 (0,2,0)——媒体查询不加特异性。coarse 那条改成双选择器后实测 20px → 32px。
④ **长标签把帮助按钮压到 12px。** `.dsu-help` 是可收缩的 inline-flex，标签抢走宽度时按钮被压到 20px 槽位里只分到 12px、视觉上压在标签末尾（`row.scrollWidth 196 > 188`）。`.dsu-labelRow>.dsu-label{min-width:0;overflow-wrap:anywhere}` + `.dsu-labelRow>.dsu-help{flex:none}` 之后标签折两行、按钮与开关都留在原位（实测 label 315 > 280 溢出 → 280 = 280）。
⑤ **分段页签与下拉选项的空标签没有可访问名。** axe 对空按钮判 `button-name` critical（读屏只念「按钮」），现在空 label 时补 `aria-label={value}`、有文案时整条属性不写（输出与旧版逐字节一致）。九仓的标签来自宿主 locale 且缺键回 key 本身，当前触发不到，属防线。
⑥ **`LogPanel` 的 `label=""` 仍画 24px 空头、`Callout` 的纯空白正文仍画空壳。** 两处判据统一到 `hasContent`（`label=""` / 纯空白 / `true` 都不建头，`Callout` 的 `"   "` 与 `true` 不再留只有图标的壳），与 `Section` / `EmptyState` 同一份判据。
顺带记一条测试面教训：`assert.equal` 比较两个 DOM 节点时，失败路径会让 Node 的 `util.inspect` 序列化整棵 happy-dom 节点图——实测单次 **1.38 亿字符 / 1099 ms / 632 MB**，vitest worker 被 SIGKILL（`Worker exited unexpectedly with signal SIGKILL`，耗时稳定在 60–81 s）。三条比节点的断言已改成只比布尔。

- **`lib/card-ui/layout.ts` 的空值约定与 `StatusBar` 分隔符结构（high）。** 四条实测缺陷一起收：
① `StatusBar` 的分隔号原是独立 flex 子项，`flex-wrap` 折行时它会落到行首（真 Chrome 按 40→420px 扫 6 组条目，旧结构 20 次「行首/孤儿」命中；120px 下 `BBBBBBB` 换行后其前一枚 <code>· </code> 的 `left` 就是 1）；改成把 <code>\u2060· </code>（WORD JOINER + 中点 + 空格）作为前一条目 `span.dsu-statusItem` 的**尾随子节点**、`margin-inline-start: 8px` 补回原本由 `gap` 给的间距，同一组扫描 0 次命中。`\u2060` 不可省：只做嵌套时超长条目仍会让 <code>· </code> 落单，实测 4 次。
② `count=""` / 纯空白仍画一枚 **20×4 px 的可见空胶囊**（`count="0"` 是 27×22），改用 `hasText(props.count)` 判，`"0"` 照常画。
③ 传 `actions={false}` / `null` / `""` 时仍建一个 0×0 的 `div.dsu-sectionActions`，`.dsu-sectionHead` 的 `gap: 8px` 因此从标题宽度里吃掉 8px（200px 容器、22 字标题：不传时 `h2` 宽 200，传空位时 192）；改用新导出的 `hasContent` 判 `toggle` 与 `actions`，两者都空就不建这个容器。
④ `items={["A", "", "B"]}` 会渲染出 `A· · B` 两个相邻间隔号；现在先 `filter((item) => hasText(item))` 再拼装，空白项连同它前面的间隔号一起消失，过滤后为空则整条不画。
顺带把 `EmptyState` 的判空并到同一个判据：`hasContent` 由模块私有转成导出（`children === true` 返回 false——React 会把它渲染成空注释；字符串走 `trim() !== ""`），纯空白串与 `true` 不再画出空壳。`h2` 的固定层级维持不变——实测宿主插件详情页那层容器（`section.detailSection[data-plugin-config]`）没有 `h1`，官方 `dsh-timeline` 的设置面同样用 `h2` 作小节标题，JSDoc 里写明了这条前提。

### Changed

- **`lib/card-ui/styles.ts` 删掉重复的 `@container (max-width: 620px)` 块。** 同一份规则在表里出现两次（完全同形），保留靠后的那一份；`container-type: inline-size` 仍挂在 `.dsu-form` 上。
- **`lib/build-artifacts.ts` 的 `isCompressingMinify` 注释更正。** `{ compress: false }` 并**不**保留标识符——rolldown 的 `mangle` 缺省是 `true`，实测产物仍是 `function(e){return e+1}`，只有 `{ mangle: false }` 或 `{ compress: true, mangle: false }` 才保留原名（`DEFAULT_MINIFY` 属于后者）。返回值本身正确，错的是那句「保留标识符」。
- **`test/setup-logs.ts` 的 `afterEach` 兜底假时钟与 `stubGlobal`。** 两者都是跨用例的进程级状态，某个用例中途断言失败会把它们漏给后面所有用例（症状是「定时器永不触发」或「CSS 能力探测恒 false」，报错点离真凶很远）。放 setupFile 里对没用到它们的用例是零成本。
- **`test/dist-size.test.ts` 的预算档位与覆盖面。** 四腿按本轮实测各抬一档、逐条记在常量上方的注释里：运行期切面 82500 → 87400 B（`record` 的跨 realm 原型根、`errors` 的帧数上限、`session-projection` 的防护读、`instance-lock` 的失败分流、`jsonl` 的前导空白行、`lesson-bus` 的 thenable 防护等十余处，实测 87044 B）；客户端行 65800 → 69100 B（`select` 走 `hasText`、`save-bar` 的越界文案、`style-tag` 的整数版本号、`table` 的浮层定位、`tool-row` 的闭集回落、`field` 的稳定 DOM id，实测 68956 B）；构建编排切面 40000 → 44200 B（`build-tool-imports` 的显式栈与三条拒绝路径、`build-types` 的 `.d.mts`/`.d.cts` 与子进程上限、`build-host` 的 header 校验、`decorator-lowering` 的版本下限，实测 43966 B）；`client-entry.js` 的独立预算 2000 → 2100 B——它被 `HOST_RUNTIME_EXCLUDE` 排除在运行期总量外、又不在客户端行那条断言里，是四条预算都不覆盖的发布产物，而它正是 `exports["./client"].node/.import` 的目标（实测 2058 B）。
- **`config/tsconfig.base.json` 保留 `types: ["node"]`，并显式写 `esModuleInterop` 与 `rewriteRelativeImportExtensions`。** 本轮一度删掉 `types`，理由是「显式 `types` 会关掉 `@types` 的自动包含」；实测推翻了这个前提——TypeScript 7.0.2 与 6.0.3 在本机裸 `tsconfig.json` 下都不会自动加载 `node_modules/@types/node`（`--listFilesOnly` 里零个文件，连手工造的 `@types/foo` 也不进程序），删掉之后 `dsh-lesson-loop` 的 `tsconfig.host.json` 与 `dsh-session-rescue` 的 `host.ts` 立刻成片报 `TS2584` / `TS2591`，而 `dsh-rtk`、`dsh-scrapling` 等仓的根 `tsconfig.json` 恰好因为程序里有别的入口把类型带了进来才没红——那种「有的仓红、有的仓绿」正是最难归因的一档。所以 `types: ["node"]` 留下，并在该行注释里写清这条实测结论；`tsconfig.client.base.json` 把 `types` 置空，纯浏览器面不受影响。`esModuleInterop`：NodeNext 下 true 是隐含默认值，而客户端基线把 `module` 覆盖成 ESNext 后会退回 false，消费仓里成批的 `import path from "node:path"` 当场变 `TS1259`。`rewriteRelativeImportExtensions` 与已有的 `allowImportingTsExtensions` 成对：只允许写 `.ts` 后缀而不改写产物说明符时，emit 出的 `.d.ts` 会把 `.ts` 带出包外。
- **`tsconfig.build.config.json` 的 include 改成目录通配。** 原先逐份枚举 `config/oxlint.base.ts` 与 `config/vitest.base.ts`，而 `package.json` 按 `./dist/types/config/<name>.d.ts` 逐条导出类型：新加一份基座模块时构建成功、消费端缺类型，这一类缺件最难发现。
- **`vitest.config.ts` 的 `coverageInclude` 与公共基线的用例口径对齐。** 只写 `lib/**/*.ts` 时，日后新增的 `.tsx` / `.mts` / `.cts` 源码既不计入分母、也不会触发 `assertCoverageIncludeMatches` 的普查（那条只要求每个模式命中至少一份文件，`lib/**/*.ts` 永远满足），四项 100% 于是在少统计一部分源码时照样全绿。改 `lib/**/*.{ts,tsx,mts,cts}`。
- **`oxfmt.config.ts` 加 `satisfies OxfmtConfig`。** `format` 与 `fmt:check` 只从这份默认导出取值，键名写错的唯一暴露点就是那条规则悄悄不生效（oxfmt 对未知键不报错）；本文件在 `tsconfig.json` 的 include 里，拼错会被 tsc 当场红。
- **包名收敛到 `lib/package-name.ts` 一处。** `PACKAGE_NAME` 此前在 `lib/plugin.ts`、`lib/client-entry.ts` 与 `package.json` 三处各写一遍，任一处漏改都让那个入口的插件行匹配不到包——「装上了但整条行不激活」，且构建、类型、用例全绿。两个运行期入口改为从新模块 re-export（`package.json` 是清单、不能 import TS，那一条仍由 `test/publish-manifest.test.ts` 的清单一致性兜着，断言同时放宽成认得 `export { PACKAGE_NAME as name }` 这一形态）。

### Tests

- **全仓禁用指令清到 6 条（住在 5 个文件里），另有 9 组改成了不需要指令的写法。** 本仓的 `reportUnusedDisableDirectives` 是 `error` 而 `respectEslintDisableDirectives` 是 `false`——实测 `// eslint-disable-next-line <rule>` 在这种配置下**完全不生效**（既压不住告警，也不报 unused），所以历史上写成 `eslint-` 前缀的那一批其实是死注释；`lib/card-ui/inputs.ts` 里上一轮留下的 5 条正属此类，已全删。剩下 6 条换成写得出来的形态：`lib/text.ts` 用 `^[\uDC00-\uDFFF]` 正则替掉 `charCodeAt`（正则里的 `\u` 是转义不是数字字面量，不与 `oxlint` 的 `prefer-code-point` 或 `oxfmt` 的十六进制大小写相撞）；`lib/remote-marker.ts` 把小写别名赋给 `Remote` 再调用；`lib/card-ui/select.ts` 的外部点击判据改用 `event.composedPath()` 按身份比对（替掉 `as Node` 断言，也顺势消掉一条永远走不到的 `instanceof Node` 空值分支）；`test/card-ui-helpers.ts` 的 `settle()` 与 `test/build-facets.test.ts` 的 `waitMs()` 改走 `node:timers/promises`；`test/remote-marker.test.ts` 给 `RealService` 加一个私有的 `label` 字段；`test/build-artifacts.test.ts` 用 `["$", "{"].join("")` 拼字面量。`test/typert-client.test.ts` 的两条回调指令由「把 `describeError` 上提到模块级」消除（留在用例内会撞 `unicorn/consistent-function-scoping`），`lib/decorator-lowering.ts` 的两条空值检查指令由就地重述一次可空类型消除。保留的 6 条各有不可替代的理由，逐条写在指令的 `-- 说明` 里：`scanTemplate` 与 `scanCode` 的互递归、`glob` 只有异步迭代器且要短路、目录顺序下沉的并发取舍、被测对象本身就是同步编排的 CLI（`test/probe-install.test.ts` 两处、`probe-install.mjs` 一处），以及测试里刻意抛出非 Error 值的形状（后者由新增的 `test/raw-throw.ts` 收敛到一处，五份用例不再各挂一条）。
- **`test/card-ui.test.ts` 的全局态夹具。** `withViewport` 保存并还原完整的属性描述符（旧写法只还原值，可写性 / 可枚举性一起丢），`withoutHappyDom` 在原本没有该属性时用 `Reflect.deleteProperty` 而非赋值 undefined（`lib/card-ui/anchor.ts` 判 `"happyDOM" in globalThis`，`in` 认自有属性，留下一个值为 undefined 的自有属性会让之后所有 `cssAnchorSupported()` 恒 false）。两个夹具各有自检用例，退化时红在夹具上而不是别的用例上。
- **`test/oxlint-prefixes.test.ts` 把 `oxlint.config.ts` 的 `titlePrefixes` 变成双向门禁。** 名单每多一条就多一片免检范围，而陈旧的条目此前只能靠人工巡检：新用例拿配置表与 `test/` 里真实用例标题镜像比对，「多写一条」与「漏写一条」都判红。本轮因此删掉 6 条已无对应标题的条目（`Buffer` / `CSRF` / `Home` / `SaveBar` / `ToggleField` / `Win32`）。
- **`test/index.test.ts` 补 barrel → 切面的反向一致性断言。** 旧断言只查「切面导出的名字都在根 barrel 里」，多写或写错的**名字**没人管——barrel 可以导出任何东西而全套断言照绿，消费方拿到的是 `undefined` 而不是装载失败。
- **`test/setup-logs.test.ts`** 钉住 setupFile 的两条还原：上一条用例留下的假时钟与 `stubGlobal` 必须在下一条用例开始前消失。
- **`test/build-client.test.ts`** 的模块桩改成「`get` 与 `apply` 都回自身」的 Proxy 函数，并新增 factory 路径断言；`test/build-facets.test.ts`、`test/build-tool-imports.test.ts`、`test/typert-client.test.ts`、`test/with-timeout.test.ts`、`test/skill.test.ts`、`test/tool-events.test.ts`、`test/vitest-base.test.ts`、`test/card-ui-v2.test.ts` 各补本轮修复对应的负例。全量覆盖率仍四项 100%。
- **`test/ast-walk.test.ts` 补四条防护读的负例。** 活着的 Proxy 在 `ownKeys` / `get` / 数组 `length` / 数组取项四处分别抛错——四条 catch 分支此前一条都没被走到（覆盖率读数 `91.11%`）。撤销后的 Proxy 由 `isRecord` 早退，覆盖不到这四档。
- **`test/build-facets.test.ts` 补六条构建期判据。** 产物依赖图二元环（含整条环路的报错文本）、chunk 名大小写变体撞保留名、`__proto__` 样式键落成自有属性、样式只挂入口 `meta`；环判据一律从全量产物起点走，只在入口可达的半边走会漏掉「入口不直接引用、两 chunk 互指」的形状。
- **`test/build-clean.test.ts` 补 `cleanDist` 的入参负例。** 相对路径、`./` 前缀、空串与非字符串都必须在触碰文件系统之前抛 `TypeError`；同时把「非 ENOENT 错误必须传播」那条的注入路径换成带 NUL 的绝对路径（原写法用裸 `"\0"`，会先撞新的入参守卫）。
- **`test/log-templates.test.ts` 的扫描范围改成整棵 `lib/` 子树。** 旧 `readdir` 非递归，只统计 `lib/` 顶层——`lib/card-ui/*.ts` 里的 `console.*` 完全逃过「每条日志都必须被认领」这条判据。
- **`test/errors.test.ts` 的超深 `cause` 链用例松成契约本身。** 旧断言要求一定出现 `UNRENDERABLE` 占位文本，而是否爆栈取决于 Node/V8 的栈上限、`--stack-size`、覆盖率插桩的帧开销，以及实现是否仍是递归——实现改成迭代（行为更好）之后旧的断言恒假。现在只固定「绝不外抛且返回字符串」。
- **`test/integration/fixture-build.integration.test.ts` 的「入口实现被内联」判据改判真实的两件事。** 旧断言找 `createElement("div")` 不存在，但 `client.js` 就是入口自己的 bundle，那段代码必然在里面（只是被改写成 `(0,require("react").createElement)(...)`）。改成断言 `require("react")` 仍在、而 React 的实现（`function createElement`）没被内联。
- **`test/probe-install.test.ts` 与 `test/tool-events-message-keys.ts` 的两处夹具/断言收紧。** 前者见 Fixed 里那条；后者的 `IsError extends boolean | undefined` 只能判值域、判不出**可选性**（官方把 `isError?: boolean` 改成必填仍为真），拆成「保留 `undefined`」与「仍是布尔」两条。
- **`test/card-draft.test.ts` 与 `test/type-guards.test.ts` 补 `useCardDraft` 的两面。** 行为面三条（外部快照推下来时碰过的字段仍读草稿、清空一个快照里本就没有的字段不产生差异、同一字段的差异与越界只计一次），编译面两条 `@ts-expect-error`（点号读 `touched.port`、给 `setField` 传错形态的值）。后者刻意写在函数体里而非模块顶层：`declare const` 只存在于类型层，顶层初始化器会被 vitest 真求值成 `ReferenceError`。

## 0.3.2

### Added

- **客户端样式表注册（`buildClientBundle` / `buildClientArtifacts` 的 `stylesheets`）。** 构建器把每份 `{ text: () => string }` 求值后的正文嵌进模块注册项的 `meta.stylesheets`，宿主在渲染前安装；包启用样式隔离时再包进 `@scope`。shared 客户端行用这条路径注册 `CARD_UI_CSS`，消费仓也用它注册私有 CSS，客户端代码不再自行注入 `<style>`。旧 shared 会静默忽略该选项，所以依赖这条路径的消费仓必须使用本版或更晚的 shared。
- **`ProgressBar`（`./client` 的 card-ui 导出）。** 原生 `<progress>` 包装：`value` 是 0–100 时画确定进度，省略或非有限数时画不确定进度；`label` 进无障碍名称。写给 alpha.3 起「用户等待或持续关注的耗时操作要有进度条」的插件开发指引。

### Changed

- 两份 README 的 card-ui 行补 `ProgressBar` 与 `ensureCardUiCss` 的兼容定位；`tool-events` 头的 PTC 类型说明改为「官方包自带 `SessionEventMap` 增补」，不再要求消费仓重复声明。

### Tests

- `test/build-client.test.ts` 与 `test/build-facets.test.ts` 覆盖 `stylesheets` 的嵌入位置、重复正文校验与两个构建入口；`test/card-ui-progress-bar.test.ts` 覆盖确定/不确定两态与无障碍属性。全量覆盖率四项 100%。

## 0.3.1

### Added

- **`toolImportGuard` 拒绝静态可判的 `import("…/tool")`。** 官方 `plugin-transform-imports` 只重写 `ImportDeclaration`，动态导入会被改成 `import("")`，rolldown 随后报 `RESOLVE_ERROR Could not resolve ''`——构建确实失败，但错误不可读；说明符是变量时更不会改写。守卫现在递归遍历 AST，对字符串字面量与无插值模板字面量等于 `/tool` 的 `ImportExpression` 点名失败，其余动态导入（本地模块、变量说明符）保持放行。`test/build-tool-imports.test.ts` 覆盖字面量、模板、转义写法与两种放行；移除守卫的变异测试会转红。
- **`buildHostEntries` 新增 `externalizeDevDependencies`（缺省 false）。** 八仓的形状是宿主包同时写在 `peerDependencies` 与 `devDependencies`，peer 一侧已覆盖外部化需要，把 dev 段也默认计进来只会让「只在本仓编译期出现、运行期该内联」的包意外留成裸 `require`，所以缺省保持旧行为。反向的场合也真实存在：插件 import 了宿主保证在场、却不声明 peer 的包（`dsh-scrapling` 把 cordis / dsh-jobs / dsh-subprocess 只写在 devDependencies），不外部化就会把宿主服务实例复制进产物——模块级 `Symbol` 按实例计算，产物那份与宿主那份互不相认，而构建、类型检查与测试全绿。这类消费方显式传 true。
- **`minify` 支持对象档：`boolean | { compress?, mangle? }`。** `HostBuildOptions` / `ClientBuildOptions` 与生成选项中转的 `minify` 从 `boolean` 放宽到 `MinifyOption`，`lib/build-artifacts` 新增 `MinifyTuning` / `MinifyOption` / `isCompressingMinify()` / `minifyOptionOf()` 四件公开面。两个布尔档的产物形状不变（`true` 仍显式下发 `minify: true`，`false` 仍省略该键），但**缺省不再等于 `false`**（见 Changed 第一条）。对象档原样透传，`{ compress: true, mangle: false }` 表达 rolldown 的「压缩但保留标识符」——宿主 Typert 网关在没有 strict 定义时按 `Function.prototype.toString` 读 Remote 方法的参数名当 wire 名，标识符一旦被 mangle，设置卡写路径会以 `gateway/arguments-invalid` 拒绝，而构建本身照样成功。`comments` 缺省仍按「是否压缩」判定。

### Changed

- **缺省压缩档改为 `{ compress: true, mangle: false }`（compress-only）。** 此前不传 `minify` 等于不压缩；`buildHostEntries` / `buildClientBundle` 的缺省现在也折叠空白与表达式、注释降到 legal-only，但标识符一律不动——没有 strict 定义的宿主侧产物要靠形参名当 Typert wire 名，mangle 只能由调用方显式写 `true` 打开。实测七个未声明 `minify` 的消费仓 `host.js`：合计 1,654,213 → 808,460 B（raw，-51.1%）、`gzip -9` 合计 591,138 → 240,405 B（-59.3%）；逐仓 raw 降幅 43%–60%，最大一仓 389,076 → 220,138 B。七个未声明 `minify` 的仓就是这条变更的实际覆盖面；显式 `minify: true` / `false` 的调用方产物形状不变（`danger-guard` 的 host 已显式写 `true`，不受影响）。宿主侧要 mangle 不必等 strict 定义：`mangle: { reserved: [...] }` 把 Remote 方法的形参名留在原名上即可，`reserved` 只挡「不许改名」、其余标识符照压——`MinifyTuning.mangle` 因此从 `boolean` 放宽到 `boolean | MangleTuning`，新增 `MangleTuning`（`reserved` / `keepNames`）与 `MangleOption` 两枚类型。实测 `dsh-scrapling` 宿主产物：compress-only 250,106 → 206,441 B（raw）、70,593 → 63,028 B（gzip），与完全不保留名单的 206,188 / 63,712 只差 253 字节，等于免费拿到 mangle 的收益。漏补一个形参名的失效是静默的（名字压成单字母、客户端按原名发、宿主按短名收，每次调用 `gateway/arguments-invalid`，而构建与其余门禁全绿），所以消费仓必须有一条按字面钉 wire 名的产物测试——见 `test/build-mangle-reserved.test.ts` 与 `dsh-scrapling` 的 `test/build-signature.test.ts`。`test/build-facets.test.ts` 新增 host 缺省档断言、client 两条既有缺省用例按新形状更新；`test/build-cwd-independence.test.ts` 把「横幅是包根相对路径」的判据留在显式不压缩那一条，另加一条缺省压缩档的 cwd 无关性判据（两次构建逐字节相等）。
- **`UNTYPED_SCRIPT_OVERRIDES` 增加 `typescript/strict-void-return`。** 这条规则判「返回值函数被当 void 传参」，而 `.mjs` 没有 program 时 `promisify(execFile)` 会被推成 `(cb) => void` 那个重载，于是把返回 `ChildProcess` 的 `execFile` 判成违规；同一文件在 tsc（strict + `noUncheckedIndexedAccess`）下 0 错。豁免只作用于 `**/*.mjs`，十仓实测唯一命中是 `dsh-scrapling/test/install-probe.mjs`，其余九仓 0，因此这一条不掩盖任何现存缺陷。`OFF_JUSTIFICATIONS` 补了同名的 kind + `measured: 1` + note（加载时 `assertOffsDocumented` 要求每一层 off 都有依据），`test/config-oxlint.test.ts` 把它钉在「scripts overrides 只留文体规则」那条用例上。

### Tests

- `test/build-artifacts.test.ts` 新增 `minify 档位`：`isCompressingMinify` 五档、`minifyOptionOf` 三态。`test/build-facets.test.ts` 新增 host / client 两处对象档断言，按 generate 实际收到的键取值，验收「不被折成布尔」。三条断言做过变异验证：把 `minifyOptionOf` 的 `=== true` 改成真值判断，三处同时转红；改回即复绿。

## 0.3.0

### Changed

- **`build-host.mjs` 的产物清理改为按相对路径判定归属。** 根层 `*.js`（`client.js` 除外）与 `build/` 整棵子树由 host 编排独占，单独重跑会删掉换哈希的旧 chunk、旧根入口与陌生文件；`config/`、`types/` 与 `client.js` 不再被 basename 比对误伤。此前只看 `dist/` 一层且把两组产物压成 basename，`dist/ast-walk.js` 会因与 `dist/build/ast-walk.js` 同名而留下，`dist/build/*-<hash>.js` 换哈希后也会永久积累。
- **根入口类型与运行期产物对齐。** `tsconfig.build.json` 不再排除 `lib/index.ts` / `lib/plugin.ts`，由 `tsc` 产出 `dist/types/index.d.ts` 与 `dist/types/plugin.d.ts`；`package.json` 的 `types` 与 `exports["."].types` 指向 `dist/types/plugin.d.ts`，与运行期 `dist/plugin.js`（含 `name` / `apply`）同一个 barrel。`build-host.mjs` 不再手写根 `.d.ts`，也不再产出无 `exports` 指向的 `dist/index.js`；`scripts/verify-link.mjs` 把 `lib/index.ts` 的新鲜度映射到实际承载它的 `dist/plugin.js`，并把 `build-clean.mjs` 纳入构建输入。
- **`tool-map.json` 增加读方视角的完整性与可用性校验。** 生成时用 rolldown 的 `chunk.exports` 与文本面双向对账，并逐条验证目标入口真的导出该名字；本地声明导出、default、外部说明符与哈希共享 chunk 未由入口再导出的情况都在构建期明确失败。此前 `export { isRecord as probeAlias } from "./record.ts"` 会写出 `probeAlias → record` 而 `dist/record.js` 不导出该名，消费方装载期才 `SyntaxError`。
- **`bundle.generate()` 失败也会 `bundle.close()`**，非 chunk 资产与入口名重复/缺失在写盘前直接报错，不再静默过滤。

- **运行期入口收敛为两条：工具侧 `./tool`，浏览器客户端侧 `./client`；`./client-node` 删除。** `./tool` 是 20 个工具模块的单一 barrel（`dist/tool.js`），`browser` 条件把同一说明符指向 `dist/tool-browser.js`（只含纯件），双用源在 client 构建里不会顺着 barrel 拖入 `node:fs` / `node:crypto`。旧的 20 条 `./tool/<module>`、`./lib/<module>` 运行期别名与 `./client-node` 已删除，不再保留 0.2.x 兼容；构建/检查辅助仍走 `./lib/build-*`、`./lib/decorator-lowering`、`./lib/canonicalize-region-paths` 与 `./config/*`。`remoteMounterOf` / `parseOrThrow` / `raceTimeout` / `clampInt` 及类型从 `./client` 取；`truncateCodePoints` 拆到零依赖 `code-points` 模块，供 `./tool` 的浏览器条件复用。九个消费仓已迁移到 `/tool` / `/client`，客户端 UI 源码不得反向 import `./tool`。任何消费方文件不得从 shared 取值或类型后再导出，根 `test/shared-import-surfaces.test.mjs` 钉住这两条。
- **构建期内部面 `./internal/tool/*` 与 `dist/tool-map.json`（八仓落地，官方 transform）。** `/tool` 源码入口不变；`build-host.mjs` 每次构建从真实 `dist/tool.js` 的导入/导出关系生成「导出名 → 稳定模块名」映射，消费方构建器据此把 `import { x } from "/tool"` 拆成 `internal/tool/<module>` 的 external 裸说明符。这样 shared 只保留一份模块实例，修 shared 不必重发消费仓，同时避免整条 barrel 进宿主产物。拆分的官方实现是 `@rolldown/plugin-transform-imports@0.1.3`；它不认识的 type-only 收窄、入口形状与再导出守卫收在新增的 `./lib/build-tool-imports`（`toolImportTransform`），消费方只注入官方插件与自己的 `parseAst`。`./internal/tool/*` 是构建期内部面，不是公共 API，消费方源码不得直接 import；根 import surface 守卫已把这条写进禁止面。八仓 `host.js` 合计 1,820,289 → 1,795,553 B（-24,736 B，-1.36%），八插件同进程运行期合计 1,820,289 → 1,806,669 B（-13,620 B，-0.75%）；danger-guard 单仓 `host.js` 144,694 → 141,244 B、`settings.js` 5,003 B，产物无 `/tool` 残留。
- **external 工具面的空导入交给 native `treeshake.moduleSideEffects`。** 被 external 的 shared 工具面在 tree shaking 后可能只剩 `import "…/internal/tool/x"`；消费方构建器现在按 `package.json` 的 `sideEffects: false` 显式登记这条规则，rolldown 会把这类没有绑定的导入整条删掉。danger-guard 的 `settings.js` 因此从 5,066 B 降到 5,003 B（少一次 `placeholder` 的空加载），`host.js` 的 141,244 B 不变。`/client` 不在规则内。
- **tool-events 的证据参数改深快照；PTC 官方包改 optional peer。** `ToolCallRecord.arguments` 现在先用平台 `structuredClone` 与事件做完全隔离（循环、稀疏数组、Date / Map / Set / ArrayBuffer 视图都由平台算法处理），再对 JSON 对象/数组逐层 `Object.freeze`；记录不再别名事件里的任何一层，JSON 证据改不动。非 JSON 对象已克隆但内部槽不声称冻结；函数、Proxy 等不可结构化克隆的值按空参数处理，异常不进入证据链。`@deepseek-ai/dsh-tool-registry-ptc` 从仅 devDependency 改为 **optional peer**：不碰 PTC 载荷的 `./tool` 消费方不会被安装器要求装它，真正引用 PTC 类型或自建 PTC 事件的消费方（dsh-danger-guard、dsh-quality-gate）仍在各自 devDependencies 钉精确版本。
- **宿主线抬到 `dsh 0.2.3-alpha.3`。** `engines.dsh`、全部 `@deepseek-ai/dsh-*` peer 与 `devDependencies` 同步到 `0.2.3-alpha.3`；`@deepseek-ai/cordis` 随宿主要求精确到 `4.2.0-alpha.2`、peer `^4.2.0-alpha.2`。PTC 官方包已改名：`@deepseek-ai/dsh-tool-executor-ptc` → `@deepseek-ai/dsh-tool-registry-ptc`（旧包的 registry 停在 alpha.2，继续引用会在 alpha.3 宿主上解析不到），`lib/tool-events.ts`、peer、devDependency 与 `peerDependenciesMeta` 一并改新名。React optional peer 收成 `^19.3.1`：alpha.3 的客户端运行时是 React 19.3.1，旧并集 `^18.2.0 || ^19.0.0` 会把一个宿主根本不提供的 18.x 运行时声称为可满足。README 补上 alpha.3 类型图前提：`dsh-llm` 声明现在导入 `@deepseek-ai/dsh-package-manifest` 的 `LocalizedText`，`skipLibCheck: false` 的消费方必须能解析它。
- **`react-dom` 抬进 optional peer（`^19.3.1`）。** card-ui 的省略格浮层经 `createPortal` 值导入它，与 `react` 同一条「`./client` 值导入 ⇒ peer」的规则；此前只在 devDependencies、靠 `build-host.mjs` 的 extraNames 补外部化，现在依赖段判定直接覆盖，该补丁已删。安装行为不变：profile 用 `autoInstallPeers: false` 不装 peer，npm 对 optional peer 也不自动装，消费仓的 client 构建经 `REACT_RUNTIME_MODULES` 外置的形状照旧。

### Added

- **`./lib/build-tool-imports` 构建期切面**：`toolImportGuard` 把 `/tool` 的源码导入收窄成纯值具名导入（丢掉 type-only、拒绝 default / namespace / side-effect 与再导出），`toolImportTransform` 把官方 `@rolldown/plugin-transform-imports` 与本仓 `tool-map.json` 接成消费方只需传 `transformImports` / `parseAst` 的两条插件；八仓的 `build-host.mjs` 已统一走它。
- **客户端 chunk 的 `deps` 声明（`./lib/build-client`）。** `ClientChunkSpec` 新增可选 `deps`，`ClientBuildOptions` 新增 `entryDeps`：构建器把每个 chunk 的同步同包依赖写进产物注册的 `deps:` 位，宿主据此在加载该 chunk 前预注册依赖（此前的 async chunk 只带 `required:true`，同步 chunk 之间的 require 会被判成未声明而拒绝）。构建期校验 deps 必须指向 `./client.<name>.js`、已在 `chunks` 中声明、不能自指且不能重复；`entryDeps` 只对 `buildClientArtifacts` 生效，`buildClientBundle` 仍拒绝任何 chunk 依赖。同步 chunk require 现在只放行已声明的 deps，其余包内相对路径照旧判红。
- **`ToolResultRecord.meta`（`./tool` · `tool-events`）。** alpha.3 的 `tool/result` 与 PTC 结算都带可选 `meta`；记录行在事件提供 `data.meta` 时一并保留。`meta` 是任意 JSON 值：先用 `structuredClone` 隔离，再校验有限数 / 普通对象 / 数组（数组逐下标查空洞，按路径栈判环、允许 DAG），最后逐层冻结；畸形值整条缺席而结算行保留，避免补充证据坏掉时丢掉主记录。
- **六个跨仓运行期模块（`./tool` 的 `path-scope`、`value`、`number`、`session-cwd`、`cli-safety` 五枚；`card-form` 随 `./client`）**：`isPathInside` / `isAncestorDirOf` 与严格的 `normalizeAbsolutePath` / `assertAbsoluteRoot`；`asText` / `asDisplayText` / `escapeRegExp`；`numberBoundsOf` / `withDraftField` / `effectiveField`；`WorkingDirectoryFace` / `WorkingDirectoryService` / `isWorkingDirectory` / `isWorkingDirectoryService` / `sessionWorkingDirectory` / `SessionCwdAgent`；`versionAtLeast` / `clampInt`；`shq`。六者都只收跨仓逐字/α-等价的机械件，领域判断留在各插件。
- **客户端草稿骨架 `useCardDraft`（`./client`）**：单份 touched 层状态，`Object.hasOwn` 判自有键，可带逐字段 parser；七张设置卡原本各自手写的 `setField` / `eff` / `boundsOf` 三层改由它和 `./client` 承担。
- **`./tool` 的 record 扩 `arrayOf` / `hasOptionalMethods`，`./tool` 的 errors 扩 `isErrnoCode` / `isEnoent`，`./client` 公开 `formValueEquals`，`./client` 扩 `SafeParse*` / `parseOrThrow` / `remoteMounterOf`**：全部是纯加法；`parseOrThrow` 的错误格式化器由调用方注入，因此本包仍不新增 zod 依赖面。
- **`isWorkingDirectoryService`**：严格版工作目录服务判据（`get` 必须在场且是函数）。它和宽松的 `isWorkingDirectory` 分工明确：后者允许服务只装一半、由调用方用 `service.get?.()` 回落；dir-prep 的公开 `workingDirectoryOf` 契约要求服务已装全，改用严格版后删掉了本地重复守卫。
- **`./lib/decorator-lowering` 扩 `tscFailureHeadOf`**：spawnSync 结果的 signal/status → 异常终止的头部短语，两条短语与 runTsc 原错误文本逐字一致。Windows 的 spawnSync 不回 signal，信号臂只有合成入参能到达——分支收进纯函数后两臂在全平台的覆盖率分母里，不再依赖真实信号。

### Changed (continued)

- **`lib/card-apply.ts` 的占位槽改成 descriptor-only 契约。** 读、写、清理都走 `Object.getOwnPropertyDescriptor` / `Object.defineProperty`：自有访问器、原型链访问器、非占位协议值（number / string / object 等）与不可配置的自有槽都明确抛错，不再用普通下标赋值而静默覆盖全局属性。claim 前没有自有键时，清理用 `Reflect.deleteProperty` 精确删键；有自有键时按原 descriptor 原样恢复（writable / enumerable 一并恢复）。`ctx.effect` 抛错时先释放占位；释放也失败时保留原始注册错误，把回滚错误挂到 `cause`。旧版外部写入的 `true` 仍被识别；旧 guard 不识别新 symbol，混合版本页不享受 token 保护（代码注释已写明）。
- **产物预算按实测抬档**（`test/dist-size.test.ts` 继续逐轮记账）：运行期 70,000 → 82,500 B（中间档 76,000 / 78,000；当前实测 79,758 B，含六个新模块、`useCardDraft`、严格路径实现与两条 `/tool` barrel），客户端行 60,000 → 64,000 B（当前实测 63,569 B，含 `useCardDraft`、card-ui 导出面增长，以及统一从 `./client` 供给的读取骨架 / 超时 / 夹位件）；构建编排切面 36,000 → 37,000 B（chunk `deps` 校验实测 36,479 B）。
- **README / README.zh-CN 同步**：`card-apply` 的「进程级」改为「同一 `globalThis`（同一 realm）内共享」；槽必须是可配置数据属性、访问器与非协议值抛错；iframe / worker 各有自己的 `globalThis`，不共享这份标记。

### Tests

- `test/build-host.test.ts` 增加 `materialize()` 归属清理回归：旧根入口、与 `build/` 同名的旧根文件、嵌套旧 chunk 都删，`client.js` / `config/` / `types/` 保留；`test/tool-map.test.ts` 增加「每个映射目标实际导出该名字」与「映射键集合等于 `dist/tool.js` 导出面」两条解析式断言；`test/host-freshness.ts` 的 extras 扫描改为递归覆盖 `dist/build/` 并按相对路径比对；根 `test/verify-link.test.mjs` 同步 `dist/plugin.js` 映射与 `build-clean.mjs` 构建输入。
- `test/card-apply.test.ts` 13 → 26 条：新增自有/原型链访问器（getter/setter 零调用）、number / string 碰撞、不可配置残留、既有 symbol、非默认 descriptor 精确恢复、写入失败与回滚失败（含已有 `cause`、冻结 Error 与非 Error）、真实 Cordis apply 失败 → 清理 → flag 缺席 → `update` 重试 → dispose 后缺席、已卸载 ctx `INACTIVE_EFFECT`。
- 全量：56 个测试文件 / 940 条用例，覆盖率四项 100%；`lib/card-apply.ts` 单文件四项 100%。新增用例覆盖六个收编模块、`useCardDraft` 的 `Object.hasOwn` / 继承键、`isWorkingDirectoryService` 与 `path-scope` 的严格 `..` / win32 拒绝面；本轮另加 4 条 `meta` 记录与 5 条 chunk `deps` 用例（含未声明、自指、重复、非法说明符与入口 `entryDeps`）。
- Windows 格真跑暴露三条 POSIX 绑定并修复：产物解析错误消息的入口分隔符改平台无关判据（缺省入口经 `path.join` 构造，Windows 消息里是反斜杠）；`resolveModuleEntry` 的 `file://` 夹具与期望改按标准转换推导（win32 上 `/tmp/…` 转成 `\tmp\…`）；tsc 信号断言按平台分支（Windows 走退出码臂），信号臂提成 `tscFailureHeadOf` 并以合成用例覆盖。
- install-matrix 的 npm 侧探针安装收进仓根 `probe-install.mjs`（范围 → package.json → 只解析带 integrity 的 lockfile → `npm ci` 按哈希校验安装）：scorecard 的 PinnedDependencies 对 run 块里任何 `npm install` 判「未按哈希锁定」，唯一放行 `npm ci`；「范围读自发布 manifest、不在 workflow 抄版本」的单一真源设计保留，run 块内 `npm install` 归零。新增 `.github/SECURITY.md`（私密安全通告渠道与响应期望）。
- install-matrix 的两条 exports 探针补通配档：0.3.0 新增的 `./internal/tool/*` 不是逐字 import 的说明符，此前按目标形态分档时被当成本地 `.js` 产物送进 import，`*` 落地成字面星号即 ERR_MODULE_NOT_FOUND（该 job 此前一直被 gate 失败挡住，通配键在 0.3.0 的首次实跑即曝光）。运行期探针按消费方构建器同构的方式经 `dist/tool-map.json` 把映射到的每个模块实际装载一遍，类型面 surface 按同一份映射生成逐模块 type import；通配键的目标形态不是 `.js`、映射缺失或空表一律判红。
- `probe-install.mjs` 按外部评审收紧：说明符契约显式化（裸包名视为 `*`、`file:` 为 tarball 阶段契约、`--prod` 之外的未知选项拒绝）；package.json 顶层与依赖字段非对象（含数组）拒改写，带 `workspaces` 的目录拒绝；两步 npm 显式 `--include=dev`，安装集合不受 `NODE_ENV` / `omit` 漂移影响；npm 无法启动、被信号终止与非零退出分开诊断，读文件、JSON 解析与写盘失败各有其诊断。注释改为按实际行为表述：`--package-lock-only` 仍拉取 registry 元数据，不把包内容装进 node_modules；npm ci 校验的是「装上的内容与锁一致」，解析选中的版本未经审核属动态探针刻意接受的例外；安装钩子不禁用（探针模拟真实安装，install-matrix 权限 contents: read）。新增子进程级测试 `test/probe-install.test.ts`（PATH 注入假 npm，验证两步顺序与参数、契约、失败传播与诊断；Windows 跳过）。

## 0.2.13

宿主开发基线切到 `dsh 0.2.3-alpha.2`（cordis `4.2.0-alpha.1`、schemastery `3.20.0-alpha.1`、cosmokit `1.10.0-alpha.1`，Node `^24.22.3 || >=26.13.1`）。设置卡视觉层升到 v3 基线：字段标签在上、帮助按钮/错误徽标、行式布尔项、统一保存条与 KPI/Insights 辅助样式；`JobOutcome` 补 `exitCode`，React optional peer 放宽到 `^18.2.0 || ^19.0.0`。

### Changed

- **宿主线收成单条 alpha。** `engines.dsh` 与全部 `@deepseek-ai/dsh-*` peer 同走 `^0.2.3-alpha.2`，devDependencies 全族精确同步；`@deepseek-ai/cordis` 的 peer 由旧 rc 线的并集 `^4.0.5||^4.0.6-alpha.1` 收成同一窗口 `^4.2.0-alpha.1`（开发钉版 `4.2.0-alpha.1`）。`@deepseek-ai/cosmokit` 与 schemastery 随宿主族线走到 `1.10.0-alpha.1` / `3.20.0-alpha.1`。Node 地板抬到 `^24.22.3 || >=26.13.1`，CI 矩阵、install-matrix 与 publish 的 node 同步 `24.22.3`；覆盖率上传步骤的 `matrix.node` 判据一并改到同一枚字面值，否则那一步永远不跑。
- **card-ui v3 表单层重排。** 字段从「标签在左、说明占第三行」改成标签行在上、控件在下（`Field` 的 `layout` 缺省 `stack`，布尔行用 `row`）；`hint`、`detail` 与 `invalidText` 全部收进 24px 帮助按钮的浮层（悬停/聚焦显示、点击钉住、Esc 或点外部关闭），错误另有标签行徽标 `dsu-errBadge`，字段不再长第三行。`TipPlacement` 只有 `side`（字段）与 `above`（小节标题）两档。
- **展示层补齐**：`Badge` 加可选 `dot` 色调与 `data-field`，`StatusDot` 加可选 `label`（只有一颗点的状态列去掉 `aria-hidden`，改 `role="img"` + `aria-label` + `title`），`DataTable` 加可选 `caption`（读屏表名，视觉由 `.dsu-srOnly` 隐藏），`EmptyState` 加统一空托盘图标与 `plain`（外层已有边框时不画第二层虚线）。
- **保存条**：状态区收进 `.dsu-saveInfo`，撤销/保存改小号按钮（`dsu-btnSm`）；基础底色由 `bg-layer-2` 改 `card-fill`（宿主「设置」对话框里 `bg-layer-2` 会成一条比四周更暗的横带），`CARD_UI_CSS_VERSION` 3 → 3.1。
- **控件 DOM id 改 `nextDomId`。** 进程内自增替代 React `useId`：插件测试用自带的渲染器展开组件树并把 `react` 换成轻量 hook，共享包从自己 node_modules 解析 React 时是另一份实例，`useId` 的 dispatcher 为 null。id 只服务 `label[for]` 与 `aria-*`，进程内唯一即可。
- **`JobOutcome` 补 `exitCode`。** `jobOutcomeOf` 的 completed 结局同时带官方 `JobView.exitCode`，作业列表据此给非零退出码画警告点；`detail` 的 `exit code: N` 文案不变。
- **`config/vitest.base` 的客户端测试别名改走包内产物。** `@jayyuen66/dsh-plugin-shared/client` → 包内 `dist/client-entry.js`（`files` 只带 `dist`，源码路径在 registry 安装态不存在），`react` / `react-dom` 交给 `resolve.dedupe`，shared 加进 `server.deps.inline`——node_modules 下的包默认被外部化，Node 加载器会绕过 alias 与 `vi.mock("react")`；内联后 dist 里的 `import "react"` 走 Vite 的同一套解析，mock 才作用在同一个模块实例上。 绝对路径比原来的裸子路径长约 70 B，配置面实测 33,584 B，预算 `CONFIG_BUDGET_BYTES` 33,500 → 34,000。
- **React optional peer 放宽到 `^18.2.0 || ^19.0.0`。** 组件只用 React 18 就已存在的 API，宿主运行时是 18.3.1；devDependencies 仍钉 `19.3.0` / `19.3.1` 作编译期基线。
- **CI 与发布机器**：`node-version` 从 `24.9` 抬到 `24.22.3`（gate 矩阵、install-matrix、publish 三处同源）。
- **产物预算按实测抬档**（`test/dist-size.test.ts` 逐轮记账）：运行期预算 56,800 → 70,000 B（实测 69,921），客户端行预算 46,700 → 60,000 B（实测 59,881）。
- **README / README.zh-CN 同步**：card-ui 行补齐 v3 表单件、`nextDomId`、`TipPlacement`、展示层可选位与 React peer 窗口；`config/vitest.base` 行补别名目标、react 族别名与内联规则；`job-outcome` 行补 `exitCode`；英文版「客户端行不写 id」的旧段改成固定 id `dsh-plugin-shared` 与「必须保持开启」；两份 README 的 PTC 段与中文版开发清单补齐 0.2.12 起的官方直引口径（旧的 `tool-events-host-parity.ts` 引用删除）。

### Added

- **card-ui v3 表单件（`./lib/card-ui` 导出面纯加法）**：`SectionToggle`（节级开关，放 `Section` 的 `toggle` 位）、`ToggleGrid` / `ToggleCell`（成组布尔项的紧凑双列栅格）、`SecretField`（password 输入 + 框内 28×28 眼睛按钮，`revealToken` 让撤销后回到遮蔽）、`SelectField` 的 `bare` 变体（表格单元格与页头筛选不画 Field 外壳）、`NumberField` 的 `inputMode`（小数步长默认 `decimal`，其余 `numeric`）与越界错误态（`invalidText` 由标签行承担）。

### Fixed

- **Windows 扩展路径的根判定不再把一级子目录折进 `default`。** 0.1.7 的通用前缀剥离先把 `\\?\C:\repo` / `\\.\C:\repo` / `\\?\Volume{...}\repo` 折成两段再按 UNC 共享根判断，项目于是共用 `default` 桶；`\\?\C:\` 又因 `path.win32.resolve` 吃掉尾分隔符而造出 `C:-...` 假键。现在根判定按盘符、UNC、卷 GUID 分开识别，`\\?\C:\` / `\\.\C:\` / `\\?\Volume{...}` 回到 `default`，一级子目录不再落 `default`；`realpath` 保留前缀时回到 0.1.6 的带前缀字面键（恒等注入下 `\\?\C:\repo` → `repo-e8b99b5c`），若宿主把前缀剥掉则得到普通路径的键。非根路径的哈希输入保持原拼写，POSIX 键逐字节不变。
- **`realpath` 返回非字符串时不再向上抛。** 只接受字符串结果；其余情况保留 `path.resolve` 的结果，与 `realpath` 抛错时的回退一致。

### Tests

- `test/project-key.test.ts` 17 条：新增扩展盘符/设备/卷 GUID 的根与一级子目录、正斜杠扩展拼写、`realpath` 返回非字符串；长 UNC 子目录与 POSIX 反斜杠改精确字面量。
- `test/card-ui.test.ts` 新增 v3 三组（`SectionToggle`、`ToggleGrid`/`ToggleCell`、`SecretField`）与标签/错误浮层、控件 id 与 ARIA 关联、`NumberField` 聚焦守卫与 `inputMode` 的判据。
- `test/card-ui-v2.test.ts` 补 `Badge` 的 `dot`/`data-field`、`StatusDot` 的 `label`、`DataTable` 的 `caption`、`EmptyState` 的 `plain`。
- `test/vitest-base.test.ts` 新增别名与内联形状断言：客户端别名必须是发布产物说明符（源码路径在 tarball 里不存在），`react` 族指向 `process.cwd()` 下的副本，内联规则必须是能匹配包路径的正则。
- `test/card-ui-style-tag.test.ts` 的保存条底色断言改 `card-fill`；`test/dist-size.test.ts` 预算抬档并记账。
- 全量：39 个测试文件 / 667 条用例、覆盖率四项 100%、oxfmt 117 份文件全符合。

### Notes

- 发布顺序：本包先发；消费仓的 catalog 与 card-ui v3 迁移随后。发布前 `sync --check` 会在「无版本可满足」上红，那是发布顺序，不是代码缺陷。
- 已发布产物面已在 `/tmp` 干净安装探针里验过：tarball 里没有 `lib/`，所以别名只能指 `dist`；`vi.mock("react")` 经内联后作用到 shared 组件（`Badge` 调的是 mock 的 `createElement`）。九仓各自 CI 的实跑不在本提交范围。

## 0.2.12

tool 事件面的类型真源交给官方包：PTC 两个载荷与失败身份不再本地声明；两份逐字相同的 thenable 判别合一。设置卡组件库扩到 v2：一批展示组件与双列字段栅格上线，表单层按宿主设计稿重写视觉层；三个骨架子路径开始收编各仓的逐字副本。

### Changed

- **PTC 载荷改官方直引**：`lib/tool-events.ts` re-export `PtcDispatchStartEventData` / `PtcDispatchEventData`（`@deepseek-ai/dsh-tool-executor-ptc/types`），`SessionEventMap` 增补由官方包自带——`engines.dsh` 收窄到单条 `^0.2.2-rc.5` 后，窗口内宿主代际（rc.2/rc.5 实测）的增补同宿主同形，旧的「增补换过宿主包」理由废止。本地两份接口与本包自己的 `declare module` 删除；`test/tool-events-host-parity.ts`（直引后两侧同一类型，断言恒真）随之删除，换 `test/tool-events-ptc-keys.ts` 的编译期键断言——两个事件键从联合里消失时 `pnpm typecheck` 先于任何消费方红出来。
- **`ToolErrorIdentity` 改为 `Readonly<ToolErrorInfo>`**：真源是 `@deepseek-ai/dsh-tools` 根导出；`Readonly` 保住「记录入表只作证据读」的本地语义（官方字段本身非 readonly）。官方包的裸说明符因此存活进 `dist/types/tool-events.d.ts`，解析义务转到消费仓：`tool-events` 的两个消费方（dsh-danger-guard、dsh-quality-gate）在各自 devDependencies 钉 `dsh-tool-executor-ptc` 与 `dsh-tools`。
- **`isThenable` 单点**：`lib/lesson-bus.ts` 导出，`lib/job-outcome.ts` 改为复用（此前两份逐字相同）。失败出口刻意不合——lesson-bus 记日志或送回 onFailure，job-outcome 静默吞（清理分支的失败没有可行动的下一步），是两个模块各自的职责。经 barrel `export *` 进入公共面，additive。
- **`lib/remote-marker.ts` 头注更新**：五个仓副本的收编现状——lesson-loop / scrapling / dir-prep / session-rescue / ocr-review 改从这里取用，zvec-grep 改走真装饰器语法（build-host 的 decorator-lowering 流水线）。
- **README 同步**：optional peers、PTC 真源、上游已知限制三段改为官方直引口径（含消费仓解析义务的说明）；三个骨架子路径进 exports 表与 barrel 豁免清单，card-ui 行补展示组件与 `react-dom` 的依赖形态。
- **三个骨架子路径上线**：`./lib/typert-client`（七仓读取器的 `RemoteHost` / `RemoteMounter` / `isRemoteMounter`，逐字副本收编）、`./lib/session-projection`（danger-guard / session-rescue 两仓投影挂载的三段判别件与判序）、`./lib/with-timeout`（scrapling / dir-prep 两仓的限时竞速骨架，拒绝值按回调参数化）。三件都只走子路径、不进根 barrel——typert-client 的类型面引用 typert-protocol，照 `lib/remote-marker` 的取舍。发布窗口：消费仓改 import 前本包须先发版，否则其单仓 CI 解析不到新子路径。
- **`lib/build-artifacts.ts` 的 `isRecord` 真源归 `./record.ts`**（本文件副本仅 `&&` 操作数换序、语义同余）；转发导出维持 build-host.ts 与 asRecord 的既有使用面。
- **`build-host.mjs` 的外置判定补 `react-dom`**：card-ui 省略格的全文浮层经 `createPortal` 挂到 body，`react-dom` 因此进了 card-ui 产物的依赖图，而它只在 devDependencies——依赖段判定外置不了，会被整段打进 `dist/card-ui` 产物。浏览器侧由宿主平台模块供应（消费仓的 client 构建经 `REACT_RUNTIME_MODULES` 外置的同一位）；把它抬进 peerDependencies 属发布契约改动，归 manifest 裁决，此处只保证产物形状正确。
- **oxlint 基线一处关停、一条新增**（`config/oxlint.base.ts`，同时作用于九仓门禁）：`import/consistent-type-specifier-style` 按 OFF_JUSTIFICATIONS 关停——TS 7.0.2 对同模块的分立 value import + import type 判成功但丢 value 绑定（TS2307），按规则改写反而编译不过；`zod/no-reshape-on-refined-object` 收进 ZOD_RULES 全家生效。
- **表单层视觉重写**（`CARD_UI_CSS_VERSION` 1 → 3，旧 bundle 的样式由注入层的版本判断压回）：字段行去掉逐行分隔线，改悬停起底（左右 12px 内边距 + 等量负外边距，文字与高亮边缘留间距）；焦点环 3px 业务色；开关「开」态与下拉选中项用业务色，主按钮底色取宿主 `--dsw-alias-button-primary-fill`、其上文字取 `--dsw-alias-label-primary-foreground`（宿主自己主按钮的写法）；保存条从顶部分隔线改成圆角面板，脏态左侧改计数胶囊，只有越界草稿、没有真实改动时不画「0 项」胶囊；语义色淡底一律 `color-mix(in srgb, var(--dsw-alias-state-*) N%, transparent)`，与宿主徽章/提示同型、不写死十六进制色（`test/card-ui.test.ts` 有禁色断言）。
- **`NumberField` 两处对齐**：单位画进输入框内部右侧（`dsu-inputWithUnit`，绝对定位 + `pointer-events: none`，隐藏原生 number 步进箭头）；聚焦守卫补齐——聚焦中不采纳外部值（父层快照被外部刷新时不能覆盖正在输入的草稿，越界草稿不发射 `onChange`、父值与草稿本就脱节），失焦后跟随父值，与 TextField / ListField 同一条契约。
- **`splitHint` 收敛**：设置值介绍统一送进 ⓘ 悬浮提示（设计稿口径：行内不放介绍文字，标签下只有控件），全量交回 `{ detail }`，`hint` 位不再产出。
- **产物预算按实测抬档**（`test/dist-size.test.ts` 注释逐轮记账）：运行期 37,624 → 56,718 B（预算 37,800 → 56,800），客户端行 27,087 → 46,653 B（预算 28,000 → 46,700）；增量主体是 v2 样式表与新展示组件，另有 sticky 首列、双列栅格、单位入框、省略格浮层与 portal 化各一轮。

### Tests

- 新增 `test/card-ui-v2.test.ts`：新组件逐组钉色调类名、缺省值与可选位渲染，`DataTable` 钉缺列补空、`ellipsis` 浮层与 `stickyFirst`、`KpiTile` 钉涨跌色与动画锚点。
- 新增 `test/session-projection.test.ts` / `test/typert-client.test.ts` / `test/with-timeout.test.ts`（三个骨架子路径各自的行为判据）；`test/tool-events-host-parity.ts` 删除（直引后断言恒真），换 `test/tool-events-ptc-keys.ts` 的编译期键断言；`test/card-ui.test.ts` 补 `NumberField` 单位入框与聚焦守卫、`SaveBar` 胶囊与越界态的判据。

- **新增展示组件**（`./lib/card-ui` 导出面纯加法）：`Badge` / `StatusDot`（五档 `BadgeTone` 徽章与四档 `DotTone` 状态点）、`Callout`（四档语义警示条）、`KpiGrid` / `KpiTile`（auto-fit KPI 瓦片栅格，`KpiDelta` 涨跌标注，`count` 位带 `data-count` 动画锚点）、`DataTable` / `Meter`（列描述驱动的表格与进度条；`ellipsis` 列单行省略、悬停经 `createPortal` 弹全文浮层——宿主 webview 不渲染原生 tooltip，且 sticky 冻结列会劫持格内 fixed 的包含块，浮层必须挂 body；可选 `stickyFirst` 冻结首列）、`LogPanel`（日志面板，头部带 `LogPanelAction` 动作位）、`Segmented`（页签切换）、`EmptyState`（空态：空数据替换整块内容，不画空壳）、`ToolRow` / `ToolRowGrid` / `ToolRowItem`（工具调用摘要行）。九仓各自手搓的私加 CSS 由这套组件收回 shared（各仓净删的样式字节大于产物增量）。
- **`FieldTwoCol`**：双列字段栅格，并排两组 Field（标签在上、控件在下），窄屏折单列；只放 Field 系组件——栅格假定子项是 `.dsu-field`。
- **`Section` 扩展位**：可选 `count`（标题旁计数徽章，如 "4 Provider"）与 `actions`（标题右侧动作位：刷新、恢复默认一类小按钮）。

## 0.2.11

客户端构建层新增**包内按需 chunk**：`build-client` 从「只有一个入口产物」扩到「入口 + 若干包内 chunk」，让体积大的可选依赖（图表库、文档解析器一类）拖到用户真正打开那一页时才下载，而不是把每个消费者的 `client.js` 都撑大。

### Added

- **`buildClientArtifacts(options)`**（`./lib/build-client`）：在 `ClientBuildOptions` 之上加一个可选 `chunks`，返回 `ClientArtifact[]` —— 入口 `client.js` 在首位，其后按 `chunks` 的声明顺序。每份产物的外壳与入口同形，chunk 那几份多一行 `chunk: "<fileName>"`（宿主 `__ModuleLoader__.load` 靠这一位把它们注册成 `chunkId(ownerId, fileName)`，而不是覆盖入口的工厂）。
- **`ClientChunkSpec` / `ClientArtifact` 类型**：前者是 `{ source, fileName }`，`source` 相对包根、`fileName` 必须匹配宿主的 `client.<name>.js` 规则；后者是 `{ fileName, text }`，`text` 是含外壳的完整产物正文，调用方只负责落盘。
- **`externalPatternOf(specifier)` / `packagePatternOf(name)` / `escapeRegExp(literal)`**（`./lib/build-artifacts`）：外置正则的三种粒度。前一条按「登记项是不是裸包名」分派，后两条是它用的两块零件。
- **`clientExternalPatterns(externals)` / `clientReactGuard(externals)`**（`./lib/build-client`）：构建与消费方自查共用的外置规则。前者给出 `external` 数组，后者给出 react 家族的守卫插件。
- **四道构建期门**，因为这几类错误在运行时全是静默的：产物名不合宿主规则（`/plugins/<id>/<fileName>` 会按 404 提供）、产物名撞上 `client.node.*` 保留名、同一个 `fileName` 声明两次、以及声明了却没有产物的 `require.async("./<fileName>")` 引用它——最后一条落到用户眼里就是「包变大了、图表永远出不来」，而构建、类型、打包三步全绿。
- **第五道门拦跨 chunk 的同步 `require`**：宿主模块表里只有「包本身」与「经 `require.async` 加载的 chunk」两类键，没有 `require("./client.x.js")` 这种包内相对同步边，它在运行期一定 miss。这道门排在「引用齐全」之前判，因为产物之间真有静态边时，即使入口也写了 `require.async`，运行期仍先在那条边上 miss。

### Changed

- **`buildClientBundle` 变成 `buildClientArtifacts` 的薄包装**：不传 `chunks` 时两者产物逐字节相同，现有消费方的 `build-client.mjs` 不用改。改造当时实测 shared 自己的客户端行仍是 27,087 B，dsh-rtk 的 `client.js` 仍是 45,081 B，改前改后无差异；dsh-rtk 随后新增的 Insights 功能另计体积。
- **`external` 从函数形态换成正则数组**：rolldown 官方 `external` 文档的 warning 段明写函数形态每个模块都要回调一次 JS、开销显著，建议用非函数值。新导出 `externalPatternOf(specifier)` 决定单条的形状——**裸包名**按包名边界泛化（`^pkg(?:/|$)`），**带子路径的登记项**精确匹配（`^pkg/sub/path$`）。子路径不泛化是承重的：宿主模块表按说明符全等查键，把 `@scope/pkg/client` 泛化成整个包名，会把没登记的 `@scope/pkg/lib/record` 也外置出去，产物里就多一条加载期必然 miss 的 require（三个消费仓实测各多出一条）。`clientExternalPatterns` 按登记项**字面**去重，`zod` 与 `zod/v4` 各留一条。
- **react 家族改由 resolveId 守卫接管，不再进 external 数组**：正则在 `isResolved:false` 那次判定里先命中就不再问插件，所以「正则数组 + 插件里抛错」会互相遮蔽——未登记的 `react-dom/server`、`react/experimental` 被**静默外置**成宿主模块表里没有的键（实测 hookCalls 为空）。新导出 `clientReactGuard(externals)` 返回一个 `resolveId` 带 `filter.id = /^react(?:-dom)?(?:\/|$)/u` 的插件：登记过的返回 `{ id, external: true }`，没登记的**抛错**。`clientExternalPredicate` 保留同名导出（`dsh-danger-guard` 的构建脚本仍 import 它），实现改成一个自查视图，与构建共用同一份判断。
- **generate 选项**：`comments: false` 改成 `{ legal: true, annotation: false, jsdoc: false }`——`false` 连法律注释一起抹掉，而按需打进产物的第三方库（ECharts 一类）的许可头正是 `/*!` 法律注释，必须留下；`@__PURE__` 标注与 JSDoc 仍然丢弃，实测产物与旧口径逐字节相同。同时显式下发 `codeSplitting: false` 与 `dynamicImportInCjs: false`：前者的默认值会把 `await import()` 拆成独立 chunk 并用**同步** `require` 引用，后者会把外部动态 import 留成 `import()`。两项显式化后，当时八仓的 `client.js` 与 `host.js` 全部逐字节不变。
- **新增第六道构建期门 `assertRegisteredExternals`**：扫产物里的静态 `require("<specifier>")`，非相对、非绝对、又不在本包外置清单里的**当场抛错**。这是「包名登记了、子路径没登记」那种外置漂移的最后一道兜底——它在构建、类型检查、打包三步里全绿，只在宿主加载期报 `missed the module table`。

### Tests

- `test/build-facets.test.ts` 新增 `describe("buildClientArtifacts")` 15 条用例：产物顺序与各自一趟构建、chunk 位只在 chunk 侧、header 逐份存在、无 chunk 时与 `buildClientBundle` 逐字节一致、三种非法文件名、两个保留名、重复声明、未被引用、同步 require（同一份产物里同时写 `require.async` 与 `require`，钉住静态边先响）、反引号与括号内空白也算引用、chunk 引用另一个 chunk 也算已引用、`verifyName` 对每份产物各调一次、chunk 构建失败时整批失败且失败那次的 bundle 已释放。
- 同文件新增 `clientExternalPredicate` 2 条、`clientExternalPatterns / clientReactGuard` 3 条、外置漂移 3 条用例：登记的说明符外置、未登记的 react 家族抛错、裸包名泛化而**子路径登记项不泛化**（`@jayyuen66/dsh-plugin-shared/lib/record` 必须是 `false`）、`zod` 与 `zod/v4` 按字面各留一条正则、守卫的 `filter.id` 必须是正则（`resolveId` 不接受字符串）、未登记说明符进守卫即抛、未登记的外置 require 让构建失败、包名登记而子路径没登记也失败、登记过的外置与相对 require 都放行。
- 显式 `comments: false` 的 host/client 各 1 条，钉住「显式关掉时连法律注释也不留」这条与 minify 缺省相反的行为。`lib/build-client.ts`、`lib/build-host.ts`、`lib/build-artifacts.ts` 覆盖率保持四项 100%。

### Notes

- **为什么不一趟多入口，而是每份源文件各起一趟构建**：rolldown 在多入口下会把公共依赖拆成一个额外的 chunk，并在入口与 chunk 里都用**同步** `require("./client.common.js")` 引用它——正是上一节那道门要拒的形状，而它在宿主里是必然 miss。独立构建不会产生这种边，代价是公共依赖在每个 chunk 各留一份；对「按需加载的大库」这个用途，多一份几十字节的壳比运行期 miss 划算。
- **产物名由调用方给定，不按内容 hash 生成**：入口源码里写的是字面 `require.async("./client.<name>.js")`，宿主按这串字算 chunkId；产物名带 hash 就得回头改写入口，产物与源码不再逐字对应。改了 chunk 内容而没改文件名时，宿主的 `?rev=` 取自 `client.js` 的 stat，入口一变就会换 rev，旧 chunk 缓存不会粘住。
- **chunk 产物必须自己写进 `files`**：`buildClientArtifacts` 只交回正文，不落盘也不改 manifest；漏登记的表现是本地 link 一切正常、从 registry 装的那份 `require.async` 404。
- **改外置规则为什么不动任何产物字节**：分组是按「登记项字面是不是裸包名」判的，而各包的清单里本来就只有裸包名与 `<shared>/client` 这一条子路径；后者改成精确匹配后，原来靠泛化命中的那些 `shared/lib/*` 说明符在这几个包里恰好一条都没有（承重的保证是第六道门，不是这条观察）。八仓 `client.js` 与 `host.js` 改前改后逐字节相同。

## 0.2.10

修复宿主「设置」对话框里插件分区吸底保存条与背景不一致的问题，并让旧版插件内联的 `CARD_UI_CSS` 不再挡住新样式；`registerSkill` 的 effect 失败路径补上撤销；客户端行开启压缩，供应行契约改为固定 id。

### Changed

- **客户端行开启 minify**：`build-client.mjs` 现在给 `dist/client.js` 传 `minify: true`；产物由 57,139 B 降到 27,087 B，gzip 由 18,092 B 降到 7,906 B。`test/dist-size.test.ts` 的客户端预算由 57,300 B 收紧到 28,000 B。
- **shared 客户端行的消费契约改为固定 id `dsh-plugin-shared`**：单插件 profile 里该行会显示为一个可停用组件，停用后重载页面会复现 issue #2 的 `missed the module table`；多个消费者插入同一个 id 时，宿主把开关标成“无法唯一定位”并禁用。包描述与 README 都要求保持开启。消费方 `cordis.patch.yml` 的这一行不随本包发布，改动在各消费仓。
- **README 增加 Feedback / 反馈入口**：邀请用户提 issue 和 PR；启动失败时请附宿主版本、profile 安装形态与浏览器控制台原文，尤其是 `missed the module table`。

### Fixed

- **保存条改由「注入层版本判断 + 双类名特异性」兜底，旧版插件内联的旧一代样式不再把它压回去**：设置卡的 CSS 是跨来源拼起来的——旧版插件的 client bundle 会把自己内联的那一代 `CARD_UI_CSS` 打进 `<head>`。旧版有两种 style id：scrapling 那一代用包私有 id（`dsh-<包名>-settings-css`），danger-guard/ocr/rtk 等更近的旧版仍用固定 id `dsh-card-ui-css`；后者会被 `ensureCardUiCss` 的「已经有固定 id 就跳过」判据占住，新 bundle 的样式连插入都做不到。修法分两层：① `ensureCardUiCss` 发现固定 id 的版本低于当前 `CARD_UI_CSS_VERSION` 时，不再复用旧元素，而是另注入一份 `#dsh-card-ui-css-override` 并单独计数；覆盖样式带版本号，更高版本只升级正文、不会被后来加载的旧 bundle 降级，旧元素仍不认领也不移除；② 保存条两条规则写成 `.dsu-savebar.dsu-savebar` / `.dsu-savebar.dsu-savebar[data-dirty="true"]`，把特异性抬到 (0,2,0)/(0,3,0)，并让基础规则显式写 `background:transparent`——级联按属性逐条比较，高特异性规则「没声明」某一位时低特异性旧声明照样生效。双类名只压得住旧一代的单类选择器；旧样式若写成 `.dsu-form .dsu-savebar`（同特异性）或带 `!important`，仍可能按插入顺序胜出，所以注入层是主修复，特异性是第二道防线。
- **吸底保存条不再是一条比四周更暗的横带**：`.dsu-savebar[data-dirty="true"]` 原先铺 `background:var(--dsw-alias-bg-base)`（深色主题 `#151517`）。卡片的 `.dsu-form` 自己不带底色，它叠在谁身上取决于挂载点——插件页的卡片背后是页面底 `#202124`，这一档大致看不出来；而宿主「设置」对话框里的插件分区叠在 `--dsw-alias-bg-layer-2`（`#2c2c2e`）上，写死的不透明底色就在面板里凹出一条暗带（用户实测：三个分区里只有吸底那一条有色差，且只在滚动到出现 SaveBar 时可见）。现在改成 `background:color-mix(in srgb,currentColor 8%,transparent)` + `backdrop-filter:blur(16px) saturate(130%)`（带 `-webkit-` 前缀一份）+ 收敛的投影：色由 `currentColor` 调出、天然跟标签色走，亮暗主题都成立；blur 负责把从条带下面滚过去的控件虚化掉。`color-mix` 前先写一条 `background:var(--dsw-alias-bg-layer-2)` 兜底：不支持 `color-mix` 的 webview 上不会退回全透明、让滚动内容穿过按钮文字。判据是 `test/card-ui-style-tag.test.ts` 新增的那条「吸底底色是半透明 + 背景模糊，不是不透明主题色」——它同时断言 `var(--dsw-alias-bg-base)` 不再出现（这条断言在改回不透明底色时会红）。
- **`registerSkill` 的 effect 失败路径补上撤销**：宿主 `register()` 交回的 disposer 现在经可选的 `ctx.effect` 交给调用方 fiber；`effect` 挂不上（通常是 ctx 已 disposed）时立刻调用 disposer 撤销并回 `false`，避免卸载后 skill 留在目录里；`dispose()` 自己也抛时只维持泄漏，不把异常穿给 `apply`。

### Tests

- `test/card-ui-style-tag.test.ts` 增加旧固定 id 与覆盖样式的判据：旧元素不摘除、覆盖样式只建一份、版本不降级、未认领的覆盖样式可认领、覆盖 id 不是 style 时安静跳过；保存条测试改为直接断言双类名规则与 `color-mix` 兜底。
- `test/skill.test.ts` 增加 effect 抛错时撤销并回 `false`、effect 与 dispose 都抛错时仍不外抛两条判据；`test/build-client.test.ts` 增加包描述保留“必须保持开启”提醒的判据。shared 全量 574 个测试通过，覆盖率保持 100%。
- 运行期产物实测 37,624 B；客户端行压缩后 27,087 B（gzip 7,906 B）；`test/dist-size.test.ts` 的预算为 37,800 / 28,000。消费方 client 预算由各仓按 external + minify 自行重定，不在本文件记账。

## 0.2.9

新增三个只走子路径的运行期模块 `./lib/instance-lock`、`./lib/skill` 与 `./lib/placeholder`：把「同一作用域里只让一份 `apply` 走注册面」这把锁、虚拟 skill 注册与 `{name}` 占位符插值从各插件仓的副本收上来。同一版里设置卡补上越界保存门禁与幂等样式注入，宿主 peer 窗口抬到 `^0.2.2-rc.2`（与兄弟包同一班车）。

### Added

- **`NumberField` 的可选保存门禁接口**：`onInvalidChange(invalid)` 让父卡片知道越界草稿的存在，
  `resetToken` 在父卡片保存/撤销后把越界草稿与错误清回已提交值。两个参数都可选，旧调用方与
  旧行为不变；用途是让设置卡在存在非法数字时阻止保存，而不是在保存其它字段后把非法值留在框里。
- **`withInvalidField(prev, field, invalid)`**（`./lib/card-ui`）：越界字段集的一次不可变变更。
  `NumberField` 对越界草稿**不调 `onChange`**，所以它根本不进 `touched` —— 只看「草稿 vs 已提交值」
  的保存门禁会以为什么都没改，用户点保存时其余字段写出去、越界那一格被静默丢掉。七个消费仓的卡片
  都各写了一遍这段去重逻辑（连同「状态没变就原样返回同一枚 set」那一条，React 靠引用相等跳过重渲），
  收上来只留一份。四个用例逐条钉住：加、删、状态没变时**引用相等**、不改传入的那一枚。
- **`useInvalidFields()`**（`./lib/card-ui`）：越界字段集 + 重置信号 + 清空动作的完整状态机，一次给出
  `{ blocked, fields, count, resetToken, reportInvalid, clear }`。七个消费仓原先各自写一遍「两个 `useState` +
  去重上报 + 保存/撤销后清空并推进 token」，现在只剩这一份；`count` 是随它一起交出来的新一位——越界
  草稿不进 `touched`，保存条的「已修改 N 项」要靠它才数得到越界那一格。`reportInvalid` 与 `clear`
  都用 `useCallback` 定住引用：它们会被透传到每个 `NumberField` 的 `onInvalidChange`，引用每轮都换
  会让那个转发 `useEffect` 在打字时白跑一遍。
- **`lib/instance-lock.ts`**：`claimInstance(ctx, key)` 用 `ctx.reflect.provide` 抢一个「只有本包会用」的私有服务名，抢到才去注册；`InstanceLockContext` 是它要的最小上下文面（`get` 必选、`reflect` 可选）。零 import，两个导出。
- 为什么需要它：dshmarket 运行期热装会在 `<profile>/.dsh-market/` 下造一棵 `mkt-*` 子树，把**同一份 `host.js`** 再挂一次，而 profile 的 `dsh.profile.bundles` 那条行仍会被重新组装 ⇒ 同一进程里 `apply` 跑两遍，第二遍的工具 / prompt section / Typert Remote 服务 / skill / MCP 注册全部撞「同名已注册」而抛错，抛错穿出 `apply` ⇒ fiber 落 `failed`，插件页显示「启动失败」。这不是环境残留。
- 为什么不「先看有没有同名工具就让路」：同名不等于同一个插件写的（别的插件也可能注册同名 section、也可能遮蔽 `bash`）；而这把锁的键只有本包会用，且 disposer 归调用方 fiber，卸载即释放。
- 为什么只走子路径、不进 barrel：进根 barrel 会让每个运行期消费方为它多一次导入，而它只有宿主侧 `apply` 用得到。
- **`lib/skill.ts` 的 `registerSkill(ctx, spec)`**：把「取可选 `skills` 服务 → 判形状 → 空正文不注册 →
  `register({ name, description, content, source })` → 回布尔」这一步收上来。**`source` 是宿主
  `validateDefinition()` 的必填项**：漏了它注册照样成功、目录里也能看到那一条，只有模型真的
  `skill({ name })` 加载全文时才抛 `loaded skill "X" source must be a string` —— 三道门禁
  （tsc / oxlint / 单测）与首屏都看不出来，真宿主里第一次点开就炸。默认给 `"runtime"`
  （宿主 `SkillSource` 是开放联合，任意非空字符串合法），`SkillSpec.source` 可覆盖；
  `test/skill.test.ts` 因此补一条**针对宿主契约的守卫**——断言转发给 `register()` 的对象
  四个键齐全、`source` 是非空字符串，这样宿主将来再加一个必填字段时本仓会当场红。三个包各有一份去掉注释后逐行同构的副本
  （连 `isSkillsFace` 的 `Reflect.get(value, "register")` 判法都一样），差别只有技能名与其中一个空正文分支；
  空正文不注册现在是统一行为（注册一枚空 skill 只会往模型目录里塞一条点开什么都没有的条目）。技能名与正文
  仍是各包自己的数据，`SkillSpec` 只是把它交进来的形状。服务缺席回 `false` 不抛——它不在 `inject` 里。
- **`lib/placeholder.ts` 的 `fillPlaceholders(template, values)`**：`{name}` 单趟插值。六个包各写过一遍，
  语义还分两派（两处缺值保留原文、四处缺值替空串）——现在统一成**保留原文**：写错或漏传占位符时原样留着的
  `{xxx}` 一眼可见，比一句悄悄塌成残句的文案好排查。字形按「花括号里任何不含花括号的内容」匹配（`{gate.command}`
  这种带点的名字照样查表），只取自有属性（`{constructor}` / `{toString}` 不取原型链）；`null` 照实渲染成 `"null"`
  而不是当成缺值——`exitCode` 这类字段的正常取值就是 `null`，渲染成空白反而丢信息。值不做转义或换行归一：
  注入模型的调用点自己定界。
- **`lib/text.ts` 新增 `truncateCodePoints(text, maxChars)`**：按**码点**预算截断，与既有的 `truncateEnd`
  （按 UTF-16 码元切、只保证不劈开代理对）分工不同。`String#slice` 数的是码元，会把一个 emoji 或组合字符劈成
  半个，落到磁盘/模板里就是孤立代理项或空白方块；三处消费点此前各写一遍同一段计数循环。`maxChars < 1` 与
  `NaN` 给空串（`NaN` 与任何数比较都是 false，只判 `< 1` 会让它走到恒 false 的上界而交回整串），`Infinity`
  交回整串。

- **`ensureCardUiCss` / `CARD_UI_STYLE_ID`**（`./lib/card-ui`）：共享设置卡样式改为固定 id `dsh-card-ui-css` 的幂等注入，引用计数记在 style 元素上；各插件不再把 `CARD_UI_CSS` 拼进自己的 style 标签。
- **`.dsu-savebar` 的底色只在 `[data-dirty="true"]` 吸底时绘制**；静态保存条跟随页面底色。
- **`SaveBar` 新增 `blocked`**（可选，缺省 false）：只封保存、保留撤销，并让保存条照常吸底。把越界并进 `dirty` 会让保存按钮亮着却点不动；把撤销也灰掉，则断掉界面上写着的「先修正或撤销后再保存」那条唯一出路。

### Changed

- **宿主 peer 窗口 `^0.2.2-rc.1` → `^0.2.2-rc.2`**（`engines.dsh` 同值），两份 README 的徽章与版本表跟着抬。旧线宿主的出路是 `dsh plugin allow-version`，不是放宽这条窗口。

### Fixed

- **设置卡的输入控件不再撑出容器**：`.dsu-input` 是 `width:100%` + 左右各 12px padding + 1px 边框，浏览器默认的 `content-box` 让它比容器宽 26px——1280px 视口实测右边缘 1258 而容器 1232，于是 MCP servers 的 textarea、ChatGPT（OCR auth）的输入框一路顶到卡片外的空白里。现在 `.dsu-form` 的整棵子树统一 `border-box`（含 `::before`/`::after`），九仓设置卡一并受益；各仓自己的 `.xxx-input` 也走这条规则。
- **小节内的直系子节点之间补上纵向间距**：原先 `.dsu-field` 之外的元素（说明文字、宽行输入框、按钮行、状态消息）相邻间距是 0px，textarea 的下边框直接贴着「保存 MCP」按钮。现在 `.dsu-form .dsu-section>*+*` 给 10px，`.dsu-sectionHint` 保持 4px 的紧凑贴合，`.dsu-field` 之间仍是 0（它们自带 `padding:12px 0` 与上边框，本就有分隔感），`.dsu-savebar` 保持 24px。

### Tests

- `test/card-ui.test.ts` 新增两条 NumberField 判据：`onInvalidChange` 在挂载、越界、修正时依次报
  `false → true → false`；`resetToken` 变化后越界草稿与错误一起清回已提交值。`lib/card-ui/inputs.ts`
  覆盖率仍为 100%。同一文件补了三条 SaveBar 判据：越界只封保存不封撤销、只有越界时撤销仍可点、
  只读或忙碌优先于越界那条出路。运行期产物最终实测 36775 B，`test/dist-size.test.ts` 按实际增量把
  预算累计到 36800 B（未重新套用 +25%）。
- `test/instance-lock.test.ts` 六条判据逐格独立写明期望：空作用域抢到并写进服务表 / 已有一份在册时**连 provide 都不尝试** / provide 抛错时返回 false 且**不外抛** / 没有注册口时放行（能力缺席不拦功能）/ `reflect` 在但没有 `provide` 时放行 / 两个不同键互不影响。`lib/instance-lock.ts` 覆盖率 100%。
- 三条仅供子路径的清单各自登记了它：`test/index.test.ts` 的 `BARREL_EXEMPT`、`test/build-host.test.ts` 的 `expected`、`build-host.mjs` 的 `entries`；`test/publish-manifest.test.ts` 覆盖 `exports` ↔ `lib/` 双向。
- `test/use-invalid-fields.test.ts` 五条判据逐格独立写明期望：起始态（未越界 / 信号 0 / 计数 0）、上报后
  `blocked` 转真且恢复合法转回假、**重复上报同一状态不推进重置信号**（否则打字过程反复清框）、
  **两格越界 `count` 是 2、退一格是 1**、`clear()` 一次清空并推进一次信号。探针必须写成真组件挂载：
  在 React 渲染之外直接调 `useInvalidFields()` 拿到的 dispatcher 是 null。变异验证：删掉 `clear()` 里
  那行 `setResetToken(...)`，恰好只有对应那一条红。
- `test/card-ui-style-tag.test.ts` 覆盖首次注入、重复调用、引用释放、外部同 id style 不认领、无 document 与保存条底色位置。
- 消费者测试同步改为断言“共享样式 + 自有差异样式”两枚 style。

- `test/skill.test.ts` 七条判据：服务在场时四个字段原样转发（含 `source`）并回 `true` / 调用方给的
  `source` 不被默认值覆盖 / 转发对象满足宿主 `validateDefinition` 的四键必需面 / 服务缺席回 `false` 不抛 /
  **四种冒充形态**（`null`、字符串、空对象、`register` 不是函数）各自回 `false` / 正文为空时**一次 `register`
  都不发生** / 每次调用只注册一枚、回执是布尔而不是 disposer。
- `test/placeholder.test.ts` 九条判据：按名字替换（字符串与数字）、同一占位符多次、**缺值保留原文**、
  `undefined` 保留原文而 `null` 渲染成字面 `null`、值里的花括号不二次解释、原型链成员（`{toString}`）
  与访问器名（`{__proto__}`）不取、**宽字形带点键可替换**、宽字形下未提供的同样保留原文、无占位符原样。
- `test/text.test.ts` 新增 `truncateCodePoints` 五条：emoji 各算一个码点（切 2 得两个完整 emoji）/ 预算够长
  一个不少 / 零-负-`NaN` 得空串而 `Infinity` 交回整串 / 切点永远落在码点边界 / **与 `truncateEnd` 的差别体现
  在预算单位上**（同一串两个 emoji 切 2：本函数交回 4 个码元、`truncateEnd` 只交回 2 个）。
- 三条只走子路径的清单各自登记了 `skill` 与 `placeholder`：`test/index.test.ts` 的 `BARREL_EXEMPT`、
  `test/build-host.test.ts` 的 `expected`、`build-host.mjs` 的 `entries`；`test/publish-manifest.test.ts`
  覆盖 `exports` ↔ `lib/` 双向。

### Not changed, deliberately

- 锁的键由各消费包自己起名（形如 `@jayyuen66/<包>/instance`），本模块不生成、不校验：键值只在本包自己的作用域里比较，收上来只会多一层命名耦合。
- 没有注册口的上下文一律放行。拦下来等于把插件整个关掉，而「缺能力」与「已有一份」是两件事。

## 0.2.8

浮层定位增加运行时几何自检：CSS anchor 「被引擎接受」不再等于「真的把浮层放在了触发器下面」。0.2.7 修的是规则写错方向，这一版修的是**规则没生效时没人发现**——两者叠在一起才是那次事故的完整形态。

### Fixed

- **锚定没兑现时回退到 JS 矩形**：`SelectField` 与 `InfoTip` 在 `place()` 里先量一次浮层矩形。行内起始边或结束边与触发器对齐（`flip-inline` 会改成右对齐，两条都认），且块向不与触发器重叠（`flip-block` 翻到上方时浮层下边缘贴着触发器上边缘），才认为锚定生效、不写坐标；否则把 `position-area` 显式关成 `none`，再按矩形写 `left`/`top`。容差 2px（`ANCHOR_PLACEMENT_TOLERANCE`），亚像素舍入、1px 边框与缩放都不会误触回退。
- **必须先关 `position-area` 再写坐标**：`position-area` 在场时 `left`/`top` 只覆盖行内那一半，块向仍由锚定决定——实测同时给 `left:810px`/`top:160px` 时浮层落在 `x=810, y=314` 而不是 `y=160`。少了这一步，回退只会修好一半。
- **回退是单向的**：`position-area` 一旦被关成 `none`，后续 `resize`/`scroll` 不再尝试锚定；否则浮层会在「锚定 → 回退」之间随窗口缩放来回跳。

### Added

- **`lib/card-ui/anchor.ts` 新增 `anchorPlacementOff(trigger, floating)`** 与容差常量，两条浮层共用同一份判据。它只回答「浮层贴没贴住触发器」，不判断浮层是否完全在视口内——视口钳制仍归 JS 分支的 `clamp`。

### Tests

- `test/card-ui.test.ts` 把浮层矩形的四种形态各钉一次（左对齐、`flip-inline` 右对齐、`flip-block` 翻上方、两条轴都对不上），加容差边界两侧；新增「锚定兑现时不写坐标」「锚定把浮层钉到视口左侧时改回矩形并关掉 `position-area`」「回退过的不再重试」三条，`InfoTip` 侧同样补一条。`lib/card-ui/` 与 `anchor.ts` 覆盖率仍为 100%。

### Not changed, deliberately

- 不支持 CSS anchor 的宿主（含 happy-dom 测试）继续直接走 `place()` 的 JS 矩形分支，不经过自检：那里没有锚定可兑现，量一次矩形只会多一次布局读。
- 自检只在 `place()` 里跑一次（打开时与 `resize` 时），不挂 `ResizeObserver`：浮层尺寸变化由它自己的 `max-height` 与滚动兜住，为此加一个观察器会把每张设置卡的常驻开销抬上去。

## 0.2.7

设置卡浮层的定位与无障碍修正：下拉浮层回到触发器下方；说明浮层（InfoTip）改用同一套 CSS anchor 定位，补齐点击外部关闭与 toggletip 语义；数字字段改为失焦后报错；保存状态可被读屏播报。组件 API 与 JS 回退路径不变。

### Fixed

- **下拉浮层不再落到浏览器最左边**：`span-inline-start` 选中的是「行内起始列 + 中间列」，`position: fixed` 下该区域的起始边就是视口左边缘；配合 `justify-self:start`，浮层被钉在 x=0（1440px 视口实测触发器左边缘 860px、浮层左边缘 0）。改为 `span-inline-end`（中间列 + 行内结束列）后区域起点回到触发器的行内起始边，实测浮层左边缘与触发器重合、下方间距 6px。
- **越界翻转仍然正确**：触发器贴视口右侧时 `flip-inline` 把浮层改为右对齐（右边缘与触发器齐平），贴底部时 `flip-block` 仍在上方留 6px；`justify-self` / `margin-top` / `position-try-fallbacks` 保持原样。
- **说明浮层改用 CSS anchor 定位**：`InfoTip` 的浮层此前只靠 JS 矩形，缩放/平移会漂移，与下拉浮层不一致。现在按钮带 `anchor-name`、浮层带 `position-anchor` 与 `position-area: block-end span-inline-end`，并加 `width:max-content`（贴边时先按最大宽度量出盒子，才会真正触发 `flip-inline`，而不是被挤成一条窄柱）；实测默认下方左对齐留 8px、贴右侧翻到按钮左边并右边缘对齐、贴底部翻到上方留 8px。anchor 特性探测抽到 `lib/card-ui/anchor.ts`，下拉与说明浮层共用。
- **说明浮层支持点击外部关闭**：钉住后点击页面其它位置会收起（点浮层内部不关），补齐 WCAG 1.4.13 的 Dismissible；Esc 与再次点击按钮的行为不变。
- **说明按钮改用 toggletip 语义**：展开状态写 `aria-expanded`，并用 `aria-controls` 指向浮层；去掉会与按钮角色混淆的 `aria-describedby` 与表示钉住态的 `aria-pressed`。

### Changed

- **禁用态光标统一**：`.dsu-input:disabled` 的 `cursor` 从 `default` 改为 `not-allowed`，被禁用的文本框、数字框与下拉触发器与开关/按钮/选项给出同一种鼠标反馈；只改光标，不改变禁用逻辑。
- **数字字段改为失焦后报错**：输入过程中只清除旧错误，不再逐键展示越界/不合步长提示；`aria-invalid` 与错误消息的 `aria-describedby` 关联同样在失焦后才挂上，修正为合法值后立即清除。只影响展示时机，拒绝写入的逻辑不变。
- **保存条状态可播报**：状态文本加 `role="status"`，保存成功/失败与只读提示会进入读屏的礼貌播报队列。

### Tests

- `test/card-ui.test.ts` 钉住两条浮层的 `position-area` 方向与说明浮层的 `width:max-content`；新增说明浮层 `aria-expanded`/`aria-controls`、点击外部关闭、真实浏览器 anchor 分支（不写 JS 坐标）的用例；数字字段用例改为校验“输入中不报错、失焦后报错、修正后立即清除”。
- 运行期产物体积因新增 anchor 模块与浮层逻辑升到 33266 B，`test/dist-size.test.ts` 只按实际增量把预算从 33000 B 调到 34000 B（未重新套用 +25%）。

### Not changed, deliberately

- 不支持 CSS anchor 的宿主（含 happy-dom 测试）继续走 `place()` 的 JS 矩形回退。
- 下拉与说明浮层没有改用 Popover API：宿主 Chromium 的 `popover="hint"` 与 `interestfor` 尚未可用，仍由组件自己管理显示与关闭。

## 0.2.6

`./lib/tool-events` 的结算记录新增结构化失败身份 `error`，供消费方区分“审批被拒 / 派发前取消 / 已派发中止 / 普通失败”。这是附加字段；既有读取方、投影状态与发布面不变。

### Added

- **`ToolResultRecord.error`：结算事件的结构化失败身份。**
  官方 rc.2 起 `tool/result` 与 `tool/ptc-dispatch` 的 `data.error` 携带 `{ name, code, reason? }`（只允许出现在 `isError: true` 的结算旁）。记录视图现在把它交给消费方：`name` 与 `code` 必须都是非空字符串才认，半截形状按“没有身份”处理；`reason` 只收字符串，缺失或非字符串时字段不出现。字段本身始终存在（没有身份时为 `undefined`），与 `callId` 的表示方式一致。
- **消费场景**：`dsh-quality-gate` 用它决定“已派发后中止（`ABORTED`）的编辑是否仍需门禁核验”（写可能已落盘），而审批被拒与派发前取消不核验；`dsh-danger-guard` 明确只消费 `callId` / `isError` / `seq`，该字段不进它的投影状态，`stateVersion` 不变。

### Tests

- `test/tool-events.test.ts` 覆盖 `tool/result` 与 PTC 结算两条来源、`reason` 的存在/缺失/非字符串，以及缺 `name`、空 `name`、缺 `code`、空 `code`、非对象等半截形状（一律 `undefined`）。

### Not changed, deliberately

- `scanToolEvents` / `toolEventRowsOf` 的签名、`calls` 表与 `ToolCallRecord` 不变；新增字段只在 `results` 行上，而且只是读取位的扩展。
- 本包不持有投影或持久化状态：是否折叠 `error` 由消费方决定，因此没有 `stateVersion` 变更。

## 0.2.5

设置卡下拉浮层改用 CSS anchor 定位（抗缩放/平移）；宿主开发基线抬到 `0.2.2-rc.2`，支持窗口收到 `^0.2.2-rc.1`；新增两个 `./lib/*` 子路径，供消费方共用装饰器预转换与 Remote 标记。组件 API 不变；宿主窗口收窄为单条 `^0.2.2-rc.1`，钉在旧宿主线的消费方需同步宿主。

### Added

- **`./lib/decorator-lowering`：标准装饰器的预转换，构建与测试两条流水线共用。**
  官方 Typert Remote 只能用 TC39 标准装饰器声明，而 rolldown/oxc 不降级它——它把
  `@Remote("x")` 原样吐进产物（一段非法 JS，插件在宿主里加载失败而**构建报成功**），
  oxc 驱动的 vitest 更是连文件都加载不了（`SyntaxError`）。本模块跑一次 `tsc` 把单个
  文件编成 JS 交回流水线，导出 `needsDecoratorLowering` / `lowerStandardDecorators` /
  `rolldownDecorators` / `viteDecorators`。tsc 入口由**调用方解析后注入**——shared 不替
  消费方解析它自己没声明的依赖。原先只有 `dsh-danger-guard` 有一份 339 行的本地副本，
  现在它已删除并改从这里取。
- **`./lib/remote-marker`：`markRemote(prototype, methodName)`，`@Remote` 的程序化等价物。**
  源码不写装饰器语法的消费方（不需要预转换流水线）用它把同一枚描述符打到类原型上；
  实现就是按 TC39 `ClassMethodDecoratorContext` 的形状调同一个 decorator 函数。原先
  `dsh-zvec-grep` / `dsh-lesson-loop` / `dsh-scrapling` 各有一份逐字副本（前两份 md5 相同），
  现在它们改从这里取。`Remote` 是值导入，故本子路径的外部依赖落 **optional peer**，
  且**不进根 barrel**（根 barrel 的消费方里有不装 typert 的插件）。

### Changed

- **下拉浮层抗缩放定位**：`card-ui/select` 的触发器与浮层加 CSS anchor（`anchor-name` / `position-anchor` / `position-area` / `position-try-fallbacks`）。支持 CSS anchor 的浏览器（宿主 webview）里浮层由 `position-area` 真正贴住触发器，缩放/平移不漂，越界时由 `flip-block` / `flip-inline` 翻转；不支持处（happy-dom 测试）回退既有 JS 矩形定位。浮层 DOM 结构、键盘交互与组件导出不变。
- **宿主开发基线抬到 `0.2.2-rc.2`**：`devDependencies` 整组 `@deepseek-ai/dsh-*` 抬到 `0.2.2-rc.2`，并补上 rc.2 新增的 `@deepseek-ai/dsh-error`（`dsh-llm` 的精确 peer，`autoInstallPeers: false` 下须显式声明）。
- **支持窗口收到 `^0.2.2-rc.1`**：`engines.dsh` 与 `@deepseek-ai/dsh*` peer 由 `^0.2.1-rc.5 || ^0.2.2-alpha.3` 改为 `^0.2.2-rc.1`（单条 0.2.2 线）。devDependencies 仍精确钉版。
- **根 catalog 的工具链升级到最新**：`oxfmt` 0.78.0、`oxlint` 1.93.0、`oxlint-tsgolint` 7.0.2006、`rolldown` 1.3.2、`vite` 8.3.8；取值由根 `scripts/seed-root.mjs` 的 `TARGETS` 与根 `pnpm-workspace.yaml` 下发到十仓生成物，`package.json` 继续写 `catalog:`。其余第三方依赖已是 registry 上的最新版。宿主 `@deepseek-ai/*` 不跟随 `latest` 标签（它落后于本仓验证的 `0.2.2-rc.2`），保持 rc.2。

### Fixed

- **CSS anchor 定位不再只声明锚而缺少落位规则**：`position-anchor` 单独不会让浮层跟随触发器；补上 `position-area: block-end span-inline-start`（该值在 0.2.7 更正为 `span-inline-end`：起始列会把浮层钉到视口左边缘），特性探测也改为检查实际依赖的 `position-area`。
- **装饰器快速门槛不再漏判 `[` / `=` 后的装饰器**：`const C = [@dec class {}]` 与 `=/*c*/@dec class {}` 原先被判定为“没有装饰器”，原文直接进产物会得到非法 JS。判据扩到可开启类表达式的结构位置，并用 `maskNonCode` 先遮蔽注释与字符串；字符串里的 `@foo` 不再白跑一次 tsc。
- **声明说明符改写不再误伤注释与字面量类型**：`canonicalizeDeclarationSpecifiers` 先按等长遮蔽文本校验命中位置，JSDoc 示例与 `type P = 'from "./x.ts"'` 里的路径原样保留。
- **声明产物换入失败不再丢上一轮 `types/`**：旧目录先挪到备份再换入新目录，换入失败时恢复备份；恢复也失败时错误信息点名备份路径。Windows 的 rename 退避重试复用构建机械代码里的同一实现。
- **注释与文档对齐**：修正 README/README.zh-CN 里过时的 dev 钉版（rc.2）、peer 值导入说明、React 版本基线、barrel/模块登记规则、CI Node 矩阵，并补上 `remote-marker` / `decorator-lowering` 的模块表条目；删除 0.2.5 条目里并不存在的 `@deepseek-ai/schemastery` peer 声明。

## 0.2.4

### Added

- **`apply_patch` target parsing.** `./lib/tool-events` now exports `applyPatchTargetsOf` and `editPathsOf`. The first parses an `apply_patch` input with the official `@deepseek-ai/dsh-fs-patch` parser and returns ordered add/update/delete operations; the second expands all write targets, including both the source and destination of a move. Consumers no longer need a second, drift-prone patch grammar.

- **A client row of its own: `./client` and `./client-node`.** `package.json` declares `dsh.client` (`platform: "web"`, `immediately: true`). `lib/client-entry.ts` re-exports the card surface — the `card-ui` components plus `CARD_UI_CSS`, `diffTouched`, `claimApply`, `fieldOf`, `isRecord`, `errorText` — alongside the `name` + `apply` pair a Cordis row needs, so a consumer externalizes one specifier for the whole client face. `build-client.mjs` bundles that entry into `dist/client.js` as the `__ModuleLoader__` UMD row with `REACT_RUNTIME_MODULES` externalized; `build:client` exposes the step and `build` runs it last. `./client` answers the browser with `dist/client.js` and `node`/`import` with `dist/client-entry.js`, and `./client-node` names the ESM face directly for tests and type-aware Node consumers. `lib/plugin.ts` is the host-side counterpart — the barrel plus `name`/`apply` — and `main` with `exports["."].default` now resolve `dist/plugin.js`, so the loader can take this package as a row. `test/build-client.test.ts` pins the entry surface, that both `apply` functions are callable, and the UMD id/export shape; `test/index.test.ts` registers the two new entries as barrel-exempt; `test/publish-manifest.test.ts` requires `dsh.client`, `exports["./client"]` and `exports["."].default` to name the same row.

### Changed

- **`@deepseek-ai/dsh-fs-patch` is the one runtime dependency.** It is a stateless pure parser, so a duplicate copy cannot split module-level identity the way a host service package can. Shipping it keeps `apply_patch` parsing available on hosts inside the supported window that do not provide the package themselves. The publish-manifest contract still rejects every other `@deepseek-ai/*` entry under `dependencies`.
- **`config/vitest.base.ts` aliases the public client specifier to the Node face.** Under the shared baseline, `@jayyuen66/dsh-plugin-shared/client` now resolves to `@jayyuen66/dsh-plugin-shared/client-node`: the UMD row reads `window` at load time and throws when a Node test executes it, while the host still takes `exports["./client"].default`. This baseline is consumed by all eight plugin repositories, so their test-side resolution moves with it. The published config face measures 30064 B with the alias in it — past the previous 30000 B budget — so `CONFIG_BUDGET_BYTES` moves to 31000.
- **The client bundle is budgeted apart from the host runtime face.** `test/dist-size.test.ts` leaves `client.js` and `client-entry.js` out of the runtime total (32042 B measured against the 33000 B budget) and gives `dist/client.js` its own 54000 B budget (42938 B measured), because the host process never loads the browser row.
- **The dsh peer family, `engines.dsh` and the development baseline move onto the newer window.** The dsh peers and `engines.dsh` go from `^0.2.1-rc.3 || ^0.2.2-alpha.2` to `^0.2.1-rc.5 || ^0.2.2-alpha.3`, and `devDependencies` from `0.2.2-alpha.3` to `0.2.2-rc.1` — the same line the peer window's second comparator now reaches. Registry readings for the two lines: `@deepseek-ai/dsh@0.2.1-rc.5` asks `@deepseek-ai/cordis ~4.0.5` and `@deepseek-ai/schemastery ~3.18.5`; `@0.2.2-rc.1` asks `~4.1.0` and `~3.19.0`; `@deepseek-ai/dsh-tools@0.2.2-rc.1` declares the cordis peer `~4.1.0`. The cordis peer keeps `^4.0.5||^4.0.6-alpha.1` and reaches 4.1.0 through `^4.0.5`. `@deepseek-ai/cordis` in `devDependencies` moves `4.0.6-alpha.2` → `4.1.0`, a formal release, so the exact-pin patterns in `test/publish-manifest.test.ts` no longer require a prerelease tail — a range operator is still rejected, because building and testing against a drifting copy is not the same thing as declaring a window.
- **`engines.node` moves `>=22.12.0` → `>=24.9.0`**, the publish-side floor the plugin family shares. The requirement tables and the node badge in both READMEs follow.
- **CI runs one node per operating system.** The matrix was `os × node [22, 24]` with the macOS-22 combination excluded; it is now `os × node [24.9]` over ubuntu, windows and macOS, and the coverage-artifact condition, the type probe and `publish.yml` read the same 24.9. No leg any longer executes on a node this manifest rejects.
- **The npm-side probe of the published surface installs `rolldown` itself.** `./config/vitest.base` imports `vitest/config` at the top level; that engine lives in vite, and vite's native binding is an **optional platform dependency** of rolldown. The probe adds its dependencies in passes, and npm does not re-evaluate optional platform packages for a dependency that arrives after the lockfile is written (npm/cli#4828), so `@rolldown/binding-<platform>` was missing and the per-subpath walk stopped at `Cannot find native binding` — a message that reads like a missing export but describes the probe's own install shape. The step now promotes rolldown to a direct devDependency at the range the installed vite declares (it reads that range from the tree instead of copying a version into the workflow) and asserts the binding resolves before the walk runs. Both directions measured locally: with the platform package withheld, `./config/vitest.base` throws that same line; with the promotion, it loads.
- **The generated projection follows the root source.** `catalog`: `vitest` 5.0.5 → 5.1.0, `@vitest/coverage-v8` 5.0.5 → 5.1.0, `vite` 8.3.5 → 8.3.6, `oxlint` 1.90.0 → 1.91.0, `oxfmt` 0.75.0 → 0.76.0, `rolldown` 1.2.15 → 1.2.16, `eslint-plugin-regexp` 3.3.2 → 3.3.3. `overrides`: the whole `@deepseek-ai/dsh-*` family to 0.2.2-rc.1, `@deepseek-ai/cordis` 4.1.0, `@deepseek-ai/cosmokit` 1.9.0, `@deepseek-ai/schemastery` 3.19.0, the three cordis plugins to 1.1.0 / 1.1.0 / 1.2.0, and `minimatch` 11.0.1 → 11.0.4 (`zod` stays 4.6.7). The two comments that used to sit inside the `overrides` map are gone: `projectWorkspaceYaml` cannot re-emit them, and the root sync tests compare this projection byte for byte.
- **`pnpm-lock.yaml` is regenerated, because the projection and the new dependency have to reach it.** A lockfile that only follows `package.json` is not enough: the committed lock's `catalogs` block still named the pre-bump catalog (`@vitest/coverage-v8` 5.0.5, `eslint-plugin-regexp` 3.3.2, `oxfmt` 0.75.0, `oxlint` 1.90.0, `rolldown` 1.2.15, `vite` 8.3.5, `vitest` 5.0.5) and carried no entry for `@deepseek-ai/dsh-fs-patch` at all. A fresh checkout then stopped before any gate ran, on all three operating systems, at `ERR_PNPM_LOCKFILE_CONFIG_MISMATCH` — "Cannot proceed with the frozen installation. The current \"catalogs\" configuration doesn't match the value found in the lockfile". The lock is rewritten by `pnpm install --lockfile-only` inside this repository, which is the same resolution the standalone CI performs.

### Notes

- The workspace catalog must name 0.2.4 before consumers can resolve this release; until the version is on the registry, `sync --check` and the registry segment of the root tests report it as unsatisfiable. That is the release order, not a defect.
- `@deepseek-ai/dsh-fs-patch@0.2.2-rc.1` declares one peer, `@deepseek-ai/cordis: ~4.1.0`, which the development pin satisfies. The parser has no `0.2.1-rc.5` release (`npm view` answers 404) and `@deepseek-ai/dsh@0.2.1-rc.5` does not depend on it, which is why it ships with this package rather than being assumed from the host.

### How this release was verified

`pnpm run check` passes at 0.2.4, measured in this workspace: typecheck, oxlint with 0 warnings and 0 errors, the build stages (host, config, declarations, client), 27 test files with 446 tests, 100 % on all four coverage metrics, and `oxfmt --check` clean. The umbrella runner's output-noise table reported 0 findings for this leg.

The CI shape is reproduced apart from the development tree: the tracked files exported into an empty directory install with `pnpm@12.11.2 install --frozen-lockfile` — the version the workflow pins — and then run the same `pnpm run check` to the same totals (27 files, 446 tests, four metrics at 100 %). The npm-packed tarball installs in a clean directory with no peer conflict, and the publish surface imports subpath by subpath: 21 `.js` entries, 2 `.json` entries, 27 names on the root entry.

`npm view @jayyuen66/dsh-plugin-shared version` still answers 0.2.3, so 0.2.4 is unpublished and no consumer can resolve it yet.

## 0.2.3

0.2.2 is on the registry; this section covers the work since it. `exports`, the artifacts and the runtime modules are unchanged, so the release is a manifest, development-baseline and test-infrastructure change.

### Changed

- **The dsh peer family and `engines.dsh` name the whole support window again.** The dsh peers and `engines.dsh` moved from `^0.2.1-rc.3` to `^0.2.1-rc.3 || ^0.2.2-alpha.2`. A caret covers prereleases only inside its own `major.minor.patch` tuple, so the single rc range is false for `0.2.2-alpha.2`, `0.2.2-alpha.3` and `0.2.2-rc.1` under installer semantics, while the host's own comparison passes `includePrerelease: true` and accepts them. The union is therefore the install-side declaration; the load gate keeps reading the same string with `includePrerelease: true`. This reverses the single-line decision recorded in 0.2.2, which was taken because a mixed-line npm install resolved the required `@deepseek-ai/dsh-output-retention` to the alpha line while cordis came from the rc line and stopped at `ERESOLVE`. That npm shape remains a documented limitation when a consumer pins the older host line; pnpm resolves both lines and prints a peer warning. `test/publish-manifest.test.ts` keeps `engines.dsh`, the bare dsh peer and every dsh-family peer on one string.
- **The development baseline moved to `0.2.2-alpha.3` and cordis `4.0.6-alpha.2`.** All declared `@deepseek-ai/dsh-*` devDependencies move together; the uniform exact pins keep one nominal `dsh-session` type per tree. The cordis peer stays `^4.0.5||^4.0.6-alpha.1`: the `0.2.2-alpha.2` host line requires cordis `~4.0.6-alpha.1`, `0.2.2-alpha.3` requires `~4.0.6-alpha.2`, and the range also admits `4.1.0`. Raising the lower bound to alpha.2 would drop the alpha.2 host line, so the lower bound stays.
- **CI and publish pin pnpm to `12.11.2`.** `version: 12` let every run take the newest 12.x, while patch differences are observable in install-tree resolution; the value now comes from workflow-level `PNPM_VERSION`, matching the umbrella `packageManager` and the lockfile generation line. The codeql workflow also treats a fork PR's artifact upload failure as non-blocking: the GitHub token is read-only there, and codeql-action v4 throws after a warning, so the old workflow reported a red unrelated to code quality. Non-fork events still fail normally.
- **GitHub Actions pins moved to their latest releases.** `pnpm/action-setup` went from v6.0.10 to v6.1.1, `actions/download-artifact` from v7.0.0 to v8.0.2, and `github/codeql-action` from v4.39.1 to v4.39.2. The latter's artifact backend (`@actions/artifact` 6.3.1) matches `actions/upload-artifact` v7.0.2, and actionlint passes over all four workflows. The remaining pins were already the latest release: `actions/checkout` v7.0.1, `actions/setup-node` v7.1.0, `actions/upload-artifact` v7.0.2, `actions/attest` v4.2.2, `actions/dependency-review-action` v5.0.0 and `ossf/scorecard-action` v2.5.0.
- **The documentation now matches the manifest.** The cordis peer range was described as `^4.0.5||^4.0.6-alpha.2`; the manifest and its test pin `^4.0.5||^4.0.6-alpha.1`. The lower bound is deliberate (see above). The "no spaces around `||`" rule is scoped to the cordis peer, which is the one union written without spaces; the dsh-family window keeps spaces, and the install-matrix probe has read one specifier per line since 0.2.2 instead of splitting a whitespace-separated list.

### Fixed

- **The dev-only audit findings are cleared through root overrides.** `eslint-plugin-sonarjs` resolves `minimatch` 10.2.6, which carries the globparts amplification DoS advisory; the root override now pins `minimatch` 11.0.1, the first fixed release. The host devDependencies' transitive `zod` 4.4.3 is pinned to 4.6.7, the same line the umbrella root already uses. Minimatch 11 still ships a CommonJS build and the `Minimatch` class sonarjs calls, so lint and the full check stay green. `pnpm audit` reports zero vulnerabilities. The pins live in the root `PINNED_OVERRIDES` and in this repository's overrides, so a standalone install and Dependabot see the fixed tree too, not only the umbrella install.

### Added

- **A real-rolldown integration fixture.** `test/integration/fixture-build.integration.test.ts` runs the host and client build chains against a temporary package and asserts the structural properties the stub-based tests only assumed: a self-contained single file, externalized dependencies, generated headers and inlined JSON.
- **Property tests for the pure-function contracts.** `test/property/invariants.property.test.ts` uses `fast-check` (a development-only dependency) over the JSONL quota/suffix, surrogate-safe truncation, card diffs, error text and project-key grammars. Expectations come from the module contracts, not from the implementation.

### Notes

- The workspace catalog must name 0.2.3 before consumers can resolve this release; until the version is on the registry, `sync --check` and the registry segment of the root tests report it as unsatisfiable. That is the release order, not a defect.
- 0.2.2's single-line note remains an accurate record of that release. 0.2.3 supersedes the install-side decision; the declared support window is not narrower.
- `0.2.2-rc.1` sits inside the declared range, but it is not part of this release's verified baseline. The compile and test pins stay on `0.2.2-alpha.3`; moving to rc.1 is a separate round that must move the dev pins together and re-run the host parity and install checks. The range admitting a version is an install-gate fact, not a compatibility certification.

### How this release was verified

`pnpm run check` passes at 0.2.3: typecheck, oxlint with zero warnings/errors, build, 26 test files with 435 tests, 100 % on all four coverage metrics, and `oxfmt --check`. `pnpm audit` reports zero vulnerabilities with `minimatch` 11.0.1 and `zod` 4.6.7. `npm pack --dry-run --ignore-scripts` lists 55 files, all entry targets resolve inside `files`, and no `src/` or test file ships.

## 0.2.2

### Changed

- **The package-wide `syncWrites` option became the file-scoped `syncIoScopes`.** `syncWrites` merged its API names into the single `node/no-sync` setting at the top of the rule table, so registering `writeFileSync` or `rmSync` silenced every synchronous write in the consumer's package — `lib/` and `host.ts` included — while the option's own comment promised a declaration per use. Each `syncIoScopes` entry (`{ files, apis }`) now emits one override, so an exemption is in force only in the files it names. The generated override repeats the baseline read-only list, because oxlint replaces the whole setting for a rule inside an override (measured on oxlint 1.90: an override carrying only `ignores: ["readFileSync"]` made the baseline-exempted `existsSync` report again in that file) — listing only the extra names would hand those files a block of new errors. An entry with empty `files` or empty `apis` throws at load instead of emitting an override that never matches or exempts nothing. Scope overrides sit before a consumer's `extraOverrides`, so a repository can still narrow a named file further. The `node/no-sync` row of `OFF_JUSTIFICATIONS` points at `syncIoScopes`.

### Fixed

- **The install-matrix type probe hands npm one peer spec per argument.** It joined the `@deepseek-ai/*` peers its own declarations reference into a single space-separated string and split that string on whitespace before `npm install`, so a range carrying a union arrived as three arguments and npm answered `ETARGET: No matching version found for undefined@^0.2.2-alpha.2` (measured against the shipped list in a clean directory). The list is now one spec per line and is read line by line, so tokenising no longer depends on how a range is spelled. Union ranges in this manifest stay written without spaces around `||` — the cordis peer is one — so a spec remains a single whitespace-free token for any consumer that splits a spec list on blanks.
- **A clean `npm install` of this package no longer mixes two host lines.** Naming the whole support window in the peer table (`@deepseek-ai/dsh-*` and `engines.dsh` as `^0.2.1-rc.3||^0.2.2-alpha.2`) resolved the install-side complaint it was meant to answer but broke this repository's own install matrix: npm resolves each peer on its own, so the one required peer `@deepseek-ai/dsh-output-retention` landed on `0.2.2-alpha.2` — which requires cordis `~4.0.6-alpha.1` — while cordis resolved to `4.0.5`, the version the `0.2.1-rc.5` plugin group requires, and the install stopped at `ERESOLVE`. Reproduced with npm 11.19.1 against a packed 0.2.2 tarball in an empty directory; the same shape the runner reported. The peer family and `engines.dsh` therefore keep the single `^0.2.1-rc.3`, unchanged from 0.2.1. The declared window does not narrow with it: the host compares `engines.dsh` with `includePrerelease: true`, under which that range is true for `0.2.1-rc.3`, `0.2.1-rc.4`, `0.2.1-rc.5` and `0.2.2-alpha.2` (semver 7.8.5, measured) — the second comparator only changed what installers resolve, and what it changed was a conflict.

### Notes

- `exports`, the artifacts and the runtime modules are unchanged; the edit is confined to `./config/oxlint`'s options. Dropping an option is not a patch-level change under strict semver, and it is taken here because that option reaches only the eight repositories in this family, every one of which declares its synchronous exemptions through it: a repository still passing `syncWrites` fails its own typecheck, since `oxlint.config.ts` sits inside each repository's `tsconfig.json` `include`.
- The workspace catalog already names 0.2.2, so a consumer installing on its own — each repository's CI, and the workspace's `verify:published` — resolves this package from the registry and fails `ERR_PNPM_PACKAGE_NOT_FOUND` until 0.2.2 is published; `sync --check` reports the same range as unsatisfiable. Publishing first is also what makes the option change safe to consume: against an installed 0.2.1 a `syncIoScopes` declaration is an unknown option, so the files it names keep no exemption and start reporting `node/no-sync`.

## 0.2.1

### Added

- **Shared oxlint baseline now mounts three more JS plugins**: `eslint-plugin-regexp` (63 curated rules; 95 existing hits, 56 fixer-backed), `eslint-plugin-zod` (22 recommended rules with the `named` import syntax; 5 legacy `z.number().int()` migrations plus 5 explicit refine/custom error messages), and non-duplicate `@e18e/eslint-plugin` rules. `e18e/prefer-static-regex` is production-only (`lib/**`, `src/**`, `host.ts`, `cli-main.ts`); tests and scripts keep their inline regexes. The regexp/zod/e18e rule tables are snapshotted against the installed plugin rule sets, all four JS plugin entries are resolved lazily with the same caller-supplied-entry escape hatch as sonarjs, and `build-config.mjs` externalises all four plugin package names.
- **A compile-time parity check for the local PTC payloads**: `test/tool-events-host-parity.ts` asserts that the two interfaces declared in `lib/tool-events.ts` are mutually assignable with the development baseline's `@deepseek-ai/dsh-tool-executor-ptc/types`. The file intentionally carries no `it()` case: a type assertion wrapped in a runtime test still passes after the shape drifts, because types are erased. `pnpm typecheck` is the judge, and the file is outside `tsconfig.build.json`, so it never ships.

### Changed

- **The two PTC event payloads are declared in this package.** The host moved its `SessionEventMap` augmentation from `@deepseek-ai/dsh-tools/types` to `@deepseek-ai/dsh-tool-executor-ptc/types`: the new subpath does not exist on `0.2.1-rc.3` / `0.2.1-rc.4`, and the old one is gone on `0.2.2-alpha.2`, so no single re-export resolves across the supported window. `PtcDispatchStartEventData` / `PtcDispatchEventData` keep their names and fields; `lib/tool-events.ts` declares them locally and augments `SessionEventMap` itself. The local declarations reference `ToolCallId` (`@deepseek-ai/dsh-llm/brand`), `ContentBlock` (`@deepseek-ai/dsh-llm/types`) and `JsonValue` (`@deepseek-ai/dsh-util-values`); `@deepseek-ai/dsh-tool-executor-ptc` and `@deepseek-ai/dsh-util-values` join `devDependencies`. `dependencies` stays empty and `exports` is unchanged.
- **The dsh peer family now expresses the support window.** `@deepseek-ai/dsh-*` in `peerDependencies` moved from the exact `0.2.1-rc.3` to the same `^0.2.1-rc.3` range as the bare `@deepseek-ai/dsh` peer and `engines.dsh`. `devDependencies` stay exact and uniform at `0.2.2-alpha.2`, the line this repository compiles and tests against. `@deepseek-ai/cordis` stays exact at `4.0.6-alpha.1` in `devDependencies`; its peer range covers both host lines (see Fixed below). `test/publish-manifest.test.ts` checks the three separately: exact uniform development pins, dsh peer ranges equal to the bare peer, `engines.dsh` equal to that range, and the cordis peer covering both host lines.
- **Internal regular expressions moved to module scope** in `lib/project-key.ts`, `lib/jsonl.ts`, `lib/canonicalize-region-paths.ts` and `lib/build-client.ts`, and the `matchAll(...).map` spreads in `build-types-check.mjs` and two test helpers became `Array.from(matchAll(...), fn)`. No behavior change. The first group is what `e18e/prefer-static-regex` asks for on production paths; the second is `e18e/prefer-array-from-map`.

### Fixed

- **A clean npm install no longer fails with `ERESOLVE` on the rc host line.** The cordis peer was pinned to `4.0.6-alpha.1`, while `@deepseek-ai/dsh-output-retention` resolved from the `^0.2.1-rc.3` peer requires `~4.0.5`; the install matrix failed at `npm install <tarball>` without flags. The peer is now `^4.0.5||^4.0.6-alpha.1`, so one cordis version can satisfy both the rc and alpha lines. The range carries no spaces because the CI type probe splits the peer list on whitespace, and `test/publish-manifest.test.ts` pins it.

### Notes

- `exports` and the runtime surface are unchanged: 0.2.1 adds no subpath, so a consumer already declaring `^0.2.0` picks it up without a range edit. A profile that pins `0.2.1` can install it only after the version is on the registry.

## 0.2.0

### Added

- **Client settings-card UI kit (`./lib/card-ui`)**: `CardForm`, `Section`, `FieldGrid`, `StatusBar`, `Field`, `FieldLabel`, `InfoTip`, `ToggleField`, `NumberField`, `TextField`, `ListField`, `SelectField`, `SaveBar`, `splitHint`, and the `CARD_UI_CSS` stylesheet. The kit renders with `createElement` only, uses React 18 runtime APIs, and keeps the subpath out of the root barrel so host-side importers never resolve `react`. `react` is an optional peer dependency.
- The dropdown/help behaviours are covered by unit tests in `test/card-ui.test.ts`: hover/focus help with click-to-pin, a custom listbox with grouped options and keyboard navigation, dirty-only sticky save bar, and number fields that map cleared input to `undefined`.
- The help tooltip tracks hover, focus, and pinned independently, so a stale hide timer cannot close a focused or pinned tooltip; it follows the anchor while pinned and caps its size to the viewport. Field labels are programmatically associated with their controls, and hints are linked through `aria-describedby`.
- Number fields keep the in-progress draft when the parent echoes the value the field just emitted, normalize the draft on blur, and validate `step`. The select closes on Tab or focus-out, ignores scrolls inside its own menu, keeps the active option visible, and normalizes its active index when `options` or `disabled` change.

### Notes

- Consumers that lock this package below 0.2.0 cannot resolve `./lib/card-ui`; publish this version before raising a consumer's lower bound.

## 0.1.9

This section is one fix to the build module shipped in 0.1.8.

### Fixed

- **`collapseStorePaths` now collapses the <code>// </code> module-banner form, not only `//#region` lines** (`lib/build-client.ts`). When this package is installed from the registry, rolldown annotates the inlined dependency modules with `// node_modules/.pnpm/<name>@<version>_<peer-suffix>/node_modules/...` banners; the region-only rewrite left those untouched, and the whole-output leftover check then failed the consumer's client build on every clean install — the same steps a repository's CI runs (`pnpm install --frozen-lockfile` → `prepare`) and the workspace's `verify:published` rehearsal runs. A workspace-link install never produces a `.pnpm` segment, which is why every local check kept passing through the 0.1.8 release. The rewrite now recognises both comment forms — `//#region` markers and <code>// </code> banners, each keeping its own prefix — after backslash normalisation and with the same `../`-prefix allowance; the leftover check is unchanged, and an occurrence on a non-comment line still fails the build. Verified by re-running a consumer's client build inside a preserved registry-shaped install tree with the patched module: the build passes and the banners come out as `// node_modules/@jayyuen66/dsh-plugin-shared/dist/...` in registry installs and the same rewrite with `// ../dsh-plugin-shared/dist/...` relative banners in workspace-link installs — what is stable across install layouts is the rewrite, not the banner bytes themselves.

## 0.1.8

0.1.7 is the newest version on the registry, and this section covers everything in the working tree since it. The main item is the build-orchestration unification: the four new subpaths below absorb the build logic that the plugin repositories used to carry as diverging near-copies in their root `build-*.mjs` scripts, and the seven JavaScript plugin repositories move to thin configuration layers in the same round. Two smaller items are included: the license holder line is unified, and the host development line moves to `0.2.1-rc.3`.

### Added

- **Four build-orchestration subpaths: `./lib/build-artifacts`, `./lib/build-host`, `./lib/build-client`, `./lib/build-types`.** They hold the single implementation of what the repositories' build scripts previously duplicated: dependency-section externalisation (with a per-repository opt-out for optional dependencies — one repository deliberately inlines them, both readings have their grounds, so it is an explicit switch rather than a shared value), the single-entry-chunk output check, region-path normalization, pnpm store-path collapsing with a whole-output leftover check, the `window.__ModuleLoader__` shell assembly, the two-phase declaration rebuild (scratch directory, rewrite, atomic swap), and the atomic `.tmp/` scratch-dir writer with Windows rename retry. The per-repository facts stay in the repositories: entry tables and generated-file headers, minify, the decorator pre-transform, the react external baseline, and the package-name cross-checks are declared by each thin `build-*.mjs` — the client builder exposes them as a `verifyName` hook that runs against the built body and the package's own sources before the shell is assembled. `rolldown` and `typescript` are injected or resolved by the caller; this package declares no new dependency, peer or otherwise. The modules' products live under `dist/build/`, separate from the runtime modules, and the size check in this repository budgets them separately.

### Changed

- **The seven JavaScript plugin repositories build through the shared modules.** Every host, client and declaration artifact was verified byte-identical (sha256) to the pre-refactor output before the switch was accepted, including the minified, decorator-transformed pair. `build-utils.mjs` and its direct test file are gone from the repositories that had them; the behaviour they covered is tested here, with the repository's four-way coverage thresholds at 100 % on the new modules. `dsh-scrapling` has no JavaScript build layer and is unaffected. This package's own private build scripts stay private: they cannot import an export that does not exist on the registry yet, the bootstrap exception recorded in the workspace documents.
- **The license holder line reads `JayYuen666` (2026)**, aligned with the rest of the family.
- **The host development line is `0.2.1-rc.3`** (`@deepseek-ai/dsh` peer, `engines.dsh`, and the matching development pins) — the release line the family upgraded to in the same round.
- **Consumers' declared floor rises only after this version is on the registry.** Until then the workspace's import check reports the seven consumers as failing, and a fresh workspace install loses the workspace link to this package (the consumers lock the exact published floor, and a local 0.1.8 does not satisfy `0.1.7`). The recorded reading of both is "publish this package first, then raise the floor and re-project", not a defect. The README's version-floor section keeps applying once the floor moves: a profile override locking this package below 0.1.8 installs a copy without the `./lib/build-*` names the consumers' build scripts import.

## 0.1.7

0.1.6 is still the newest version on the registry, and this section covers everything in the working tree since it. Two groups of changes landed here: the delivery machinery around the package (workflow files, README, catalog floor — the first twelve entries below), and a review round that touched the library and the baseline configs themselves. `exports` is unchanged — no subpath was added, removed or renamed — but `lib/` and `config/` are not byte-identical to 0.1.6, so consumers that read fields on malicious objects, call `claimApply` flags, or lean on the vitest/oxlint baselines should read the entries below before moving. The eight consumers in this family were updated in the same round and their full checks pass against this tree.

### Changed

- **Every third-party action in the four workflow files is locked to a commit SHA** with the resolved version in the trailing comment (`actions/checkout`, `pnpm/action-setup`, `actions/setup-node`, `actions/upload-artifact`, `actions/download-artifact`, `actions/attest`, `actions/dependency-review-action`, `github/codeql-action`, `ossf/scorecard-action`). A tag can be moved by its owner; a workflow whose only job is to judge whether a change is safe must not itself be re-pointable. `actionlint` no longer comes from a mutable container tag either — the CI step downloads the upstream release tarball, checks it against a fixed SHA-256, and only then runs it.
- **Concurrency groups carry the event name** (`${{ github.workflow }}-${{ github.event_name }}-${{ github.ref }}`), and cancellation is limited to `push` and `pull_request`. The weekly upstream-check run and a push to `main` share `refs/heads/main`; grouping by ref alone let a push cancel the weekly run, which is the only signal for "did the host line move". The comment above the block in both `ci.yml` and `codeql.yml` records this.
- **The coverage upload runs under `if: always()`.** Uploading only on success meant the one artifact worth reading — the report from the run that failed — was the one never published. `if-no-files-found` is `warn`, not `error`: under `always()` the directory is absent whenever typecheck, lint or build fails first, and failing here would report a missing path over the real error and abort the remaining steps.
- **The run summary is the last step of the check job.** `${{ job.status }}` is evaluated when that step runs, so any judging step after it left the summary asserting `success` while the job went on to fail — a single conclusion that is wrong rather than merely absent.
- **The build-provenance attestation is a separate job**, conditional on `github.event_name != 'pull_request'`. `id-token` and `attestations` are job-level permissions: attaching them to the install job would hand a forked pull request the write capability regardless of any step-level `if`. The separate job declares `contents: read` + `id-token: write` + `attestations: write` + `artifact-metadata: write`, which is the full set the upstream action documents.
- **The install job holds `contents: read` only.** It runs `pnpm pack` and `npm install`, which execute `prepack` and dependency install scripts from the pull request's own tree; a token reachable from that tree is a token an installer script can read.
- **Every `actions/checkout` passes `persist-credentials: false`.** Nothing in these workflows runs a git write verb, while the steps after the checkout do run the repository's own install, build and test scripts — leaving the token in `.git/config` widened what those scripts could reach for no benefit.
- **The publish workflow never lets its npm credential leave the step that reads it.** The secret is masked with `::add-mask::` and used in place by each of the two steps that need it — the registry pre-check and the publish step — rather than being handed on through a step output. A step output is materialised as a file under the runner's temporary directory, and every later step in the same job can enumerate and read it, which leaves the reachability problem that the job environment had: `pnpm install --frozen-lockfile` and `pnpm run check` run code from the repository and its dependencies. What crosses steps now is one boolean — whether the pre-check found a usable static token. The publish step exports `NODE_AUTH_TOKEN` only when that boolean is true and the value is non-empty: exporting an empty string would fill the `${NODE_AUTH_TOKEN}` placeholder that `setup-node` writes into the npm config with nothing, so an OIDC-only run would go on to authenticate with an empty credential. The token check exits `0` when the secret is absent, so publishing over OIDC (the path the registry records as `GitHub Actions <npm-oidc-no-reply@github.com>`) is not blocked by it.
- **The publish job has `timeout-minutes: 45`** and keeps `concurrency: publish` with `cancel-in-progress: false`. Without the timeout a stuck install or check consumes the runner's default time limit with no signal; without the concurrency group two dispatches race on the same version.
- **`.github/dependabot.yml` no longer has an npm update block.** Catalog truth lives in the workspace root, and every other literal version in this manifest is locked by `pnpm-workspace.yaml`'s `overrides` — a Dependabot bump of those would be resolved back to the locked value, so the pull request would merge without changing the installed tree. The action block stays, and its groups now cover `github/codeql-action*` and `ossf/scorecard-action*`, which the previous patterns missed.
- **New README section: the shared version floor** (`README.md` / `README.zh-CN.md`). A consumer profile can lock this package with a pnpm `overrides` entry; locking it below the version that introduced a `./lib/...` subpath installs a copy without the names the consumer imports at run time, and the host then reports `N entries did not activate` with `does not provide an export named ...` — the package installs, never loads, and no per-repository CI run can see it. The section points readers at `exports` and this file before locking.
- **`catalog` for `@jayyuen66/dsh-plugin-shared` moves `^0.1.5` → `^0.1.6`**, the newest version the registry actually has; the previous floor named a version below the current one.
- **`config/vitest.base.ts` splits coverage overrides out of `test`.** The trailing `...test` spread let a consumer that only wanted to change one `coverage` reporter replace the whole block — the four-way 100 % thresholds and the exclusion list included — with nothing failing anywhere. Coverage overrides now go through a dedicated `coverage` option merged key by key, and `thresholds` itself is merged key by key, so relaxing one metric cannot delete the other three; `test.coverage` is rejected at load with a message pointing at the new option. `coverage.include` comes only from `coverageInclude` — the override option's shape has no `include` key at all, so the measured file set stays single-sourced. Test discovery widens to `test/**/*.{test,spec}.{ts,tsx,mts,cts}` (a pure superset; no current file in any consumer matches the added patterns), the coverage exclusion list gains `**/*.d.ts`, `**/test/**` and `**/node_modules/**`, and an empty or whitespace `coverageInclude` throws at load instead of silently measuring nothing while the thresholds keep passing.
- **`config/oxlint.base.ts` narrows the sonarjs fallback and exports the vitest rule snapshot.** The fallback now only skips resolution when the caller's own plugin entry actually resolves sonarjs; previously any caller-supplied `jsPlugins` entry silenced the failure, which resurfaced later as oxlint's own `Plugin 'sonarjs' not found` with none of the actionable message. `VITEST_ALL_RULES` is exported and a consistency test compares it against `oxlint --rules` at the installed version, so an upstream rule addition or removal fails the check instead of silently widening what the off-list covers. The case/spec file patterns are single-sourced, and the note that claimed `no-await-in-loop` was relaxed for scripts is corrected — that rule is on for both sides.
- **`lib/canonicalize-region-paths.ts` gains an exact-prefix mode: `canonicalizeRegionPaths(code, pkgDir, cwd?)`.** With `cwd` the two strippable prefixes are computed as `rel(cwd, pkgDir)` and `rel(cwd, parent(pkgDir))` instead of guessed by segment name, so a package-internal directory that happens to share the parent directory's — or the package's — name is no longer stripped away, and the result is the same bytes from any build directory. All twenty build call sites across the family pass `process.cwd()`. The two-argument form is unchanged. One shape has no lossless fix in a pure-string pass and is documented in the module header instead: a package-internal directory named after the package itself, built with cwd exactly the package's parent, produces canonical text that a re-run would strip once more. A shape guard also keeps multi-line template literals whose content happens to begin a line with <code>//#region </code> out of rewriting scope.
- **`lib/card-apply.ts` claims with a per-call symbol and restores what was there before.** The placeholder under the flag key is a fresh symbol per claim; cleanup removes it only when the key still holds that token and restores the previous property descriptor (or deletes the own property when there was none). A late disposer from a previous context can therefore neither clear a newer instance's flag — which used to let a third apply re-mount — nor leave a stale `true` blocking the next one. Flags are validated at load: an empty string or an `Object.prototype` member name throws instead of silently disabling the protection.
- **`lib/record.ts` reads never throw, and `Object.prototype` is not a service.** `fieldOf` and `hasMethods` are the capability checks consumers run against values from `ctx.get(...)`; a malicious getter or Proxy trap now yields `undefined` instead of letting its throw escape the check — `hasMethods({}, ["toString"])` and friends return `false`. Methods on classes and intermediate prototypes are still recognized; only the members that live on `Object.prototype` itself are refused.
- **`lib/errors.ts` follows from that: `isSettingsConflict`'s try/catch was dead code and is gone** — the never-throw guarantee now lives in `fieldOf` and is stated there. `errorText` also stops treating an owned empty string as "read a message": it falls through to `String(error)`, same reason as the empty-`message` fallback below it.
- **`lib/text.ts` treats sub-code-unit budgets as no budget at all.** `0 < minChars < 1`, NaN and non-positive values return the empty string — the same answer as `truncateEnd(text, 0)` — instead of `slice(-0.5)`'s whole string, which was exactly the truncation this function exists to enforce.
- **`lib/lesson-bus.ts` no longer leaks an async `onFailure` rejection, and settling failures no longer recurse.** `report()` now catches a rejection thrown asynchronously by an `onFailure` handler; the cleanup path that hides its own failures keeps its rejections to a log line instead of handing them back to `onFailure` — the failure came from the settling itself, so reporting it through the same channel would recurse.
- **`lib/card-diff.ts` compares by form semantics instead of `JSON.stringify`.** `null`, `undefined` and an absent key stay equal; objects compare key set plus every value, arrays length plus every element, and the leaves go through `Object.is` — so `NaN` equals `NaN`, `-0` does not equal `0`, and key order no longer decides equality.
- **`lib/project-key.ts` recognizes UNC share roots.** `\\server\share` — with or without the `\\?\` long-path prefix and the trailing backslash — is a root, not a two-segment relative path misclassified as one.
- **`lib/job-outcome.ts` handles the `kill()` promise and records `exitCode: null` completions as 0.** The official handle's `kill` returns `Promise<boolean>`; a synchronous try/catch only caught the throwing form, so a rejected promise escaped to the process-level unhandledRejection counter from a cleanup branch. `jobOutcomeOf` also writes `exit code: 0` when a completed process reports no exit code, matching the host's own `processOutcome` reading; consumers that project `proc.exitCode` are unaffected.
- **`lib/jsonl.ts` removes the whole leading blank run after a split, CRLF included.** The old `slice(1)` removed a single `\n` and never matched a `\r\n`-leading remainder, so a split landing inside a blank run could re-emit it.
- **`build-host.mjs` exports `facets`, and a consistency test now fixes all four hand-maintained lists.** The barrel member list, the `dist/index.d.ts` module list, the tsconfig include and `exports` used to be four copies; an inconsistency between them previously surfaced as "the barrel has it, the types don't". The test walks `lib/*.ts` against all of them. `build-shared.mjs` normalizes its extra names through `packageNameOf`, so subpath specifiers actually match what the manifest declares.
- **New in the build chain: `build-types-check.mjs`.** The chain now fails if any `dist/types` declaration still carries a relative `.ts`/`.mts`/`.cts` specifier — `rewriteRelativeImportExtensions` primarily rewrites JS output, and whether the declaration pass follows has been a per-version behaviour. The current output is clean; the check exists so a future compiler change cannot quietly regress it.
- **`.gitattributes` keeps `*.bat` and `*.cmd` on CRLF.** cmd.exe parses LF-only batch files unreliably (`goto :label`, parenthesised blocks); the repository currently has none, so this changes nothing today and protects the first one added.
- **The catalog toolchain line moves to the newest the registry has**: `oxlint` 1.89.0, `oxfmt` 0.74.0, `oxlint-tsgolint` 7.0.2005, `rolldown` 1.2.15 and `happy-dom` 21.0.4; every other entry (`vitest` 5.0.5, `@vitest/coverage-v8` 5.0.5, `typescript` 7.0.2, `vite` 8.3.5, `@types/*`, `eslint-plugin-sonarjs`) is already the latest. The bump is rendered from the workspace root truth and projected by `sync`, lockfiles regenerated per repository. `oxlint` 1.89 tightens two `unicorn` rules; the two hits in this package are mechanical (`String#replaceAll` for the two global-regex rewrites in `lib/canonicalize-region-paths.ts`), and its vitest rule set is unchanged from 1.88's — the snapshot test passing without an edit is the evidence for that claim. The catalog entry for this package stays `^0.1.6` until 0.1.7 is actually on the registry.
- **The vitest rule snapshot test strips `GITHUB_ACTIONS` from the child environment.** oxlint silences `--rules` output entirely under that flag — zero bytes on stdout, exit code 0 — and GitHub Actions injects it into every step, so the snapshot parsed an empty set on all six matrix legs while every local run (the variable absent) kept passing. The parsing subprocess now deletes the variable and forces the colour-off trio, per the repo's standing discipline for checks that match literals on subprocess output. Reproduced locally by exporting `GITHUB_ACTIONS=true`: the test fails before the fix and passes after.

### How this release was verified

`pnpm run check` passes: typecheck, `oxlint`, both builds, vitest at 100 % on all four coverage metrics, `oxfmt --check`. Every workflow file is clean under `actionlint` at the locked upstream version, run locally against the same arguments as the CI job; the fixed SHA-256 was computed from the downloaded release tarball and cross-checked byte for byte against the checksum file the upstream release publishes. Each mutation-checked claim above was re-run after the fix: deleting one locked SHA, restoring a step-level `if` on the attestation, and moving the summary back ahead of a judging step each failed the corresponding assertion, and the `persist-credentials` assertion walks every `actions/checkout` step rather than one named job.

For the library round: the full `pnpm run check` chain was re-run for this package and for all eight consumers against the linked working tree of this version — every repository passing, coverage thresholds included, both before and after the catalog bump (the bump's `oxlint` 1.89 tightening required mechanical fixes in four consumers, committed in their own trees). Mutation tests failed exactly their own assertions: the declaration-specifier check (a planted `.ts` specifier in a `dist/types` file), the coverage-merge behavior (each merge and rejection case in `test/vitest-base.test.ts`), the vitest rule snapshot (an emptied `oxlint --rules` output is a named failure, not a pass), the malicious-read fallback, and the per-claim symbol (a late disposer, a pre-existing flag value, and a throwing effect each have their own case). The consumer conformance changes that this round's requirements imposed — `dsh-ocr-review` maps a malicious `providers` getter into `namespace-unavailable` instead of `settings-failed`, and the two consumers that type their `claimApply` flags on `globalThis` widen the declaration to `boolean | symbol | undefined` — are committed in those repositories' own trees, not here.

## 0.1.6

### Removed

- **`parseToolArguments` / `toolArgumentsBad` are no longer exported.** The functions stay module-private behind `toolEventRowsOf`, whose records already carry normalized `arguments` and `badArguments`. Measured: grepping every `.ts`/`.tsx`/`.mjs` across all nine repositories returns no consumer outside this package's own source and tests. Semver disclosure as in 0.1.5: deleting an export is breaking, and under `0.x` a `^0.1.0` range admits this patch, so an outside consumer that imported either symbol must lock the previous version.

## 0.1.5

### Removed

- **`./lib/http` and `./lib/trust` are gone** (`sendJson` / `CROSS_ORIGIN_TEXT` / `isCrossOrigin` / `queryParam` / `checkCsrf` / `readBody` + `BodyRead` / `guardBody`; `requestTrust` / `guardTrust` / `trustRejectionText` / `TrustVerdict` / `TrustOptions` / `isNonLoopbackBindHost`), and with them the `@deepseek-ai/dsh-host-webserver` entry in both manifest tables — `lib/trust.ts` was its only importer, so the install footprint is now narrower than 0.1.4's. Why they can go: the family's settings-card data plane runs on the official Typert Remote, and its `/api` gateway owns authentication, the Host / DNS-rebinding / Origin checks and the body cap. Verified by search, not assumed: grepping every `.ts`/`.tsx`/`.mjs` in all nine repositories for `dsh-plugin-shared/lib/http` and `…/lib/trust` returns **no hit outside this package's own source and tests**, and no committed bundle imports either module. A plugin that still registers a raw `webServer` route must now write its own checks — deliberately, because the published package should not keep a second, divergent answer to "is this request allowed".
- **Semver disclosure.** Deleting a subpath is breaking for anyone who imports it, and under `0.x` a `^0.1.0` range admits 0.1.5, so an outside consumer picks the removal up without a range bump. The release still ships on the patch line for the reason recorded under 0.1.3 — the eight consumers in this family lock `^0.1.0` and import neither module, while cutting 0.2.0 would need eight coordinated range bumps to move an interface nobody uses. An external consumer that does want them must lock `0.1.4`.

### Added

- **Four modules pulled in from verbatim duplication across the siblings**, each under this package's admission rule (the same body in two or more places, checked by brace-matched function-body hashing rather than by eyeballing the name): `./lib/card-diff` → `diffTouched` (which touched fields really differ from a snapshot), `hasMethods` on `./lib/record` (checks a service's methods), `isSettingsConflict` on `./lib/errors` (recognises the host's settings-conflict pattern from `code` / `name`, so a cross-realm throw is still classified), and `killProc` + `KillableProcess` on `./lib/job-outcome`. Near-misses were **not** merged: `boolOf` had three different failure semantics per repo, the LRU family and `errorText`'s prototype-chain reads differ on purpose, and `cardStore` — reported as "identical in six places" — measured out as six different bodies (722/858/727/829/958/795 bytes).

### Changed

- **Host line `0.2.1-alpha.2` → `0.2.1-rc.2`**, in the four places that have to move together: `peerDependencies` (`@deepseek-ai/dsh` plus the six host type packages), the same family widened to ten entries in `devDependencies`, `engines.dsh`, and the `dsh-*` locked versions in `pnpm-workspace.yaml`'s `overrides` (measured: 86 of the 92 `@deepseek-ai/*` entries, every one at exactly `0.2.1-rc.2`). `engines.dsh` and the bare peer are **`^0.2.1-rc.2`**, not `>=0.2.1-rc.2`: a caret is what each repository's own release-time check can assert, and the host exact-checks literal `@deepseek-ai/dsh-*` peer versions, so the type declarations stay locked to exact versions. Editing only `package.json` is silently reverted by the resolver, which is why the overrides block exists.
- **`engines.node` `^22.19.0 \| >=24.0.0` → `>=22.12.0`**, the publish-side floor the nine packages now share (measured across all nine manifests). This is *not* the harness root's clause — the harness still declares `^22.19.0 || >=24.0.0` — so the READMEs say "the family's floor" instead of claiming agreement with upstream.
- **The cordis group moves onto formal releases**: `@deepseek-ai/cordis` `4.0.5-alpha.1` → `4.0.5`, `@deepseek-ai/cosmokit` `1.8.6-alpha.1` → `1.8.6`, `@deepseek-ai/schemastery` `3.18.5-alpha.1` → `3.18.5`, and the three cordis plugins `1.0.10-alpha.1` / `1.0.6-alpha.1` / `1.1.7-alpha.1` → `1.0.10` / `1.0.6` / `1.1.7`. The first three are the versions the harness `vendor/` tree itself carries (`vendor/cordis` 4.0.5, `vendor/cosmokit` 1.8.6, `vendor/schemastery` 3.18.5), so the family now locks one cordis, not two.
- **Catalog tooling to the registry heads this workspace resolves**: `vitest` and `@vitest/coverage-v8` `5.0.3` → `5.0.5`, `happy-dom` `20.14.6` → `21.0.3`, `oxlint` `1.87.0` → `1.88.0`, `oxfmt` `0.72.0` → `0.73.0`, `rolldown` `1.2.13` → `1.2.14`. `jsdom` is deleted as a dead key (no package in the workspace references it), and `@jayyuen66/dsh-plugin-shared` enters the catalog at `^0.1.5-rc` — the highest version the registry actually has; `^0.1.5` would satisfy nothing until this release lands and would break every repository's `--frozen-lockfile` CI.
- `pnpm-workspace.yaml` is now a **generated artifact**: its catalog values and its overrides values are projected from the workspace root truth, while the keys this repository owns locally (`autoInstallPeers`, the `allowBuilds` block and its comment, `minimumReleaseAge`, and the overrides key set) are preserved by the in-place projector. Change the versions in the root, then run `sync`; editing this file by hand is reverted on the next projection.
- **`@deepseek-ai/dsh-output-retention` is now declared `optional: false` in `peerDependenciesMeta` instead of left out.** Same resolution semantics — absent means required — but the choice is now written down, and a new check in `test/publish-manifest.test.ts` refuses any `peerDependencies` entry without an explicit `optional` statement. That check exists because the previous round added a peer for `lib/trust.ts` and never marked it optional: an unlisted peer is a **hard** requirement for npm 7+ consumers (`ERESOLVE`, not a warning), while every other check — typecheck, build, tests, exports parity — keeps passing through it. Mutation-checked: deleting one `optional: true` entry fails that test alone.
- `README.md` / `README.zh-CN.md`'s requirements rows, module tables and the `dist-tag` citation in `test/publish-manifest.test.ts` now state the `0.2.1-rc.2` line, and the counts that used to sit in them (module count, export count, peer count, "N sibling builds") are gone — a number restated in a document goes stale, the manifest does not.

### Not changed, deliberately

- **The tool-event scan layer does not account for the job events.** Re-checked at `rc.2`, not carried over: `@deepseek-ai/dsh-jobs@0.2.1-rc.2` still augments `SessionEventMap` with `job/registered` and `job/settled`. `lib/tool-events.ts` dispatches on `event.type === "tool/call"` etc. and returns `undefined` for anything else, with no exhaustive `switch` or `never` check to break, so those variants fall through as the non-tool events they are — a job's `status` is a job outcome, not a tool result, and adding it to the records would double-count the call that spawned it. No consumer asked for job rows.
- **`@deepseek-ai/dsh-llm`'s undeclared `@deepseek-ai/dsh-attachment` is still undeclared** at `rc.2` (its manifest lists `dsh-util-crypto`, `schemastery`, `zod`, `dsh-timeout`, `dsh-brand`, `dsh-util-values`, `dsh-typert-protocol`; its `lib/types/{content,types,index}.d.ts` still import `dsh-attachment`), so the upstream limitation the READMEs document is unchanged.
- **The one value import this package makes still resolves at run time**: `truncateWithoutSplittingSurrogatePair` from `@deepseek-ai/dsh-output-retention` reads back as a `function` from the installed `rc.2` copy. `tsc` catches a removed export, not one that is present in the declarations but missing from the JS, so this was checked by importing it.

### How this release was verified

`npm run check` (typecheck → `oxlint` → build → vitest at 100 % coverage on all four metrics → `oxfmt --check`) passes at `0.2.1-rc.2`. Both `.github/workflows/ci.yml` install jobs now read their subpath list from the published manifest's own `exports` instead of a second copy of it, partitioned by **target form**: `.js` targets are loaded as ESM, `.json` targets (`./config/tsconfig*.json`, which exist to be `extends`-ed by tsc) are loaded with `with { type: "json" }` and asserted to parse to an object, and any other form fails loudly instead of being skipped. Each failure class was mutation-checked against an installed tarball in a temp directory: a dangling `.js` target and a dangling `.json` target both exit non-zero, a module that exports nothing reports `./lib/empty 没有任何导出`, a `.json` entry holding `null` reports `… 不是 JSON 对象`, and an unknown target form reports `… 的目标形态不认识`.

## 0.1.5-rc

### Fixed

- **Duplicate `Origin` / `sec-fetch-site` headers are no longer treated as absent** (`lib/trust.ts`). `singleHeader` reduced any multi-valued header to `null`, and `null` is read as *absent* on both of those legs — so `sec-fetch-site: same-origin, cross-site` and `Origin: http://evil.test, http://a` both fell through to `trusted`. Reading a tri-state (`absent` / `single` / `duplicate`) fixes the inversion: duplicates now yield `cross-site` and `bad-origin` respectively, and `Host` (which already rejected them explicitly) is merged into the same reader. The previous behaviour was asserted by a test whose stated rationale — *"these two are not the trust source, missing them just falls back to the Host leg"* — holds only from the attacker's side: a client able to duplicate a header could equally omit it, and absent is accepted by design (see the local `node:http` API). It misses the **infrastructure** side, where a reverse proxy appending an `Origin`, or any upstream that duplicates a header, *downgrades* a request that `sec-fetch-site: cross-site` should have rejected. Header duplication is undecidable, so it is now rejected.
- **IPv4-mapped loopback is loopback on the `Host` leg too** (`lib/trust.ts`). `isLoopbackIPv6` has always classified `::ffff:127.0.0.1` as loopback, so `isNonLoopbackBindHost` reports `false` and the host serves loopback-only — but `isLoopbackHostname` accepted only `::1` and four decimal octets. A browser reaching that address sends `Host: [::ffff:7f00:1]:port` (WHATWG's canonical form), which the old code read as non-loopback: the server **binds, starts, and then 403s every request**. Fail-closed lockout rather than exposure, but a self-inflicted one. Both legs now share `MAPPED_LOOPBACK_PREFIX`, so they cannot diverge again. Mapped forms of *non*-loopback addresses (`::ffff:8.8.8.8`) are still rejected.

### Changed

- `resolveLocalePreference` (`lib/locale.ts`) reads `preference` through `Object.hasOwn` instead of a bare index. This is deliberately **opposite** to `fieldOf` in `lib/record.ts`, where the prototype-chain read is essential (cordis service methods are prototype members): this function reads a settings **value**, has no capability-checking use, and with the prototype read a single `Object.prototype.preference = "en"` flipped the UI language of every consuming plugin.

### Not changed, deliberately

- **`os.networkInterfaces()` is still read per request.** Caching it would make the address list unobservable at process scope, and `test/trust-ifaces.test.ts` fixes that fallback precisely by swapping a stub table per test. Caching saves one `getifaddrs` on a path that only runs when `servingNonLoopback` is true, and costs a test-only reset hook in production code.
- **A cross-site `GET` with neither `Sec-Fetch-Site` nor `Origin` is still admitted** (browsers below Safari 16.4 / Firefox 90 / Chrome 76). Requiring `Origin` would break every same-origin browser request, since those do not send it. The exposure is bounded: `sendJson` sets no `Access-Control-Allow-Origin`, so SOP blocks the response from being read, and the affected routes are side-effect-free.
- **HTTP/2 is still unguarded.** `:authority` carries no `host` header, so on an `http2` server the `Host` leg is skipped. Unreachable — the host webserver is `node:http` — and there is no Node API to read `:authority` as a `Host` equivalent.

## 0.1.4

### Changed

- **Host line `0.2.1-alpha.1` → `0.2.1-alpha.2`**, in all four places that have to move together: `peerDependencies`, the same seven in `devDependencies`, `engines.dsh` (`>=0.2.1-alpha.2`), and the `overrides` block in `pnpm-workspace.yaml` (86 `dsh-*` locked versions). Editing only `package.json` is silently reverted by the resolver — the reason that block exists. The cordis group stays: `@deepseek-ai/cordis` `4.0.5-alpha.1`, `@deepseek-ai/cosmokit` `1.8.6-alpha.1`, `@deepseek-ai/schemastery` `3.18.5-alpha.1` and the three cordis plugins are what alpha.2 itself declares (`dsh-tools@0.2.1-alpha.2` peers `cordis: ~4.0.5-alpha.1`), and they match the harness `vendor/` tree byte for byte.
- `dependencies` is still empty, and the install tree still holds **one** copy of every host package: the lockfile resolves 17 distinct `@deepseek-ai/*` names (this package's closure, not the 86 the `overrides` block can lock) and none of them to two versions.
- **Catalog tooling to the current registry heads**: `vitest` and `@vitest/coverage-v8` `5.0.2` → `5.0.3`, `vite` `8.3.1` → `8.3.4`, `rolldown` `1.2.11` → `1.2.13`, `oxlint` `1.86.0` → `1.87.0`, `oxfmt` `0.71.0` → `0.72.0`, `oxlint-tsgolint` `7.0.2003` → `7.0.2004`, `@types/node` `26.6.3` → `26.6.5`, and the two catalog rows this package does not install (`happy-dom` `20.14.6`, `jsdom` `30.1.2`) so a future `catalog:` reference cannot pull a stale one. `typescript` `7.0.2` and `eslint-plugin-sonarjs` `4.2.2` were already at head. `pnpm outdated` is empty after this.
- **`servingNonLoopback`'s documented derivation was wrong for this host, and is now a function.** `@deepseek-ai/dsh-host-webserver`'s `Config.host` went from the two-value union `'127.0.0.1' | '0.0.0.0'` to *any concrete local-interface IP literal*, and a wildcard bind (`0.0.0.0`, `::`, and the mapped forms) is now **rejected at load**. So the line every consumer copied from this package's JSDoc — `webServer.host === "0.0.0.0"` — is constant `false`: the non-loopback service behavior changed while the test still looked for the literal that can no longer be bound, and a plugin serving a real interface address rejects its own `Host` authority with `403 untrusted host authority` on every LAN request. Fail-closed, so no exposure — but the feature is gone, silently. `./lib/trust` now exports `isNonLoopbackBindHost(webServer.host)` for that derivation.
- `lib/trust.ts`'s header cited "官方那份 `isLoopbackHost`" for the widening it refuses to adopt. That is `@deepseek-ai/dsh-http-proxy`'s (which accepts `::`, `0.0.0.0` and `.localhost`); alpha.2 publishes a **different, same-named** `isLoopbackHost` on `dsh-host-webserver` for the bind side. Both citations are now named by package, because the two do opposite jobs and the short name no longer identifies one of them.

### Added

- **`isNonLoopbackBindHost(host)` in `./lib/trust`**: bind literal → the boolean `TrustOptions.servingNonLoopback` wants. Classifies 127/8, every spelling of `::1` (`::0.0.0.1`, the fully expanded form, `::1%lo`) and IPv4-mapped forms of 127/8 as loopback; everything else that is a literal — interface addresses, link-local with a zone, and the now-unbindable wildcards — as non-loopback. Spelling is normalized by WHATWG (`new URL`), not by hand, which is what makes `::0.0.0.1` and `::ffff:127.0.0.1` come out right without an address parser.
- **`@deepseek-ai/dsh-host-webserver` as a devDependency only** — it is not a peer and not a dependency, so the install footprint is unchanged. It exists so `test/trust.test.ts` can cross-check `isNonLoopbackBindHost` against the official `isLoopbackHost` over the literal table. `isLoopbackHost`/`isWildcardHost`/`normalizeBindAddress` only became public exports in alpha.2; before that the predicate was module-private, which is why this package had to state the rule in prose instead of checking it.

### Not changed, deliberately

- **No runtime import of the official predicate.** It lives in a host package this package does not otherwise touch; a value import would materialize a second `dsh-host-webserver` in the consumer's profile — the exact class of defect `0.1.3` removed from `dependencies`. The rule is re-implemented from `node:net` + WHATWG instead, and checked against the official one at *this* package's test time rather than at the consumer's run time.
- **`TrustOptions` keeps the boolean.** Accepting the bind string instead would have been a cleaner API but breaks nine call sites that already pass `servingNonLoopback`, for no change in what the check decides.
- **Non-literals stay `false`, opposite to the official `!isLoopbackHost`** (which returns `true` for `localhost`, since it only recognizes literals). The host's own config validation rejects non-literals before a plugin ever sees the value; if one arrives anyway, `false` narrows the set of accepted authorities rather than widening it. The divergence is asserted both directions in `test/trust.test.ts` so nobody "aligns" it away.
- **`PTC` `meta` is not surfaced.** alpha.2 adds optional `meta?: JsonValue` to `PtcDispatchEventData`, bringing a sub-call's settlement to parity with native `tool/result` (which has carried `meta` all along). `ToolResultRecord` reads the call-id and the success bit, which is all the check and the evidence chain branch on; adding a presentation field to the records would widen the published type for a consumer that does not exist yet.
- **Nothing else in the consumed interface moved.** Checked against the published declarations, alpha.1 vs alpha.2: `tool/call` and `tool/result` data shapes are byte-identical, `JobStatus`/`JobOutcome`/`ShellProcess` are unchanged (one `JobKindMap` comment and the removal of the `subagent` kind — neither reached here), `LOCALE_IDS` is still `['zh', 'en']`, and `truncateWithoutSplittingSurrogatePair` is unchanged — the only value import this package makes. `SESSION_FORMAT_VERSION` is still 4. Session did grow a `PluginRecord`/`PluginRecordMap`/`appendPluginRecord` vocabulary, but those are explicitly outside `SessionEventMap` and restricted to `packages/experimental/`, so `lib/tool-events.ts` sees nothing new.

## 0.1.3

### Changed

- **Breaking (install footprint): no `@deepseek-ai/*` left in `dependencies`.** The seven host packages move to `peerDependencies` (`@deepseek-ai/dsh-output-retention` required — it is the one value import, `truncateWithoutSplittingSurrogatePair` behind `truncateEnd`; the six type-only ones optional) plus the same seven in `devDependencies` so this repository still compiles and tests them. `dependencies` is now empty.
  - **Why this was a defect rather than a preference:** a consumer plugin is installed into a profile that runs pnpm with `nodeLinker: hoisted` and `autoInstallPeers: false`. Anything this package listed under `dependencies` was therefore written into the profile as a **real directory**, next to the copy the host process had already loaded. `@deepseek-ai/dsh-tools` keys its `TOOL_RUNTIME_SCHEDULER` with a plain `Symbol` (not `Symbol.for`), so symbol identity is per module instance: the host's `dsh-agent-loop` reads the `ToolRuntime` that was mounted from the duplicate using its own copy's symbol, receives `undefined`, and every native tool call throws `Cannot read properties of undefined (reading 'prepare')` — the entire profile loses its tools. This package's build, typecheck and coverage check all kept passing right up to that point, which is why the check now lives in `test/publish-manifest.test.ts`.
  - Measured in an isolated profile: installing a consumer that pulls shared `0.1.2` materialises fifteen `@deepseek-ai/*` directories and loads two distinct `dsh-tools` instances in one process; the same consumer against `0.1.3` materialises none and loads one.
  - Consumers that import a type-only module (`lib/job-outcome`, `lib/tool-events`, `lib/card-apply`, `lib/locale`) keep resolving those host types the way they already do — through their own declarations — because peers are not installed into a profile and optional peers no longer drag a second copy along.
- **`test/publish-manifest.test.ts` gains a manifest-level check** (`@deepseek-ai/* 一律不进 dependencies`) and the two version-shape assertions now read the peer ∪ dev union instead of `dependencies`. Without the check the failure is invisible from this repository: the artifact is correct, the host is not.
- `README.md` / `README.zh-CN.md` "Dependencies" rewritten. The previous text justified `dependencies` ("`dsh-output-retention` is a value import, so it must ship as a dependency") — the runtime need is real, the chosen table was not: host-provided runtime packages belong in `peerDependencies`. It also claimed `cordis` uses `~`; the manifest has locked it exactly since `0.1.2`, and the sentence now says so.

### Not changed, deliberately

- **The exact versions stay exact.** Only the table they live in moves. Loosening them to `^` would let a consumer's host type declarations drift to whatever the registry serves, which is the failure `0.1.2` fixed.
- **`@deepseek-ai/dsh-output-retention` is a required peer, not optional.** It is the only host package reached at runtime; a consumer whose host does not provide it should fail loudly at import rather than get `undefined` two frames inside `truncateEnd`.
- **The release line stays `0.1.x`:** this ships as 0.1.3 rather than 0.2.0, for the reason recorded under 0.1.1 — every sibling locks `^0.1.0`, which under `0.x` resolves to `>=0.1.0 <0.2.0`, so cutting 0.2.0 would need nine coordinated range bumps. Staying on the patch line is exactly what lets every consumer pick this fix up with no edit at all. The cost is that an install-footprint change arrives through a patch, as it did in 0.1.1 and 0.1.2.
- **The one consumer-facing failure is a missing type import.** A package that imported a type-only module (`lib/job-outcome`, `lib/tool-events`, `lib/card-apply`, `lib/locale`) and relied on shared to drag the host package into its own flat tree must now declare that host package itself. Under pnpm's isolated layout it already had to, because transitive dependencies are not importable there.

## 0.1.2

### Changed

- **Breaking (record shape):** `ToolCallRecord.name` is now `string`, and `scanToolEvents` / `toolEventRowsOf` drop a `tool/call` that carries no usable name (missing **or** empty) instead of emitting a row with `name: undefined`. The official type declares `name` required, but the session store cannot enforce it: `Session.append` only runs `snapshotJsonValue`, and the `validateSessionEventData` that follows documents that it "does not validate complete event payloads" and does not cover `tool/call` — measured: `append("tool/call", { arguments: "{}" })` succeeds. `name` is the grouping key (it is what `editPathOf`, the check-side `EDIT_TOOLS` list and every refPolicy check branch on), so a call without one cannot be classified. Consumers that read `call.name` as possibly-absent must now handle the call being absent from the row set instead. **The filter lives in the scan layer, not in each consumer** — three sibling packages were carrying three hand-copies of the same check. `callId` deliberately stays `string | undefined`: it has a real fallback value (`nc:<seq>`) and its own usability check, and the consumers' `noCallId` group wants exactly those rows.
- **Breaking (install footprint):** the host dependency line moves onto the alpha channel — every `@deepseek-ai/dsh-*` exact version `0.2.0-rc.2` → `0.2.1-alpha.1`, `cordis` `~4.0.4` → `4.0.5-alpha.1`, `schemastery` `3.18.4` → `3.18.5-alpha.1`, and the optional peer `@deepseek-ai/dsh` `^0.2.0-rc.2` → `^0.2.1-alpha.1`. **0.1.2 therefore installs only alongside an alpha host**; npm 7+ fails an unsatisfied peer rather than warning about it. The version is bumped in `pnpm-workspace.yaml`'s `overrides` as well as in `package.json` — the overrides block locks the whole `dsh-*` family, so a `package.json`-only edit is silently reverted by the resolver. `@deepseek-ai/dsh-invariants` is dropped from those overrides: it has no alpha release and the runtime invariant plugin is gone.
- **`MessagesCatalog` uses a homomorphic mapped type** (`Record<Locale, { readonly [K in keyof Messages]: string }>`) instead of the previous `Record`-shaped value domain, and `messagesFor` returns that same mapped type. Every consumer in the workspace declares its catalogue as an `interface Messages { readonly x: string }`, and an interface gets no implicit index signature — the intermediate `Record<string, string>` form failed to typecheck in all of them. The mapped type holds for interfaces and type aliases alike, and still rejects a non-string value (`test/type-guards.test.ts` checks both directions).
- The runtime bundle is built with `minify` now. `dist/*.js` drops from 35,020 to 10,345 bytes (−70.5%); `dist/config/oxlint.base.js` from 36,139 to 23,060.

### Fixed

- **`checkCsrf` no longer fails closed on a capitalised header name.** The header name is supplied by the caller (this package deliberately does not unify the siblings' historical names), while Node's `IncomingHttpHeaders` keys are always lower-case. A caller writing the specification-correct `X-Csrf-Token` never matched, so the endpoint returned 403 on every request — a failure whose symptom is far from its cause. Header lookup is now case-insensitive; the comparison is untouched, so the token must still match byte for byte and the outcome only moves from "wrongly rejected" to "judged normally".
- **`claimApply` releases its marker when `ctx.effect` throws.** The marker was set to `true` before the effect was registered; if registration failed, nothing would ever reset it and the protection degenerated from "refuse duplicates" into "never applies again" — with a full page reload as the only remedy. The marker is rolled back and the error still propagates.
- `lib/canonicalize-region-paths.ts` claimed it was **not** in `package.json`'s `exports`. It is, and nine sibling packages' `build-*.mjs` import it through that subpath: removing the entry on the strength of that comment would break every one of their builds while this package's own checks kept passing.

### Not changed, deliberately

- **`fieldOf` keeps reading through the prototype chain.** Making it own-property-only is the obvious tidy-up and it would be wrong: consumers use it for capability checks over cordis services, whose methods live on the prototype (`typeof fieldOf(settings, "describe") === "function"` in `quality-gate/host.ts:1267` and `lesson-loop/host.ts:266`; `hasMethods(fieldOf(value, "timer"), ["timeout"])` in `session-rescue/host.ts:502-504`; `typeof fieldOf(session, "snapshotEvents") === "function"` in `session-rescue/host.ts:565`). Switching to `Object.hasOwn` turns all of those to false and makes three packages stop recognising valid services — silently, with no error to trace. The hazard is documented at the declaration instead, so the next reader does not "fix" it.
- **`resolveLocale`'s accepted set stays a literal pair.** Deriving it from the official `LOCALE_IDS` would need a *value* import of a client package on the host side, which the module header already avoids for two other constants. Instead `test/locale.test.ts` asserts that every id in `LOCALE_IDS` is selectable, so the day the host adds a language the check fails and someone decides "support it" or "deliberately not" — instead of `resolveLocale` quietly never returning the new id while `MessagesCatalog` forces nine consumers to add a dictionary for it.
- `shrinkJsonlTail` keeps `0` and negative budgets shrinking to ≤ 2 lines, and keeps `NaN` / `+Infinity` returning the input untouched. "0 = never trim" is a trigger policy on the caller (`maxBytes > 0` before the call), not this function's semantics; making it so here would turn that promise into an illusion. The non-finite case is unreachable from both current consumers — one passes a fixed constant, the other normalises to 0 first — so the behavior is documented and asserted by a test rather than changed.

### Added

- **`test/dist-size.test.ts`**: a byte budget for the runtime and config bundles (13,000 and 30,000), so a regression that quietly grows the published footprint fails the check instead of shipping.
- **`test/setup-logs.ts` + `test/log-templates.ts`**: the runtime-log record list the other five packages in the workspace already had, wired through `setupFiles`. It takes over `console.*`, so the two `console.error` calls in `lib/` neither leak into the test report (each one prints a stack) nor go unaccounted for: every `[shared/*]` line must match a template fragment or the run fails. `trust.test.ts` drops its hand-rolled spy for the record list. `vitest`'s `silent` is not a substitute — it only hides, and a newly added log would still go unnoticed.
- **Module ↔ `exports` parity** in `test/publish-manifest.test.ts`, both directions. A new `lib/*.ts` without a subpath is unimportable by every consumer while the build keeps passing, because the build follows the builder's own `entries` array rather than the manifest; and a subpath left behind after a module is renamed or merged is an import that throws on arrival. `./lib/canonicalize-region-paths` — in `exports`, out of the barrel, and essential — is asserted by name.
- **A dependency-shape check**: every `dsh-*` dependency must be locked exactly (no `^` or `~`), and all of them must match the `dsh` peer's version. The registry's dist-tags are the reason: on `@deepseek-ai/dsh-session`, `latest` points at `0.0.1-rc.1` while the version actually in use is on `next`, so an unlocked `pnpm add` installs something far older than the host ABI. The same-version rule exists because two copies of `dsh-session` in one session make the nominal types (branded ids, projection state) stop recognising each other — and that surfaces at runtime as "unknown callId", never as a type error.

### Tests

- The suite grew from 190 to 226 cases across ten modules, filling gaps in seven directions: **security** (`trust` refuses twelve malicious `Host` glyph forms the file header names but never fixed — `user@` prefix, `%2e`, trailing dot, CRLF injection, IPv6 splicing, out-of-range port; `http` asserts `same-site` as cross-origin and the fail-open path for an endpoint that omits `csrf`); **boundary** (byte-exact `readBody` limits on both sides of the `=`, `shrinkJsonlTail`'s equal side and its trailing-newline line count, `truncateEnd` / `truncateStart` at zero, negative, `NaN` and `+Infinity`); **compatibility** (the official `truncateWithoutSplittingSurrogatePair` export still resolves at runtime — `tsc` catches a removed export, not one that is present in the declarations but missing from the JS; a cross-realm `isRecord`); **hidden risk** (a five-thousand-deep cause chain falls back to a placeholder instead of throwing a `RangeError` out of a `catch` block; a malicious `then` getter on a lesson-bus return value; `fieldOf`'s prototype reach); **accuracy** (`jsonl` is trimmed by UTF-8 bytes, not characters); **performance** (ten thousand tool events keep their row order with no reordering, and the nameless filter holds at that scale); **function** (`card-apply` had one test for fifty-six lines and now has six, covering flag granularity, the `=== true` occupancy test, marker reset, and the throw path).

## 0.1.1

### Changed

- **Removed `resultIsError`.** It had no consumer: the sibling packages process tool results through `toolEventRowsOf` / `scanToolEvents`, and `resultRecordOf` reads the success bit directly. Its three tests now go through `toolEventRowsOf`, so the behaviour they assert (message-level `isError`, the retired block-level shape staying a fail-open fingerprint) is still covered.
- `CROSS_ORIGIN_TEXT` is now exported from `./lib/http`. The browser side of the trust checks wrote its own copy of the same sentence; two literals for one rejection means one of them eventually diverges.
- `scanToolEvents` iterates with `entries()`, and the explicit `event !== undefined` guard is gone: `isRecord` already returns `false` for `undefined` and `null`, so the guard was redundant at runtime and only looked necessary because indexing produced a `| undefined` type.
- `canonicalizeRegionPaths` rewrites region markers with a single `replace` instead of `split`/`map`/`join`, which no longer builds two intermediate arrays over the whole bundle. `canonicalizeLine` lost its `startsWith` check because the regex already anchors on the line start.
- **`errorText` now returns more text; its name and signature are unchanged.** It went from a single `message` layer to the semantics of the official `@deepseek-ai/dsh-llm` `errorChain`: a cause chain renders as `outer: inner`, an `AggregateError` appends `[e1; e2]`, an empty message falls back to `Error.name`, a cross-realm `Error` yields its own `message` rather than `String()`'s `"Error: ..."`, and a malicious getter or `toString` renders as a placeholder instead of throwing out. Callers that regex the old text must re-check. The implementation stays local and dependency-free: the official symbol is exported from the `@deepseek-ai/dsh-llm` root, and bundling that root for a browser entry produces 160,105 bytes even with `moduleSideEffects: false` while leaving an unresolvable `node:module` in the artifact. The official client packages themselves never value-import that package.
- `editPathOf` returns a `kind`-discriminated `EditTarget` holding only `write` and `read-view`. `"skip"` was declared but never produced; it only pushed consumers into writing unreachable branches. When no path can be read the matching arm is still returned with `path` set to `undefined`.
- `isCrossOrigin`, `queryParam`, `checkCsrf`, `requestTrust` and `guardTrust` widened their first parameter from `IncomingMessage` to `HttpRequest`, so the partial-request shape the header helpers were written for is now actually usable by callers. `readBody` and `guardBody` still take `IncomingMessage`: they consume the request body and `PartialRequest` does not guarantee async iteration.
- Every field of `ToolCallRecord`, `ToolResultRecord` and `ToolEventRows` is now `readonly`, matching the rest of the package's exported interfaces — records that can be edited in place are no longer evidence.

### Not changed, deliberately

- `callRecordOf` / `resultRecordOf` keep their `let record` + single trailing return. Rewriting them into direct returns is *not* a simplification here: this package runs oxlint with `consistent-return` plus `treatUndefinedAsUnspecified`, which rejects mixing `return undefined` with value returns. The shape exists to satisfy that rule, not for style.
- `parseToolArguments` and `toolArgumentsBad` stay exported. They have no consumer today, but a consumer that builds the records itself (`toolEventRowsOf` users) must re-read the arguments fields; without them it would reimplement exactly the field reads this package exists to keep single-sourced.
- The release line stays `0.1.x`: this ships as 0.1.1 rather than 0.2.0. Removing `resultIsError` and changing `editPathOf`'s return shape would normally ask for 0.2.0, but every sibling package locks `^0.1.0`, which under `0.x` resolves to `>=0.1.0 <0.2.0` — cutting 0.2.0 means nine dependency-range bumps have to land in the same release. Staying on 0.1.x avoids that coupling, at the price of these breaking changes arriving through a patch bump; the failure is a typecheck error on the call site, not a runtime surprise.

### Fixed

- `deriveProjectKey`'s `sep` option selects the **whole** path-semantics arm now; `resolve` follows it instead of staying platform-native. The two were split, so on a Windows runner the POSIX arms joined separators with `/` while `path.resolve` handed back a `D:`-prefixed string: the asserted key literals drifted and one case named a key after the entire resolved path (`D:\a\my\proj-…`). Default behaviour is byte-identical on both platforms — POSIX resolves through `path.posix`, Windows through `path.win32`, which is what the platform module is anyway — so no existing key moves. Each case now declares which arm it judges, and the realpath stand-in that stripped the cwd prefix `path.resolve` had added (needed only because the arms were split) is gone.
- `sendJson` now serializes before writing headers. Previously a payload `JSON.stringify` rejected on (a circular reference, a `BigInt`) threw *after* `writeHead`, leaving the response open with headers already sent and `end()` never called: the client waited until timeout and the caller could no longer change the status code. The failure is now an ordinary synchronous throw with the response still writable.
- `settleLessonCall` treats function-thenables as awaitable. Missing them left a rejection with no handler, which surfaces as a process-level unhandled rejection — the one failure direction that is unsafe.
- `settleLessonCall` contains a throwing `onFailure` on both failure paths. It previously split into two behaviors: the synchronous path threw at the caller, the asynchronous path became an unhandled rejection. Both now log the error and stop it there, so the original failure is not masked.
- The trust module no longer cites a stale line number for the official `isTrustedApiRequest`. The cited coordinates pointed at unrelated code; the comment now names the module and symbol and explains the three reasons it cannot be imported (client package, `trustedHosts` is a private field, and the published tarball has no `src/`).

### Added

- `test/publish-manifest.test.ts` now scans the source files as well as the artifacts for dates and release-relative wording. The artifact pass cannot see comments, so a cleanup confined to it would be a one-off with no regression protection. Sibling-package identifiers stay forbidden in artifacts only — listing which cards already use a helper is useful documentation.
- `EditTarget`: the discriminated return type of `editPathOf`.

- `test/publish-manifest.test.ts`: a release-shape check. Every `exports` target must be inside what `files` ships, entries must point at build output rather than source, `publishConfig` must not carry entry fields, and shipped artifacts must not contain absolute paths, home-directory references, dates or sibling-package identifiers.
- `.github/workflows/ci.yml`: the quality checks on push and pull request, across a Node version matrix and on Windows, plus a clean-directory install matrix that packs, installs with no flags, imports every subpath and type-checks a small consumer import.
- `build-clean.mjs`, wired as `prebuild`, deletes `dist/` before each build so a renamed module cannot keep publishing its orphan artifact.
- `engines.node`, `sideEffects`, `homepage`, `bugs`, `keywords`.
- `CHANGELOG.md` and `README.zh-CN.md`.
- `lib/job-outcome` re-exports the official `JobOutcome` type so consumers can name it without restating its structure.
- `readBody` rejects a budget that is not a finite non-negative number with the new `BodyRead` reason `bad-budget`; `guardBody` answers it with HTTP 500 instead of reporting it as the client's fault.
- `deriveProjectKey` normalizes Windows path separators and routes a drive root to `default`. Both spellings of one Windows directory now share a key.
- `resolveSonarjsEntry`: the sonarjs JS-plugin entry is resolved lazily and fails with an actionable message instead of at import time.

### Changed (continued)

- **Breaking (published form):** `main` and `exports` now point at `dist/` only, and `publishConfig` keeps just `access`/`registry`. Previously the entry overrides lived in `publishConfig`, which pnpm merges onto the top level when publishing and npm does not — publishing with npm shipped a package whose fourteen entry points named files absent from the tarball.
- **Breaking (compat):** `BodyRead["reason"]` gained a third member, so consumers switching over it exhaustively get a compile error.
- **Breaking (Windows data):** the keys for Windows paths change shape; keys written before this release no longer match. POSIX keys are byte-for-byte unchanged.
- **Breaking (type declarations):** `Locale` is now an alias of the official `BuiltInLocaleId` rather than a hand-written `"zh" | "en"` union.
- `eslint-plugin-sonarjs`, `oxlint` and `vitest` are no longer `peerDependencies`. npm 7+ tries to satisfy optional peers too, and `oxlint`'s `peerOptional vite-plus` locks `vitest` to a version disjoint from `>=5.0.2`, which made a plain `npm install` of this package fail with `ERESOLVE`. The requirement moved to the README's `config/` section.
- The six official packages referenced only by published declarations are now declared as dependencies: an undeclared type import does not fail loudly, it silently turns public types into `any` (and resolves to nothing at all under pnpm's isolated layout).
- The `./config/*` passthrough in `exports` is replaced by explicit entries, so no arbitrary file under `config/` is reachable as a subpath.
- `files` no longer ships the raw `config/*.ts` sources; unpacked size drops accordingly.

### Fixed (continued)

- `deriveProjectKey` on a Windows-shaped path used to return the entire path as the trailing segment, because the tail was cut at `/` only.
- `readBody` treated a `NaN` or `Infinity` budget as no limit at all, since every comparison with `NaN` is false — the memory bound the module exists to provide was silently disabled.
- Importing `@jayyuen66/dsh-plugin-shared/config/oxlint` failed at module load when `eslint-plugin-sonarjs` was absent, despite the package being declared optional.

### Removed

- `peerDependencies` entries for the three toolchain packages, and the `./config/*` wildcard subpath.
