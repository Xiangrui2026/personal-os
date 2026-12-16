"""Smoke-test the signed Android release using only a fresh, logged-out emulator."""

import re
import subprocess
import time
import xml.etree.ElementTree as ET
from pathlib import Path


def adb(*args):
    return subprocess.check_output(["adb", *args], timeout=30).decode(
        "utf-8", errors="replace"
    )


def screenshot(name):
    image = subprocess.check_output(["adb", "exec-out", "screencap", "-p"], timeout=30)
    Path("android-check-" + name + ".png").write_bytes(image)


def find(pattern, seconds=75, check_rendered=False):
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        try:
            adb("shell", "uiautomator", "dump", "/sdcard/os-screen.xml")
            root = ET.fromstring(adb("shell", "cat", "/sdcard/os-screen.xml"))
            for node in root.iter("node"):
                if re.search(
                    pattern,
                    node.get("text", "") + " " + node.get("content-desc", ""),
                    re.IGNORECASE,
                ):
                    return node
        except (
            ET.ParseError,
            subprocess.CalledProcessError,
            subprocess.TimeoutExpired,
        ):
            pass
        if check_rendered:
            # Some Android WebView versions withhold the accessibility tree on
            # credential pages. Read only the blank sign-in form on this fresh device.
            screenshot("iam")
            text = subprocess.check_output(
                ["tesseract", "android-check-iam.png", "stdout", "-l", "chi_sim+eng"],
                timeout=25,
                stderr=subprocess.DEVNULL,
            ).decode("utf-8")
            text = re.sub(r"\s+", "", text)
            if re.search("登录|登録|SignIn", text, re.IGNORECASE) and re.search(
                "密码|用户名|邮箱|Password", text, re.IGNORECASE
            ):
                return
        time.sleep(2)
    screenshot("failure")
    logs = adb("logcat", "-d", "-t", "500")
    for row in logs.splitlines():
        if (
            any(
                k in row
                for k in [
                    "FATAL EXCEPTION",
                    "AndroidRuntime",
                    "ReactNativeJS",
                    "chromium",
                ]
            )
            and "http" not in row
        ):
            print(row[:260])
    raise AssertionError("Expected sign-in UI missing")


def main():
    result = adb("shell", "am", "start", "-W", "-n", "com.personalos/.MainActivity")
    assert "Status: ok" in result, result
    node = find("通过 IAM 登录")
    screenshot("welcome")
    assert "com.personalos/.AgendaWidget" in adb(
        "shell", "dumpsys", "appwidget"
    ).replace("com.personalos/com.personalos.", "com.personalos/.")
    x1, y1, x2, y2 = map(int, re.findall(r"\d+", node.get("bounds", "")))
    adb("shell", "input", "tap", str((x1 + x2) // 2), str((y1 + y2) // 2))
    find("密码|password|用户名|邮箱|账号名", check_rendered=True)
    screenshot("iam")
    print(
        "Application started, widget registered, IAM sign-in visible. No login attempted."
    )


if __name__ == "__main__":
    main()
