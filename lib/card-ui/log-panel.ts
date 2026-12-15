import { createElement, useEffect, useMemo, useState } from "react";
import type { ReactElement, ReactNode } from "react";
import { StatusDot } from "./badge.ts";
import type { DotTone } from "./badge.ts";
import { hasContent } from "./empty.ts";

/** 日志面板头部的一个动作按钮。 */
export interface LogPanelAction {
  /**
   * 稳定身份：同一次挂载内必须唯一，跨渲染保持不变。
   *
   * 不能拿 `label` 顶替：内置复制动作点一次就把标签换成「已复制」，拿标签当身份等于每次
   * 点击都换一个实例，旧按钮连同键盘焦点一起被卸载。也不能拿数组下标顶替：动作按位置排列
   * 而外部动作可在前面插入，下标会跟着变。
   *
   * 内置复制动作（`copyText` + `copyLabel`）占用 `copy`，调用方不得复用这个 id。
   */
  readonly id: string;
  label: string;
  onClick: () => void;
}

/** 只在点击时碰的剪贴板面：不把 DOM 类型带进 Node 侧编译。 */
interface ClipboardLike {
  writeText?: (text: string) => Promise<void>;
}

/**
 * 取剪贴板面。
 * @returns 可用时返回，否则 undefined
 */
function clipboardOf(): ClipboardLike | undefined {
  return (globalThis as { navigator?: { clipboard?: ClipboardLike } }).navigator?.clipboard;
}

/** 行内语义色：只按日志行里明确的状态词着色，不做关键词装饰。 */
const LOG_LINE_CLASS = {
  ok: "dsu-logOk",
  warn: "dsu-logWarn",
  err: "dsu-logErr",
} as const;

/** 语义词表。命令型原文默认不启用，由调用方显式打开 `semanticLines`。 */
const LOG_ERR_LINE =
  /^\s*(?:error|errors|failed|failure|fatal|denied|refused)(?=[\s:–-]|$)|错误|失败|异常|拒绝/iu;
const LOG_WARN_LINE =
  /^\s*(?:warn|warning|warnings|skip|skipped|deprecated)(?=[\s:–-]|$)|警告|跳过|弃用|未完成|未就绪/iu;
const LOG_OK_LINE =
  /^\s*(?:ok|success|successful|successfully|done|completed|finished)(?=[\s:–-]|$)|完成|成功|已登记|已索引|就绪/iu;
const LOG_LINE_PREFIX = /^\s*(?:\[[^\]]*\]\s*)+/u;

/**
 * 一行日志的语气。宁可漏判也不把路径里的 `error` 当成失败：先剥掉行首时间戳/方括号，
 * 再看明确的词；仍保留任意位置的中文状态词（中文日志常写成「索引完成」）。
 * @param line - 单行原文
 * @returns 语气；没有可识别的状态词时为 undefined
 */
function logLineTone(line: string): keyof typeof LOG_LINE_CLASS | undefined {
  const body = line.replace(LOG_LINE_PREFIX, "");
  if (LOG_ERR_LINE.test(body)) {
    return "err";
  }
  if (LOG_WARN_LINE.test(body)) {
    return "warn";
  }
  return LOG_OK_LINE.test(body) ? "ok" : undefined;
}

/**
 * 把字符串正文按行包成语义色 span；非字符串 children 原样交给 React。
 * @param text - 整段日志原文
 * @returns 逐行节点的数组
 */
function semanticLogText(text: string): ReactNode {
  const nodes: ReactNode[] = [];
  for (const [index, line] of text.split("\n").entries()) {
    if (index > 0) {
      nodes.push("\n");
    }
    const tone = logLineTone(line);
    nodes.push(
      tone === undefined
        ? line
        : createElement(
            "span",
            { key: `log-line-${index}`, className: LOG_LINE_CLASS[tone] },
            line,
          ),
    );
  }
  return nodes;
}

/** 日志 / 输出面板：命令输出、作业日志、重建回执这一类等宽文本面。 */
export function LogPanel(props: {
  /** 头部说明（含时间、作业号等）；无头部内容时不渲染头部。 */
  label?: ReactNode;
  tone?: DotTone | undefined;
  actions?: readonly LogPanelAction[] | undefined;
  /** 对字符串正文按行做语义着色；命令型原文默认不启用，由日志类调用方显式打开。 */
  semanticLines?: boolean | undefined;
  /** 命令型输出：给了这两段就在头部生一个复制动作。 */
  copyText?: string | undefined;
  copyLabel?: string | undefined;
  copiedLabel?: string | undefined;
  children?: ReactNode;
}): ReactElement {
  const [copied, setCopied] = useState(false);
  // 复制对象换了（同一块面板被复用来展示另一段命令）就把「已复制」撤回：
  // 留着它等于对新命令谎报一个刚刚没发生过的动作。
  const { copyText } = props;
  useEffect(() => {
    setCopied(false);
  }, [copyText]);
  const copySource =
    props.copyText === undefined || props.copyLabel === undefined
      ? null
      : { text: props.copyText, label: props.copyLabel };
  const copyAction =
    copySource === null
      ? null
      : {
          id: "copy",
          label: copied ? (props.copiedLabel ?? copySource.label) : copySource.label,
          onClick: (): void => {
            const clipboard = clipboardOf();
            const write = clipboard?.writeText;
            // `clipboard === undefined` 不用单独判：`write` 就是从它派生的。
            if (write === undefined) {
              return;
            }
            void (async (): Promise<void> => {
              try {
                await write.call(clipboard, copySource.text);
                setCopied(true);
              } catch {
                // gates-allow: 剪贴板被拒绝时保持原标签，不谎报已复制
                // 剪贴板被浏览器拒绝时保持原标签：不谎报「已复制」。
              }
            })();
          },
        };
  const actions = [...(props.actions ?? []), ...(copyAction === null ? [] : [copyAction])];
  // 语义着色是整段 split + 逐行正则：日志可能上千行，而点一次复制就会重渲一次。
  // 按「原文 + 开关」记忆，无关状态变化不再重新分词。
  const semanticSource = typeof props.children === "string" ? props.children : null;
  const semantic = props.semanticLines === true;
  const painted = useMemo(
    () => (semantic && semanticSource !== null ? semanticLogText(semanticSource) : null),
    [semantic, semanticSource],
  );
  // 判据用 `hasContent` 而不是 `label !== undefined`：`label=""`（或纯空白、或 `[false]` 这类
  // React 渲染成空注释的节点）时，头部只剩一颗 8px 的灰点与两条 padding，是一条没有文字的横条。
  // 同一份判据 `EmptyState` 已在用，两处对齐。
  const hasHead = hasContent(props.label) || props.tone !== undefined || actions.length > 0;
  const head = hasHead
    ? createElement(
        "div",
        { className: "dsu-logHead" },
        createElement(StatusDot, { tone: props.tone }),
        props.label,
        actions.length > 0
          ? createElement(
              "span",
              { className: "dsu-logActions" },
              ...actions.map((action) =>
                createElement(
                  "button",
                  {
                    // 身份取动作自带的 `id`：`label` 会随点击变化，位置会被前插的外部动作顶走，
                    // 两者都不能当 key（详见 LogPanelAction.id）。
                    key: action.id,
                    type: "button",
                    className: "dsu-logAction",
                    onClick: action.onClick,
                  },
                  action.label,
                ),
              ),
            )
          : null,
      )
    : null;
  return createElement(
    "div",
    { className: "dsu-log" },
    head,
    createElement("pre", { className: "dsu-logBody" }, painted ?? props.children),
  );
}
