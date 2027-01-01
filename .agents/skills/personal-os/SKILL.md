---
name: personal-os
description: >-
  通过 Personal OS CLI 读取或管理用户的日程、任务、目标、时间线、打卡、Idea 速记、日记和周期复盘（日报/周报/月报/季报/年报）。
  当用户询问“今天的日程/待办是什么”、“查看最近复盘/日报/周报”、“读一下我的 Idea/日记/目标”、“帮我记一条 Idea/写日记/安排任务/打卡/开始计时”或需要结合 Personal OS 个人记录进行分析与规划时使用。
---

# Personal OS CLI Skill

使用无第三方依赖的 Python 脚本 `personalos.py`（Python 3.10+）访问 `https://os.shitpool.click/api/`，所有日期均按**北京时间（UTC+8）**计算，标准输出为单行 UTF-8 JSON。

## 1. 定位 CLI 与检查凭据

1. **脚本路径**（按顺序选择第一个存在的）：
   - 本 Skill 目录下的 `scripts/personalos.py`（独立全局安装时）
   - 当前工作区内的 `cli/personalos.py`（在 `personal-os` 仓库中时）
   - `PATH` 中的 `personalos` 命令
2. **认证环境变量**：必须已配置 `PERSONAL_OS_TOKEN`（格式为 `pos_...` 的个人访问令牌，在 `https://os.shitpool.click/#settings`「AI 与令牌」创建）。
   - **严禁**打印、记录、硬编码或在聊天中回显令牌值。
   - **网络说明**：命令访问公网 API；若在沙箱中因无网络失败，请按需在宿主机网络环境下运行。
   - 若未设置 `PERSONAL_OS_TOKEN` 或返回 HTTP `401`，直接提示用户在系统环境变量中配置有效令牌，不要尝试猜测或绕过。

## 2. 常用读取命令（只读令牌即可）

所有读取命令均可安全执行，不会修改用户数据：

| 场景 | 命令 | 说明 |
| --- | --- | --- |
| 今日日程与计时 | `python <cli> today` | 返回今日日程、完成状态与正在运行的计时器 |
| 指定日期日程 | `python <cli> today --date YYYY-MM-DD` | 查看某天排期 |
| 周期复盘列表 | `python <cli> reviews` | 读取已生成的日报、周报、月报、季报、年报 |
| 指定日期复盘与材料 | `python <cli> daily --date YYYY-MM-DD` | 读取某天日报及对应支撑材料（省略 `--date` 默认今天） |
| 全部 Idea 速记 | `python <cli> ideas` | 按时间倒序返回 Idea 列表 |
| 指定日期日记 | `python <cli> diary --date YYYY-MM-DD` | 读取某天各主题日记（省略 `--date` 默认今天） |
| 待安排任务 | `python <cli> unscheduled` | 列出未完成、非循环且尚未排期的任务 |
| 目标 / 组 / 任务 | `python <cli> goals` / `groups` / `tasks` | 查询长期目标、任务组与全部任务 |
| 打卡 / 时间线 | `python <cli> habits` / `logs` | 查询每日打卡项与时间线活动记录 |
| 完整工作台快照 | `python <cli> board` | 一次拉取完整工作台与 `version`（数据量较大，优先用专用子命令） |

## 3. 写入命令（需读写令牌，务必先确认用户意图）

写入操作会修改用户真实数据；若令牌为只读，服务端会返回 `403`。

- **记录 Idea**：`python <cli> idea "内容"`
- **写日记**（默认追加；加 `--replace` 覆盖该主题）：`python <cli> write-diary "主题" "内容" --date YYYY-MM-DD`
- **创建目标 / 任务组 / 任务 / 打卡**：
  - `python <cli> add-goal "标题" --body "说明"`
  - `python <cli> add-group "组名" [--goal <goal_id>]`
  - `python <cli> add-task "任务名" --group <group_id> [--date YYYY-MM-DD] [--time HH:MM --stop HH:MM] [--deadline YYYY-MM-DD] [--importance high|normal|low] [--daily --check-in --through YYYY-MM-DD]`
  - `python <cli> add-habit "打卡名" [--date YYYY-MM-DD] [--time HH:MM]`
- **排期、状态与四象限**：
  - `python <cli> schedule <task_id> --date YYYY-MM-DD [--time HH:MM --stop HH:MM]`
  - `python <cli> done|undo|skip|restore <id> [--date YYYY-MM-DD]`
  - `python <cli> rank <id> 1|2|3|4|auto [--date YYYY-MM-DD]`（1 重要紧急 → 4 不重要不紧急）
- **时间线计时**：
  - `python <cli> start "活动名" [--task <id> ...] [--tag 分类] [--switch] [--note "随笔"]`
  - `python <cli> stop [--tag 分类] [--note "随笔"]`
- **上传复盘草稿**（读写或「仅上传草稿」令牌）：`python <cli> upload <文件路径> [--date YYYY-MM-DD]`

### 避免 Shell 转义问题（推荐）

写入含多行 Markdown、引号或 LaTeX 公式（`$...$`）的内容时，优先使用以下两种方式之一：
1. `--stdin` 模式：向标准输入传入 JSON 字符串数组，例如 `["idea", "复习公式 $E=mc^2$"]` 并执行 `python <cli> --stdin`。
2. 正文参数传 `-`：例如 `python <cli> write-diary "复盘" -`，从 UTF-8 标准输入读取正文。

## 4. 错误处理与重试原则

错误以 JSON 写入 `stderr`（`{"error": "...", "status": <code|0>}`）：
- **退出码 1（HTTP 错误）**：`401` 令牌无效/过期；`403` 令牌权限不足（如只读令牌尝试写入）；`406` 固定时段冲突；`409` 工作台已被另一端更新（重新读取确认后再决定是否重试）；`429` 并发请求中，稍后重试。
- **退出码 2（配置/参数/网络错误）**：检查 `PERSONAL_OS_TOKEN`、参数格式或网络连接；写入若网络中断，**先重新查询核对**是否已生效，避免重复创建。
