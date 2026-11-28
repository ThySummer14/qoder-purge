---
name: recon-pipeline
description: 为授权靶场执行“预检 → 被动收集 → 只读确认 → 落库 → 缺口复核”的资产收集流水线。
---

# 授权资产流水线

1. 用 `redteam-setup` 检查授权与范围。
2. 用 `passive-recon` 汇总已有资产和公开配置。
3. 仅在本机或名单内主机上用 `web-fingerprint` 做必要的只读确认。
4. 用 `qoder_redteam` 写入资产、端口、来源和测试状态，避免重复记录。
5. 用 `assets`、`stats`、`graph` 复核数量与关联，列出未覆盖线索，不主动扩大目标范围。
