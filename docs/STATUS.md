# Personal OS 当前状态

## 目标

维护[第一版](v1.md)的计划、执行、记录与复盘。Windows 直接阅读 Zotero 论文和本机书籍，跨端检索双语摘要、AI 总结与笔记。Personal OS 和 Maggot Judge 共用独立的流式模型库。

## 不可违反的约束

- 默认三端共用，必须登录 Maggot IAM。Windows 用 Qt 管理 Vault。Android 保留 React Native 与 AppWidget，只用 GitHub Actions 构建签名 APK。CLI 和 iPad 使用可撤销的专用令牌。
- 每位用户使用个人密钥，按功能选择模型，AI 调用均流式。所有记录进入复盘。自动日报于北京时间 00:00 开始生成前一天的内容。
- 只读访问 Zotero。iCloud 书籍文件留在 Windows，保留原始笔记和批注。iPad 单份 PDF 最多 50 页、100 MiB。禁止提交密钥或私人材料。按功能分批测试、规范提交并推送。

## 已确认的证据

- [时间线](https://github.com/Xiangrui2026/personal-os/actions/runs/50480036045)支持任务与标签双视图、历史标签复用、多任务关联及 CLI 写入。任务均分时长，标签计整段。跨日、复盘、切换活动、移动端布局和两种占比已通过定向测试。旧版 WebView 冷启动回归通过，已核对线上版本 `4453ac7`。
- [四象限](https://github.com/Xiangrui2026/personal-os/actions/runs/50478028147)仅点击或新增任务时调用 AI，结果直接写入看板。[跨日计时](https://github.com/Xiangrui2026/personal-os/actions/runs/50477691971)接续原任务。已通过定向测试，覆盖刷新不重算、手动调整、连续写入和零点边界。
- Windows 主窗口直接显示工作台。左下「桌面工具」和文献、日历、日记、复盘页提供原有操作。12 项 Qt 测试已通过，含连续打开小组件、速记、同步及退出锁定。桌面 720 至 900 像素高和 820 × 540 小窗口的菜单与键盘操作已验证。
- [Windows 0.1.8](https://github.com/Xiangrui2026/personal-os/releases/tag/windows-v0.1.8) 已通过[打包和启动验证](https://github.com/Xiangrui2026/personal-os/actions/runs/50479030350)，下载包的 SHA-256 与 GitHub 及校验文件一致。本机 Zotero 10.0.10 独立测试库验证两级分类、标签、摘要筛选，双击原位打开中文文件名的 PDF 和笔记。12 项 Qt 测试覆盖翻译排版、流式摘要、书目、笔记、原件保护及 Vault。
- [文献与书籍](library.md)已支持分类、标签、双语摘要与 AI 总结联合检索，iPad 批注去重、合并、下载及复盘。服务端和浏览器已通过[集成检查](https://github.com/Xiangrui2026/personal-os/actions/runs/50407917738)。
- [线上工作台](https://os.shitpool.click/#library)已部署[侧栏修复](https://github.com/Xiangrui2026/personal-os/actions/runs/50455512705)。720 和 800 像素高正常显示，520 像素高键盘仍可访问底部。[状态监控](https://status.shitpool.click)正常。连续保存、待排任务、零点日报和 [iPad 草稿](ipad-shortcuts.md)已回归。
- [Android 0.1.8](https://github.com/Xiangrui2026/personal-os/releases/tag/android-v0.1.8) 在 Android 11 和 15 通过[启动](https://github.com/Xiangrui2026/personal-os/actions/runs/50409799345)与[工作台检查](https://github.com/Xiangrui2026/personal-os/actions/runs/50409799366)。手机支持可撤销的 90 天授权。
- [共享库](https://github.com/Xiangrui2026/multi-llm-lib)已通过[发布预演](https://github.com/Xiangrui2026/multi-llm-lib/actions/runs/50328981495)。[Personal OS](https://github.com/Xiangrui2026/personal-os/actions/runs/50329675000) 与 [Maggot Judge](https://github.com/Xiangrui2026/maggot-judge/actions/runs/50330035351) 都直接依赖 Git 提交 `800a29f`。多密钥、按功能指定模型及原配置兼容已通过 CI。

## 未决问题

crates.io 首发还缺 `CARGO_REGISTRY_TOKEN`。Windows 包未签名，当前只接入 Zotero 个人文库。扫描论文需 OCR，复杂版面可能出现附页。未使用真实个人文库、Vault、付费 AI 密钥或实体 iPad 验收。90 天授权已验证期限和撤销，未持续使用满 90 天。

## 下一步

首发凭据就绪后，在共享库推送 `v0.1.0` 标签，核实 crates.io 包后再切换两个应用的版本依赖。
