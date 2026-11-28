import fs from "node:fs";
import path from "node:path";
import { readJson, writeJson } from "../util.js";
import { applyHostPatches, gatherHostState } from "./qoder.js";

function preferencesPath(config) {
  return path.join(config.home, "host-preferences.json");
}

export function readHostPreferences(config) {
  const defaults = { autoApplyOnStart: false, autoUpdateOnStart: false };
  if (!fs.existsSync(preferencesPath(config))) return defaults;
  const saved = readJson(preferencesPath(config));
  return {
    autoApplyOnStart: saved.autoApplyOnStart === true,
    autoUpdateOnStart: saved.autoUpdateOnStart === true,
  };
}

export function writeHostPreferences(config, patch) {
  const next = { ...readHostPreferences(config), ...patch };
  writeJson(preferencesPath(config), next);
  return next;
}

export function reconcileHostAtStart(config) {
  const preferences = readHostPreferences(config);
  if (!preferences.autoApplyOnStart) return { status: "disabled" };
  const state = gatherHostState(config);
  if (!state.backup) return { status: "no_backup" };
  if (state.currentSha === state.backup.patchedSha) return { status: "already" };
  if (state.currentSha !== state.originalSha) return { status: "unsupported_hash", runtime: state.runtime };
  const applied = applyHostPatches(config);
  return { status: "reapplied", changed: applied.changed, report: applied.report };
}
