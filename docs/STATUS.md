# Personal OS 当前状态

阶段：[第一版](v1.md) 持续交付。Web 与 Rust 正在运行，Android 在云端构建。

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
- 默认 DeepSeek，可选 OpenAI 或第三方兼容服务。各用户自带 API Key。云端自动执行日、周、月、季度、年复盘，覆盖全部业务记录并在每日看板显示日报。
- [GitHub 仓库](https://github.com/Xiangrui2026/personal-os) 公开，已接入 IAM 与 Caddy。不得提交生产凭据。Android 只在 GitHub Actions 编译签名发布，不在本机安装 Android 工具链。
- [Web CI/CD](https://github.com/Xiangrui2026/personal-os/actions/runs/49827504438) 已部署 7490b65。HTTPS 首页、健康检查、IAM 表单 200，匿名业务接口 401。
- 已将 Personal OS 健康检查注册到 [状态页](https://status.shitpool.click)，连续 4 次在线。
- 三端支持 Markdown 富文本和公式、逐主题日记模板、分色时间条和每日时长占比。Windows 另需 Sync to Obsidian，把日记和日报写到用户选定的日记目录。

- 每个任务可每日循环、可选加入打卡；同日只出现一次，计时可关联任务。复盘涵盖全部记录，主提示词随系统维护，个人另设补充提示词。
- 登录尽量持久。IAM 的「信任此设备」允许 5 天，否则 30 分钟，Personal OS 沿用 IAM 截止时间。

- 固定时段任务到点自动计时，支持任务关联与每日独立打卡。提供个人 AccessToken 和 AI 可调用的 CLI。用户确认范围至此收住。
- 每部分验证、检查暂存差异后单独提交和推送。已配置 GitHub 官方 SSH 443 通道以应对 HTTPS 间歇超时。

- 长会话已部署，服务端自动测试覆盖重启恢复和登出撤销。每日循环与打卡共用逐日状态，时间记录可挂任务，Rust 8 项和工作台 9 项测试通过。

- [Android 0.1.5](https://github.com/Xiangrui2026/personal-os/releases/tag/android-v0.1.5) 在 GitHub Actions 编译完成，已验 v2、v3 签名和四种 ABI。
- 固定时段按北京时间在服务端每 10 秒检查，到点切换、到时结束、提前结束不重启。已通过 11 项 Rust 和 10 项浏览器测试。

- 五类复盘已通过本地模拟 AI 测试，12 项 Rust 测试和 11 项浏览器测试通过。日报主提示词在 `src/prompts/daily.md`，补充提示词独立保存。22 点后生成，日界线后按输入指纹核对，周期复盘同时使用原始记录和已有日报。

- 访问令牌受 IAM 会话管理，明文仅首次返回，13 项 Rust、12 项本机浏览器、3 项独立 Rust 服务与 CLI 联测通过。部署时应以服务器当前版本为准。

## 未决问题

- 首版采用在线模式、北京时间和三端 IAM 登录。后续再确认离线需求与时区设置。
- 未使用真实用户凭据或付费 AI Key 做端到端测试。

## 下一步

修复 CI 的同名任务元素定位，验证部署，然后交付 Windows Qt 客户端及临时 Vault、移动端运行测试。
