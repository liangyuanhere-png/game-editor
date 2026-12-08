import concurrent.futures
import hashlib
from pathlib import Path
import sqlite3
import sys
import tempfile
import threading
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from team_store import Store, TeamError


class StoreTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.path = Path(self.temp.name) / "store.sqlite3"
        self.s = Store(self.path)
        for user in ("owner", "editor", "viewer", "other"):
            self.s.add_user(user, "valid-pass")
        self.p = self.s.create_project("owner", {"name": "北极星", "targets": ["itch"]})
        self.id = self.p["id"]

    def status(self, code, fn, *args):
        with self.assertRaises(TeamError) as caught:
            fn(*args)
        self.assertEqual(caught.exception.status, code)

    def test_concurrent_bootstrap_creates_exactly_one_account(self):
        fresh_path = Path(self.temp.name) / "fresh.sqlite3"
        first, second = Store(fresh_path), Store(fresh_path)
        self.assertFalse(first.has_users())
        barrier = threading.Barrier(2)

        def register(store, username):
            barrier.wait(timeout=5)
            try:
                store.bootstrap_user(username, "first-password")
                return username, 201
            except TeamError as exc:
                return username, exc.status

        with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
            results = [pool.submit(register, store, name) for store, name in ((first, "a"), (second, "b"))]
            completed = dict(future.result(timeout=10) for future in results)
        self.assertEqual(sorted(completed.values()), [201, 409])
        reopened = Store(fresh_path)
        self.assertTrue(reopened.has_users())
        self.status(409, reopened.bootstrap_user, "late", "valid-password")
        for username, status in completed.items():
            if status == 201:
                self.assertEqual(reopened.authenticate(reopened.login(username, "first-password"), "session"), username)
            else:
                self.status(401, reopened.login, username, "first-password")

    def test_credentials_reopen_expire_revoke_and_rotate(self):
        self.status(401, self.s.login, "owner", "wrong-password")
        self.status(409, self.s.add_user, "owner", "new-password")
        session = self.s.login("owner", "valid-pass")
        token = self.s.new_token("owner", "本机 CLI")
        self.assertNotIn("token", self.s.list_tokens("owner")[0])
        self.assertEqual(self.s.list_tokens("other"), [])
        self.status(404, self.s.revoke_token, "other", token["id"])
        self.s = Store(self.path)
        self.assertEqual(self.s.authenticate(session, "session"), "owner")
        self.assertEqual(self.s.authenticate(token["token"], "token"), "owner")
        self.assertIsNone(self.s.authenticate(session, "token"))
        self.assertIsNone(self.s.authenticate(token["token"], "session"))
        with sqlite3.connect(self.path) as db:
            stored = db.execute("SELECT digest FROM credentials WHERE id=?", (token["id"],)).fetchone()[0]
            self.assertEqual(stored, hashlib.sha256(token["token"].encode()).digest())
            self.assertNotEqual(*db.execute("SELECT salt FROM accounts LIMIT 2").fetchall())
        with patch("team_store.time.time", return_value=9_999_999_999):
            self.assertIsNone(self.s.authenticate(session, "session"))
            self.assertIsNone(self.s.authenticate(token["token"], "token"))
        self.s.logout(session)
        self.assertIsNone(self.s.authenticate(session, "session"))
        self.s.revoke_token("owner", token["id"])
        self.assertIsNone(self.s.authenticate(token["token"], "token"))
        session = self.s.login("owner", "valid-pass")
        token = self.s.new_token("owner", "工具")
        self.s.set_password("owner", "new-password")
        self.assertIsNone(self.s.authenticate(session, "session"))
        self.assertIsNone(self.s.authenticate(token["token"], "token"))
        self.status(401, self.s.login, "owner", "valid-pass")
        self.assertEqual(self.s.authenticate(self.s.login("owner", "new-password"), "session"), "owner")

    def test_private_roles_and_revocation(self):
        self.assertEqual(self.s.list_projects("other"), [])
        self.status(404, self.s.get_project, "other", self.id)
        self.status(404, self.s.members, "other", self.id)
        self.status(404, self.s.set_member, "other", self.id, "other", "editor")
        self.s.set_member("owner", self.id, "viewer", "viewer")
        self.s.set_member("owner", self.id, "editor", "editor")
        summary = self.s.list_projects("viewer")[0]
        self.assertEqual(summary["role"], "viewer")
        self.assertFalse({"html", "editor"} & summary.keys())
        self.assertEqual(self.s.get_project("viewer", self.id)["owner"], "owner")
        self.assertEqual({r["role"] for r in self.s.members("owner", self.id)}, {"owner", "editor", "viewer"})
        self.status(403, self.s.update_project, "viewer", self.id, 1, {"name": "不要覆盖"})
        self.status(403, self.s.set_member, "editor", self.id, "other", "viewer")
        self.status(400, self.s.set_member, "owner", self.id, "owner", None)
        self.status(400, self.s.set_member, "owner", self.id, "other", "owner")
        self.status(404, self.s.set_member, "owner", self.id, "missing", "viewer")
        change = self.s.update_project("editor", self.id, 1, {"name": "已修改", "editor": {"nodes": [1, 2]}})
        self.assertEqual(change["revision"], 2)
        self.assertEqual(change["targets"], ["itch"])
        self.status(409, self.s.update_project, "owner", self.id, 1, {"html": "冲突"})
        self.s.set_member("owner", self.id, "editor", "viewer")
        self.status(403, self.s.update_project, "editor", self.id, 2, {"html": "已降权"})
        self.s.set_member("owner", self.id, "editor", None)
        self.status(404, self.s.get_project, "editor", self.id)
        self.assertEqual(self.s.get_project("owner", self.id)["editor"], {"nodes": [1, 2]})

    def test_two_writers_one_wins(self):
        other_handle = Store(self.path)
        start = threading.Barrier(2)

        def attempt(store, name):
            start.wait(timeout=5)
            try:
                return store.update_project("owner", self.id, 1, {"name": name})["revision"]
            except TeamError as exc:
                return exc.status

        with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
            futures = [pool.submit(attempt, self.s, "一"), pool.submit(attempt, other_handle, "二")]
            self.assertEqual(sorted(f.result(timeout=10) for f in futures), [2, 409])
        self.assertEqual(Store(self.path).get_project("owner", self.id)["revision"], 2)

    def test_build_snapshot_and_scope(self):
        self.s.set_member("owner", self.id, "editor", "editor")
        self.s.set_member("owner", self.id, "viewer", "viewer")
        args = (self.id, 1, "itch", "v1.zip", "application/zip", b"first")
        self.status(403, self.s.add_build, "viewer", *args)
        first = self.s.add_build("editor", *args)
        self.s.update_project("owner", self.id, 1, {"html": "<p>next</p>"})
        self.status(409, self.s.add_build, "owner", *args)
        self.status(400, self.s.add_build, "owner", self.id, 2, "roblox", "game.rbxlx", "application/xml", b"empty")
        second = self.s.add_build("owner", self.id, 2, "itch", "v2.zip", "application/zip", b"second")
        self.s = Store(self.path)
        self.assertEqual(self.s.list_builds("viewer", self.id), [second, first])
        self.assertEqual(self.s.get_build("viewer", self.id, first["id"]), (first, b"first"))
        self.status(404, self.s.get_build, "other", self.id, first["id"])
        another = self.s.create_project("other", {"name": "其他项目"})
        self.status(404, self.s.get_build, "other", another["id"], first["id"])
        self.s.set_member("owner", self.id, "viewer", None)
        self.status(404, self.s.list_builds, "viewer", self.id)

    def test_schema_and_byte_limits(self):
        for changes in ({"html": "大" * 350_000}, {"editor": {"x": "大" * 700_000}}, {"owner": "editor"},
                        {"editor": []}, {"targets": "itch"}, {"name": " "}, {"editor": {"val": float("nan")}}):
            with self.subTest(fields=list(changes)):
                self.status(400, self.s.update_project, "owner", self.id, 1, changes)
        self.assertEqual(self.s.get_project("owner", self.id)["revision"], 1)
        self.status(400, self.s.update_project, "owner", self.id, True, {"name": "测试"})
        self.status(400, self.s.add_build, "owner", self.id, 1, "itch", "../escape.zip", "application/zip", b"x")
        self.status(400, self.s.add_build, "owner", self.id, 1, "itch", "ok.zip", "text/html\nbad", b"x")


if __name__ == "__main__":
    unittest.main()
