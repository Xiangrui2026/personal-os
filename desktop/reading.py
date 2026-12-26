"""Account-bound Windows reading room. Only explicitly chosen metadata and text leave the PC."""

from __future__ import annotations

import hashlib
from pathlib import Path

from paper_layout import annotations
from PySide6.QtCore import Qt, QTimer
from PySide6.QtWidgets import (
    QCheckBox,
    QComboBox,
    QFrame,
    QHBoxLayout,
    QMainWindow,
    QPlainTextEdit,
    QProgressBar,
    QStackedWidget,
    QTabWidget,
    QVBoxLayout,
    QWidget,
)
from reader import Reader, SafeText
from shelves import Shelves
from widgets import button, confirm, label

STYLE = """
#readingBase {background:#f3f6fb}
#readingCard,#readingTools {background:white;border:1px solid #dfe6f0;border-radius:14px}
#catalogTitle {font-size:12pt;font-weight:650;color:#142749;padding:0 5px 10px}
#readingName {font-size:13pt;font-weight:650;color:#142749}
#paperCaption {color:#526581;font-size:9pt;font-weight:600;padding:4px}
#readingTools QPushButton {padding:5px 9px}
QPushButton#source {border:none;background:#fff;text-align:left;padding:11px 15px;font-weight:600}
QPushButton#source:checked {color:#2258ca;background:#eaf1ff}
QPushButton:checked {color:#2053bd;background:#ebf2ff;border-color:#bdcff8}
QTreeWidget,QTableWidget {outline:none;border:none;background:white;selection-background-color:#eaf1ff;selection-color:#2053bd}
QTreeWidget::item {padding:7px 1px;border-radius:6px}
QHeaderView::section {background:#f2f6fc;color:#536780;text-align:left;border:none;padding:10px;font-weight:600}
QTableWidget::item {padding:6px;border-bottom:1px solid #eaf0f7}
QTreeWidget::item:selected {background:#eaf1ff;color:#2053bd;font-weight:600}
QTableWidget::item:selected {background:#edf3ff;color:#174eae}
QTableWidget::item:hover,QTreeWidget::item:hover {background:#f4f7fc}
#paperScroll {background:#e2e8f1;border:none;border-radius:4px}
#paperText {border:0;background:white;padding:10px;selection-background-color:#376cde}
QTabWidget::pane {border:none;background:white}
QTabBar::tab {padding:9px 12px;font-weight:600;color:#657a99;background:white;border-bottom:2px solid #e9eef8}
QTabBar::tab:selected {color:#255bdd;border-color:#255bdd}
QSpinBox,QComboBox {background:white;border:1px solid #d4deec;border-radius:6px;padding:5px}
QProgressBar {min-height:5px}
QScrollBar:vertical {width:7px;background:transparent;margin:0}
QScrollBar::handle:vertical {min-height:28px;background:#cbd7e7;border-radius:3px}
QScrollBar::handle:vertical:hover {background:#97acc8}
QScrollBar::add-line:vertical,QScrollBar::sub-line:vertical {height:0}
QScrollBar::add-page:vertical,QScrollBar::sub-page:vertical {background:transparent}
"""
FIELDS = (
    "kind",
    "title",
    "authors",
    "year",
    "doi",
    "url",
    "sourceKey",
    "categories",
    "tags",
    "abstractEn",
    "abstractZh",
)
ERRORS = {
    400: "请核对标题、作者、标签和链接。",
    404: "条目不存在或服务尚未更新，请刷新文库。",
    409: "材料已变化，请刷新后重试。",
    412: "请先在工作台「AI 与令牌」配置个人密钥。",
    413: "单次内容过大，请拆分后重试。",
    422: "没有可用文字或译文不完整，已保留上次成功的结果。",
    429: "服务限流，请稍后再试。",
    502: "模型未完成响应，请检查平台、模型与密钥。",
}


def metadata(work):
    """Positive allowlist. Paths, server IDs, book bytes and Qt state stay local."""
    return {key: work[key] for key in FIELDS if key in work}


def fingerprint(path: Path):
    with path.open("rb") as handle:
        return hashlib.file_digest(handle, "sha256").hexdigest()


class ReadingRoom(QMainWindow):
    def __init__(self, parent, bridge, settings, owner):
        super().__init__(parent, Qt.WindowType.Window)
        self.setWindowTitle("文献与书架 · Personal OS")
        available = self.screen().availableGeometry()
        self.resize(
            min(1450, available.width() - 32), min(900, available.height() - 60)
        )
        self.setMinimumSize(980, 620)
        self.bridge = bridge
        self.settings = settings
        self.owner = owner
        self.record = {}
        self.work = {}
        self.version = 0
        self.busy = False
        self.translating = False
        self.working_page = 0
        self.document = ""
        self.setStyleSheet(STYLE)
        base = QWidget()
        base.setObjectName("readingBase")
        self.setCentralWidget(base)
        col = QVBoxLayout(base)
        col.setContentsMargins(18, 14, 18, 12)
        col.setSpacing(12)
        title = QHBoxLayout()
        self.back = button("‹  返回", self.return_home, "link")
        self.back.hide()
        title.addWidget(self.back)
        self.name = label("文献与书架", "readingName")
        self.name.setMinimumWidth(0)
        self.name.setMaximumWidth(560)
        title.addWidget(self.name, 1)
        title.addStretch()
        self.cloud = button("云端文库", self.cloud_view)
        self.tools = QWidget()
        bar = QHBoxLayout(self.tools)
        bar.setContentsMargins(0, 0, 0, 0)
        self.sync = button("同步资料", self.share_current)
        self.translate = button("翻译全文", self.start, "primary")
        self.toggle = button("笔记栏", self.toggle_notes, "link")
        bar.addWidget(self.toggle)
        bar.addWidget(self.sync)
        bar.addWidget(self.translate)
        title.addWidget(self.tools)
        title.addWidget(self.cloud)
        self.tools.hide()
        col.addLayout(title)
        self.stack = QStackedWidget()
        col.addWidget(self.stack, 1)
        self.shelves = Shelves(settings, owner)
        self.stack.addWidget(self.shelves)
        paper = QWidget()
        self.stack.addWidget(paper)
        spread = QHBoxLayout(paper)
        spread.setContentsMargins(0, 0, 0, 0)
        spread.setSpacing(12)
        self.reader = Reader()
        spread.addWidget(self.reader, 1)
        self.notes = QFrame()
        self.notes.setObjectName("readingCard")
        self.notes.setFixedWidth(304)
        spread.addWidget(self.notes)
        side = QVBoxLayout(self.notes)
        side.setContentsMargins(14, 14, 14, 14)
        side.setSpacing(10)
        self.tabs = QTabWidget()
        self.history = SafeText()
        self.summary = SafeText()
        self.info = SafeText()
        self.tabs.addTab(self.history, "记录")
        self.tabs.addTab(self.summary, "AI 整理")
        self.tabs.addTab(self.info, "资料")
        side.addWidget(self.tabs, 1)
        self.merge = button("AI 合并笔记与批注", self.merge_now, "link")
        side.addWidget(self.merge)
        self.auto = QCheckBox("自动整理新增记录和 iPad 批注")
        self.auto.clicked.connect(self.configure_auto)
        side.addWidget(self.auto)
        controls = QHBoxLayout()
        self.kind = QComboBox()
        self.kind.addItems(["笔记", "随笔"])
        controls.addWidget(self.kind)
        controls.addStretch()
        self.page_mark = label("", "subtle")
        controls.addWidget(self.page_mark)
        side.addLayout(controls)
        self.body = QPlainTextEdit()
        self.body.setPlaceholderText("用 Markdown 记下所想…\n支持公式、标题与引用")
        self.body.setFixedHeight(142)
        side.addWidget(self.body)
        self.save = button("保存阅读记录", self.save_note, "primary")
        side.addWidget(self.save)
        self.progress = QProgressBar()
        self.progress.hide()
        col.addWidget(self.progress)
        self.status = label(
            "连接本机 Zotero，或选择 iCloud 中的书籍目录。", "subtle", True
        )
        col.addWidget(self.status)
        self.shelves.opened.connect(self.open_item)
        self.shelves.shareRequested.connect(self.share)
        self.shelves.searchRequested.connect(self.search_cloud)
        self.shelves.status.connect(self.status.setText)
        self.reader.pageChanged.connect(self.change_page)
        self.reader.error.connect(self.status.setText)
        self.bridge.reading_progress.connect(self.live)
        # Opening the native window reads the current Zotero library directly.
        self.shelves.connect_zotero()

    def search_cloud(self, source, query):
        if (
            not self.owner
            or not self.bridge.usable()
            or self.owner != self.bridge.account
        ):
            return
        version = self.version

        def received(value):
            shelf = self.shelves
            if (
                version != self.version
                or self.owner != self.bridge.account
                or not self.owner
                or source != shelf.source
                or not shelf.remote.isChecked()
                or query != shelf.query.text().strip()
            ):
                return
            if not value or "error" in value:
                self.status.setText("云端搜索暂不可用，已保留本机搜索结果。")
                return
            shelf.remote_keys = {
                item["sourceKey"] for item in value["items"] if item.get("sourceKey")
            }
            shelf.filtered()
            self.status.setText(
                "已匹配本机条目和云端记录。完整云端结果可在「云端文库」查看。"
            )

        self.bridge.request(
            "reading",
            {
                "op": "search",
                "data": {"q": query, "kind": "paper" if source == "papers" else "book"},
            },
            received,
        )

    def toggle_notes(self):
        self.notes.setVisible(self.notes.isHidden())

    def cloud_view(self):
        if self.bridge.usable():
            self.parent().activate()
            self.bridge.page.runJavaScript(
                "if(!document.querySelector('dialog[open]')) location.hash='library'"
            )
            self.hide()

    def live(self, stage):
        if self.busy and self.owner:
            self.status.setText(stage)

    def set_busy(self, value):
        self.busy = value
        self.auto.setEnabled(not value and bool(self.record))
        for b in (self.save, self.sync, self.merge, self.shelves.share):
            b.setEnabled(not value)
        self.translate.setEnabled(not value or self.translating)
        self.translate.setText("暂停翻译" if self.translating else "翻译全文")
        self.progress.setVisible(self.translating)

    def failed(self, reason):
        self.translating = False
        self.set_busy(False)
        self.status.setText(reason)

    def request(self, op, data, done, key=None):
        if (
            not self.owner
            or self.bridge.account != self.owner
            or not self.bridge.usable()
        ):
            self.failed("工作台尚未连接，请返回检查登录状态。")
            return
        version = self.version

        def received(value):
            if (
                version != self.version
                or self.owner != self.bridge.account
                or not self.owner
            ):
                return
            if value is None or "error" in value:
                self.failed(
                    ERRORS.get(
                        (value or {}).get("error"),
                        "请求未完成，已保留本机内容。请检查网络。",
                    )
                )
                return
            done(value)

        self.bridge.request(
            "reading",
            {"op": op, "id": key or self.record.get("id", ""), "data": data},
            received,
        )

    def open_item(self, work):
        if not self.owner or self.busy:
            self.status.setText("请稍候，正在保存资料。")
            return
        self.version += 1
        self.record = {}
        self.work = work
        self.document = ""
        initial = self.settings.value(
            self.shelves.prefix + "page/" + work["sourceKey"], 1, type=int
        )
        path = Path(work["path"])
        paper = work["kind"] == "paper"
        try:
            self.reader.open_document(path, work["kind"])
            self.document = fingerprint(path) if paper else ""
        except Exception:
            self.status.setText(
                "无法打开文件。请检查 iCloud 下载状态、文件格式或 PDF 密码。"
            )
            self.reader.close_pdf()
            self.work = {}
            return
        self.name.setText(work["title"][:40])
        self.name.setToolTip(work["title"])
        self.sync.setText("同步文献与批注" if paper else "同步书目")
        self.tools.show()
        self.back.show()
        self.translate.setVisible(paper)
        self.stack.setCurrentIndex(1)
        self.notes.setVisible(not paper or self.width() >= 1280)
        self.tabs.setCurrentIndex(0)
        self.reader.go_to_page(initial)
        self.render_record({})
        self.status.setText("只在本机打开，正在检查是否已有云端笔记。")
        self.set_busy(True)

        def found(item):
            self.render_record(item)
            self.set_busy(False)
            self.status.setText(
                "已载入云端阅读记录。" if item else "本机阅读 · 文件不会自动上传。"
            )
            if item and paper:
                self.restore_page(self.reader.page_number)

        self.request("find", {"sourceKey": work["sourceKey"]}, found)

    def change_page(self, n):
        if not self.work:
            return
        self.page_mark.setText(f"第 {n} 页" if not self.reader.book else f"第 {n} 章")
        self.settings.setValue(
            self.shelves.prefix + "page/" + self.work["sourceKey"], n
        )
        if self.document and self.record and not self.translating:
            self.restore_page(n)

    def restore_page(self, n):
        if n in self.reader.translations or not self.document:
            return

        def loaded(answer):
            if answer.get("source") and n not in self.reader.translations:
                try:
                    self.reader.set_translation(
                        n, answer["source"], answer["translated"]
                    )
                except Exception:
                    self.status.setText("此页文字布局有变更，请重新翻译。")

        self.request("page", {"page": n, "document": self.document}, loaded)

    def render_record(self, item):
        self.record = item
        info = item or self.work
        self.auto.setChecked(bool(item.get("autoMerge")))
        self.auto.setEnabled(bool(item) and not self.busy)
        entries = []
        for note in item.get("notes", []):
            kind = {
                "note": "笔记",
                "thought": "随笔",
                "annotation": "批注",
                "zotero": "Zotero",
            }.get(note["kind"], "记录")
            where = f" · 第 {note['page']} 页" if note.get("page") else ""
            entries.append(f"#### {kind}{where}\n\n{note['body']}")
        local_notes = self.work.get("notes", "").strip()
        if local_notes and not any(
            note["kind"] == "zotero" and local_notes in note["body"]
            for note in item.get("notes", [])
        ):
            entries.append("#### Zotero · 本机笔记与批注\n\n" + local_notes)
        self.history.setMarkdown(
            "\n\n---\n\n".join(entries)
            or "还没有阅读记录。\n\n保存时将自动记住当前页。"
        )
        summary = []
        if item.get("summary"):
            summary.append("### 中文摘要\n\n" + item["summary"])
        if item.get("merged"):
            summary.append("### 阅读整理\n\n" + item["merged"])
        self.summary.setMarkdown(
            "\n\n---\n\n".join(summary) or "汇总随笔和批注后可在此阅读。"
        )
        fields = [
            info.get("title"),
            info.get("authors"),
            info.get("doi"),
            info.get("url"),
            " · ".join(info.get("categories", [])),
            "  ".join("#" + t for t in info.get("tags", [])),
            info.get("abstractZh"),
            info.get("abstractEn"),
        ]
        self.info.setPlainText("\n\n".join(v for v in fields if v))

    def ensure(self, done):
        if self.record:
            done(self.record)
        else:

            def ready(item):
                self.render_record(item)
                done(item)

            self.request("create", metadata(self.work), ready)

    def save_note(self):
        text = self.body.toPlainText().strip()
        if not text or len(text) > 100000:
            self.status.setText("请输入 1 至 100000 字的阅读记录。")
            return
        data = {
            "kind": "thought" if self.kind.currentIndex() else "note",
            "body": text,
            "page": self.reader.page_number,
        }
        self.set_busy(True)

        def saved(item):
            self.render_record(item)
            if self.body.toPlainText().strip() == text:
                self.body.clear()
            self.tabs.setCurrentIndex(0)
            self.set_busy(False)
            self.status.setText("记录已保存到云端，可跨设备检索。")

        self.ensure(lambda _: self.request("note", data, saved))

    def configure_auto(self, on):
        if not self.record:
            return
        if on and not confirm(
            self,
            "自动整理阅读笔记",
            "将新增阅读记录和批注 PDF 的页面发给已选模型，可能产生费用。保留原始记录。继续吗？",
        ):
            self.auto.setChecked(False)
            return
        self.auto.setChecked(not on)
        self.set_busy(True)

        def saved(item):
            self.render_record(item)
            self.set_busy(False)
            self.status.setText("自动整理设置已保存。")

        self.request("update", {**metadata(self.record), "autoMerge": on}, saved)

    def merge_now(self):
        if not self.record:
            self.status.setText("请先同步资料或保存笔记。")
            return
        if not confirm(
            self,
            "合并笔记",
            "将本条目的摘要、记录和批注页发给你选择的模型，可能产生费用。继续吗？",
        ):
            return
        self.set_busy(True)
        self.status.setText("正在合并笔记与批注，长思考可能需要几分钟…")
        self.progress.setRange(0, 0)
        self.progress.show()

        def saved(item):
            self.render_record(item)
            self.set_busy(False)
            self.tabs.setCurrentIndex(1)
            self.status.setText("整理完成，原始记录已保留。")

        self.request("merge", {}, saved)

    def share_current(self):
        work = dict(self.work)
        if work["kind"] == "paper":
            try:
                parts = [work["notes"]]
                for a in annotations(self.reader.doc):
                    parts.append(
                        f"**第 {a['page']} 页 · {a['kind']}**\n\n{a['quote']}\n\n{a['text']}"
                    )
                work["notes"] = "\n\n".join(parts).strip()
            except Exception:
                self.status.setText("此 PDF 无法读取批注，原件未更改。")
                return
        self.share(work)

    def share(self, work):
        if self.busy or not self.owner:
            return
        notes = work.get("notes", "") if work["kind"] == "paper" else ""
        if len(notes) > 100000:
            self.status.setText("本条文献笔记超过 10 万字，请分条保存。")
            return
        details = "书目信息、分类、标签和原始链接"
        if work["kind"] == "paper":
            details += "、摘要"
        if notes:
            details += f"和 {len(notes)} 字笔记与批注"
        if not confirm(
            self,
            "同步到 Personal OS",
            f"同步《{work['title']}》的{details}？已有条目的同名字段将按本机更新。不会上传本地文件。",
        ):
            return
        self.set_busy(True)
        self.status.setText("正在同步…")
        data = metadata(work)

        def finished(item):
            if self.work.get("sourceKey") == work["sourceKey"]:
                self.render_record(item)
            self.set_busy(False)
            self.status.setText("已同步至云端文库。")

        def imported(item):
            if notes:
                self.request(
                    "note", {"kind": "zotero", "body": notes}, finished, key=item["id"]
                )
            else:
                finished(item)

        def existing(item):
            if item:
                for name in ("categories", "tags"):
                    data[name] = list(
                        dict.fromkeys(data.get(name, []) + item.get(name, []))
                    )
                for name in (
                    "abstractEn",
                    "abstractZh",
                    "authors",
                    "year",
                    "url",
                    "doi",
                ):
                    if not data.get(name):
                        data[name] = item.get(name, "")
                self.request("update", data, imported, key=item["id"])
            else:
                self.request("create", data, imported)

        self.request("find", {"sourceKey": work["sourceKey"]}, existing)

    def start(self):
        if self.translating:
            self.version += 1
            self.failed("已暂停。当前页可能仍在生成，下次翻译会复用成功的页面。")
            return
        if not self.document or not self.reader.doc:
            return
        if not confirm(
            self,
            "逐句翻译并生成中文摘要",
            f"将 {self.reader.page_count} 页的可提取文字逐页发送至你配置的翻译模型，保留原图。翻译和摘要会保存到云端。模型可能按用量收费。继续吗？",
        ):
            return
        self.translating = True
        self.set_busy(True)
        self.reader.dual.setChecked(True)
        self.reader.render()
        self.working_page = 1
        self.progress.setRange(0, self.reader.page_count)
        self.progress.setValue(0)
        self.ensure(lambda _: self.translate_next())

    def translate_next(self):
        if not self.translating or not self.owner:
            return
        n = self.working_page
        if n > self.reader.page_count:
            if not any(a for a, _ in self.reader.translations.values()):
                self.failed("未检测到可翻译的文字。扫描版 PDF 需要先进行文字识别。")
                return

            def complete(item):
                self.render_record(item)
                self.translating = False
                self.set_busy(False)
                self.notes.show()
                self.tabs.setCurrentIndex(1)
                blank = sum(not src for src, _ in self.reader.translations.values())
                msg = f" · {blank} 页无可提取文字，已保留原图" if blank else ""
                self.status.setText("译文和中文摘要已保存" + msg)

            if self.record.get("document") == self.document and self.record.get(
                "summary"
            ):
                complete(self.record)
            else:
                self.progress.setRange(0, 0)
                self.status.setText("正在整理各页并生成中文摘要…")
                self.request(
                    "summary",
                    {"document": self.document, "pages": self.reader.page_count},
                    complete,
                )
            return
        self.status.setText(f"翻译中 · 第 {n} / {self.reader.page_count} 页")
        try:
            source = self.reader.segments(n)
        except Exception:
            self.failed(f"无法提取第 {n} 页。已完成的页保留在云端。")
            return

        def done(answer):
            try:
                self.reader.set_translation(n, answer["source"], answer["translated"])
            except Exception:
                self.failed(f"第 {n} 页译文无法与原文匹配，已停止排版。")
                return
            self.progress.setValue(n)
            self.working_page += 1
            QTimer.singleShot(0, self, self.translate_next)

        self.request(
            "translate", {"page": n, "source": source, "document": self.document}, done
        )

    def return_home(self):
        if self.body.toPlainText().strip() and not confirm(
            self, "未保存的笔记", "还有未保存的阅读记录。确定放弃并返回书架？"
        ):
            return
        if self.busy and not confirm(
            self,
            "返回书架",
            "离开后将停止后续操作。已经发出的请求仍可能完成。确定返回？",
        ):
            return
        self.reset()

    def reset(self):
        self.version += 1
        self.translating = False
        self.record = {}
        self.work = {}
        self.document = ""
        self.set_busy(False)
        self.reader.close_pdf()
        self.stack.setCurrentIndex(0)
        self.name.setText("文献与书架")
        self.name.setToolTip("")
        self.body.clear()
        self.history.clear()
        self.info.clear()
        self.summary.clear()
        self.back.hide()
        self.tools.hide()
        self.status.setText("双击条目打开阅读器。")

    def closeEvent(self, event):
        if self.owner and (self.body.toPlainText().strip() or self.busy):
            self.return_home()
            if self.stack.currentIndex() or self.busy:
                event.ignore()
                return
        self.reset()
        self.shelves.cancel()
        super().closeEvent(event)

    def shutdown(self):
        self.owner = ""
        self.shelves.cancel()
        self.reset()
        self.hide()
        self.deleteLater()
