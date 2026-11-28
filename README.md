# qoder-purge

支持 **Qoder CN App 原生插件**、Qoder CLI 提示词/权限配置与项目规则管理的工具。受 [dsh-purge](https://github.com/YuJunZhiXue/dsh-purge) 启发，针对 Qoder 独立实现。

> 当前为开发中的 `0.2.0` 交接版本，不是原项目的完整复刻。已实现内容、验证范围、未完成项和接手顺序见 [docs/HANDOFF.md](docs/HANDOFF.md)。

App 端使用本地插件和自定义智能体；CLI 端采用官方启动参数与受控 `AGENTS.md` 块。不修改 Qoder 的 JavaScript bundle，不需要随每次 Qoder 升级追逐二进制补丁。

## 功能

- **Qoder CN App 插件**：提供 `qoder-operator`、`qoder-purge` 两个 Skills，以及可配置独立权限的两个本地智能体。
- 多套 Markdown 规则：内置 `operator`、`purge`，支持导入用户规则。
- 提示词注入：使用 Qoder CLI 官方 `--append-system-prompt` 或 `--system-prompt`。
- 权限预设：通过官方 `--permission-mode` 设置；用户显式传入的 Qoder 参数优先。
- 模型绑定：规则可指定模型，启动时传给 `--model`。
- Qoder / QoderCN 配置目录解析，并支持自定义 Qoder 安装位置。
- 项目规则：向 `AGENTS.md` 写入唯一受控块，兼容 Qoder IDE 的原生 AGENTS.md 机制。
- 状态与预演：`status`、`--dry-run` 和脱敏启动参数输出。
- 可撤销：原子写入、覆盖/删除用户规则前备份、项目原始内容备份、重复应用幂等。
- 零第三方运行时依赖，不自动更新，不添加遥测。

## Qoder CN App：安装与使用

已在本机 **Qoder CN App 0.5.20** 上验证插件注册、启用和热加载。插件源码位于 `app/qoder-purge/`，不包含 MCP、外部服务或凭据。

### 安装并启用

```sh
npm run check
npm run pack:app
npm run install:app
```

安装脚本默认写入 `~/.qoder-cn`：复制到官方版本化本地插件缓存，合并 `plugins/installed_plugins_v2.json`，并将 `qoder-purge@local` 加入 `settings.json` 的 `enabledPlugins`。原有其他插件和设置均保留，修改前备份到 `~/.qoder-cn/qoder-purge/backups/`。

Global Qoder 使用 `node scripts/install-app.mjs --site qoder`；自定义配置根目录使用 `--config-dir <目录>`。

也可以不执行安装脚本，改在 App 的 **扩展 → 插件 → 添加插件 → 导入插件** 中选择 `dist/qoder-purge-0.2.0.zip`。两种方式选一种即可，不要重复安装。

### 在 App 中使用

- 在对话输入框键入 `/`，选择 **qoder-operator** 或 **qoder-purge**，再描述任务。
- 新建任务时，在页面顶部执行者菜单的“自定义智能体”中选择 **Qoder Operator** 或 **Qoder Purge**。
- `Qoder Operator` 使用 `auto` 权限；`Qoder Purge` 使用 `bypass_permissions`，只应在自己的工作区中显式选用。
- 安装后如果未立即出现，在扩展页重新加载或重启 Qoder CN，再新建任务。已有对话不一定会加载新插件。
- 在 **扩展 → 已安装 → Qoder Purge** 中可查看、停用或删除插件。

## CLI 环境要求

- Node.js 20 或更高版本。
- 使用 `run` 时需要 Qoder CLI；App 插件和项目 `AGENTS.md` 管理不需要 CLI。
- 已验证的 Qoder CLI npm 包：`@qoder-ai/qodercli` **1.1.99**。其他版本由实际 `--help` 是否支持相应参数决定。

Qoder CLI 安装方式见[官方文档](https://docs.qoder.com/cli/installation)：

```sh
npm install -g @qoder-ai/qodercli
```

## 安装本工具

在本仓库目录执行：

```sh
npm install -g .
qoder-purge --version
```

不安装也可直接运行：

```sh
node bin/qoder-purge.js --help
```

## 快速开始

### 1. 查看状态

```sh
qoder-purge status
```

自动探测失败时，显式指定 Qoder CLI 可执行文件、`qodercli.js` 或 npm 包目录。全局选项放在命令前：

```sh
qoder-purge --qoder /path/to/qodercli status
qoder-purge --qoder /path/to/@qoder-ai/qodercli status
```

也可设置 `QODER_PURGE_QODER` 或 `QODER_CLI_BASE`。后者必须指向包含 `package.json` 和 `bundle/qodercli.js` 的 `@qoder-ai/qodercli` 包目录。

### 2. 激活规则并启动

```sh
# 追加执行提示，不改变 Qoder 权限模式
qoder-purge apply operator
qoder-purge run

# 仅本次使用 purge：追加自主执行提示，并启用 bypass_permissions
qoder-purge run --rule purge

# 非交互任务示例
qoder-purge run --rule purge -- -p "检查当前项目并修复发现的问题"
```

`--` 后的内容原样传给 Qoder CLI。建议始终用 `--` 分隔本工具和 Qoder 的参数。

恢复原生启动：

```sh
qoder-purge revert
qoder-purge run
```

`revert` 只停用 `run` 的当前规则，不会自动移除项目 `AGENTS.md`；项目回滚使用 `project revert`。

### 3. 预演启动参数

```sh
qoder-purge run --rule purge --dry-run
qoder-purge run --rule operator --permission-mode accept_edits --dry-run
```

输出会隐藏提示词正文，仅显示字符数。`--dry-run` 不启动 Qoder，也不要求本机已经安装 Qoder。

## 内置规则

| ID | 提示词方式 | 权限模式 | 用途 |
| --- | --- | --- | --- |
| `operator` | 追加 | 不修改 | 减少普通任务中的重复确认，强调实际交付与验证 |
| `purge` | 追加 | `bypass_permissions` | 用户显式选择的本地自主执行配置 |

`purge` 不会提升操作系统权限，但会关闭 Qoder 的工具权限确认。Qoder 可能因此直接写文件或执行命令。只在你自己的工作区使用，仍需避免无关凭据、破坏性操作和未授权外部目标。

## 用户规则

导入 Markdown 文件：

```sh
qoder-purge rules import ./my-rule.md \
  --id reviewer \
  --name "代码审查" \
  --description "严格但聚焦实际缺陷的审查配置" \
  --inject append \
  --permission-mode default \
  --model my-model

qoder-purge rules list
qoder-purge rules show reviewer
qoder-purge rules use reviewer
qoder-purge run
```

选项说明：

- `--inject append`：追加到 Qoder 默认系统提示词，推荐。
- `--inject replace`：替换默认系统提示词，实验性；缺少宿主工具说明时可能降低 Agent 能力。
- `--permission-mode`：`default`、`accept_edits`、`bypass_permissions`、`dont_ask`、`auto`；不指定则保持 Qoder 默认。
- `--model`：启动时添加 `--model`；如果 Qoder 参数中已有 `-m` 或 `--model`，以用户参数为准。
- `--force`：覆盖同名用户规则，旧正文和元数据先写入备份目录。
- 规则 ID 限 1～64 位字母、数字、点、下划线和连字符；正文最大 256 KiB。超长正文还可能受到操作系统命令行长度限制。

提示词通过 Qoder 官方命令行参数传递，可能对本机能够查看进程参数的其他进程可见。不要在规则正文中写入密码、访问令牌或其他凭据。

删除用户规则会先把正文和元数据复制到备份目录。内置规则不能覆盖或删除。

```sh
qoder-purge rules delete reviewer
qoder-purge rules path
```

### 单次覆盖

```sh
# 本次换规则，不修改持久激活状态
qoder-purge run --rule purge

# 使用当前规则正文替换默认系统提示词
qoder-purge run --replace-system-prompt

# 保留权限预设，但本次不注入提示词
qoder-purge run --no-inject

# 显式指定权限模式
qoder-purge run --permission-mode accept_edits
```

如果 `--` 后已经包含 `--system-prompt` 或 `--append-system-prompt`，工具会停止而不是产生两个冲突值；需要直接使用 Qoder 参数时添加 `--no-inject`。规则提供的权限默认值会被用户显式的 Qoder 权限参数覆盖。

## Qoder IDE / 项目 AGENTS.md

Qoder 官方文档说明 IDE 会自动识别项目根目录的 [`AGENTS.md`](https://docs.qoder.com/user-guide/rules)。将当前激活规则写入项目：

```sh
qoder-purge project apply
# 或明确指定规则与项目目录
qoder-purge project apply purge --cwd /path/to/project
```

工具只维护下面的标记块，不改块外内容：

```markdown
<!-- qoder-purge:start rule=operator -->
...规则正文...
<!-- qoder-purge:end -->
```

重复 `apply` 会更新同一个块。首次写入前，原始文件内容和文件是否原本存在会备份到本工具的项目备份目录。回滚只移除受控块，不用旧备份覆盖你后来对文件其他部分所做的编辑：

```sh
qoder-purge project status
qoder-purge project revert
```

标记残缺或重复时工具会停止，不会猜测性重写。项目规则只影响提示词，不能设置 IDE 权限；CLI 的权限预设也只对 `qoder-purge run` 启动的会话生效。

## 配置路径

默认状态位于：

- Qoder：`~/.qoder/qoder-purge/`
- QoderCN：`~/.qoder-cn/qoder-purge/`

```sh
qoder-purge --site qoder-cn status
qoder-purge --config-dir /path/to/qoder-config status
```

与 Qoder CLI 一致，支持 `QODER_CONFIG_DIR` / `QODERCN_CONFIG_DIR`、`QODER_CLI_HOME` / `QODERCN_CLI_HOME` 和配置目录名环境变量。`QODER_PURGE_HOME` 可单独覆盖本工具的状态目录，适合便携使用或隔离验证。

本工具只读取 Qoder 包的 `package.json`、启动文件位置和自身状态；不会读取 `~/.qoder/.auth`、访问令牌、聊天项目、会话正文或 Qoder `settings.json`。

## 命令概览

```text
qoder-purge status
qoder-purge rules list | show <id> | use <id> | import <file> | delete <id> | path
qoder-purge apply [id]
qoder-purge revert
qoder-purge run [选项] [-- Qoder参数]
qoder-purge project apply [id] [--cwd 目录]
qoder-purge project revert [--cwd 目录]
qoder-purge project status [--cwd 目录]
```

## 当前边界

- 这是面向 Qoder 的独立实现，不是 DSH 插件，也没有 DSH 的 Cordis 侧栏。
- 当前不补丁修改 Qoder bundle，不宣称移除模型提供方的安全策略或服务端限制。
- `run` 已按 Qoder CLI 1.1.99 的官方参数设计；未来版本若更改参数，需要同步适配。
- Windows 下为避免命令行转义注入，不直接执行 `.cmd` / `.bat` 启动器；请使用 `QODER_CLI_BASE` 指向 npm 包目录，或使用原生可执行文件。
- 未安装 Qoder 时，`status` 会明确显示未找到；`--dry-run` 和项目管理仍可使用。

## 本地检查

```sh
npm run check
npm run pack:app
node bin/qoder-purge.js --help
node bin/qoder-purge.js run --rule purge --dry-run
```

## 卸载

App 插件在 **扩展 → 已安装 → Qoder Purge** 中删除。CLI 先执行 `qoder-purge revert`，并对每个使用过本工具的项目执行 `qoder-purge project revert`，再执行 `npm uninstall -g qoder-purge`。确认不再需要用户规则和备份后，可手动删除上述 `qoder-purge` 状态目录。

## 署名

参考镜像为 [ThySummer14/ssh-purge](https://github.com/ThySummer14/ssh-purge)，原项目为 [YuJunZhiXue/dsh-purge](https://github.com/YuJunZhiXue/dsh-purge)。详细来源与非商业使用说明见 [NOTICE.md](NOTICE.md)。本项目与 Qoder 官方无隶属或背书关系。
