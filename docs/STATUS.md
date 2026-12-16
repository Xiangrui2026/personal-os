# Personal OS 当前状态

阶段：已确定[第一版范围](v1.md)，正在开发三端 Demo、部署与 CI/CD。每次阶段结束、交接或压缩上下文前更新本页。

## 目标

第一版打通计划、执行和复盘，部署至 os.shitpool.click，主分支自动测试和发布。

## 不可违反的约束

- 后续功能未注明平台时，默认适用于 Windows、Android、Web 三端。明确注明平台时，仅适用于指定平台。数据同步范围单独确定。
- 真实 Obsidian Vault 默认只读。任何写入含 `.maggot` 均须先说明范围并取得明确同意。开发测试使用独立临时 Vault。
- 本地内容优先 Markdown 与 YAML，可重建索引优先内存。独立结构化持久化确有需要时才在 Vault 外使用 SQLite。
- 模块按职责划分，优先复用、保持简单。完成实现后展示架构图，验证、审查暂存内容、按 Conventional Commits 提交并推送当前跟踪分支。

## 已确认的证据

- 用户确认三个客户端。Windows Qt 全功能端直接管理本地 Obsidian Vault，Android 使用 React Native，另有网页端。
- 用户确认 Windows 和 Android 均通过 IAM 登录后访问同一个 Rust Web 服务器，支持个人日程和时间同步。
- Windows 必须通过 IAM 登录才能进入 Qt 工作台，包括使用本地 Vault 功能。
- 用户确认 Android 保留 React Native，小组件用原生 AppWidget。Windows 需要桌面小组件和可配置的 Idea 总结归档。
- 默认 DeepSeek，可选 OpenAI 或第三方兼容服务。各用户自带 API Key。云端自动执行周、月、季度、年复盘。
- [GitHub 仓库](https://github.com/Xiangrui2026/personal-os) 公开，已有 IAM 和 Caddy 基础设施。不得提交生产凭据。

## 未决问题

- 首版采用在线模式、北京时间和三端 IAM 登录。后续再确认离线需求与时区设置。
- 用户负责 DNS，部署后核对公网证书与账号登录。

## 下一步

Rust 服务 7 项测试通过。共享工作台构建通过，6 项浏览器与业务测试覆盖三端通用操作、移动宽度和跨端保存。下一步配置自动发布、部署并验证系统组件。
