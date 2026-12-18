"""Prepare an isolated copy for the emulator. Never change the release project."""

import os
from pathlib import Path

PRODUCTION = "https://os.shitpool.click"
DEMO = "http://127.0.0.1:8065"


def replace(file, original, replacement, count=1):
    data = file.read_text(encoding="utf-8")
    if data.count(original) != count:
        raise ValueError(f"Unexpected input in {file.name}")
    file.write_text(data.replace(original, replacement), encoding="utf-8")


def main():
    root = (Path(os.environ["RUNNER_TEMP"]) / "workspace-mobile").resolve(strict=True)
    if root.is_relative_to(Path(__file__).resolve().parents[1]):
        raise ValueError("Fixture must be built outside the checkout")
    # Both the launch URI and the ready message check must match the local origin.
    replace(root / "workspace.js", PRODUCTION, DEMO, count=2)
    replace(root / "workspace.js", "https://iam.shitpool.click", DEMO + "/unused")
    app = root / "android/app"
    replace(
        app / "build.gradle",
        'applicationId "com.personalos"',
        'applicationId "com.personalos"\n        applicationIdSuffix ".qa"',
    )
    sources = app / "src/main"
    replace(sources / "res/values/strings.xml", ">Personal OS<", ">Personal OS QA<")
    replace(
        sources / "AndroidManifest.xml",
        'android:usesCleartextTraffic="false"',
        'android:networkSecurityConfig="@xml/qa_loopback"',
    )
    (sources / "res/xml/qa_loopback.xml").write_text(
        """<network-security-config>
    <base-config cleartextTrafficPermitted="false"/>
    <domain-config cleartextTrafficPermitted="true">
        <domain includeSubdomains="false">127.0.0.1</domain>
    </domain-config>
</network-security-config>
""",
        encoding="utf-8",
    )


if __name__ == "__main__":
    main()
