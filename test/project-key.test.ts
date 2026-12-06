// test/project-key.test.ts —— 项目键生成单测。
//
// 两条主断言分别固定两个方向：
//   1. 兼容：绝对且已规范的路径，键与"纯字符串归一"的旧实现逐字节相同（存量键不迁移，
//      与记忆网关对照用的 agent_id 关系不破）；
//   2. 修复：相对路径 / `..` 冗余段 / 软链接（macOS /tmp ↔ /private/tmp）归一到同一个键。
// realpath 与 sep 都经 opts 注入，测试不碰真实文件系统（node/no-sync 底线，也不依赖 runner
// 环境）。`sep` 现在定的是整条路径语义分支（字形 + 解析），所以 POSIX 与 Windows 两条分支在任一
// runner 上都同样可判定——只注入字形时，POSIX 那几条在 Windows runner 上会拿到拼过 cwd 的原生
// 解析结果，字面量键立即漂移（实测 windows-latest 四条失败）。

import { describe, expect, it } from "vitest";
import path from "node:path";
import { createHash } from "node:crypto";
import { deriveProjectKey } from "../lib/project-key.ts";

/** 旧实现的键形态：只做字符串归一（trim + 折叠重复斜杠 + 去尾斜杠）后取哈希。 */
function legacyKey(cwd: string): string {
  const norm = cwd
    .trim()
    .replaceAll(/\/{2,}/gu, "/")
    .replace(/\/+$/u, "");
  const last = norm.slice(norm.lastIndexOf("/") + 1).replaceAll(/\s+/gu, "_");
  return `${last}-${createHash("sha256").update(norm, "utf8").digest("hex").slice(0, 8)}`;
}

/** 恒等注入：只看字符串归一，不引入文件系统状态。 */
const noFs = { realpath: (target: string): string => target };

/**
 * 恒等 realpath + POSIX 上的整条分支。字面量键锚的是消费方在 POSIX 上生成的键，
 * 所以判断必须显式要求 POSIX 解析，否则 runner 一换平台就不是同一件事了。
 */
const posixKey = { ...noFs, sep: path.posix.sep };

/**
 * Windows 形态的路径按 `path.win32.sep` 拼，不写反斜杠字面量：字面量要么满屏转义、
 * 要么走 `String.raw`，而后者在本仓类型引擎里算未知成员。用平台自己的常量还顺带说明
 * 「这就是 Win32 的分隔符」，比一串 `\\\\` 更贴近被判定的那件事。
 */
function winPath(...segments: string[]): string {
  return segments.join(path.win32.sep);
}

/** `\\?\` 扩展长度前缀 + 其余段；用片段拼，避免测试里满屏反斜杠。 */
function extendedWinPath(...segments: string[]): string {
  return `${path.win32.sep.repeat(2)}?${path.win32.sep}${winPath(...segments)}`;
}

/** `\\.\` 设备前缀 + 其余段。 */
function deviceWinPath(...segments: string[]): string {
  return `${path.win32.sep.repeat(2)}.${path.win32.sep}${winPath(...segments)}`;
}

/** Windows 上的整条分支：恒等 realpath + win32 字形与解析。 */
const winKey = { ...noFs, sep: path.win32.sep };

/** 字面量断言里重复出现的两个入参路径（同一条键的多次求值，不是两个不同用例）。 */
const DEV_PROJ_PATH = "/Users/dev/proj";
const TMP_SYMLINKED_PATH = "/tmp/x/proj";
/** 卷 GUID 用例的同一段名字，避免三处字面量漂移。 */
const VOLUME_GUID = "Volume{abc}";

/**
 * 任何 runner 上都不存在的目录：原生 `realpathSync` 必抛，正好用来判定「文件系统状态不参与键
 * 计算」那条。写成常量而不是四处字面量，是因为这几处断言判的是同一个入参。
 */
const ABSENT_PATH = "/w/proj/backend";

describe("deriveProjectKey", () => {
  it("绝对已规范路径：与旧实现逐字节相同（存量桶不迁移）", () => {
    // 字面量断言：这两个串是跨系统约定的锚点，任何改动都会立即在这里失败。
    expect(deriveProjectKey(DEV_PROJ_PATH, posixKey)).toBe("proj-75ff31d9");
    expect(deriveProjectKey("/repo/proj/src", posixKey)).toBe("src-86c69f49");
    expect(deriveProjectKey(DEV_PROJ_PATH, posixKey)).toBe(legacyKey(DEV_PROJ_PATH));
  });

  it("不注入 sep：走 runner 自己的路径语义", () => {
    // 消费方生产上就是这么调的（不带 opts）：默认分支必须与显式要 runner 分隔符同键。
    // 两侧 realpath 一边原生、一边恒等却仍相等，靠的正是「文件系统状态不参与键计算」。
    expect(deriveProjectKey(ABSENT_PATH)).toBe(
      deriveProjectKey(ABSENT_PATH, { ...noFs, sep: path.sep }),
    );
  });

  it("非字符串 / 空 / 根路径 → default", () => {
    for (const value of [undefined, null, 42, {}, []]) {
      expect(deriveProjectKey(value, noFs)).toBe("default");
    }

    expect(deriveProjectKey("", noFs)).toBe("default");
    expect(deriveProjectKey("   ", noFs)).toBe("default");
    expect(deriveProjectKey("/", noFs)).toBe("default");
    expect(deriveProjectKey("///", noFs)).toBe("default");
  });

  it("重复斜杠 / 尾斜杠 / 空格目录名：归一不改桶，尾段空白转下划线", () => {
    expect(deriveProjectKey("/repo/proj//src///", noFs)).toBe(
      deriveProjectKey("/repo/proj/src", noFs),
    );
    expect(deriveProjectKey("/a/my repo/", noFs)).toBe(deriveProjectKey("/a/my repo", noFs));
    expect(deriveProjectKey("/a/my repo", noFs)).toMatch(/^my_repo-[0-9a-f]{8}$/u);
  });

  it("相对路径先 path.resolve：同一目录的两种写法同键", () => {
    expect(deriveProjectKey("proj", noFs)).toBe(deriveProjectKey(path.resolve("proj"), noFs));
    expect(deriveProjectKey("./proj/../proj", noFs)).toBe(deriveProjectKey("proj", noFs));
    expect(deriveProjectKey("proj", noFs)).toMatch(/^proj-[0-9a-f]{8}$/u);
  });

  it("realpath 成功：软链前缀折叠到真实目录（macOS /tmp ↔ /private/tmp）", () => {
    const viaSymlink = {
      realpath: (target: string): string => target.replace("/tmp/", "/private/tmp/"),
      sep: path.posix.sep,
    };

    expect(deriveProjectKey(TMP_SYMLINKED_PATH, viaSymlink)).toBe(
      deriveProjectKey("/private/tmp/x/proj", posixKey),
    );
    expect(deriveProjectKey(TMP_SYMLINKED_PATH, viaSymlink)).not.toBe(
      deriveProjectKey(TMP_SYMLINKED_PATH, posixKey),
    );
  });

  it("realpath 抛错（ENOENT/EACCES）：退回 resolve 结果继续，不向上抛", () => {
    const hostile = {
      realpath: (): string => {
        throw new Error("EACCES: permission denied");
      },
      sep: path.posix.sep,
    };

    expect(deriveProjectKey("/a/b/", hostile)).toBe("b-662b7b62");
    expect(deriveProjectKey("/a/b", hostile)).toBe(deriveProjectKey("/a/b", posixKey));
  });

  it("realpath 返回非字符串：不抛错，退回 resolve 结果", () => {
    const missing = {
      // type-escape: 负向用例故意构造不符合静态类型的运行期输入，验证门禁/运行期如实拒绝而不是被类型擦除骗过
      realpath: (): string => undefined as unknown as string,
      sep: path.posix.sep,
    };

    expect(deriveProjectKey("/a/b", missing)).toBe("b-662b7b62");
  });

  it("同一 cwd 幂等（重复调用同键）", () => {
    expect(deriveProjectKey(ABSENT_PATH, noFs)).toBe(deriveProjectKey(ABSENT_PATH, noFs));
  });

  it("Windows 字形：尾段是目录名，不是整条路径", () => {
    expect(deriveProjectKey(winPath("C:", "Users", "dev", "my-proj"), winKey)).toMatch(
      /^my-proj-[0-9a-f]{8}$/u,
    );
  });

  it("Windows：同一目录的两种分隔符写法同键（Win32 API 上二者同义）", () => {
    expect(deriveProjectKey(winPath("C:", "Users", "dev", "p"), winKey)).toBe(
      deriveProjectKey("C:/Users/dev/p", winKey),
    );

    const doubled = winPath("C:", "Users", "dev", "p") + path.win32.sep.repeat(2);

    expect(deriveProjectKey(doubled, winKey)).toBe(
      deriveProjectKey(winPath("C:", "Users", "dev", "p"), winKey),
    );
  });

  it("Windows 盘符根 → default（不给根造一个冒充真实目录的桶）", () => {
    const root = winPath("C:", "");
    const rootOnly = { realpath: (): string => root, sep: path.win32.sep };

    expect(deriveProjectKey(root, rootOnly)).toBe("default");
  });

  it("Windows 扩展盘符/设备前缀：根归 default，一级子目录不再落 default", () => {
    // 0.1.7 的通用前缀剥离把 `\\?\C:\repo` 折成 `C:\repo` 再按两段判成 UNC 根；
    // 这里同时锁住根与一级子目录，避免回归到共享的 default 桶。
    expect(deriveProjectKey(extendedWinPath("C:", ""), winKey)).toBe("default");
    expect(deriveProjectKey(extendedWinPath("C:"), winKey)).toBe("default");
    expect(deriveProjectKey(deviceWinPath("C:", ""), winKey)).toBe("default");
    expect(deriveProjectKey(deviceWinPath("C:"), winKey)).toBe("default");
    // 非根路径保留扩展拼写做哈希（不顺手改写成普通盘符形），所以键回到 0.1.6 的
    // 字面值；它与 `C:\repo` 的键不同，这是刻意的“先修根、不改键格式”边界。
    expect(deriveProjectKey(extendedWinPath("C:", "repo"), winKey)).toBe("repo-e8b99b5c");
    expect(deriveProjectKey("//?/C:/repo", winKey)).toBe("repo-e8b99b5c");
    expect(deriveProjectKey("//?/C:/", winKey)).toBe("default");
    expect(deriveProjectKey(deviceWinPath("C:", "repo"), winKey)).toBe("repo-1d160d39");
    expect(deriveProjectKey(extendedWinPath("C:", "repo", "sub"), winKey)).toBe("sub-6e63e924");
  });

  it("Windows 卷 GUID：根本身归 default，子目录出真实键", () => {
    expect(deriveProjectKey(extendedWinPath(VOLUME_GUID), winKey)).toBe("default");
    expect(deriveProjectKey(extendedWinPath(VOLUME_GUID, ""), winKey)).toBe("default");
    expect(deriveProjectKey(extendedWinPath(VOLUME_GUID, "repo"), winKey)).toBe("repo-f86812d6");
  });

  it("Windows 设备命名空间里的卷 GUID 根同样归 default（两个前缀都要认）", () => {
    // `\\.\C:` 会在根判定那一步被折成盘符形，`\\.\Volume{...}` 折不动、原样留到根判据。
    // 只认扩展形时它会落进 default 分支被当成普通目录，造出一个 `Volume{...}` 尾段的假键。
    expect(deriveProjectKey(deviceWinPath(VOLUME_GUID), winKey)).toBe("default");
    expect(deriveProjectKey(deviceWinPath(VOLUME_GUID, ""), winKey)).toBe("default");
  });

  it("Windows 上只剩分隔符的解析结果按根算，不产出空尾段键", () => {
    // 注入 win32 语义解一个裸反斜杠：resolve 之后仍只有一个分隔符，norm 是空串。
    // 此前它不落 atRoot，尾段取到空串，键成了 `-e3b0c442` 这种没有名字的形态。
    expect(deriveProjectKey(path.win32.sep, winKey)).toBe("default");
  });

  it("Windows UNC 共享根 → default（折完与 POSIX 两段目录同形，只能在折之前判）", () => {
    // 回归固定的是判断的**位置**：UNC 根合并后是 `/server/share`，与合法的 `/a/b` 无法区分，
    // 所以判断必须作用于合并分隔符之前的串。原先漏判时它生成了 `share-<hash>`。
    const shareRoot = `${path.win32.sep}${path.win32.sep}server${path.win32.sep}share`;

    expect(deriveProjectKey(shareRoot, winKey)).toBe("default");
    // 带尾分隔符是同一件事的另一种写法，一并固定。
    expect(deriveProjectKey(`${shareRoot}${path.win32.sep}`, winKey)).toBe("default");

    // 共享根下的真目录不受影响：判断不该把「两段」一刀切，也不该误伤合法子目录。
    const under = `${shareRoot}${path.win32.sep}proj`;

    expect(deriveProjectKey(under, winKey)).toMatch(/^proj-[0-9a-f]{8}$/u);
  });

  it("共享根带长路径前缀时也落 default，不造假桶键", () => {
    // 形态是「两个反斜杠 + 问号 + UNC + 两段」，两段判断直接比较会既不像根也不像目录，
    // 于是生成一个看起来合法的假键。
    const longShareRoot = `${path.win32.sep}${path.win32.sep}?${path.win32.sep}UNC${path.win32.sep}server${path.win32.sep}share`;

    expect(deriveProjectKey(longShareRoot, winKey)).toBe("default");

    // 共享根下的真目录仍按末段出键，判断不该把整条长路径一刀切。
    const under = `${longShareRoot}${path.win32.sep}proj`;

    expect(deriveProjectKey(under, winKey)).toBe("proj-9b80c12f");
  });

  it("POSIX 上反斜杠是合法文件名字符：不得当分隔符拆段", () => {
    const literalBackslashName = `/a/my${path.win32.sep}proj`;

    expect(deriveProjectKey(literalBackslashName, posixKey)).toBe(
      `my${path.win32.sep}proj-dc490cb2`,
    );
    expect(deriveProjectKey(literalBackslashName, posixKey)).not.toBe(
      deriveProjectKey("/a/my", posixKey),
    );
  });
});
