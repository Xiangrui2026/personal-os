"""Exercise the real phone UI on disposable Android devices, with demo data only."""

import hashlib
import json
import re
import subprocess
import tempfile
import time
import xml.etree.ElementTree as ET
from urllib.request import ProxyHandler, Request, build_opener

from android_launch import adb, screenshot, tap
from draft_pdf import LIMIT, PAGES, document

PACKAGE = "com.personalos.qa"
QUADRANTS = ("重要且紧急", "重要不紧急", "紧急不重要", "不重要不紧急")
OPENER = build_opener(ProxyHandler({}))
LOCAL = "http://127.0.0.1:8065"


def board():
    with OPENER.open(LOCAL + "/api/board", timeout=5) as response:
        snapshot = json.load(response)
    assert snapshot["demo"] is True
    return snapshot["board"]


def launch():
    result = adb(
        "shell", "am", "start", "-W", "-n", PACKAGE + "/com.personalos.MainActivity"
    )
    assert "Status: ok" in result, result


def label(node):
    return (node.get("text", "") + " " + node.get("content-desc", "")).strip()


def bounds(node):
    return tuple(map(int, re.findall(r"-?\d+", node.get("bounds", ""))))


def screen():
    # During a WebView transition UIAutomator can report a null root and leave
    # the previous hierarchy on disk. Never tap anything from that stale file.
    path = f"/sdcard/os-qa-{time.monotonic_ns()}.xml"
    adb("shell", "uiautomator", "dump", path)
    xml = ET.fromstring(adb("shell", "cat", path))
    system = [n for n in xml.iter("node") if n.get("package") == "android"]
    for node in system:
        if re.fullmatch(r"Pixel Launcher isn['’]t responding", label(node)):
            choice = next(
                (
                    b
                    for b in system
                    if b.get("resource-id") == "android:id/aerr_wait"
                    or label(b) == "Wait"
                ),
                None,
            )
            if choice is not None:
                print(
                    "Waiting for the emulator's Pixel Launcher to finish starting",
                    flush=True,
                )
                tap(choice)
                return []
        if "Personal OS" in label(node) and "responding" in label(node):
            raise AssertionError("Android reports the client is not responding")
    result = []
    for node in xml.iter("node"):
        if node.get("package") != PACKAGE:
            continue
        left, top, right, bottom = bounds(node)
        if right > left >= 0 and bottom > top >= 0:
            result.append(node)
    return result


def wait_for(*names, timeout=28, editor=False):
    start = time.monotonic()
    nodes = []
    while time.monotonic() - start < timeout:
        try:
            nodes = screen()
        except (ET.ParseError, subprocess.SubprocessError):
            time.sleep(1)
            continue
        targets = []
        for text in names:
            matches = [
                n for n in nodes if text.replace(" ", "") in label(n).replace(" ", "")
            ]
            if not matches:
                break
            targets.append(min(matches, key=lambda n: len(label(n))))
        if len(targets) == len(names):
            if not editor:
                return targets
            fields = [n for n in nodes if n.get("class") == "android.widget.EditText"]
            if fields:
                return [
                    next((f for f in fields if f.get("focused") == "true"), fields[0])
                ]
        time.sleep(0.6)
    print([(label(n)[:65], n.get("class"), bounds(n)) for n in nodes if label(n)][:75])
    raise AssertionError(f"Expected visible labels {names}")


def click(name):
    target = wait_for(name)[0]
    print("Tapping", name, bounds(target), flush=True)
    tap(target)


def matrix():
    labels = ["添加" + q + "任务" for q in QUADRANTS]
    nodes = wait_for("今日任务", *labels, "更多", timeout=50)
    cells = [bounds(n) for n in nodes[1:5]]
    assert all(len(r) == 4 and r[2] > r[0] and r[3] > r[1] for r in cells), cells
    for a, b in ((0, 1), (2, 3)):
        assert cells[a][2] <= cells[b][0] and abs(cells[a][1] - cells[b][1]) <= 4, cells
    assert cells[0][3] <= cells[2][1] and cells[1][3] <= cells[3][1], cells
    assert max(r[3] for r in cells) <= bounds(nodes[-1])[1], cells
    print("All four empty quadrants visible above bottom navigation", cells, flush=True)
    screenshot("four-quadrants")
    return nodes[1]


def add_task(button):
    tap(button)
    (field,) = wait_for("任务名称", editor=True)
    if field.get("focused") != "true":
        tap(field)
    adb("shell", "input", "text", "DemoTask")
    wait_for("DemoTask")
    if "mInputShown=true" in adb("shell", "dumpsys", "input_method"):
        adb("shell", "input", "keyevent", "KEYCODE_BACK")
    click("保存")
    wait_for("完成 DemoTask", "今日任务")
    saved = board()
    task = next(t for t in saved["tasks"] if t["title"] == "DemoTask")
    assert any(c["item"] == task["id"] and c["q"] == 0 for c in saved["choices"])
    assert any(p["task"] == task["id"] for p in saved["plans"])
    screenshot("task-created")
    click("完成 DemoTask")
    wait_for("撤销完成 DemoTask")
    assert next(t for t in board()["tasks"] if t["id"] == task["id"])["done"]
    print(
        "Task created from quadrant 1, scheduled and completed in Rust demo", flush=True
    )


def checksum(stream):
    digest = hashlib.sha256()
    while chunk := stream.read(1024 * 1024):
        digest.update(chunk)
    return digest.digest()


def shortcut_upload():
    """Send the same raw-body request as Shortcuts, only to the isolated demo."""
    with OPENER.open(LOCAL + "/api/board", timeout=5) as response:
        snap = json.load(response)
    assert snap["demo"] is True and snap["account"] == "local-test"
    session = {
        "Origin": LOCAL,
        "X-Personal-OS": snap["account"],
        "Content-Type": "application/json",
    }
    token_request = Request(
        LOCAL + "/api/tokens",
        json.dumps(
            {
                "days": 1,
                "write": False,
                "uploadOnly": True,
                "label": "Temporary shortcut",
            }
        ).encode(),
        session,
    )
    with OPENER.open(token_request, timeout=5) as response:
        key = json.load(response)
    with tempfile.TemporaryFile() as file:
        document(file)
        expected = checksum(file)
        file.seek(0)
        req = Request(
            LOCAL + "/api/drafts",
            file,
            {
                "Authorization": "Bearer " + key["token"],
                "Content-Type": "application/octet-stream",
                "Content-Length": str(LIMIT),
            },
        )
        with OPENER.open(req, timeout=365) as response:
            receipt = json.load(response)
            assert response.status == 201 and receipt["pages"] == PAGES
    revoke = Request(
        LOCAL + "/api/tokens/" + key["id"], headers=session, method="DELETE"
    )
    with OPENER.open(revoke, timeout=5) as response:
        assert response.status == 204
    with OPENER.open(
        LOCAL + "/api/drafts/" + receipt["id"] + "/original", timeout=30
    ) as response:
        assert checksum(response) == expected
    print(
        "Shortcut: 50 pages uploaded, upload-only token revoked and 100 MiB original verified.",
        flush=True,
    )


def read_paper():
    shortcut_upload()
    click("刷新草稿")
    (advance,) = wait_for("下一页", timeout=45)
    wait_for("100.0 MiB", "50 页待处理")
    screenshot("paper")
    tap(advance)
    (back,) = wait_for("上一页")
    assert back.get("enabled") == "true", "Could not advance to the second page"
    screenshot("paper-next")
    tap(back)
    (first,) = wait_for("上一页")
    assert first.get("enabled") == "false", "Could not return to the first page"
    print("Phone picked up the PDF. Next and previous page both worked.", flush=True)


def main():
    assert adb("shell", "getprop", "ro.kernel.qemu").strip() == "1"
    assert not board()["tasks"]
    adb("shell", "settings", "put", "system", "screen_off_timeout", "600000")
    launch()
    add_task(matrix())
    adb("shell", "am", "force-stop", PACKAGE)
    launch()
    wait_for(
        "今日任务", "撤销完成 DemoTask", *[f"查看{q}" for q in QUADRANTS], timeout=50
    )
    screenshot("restarted")
    click("更多")
    # A separate entry to drafts is also available further down today's page.
    # Wait for the sheet itself and resolve all controls in the same frame.
    draft, _, settings, logout = wait_for("复盘草稿", "周期复盘", "设置", "退出登录")
    assert bounds(settings)[2] < bounds(logout)[0], (bounds(settings), bounds(logout))
    assert (
        draft.get("clickable") == "true"
        or draft.get("class") == "android.widget.Button"
    ), label(draft)
    screenshot("more")
    print("Tapping drafts in sheet", bounds(draft), flush=True)
    tap(draft)
    wait_for("上传草稿", "这一天还没有草稿")
    screenshot("drafts")
    print("Cold relaunch retained task completion and the draft workspace opened.")
    read_paper()


if __name__ == "__main__":
    try:
        main()
    except Exception:
        screenshot("workspace-failure")
        raise
