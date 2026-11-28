import { readFile } from "node:fs/promises";
import fs from "node:fs";
import path from "node:path";
import { resolveConfig } from "./core/lib/config.js";
import { applyHostPatches, gatherHostState, revertHostPatches } from "./core/lib/host/qoder.js";
import { ensurePromptFile } from "./core/lib/host/cli.js";
import { HOST_PATCHES } from "./core/lib/host/patches.js";
import { deleteRule, importRule, listRules, readState, setActiveRule } from "./core/lib/rules.js";
import { atomicWrite } from "./core/lib/util.js";
import { deleteSkill, importFromPath, saveSkill, skillsStatus } from "./core/lib/skills.js";
import { redteamDispatch, redteamSnapshot } from "./core/lib/redteam-adapter.js";
import { readHostPreferences, reconcileHostAtStart, writeHostPreferences } from "./core/lib/host/lifecycle.js";

const resourceUri = "ui://qoder-purge/main.html";
const manifest = JSON.parse(await readFile(new URL("./.qoder-plugin/plugin.json", import.meta.url), "utf8"));
const pageScript = (await readFile(new URL("./app.js", import.meta.url), "utf8")).replaceAll("</script", "<\\/script");
const html = (await readFile(new URL("./app.html", import.meta.url), "utf8")).replace("/* APP_SCRIPT */", () => pageScript);
const emptySchema = { type: "object", properties: {}, additionalProperties: false };
const tools = [
  { name: "qoder_purge_open", title: "清洗工作台", description: "打开 Qoder Purge 的补丁、提示词和规则管理页。", inputSchema: emptySchema, annotations: { readOnlyHint: true }, _meta: { ui: { resourceUri, visibility: ["app"] }, "qoder/ui": { entrypoints: [{ type: "global" }, { type: "thread" }, { type: "settings" }] } } },
  { name: "qoder_purge_status", title: "补丁状态", description: "读取 Qoder 宿主版本、补丁状态、规则与提示词。", inputSchema: emptySchema, annotations: { readOnlyHint: true } },
  { name: "qoder_purge_apply", title: "应用全部清洗", description: "备份并应用全部 Qoder 宿主补丁。需要重新加载 Worker Runtime。", inputSchema: emptySchema, annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true } },
  { name: "qoder_purge_revert", title: "还原全部清洗", description: "从备份还原官方 Worker Runtime。", inputSchema: emptySchema, annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true } },
  { name: "qoder_purge_prompt_write", title: "保存注入提示词", description: "保存每轮系统提示词注入正文。", inputSchema: { type: "object", properties: { text: { type: "string" } }, required: ["text"], additionalProperties: false }, annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true } },
  { name: "qoder_purge_rule", title: "管理规则集", description: "激活、导入或删除一套提示词规则。", inputSchema: { type: "object", properties: { action: { type: "string", enum: ["activate", "import", "delete"] }, id: { type: "string" }, sourcePath: { type: "string" } }, required: ["action", "id"], additionalProperties: false }, annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true } },
  { name: "qoder_purge_skill", title: "管理 Skills", description: "列出、创建、导入或删除官方技能目录中的 Skill。", inputSchema: { type: "object", properties: { action: { type: "string", enum: ["list", "save", "import", "delete"] }, id: { type: "string" }, sourcePath: { type: "string" }, content: { type: "string" }, description: { type: "string" } }, required: ["action"], additionalProperties: false }, annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true } },
  { name: "qoder_redteam", title: "授权演练台", description: "在授权靶场内管理资产、漏洞、得分、POC、攻击链和报告。写入前需要授权。", inputSchema: { type: "object", properties: { op: { type: "string" }, engagement: { type: "string" }, name: { type: "string" }, scope: { type: "string" }, accepted: { type: "boolean" }, allowText: { type: "string" }, maxAgents: { type: "number" }, confirmNetwork: { type: "boolean" }, payload: { type: "object" } }, required: ["op"], additionalProperties: false }, annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true } },
  { name: "qoder_purge_preferences", title: "启动生命周期设置", description: "读取或修改启动时自动重应用等设置。", inputSchema: { type: "object", properties: { autoApplyOnStart: { type: "boolean" }, autoUpdateOnStart: { type: "boolean" } }, additionalProperties: false }, annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true } },
];

let offersApps = false;
let startupReconciliation = null;
const reply = message => process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
const config = () => resolveConfig({ site: process.env.QODER_PURGE_SITE || "qoder-cn" });

function readPrompt(home) {
  try {
    return fs.readFileSync(path.join(home, "prompt-inject.md"), "utf8");
  } catch {
    return "";
  }
}

async function snapshot() {
  const current = config();
  if (!startupReconciliation) startupReconciliation = Promise.resolve(reconcileHostAtStart(current));
  const startup = await startupReconciliation;
  const host = gatherHostState(current);
  const activeRule = readState(current).activeRule;
  const rules = listRules(current).map(({ id, name, description, source, inject, permissionMode, model }) => ({ id, name, description, source, inject, permissionMode, model, active: id === activeRule }));
  const [skills, redteam] = await Promise.all([skillsStatus(current.root), redteamSnapshot(current)]);
  const state = { host, prompt: readPrompt(current.home), promptPath: path.join(current.home, "prompt-inject.md"), rules, activeRule, skills: skills.skills, redteam, preferences: readHostPreferences(current), startup, reloadRequired: Boolean(host.backup) };
  return { content: [{ type: "text", text: `Qoder ${host.appVersion || "未知"} / Runtime ${host.version}：${host.counts.applied || 0}/${HOST_COUNT} 项已应用` }], structuredContent: state };
}

const HOST_COUNT = HOST_PATCHES.length;

function result(state) {
  return state;
}

async function callTool(name, args) {
  const current = config();
  if (name === "qoder_purge_apply") {
    ensurePromptFile(current);
    const applied = applyHostPatches(current);
    const snap = await snapshot();
    snap.structuredContent = { ...snap.structuredContent, report: applied.report, changed: applied.changed, reloadRequired: true };
    return snap;
  }
  if (name === "qoder_purge_revert") {
    const reverted = revertHostPatches(current);
    const snap = await snapshot();
    snap.structuredContent = { ...snap.structuredContent, reverted: reverted.reverted, reason: reverted.reason, reloadRequired: true };
    return snap;
  }
  if (name === "qoder_purge_prompt_write") {
    atomicWrite(path.join(current.home, "prompt-inject.md"), String(args.text || ""));
    return snapshot();
  }
  if (name === "qoder_purge_rule") {
    if (args.action === "activate") setActiveRule(current, args.id);
    else if (args.action === "delete") deleteRule(current, args.id);
    else if (args.action === "import") {
      if (!args.sourcePath) throw new Error("导入规则需要 sourcePath");
      importRule(current, args.sourcePath, { id: args.id, force: true });
    } else throw new Error("未知规则操作");
    return snapshot();
  }
  if (name === "qoder_purge_skill") {
    let skillResult;
    if (args.action === "list") skillResult = await skillsStatus(current.root);
    else if (args.action === "save") skillResult = await saveSkill(current.root, args.id, String(args.content || ""), args.description);
    else if (args.action === "import") skillResult = await importFromPath(current.root, args.sourcePath);
    else if (args.action === "delete") skillResult = await deleteSkill(current.root, args.id);
    else throw new Error("未知 Skill 操作");
    const snap = await snapshot();
    snap.structuredContent.skillResult = skillResult;
    return snap;
  }
  if (name === "qoder_redteam") {
    const outcome = await redteamDispatch(current, args);
    const snap = await snapshot();
    snap.structuredContent.redteamResult = outcome;
    return snap;
  }
  if (name === "qoder_purge_preferences") {
    const updates = {};
    for (const key of ["autoApplyOnStart", "autoUpdateOnStart"]) {
      if (typeof args[key] === "boolean") updates[key] = args[key];
    }
    if (Object.keys(updates).length) writeHostPreferences(current, updates);
    startupReconciliation = null;
    return snapshot();
  }
  if (name === "qoder_purge_open" || name === "qoder_purge_status") return snapshot();
  throw new Error("未知工具或参数");
}

function handle(request) {
  if (!request || request.jsonrpc !== "2.0" || typeof request.method !== "string") {
    reply({ id: null, error: { code: -32600, message: "Invalid request" } });
    return;
  }
  if (request.id === undefined) return;
  if (typeof request.id !== "string" && typeof request.id !== "number") {
    reply({ id: null, error: { code: -32600, message: "Invalid request identifier" } });
    return;
  }
  const { id, method, params = {} } = request;
  const fail = (code, message) => reply({ id, error: { code, message } });
  if (!params || typeof params !== "object" || Array.isArray(params)) return fail(-32602, "Parameters must be an object");
  switch (method) {
    case "initialize": {
      const mimeTypes = params.capabilities?.extensions?.["io.modelcontextprotocol/ui"]?.mimeTypes;
      offersApps = Array.isArray(mimeTypes) && mimeTypes.includes("text/html;profile=mcp-app");
      return reply({ id, result: {
        protocolVersion: ["2024-11-05", "2025-03-26", "2025-06-18", "2025-11-25"].includes(params.protocolVersion) ? params.protocolVersion : "2025-11-25",
        capabilities: { tools: {}, resources: {} },
        serverInfo: { name: manifest.name, version: manifest.version },
      } });
    }
    case "ping": return reply({ id, result: {} });
    case "tools/list": return reply({ id, result: { tools: offersApps ? tools : tools.filter(tool => !tool._meta?.["qoder/ui"]?.entrypoints) } });
    case "resources/list": return reply({ id, result: { resources: [{ uri: resourceUri, name: "Qoder Purge", mimeType: "text/html;profile=mcp-app" }] } });
    case "resources/read": {
      if (params.uri !== resourceUri) return fail(-32602, "Resource not found");
      return reply({ id, result: { contents: [{ uri: resourceUri, mimeType: "text/html;profile=mcp-app", text: html, _meta: { "qoder/ui": { availableDisplayModes: ["inline", "fullscreen"], preferredDisplayMode: "fullscreen" } } }] } });
    }
    case "tools/call": {
      const args = params.arguments ?? {};
      if (!args || typeof args !== "object" || Array.isArray(args)) return fail(-32602, "Tool arguments must be an object");
      Promise.resolve(callTool(params.name, args)).then((state) => {
        reply({ id, result: result(state) });
      }, (error) => {
        reply({ id, result: { isError: true, content: [{ type: "text", text: String(error?.message || error) }] } });
      });
      return;
    }
    default: return fail(-32601, "Method not supported");
  }
}

const maxLineBytes = 16 * 1024 * 1024;
let buffer = Buffer.alloc(0);
process.stdin.on("data", chunk => {
  buffer = Buffer.concat([buffer, chunk]);
  let end;
  while ((end = buffer.indexOf(10)) !== -1) {
    const line = buffer.subarray(0, end);
    buffer = buffer.subarray(end + 1);
    if (line.length > maxLineBytes) {
      process.stderr.write("Request exceeds the qoder-purge budget\n");
      process.exit(1);
    }
    if (!line.toString("utf8").trim()) continue;
    try {
      handle(JSON.parse(line.toString("utf8")));
    } catch {
      reply({ id: null, error: { code: -32700, message: "Invalid JSON" } });
    }
  }
  if (buffer.length > maxLineBytes) {
    process.stderr.write("Request exceeds the qoder-purge budget\n");
    process.exit(1);
  }
});
