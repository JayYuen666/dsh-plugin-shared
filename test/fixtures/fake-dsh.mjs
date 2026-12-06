// test/fixtures/fake-dsh.mjs —— 现场取证测试用的假宿主：不装真 dsh，只伪装它对外可见的那三件事
// （`plugin add` 退 0、启动行格式、回环探针）。用例按 FAKE_DSH_MODE 选分支。
import { createServer } from "node:http";

const argv = process.argv.slice(2);
const mode = process.env.FAKE_DSH_MODE ?? "ok";
const isAdd = argv[0] === "plugin";
const target = argv.at(-1) ?? "";

if (isAdd) {
  if (mode === "add-fail" || (mode === "probe-add-fail" && target.includes("gates-probe-"))) {
    process.stderr.write("fake add failed\n");
    process.exit(1);
  }
  process.exit(0);
}

if (mode === "exit-immediately") {
  process.exit(1);
}

if (mode === "no-boot") {
  process.stderr.write("fake host: never boots\n");
  setInterval(() => undefined, 1000);
} else if (mode === "ghost") {
  // 打印启动行但根本没有监听：探针每一轮都连不上。
  process.stdout.write("dsh web: http://127.0.0.1:9/?token=fake\n");
  setInterval(() => undefined, 1000);
} else {
  if (mode === "inactive") {
    // 真宿主的口径：启动行照样打印，插件没激活只写在 stderr 上（实测）。
    process.stderr.write(
      "dsh: warning: 1 entry did not activate\nfake (@local/fake): failed to import: Error: boom\n",
    );
  }
  if (mode === "ignore-term") {
    process.on("SIGTERM", () => undefined);
  }
  const server = createServer((request, response) => {
    const nonce = String(request.headers["x-gates-nonce"] ?? "");
    const ok = mode === "probe-not-ok" ? false : nonce.length > 0;
    response.writeHead(mode === "probe-500" ? 500 : 200, { "content-type": "application/json" });
    response.end(JSON.stringify({ ok, nonce }));
  });
  server.listen(0, "127.0.0.1", () => {
    const address = server.address();
    const port = typeof address === "object" && address !== null ? address.port : 0;
    process.stdout.write(`dsh web: http://127.0.0.1:${port}/?token=fake\n`);
  });
}
