import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { HOST_PATCHES } from "./patches.js";
import { applyHostPatches, gatherHostState, revertHostPatches } from "./qoder.js";
import { UserError, atomicWrite } from "../util.js";

const DEFAULT_PROMPT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "rules", "purge.md");

export function ensurePromptFile(config) {
  const target = path.join(config.home, "prompt-inject.md");
  if (!fs.existsSync(target)) {
    const content = fs.readFileSync(DEFAULT_PROMPT, "utf8");
    if (!content.trim()) throw new UserError("默认提示词为空，停止应用");
    atomicWrite(target, content);
  }
  return target;
}

function runtimeOptions(args) {
  const options = {};
  const patchIds = [];
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === "--runtime") options.runtime = args[++i];
    else if (arg === "--patch") patchIds.push(...String(args[++i] || "").split(",").filter(Boolean));
    else throw new UserError(`未知 host 选项：${arg}`);
  }
  if (patchIds.length) options.patchIds = patchIds;
  return options;
}

function printStatus(state) {
  console.log("qoder-purge 宿主状态");
  console.log(`  App:          ${state.appVersion || "未知"}`);
  console.log(`  Runtime:      ${state.version}`);
  console.log(`  文件:         ${state.runtime}`);
  console.log(`  当前 SHA-256: ${state.currentSha}`);
  console.log(`  适配状态:     ${state.supported ? "已验证" : "不支持，禁止写入"}`);
  console.log(`  原始备份:     ${state.backup?.path || "无"}`);
  console.log(`  补丁:         ${state.counts.applied || 0} 已应用，${state.counts.pending || 0} 待应用，${state.counts.skipped || 0} 跳过`);
  for (const patch of HOST_PATCHES) {
    const status = state.patches[patch.id];
    const mark = status === "applied" ? "✓" : status === "pending" ? "✗" : "·";
    console.log(`    ${mark} ${patch.id.padEnd(28)} ${patch.layer} — ${patch.description}`);
  }
}

export function hostCommand(config, args, globals = {}) {
  const [sub = "status", ...rest] = args;
  if (sub === "patches") {
    console.log(JSON.stringify(HOST_PATCHES.map(({ id, name, layer, description }) => ({ id, name, layer, description })), null, 2));
    return 0;
  }
  if (sub === "edit") {
    const prompt = ensurePromptFile(config);
    console.log(prompt);
    return 0;
  }
  if (sub === "status") {
    const state = gatherHostState(config, runtimeOptions(rest));
    if (globals.json) console.log(JSON.stringify(state, null, 2));
    else printStatus(state);
    return 0;
  }
  if (sub === "apply") {
    const prompt = ensurePromptFile(config);
    const result = applyHostPatches(config, runtimeOptions(rest));
    if (globals.json) console.log(JSON.stringify(result, null, 2));
    else {
      for (const row of result.report) console.log(`  ${row.status === "applied" ? "✓ 已应用" : "- 已是最新"} ${row.id}`);
      console.log(`\n${result.changed ? "已写入宿主补丁" : "补丁已经是最新"}。提示词：${prompt}`);
      console.log("请完全退出并重新启动 Qoder CN，使 Worker Runtime 重新加载。");
    }
    return 0;
  }
  if (sub === "revert") {
    const result = revertHostPatches(config, runtimeOptions(rest));
    if (globals.json) console.log(JSON.stringify(result, null, 2));
    else if (result.reverted) console.log("已还原官方 Worker Runtime。请完全退出并重新启动 Qoder CN。");
    else console.log(`没有执行还原：${result.reason}`);
    return 0;
  }
  throw new UserError(`未知 host 子命令：${sub}`, "可用：status、patches、apply、revert、edit");
}
