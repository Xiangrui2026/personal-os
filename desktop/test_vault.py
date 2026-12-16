import os
import tempfile
import unittest
from pathlib import Path

import vault


class VaultTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory(prefix="pos-test-vault-")
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.notes = self.root / "日记"
        self.notes.mkdir()
        self.day = "2026-12-16"
        self.path = self.notes / (self.day + ".md")
        self.entries = [
            {"date": self.day, "topic": "学习", "body": "**例子**\n\n$$x^2$$"},
            {"date": self.day, "topic": "想法", "body": "- 第一条"},
            {"date": "2026-12-15", "topic": "昨天", "body": "不属于当天"},
        ]
        self.report = {
            "key": "day:" + self.day,
            "body": "**今天的复盘**",
            "extra": "参考资料",
        }

    def draft(self, owner="alice"):
        return vault.daily(
            str(self.root), str(self.notes), owner, self.day, self.entries, self.report
        )

    def test_new_markdown_preview_idempotence_and_one_day_only(self):
        draft = self.draft()
        self.assertFalse(self.path.exists())
        self.assertIn("$$x^2$$", draft.changes)
        self.assertTrue(draft.commit())
        text = self.path.read_text(encoding="utf8")
        for item in ("学习", "想法", "$$x^2$$", "今天的复盘", "参考资料"):
            self.assertIn(item, text)
        self.assertNotIn("不属于当天", text)
        self.assertFalse(self.draft().commit())

    def test_merge_preserves_bom_crlf_frontmatter_and_personal_notes(self):
        before = "\ufeff---\r\ncustom: true\r\n---\r\n\r\n# 自己的日记\r\n".encode()
        self.path.write_bytes(before)
        self.draft().commit()
        after = "\r\n## 手写补充\r\n".encode()
        self.path.write_bytes(self.path.read_bytes() + after)
        self.report["body"] = "更新后"
        draft = self.draft()
        self.assertIn("+更新后", draft.changes)
        draft.commit()
        content = self.path.read_bytes()
        self.assertTrue(content.startswith(before))
        self.assertTrue(content.endswith(after))
        self.assertNotIn(b"\n", content.replace(b"\r\n", b""))
        self.assertEqual(content.count(b"personal-os:daily"), 1)
        self.assertNotIn("今天的复盘".encode(), content)

    def test_detect_changes_cross_account_and_forged_markers(self):
        d = self.draft()
        self.path.write_text("手动新建", encoding="utf8")
        with self.assertRaises(vault.VaultError):
            d.commit()
        self.draft().commit()
        with self.assertRaises(vault.VaultError):
            self.draft("bob")
        self.report["body"] = "更新"
        preview = self.draft()
        edited = self.path.read_bytes().replace(b"x^2", b"x^3")
        self.path.write_bytes(edited)
        with self.assertRaises(vault.VaultError):
            preview.commit()
        with self.assertRaises(vault.VaultError):
            self.draft()
        self.assertEqual(self.path.read_bytes(), edited)
        self.report["body"] = vault.CLOSE
        with self.assertRaises(vault.VaultError):
            self.draft()

    def test_reject_unsafe_paths_and_empty_data(self):
        with self.assertRaises(vault.VaultError):
            vault.folder(str(self.root), str(self.root.parent))
        for part in (".maggot", ".obsidian", ".git"):
            (self.root / part).mkdir()
            with self.assertRaises(vault.VaultError):
                vault.folder(str(self.root), str(self.root / part))
        self.entries = []
        self.report = None
        with self.assertRaises(vault.VaultError):
            self.draft()
        self.assertFalse(self.path.exists())

    def test_idea_has_fixed_filename_and_never_overwrites(self):
        item = {"id": "../bad:id", "created": 1797398400000}
        args = (str(self.root), str(self.notes), "alice", item)
        draft = vault.idea(*args, "总结", "原始 $x$")
        self.assertEqual(draft.path.parent, self.notes)
        self.assertFalse(vault.has_idea(*args))
        draft.commit()
        self.assertTrue(vault.has_idea(*args))
        self.assertIn("原始 $x$", draft.path.read_text(encoding="utf8"))
        with self.assertRaises(vault.VaultError):
            vault.idea(*args, "新内容", "原始")
        with self.assertRaises(vault.VaultError):
            draft.commit()

    def test_reject_hardlinks(self):
        target = self.root / "target.md"
        target.write_bytes(b"unchanged")
        os.link(target, self.path)
        with self.assertRaises(vault.VaultError):
            self.draft()
        self.assertEqual(target.read_bytes(), b"unchanged")


if __name__ == "__main__":
    unittest.main()
