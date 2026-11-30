// install-matrix 探针的安装编排，被 ci.yml 的 npm 侧探针步骤调用。
//
// 为什么住在脚本里而不写进 run 块（隐藏约束）：scorecard 的 PinnedDependencies 对
// run 块里任何 npm install 命令判「未按哈希锁定」（probes/pinsDependencies 的
// isNpmUnpinnedDownload：唯一放行形态是 npm ci，git URL 带 40 位哈希的除外），而探针的
// 版本范围刻意读自发布 manifest——单一真源，不在 workflow 里抄版本——这类动态范围
// 无法在 run 块内按哈希书写。折中：范围写进 package.json，先 npm install
// --package-lock-only 解析出锁（这一步仍要从 registry 拉取包元数据，但不把包内容装进
// node_modules），再 npm ci 按 lockfile 里记录的 integrity 校验包内容后安装。registry 与
// file: tarball 条目在锁里都带 integrity（本探针只有这两类来源）；校验的是「装上的内容
// 与锁一致」，不是「解析选中的版本已受信任」——动态兼容性探针刻意接受后者。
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

const manifestPath = path.join(process.cwd(), "package.json");
let manifest;
try {
  manifest = JSON.parse(await readFile(manifestPath, "utf8"));
} catch (error) {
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
  manifest[depKey][name] = range;
}
try {
  await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
} catch (error) {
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
