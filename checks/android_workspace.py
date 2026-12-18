"""Exercise the real phone UI on disposable Android devices, with demo data only."""

import json
import re
import subprocess
import time
import xml.etree.ElementTree as ET
from urllib.request import ProxyHandler, build_opener

from android_launch import adb, screenshot, tap

PACKAGE = "com.personalos.qa"
QUADRANTS = ("重要且紧急", "重要不紧急", "紧急不重要", "不重要不紧急")
OPENER = build_opener(ProxyHandler({}))


def board():
    with OPENER.open("http://127.0.0.1:8065/api/board", timeout=5) as response:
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
    adb("shell", "uiautomator", "dump", "/sdcard/os-qa.xml")
    xml = ET.fromstring(adb("shell", "cat", "/sdcard/os-qa.xml"))
    return [n for n in xml.iter("node") if n.get("package") == PACKAGE]


def wait_for(*names, timeout=28):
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
            matches = [n for n in nodes if text in label(n)]
            if not matches:
                break
            targets.append(min(matches, key=lambda n: len(label(n))))
        if len(targets) == len(names):
            return targets
        time.sleep(0.6)
    print([(label(n)[:65], n.get("class"), bounds(n)) for n in nodes if label(n)][:75])
    raise AssertionError(f"Expected visible labels {names}")


def click(name):
    tap(wait_for(name)[0])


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
    wait_for("任务名称")
    fields = [n for n in screen() if n.get("class") == "android.widget.EditText"]
    assert fields, "No task name editor"
    if fields[0].get("focused") != "true":
        tap(fields[0])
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


def main():
    assert adb("shell", "getprop", "ro.kernel.qemu").strip() == "1"
    assert not board()["tasks"]
    launch()
    add_task(matrix())
    adb("shell", "am", "force-stop", PACKAGE)
    launch()
    wait_for(
        "今日任务", "撤销完成 DemoTask", *[f"查看{q}" for q in QUADRANTS], timeout=50
    )
    screenshot("restarted")
    click("更多")
    click("复盘草稿")
    wait_for("上传草稿", "这一天还没有草稿")
    screenshot("drafts")
    print("Cold relaunch retained task completion and the draft workspace opened.")


if __name__ == "__main__":
    try:
        main()
    except Exception:
        screenshot("workspace-failure")
        raise
