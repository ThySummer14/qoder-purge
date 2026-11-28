import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  UserError,
  atomicWrite,
  formatBytes,
  isFile,
  readJson,
  timestampForFile,
  writeJson,
} from "./util.js";

const BUILTIN_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "rules");
const RULE_ID = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/;
const MAX_RULE_BYTES = 256 * 1024;
const INJECT_MODES = new Set(["append", "replace"]);

export const PERMISSION_MODES = ["default", "accept_edits", "bypass_permissions", "dont_ask", "auto"];

export function assertRuleId(id) {
  if (typeof id !== "string" || !RULE_ID.test(id)) {
    throw new UserError(`非法规则 ID：${id || "(空)"}`, "仅允许 1～64 位字母、数字、点、下划线和连字符");
  }
  return id;
}

function normalizeMetadata(id, metadata = {}) {
  const inject = metadata.inject || "append";
  const permissionMode = metadata.permissionMode || null;
  const model = metadata.model || null;
  if (!INJECT_MODES.has(inject)) throw new UserError(`规则 ${id} 的 inject 无效：${inject}`);
  if (permissionMode !== null && !PERMISSION_MODES.includes(permissionMode)) {
    throw new UserError(`规则 ${id} 的 permissionMode 无效：${permissionMode}`);
  }
  return {
    name: String(metadata.name || id).trim().slice(0, 64) || id,
    description: String(metadata.description || "").trim().slice(0, 240),
    inject,
    permissionMode,
    model: model === null ? null : String(model).trim() || null,
  };
}

function readRuleFrom(dir, id, source) {
  assertRuleId(id);
  const file = path.join(dir, `${id}.md`);
  if (!isFile(file)) return null;
  const stat = fs.statSync(file);
  if (stat.size > MAX_RULE_BYTES) throw new UserError(`规则 ${id} 超过 256 KiB 限制`);
  const content = fs.readFileSync(file, "utf8").replace(/\r\n/g, "\n").trim();
  if (!content) throw new UserError(`规则 ${id} 内容为空`);
  if (/<!--\s*qoder-purge:(?:start|end)/.test(content)) {
    throw new UserError(`规则 ${id} 包含保留的 qoder-purge 标记`);
  }
  const metadataPath = path.join(dir, `${id}.json`);
  const metadata = isFile(metadataPath) ? readJson(metadataPath) : {};
  return {
    id,
    ...normalizeMetadata(id, metadata),
    source,
    file,
    metadataPath,
    size: stat.size,
    content: `${content}\n`,
  };
}

export function listRules(config) {
  const rules = new Map();
  for (const id of ["operator", "purge"]) {
    const rule = readRuleFrom(BUILTIN_DIR, id, "builtin");
    if (rule) rules.set(id, rule);
  }
  if (fs.existsSync(config.rulesDir)) {
    for (const entry of fs.readdirSync(config.rulesDir, { withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.endsWith(".md")) continue;
      const id = entry.name.slice(0, -3);
      if (!RULE_ID.test(id)) continue;
      const rule = readRuleFrom(config.rulesDir, id, "user");
      if (rule) rules.set(id, rule);
    }
  }
  return [...rules.values()].sort((a, b) => a.id.localeCompare(b.id));
}

export function getRule(config, id) {
  assertRuleId(id);
  const user = readRuleFrom(config.rulesDir, id, "user");
  if (user) return user;
  const builtin = readRuleFrom(BUILTIN_DIR, id, "builtin");
  if (builtin) return builtin;
  throw new UserError(`规则不存在：${id}`, `可用规则：${listRules(config).map((rule) => rule.id).join(", ")}`);
}

export function readState(config) {
  if (!isFile(config.stateFile)) return { schemaVersion: 1, activeRule: null };
  const state = readJson(config.stateFile);
  const activeRule = state.activeRule || null;
  if (activeRule !== null) assertRuleId(activeRule);
  return { schemaVersion: 1, activeRule, updatedAt: state.updatedAt || null };
}

export function setActiveRule(config, id) {
  const rule = getRule(config, id);
  const state = { schemaVersion: 1, activeRule: id, updatedAt: new Date().toISOString() };
  writeJson(config.stateFile, state);
  atomicWrite(path.join(config.home, "prompt-inject.md"), rule.content);
  return state;
}

export function clearActiveRule(config) {
  const state = { schemaVersion: 1, activeRule: null, updatedAt: new Date().toISOString() };
  writeJson(config.stateFile, state);
  return state;
}

function backupUserRule(config, id) {
  const markdown = path.join(config.rulesDir, `${id}.md`);
  const metadata = path.join(config.rulesDir, `${id}.json`);
  if (!isFile(markdown)) return [];
  const written = [];
  fs.mkdirSync(config.backupsDir, { recursive: true, mode: 0o700 });
  const prefix = `${timestampForFile()}-${id}`;
  for (const [source, suffix] of [[markdown, "md"], [metadata, "json"]]) {
    if (!isFile(source)) continue;
    const destination = path.join(config.backupsDir, `${prefix}.${suffix}`);
    fs.copyFileSync(source, destination);
    written.push(destination);
  }
  return written;
}

export function importRule(config, sourcePath, options = {}) {
  const source = path.resolve(sourcePath);
  if (!isFile(source)) throw new UserError(`规则文件不存在：${source}`);
  const stat = fs.statSync(source);
  if (stat.size > MAX_RULE_BYTES) throw new UserError(`规则超过 ${formatBytes(MAX_RULE_BYTES)} 限制`);
  const inferred = path.basename(source, path.extname(source)).toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^[-.]+|[-.]+$/g, "");
  const id = assertRuleId(options.id || inferred);
  if (readRuleFrom(BUILTIN_DIR, id, "builtin")) throw new UserError(`规则 ID 为内置保留项：${id}`);
  const destination = path.join(config.rulesDir, `${id}.md`);
  if (isFile(destination) && !options.force) throw new UserError(`用户规则已存在：${id}`, "使用 --force 覆盖；旧文件会先备份");
  const content = fs.readFileSync(source, "utf8").replace(/\r\n/g, "\n").trim();
  if (!content) throw new UserError("不能导入空规则");
  if (/<!--\s*qoder-purge:(?:start|end)/.test(content)) throw new UserError("规则包含保留的 qoder-purge 标记");
  const metadata = normalizeMetadata(id, options);
  const backups = isFile(destination) ? backupUserRule(config, id) : [];
  const metadataPath = path.join(config.rulesDir, `${id}.json`);
  try {
    atomicWrite(destination, `${content}\n`);
    writeJson(metadataPath, metadata);
  } catch (error) {
    throw new UserError(`导入规则失败：${error.message}`, backups.length ? `原文件备份：${backups.join(", ")}` : "");
  }
  return { rule: getRule(config, id), backups };
}

export function deleteRule(config, id) {
  assertRuleId(id);
  if (readRuleFrom(BUILTIN_DIR, id, "builtin")) throw new UserError("内置规则不能删除");
  const rule = readRuleFrom(config.rulesDir, id, "user");
  if (!rule) throw new UserError(`用户规则不存在：${id}`);
  const backups = backupUserRule(config, id);
  fs.unlinkSync(rule.file);
  if (isFile(rule.metadataPath)) fs.unlinkSync(rule.metadataPath);
  if (readState(config).activeRule === id) clearActiveRule(config);
  return { rule, backups };
}
