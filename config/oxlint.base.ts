import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { defineConfig } from "oxlint";
import type { ExternalPluginEntry, OxlintConfig, OxlintOverride } from "oxlint";

export type RuleTable = NonNullable<OxlintConfig["rules"]>;

/**
 * 一条规则能被关掉的**全部**合法理由。写不进这六类的，就不该有关掉它的选项。
 * 每类的判断依据来自 oxlint/eslint 官方文档、上游 recommended 集合的归属，加上本仓的实测。
 */
export type OffReason =
  /** 规则的判断标准与官方代码形态相反，开启等于判定官方写法违规。 */
  | "与官方形态冲突"
  /** 与本仓已启用的另一条规则互相排除（开一侧就判另一侧全部违规）。 */
  | "与已启用规则互斥"
  /** 按它的意思改代码会把代码改坏，有实测的编译或运行后果。 */
  | "实测有害"
  /** 判断标准只在某类文件（用例文件、构建脚本）里成立，按文件种类收窄。 */
  | "仅限特定文件"
  /** 纯风格偏好类规则，上游不放进 recommended，开启只带来语义无关的重写。 */
  | "上游不推荐"
  /** 旧 `.oxlintrc.json` 继承下来、实测开启后零命中——没有存在的理由，直接作废。 */
  | "零命中作废";

export interface OffJustification {
  /** 关它的理由类别。 */
  kind: OffReason;
  /** 打开它在全仓产生的条数（测量方法见 OFF_JUSTIFICATIONS 的头注释）。 */
  measured: number;
  /** 一句话依据；配置加载只要求这个字段非空。 */
  note: string;
}

/** `no-unsafe-call` / `-assignment` / `-return` / `-argument` 四条的依据与 member-access 同一条。 */
const NOTE_UNSAFE_SAME_AS_MEMBER_ACCESS = "同 no-unsafe-member-access";

/** padding 七条细粒度规则与聚合规则 `padding-around-all` 的重复关系。 */
const NOTE_PADDING_SUBSUMED_BY_AGGREGATE =
  "padding-around-all 已组合本规则的全部检查；同时开启会在同一处重复报同一条缺空行";

/**
 * 实测方法：临时把基线里每条 `off`（rules 与 override 层都算）翻成 `error` 再跑当期工作区的全部
 * 成员（那一轮是 15 个成员）、与基线取差数 `::error` 行，按路径分成 prod / test / scripts 三类。`--deny=<rule>` 盖不住
 * `off`，最早一轮用它在 13 个包目录上量出的数因此全偏小（`vitest/no-hooks` 用 `-D` 量出来是
 * 0，实际是 181），整批作废重测。
 *
 * 键支持插件级通配（`vitest/*`），作用于该插件下没有更具体键的全部规则。
 */
export const OFF_JUSTIFICATIONS: Record<string, OffJustification> = {
  // ===== 仅限特定文件：vitest 的用例结构类判断只对 `*.test.ts` 成立 =====
  // oxlint 的 `plugins` 与 `categories` 都是全局作用域，没有 per-files 的插件开关，所以
  // 「只在测试文件里生效」只能这样实现：基线整族 off，再由 TEST_FILE_OVERRIDES 在用例文件上 on。
  // 抄的是 eslint-plugin-vitest 官方 recommended 的 files 作用域，规则一条不丢。
  // 实测挂在生产文件上的错用形态：danger-guard/host.ts 的模块级 `let strArrayWarned = false`
  // 被 require-hook 判成「setup 没进 hook」（3 条）、注释里出现官方设置 API 名 `describe()`
  // 被 no-commented-out-tests 判成「注释掉了用例」（3 条）、
  // dir-prep-organize 的 client-entry.ts 同类 1 条。
  "vitest/*": { kind: "仅限特定文件", measured: 7, note: "用例结构类判断在非用例文件上无从计算" },
  "vitest/no-hooks": {
    kind: "上游不推荐",
    measured: 181,
    note: "禁用 hook 本身；本仓按官方 vitest 用法大量使用 before*/after*",
  },
  "vitest/no-conditional-in-test": {
    kind: "仅限特定文件",
    measured: 523,
    note: "平台/宿主版本分支是刻意的（macOS 与 Linux 的家目录形态、0.1.7 与 0.1.6 的 API 差异）",
  },
  "vitest/max-expects": {
    kind: "仅限特定文件",
    measured: 0,
    note: "非用例文件无从判定；用例文件按 max 20 生效（实测 0 条），只挡超长用例",
  },
  "vitest/prefer-expect-assertions": {
    kind: "上游不推荐",
    measured: 2902,
    note: "要求每个 async 用例手写 expect.assertions(n)，是与断言强度无关的计数要求",
  },
  "vitest/require-test-timeout": {
    kind: "上游不推荐",
    measured: 2892,
    note: "要求每条用例显式 timeout；本仓用泵式假时钟，超时由各仓 vitest 配置统一给出",
  },
  "vitest/prefer-importing-vitest-globals": {
    kind: "实测有害",
    measured: 0,
    note: "autofix 方向是删掉显式 import 改回裸全局；本工作区各仓的 vitest 配置都没开 globals:true，应用后立即出现 3605 处 TS2593、测试全部失效",
  },
  "vitest/no-importing-vitest-globals": {
    kind: "实测有害",
    measured: 133,
    note: "与上一条同族、方向相反，两条同时开启就是把两种写法都判违规",
  },
  "vitest/prefer-import-in-mock": {
    kind: "实测有害",
    measured: 6,
    note: "动态形态按完整模块导出校验工厂返回值，而 @types/node 的 os、@types/react 都是 `export =` 形状、类型上没有 default；实测三处 TS2769+TS2740/2741，react 那处无论怎么展开都补不出 default",
  },
  "vitest/prefer-lowercase-title": {
    kind: "仅限特定文件",
    measured: 171,
    note: "只在用例文件里生效：它带 autofix，实测一轮 oxlint --fix 静默把 260 条标题改成了小写（含 nO_VERIFY 这种坏名字）。包级 titlePrefixes 只留真正的技术名（GET/CSRF/组件名…）：非技术名（工单号一类）不该借这条豁免留在标题里，而中文开头的标题天然满足要求（无大小写），免检范围能收多小就收多小。实测 oxlint 前缀一命中就把整条标题免检，所以陈旧条目由配置基线自检按『免检范围未被使用』指出，不靠人工巡检",
  },
  "vitest/prefer-called-times": {
    kind: "与已启用规则互斥",
    measured: 0,
    note: "实测核对（同文件四种写法各跑一次）：toHaveBeenCalledTimes(1) 被 prefer-called-once 判违规、toHaveBeenCalledOnce() 被本条判违规、expect(spy.mock.calls).toHaveLength(1) 被 prefer-to-have-been-called-times 判违规，只有 n>=2 能同时满足三条 ⇒ 三条同开等于「单次调用」这条断言无法书写（实测逼得消费方改用 assert.equal(spy.mock.calls.length, 1) 绕行）。保留 prefer-called-once 与 prefer-to-have-been-called-times 两条方向一致的组合，关闭本条",
  },
  "vitest/prefer-describe-function-title": {
    kind: "与已启用规则互斥",
    measured: 48,
    note: "要求 `describe(fn)`，而 valid-title 默认要求字符串标题（oxlint 1.85 时它是 DummyRule，1.98 已实现并带 `ignoreTypeOfDescribeName` 等选项）；上游 recommended 收的是 valid-title，取它，存量 `describe(fn)` 按代码改成同名字符串",
  },
  "vitest/prefer-to-be-truthy": {
    kind: "实测有害",
    measured: 117,
    note: "把 toStrictEqual(true) 放宽成 toTruthy()，接受任意真值是削弱断言",
  },
  "vitest/prefer-to-be-falsy": {
    kind: "实测有害",
    measured: 89,
    note: "同族，放宽成 toFalsy() 同样是削弱断言",
  },
  "vitest/padding-around-after-all-blocks": {
    kind: "与已启用规则互斥",
    measured: 1,
    note: NOTE_PADDING_SUBSUMED_BY_AGGREGATE,
  },
  "vitest/padding-around-after-each-blocks": {
    kind: "与已启用规则互斥",
    measured: 43,
    note: NOTE_PADDING_SUBSUMED_BY_AGGREGATE,
  },
  "vitest/padding-around-before-all-blocks": {
    kind: "与已启用规则互斥",
    measured: 13,
    note: NOTE_PADDING_SUBSUMED_BY_AGGREGATE,
  },
  "vitest/padding-around-before-each-blocks": {
    kind: "与已启用规则互斥",
    measured: 80,
    note: NOTE_PADDING_SUBSUMED_BY_AGGREGATE,
  },
  "vitest/padding-around-describe-blocks": {
    kind: "与已启用规则互斥",
    measured: 22,
    note: NOTE_PADDING_SUBSUMED_BY_AGGREGATE,
  },
  "vitest/padding-around-expect-groups": {
    kind: "与已启用规则互斥",
    measured: 4135,
    note: NOTE_PADDING_SUBSUMED_BY_AGGREGATE,
  },
  "vitest/padding-around-test-blocks": {
    kind: "与已启用规则互斥",
    measured: 0,
    note: NOTE_PADDING_SUBSUMED_BY_AGGREGATE,
  },

  // ===== 仅限特定文件：JS plugin 的按文件收窄 =====
  // 实测方法同本表头：把该规则临时翻成 error 再跑收编时的各消费仓，按 lib/src/host 与 test/scripts 分开数。
  "regexp/no-super-linear-backtracking": {
    kind: "仅限特定文件",
    measured: 23,
    note: "测试夹具里的宽正则只跑短输入，ReDoS 不构成运行风险；生产侧 2 处与脚本侧 1 处保持开启并按代码修",
  },
  "e18e/prefer-static-regex": {
    kind: "仅限特定文件",
    measured: 1778,
    note: "只对生产代码开（PROD_OVERRIDES）：生产 78 处按代码提到模块作用域；测试 1672 处与脚本 28 处里的内联正则不构成性能问题",
  },
  "e18e/ban-dependencies": {
    kind: "仅限特定文件",
    measured: 1,
    note: "唯一命中是消费方脚本对 js-yaml 的 mark.snippet 的依赖，换 yaml 不是等价替换；脚本面关闭，生产代码仍生效",
  },

  // ===== 与官方形态冲突：官方插件/入口形态本身 =====
  "import/no-default-export": {
    kind: "与官方形态冲突",
    measured: 38,
    note: "官方 cordis 入口就是 default export（vendor/loader/src/index.ts 的 unwrapExports 先 unwrap default），12 条正是 12 个 bundle 入口",
  },
  "import/no-named-export": {
    kind: "与官方形态冲突",
    measured: 895,
    note: "各消费仓与上游 deepseek-harness 一样以具名导出 + 子路径说明符对外提供接口",
  },
  "import/prefer-default-export": {
    kind: "与官方形态冲突",
    measured: 58,
    note: "与 no-default-export 同族、方向与 cordis 入口相反",
  },
  "import/no-nodejs-modules": {
    kind: "与官方形态冲突",
    measured: 448,
    note: "宿主侧就运行在 node 上，`node:` 内置模块是运行环境本身而不是越界",
  },
  "import/no-named-as-default-member": {
    kind: "与官方形态冲突",
    measured: 47,
    note: "对具名导出的默认对象做成员访问是本仓消费官方声明的常态",
  },
  "import/no-anonymous-default-export": {
    kind: "与官方形态冲突",
    measured: 12,
    note: "官方 cordis 入口是匿名对象 default export（registry.ts 的 RegistryService.plugin() 读 name/Config，isApplicable() 判 apply），改成具名等于改官方形态",
  },
  "eslint/no-duplicate-imports": {
    kind: "与已启用规则互斥",
    measured: 166,
    note: "ESLint 官方已标记 deprecated（不区分 import type），由 import/no-duplicates 取代；两条同开实测 2 errors / 1 defect",
  },

  // ===== 上游不推荐：纯风格偏好，开启只带来语义无关的重写 =====
  "import/group-exports": {
    kind: "上游不推荐",
    measured: 766,
    note: "要求单点导出，与具名导出的接口形态冲突",
  },
  "import/exports-last": { kind: "上游不推荐", measured: 528, note: "要求导出语句在文件末尾" },
  "import/no-relative-parent-imports": {
    kind: "上游不推荐",
    measured: 277,
    note: "包内 lib/ 与 test/ 的相对父级引用是既有结构",
  },
  "node/no-process-env": {
    kind: "上游不推荐",
    measured: 51,
    note: "环境变量是本仓的输入来源（DSH_HOME、profile 目录、构建期开关）；eslint-plugin-n 的 recommended 也不含本条",
  },
  "eslint/no-magic-numbers": {
    kind: "上游不推荐",
    measured: 5774,
    note: "把 HTTP 状态码/毫秒阈值抽成常量的计数规则",
  },
  "eslint/sort-keys": {
    kind: "上游不推荐",
    measured: 4101,
    note: "对象键排序；成对字面量与 locale 字典的可读性会一起受损",
  },
  "eslint/sort-imports": {
    kind: "上游不推荐",
    measured: 675,
    note: "字母序 import，与 oxfmt 的分组形态冲突",
  },
  "eslint/capitalized-comments": {
    kind: "上游不推荐",
    measured: 2388,
    note: "本仓注释以中文为主，「首字母大写」对中文注释无从判定",
  },
  "eslint/no-ternary": {
    kind: "上游不推荐",
    measured: 1024,
    note: "禁三元；改写成 if/else 并不会更正确",
  },
  "eslint/no-undefined": {
    kind: "上游不推荐",
    measured: 2009,
    note: "禁 `undefined` 字面量，与本仓大量显式可选返回形态冲突",
  },
  "eslint/no-void": {
    kind: "仅限特定文件",
    measured: 0,
    note: "生产侧按 allowAsStatement 开启（fire-and-forget 的 void 语句合法）；测试里的 mock 回调仍是表达式级 void，保持 off",
  },
  "unicorn/no-null": {
    kind: "上游不推荐",
    measured: 788,
    note: "禁 null；官方声明与 JSON 边界大量用 null，改成 undefined 会改变序列化形态",
  },
  "typescript/prefer-readonly-parameter-types": {
    kind: "上游不推荐",
    measured: 2433,
    note: "要求每个入参类型全 readonly；官方声明（SessionEvent/ConfigForm 等）是可变的，改不动也不该改",
  },

  // ===== 与已启用规则互斥：与本仓已启用的现代语法侧规则直接相反 =====
  "oxc/no-async-await": {
    kind: "与已启用规则互斥",
    measured: 2160,
    note: "禁 async/await，而同表里 promise-function-async、require-await、no-floating-promises 都在要求用 async",
  },
  "oxc/no-optional-chaining": {
    kind: "与已启用规则互斥",
    measured: 1354,
    note: "禁 `?.`，而 typescript/prefer-optional-chain 正在要求把 && 链改成 `?.`",
  },
  "oxc/no-rest-spread-properties": {
    kind: "与已启用规则互斥",
    measured: 550,
    note: "禁对象 spread，而 ES2024 目标与官方声明的投影写法都靠它",
  },

  // ===== 仅限特定文件：测试替身与构建脚本 =====
  "typescript/no-non-null-assertion": {
    kind: "仅限特定文件",
    measured: 536,
    note: "用例里 `!` 是「前驱条件已成立」的最短写法",
  },
  "typescript/strict-void-return": {
    kind: "仅限特定文件",
    measured: 1,
    note: "无 program 的 .mjs 上 promisify(execFile) 会被推成 (cb) => void 那个重载，返回 ChildProcess 的 execFile 因此被判成「返回值函数当 void 传」；同一文件在 tsc strict + noUncheckedIndexedAccess 下 0 错。全仓实测唯一命中是 dsh-scrapling 的 test/install-probe.mjs，其余成员 0。",
  },
  "typescript/no-unsafe-type-assertion": {
    kind: "仅限特定文件",
    measured: 844,
    note: "桩件需要 `as never` / `as unknown as` 跨官方名义类型",
  },
  "typescript/require-await": {
    kind: "仅限特定文件",
    measured: 467,
    note: "官方 async 契约的同步实现与测试替身撑不住这条；prod 侧的条数按代码修，不进豁免",
  },
  "eslint/require-await": {
    kind: "与已启用规则互斥",
    measured: 481,
    note:
      "它与 typescript/require-await 是同一条判断的两份实现，不是两条：实测核对（一段无 await 的 " +
      "async 函数、--type-aware）单开各自都报、同开报两次，即 2 errors / 1 defect。" +
      "按 typescript-eslint 官方对 extension rule 的处理方式裁决：留带类型信息的扩展那条、关基线那条。" +
      "覆盖范围没有因此变小：全仓逐行去重实测 514 行两点同报、typescript 独有 0 行、eslint 独有只落在" +
      "用例范围与配置自身的中间态；而 --type-aware 实测对 .mjs 也会由扩展那条报出，" +
      "所以 scripts/*.mjs 面不需要基线那条补位。用例文件由 TEST_OVERRIDES 整族豁免",
  },
  "eslint/max-lines-per-function": { kind: "仅限特定文件", measured: 365, note: "同上" },
  "eslint/max-lines": {
    kind: "仅限特定文件",
    measured: 54,
    note: "单个用例文件的长度不作为缺陷信号",
  },
  "node/no-top-level-await": {
    kind: "仅限特定文件",
    measured: 53,
    note: "脚本以 node 直接执行，顶层 await 是 ESM 常态；prod 侧 0 条",
  },
  "typescript/strict-boolean-expressions": {
    kind: "仅限特定文件",
    measured: 0,
    note: "scripts/*.mjs 无类型面，隐式 any 上无从判定",
  },
  "typescript/no-implied-eval": {
    kind: "仅限特定文件",
    measured: 0,
    note: "同上：这条要类型信息才能判",
  },
  "typescript/no-unsafe-member-access": {
    kind: "仅限特定文件",
    measured: 0,
    note: "无类型标注的脚本里每个值都落进隐式 any",
  },
  "typescript/no-unsafe-call": {
    kind: "仅限特定文件",
    measured: 0,
    note: NOTE_UNSAFE_SAME_AS_MEMBER_ACCESS,
  },
  "typescript/no-unsafe-assignment": {
    kind: "仅限特定文件",
    measured: 0,
    note: NOTE_UNSAFE_SAME_AS_MEMBER_ACCESS,
  },
  "typescript/no-unsafe-return": {
    kind: "仅限特定文件",
    measured: 0,
    note: NOTE_UNSAFE_SAME_AS_MEMBER_ACCESS,
  },
  "typescript/no-unsafe-argument": {
    kind: "仅限特定文件",
    measured: 0,
    note: NOTE_UNSAFE_SAME_AS_MEMBER_ACCESS,
  },
  "typescript/require-array-sort-compare": {
    kind: "仅限特定文件",
    measured: 0,
    note: "无类型脚本里「比较器缺失」判不出来",
  },
  "unicorn/no-process-exit": {
    kind: "仅限特定文件",
    measured: 2,
    note: "CLI 脚本的 process.exit 就是它的返回方式",
  },
  "eslint/no-continue": {
    kind: "仅限特定文件",
    measured: 53,
    note: "只对 scripts/ 豁免：TS 侧实测 0 条（包代码本来就不用 continue），908 行的门禁脚本改成嵌套 if 只会更难读",
  },
  "unicorn/max-nested-calls": {
    kind: "仅限特定文件",
    measured: 59,
    note: "只对 scripts/ 豁免：TS 侧实测 0 条；CLI 脚本里链式 map/filter/join 的深度由数据形状决定，不指向缺陷",
  },
  "unicorn/no-useless-undefined": {
    kind: "仅限特定文件",
    measured: 0,
    note: "脚本侧同上调；prod 仍按配置项 checkArguments:false 生效",
  },

  // ===== react 插件（owner 决定启用）的存量处置 =====
  // 前五条是 React Compiler 的实验性规则（上游默认关闭），与 client 卡片的「宿主挂载适配器」形态
  // 整体冲突：卡片在 effect 里同步宿主态到 store、渲染期读 ref、内联闭包传 hook，是适配器
  // 形态而非交互组件渲染形态。单项收敛（useSyncExternalStore 化、闭包提升）留给源码收敛批次；
  // measured 为启用后实测条数（58 条里除 react-hooks 7 条外的全部）。
  "react/set-state-in-effect": {
    kind: "与官方形态冲突",
    measured: 16,
    note: "卡片用 effect 同步宿主态到 store 是挂载适配器形态；Compiler 建议的 render 期推导要改写 12 份适配器的状态流",
  },
  "react/no-deriving-state-in-effects": {
    kind: "与官方形态冲突",
    measured: 7,
    note: "适配器形态里「props/state 派生值在 effect 对齐宿主」是挂载动作，不是可下沉到 render 的纯派生",
  },
  "react/exhaustive-effect-dependencies": {
    kind: "与官方形态冲突",
    measured: 8,
    note: "Compiler 版依赖审计对适配器的内联闭包全量追问；与 react-hooks/exhaustive-deps（保留并已修）形成双门，留后者",
  },
  "react/hooks": {
    kind: "与官方形态冲突",
    measured: 13,
    note: "「同一 hook 函数跨渲染同引用」在适配器的内联闭包形态下整体不成立；收敛批次把闭包提升后再回来开",
  },
  "react/refs": {
    kind: "与官方形态冲突",
    measured: 1,
    note: "挂载适配器在 render 期读 ref 对齐宿主布局；收敛批次改成挂载后读",
  },
  "react/todo": {
    kind: "上游不推荐",
    measured: 6,
    note: "报的是 React 编译器 BuildHIR 自己不支持 try/catch(-finally) 的上游 TODO，不是代码缺陷",
  },
};

/**
 * 已退役的 off 豁免清单：这些规则原先被关成 off，豁免撤销后必须保持开启。
 *
 * `definePluginConfig` 出口处会扫最终 rules 与每一条 override，任何一层把它们重新写成 off 都抛；
 * `offReasons` 也不能恢复这条豁免。这里的“退役”指的是 off 条目被撤销，不是规则本身被移出规则表
 * —— 它由 `categories.restriction` 全局开着（不是靠 {@link BASE_RULES} 里一条显式条目，
 * 那两处概念不同：categories 是整类开关，BASE_RULES 是逐条设置），所以任何 off 都是复辟。
 */
export const RETIRED_OFFS: string[] = ["typescript/no-empty-object-type"];

export const READONLY_SYNC_ALLOWLIST: string[] = [
  "existsSync",
  "readFileSync",
  "readdirSync",
  "readSync",
  "realpathSync",
  "statSync",
];

const BASE_PLUGINS: NonNullable<OxlintConfig["plugins"]> = [
  "eslint",
  "typescript",
  "unicorn",
  "oxc",
  "node",
  "promise",
  "vitest",
  "import",
  // react（捆 react / react-hooks / react-refresh / React Compiler 四组规则）+ jsx-a11y：
  // 带客户端部分的消费仓的卡片界面是 React（createElement 形态），这两组规则是 owner 决定要启用的。
  // 存量按本仓的规则处置：能修的修，确属形态冲突的进 OFF_JUSTIFICATIONS（kind+measured+note）。
  "react",
  "jsx-a11y",
];

/**
 * oxlint 的 **JS plugin** 面（`jsPlugins`，官方标注 alpha、不受 semver 保护）。
 *
 * 四个常挂插件各补一类 oxlint 内建没有的检查：
 *  - `eslint-plugin-sonarjs`：同形/重复（本基线的 `SONARJS_RULES`）；
 *  - `eslint-plugin-regexp`：正则正确性、无用断言与 ReDoS（`REGEXP_RULES`）；
 *  - `eslint-plugin-zod`：zod 4 schema 的形态与迁移（`ZOD_RULES`）；
 *  - `@e18e/eslint-plugin`：现代 API 的增量规则（`E18E_RULES`，只取不与内建重复的那一族）。
 *
 * 入口必须是**能解析到文件的路径**：裸包名在 pnpm 布局里从包目录报 `Cannot find module`，
 * 配置就整份加载失败。所以这里用 `createRequire` 从本模块解析，绝对路径不落进任何配置文件。
 *
 * 惰性求值而不是模块顶层常量：这些包是消费方自备的工具链（不进 peerDependencies——npm 7+
 * 会去满足 optional peer，而 oxlint 的 peerOptional `vite-plus` 把 vitest 钉成 5.0.1，
 * 与 `vitest >= 5.0.2` 无交集，结果是消费方装本包直接 ERESOLVE）。顶层求值会让**不读这套配置的**
 * 的消费者也在 `import` 那一刻撞 MODULE_NOT_FOUND；挪进来之后缺包只影响真正调用
 * `definePluginConfig()` 的那条路径，且报的是能照着做的话。
 */
interface BundledJsPlugin {
  /** 报错与调用方入口识别用的插件名。 */
  label: string;
  /** 必须装到本包或调用方的包名（报错信息里点名）。 */
  packageName: string;
  /** 包名之外的候选入口说明符。 */
  extraCandidates?: string[];
}

const SONARJS_PLUGIN: BundledJsPlugin = {
  label: "sonarjs",
  packageName: "eslint-plugin-sonarjs",
  extraCandidates: ["eslint-plugin-sonarjs/cjs/plugin.js"],
};

const REGEXP_PLUGIN: BundledJsPlugin = {
  label: "regexp",
  packageName: "eslint-plugin-regexp",
};

const ZOD_PLUGIN: BundledJsPlugin = {
  label: "zod",
  packageName: "eslint-plugin-zod",
};

const E18E_PLUGIN: BundledJsPlugin = {
  label: "e18e",
  packageName: "@e18e/eslint-plugin",
};

const BUNDLED_JS_PLUGINS: BundledJsPlugin[] = [
  SONARJS_PLUGIN,
  REGEXP_PLUGIN,
  ZOD_PLUGIN,
  E18E_PLUGIN,
];

/**
 * 入口是否由调用方显式供给某个插件。
 *
 * - 对象形态 `{ name, specifier }`：`name` 就是 oxlint 注册的命名空间，**只有等于
 *   `plugin.label` 才算**。路径不参与命名空间判断——`{ name: "regexp-ext", specifier: <regexp 路径> }`
 *   注册出来的是 `regexp-ext/*`，补不上 `regexp/*` 的缺，也会让本包那份 regexp 被错误跳过。
 * - 字符串形态：按包名/包路径段判断。`file://` 先转成本地路径；`eslint-plugin-regexp-fork.js`
 *   这类同名前缀不匹配，`/tmp/sonar-copy/plugin.js` 这种裸拷贝路径也识别不出来——后者要用对象形态
 *   显式给出命名空间（这也正是对象形态存在的理由）。
 */
function suppliesPlugin(entry: ExternalPluginEntry, plugin: BundledJsPlugin): boolean {
  if (typeof entry !== "string") {
    return entry.name === plugin.label;
  }
  let text = entry;
  if (text.startsWith("file:")) {
    try {
      text = fileURLToPath(text);
    } catch {
      return false;
    }
  }
  const normalized = text.replaceAll("\\", "/");
  const packageName = plugin.packageName.replaceAll("\\", "/");
  return (
    normalized === packageName ||
    normalized.startsWith(`${packageName}/`) ||
    normalized === `node_modules/${packageName}` ||
    normalized.startsWith(`node_modules/${packageName}/`) ||
    normalized.includes(`/node_modules/${packageName}/`) ||
    normalized.endsWith(`/node_modules/${packageName}`) ||
    normalized.includes(`/${packageName}/`) ||
    normalized.endsWith(`/${packageName}`)
  );
}

function entryText(entry: ExternalPluginEntry): string {
  return typeof entry === "string" ? entry : `${entry.name} -> ${entry.specifier}`;
}

interface ModuleResolution {
  readonly requireResolve: (specifier: string) => string;
  readonly importResolve: (specifier: string) => string;
}

const RESOLUTION_ERROR_CODES = new Set([
  "MODULE_NOT_FOUND",
  "ERR_MODULE_NOT_FOUND",
  "ERR_PACKAGE_PATH_NOT_EXPORTED",
  "ERR_UNSUPPORTED_DIR_IMPORT",
  "ERR_INVALID_MODULE_SPECIFIER",
  "ERR_UNSUPPORTED_ESM_URL_SCHEME",
]);

function isResolutionError(error: unknown): boolean {
  return (
    error instanceof Error &&
    "code" in error &&
    typeof error.code === "string" &&
    RESOLUTION_ERROR_CODES.has(error.code)
  );
}

/**
 * 先 `require.resolve`、再 `import.meta.resolve`。
 *
 * `require.resolve` 只走 `require` 条件：ESM-only 包的 `exports` 没有 `require` 分支时会抛
 * `ERR_PACKAGE_PATH_NOT_EXPORTED`，原先的 `catch {}` 会把它翻译成误导性的“解析不到”。这里只吞
 * 解析类错误码，未知错误原样抛；`import.meta.resolve` 返回 `file://` URL，交给 oxlint 前转成路径。
 * 导出这个纯函数是为了让回退在单测里注桩走到，不用真造一个 ESM-only 包。
 * 解析不到返回 `null`（不是 undefined）：`typescript/consistent-return` 在
 * `treatUndefinedAsUnspecified: true` 下会把显式 undefined 当成“没返回值”，
 * 与成功路径的 string 冲突；`null` 是明确的“查无此项”。
 */
function attemptResolution(resolve: () => string): string | undefined {
  let resolved: string | undefined;
  try {
    resolved = resolve();
  } catch (error) {
    if (!isResolutionError(error)) {
      throw error;
    }
  }
  return resolved;
}

export function resolveModuleEntry(specifier: string, resolution: ModuleResolution): string | null {
  const required = attemptResolution(() => resolution.requireResolve(specifier));
  if (required !== undefined) {
    return required;
  }
  const imported = attemptResolution(() => resolution.importResolve(specifier));
  if (imported === undefined) {
    return null;
  }
  return imported.startsWith("file:") ? fileURLToPath(imported) : imported;
}

function defaultModuleResolution(): ModuleResolution {
  const fromModule = createRequire(import.meta.url);
  return {
    requireResolve: (specifier) => fromModule.resolve(specifier),
    importResolve: (specifier) => import.meta.resolve(specifier),
  };
}

/**
 * 解析某条 JS plugin 的入口。
 * @returns 能解析到文件的绝对路径
 * @throws 候选路径都解析不到时，写明该装什么、以及自备入口时的替代接法
 */
function resolvePluginEntry(plugin: BundledJsPlugin): string {
  const resolution = defaultModuleResolution();
  const tried: string[] = [];
  for (const candidate of [plugin.packageName, ...(plugin.extraCandidates ?? [])]) {
    const resolved = resolveModuleEntry(candidate, resolution);
    if (resolved !== null) {
      return resolved;
    }
    tried.push(candidate);
  }
  throw new Error(
    `oxlint 基线要挂 ${plugin.packageName}，但从本包解析不到它（试过 ${tried.join("、")}）。` +
      `要么在本包 devDependencies 里装 ${plugin.packageName}，` +
      `要么把你自己解析到的 ${plugin.label} 入口经 definePluginConfig({ jsPlugins: [...] }) 传进来` +
      `（字符串入口须指向 ${plugin.packageName}；自带副本时用 { name: "${plugin.label}", specifier: ... }）。`,
  );
}

function assertSingleSupplied(
  plugin: BundledJsPlugin,
  supplied: readonly ExternalPluginEntry[],
): void {
  if (supplied.length > 1) {
    throw new Error(
      `jsPlugins 里有多条入口都指向 ${plugin.label}（${supplied.map((entry) => entryText(entry)).join("、")}）；` +
        `只允许一条，否则 oxlint 会把同一个插件注册两次` +
        `（实测报 Plugin name '${plugin.label}' is already registered）。`,
    );
  }
}

/**
 * 组装 sonarjs 的入口：调用方显式供给 sonarjs 时只用它，否则解析本包那一份。
 *
 * 为什么要有这一层而不是直接 `[resolvePluginEntry(SONARJS_PLUGIN), ...(jsPlugins ?? [])]`：
 * 那写法无条件先求值，于是「调用方自带入口」这条官方预留的退路在缺 sonarjs 时**用不了**——
 * 抛错发生在调用方的入口被用上之前，报错信息给的补救办法照做必然再报同一条。
 * 分支规则：
 *  - 调用方带了指向 sonarjs 的入口 → 不再解析本包（`resolve` 一次都不调用）；
 *  - 调用方只带了别家插件、或没带 → 解析失败照旧抛那条可操作的信息。SONARJS_RULES
 *    无条件引用 sonarjs，只带别家插件满足不了它：那种失败会推迟到 oxlint 装载配置那一刻
 *    （`Plugin 'sonarjs' not found`），可操作的成因必须在这里先抛出来，而不是留到后面被掩盖。
 *
 * 导出且把解析器做成入参，是为了「解析失败」那一支在**本仓**可测：本仓 devDependencies
 * 装着 sonarjs，真实的解析路径永远成功，那两个分支就只能靠注入 stub 走到（与 `LauncherLocator`、
 * `ProjectKeyOptions.realpath` 同一套可注入选项的取舍）。
 *
 * ⚠ `definePluginConfig` **不**走这里：它挂的是四个常驻插件，组装在
 * {@link resolveBundledJsPlugins}（那一条对每个插件都做了同一套供给/去重判定）。本函数保留为
 * sonarjs 单插件的独立入口——下游要自己拼一份只含 sonarjs 的 `jsPlugins` 时可以直接用；
 * 仓内目前只有 `test/config-oxlint.test.ts` 在调它，所以它的行为由那份用例负责盯住，
 * 不要因为「生产没人调」就把它删掉：它是 `./config/oxlint` 已发布的导出面。
 *
 * @param callerPlugins - 调用方经 `jsPlugins` 传入的入口；undefined / 空数组均可
 * @param resolve - sonarjs 入口解析器（生产用真实实现，测试注桩）
 * @returns 交给 oxlint 的 jsPlugins 数组
 */
export function resolveJsPlugins(
  callerPlugins: NonNullable<OxlintConfig["jsPlugins"]> | undefined,
  resolve: () => string = () => resolvePluginEntry(SONARJS_PLUGIN),
): NonNullable<OxlintConfig["jsPlugins"]> {
  const caller = callerPlugins ?? [];
  const supplied = caller.filter((entry) => suppliesPlugin(entry, SONARJS_PLUGIN));
  assertSingleSupplied(SONARJS_PLUGIN, supplied);
  return supplied.length === 1 ? [...caller] : [resolve(), ...caller];
}

/**
 * 组装全部常挂插件的 `jsPlugins`：四个插件都按同一条策略处理——调用方显式供给对应命名空间
 * 时只使用该份，否则从本包解析并前置；未匹配任何 bundled 插件的调用方入口原样追加。
 *
 * 两个细节是这次修复的核心：
 *  - 每个插件最多一条调用方入口，多条直接抛；原先只按 `entry !== bundled` 去重，同一个路径的
 *    字符串与对象会生成两条数组条目（oxlint 1.94 恰好容忍），不同安装路径则直接
 *    `Plugin name '...' is already registered`。
 *  - 对象入口的 `name` 必须等于插件 label，字符串入口按包路径段判断；不再把
 *    `name + specifier` 拼成一个字符串做子串匹配（那会误认同名前缀包，也会让别名的 regexp
 *    顶掉本包那份、最终报 `Plugin 'regexp' not found`）。
 *
 * 导出并把解析器做成可注入，是为了缺包与 ESM-only 分支在本仓可测：本仓 devDependencies
 * 装着这四个包，真实解析永远成功，失败支只能靠 stub 走到。
 *
 * @param callerPlugins - 调用方经 `jsPlugins` 传入的入口
 * @param resolvers - 按插件 label 注入的入口解析器（生产用默认实现，测试注桩）
 * @returns 交给 oxlint 的 jsPlugins 数组
 */
export function resolveBundledJsPlugins(
  callerPlugins: NonNullable<OxlintConfig["jsPlugins"]> | undefined,
  resolvers: Record<string, () => string> = {},
): NonNullable<OxlintConfig["jsPlugins"]> {
  const caller = callerPlugins ?? [];
  const entries: ExternalPluginEntry[] = [];
  const supplied = new Set<ExternalPluginEntry>();
  for (const plugin of BUNDLED_JS_PLUGINS) {
    const matches = caller.filter((entry) => suppliesPlugin(entry, plugin));
    assertSingleSupplied(plugin, matches);
    const match = matches.at(0);
    if (match === undefined) {
      const resolve = resolvers[plugin.label] ?? (() => resolvePluginEntry(plugin));
      entries.push(resolve());
    } else {
      entries.push(match);
      supplied.add(match);
    }
  }
  for (const entry of caller) {
    if (!supplied.has(entry)) {
      const matched = BUNDLED_JS_PLUGINS.some((plugin) => suppliesPlugin(entry, plugin));
      if (!matched) {
        entries.push(entry);
      }
    }
  }
  return entries;
}

/**
 * 逐条写出而不是通配：JS plugin 的 alpha 面里，一条规则改名或新增就可能整份配置解析失败
 * （oxlint 对未知规则名的行为是**整份配置拒绝加载**，比静默放行更糟）。
 * 挂载集合与实测条数一并写在这里（owner 的要求：挂上就立即全修，不留待办、
 * 不靠关规则过关）：`no-duplicate-string` 全仓 291 条、`cognitive-complexity` 22 条按代码修完，
 * 两条都用**默认阈值**，不调 option（调阈值就是把标准改成能通过的样子）。
 */
export const SONARJS_RULES: RuleTable = {
  "sonarjs/no-identical-functions": "error",
  "sonarjs/no-duplicated-branches": "error",
  "sonarjs/no-all-duplicated-branches": "error",
  "sonarjs/no-collapsible-if": "error",
  "sonarjs/no-identical-conditions": "error",
  "sonarjs/no-identical-expressions": "error",
  "sonarjs/no-duplicate-string": "error",
  "sonarjs/cognitive-complexity": "error",
  "sonarjs/max-switch-cases": "error",
  "sonarjs/no-inverted-boolean-check": "error",
  "sonarjs/no-duplicate-in-composite": "error",
  "sonarjs/duplicates-in-character-class": "error",
  "sonarjs/no-useless-catch": "error",
  "sonarjs/no-extra-arguments": "error",
  "sonarjs/no-redundant-assignments": "error",
  "sonarjs/prefer-single-boolean-return": "error",
  "sonarjs/label-position": "error",
};

/**
 * `eslint-plugin-regexp` recommended 里带 `regexp/` 前缀的全部规则（60 条）。
 *
 * 同 preset 另有 7 条不带插件前缀的 eslint 规则：no-control-regex / no-misleading-character-class /
 * no-regex-spaces / prefer-regex-literals / no-invalid-regexp / no-useless-backreference /
 * no-empty-character-class。oxlint 的内建 eslint 插件已有同名规则，重复挂只会把同一个缺陷报两遍；
 * recommended 的完整面是 60 + 7 = 67 条，不要把不带前缀的 7 条误记成 4 条。
 *
 * 实测（oxlint 1.90、9 包，含既有代码）：95 条命中，prod 34 / test 56 / 其余 5；其中 56 条所属
 * 规则带 fixer（实测 oxlint 会执行 JS plugin 的 fixer，用 prefer-w 验过）。剩余非 fixer 的
 * `no-super-linear-backtracking` 在测试文件里由 TEST_OVERRIDES 收窄（理由见 OFF_JUSTIFICATIONS）。
 *
 * `no-obscure-range` 允许本仓刻意使用的两个 CJK 范围：把 `[一-鿿]` 改写成 `\u4e00-\u9fff` 只会
 * 让中文正则更难读，而这两个范围的语义在项目里是明确的。
 */
export const REGEXP_RULES: RuleTable = {
  "regexp/confusing-quantifier": "error",
  "regexp/control-character-escape": "error",
  "regexp/match-any": "error",
  "regexp/negation": "error",
  "regexp/no-contradiction-with-assertion": "error",
  "regexp/no-dupe-characters-character-class": "error",
  "regexp/no-dupe-disjunctions": "error",
  "regexp/no-empty-alternative": "error",
  "regexp/no-empty-capturing-group": "error",
  "regexp/no-empty-character-class": "error",
  "regexp/no-empty-group": "error",
  "regexp/no-empty-lookarounds-assertion": "error",
  "regexp/no-empty-string-literal": "error",
  "regexp/no-escape-backspace": "error",
  "regexp/no-extra-lookaround-assertions": "error",
  "regexp/no-invalid-regexp": "error",
  "regexp/no-invisible-character": "error",
  "regexp/no-lazy-ends": "error",
  "regexp/no-legacy-features": "error",
  "regexp/no-misleading-capturing-group": "error",
  "regexp/no-misleading-unicode-character": "error",
  "regexp/no-missing-g-flag": "error",
  "regexp/no-non-standard-flag": "error",
  "regexp/no-obscure-range": ["error", { allowed: ["alphanumeric", "一-鿿", "一-龥"] }],
  "regexp/no-optional-assertion": "error",
  "regexp/no-potentially-useless-backreference": "error",
  "regexp/no-super-linear-backtracking": "error",
  "regexp/no-trivially-nested-assertion": "error",
  "regexp/no-trivially-nested-quantifier": "error",
  "regexp/no-unused-capturing-group": "error",
  "regexp/no-useless-assertions": "error",
  "regexp/no-useless-backreference": "error",
  "regexp/no-useless-character-class": "error",
  "regexp/no-useless-dollar-replacements": "error",
  "regexp/no-useless-escape": "error",
  "regexp/no-useless-flag": "error",
  "regexp/no-useless-lazy": "error",
  "regexp/no-useless-non-capturing-group": "error",
  "regexp/no-useless-quantifier": "error",
  "regexp/no-useless-range": "error",
  "regexp/no-useless-set-operand": "error",
  "regexp/no-useless-string-literal": "error",
  "regexp/no-useless-two-nums-quantifier": "error",
  "regexp/no-zero-quantifier": "error",
  "regexp/optimal-lookaround-quantifier": "error",
  "regexp/optimal-quantifier-concatenation": "error",
  "regexp/prefer-character-class": "error",
  "regexp/prefer-d": "error",
  "regexp/prefer-plus-quantifier": "error",
  "regexp/prefer-predefined-assertion": "error",
  "regexp/prefer-question-quantifier": "error",
  "regexp/prefer-range": "error",
  "regexp/prefer-set-operation": "error",
  "regexp/prefer-star-quantifier": "error",
  "regexp/prefer-unicode-codepoint-escapes": "error",
  "regexp/prefer-w": "error",
  "regexp/simplify-set-operations": "error",
  "regexp/sort-flags": "error",
  "regexp/strict": "error",
  "regexp/use-ignore-case": "error",
};

/**
 * `eslint-plugin-zod` recommended 的 25 条里去掉 `consistent-schema-var-name` 后的 24 条
 * （针对 zod 4；条数由 `test/config-oxlint.test.ts` 直接与插件导出的 `configs.recommended`
 * 逐条比对，不靠这里的注释保鲜——注释写错不会红，但表少一条会）。
 *
 * 实测（oxlint 1.90、9 包）：
 *  - `consistent-import` 默认要求 namespace import，与本仓统一的 `import { z } from "zod"` 冲突；
 *    按参考仓的做法把 syntax 设成 named 后归零。
 *  - `no-number-schema-with-int` 5 条（`z.number().int()` → `z.int()`，fixer 可修）。
 *  - `require-error-message` 5 条待按代码补错误文案。
 *  - `consistent-schema-var-name` 71 条**不挂**：本仓的 schema 常量是大写词（`MAX_DENIES_SCHEMA`、
 *    `STATS_SNAPSHOT_SCHEMA`），规则的默认做法是把 `Schema` 后缀再拼一次，得到
 *    `MAX_DENIES_SCHEMASchema` 这类坏名字；把它当命名缺陷改 71 处只是风格迁移，不指向缺陷。
 *
 * 该插件只对真的 import zod 的文件生效；本仓所有包都声明了 zod，这些规则不会没有实际校验作用。
 */
export const ZOD_RULES: RuleTable = {
  "zod/consistent-import": ["error", { syntax: "named" }],
  "zod/no-any-schema": "error",
  "zod/no-coerce-boolean": "error",
  "zod/no-conflicting-checks": "error",
  "zod/no-duplicate-schema-methods": "error",
  "zod/no-duplicate-union-members": "error",
  "zod/no-empty-custom-schema": "error",
  "zod/no-native-enum": "error",
  "zod/no-number-schema-with-finite": "error",
  "zod/no-number-schema-with-int": "error",
  "zod/no-number-schema-with-is-finite": "error",
  "zod/no-number-schema-with-is-int": "error",
  "zod/no-number-schema-with-safe": "error",
  "zod/no-number-schema-with-step": "error",
  "zod/no-optional-and-default-together": "error",
  "zod/no-promise-schema": "error",
  "zod/no-reshape-on-refined-object": "error",
  "zod/no-schema-with-is-nullable": "error",
  "zod/no-schema-with-is-optional": "error",
  "zod/no-throw-in-refine": "error",
  "zod/no-transform-in-record-key": "error",
  "zod/prefer-top-level-string-formats": "error",
  "zod/require-brand-type-parameter": "error",
  "zod/require-error-message": "error",
};

/**
 * `@e18e/eslint-plugin` recommended 里**不与 oxlint 内建规则重复**的那一族。
 *
 * 刻意不挂的 9 条：
 *  - 实测与内建规则同义，挂上会把同一条缺陷报两遍：`prefer-array-at`（unicorn/prefer-at）、
 *    `prefer-array-some`（unicorn/prefer-array-some）、`prefer-date-now`（unicorn/prefer-date-now）、
 *    `prefer-includes`（unicorn/prefer-includes / typescript/prefer-includes）、
 *    `prefer-nullish-coalescing`（typescript/prefer-nullish-coalescing）、
 *    `prefer-object-has-own`（eslint/prefer-object-has-own）、`prefer-regex-test`
 *    （unicorn/prefer-regexp-test）、`prefer-spread-syntax`（unicorn/prefer-spread；某个消费方的
 *    sidecar 已为后者做过文件级 off，再挂本条会把那个冲突原样带回来）。
 *  - `prefer-string-fromcharcode` 与已启用的 `unicorn/prefer-code-point` **方向相反**：前者的
 *    fixer 把 `String.fromCodePoint` 改回 `String.fromCharCode`，后者要求反过来。实测在一个
 *    消费方上执行 `--fix` 会把 15 处 `fromCodePoint` 改写成 `fromCharCode`，其中含非 BMP
 *    码点时运行语义会变，故整条不挂（不是"重复"，是互斥）。
 *
 * 实测非重复规则当前命中：`prefer-array-from-map` 25、`prefer-array-fill` 5（都带 fixer）；
 * `ban-dependencies` 唯一命中落在某个消费方的脚本，由 SCRIPTS_OVERRIDES 收窄（理由见
 * OFF_JUSTIFICATIONS）。
 *
 * `prefer-static-regex` 全仓 1778 条（生产 78、测试 1672、其余 28），且没有 fixer：基线全局
 * off，只在 PROD_OVERRIDES 的生产文件上开。测试里的内联正则不构成性能问题，生产侧按代码提到
 * 模块作用域。
 */
export const E18E_RULES: RuleTable = {
  "e18e/ban-dependencies": "error",
  "e18e/prefer-array-fill": "error",
  "e18e/prefer-array-from-map": "error",
  "e18e/prefer-array-to-reversed": "error",
  "e18e/prefer-array-to-sorted": "error",
  "e18e/prefer-array-to-spliced": "error",
  "e18e/prefer-static-regex": "off",
  "e18e/prefer-timer-args": "error",
  "e18e/prefer-url-canparse": "error",
};

const BASE_CATEGORIES: NonNullable<OxlintConfig["categories"]> = {
  correctness: "error",
  suspicious: "error",
  style: "error",
  perf: "error",
  restriction: "error",
  pedantic: "error",
  nursery: "error",
};

/**
 * `options` 是 **root-only** 字段：从上层目录一次 lint 多个包时，oxlint 会硬报
 * `The options.typeAware option is only supported in the root config`。
 * 因此「每包一份配置」的拓扑只能以包目录为 cwd 跑（`pnpm -r run lint` 天然满足），
 * workspace 根那份只管 `scripts/`。
 */
const BASE_OPTIONS: NonNullable<OxlintConfig["options"]> = {
  typeAware: true,
  typeCheck: true,
  denyWarnings: true,
  maxWarnings: 0,
  reportUnusedDisableDirectives: "error",
  respectEslintDisableDirectives: false,
};

/**
 * 排除名单只留"生成物与非源码树"：`client.js`/`host.js` 是 build 产物，`coverage/`、`dist/`、
 * `.toolchain/`、`node_modules/` 同理。
 *
 * 原则是"**人写的源码一律在 lint 范围内**"：配置文件与 bundler 脚本（`*.config.ts`、
 * `*.config.mjs`、`build-*.mjs`）都属人写的，排掉就等于开盲区——实测把这类文件排掉后，
 * 会积累出指向根本不会被 lint 的规则名的失效 `oxlint-disable` 注释（删除后没有任何检查报出）。
 * `*.mjs` 由 UNTYPED_SCRIPT_OVERRIDES 按文体收窄（类型信息类规则对无类型 .mjs 无从计算），
 * 而不是整片豁免。
 */
const BASE_IGNORE_PATTERNS: string[] = [
  "**/node_modules/**",
  ".toolchain/**",
  "coverage/**",
  "dist/**",
  "client.js",
  "host.js",
];

/**
 * oxlint 认识的 vitest 规则全集（取自 `oxlint --rules` 的表格，79 条）。整族在基线 off，再由
 * TEST_FILE_OVERRIDES 在用例文件上 on —— 理由见 OFF_JUSTIFICATIONS 里的 `vitest/*`。
 *
 * padding 族只留聚合规则 `padding-around-all` 在用例文件上开启：它逐条组合了
 * after-all / after-each / before-all / before-each / describe / expect-groups / test-blocks
 * 的全部检查，七条细粒度规则同时开启只会在同一处重复报同一条缺空行。
 *
 * 这是一张**快照**，不是「上游新增规则自动落在生产文件之外」的机制：`categories` 是全局
 * error 开关，上游在任一 category 里新增 vitest 规则，它就会先作用到每一个 host.ts。
 * 拦这一步的是 test/config-oxlint.test.ts 的一致性用例——它拿 `oxlint --rules` 的实际输出与
 * 本数组逐条对照，上游新增/删除规则即失败，由人工同步名单（需要豁免的再补依据）。
 */
export const VITEST_ALL_RULES: string[] = [
  "vitest/consistent-each-for",
  "vitest/consistent-test-filename",
  "vitest/consistent-test-it",
  "vitest/consistent-vitest-vi",
  "vitest/expect-expect",
  "vitest/hoisted-apis-on-top",
  "vitest/max-expects",
  "vitest/max-nested-describe",
  "vitest/no-alias-methods",
  "vitest/no-commented-out-tests",
  "vitest/no-conditional-expect",
  "vitest/no-conditional-in-test",
  "vitest/no-conditional-tests",
  "vitest/no-disabled-tests",
  "vitest/no-duplicate-hooks",
  "vitest/no-focused-tests",
  "vitest/no-hooks",
  "vitest/no-identical-title",
  "vitest/no-import-node-test",
  "vitest/no-importing-vitest-globals",
  "vitest/no-interpolation-in-snapshots",
  "vitest/no-large-snapshots",
  "vitest/no-mocks-import",
  "vitest/no-restricted-matchers",
  "vitest/no-restricted-vi-methods",
  "vitest/no-standalone-expect",
  "vitest/no-test-prefixes",
  "vitest/no-test-return-statement",
  "vitest/no-unneeded-async-expect-function",
  "vitest/padding-around-after-all-blocks",
  "vitest/padding-around-after-each-blocks",
  "vitest/padding-around-all",
  "vitest/padding-around-before-all-blocks",
  "vitest/padding-around-before-each-blocks",
  "vitest/padding-around-describe-blocks",
  "vitest/padding-around-expect-groups",
  "vitest/padding-around-test-blocks",
  "vitest/prefer-called-exactly-once-with",
  "vitest/prefer-called-once",
  "vitest/prefer-called-times",
  "vitest/prefer-called-with",
  "vitest/prefer-comparison-matcher",
  "vitest/prefer-describe-function-title",
  "vitest/prefer-each",
  "vitest/prefer-equality-matcher",
  "vitest/prefer-expect-assertions",
  "vitest/prefer-expect-resolves",
  "vitest/prefer-expect-type-of",
  "vitest/prefer-hooks-in-order",
  "vitest/prefer-hooks-on-top",
  "vitest/prefer-import-in-mock",
  "vitest/prefer-importing-vitest-globals",
  "vitest/prefer-lowercase-title",
  "vitest/prefer-mock-promise-shorthand",
  "vitest/prefer-mock-return-shorthand",
  "vitest/prefer-snapshot-hint",
  "vitest/prefer-spy-on",
  "vitest/prefer-strict-boolean-matchers",
  "vitest/prefer-strict-equal",
  "vitest/prefer-to-be",
  "vitest/prefer-to-be-falsy",
  "vitest/prefer-to-be-object",
  "vitest/prefer-to-be-truthy",
  "vitest/prefer-to-contain",
  "vitest/prefer-to-have-been-called-times",
  "vitest/prefer-to-have-length",
  "vitest/prefer-todo",
  "vitest/require-awaited-expect-poll",
  "vitest/require-hook",
  "vitest/require-local-test-context-for-concurrent-snapshots",
  "vitest/require-mock-type-parameters",
  "vitest/require-test-timeout",
  "vitest/require-to-throw-message",
  "vitest/require-top-level-describe",
  "vitest/valid-describe-callback",
  "vitest/valid-expect",
  "vitest/valid-expect-in-promise",
  "vitest/valid-title",
  "vitest/warn-todo",
];

/** 整族在用例文件上开回来时仍然豁免的那几条（理由逐条在 OFF_JUSTIFICATIONS）。 */
const VITEST_STILL_OFF_IN_TEST_FILES = new Set<string>([
  // padding 族只留聚合规则 `padding-around-all`：七条细粒度规则与它逐条重复，
  // 同时开启会在同一位置产生多条同义诊断。聚合规则本身仍由 TEST_FILE_OVERRIDES 打开。
  "vitest/padding-around-after-all-blocks",
  "vitest/padding-around-after-each-blocks",
  "vitest/padding-around-before-all-blocks",
  "vitest/padding-around-before-each-blocks",
  "vitest/padding-around-describe-blocks",
  "vitest/padding-around-expect-groups",
  "vitest/padding-around-test-blocks",
  "vitest/no-conditional-in-test",
  "vitest/no-hooks",
  "vitest/no-importing-vitest-globals",
  "vitest/prefer-called-times",
  "vitest/prefer-describe-function-title",
  "vitest/prefer-expect-assertions",
  "vitest/prefer-import-in-mock",
  "vitest/prefer-importing-vitest-globals",
  "vitest/prefer-to-be-falsy",
  "vitest/prefer-to-be-truthy",
  "vitest/require-test-timeout",
]);

export const BASE_RULES: RuleTable = {
  "eslint/one-var": ["error", "never"],
  "eslint/func-style": [
    "error",
    "declaration",
    { allowArrowFunctions: true, overrides: { namedExports: "ignore" } },
  ],
  "eslint/id-length": ["error", { exceptions: ["a", "i", "t", "x", "y", "z"] }],
  "eslint/init-declarations": ["error", "never", { ignoreForLoopInit: true }],
  "eslint/max-lines": ["error", { max: 2000, skipBlankLines: true, skipComments: true }],
  "eslint/max-lines-per-function": [
    "error",
    { max: 120, skipBlankLines: true, skipComments: true },
  ],
  "eslint/complexity": "error",
  "eslint/max-params": ["error", { max: 5 }],
  "eslint/max-statements": ["error", 50],
  "eslint/no-console": ["error", { allow: ["warn", "error", "info"] }],
  // start 模式只拦「注释以这四个词开头」：anywhere 会把 `todo/write` 事件名、`api_key:xxx` 脱敏示例
  // 这类领域词一起判违规，而为通过检查改写它们恰恰是注释纪律要禁止的事。
  "eslint/no-warning-comments": [
    "error",
    { terms: ["todo", "fixme", "xxx", "hack"], location: "start" },
  ],
  "eslint/no-param-reassign": "error",
  "eslint/no-underscore-dangle": [
    "error",
    {
      allow: [
        "__memoryInsightCardApplied",
        "__memoryTdaiCardApplied",
        "__sessionRescueApplied",
        "__wukilDevToolsCardApplied",
      ],
    },
  ],
  // 风格偏好类整族关掉（no-magic-numbers / sort-keys / capitalized-comments / no-ternary …），
  // 每条的类别与实测条数在 OFF_JUSTIFICATIONS 里；配置加载会要求它们在册。
  "eslint/no-magic-numbers": "off",
  "eslint/sort-keys": "off",
  "eslint/sort-imports": "off",
  "eslint/capitalized-comments": "off",
  "eslint/no-ternary": "off",
  "eslint/no-undefined": "off",
  "eslint/no-void": "off",
  "eslint/no-duplicate-imports": "off",
  // require-await 一族：`eslint/require-await` 与 `typescript/require-await` 是同一条判断的两份实现，
  // 同开会把一个缺陷报两次（实测同一段无 await 的 async 函数在 --type-aware 下报 2 errors / 1 defect）。
  // 按 typescript-eslint 对 extension rule 的官方处理留扩展那条、关基线那条；全仓实测两份实现的判断
  // 范围在非用例代码上重合（逐行去重：514 行同点、typescript 独有 0 行、eslint 独有只有本配置
  // 自己的一份中间态），而 `options.typeAware: true` 是常开的 ⇒ .mjs/.cjs 也归扩展那条管
  //（实测 --type-aware 下它对 .mjs 同样报出）。用例文件仍整族豁免（见 TEST_OVERRIDES）。
  "eslint/require-await": "off",
  // import 插件按契约类开（no-cycle / named / first 走 categories），下面这几条与官方形态
  // 冲突或属风格偏好，理由与条数在册。
  "import/no-named-export": "off",
  "import/group-exports": "off",
  "import/exports-last": "off",
  "import/prefer-default-export": "off",
  "import/no-nodejs-modules": "off",
  "import/no-relative-parent-imports": "off",
  "import/max-dependencies": ["error", { max: 50 }],
  // 官方 cordis 入口形态就是 default export：`vendor/cordis/src/registry.ts` 的
  // `RegistryService.plugin()` 登记 runtime 时直接读 name/Config/apply，
  // `vendor/loader/src/index.ts` 的 `unwrapExports` 先 unwrap `default`。
  // 禁止默认导出等于禁止 12 个 bundle 的入口写法，属与官方形态冲突，不是无关告警。
  "import/no-default-export": "off",
  // 实测 12 条 = 12 个 bundle 入口（用独立的 -c 配置逐包复测，含测试文件同为 12）：
  // 官方入口形态就是 `export default { name, Config, apply }`
  // （vendor/cordis/src/registry.ts 的 `RegistryService.plugin()` 直接读这三个字段），
  // 要求先具名再导出等于改官方形态。
  "import/no-anonymous-default-export": "off",
  // 具名导出的默认对象上做成员访问是本仓对 cordis 官方声明的常态用法。
  "import/no-named-as-default-member": "off",
  // TS 7.0.2 对「同模块的分立 value import + import type」会丢 value 绑定
  // （lesson-loop/rules-reader.ts 实测 TS2307）；`prefer-top-level-if-only-type-imports`
  // 正好允许「有 value 时用 inline type、纯类型时用顶层 import type」，避开该形态（收编时各仓实测 0 条）。
  "import/consistent-type-specifier-style": ["error", "prefer-top-level-if-only-type-imports"],
  "import/no-duplicates": "error",
  "import/no-cycle": "error",
  "import/named": "error",
  "import/first": "error",
  "import/newline-after-import": "error",
  "node/no-process-env": "off",
  "node/no-sync": ["error", { ignores: READONLY_SYNC_ALLOWLIST }],
  "node/no-top-level-await": "error",
  "oxc/no-async-await": "off",
  "oxc/no-optional-chaining": "off",
  "oxc/no-rest-spread-properties": "off",
  "promise/always-return": "error",
  "promise/no-promise-in-callback": ["error", { exemptDeclarations: true }],
  "promise/no-return-wrap": "error",
  "promise/param-names": "error",
  // `.then` 链与仓库选定的 async/await 侧冲突：开 error，让 13 条存量按代码改成 await。
  "promise/prefer-await-to-then": "error",
  "typescript/consistent-type-imports": ["error", { disallowTypeAnnotations: false }],
  "typescript/explicit-function-return-type": [
    "error",
    {
      allowDirectConstAssertionInArrowFunctions: true,
      allowExpressions: true,
      allowHigherOrderFunctions: true,
      allowIIFEs: true,
      allowTypedFunctionExpressions: true,
      allowedNames: ["handler", "callback"],
    },
  ],
  "typescript/no-explicit-any": "error",
  "typescript/no-floating-promises": "error",
  "typescript/no-unsafe-assignment": "error",
  "typescript/no-unsafe-type-assertion": "error",
  "typescript/no-non-null-assertion": "error",
  "typescript/require-await": "error",
  "typescript/prefer-readonly-parameter-types": "off",
  "typescript/promise-function-async": ["error", { checkArrowFunctions: false }],
  "typescript/consistent-return": ["error", { treatUndefinedAsUnspecified: true }],
  "typescript/only-throw-error": "error",
  "unicorn/no-array-reduce": ["error", { allowSimpleOperations: true }],
  "unicorn/no-null": "off",
  "unicorn/no-useless-undefined": ["error", { checkArguments: false }],
  // ===== react 插件的 React Compiler 的实验性规则（上游默认关闭）：与 client 卡片的「宿主挂载
  // 适配器」形态整体冲突（effect 同步宿主态到 store、渲染期读 ref、内联闭包传 hook 是
  // 适配器形态而非交互组件渲染形态）。单项整改（useSyncExternalStore 化、闭包提升）留给
  // 源码整改批次；measured 是放开后的实测条数，依据逐条在 OFF_JUSTIFICATIONS。
  // react-hooks/exhaustive-deps 与 rules-of-hooks 不在豁免名单内：前者 src 侧 4 条已逐站点
  // 结构性修复（稳定化回调 + 补依赖）；后者已无文件级豁免，测试架里 4 处组件树外调用改为行内 disable。
  "react/set-state-in-effect": "off",
  "react/no-deriving-state-in-effects": "off",
  "react/exhaustive-effect-dependencies": "off",
  "react/hooks": "off",
  "react/refs": "off",
  "react/todo": "off",
  // JS plugin 的规则表与 sonarjs 同一条纪律：逐条写死，上游改名/删除会让整份配置加载失败
  // （快照测试拦下；见 test/config-oxlint.test.ts）。
  ...REGEXP_RULES,
  ...ZOD_RULES,
  ...E18E_RULES,
  // nursery 的 11 条类型感知规则全部启用。`no-unnecessary-condition` 逐站点判：
  // 类型确实非空就删冗余的 `?.` / `??`；运行时真会为空则是类型不准，改宽类型让运行时检查保留且规则不再报。
  // 用关规则代替这个判断是本仓明令禁止的路径。
  ...Object.fromEntries(VITEST_ALL_RULES.map((rule) => [rule, "off"])),
};

/**
 * 两种测试文件的形态规则，唯一来源，不许两处各写一份：
 *  - {@link CASE_FILE_PATTERNS}：**用例文件**本身（vitest 结构类判断只落在这里），含类型测试
 *    命名 `*.test-d.ts(x)`——oxlint 1.98 起把 `*.test-d.*` / `*.spec-d.*` 识别为测试文件；
 *  - {@link SPEC_FILE_PATTERNS}：spec 命名的用例，只认目录约定下的位置（`__tests__/`
 *    与 `test/`），散在源码树里的 `*.spec.ts` / `*.spec-d.ts` 不算——那更可能是与 vitest 无关的规格件；
 *  - 整个测试树的目录通配（`test/**` 与 `__tests__/**` 两种前缀）：含测试数据与 helper，
 *    只享受 {@link TEST_OVERRIDES} 的规模/类型豁免，**不**享受 vitest 结构类判断——
 *    helper 模块没有用例结构，套上 expect-expect 一类只会整片误报。
 */
const CASE_FILE_PATTERNS: string[] = [
  "**/*.test.ts",
  "**/*.test.tsx",
  "**/*.test-d.ts",
  "**/*.test-d.tsx",
];
const SPEC_FILE_PATTERNS: string[] = [
  "**/__tests__/**/*.spec.ts",
  "**/test/**/*.spec.ts",
  "**/__tests__/**/*.spec-d.ts",
  "**/test/**/*.spec-d.ts",
];

const TEST_FILES: string[] = [...CASE_FILE_PATTERNS, "**/test/**", "**/__tests__/**"];

/**
 * 用例文件（含 `test/*.ts` 测试数据与 helper）共享的豁免：规模类，以及「stub 要跨官方名义类型」
 * 的类型类判断。vitest 的用例结构类判断不在这里 —— 它们在基线整族 off、只在
 * TEST_FILE_OVERRIDES 里开回来，所以 helper 模块天然不在范围内，旧配置那份按目录豁免的
 * TEST_HELPER_OVERRIDES 因此作废。
 */
export const TEST_OVERRIDES: OxlintOverride = {
  files: TEST_FILES,
  rules: {
    "typescript/no-non-null-assertion": "off",
    "typescript/no-unsafe-type-assertion": "off",
    "typescript/require-await": "off",
    "eslint/max-statements": ["error", 100],
    "eslint/max-lines": "off",
    "eslint/max-lines-per-function": "off",
    "node/no-top-level-await": "off",
    // 夹具里的宽正则只跑短输入；生产与脚本侧保持开启（依据见 OFF_JUSTIFICATIONS）。
    "regexp/no-super-linear-backtracking": "off",
  },
};

/**
 * 针对生产代码的 override：目前有 `e18e/prefer-static-regex` 与 `eslint/no-void`。
 *
 * `no-void` 只收生产面：`allowAsStatement` 让 `void promise` 作为 fire-and-forget 语句合法，
 * 与 `no-floating-promises` 不再冲突；测试里的 mock 回调仍是表达式级 `void`，保持 off。
 *
 * 该规则在全仓 1778 条（生产 78、测试 1672、其余 28），没有 fixer；全局 off、这里 on，
 * 既保住「生产代码里的内联正则提到模块作用域」这条要求，又不把测试断言与构建脚本逼成
 * 一堆模块级常量。`lib/**` 是各包的运行期模块（shared 的 build-* helper 也在 lib 下，
 * 它们随包发布，按生产代码对待）；`host.ts` / `cli-main.ts` 是包根的生产入口。
 */
export const PROD_OVERRIDES: OxlintOverride = {
  files: ["lib/**", "src/**", "host.ts", "cli-main.ts"],
  // 用例文件不能落在生产规则里：`src/foo.test.ts` 与 `src/foo.ts` 都命中 files，而 override
  // 是整条替换，后者的 error 会把前者在 BASE_RULES 里关掉的 e18e/prefer-static-regex 重新打开
  //（实测 TEST 空规则 + PROD 在后时测试文件报该规则；只把 PROD 前移也无效，必须靠 excludeFiles）。
  //
  // 排除的是**整棵测试树**（TEST_FILES），不只是 `*.test.*`：`src/test/**` 与 `src/__tests__/**`
  // 下的 helper 与测试数据同属测试面，{@link TEST_OVERRIDES} 也按这个范围豁免它们。只挡两种
  // 用例命名会把「生产规则反而落在测试 helper 上」这种反向不一致留下来——那批文件既不在
  // 用例的结构规则里，又背着生产代码的内联正则要求，两边都不是它该待的地方。
  excludeFiles: [...TEST_FILES],
  rules: {
    "e18e/prefer-static-regex": "error",
    "eslint/no-void": ["error", { allowAsStatement: true }],
  },
};

/**
 * vitest 的用例结构类判断**只**在这里生效。
 * `expect-expect` 的 `assertFunctionNames` 取 vitest flavor 的官方默认
 * （`["expect", "expectTypeOf", "assert", "assertType"]`）：本仓用例里有相当一部分用
 * `node:assert/strict` 断言，那不是「缺断言」，而是这条规则在 jest flavor 默认值下漏判
 * ——实测 17 条里 5 条属于这一族，补上默认值后就不报了。
 *
 * 剩下两族用规则自带的选项解决，不关规则、也不改判断方向：
 *  - 断言写在包内 helper 里（`assertSameLedger()` 一类）：`assertFunctionNames` 就是
 *    "哪些函数算断言"的名单，走 {@link makeTestFileOverrides} 的 `assertionHelpers` 报名字。
 *    名单只收**裸标识符**：带 `*` / `.` 的通配会把"任何调用都算断言"写进配置，等于让规则失去作用，直接抛。
 *  - 标题以大写术语开头（`PTC`、`W5`、`B1` 这类档位/模式名）：`allowedPrefixes` 是
 *    prefer-lowercase-title 给的同一个选项（官方例子就是 HTTP 方法前缀）。走 `titlePrefixes` 报名字。
 *    反过来的做法——把标题改成 `pTC` / `w5`——会把领域名字改成坏名字，本仓不采取。
 */
export const VITEST_ASSERTION_DEFAULTS: string[] = [
  "expect",
  "expectTypeOf",
  "assert",
  "assertType",
];

const BARE_IDENTIFIER_RE = /^[A-Za-z_$][\w$]*$/u;

export const TEST_FILE_OVERRIDES: OxlintOverride = {
  files: [...CASE_FILE_PATTERNS, ...SPEC_FILE_PATTERNS],
  rules: {
    ...Object.fromEntries(
      VITEST_ALL_RULES.filter((rule) => !VITEST_STILL_OFF_IN_TEST_FILES.has(rule)).map((rule) => [
        rule,
        "error",
      ]),
    ),
    "vitest/expect-expect": ["error", { assertFunctionNames: VITEST_ASSERTION_DEFAULTS }],
    "vitest/max-expects": ["error", { max: 20 }],
  },
};

/**
 * {@link makeTestFileOverrides} 的入参形状。两份名单都并入规则自带的选项，不改任何规则开关；
 * 只收裸标识符（通配或带点形式会在 {@link makeTestFileOverrides} 里直接抛）。
 */
export interface TestFileOverridesOptions {
  /** 本包"内部会断言"的 helper 函数名，并入 `vitest/expect-expect` 的名单。 */
  assertionHelpers?: string[];
  /** 允许作为用例/套件标题开头的大写术语，并入 `vitest/prefer-lowercase-title` 的 allowedPrefixes。 */
  titlePrefixes?: string[];
}

/**
 * 生成用例文件的 override（vitest 结构类判断的开与关都在这张表里）。
 * @param opts - 本包需要用规则自带选项登记的名单（见文件头的两族说明）。
 * @returns 可直接放进 `overrides` 的配置项。
 */
export function makeTestFileOverrides(opts: TestFileOverridesOptions = {}): OxlintOverride {
  const assertionHelpers = opts.assertionHelpers ?? [];
  const titlePrefixes = opts.titlePrefixes ?? [];
  const illegal = [...assertionHelpers, ...titlePrefixes].filter(
    (name) => !BARE_IDENTIFIER_RE.test(name),
  );
  if (illegal.length > 0) {
    throw new Error(
      `assertionHelpers / titlePrefixes 只收裸标识符，不接受通配或带点形式（前者等于让 vitest/expect-expect 失去作用）：${illegal.join(", ")}`,
    );
  }
  const names = [...new Set([...VITEST_ASSERTION_DEFAULTS, ...assertionHelpers])];
  return {
    ...TEST_FILE_OVERRIDES,
    rules: {
      ...TEST_FILE_OVERRIDES.rules,
      "vitest/expect-expect": ["error", { assertFunctionNames: names }],
      ...(titlePrefixes.length === 0
        ? {}
        : {
            "vitest/prefer-lowercase-title": [
              "error",
              { allowedPrefixes: [...new Set(titlePrefixes)] },
            ],
          }),
    },
  };
}

export const SCRIPTS_OVERRIDES: OxlintOverride = {
  files: ["scripts/**", "*.mjs", "*.mts"],
  rules: {
    // 这三条在 TS 侧全部是 0 条 ⇒ 包代码本身已经按它们写，只对 node 直跑的检查/构建脚本豁免：
    // 那批脚本的控制流形态就是 guard-continue（908 行的检查脚本改成嵌套 if 只会更难读），
    // 而 unicorn/max-nested-calls 与 eslint/id-length 在 CLI 脚本里指向的都是上限类的风格偏好，不指向缺陷。
    // 数的是实测条数：no-continue 53、max-nested-calls 59、id-length 32（scripts 面）。
    "eslint/no-continue": "off",
    "unicorn/max-nested-calls": "off",
    // 与基线同一条规则，只是把 node 脚本里的惯例短名加进白名单（不放宽 min/max，避免变成"另一套标准"）。
    "eslint/id-length": [
      "error",
      {
        exceptions: ["a", "i", "t", "x", "y", "z", "n", "p", "s", "v", "e", "f", "ok", "fs", "id"],
      },
    ],
    "unicorn/no-process-exit": "off",
    "unicorn/no-useless-undefined": "off",
    "node/no-top-level-await": "off",
    // 唯一命中是 ocr-review 脚本对 js-yaml mark.snippet 的依赖（依据见 OFF_JUSTIFICATIONS）。
    "e18e/ban-dependencies": "off",
    // 刻意不在这里关 `node/no-sync`：基线只读白名单照常生效，写侧必须由调用方的
    // syncIoScopes 按文件点名（root、dir-prep、rtk 都各有 scope）。整族 off 会让脚本里的
    // `writeFileSync` 也静默通过，等于把「只读同步」的闸门一起拆了。
    // 同理，类型规则也不在这里：`.mts`/`.ts` 是有类型的脚本，不能继承无类型 `.mjs` 的豁免；
    // 见 UNTYPED_SCRIPT_OVERRIDES。
  },
};

/**
 * 无类型 `.mjs` 的类型信息规则豁免：这些规则判「值的类型是不是 any/unknown」，而 node 直接跑的
 * `.mjs` 没有 `checkJs`/类型标注，每个值都落进隐式 any，实测 1658 条里 1428 条是这一族
 * （不是 1428 个缺陷，而是这些规则在这里无从计算）。
 *
 * `*.mjs` 在 oxlint 的 glob 语义里会跨 `/` 匹配任意深度（实测 `test/*.mjs`、`deep/helper.mjs`
 * 都命中），这里保留这个覆盖面；`.mts`/`.ts` 不进来——那是这次从 `SCRIPTS_OVERRIDES` 拆出来的
 * 原因：它们能被类型检查真正判，不该跟着 `.mjs` 一起静默。
 *
 * `typescript/strict-void-return` 也在这张表里，理由与上面同一族但不是 any/unknown 那一路：它判
 * 「返回值函数被当 void 传参」，而 `.mjs` 没有 program 时 `promisify(execFile)` 这类重载会被推成
 * 第一支 `(cb) => void`，于是把 `execFile`（返回 ChildProcess）判成违规；同一份文件在 tsc
 * （strict + `noUncheckedIndexedAccess`）下 0 错，说明这是无 program 时的重载误判，不是缺陷。
 * 收编时实测只有 dsh-scrapling 的 `test/install-probe.mjs` 命中（`promisify(execFile)` 那一行），
 * 其余消费仓 0 —— 这条豁免不掩盖任何现存命中。
 */
export const UNTYPED_SCRIPT_OVERRIDES: OxlintOverride = {
  files: ["**/*.mjs"],
  rules: {
    "typescript/no-unsafe-member-access": "off",
    "typescript/no-unsafe-call": "off",
    "typescript/no-unsafe-assignment": "off",
    "typescript/no-unsafe-return": "off",
    "typescript/no-unsafe-argument": "off",
    "typescript/strict-boolean-expressions": "off",
    "typescript/no-implied-eval": "off",
    "typescript/require-array-sort-compare": "off",
    "typescript/no-non-null-assertion": "off",
    "typescript/strict-void-return": "off",
  },
};

/**
 * 造一个"只读依据视图"：调用方传进来的包级例外，或基线的 OFF_JUSTIFICATIONS。
 * **刻意不把两者合并、也不往导出的那张表里写**（早先的实现是 `OFF_JUSTIFICATIONS[rule] = justification`）：
 * 配置模块在同一个 Node 进程里只求值一次，写过的那张表会让 A 包的例外为 B 包的无依据 off 提供依据
 * ——正是这道检查要拦的情形；合并视图则会让基线里一条"仅限特定文件"的理由替调用方的全局 off 背书。
 */
function makeJustificationView(
  reasons: Record<string, OffJustification>,
): (rule: string) => OffJustification | undefined {
  return (rule: string): OffJustification | undefined => {
    const direct = reasons[rule];
    if (direct !== undefined) {
      return direct;
    }
    const slash = rule.indexOf("/");
    return slash === -1 ? undefined : reasons[`${rule.slice(0, slash)}/*`];
  };
}

type OffSource = "baseline" | "caller";
type OffScope = "global" | "override";

/**
 * 每一条 `"off"` 都必须在对应来源的依据表里有依据，且调用方的**全局** off 不能用
 * `kind: "仅限特定文件"` 的理由来背书。
 *
 * - 基线（{@link BASE_RULES} / {@link SONARJS_RULES} 与五个内建 override）查 OFF_JUSTIFICATIONS；
 * - 调用方（`extraRules` / `extraOverrides` / `offReasons`）只查本次 `offReasons`；
 * - `scope` 是这条 off 的生效范围：`extraRules` 是 global，override 是 override。调用方把一条
 *   "仅限特定文件"的理由用在 `extraRules` 上时直接抛——那条理由只该为某个文件或 override 背书。
 *
 * 抛错而不是「记一行日志」：配置加载失败会让 oxlint 立即报错，把规则关掉这件事不可能静默穿过
 * 这道检查（实测过的同类失效形态：一条不存在的规则名让整份配置解析失败，所有仓全部静默
 * lint 0 条却 exit 0）。
 */
function assertOffsDocumented(
  where: string,
  rules: RuleTable | undefined,
  lookup: (rule: string) => OffJustification | undefined,
  source: OffSource,
  scope: OffScope,
): void {
  if (rules === undefined) {
    return;
  }
  const undocumented: string[] = [];
  const wrongScope: string[] = [];
  for (const [rule, setting] of Object.entries(rules)) {
    const severity = Array.isArray(setting) ? setting[0] : setting;
    if (severity === "off") {
      const found = lookup(rule);
      if (found === undefined || found.note.trim().length === 0) {
        undocumented.push(rule);
      } else if (source === "caller" && scope === "global" && found.kind === "仅限特定文件") {
        wrongScope.push(rule);
      }
    }
  }
  if (undocumented.length > 0) {
    throw new Error(
      `${where} 里这些规则被关成 off 但没有依据（${source === "caller" ? "调用方 offReasons" : "OFF_JUSTIFICATIONS"} 查不到，或 note 为空）：${undocumented.join(", ")}。要么在代码里修，要么给它补一条 kind + measured + note。`,
    );
  }
  if (wrongScope.length > 0) {
    throw new Error(
      `${where} 里这些规则是全局 off，但依据 kind 是"仅限特定文件"：${wrongScope.join(", ")}。` +
        `"仅限特定文件"只能给 override 用；extraRules 的全局 off 要换一条适用于全局的 kind，或把豁免移进 extraOverrides。`,
    );
  }
}

/**
 * 已退役的 off 豁免不能再被任何一层恢复。`RETIRED_OFFS` 不是"有依据可关"的清单：它的语义是
 * "这条规则原先的 off 条目已经撤销，规则必须保持开启，别为了兼容旧配置把它重新挂回 off"。
 *
 * 早先只有一个导出常量，`definePluginConfig` 从不读它；现在在工厂出口处扫最终 rules 与每一条 override，
 * 任何一层把它写成 off 都抛。`offReasons` 不能给这条兜底开后门。
 */
function assertRetiredOffs(where: string, rules: RuleTable | undefined): void {
  if (rules === undefined) {
    return;
  }
  const hit = Object.entries(rules)
    .filter(([rule, setting]) => {
      const severity = Array.isArray(setting) ? setting[0] : setting;
      return severity === "off" && RETIRED_OFFS.includes(rule);
    })
    .map(([rule]) => rule);
  if (hit.length > 0) {
    throw new Error(
      `${where} 里这些规则的 off 豁免已退役，不能再被关成 off：${hit.join(", ")}。` +
        `RETIRED_OFFS 是"已撤销的豁免"清单，不能借 offReasons 或任何 override 恢复。`,
    );
  }
}

/**
 * 一条按文件生效的同步 API 豁免。
 *
 * `files` 是 oxlint 的 override 匹配式（包内相对路径），`apis` 是这些文件里除基线只读名单之外
 * 还允许出现的同步方法名 —— 名单不外溢：同包里另一个文件用同一个 API 照样报。
 */
export interface SyncIoScope {
  readonly files: readonly string[];
  readonly apis: readonly string[];
}

export interface PluginLintOptions {
  /**
   * 同步 API 的**文件级**豁免，一枚 scope 对应一条 override。
   *
   * 换掉的是早前的包级扁平名单 `syncWrites`：那张表把 `writeFileSync` / `rmSync` 登记进去之后，
   * 整个包任何位置的同步写都不再报，而配套注释写的是「谁用谁声明」—— 结构与说法不是一回事。
   * 这里让豁免跟着 `files` 生效。
   *
   * 生成的 override 必须自带基线只读名单：oxlint 对同一条规则在 override 里是**整条设置替换**，
   * 实测（oxlint 1.90）override 只写 `ignores: ["readFileSync"]` 时，基线豁免过的 `existsSync`
   * 在那个文件里就变成了报的。
   */
  syncIoScopes?: SyncIoScope[];
  extraRules?: RuleTable;
  extraOverrides?: OxlintOverride[];
  extraIgnorePatterns?: string[];
  /** 追加 oxlint JS plugin（alpha、不受 semver 保护）；包内自定义规则走这里。 */
  jsPlugins?: NonNullable<OxlintConfig["jsPlugins"]>;
  /** 包级豁免：每个 off 都要在这里写明 kind / measured / note，否则配置加载即抛错。 */
  offReasons?: Record<string, OffJustification>;
  /**
   * 本包"内部会断言"的用例 helper 名（如 `assertSameLedger`）。报进来的名字并入
   * `vitest/expect-expect` 的 `assertFunctionNames`，规则本身保持 error —— 这是规则自带的机制，
   * 不是豁免。只收裸标识符，通配会让这条规则失去作用，直接抛。
   */
  assertionHelpers?: string[];
  /** 允许开头的用例标题大写术语（`PTC`/`W5`/`B1` 这类档位或模式名），进 allowedPrefixes。 */
  titlePrefixes?: string[];
}

export function definePluginConfig(options: PluginLintOptions = {}): OxlintConfig {
  const {
    syncIoScopes = [],
    extraRules = {},
    extraOverrides = [],
    extraIgnorePatterns = [],
    jsPlugins,
    offReasons = {},
    assertionHelpers = [],
    titlePrefixes = [],
  } = options;

  const baselineLookup = makeJustificationView(OFF_JUSTIFICATIONS);
  const callerLookup = makeJustificationView(offReasons);

  const rules: RuleTable = {
    ...BASE_RULES,
    ...SONARJS_RULES,
    ...extraRules,
  };

  // 一枚 scope 一条 override，ignores 自带基线只读名单（override 是整条替换，见 PluginLintOptions）。
  const scopeOverrides: OxlintOverride[] = syncIoScopes.map((scope, index) => {
    if (scope.files.length === 0 || scope.apis.length === 0) {
      throw new Error(
        `syncIoScopes[${String(index)}] 要 files 与 apis 同时非空，否则这条 override 是死配置。`,
      );
    }
    return {
      files: [...scope.files],
      rules: {
        "node/no-sync": [
          "error",
          { ignores: [...new Set([...READONLY_SYNC_ALLOWLIST, ...scope.apis])] },
        ],
      },
    };
  });

  // 顺序是基线自己的 override 在前，调用方的 extraOverrides 在后。`PROD_OVERRIDES` 尽管排在
  // 测试 override 之后，也必须靠 excludeFiles 把用例文件挡在外面（见 PROD_OVERRIDES 的注释）。
  const builtInOverrides = [
    TEST_OVERRIDES,
    makeTestFileOverrides({ assertionHelpers, titlePrefixes }),
    SCRIPTS_OVERRIDES,
    UNTYPED_SCRIPT_OVERRIDES,
    PROD_OVERRIDES,
    ...scopeOverrides,
  ];
  const callerOverrides = [...extraOverrides];
  const overrides = [...builtInOverrides, ...callerOverrides];

  // 基线只查基线的依据表；`extraRules` 单独查调用方的 `offReasons`。把两者合并会让
  // OFF_JUSTIFICATIONS 里一条"仅限特定文件"的理由替调用方的全局 off 背书（这次修复的正是这一条）。
  assertOffsDocumented(
    "rules",
    { ...BASE_RULES, ...SONARJS_RULES },
    baselineLookup,
    "baseline",
    "global",
  );
  assertOffsDocumented("rules", extraRules, callerLookup, "caller", "global");
  for (const [index, override] of builtInOverrides.entries()) {
    assertOffsDocumented(
      `overrides[${index}]`,
      override.rules,
      baselineLookup,
      "baseline",
      "override",
    );
  }
  for (const [index, override] of callerOverrides.entries()) {
    assertOffsDocumented(
      `overrides[${builtInOverrides.length + index}]`,
      override.rules,
      callerLookup,
      "caller",
      "override",
    );
  }
  assertRetiredOffs("rules", rules);
  for (const [index, override] of overrides.entries()) {
    assertRetiredOffs(`overrides[${index}]`, override.rules);
  }

  return defineConfig({
    plugins: BASE_PLUGINS,
    // 刻意不开 `env.vitest`：各包的 vitest 配置都没启用 `globals: true`，测试里裸用
    // describe/it/expect 属于未声明标识符，应由 no-undef 与 TS2593 报出来（实测确实报）。
    env: { node: true, es2024: true, browser: true },
    options: BASE_OPTIONS,
    categories: BASE_CATEGORIES,
    ignorePatterns: [...BASE_IGNORE_PATTERNS, ...extraIgnorePatterns],
    // 四个 JS plugin 都是常挂的（规则表在 rules 里，缺入口就是整份配置加载失败，
    // 实测报 `Plugin 'sonarjs' not found` 一类）；包内自带的入口追加在后面。
    //
    // 组装交给 resolveBundledJsPlugins：调用方自带指向某个插件的入口时不再无条件解析
    // 本包那一份。原写法无条件先解析，缺包就抛，于是本文件那条「要么经
    // definePluginConfig({ jsPlugins }) 传进来」的提示**兑现不了**——调用方传的入口根本
    // 轮不到被用上（实测：sonarjs 缺席时传了自己的入口，仍抛同一条错）。
    jsPlugins: resolveBundledJsPlugins(jsPlugins),
    rules,
    overrides,
  });
}
