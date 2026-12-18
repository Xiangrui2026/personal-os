# Personal OS 当前状态

## 目标

本阶段提取 `multi-llm-lib` 供 Personal OS 与 Maggot Judge 直接复用，支持多平台密钥与分功能模型。Windows 增加文献、书架、双栏阅读和批注同步，跨端可检索。保留并回归以下基线。

交付[第一版](v1.md)的计划、执行、记录与复盘。目标与任务组的归属、完成比例和筛选状态应一目了然。手机提供独立布局，今日四象限常显。iPad 草稿纸进入每日和周期复盘，保留 Idea、Markdown、公式和图块。

## 不可违反的约束

- 默认三端共用。Windows 用 Qt 管理 Vault。Android 保留 React Native 加原生 AppWidget，只在 GitHub Actions 编译签名，不在本地安装安卓开发环境。
- 工作台必须登录 Maggot IAM。CLI 使用可撤销的个人令牌。所有 AI 调用流式传输，按账号使用个人密钥。禁止提交密钥或私人资料。按功能分批规范提交、推送，阶段交接前更新本页。
- 开启云端自动复盘后，每天北京时间 00:00 开始生成前一天的日报，自动识别草稿也在该日结束后执行。手动生成与手动识别不受限制。

## 已确认的证据

- 分功能模型路由已通过账号隔离与旧配置兼容测试。草稿视觉设置保留原入口。文献库已验证临时账号跨端笔记检索、公式、批注原件下载及去重、流式译文不完整时保留旧版。未接触用户真实论文。

- [共享库首批实现](https://github.com/Xiangrui2026/multi-llm-lib/commit/800a29f)包含流式传输、图文编码、服务商与网关适配。[打包预演](https://github.com/Xiangrui2026/multi-llm-lib/actions/runs/50328981495)通过。[Personal OS](https://github.com/Xiangrui2026/personal-os/actions/runs/50329675000) 与 [Judge](https://github.com/Xiangrui2026/maggot-judge/actions/runs/50330035351) 均已直接依赖同一提交并通过各自 CI/CD。

- [零点日报](https://github.com/Xiangrui2026/personal-os/actions/runs/50305606408)已随 `bbb2797` 上线。模拟北京时间 22:00 至 23:59:59.999 无提前调用，午夜后同一份材料仅生成一次。22:30 开始的跨日计时计入前一天 90 分钟，零点新记录归到次日。页面区分所属日期和生成时间。
- [目标与任务](https://os.shitpool.click/#plans)的[目标卡片](https://github.com/Xiangrui2026/personal-os/actions/runs/50298423888)已随 `d255267` 上线。桌面最多四列，手机两列。点卡片筛选，再点返回全部。选中空目标时新建任务可同时建组，不再默认放到其他目标。320 至 1920 像素预览无横向溢出。Qt 临时账号连续新建四个目标，重载后验证了筛选及独立组。
- [连续保存修复](https://github.com/Xiangrui2026/personal-os/actions/runs/50242919694)已上线。第一次保存曾清空账号，第二次写入触发 401。工作台现只在启动时绑定账号，保存响应也返回账号以兼容旧页面。旧页面、新桌面页、手机布局和 Qt 在临时数据上各连建 4 条，刷新后保留。错误账号和已撤销会话仍被拒绝。
- [Android 0.1.8](https://github.com/Xiangrui2026/personal-os/releases/tag/android-v0.1.8) 在 Android 11 与 15 通过[正式包启动、断网恢复、小组件和 IAM 表单](https://github.com/Xiangrui2026/personal-os/actions/runs/50250790903)及[独立演示包四象限、连续保存、重启和 50 页草稿翻页](https://github.com/Xiangrui2026/personal-os/actions/runs/50250790968)。下次认证可勾选 90 天，可单独撤销。网页和 Windows 信任设备最长 5 天。
- [Windows 0.1.5](https://github.com/Xiangrui2026/personal-os/releases/tag/windows-v0.1.5) 与 APK 已核验 SHA-256。[便携包](https://github.com/Xiangrui2026/personal-os/actions/runs/50247828718)已实测启动和 CLI 帮助，尚未签名。临时 Vault 验证 Obsidian 写入保护。
- [iPad 草稿纸](ipad-shortcuts.md)单份 PDF 最多 50 页、100 MiB，单张图片 16 MiB，每天 100 页。[Linux 渲染测试](https://github.com/Xiangrui2026/personal-os/actions/runs/50243913295)峰值 122.4 MiB。部署主机同配额隔离渲染 50 张图用时 17.4 秒。临时库用快捷指令同格式请求验证满额上传、撤销上传令牌、原件 SHA-256，另测末页及 CLI 去重，多一字节返回 413、多一页返回 422。
- [复盘草稿](https://os.shitpool.click/#drafts)已随 [9e0eeea](https://github.com/Xiangrui2026/personal-os/actions/runs/50248779691) 上线。[状态监控](https://status.shitpool.click)正常。32 项 Rust、36 项浏览器、6 项 CLI、8 项 Qt 和 3 项 Android 消息测试通过。模拟流式模型验证裁剪、提取和各类复盘。日报主提示词在 `src/prompts/daily.md`。

## 未决问题

crates.io 首次发布需要有发布新包权限的 GitHub Secret。首版需联网，以北京时间为准。未用实体手机、iPad、真实 IAM 账号、个人 Vault 或付费 AI 密钥验收。90 天会话已验证期限与撤销逻辑，尚未持续使用满 90 天。手写识别和裁剪质量取决于视觉模型。

## 下一步

完成 Windows 本地书架、Zotero 和双栏阅读器集成。待首发后切换到 crates.io 版本依赖。
