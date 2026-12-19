"""Windows launcher for the authenticated Personal OS workbench."""

from __future__ import annotations

import sys
from pathlib import Path

import vault
from bridge import SITE, Bridge, WorkspacePage, save_draft
from PySide6.QtCore import (
    QCoreApplication,
    QEvent,
    QSettings,
    QStandardPaths,
    QTimer,
    QUrl,
)
from PySide6.QtGui import QIcon, QKeySequence, QShortcut
from PySide6.QtWebEngineCore import QWebEngineProfile
from PySide6.QtWebEngineWidgets import QWebEngineView
from PySide6.QtWidgets import (
    QApplication,
    QHBoxLayout,
    QMainWindow,
    QMessageBox,
    QVBoxLayout,
    QWidget,
)
from widgets import STYLE, Agenda, Dates, Preview, VaultDialog, button, divider, label
from workspace import Preferences


def profile_for(directory, parent):
    profile = QWebEngineProfile("PersonalOS", parent)
    profile.setPersistentStoragePath(str(directory / "Browser"))
    profile.setHttpCacheType(QWebEngineProfile.HttpCacheType.MemoryHttpCache)
    profile.setPersistentCookiesPolicy(
        QWebEngineProfile.PersistentCookiesPolicy.AllowPersistentCookies
    )
    profile.downloadRequested.connect(save_draft)
    return profile


class Window(QMainWindow):
    def __init__(self, profile, settings, home=SITE):
        super().__init__()
        self.setWindowTitle("Personal OS")
        self.resize(1380, 900)
        self.setMinimumSize(820, 540)
        self.account = ""
        self.settings = settings
        self.prefs = Preferences()
        self.seen = set()
        self.archiving = False
        self.syncing = False
        self.paused = False
        self.dialog = None
        self.library = None
        self.view = QWebEngineView(self)
        self.page = WorkspacePage(profile, self.view, home)
        self.view.setPage(self.page)
        self.bridge = Bridge(self.page)
        self.bridge.changed.connect(self.update_account)
        self.page.file_warning.connect(self.toast)
        self.bridge.warning.connect(self.toast)
        self.bridge.progress.connect(self.toast)
        self.agenda = Agenda(self.calendar, self.capture)
        base = QWidget(self)
        layout = QVBoxLayout(base)
        layout.setContentsMargins(0, 0, 0, 0)
        layout.setSpacing(0)
        self.bar = QWidget()
        self.bar.setObjectName("bar")
        row = QHBoxLayout(self.bar)
        row.setContentsMargins(16, 8, 16, 8)
        row.setSpacing(9)
        row.addWidget(label("Personal OS", "brand"))
        row.addWidget(label("·  Windows", "subtle"))
        row.addStretch()
        self.capture_button = button("速记", self.capture)
        self.capture_button.setToolTip("Ctrl + Shift + I")
        self.library_button = button("Zotero 与书架", self.reading_room, "link")
        self.library_button.setToolTip(
            "直接读取 Zotero 文库与 PDF 附件  ·  Ctrl+Shift+L"
        )
        row.addWidget(self.library_button)
        row.addWidget(self.capture_button)
        row.addWidget(button("桌面小组件", self.toggle_agenda))
        row.addWidget(button("Vault 设置", self.configure))
        self.sync_button = button("Sync to Obsidian", self.sync, "primary")
        row.addWidget(self.sync_button)
        self.bar.setVisible(False)
        layout.addWidget(self.bar)
        layout.addWidget(divider())
        layout.addWidget(self.view, 1)
        self.setCentralWidget(base)
        self.statusBar().setSizeGripEnabled(False)
        self.statusBar().hide()
        self.message_timer = QTimer(self, interval=9000, singleShot=True)
        self.message_timer.timeout.connect(self.statusBar().hide)
        QShortcut(QKeySequence("Ctrl+Shift+I"), self, activated=self.capture)
        QShortcut(QKeySequence("Ctrl+Shift+L"), self, activated=self.reading_room)
        QShortcut(QKeySequence("Ctrl+Shift+O"), self, activated=self.sync)
        QShortcut(QKeySequence("Ctrl+R"), self, activated=self.view.reload)
        self.archive_timer = QTimer(self, interval=10000)
        self.archive_timer.timeout.connect(self.archive)
        self.archive_timer.start()
        self.page.loadFinished.connect(self.loaded)
        self.view.load(QUrl(home))

    def loaded(self, success):
        if not success:
            self.toast("网络暂不可用，按 Ctrl+R 重新连接。")

    def toast(self, text):
        self.statusBar().showMessage(text)
        self.statusBar().show()
        self.message_timer.start()

    def update_account(self, snapshot):
        self.agenda.update_data(snapshot)
        self.bar.setVisible(bool(snapshot))
        if self.library and (not snapshot or self.account != snapshot["account"]):
            self.library.shutdown()
            self.library = None
        if not snapshot:
            if self.dialog:
                self.dialog.reject()
            self.statusBar().hide()
            self.account = ""
            self.prefs = Preferences()
            self.seen.clear()
            self.paused = self.syncing = self.archiving = False
            self.sync_button.setEnabled(True)
            return
        if self.account != snapshot["account"]:
            self.account = snapshot["account"]
            self.seen.clear()
            self.prefs = Preferences.load(self.settings, self.account)
        QTimer.singleShot(400, self, self.archive)

    def interact(self, dialog):
        owner = self.account
        self.dialog = dialog
        accepted = dialog.exec()
        self.dialog = None
        dialog.deleteLater()
        return bool(accepted and self.bridge.usable() and self.account == owner)

    def activate(self):
        if self.isMinimized():
            self.showNormal()
        self.show()
        self.raise_()
        self.activateWindow()

    def reading_room(self):
        if not self.bridge.usable():
            return
        if self.library is None:
            from reading import ReadingRoom

            self.library = ReadingRoom(self, self.bridge, self.settings, self.account)
        self.library.show()
        self.library.raise_()
        self.library.activateWindow()

    def calendar(self):
        if self.bridge.usable():
            self.activate()
            self.page.runJavaScript(
                "if(!document.querySelector('dialog[open]'))location.hash='calendar'"
            )

    def capture(self):
        if self.bridge.usable():
            self.activate()
            self.page.runJavaScript(
                "window.dispatchEvent(new Event('personal-os:capture'))"
            )

    def toggle_agenda(self):
        if self.bridge.usable():
            self.agenda.setVisible(not self.agenda.isVisible())

    def configure(self):
        if not self.bridge.usable() or self.dialog:
            return
        dialog = VaultDialog(self, self.prefs)
        if self.interact(dialog):
            try:
                dialog.result_prefs.save(self.settings, self.account)
            except (OSError, vault.VaultError) as e:
                QMessageBox.warning(self, "未保存", str(e))
                return
            self.prefs = dialog.result_prefs
            self.paused = False
            self.seen.clear()
            self.toast(
                "已保存本机设置。"
                + (
                    "Idea 自动归档已开启。"
                    if self.prefs.auto_since is not None
                    else "Idea 自动归档已关闭。"
                )
            )
            self.archive()

    def sync(self):
        if self.syncing or not self.bridge.usable() or self.dialog:
            return
        if not self.prefs.diary:
            self.configure()
            if not self.prefs.diary or not self.bridge.usable():
                return
        date_dialog = Dates(self, self.prefs.diary)
        if not self.interact(date_dialog):
            return
        period = date_dialog.interval()
        prefs = self.prefs
        self.syncing = True
        self.sync_button.setEnabled(False)
        self.toast("正在获取日记和云端复盘…")

        def finish():
            self.syncing = False
            self.sync_button.setEnabled(True)

        def preview(payload):
            if not payload or prefs != self.prefs or self.dialog:
                finish()
                return
            try:
                drafts = prefs.drafts(self.account, payload, **period)
            except (OSError, vault.VaultError, ValueError) as e:
                finish()
                QMessageBox.warning(self, "未写入任何笔记", str(e))
                return
            if not drafts:
                finish()
                self.toast("所选日期没有新增或变化的日记和复盘。")
                return
            dialog = Preview(self, drafts)
            if not self.interact(dialog):
                finish()
                return
            selected = dialog.selected()

            def write(verified):
                finish()
                if not verified or self.prefs != prefs or not self.bridge.usable():
                    return
                count = 0
                try:
                    for draft in selected:
                        count += int(draft.commit())
                except (OSError, vault.VaultError) as e:
                    QMessageBox.warning(
                        self, "同步已停止", f"已写入 {count} 篇，其余文件未写入。\n{e}"
                    )
                    return
                self.toast(f"已同步 {count} 篇 Markdown 到 {prefs.diary}")

            self.bridge.request("verify", {}, write)

        self.bridge.request("daily", period, preview)

    def archive(self):
        if (
            self.archiving
            or self.paused
            or self.dialog
            or not self.bridge.usable()
            or self.prefs.auto_since is None
        ):
            return
        prefs = self.prefs
        try:
            item = prefs.next_idea(
                self.account, self.bridge.latest.get("ideas", []), self.seen
            )
        except (OSError, vault.VaultError) as e:
            self.paused = True
            self.toast(f"已暂停自动归档，请检查 Vault 设置。{e}")
            return
        if not item:
            return
        self.archiving = True

        def received(response):
            self.archiving = False
            if prefs != self.prefs or not self.bridge.usable():
                return
            if not response:
                self.paused = True
                return
            if item not in self.bridge.latest.get("ideas", []):
                return
            try:
                draft = vault.idea(
                    prefs.root,
                    prefs.ideas,
                    self.account,
                    item,
                    response["summary"],
                    response["original"],
                )
                draft.commit()
                self.seen.add(item["id"])
                self.toast(f"Idea 已归档至 {draft.name}")
                QTimer.singleShot(1500, self, self.archive)
            except (OSError, vault.VaultError, ValueError) as e:
                self.paused = True
                self.toast(f"已暂停自动归档，请检查 Vault 设置。{e}")

        self.bridge.request(
            "summary", {"id": item["id"], "prompt": prefs.prompt}, received
        )

    def closeEvent(self, event):
        if self.library and not self.library.close():
            event.ignore()
            return
        self.archive_timer.stop()
        if self.library:
            self.library.shutdown()
            self.library = None
        self.bridge.poller.stop()
        self.bridge.lock()
        self.agenda.close()
        super().closeEvent(event)


def main():
    app = QApplication(sys.argv[:1])
    app.setOrganizationName("Personal OS")
    app.setApplicationName("Personal OS")
    app.setStyle("Fusion")
    app.setStyleSheet(STYLE)
    for icon in (
        Path(__file__).with_name("logo.svg"),
        Path(__file__).resolve().parents[1] / "web" / "public" / "logo.svg",
    ):
        if icon.exists():
            app.setWindowIcon(QIcon(str(icon)))
            break
    if sys.argv[1:] == ["--check-login"]:
        from probe import check_login

        return check_login(app)
    data = Path(
        QStandardPaths.writableLocation(
            QStandardPaths.StandardLocation.AppLocalDataLocation
        )
    )
    profile = profile_for(data, app)
    win = Window(profile, QSettings())
    win.show()
    status = app.exec()
    win.deleteLater()
    QCoreApplication.sendPostedEvents(None, QEvent.Type.DeferredDelete)
    return status


if __name__ == "__main__":
    sys.exit(main())
