import os from "node:os";
import path from "node:path";
import { UserError } from "./util.js";

const SITES = {
  qoder: {
    fullPathVariable: "QODER_CONFIG_DIR",
    homeVariable: "QODER_CLI_HOME",
    nameVariable: "QODER_CONFIG_DIR_NAME",
    defaultName: ".qoder",
  },
  "qoder-cn": {
    fullPathVariable: "QODERCN_CONFIG_DIR",
    homeVariable: "QODERCN_CLI_HOME",
    nameVariable: "QODERCN_CONFIG_DIR_NAME",
    defaultName: ".qoder-cn",
  },
};

const PROTECTED_NAMES = new Set([
  ".git",
  ".svn",
  ".hg",
  ".vscode",
  ".idea",
  ".husky",
  ".github",
  "node_modules",
  "bower_components",
]);

export function normalizeSite(site = "qoder") {
  const value = String(site || "qoder").toLowerCase();
  if (value === "qoder") return "qoder";
  if (["qoder-cn", "qodercn", "cn"].includes(value)) return "qoder-cn";
  throw new UserError(`未知站点：${site}`, "可用值：qoder、qoder-cn");
}

export function validateConfigDirName(input) {
  const name = String(input || "").normalize("NFC");
  const validCharacters = /^[\p{L}\p{N}\p{M}._ -]+$/u;
  const windowsReserved = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/i;
  if (
    name.length < 1 ||
    name.length > 64 ||
    name === "." ||
    name === ".." ||
    name.startsWith(" ") ||
    name.endsWith(" ") ||
    name.endsWith(".") ||
    !validCharacters.test(name) ||
    windowsReserved.test(name) ||
    PROTECTED_NAMES.has(name.toLowerCase())
  ) {
    throw new UserError(`非法 Qoder 配置目录名：${name}`);
  }
  return name;
}

export function resolveConfig(options = {}) {
  const env = options.env || process.env;
  const site = normalizeSite(options.site || env.QODER_PURGE_SITE || "qoder");
  const siteConfig = SITES[site];
  const rawName = env[siteConfig.nameVariable];
  const name = validateConfigDirName(rawName === undefined || rawName === "" ? siteConfig.defaultName : rawName);
  const explicitRoot = options.configDir || env[siteConfig.fullPathVariable];
  const root = explicitRoot
    ? path.resolve(explicitRoot)
    : env[siteConfig.homeVariable]
      ? path.resolve(env[siteConfig.homeVariable], name)
      : path.join(os.homedir(), name);
  const home = env.QODER_PURGE_HOME
    ? path.resolve(env.QODER_PURGE_HOME)
    : path.join(root, "qoder-purge");
  return {
    site,
    name,
    root,
    home,
    rulesDir: path.join(home, "rules"),
    backupsDir: path.join(home, "backups"),
    stateFile: path.join(home, "state.json"),
  };
}
