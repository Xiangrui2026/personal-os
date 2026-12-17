# Personal OS 当前状态

## 目标

交付[第一版](v1.md)的计划、执行、记录与复盘。手机有独立操作布局，今日任务四象限常显，安卓要长期保持登录。把 iPad 上传的草稿纸纳入云端复盘，提取 Idea，保留 Markdown 正文、公式和未识别图块。

## 不可违反的约束

- 默认三端通用。桌面使用 Qt，Android 保留 React Native 加原生 AppWidget。安卓只用 GitHub Actions 构建。工作台由 Maggot IAM 强制登录，CLI 用可撤销的个人访问令牌。
- 本地不安装 Android 构建环境。按功能分批规范提交并推送。不把密钥或私人内容提交到仓库。

## 已确认的证据

- [仓库](https://github.com/Xiangrui2026/personal-os) 主分支 main，CI 通过后将运行产物推到 production。服务器按两分钟周期拉取并健康检查。[线上服务](https://os.shitpool.click) 发布分支已更新到 `b566b2a`。首页与健康检查成功，IAM 未登录业务 API 受保护。[状态页](https://status.shitpool.click) 已登记。
- 计划与打卡共用逐日状态，固定任务每 10 秒检查启停。已覆盖时间分析、Markdown 公式、逐主题日记模板、全部业务记录的五类复盘。北京时间 22 点后生成日报，跨日按输入指纹核对补记，周期复盘参考日报和原始材料。主提示词在 `src/prompts/daily.md`。
- Android 保持登录默认 90 天，可取消，可从设置撤销。首次仍通过 IAM 验证。网页和 Windows 在 IAM 勾选信任设备最长 5 天，否则 30 分钟。令牌隔离、撤销、到期和 CLI 工作流均已测试。模拟 AI 通过。生产凭据只留在服务环境。
- [已签名 Android 0.1.6](https://github.com/Xiangrui2026/personal-os/releases/tag/android-v0.1.6) 已验证 v2、v3 签名和四种 ABI。[Android 11 和 15 云端验收](https://github.com/Xiangrui2026/personal-os/actions/runs/50006122605)通过离线重试、后台恢复、启动、组件注册与 IAM 表单检查。
- Qt 以登录身份控制目录授权，支持桌面日程、速记、按日或区间预览日记与复盘、自动总结 Idea。临时 Vault 测试覆盖幂等、手动改动、跨账号和路径保护。未写入真实 Vault。7 项 Qt 测试通过，[Windows 0.1.2](https://github.com/Xiangrui2026/personal-os/releases/tag/windows-v0.1.2) 已验证独立启动、IAM 登录页和 CLI。Windows 云端打包时校验 SHA-256，APK 另已下载核验。
- 待安排任务可不填任何日期。日历可鼠标拖放、触摸拖动或点按、撤销、移除排期，CLI 支持 `unscheduled`。本地 17 项 Rust、4 项 CLI、20 项浏览器测试通过，含取消触摸、刷新、保留截止日以及重要性标记与清除。任务重要性进入四象限和复盘材料，CLI 支持 `--importance`。
- 日历按日期、重要性和已排负荷推荐 1 到 3 项。支持逐条、整批加入及撤销。账户隔离、模型异常降级、不改动原始日程均已验证。
- 所有服务商调用统一为流式。SSE 分片、断流、旧报告保护和 Qt 总结已通过模拟服务测试。
- 已复现旧内核缺少 `Object.hasOwn` 时首屏报错。`b566b2a` 已发布 Android 0.1.7，长期登录通过服务器重启、撤销、过期和跨用户测试。Android 15 的冷启动检查复现超时。原生消息校验现兼容站点根域名和完整 URL 两种回传格式。

- 手机使用独立底栏、快速新建面板和常显的 2×2 象限。27 项浏览器测试已通过，覆盖 320 至 412 像素宽度、空态、展开、改象限、切换日期、打卡、日记保留和日历推荐。

## 未决问题

- 首版固定在线、北京时间。未用真实用户账号、真实 Vault 或付费 AI 密钥验收。用户反馈 Android 白屏、黑屏或一直加载，设备内核版本未知，未在实体设备上测试。

## 下一步

核对新版 APK 与线上四格布局，复测两版模拟器的冷启动和登录。实现仅上传草稿的 AccessToken、iPad 快捷指令文件接口、按日多模态识别、剪图、Idea 与每日及周期复盘联动。
