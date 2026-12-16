"""Exercise the actual web build in Qt, against a temporary all-local HTTP fixture."""

from __future__ import annotations

import json
import os
import sys
import tempfile
import threading
import time
import unittest
from datetime import datetime
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from unittest.mock import patch
from urllib.parse import urlparse

import vault
from bridge import SITE, same_origin
from main import Window, profile_for
from PySide6.QtCore import QCoreApplication, QEvent, QSettings, Qt, QTimer, QUrl
from PySide6.QtWidgets import QApplication
from widgets import STYLE, Dates, Preview, VaultDialog
from workspace import Preferences

DIST = Path(__file__).resolve().parents[1] / "web" / "dist"
DAY = datetime.now(vault.ZONE).date().isoformat()


class Fixture(SimpleHTTPRequestHandler):
    logged_in = False
    summary_calls = 0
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
        if path == "/api/settings":
            return self.respond(
                {
                    "configured": False,
                    "config": {"autoSort": False, "autoReview": False},
                }
            )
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
        data = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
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
            except PermissionError:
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
            f"condition timed out: {self.win.page.url().host()} {self.win.page.title()} {self.win.statusBar().currentMessage()}"
        )

    def js(self, code):
        values = []
        self.win.page.runJavaScript(code, values.append)
        self.wait(lambda: len(values) > 0)
        return values[0]

    def test_login_agenda_preview_archive_and_logout(self):
        self.win = Window(self.profile, self.store, self.home)
        win = self.win
        self.addCleanup(self.clean)
        win.setAttribute(Qt.WidgetAttribute.WA_DontShowOnScreen)
        win.agenda.setAttribute(Qt.WidgetAttribute.WA_DontShowOnScreen)
        win.show()
        self.wait(lambda: win.page.title().endswith("Personal OS"))
        self.wait(lambda: self.js("document.body.innerText.includes('通过 IAM 登录')"))
        self.assertFalse(win.bar.isVisible())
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
        self.assertTrue(win.bar.isVisible())
        win.toggle_agenda()
        self.assertTrue(win.agenda.isVisible())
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
        win.sync()
        self.wait(lambda: not win.syncing)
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
        self.assertFalse(win.bar.isVisible())
        self.assertFalse(win.prefs.root)

    def clean(self):
        self.win.close()
        self.win.agenda.deleteLater()
        self.win.deleteLater()
        QCoreApplication.sendPostedEvents(None, QEvent.Type.DeferredDelete)
        self.app.processEvents()


if __name__ == "__main__":
    unittest.main()
