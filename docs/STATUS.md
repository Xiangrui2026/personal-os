# Personal OS 当前状态

## 目标

交付[第一版](v1.md)的计划、执行、记录与复盘。手机独立布局，今日四象限常显并可快速安排任务。把 iPad 上传的草稿纸纳入每日和周期复盘，提取 Idea，保留 Markdown 正文、公式和图块。

## 不可违反的约束

- 默认三端共用。Windows 用 Qt 管理 Vault。Android 保留 React Native 加原生 AppWidget，只在 GitHub Actions 编译签名，不在本地安装安卓开发环境。
- 工作台必须登录 Maggot IAM。CLI 使用可撤销的个人令牌。所有 AI 调用流式传输，按账号使用个人密钥。禁止提交密钥或私人资料。按功能分批规范提交、推送，阶段交接前更新本页。

## 已确认的证据

- [仓库](https://github.com/Xiangrui2026/personal-os) 的 main 通过 CI 发布到 production，服务器每两分钟拉取并健康检查。[线上](https://os.shitpool.click) 运行 [服务端 `780e350`](https://github.com/Xiangrui2026/personal-os/actions/runs/50075017833)，匿名访问工作台数据返回 401，[状态页](https://status.shitpool.click) 已登记。
- [Android 0.1.8](https://github.com/Xiangrui2026/personal-os/releases/tag/android-v0.1.8) 已下载核对 SHA-256。修复旧内核缺失接口和只返回来源域名时的加载超时。[Android 11 和 15 测试](https://github.com/Xiangrui2026/personal-os/actions/runs/50011910670)通过断网恢复、冷启动、切换后台、组件注册、90 天选项和 IAM 表单检查。手机默认保持登录 90 天，可取消或从设置撤销，网页和 Windows 沿用 IAM 信任设备最多 5 天。服务端重启、会话过期和撤销已测试。
- 31 项浏览器测试通过。覆盖 320 至 412 像素宽度、四格空态、任务展开和调整、时间记录、日记、手势排期与推荐。任务可无日期、固定时段或循环，共用逐日打卡状态。每日、周、月、季、年复盘可补充资料，日报主提示词在 `src/prompts/daily.md`，每人可增补。北京时间 22 点后生成日报。
- [Windows 0.1.3](https://github.com/Xiangrui2026/personal-os/releases/tag/windows-v0.1.3) 已发布，含 CLI 文件上传，已核对下载文件哈希，新增 Qt 草稿对话框后 8 项本地测试连续两次通过，已验证 WebEngine 上传、原文件下载与登录失效后的拦截。真实 Vault 未动，临时库验证日记与复盘导出、自动总结 Idea、手动改动和跨账号保护。
- [iPad 上传接口](ipad-shortcuts.md)和流式识别通过 26 项服务端、5 项 CLI 测试，覆盖 PDF 分页、加密保存、去重、账号和令牌隔离、拒绝损坏文件。线上匿名请求及无效上传令牌均返回 401。模拟视觉模型验证图块、失败保留原图、Idea 去重、跨日补传及各类复盘。复盘草稿页已验证手机和桌面排版、LaTeX、重试、视觉模型设置与跨端编辑冲突。

## 未决问题

首版固定在线、北京时间。未使用实体手机、真实用户账号、真实 Vault 或付费 AI 密钥验收。图像识别效果取决于用户选择的视觉模型。

## 下一步

核对 [Web 发布](https://github.com/Xiangrui2026/personal-os/actions/runs/50077392840)、线上容器渲染与监控。验证新版 Windows 包和 Android 安装包，整理三端使用入口。
