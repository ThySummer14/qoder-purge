# Qoder Purge App 插件

面向 Qoder CN App 的本地插件，提供两个 Skills 和两个本地智能体，无 MCP、外部服务或凭据要求。

## 使用

- 在对话输入框键入 `/`，选择 `qoder-operator` 或 `qoder-purge`，再描述任务。
- 新建任务时，在执行者选择菜单的“自定义智能体”中选择 `Qoder Operator` 或 `Qoder Purge`。
- `Qoder Operator` 使用 `auto` 权限；`Qoder Purge` 使用 `bypass_permissions`。后者只应在自己的工作区中显式选用。
- 在“扩展 → 已安装 → Qoder Purge”中查看、停用或删除插件。插件包含的技能和智能体由插件统一管理。

已有对话不一定会加载刚安装的插件，建议安装后重新加载扩展或重启 Qoder，再新建任务验证。

## 来源

本插件是 qoder-purge 项目的 App 端组件，受 dsh-purge 的规则管理思路启发，针对 Qoder 独立编写。详见随包 `NOTICE.md`。
