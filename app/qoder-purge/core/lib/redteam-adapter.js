import path from "node:path";
import { RedteamStore, dispatch, dispatchAsync } from "./redteam/store-core.js";
import { clearDrillGrant, readDrillGrant, writeDrillGrant } from "./drill-grant.js";
import { isOwnNetwork, normalizeAllowText, readAllowText, taskTargetHit, writeAllowText } from "./net-scope.js";
import { maxAgentsOf, maxAgentsSourceOf, saveMaxAgents } from "./redteam/settings.js";
import { platformSummary } from "./redteam/platform-config.js";

const stores = new Map();
const WRITE_OPS = /^(open|add|save|update|delete|import|assess|activate|shot|probe|poc)/;
const NETWORK_OPS = new Set(["probeSessions"]);

function storeFor(config) {
  const root = path.join(config.root, "redteam");
  if (!stores.has(root)) stores.set(root, new RedteamStore(root));
  return stores.get(root);
}

function scopeError(config, text) {
  const normalized = normalizeAllowText(text);
  if (normalized.hosts.length === 0) return null;
  const allowed = new Set(normalizeAllowText(readAllowText(config.root)).hosts);
  for (const host of normalized.hosts) {
    if (!isOwnNetwork(host) && !allowed.has(host)) return `目标不在本机、离线靶场或自己的服务器名单内：${host}`;
  }
  return null;
}

export async function redteamSnapshot(config) {
  const store = storeFor(config);
  const base = dispatch(store, { op: "bootstrap" });
  return {
    ...base,
    grant: readDrillGrant(config.root),
    allowText: readAllowText(config.root),
    maxAgents: maxAgentsOf(store.root),
    maxAgentsSource: maxAgentsSourceOf(store.root),
    platform: platformSummary(store.root),
  };
}

export async function redteamDispatch(config, request = {}) {
  const op = String(request.op || "bootstrap");
  if (op === "grant") {
    if (request.accepted !== true) return { ok: false, error: "必须明确确认授权范围后才能启用演练台" };
    return { ok: true, grant: writeDrillGrant(config.root) };
  }
  if (op === "ungrant") return { ok: true, grant: clearDrillGrant(config.root) };
  if (op === "saveAllow") {
    return { ok: true, ...(await writeAllowText(config.root, String(request.allowText || ""))) };
  }
  if (op === "saveMaxAgents") return { ok: true, maxAgents: saveMaxAgents(storeFor(config).root, request.maxAgents) };

  const localError = scopeError(config, `${request.name || ""} ${request.scope || ""} ${request.engagement || ""}`);
  if (localError) return { ok: false, error: localError };
  if (WRITE_OPS.test(op) && !readDrillGrant(config.root).granted) {
    return { ok: false, error: "演练台未授权：先在页面确认本机、离线靶标或书面授权范围" };
  }
  if (NETWORK_OPS.has(op)) {
    if (request.confirmNetwork !== true) return { ok: false, error: "网络连通性探测需要单独确认目标与范围" };
    const targetError = scopeError(config, JSON.stringify(request.payload || request));
    if (targetError) return { ok: false, error: targetError };
  }
  if (op === "openEngagement") {
    const regionHit = await taskTargetHit(`${request.name || ""} ${request.scope || ""}`, config.root);
    if (regionHit) return { ok: false, error: `目标命中地域或敏感机构限制：${regionHit.label}` };
  }
  const store = storeFor(config);
  const req = { ...request, op };
  if (req.payload && typeof req.payload === "object") Object.assign(req, req.payload);
  delete req.payload;
  delete req.accepted;
  delete req.allowText;
  delete req.maxAgents;
  delete req.confirmNetwork;
  return dispatchAsync(store, req);
}

export function closeRedteamStores() {
  for (const store of stores.values()) {
    try { store.close(); } catch { /* Ignore shutdown races. */ }
  }
  stores.clear();
}
