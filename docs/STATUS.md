# Personal OS 当前状态

阶段：总体架构讨论。仅有设计文档，尚无应用实现。每次阶段结束、交接或压缩上下文前更新本页，覆盖已过期的判断。

## 目标

设计多端个人管理系统，打通资源与收藏、计划、执行（日程）、复盘。各端功能可以不同。当前先确定边界，再讨论具体功能。

## 不可违反的约束

- 真实 Obsidian Vault 默认只读。任何写入含 `.maggot` 均须先说明范围并取得明确同意。开发测试使用独立临时 Vault。
- 本地内容优先 Markdown 与 YAML，可重建索引优先内存。独立结构化持久化确有需要时才在 Vault 外使用 SQLite。
- 模块按职责划分，优先复用、保持简单。完成实现后展示架构图，验证、审查暂存内容、按 Conventional Commits 提交并推送当前跟踪分支。

## 已确认的证据

- 用户确认三个客户端。Windows Qt 全功能端直接管理本地 Obsidian Vault，Android 使用 React Native，另有网页端。
- 用户确认 Windows 和 Android 均通过 IAM 登录后访问同一个 Rust Web 服务器，支持个人日程和时间同步。
- Windows 必须通过 IAM 登录才能进入 Qt 工作台，包括使用本地 Vault 功能。
- 用户明确要求支持 DeepSeek、OpenAI 和第三方 OpenAI 兼容 API。
- GitHub 公开仓库 [Xiangrui2026/personal-os](https://github.com/Xiangrui2026/personal-os) 的 main 以 `3a02eb7` 为空白基线。[总体设计](README.md) 中的能力分配、同步策略和 AI 网关均为提案。

## 未决问题

1. Windows 登录成功后断网能否继续使用本地 Vault 功能？网页端是否也强制 IAM 登录？
2. 时间同步是否包含跨端接续计时？手机和 Web 是否还要同步收藏与计划正文？
3. AI 凭据由用户分别配置，还是由服务器集中管理？是否需要本地直连？

## 下一步

确认网页端登录方式与 Windows 登录后的离线策略，再沿「电脑排期 → 手机执行 → 电脑复盘」确认同步范围与每端必备能力。
