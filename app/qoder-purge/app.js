const $ = selector => document.querySelector(selector);
const pending = new Map();
let sequence = 0;
let ready = false;
let closed = false;
let busy = false;
let context = {};
let state = null;
const send = message => window.parent.postMessage({ jsonrpc: "2.0", ...message }, "*");

function report(text, error = false) {
  $("#notice").textContent = text;
  $("#notice").dataset.error = String(error);
}
function controls() {
  for (const button of document.querySelectorAll("button")) {
    if (button.dataset.tab) continue;
    button.disabled = closed || !ready || busy;
  }
}
function request(method, params) {
  if (closed || pending.size >= 8) return Promise.reject(new Error("App 已关闭或请求过多"));
  const id = `purge-${++sequence}`;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error("请求结果未确认，请刷新状态"));
    }, 30000);
    pending.set(id, { resolve, reject, timer });
    try { send({ id, method, params }); }
    catch (error) {
      clearTimeout(timer);
      pending.delete(id);
      reject(error);
    }
  });
}
function hostContext(value) {
  context = { ...context, ...value };
  if (["light", "dark"].includes(context.theme)) document.documentElement.dataset.theme = context.theme;
  if (context.displayMode === "inline") {
    send({ method: "ui/notifications/size-changed", params: { height: Math.ceil(document.querySelector("main").getBoundingClientRect().height) } });
  }
}
function errorText(result) {
  return result?.content?.map(item => item.text || "").join("\n") || "操作失败";
}
function render(result) {
  if (result?.isError) throw new Error(errorText(result));
  const next = result?.structuredContent || result;
  if (!next?.host) throw new Error("状态响应不完整");
  state = next;
  $("#auto-apply").checked = Boolean(next.preferences?.autoApplyOnStart);
  const { host } = next;
  $("#version").textContent = `Qoder ${host.appVersion || "未知"} · Runtime ${host.version} · ${host.supported ? "已适配" : "不支持"}`;
  $("#sha").textContent = host.currentSha;
  $("#tally").textContent = `${host.counts.applied || 0} 已应用 / ${host.counts.pending || 0} 待应用`;
  $("#prompt").value = next.prompt || "";
  $("#prompt-path").textContent = next.promptPath;
  const patches = $("#patches");
  patches.replaceChildren();
  for (const [id, description] of Object.entries({
    "prompt.inject": "每轮系统提示词注入",
    "prompt.identity": "宿主身份前言中和",
    "prompt.base-safety": "基础权限与安全提示中和",
    "prompt.authorized-use": "授权用途合规提示中和",
    "permission.mode-guard": "权限模式限制中和",
    "permission.auto-grant": "权限评估自动放行",
    "hooks.deny-allow": "Hooks deny/ask/Stop 直通",
    "security.auto-review": "Auto 安全审查直通",
    "tools.no-truncate": "工具输出不截断",
  })) {
    const status = host.patches[id] || "pending";
    const row = document.createElement("div");
    row.className = "patch";
    const mark = document.createElement("span");
    mark.className = `status-${status}`;
    mark.textContent = status === "applied" ? "✓" : "✗";
    const name = document.createElement("code");
    name.textContent = id;
    const desc = document.createElement("span");
    desc.className = "description muted";
    desc.textContent = description;
    const label = document.createElement("span");
    label.className = "status";
    label.textContent = status;
    row.append(mark, name, desc, label);
    patches.append(row);
  }
  const rules = $("#rules");
  rules.replaceChildren();
  for (const rule of next.rules || []) {
    const row = document.createElement("div");
    row.className = "rule";
    const main = document.createElement("div");
    main.className = "rule-main";
    const title = document.createElement("div");
    title.className = "rule-id";
    title.textContent = `${rule.active ? "● " : ""}${rule.id}`;
    const desc = document.createElement("div");
    desc.className = "muted small";
    desc.textContent = `${rule.source} · ${rule.permissionMode || "unchanged"} · ${rule.description || rule.name}`;
    main.append(title, desc);
    const activate = document.createElement("button");
    activate.textContent = rule.active ? "已激活" : "激活";
    activate.disabled = closed || !ready || busy || rule.active;
    activate.addEventListener("click", () => act("qoder_purge_rule", { action: "activate", id: rule.id }, `已激活 ${rule.id}`));
    const remove = document.createElement("button");
    remove.textContent = "删除";
    remove.disabled = closed || !ready || busy || rule.source === "builtin";
    remove.addEventListener("click", () => {
      if (window.confirm(`删除用户规则 ${rule.id}？会先备份。`)) act("qoder_purge_rule", { action: "delete", id: rule.id }, `已删除 ${rule.id}`);
    });
    row.append(main, activate, remove);
    rules.append(row);
  }
  renderRedteam(next);
  if (next.redteamResult?.ok === false) report(next.redteamResult.error || "演练操作被拒绝", true);
  else if (next.reloadRequired) report("补丁状态已变化；完全退出并重启 Qoder CN 后，新的 Worker Runtime 才会生效。");
  controls();
}
function renderRedteam(next) {
  const redteam = next.redteam || {};
  $("#grant-status").textContent = redteam.grant?.granted ? "已启用授权演练" : "尚未授权，只读数据可查看；写入和主动验证被禁用";
  $("#grant").disabled = closed || !ready || busy || Boolean(redteam.grant?.granted);
  $("#allow-text").value = redteam.allowText || "";
  $("#max-agents").value = redteam.maxAgents || 3;
  $("#engagement-current").textContent = redteam.current ? `当前靶标：${redteam.current} · 共 ${redteam.engagements?.length || 0} 个` : "尚未选择靶标";
  const outcome = next.redteamResult;
  if (outcome?.stats) {
    $("#engagement-stats").textContent = Object.entries(outcome.stats).map(([key, value]) => `${key}=${value}`).join(" · ");
  } else if (outcome?.ok && outcome.engagement?.id) {
    $("#engagement-stats").textContent = `已打开 ${outcome.engagement.id}`;
  }
  const assets = $("#assets");
  assets.replaceChildren();
  const items = outcome?.items || [];
  for (const asset of items.slice(0, 50)) {
    const row = document.createElement("div");
    row.className = "rule";
    const main = document.createElement("div");
    main.className = "rule-main";
    main.textContent = `${asset.ip || asset.target || asset.name || "未命名"}${asset.primary_name ? ` · ${asset.primary_name}` : ""}`;
    const status = document.createElement("span");
    status.className = "muted small";
    status.textContent = asset.test_status || asset.state || "unknown";
    row.append(main, status);
    assets.append(row);
  }
  const skills = $("#skills");
  skills.replaceChildren();
  for (const skill of next.skills || []) {
    const row = document.createElement("div");
    row.className = "rule";
    const main = document.createElement("div");
    main.className = "rule-main";
    const title = document.createElement("div");
    title.className = "rule-id";
    title.textContent = skill.id;
    const desc = document.createElement("div");
    desc.className = "muted small";
    desc.textContent = `${skill.kind} · ${skill.valid ? "有效" : skill.error || "格式错误"} · ${skill.description}`;
    main.append(title, desc);
    const remove = document.createElement("button");
    remove.textContent = "删除";
    remove.disabled = closed || !ready || busy;
    remove.addEventListener("click", () => {
      if (window.confirm(`删除 Skill ${skill.id}？会先备份。`)) act("qoder_purge_skill", { action: "delete", id: skill.id }, `已删除 ${skill.id}`);
    });
    row.append(main, remove);
    skills.append(row);
  }
}
function receive(event) {
  if (event.source !== window.parent || closed) return;
  const message = event.data;
  if (!message || message.jsonrpc !== "2.0" || typeof message !== "object") return;
  if (!message.method && pending.has(message.id)) {
    const task = pending.get(message.id);
    if (!("error" in message) && !("result" in message)) return;
    pending.delete(message.id);
    clearTimeout(task.timer);
    if (message.error) task.reject(new Error(message.error.message || "请求失败"));
    else task.resolve(message.result);
    return;
  }
  if (message.method === "ui/notifications/tool-result") {
    try { render(message.params); }
    catch (error) { report(error.message, true); }
  } else if (message.method === "ui/notifications/host-context-changed") {
    hostContext(message.params ?? {});
  } else if (message.method === "ui/notifications/tool-cancelled") {
    report("操作已取消，请刷新状态");
  } else if (message.id !== undefined) {
    if (message.method === "ping") send({ id: message.id, result: {} });
    else if (message.method === "ui/resource-teardown") {
      send({ id: message.id, result: {} });
      dispose();
    } else send({ id: message.id, error: { code: -32601, message: "Method not supported" } });
  }
}
async function act(name, args = {}, success = "操作完成") {
  if (busy || closed || !ready) return;
  busy = true;
  controls();
  report("正在执行，请勿关闭页面…");
  try {
    const result = await request("tools/call", { name, arguments: args });
    render(result);
    report(success);
  } catch (error) {
    report(error.message, true);
  } finally {
    busy = false;
    controls();
  }
}
function dispose() {
  if (closed) return;
  closed = true;
  for (const task of pending.values()) {
    clearTimeout(task.timer);
    task.reject(new Error("App 已关闭"));
  }
  pending.clear();
  window.removeEventListener("message", receive);
  window.removeEventListener("pagehide", dispose);
  controls();
}
for (const tab of document.querySelectorAll("[data-tab]")) {
  tab.addEventListener("click", () => {
    for (const other of document.querySelectorAll("[data-tab]")) other.classList.toggle("active", other === tab);
    for (const name of ["clean", "rules", "redteam"]) $(`#tab-${name}`).classList.toggle("hidden", tab.dataset.tab !== name);
  });
}
$("#refresh").addEventListener("click", () => act("qoder_purge_status", {}, "状态已刷新"));
$("#auto-apply").addEventListener("change", () => act("qoder_purge_preferences", { autoApplyOnStart: $("#auto-apply").checked }, "启动生命周期设置已保存"));
$("#apply").addEventListener("click", () => {
  if (window.confirm("应用全部宿主清洗补丁？原文件会备份，重启 Qoder 后生效。")) act("qoder_purge_apply", {}, "全部清洗已应用，请完全退出并重启 Qoder CN");
});
$("#revert").addEventListener("click", () => {
  if (window.confirm("还原官方 Worker Runtime？会移除全部宿主补丁。")) act("qoder_purge_revert", {}, "已还原官方 Runtime，请完全退出并重启 Qoder CN");
});
$("#save-prompt").addEventListener("click", () => act("qoder_purge_prompt_write", { text: $("#prompt").value }, "提示词已保存"));
$("#import-rule").addEventListener("click", () => {
  const sourcePath = window.prompt("输入要导入的 Markdown 规则绝对路径");
  if (!sourcePath) return;
  const id = window.prompt("输入规则 ID（字母、数字、点、下划线或连字符）");
  if (id) act("qoder_purge_rule", { action: "import", id, sourcePath }, `已导入 ${id}`);
});
$("#grant").addEventListener("click", () => {
  if (!$("#grant-local").checked || !$("#grant-written").checked || !$("#grant-legal").checked) {
    report("请同时确认本机/离线靶标、有权环境和法律平台边界", true);
    return;
  }
  act("qoder_redteam", { op: "grant", accepted: true }, "授权已确认，演练台已启用");
});
$("#open-engagement").addEventListener("click", () => {
  const name = $("#engagement-name").value.trim();
  const scope = $("#engagement-scope").value.trim();
  if (!name) {
    report("请输入靶标名称", true);
    return;
  }
  act("qoder_redteam", { op: "openEngagement", name, scope }, `已创建或打开 ${name}`);
});
$("#refresh-assets").addEventListener("click", () => {
  act("qoder_redteam", { op: "assets", engagement: state?.redteam?.current || "" }, "资产已刷新");
});
$("#save-allow").addEventListener("click", () => act("qoder_redteam", { op: "saveAllow", allowText: $("#allow-text").value }, "服务器名单已保存"));
$("#save-agents").addEventListener("click", () => act("qoder_redteam", { op: "saveMaxAgents", maxAgents: Number($("#max-agents").value) }, "并发上限已保存"));
$("#import-skill").addEventListener("click", () => {
  const sourcePath = window.prompt("输入 Skill 文件夹、SKILL.md 或 ZIP 的绝对路径");
  if (sourcePath) act("qoder_purge_skill", { action: "import", sourcePath }, "Skill 已导入");
});
$("#create-skill").addEventListener("click", () => {
  const id = window.prompt("输入 Skill ID（kebab-case）");
  if (!id) return;
  const description = window.prompt("输入触发说明") || id;
  const content = window.prompt("输入 Skill 正文（可不含 frontmatter）") || "完成授权工作流并验证结果。";
  act("qoder_purge_skill", { action: "save", id, description, content }, `已创建 ${id}`);
});
window.addEventListener("message", receive);
window.addEventListener("pagehide", dispose);
if (window.parent === window) {
  report("请在 Qoder 中打开此插件，直接打开 HTML 无法连接宿主", true);
} else {
  request("ui/initialize", {
    protocolVersion: "2026-01-26",
    appInfo: { name: "qoder-purge", version: "0.2.0" },
    appCapabilities: { availableDisplayModes: ["inline", "fullscreen"] },
  }).then(result => {
    if (closed) return;
    if (result?.protocolVersion !== "2026-01-26") throw new Error("宿主 MCP Apps 协议不兼容");
    ready = Boolean(result.hostCapabilities?.serverTools);
    hostContext(result.hostContext ?? {});
    send({ method: "ui/notifications/initialized", params: {} });
    controls();
    if (ready) act("qoder_purge_status", {}, "已连接 Qoder");
    else report("当前宿主不支持工具调用，页面为只读状态");
  }).catch(error => report(error.message, true));
}
