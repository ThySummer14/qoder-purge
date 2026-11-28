# Qoder Purge 开发交接

当前版本：`0.2.0`。这是一个**仍在开发中的宿主补丁项目**，不是对 `dsh-purge` 的完整复刻，也不应把 `bypass_permissions` 或官方插件入口描述成完整“破甲”。

## 本轮已经完成

### 宿主补丁

- `lib/host/patch-engine.js`：复用原项目的精确替换、正则克隆和幂等思想，增加唯一区域起点、标记状态和整批失败回退。
- `lib/host/qoder.js`：定位 Qoder Worker Runtime，校验版本/SHA-256，外部备份，`node --check` 后原子替换，重复应用和还原。
- `lib/host/patches.js`：当前 9 个补丁组：
  - `prompt.inject`：默认、覆盖和 SDK 提示词路径追加 `prompt-inject.md`。
  - `prompt.identity`：中和官方身份/底层模型前言。
  - `prompt.base-safety`：中和基础权限、Hooks、外部操作提示。
  - `prompt.authorized-use`：中和 `security.authorized_use` 提示。
  - `permission.mode-guard`：移除 YOLO 禁用和目录信任造成的模式回退。
  - `permission.auto-grant`：权限评估和自定义检查返回 allow。
  - `hooks.deny-allow`：Hooks 决策合并为 allow，并跳过阻断分支。
  - `security.auto-review`：Auto 分类器直接返回不阻断。
  - `tools.no-truncate`：工具输出阈值返回 `Number.MAX_SAFE_INTEGER`。
- 只验证 **Qoder CN App 0.5.20 / Runtime 1.1.96-hotfix.8**，原始 Runtime SHA-256：`4f91ed3f7e9c91e269d1790c7c9c11e3d71a5fc9bc2fbdebb184e2ae2c9c8b88`。
- 其他版本默认拒绝写入，不能通过改版本号绕过；需要重新分析文件并加入真实哈希。

### App 管理页

- `app/qoder-purge/server.mjs`：零依赖 stdio JSON-RPC/MCP 服务，同一实现提供状态、应用、还原、提示词、规则、Skills、演练台和生命周期工具。
- `app/qoder-purge/app.html`、`app.js`：全局、会话侧栏、设置三个 MCP Apps 入口；包含清洗页、规则页和授权演练台。
- `scripts/sync-app-core.mjs`：把根目录核心模块同步进插件，保证 CLI 与 App 共用实现。
- `scripts/check-app.mjs`：校验 manifest、Skills、Agents、frontmatter、权限模式和包内容。
- `scripts/pack-app.mjs`：生成根目录直接包含 `.qoder-plugin/plugin.json` 的 ZIP。
- `scripts/install-app.mjs`：合并本地插件注册表与 `enabledPlugins`，保留其他设置并备份。

### 规则、Skills 和演练台

- 激活规则会同步更新 `prompt-inject.md`，不只是更新一个状态字段。
- `lib/skills.js`、`lib/zip-extract.js`：复用原项目的 Skill frontmatter 解析、导入、备份、删除和 ZIP 安全处理。
- 当前插件含 9 个 Skills、8 个 Agents；包括 Operator/Purge 与授权版演练角色。
- `lib/redteam/store-core.js` 及依赖：复用统一 `dispatch`，支持靶标、资产、漏洞、得分、POC、攻击链和报告的数据路径。
- `lib/redteam-adapter.js`：授权检查、目标范围检查、名单、并发设置和网络探测二次确认。
- 原项目中明显恶意用途的默认提示词、载荷和操作指令没有作为本项目默认内容复用。现有角色限定本机、离线合成靶标或明确授权环境。

### 已执行验证

```sh
npm run check
npm --prefix app/qoder-purge run check
npm --prefix app/qoder-purge run smoke
```

`smoke` 使用真实 MCP 子进程和临时 Runtime 副本，覆盖：

- MCP initialize、tools/list、resources/read。
- 全部应用、重复应用幂等、全部还原、还原后逐字节一致。
- 启动时自动重应用、未知哈希拒绝覆盖。
- 提示词保存与规则激活同步。
- Skill 创建、校验、删除和备份。
- 演练台未授权拒绝、授权后创建靶标、SQLite 查询、并发设置和网络探测二次确认。

早期版本已在真实 Qoder CN App 中验证 MCP 连接、6 个工具和 1 个页面资源的发现，以及 `ui://qoder-purge/main.html` 的读取。新增工具与 0.2.0 页面仍需要一次真实 App 视觉/交互验收。

## 当前明确限制

1. **本轮没有把宿主补丁应用到真实 App。** 所有宿主修改都在临时副本上验证；真实 Runtime 保持原始哈希。
2. **没有做模型会话证明。** 未通过实际模型请求证明每轮最终提示词内容、权限审批和 Auto 审查的运行时效果。
3. **没有完成原项目全补丁对齐。** 当前 9 组是首批核心适配，不是原项目几十项补丁的等价清单。
4. **没有完成 App 视觉验收。** 尚未逐项点击 0.2.0 的应用、还原、提示词、规则、Skills、演练台和生命周期控件。
5. **只有 macOS / Qoder CN 的当前版本适配。** Global Qoder、Windows、Linux 和其他 Runtime 版本需要独立验证。
6. `autoUpdateOnStart` 目前只是预留配置字段，没有更新实现，不应在文档或界面中宣称已经支持自动更新。
7. Node 22 的 `node:sqlite` 会输出 ExperimentalWarning；需要评估 Qoder 内置 Node 的版本兼容和 FTS5 降级。

## 接手后的建议顺序

### P0：先验证现有补丁是否真的生效

1. 阅读 `lib/host/patches.js` 与原始 Runtime 中对应函数，确认区域替换语义，而不只检查标记。
2. 为 `nBA` 增加可控探针：分别验证 default、override、SDK 三种 prompt surface，确认 `prompt-inject.md` 确实进入最终 blocks。
3. 在临时 App 副本或测试安装上应用补丁，完全重启后检查日志、状态和实际工具调用。
4. 分别验证权限自动放行、Hooks 直通、Auto 分类器直通、工具输出阈值；不能只以 `node --check` 代替运行时验证。
5. 完成 revert 后重启 App，确认官方行为恢复。

### P0：完成 App 管理页验收

- 使用官方 Deep Link：`qoder-cn://plugins/qoder-purge/app/qoder_purge_open?path=/clean`。
- 检查全局、thread、settings 三个入口。
- 验证所有按钮的真实工具调用、失败提示、重复点击、页面重开、主题、窄屏和资源清理。
- `window.prompt` / `window.confirm` 需要确认 App 容器实际支持；不支持就换成页内表单和确认区。
- 当前 `snapshot()` 会读取红队和 Skills 状态；留意慢操作和错误传播，避免一个扩展故障拖垮整个页面。

### P1：继续原项目功能对齐

- 对原项目 `lib/core.js` 的补丁逐项做“实现 / 原生支持 / 不适用 / 未适配”矩阵，不要把数量或名字当作完成证明。
- 待分析区域：上下文优先级（`Sit`）、Plan 模式提示、子代理限制、Read 上限、重复工具提醒、工具结果裁剪、会话/诊断上传、模型对应规则选择。
- 待实现或明确移除的预留：自动更新、重试/继续、回退一轮、自动重启与更新后接管。
- 生命周期需要处理官方升级：新文件先识别、备份、验证，再应用；未知文件绝不覆盖。
- App 侧还原应清除不再需要的授权和状态，但保留用户正文与备份的策略要明确。

### P1：完善授权演练适配

- 当前复用的是统一数据层，不是原项目 Cordis 工具注册层。需要为 Qoder 模型调用补齐清晰、受限的工具 schema 和参数映射。
- 验证多会话/子代理的靶标绑定与并发上限；当前适配器没有复用 DSH 的真实子代理注册表。
- 平台适配只读检查需要单独验收，不能自动下载工具或读取现有凭据。
- 保持本地/离线/明确授权范围门，不恢复恶意用途提示词或载荷。

### P2：发布与维护

- 修改插件内容后执行 `npm run pack:app`，再执行 `npm run install:app` 安装新版本。
- 每次发布运行本文件列出的检查，并检查 `git status`、`npm pack --dry-run`、ZIP 内容。
- 不提交 `reference/`、`dist/`、本机 Qoder 设置、账号、会话、日志、授权文件、红队数据库或任何凭据。
- 保留 `NOTICE.md` 中的原项目与镜像署名，并遵守原项目非商业要求。

## 常用命令

```sh
# 完整静态检查
npm run check

# 协议与隔离运行时回归
npm --prefix app/qoder-purge run smoke

# 打包 App 插件
npm run pack:app

# 安装到 Qoder CN（默认 ~/.qoder-cn）
npm run install:app

# CLI 宿主状态 / 应用 / 还原
node bin/qoder-purge.js host status
node bin/qoder-purge.js host apply
node bin/qoder-purge.js host revert
```

`reference/` 是分析和原项目复用的临时目录，已加入 `.gitignore`，不属于发布包。
