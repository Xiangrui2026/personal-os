"""Produce a portable, tested Windows x64 release with a separate console CLI."""

from __future__ import annotations

import hashlib
import os
import shutil
import subprocess
import sys
import tempfile
import zipfile
from importlib.metadata import distribution
from pathlib import Path

from PySide6.QtCore import Qt
from PySide6.QtGui import QImage, QPainter
from PySide6.QtSvg import QSvgRenderer

ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / "dist"
LOGO = ROOT / "web/public/logo.svg"


def launcher_icon(path):
    # Package the same existing vector logo as the Windows shell's native icon resource.
    image = QImage(128, 128, QImage.Format.Format_ARGB32)
    image.fill(Qt.GlobalColor.transparent)
    painter = QPainter(image)
    QSvgRenderer(str(LOGO)).render(painter)
    painter.end()
    if not image.save(str(path), "ICO"):
        raise RuntimeError("Cannot package the application icon")


def bundle(root, entry, dest, name, options):
    folder = root / entry
    folder.mkdir()
    subprocess.run(
        [
            sys.executable,
            "-m",
            "PyInstaller",
            "--clean",
            "--noupx",
            "--log-level",
            "WARN",
            "--name",
            name,
            "--workpath",
            str(folder / "work"),
            "--specpath",
            str(folder),
            "--distpath",
            str(dest),
            *options,
            str(ROOT / entry / ("main.py" if entry == "desktop" else "personalos.py")),
        ],
        cwd=ROOT,
        check=True,
    )


def verify(product):
    command = product / "bin/personalos.exe"
    result = subprocess.run(
        [str(command), "--help"], check=True, capture_output=True, timeout=35
    )
    if not all(
        word in result.stdout for word in (b"PERSONAL_OS_TOKEN", b"unscheduled")
    ):
        raise RuntimeError("CLI help did not load")
    if not list(product.rglob("QtWebEngineProcess.exe")):
        raise RuntimeError("WebEngine runtime missing")
    # Standalone EXE and a separate ephemeral profile. No credentials or local notes.
    subprocess.run(
        [str(product / "PersonalOS.exe"), "--check-login"],
        cwd=product,
        creationflags=subprocess.CREATE_NO_WINDOW,
        timeout=95,
        check=True,
    )


def main():
    if sys.platform != "win32" or sys.maxsize < 2**32:
        raise RuntimeError("Use 64-bit Windows Python.")
    OUTPUT.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="windows-", dir=OUTPUT) as path:
        root = Path(path)
        product = root / "PersonalOS"
        ico = root / "logo.ico"
        launcher_icon(ico)
        bundle(
            root,
            "desktop",
            root,
            "PersonalOS",
            [
                "--windowed",
                "--collect-all",
                "pypdfium2_raw",
                "--collect-all",
                "pypdfium2",
                "--onedir",
                "--icon",
                str(ico),
                "--add-data",
                str(LOGO) + ";.",
                "--hidden-import",
                "PySide6.QtSvg",
            ],
        )
        bundle(
            root,
            "cli",
            product / "bin",
            "personalos",
            ["--onefile", "--console", "--icon", str(ico)],
        )
        shutil.copyfile(ROOT / "desktop/README.md", product / "README.md")
        shutil.copyfile(ROOT / "cli/README.md", product / "bin/README.md")
        shutil.copytree(ROOT / "desktop/licenses", product / "licenses")
        shutil.copyfile(
            Path(sys.base_prefix, "LICENSE.txt"), product / "licenses/Python.txt"
        )
        pdf = distribution("pypdfium2")
        for part in pdf.files or []:
            if "licenses" in part.parts:
                dest = (
                    product
                    / "licenses"
                    / "pypdfium2"
                    / Path(*part.parts[part.parts.index("licenses") + 1 :])
                )
                dest.parent.mkdir(parents=True, exist_ok=True)
                shutil.copyfile(pdf.locate_file(part), dest)
        if (
            not list(product.rglob("pdfium.dll"))
            or not (product / "licenses/pypdfium2/LICENSES").exists()
        ):
            raise RuntimeError("PDFium binary or third-party notices missing")
        for dep in [
            "pyside6",
            "pyside6-essentials",
            "pyside6-addons",
            "shiboken6",
            "pyinstaller",
        ]:
            pkg = distribution(dep)
            for part in pkg.files or []:
                if "licenses" in part.parts:
                    target = product / "licenses" / dep / part.name
                    target.parent.mkdir(parents=True, exist_ok=True)
                    shutil.copyfile(pkg.locate_file(part), target)
        verify(product)
        filename = "PersonalOS-Windows-x64.zip"
        package = root / filename
        with zipfile.ZipFile(
            package, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=6
        ) as archive:
            for entry in sorted(product.rglob("*")):
                if entry.is_file():
                    archive.write(entry, entry.relative_to(root))
        with zipfile.ZipFile(package) as archive:
            if archive.testzip() is not None:
                raise RuntimeError("Corrupt release archive")
        with package.open("rb") as file:
            digest = hashlib.file_digest(file, "sha256").hexdigest()
        os.replace(package, OUTPUT / filename)
        (OUTPUT / (filename + ".sha256")).write_text(
            f"{digest}  {filename}\n", encoding="ascii", newline="\n"
        )
        print(f"Verified packaged Qt, IAM gate and CLI. {filename} SHA-256 {digest}")


if __name__ == "__main__":
    main()
