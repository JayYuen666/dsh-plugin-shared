/// <reference lib="dom" />
import { createElement } from "react";
import type { ReactElement } from "react";

/** 底部保存条：dirty 或越界时吸底，显示条数与失败原因。
 *
 *  `blocked` 与 `dirty` 是两件事，不是重复：`dirty` 是「已提交值之外还有草稿」，
 *  `blocked` 是「其中有的草稿过不了校验、写不进去」。把两者并成一个 `disabled` 会在两头各坏一半：
 *  - 把越界算进 `dirty` 的卡片：保存按钮亮着，点下去被调用方自己的早退挡掉，
 *    **界面上什么也不会发生**；
 *  - 只按真实改动算 `dirty` 的卡片：越界时两个按钮都灰着，而状态行正写着
 *    「先修正或撤销后再保存」——**撤销也是灰的**，用户唯一的出路是手动把数字改回合法值。
 *  所以：`blocked` 只拦保存、不拦撤销（撤销正是那条出路），并且越界本身也吸底（那条提示得看得见）。
 *
 *  `blocked === true` 时**必须**同时给出 `error`：本组件不知道这张卡把「越界」叫成什么
 *  （各仓的文案在各自的语言包里），拿不到就没有任何一句真话可写——状态行会退成
 *  「无未保存的修改」或「只读」，与灰掉的保存按钮直接矛盾。这种状态在本组件里没有
 *  正确表示，构造期直接抛错，而不是画一句自相矛盾的话。
 */
export function SaveBar(props: {
  dirty: boolean;
  busy: boolean;
  writable: boolean;
  /** 失败原因或越界说明；`blocked` 为真时必须非 `null`。 */
  error: string | null;
  /** 有字段越界、这批草稿写不进去。缺省 false（不传就是原来那套行为）。 */
  blocked?: boolean;
  saveLabel: string;
  savingLabel: string;
  revertLabel: string;
  dirtyLabel: string;
  cleanLabel: string;
  readOnlyLabel: string;
  onSave: () => void;
  onDiscard: () => void;
}): ReactElement {
  const blocked = props.blocked === true;
  if (blocked && props.error === null) {
    throw new TypeError("有字段越界时必须同时给出 error 文案：本组件不知道这张卡把越界叫什么，", {
      cause: { blocked },
    });
  }
  const locked = !props.writable || props.busy;
  // 撤销的门槛比保存低一档：只要还有东西可退（改动或越界草稿），它就是那条出路。
  const saveDisabled = locked || !props.dirty || blocked;
  const discardDisabled = locked || (!props.dirty && !blocked);
  // 状态字与计数胶囊是两件事，可以并存：胶囊说「改了几项」，状态字说「为什么还存不了/为什么没得存」。
  // 旧实现把两者写成互斥的一支（有胶囊就没有状态字），于是「改了东西但卡片是只读的」只剩一枚
  // 「已修改 N 项」、两个按钮同时灰着——界面上没有任何一句解释它为什么不给写。
  let status: string | null;
  if (props.error !== null) {
    status = props.error;
  } else if (!props.writable) {
    status = props.readOnlyLabel;
  } else if (props.dirty) {
    // 有改动、可写、没有错：胶囊已经说清，再补一句只是噪音。
    status = null;
  } else {
    // 干净且可写：说一句「没有未保存的修改」，比留空更像一个状态行。
    status = props.cleanLabel;
  }
  const left: ReactElement[] = [];
  if (props.dirty) {
    left.push(
      createElement(
        "span",
        { key: "pill", role: "status", className: "dsu-dirtyPill" },
        props.dirtyLabel,
      ),
    );
  }
  if (status !== null) {
    left.push(
      createElement(
        "span",
        {
          key: "status",
          role: "status",
          className: props.error === null ? "dsu-status" : "dsu-status dsu-statusError",
        },
        status,
      ),
    );
  }
  return createElement(
    "div",
    // 吸底判据：有改动**或**有越界。与 `props.dirty` 不是一回事，别在改这里时顺手换成入参。
    { className: "dsu-savebar", "data-dirty": props.dirty || blocked },
    createElement("div", { className: "dsu-saveInfo" }, ...left),
    createElement(
      "button",
      {
        type: "button",
        className: "dsu-btn dsu-btnSm",
        "data-field": "discard",
        disabled: discardDisabled,
        onClick: props.onDiscard,
      },
      props.revertLabel,
    ),
    createElement(
      "button",
      {
        type: "button",
        className: "dsu-btn dsu-btnSm dsu-btnPrimary",
        "data-field": "save",
        disabled: saveDisabled,
        onClick: props.onSave,
      },
      props.busy ? props.savingLabel : props.saveLabel,
    ),
  );
}
