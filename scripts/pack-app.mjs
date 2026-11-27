import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { APP_PLUGIN_ROOT, checkAppPlugin } from "./check-app.mjs";

const { manifest } = checkAppPlugin();
const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const outputDir = path.join(projectRoot, "dist");
const output = path.join(outputDir, `qoder-purge-${manifest.version}.zip`);
fs.mkdirSync(outputDir, { recursive: true });
fs.rmSync(output, { force: true });
const packed = spawnSync("zip", ["-X", "-r", output, ".", "-x", "*.DS_Store", "__MACOSX/*"], {
  cwd: APP_PLUGIN_ROOT,
  encoding: "utf8",
});
if (packed.status !== 0) throw new Error(`ZIP 打包失败：${packed.stderr || packed.stdout}`);
const listed = spawnSync("unzip", ["-Z1", output], { encoding: "utf8" });
if (listed.status !== 0) throw new Error(`ZIP 校验失败：${listed.stderr}`);
const entries = listed.stdout.trim().split("\n");
if (!entries.includes(".qoder-plugin/plugin.json")) throw new Error("ZIP 根目录缺少 .qoder-plugin/plugin.json");
if (entries.some((entry) => entry.startsWith("__MACOSX/") || entry.endsWith(".DS_Store"))) {
  throw new Error("ZIP 包含排除文件");
}
console.log(output);
