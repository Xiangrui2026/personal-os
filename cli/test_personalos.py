"""Run against the debug Rust server with a temporary, isolated store."""

import base64
import contextlib
import io
import json
import os
import socket
import subprocess
import tempfile
import time
import unittest
import urllib.request
from pathlib import Path
from unittest.mock import patch

import personalos as cli

ROOT = Path(__file__).resolve().parents[1]
ORIGIN = "http://127.0.0.1:8065"


class Contract(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        with socket.socket() as s:
            s.bind(("127.0.0.1", 8065))
        temp = tempfile.TemporaryDirectory(prefix="pos-cli-")
        cls.addClassCleanup(temp.cleanup)
        (Path(temp.name) / "target").mkdir()
        binary = (
            ROOT
            / "target"
            / "debug"
            / ("personal-os.exe" if os.name == "nt" else "personal-os")
        )
        server = subprocess.Popen(
            [str(binary), "--demo"],
            cwd=temp.name,
            stdout=subprocess.DEVNULL,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
        cls.addClassCleanup(server.wait, 10)
        cls.addClassCleanup(server.terminate)
        base = patch.object(cli, "API", ORIGIN + "/api/")
        base.start()
        cls.addClassCleanup(base.stop)
        for _ in range(100):
            if server.poll() is not None:
                raise RuntimeError("Could not launch the isolated test service.")
            try:
                with urllib.request.urlopen(ORIGIN + "/api/board", timeout=1) as r:
                    data = json.load(r)
                assert data["demo"] and data["account"] == "local-test"
                break
            except OSError:
                time.sleep(0.1)
        else:
            raise RuntimeError("Timed out starting local service.")

        def issue(write, upload=False):
            req = urllib.request.Request(
                cli.API + "tokens",
                data=json.dumps(
                    {"label": "test", "days": 1, "write": write, "uploadOnly": upload}
                ).encode(),
                headers={
                    "Origin": ORIGIN,
                    "Content-Type": "application/json",
                    "X-Personal-OS": data["account"],
                },
            )
            with urllib.request.urlopen(req, timeout=3) as r:
                return json.load(r)["token"]

        cls.client = cli.Client(issue(True))
        cls.reader = cli.Client(issue(False))
        cls.uploader = cli.Client(issue(False, True))
        cls.parse = cli.parser()

    def test_upload_does_not_need_board_access(self):
        with tempfile.TemporaryDirectory() as folder:
            page = Path(folder) / "scratch.png"
            page.write_bytes(
                base64.b64decode(
                    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="
                )
            )
            args = self.parse.parse_args(["upload", str(page), "--date", "2024-03-01"])
            first = cli.run(self.uploader, args)
            self.assertFalse(first["duplicate"])
            self.assertEqual(first["date"], "2024-03-01")
            self.assertEqual(first["pages"], 1)
            self.assertTrue(cli.run(self.uploader, args)["duplicate"])
            with self.assertRaises(cli.Problem) as error:
                cli.run(self.uploader, self.parse.parse_args(["board"]))
            self.assertEqual(error.exception.status, 403)
            with self.assertRaises(cli.Problem) as error:
                cli.run(self.reader, args)
            self.assertEqual(error.exception.status, 403)
            page.write_bytes(b"")
            with self.assertRaises(cli.Problem):
                cli.run(self.uploader, args)

    def test_large_pdf_is_streamed_and_size_checked_before_sending(self):
        from unittest.mock import Mock

        client = Mock()

        def send(path, stream, *, upload_size):
            self.assertEqual(path, "drafts?date=2024-03-01")
            self.assertEqual(upload_size, 100 * 1024 * 1024)
            self.assertEqual(stream.read(5), b"%PDF-")
            return {"pages": 50}

        client.call.side_effect = send
        with tempfile.TemporaryDirectory() as folder:
            file = Path(folder) / "big.pdf"
            args = self.parse.parse_args(["upload", str(file), "--date", "2024-03-01"])
            with file.open("wb") as handle:
                handle.write(b"%PDF-1.4")
                handle.truncate(100 * 1024 * 1024)
            self.assertEqual(cli.run(client, args)["pages"], 50)
            self.assertTrue(client.call.call_args.args[1].closed)
            for prefix, limit in [(b"%PDF-1.4", 100), (b"\x89PNG", 16)]:
                with file.open("wb") as handle:
                    handle.write(prefix)
                    handle.truncate(limit * 1024 * 1024 + 1)
                with self.assertRaisesRegex(cli.Problem, "100 MiB"):
                    cli.run(client, args)
            client.call.assert_called_once()

    def execute(self, *argv):
        return cli.run(self.client, self.parse.parse_args(argv))

    def setUp(self):
        response = self.client.call("board")
        self.assertTrue(response["demo"])
        for value in response["board"].values():
            value.clear()
        self.client.call("board", response)

    def test_workflow(self):
        goal = self.execute("add-goal", "音乐", "--body", "**基础**")["id"]
        group = self.execute("add-group", "练习", "--goal", goal)["id"]
        day = cli.today()
        next_day = (cli.date.fromisoformat(day) + cli.timedelta(days=1)).isoformat()
        item = self.execute(
            "add-task",
            "练琴",
            "--group",
            group,
            "--deadline",
            day,
            "--daily",
            "--check-in",
        )["id"]
        self.execute(
            "schedule", item, "--date", next_day, "--time", "12:00", "--stop", "12:10"
        )
        self.execute("done", item)
        self.execute("rank", item, "2")
        self.assertTrue(self.execute("today")["items"][0]["done"])
        self.assertEqual(
            self.execute("today", "--date", next_day)["items"][0]["stop"], "12:10"
        )
        self.execute("skip", item, "--date", next_day)
        self.assertEqual(self.execute("today", "--date", next_day)["items"], [])
        self.execute("restore", item, "--date", next_day)
        self.execute("start", "--task", item, "--note", "热身")
        self.assertEqual(self.execute("today")["active"]["item"], item)
        with self.assertRaises(cli.Problem):
            self.execute("start", "避免覆盖")
        self.execute("stop", "--note", "练习完毕")
        self.execute("idea", "公式 $x^2$")
        self.execute("write-diary", "练习笔记", "第一段")
        self.execute("write-diary", "练习笔记", "第二段")
        self.assertEqual(self.execute("diary")[0]["body"], "第一段\n\n第二段")
        text = self.execute("daily")["material"]
        for v in (
            "音乐",
            "热身",
            "练习完毕",
            "公式 $x^2$",
            "第一段",
            "第二段",
            "重要不紧急",
        ):
            self.assertIn(v, text)
        self.assertEqual(self.execute("reviews"), [])

    def test_tagged_timer_links_multiple_tasks(self):
        group = self.execute("add-group", "项目")["id"]
        a, b = [
            self.execute("add-task", name, "--group", group)["id"]
            for name in ("写作", "查阅")
        ]
        self.execute("start", "--task", a, "--task", b, "--task", a, "--tag", " 学习 ")
        log = self.execute("today")["active"]
        self.assertEqual(
            (log["item"], log["additionalItems"], log["tag"]), (a, [b], "学习")
        )
        self.execute("stop", "--tag", "研究")
        self.assertIn("关联 写作、查阅 · 分类 研究", self.execute("daily")["material"])

    def test_keep_task_unscheduled_then_place_on_calendar(self):
        group = self.execute("add-group", "待办")["id"]
        task = self.execute(
            "add-task", "无日期任务", "--group", group, "--importance", "high"
        )["id"]
        self.assertEqual(
            next(t for t in self.execute("unscheduled") if t["id"] == task)[
                "importance"
            ],
            "high",
        )
        self.assertNotIn(task, [t["id"] for t in self.execute("today")["items"]])
        self.execute("schedule", task)
        self.assertNotIn(task, [t["id"] for t in self.execute("unscheduled")])
        self.assertIn(task, [t["id"] for t in self.execute("today")["items"]])

    def test_read_only_and_conflicts(self):
        snap = self.reader.call("board")
        with self.assertRaises(cli.Problem) as denied:
            self.reader.call("board", snap)
        self.assertEqual(denied.exception.status, 403)
        self.client.call("board", snap)
        with self.assertRaises(cli.Problem) as conflict:
            self.client.call("board", snap)
        self.assertEqual(conflict.exception.status, 409)

    def test_json_and_no_token_in_errors(self):
        out, err = io.StringIO(), io.StringIO()
        with (
            patch.dict(os.environ, PERSONAL_OS_TOKEN=self.reader._token),
            contextlib.redirect_stdout(out),
            contextlib.redirect_stderr(err),
            patch("sys.stdin", io.StringIO('["today"]')),
        ):
            self.assertEqual(cli.main(["--stdin"]), 0)
            self.assertEqual(cli.main(["idea", "blocked"]), 1)
        self.assertEqual(json.loads(out.getvalue())["date"], cli.today())
        self.assertEqual(json.loads(err.getvalue())["status"], 403)
        self.assertNotIn(self.reader._token, err.getvalue() + out.getvalue())


if __name__ == "__main__":
    unittest.main()
