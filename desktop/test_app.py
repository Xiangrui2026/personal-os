"""Exercise the actual web build in Qt, against a temporary all-local HTTP fixture."""

from __future__ import annotations

import base64
import errno
import json
import os
import sys
import tempfile
import threading
import time
import unittest
from datetime import datetime
from http.client import HTTPConnection
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from unittest.mock import Mock, patch
from urllib.parse import urlparse

import vault
from bridge import SITE, same_origin, save_draft
from main import Window, profile_for
from PySide6.QtCore import QCoreApplication, QEvent, QPoint, QSettings, Qt, QTimer, QUrl
from PySide6.QtTest import QTest
from PySide6.QtWidgets import QApplication
from widgets import STYLE, Dates, Preview, VaultDialog
from workspace import Preferences

DIST = Path(__file__).resolve().parents[1] / "web" / "dist"
DAY = datetime.now(vault.ZONE).date().isoformat()


PAPER_ID = "b" * 32
PAPER = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="
)


class Fixture(SimpleHTTPRequestHandler):
    received = b""
    logged_in = False
    summary_calls = 0
    reading = {}
    attachment = None
    account = "temporary"

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(DIST), **kwargs)

    def log_message(self, *_):
        pass

    def respond(self, payload, status=200):
        data = json.dumps(payload).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        path = urlparse(self.path).path
        if not path.startswith("/api/"):
            return super().do_GET()
        if not self.logged_in:
            return self.respond({}, 401)
        if path.startswith("/api/users/0/") and self.attachment:
            from test_reading import zotero_rows

            if self.headers.get("Zotero-API-Version") != "3":
                return self.respond({}, 400)
            resource = path.removeprefix("/api/users/0/")
            if resource == "items/ATTACH01/file/view/url":
                body = self.attachment.as_uri().encode()
                mime = "text/plain"
            else:
                rows = zotero_rows()[resource]
                body = json.dumps([{"key": k, "data": v} for k, v in rows]).encode()
                mime = "application/json"
            self.send_response(200)
            self.send_header("Zotero-Server-ID", "fixture")
            self.send_header("Content-Type", mime)
            self.send_header("Content-Length", str(len(body)))
            if mime == "application/json":
                self.send_header("Total-Results", str(len(rows)))
            self.end_headers()
            self.wfile.write(body)
            return
        if path == "/api/library":
            return self.respond({"items": [self.reading] if self.reading else []})
        if path == f"/api/library/{PAPER_ID}":
            return self.respond(self.reading)
        if path == "/api/settings":
            return self.respond(
                {
                    "configured": False,
                    "config": {"autoSort": False, "autoReview": False},
                }
            )
        if path == "/api/drafts":
            doc = {
                "id": PAPER_ID,
                "mime": "image/png",
                "created": 1797398400000,
                "size": len(PAPER),
                "pages": [
                    {
                        "page": 1,
                        "version": 1,
                        "markdown": None,
                        "error": None,
                        "ideas": [],
                    }
                ],
            }
            return self.respond(
                {"date": DAY, "history": [], "drafts": [doc] if self.received else []}
            )
        if path in (
            f"/api/drafts/{PAPER_ID}/original",
            f"/api/drafts/{PAPER_ID}/pages/1",
        ):
            self.send_response(200)
            self.send_header("Content-Type", "image/png")
            if path.endswith("/original"):
                self.send_header(
                    "Content-Disposition", 'attachment; filename="draft.png"'
                )
            self.send_header("Content-Length", str(len(self.received)))
            self.end_headers()
            self.wfile.write(self.received)
            return
        if path == "/api/board":
            data = {"account": self.account, "version": 1}
            if "since=1" not in self.path:
                data["name"] = "测试"
                data["board"] = {
                    "goals": [],
                    "groups": [{"id": "g", "title": "练习", "goal": None}],
                    "tasks": [
                        {
                            "id": "a",
                            "title": "早读",
                            "done": False,
                            "finished": None,
                            "group": "g",
                            "deadline": DAY,
                        }
                    ],
                    "plans": [
                        {"task": "a", "date": DAY, "time": "08:00", "stop": "08:30"}
                    ],
                    "ideas": [{"id": "one", "created": 1797398400000, "body": "原文"}],
                    "diary": [{"date": DAY, "topic": "心情", "body": "正文 $x^2$"}],
                    "logs": [],
                    "choices": [],
                    "habits": [],
                    "ticks": [],
                    "topics": [],
                    "templates": {},
                }
            return self.respond(data)
        record = {
            "key": "day:" + DAY,
            "body": "今日复盘",
            "extra": "附注",
            "created": 1797398400000,
        }
        if path == "/api/daily":
            return self.respond({"report": record, "material": "日记"})
        if path == "/api/reviews":
            return self.respond([record])
        return self.respond({}, 404)

    def do_POST(self):
        raw = self.rfile.read(int(self.headers["Content-Length"]))
        if self.path == "/api/drafts?date=" + DAY:
            if not self.logged_in or self.headers.get("X-Personal-OS") != self.account:
                return self.respond({}, 401)
            type(self).received = raw
            return self.respond(
                {"id": PAPER_ID, "pages": 1, "date": DAY, "duplicate": False}, 201
            )
        data = json.loads(raw)
        if self.path.startswith("/api/library"):
            if not self.logged_in or self.headers.get("X-Personal-OS") != self.account:
                return self.respond({}, 401)
            if self.path == "/api/library":
                type(self).reading = {**data, "id": PAPER_ID, "notes": []}
                return self.respond(self.reading, 201)
            if self.path == f"/api/library/{PAPER_ID}/notes":
                self.reading["notes"].append(data)
                return self.respond(self.reading)
            if self.headers.get("Accept") != "text/event-stream":
                return self.respond({}, 406)
            if self.path == f"/api/library/{PAPER_ID}/translate":
                result = {
                    "source": data["source"],
                    "translated": ["分子晶体光谱", "测量了低温下的拉曼光谱。"],
                }
            elif self.path == f"/api/library/{PAPER_ID}/summary":
                self.reading.update(
                    document=data["document"],
                    summary="这项研究通过低温拉曼光谱分析分子晶体。",
                )
                result = self.reading
            else:
                return self.respond({}, 404)
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream")
            self.end_headers()
            for event in [
                {"type": "stage", "label": "正在翻译"},
                {"type": "thinking", "bytes": 512},
                {"type": "delta", "text": "晶体"},
                {"type": "done", "value": result},
            ]:
                self.wfile.write(
                    ("data: " + json.dumps(event, ensure_ascii=False) + "\n\n").encode()
                )
                self.wfile.flush()
            return
        if (
            self.path == "/api/summary"
            and self.logged_in
            and self.headers.get("X-Personal-OS") == self.account
        ):
            if data != {"id": "one", "prompt": "测验总结"}:
                return self.respond({}, 400)
            type(self).summary_calls += 1
            if self.headers.get("Accept") != "text/event-stream":
                return self.respond({}, 406)
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream")
            self.end_headers()
            for event in [
                {"type": "delta", "text": "已总"},
                {"type": "delta", "text": "结"},
                {
                    "type": "done",
                    "value": {"original": "原始 $x$", "summary": "已总结"},
                },
            ]:
                self.wfile.write(
                    ("data: " + json.dumps(event, ensure_ascii=False) + "\n\n").encode()
                )
                self.wfile.flush()
            return
        return self.respond({}, 401)


class DesktopTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        if not (DIST / "index.html").is_file():
            raise AssertionError("Build web/dist first")
        cls.app = QApplication.instance() or QApplication(sys.argv[:1])
        cls.app.setStyle("Fusion")
        cls.app.setStyleSheet(STYLE)
        cls.app.setQuitOnLastWindowClosed(False)
        cls.temp = tempfile.TemporaryDirectory(prefix="pos-qt-")
        cls.root = Path(cls.temp.name)
        cls.store = QSettings(str(cls.root / "prefs.ini"), QSettings.Format.IniFormat)
        cls.profile = profile_for(cls.root / "engine", cls.app)
        cls.http = ThreadingHTTPServer(("127.0.0.1", 0), Fixture)
        cls.http.daemon_threads = True
        cls.worker = threading.Thread(target=cls.http.serve_forever, daemon=True)
        cls.worker.start()
        cls.home = f"http://127.0.0.1:{cls.http.server_port}/"

    @classmethod
    def tearDownClass(cls):
        cls.http.shutdown()
        cls.http.server_close()
        cls.worker.join(3)
        cls.profile.deleteLater()
        QCoreApplication.sendPostedEvents(None, QEvent.Type.DeferredDelete)
        cls.app.processEvents()
        # Chromium releases its SQLite handles on an IO thread after the page closes.
        for _ in range(80):
            try:
                cls.temp.cleanup()
                return
            except OSError as exc:
                # Chromium may still be finishing profile writes on Windows.
                if exc.errno not in (
                    errno.EACCES,
                    errno.EPERM,
                    errno.ENOTEMPTY,
                    errno.EBUSY,
                ):
                    raise
                cls.app.processEvents()
                time.sleep(0.05)
        cls.temp.cleanup()

    def wait(self, fn, seconds=18):
        until = time.monotonic() + seconds
        while time.monotonic() < until:
            self.app.processEvents()
            if fn():
                return
            time.sleep(0.025)
        self.fail(
            f"condition timed out: {self.win.page.url().host()} {self.win.page.title()} {self.win.feedback.text()}"
        )

    def js(self, code):
        values = []
        self.win.page.runJavaScript(code, values.append)
        self.wait(lambda: len(values) > 0)
        return values[0]

    def click_web(self, selector):
        # Route real mouse input through WebEngine. JS click() cannot invoke Qt.
        target = "document.querySelector(" + json.dumps(selector) + ")"
        self.wait(lambda: self.js(f"!!{target}?.getClientRects().length"))
        center = json.loads(
            self.js(
                "(()=>{ const r="
                + target
                + ".getBoundingClientRect(); return JSON.stringify([r.x+r.width/2,r.y+r.height/2]); })()"
            )
        )
        QTest.mouseClick(
            self.win.view.focusProxy(),
            Qt.MouseButton.LeftButton,
            Qt.KeyboardModifier.NoModifier,
            QPoint(*map(int, center)),
        )

    def test_reading_room_stream_and_account_boundary(self):
        from reading import ReadingRoom
        from test_reading import paper

        self.addCleanup(setattr, Fixture, "logged_in", False)
        self.addCleanup(setattr, Fixture, "reading", {})
        Fixture.logged_in = True
        self.win = win = Window(self.profile, self.store, self.home)
        self.addCleanup(self.clean)
        win.setAttribute(Qt.WidgetAttribute.WA_DontShowOnScreen)
        win.show()
        self.wait(win.bridge.usable)
        Fixture.attachment = paper(self.root / "临时 附件.pdf")
        self.addCleanup(setattr, Fixture, "attachment", None)

        def loopback(host, port, timeout):
            self.assertEqual((host, port), ("127.0.0.1", 23119))
            return HTTPConnection(host, self.http.server_port, timeout=timeout)

        with (
            patch.object(ReadingRoom, "show", lambda room: self.show_room(room)),
            patch("zotero.HTTPConnection", side_effect=loopback),
            patch("shelves.QFileDialog.getOpenFileName") as picker,
        ):
            self.js("location.hash='library'")
            self.click_web(".desktop-action[data-desktop-action=library]")
            self.wait(lambda: win.library is not None)
            room = win.library
            self.wait(lambda: not room.shelves.busy)
            self.assertEqual(room.shelves.table.rowCount(), 2, room.status.text())
            self.capture_reading(room, "native-library")
            shelf = room.shelves
            shelf.tree.setCurrentItem(shelf.tree.topLevelItem(0).child(0).child(0))
            shelf.tags.setCurrentText("光谱")
            shelf.query.setText("拉曼 low-temperature")
            self.assertEqual(shelf.table.rowCount(), 1)
            shelf.read.click()
            self.wait(lambda: not shelf.busy and not room.busy)
            self.assertEqual(room.stack.currentIndex(), 1, room.status.text())
            self.assertEqual(room.reader.path, Fixture.attachment)
            self.assertIn("低温测量", room.history.toPlainText())
            picker.assert_not_called()
        self.assertFalse(Fixture.reading)
        with patch("reading.confirm", return_value=True):
            room.translate.click()
            self.wait(lambda: not room.busy)
        self.assertIn("低温拉曼", room.summary.toPlainText(), room.status.text())
        self.assertNotIn("path", Fixture.reading)
        self.assertNotIn("低温测量", str(Fixture.reading))
        self.assertTrue(room.reader.export.isEnabled())
        self.assertTrue(room.reader.right.isVisible())
        self.capture_reading(room, "native-reader")
        room.kind.setCurrentIndex(1)
        room.body.setPlainText("**晶格** 的振动")
        room.save.click()
        self.wait(lambda: not room.busy)
        self.assertEqual(
            Fixture.reading["notes"],
            [{"kind": "thought", "page": 1, "body": "**晶格** 的振动"}],
        )
        self.assertIn("晶格", room.history.toPlainText())
        room.return_home()
        shelf.query.setText("低温拉曼")
        self.assertEqual(shelf.table.rowCount(), 0)
        shelf.remote.setChecked(True)
        self.wait(lambda: bool(shelf.remote_keys))
        self.assertEqual(shelf.table.rowCount(), 1)
        shelf.remote.setChecked(False)
        self.assertEqual(shelf.table.rowCount(), 0)
        win.bridge.lock()
        self.assertIsNone(win.library)
        self.assertIsNone(room.reader.doc)
        self.assertFalse(room.record)

    def show_room(self, room):
        room.setAttribute(Qt.WidgetAttribute.WA_DontShowOnScreen)
        room.resize(1340, 800)
        room.setVisible(True)

    def capture_reading(self, room, name):
        if os.getenv("PERSONAL_OS_TEST_SHOTS"):
            QTest.qWait(160)
            room.grab().save(
                str(Path(os.environ["PERSONAL_OS_TEST_SHOTS"]) / (name + ".png"))
            )

    def test_draft_picker_and_original_download(self):
        self.addCleanup(setattr, Fixture, "logged_in", False)
        self.addCleanup(setattr, Fixture, "received", b"")
        Fixture.logged_in = True
        self.win = win = Window(self.profile, self.store, self.home)
        self.addCleanup(self.clean)
        win.setAttribute(Qt.WidgetAttribute.WA_DontShowOnScreen)
        win.show()
        self.wait(win.bridge.usable)
        mode = win.page.FileSelectionMode.FileSelectOpen
        choose = win.page.chooseFiles
        original = self.root / "test.png"
        original.write_bytes(PAPER)
        output = self.root / "保存原图.png"
        with patch(
            "bridge.QFileDialog.getOpenFileName", return_value=(str(original), "")
        ) as prompt:
            self.assertEqual(choose(mode, [], ["image/png"]), [])
            self.js("location.hash='drafts'")
            self.wait(win.page.draft_session)
            self.wait(
                lambda: self.js("!!document.querySelector('.drafts input[type=file]')")
            )
            self.assertEqual(choose(mode, [], ["text/html"]), [])
            self.assertEqual(
                choose(
                    win.page.FileSelectionMode.FileSelectOpenMultiple, [], ["image/png"]
                ),
                [],
            )
            prompt.assert_not_called()
            # Send a real click through Chromium so the MIME list, dialog and upload stay connected.
            center = json.loads(
                self.js("""(() => {
                const el=document.querySelector('.drafts button.primary');
                const r=el.getBoundingClientRect();
                return JSON.stringify([r.x+r.width/2,r.y+r.height/2]);
            })()""")
            )
            QTest.mouseClick(
                win.view.focusProxy(),
                Qt.MouseButton.LeftButton,
                Qt.KeyboardModifier.NoModifier,
                QPoint(*map(int, center)),
            )
            self.wait(lambda: prompt.called)
            self.wait(lambda: Fixture.received == PAPER)
            prompt.assert_called_once()
            oversize = self.root / "oversize.PDF"
            with oversize.open("wb") as f:
                f.truncate(100 * 1024 * 1024)
            prompt.return_value = (str(oversize), "")
            self.assertEqual(choose(mode, [], ["application/pdf"]), [str(oversize)])
            with oversize.open("ab") as f:
                f.write(b"x")
            photo = self.root / "oversize.jpg"
            with photo.open("wb") as f:
                f.truncate(16 * 1024 * 1024 + 1)
            for selected in (
                "",
                str(self.root),
                str(self.root / "prefs.ini"),
                str(oversize),
                str(photo),
            ):
                prompt.return_value = (selected, "")
                self.assertEqual(choose(mode, [], ["application/pdf"]), [])
        self.wait(lambda: self.js("!!document.querySelector('.drafts a[download]')"))
        with patch(
            "bridge.QFileDialog.getSaveFileName", return_value=(str(output), "")
        ) as save:
            item = Mock()
            item.page.return_value = win.page
            item.isSavePageDownload.return_value = False
            item.mimeType.return_value = "image/png"
            for source in [
                SITE + "api/drafts/" + PAPER_ID + "/original",
                self.home + "api/board",
                self.home + "api/drafts/" + PAPER_ID + "/original?other",
            ]:
                item.url.return_value = QUrl(source)
                save_draft(item)
            self.assertEqual(item.cancel.call_count, 3)
            save.assert_not_called()
            self.js("document.querySelector('.drafts a[download]').click()")
            self.wait(lambda: save.called)
            self.wait(lambda: output.is_file() and output.stat().st_size == len(PAPER))
            self.assertEqual(output.read_bytes(), PAPER)
            save.assert_called_once()
            item.url.return_value = QUrl(
                self.home + "api/drafts/" + PAPER_ID + "/original"
            )
            save.return_value = (str(self.root / "unsafe.exe"), "")
            save_draft(item)
            item.accept.assert_not_called()
        with patch(
            "bridge.QFileDialog.getOpenFileName", return_value=(str(original), "")
        ) as dialog:
            dialog.side_effect = lambda *_: (win.bridge.lock() or str(original), "")
            self.assertEqual(choose(mode, [], ["image/png"]), [])
            dialog.assert_called_once()
            self.assertEqual(choose(mode, [], ["image/png"]), [])
            dialog.assert_called_once()

    def test_login_agenda_preview_archive_and_logout(self):
        self.win = Window(self.profile, self.store, self.home)
        win = self.win
        self.addCleanup(self.clean)
        win.setAttribute(Qt.WidgetAttribute.WA_DontShowOnScreen)
        win.agenda.setAttribute(Qt.WidgetAttribute.WA_DontShowOnScreen)
        win.show()
        self.wait(lambda: win.page.title().endswith("Personal OS"))
        self.wait(lambda: self.js("document.body.innerText.includes('通过 IAM 登录')"))
        self.assertIs(win.centralWidget(), win.view)
        self.assertEqual(win.view.geometry(), win.rect())
        self.assertFalse(self.js("!!document.querySelector('.desktop-trigger')"))
        self.assertFalse(win.bridge.usable())
        self.assertFalse(same_origin(QUrl("https://os.shitpool.click.invalid/"), SITE))
        self.assertFalse(same_origin(QUrl("https://os.shitpool.click:9443/"), SITE))
        self.assertFalse(same_origin(QUrl("http://os.shitpool.click/"), SITE))
        self.assertFalse(same_origin(QUrl("https://guest@os.shitpool.click/"), SITE))
        self.assertFalse(win.page.acceptNavigationRequest(QUrl("file:///foo"), 0, True))
        self.assertTrue(
            win.page.acceptNavigationRequest(
                QUrl("https://iam.shitpool.click/login"), 0, True
            )
        )
        Fixture.logged_in = True
        win.view.reload()
        self.wait(win.bridge.usable)
        self.assertEqual(win.view.geometry(), win.rect())
        self.assertFalse(self.js("!!window.qt?.webChannelTransport"))
        self.click_web(".desktop-trigger")
        self.wait(lambda: self.js("!!document.querySelector('#desktop-tools')"))
        self.js(
            "document.querySelector('#desktop-tools [data-desktop-action=agenda]').click()"
        )
        self.wait(lambda: not self.js("!!document.querySelector('#desktop-tools')"))
        QTest.qWait(100)
        self.assertFalse(win.agenda.isVisible())
        self.click_web(".desktop-trigger")
        self.click_web("#desktop-tools [data-desktop-action=agenda]")
        self.wait(win.agenda.isVisible)
        self.wait(
            lambda: self.js(
                "document.documentElement.dataset.osDesktop?.includes('agenda')"
            )
        )
        self.assertIn("08:00–08:30", win.agenda.list.item(0).text())
        win.capture()
        self.wait(lambda: self.js("!!document.querySelector('dialog[open]')"))
        self.js("document.querySelector('dialog button[aria-label=关闭]').click()")
        self.assertFalse(win.prefs.root)
        self.assertEqual(Fixture.summary_calls, 0)
        root = self.root / "scratch"
        notes = root / "日记"
        ideas = root / "想法"
        notes.mkdir(parents=True)
        ideas.mkdir()
        prefs = Preferences(str(root), str(notes), str(ideas), "测验总结", 0)
        dialog = VaultDialog(win, Preferences())
        self.assertFalse(dialog.auto.isChecked())
        for field, folder in zip(dialog.paths, [root, notes, ideas], strict=True):
            field.setText(str(folder))
        dialog.auto.setChecked(True)
        dialog.history.setChecked(True)
        dialog.prompt.setPlainText("测验总结")
        with patch("widgets.confirm", return_value=False):
            dialog.store()
            self.assertEqual(dialog.result_prefs, Preferences())
        with patch("widgets.confirm", return_value=True):
            dialog.store()
            self.assertEqual(dialog.result_prefs, prefs)
        dialog.deleteLater()
        prefs.save(self.store, win.account)
        self.assertEqual(Preferences.load(self.store, "other"), Preferences())
        win.prefs = Preferences.load(self.store, win.account)
        win.archive()
        self.wait(lambda: not win.archiving)
        win.archive()
        self.assertEqual(Fixture.summary_calls, 1)
        files = list(ideas.glob("*.md"))
        self.assertEqual(len(files), 1)
        self.assertIn("已总结", files[0].read_text(encoding="utf8"))

        actual_interact = win.interact

        def interact(view):
            view.setAttribute(Qt.WidgetAttribute.WA_DontShowOnScreen)
            if isinstance(view, Dates):
                view.first.setDate(view.last.date().addDays(-6))
            elif isinstance(view, Preview):
                self.assertIn("正文 $x^2$", view.body.toPlainText())
                self.assertIn("今日复盘", view.body.toPlainText())
                self.assertFalse((notes / (DAY + ".md")).exists())
            else:
                self.fail("Unexpected native dialog")
            QTimer.singleShot(50, view, view.accept)
            return actual_interact(view)

        win.interact = interact
        self.click_web(".desktop-trigger")
        self.click_web("#desktop-tools [data-desktop-action=sync]")
        self.wait(lambda: (notes / (DAY + ".md")).is_file() and not win.syncing)
        self.assertEqual(win.view.geometry(), win.rect())
        text = (notes / (DAY + ".md")).read_text(encoding="utf8")
        self.assertIn("附注", text)
        self.assertIn("心情", text)
        if os.getenv("PERSONAL_OS_TEST_SHOTS"):
            win.grab().save(
                str(Path(os.environ["PERSONAL_OS_TEST_SHOTS"]) / "window.png")
            )
            win.agenda.grab().save(
                str(Path(os.environ["PERSONAL_OS_TEST_SHOTS"]) / "agenda.png")
            )
        Fixture.logged_in = False
        win.bridge.verified = time.monotonic() - 30
        win.bridge.poll()
        self.wait(lambda: not win.account)
        self.assertFalse(win.agenda.isVisible())
        self.wait(lambda: not self.js("!!document.querySelector('.desktop-trigger')"))
        self.assertFalse(win.tools.state)
        self.assertFalse(win.prefs.root)

    def clean(self):
        self.win.close()
        self.win.agenda.deleteLater()
        self.win.deleteLater()
        QCoreApplication.sendPostedEvents(None, QEvent.Type.DeferredDelete)
        self.app.processEvents()


if __name__ == "__main__":
    unittest.main()
