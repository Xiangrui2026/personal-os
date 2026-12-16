"""Per-IAM-account preferences and the handoff from cloud data to local notes."""

from __future__ import annotations

import json
from dataclasses import asdict, dataclass

import vault


@dataclass(frozen=True)
class Preferences:
    root: str = ""
    diary: str = ""
    ideas: str = ""
    prompt: str = (
        "提炼核心观点、尚需验证的问题和一个可执行的下一步。保留有用的公式与引用。"
    )
    auto_since: int | None = None

    @classmethod
    def load(cls, store, owner):
        raw = store.value("vault/" + vault.owner_key(owner), "{}")
        try:
            return cls(**json.loads(raw))
        except (TypeError, ValueError):
            return cls()

    def save(self, store, owner):
        self.validate()
        store.setValue(
            "vault/" + vault.owner_key(owner),
            json.dumps(asdict(self), ensure_ascii=False),
        )
        store.sync()

    def validate(self):
        if not self.root:
            if self.diary or self.ideas or self.auto_since is not None:
                raise vault.VaultError("请先选择 Vault。")
            return
        vault.folder(self.root, self.root)
        if self.diary:
            vault.folder(self.root, self.diary)
        if self.ideas or self.auto_since is not None:
            vault.folder(self.root, self.ideas)
        if len(self.prompt.encode("utf8")) > 4096:
            raise vault.VaultError("Idea 提示词过长，请缩短到约 1300 个汉字。")

    def next_idea(self, account, items, seen):
        if self.auto_since is None:
            return None
        candidates = (
            i for i in items if i["created"] >= self.auto_since and i["id"] not in seen
        )
        for item in sorted(candidates, key=lambda i: i["created"]):
            if vault.has_idea(self.root, self.ideas, account, item):
                seen.add(item["id"])
                continue
            return item
        return None

    def drafts(self, owner, payload, first, last):
        entries = {}
        for entry in payload["entries"]:
            if first <= entry["date"] <= last and entry["body"].strip():
                entries.setdefault(entry["date"], []).append(entry)
        reports = {
            report["key"][4:]: report
            for report in payload["reports"]
            if report["key"].startswith("day:") and first <= report["key"][4:] <= last
        }
        result = []
        for day in sorted(entries.keys() | reports.keys()):
            draft = vault.daily(
                self.root,
                self.diary,
                owner,
                day,
                entries.get(day, []),
                reports.get(day),
            )
            if draft.before != draft.after:
                result.append(draft)
        return result
