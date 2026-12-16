"""Local Markdown boundary. Paths come from native pickers, never from the service."""

from __future__ import annotations

import difflib
import hashlib
import os
import re
import stat
import tempfile
from dataclasses import dataclass
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

ZONE = timezone(timedelta(hours=8))
PREFIX = "<!-- personal-os:"
CLOSE = "<!-- personal-os:end -->"
OPEN = re.compile(
    r"^<!-- personal-os:daily ([a-f0-9]{16}) (\d{4}-\d\d-\d\d) ([a-f0-9]{64}) -->$",
    re.MULTILINE,
)
MAX_BYTES = 12 * 1024 * 1024


class VaultError(Exception):
    """A conflict or unsafe selection. Show the message and leave the note intact."""


def digest(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def owner_key(account: str) -> str:
    if not account:
        raise VaultError("请先登录。")
    return digest(account)[:16]


def _checked(path: Path, *, directory: bool):
    try:
        info = path.lstat()
    except FileNotFoundError:
        raise VaultError("找不到所选文件或目录，请重新选择。") from None
    if (
        stat.S_ISLNK(info.st_mode)
        or getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT
    ):
        raise VaultError("不能使用符号链接、目录联接或重解析点。")
    if directory and not stat.S_ISDIR(info.st_mode):
        raise VaultError("请选择现有目录。")
    if not directory and (not stat.S_ISREG(info.st_mode) or info.st_nlink != 1):
        raise VaultError("目标必须是没有硬链接的普通 Markdown 文件。")
    if not directory and info.st_size > MAX_BYTES:
        raise VaultError("文件过大，请先在 Obsidian 中核对。")
    return info


def folder(root: str, selected: str) -> Path:
    if not root or not selected:
        raise VaultError("请先选择 Vault 和目标目录。")
    base = Path(root)
    target = Path(selected)
    if not base.is_absolute() or not target.is_absolute() or base == Path(base.anchor):
        raise VaultError("请选择本机 Vault 目录。")
    if os.name == "nt" and base.drive.startswith("\\\\"):
        raise VaultError("请使用本地磁盘上的 Vault。")
    try:
        target.relative_to(base)
    except ValueError:
        raise VaultError("目标目录必须位于所选 Vault 内。") from None
    current = Path(target.anchor)
    for part in target.parts[1:]:
        if (
            part in ("..", ".")
            or part.casefold() in {".obsidian", ".maggot", ".git", ".trash"}
            or ":" in part
            or part.endswith((" ", "."))
        ):
            raise VaultError("请避开元数据目录和特殊路径。")
        current /= part
        _checked(current, directory=True)
    if not target.resolve(strict=True).is_relative_to(base.resolve(strict=True)):
        raise VaultError("目标超出 Vault 范围。")
    return target


def _note(root: str, selected: str, name: str) -> Path:
    if not re.fullmatch(
        r"(?:\d{4}-\d{2}-\d{2}|Idea \d{4}-\d{2}-\d{2} \d{6} [a-f0-9]{16})\.md", name
    ):
        raise VaultError("文件名无效。")
    return folder(root, selected) / name


def _read(path: Path) -> bytes | None:
    if not os.path.lexists(path):
        return None
    _checked(path, directory=False)
    return path.read_bytes()


@dataclass(frozen=True)
class Draft:
    root: str
    selected: str
    name: str
    before: bytes | None
    after: bytes

    @property
    def path(self):
        return _note(self.root, self.selected, self.name)

    @property
    def changes(self):
        if self.before is None:
            return self.after.decode("utf-8-sig")
        return "".join(
            difflib.unified_diff(
                self.before.decode("utf-8-sig").splitlines(keepends=True),
                self.after.decode("utf-8-sig").splitlines(keepends=True),
                fromfile="本地笔记",
                tofile="同步后",
                n=2,
            )
        )

    def commit(self):
        """Call only after native confirmation, or under an explicit new-Idea grant."""
        path = self.path
        if self.before == self.after:
            return False
        if len(self.after) > MAX_BYTES:
            raise VaultError("同步内容过长，已取消。")
        if _read(path) != self.before:
            raise VaultError("文件已被其他程序修改，请重新预览。")
        with tempfile.NamedTemporaryFile(
            dir=path.parent, prefix=".personal-os-", suffix=".tmp", delete=False
        ) as handle:
            temp = Path(handle.name)
            try:
                handle.write(self.after)
                handle.flush()
                os.fsync(handle.fileno())
            except OSError:
                handle.close()
                temp.unlink(missing_ok=True)
                raise
        try:
            if self.path != path or _read(path) != self.before:
                raise VaultError("文件在写入前发生变化，已取消。")
            if self.before is None:
                if os.name == "nt":
                    os.rename(temp, path)  # on Windows this fails if destination exists
                else:
                    os.link(temp, path)
            else:
                os.replace(temp, path)
        finally:
            temp.unlink(missing_ok=True)
        return True


def _text(text: str):
    normalized = text.replace("\r\n", "\n").replace("\r", "\n")
    if PREFIX in normalized or "\0" in normalized:
        raise VaultError("待写内容包含保留标记，请先核对。")
    return normalized.strip("\n")


def daily(
    root: str,
    selected: str,
    account: str,
    day: str,
    entries: list[dict],
    report: dict | None,
) -> Draft:
    """Upsert exactly one verified block. No parse/serialize pass over the rest of the note."""
    if date.fromisoformat(day).isoformat() != day:
        raise VaultError("日期无效。")
    token = owner_key(account)
    name = day + ".md"
    path = _note(root, selected, name)
    old = _read(path)
    try:
        existing = (old or b"").decode("utf-8")
    except UnicodeDecodeError:
        raise VaultError("原有日记不是 UTF-8，请先转换编码。") from None
    if "\0" in existing:
        raise VaultError("原有日记可能不是文本文件。")
    ending = "\r\n" if "\r\n" in existing else "\n"
    parts = []
    for e in entries:
        if e["date"] == day and e["body"].strip():
            subject = " ".join(_text(e["topic"]).splitlines())
            parts.append("### " + subject + "\n\n" + _text(e["body"]))
    sections = []
    if parts:
        sections.append("## 日记\n\n" + "\n\n".join(parts))
    if report and report.get("key") == "day:" + day and report["body"].strip():
        sections.append("## 每日复盘\n\n" + _text(report["body"]))
        if report.get("extra", "").strip():
            sections.append("### 补充材料\n\n" + _text(report["extra"]))
    if not sections:
        raise VaultError("当天没有可同步的日记或复盘。")
    body = "\n\n".join(sections).replace("\n", ending)
    header = f"<!-- personal-os:daily {token} {day} {digest(body)} -->"
    block = ending.join([header, body, CLOSE])
    if PREFIX not in existing:
        if not existing:
            existing = f"---{ending}date: {day}{ending}---{ending}{ending}# {day}"
        separator = ending if existing.endswith("\n") else ending * 2
        merged = existing + separator + block + ending
    else:
        start = existing.find(PREFIX)
        finish = existing.find(CLOSE)
        line_end = existing.find(ending, start)
        match = OPEN.fullmatch(existing[start:line_end])
        if (
            existing.count(PREFIX) != 2
            or finish <= line_end
            or not match
            or not existing[:start].endswith(("\n", "\ufeff"))
            and start != 0
        ):
            raise VaultError("同步标记不完整或存在多个同步区块，已保留原件。")
        author, stamp, checksum = match.groups()
        if author != token or stamp != day:
            raise VaultError("该笔记已有其他账号或日期的同步区块，已保留原件。")
        prior = existing[line_end + len(ending) : finish - len(ending)]
        if digest(prior) != checksum:
            raise VaultError(
                "Obsidian 中的同步区块已被手动修改，请先处理差异。区块外的笔记可自由编辑。"
            )
        merged = existing[:start] + block + existing[finish + len(CLOSE) :]
    return Draft(root, selected, name, old, merged.encode("utf-8"))


def idea_name(account: str, item: dict) -> str:
    stamp = datetime.fromtimestamp(item["created"] / 1000, ZONE).strftime(
        "%Y-%m-%d %H%M%S"
    )
    key = digest(owner_key(account) + ":" + item["id"])[:16]
    return f"Idea {stamp} {key}.md"


def has_idea(root: str, selected: str, account: str, item: dict) -> bool:
    return os.path.lexists(_note(root, selected, idea_name(account, item)))


def idea(
    root: str, selected: str, account: str, item: dict, summary: str, original: str
) -> Draft:
    name = idea_name(account, item)
    if has_idea(root, selected, account, item):
        raise VaultError("这条 Idea 已归档，不覆盖现有笔记。")
    if not summary.strip() or not original.strip():
        raise VaultError("想法或总结为空，未写入。")
    created = datetime.fromtimestamp(item["created"] / 1000, ZONE).isoformat(
        timespec="seconds"
    )
    md = f"---\ncreated: {created}\ntags: [personal-os, idea]\n---\n\n# Idea 速记\n\n## 摘要\n\n{_text(summary)}\n\n## 原文\n\n{_text(original)}\n"
    return Draft(root, selected, name, None, md.encode("utf-8"))
