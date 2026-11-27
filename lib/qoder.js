import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { PERMISSION_MODES } from "./rules.js";
import { UserError, isDirectory, isFile, readJson } from "./util.js";

function packageLaunch(root) {
  const packageRoot = path.resolve(root);
  const bundle = path.join(packageRoot, "bundle", "qodercli.js");
  const manifest = path.join(packageRoot, "package.json");
  if (!isFile(bundle) || !isFile(manifest)) return null;
  const metadata = readJson(manifest);
  if (metadata.name !== "@qoder-ai/qodercli") return null;
  return {
    kind: "node",
    command: process.execPath,
    prefixArgs: [bundle],
    root: packageRoot,
    bundle,
    version: metadata.version || null,
  };
}

function directLaunch(filePath) {
  const resolved = path.resolve(filePath);
  if (isDirectory(resolved)) return packageLaunch(resolved);
  if (!isFile(resolved)) return null;
  if (/\.(?:[cm]?js)$/i.test(resolved)) {
    return { kind: "node", command: process.execPath, prefixArgs: [resolved], root: path.dirname(resolved), bundle: resolved, version: null };
  }
  return { kind: "executable", command: resolved, prefixArgs: [], root: path.dirname(resolved), bundle: null, version: null };
}

function executableOnPath(env) {
  const pathValue = env.PATH || env.Path || "";
  const names = process.platform === "win32"
    ? (env.PATHEXT || ".EXE;.CMD;.BAT;.COM").split(";").flatMap((extension) => ["qodercli", "qoder"].map((name) => `${name}${extension.toLowerCase()}`))
    : ["qodercli", "qoder"];
  for (const dir of pathValue.split(path.delimiter).filter(Boolean)) {
    for (const name of names) {
      const candidate = path.join(dir, name);
      if (!isFile(candidate)) continue;
      if (process.platform !== "win32") {
        try {
          fs.accessSync(candidate, fs.constants.X_OK);
        } catch {
          continue;
        }
      }
      return candidate;
    }
  }
  return null;
}

function globalNpmRoot() {
  try {
    const command = process.platform === "win32" ? (process.env.ComSpec || "cmd.exe") : "npm";
    const args = process.platform === "win32" ? ["/d", "/s", "/c", "npm root -g"] : ["root", "-g"];
    return execFileSync(command, args, { encoding: "utf8", timeout: 6000, windowsHide: true, stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return "";
  }
}

export function resolveQoder(options = {}) {
  const env = options.env || process.env;
  const explicit = options.qoder || env.QODER_PURGE_QODER;
  if (explicit) {
    const launch = directLaunch(explicit);
    if (!launch) throw new UserError(`找不到 Qoder 启动目标：${explicit}`);
    return launch;
  }
  const explicitBase = options.base || env.QODER_CLI_BASE;
  if (explicitBase) {
    const launch = packageLaunch(explicitBase);
    if (!launch) throw new UserError(`QODER_CLI_BASE 不是有效的 @qoder-ai/qodercli 包目录：${explicitBase}`);
    return launch;
  }
  const onPath = executableOnPath(env);
  if (onPath && !/\.(?:cmd|bat)$/i.test(onPath)) return directLaunch(onPath);
  const npmRoot = globalNpmRoot();
  if (npmRoot) {
    const launch = packageLaunch(path.join(npmRoot, "@qoder-ai", "qodercli"));
    if (launch) return launch;
  }
  if (onPath) return directLaunch(onPath);
  for (const candidate of [
    path.join(os.homedir(), ".local", "lib", "node_modules", "@qoder-ai", "qodercli"),
    path.join(os.homedir(), ".qoder", "bin", "qodercli", "qodercli"),
    path.join(os.homedir(), ".qoder", "bin", "qodercli", "qodercli.exe"),
  ]) {
    const launch = directLaunch(candidate);
    if (launch) return launch;
  }
  return null;
}

export function queryQoderVersion(launch) {
  if (!launch) return null;
  if (launch.version) return launch.version;
  try {
    const result = spawnSync(launch.command, [...launch.prefixArgs, "--version"], {
      encoding: "utf8",
      timeout: 8000,
      windowsHide: true,
      stdio: ["ignore", "pipe", "ignore"],
    });
    return result.status === 0 ? result.stdout.trim() || null : null;
  } catch {
    return null;
  }
}

export function hasOption(args, names) {
  for (const arg of args) {
    if (arg === "--") break;
    if (names.some((name) => arg === name || (name.startsWith("--") && arg.startsWith(`${name}=`)))) return true;
  }
  return false;
}

export function buildQoderArgs(rule, qoderArgs = [], options = {}) {
  const args = [];
  const userArgs = [...qoderArgs];
  const promptOptions = ["--system-prompt", "--append-system-prompt"];
  const permissionOptions = ["--permission-mode", "--dangerously-skip-permissions"];
  const inject = options.noInject ? "off" : options.inject || rule?.inject || "off";
  if (!["off", "append", "replace"].includes(inject)) throw new UserError(`未知提示词模式：${inject}`);
  if (rule && inject !== "off") {
    if (hasOption(userArgs, promptOptions)) {
      throw new UserError("Qoder 参数已经包含系统提示词选项", "使用 --no-inject 禁用当前规则注入，或移除重复选项");
    }
    args.push(inject === "replace" ? "--system-prompt" : "--append-system-prompt", rule.content);
  }
  if (options.permissionMode) {
    if (!PERMISSION_MODES.includes(options.permissionMode)) throw new UserError(`未知权限模式：${options.permissionMode}`);
    if (hasOption(userArgs, permissionOptions)) throw new UserError("权限模式在工具选项和 Qoder 参数中重复指定");
    args.push("--permission-mode", options.permissionMode);
  } else if (rule?.permissionMode && !hasOption(userArgs, permissionOptions)) {
    args.push("--permission-mode", rule.permissionMode);
  }
  if (rule?.model && !hasOption(userArgs, ["-m", "--model"])) args.push("--model", rule.model);
  args.push(...userArgs);
  return args;
}

export function redactedLaunch(launch, args) {
  const redacted = [];
  let redactNext = false;
  for (const arg of args) {
    if (redactNext) {
      redacted.push(`<system prompt: ${arg.length} chars>`);
      redactNext = false;
      continue;
    }
    redacted.push(arg);
    if (arg === "--system-prompt" || arg === "--append-system-prompt") redactNext = true;
  }
  return { command: launch.command, args: [...launch.prefixArgs, ...redacted] };
}

export function runQoder(launch, args, options = {}) {
  if (!launch) {
    throw new UserError(
      "未找到 Qoder CLI",
      "安装 @qoder-ai/qodercli，或用 --qoder <路径> / QODER_CLI_BASE 指定安装位置",
    );
  }
  if (process.platform === "win32" && /\.(?:cmd|bat)$/i.test(launch.command)) {
    throw new UserError("为避免 Windows 命令行转义注入，不直接执行 .cmd/.bat 启动器", "请用 QODER_CLI_BASE 指向 @qoder-ai/qodercli 包目录");
  }
  return new Promise((resolve, reject) => {
    const child = spawn(launch.command, [...launch.prefixArgs, ...args], {
      cwd: options.cwd || process.cwd(),
      env: options.env || process.env,
      stdio: "inherit",
      windowsHide: true,
    });
    child.once("error", (error) => reject(new UserError(`启动 Qoder 失败：${error.message}`)));
    child.once("close", (code, signal) => {
      if (signal) {
        console.error(`[qoder-purge] Qoder 被信号终止：${signal}`);
        resolve(1);
      } else {
        resolve(code ?? 1);
      }
    });
  });
}
