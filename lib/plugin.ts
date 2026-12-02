export * from "./index.ts";

/** Loader 按这枚名字把本包与已安装的行对上；取单一真源，见 package-name.ts。 */
export { PACKAGE_NAME as name } from "./package-name.ts";

/** 宿主侧没有要注册的服务；这个入口只让 Loader 能把本包当作一个插件行加载。 */
export function apply(): void {
  void 0;
}
