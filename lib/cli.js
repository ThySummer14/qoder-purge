import path from "node:path";
import { fileURLToPath } from "node:url";
import { readJson, requiredValue, UserError } from "./util.js";
import { resolveConfig } from "./config.js";
import {
  clearActiveRule,
  deleteRule,
  getRule,
  importRule,
  listRules,
  readState,
  setActiveRule,
} from "./rules.js";
import {
  buildQoderArgs,
  queryQoderVersion,
  redactedLaunch,
  resolveQoder,
  runQoder,
} from "./qoder.js";
import { applyProjectRule, projectStatus, revertProjectRule } from "./project.js";
import { hostCommand } from "./host/cli.js";

const PACKAGE_JSON = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "package.json");

function help() {
  return `qoder-purge ${readJson(PACKAGE_JSON).version}

用法:
  qoder-purge [全局选项] <命令>

全局选项:
  --qoder <路径>       指定 qodercli、qodercli.js 或 npm 包目录
  --config-dir <目录>  覆盖 Qoder 用户配置根目录
  --site <站点>        qoder（默认）或 qoder-cn
  --json              status / rules list 使用 JSON 输出

命令:
  status                     显示 Qoder、当前规则和项目状态
  rules list                 列出内置与用户规则
  rules show <id>            显示规则正文
  rules use <id>             激活 run 使用的规则
  rules import <文件>        导入 Markdown 规则
  rules delete <id>          备份并删除用户规则
  rules path                 显示用户规则目录
  apply [id]                 rules use 的别名，默认 operator
  revert                     停用 run 的规则注入与权限预设
  run [选项] [-- Qoder参数]  启动 Qoder CLI
  project apply [id]         将规则写入当前项目 AGENTS.md 的受控块
  project revert             仅移除本工具写入的 AGENTS.md 内容
  project status             显示项目规则状态
  host status                显示 Qoder 宿主与补丁状态（purge 为别名）
  host patches               列出全部宿主补丁
  host apply                 应用宿主补丁，应用前备份并校验语法
  host revert                还原官方 Worker Runtime
  host edit                  创建并显示 prompt-inject.md 路径
  help                       显示帮助

run 选项:
  -r, --rule <id>            本次使用指定规则，不改持久状态
  --permission-mode <模式>   default / accept_edits / bypass_permissions / dont_ask / auto
  --append-system-prompt     追加规则正文
  --replace-system-prompt    用规则正文替换默认系统提示词（实验性）
  --no-inject                本次不注入规则正文
  --dry-run                  显示脱敏后的启动参数，不启动 Qoder

rules import 选项:
  --id <id>                  规则 ID，默认从文件名推导
  --name <名称>              显示名称
  --description <说明>       规则说明
  --inject <模式>            append 或 replace
  --permission-mode <模式>   权限预设；不传则保持 Qoder 默认
  --model <模型>             启动时传给 --model
  --force                    覆盖同名用户规则，覆盖前备份

示例:
  qoder-purge apply operator
  qoder-purge run -- --version
  qoder-purge run --rule purge -- -p "修复当前项目的问题"
  qoder-purge run --rule purge --dry-run
  qoder-purge project apply operator
  qoder-purge project revert

直接传给 Qoder 的参数建议放在 -- 之后。`;
}

function publicRule(rule) {
  return {
    id: rule.id,
    name: rule.name,
    description: rule.description,
    source: rule.source,
    inject: rule.inject,
    permissionMode: rule.permissionMode,
    model: rule.model,
    size: rule.size,
    file: rule.file,
  };
}

function parseOnlyJson(args) {
  for (const arg of args) {
    if (arg !== "--json") throw new UserError(`未知选项：${arg}`);
  }
  return args.includes("--json");
}

function statusCommand(config, globals, args, cwd) {
  const json = globals.json || parseOnlyJson(args);
  const launch = resolveQoder({ env: globals.env, qoder: globals.qoder });
  const state = readState(config);
  const rules = listRules(config);
  const project = projectStatus(config, cwd);
  const active = state.activeRule ? rules.find((rule) => rule.id === state.activeRule) || null : null;
  const result = {
    qoder: launch ? {
      command: launch.command,
      bundle: launch.bundle,
      root: launch.root,
      version: queryQoderVersion(launch),
    } : null,
    config: { site: config.site, root: config.root, home: config.home },
    activeRule: state.activeRule,
    activeRuleFound: Boolean(active),
    project,
  };
  if (json) {
    console.log(JSON.stringify(result, null, 2));
    return 0;
  }
  console.log("qoder-purge 状态");
  console.log(`  Qoder CLI:    ${launch ? `${result.qoder.version || "版本未知"} — ${launch.command}` : "未找到"}`);
  if (launch?.bundle) console.log(`  Bundle:       ${launch.bundle}`);
  console.log(`  站点:         ${config.site}`);
  console.log(`  配置根目录:   ${config.root}`);
  console.log(`  工具目录:     ${config.home}`);
  console.log(`  当前规则:     ${state.activeRule || "未启用（原生启动）"}`);
  if (state.activeRule && !active) console.log("  警告:         当前规则文件不存在，run 会停止");
  console.log(`  项目 AGENTS:  ${project.managed ? `已注入 ${project.ruleId}` : "未注入"} — ${project.target}`);
  console.log(`  项目备份:     ${project.backupAvailable ? "有" : "无"}`);
  return 0;
}

function rulesCommand(config, globals, args) {
  const [sub = "list", ...rest] = args;
  if (sub === "list") {
    const json = globals.json || parseOnlyJson(rest);
    const active = readState(config).activeRule;
    const rules = listRules(config);
    if (json) {
      console.log(JSON.stringify(rules.map((rule) => ({ ...publicRule(rule), active: rule.id === active })), null, 2));
    } else {
      for (const rule of rules) {
        const selected = rule.id === active ? "*" : " ";
        const permission = rule.permissionMode || "unchanged";
        console.log(`${selected} ${rule.id.padEnd(20)} ${rule.source.padEnd(7)} ${rule.inject.padEnd(7)} ${permission.padEnd(20)} ${rule.description}`);
      }
      console.log("\n* 为当前 run 规则；用户规则目录：" + config.rulesDir);
    }
    return 0;
  }
  if (sub === "show") {
    if (rest.length !== 1) throw new UserError("用法：rules show <id>");
    process.stdout.write(getRule(config, rest[0]).content);
    return 0;
  }
  if (sub === "use") {
    if (rest.length !== 1) throw new UserError("用法：rules use <id>");
    setActiveRule(config, rest[0]);
    console.log(`已激活规则：${rest[0]}。使用 qoder-purge run 启动。`);
    return 0;
  }
  if (sub === "path") {
    if (rest.length) throw new UserError("rules path 不接受额外参数");
    console.log(config.rulesDir);
    return 0;
  }
  if (sub === "import") {
    const source = rest.shift();
    if (!source || source.startsWith("-")) throw new UserError("用法：rules import <Markdown文件> [选项]");
    const options = {};
    for (let i = 0; i < rest.length; i += 1) {
      const arg = rest[i];
      if (arg === "--force") options.force = true;
      else if (arg === "--id") options.id = requiredValue(rest, i++, arg);
      else if (arg === "--name") options.name = requiredValue(rest, i++, arg);
      else if (arg === "--description") options.description = requiredValue(rest, i++, arg);
      else if (arg === "--inject") options.inject = requiredValue(rest, i++, arg);
      else if (arg === "--permission-mode") options.permissionMode = requiredValue(rest, i++, arg);
      else if (arg === "--model") options.model = requiredValue(rest, i++, arg);
      else throw new UserError(`未知 import 选项：${arg}`);
    }
    const result = importRule(config, source, options);
    console.log(`已导入规则：${result.rule.id} (${result.rule.source})`);
    for (const backup of result.backups) console.log(`  备份：${backup}`);
    return 0;
  }
  if (sub === "delete") {
    if (rest.length !== 1) throw new UserError("用法：rules delete <id>");
    const result = deleteRule(config, rest[0]);
    console.log(`已删除用户规则：${result.rule.id}`);
    for (const backup of result.backups) console.log(`  备份：${backup}`);
    return 0;
  }
  throw new UserError(`未知 rules 子命令：${sub}`);
}

function parseRun(args) {
  const options = { qoderArgs: [] };
  let index = 0;
  for (; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === "--") {
      index += 1;
      break;
    }
    if (arg === "--rule" || arg === "-r") options.rule = requiredValue(args, index++, arg);
    else if (arg === "--permission-mode") options.permissionMode = requiredValue(args, index++, arg);
    else if (arg === "--append-system-prompt") options.inject = "append";
    else if (arg === "--replace-system-prompt") options.inject = "replace";
    else if (arg === "--no-inject") options.noInject = true;
    else if (arg === "--dry-run") options.dryRun = true;
    else break;
  }
  options.qoderArgs = args.slice(index);
  return options;
}

async function runCommand(config, globals, args, cwd) {
  const options = parseRun(args);
  const ruleId = options.rule || readState(config).activeRule;
  const rule = ruleId ? getRule(config, ruleId) : null;
  const qoderArgs = buildQoderArgs(rule, options.qoderArgs, options);
  let launch = resolveQoder({ env: globals.env, qoder: globals.qoder });
  if (options.dryRun) {
    launch ||= { command: "qodercli", prefixArgs: [] };
    console.log(JSON.stringify({ rule: ruleId, dryRun: true, ...redactedLaunch(launch, qoderArgs) }, null, 2));
    return 0;
  }
  return runQoder(launch, qoderArgs, { env: globals.env, cwd });
}

function projectCommand(config, args, cwd) {
  const [sub = "status", ...rest] = args;
  let id = null;
  for (let i = 0; i < rest.length; i += 1) {
    if (rest[i] === "--cwd") cwd = path.resolve(requiredValue(rest, i++, "--cwd"));
    else if (sub === "apply" && !id) id = rest[i];
    else throw new UserError(`未知 project 参数：${rest[i]}`);
  }
  if (sub === "status") {
    console.log(JSON.stringify(projectStatus(config, cwd), null, 2));
    return 0;
  }
  if (sub === "apply") {
    const ruleId = id || readState(config).activeRule || "operator";
    const result = applyProjectRule(config, getRule(config, ruleId), cwd);
    console.log(`已将 ${ruleId} 写入 ${result.target}`);
    console.log("回滚：qoder-purge project revert");
    return 0;
  }
  if (sub === "revert") {
    const result = revertProjectRule(config, cwd);
    console.log(`已移除受控规则块：${result.target}`);
    return 0;
  }
  throw new UserError(`未知 project 子命令：${sub}`);
}

export async function main(argv = process.argv.slice(2), options = {}) {
  const globals = { env: options.env || process.env, json: false };
  const cwd = options.cwd || process.cwd();
  const args = [...argv];
  let command = null;
  while (args.length) {
    const arg = args.shift();
    if (arg === "--qoder") globals.qoder = requiredValue(args, -1, arg), args.shift();
    else if (arg === "--config-dir") globals.configDir = requiredValue(args, -1, arg), args.shift();
    else if (arg === "--site") globals.site = requiredValue(args, -1, arg), args.shift();
    else if (arg === "--json") globals.json = true;
    else if (arg === "--version" || arg === "-v") {
      console.log(readJson(PACKAGE_JSON).version);
      return 0;
    } else if (arg === "--help" || arg === "-h" || arg === "help") {
      console.log(help());
      return 0;
    } else if (arg.startsWith("-")) throw new UserError(`未知全局选项：${arg}`);
    else {
      command = arg;
      break;
    }
  }
  if (!command) {
    console.log(help());
    return 0;
  }
  const config = resolveConfig({ env: globals.env, site: globals.site, configDir: globals.configDir });
  if (command === "status") return statusCommand(config, globals, args, cwd);
  if (command === "rules") return rulesCommand(config, globals, args);
  if (command === "apply") {
    const id = args[0] || "operator";
    if (args.length > 1) throw new UserError("用法：apply [id]");
    setActiveRule(config, id);
    console.log(`已激活规则：${id}。使用 qoder-purge run 启动。`);
    return 0;
  }
  if (command === "revert") {
    if (args.length) throw new UserError("revert 不接受额外参数");
    clearActiveRule(config);
    console.log("已停用 run 规则。Qoder 将以原生参数启动；项目规则请另行执行 project revert。");
    return 0;
  }
  if (command === "run" || command === "exec") return runCommand(config, globals, args, cwd);
  if (command === "project") return projectCommand(config, args, cwd);
  if (command === "host" || command === "purge") return hostCommand(config, args, globals);
  throw new UserError(`未知命令：${command}`);
}
