/** 设置卡统一组件与样式。客户端专用的子模块，不进入根 barrel。 */
export { CARD_UI_CSS } from "./card-ui/styles.ts";
export {
  CARD_UI_CSS_VERSION,
  CARD_UI_OVERRIDE_STYLE_ID,
  CARD_UI_STYLE_ID,
  ensureCardUiCss,
} from "./card-ui/style-tag.ts";
export type { CardUiDocument, CardUiStyleTag } from "./card-ui/style-tag.ts";
export { splitHint } from "./card-ui/hint.ts";
export { withInvalidField, useInvalidFields } from "./card-ui/invalid.ts";
export { useCardDraft } from "./card-ui/draft.ts";
export type { CardDraft, CardDraftOptions } from "./card-ui/draft.ts";
export type { InvalidFields } from "./card-ui/invalid.ts";
export { CardForm, FieldGrid, FieldTwoCol, Section, StatusBar } from "./card-ui/layout.ts";
export { Field, FieldLabel, InfoTip } from "./card-ui/field.ts";
export type { FieldBase, TipPlacement } from "./card-ui/field.ts";
export {
  ListField,
  NumberField,
  SecretField,
  TextField,
  SectionToggle,
  ToggleCell,
  ToggleField,
  ToggleGrid,
} from "./card-ui/inputs.ts";
export { SelectField } from "./card-ui/select.ts";
export type { SelectOption } from "./card-ui/select.ts";
export { SaveBar } from "./card-ui/save-bar.ts";
export { Badge, StatusDot } from "./card-ui/badge.ts";
export type { BadgeTone, DotTone } from "./card-ui/badge.ts";
export { Callout } from "./card-ui/callout.ts";
export type { CalloutTone } from "./card-ui/callout.ts";
export { KpiGrid, KpiTile } from "./card-ui/stats.ts";
export type { KpiDelta, KpiGridProps, KpiTileProps } from "./card-ui/stats.ts";
export { DataTable, Meter } from "./card-ui/table.ts";
export type { DataTableColumn, DataTableRow, MeterTone } from "./card-ui/table.ts";
export { ProgressBar } from "./card-ui/progress-bar.ts";
export type { ProgressBarProps } from "./card-ui/progress-bar.ts";
export { LogPanel } from "./card-ui/log-panel.ts";
export type { LogPanelAction } from "./card-ui/log-panel.ts";
export { Segmented } from "./card-ui/segmented.ts";
export type { SegmentedOption } from "./card-ui/segmented.ts";
export { EmptyState } from "./card-ui/empty.ts";
export { ToolRow, ToolRowGrid, ToolRowItem } from "./card-ui/tool-row.ts";
// id 分配器：消费方自建控件要接进同一套 id 体系（README 里当作对消费方可见的概念描述），
// 所以 `useDomId` 与底层的 `nextDomId` 都必须能从 barrel 取到。
export { nextDomId, useDomId } from "./card-ui/ids.ts";
// 空白判定与拼接：`trim() !== ""` 这条判空在九个消费仓里各写了一遍（15 处），
// 在这里收成唯一一份，避免「有的地方判空、有的地方只判 undefined」两种口径并存。
export { hasText, joinText } from "./card-ui/text.ts";
// 插槽判空（收 ReactNode）：调用方要把「这一位到底有没有内容」判在渲染之前时用它，
// 与 hasText 同一条「空白算没说」的口径，只是收窄方向相反。
export { hasContent } from "./card-ui/empty.ts";
export type { ToolRowValueTone } from "./card-ui/tool-row.ts";
