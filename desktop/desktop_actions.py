"""Windows commands for the workbench, without exposing Qt in the page's JavaScript world."""

from __future__ import annotations

import json

from PySide6.QtCore import Property, QEvent, QFile, QObject, QTimer, Signal, Slot
from PySide6.QtWebChannel import QWebChannel
from PySide6.QtWebEngineCore import QWebEngineScript

# Only Qt's isolated application world can see this transport. The public page
# gets presentation flags and marks buttons, never a QObject or a file path.
_LISTEN = """
new QWebChannel(qt.webChannelTransport, ({objects: {tools}}) => {
    const refresh = () => {
        const root = document.documentElement;
        if (tools.state) root.dataset.osDesktop = tools.state.split(':')[1];
        else delete root.dataset.osDesktop;
        document.dispatchEvent(new Event('personal-os:desktop'));
    };
    tools.updated.connect(refresh);
    refresh();
    document.addEventListener('click', event => {
        if (!event.isTrusted || !tools.state || event.button !== 0) return;
        const button = event.target.closest?.('button[data-desktop-action]:enabled');
        if (!button || !button.closest('[data-os-ready="workspace"]') ||
            !button.matches('#desktop-tools button, header.section > .actions > button')) return;
        tools.invoke(button.dataset.desktopAction, Number(tools.state.split(':')[0]));
    }, true);
});
"""


class DesktopActions(QObject):
    updated = Signal()

    def __init__(self, window):
        super().__init__(window)
        self.window = window
        self._state = ""
        self.channel = QWebChannel(self)
        self.channel.registerObject("tools", self)
        world = QWebEngineScript.ScriptWorldId.ApplicationWorld.value
        window.page.setWebChannel(self.channel, world)
        code = QFile(":/qtwebchannel/qwebchannel.js")
        if not code.open(QFile.OpenModeFlag.ReadOnly):
            raise RuntimeError("Missing Qt WebChannel script")
        script = QWebEngineScript()
        script.setName("Personal OS desktop controls")
        script.setWorldId(world)
        script.setInjectionPoint(QWebEngineScript.InjectionPoint.DocumentReady)
        script.setRunsOnSubFrames(False)
        script.setSourceCode(
            "(() => {if (location.origin + location.pathname !== "
            + json.dumps(window.page.home)
            + ") return;\n"
            + bytes(code.readAll()).decode()
            + "\n"
            + _LISTEN
            + "\n})();"
        )
        window.page.scripts().insert(script)
        window.agenda.installEventFilter(self)

    @Property(str, notify=updated)
    def state(self):
        return self._state

    def eventFilter(self, watched, event):
        if event.type() in (QEvent.Type.Show, QEvent.Type.Hide):
            self.refresh()
        return False

    def refresh(self):
        w = self.window
        state = ""
        if w.account and w.account == w.bridge.account and w.bridge.usable():
            state = f"{w.bridge.generation}:ready"
            if w.agenda.isVisible():
                state += " agenda"
            if w.syncing:
                state += " syncing"
        if self._state != state:
            self._state = state
            self.updated.emit()

    @Slot(str, int)
    def invoke(self, action, generation):
        # Let the menu close before Qt opens a modal window. Recheck the
        # session when dispatching in case an account switch happened meanwhile.
        def dispatch():
            w = self.window
            if not (
                self._state
                and generation == w.bridge.generation
                and w.bridge.usable()
                and w.account == w.bridge.account
                and not w.dialog
            ):
                return
            callback = {
                "library": w.reading_room,
                "agenda": w.toggle_agenda,
                "vault": w.configure,
                "sync": w.sync,
            }.get(action)
            if callback:
                callback()

        QTimer.singleShot(0, self, dispatch)
