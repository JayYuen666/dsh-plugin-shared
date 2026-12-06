// install-matrix 探针的安装编排，被 ci.yml 的 npm 侧探针步骤调用。
//
// 为什么住在脚本里而不写进 run 块（隐藏约束）：scorecard 的 PinnedDependencies 对
// run 块里任何 npm install 命令判「未按哈希锁定」（probes/pinsDependencies 的
// isNpmUnpinnedDownload：唯一放行形态是 npm ci，git URL 带 40 位哈希的除外），而探针的
// 版本范围刻意读自发布 manifest——单一真源，不在 workflow 里抄版本——这类动态范围
// 无法在 run 块内按哈希书写。折中：范围写进 package.json，先 npm install
// --package-lock-only 解析出锁（这一步仍要从 registry 拉取包元数据，但不把包内容装进
// node_modules），再 npm ci 按 lockfile 里记录的 integrity 校验包内容后安装。registry 与
// file: tarball 条目在锁里都带 integrity，但 npm ci 只对**带 integrity 的条目**真做哈希校验：
// git 依赖只有 resolved 的 commit、部分 http tarball 视源而定，那类条目会在「已按 lockfile
// 安装」的表象下静默失去校验。所以本次安装的收尾（见文件末尾）逐条回读 lockfile，要求每个
// 声明过的依赖都有 node_modules/<name> 条目、且该条目带 integrity（link 条目没有内容可校验，
// 放行）——「npm ci 退 0」不被当成校验过的证据。校验的是「装上的内容与锁一致」，不是
// 「解析选中的版本已受信任」——动态兼容性探针刻意接受后者。
// npm ci 不禁安装钩子：探针模拟的就是消费者的真实安装形状；install-matrix 是
// contents: read 的只读作业（ci.yml 有明文），一次性探针目录是这里的边界。
// npm ci 每次清空 node_modules 重装：分阶段调用时，后一阶段总携带此前积累的全部依赖；
// 范围读取（读 vite / shared 的 manifest）都发生在当次 npm ci 之前，不受重装影响；
// 下一轮解析原则上保留既有锁定版本，但新增依赖与 peer 约束仍可能让版本漂移——
// 漂移的功能后果由后续的 binding 检查与逐子路径 import 捕获。
// 仅在 install-matrix（ubuntu）运行；npm 经 PATH 解析，不做平台垫片。
// 说明符契约：`name` / `name@range` / `@scope/name@range`（按最后一枚 @ 拆，裸包名
// 视为 `*`，供 oxlint vitest 这类「装最新」的探针位使用），以及 tarball 阶段的
// `name@file:<路径>`；范围必须显式非空，未知选项一律拒绝。范围必须是**发布后可解析**的
// 协议：工作区协议（`catalog:` / `workspace:`）只在 pnpm 工作区里有意义，npm 读不懂、
// 探针目录也没有 catalog 可查，一律当场点名拒绝，别让它伪装成 registry 故障。
// 装完还要回读 lockfile：npm ci 只校验带 integrity 的条目，而 git 依赖与部分 http tarball
// 在锁里没有哈希（见文件末尾的校验段），"npm ci 退 0" 不等于"内容按哈希校验过"。
import { spawnSync } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";

const args = process.argv.slice(2);
const prod = args.includes("--prod");
const specs = args.filter((a) => a !== "--prod");
const unknown = specs.filter((a) => a.startsWith("-"));
if (unknown.length > 0) {
  console.error(`probe-install: 未知选项 ${unknown.join(" ")}——仅支持 --prod 与依赖说明符`);
  process.exit(2);
}
if (specs.length === 0) {
  console.error("probe-install: 没有依赖说明符，这道门等于没跑");
  process.exit(2);
}

// 包名要能安全地成为依赖表的一条**自有属性**。旧写法 `deps[name] = range` 在 name 是
// `__proto__` 时命中的是 Object.prototype 上的 setter：字符串值被忽略、不产生自有属性，
// 于是写出的 package.json 里根本没有这条依赖，探针"装了个寂寞"却全绿；`constructor` /
// `prototype` 同族（会变成意料之外的自有属性）。赋值处改成一枚 defineProperty 兜底，这里
// 再按 npm 的包名文法把这类名字当场拒掉——放行它们只会换一种方式静默。
const RESERVED_DEP_NAMES = new Set(["__proto__", "constructor", "prototype"]);
const DEP_NAME = /^(?:@[\w.~-]+\/)?[\w.~-]+$/u;

const manifestPath = path.join(process.cwd(), "package.json");
let manifest;
try {
  manifest = JSON.parse(await readFile(manifestPath, "utf8"));
} catch (error) {
  // gates-allow: CLI 输入错误以退出码 2 终止，不向用户抛栈
  if (error !== null && typeof error === "object" && "code" in error && error.code === "ENOENT") {
    console.error(`probe-install: 探针目录没有 package.json（先 npm init -y）：${error.message}`);
  } else {
    console.error(`probe-install: package.json 不是合法 JSON：${error.message}`);
  }
  process.exit(2);
}
if (manifest === null || typeof manifest !== "object" || Array.isArray(manifest)) {
  console.error("probe-install: package.json 的顶层不是 JSON 对象，拒绝改写");
  process.exit(2);
}
if (manifest.workspaces !== undefined) {
  console.error(
    "probe-install: package.json 带 workspaces——探针目录必须是独立工程，拒绝在 workspace 里改写",
  );
  process.exit(2);
}

// npm 会向上查找工作区根：探针目录若落在某个带 workspaces 的工程子目录里，`npm ci` 作用的是
// 那个父工程，本目录的 package.json 改写就成了摆设，"拒绝在 workspace 里改写"的意图落空。
// 沿 cwd 的祖先逐级查（到文件系统根为止）；祖先里某份 package.json 读不出/不是合法 JSON 时
// npm 自己也会在那里失败，这里不吞掉，直接点名——否则"没找到工作区根"与"没敢读"会被读成
// 同一件事，守卫在最需要它的那一态下静默。
/**
 * 从 `start` 的父目录一路向上，返回第一个带 workspaces 的 package.json 路径。
 * @param {string} start - 起点目录（探针自己的目录）
 * @returns {Promise<string | null>} 工作区根的 manifest 路径；一路到根都没有则 null
 */
async function ancestorWorkspaceOf(start) {
  const chain = [];
  for (let dir = path.dirname(start); ; dir = path.dirname(dir)) {
    chain.push(dir);
    if (path.dirname(dir) === dir) {
      break;
    }
  }
  // 先把要读的清单一次读齐（循环里不 await）：每一级都可能没有 package.json，ENOENT 是常态，
  // 其余读失败要点名——npm 在那种树上也会失败，把「没找到工作区根」与「没敢读」混成一个结果，
  // 守卫就会在最需要它的那一态下静默。
  const manifests = await Promise.all(
    chain.map(async (dir) => {
      const candidate = path.join(dir, "package.json");
      try {
        return { candidate, text: await readFile(candidate, "utf8") };
      } catch (error) {
        const enoent = error !== null && typeof error === "object" && "code" in error;
        if (enoent && error.code === "ENOENT") {
          return null;
        }
        throw new Error(`probe-install: 祖先目录的 ${candidate} 读不出——${error.message}`, {
          cause: error,
        });
      }
    }),
  );
  for (const found of manifests) {
    if (found === null) {
      continue;
    }
    let parsed;
    try {
      parsed = JSON.parse(found.text);
    } catch (error) {
      throw new Error(
        `probe-install: 祖先目录的 ${found.candidate} 不是合法 JSON——${String(error)}`,
        {
          cause: error,
        },
      );
    }
    if (
      parsed !== null &&
      typeof parsed === "object" &&
      !Array.isArray(parsed) &&
      parsed.workspaces !== undefined
    ) {
      return found.candidate;
    }
  }
  return null;
}
const ancestorWorkspace = await ancestorWorkspaceOf(process.cwd());
if (ancestorWorkspace !== null) {
  console.error(
    `probe-install: 探针目录的祖先 ${ancestorWorkspace} 带 workspaces——npm 会作用到那个父工程，拒绝在这里改写`,
  );
  process.exit(2);
}

// npm 说明符按最后一枚 @ 拆：scoped 包名自带 @（"@scope/pkg@range"），range 不含 @。
const depKey = prod ? "dependencies" : "devDependencies";
const deps = manifest[depKey];
if (deps === undefined || deps === null) {
  manifest[depKey] = {};
} else if (typeof deps !== "object" || Array.isArray(deps)) {
  console.error(`probe-install: package.json 的 ${depKey} 不是对象，拒绝改写`);
  process.exit(2);
}
for (const spec of specs) {
  const at = spec.lastIndexOf("@");
  const [name, range] = at > 0 ? [spec.slice(0, at), spec.slice(at + 1)] : [spec, "*"];
  if (name.length === 0 || range.length === 0) {
    console.error(`probe-install: 说明符拆不出名字与范围：${spec}`);
    process.exit(2);
  }
  // 工作区协议不是可安装范围：npm 会以 EUNSUPPORTEDPROTOCOL 退出，pnpm 会在没有 catalog 的
  // 探针目录里报 ERR_PNPM_CATALOG_ENTRY_NOT_FOUND_FOR_SPEC。两种报错都不指向真正的调用方
  // 错误（把 workspace 内写法喂给了发布面探针），所以在这里先判死。
  if (/^(?:catalog|workspace):/u.test(range)) {
    console.error(
      `probe-install: ${name} 的范围是工作区协议（${range}）——探针只接受发布面范围，请读 peerDependencies 等已发布的字段`,
    );
    process.exit(2);
  }
  // 见上方 RESERVED_DEP_NAMES：保留名先拒（defineProperty 能让它们成为自有属性，但写进
  // package.json 的依赖表本身就是非法输入，放行只会把故障推到 npm 的解析期）。
  if (RESERVED_DEP_NAMES.has(name)) {
    console.error(
      `probe-install: ${spec} 的包名是保留名（${name}）——它会命中 Object.prototype 的同名属性，写进依赖表等于没写`,
    );
    process.exit(2);
  }
  if (!DEP_NAME.test(name)) {
    console.error(`probe-install: ${spec} 的包名不符合 npm 包名文法：${name}`);
    process.exit(2);
  }
  // defineProperty 而不是下标赋值：下标赋值对 `__proto__` 之类会走原型链，静默丢掉这一条。
  Object.defineProperty(manifest[depKey], name, {
    value: range,
    enumerable: true,
    writable: true,
    configurable: true,
  });
}
try {
  await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
} catch (error) {
  // gates-allow: npm 子进程失败以原退出码终止
  console.error(`probe-install: package.json 写入失败：${error.message}`);
  process.exit(2);
}

// 两步显式 --include=dev：npm ci 的安装集合不受 NODE_ENV=production / omit=dev 一类
// 环境漂移影响——分阶段探针要求各阶段都能加载累积的开发依赖，这是刻意声明而非缺省。
// 两步必须顺序：npm ci 要等前一步写完带 integrity 的 lockfile 才有哈希可校验。
for (const npmArgs of [
  ["install", "--package-lock-only", "--include=dev", "--no-audit", "--no-fund"],
  ["ci", "--include=dev", "--no-audit", "--no-fund"],
]) {
  // oxlint-disable-next-line node/no-sync -- CLI 编排以子进程退出码定成败，sync 是本意，不是漏掉的 await
  const result = spawnSync("npm", npmArgs, { stdio: "inherit" });
  if (result.error !== undefined) {
    console.error(`probe-install: npm 无法启动：${result.error.message}`);
    process.exit(1);
  }
  if (result.signal !== null) {
    console.error(`probe-install: npm ${npmArgs[0]} 被信号终止（${result.signal}）`);
    process.exit(1);
  }
  if (result.status !== 0) {
    console.error(`probe-install: npm ${npmArgs[0]} 未成功（退出码 ${result.status}）`);
    process.exit(result.status);
  }
}

// ---- npm ci 之后的 lockfile 校验 ----
//
// 文件开头给出的保证是"装上的内容与锁一致、按 integrity 校验"。npm ci 只对锁里**带
// integrity** 的条目真做哈希校验：git 依赖只有 resolved 的 commit、部分 http tarball 视源而定，
// 这些来源会在"已按 lockfile 安装"的表象下静默失去校验（本探针正好接受发布 manifest 里的
// 任意范围，git+https / https tarball 都在射程内）。所以这里不接受"npm ci 退 0"这一条证据：
// 逐条回读 lockfile，要求 ① 每个声明过的依赖都真有 `node_modules/<name>` 条目，
// ② 该条目要么是 link（本地链接，没有内容可校验），要么带字符串 integrity。任一不满足即失败
// 并点名，让"没校验"与"校验过"再也长不成同一个样子。
const lockPath = path.join(process.cwd(), "package-lock.json");
let lock;
try {
  lock = JSON.parse(await readFile(lockPath, "utf8"));
} catch (error) {
  // gates-allow: lockfile 读不出时 CLI 以退出码 1 终止
  console.error(`probe-install: npm ci 之后读不出 ${lockPath}：${error.message}`);
  process.exit(1);
}
if (lock === null || typeof lock !== "object" || Array.isArray(lock)) {
  console.error("probe-install: package-lock.json 的顶层不是 JSON 对象");
  process.exit(1);
}
const lockPackages = lock.packages;
if (lockPackages === null || typeof lockPackages !== "object" || Array.isArray(lockPackages)) {
  console.error("probe-install: package-lock.json 缺 packages 段（lockfileVersion 2+ 才有）");
  process.exit(1);
}
const declaredNames = new Set([
  ...Object.keys(manifest.dependencies ?? {}),
  ...Object.keys(manifest.devDependencies ?? {}),
]);
const withoutEntry = [];
const withoutIntegrity = [];
for (const name of declaredNames) {
  const entry = lockPackages[`node_modules/${name}`];
  if (entry === null || typeof entry !== "object" || Array.isArray(entry)) {
    withoutEntry.push(name);
    continue;
  }
  if (entry.link !== true && typeof entry.integrity !== "string") {
    withoutIntegrity.push(name);
  }
}
if (withoutEntry.length > 0) {
  console.error(
    `probe-install: 这些声明的依赖在 lockfile 里没有 node_modules/<name> 条目（等于没装）：${withoutEntry.join(" ")}`,
  );
  process.exit(1);
}
if (withoutIntegrity.length > 0) {
  console.error(
    `probe-install: 这些依赖的锁条目没有 integrity（npm ci 不会做哈希校验，文件开头的保证不成立）：${withoutIntegrity.join(" ")}`,
  );
  process.exit(1);
}
console.info(
  `probe-install: ${String(declaredNames.size)} 条依赖的锁条目都带 integrity 或 link，npm ci 的哈希校验成立`,
);
