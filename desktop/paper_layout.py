"""PDF point geometry, non-destructive text replacement and annotation import.

PDFium handles are confined to the GUI thread. Cached layouts own no PDF handles.
"""

from __future__ import annotations

import ctypes as C
import math
import re
from contextlib import closing
from dataclasses import dataclass
from pathlib import Path

import pypdfium2 as pdf
import pypdfium2.raw as raw
from PySide6.QtCore import QFile, QIODevice, QMarginsF, QPointF, QRectF, QSizeF
from PySide6.QtGui import (
    QColor,
    QFont,
    QImage,
    QPageLayout,
    QPageSize,
    QPainter,
    QPdfWriter,
    QTextLayout,
    QTextOption,
)

# Use sub-points for accurate type sizes independent of the monitor/printer DPI.
UNITS = 4
MAX_PIXELS = 10_000_000


@dataclass
class Block:
    text: str
    box: QRectF
    size: float
    bold: bool
    color: QColor
    indices: list[int]
    safe: bool


@dataclass
class Layout:
    size: QSizeF
    blocks: list[Block]

    def segments(self):
        return [block.text for block in self.blocks]


def _rect(coords, bounds, rotation):
    """Convert PDF coordinates to the cropped, rotated, top-left page."""
    l, b, r, t = coords
    x, y, end, top = bounds
    if rotation == 90:
        return QRectF(b - y, l - x, t - b, r - l)
    if rotation == 180:
        return QRectF(end - r, b - y, r - l, t - b)
    if rotation == 270:
        return QRectF(top - t, end - r, t - b, r - l)
    return QRectF(l - x, top - t, r - l, t - b)


def _line(tp, glyphs):
    first = glyphs[0][0]
    color = [C.c_uint(0) for _ in range(4)]
    raw.FPDFText_GetFillColor(tp, first, *color)
    box = QRectF()
    chars = []
    for _, char, rect in glyphs:
        if box.isValid() and rect.left() - box.right() > box.height() * 0.30:
            chars.append(" ")
        chars.append(char)
        box = box.united(rect)
    text = "".join(chars)
    font_size = raw.FPDFText_GetFontSize(tp, first)
    # Subset fonts and object matrices sometimes report a nominal size of 1.
    size = max(box.height(), min(font_size, box.height() * 1.5))
    return Block(
        text,
        box,
        size,
        raw.FPDFText_GetFontWeight(tp, first) >= 600,
        QColor(*(c.value for c in color)),
        [g[0] for g in glyphs],
        not re.search(r"[=∑∫√≥≤±≈→∇∏∞∂]|[\u0370-\u03ff].*[+\-×/]", text),
    )


def _lines(page, tp):
    bounds = page.get_bbox()
    rotation = page.get_rotation()
    glyphs = []
    if tp.count_chars() > 100_000:
        raise ValueError("此页文字过多，无法安全排版。")
    for i in range(tp.count_chars()):
        code = raw.FPDFText_GetUnicode(tp, i)
        char = chr(code) if 0 < code <= 0x10FFFF else ""
        if char and char not in "\r\n" and char.isspace():
            # PDFium inserts spaces between words, columns and even pages.
            if glyphs:
                glyphs[-1][1] += " "
            continue
        rect = (
            _rect(tp.get_charbox(i), bounds, rotation)
            if char.isprintable()
            else QRectF()
        )
        if glyphs:
            last = glyphs[-1][2]
            em = max(last.height(), rect.height(), 1)
            if (
                not rect.isValid()
                or abs(last.center().y() - rect.center().y()) > em * 0.78
                or rect.left() - last.right() > max(7, 1.2 * em)
                or rect.left() < last.left() - em * 0.4
            ):
                yield _line(tp, glyphs)
                glyphs = []
        if rect.isValid():
            glyphs.append([i, char, rect])
    if glyphs:
        yield _line(tp, glyphs)


def _paragraphs(lines):
    """Join baseline neighbours within each column, never across a gutter."""
    blocks = []
    for line in lines:
        line.text = " ".join(line.text.split())
        if not line.text or not re.search(r"[^\W\d_]", line.text):
            continue  # retain page numbers, measured values and ornaments
        if not re.search("[A-Za-z]{2}", line.text) and len(line.text) < 4:
            continue
        em = line.size
        for prev in reversed(blocks[-8:]):
            gap = line.box.top() - prev.box.bottom()
            if (
                prev.safe
                and line.safe
                and prev.bold == line.bold
                and abs(prev.size - em) < em * 0.23
                and abs(prev.box.left() - line.box.left()) < em * 0.9
                and prev.box.width() > em * 5
                and -0.1 * em < gap < em * 0.85
                and len(prev.text) + len(line.text) < 2000
            ):
                if re.search(r"[a-z]{2}-$", prev.text) and line.text[0].islower():
                    prev.text = prev.text[:-1] + line.text
                else:
                    prev.text += " " + line.text
                prev.indices.extend(line.indices)
                prev.box = prev.box.united(line.box)
                break
        else:
            blocks.append(line)
    return blocks


def read_layout(page) -> Layout:
    size = QSizeF(*page.get_size())
    if not all(math.isfinite(n) and 0 < n <= 14400 for n in page.get_size()):
        raise ValueError("无法读取 PDF 页面的尺寸。")
    with closing(page.get_textpage()) as tp:
        blocks = _paragraphs(_lines(page, tp))
    return Layout(size, blocks)


def _typeset(value, width, px, bold=False, height=math.inf):
    font = QFont("Microsoft YaHei UI")
    font.setPixelSize(px)
    font.setBold(bold)
    text = QTextLayout(value, font)
    option = QTextOption()
    option.setWrapMode(QTextOption.WrapMode.WrapAtWordBoundaryOrAnywhere)
    text.setTextOption(option)
    text.beginLayout()
    used = 0
    try:
        while (line := text.createLine()).isValid():
            line.setLineWidth(width)
            line.setPosition(QPointF(0, used))
            used += line.height()
            if used > height or line.naturalTextWidth() > width + 1:
                return None
        return text
    finally:
        text.endLayout()


def _fit(block, translated):
    if not block.safe or not translated.strip() or block.size > 256:
        return None
    hi = max(1, round(block.size * UNITS))
    lo = max(round(hi * 0.67), min(hi, 28))
    height = (block.box.height() + block.size * 0.52) * UNITS
    best = None
    while lo <= hi:
        mid = (lo + hi) // 2
        text = _typeset(
            " ".join(translated.split()),
            block.box.width() * UNITS,
            mid,
            block.bold,
            height,
        )
        if text is not None:
            best = text
            lo = mid + 1
        else:
            hi = mid - 1
    return best


def _objects(page, blocks, candidates):
    """Only hide whole PDF text objects owned entirely by replaced paragraphs.

    A single PDF object can span translated prose, a formula and a table value.
    In such a case keep the entire object and use the parallel text view.
    """
    ids = {i: n for n in candidates for i in blocks[n].indices}
    owners = {}
    handles = {}
    blocked = set()
    with closing(page.get_textpage()) as tp:
        for i in range(tp.count_chars()):
            code = raw.FPDFText_GetUnicode(tp, i)
            if not code or code > 0x10FFFF or chr(code).isspace():
                continue
            obj = raw.FPDFText_GetTextObject(tp, i)
            owner = ids.get(i)
            if not obj:
                blocked.add(owner)
                continue
            key = C.cast(obj, C.c_void_p).value
            handles[key] = obj
            owners.setdefault(key, set()).add(owner)
    blocked.add(None)
    # Propagate conflicts through shared objects until all groups are atomic.
    while True:
        count = len(blocked)
        for group in owners.values():
            if group & blocked:
                blocked.update(group)
        if len(blocked) == count:
            break
    for n in blocked:
        candidates.pop(n, None)
    return [handles[k] for k, group in owners.items() if not group & blocked]


def raster(page, scale):
    width, height = page.get_size()
    scale = min(
        scale, (MAX_PIXELS / (width * height)) ** 0.5, 8192 / max(width, height)
    )
    with closing(
        page.render(
            scale=scale, draw_annots=True, force_bitmap_format=raw.FPDFBitmap_BGR
        )
    ) as bitmap:
        # Never keep a view of a PDFium buffer after closing its bitmap.
        return QImage(
            bitmap.buffer,
            bitmap.width,
            bitmap.height,
            bitmap.stride,
            QImage.Format.Format_BGR888,
        ).copy()


@dataclass
class Composition:
    image: QImage
    inserts: dict[int, QTextLayout]
    overflow: list[int]

    def draw(self, painter, layout):
        painter.drawImage(QRectF(QPointF(), layout.size), self.image)
        painter.save()
        painter.scale(1 / UNITS, 1 / UNITS)
        for n, text in self.inserts.items():
            block = layout.blocks[n]
            painter.setPen(block.color)
            y = block.box.center().y() * UNITS - text.boundingRect().height() / 2
            text.draw(painter, QPointF(block.box.x() * UNITS, y))
        painter.restore()


def compose(page, layout, values, scale=2.5) -> Composition:
    if len(values) != len(layout.blocks):
        raise ValueError("译文段数与原文不一致。")
    inserts = {}
    for n, (block, value) in enumerate(zip(layout.blocks, values)):
        if block.text != value and (text := _fit(block, value)) is not None:
            inserts[n] = text
    objects = _objects(page, layout.blocks, inserts) if inserts else []
    hidden = []
    try:
        for obj in objects:
            if not raw.FPDFPageObj_SetIsActive(obj, False):
                raise ValueError("无法分离原文和插图。")
            hidden.append(obj)
        image = raster(page, scale)
    finally:
        for obj in hidden:
            raw.FPDFPageObj_SetIsActive(obj, True)
    overflow = [
        n
        for n, block in enumerate(layout.blocks)
        if n not in inserts and values[n] != block.text
    ]
    return Composition(image, inserts, overflow)


def _appendix(writer, painter, number, layout, values, overflow):
    """Never discard or clip a translation that did not fit the source column."""
    if not overflow:
        return
    writer.setPageSize(QPageSize(QPageSize.PageSizeId.A4))
    y = float("inf")
    for n in overflow:
        for line_text, size, color in (
            (f"第 {n + 1} 段   ·   {layout.blocks[n].text}", 10, "#56708c"),
            (values[n], 12, "#172b46"),
        ):
            text = _typeset(" ".join(line_text.split()), 495 * UNITS, size * UNITS)
            for i in range(text.lineCount()):
                line = text.lineAt(i)
                if y + line.height() > 790 * UNITS:
                    if not writer.newPage():
                        raise OSError("无法写入补充译文。")
                    painter.setPen(QColor("#245ee7"))
                    font = QFont("Microsoft YaHei UI")
                    font.setPixelSize(14 * UNITS)
                    font.setBold(True)
                    painter.setFont(font)
                    painter.drawText(
                        QPointF(50 * UNITS, 60 * UNITS),
                        f"原文第 {number} 页   /   补充译文",
                    )
                    y = 85 * UNITS
                painter.setPen(QColor(color))
                line.draw(painter, QPointF(50 * UNITS, y) - line.position())
                y += line.height()
            y += 10 * UNITS


def export_pdf(document, translations, output: Path):
    """Create a new PDF. Never replace any file, even through links or aliases."""
    if not translations:
        raise ValueError("请先翻译论文。")
    target = QFile(str(output))
    if not target.open(
        QIODevice.OpenModeFlag.WriteOnly | QIODevice.OpenModeFlag.NewOnly
    ):
        raise OSError("无法新建文件。请选择可写目录和未使用的文件名。")
    try:
        writer = QPdfWriter(target)
        writer.setResolution(72 * UNITS)
        writer.setCreator("Personal OS")
        writer.setPageMargins(QMarginsF(), QPageLayout.Unit.Point)
        painter = QPainter()
        try:
            for number in range(1, len(document) + 1):
                with closing(document[number - 1]) as page:
                    layout = read_layout(page)
                    source, values = translations.get(number, (None, layout.segments()))
                    if source is not None and source != layout.segments():
                        raise ValueError(f"第 {number} 页原文已变更。")
                    composition = compose(page, layout, values)
                writer.setPageSize(
                    QPageSize(
                        layout.size,
                        QPageSize.Unit.Point,
                        "",
                        QPageSize.SizeMatchPolicy.ExactMatch,
                    )
                )
                if not (
                    writer.newPage() if painter.isActive() else painter.begin(writer)
                ):
                    raise OSError("无法写入 PDF。")
                painter.save()
                painter.scale(UNITS, UNITS)
                composition.draw(painter, layout)
                painter.restore()
                _appendix(writer, painter, number, layout, values, composition.overflow)
        finally:
            if painter.isActive():
                painter.end()
        del writer
        if not target.flush() or target.error() != QFile.FileError.NoError:
            raise OSError("写入失败，请检查可用空间。")
    except Exception:
        target.remove()
        raise
    finally:
        target.close()


def _comment(annot):
    length = raw.FPDFAnnot_GetStringValue(annot, b"Contents", None, 0)
    if length < 2 or length > 2_000_000:
        return ""
    buffer = (C.c_ushort * ((length + 1) // 2))()
    raw.FPDFAnnot_GetStringValue(annot, b"Contents", buffer, length)
    return bytes(buffer).decode("utf-16-le", "replace").rstrip("\0").strip()


def _quote(annot, tp):
    parts = []
    for i in range(raw.FPDFAnnot_CountAttachmentPoints(annot)):
        quad = raw.FS_QUADPOINTSF()
        if raw.FPDFAnnot_GetAttachmentPoints(annot, i, quad):
            xs = [quad.x1, quad.x2, quad.x3, quad.x4]
            ys = [quad.y1, quad.y2, quad.y3, quad.y4]
            parts.append(tp.get_text_bounded(min(xs), min(ys), max(xs), max(ys)))
    if not parts:
        rect = raw.FS_RECTF()
        if raw.FPDFAnnot_GetRect(annot, rect):
            parts.append(
                tp.get_text_bounded(rect.left, rect.bottom, rect.right, rect.top)
            )
    return " ".join(" ".join(parts).split())


def annotations(document) -> list[dict]:
    markup = {
        raw.FPDF_ANNOT_HIGHLIGHT: "高亮",
        raw.FPDF_ANNOT_UNDERLINE: "下划线",
        raw.FPDF_ANNOT_STRIKEOUT: "删除线",
        raw.FPDF_ANNOT_SQUIGGLY: "波浪线",
    }
    kinds = {
        **markup,
        raw.FPDF_ANNOT_TEXT: "便签",
        raw.FPDF_ANNOT_FREETEXT: "文本",
        raw.FPDF_ANNOT_INK: "手写",
    }
    result = []
    for n in range(len(document)):
        with closing(document[n]) as page, closing(page.get_textpage()) as tp:
            for i in range(raw.FPDFPage_GetAnnotCount(page)):
                annot = raw.FPDFPage_GetAnnot(page, i)
                if not annot:
                    continue
                try:
                    subtype = raw.FPDFAnnot_GetSubtype(annot)
                    if subtype not in kinds:
                        continue
                    text = _comment(annot)
                    quote = _quote(annot, tp) if subtype in markup else ""
                    if text or quote:
                        result.append(
                            dict(
                                page=n + 1, kind=kinds[subtype], text=text, quote=quote
                            )
                        )
                finally:
                    raw.FPDFPage_CloseAnnot(annot)
    return result


def extract_annotations(path: Path) -> list[dict]:
    with closing(pdf.PdfDocument(path)) as document:
        return annotations(document)
