"""Exercise the packaged WebEngine without accessing a user's browser profile."""

from contextlib import closing

from bridge import IAM, same_origin
from PySide6.QtCore import (
    QCoreApplication,
    QEvent,
    QSettings,
    Qt,
    QTemporaryDir,
    QTimer,
)
from PySide6.QtWebEngineCore import QWebEngineProfile


def check_login(app, window_type):
    # Exercise the bundled PDFium DLL and Qt reader without opening a user library.
    import pypdfium2 as pdf
    from paper_layout import raster
    from reader import Reader

    reader = Reader()
    with (
        closing(pdf.PdfDocument.new()) as document,
        closing(document.new_page(96, 128)) as sample,
    ):
        if raster(sample, 1).isNull():
            return 6
    reader.deleteLater()
    profile = QWebEngineProfile(app)  # off the record, without saved sessions
    # Use the actual window to catch missing WebChannel resources in the EXE.
    data = QTemporaryDir()
    if not data.isValid():
        return 7
    settings = QSettings(data.filePath("probe.ini"), QSettings.Format.IniFormat)
    window = window_type(profile, settings)
    window.setAttribute(Qt.WidgetAttribute.WA_DontShowOnScreen)
    window.show()
    page = window.page
    clicked = False
    checking = False

    def poll():
        nonlocal checking
        if window.tools.state or window.view.geometry() != window.rect():
            app.exit(8)
            return
        if checking or not (page.is_workspace() or same_origin(page.url(), IAM)):
            return
        checking = True

        def ready(value):
            nonlocal clicked, checking
            checking = False
            if page.is_workspace() and not clicked and value == "welcome":
                clicked = True
                page.runJavaScript(
                    """document.querySelector('a[href="/login"]').click()"""
                )
            elif clicked and same_origin(page.url(), IAM) and value == "iam":
                app.exit(0)

        page.runJavaScript(
            """document.querySelector('input[type="password"]') ? 'iam' :
            document.querySelector('a[href="/login"]') ? 'welcome' : 'waiting'""",
            ready,
        )

    check = QTimer(window, interval=350)
    check.timeout.connect(poll)
    check.start()
    QTimer.singleShot(60000, window, lambda: app.exit(5))
    result = app.exec()
    check.stop()
    window.close()
    window.agenda.deleteLater()
    window.deleteLater()
    QCoreApplication.sendPostedEvents(None, QEvent.Type.DeferredDelete)
    profile.deleteLater()
    QCoreApplication.sendPostedEvents(None, QEvent.Type.DeferredDelete)
    return result
