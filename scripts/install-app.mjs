import fs from "node:fs";
import path from "node:path";
import { APP_PLUGIN_ROOT, checkAppPlugin } from "./check-app.mjs";
import { resolveConfig } from "../lib/config.js";
import { atomicWrite, isFile, timestampForFile, writeJson } from "../lib/util.js";

function parseArgs(argv) {
  const options = { site: "qoder-cn" };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--site") options.site = argv[++i];
    else if (arg === "--config-dir") options.configDir = argv[++i];
    else throw new Error(`未知参数：${arg}`);
  }
  if (!["qoder", "qoder-cn"].includes(options.site)) throw new Error("--site 仅支持 qoder 或 qoder-cn");
  return options;
}

function readDocument(file, fallback) {
  if (!isFile(file)) return { existed: false, raw: null, value: fallback };
  const raw = fs.readFileSync(file, "utf8");
  return { existed: true, raw, value: JSON.parse(raw) };
}

function restoreDocument(file, document) {
  if (document.existed) atomicWrite(file, document.raw);
  else fs.rmSync(file, { force: true });
}

const options = parseArgs(process.argv.slice(2));
const { manifest } = checkAppPlugin();
const config = resolveConfig({ site: options.site, configDir: options.configDir });
const pluginId = `${manifest.name}@local`;
const installPath = path.join(config.root, "plugins", "cache", "local", manifest.name, manifest.version);
const registryPath = path.join(config.root, "plugins", "installed_plugins_v2.json");
const settingsPath = path.join(config.root, "settings.json");
const registry = readDocument(registryPath, { version: 2, plugins: {} });
const settings = readDocument(settingsPath, {});
if (registry.value.version !== 2 || typeof registry.value.plugins !== "object" || Array.isArray(registry.value.plugins)) {
  throw new Error("installed_plugins_v2.json 结构不受支持，未修改配置");
}
if (typeof settings.value !== "object" || Array.isArray(settings.value)) throw new Error("settings.json 不是对象，未修改配置");
if (settings.value.enabledPlugins !== undefined && (typeof settings.value.enabledPlugins !== "object" || Array.isArray(settings.value.enabledPlugins))) {
  throw new Error("settings.json 的 enabledPlugins 结构不受支持，未修改配置");
}

const stamp = timestampForFile();
const backupRoot = path.join(config.backupsDir, stamp);
fs.mkdirSync(backupRoot, { recursive: true, mode: 0o700 });
for (const [name, document] of [["installed_plugins_v2.json", registry], ["settings.json", settings]]) {
  if (document.existed) atomicWrite(path.join(backupRoot, name), document.raw);
}
const pluginBackup = path.join(backupRoot, "plugin");
if (fs.existsSync(installPath)) fs.cpSync(installPath, pluginBackup, { recursive: true });

const temporary = `${installPath}.${process.pid}.tmp`;
let installed = false;
try {
  fs.rmSync(temporary, { recursive: true, force: true });
  fs.mkdirSync(path.dirname(installPath), { recursive: true });
  fs.cpSync(APP_PLUGIN_ROOT, temporary, { recursive: true });
  fs.rmSync(installPath, { recursive: true, force: true });
  fs.renameSync(temporary, installPath);
  installed = true;

  const previous = registry.value.plugins[pluginId]?.[0];
  const entry = {
    scope: "user",
    installPath,
    version: manifest.version,
    installedAt: previous?.installedAt || new Date().toISOString(),
    lastUpdated: new Date().toISOString(),
    displayName: manifest.displayName,
  };
  const nextRegistry = {
    ...registry.value,
    version: 2,
    plugins: { ...registry.value.plugins, [pluginId]: [entry] },
  };
  const nextSettings = {
    ...settings.value,
    enabledPlugins: { ...(settings.value.enabledPlugins || {}), [pluginId]: true },
  };
  writeJson(registryPath, nextRegistry);
  writeJson(settingsPath, nextSettings);
} catch (error) {
  try {
    restoreDocument(registryPath, registry);
    restoreDocument(settingsPath, settings);
    if (fs.existsSync(pluginBackup)) {
      fs.rmSync(installPath, { recursive: true, force: true });
      fs.cpSync(pluginBackup, installPath, { recursive: true });
    } else if (installed) {
      fs.rmSync(installPath, { recursive: true, force: true });
    }
  } catch {
    // The original installation error and backup location are more useful.
  }
  throw new Error(`${error.message}；配置备份位于 ${backupRoot}`);
} finally {
  fs.rmSync(temporary, { recursive: true, force: true });
}

console.log(JSON.stringify({
  plugin: pluginId,
  version: manifest.version,
  enabled: true,
  installPath,
  registryPath,
  settingsPath,
  backupRoot,
  reloadRequired: true,
}, null, 2));
