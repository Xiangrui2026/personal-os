"""Read-only sources and account-specific book metadata. Files never enter a web view."""

from __future__ import annotations

import hashlib
import json
import os
import re
from pathlib import Path
from queue import Empty, Queue
from threading import Event, Thread

from PySide6.QtCore import Qt, QTimer, Signal
from PySide6.QtGui import QColor
from PySide6.QtWidgets import (
    QAbstractItemView,
    QCheckBox,
    QComboBox,
    QDialog,
    QDialogButtonBox,
    QFileDialog,
    QFormLayout,
    QFrame,
    QHBoxLayout,
    QHeaderView,
    QInputDialog,
    QLineEdit,
    QMessageBox,
    QTableWidget,
    QTableWidgetItem,
    QTreeWidget,
    QTreeWidgetItem,
    QVBoxLayout,
    QWidget,
)
from widgets import button, label
from zotero import Library, LibraryError, LocalAPI, Work, folder_path, web_link

ROLE = Qt.ItemDataRole.UserRole
SUPPORTED = {".pdf", ".epub", ".txt", ".md"}


def hash_text(text):
    return hashlib.sha256(text.encode("utf-8")).hexdigest()[:32]


def scan(root: Path, stop: Event):
    """List by name without opening or downloading iCloud placeholders."""
    if not root.is_dir():
        raise LibraryError("书籍目录暂不可用，请检查 iCloud 或重新选目录。")
    library = Library()

    def inaccessible(_):
        library.skipped += 1

    for folder, dirs, files in os.walk(root, onerror=inaccessible, followlinks=False):
        if stop.is_set():
            break
        current = Path(folder)
        dirs[:] = sorted(
            d
            for d in dirs
            if not d.startswith(".")
            and not (current / d).is_symlink()
            and not (current / d).is_junction()
        )
        relative = current.relative_to(root)
        key = relative.as_posix() if relative.parts else ""
        if key:
            library.folders[key] = (
                current.name,
                relative.parent.as_posix() if len(relative.parts) > 1 else "",
            )
        for name in sorted(files, key=str.casefold):
            if stop.is_set():
                break
            path = current / name
            if (
                name.startswith(".")
                or path.suffix.lower() not in SUPPORTED
                or path.is_symlink()
            ):
                continue
            # No absolute path, username or folder names are sent as a source key.
            source = "book:" + hash_text(path.relative_to(root).as_posix().casefold())
            library.works.append(
                Work(
                    "book", source, path.stem, path=path, folders=(key,) if key else ()
                )
            )
    return library


def metadata(parent, work):
    box = QDialog(parent)
    box.setWindowTitle("编辑文献" if work.kind == "paper" else "编辑书目")
    box.resize(525, 320)
    form = QFormLayout(box)
    form.setSpacing(14)
    form.setContentsMargins(24, 24, 24, 24)
    fields = {}
    for key, name, value in [
        ("title", "标题", work.title),
        ("authors", "作者", work.authors),
        ("url", "原始链接", work.url),
        ("categories", "分类", "，".join(work.categories)),
        ("tags", "标签", "，".join(work.tags)),
    ]:
        field = QLineEdit(value)
        fields[key] = field
        form.addRow(name, field)
    fields["categories"].setPlaceholderText("用逗号分开多个分类")
    fields["tags"].setPlaceholderText("如，待读，精读，课程参考")
    form.addRow(
        label(
            "修改仅保存在本机，点击「同步」后共享元数据。文件不会随书目上传。",
            "subtle",
            True,
        )
    )
    actions = QDialogButtonBox(
        QDialogButtonBox.StandardButton.Save | QDialogButtonBox.StandardButton.Cancel
    )
    actions.button(QDialogButtonBox.StandardButton.Save).setText("保存")
    actions.button(QDialogButtonBox.StandardButton.Cancel).setText("取消")
    actions.accepted.connect(box.accept)
    actions.rejected.connect(box.reject)
    form.addRow(actions)
    while box.exec() == QDialog.DialogCode.Accepted:
        values = {key: field.text().strip() for key, field in fields.items()}
        if not values["title"] or (values["url"] and not web_link(values["url"])):
            QMessageBox.warning(
                box, "无法保存", "标题不能为空，链接请使用 http 或 https 地址。"
            )
            continue
        for key in ("tags", "categories"):
            values[key] = list(
                dict.fromkeys(
                    t.strip() for t in re.split("[,，、]", values[key]) if t.strip()
                )
            )
        return values
    return None


class Shelves(QWidget):
    opened = Signal(object)
    shareRequested = Signal(object)
    searchRequested = Signal(str, str)
    status = Signal(str)

    def __init__(self, settings, owner, parent=None):
        super().__init__(parent)
        self.settings = settings
        self.prefix = "Reading/" + hash_text(owner) + "/"
        self.stop = Event()
        self.out = Queue()
        self.api = None
        self.library = Library()
        self.source = "papers"
        self.busy = False
        row = QHBoxLayout(self)
        row.setContentsMargins(0, 0, 0, 0)
        row.setSpacing(18)
        rail = QFrame()
        rail.setObjectName("readingCard")
        rail.setFixedWidth(223)
        side = QVBoxLayout(rail)
        side.setContentsMargins(14, 21, 14, 15)
        side.setSpacing(10)
        side.addWidget(label("我的资料", "catalogTitle"))
        self.zotero = button("Zotero 文库", self.connect_zotero, "source")
        self.books = button("iCloud 书架", self.connect_books, "source")
        for b in (self.zotero, self.books):
            b.setCheckable(True)
            side.addWidget(b)
        self.zotero.setChecked(True)
        side.addSpacing(13)
        side.addWidget(label("分类目录", "subtle"))
        self.tree = QTreeWidget()
        self.tree.setHeaderHidden(True)
        self.tree.setIndentation(13)
        self.tree.currentItemChanged.connect(self.filtered)
        side.addWidget(self.tree, 1)
        self.choose = button("选择书籍目录", self.pick_root)
        side.addWidget(self.choose)
        side.addWidget(button("打开本机论文", self.pick_pdf, "link"))
        row.addWidget(rail)
        body = QFrame()
        body.setObjectName("readingCard")
        col = QVBoxLayout(body)
        col.setContentsMargins(24, 22, 24, 18)
        col.setSpacing(14)
        row.addWidget(body, 1)
        top = QHBoxLayout()
        self.caption = label("Zotero 文库", "heading")
        top.addWidget(self.caption)
        self.total = label("", "subtle")
        top.addWidget(self.total)
        top.addStretch()
        top.addWidget(button("刷新", self.refresh))
        col.addLayout(top)
        self.query = QLineEdit()
        self.query.setPlaceholderText("   搜索标题、作者、分类、标签、DOI、摘要和笔记")
        self.query.setClearButtonEnabled(True)
        self.query.setMaxLength(200)
        self.remote_keys = set()
        self.search_timer = QTimer(self, interval=350, singleShot=True)
        self.search_timer.timeout.connect(self.search_cloud)
        self.remote = QCheckBox("同时搜索云端摘要与笔记")
        self.remote.setToolTip(
            "把搜索词发给 Personal OS，匹配已同步论文的中英文摘要、AI 总结与笔记。"
        )
        top.insertWidget(top.count() - 1, self.remote)
        self.remote.toggled.connect(self.update_search)
        self.query.textChanged.connect(self.update_search)
        filters = QHBoxLayout()
        filters.addWidget(self.query, 1)
        self.category = QComboBox()
        self.tags = QComboBox()
        for combo, title in ((self.category, "按分类筛选"), (self.tags, "按标签筛选")):
            combo.setAccessibleName(title)
            combo.setFixedWidth(132)
            combo.currentIndexChanged.connect(self.filtered)
            filters.addWidget(combo)
        col.addLayout(filters)
        self.table = QTableWidget(0, 4)
        self.table.setHorizontalHeaderLabels(["标题", "作者", "分类", "标签"])
        self.table.verticalHeader().hide()
        self.table.verticalHeader().setDefaultSectionSize(53)
        self.table.setShowGrid(False)
        self.table.setSelectionBehavior(QAbstractItemView.SelectionBehavior.SelectRows)
        self.table.setSelectionMode(QAbstractItemView.SelectionMode.SingleSelection)
        self.table.setEditTriggers(QAbstractItemView.EditTrigger.NoEditTriggers)
        self.table.setWordWrap(False)
        self.table.horizontalHeader().setSectionResizeMode(
            0, QHeaderView.ResizeMode.Stretch
        )
        self.table.horizontalHeader().setMinimumSectionSize(92)
        self.table.horizontalHeader().setDefaultAlignment(
            Qt.AlignmentFlag.AlignLeft | Qt.AlignmentFlag.AlignVCenter
        )
        for i, width in enumerate((0, 146, 142, 118)):
            if i:
                self.table.setColumnWidth(i, width)
        self.table.itemSelectionChanged.connect(self.selection)
        self.table.cellActivated.connect(lambda *_: self.open_work())
        col.addWidget(self.table, 1)
        self.empty = QWidget()
        box = QVBoxLayout(self.empty)
        box.addStretch()
        self.intro = label("让文献和笔记在一处相遇", "heading")
        self.help = label(
            "请打开 Zotero，在「设置 → 高级」允许本机通信。\n连接后可查看分类、论文、附件和批注。",
            "subtle",
            True,
        )
        for w in (self.intro, self.help):
            w.setAlignment(Qt.AlignmentFlag.AlignCenter)
            box.addWidget(w)
        box.addSpacing(12)
        self.call = button("连接 Zotero", self.refresh, "primary")
        box.addWidget(self.call, 0, Qt.AlignmentFlag.AlignHCenter)
        box.addStretch()
        col.addWidget(self.empty, 1)
        self.details = label("", "subtle", True)
        col.addWidget(self.details)
        self.actions = QWidget()
        footer = QHBoxLayout(self.actions)
        footer.setContentsMargins(0, 0, 0, 0)
        self.edit = button("编辑信息", self.edit_work)
        self.share = button("同步文献与笔记", self.share_work, "link")
        self.read = button("打开阅读器", self.open_work, "primary")
        footer.addWidget(self.edit)
        footer.addStretch()
        footer.addWidget(self.share)
        footer.addWidget(self.read)
        col.addWidget(self.actions)
        self.timer = QTimer(self, interval=100)
        self.timer.timeout.connect(self.finish)
        self.populate(self.library)

    def cancel(self):
        self.stop.set()
        self.timer.stop()
        self.search_timer.stop()
        self.busy = False
        self.call.setEnabled(True)
        self.selection()

    def job(self, func, done):
        self.cancel()
        self.stop = Event()
        token = self.stop
        results = self.out
        self.busy = True
        self.call.setEnabled(False)
        self.actions.setEnabled(False)

        def worker():
            try:
                data = func(token)
                result = (token, done, data, None)
            except LibraryError as error:
                result = (token, done, None, str(error))
            except Exception:
                result = (
                    token,
                    done,
                    None,
                    "无法读取本机资料，请检查目录或 Zotero 连接。",
                )
            if not token.is_set():
                results.put(result)

        Thread(target=worker, daemon=True).start()
        self.timer.start()

    def finish(self):
        try:
            token, done, data, error = self.out.get_nowait()
        except Empty:
            return
        if token is not self.stop:
            return
        self.timer.stop()
        self.busy = False
        self.call.setEnabled(True)
        self.actions.setEnabled(True)
        if error:
            self.status.emit(error)
            self.help.setText(error)
            self.intro.setText("暂时无法读取")
        else:
            done(data)

    def connect_zotero(self):
        self.source = "papers"
        self.zotero.setChecked(True)
        self.books.setChecked(False)
        self.caption.setText("Zotero 文库")
        self.api = None
        self.populate(Library())
        self.status.emit("正在连接本机 Zotero…")
        self.call.setText("重新连接")
        self.intro.setText("正在读取文献…")
        self.help.setText("正在读取本机分类、标签与 PDF 附件…")

        def fetch(stop):
            api = LocalAPI(stop)
            return api, api.load()

        def done(data):
            self.api, library = data
            self.populate(library)

        self.job(fetch, done)

    def pick_root(self):
        selected = QFileDialog.getExistingDirectory(self, "选择 iCloud 中的书籍目录")
        if selected:
            self.settings.setValue(self.prefix + "books", selected)
            self.connect_books()
        else:
            self.books.setChecked(self.source == "books")
            self.zotero.setChecked(self.source == "papers")

    def connect_books(self):
        root = self.settings.value(self.prefix + "books", "")
        if not root:
            self.pick_root()
            return
        self.source = "books"
        self.zotero.setChecked(False)
        self.books.setChecked(True)
        self.caption.setText("iCloud 书架")
        self.api = None
        self.populate(Library())
        self.intro.setText("正在扫描书籍…")
        self.help.setText("仅列出文件名，不下载未保存在本机的文件。")
        self.call.setText("重新扫描")
        self.status.emit("正在扫描文件名，未打开书籍…")
        self.job(lambda stop: scan(Path(root), stop), self.populate)

    def refresh(self):
        if self.source == "books":
            self.connect_books()
        else:
            self.connect_zotero()

    def pick_pdf(self):
        name, _ = QFileDialog.getOpenFileName(self, "选择本机论文", "", "PDF (*.pdf)")
        if name:
            path = Path(name)
            self.opened.emit(
                Work(
                    "paper", "pdf:" + hash_text(str(path).casefold()), path.stem
                ).payload(path)
            )

    def populate(self, library):
        self.library = library
        self.remote_keys.clear()
        self.query.clear()
        self.tree.clear()
        root = QTreeWidgetItem(["全部资料"])
        root.setData(0, ROLE, "")
        self.tree.addTopLevelItem(root)
        nodes = {k: QTreeWidgetItem([v[0]]) for k, v in library.folders.items()}
        for key, node in nodes.items():
            node.setData(0, ROLE, key)
            node.setToolTip(0, folder_path(library.folders, key))
            parent = library.folders[key][1]
            seen = {key}
            previous = parent
            while previous in library.folders and previous not in seen:
                seen.add(previous)
                previous = library.folders[previous][1]
            if parent in nodes and previous not in seen:
                nodes[parent].addChild(node)
            else:
                root.addChild(node)
        for work in library.works:
            try:
                saved = json.loads(
                    self.settings.value(self.prefix + work.source_key, "{}")
                )
                for key in ("title", "authors", "url", "categories", "tags"):
                    if key in saved:
                        setattr(work, key, saved[key])
            except (TypeError, ValueError):
                pass
        self.populate_filters()
        self.tree.setCurrentItem(root)
        self.tree.expandToDepth(1)
        self.share.setText("同步书目" if self.source == "books" else "同步文献与笔记")
        if library.works:
            self.status.emit(
                "双击书名打开本机文件。同步书目时保留本机原件。"
                if self.source == "books"
                else "已连接本机 Zotero。双击论文直接阅读 PDF 附件，原文保留在 Zotero。"
            )
        elif self.api or self.source == "books":
            self.intro.setText("还没有找到资料")
            self.help.setText(
                "书架支持 PDF、EPUB、TXT 和 Markdown。"
                if self.source == "books"
                else "请在 Zotero 中添加资料后刷新。"
            )
        self.filtered()

    def update_search(self):
        self.remote_keys.clear()
        self.search_timer.stop()
        if self.remote.isChecked() and self.query.text().strip():
            self.search_timer.start()
        self.filtered()

    def search_cloud(self):
        if self.remote.isChecked() and self.query.text().strip():
            self.searchRequested.emit(self.source, self.query.text().strip())

    def populate_filters(self):
        for combo, field, title in (
            (self.category, "categories", "全部分类"),
            (self.tags, "tags", "全部标签"),
        ):
            active = combo.currentText() if combo.currentIndex() > 0 else ""
            values = sorted(
                {v for w in self.library.works for v in getattr(w, field)},
                key=str.casefold,
            )
            combo.blockSignals(True)
            combo.clear()
            combo.addItem(title)
            combo.addItems(values)
            combo.setCurrentIndex(values.index(active) + 1 if active in values else 0)
            combo.setVisible(bool(values))
            combo.blockSignals(False)

    def filtered(self, *_):
        item = self.tree.currentItem()
        selected = item.data(0, ROLE) if item else ""
        terms = self.query.text().casefold().split()
        matches = []
        for work in self.library.works:
            if (
                self.category.currentIndex() > 0
                and self.category.currentText() not in work.categories
            ):
                continue
            if (
                self.tags.currentIndex() > 0
                and self.tags.currentText() not in work.tags
            ):
                continue
            if selected and not self.contains(work, selected):
                continue
            if terms and work.source_key not in self.remote_keys:
                text = " ".join(
                    (
                        work.title,
                        work.authors,
                        work.year,
                        work.doi,
                        work.notes,
                        work.abstract_en,
                        work.abstract_zh,
                        *work.tags,
                        *work.categories,
                        *(folder_path(self.library.folders, k) for k in work.folders),
                    )
                ).casefold()
                if not all(q in text for q in terms):
                    continue
            matches.append(work)
        self.table.blockSignals(True)
        self.table.setRowCount(len(matches))
        for row, work in enumerate(matches):
            categories = work.categories or tuple(
                folder_path(self.library.folders, k) for k in work.folders
            )
            for col, value in enumerate(
                [
                    work.title,
                    work.authors,
                    " · ".join(categories),
                    " · ".join(work.tags),
                ]
            ):
                cell = QTableWidgetItem(value or "—")
                cell.setToolTip(value)
                if col:
                    cell.setForeground(QColor("#57708e"))
                else:
                    cell.setData(ROLE, work)
                self.table.setItem(row, col, cell)
        self.table.blockSignals(False)
        self.table.setVisible(bool(matches))
        self.actions.setVisible(bool(matches))
        self.empty.setVisible(not matches)
        self.total.setText(f"  {len(matches)} 条")
        self.query.setEnabled(bool(self.library.works))
        self.call.setVisible(not self.library.works)
        if matches:
            self.table.selectRow(0)
        elif self.library.works:
            self.intro.setText("没有匹配的资料")
            self.help.setText("请尝试其他分类或关键词。")
        self.selection()

    def contains(self, work, selected):
        for current in work.folders:
            seen = set()
            while current in self.library.folders and current not in seen:
                if current == selected:
                    return True
                seen.add(current)
                current = self.library.folders[current][1]
        return False

    def current(self):
        item = self.table.item(self.table.currentRow(), 0)
        return item.data(ROLE) if item else None

    def selection(self):
        work = self.current()
        self.actions.setEnabled(bool(work) and not self.busy)
        if work:
            info = "  ·  ".join(
                filter(
                    None,
                    [
                        work.year,
                        work.doi,
                        work.path.suffix.upper()[1:]
                        if work.path
                        else f"{len(work.attachments)} 个 PDF 附件",
                        "含阅读笔记" if work.notes else "",
                        work.url,
                    ],
                )
            )
            self.details.setText(info[:200])
            self.read.setText(
                "阅读书籍"
                if work.kind == "book"
                else "阅读 PDF"
                if work.attachments
                else "暂无 PDF"
            )
            self.read.setEnabled(bool(work.path or work.attachments))
            self.read.setToolTip(
                ""
                if self.read.isEnabled()
                else "请在 Zotero 中添加 PDF 附件，再刷新文库。"
            )
        else:
            self.details.clear()

    def edit_work(self):
        work = self.current()
        if work and (fields := metadata(self, work)):
            self.settings.setValue(
                self.prefix + work.source_key, json.dumps(fields, ensure_ascii=False)
            )
            for key, value in fields.items():
                setattr(work, key, value)
            row = self.table.currentRow()
            self.populate_filters()
            self.filtered()
            if row < self.table.rowCount():
                self.table.selectRow(row)

    def share_work(self):
        work = self.current()
        if work:
            self.shareRequested.emit(work.payload())

    def open_work(self):
        work = self.current()
        if not work or self.busy:
            return
        if work.path:
            self.opened.emit(work.payload(work.path))
        elif work.attachments and self.api:
            options = work.attachments
            index = 0
            if len(options) > 1:
                names = [
                    f"{i + 1}  {v.filename or v.key}" for i, v in enumerate(options)
                ]
                chosen, ok = QInputDialog.getItem(
                    self, "选择附件", "PDF", names, 0, False
                )
                if not ok:
                    return
                index = names.index(chosen)
            api = self.api
            self.status.emit("正在打开 Zotero 中的 PDF 附件…")
            self.job(
                lambda _: api.attachment(options[index].key),
                lambda path: self.opened.emit(work.payload(path)),
            )
        else:
            self.status.emit(
                "这篇论文暂时没有 PDF 附件。请先在 Zotero 里添加或下载附件，再刷新文库。"
            )
