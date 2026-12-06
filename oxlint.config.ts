import { definePluginConfig } from "./config/oxlint.base.ts";

export default definePluginConfig({
  // 包内例外分两组。第一组是 `execFileSync` 的三个调用点 —— 规则快照检查（test/config-oxlint.test.ts）
  // 要启动 `oxlint --rules` 子进程取 vitest 规则全集的实际输出；lib/build-types.ts 用它跑 tsc
  // 的声明产出；test/build-types-facet.test.ts 的替身要把未被打桩的那一路直通回原函数。
  // 为什么用同步：这三处都没有并发需求，而 async 三种写法恰好都被基线三条 promise
  // 规则禁止——`new Promise`（promise/avoid-new）、回调形（promise/prefer-await-to-callbacks）、
  // `promisify(execFile)`（typescript/strict-void-return：execFile 返回 ChildProcess，promisify
  // 的签名要的是返回 void 的回调式函数）。基线的只读组（existsSync/readFileSync/...）不含它，
  // 所以豁免按文件登记，只在这三个文件里生效；别处再写 execFileSync 照样报。
  // 收窄这一步当场量到一条旧规则漏掉的调用点：build-types-facet.test.ts 的替身以前靠着
  // 包级扁平名单一起被放行，配置文件里没有它的名字也没人发现。
  syncIoScopes: [
    {
      files: ["test/config-oxlint.test.ts", "test/build-types-facet.test.ts", "lib/build-types.ts"],
      apis: ["execFileSync"],
    },
    {
      // 装饰器预转换的外壳：跑一次 `tsc` 子进程（spawnSync）、在系统临时目录里开一个
      // scratch 目录（mkdtempSync）、建源目录与输出目录（mkdirSync 两处）、写临时源文件
      // （writeFileSync）、收尾时删掉整棵 scratch（rmSync）。这里登记的是五个 API、共六处
      // 调用，全部在 lib/decorator-lowering.ts 里，且都在两条流水线的**同步**钩子上
      // （rolldown/vite 的 transform 只吃同步返回），换成 async 会与钩子的签名直接冲突。
      files: ["lib/decorator-lowering.ts"],
      apis: ["spawnSync", "mkdtempSync", "mkdirSync", "rmSync", "writeFileSync"],
    },
  ],
  // `unicorn/no-thenable` 不再按文件关闭：lesson-bus 的两处造 thenable 形状改用行内
  // `oxlint-disable-next-line` 定向放行，规则在本文件其余位置仍然生效。
  // card-ui 用 createElement 写 JSX-free 组件：单字符 SVG 属性键、嵌套元素与
  // 长组件函数是这套写法的固有形状，用放宽选项而不是关规则：
  // - id-length 放行 SVG 的 d/r 与泛型 K；
  // - max-lines-per-function 放到 350（最长 SelectField 338 行）；
  // - max-nested-calls 放到 6（实测最深 5 层）；
  // - cognitive-complexity 放到 20（实测最高 19）。
  // 用例文件同样用放宽选项，只有测试数据里的重复字面量保留文件级 off。
  extraOverrides: [
    {
      files: ["lib/card-ui/*.ts"],
      rules: {
        "eslint/id-length": [
          "error",
          { exceptions: ["a", "i", "t", "x", "y", "z", "d", "r", "K"] },
        ],
        "eslint/max-lines-per-function": [
          "error",
          { max: 350, skipBlankLines: true, skipComments: true },
        ],
        "unicorn/max-nested-calls": ["error", { max: 6 }],
        "sonarjs/cognitive-complexity": ["error", 20],
      },
    },
    {
      // 用例里的字段名与文案是测试数据，不是可复用常量；短泛型 T 与短夹具名
      // 由 id-length 的 exceptions 放行，嵌套深度按实测放到 6。
      files: ["test/card-ui.test.ts"],
      rules: {
        "eslint/id-length": ["error", { exceptions: ["a", "i", "t", "x", "y", "z", "T"] }],
        "unicorn/max-nested-calls": ["error", { max: 6 }],
        "sonarjs/no-duplicate-string": "off",
      },
    },
  ],
  offReasons: {
    "sonarjs/no-duplicate-string": {
      kind: "仅限特定文件",
      measured: 75,
      note: "用例里的字段名、夹具正文与关卡名是测试数据，重复最高 45 次；抽成常量会把断言与夹具拆散，阈值放到 50 才清零则等于失效（含门禁引擎两个用例文件）",
    },
  },
  // 只登记真正会出现在标题开头的技术名。每登记一条就多一片免检范围（命中前缀即整条标题免检），
  // 所以陈旧的条目必须删掉，而这一条不许靠人工巡检——test/oxlint-prefixes.test.ts 拿本表
  // 与 `test/` 里真实标题的双向镜像比对，多写一条（无对应标题）与漏写一条（标题大写起头却
  // 没登记）都判红。名单本身只收「标题确实以这个完整术语开头」的名字。
  // 漏登记时 vitest/prefer-lowercase-title 会把「POSIX 权限」这类标题判成大写起头；多登记则
  // 被下面的守卫判红。类型检查门改成 adapter 驱动之后，「Found N errors」形态的标题没有了；
  // 覆盖率门改读 summary 之后，按 DA / LF 行命名的用例也整段重写掉了 —— 两组前缀都随之删除。
  // 门禁门名走语义短名（typecheck、silent-skip 等，全小写），不再需要前缀豁免。
  titlePrefixes: [
    "BOM",
    "Field",
    "GitHub",
    "HTML",
    "InfoTip",
    "ListField",
    "NaN",
    "NumberField",
    "PTC",
    "POSIX",
    "Proxy",
    "SecretField",
    "SelectField",
    "SIGTERM",
    "Tailwind",
    "TextField",
    "ToggleCell",
    "Windows",
  ],
});
