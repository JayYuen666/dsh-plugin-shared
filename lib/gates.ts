// lib/gates.ts —— 门禁引擎的发布入口（./tool/gates）。
//
// 各仓 scripts/gates.mjs 只做三件事：解析仓根、注入 rolldown 的 parseAst、调 createGatesEntry。
// 引擎自身不依赖 rolldown / typescript（与 shared 的构建契约一致）。

export { gatesCli } from "./gates/cli.ts";

export {
  ALL_GATES,
  CLOSE_GATES,
  POST_GATES,
  PRE_GATES,
  REPORT_GATES,
  failedOf,
  gatesForMode,
  runGates,
} from "./gates/runner.ts";

export type { GatesOutcome } from "./gates/runner.ts";

// 两套豁免的判定入口：仓入口若要自己做预处理（例如在传 files 之前先剔夹具），
// 用的必须是与引擎内部同一份判据，否则「报告说免了、实际没免」会静默分叉。
export {
  applyWaiver,
  createWaiverLedger,
  fixturesNote,
  isFixture,
  splitFixtures,
  waiverUse,
  waiverUseIn,
  waivedAt,
  waivedNote,
} from "./gates/exempt.ts";

// 失效豁免判据：理由写了却一次没被用上的 gates-allow 会让 lint 门判红。
export {
  WAIVER_GATES,
  auditWaivers,
  waiversComplete,
  waiverAuditNote,
} from "./gates/waiver-audit.ts";

export type { WaiverAudit } from "./gates/waiver-audit.ts";

export {
  ALLOW_MARKER,
  allowWaived,
  allowWaivedIn,
  commentMarkerLines,
  waivedMarkerLine,
  waivedMarkerLineIn,
} from "./gates/text.ts";

// 已实测的检查器声明：把「某工具在这个版本下的 CLI 契约」固化成数据，
// 仓入口只挑需要的几枚装配进 lintChecks / formatChecks / typecheckChecks。
export {
  markdownlintConfigPath,
  presetMarkdownlint,
  presetMypy,
  presetOxlint,
  presetOxfmt,
  presetRuffCheck,
  presetRuffFormat,
  presetShellcheck,
  presetSvglint,
  presetSvgValidate,
  presetToml,
  presetTsc,
} from "./gates/presets.ts";

export type { PresetOptions } from "./gates/presets.ts";

// 现场取证：`record --live` 用它真起宿主、打探针并写下证据（证据不入库，CI 每格现场生成）。
export {
  PROBE_ID,
  PROBE_NAME,
  PROBE_PATH,
  PROFILE,
  defaultLauncher,
  launcherFrom,
  parseBootUrl,
  probeFiles,
  probeOnce,
  removeQuietly,
  resolveLiveOptions,
  runLive,
  saveEvidence,
} from "./gates/live.ts";

export type {
  EvidenceFields,
  HttpProbe,
  LiveLauncher,
  LiveOptions,
  LiveOutcome,
  SaveEvidenceResult,
} from "./gates/live.ts";

export type {
  BaselineEntry,
  BaselineFile,
  CheckSpec,
  ExecResult,
  GateContext,
  GateId,
  GateIssue,
  GatePhase,
  GateResult,
  GatesMode,
  GatesResolvedConfig,
  GatesSummary,
  GatesUserConfig,
  ParseAst,
  ProbeCase,
  UncheckedEntry,
  WaiverLedger,
} from "./gates/types.ts";
