import { useCallback, useMemo, useState } from "react";

/**
 * 越界字段集的一次变更 —— 设置卡「有字段越界就不许保存」那道门禁的共享实现。
 *
 * 为什么需要单独记一份「哪些字段现在越界」：`NumberField` 对越界草稿**不调 `onChange`**
 * （越界值不该进草稿，否则会被当成用户想写进去的值），于是它根本不进 `touched`。只看
 * 「草稿 vs 已提交值」的保存门禁因此会认为「什么都没改」，用户点保存时其余字段被写出去、
 * 越界那一格静默丢掉 —— 卡片上没有任何提示，配置却少了一格。
 *
 * 各仓的卡片各持一份 `ReadonlySet<string>` 状态，把 `NumberField` 的 `onInvalidChange`
 * 原样转给下面的函数即可；保存条文案用各仓自己的 `invalidFields` 键（本模块不管文案）。
 * 这套状态机本身由下文的 `useInvalidFields()` 一并给出，各卡不必再各写一遍。
 *
 * 与 `NumberField` 的另外两位是一套：`onInvalidChange` 负责把状态报上来，
 * `resetToken` 负责在保存/撤销后把框里的非法草稿清回已提交值（父值没变时组件内
 * 「保留输入中的草稿」那一支会把非法值一直留在框里）。
 *
 * @param prev - 当前越界字段集（卡片 state 里的那一份）
 * @param field - 状态变化的那一格（与 `NumberField` 的 `field` 同名）
 * @param invalid - 这一格现在是否越界
 * @returns 新的字段集；状态没变时**原样返回传入的那一枚**（React 靠引用相等跳过重渲）
 */
export function withInvalidField(
  prev: ReadonlySet<string>,
  field: string,
  invalid: boolean,
): ReadonlySet<string> {
  if (prev.has(field) === invalid) {
    return prev;
  }
  const next = new Set(prev);
  if (invalid) {
    next.add(field);
  } else {
    next.delete(field);
  }
  return next;
}

/** 一张卡的越界状态与它的出口（`useInvalidFields()` 的返回值）。 */
export interface InvalidFields {
  /** 有字段越界：越界草稿这次提交会静默丢掉，所以整张卡不给保存。 */
  blocked: boolean;
  /** 保存/撤销后自增一次，把数字框里的越界草稿清回已提交值。 */
  resetToken: number;
  /** 现在越界的字段名（只读视图）：需要与 `touched` 去重计数时用它，别用 `count` 相加。 */
  fields: ReadonlySet<string>;
  /** 现在越界了几格：`fields.size` 的便捷写法。 */
  count: number;
  /** 数字框把「本字段现在越界」上报进来。 */
  reportInvalid: (field: string, invalid: boolean) => void;
  /**
   * 保存受理、撤销之后调用：清掉越界集并推进一次重置信号。
   *
   * **保存那条路要把发起保存那一刻的 `fields` 当 `guard` 传进来。** 保存是异步的，而写请求
   * 在途期间字段仍可能可编辑（几张卡刻意只拦保存按钮、不冻结输入）：用户这时敲进一个越界值，
   * 等保存成功再无条件清空，会把这份刚敲进去的草稿一起抹掉 —— 输入框被 `resetToken` 重置回
   * 已提交值，保存门禁（`blocked`）同时转假，界面显示「已保存」，而框里已经不是用户敲的数。
   * 传了 `guard` 之后这种情形整次清空作废：集合与重置信号都不动，新草稿与门禁一起保住。
   *
   * 判据是**引用**：`withInvalidField` 在状态没变时原样返回旧集合，所以 `fields` 换没换引用
   * 就等价于「这段时间有没有人上报过」。
   *
   * 撤销（`discard`）那一支照旧不带 `guard`：它本来就该把一切清干净。
   */
  clear: (options?: ClearOptions) => void;
}

/**
 * `clear` 的选项。
 *
 * 刻意不是位置参数：`<button onClick={invalid.clear}>` 这种写法会把 React 的事件对象当第一位
 * 传进来，位置参数版本会把它当成「守卫集合」并与当前集合比对失败，于是**每次点击都静默作废**
 * （红框永远清不掉）。选项对象没有这个坑——事件对象上没有 `guard` 字段。
 */
export interface ClearOptions {
  /** 发起保存那一刻的 `fields`；期间有人上报过就越过这次清空（见 `clear` 的文档）。 */
  readonly guard?: ReadonlySet<string> | undefined;
}

/** 越界状态机的内部状态：集合与重置信号必须原子地一起更新，所以它们是一份。 */
interface InvalidState {
  readonly fields: ReadonlySet<string>;
  readonly token: number;
}

/**
 * 一张卡的越界状态机：`NumberField` 的 `onInvalidChange` 接 `reportInvalid`，
 * 保存/撤销后调一次 `clear`，把 `blocked` 与 `resetToken` 交给保存条与每个数字框。
 *
 * 这套状态（越界集 + 重置信号 + 清空）在每张带数字字段的卡上都一模一样，收在这里而不是
 * 让各卡各写一遍：漏掉 `clear` 的症状是保存后红框还在，漏掉 `resetToken` 的透传是撤销后
 * 非法值仍留在框里，两者都是「看起来保存成功了但还在报错」。
 *
 * @returns 越界状态、重置信号、计数与更新、清理操作。返回对象按状态记忆化；
 *   `fields` 与 `resetToken` 未变时交回同一份引用，所以可以直接把它摊给保存条与每个数字框。**不要把它整份放进
 *   `useEffect` / `useMemo` 的依赖数组**——`clear` 会推进 `resetToken`，而「保存成功后用
 *   effect 调 clear」正是这套状态最典型的自激写法（每次 clear 都让 effect 重跑一次）。要依赖
 *   就只依赖真正需要的 `blocked` / `count` 那一位。
 */
export function useInvalidFields(): InvalidFields {
  // 集合与重置信号**必须存在同一份 state 里**：`clear(guard)` 要在一次更新里同时决定
  // 「清不清集合」与「推不推进信号」。分成两枚 useState 就只能各自判断——而两个更新器都可能
  // 延后到重渲时才跑，谁也没法在另一枚的更新器里读到「刚才那支被 guard 挡下了」，症状是
  // 集合保住了、数字框却仍被 resetToken 清了一遍（正是这套状态要防的那个静默丢失）。
  // 直接传初值而不是惰性初始化：各包卡片测试把 `useState` 桩成「初始值即渲染值」。
  const [state, setState] = useState<InvalidState>({ fields: new Set(), token: 0 });
  // 两个出口都定住引用：它们会被透传到每个 `NumberField` 的 `onInvalidChange`，引用每轮都变
  // 会让那个转发 `useEffect` 在每次重渲时多执行一次（行为不变，但整张卡打字时多跑一遍）。
  const reportInvalid = useCallback((field: string, invalid: boolean): void => {
    setState((prev) => {
      const next = withInvalidField(prev.fields, field, invalid);
      // 状态没变就原样返回同一份 state：`withInvalidField` 为此保证引用不变，
      // 下游的 `useMemo` 与转发 effect 因此都不必重跑。
      return next === prev.fields ? prev : { fields: next, token: prev.token };
    });
  }, []);
  const clear = useCallback((options?: ClearOptions): void => {
    const guard = options?.guard;
    setState((prev) => {
      // `guard` 与当前集合不是同一枚：保存请求在途期间有人上报过越界（见接口文档那条），
      // 这次清空会把那份新草稿一起抹掉，所以**整次作废**——集合与信号都不动。
      if (guard !== undefined && guard !== prev.fields) {
        return prev;
      }
      return {
        // 空集时原样返回**同一枚** Set：绝大多数保存/撤销都发生在没有越界字段的时候，
        // 无条件 `new Set()` 会造一枚新引用并让整张卡白重渲一次。
        // 省下的具体是：这一次集合分配，以及 `fields` 引用的稳定性。
        fields: prev.fields.size === 0 ? prev.fields : new Set(),
        // 信号每次都推进：数字框靠它把框里的草稿清回已提交值（空清也一样，
        // 撤销之后框里可能正躺着一份合法但没提交的草稿）。
        token: prev.token + 1,
      };
    });
  }, []);
  // 返回对象定住引用：调用方会把整个 `invalid` 透传给保存条与每个数字框，每轮新建字面量会让
  // 下游按它做依赖的 `useMemo` / 转发 effect 在每次重渲时白跑一遍。注意这**不是**鼓励把整份
  // 放进依赖数组——那会变成自激写法（见上面的 `@returns`）。
  return useMemo(
    (): InvalidFields => ({
      blocked: state.fields.size > 0,
      fields: state.fields,
      count: state.fields.size,
      resetToken: state.token,
      reportInvalid,
      clear,
    }),
    [state, reportInvalid, clear],
  );
}
