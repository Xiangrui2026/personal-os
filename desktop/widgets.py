"""Native controls. Only the user's choices in Qt can grant a local write scope."""

from __future__ import annotations

import time
from datetime import datetime

import vault
from PySide6.QtCore import QDate, Qt
from PySide6.QtWidgets import (
    QCheckBox,
    QDateEdit,
    QDialog,
    QFrame,
    QHBoxLayout,
    QLabel,
    QLineEdit,
    QListWidget,
    QListWidgetItem,
    QMessageBox,
    QPlainTextEdit,
    QProgressBar,
    QPushButton,
    QVBoxLayout,
    QWidget,
)
from workspace import Preferences

STYLE = """
QWidget {font: 10pt "Microsoft YaHei UI"; color:#1b2a41;}
QDialog, #agenda {background:#ffffff;}
QLabel#desktopFeedback {background:#1b2a41;color:white;padding:10px 16px;border-radius:10px;}
QLabel#heading {font-size:15pt; font-weight:700;}
QLabel#subtle {color:#60738e; font-size:9pt;}
QLabel#brand {color:#1e55d5;font-weight:700;}
QPushButton {padding:6px 12px; border:1px solid #d9e1ed;border-radius:7px; background:#fff;}
QPushButton:hover {background:#f2f6ff; border-color:#9ebaff;}
QPushButton:disabled {color:#97a7bd; background:#f4f6f9;}
QPushButton#primary {color:white;background:#225dea;border-color:#225dea;font-weight:600;}
QPushButton#primary:hover {background:#164eca;}
QPushButton#primary:disabled {background:#8ba8ef; border-color:#8ba8ef;}
QPushButton#link {border:none; background:#f0f5fe;color:#2055d5;}
QPushButton#link:hover {background:#d9e8ff;}
QDateEdit, QLineEdit, QPlainTextEdit, QListWidget {background:#f8faff; border-radius:7px; border:1px solid #d9e2f0; padding:7px; selection-background-color:#245ee7;}
QListWidget::item {padding:9px 4px;}
QListWidget::item:selected {background:#e1ebff; color:#164eca;}
QProgressBar {background:#e7eef9;border:none;border-radius:3px;max-height:6px;}
QProgressBar::chunk {background:#2463e8;border-radius:3px;}
QFrame#divider {color:#e2e8f0;background:#e2e8f0;max-height:1px;}
"""


def label(text, style="", wrap=False):
    view = QLabel()
    view.setTextFormat(Qt.TextFormat.PlainText)
    view.setText(text)
    view.setObjectName(style)
    view.setWordWrap(wrap)
    return view


def button(text, call, style=""):
    result = QPushButton(text)
    result.setObjectName(style)
    result.setCursor(Qt.CursorShape.PointingHandCursor)
    result.setAutoDefault(False)
    result.clicked.connect(call)
    return result


def divider():
    view = QFrame()
    view.setFrameShape(QFrame.Shape.HLine)
    view.setObjectName("divider")
    return view


def confirm(parent, title, body):
    box = QMessageBox(parent)
    box.setWindowTitle(title)
    box.setTextFormat(Qt.TextFormat.PlainText)
    box.setIcon(QMessageBox.Icon.Question)
    box.setText(body)
    box.setStandardButtons(
        QMessageBox.StandardButton.Yes | QMessageBox.StandardButton.No
    )
    box.setDefaultButton(QMessageBox.StandardButton.No)
    return box.exec() == QMessageBox.StandardButton.Yes


class Panel(QDialog):
    def __init__(self, parent, title, subtitle):
        super().__init__(parent)
        self.setWindowTitle(title)
        self.layout_box = QVBoxLayout(self)
        self.layout_box.setContentsMargins(24, 22, 24, 22)
        self.layout_box.setSpacing(12)
        self.layout_box.addWidget(label(title, "heading"))
        self.layout_box.addWidget(label(subtitle, "subtle", True))
        self.layout_box.addWidget(divider())

    def finish_row(self, text, action):
        row = QHBoxLayout()
        row.addStretch()
        row.addWidget(button("取消", self.reject))
        row.addWidget(button(text, action, "primary"))
        self.layout_box.addLayout(row)


class VaultDialog(Panel):
    def __init__(self, parent, prefs: Preferences):
        super().__init__(
            parent,
            "Obsidian Vault",
            "目录和归档偏好只保存在本机，按 IAM 账号隔离。不会上传已有 Vault 笔记。",
        )
        self.resize(620, 570)
        self.previous = prefs
        self.result_prefs = prefs
        self.paths = []
        for title, value in (
            ("Vault 根目录", prefs.root),
            ("日记目录", prefs.diary),
            ("Idea 归档目录", prefs.ideas),
        ):
            self.layout_box.addWidget(label(title))
            row = QHBoxLayout()
            field = QLineEdit(value)
            field.setReadOnly(True)
            field.setPlaceholderText("尚未选择，请指定现有文件夹")
            field.setCursorPosition(0)
            index = len(self.paths)
            self.paths.append(field)
            row.addWidget(field, 1)
            row.addWidget(button("选择…", lambda _=False, i=index: self.pick(i)))
            self.layout_box.addLayout(row)
        self.auto = QCheckBox("登录后自动总结新增 Idea，并在归档目录新建 Markdown")
        self.auto.setChecked(prefs.auto_since is not None)
        self.layout_box.addWidget(self.auto)
        self.history = QCheckBox("也处理以往尚未归档的 Idea")
        self.history.setChecked(prefs.auto_since == 0)
        self.history.setEnabled(self.auto.isChecked())
        self.auto.toggled.connect(self.history.setEnabled)
        self.layout_box.addWidget(self.history)
        self.layout_box.addWidget(label("Idea 总结提示词"))
        self.prompt = QPlainTextEdit()
        self.prompt.setPlainText(prefs.prompt)
        self.prompt.setMinimumHeight(70)
        self.layout_box.addWidget(self.prompt)
        self.layout_box.addWidget(
            label(
                "自动归档会通过你的个人 AI 服务处理原文，调用可能收费。日记与复盘只在你预览并确认后写入。",
                "subtle",
                True,
            )
        )
        self.finish_row("保存设置", self.store)

    def pick(self, index):
        from PySide6.QtWidgets import QFileDialog

        field = self.paths[index]
        start = field.text() or self.paths[0].text()
        chosen = QFileDialog.getExistingDirectory(
            self,
            "选择现有目录",
            start,
            QFileDialog.Option.ShowDirsOnly | QFileDialog.Option.DontResolveSymlinks,
        )
        if not chosen:
            return
        try:
            checked = vault.folder(
                chosen if index == 0 else self.paths[0].text(), chosen
            )
        except (vault.VaultError, OSError) as e:
            QMessageBox.warning(self, "无法使用目录", str(e))
            return
        if index == 0 and str(checked) != field.text():
            for child in self.paths[1:]:
                child.clear()
            self.auto.setChecked(False)
            self.history.setChecked(False)
        field.setText(str(checked))
        field.setCursorPosition(0)

    def store(self):
        root, diary, ideas = (field.text() for field in self.paths)
        since = None
        if self.auto.isChecked():
            if self.history.isChecked():
                since = 0
            elif ideas == self.previous.ideas and self.previous.auto_since:
                since = self.previous.auto_since
            else:
                since = time.time_ns() // 1_000_000
        prefs = Preferences(root, diary, ideas, self.prompt.toPlainText(), since)
        try:
            prefs.validate()
        except (OSError, vault.VaultError) as e:
            QMessageBox.warning(self, "设置无效", str(e))
            return
        if since is not None and prefs != self.previous:
            which = "含已有的所有未归档" if since == 0 else "开启后新增的"
            if not confirm(
                self,
                "允许自动归档 Idea",
                f"允许当前 IAM 账号在这台电脑上自动将{which} Idea 发送至已配置的 AI 服务，并在以下目录新建包含摘要与原文的 Markdown 文件？\n\n{ideas}\n\n已有文件不会被覆盖。可随时关闭自动归档。",
            ):
                return
        self.result_prefs = prefs
        self.accept()


class Dates(Panel):
    def __init__(self, parent, directory):
        super().__init__(
            parent,
            "Sync to Obsidian",
            f"同步到 {directory}\n按北京时间汇总日记和每日复盘。先预览，不会立即写入。",
        )
        self.resize(530, 255)
        self.first = QDateEdit()
        self.last = QDateEdit()
        row = QHBoxLayout()
        today = QDate.fromString(
            datetime.now(vault.ZONE).date().isoformat(), "yyyy-MM-dd"
        )
        for title, box in (("从", self.first), ("到", self.last)):
            box.setCalendarPopup(True)
            box.setDisplayFormat("yyyy-MM-dd")
            box.setDateRange(QDate(2000, 1, 1), today)
            box.setDate(today)
            row.addWidget(label(title))
            row.addWidget(box, 1)
        self.layout_box.addLayout(row)
        times = QHBoxLayout()
        times.addWidget(
            button(
                "今天",
                lambda: self.first.setDate(today) or self.last.setDate(today),
                "link",
            )
        )
        times.addWidget(
            button(
                "近 7 天",
                lambda: (
                    self.first.setDate(today.addDays(-6)) or self.last.setDate(today)
                ),
                "link",
            )
        )
        times.addWidget(
            button(
                "近 30 天",
                lambda: (
                    self.first.setDate(today.addDays(-29)) or self.last.setDate(today)
                ),
                "link",
            )
        )
        times.addStretch()
        self.layout_box.addLayout(times)
        self.finish_row("获取预览", self.choose)

    def choose(self):
        if self.first.date() > self.last.date():
            QMessageBox.warning(self, "日期无效", "结束日期不能早于开始日期。")
            return
        self.accept()

    def interval(self):
        return {
            key: view.date().toString("yyyy-MM-dd")
            for key, view in (("first", self.first), ("last", self.last))
        }


class Preview(Panel):
    def __init__(self, parent, drafts):
        super().__init__(
            parent,
            "同步预览",
            f"目标目录  {drafts[0].selected}\n新日记以日期命名，已有日记只更新 Personal OS 管理的区块。取消勾选可略过某一天。",
        )
        self.resize(850, 600)
        self.drafts = drafts
        self.files = QListWidget()
        self.files.setMinimumWidth(225)
        self.files.setMaximumWidth(275)
        self.body = QPlainTextEdit()
        self.body.setReadOnly(True)
        self.body.setPlaceholderText("没有差异")
        self.body.setLineWrapMode(QPlainTextEdit.LineWrapMode.WidgetWidth)
        self.files.currentRowChanged.connect(self.render)
        for draft in drafts:
            item = QListWidgetItem(
                ("新建  " if draft.before is None else "更新  ") + draft.name
            )
            item.setCheckState(Qt.CheckState.Checked)
            self.files.addItem(item)
        row = QHBoxLayout()
        row.addWidget(self.files)
        row.addWidget(self.body, 1)
        self.layout_box.addLayout(row, 1)
        self.files.setCurrentRow(0)
        self.finish_row("确认写入所选文件", self.write)

    def render(self, index):
        if 0 <= index < len(self.drafts):
            self.body.setPlainText(self.drafts[index].changes)

    def selected(self):
        return [
            draft
            for i, draft in enumerate(self.drafts)
            if self.files.item(i).checkState() == Qt.CheckState.Checked
        ]

    def write(self):
        if self.selected():
            self.accept()


class Agenda(QWidget):
    def __init__(self, activate, capture):
        super().__init__(None, Qt.WindowType.Tool | Qt.WindowType.WindowStaysOnTopHint)
        self.setObjectName("agenda")
        self.setWindowTitle("Personal OS  ·  今日安排")
        self.resize(360, 395)
        self.setMinimumSize(300, 220)
        outer = QVBoxLayout(self)
        outer.setContentsMargins(18, 15, 18, 15)
        outer.setSpacing(12)
        top = QHBoxLayout()
        top.addWidget(label("今日安排", "heading"))
        top.addStretch()
        self.progress = label("", "brand")
        top.addWidget(self.progress)
        outer.addLayout(top)
        self.bar = QProgressBar()
        self.bar.setTextVisible(False)
        outer.addWidget(self.bar)
        self.list = QListWidget()
        self.list.setWordWrap(True)
        self.list.itemClicked.connect(lambda _: activate())
        outer.addWidget(self.list, 1)
        bottom = QHBoxLayout()
        bottom.addWidget(button("打开日历", activate, "link"))
        bottom.addStretch()
        bottom.addWidget(button("＋ 速记", capture, "primary"))
        outer.addLayout(bottom)

    def update_data(self, snapshot):
        self.list.clear()
        items = snapshot.get("items", []) if snapshot else []
        done = sum(1 for item in items if item["done"])
        self.progress.setText(f"{done} / {len(items)} 完成")
        self.bar.setValue(round(100 * done / len(items)) if items else 0)
        for row in items:
            check = "✓" if row["done"] else "○"
            self.list.addItem(f"{check}  {row.get('time') or '全天'}    {row['title']}")
        if not snapshot:
            self.hide()
        elif not items:
            self.list.addItem("今天还没有安排")
