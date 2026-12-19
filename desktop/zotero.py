"""Read-only Zotero Local API v3. No redirects. Only resolve an attachment selected by the user."""

from __future__ import annotations

import hashlib
import json
import re
from dataclasses import dataclass, field
from html.parser import HTMLParser
from http.client import HTTPConnection, HTTPException
from pathlib import Path
from threading import Event
from urllib.parse import urlsplit
from urllib.request import url2pathname

KEY = re.compile(r"[A-Z0-9]{8}")
SETUP = "在 Zotero 的「设置 → 高级」中允许本机其他应用与 Zotero 通信，再重新连接。"


class LibraryError(Exception):
    """A message suitable for display in the local library panel."""


@dataclass(frozen=True)
class Attachment:
    key: str
    filename: str


@dataclass
class Work:
    kind: str
    source_key: str
    title: str
    authors: str = ""
    year: str = ""
    doi: str = ""
    url: str = ""
    notes: str = ""
    categories: tuple[str, ...] = ()
    tags: tuple[str, ...] = ()
    abstract_en: str = ""
    abstract_zh: str = ""
    folders: tuple[str, ...] = ()
    attachments: list[Attachment] = field(default_factory=list)
    path: Path | None = None

    def payload(self, path=None):
        return {
            "kind": self.kind,
            "sourceKey": self.source_key,
            "title": self.title[:512],
            "authors": self.authors[:4096],
            "year": self.year[:32],
            "doi": self.doi[:256],
            "url": self.url,
            "notes": self.notes,
            "categories": list(self.categories),
            "tags": list(self.tags),
            "abstractEn": self.abstract_en,
            "abstractZh": self.abstract_zh,
            "path": path,
        }


@dataclass
class Library:
    # Local keys and parent pointers never travel with a work's metadata.
    folders: dict[str, tuple[str, str]] = field(default_factory=dict)
    works: list[Work] = field(default_factory=list)
    skipped: int = 0


def web_link(text):
    text = text.strip()
    if len(text) > 4096 or re.search(r"[\s\\\x00-\x1f]", text):
        return ""
    try:
        link = urlsplit(text)
        if link.scheme in ("http", "https") and link.hostname and link.username is None:
            return text
    except ValueError:
        pass
    return ""


class _Note(HTMLParser):
    """Keep Zotero note paragraphs, discard HTML and embedded resources."""

    def __init__(self):
        super().__init__()
        self.parts = []

    def handle_starttag(self, tag, attrs):
        if tag in ("br", "p", "div", "li", "tr", "blockquote", "h1", "h2", "h3"):
            self.parts.append("\n")
        if tag == "li":
            self.parts.append("- ")

    def handle_data(self, data):
        self.parts.append(data)

    def text(self, html):
        self.feed(html)
        self.close()
        return "\n".join(
            s.strip() for s in "".join(self.parts).splitlines() if s.strip()
        )


def _annotation(item):
    passage = item.get("annotationText", "").strip()
    comment = item.get("annotationComment", "").strip()
    page = item.get("annotationPageLabel")
    lines = []
    if passage:
        lines.append("> " + passage.replace("\n", "\n> "))
    if comment:
        lines.append(comment)
    if page and lines:
        lines.insert(0, f"**第 {page} 页**")
    return "\n\n".join(lines)


def _work(key, item):
    authors = []
    for creator in item.get("creators", []):
        name = creator.get("name") or " ".join(
            filter(None, (creator.get("firstName"), creator.get("lastName")))
        )
        if name:
            authors.append(name)
    year = re.search(r"\b\d{4}\b", item.get("date", ""))
    abstract = (item.get("abstractNote") or "").strip()
    chinese = len(re.findall(r"[\u4e00-\u9fff]", abstract)) > len(abstract) * 0.25
    tags = tuple(
        dict.fromkeys(
            t["tag"].strip() for t in item.get("tags", []) if t.get("tag", "").strip()
        )
    )
    return Work(
        kind="paper",
        abstract_en="" if chinese else abstract,
        abstract_zh=abstract if chinese else "",
        tags=tags,
        source_key=f"zotero:{key}",
        title=item.get("title") or item.get("filename") or "未命名文献",
        authors=", ".join(authors),
        year=year[0] if year else "",
        doi=item.get("DOI", ""),
        url=web_link(item.get("url", "")),
        folders=tuple(item.get("collections", ())),
    )


class LocalAPI:
    def __init__(self, cancel: Event):
        self.cancel = cancel
        self.server_id = ""

    def _page(self, resource, start):
        # Fixed loopback, no proxy, no redirect handling, no web session or API key.
        conn = HTTPConnection("127.0.0.1", 23119, timeout=8)
        headers = {"Zotero-API-Version": "3", "Accept": "application/json"}
        if self.server_id:
            headers["Zotero-Server-ID"] = self.server_id
        try:
            conn.request(
                "GET",
                f"/api/users/0/{resource}?limit=100&start={start}",
                headers=headers,
            )
            response = conn.getresponse()
            if response.status == 403:
                raise LibraryError(SETUP)
            if response.status != 200:
                raise LibraryError(
                    f"Zotero 返回 {response.status}。请检查版本后重新连接。"
                )
            instance = response.getheader("Zotero-Server-ID", "")
            if self.server_id and instance != self.server_id:
                raise LibraryError("Zotero 文库已切换，请重新连接。")
            if re.fullmatch(r"[a-zA-Z0-9_-]{1,128}", instance):
                self.server_id = instance
            limit = 32 * 1024 * 1024
            body = response.read(limit + 1)
            if len(body) > limit:
                raise LibraryError("单批文献内容过大，请检查 Zotero 中的大型笔记。")
            return json.loads(body), response.getheader("Total-Results")
        except (HTTPException, OSError) as error:
            raise LibraryError(
                "未连接到本机 Zotero。请打开 Zotero，确认「设置 → 高级」允许本机通信，然后重新连接。"
            ) from error
        finally:
            conn.close()

    def _rows(self, resource):
        start = 0
        seen = set()
        while not self.cancel.is_set():
            rows, total = self._page(resource, start)
            if not isinstance(rows, list):
                raise LibraryError("Zotero 数据格式异常，请更新后重试。")
            if not rows:
                return
            previous = len(seen)
            for row in rows:
                key = row["key"]
                if KEY.fullmatch(key) and key not in seen:
                    seen.add(key)
                    yield key, row["data"]
            start += len(rows)
            if total is not None and start >= int(total):
                return
            if len(seen) == previous:
                raise LibraryError("Zotero 分页结果重复，请刷新文库。")

    def load(self):
        result = Library()
        for key, data in self._rows("collections"):
            result.folders[key] = (data["name"], data.get("parentCollection") or "")
        works = {}
        attachments = {}
        notes = []
        # /items includes children. Parent and attachment can come on later pages.
        for key, data in self._rows("items"):
            kind = data.get("itemType")
            parent = data.get("parentItem")
            if kind in ("annotation", "note"):
                if parent:
                    text = (
                        _annotation(data)
                        if kind == "annotation"
                        else _Note().text(data.get("note", ""))
                    )
                    if text:
                        notes.append((parent, text))
                continue
            if kind == "attachment":
                name = data.get("filename", "")
                if not (
                    name.lower().endswith(".pdf")
                    or data.get("contentType") == "application/pdf"
                ):
                    continue
                attachments[key] = (parent or key, Attachment(key, name))
            if not parent:
                works[key] = _work(key, data)
        for parent, file in attachments.values():
            if parent in works:
                works[parent].attachments.append(file)
        grouped = {}
        for parent, text in notes:
            if parent in attachments:
                parent = attachments[parent][0]
            if parent in works:
                grouped.setdefault(parent, []).append(text)
        for key, lines in grouped.items():
            works[key].notes = "\n\n".join(lines)
        for work in works.values():
            if self.server_id:
                scope = hashlib.sha256(self.server_id.encode()).hexdigest()[:16]
                work.source_key = f"zotero:{scope}-{work.source_key[7:]}"
            work.categories = tuple(
                dict.fromkeys(
                    folder_path(result.folders, k)
                    for k in work.folders
                    if k in result.folders
                )
            )
        result.works = list(works.values())
        return result

    def attachment(self, key: str) -> Path:
        """Resolve a user-selected attachment on the same local instance as its metadata."""
        if not KEY.fullmatch(key):
            raise LibraryError("附件编号无效。")
        conn = HTTPConnection("127.0.0.1", 23119, timeout=8)
        headers = {"Zotero-API-Version": "3"}
        if self.server_id:
            headers["Zotero-Server-ID"] = self.server_id
        try:
            conn.request(
                "GET", f"/api/users/0/items/{key}/file/view/url", headers=headers
            )
            response = conn.getresponse()
            if response.status != 200 or (
                self.server_id
                and response.getheader("Zotero-Server-ID") != self.server_id
            ):
                raise LibraryError(
                    "本机附件不可用。请在 Zotero 中下载附件，再刷新文库。"
                )
            raw = response.read(16385)
            if len(raw) > 16384:
                raise LibraryError("附件路径过长。")
            return local_pdf(raw.decode("utf-8").strip())
        except (HTTPException, OSError) as error:
            raise LibraryError(
                "无法读取附件。请确认 Zotero 正在运行，并且 PDF 已下载到本机。"
            ) from error
        finally:
            conn.close()


def local_pdf(url):
    parts = urlsplit(url)
    if parts.scheme != "file" or parts.netloc or parts.query or parts.fragment:
        raise LibraryError("仅可打开本机 PDF。")
    path = Path(url2pathname(parts.path))
    if (
        not path.is_absolute()
        or str(path).startswith(("\\\\", "//"))
        or ":" in str(path)[2:]
        or path.suffix.lower() != ".pdf"
        or not path.is_file()
    ):
        raise LibraryError("请在 Zotero 中下载 PDF 附件，再刷新文库。")
    return path


def folder_path(folders, key):
    seen = set()
    names = []
    while key in folders and key not in seen:
        seen.add(key)
        name, key = folders[key]
        names.insert(0, name)
    return " / ".join(names)
