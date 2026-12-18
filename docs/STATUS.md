# Personal OS 当前状态

## 目标

交付[第一版](v1.md)的计划、执行、记录与复盘。手机独立布局，今日四象限常显并可快速安排任务。把 iPad 上传的草稿纸纳入每日和周期复盘，提取 Idea，保留 Markdown 正文、公式和图块。单份 PDF 需支持 50 页、100 MiB。

## 不可违反的约束

- 默认三端共用。Windows 用 Qt 管理 Vault。Android 保留 React Native 加原生 AppWidget，只在 GitHub Actions 编译签名，不在本地安装安卓开发环境。
- 工作台必须登录 Maggot IAM。CLI 使用可撤销的个人令牌。所有 AI 调用流式传输，按账号使用个人密钥。禁止提交密钥或私人资料。按功能分批规范提交、推送，阶段交接前更新本页。

## 已确认的证据

- [线上工作台](https://os.shitpool.click)运行 [`8999dfb`](https://github.com/Xiangrui2026/personal-os/actions/runs/50242919694)。main 通过 CI 后发布到 production，服务器每两分钟检查。容器健康，256 MiB 限制已生效。测试 PNG、两页 PDF 成功生成预览，五个私有接口匿名请求及无效上传令牌均返回 401。[状态监控](https://status.shitpool.click)正常。
- [Android 0.1.8](https://github.com/Xiangrui2026/personal-os/releases/tag/android-v0.1.8) 与 [Windows 0.1.4](https://github.com/Xiangrui2026/personal-os/releases/tag/windows-v0.1.4) 已下载核对 SHA-256。[Android 11 和 15](https://github.com/Xiangrui2026/personal-os/actions/runs/50207414598)通过断网恢复、冷启动、前后台切换、组件注册、90 天选项和 IAM 表单验证。[Windows](https://github.com/Xiangrui2026/personal-os/actions/runs/50078222606)通过 8 项 Qt 测试、打包启动与 CLI 检查，临时库验证 Obsidian 写入保护和草稿文件对话框。
- [Android 11 和 15 工作台](https://github.com/Xiangrui2026/personal-os/actions/runs/50206482484)通过空四象限、点按新增、完成、重启保留、菜单按钮分离和草稿页导航。独立包名与临时签名只连本机演示库，正式 APK 始终要求 IAM。
- [连续保存修复 8999dfb](https://github.com/Xiangrui2026/personal-os/actions/runs/50242919694)已上线。旧页面在第一次保存后清空账号，第二次写入被拒绝。现由登录工作台绑定账号，服务器保存响应也返回账号，演示和正式服务均校验写入者。旧桌面页面、新桌面页面、手机布局和 Qt 在临时数据上各连续新建 4 条并刷新成功。错误账号、已撤销会话仍被拒绝。
- 本地 32 项浏览器、5 项 CLI、8 项 Qt 和 3 项 Android 消息测试通过。覆盖手机四象限和空态、随时排期、计时打卡、日记、IAM 登录返回页、手机会话重启和撤销。已在线核对手机与桌面的草稿和设置登录链接。手机下次认证可选择 90 天，网页及 Windows 信任设备最多 5 天。
- [iPad 草稿纸](ipad-shortcuts.md)支持单独上传令牌、加密保存、逐页校对。临时服务实测 16 MiB、12 页 PDF 成功上传和去重，超限 1 字节返回 413、超限 1 页返回 422。模拟流式模型验证图块、失败保留原图、Idea 去重、并发修改、补传和各类复盘。开启自动复盘后北京时间 22 点起生成日报。主提示词在 `src/prompts/daily.md`，个人可补充。

## 未决问题

首版在线使用，按北京时间。未用实体手机、真实 IAM 账号、个人 Vault 或付费 AI 密钥验收。手写识别和裁剪效果取决于所选视觉模型。

## 下一步

已确认登录修复的线上版本和连续保存，跟进安卓云端复测。在 256 MiB 容器预算内将 PDF 扩展至每份 50 页、100 MiB，同步更新服务端、手机、网页、Qt、CLI 和快捷指令说明，验证上传、下载以及失败时的数据完整性。
