"""One native reading surface for local books, papers and bilingual PDF proofs."""

from __future__ import annotations

import posixpath
from contextlib import closing
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import unquote
from xml.etree import ElementTree as Xml
from zipfile import ZipFile

import paper_layout as layout
import pypdfium2 as pdf
from PySide6.QtCore import Qt, QTimer, Signal
from PySide6.QtGui import QKeySequence, QPainter, QPixmap, QShortcut
from PySide6.QtWidgets import (
    QFileDialog,
    QHBoxLayout,
    QLabel,
    QMessageBox,
    QScrollArea,
    QSpinBox,
    QStackedWidget,
    QTextBrowser,
    QVBoxLayout,
    QWidget,
)
from widgets import button, label


class SafeText(QTextBrowser):
    """Local text only. Markdown references can never read disk or network resources."""

    def __init__(self):
        super().__init__()
        self.setOpenLinks(False)
        self.setOpenExternalLinks(False)
        self.setObjectName("paperText")

    def loadResource(self, kind, url):
        return None


class Chapter(HTMLParser):
    def __init__(self):
        super().__init__()
        self.output = []
        self.skip = 0

    def handle_starttag(self, tag, attrs):
        if tag in {"script", "style", "head", "svg"}:
            self.skip += 1
        elif tag in {"p", "li", "div", "br", "h1", "h2", "h3", "h4"}:
            self.output.append("\n")

    def handle_endtag(self, tag):
        if tag in {"script", "style", "head", "svg"}:
            self.skip = max(0, self.skip - 1)

    def handle_data(self, data):
        if not self.skip:
            self.output.append(data)


class Book:
    """Read EPUB chapters in spine order without extracting files or executing HTML."""

    def __init__(self, path: Path):
        self.path = path
        self.parts = []
        if path.suffix.lower() == ".epub":
            with ZipFile(path) as z:
                root = Xml.fromstring(self.read(z, "META-INF/container.xml")).find(
                    ".//{*}rootfile"
                )
                if root is None:
                    raise ValueError("无效的 EPUB")
                opf = root.attrib["full-path"]
                package = Xml.fromstring(self.read(z, opf))
                names = {
                    item.get("id"): item.get("href")
                    for item in package.findall(".//{*}manifest/{*}item")
                    if item.get("media-type") in {"application/xhtml+xml", "text/html"}
                }
                for item in package.findall(".//{*}spine/{*}itemref"):
                    href = names.get(item.get("idref"))
                    if href:
                        self.parts.append(
                            posixpath.normpath(
                                posixpath.join(
                                    posixpath.dirname(opf), unquote(href.split("#")[0])
                                )
                            )
                        )
        else:
            if path.stat().st_size > 24 * 1024 * 1024:
                raise ValueError("文本书超过 24 MiB")
            content = path.read_text(encoding="utf-8-sig")
            self.parts = [content[i : i + 16000] for i in range(0, len(content), 16000)]
        if not self.parts:
            raise ValueError("书籍没有可阅读的章节")

    @staticmethod
    def read(z, name):
        if z.getinfo(name).file_size > 4 * 1024 * 1024:
            raise ValueError("单章过大")
        return z.read(name)

    def chapter(self, page):
        item = self.parts[page - 1]
        if self.path.suffix.lower() != ".epub":
            return item
        parser = Chapter()
        with ZipFile(self.path) as z:
            parser.feed(self.read(z, item).decode("utf-8-sig", "replace"))
        parser.close()
        return "\n\n".join(
            line.strip() for line in "".join(parser.output).splitlines() if line.strip()
        )


class Pane(QWidget):
    def __init__(self, title):
        super().__init__()
        col = QVBoxLayout(self)
        col.setContentsMargins(0, 0, 0, 0)
        col.setSpacing(6)
        self.title = label(title, "paperCaption")
        col.addWidget(self.title)
        self.pages = QStackedWidget()
        self.scroll = QScrollArea()
        self.scroll.setObjectName("paperScroll")
        self.scroll.setAlignment(
            Qt.AlignmentFlag.AlignHCenter | Qt.AlignmentFlag.AlignTop
        )
        self.image = QLabel()
        self.scroll.setWidget(self.image)
        self.text = SafeText()
        self.pages.addWidget(self.scroll)
        self.pages.addWidget(self.text)
        col.addWidget(self.pages, 1)

    def pixels(self, pixmap, width):
        self.pages.setCurrentIndex(0)
        self.image.setPixmap(pixmap)
        self.image.setScaledContents(True)
        self.image.resize(width, round(width * pixmap.height() / pixmap.width()))

    def plain(self, text):
        self.pages.setCurrentIndex(1)
        self.text.setPlainText(text)


class Reader(QWidget):
    pageChanged = Signal(int)
    error = Signal(str)

    def __init__(self, parent=None):
        super().__init__(parent)
        self.doc = None
        self.book = None
        self.path = None
        self.page_number = 0
        self.page_count = 0
        self.zoom = 1.0
        self.translations = {}
        self.page_layout = None
        self._linking = False
        self.is_paper = False
        self.resize_timer = QTimer(self, interval=100, singleShot=True)
        self.resize_timer.timeout.connect(self.render)
        col = QVBoxLayout(self)
        col.setContentsMargins(0, 0, 0, 0)
        controls = QHBoxLayout()
        controls.setSpacing(6)
        self.prev = button("上一页", lambda: self.go_to_page(self.page_number - 1))
        self.next = button("下一页", lambda: self.go_to_page(self.page_number + 1))
        self.page = QSpinBox()
        self.page.setKeyboardTracking(False)
        self.page.valueChanged.connect(self.go_to_page)
        self.count = label("/ 0", "subtle")
        self.smaller = button("−", lambda: self.scale(-0.2))
        self.smaller.setToolTip("缩小")
        self.bigger = button("＋", lambda: self.scale(0.2))
        self.bigger.setToolTip("放大")
        self.fit = button("适宽", self.fit_width)
        self.dual = button("双栏", self.render)
        self.dual.setCheckable(True)
        self.plain_view = button("文本", self.render)
        self.plain_view.setCheckable(True)
        self.export = button("另存译本", self.save)
        for w in (self.prev, self.page, self.count, self.next):
            controls.addWidget(w)
        controls.addStretch()
        for w in (
            self.smaller,
            self.fit,
            self.bigger,
            self.dual,
            self.plain_view,
            self.export,
        ):
            controls.addWidget(w)
        col.addLayout(controls)
        spread = QHBoxLayout()
        spread.setSpacing(12)
        self.left = Pane("原文")
        self.right = Pane("中文译文")
        spread.addWidget(self.left, 1)
        spread.addWidget(self.right, 1)
        col.addLayout(spread, 1)
        self.hint = label("", "subtle", True)
        col.addWidget(self.hint)
        for pane, other in ((self.left, self.right), (self.right, self.left)):
            for axis in ("verticalScrollBar", "horizontalScrollBar"):
                a, b = getattr(pane.scroll, axis)(), getattr(other.scroll, axis)()
                a.valueChanged.connect(lambda v, a=a, b=b: self.sync(a, b, v))
            a, b = pane.text.verticalScrollBar(), other.text.verticalScrollBar()
            a.valueChanged.connect(lambda v, a=a, b=b: self.sync(a, b, v))
        for key, step in (("Ctrl+Right", 1), ("Ctrl+Left", -1)):
            QShortcut(
                QKeySequence(key),
                self,
                activated=lambda step=step: self.go_to_page(self.page_number + step),
            )

    def sync(self, a, b, v):
        if self._linking or not self.right.isVisible():
            return
        self._linking = True
        b.setValue(round(v * b.maximum() / max(1, a.maximum())))
        self._linking = False

    def scale(self, delta):
        self.zoom = min(3, max(0.6, self.zoom + delta))
        self.fit.setText(f"{self.zoom:.0%}" if abs(self.zoom - 1) > 0.01 else "适宽")
        self.render()

    def fit_width(self):
        self.zoom = 1.0
        self.scale(0)

    def open_document(self, path, kind):
        self.close_pdf()
        self.path = Path(path)
        self.is_paper = kind == "paper"
        try:
            if self.path.suffix.lower() == ".pdf":
                self.doc = pdf.PdfDocument(self.path)
                self.page_count = len(self.doc)
                if not self.page_count:
                    raise ValueError("文档为空")
            else:
                self.book = Book(self.path)
                self.page_count = len(self.book.parts)
            self.count.setText(f"/ {self.page_count}")
            self.page.blockSignals(True)
            self.page.setRange(1, self.page_count)
            self.page.blockSignals(False)
            self.plain_view.setChecked(False)
            self.dual.setChecked(self.is_paper)
            self.dual.setVisible(self.is_paper)
            self.export.setVisible(self.is_paper)
            self.plain_view.setVisible(self.doc is not None)
            self.left.title.setText("英文原文" if self.is_paper else "书籍正文")
            self.right.setVisible(self.is_paper)
            self.fit.setText("适宽")
            self.zoom = 1.0
            self.go_to_page(1)
        except Exception:
            self.close_pdf()
            raise

    def close_pdf(self):
        self.resize_timer.stop()
        if self.doc is not None:
            self.doc.close()
        self.path = self.book = self.doc = self.page_layout = None
        self.translations.clear()
        self.page_count = self.page_number = 0
        for pane in (self.left, self.right):
            pane.image.clear()
            pane.text.clear()

    def go_to_page(self, n):
        if not 1 <= n <= self.page_count or self.page_number == n:
            return
        self.page_number = n
        self.page_layout = None
        self.page.blockSignals(True)
        self.page.setValue(n)
        self.page.blockSignals(False)
        self.prev.setEnabled(n > 1)
        self.next.setEnabled(n < self.page_count)
        for pane in (self.left, self.right):
            pane.scroll.verticalScrollBar().setValue(0)
        self.render()
        self.pageChanged.emit(n)

    def segments(self, page):
        if self.doc is None or not 1 <= page <= self.page_count:
            raise ValueError("无效页码")
        if self.page_number == page and self.page_layout:
            return self.page_layout.segments()
        with closing(self.doc[page - 1]) as p:
            result = layout.read_layout(p)
        if page == self.page_number:
            self.page_layout = result
        return result.segments()

    def set_translation(self, page, source, translated):
        if source != self.segments(page) or len(source) != len(translated):
            raise ValueError("译文与本地原文不一致")
        self.translations[page] = (source, translated)
        self.export.setEnabled(any(src for src, _ in self.translations.values()))
        if page == self.page_number:
            self.render()

    def resizeEvent(self, event):
        super().resizeEvent(event)
        self.resize_timer.start()

    def render(self):
        if not self.page_number:
            return
        try:
            self._render()
        except Exception:
            self.left.plain("这一页无法显示。请确认文件完整或尝试其他页面。")
            self.right.plain("")
            self.error.emit("无法显示此页，原件未更改。")

    def _render(self):
        n = self.page_number
        self.hint.clear()
        self.export.setEnabled(any(src for src, _ in self.translations.values()))
        dual = self.dual.isChecked()
        self.right.setVisible(dual)
        px = max(12, round(16 * self.zoom))
        for pane in (self.left, self.right):
            pane.text.setStyleSheet(f"font-size:{px}px;")
        if self.book:
            self.left.plain(self.book.chapter(n))
            return
        width = max(160, int((self.width() / (2 if dual else 1) - 30) * self.zoom))
        translated = self.translations.get(n)
        source = (
            self.segments(n) if self.is_paper or self.plain_view.isChecked() else []
        )
        with closing(self.doc[n - 1]) as page:
            if self.plain_view.isChecked():
                self.left.plain(
                    "\n\n".join(source) if self.is_paper else self.raw_text(page)
                )
            else:
                scale = min(4.0, max(1.0, width * 1.7 / page.get_width()))
                self.left.pixels(QPixmap.fromImage(layout.raster(page, scale)), width)
            if not dual:
                return
            self.right.title.setText("中文译文")
            if not source:
                self.right.plain(
                    "这一页没有可提取的英文文本。扫描页、图像与公式按原图保留。"
                )
            elif not translated:
                self.right.plain(
                    "点击「翻译全文」开始逐句翻译。\n\n译文会尽量沿用原文位置，完成后自动生成中文摘要。"
                )
            elif self.plain_view.isChecked():
                self.right.plain("\n\n".join(translated[1]))
            else:
                composition = layout.compose(
                    page, self.page_layout, translated[1], scale
                )
                pix = QPixmap(composition.image.size())
                pix.fill(Qt.GlobalColor.white)
                painter = QPainter(pix)
                try:
                    painter.scale(
                        pix.width() / self.page_layout.size.width(),
                        pix.height() / self.page_layout.size.height(),
                    )
                    composition.draw(painter, self.page_layout)
                finally:
                    painter.end()
                self.right.pixels(pix, width)
                if composition.overflow:
                    self.hint.setText(
                        f"有 {len(composition.overflow)} 段无法原位放下。切换「文本」查看完整译文，导出时附在本页之后。"
                    )
                    self.right.title.setText(
                        f"中文译文   ·   {len(composition.overflow)} 段见文本"
                    )

    def raw_text(self, page):
        with closing(page.get_textpage()) as tp:
            return tp.get_text_bounded()

    def save(self):
        if not self.translations:
            return
        if len(self.translations) < self.page_count:
            if (
                QMessageBox.question(
                    self, "部分译文", "尚未翻译的页面会保留原文。仍要另存吗？"
                )
                != QMessageBox.StandardButton.Yes
            ):
                return
        filename, _ = QFileDialog.getSaveFileName(
            self,
            "另存中文译本",
            str(self.path.with_name(self.path.stem + " - 中文.pdf")),
            "PDF (*.pdf)",
        )
        if filename and self.doc:
            try:
                layout.export_pdf(self.doc, self.translations, Path(filename))
                self.hint.setText("已另存中文译本，原件保持不变。")
            except Exception:
                self.error.emit("未能写入，请选用新的 PDF 文件名，并确认目录可写。")
