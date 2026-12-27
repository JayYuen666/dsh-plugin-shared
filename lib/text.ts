// lib/text.ts —— 代理对安全的定长截断。前切已交官方件，后切仍是本仓自带。
//
// 为什么存在：宿主把工具结果持久化进会话日志，截断位置若落在代理对中间，产出的孤立
// 高代理在 UTF-8 编码时变 U+FFFD，或使后续 Messages 请求整体失败（上游同一缺陷即
// 触发本模块的统一）。凡是"切完还会进会话日志"的自制截断点一律统一到这里。
//
// 收编时的消费方清单（谁在截断、为什么必须统一到这里；后续调用点变化时同步这里，
// 核对命令是 `rg -n "truncate(Start|End|CodePoints)"`，在仍使用该工具的消费仓里运行）：
//   - ocr-review/lib/output-file.ts —— `failureDetail` 的头尾两处截断、`echoRaw` 一处；
//   - ocr-review/host.ts —— `runCollect` 的 output 一处；
//   - ocr-review/lib/parse.ts —— analysis Markdown 与 projectSummary 的头部截断；
//   - zvec-grep/host.ts —— `failureDetail` 的头尾两处截断、`successNotes` 的 stderr 尾部截断
//     （成功结果也入日志）、MCP 错误详情与 stdout 尾部；
//   - zvec-grep/lib/rebuild-remote.ts —— 作业状态投影的尾部截取（这一处不放在 host.ts：
//     官方环按 UTF-8 字节裁，用裸 slice 会在截断位置留下孤立低代理，所以照样统一到这里）；
//   - dir-prep-organize/src/templates.ts —— 目录名 emoji 字段的两处码点上限；
//   - lesson-loop/lib/digest-prompt.ts —— 教训签名缺失时的兜底截断；
//   - lesson-loop/lib/rules-layout.ts —— 证据 detail 的两处码点截断。
// 只剩一类截断不在其列：**永不显示给用户也永不入日志**的中间量。
//
// 为什么只剩一半：官方等价物 truncateWithoutSplittingSurrogatePair 实测在宿主实装的
// 0.2.0-rc.2 里存在、在 0.1.7-alpha.1 里不存在（当时因此只能本仓自制；具体落在
// 区间内哪个版本引入未实测，不宣称）。它是**前切专用**——实测 rc.2 的导出内容
// （ItemRetainer/TextRetainer/describeOmitted/formatRetentionNotice/该函数）没有任何
// 后切形态，故 truncateEnd 已改走官方件，truncateStart 仍须本仓自带。
//
// 只处理两端的孤立半代理，不做字素簇/ZWJ 语义（那是显示层的事，本模块明确不做）。
//
// 零预算与 NaN 预算两端行为相同：都返回空串。truncateStart 必须显式写
// `Number.isNaN(minChars) || minChars < 1`：`slice(-0)` 与 `slice(-NaN)` 都会退成
// `slice(0)` 而把整串原样返回，正是本模块要拦住的超长输出；负预算也不能只写
// `minChars <= 0`，那会漏掉 NaN。truncateEnd 一侧由 Math.max(0, ·) 与官方件合力达成：
// 官方把负预算交给 slice(0, 负数) 解释成"从尾部倒数"，把负数按 0 处理之后与本地旧实现
// 行为相同；NaN 经 Math.max 仍是 NaN，官方拿它走 slice(0, NaN) 得空串。本模块不写
// `if (cut.length === 0) return cut;` 这类截断结果为空时的早返回：truncateStart 一侧它
// 被上面的预算判断挡成不可达分支（本包 vitest 的 100% 阈值容不下测不到的分支），
// truncateEnd 一侧改用官方件后连 `cut` 都不存在，没有位置可放。

import { truncateWithoutSplittingSurrogatePair } from "@deepseek-ai/dsh-output-retention";

// 码点截断零依赖，住在独立模块：`./tool` 的浏览器条件只取它，不把本文件的
// `dsh-output-retention` peer 拖进客户端 bundle。
export { truncateCodePoints } from "./code-points.ts";

// 判「首位是不是孤立低代理」用正则，而不是 `charCodeAt` 配一对十进制边界常量：
// 常量版要把 0xDC00/0xDFFF 写成十进制（oxfmt 会把 hex 字面量改小写，而
// unicorn/number-literal-case 又要求大写，两条检查在 hex 上互斥），还得在返回值上
// 挂一条 `unicorn/prefer-code-point` 禁用指令。正则里的 `\uDC00` 是**转义**而不是
// 数字字面量，oxfmt 不碰它，两条检查都不触发，于是指令整条可以删掉。
// `u` 模式下 `\uDC00` 只表示 U+DC00 这一枚孤立代理码点，不会与相邻码元拼成代理对，
// 所以「首位落在低代理区」与「首位是孤立低代理」在这里是同一件事。
const LONE_LOW_SURROGATE = /^[\uDC00-\uDFFF]/u;

/**
 * 保留前 `maxChars` 个码元；截断位置切开代理对时丢掉尾部那个孤立高代理。
 * `maxChars <= 0` 与 NaN ⇒ 空串。
 */
export function truncateEnd(text: string, maxChars: number): string {
  // 把负数按 0 处理不是单纯防御：官方把负预算交给 slice(0, 负数) 会解释成"从尾部倒数"，详见文件头。
  return truncateWithoutSplittingSurrogatePair(text, Math.max(0, maxChars));
}

/**
 * 保留后 `minChars` 个码元；截断位置切开代理对时丢掉首部那个孤立低代理。
 * `minChars` 不足一个码元（含 `<= 0`、NaN、`0 < minChars < 1`）与 `truncateEnd(text, 0)`
 * 相同，返回空串，不返回整串。
 */
export function truncateStart(text: string, minChars: number): string {
  // NaN 走不进 `<= 0`，却会走进 `slice(-NaN)`＝`slice(0)`＝整串，因此两种"预算不可用"都单独判断，
  // 而不是写成 `!(minChars > 0)`（那条等价但把意图藏进了取反，也被 sonarjs/no-inverted-boolean-check
  // 判成该翻成 `<=` —— 直接翻会漏掉 NaN，所以这里是把两个分支写全，不是把判断放宽）。
  // 不足一个码元的正预算同样是"预算不可用"：`slice(-0.5)` 的 ToIntegerOrInfinity 得 `-0`，
  // 即 `slice(0)` 返回整串——那正是本函数要拦的形态，按小数残量调用（如按比例算出来的
  // 0.5 个字符）必须落回空串，不能静默变成整串。
  if (Number.isNaN(minChars) || minChars < 1) {
    return "";
  }
  if (text.length <= minChars) {
    return text;
  }
  const cut = text.slice(-minChars);
  // 与 truncateEnd 同理：判的是截断位置上的那一个，第一个若是被切下来的孤立低代理就丢掉。
  // 正则只锚首位，故「命中」严格等价于旧版那对码元比较：`cut` 这里必然非空
  // （`text.length > minChars >= 1`），没有空串分支要照顾；成对代理的首位落在高代理区
  // 0xD800-0xDBFF，两边都判不出来。
  return LONE_LOW_SURROGATE.test(cut) ? cut.slice(1) : cut;
}
