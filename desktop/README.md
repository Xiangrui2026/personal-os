# Personal OS · Windows

## 打开工作台

完整解压 `PersonalOS-Windows-x64.zip`，双击 `PersonalOS.exe`。保留旁边的 `_internal` 目录和 `bin`。客户端包含 Qt 6 与内置浏览器，无需另装 Python。首版为 Windows x64 便携预览版，没有 Windows 代码签名证书。

登录需要联网和 Maggot IAM。个人设备可以勾选「信任此设备」，保持登录最长 5 天。登录后从左下角「桌面工具」打开 Zotero 与书架、桌面小组件、Obsidian 同步或 Vault 设置。按 Esc 可收起菜单。

在「日历」点「显示桌面小组件」可打开独立置顶小窗，主窗口最小化时仍可查看日程。退出登录会隐藏组件并锁定 Vault 功能。关闭应用后云端固定时段计时和已启用的定期复盘继续运行。

在「目标与任务」新建时可暂时留空日期。在「日历」把待安排任务拖到某一天，或先选日期再点任务右边的日历按钮。点任务标题可以指定固定时段。

## 从 Zotero 直接阅读论文

1. 打开本机 Zotero，在「设置 → 高级」勾选允许本机其他应用与 Zotero 通信。保持 Zotero 运行。Personal OS 通过 [Zotero Local API](https://www.zotero.org/support/dev/web_api/v3/local_api) 只读访问个人文库，无需 Zotero 密钥。
2. 在「文献与书籍」点 **Zotero 与书架** 或按 **Ctrl+Shift+L**。左侧选择分类，在右上方筛选标签。双击论文即可读取 Zotero 中的 PDF。多个附件时选择其中一个。若原文还在云端，先在 Zotero 下载，再点「刷新」。
3. 本机搜索包含标题、作者、DOI、分类、标签、原摘要和笔记。勾选「同时搜索云端摘要与笔记」后，还可用 AI 总结和同步过的记录找到本机论文。点「云端文库」可访问全部共享条目。
4. 在工作台「AI 与令牌」为翻译和摘要选择密钥及模型。点击「翻译全文」确认后，按页发送论文文字，左侧看英文，右侧看中文。自动生成的中文摘要保存在「AI 整理」中。文字会尽量沿用原文位置，装不下的段落可切换「文本」阅读，另存译本时会追加在对应页后。扫描页需先做 OCR。导出只创建新文件。
5. 阅读器可直接看到本机 Zotero 笔记。在右侧保存笔记或随笔，会连同页码和书目信息存到云端。点「同步文献与批注」可同步 Zotero 笔记及可提取的 PDF 文字批注。收到 iPad 批注后，按需启用自动整理。详见[文献与书籍说明](https://github.com/Xiangrui2026/personal-os/blob/main/docs/library.md)。

## 使用 iCloud 书架

在同一窗口点「选择书籍目录」，选择 iCloud Drive 中的书籍文件夹。书架按子文件夹浏览，支持 PDF、纯文本 EPUB、UTF-8 文本和 Markdown。可以编辑书名、作者、分类、标签与原始下载链接。「同步书目」只共享书目信息，文件与本机路径留在电脑上。

## 复盘草稿

在「复盘草稿」选日期，点击「上传草稿」从文件对话框选一份 PDF、JPEG、PNG 或 WebP。单份 PDF 最多 50 页、100 MiB，单张图片最多 16 MiB。点「原文件」选择保存位置。只有登录后的草稿页可使用这两个对话框，退出或切换账号会取消操作。草稿与 Vault 同步相互独立，详见 [iPad 快捷指令和识别说明](https://github.com/Xiangrui2026/personal-os/blob/main/docs/ipad-shortcuts.md)。

## 管理 Obsidian

1. 打开「桌面工具 → Vault 设置」。选择本机现有 Vault，再选择其中的日记和 Idea 目录。设置按 IAM 账号保存在本机。应用不会扫描并上传原有笔记。
2. 在「日记」或「周期复盘」点 **同步到 Obsidian** 或按 **Ctrl+Shift+O**。选择一天或一个日期范围，查看新增内容和差异，取消勾选不需要同步的日期。按「确认写入所选文件」后，日记和当天云端复盘会放在同一篇 `YYYY-MM-DD.md` 中。建议先用临时 Vault 试一次。
3. 已有笔记会保留原有 YAML 与手写段落，只更新 Personal OS 的标记区块。在区块外继续写笔记即可。检测到区块被手改、路径存在联接或文件在预览后变化时会停止。同步为单向写入，不删除旧笔记，也不把本地更改回传到云端。
4. 按 **Ctrl+Shift+I** 快速记录 Idea。需要自动总结时先在「AI 与令牌」配置个人服务，再在「Vault 设置」选择归档目录、编辑提示词并明确授权。默认仅处理开启后新增的想法。可选处理历史记录，每条可能单独收费。已有同名归档不会覆盖。自动归档需要应用打开并登录，出现错误可在检查密钥和目录后重新保存设置恢复。

## 命令行

`bin\personalos.exe` 通过个人访问令牌工作。用 `bin\personalos.exe unscheduled` 查看待安排任务。详见 [CLI 说明](bin/README.md)。不要将读写令牌提供给不可信程序。

## 开发与依赖

源代码位于 [personal-os](https://github.com/Xiangrui2026/personal-os)。从仓库根目录使用 Python 3.12 运行 `python -m pip install -r desktop/requirements.txt`，再运行 `python desktop/main.py`。运行离屏测试前先构建 web/dist，测试使用本地模拟接口和临时 Vault。

Windows 包按原样动态加载 PySide6、Shiboken、Qt 和 Qt WebEngine。PDF 使用 pypdfium2 和 PDFium。依赖的许可文本见包内的 licenses 目录，Qt 与 Qt for Python 的对应源代码见 [Qt 发布目录](https://download.qt.io/official_releases/qt/6.10/6.10.2/) 和 [Qt for Python 发布目录](https://download.qt.io/official_releases/QtForPython/)。可替换兼容的动态库并从仓库重新打包。
