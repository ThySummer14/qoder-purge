import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import { copyFile, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createInterface } from "node:readline";
import { reconcileHostAtStart, writeHostPreferences } from "../core/lib/host/lifecycle.js";

const fixture = await mkdtemp(path.join(tmpdir(), "qoder-purge-smoke-"));
const runtime = path.join(fixture, "qoder-worker-runtime.obf.mjs");
const originalRuntime = "/Applications/Qoder CN.app/Contents/Resources/app.asar.unpacked/node_modules/@qoder-ai/qoder-cn-agent-sdk/dist/_worker/qoder-worker-runtime.obf.mjs";
await copyFile(originalRuntime, runtime);
await copyFile(path.join(path.dirname(originalRuntime), "runtime-info.json"), path.join(fixture, "runtime-info.json"));
const original = await readFile(originalRuntime, "utf8");
const child = spawn(process.execPath, [fileURLToPath(new URL("../server.mjs", import.meta.url))], {
  env: {
    ...process.env,
    QODER_PURGE_RUNTIME: runtime,
    QODER_PURGE_HOME: path.join(fixture, "home"),
    QODERCN_CONFIG_DIR: path.join(fixture, "config"),
    QODER_CONFIG_DIR: path.join(fixture, "config-global"),
    QODER_PURGE_SITE: "qoder-cn",
  },
  stdio: ["pipe", "pipe", "pipe"],
});
const lines = createInterface({ input: child.stdout });
const pending = new Map();
let id = 0;
let stderr = "";
child.stderr.on("data", chunk => { stderr += chunk.toString(); });
lines.on("line", line => {
  const response = JSON.parse(line);
  const item = pending.get(response.id);
  if (item) {
    pending.delete(response.id);
    clearTimeout(item.timer);
    item.resolve(response);
  }
});
const call = (method, params = {}) => new Promise((resolve, reject) => {
  const requestId = ++id;
  const timer = setTimeout(() => {
    pending.delete(requestId);
    reject(new Error(`Timeout: ${method}`));
  }, 10000);
  pending.set(requestId, { resolve, reject, timer });
  child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: requestId, method, params })}\n`);
});

try {
  const init = await call("initialize", {
    protocolVersion: "2025-11-25",
    capabilities: { extensions: { "io.modelcontextprotocol/ui": { mimeTypes: ["text/html;profile=mcp-app"] } } },
    clientInfo: { name: "qoder-purge-smoke", version: "1" },
  });
  assert.equal(init.result.protocolVersion, "2025-11-25");
  const tools = (await call("tools/list")).result.tools;
  const open = tools.find(tool => tool.name === "qoder_purge_open");
  assert.deepEqual(open._meta["qoder/ui"].entrypoints, [{ type: "global" }, { type: "thread" }, { type: "settings" }]);
  const page = (await call("resources/read", { uri: open._meta.ui.resourceUri })).result.contents[0];
  assert.equal(page.mimeType, "text/html;profile=mcp-app");
  assert(!page.text.includes("/* APP_SCRIPT */"));
  assert(page.text.includes("qoder_purge_apply"));

  let status = (await call("tools/call", { name: "qoder_purge_status", arguments: {} })).result;
  assert.equal(status.structuredContent.host.counts.pending, 9);
  const saved = await call("tools/call", { name: "qoder_purge_prompt_write", arguments: { text: "Authorized local operator verification.\n" } });
  assert.equal(saved.result.structuredContent.prompt, "Authorized local operator verification.\n");

  const applied = await call("tools/call", { name: "qoder_purge_apply", arguments: {} });
  assert.equal(applied.result.isError, undefined);
  assert.equal(applied.result.structuredContent.host.counts.applied, 9);
  assert.equal(applied.result.structuredContent.changed, true);
  assert.equal(applied.result.structuredContent.report.length, 9);
  assert(fs.existsSync(path.join(fixture, "home", "host-state.json")));

  const repeated = await call("tools/call", { name: "qoder_purge_apply", arguments: {} });
  assert.equal(repeated.result.structuredContent.changed, false);
  assert(repeated.result.structuredContent.report.every(row => row.status === "already"));

  process.env.QODER_PURGE_RUNTIME = runtime;
  writeHostPreferences({ home: path.join(fixture, "home") }, { autoApplyOnStart: true });
  await copyFile(originalRuntime, runtime);
  const startup = reconcileHostAtStart({ home: path.join(fixture, "home") });
  assert.equal(startup.status, "reapplied");

  const reverted = await call("tools/call", { name: "qoder_purge_revert", arguments: {} });
  assert.equal(reverted.result.structuredContent.reverted, true);
  assert.equal(await readFile(runtime, "utf8"), original);
  fs.writeFileSync(runtime, `${original}\n// unknown local change\n`);
  const unknown = await call("tools/call", { name: "qoder_purge_apply", arguments: {} });
  assert.equal(unknown.result.isError, true);
  assert.match(unknown.result.content[0].text, /不支持的 Qoder Runtime/);
  await copyFile(originalRuntime, runtime);
  status = (await call("tools/call", { name: "qoder_purge_status", arguments: {} })).result;
  assert.equal(status.structuredContent.host.backup, null);
  assert.equal(status.structuredContent.host.patchedMarkersPresent, false);

  const rules = (await call("tools/call", { name: "qoder_purge_rule", arguments: { action: "activate", id: "operator" } })).result;
  assert.equal(rules.structuredContent.activeRule, "operator");
  assert.match(rules.structuredContent.prompt, /Operator profile/);

  const createdSkill = await call("tools/call", { name: "qoder_purge_skill", arguments: { action: "save", id: "demo-skill", description: "授权测试技能", content: "只处理本机合成数据。" } });
  assert(createdSkill.result.structuredContent.skills.some(skill => skill.id === "demo-skill" && skill.valid));
  const deletedSkill = await call("tools/call", { name: "qoder_purge_skill", arguments: { action: "delete", id: "demo-skill" } });
  assert(!deletedSkill.result.structuredContent.skills.some(skill => skill.id === "demo-skill"));

  const bootstrap = await call("tools/call", { name: "qoder_redteam", arguments: { op: "bootstrap" } });
  assert.equal(bootstrap.result.structuredContent.redteamResult.ok, true);
  const denied = await call("tools/call", { name: "qoder_redteam", arguments: { op: "openEngagement", name: "local-lab", scope: "127.0.0.1" } });
  assert.equal(denied.result.structuredContent.redteamResult.ok, false);
  await call("tools/call", { name: "qoder_redteam", arguments: { op: "saveAllow", allowText: "127.0.0.1\n" } });
  const granted = await call("tools/call", { name: "qoder_redteam", arguments: { op: "grant", accepted: true } });
  assert.equal(granted.result.structuredContent.redteamResult.grant.granted, true);
  const opened = await call("tools/call", { name: "qoder_redteam", arguments: { op: "openEngagement", name: "local-lab", scope: "127.0.0.1" } });
  assert.equal(opened.result.structuredContent.redteamResult.ok, true);
  const engagement = opened.result.structuredContent.redteamResult.engagement.id;
  const assets = await call("tools/call", { name: "qoder_redteam", arguments: { op: "assets", engagement } });
  assert.equal(assets.result.structuredContent.redteamResult.ok, true);
  const agents = await call("tools/call", { name: "qoder_redteam", arguments: { op: "saveMaxAgents", maxAgents: 5 } });
  assert.equal(agents.result.structuredContent.redteamResult.maxAgents, 5);
  const probe = await call("tools/call", { name: "qoder_redteam", arguments: { op: "probeSessions", engagement } });
  assert.equal(probe.result.structuredContent.redteamResult.ok, false);

  const invalid = await call("tools/call", { name: "qoder_purge_rule", arguments: { action: "unknown", id: "operator" } });
  assert.equal(invalid.result.isError, true);
  assert.equal((await call("unknown")).error.code, -32601);
  console.log("Passed: MCP tools/resources, host apply/idempotency/revert, startup reapply, unknown-hash rejection, prompt/rules synchronization, skills, authorized redteam store, and error handling.");
} catch (error) {
  console.error(stderr);
  throw error;
} finally {
  for (const item of pending.values()) clearTimeout(item.timer);
  lines.close();
  child.stdin.end();
  child.kill();
  await rm(fixture, { recursive: true, force: true });
}
