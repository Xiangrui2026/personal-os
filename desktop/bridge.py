"""Account and data interface to the logged-in, first-party workbench page.

Qt controls are isolated in desktop_actions. Neither file paths nor a
writable filesystem API enter the page. HTTP-only cookies stay in WebEngine.
"""

from __future__ import annotations

import json
import re
import secrets
import time
from pathlib import Path

from PySide6.QtCore import QObject, QTimer, QUrl, Signal
from PySide6.QtWebEngineCore import QWebEnginePage, QWebEngineSettings
from PySide6.QtWidgets import QFileDialog

SITE = "https://os.shitpool.click/"
IAM = "https://iam.shitpool.click/"


def same_origin(url: QUrl, origin: str) -> bool:
    source = QUrl(origin)
    return (
        url.isValid()
        and url.scheme() == source.scheme()
        and url.host() == source.host()
        and url.port(443) == source.port(443)
        and not url.userInfo()
    )


DRAFT_TYPES = {
    "application/pdf": (".pdf",),
    "image/jpeg": (".jpg", ".jpeg"),
    "image/png": (".png",),
    "image/webp": (".webp",),
}
DRAFT_EXTENSIONS = {ext for group in DRAFT_TYPES.values() for ext in group}
DRAFT_ORIGINAL = re.compile(r"/api/drafts/([a-f0-9]{32})/original")


READING_ORIGINAL = re.compile(r"/api/library/[a-f0-9]{32}/files/([a-f0-9]{32})")


class WorkspacePage(QWebEnginePage):
    file_warning = Signal(str)

    def __init__(self, profile, parent, home=SITE):
        super().__init__(profile, parent)
        self.home = home
        self.session = lambda: None
        for option in (
            "JavascriptCanOpenWindows",
            "LocalContentCanAccessRemoteUrls",
            "LocalContentCanAccessFileUrls",
            "AllowRunningInsecureContent",
            "PluginsEnabled",
        ):
            self.settings().setAttribute(
                getattr(QWebEngineSettings.WebAttribute, option), False
            )

    def acceptNavigationRequest(self, url, navigation_type, is_main_frame):
        return is_main_frame and (same_origin(url, self.home) or same_origin(url, IAM))

    def createWindow(self, window_type):
        return None

    def draft_session(self):
        if self.is_workspace() and self.url().fragment() == "drafts":
            return self.session()
        return None

    def chooseFiles(self, mode, old_files, accepted_mime_types):
        session = self.draft_session()
        if (
            not session
            or mode != self.FileSelectionMode.FileSelectOpen
            or not accepted_mime_types
            or set(accepted_mime_types).difference(DRAFT_TYPES, DRAFT_EXTENSIONS)
        ):
            return []
        # Do not accept a filename or initial directory supplied by web content.
        selected, _ = QFileDialog.getOpenFileName(
            self.parent(),
            "选择一份草稿纸",
            "",
            "草稿纸 (*.pdf *.jpg *.jpeg *.png *.webp)",
        )
        if not selected or self.draft_session() != session:
            return []
        path = Path(selected)
        limit = (100 if path.suffix.lower() == ".pdf" else 16) * 1024 * 1024
        try:
            if (
                path.is_absolute()
                and path.suffix.lower() in DRAFT_EXTENSIONS
                and not path.is_symlink()
                and path.is_file()
                and 0 < path.stat().st_size <= limit
            ):
                return [str(path)]
        except OSError:
            pass
        self.file_warning.emit(
            "请选择 100 MiB、50 页以内的 PDF，或 16 MiB 以内的 JPEG、PNG、WebP 图片。"
        )
        return []

    def javaScriptConsoleMessage(self, level, message, line_number, source_id):
        # Avoid accidentally printing private data or sensitive redirect URLs.
        pass

    def is_workspace(self):
        return same_origin(self.url(), self.home) and self.url().path() == "/"


def save_draft(item):
    """Require a deliberate save from the authenticated workspace's original-file link."""
    page, url = item.page(), item.url()
    paper = READING_ORIGINAL.fullmatch(url.path())

    def active():
        if not isinstance(page, WorkspacePage):
            return None
        if paper:
            return (
                page.session()
                if page.is_workspace() and page.url().fragment() == "library"
                else None
            )
        return page.draft_session()

    session = active()
    found = paper or DRAFT_ORIGINAL.fullmatch(url.path())
    suffixes = DRAFT_TYPES.get(item.mimeType())
    if paper and item.mimeType() != "application/pdf":
        suffixes = None
    if (
        not session
        or item.isSavePageDownload()
        or not same_origin(url, page.home)
        or url.hasQuery()
        or url.hasFragment()
        or not found
        or not suffixes
    ):
        item.cancel()
        return
    selected, _ = QFileDialog.getSaveFileName(
        page.parent(),
        "保存批注原件" if paper else "保存草稿原文件",
        ("paper-" if paper else "draft-") + f"{found[1][:8]}{suffixes[0]}",
        ("论文原件 (" if paper else "草稿原件 (")
        + " ".join("*" + ext for ext in suffixes)
        + ")",
    )
    path = Path(selected)
    if (
        not selected
        or active() != session
        or not path.is_absolute()
        or path.suffix.lower() not in suffixes
        or path.is_symlink()
        or ":" in path.name
    ):
        item.cancel()
        return
    item.setDownloadDirectory(str(path.parent))
    item.setDownloadFileName(path.name)
    item.accept()


# Execute only these fixed operations. All variable values enter as encoded JSON.
START_REQUEST = """
(key, req) => {
  const {account, action, payload} = req;
  const run = async () => {
    if (window.osSnapshot?.account !== account) throw 401;
    const get = async (path, body, method='POST') => {
      const options = {cache:'no-store',credentials:'same-origin',redirect:'error',
        headers:{'Content-Type':'application/json','X-Personal-OS':account}};
      if (body) {options.method=method;options.body=JSON.stringify(body);}
      const r=await fetch('/api/'+path,options);
      if (!r.ok) throw r.status;
      return r.json();
    };
    const check=async () => {
      const r=await get('board?since='+(window.osSnapshot?.version??-1));
      if (r.account!==account || window.osSnapshot?.account!==account) throw 401;
      if (r.board && document.hidden) window.dispatchEvent(new Event('personal-os:refresh'));
    };
    if (action==='verify') {await check(); return true;}
    if (action==='reading') {
      const {op, id, data}=payload;
      const item=typeof id==='string' && /^[a-f0-9]{32}$/.test(id) ? 'library/'+id : '';
      const live=async suffix => {
        const response=await fetch('/api/'+item+suffix,{method:'POST',cache:'no-store',
          credentials:'same-origin',redirect:'error',headers:{'Content-Type':'application/json',
          'X-Personal-OS':account,'Accept':'text/event-stream'},body:JSON.stringify(data)});
        if (!response.ok) throw response.status;
        if (!response.headers.get('content-type')?.includes('text/event-stream')) return response.json();
        const reader=response.body.getReader(), decoder=new TextDecoder();
        let buffer='', stage='正在处理', count=0;
        for (;;) {
          const chunk=await reader.read();
          if (chunk.done) throw 502;
          buffer+=decoder.decode(chunk.value,{stream:true});
          const lines=buffer.split('\\n');
          buffer=lines.pop();
          for (const line of lines) {
            if (!line.startsWith('data:')) continue;
            const event=JSON.parse(line.slice(5));
            if (event.type==='error') throw event.status;
            if (event.type==='done') return event.value;
            if (event.type==='stage') { stage=event.label;count=0; }
            if (event.type==='thinking') {
              window[key]=JSON.stringify({progress:stage+' · 模型正在思考 · '+event.bytes+' 字节'});
              continue;
            }
            if (event.type==='progress') count=event.count;
            if (event.type==='delta') count+=event.text.length;
            window[key]=JSON.stringify({progress:stage+(count?' · '+count+' 字':'')});
          }
        }
      };
      let result;
      if (op==='search') {
        const {items}=await get('library?'+new URLSearchParams({q:data.q,kind:data.kind}));
        result={items:items.map(({sourceKey})=>({sourceKey}))};
      } else if (op==='find') {
        const resultList=await get('library?sourceKey='+encodeURIComponent(data.sourceKey));
        const first=resultList.items[0];
        result=first&&/^[a-f0-9]{32}$/.test(first.id)?await get('library/'+first.id):{};
      } else if (op==='create') result=await get('library',data);
      else if (!item) throw 400;
      else if (op==='detail') result=await get(item);
      else if (op==='update') result=await get(item,data,'PUT');
      else if (op==='note') result=await get(item+'/notes',data);
      else if (op==='page') result=await get(item+'/pages?document='+encodeURIComponent(data.document)+'&page='+Number(data.page));
      else if (op==='translate') result=await live('/translate');
      else if (op==='summary') result=await live('/summary');
      else if (op==='merge') result=await live('/merge');
      else throw 400;
      await check();
      return result;
    }
    if (action==='daily') {
      const b=await get('board');
      if (b.account!==account) throw 401;
      const inside = d => d>=payload.first && d<=payload.last;
      const reports=payload.first===payload.last ?
        [(await get('daily?date='+encodeURIComponent(payload.first))).report].filter(Boolean) :
        (await get('reviews')).filter(r=>r.key.startsWith('day:') && inside(r.key.slice(4)));
      await check();
      return {entries:b.board.diary.filter(e=>inside(e.date)),reports};
    }
    if (action==='summary') {
      const result=await window.osSummary(payload, (count,phase)=>{
        window[key]=JSON.stringify({progress:count,phase});
      });
      await check();
      return result;
    }
    throw 400;
  };
  run().then(value=>{window[key]=JSON.stringify({value});},
      e=>{window[key]=JSON.stringify({error:Number(e?.status)||Number(e)||0});});
}
"""


class Bridge(QObject):
    changed = Signal(object)
    warning = Signal(str)
    progress = Signal(str)
    reading_progress = Signal(str)

    def __init__(self, page):
        super().__init__(page)
        self.page = page
        page.session = lambda: (
            (self.account, self.generation) if self.usable() else None
        )
        self.account = ""
        self.latest = None
        self.generation = 0
        self.verified = 0.0
        self.verifying = False
        self.poller = QTimer(self, interval=2000)
        self.poller.timeout.connect(self.poll)
        page.loadStarted.connect(self.lock)
        page.loadFinished.connect(self.poll)
        page.renderProcessTerminated.connect(self.lock)
        self.poller.start()

    def lock(self, *_):
        was = self.account
        self.generation += 1
        self.account = ""
        self.latest = None
        self.verified = 0.0
        self.verifying = False
        if was:
            self.changed.emit(None)

    def usable(self):
        return (
            bool(self.account)
            and self.page.is_workspace()
            and time.monotonic() - self.verified < 45
        )

    def poll(self, *_):
        if not self.page.is_workspace():
            if self.account:
                self.lock()
            return
        if self.account and not self.usable():
            self.lock()
        generation = self.generation

        def received(value):
            if generation != self.generation or not self.page.is_workspace():
                return
            if not value or not isinstance(value, str):
                self.lock()
                return
            snapshot = json.loads(value)
            if not isinstance(snapshot, dict) or not snapshot.get("account"):
                self.lock()
                return
            account = snapshot["account"]
            if self.account and account != self.account:
                self.lock()
                return
            if self.verifying:
                return
            if time.monotonic() - self.verified >= 25 or not self.account:
                self.verifying = True

                def done(ok):
                    self.verifying = False
                    if ok:
                        self.verified = time.monotonic()
                        self.account = account
                        self.publish(snapshot)

                self.request("verify", {}, done, expected=account)
            else:
                self.publish(snapshot)

        self.page.runJavaScript("JSON.stringify(window.osSnapshot ?? null)", received)

    def publish(self, snapshot):
        if snapshot != self.latest:
            self.latest = snapshot
            self.changed.emit(snapshot)

    def request(self, action, payload, callback, expected=None):
        if not self.page.is_workspace() or (not expected and not self.usable()):
            self.lock()
            return
        account = expected or self.account
        key = json.dumps("__osQt" + secrets.token_hex(12))
        args = json.dumps(
            {"account": account, "action": action, "payload": payload},
            ensure_ascii=True,
        )
        generation = self.generation
        timeout = (
            12 if action == "verify" else 660 if action in ("reading", "summary") else 240
        )
        deadline = time.monotonic() + timeout

        def wait():
            if generation != self.generation or not self.page.is_workspace():
                return
            self.page.runJavaScript(
                f"(()=>{{const v=window[{key}]; if(v)delete window[{key}];return v || '';}})()",
                receive,
            )

        def receive(raw):
            nonlocal deadline
            if generation != self.generation or not self.page.is_workspace():
                return
            if not raw and time.monotonic() < deadline:
                QTimer.singleShot(250, self, wait)
                return
            result = json.loads(raw) if raw else {"error": 0}
            if "progress" in result and action == "reading":
                deadline = time.monotonic() + timeout
                self.reading_progress.emit(str(result["progress"]))
                QTimer.singleShot(180, self, wait)
                return
            if "progress" in result and action == "summary":
                deadline = time.monotonic() + timeout
                phase = result.get("phase") or f"已收到 {result['progress']} 字"
                self.progress.emit(f"正在总结 Idea · {phase}")
                QTimer.singleShot(200, self, wait)
                return
            if "error" in result:
                code = result["error"]
                if code in (401, 403) or action == "verify":
                    self.lock()
                if action == "reading" and generation == self.generation:
                    callback({"error": code})
                    return
                if code not in (401, 403):
                    self.warning.emit(
                        {
                            412: "已暂停 Idea 归档，请先在 AI 设置中填写个人 API Key。",
                            429: "服务繁忙，请稍后重试。",
                            502: "AI 接口暂不可用，请检查模型和密钥。",
                        }.get(code, "未能完成请求，请检查网络和登录状态。")
                    )
                if generation == self.generation:
                    callback(None)
            else:
                callback(result["value"])

        self.page.runJavaScript(f"({START_REQUEST})({key},{args});")
        QTimer.singleShot(120, self, wait)
