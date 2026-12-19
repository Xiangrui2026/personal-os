"""Exercise the packaged WebEngine without accessing a user's browser profile."""

from contextlib import closing

from bridge import IAM, SITE, WorkspacePage, same_origin
from PySide6.QtCore import QCoreApplication, QEvent, Qt, QTimer, QUrl
from PySide6.QtWebEngineCore import QWebEngineProfile
from PySide6.QtWebEngineWidgets import QWebEngineView


def check_login(app):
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
    view = QWebEngineView()
    view.setAttribute(Qt.WidgetAttribute.WA_DontShowOnScreen)
    page = WorkspacePage(profile, view)
    view.setPage(page)
    view.show()
    clicked = False
    checking = False

    def poll():
        nonlocal checking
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

    check = QTimer(view, interval=350)
    check.timeout.connect(poll)
    check.start()
    QTimer.singleShot(60000, view, lambda: app.exit(5))
    view.load(QUrl(SITE))
    result = app.exec()
    check.stop()
    view.deleteLater()
    QCoreApplication.sendPostedEvents(None, QEvent.Type.DeferredDelete)
    profile.deleteLater()
    QCoreApplication.sendPostedEvents(None, QEvent.Type.DeferredDelete)
    return result
