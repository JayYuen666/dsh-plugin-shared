// card-ui/draft：设置卡的草稿层状态机。
//
// 每张带表单的设置卡都在写同一段：`touched` 记录用户改过的字段、`eff` 让输入框优先读
// 草稿、`setField` 写入、`discard` 清空并把越界红框一起复位。七份逐字副本的差别只有
// 「值要不要先过 schema 收窄」与「清空时要不要顺带清错误条」两处，因此收成一个 hook，
// 两处差异走 options，而不是让每个仓各留一份。
//
// 越界集与重置信号仍由 `useInvalidFields()` 提供：那套状态机（`clear` 同时推进
// `resetToken`）是 `NumberField` 的配套契约，不在这里重造。
import { useCallback, useMemo, useState } from "react";
import type { Dispatch, SetStateAction } from "react";
import { effectiveField, withDraftField } from "../card-form.ts";
import { diffTouched } from "../card-diff.ts";
import { useInvalidFields } from "./invalid.ts";
import type { InvalidFields } from "./invalid.ts";

/** `useCardDraft` 的两处仓间差异。 */
export interface CardDraftOptions {
  /** 读草稿值时先过的收窄（例如 zod `safeParse`）；不传时原样返回。 */
  readonly parseField?: (field: string, value: unknown) => unknown;
  /** `discard` 的额外清理（各卡用来清自己的 `saveError`）。 */
  readonly onDiscard?: () => void;
}

/**
 * 一张设置卡的草稿层。
 *
 * `touched` 运行期是**稀疏**的：只含用户碰过的键，且 `clearField` 会写入显式的 `undefined`。
 * 所以它的类型是 `Partial<Draft>`，而不是 `Draft` —— 后者会让 `touched.port.toFixed()` 通过
 * 类型检查却在首渲染抛 TypeError。泛型参数 `Draft` 描述的是**字段全集与其值域**，
 * `setField` 的键值由同一个 `K` 关联，写错类型的值在类型层就红。
 */
export interface CardDraft<Draft extends Record<string, unknown> = Record<string, unknown>> {
  /** 草稿覆盖层：稀疏、只含碰过的键（`Partial` 让这一点在类型层也成立）。 */
  readonly touched: Partial<Draft>;
  /** 原始 setter：**旁路**，不会清越界集、也不会推进 `resetToken`；整卡复位请用 `discard`。 */
  readonly setTouched: Dispatch<SetStateAction<Partial<Draft>>>;
  /**
   * 渲染值：命中草稿就用草稿（配了 `parseField` 时先过它），否则实时跟随外部快照。
   * 解析器拿到的是草稿原值，也可能是显式 `undefined`；它不保证返回具体值。
   */
  readonly eff: (field: string) => unknown;
  /** 写一格草稿；键与值类型由同一个 `K` 关联（`Draft` 里没有的键写不进去）。 */
  readonly setField: <K extends keyof Draft & string>(
    field: K,
    value: Draft[K] | undefined,
  ) => void;
  /**
   * 清空该字段：写入显式 `undefined`（unset 语义），**不是**恢复快照。
   * 该键仍是自有键，`eff` 会一直返回这个空值遮住快照；`diffTouched` 视 `undefined ≡ 缺失`，
   * 因此快照侧本来没有该键时这里不计差异，快照侧有值时计一次差异（正是 "unset 一个已存值"）。
   * 它也不清该字段的越界状态（那由 `NumberField` 自己的 `onChange`/`resetToken` 链路管）。
   * 要重新跟随快照，只能 `discard`（整卡）或调用方自己 `setTouched` 删掉该键。
   */
  readonly clearField: (field: string) => void;
  /** 丢弃全部草稿：清 touched、清越界集、推进 `resetToken`，再跑 `onDiscard`。 */
  readonly discard: () => void;
  readonly invalid: InvalidFields;
  /**
   * `touched` 与快照的差异键（`undefined`、`null` 与缺失在此视为等价）。
   * **不会**因为某字段越界就把它补进来，也**不会**把越界的字段剔出去：这里只看值，不看校验，
   * 于是同一个字段可能既在 `dirtyKeys` 又在 `invalid.fields`（`pendingCount` 靠 `Set` 去重）。
   * 它不是「可安全提交的键」——能不能保存要另看 `invalid.blocked`。
   */
  readonly dirtyKeys: readonly string[];
  /** 保存条计数：差异键 ∪ 越界字段，按字段去重。 */
  readonly pendingCount: number;
}

/**
 * 设置卡草稿层。
 *
 * @param value - 当前已提交快照（`touched` 未命中的字段从这里读）
 * @param options - 收窄函数与丢弃时的额外清理
 * @returns 草稿状态、派生值与三个出口
 */
export function useCardDraft<Draft extends Record<string, unknown> = Record<string, unknown>>(
  value: object,
  options: CardDraftOptions = {},
): CardDraft<Draft> {
  // 直接传初值而不是惰性初始化函数：各包的卡片测试把 `useState` 桩成「初始值即渲染值」，
  // 桩不会替我们调用函数初值；这里的空对象构造成本可以忽略，不值得让各包测试替身都改。
  const [touched, setTouched] = useState<Partial<Draft>>({});
  const invalid = useInvalidFields();
  const { parseField, onDiscard } = options;
  const eff = useCallback(
    (field: string): unknown => {
      if (parseField === undefined) {
        return effectiveField(touched, value, field);
      }
      if (!Object.hasOwn(touched, field)) {
        return Reflect.get(value, field);
      }
      return parseField(field, touched[field]);
    },
    [touched, value, parseField],
  );
  const { clear: clearInvalid, fields: invalidFields } = invalid;
  const setField = useCallback(
    <K extends keyof Draft & string>(field: K, next: Draft[K] | undefined): void => {
      setTouched((prev) => withDraftField(prev, field, next));
    },
    [],
  );
  // 写成显式 `undefined` 而不是删键：删键会让该字段重新跟随快照（那是「恢复」而非「清空」），
  // 而设置卡里清空数字框的语义是 unset —— lesson-loop 的 saveOpsOf 就把
  // `touched[key] === undefined` 映射成 `{op:"unset"}`。这条差异同时也是上面
  // CardDraft.clearField 文档里那句「不是恢复快照」的实现依据。
  const clearField = useCallback((field: string): void => {
    setTouched((prev) => withDraftField(prev, field, undefined));
  }, []);
  const discard = useCallback((): void => {
    setTouched({});
    clearInvalid();
    onDiscard?.();
  }, [clearInvalid, onDiscard]);
  // `dirtyKeys` 是**深比较**的产物（`formValueEquals` 会递归整棵草稿），而且下游常把它
  // 写进 `useEffect` / `useMemo` 的依赖数组。不记忆的话：① 每轮无关重渲都重跑一遍全量
  // 递归；② 数组引用每轮都变，依赖它的 effect 会每轮触发（甚至自激）。
  // 依赖只有这两项：`touched` 是 `setState` 的新对象，快照由调用方换引用，
  // 二者都没变时深比较的结果必然相同。
  const dirtyKeys = useMemo(() => diffTouched(touched, value), [touched, value]);
  // `pendingCount` 只是个数字，不用记忆；`Set` 只在这里临时建一次。
  const pendingCount = new Set([...dirtyKeys, ...invalidFields]).size;
  return {
    touched,
    setTouched,
    eff,
    setField,
    clearField,
    discard,
    invalid,
    dirtyKeys,
    pendingCount,
  };
}
