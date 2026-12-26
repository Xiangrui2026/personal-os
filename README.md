# Personal OS

用同一个 Maggot IAM 账号在电脑和手机上安排任务、记录时间、写日记和看复盘。日程与复盘按北京时间计算，首版需要联网。

[打开工作台](https://os.shitpool.click/) · [服务状态](https://status.shitpool.click/) · [版本与校验文件](https://github.com/Xiangrui2026/personal-os/releases)

| 客户端 | 开始使用 |
| --- | --- |
| [Android 0.1.8 · APK](https://github.com/Xiangrui2026/personal-os/releases/download/android-v0.1.8/PersonalOS.apk) | Android 7.0 及以上。可直接覆盖安装。首次登录通过 IAM 验证，长按主屏可添加日程小组件。 |
| [Windows 0.1.8 · x64 ZIP](https://github.com/Xiangrui2026/personal-os/releases/download/windows-v0.1.8/PersonalOS-Windows-x64.zip) | 完整解压，运行 `PersonalOS.exe`。便携预览版尚未签名。含 [Zotero 双栏阅读器](docs/library.md)、桌面日程、[Obsidian 同步](desktop/README.md)和 [CLI](cli/README.md)。 |
| [Web](https://os.shitpool.click/) | 直接登录。浏览器会按屏幕宽度切换布局。 |

在自己的 Android 手机上，登录时保留「在这台手机上保持登录 90 天」。旧会话的期限不变，下次认证后才生效。可在任一端「设置 → 已登录的手机」撤销，或在手机上退出 Personal OS。仅退出 IAM 不会撤销已授权的手机。网页和 Windows 勾选 IAM 的「信任此设备」后最长 5 天。

## 从任务到复盘

<img src="docs/screenshots/phone-tasks.png" width="30%" alt="今日任务的四象限与完成比例"> <img src="docs/screenshots/phone-empty-390.png" width="30%" alt="没有任务时也可从每个象限添加"> <img src="docs/screenshots/drafts-mobile.png" width="30%" alt="草稿原页、Markdown 笔记和公式">

以上为手机布局的演示数据。

- **计划**　在「目标与任务」新建目标或独立任务组。日期可以先留空。在日历将「待安排」拖到某天，或先选日期再点排期。推荐会参考截止日、重要性与当日负荷，是否加入由你决定。
- **执行**　手机首页同时展示四个象限，点空象限添加任务，点标题展开列表，点任务调整分类。循环任务可加入打卡。固定时间段会自动计时，也可以手动开始、切换、写随笔。时间线支持关联多项任务、复用标签，按任务或标签分色展示每天的用时占比。
- **记录**　Idea 和日记支持 Markdown 与 LaTeX 公式。各个日记主题可独立设置模板。在 Windows 选择 Vault 后，可预览差异并把日记与当天复盘同步到同一篇笔记。
- **阅读**　在 Windows 按 **Ctrl+Shift+L** 直接打开 [Zotero 文库和 iCloud 书架](docs/library.md)。双击论文阅读 PDF，支持英中对照、自动中文摘要、随笔及 iPad 批注。在[云端文库](https://os.shitpool.click/#library)按分类、标签和摘要搜索。
- **草稿**　用 [iPad 快捷指令](docs/ipad-shortcuts.md)发送 PDF、PNG、JPEG 或 WebP。每份 PDF 最多 50 页、100 MiB，单张图片最多 16 MiB，每天合计最多 100 页。在[「更多 → 复盘草稿」](https://os.shitpool.click/#drafts)可对照原页校改 Markdown。识别会提取 Idea，保留看不清的图块。
- **复盘**　在[「AI 与令牌」](https://os.shitpool.click/#settings)添加多个个人密钥，为不同功能选择 DeepSeek、OpenAI、Anthropic 或兼容接口的模型。按需开启云端自动复盘。服务器每天北京时间 00:00 开始汇总前一天的记录，生成周、月、季度和年度复盘时也会参考日报。可调整每日补充提示词或单独补充当期材料。

AI 使用流式调用。草稿识别需要支持图片输入的模型。已启用的功能会把相关内容发送给所选服务商，可能产生费用。自动化工具应使用单独的 AccessToken，iPad 上传请按用途选择「仅上传草稿」或「仅上传阅读批注」。请勿把个人密钥或令牌写入仓库。

## 项目与开发

[总体设计](docs/README.md) · [第一版与验收](docs/v1.md) · [当前状态](docs/STATUS.md) · [CI/CD](https://github.com/Xiangrui2026/personal-os/actions)

Web 工作台和 Rust API 一起发布。Windows 使用 Qt，Android 使用 React Native 和原生 AppWidget。APK 在 GitHub Actions 编译、签名和测试，本地无需安装 Android SDK。

在仓库根目录用 Rust 和 Node.js 启动本地演示，访问 `http://127.0.0.1:8065`。

```sh
npm --prefix web ci
npm --prefix web run build
cargo run --locked -- --demo
```

演示模式仅限调试构建，使用独立的本地数据。请使用虚构内容。正式环境强制 IAM 登录。

## 业务数据库

服务端使用 PostgreSQL 17，连接由受限环境文件中的 `OS_DATABASE_URL` 提供。启动时核对库名、应用、表结构版本和迁移验证标记。请参阅[数据库部署、备份与恢复](deploy/postgres.md)。

本地调试和自动化测试先设置 `TEST_DATABASE_URL`，使用独立 PostgreSQL 测试库和有权创建 schema 的测试账号。调试程序可通过 `TEST_SCHEMA` 指定以 `test_` 开头的隔离空间来跨重启复用数据。回归测试不使用生产凭据。
