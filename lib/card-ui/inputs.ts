/// <reference lib="dom" />
import { createElement, useEffect, useRef, useState } from "react";
import { useDomId } from "./ids.ts";
import type { ReactElement, ReactNode } from "react";
import { Field, FieldLabel } from "./field.ts";
import { hasText, joinText } from "./text.ts";
import type { FieldBase } from "./field.ts";

const SWITCH_CLASS = "dsu-switch";

/** 十进制数字字面量：可带符号、可带小数（含 `1.`/`.5` 这类输入中途形态），不接受十六进制与指数。 */
const DECIMAL_LITERAL = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/u;

/**
 * 把数字框里的原始文本解析成数值，**首尾空白先剥掉**。
 *
 * 剥空白这一步不能省：判定「空不空」的 `hasText` 会 trim，而字面量正则不会——
 * 于是 `" 12"`（移动端输入法、粘贴、`autocomplete` 都可能带出来）一边「不算空」一边
 * 「不是十进制」，落进越界分支：用户看着一个合法的 12，标签行却报越界，值永远不提交。
 * 两边判据必须同源，这里就是那一个源。
 * @param raw - 输入框里的原始文本
 * @returns 数值；不是十进制字面量时回 `NaN`
 */
function parseDecimal(raw: string): number {
  return DECIMAL_LITERAL.test(raw.trim()) ? Number(raw.trim()) : Number.NaN;
}

/** 值是否被本字段接受：落在 [min,max] 内，且（给了 step 时）对齐到以 min 为起点的刻度。
 *
 *  提到模块级而不是写成组件内的闭包：它的判据只取决于入参与 min/max/step 三个 props，
 *  而写在组件里会让派生出 `invalid` 的 effect 依赖一个每轮新建的函数——依赖数组只能写
 *  props，于是 `react-hooks/exhaustive-deps` 必然判「漏了 accepts」，而真把它写进依赖又会
 *  每次渲染都重跑一次派生。
 * @param value - 待判的值
 * @param min - 下界（缺省不限）
 * @param max - 上界（缺省不限）
 * @param step - 刻度间距；缺省或非正数表示不校验步长
 * @returns 值是否被接受
 */
function acceptsValue(
  value: number,
  min: number | undefined,
  max: number | undefined,
  step: number | undefined,
): boolean {
  const lower = min ?? -Infinity;
  const upper = max ?? Infinity;
  if (!Number.isFinite(value) || value < lower || value > upper) {
    return false;
  }
  if (step === undefined || step <= 0) {
    return true;
  }
  const offset = (value - (min ?? 0)) / step;
  return Math.abs(offset - Math.round(offset)) < 1e-9;
}
/** 说明源的 id 拼装：有哪位接哪位，全无就回 `undefined`（而不是空串——空串 `aria-describedby`
 *  会被读屏当成「显式声明没有描述」，与「没声明」不是一回事）。六个字段组件共用这一处，
 *  免得某处漏掉 `-err` 时只在那个字段上出现无声的断链。 */
function describedIds(...ids: readonly (string | undefined)[]): string | undefined {
  const parts = ids.filter((id) => id !== undefined);
  return parts.length === 0 ? undefined : parts.join(" ");
}

/** 一处错误的各个出口：可见徽标（由 `Field` 画）、说明位、`aria-invalid`、`aria-errormessage`。 */
interface ErrorWiring {
  /** 交给 `Field` 的错误文案：它的存在即「标签行有徽标 + srOnly alert 节点」，是唯一真源。 */
  readonly invalidText: string | undefined;
  /** srOnly 错误节点的 id；没有错误时不画节点，IDREF 也就不该拼出来。 */
  readonly errorId: string | undefined;
  readonly invalid: boolean;
  readonly describedBy: (hintId: string | undefined) => string | undefined;
}

/**
 * 把「有没有错误、错误说什么」收成一条判据，所有出口都从它派生。
 *
 * 要在这里定死的两件事：
 *
 * ① `invalidText` 只进标签行与说明浮层（不占第三行，见 `Field` 的注释）；
 * ② 没有错误时**不拼** `${controlId}-err`。那个 srOnly 节点由 `Field` 按同一条文案决定
 *    画不画，拼出来就是一条指向不存在节点的 IDREF——读屏会静默丢弃，而 `aria-invalid`
 *    已经在说「这里没有错」，两者自相矛盾。
 *
 * 四个出口（`invalidText` / `errorId` / `aria-invalid` / `aria-errormessage` /
 * `aria-describedby`）必须一起走，不能各判各的：旧实现里 ToggleField / ToggleCell 用
 * `hasText(props.invalidText)` 判、NumberField 另用 `showError` 判，于是同一个组件族在
 * 「什么时候有错误」上给出两种答案。`aria-errormessage` 与 `aria-describedby` 都挂是
 * 刻意的：前者是聚焦时的首选通道，后者兜住「失焦后才显示错误」那条本套件真走的路径。
 * @param controlId - 控件 id
 * @param invalidText - 必填错误（合法值上不该有内容）
 * @returns 各出口
 */
function errorWiringOr(controlId: string, invalidText: string | undefined): ErrorWiring {
  const text = hasText(invalidText) ? invalidText : undefined;
  return {
    invalidText: text,
    errorId: text === undefined ? undefined : `${controlId}-err`,
    invalid: text !== undefined,
    describedBy: (hintId: string | undefined): string | undefined => {
      if (text !== undefined) {
        return describedIds(hintId, `${controlId}-err`);
      }
      return describedIds(hintId);
    },
  };
}

/** 说明位（hint/detail）是否真的说了话：`t()` 缺键会回空串，空串不该长出 IDREF 与 srOnly 节点。
 *
 *  刻意不从「草稿与已提交值不一致」再派生一条：视觉上被 `text-overflow` 截断的是框里的
 *  可视文本，而读屏读的是 `input.value` 本身、不做省略——为它多挂一个空 srOnly 节点，
 *  `aria-describedby` 就指向了一处什么都不说的说明源，比不挂更差。
 * @param props - 字段属性
 * @returns 说明位是否真的有内容
 */
function hasNote(props: FieldBase): boolean {
  return hasText(props.hint) || hasText(props.detail);
}

/** 开关行。 */
export function ToggleField(
  props: FieldBase & { checked: boolean; onChange: (next: boolean) => void },
): ReactElement {
  const controlId = useDomId("dsu-field");
  const hintId = hasNote(props) ? `${controlId}-hint` : undefined;
  const error = errorWiringOr(controlId, props.invalidText);
  const describedBy = error.describedBy(hintId);
  return createElement(
    Field,
    { ...props, controlId, invalidText: error.invalidText, layout: props.layout ?? "row" },
    createElement(
      "button",
      {
        type: "button",
        role: "switch",
        id: controlId,
        className: SWITCH_CLASS,
        "aria-checked": props.checked,
        "aria-describedby": describedBy,
        "aria-invalid": error.invalid || undefined,
        ...(error.errorId === undefined ? {} : { "aria-errormessage": error.errorId }),
        "data-field": props.field,
        disabled: props.disabled === true,
        onClick: () => {
          props.onChange(!props.checked);
        },
      },
      createElement("span", { className: "dsu-knob" }),
    ),
  );
}

/** 节级开关：只画开关本体，标签由 `aria-label` 承担。放在 `Section` 的 `toggle` 位，
 *  用于“整个小节的总开关”这一类语义；不占字段行。 */
export function SectionToggle(props: {
  field: string;
  label: string;
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
}): ReactElement {
  const controlId = useDomId("dsu-section-toggle");
  return createElement(
    "span",
    { className: "dsu-sectionToggle" },
    createElement("span", { className: "dsu-sectionToggleLabel" }, props.label),
    createElement(
      "button",
      {
        type: "button",
        role: "switch",
        id: controlId,
        className: SWITCH_CLASS,
        "aria-checked": props.checked,
        "aria-label": props.label,
        "data-field": props.field,
        disabled: props.disabled === true,
        onClick: () => {
          props.onChange(!props.checked);
        },
      },
      createElement("span", { className: "dsu-knob" }),
    ),
  );
}

/** 成组布尔项的紧凑双列栅格（设计稿 `.toggle-grid`）。 */
export function ToggleGrid(props: { children?: ReactNode }): ReactElement {
  return createElement("div", { className: "dsu-toggleGrid" }, props.children);
}

/** 紧凑布尔单元格：标签 + 说明按钮在左，开关在右；用于成组工具开关。 */
export function ToggleCell(
  props: FieldBase & { checked: boolean; onChange: (next: boolean) => void },
): ReactElement {
  const controlId = useDomId("dsu-field");
  const hintId = hasNote(props) ? `${controlId}-hint` : undefined;
  const error = errorWiringOr(controlId, props.invalidText);
  const tipDetail = joinText(props.detail, props.hint);
  const describedBy = error.describedBy(hintId);
  return createElement(
    "div",
    { className: "dsu-toggleCell" },
    createElement(
      "div",
      { className: "dsu-toggleMeta" },
      createElement(FieldLabel, {
        label: props.label,
        detail: tipDetail,
        compact: props.compact,
        controlId,
        invalidText: error.invalidText,
      }),
      hintId === undefined
        ? null
        : createElement(
            "span",
            { className: "dsu-srOnly", id: hintId },
            joinText(props.detail, props.hint),
          ),
      error.errorId === undefined
        ? null
        : createElement(
            "span",
            { className: "dsu-srOnly", id: error.errorId, role: "alert" },
            error.invalidText,
          ),
    ),
    createElement(
      "button",
      {
        type: "button",
        role: "switch",
        id: controlId,
        className: SWITCH_CLASS,
        "aria-checked": props.checked,
        "aria-describedby": describedBy,
        "aria-invalid": error.invalid || undefined,
        ...(error.errorId === undefined ? {} : { "aria-errormessage": error.errorId }),
        "data-field": props.field,
        disabled: props.disabled === true,
        onClick: () => {
          props.onChange(!props.checked);
        },
      },
      createElement("span", { className: "dsu-knob" }),
    ),
  );
}

/** 数字行：以显示单位读写，越界值不写入，失焦后才提示。 */
export function NumberField(
  props: FieldBase & {
    value: number | undefined;
    min?: number;
    max?: number;
    step?: number;
    unit?: string;
    placeholder?: string;
    invalidHint: string;
    /** 移动端数字键盘；小数步长默认 decimal，其余 numeric。 */
    inputMode?: "numeric" | "decimal";
    /**
     * 越界状态变化的通知。父卡片用它把「有字段非法」纳入保存门禁：
     * 越界草稿不会进入 `onChange`，只看草稿变化的话，保存会在有非法字段时照样提交别的字段。
     */
    onInvalidChange?: (invalid: boolean) => void;
    /**
     * 外部重置信号。保存/撤销后父卡片自增一次，把越界草稿与错误清回已提交值；
     * 没有它，父值没变时 `useEffect` 的「保留输入中的草稿」分支会把非法值一直留在框里。
     */
    resetToken?: number;
    onChange: (next: number | undefined) => void;
  },
): ReactElement {
  const text =
    typeof props.value === "number" && Number.isFinite(props.value) ? String(props.value) : "";
  const [draft, setDraft] = useState(text);
  const [invalid, setInvalid] = useState(false);
  const [showInvalid, setShowInvalid] = useState(false);
  // 聚焦标记：与 TextField/ListField 同一条契约——聚焦中不采纳外部值，失焦后草稿跟随父值。
  const [focused, setFocused] = useState(false);
  const lastEmitted = useRef<number | undefined>(undefined);
  const resetSeen = useRef(props.resetToken);
  const onInvalidChange = useRef(props.onInvalidChange);
  const controlId = useDomId("dsu-field");
  const hintId = hasNote(props) ? `${controlId}-hint` : undefined;
  const showError = invalid && showInvalid;
  const error = errorWiringOr(controlId, showError ? props.invalidHint : undefined);
  const describedBy = error.describedBy(hintId);
  const inputMode =
    props.inputMode ?? (props.step !== undefined && props.step < 1 ? "decimal" : "numeric");

  useEffect(() => {
    onInvalidChange.current = props.onInvalidChange;
  }, [props.onInvalidChange]);

  useEffect(() => {
    onInvalidChange.current?.(invalid);
  }, [invalid]);

  // 上报用的是**闭包**，而那个闭包捕获了它自己那一轮的 `field`。所以「收回旧键」必须用
  // **旧闭包**：`onInvalidChange` 那只 ref 每轮都同步成新回调，等改名之后再拿它补救，
  // 报出去的是新键，旧键会永久留在父卡片的 `invalid.fields` 里 —— 那张卡从此保存不了，
  // 界面上还没有任何东西指向成因（实例没重挂载，卸载 cleanup 也不会跑）。
  // 这里单独留一份「上次上报用的闭包 + 它绑的键」，改名时先用旧闭包收回、再用新闭包补报现状
  // （改名本身不会让 `invalid` 变，`[invalid]` 那条 effect 不会重跑）。
  const lastReport = useRef<{
    readonly field: string | undefined;
    readonly report: ((invalid: boolean) => void) | undefined;
  }>({ field: props.field, report: props.onInvalidChange });
  useEffect(() => {
    const previous = lastReport.current;
    if (previous.field === props.field) {
      lastReport.current = { field: props.field, report: props.onInvalidChange };
      return;
    }
    // 旧键收回：拿**上一次那份闭包**撤销。这里不再判 `previous.field !== undefined`——
    // 上报键是调用方在 `onInvalidChange` 闭包里绑的，`field` 只是同一格的对外名字；
    // 名字缺席时那次撤销在父层是 no-op（`withInvalidField` 对「本来就没有的键」原样返回），
    // 判它反而多出一条永远走不到的支路。
    previous.report?.(false);
    lastReport.current = { field: props.field, report: props.onInvalidChange };
    // 走 ref 而不是 `props.onInvalidChange`：ref 由上面那条 effect 先行同步，两者同一份回调，
    // 但直接读 prop 会让这条 effect 多依赖整个 `props`（对象每轮都是新的，等于每轮都跑）。
    onInvalidChange.current?.(invalid);
  }, [props.field, props.onInvalidChange, invalid]);

  // 卸载时把「有非法字段」这一位收回 false。父卡片的保存门禁是 `invalidFields.size > 0`，
  // 而卸载（切小节、收起条件字段、换 tab）走的是 React 摘节点，不触发任何 onChange——
  // 于是一个越界过的字段消失之后，那张卡片会永久保存不了，页面上还没有任何东西指向成因。
  // 依赖数组刻意留空：cleanup 取的是卸载那一刻的 ref 值（当时键与闭包仍然是配套的）。
  useEffect(
    () => () => {
      lastReport.current.report?.(false);
    },
    [],
  );

  useEffect(() => {
    if (resetSeen.current === props.resetToken) {
      return;
    }
    resetSeen.current = props.resetToken;
    lastEmitted.current = props.value;
    setDraft(text);
    // `invalid` 刻意不在这里归零，只收起错误徽标。归零会漏出两个错：
    // ① 派生 effect 的依赖是 `[draft, min, max, step]`，重置后草稿与约束都没变时它不重跑，
    //    越界位就永久停在 false——框里仍是 150、上限仍是 100，保存门禁却被打开了；
    // ② 它会先发一次 false 再由派生翻回 true，父卡片的 `invalidFields` 多吃一跳。
    // 草稿真变了的时候依赖也变了，派生 effect 自然会重算。
    setShowInvalid(false);
  }, [props.resetToken, props.value, text]);

  useEffect(() => {
    // 本次输入已经把这个值写给父组件；父组件回写同值时保留草稿，
    // 否则 "1." / "01" 会在输入过程中被 String(value) 立刻改写。
    if (props.value === lastEmitted.current) {
      return;
    }
    // 聚焦中不采纳外部值：父层快照在输入中途被外部刷新（另一客户端/宿主推送）时，
    // 不能把正在输入的草稿覆盖掉——尤其越界草稿不会发射 onChange，父值与草稿本就脱节。
    // 失焦后跟随父值，与未聚焦字段的受控语义一致。
    if (focused) {
      return;
    }
    lastEmitted.current = props.value;
    setDraft(text);
    setInvalid(false);
    setShowInvalid(false);
  }, [props.value, text, focused]);

  // `invalid` 必须从「当前 draft × 当前 min/max/step」派生，不能只在输入事件里推：
  //   · 挂载时外部 value 本就超范围 → 从来没人触发 change，父卡片收不到越界、保存门禁是开的；
  //   · 运行中把 max 从 100 放宽到 200 → 框里的 150 已经合法，但 invalid 仍是 true，保存被永久封死。
  // 放在 accepts 之后（effect 体在渲染完成后才跑，闭包看得到它）。
  useEffect(() => {
    // 「草稿是不是空的」与其它字段同一条判据：空串与纯空白都算没填。
    if (!hasText(draft)) {
      setInvalid(false);
      return;
    }
    setInvalid(!acceptsValue(parseDecimal(draft), props.min, props.max, props.step));
  }, [draft, props.min, props.max, props.step]);

  const change = (next: string): void => {
    // 输入过程中只清错误，不提前报错；越界/不合步长在失焦时再展示（forms 指南的校验时机）。
    setShowInvalid(false);
    setDraft(next);
    // 空白按「清空」处理，不是 `Number(" ") === 0`：否则用户敲一个空格，配置里就被静默写成 0，
    // 而输入框看起来仍是空的——用户从没输入过这个值。归一化到 undefined：否则 draft「 」
    // 与 emitted 的 undefined 对不上，失焦那一支永远不采纳父值（父值是 undefined 时看不出，
    // 父值仍是上一次提交的 12 时就会一直僵在空格上）。
    if (!hasText(next)) {
      setInvalid(false);
      lastEmitted.current = undefined;
      props.onChange(undefined);
      return;
    }
    // 只认十进制写法：`Number("0x1A")` 是 26、`Number("1e3")` 是 1000，都能过 `Number.isFinite`，
    // 但用户在数字框里写 `0x1A` 的意图不可能是 26，而 `1e3` 与配置里的 1000 也对不上账。
    const value = parseDecimal(next);
    if (acceptsValue(value, props.min, props.max, props.step)) {
      setInvalid(false);
      lastEmitted.current = value;
      props.onChange(value);
      return;
    }
    setInvalid(true);
  };

  const normalize = (): void => {
    // 空白草稿一律落成空串：清空动作本身保留用户敲下的原样（打字途中不能把它抹掉），
    // 而失焦时 `"   "` 这种形态留着只有一个后果——框里看着是空的、`value` 里是空格，
    // 下一次同步时 `props.value === lastEmitted.current` 又要多绕一圈。空串本身保留：
    // 那是「我要清掉这个值」的表态，不该被父层的旧值顶回来。
    if (!hasText(draft)) {
      setDraft("");
      return;
    }
    // 越界草稿留着让用户自己改。
    if (invalid) {
      return;
    }
    // 可解析的草稿写成规范形态（去掉首尾空白、`01` → `1`、`1.` → `1`）。
    setDraft(String(parseDecimal(draft)));
  };

  const blur = (): void => {
    setShowInvalid(invalid);
    normalize();
  };

  return createElement(
    Field,
    // `invalidText` 必须显式覆写：`{...props}` 会带上调用方传的 invalidText，那是「一直存在的错误」，
    // 而 NumberField 的错误只在失焦后展示（showError），两者叠加会留下常驻徽标。
    { ...props, controlId, invalidText: error.invalidText },
    createElement(
      "div",
      { className: "dsu-numberWrap" },
      createElement(
        "div",
        { className: "dsu-number" },
        createElement("input", {
          className: props.unit === undefined ? "dsu-input" : "dsu-input dsu-inputWithUnit",
          type: "text",
          inputMode,
          autoComplete: "off",
          spellCheck: false,
          id: controlId,
          value: draft,
          placeholder: props.placeholder,
          "aria-invalid": error.invalid || undefined,
          ...(error.errorId === undefined ? {} : { "aria-errormessage": error.errorId }),
          "aria-describedby": describedBy,
          "data-field": props.field,
          disabled: props.disabled === true,
          onChange: (event: { target: { value: string } }) => {
            change(event.target.value);
          },
          onFocus: () => {
            setFocused(true);
          },
          onBlur: () => {
            setFocused(false);
            blur();
          },
        }),
        props.unit === undefined
          ? null
          : createElement("span", { className: "dsu-unit" }, props.unit),
      ),
    ),
  );
}

/** 单行/多行文本。 */
export function TextField(
  props: FieldBase & {
    value: string;
    placeholder?: string;
    multiline?: boolean;
    monospace?: boolean;
    onChange: (next: string) => void;
  },
): ReactElement {
  const [draft, setDraft] = useState(props.value);
  const [focused, setFocused] = useState(false);
  const controlId = useDomId("dsu-field");
  const hintId = hasNote(props) ? `${controlId}-hint` : undefined;
  const error = errorWiringOr(controlId, props.invalidText);
  const describedBy = error.describedBy(hintId);

  useEffect(() => {
    if (!focused) {
      setDraft(props.value);
    }
  }, [props.value, focused]);

  const className = `dsu-input${props.multiline === true ? " dsu-textarea" : ""}${
    props.monospace === true ? " dsu-mono" : ""
  }`;
  const shared = {
    id: controlId,
    className,
    value: draft,
    placeholder: props.placeholder,
    "aria-describedby": describedBy,
    "aria-invalid": error.invalid || undefined,
    ...(error.errorId === undefined ? {} : { "aria-errormessage": error.errorId }),
    "data-field": props.field,
    disabled: props.disabled === true,
    onFocus: () => {
      setFocused(true);
    },
    onBlur: () => {
      setFocused(false);
    },
    onChange: (event: { target: { value: string } }) => {
      setDraft(event.target.value);
      props.onChange(event.target.value);
    },
  };

  return createElement(
    Field,
    { ...props, controlId, invalidText: error.invalidText },
    props.multiline === true ? createElement("textarea", shared) : createElement("input", shared),
  );
}

/** 凭据行：password 输入 + 框内右缘 28×28 眼睛按钮；只有图标，不写「显示/隐藏」文字。 */
export function SecretField(
  props: FieldBase & {
    value: string;
    placeholder?: string;
    onChange: (next: string) => void;
    /** 父层撤销修改时自增：可见状态回到遮蔽，避免旧明文继续留在屏幕上。 */
    revealToken?: number;
  },
): ReactElement {
  const [draft, setDraft] = useState(props.value);
  const [focused, setFocused] = useState(false);
  const [revealed, setRevealed] = useState(false);
  const revealSeen = useRef(props.revealToken);
  // 与其它字段同一口径：进程内自增、实例内跨渲染恒定。旧实现用 `${field}` / `${label}` 拼，
  // 于是同一设置键出现两个实例时它们共享一个 DOM id（`label[for]` 指向第一个、读屏跳错位置），
  // 而 label 里带空格或中文时那个 id 连 `querySelector("#…")` 都选不中。
  const controlId = useDomId("dsu-field");
  // 密码框尤其需要说明位这条退路：值被省略号截断时，用户看不见自己输到了哪一位，
  // 而悬浮说明至少还能给出「草稿与已保存值是否一致」。
  const hintId = hasNote(props) ? `${controlId}-hint` : undefined;
  const error = errorWiringOr(controlId, props.invalidText);
  const describedBy = error.describedBy(hintId);

  useEffect(() => {
    if (!focused) {
      setDraft(props.value);
    }
  }, [props.value, focused]);

  useEffect(() => {
    if (revealSeen.current === props.revealToken) {
      return;
    }
    revealSeen.current = props.revealToken;
    setRevealed(false);
  }, [props.revealToken]);

  const revealLabel = `${props.label}，${revealed ? "隐藏" : "显示"}`;
  const eye = revealed
    ? createElement(
        "svg",
        { width: 16, height: 16, viewBox: "0 0 16 16", "aria-hidden": true },
        createElement("path", {
          d: "M2 8s2.2-4 6-4 6 4 6 4-2.2 4-6 4-6-4-6-4",
          fill: "none",
          stroke: "currentColor",
          strokeWidth: 1.4,
          strokeLinecap: "round",
        }),
        createElement("path", {
          d: "M3.2 3.2l9.6 9.6",
          fill: "none",
          stroke: "currentColor",
          strokeWidth: 1.4,
          strokeLinecap: "round",
        }),
      )
    : createElement(
        "svg",
        { width: 16, height: 16, viewBox: "0 0 16 16", "aria-hidden": true },
        createElement("path", {
          d: "M2 8s2.2-4 6-4 6 4 6 4-2.2 4-6 4-6-4-6-4",
          fill: "none",
          stroke: "currentColor",
          strokeWidth: 1.4,
          strokeLinecap: "round",
        }),
        createElement("circle", {
          cx: 8,
          cy: 8,
          r: 1.8,
          fill: "none",
          stroke: "currentColor",
          strokeWidth: 1.2,
        }),
      );

  return createElement(
    Field,
    { ...props, controlId, invalidText: error.invalidText },
    createElement(
      "div",
      { className: "dsu-secret" },
      createElement("input", {
        id: controlId,
        className: "dsu-input dsu-secretInput",
        type: revealed ? "text" : "password",
        value: draft,
        placeholder: props.placeholder,
        autoComplete: "off",
        spellCheck: false,
        "aria-describedby": describedBy,
        "aria-invalid": error.invalid || undefined,
        ...(error.errorId === undefined ? {} : { "aria-errormessage": error.errorId }),
        "data-field": props.field,
        disabled: props.disabled === true,
        onFocus: () => {
          setFocused(true);
        },
        onBlur: () => {
          setFocused(false);
        },
        onChange: (event: { target: { value: string } }) => {
          setDraft(event.target.value);
          props.onChange(event.target.value);
        },
      }),
      createElement(
        "button",
        {
          type: "button",
          className: "dsu-secretEye",
          "aria-label": revealLabel,
          "aria-pressed": revealed,
          disabled: props.disabled === true,
          onClick: () => {
            setRevealed((previous) => !previous);
          },
        },
        eye,
      ),
    ),
  );
}

/** 名单行：逗号或换行分隔。逗号形态不支持条目本身含逗号；自由文本与正则用 newline。 */
export function ListField(
  props: FieldBase & {
    value: readonly string[];
    separator?: "comma" | "newline";
    placeholder?: string;
    onChange: (next: string[]) => void;
  },
): ReactElement {
  const separator = props.separator ?? "comma";
  const joined = props.value.join(separator === "newline" ? "\n" : ", ");
  const [draft, setDraft] = useState(joined);
  const [focused, setFocused] = useState(false);
  const controlId = useDomId("dsu-field");
  const hintId = hasNote(props) ? `${controlId}-hint` : undefined;
  const error = errorWiringOr(controlId, props.invalidText);
  const describedBy = error.describedBy(hintId);

  useEffect(() => {
    if (!focused) {
      setDraft(joined);
    }
  }, [joined, focused]);

  const split = (raw: string): string[] =>
    raw
      .split(separator === "newline" ? "\n" : ",")
      .map((entry) => entry.trim())
      .filter((entry) => entry.length > 0);

  const className = `dsu-input${separator === "newline" ? " dsu-textarea dsu-mono" : ""}`;
  const shared = {
    id: controlId,
    className,
    value: draft,
    placeholder: props.placeholder,
    "aria-describedby": describedBy,
    "aria-invalid": error.invalid || undefined,
    ...(error.errorId === undefined ? {} : { "aria-errormessage": error.errorId }),
    "data-field": props.field,
    disabled: props.disabled === true,
    onFocus: () => {
      setFocused(true);
    },
    onBlur: () => {
      setFocused(false);
    },
    onChange: (event: { target: { value: string } }) => {
      setDraft(event.target.value);
      props.onChange(split(event.target.value));
    },
  };

  return createElement(
    Field,
    { ...props, controlId, invalidText: error.invalidText },
    separator === "newline" ? createElement("textarea", shared) : createElement("input", shared),
  );
}
