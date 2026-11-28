import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { applyPatchSet, patchStatus } from "./patch-engine.js";
import { HOST_PATCHES } from "./patches.js";
import { atomicWrite, readJson, writeJson, UserError } from "../util.js";

const RUNTIME_RELATIVE = path.join("app.asar.unpacked", "node_modules", "@qoder-ai", "qoder-cn-agent-sdk", "dist", "_worker", "qoder-worker-runtime.obf.mjs");
const DEFAULT_RUNTIME = path.join("/Applications", "Qoder CN.app", "Contents", "Resources", RUNTIME_RELATIVE);
const SUPPORTED = new Map([["1.1.96-hotfix.8", "4f91ed3f7e9c91e269d1790c7c9c11e3d71a5fc9bc2fbdebb184e2ae2c9c8b88"]]);

function sha256(file) {
  return createHash("sha256").update(fs.readFileSync(file)).digest("hex");
}

function findResourcesRoot(runtime) {
  let current = path.dirname(runtime);
  for (let i = 0; i < 12; i += 1) {
    if (fs.existsSync(path.join(current, "build-manifest.json")) && fs.existsSync(path.join(current, "app.asar"))) return current;
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return null;
}

export function resolveRuntime(options = {}) {
  const runtime = path.resolve(options.runtime || process.env.QODER_PURGE_RUNTIME || DEFAULT_RUNTIME);
  if (!fs.existsSync(runtime)) throw new UserError(`找不到 Qoder Worker Runtime：${runtime}`, "使用 QODER_PURGE_RUNTIME 指定 qoder-worker-runtime.obf.mjs");
  const infoPath = path.join(path.dirname(runtime), "runtime-info.json");
  const info = readJson(infoPath);
  const resources = findResourcesRoot(runtime);
  const build = resources ? readJson(path.join(resources, "build-manifest.json")) : null;
  const currentSha = sha256(runtime);
  const originalSha = SUPPORTED.get(info.version) || "";
  return {
    runtime,
    infoPath,
    version: info.version,
    resources,
    appVersion: build?.productVersion || null,
    currentSha,
    originalSha,
    supported: originalSha === currentSha,
  };
}

function statePath(config) {
  return path.join(config.home, "host-state.json");
}

function readHostState(config) {
  return fs.existsSync(statePath(config)) ? readJson(statePath(config)) : null;
}

function selectedPatches(ids) {
  if (!ids?.length) return HOST_PATCHES;
  const wanted = new Set(ids);
  const selected = HOST_PATCHES.filter((patch) => wanted.has(patch.id));
  const missing = ids.filter((id) => !HOST_PATCHES.some((patch) => patch.id === id));
  if (missing.length) throw new UserError(`未知补丁：${missing.join(", ")}`);
  return selected;
}

export function gatherHostState(config, options = {}) {
  const target = resolveRuntime(options);
  const text = fs.readFileSync(target.runtime, "utf8");
  const saved = readHostState(config);
  const statuses = Object.fromEntries(HOST_PATCHES.map((patch) => [patch.id, patchStatus(text, patch)]));
  const counts = Object.values(statuses).reduce((acc, status) => {
    acc[status] = (acc[status] || 0) + 1;
    return acc;
  }, {});
  return {
    ...target,
    supported: target.supported || Boolean(saved && (saved.originalSha === target.currentSha || saved.patchedSha === target.currentSha)),
    backup: saved ? { originalSha: saved.originalSha, patchedSha: saved.patchedSha, path: saved.backupPath, appliedAt: saved.appliedAt } : null,
    stateFile: statePath(config),
    patches: statuses,
    counts,
    patchedMarkersPresent: text.includes("[qoder-purge]"),
  };
}

function writeVerified(runtime, text) {
  const temp = `${runtime}.${process.pid}.${Date.now()}.qoder-purge.tmp.mjs`;
  try {
    fs.writeFileSync(temp, text, "utf8");
    const checked = spawnSync(process.execPath, ["--check", temp], { encoding: "utf8" });
    if (checked.status !== 0) throw new Error(`node --check failed: ${checked.stderr || checked.stdout}`);
    fs.renameSync(temp, runtime);
  } catch (error) {
    try { fs.unlinkSync(temp); } catch { /* Keep the original error. */ }
    throw error;
  }
}

export function applyHostPatches(config, options = {}) {
  const target = resolveRuntime(options);
  const previous = readHostState(config);
  const knownCurrent = target.supported || target.currentSha === previous?.originalSha || target.currentSha === previous?.patchedSha;
  if (!knownCurrent) {
    throw new UserError(
      `不支持的 Qoder Runtime：${target.version} (${target.currentSha})`,
      "当前仅适配经过验证的文件哈希；不会尝试模糊修改。请先还原旧补丁或更新适配清单。",
    );
  }
  const source = fs.readFileSync(target.runtime, "utf8");
  const result = applyPatchSet(source, selectedPatches(options.patchIds));
  if (!result.ok) throw new UserError(`补丁匹配失败：${result.report.filter((row) => row.status === "pattern_not_found").map((row) => `${row.id}: ${row.error}`).join("; ")}`, "整批修改已取消，未写入 Runtime");
  const changed = result.text !== source;
  const backupPath = previous?.backupPath || path.join(config.home, "host-backups", target.originalSha, "qoder-worker-runtime.obf.mjs");
  if (changed && !previous) {
    fs.mkdirSync(path.dirname(backupPath), { recursive: true, mode: 0o700 });
    fs.copyFileSync(target.runtime, backupPath);
  }
  try {
    if (changed) writeVerified(target.runtime, result.text);
    const patchedSha = sha256(target.runtime);
    if (changed || !previous) {
      writeJson(statePath(config), {
        schemaVersion: 1,
        runtime: target.runtime,
        runtimeVersion: target.version,
        originalSha: target.originalSha,
        patchedSha,
        backupPath,
        appliedAt: previous?.appliedAt || new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });
    }
  } catch (error) {
    if (changed && previous) {
      throw new UserError(`写入失败：${error.message}`, `原补丁备份仍在 ${previous.backupPath}`);
    }
    if (changed) {
      try { fs.copyFileSync(backupPath, target.runtime); } catch { /* Report the original error and backup path. */ }
    }
    throw new UserError(`应用补丁失败：${error.message}`, `原始文件备份：${backupPath}`);
  }
  return { ...gatherHostState(config, options), report: result.report, changed };
}

export function revertHostPatches(config, options = {}) {
  const target = resolveRuntime(options);
  const saved = readHostState(config);
  if (!saved) return { reverted: false, reason: "no_backup", ...gatherHostState(config, options) };
  const current = fs.readFileSync(target.runtime, "utf8");
  if (!current.includes("[qoder-purge]") && target.currentSha !== saved.patchedSha) {
    return { reverted: false, reason: "runtime_changed", backupPath: saved.backupPath, ...gatherHostState(config, options) };
  }
  const original = fs.readFileSync(saved.backupPath, "utf8");
  if (createHash("sha256").update(original).digest("hex") !== saved.originalSha) {
    throw new UserError("备份哈希不匹配，已停止还原", saved.backupPath);
  }
  writeVerified(target.runtime, original);
  fs.rmSync(saved.backupPath, { force: true });
  fs.rmSync(statePath(config), { force: true });
  return { reverted: true, ...gatherHostState(config, options) };
}

export function defaultRuntimeForTests() {
  return process.env.QODER_PURGE_TEST_RUNTIME || DEFAULT_RUNTIME;
}

export function hostHomeForTests() {
  return path.join(os.homedir(), ".qoder-cn", "qoder-purge");
}
