# Personal OS CLI

个人脚本与 AI 助手使用相同的客户端。直接运行 [personalos.py](personalos.py)（需要 Python 3.10 或以上，无第三方依赖），固定访问 `https://os.shitpool.click`，不跟随重定向。仓库内置对应的 Agent Skill：[`.agents/skills/personal-os/SKILL.md`](../.agents/skills/personal-os/SKILL.md)。

## 接入

在 [AI 与令牌](https://os.shitpool.click/#settings) 使用 Maggot IAM 登录，为每个助手单独创建访问令牌。默认为只读，30 天有效。完整令牌仅显示一次。先在操作系统的机密管理器配置 `PERSONAL_OS_TOKEN`，或在单独的 PowerShell 7 会话中执行下面的命令。输入令牌时隐藏字符，不要将它粘贴进对话、仓库、脚本参数或日志。

```powershell
$env:PERSONAL_OS_TOKEN = Read-Host "Personal OS AccessToken" -MaskInput
python cli/personalos.py today
python cli/personalos.py daily --date 2026-12-16
Remove-Item Env:PERSONAL_OS_TOKEN
```

只读可以查看完整个人工作台、日记和复盘。读写可修改包括任务、日记在内的整个工作台。另有「仅上传草稿」令牌，可在 iPad 快捷指令或 CLI 上传草稿，不开放任何读取权限。读写令牌也能上传。以上令牌均不能直接调用 AI 接口、取回 API Key、修改服务商或管理令牌。若开启自动复盘，写入的记录也会进入自动分析。撤销立即生效。服务端仅存令牌摘要。

## 常用操作

示例使用 `python cli/personalos.py`（简写为 `personalos`）。运行 `python cli/personalos.py --help` 或 `python cli/personalos.py add-task --help` 获取参数。命令以北京时间计算日期，成功时向标准输出写一行 JSON。写入返回对应的 ID 或主题以及服务器版本号。

```powershell
$goal = personalos add-goal "读完教材" --body "每周做一次习题" | ConvertFrom-Json
$group = personalos add-group "第一章" --goal $goal.id | ConvertFrom-Json
$task = personalos add-task "阅读" --group $group.id --deadline 2027-01-31 --daily --check-in --time 09:00 --stop 09:30 --through 2027-01-31 | ConvertFrom-Json
personalos today
personalos upload "当天的草稿.pdf"
personalos upload "补记.png" --date 2026-12-16
personalos schedule $task.id --date 2027-01-08 --time 10:00 --stop 10:30
personalos rank $task.id 2
personalos done $task.id
personalos idea '复习公式 $E=mc^2$'
personalos write-diary "读书" "今天记住了什么"
personalos reviews
```

- 查询使用 `goals`、`groups`、`tasks`、`habits`、`logs`、`ideas`、`board`。用 `today --date YYYY-MM-DD` 看指定日期安排，`diary` 和 `daily` 查看指定日记和复盘材料。
- `add-group` 不传 `--goal` 即为独立组。截止日期可选。可用 `--importance high`、`normal` 或 `low` 标明重要性，省略时由系统判断。普通任务不传日期与时间就会保留在待安排列表中。用 `personalos unscheduled` 查看，想好后用 `personalos schedule ID --date YYYY-MM-DD` 排入日历。每日任务用 `--daily`，可加 `--check-in` 关联打卡，`--through` 含最后一天。单独打卡用 `add-habit`。时段不可跨午夜。填起止时间后会在服务器自动启停。
- `done`、`undo`、`skip`、`restore` 后接 ID 和可选的 `--date`。后两者用于当日移出与恢复。四象限 `rank` 值依次为 1 重要紧急、2 重要不紧急、3 紧急不重要、4 不重要不紧急、auto 恢复自动。
- `start "论文研读" --task ID1 --task ID2 --tag 学习` 将一段时间关联到多项任务，任务间均分用时，分类计入整段时长。也可只关联一项或不关联。用 `start "阅读" --switch` 切换活动，用 `stop --note "读至第二章"` 结束并追加随笔。结束时可用 `--tag` 补填或修改标签。
- 日记默认追加到所选主题，用 `--replace` 才会覆盖该部分。
- `upload` 每次传一个文件，PDF 最多 50 页、100 MiB，JPEG、PNG 或 WebP 最多 16 MiB。按北京时间每天最多 100 页，同一天重复提交同一文件不重复计数。
- Markdown 参数可以传 `-` 从 UTF-8 标准输入读取。AI 也可直接向 `personalos --stdin` 传 JSON 字符串数组，例如 `["idea","复习公式 $x^2$"]`。这两种输入不同时使用。
- 错误以 JSON 写入标准错误。退出码 1 为 HTTP 错误，2 为配置、参数或连接问题。401 请检查令牌，403 表示权限不足，406 表示固定时段冲突，409 表示另一端已更新。发生冲突或网络中断后先重新查询核对，避免重复创建。

自动测试使用 `cargo build --locked` 生成的调试服务和独立临时数据库。在仓库根目录运行 `python -m unittest discover -s cli -v`。测试不会连接正式服务。
