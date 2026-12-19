"""Small, entirely synthetic Zotero, bookshelf and PDF layout fixtures for Windows."""

from __future__ import annotations

import unittest
from contextlib import closing
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Event
from unittest.mock import Mock
from zipfile import ZipFile

import paper_layout
import pypdfium2 as pdf
from PySide6.QtWidgets import QApplication
from reader import Book
from reading import metadata
from shelves import scan
from zotero import LocalAPI, local_pdf


def paper(path):
    content = (
        b"0.1 0.38 0.9 rg 40 580 240 82 re f\n"
        b"0 0 0 rg BT /F1 19 Tf 40 735 Td (Spectroscopy of molecular crystals) Tj ET\n"
        b"BT /F1 12 Tf 40 700 Td (The Raman spectrum was measured at low temperature.) Tj ET\n"
    )
    objects = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R /Annots [6 0 R] >>",
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
        b"<< /Length %d >>\nstream\n" % len(content) + content + b"endstream",
        b"<< /Type /Annot /Subtype /Text /Rect [320 570 340 590] /Contents (Check the temperature) >>",
    ]
    data = b"%PDF-1.7\n"
    table = b"xref\n0 7\n0000000000 65535 f \n"
    for number, obj in enumerate(objects, 1):
        table += b"%010d 00000 n \n" % len(data)
        data += b"%d 0 obj\n" % number + obj + b"\nendobj\n"
    path.write_bytes(
        data
        + table
        + b"trailer\n<< /Size 7 /Root 1 0 R >>\nstartxref\n%d\n" % len(data)
        + b"%%EOF\n"
    )
    return path


def zotero_rows():
    return {
        "collections": [
            ("COLLECT1", {"name": "材料科学"}),
            ("COLLECT2", {"name": "晶体学", "parentCollection": "COLLECT1"}),
        ],
        "items": [
            (
                "COMMENT1",
                {
                    "itemType": "note",
                    "parentItem": "ARTICLE1",
                    "note": "<p>低温测量</p>",
                },
            ),
            (
                "ATTACH01",
                {
                    "itemType": "attachment",
                    "parentItem": "ARTICLE1",
                    "filename": "article.pdf",
                },
            ),
            (
                "ARTICLE1",
                {
                    "itemType": "journalArticle",
                    "title": "Spectroscopy of molecular crystals",
                    "creators": [{"firstName": "A.", "lastName": "Chen"}],
                    "date": "2025",
                    "collections": ["COLLECT2"],
                    "tags": [{"tag": "拉曼"}, {"tag": "光谱"}],
                    "abstractNote": "Low-temperature Raman spectra.",
                },
            ),
            (
                "ARTICLE2",
                {
                    "itemType": "journalArticle",
                    "title": "晶体生长中的界面现象",
                    "creators": [{"name": "王明"}],
                    "date": "2024",
                    "collections": ["COLLECT1"],
                    "tags": [{"tag": "精读"}],
                    "abstractNote": "相变过程与晶体生长动力学。",
                },
            ),
        ],
    }


def sample_library():
    rows = zotero_rows()
    api = LocalAPI(Event())
    api.server_id = "local-test"

    def page(resource, start):
        items = rows[resource]
        return [{"key": k, "data": v} for k, v in items[start : start + 2]], str(
            len(items)
        )

    api._page = Mock(side_effect=page)
    return api.load()


class ReadingTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.app = QApplication.instance() or QApplication([])

    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)

    def test_zotero_collection_and_attachment_across_pages(self):
        a, b = sample_library().works
        self.assertEqual(a.categories, ("材料科学 / 晶体学",))
        self.assertEqual(a.attachments[0].key, "ATTACH01")
        self.assertEqual(a.notes, "低温测量")
        self.assertEqual(a.tags, ("拉曼", "光谱"))
        self.assertIn("Raman", a.abstract_en)
        self.assertIn("相变", b.abstract_zh)
        path = self.root / "原文 01.pdf"
        path.touch()
        self.assertEqual(local_pdf(path.as_uri()), path)

    def test_books_are_local_even_when_sharing_metadata(self):
        folder = self.root / "私有目录"
        folder.mkdir()
        path = folder / "晶体学.epub"
        with ZipFile(path, "w") as z:
            z.writestr(
                "META-INF/container.xml",
                '<container><rootfile full-path="OPS/book.opf"/></container>',
            )
            z.writestr(
                "OPS/book.opf",
                '<package><manifest><item id="a" href="01.html" media-type="text/html"/></manifest><spine><itemref idref="a"/></spine></package>',
            )
            z.writestr(
                "OPS/01.html",
                "<html><head><title>ignored</title></head><body><p>本地内容</p><script>ignored()</script></body></html>",
            )
        (folder / "忽略.zip").touch()
        (work,) = scan(self.root, Event()).works
        self.assertEqual(Book(path).chapter(1), "本地内容")
        work.tags = ("精读",)
        work.categories = ("化学",)
        work.url = "https://example.org/book"
        data = metadata(work.payload(path))
        self.assertEqual(data["tags"], ["精读"])
        self.assertEqual(data["categories"], ["化学"])
        self.assertEqual(data["url"], work.url)
        for private in ["私有目录", "本地内容", "path", "notes"]:
            self.assertNotIn(private, str(data))

    def test_non_destructive_translation_and_overflow(self):
        path = paper(self.root / "source.pdf")
        original = path.read_bytes()
        with closing(pdf.PdfDocument(path)) as document:
            self.assertEqual(
                paper_layout.annotations(document)[0]["text"], "Check the temperature"
            )
            with closing(document[0]) as page:
                layout = paper_layout.read_layout(page)
                source = layout.segments()
                self.assertEqual(len(source), 2)
                values = ["分子晶体光谱", "测量了低温下的拉曼光谱。"]
                result = paper_layout.compose(page, layout, values)
                self.assertEqual(result.overflow, [])
                self.assertEqual(len(result.inserts), 2)
                self.assertEqual(paper_layout.read_layout(page).segments(), source)
            with self.assertRaises(OSError):
                paper_layout.export_pdf(document, {1: (source, values)}, path)
            target = self.root / "译本.pdf"
            values[1] *= 60
            paper_layout.export_pdf(document, {1: (source, values)}, target)
        self.assertEqual(path.read_bytes(), original)
        with closing(pdf.PdfDocument(target)) as exported:
            self.assertGreater(len(exported), 1)
            with closing(exported[0]) as page:
                self.assertEqual(page.get_size(), (612, 792))
