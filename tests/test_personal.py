"""End-to-end personal Codex contract against an isolated version store."""
import base64
import io
import json
from pathlib import Path
import re
import sys
import tempfile
import unittest
from types import SimpleNamespace
from unittest.mock import patch
import zipfile

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from personal import PersonalError, PersonalStore
from server import EditorHandler, WEB_TARGETS
from team_mcp import PersonalAPI, ToolError
from test_team_mcp import Exchange


def inner_html(page):
    return base64.b64decode(re.search(br'src="data:text/html;charset=utf-8;base64,([^"]+)', page)[1]).decode()


class PersonalTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.store = PersonalStore(Path(temp.name, "games.sqlite3"))
        self.project = {"id": "apple-test", "name": "接物", "targets": ["itch", "roblox"],
                        "brief": {"gameplay": "用篮子接苹果，漏接三次结束"},
                        "context": {"platforms": [{"id": "roblox", "exporter": None}], "research": []}}
        self.pid = {"project_id": self.project["id"]}
        self.api = PersonalAPI("http://127.0.0.1:8765")
        exchange = Exchange()
        exchange.handler = EditorHandler
        exchange.server = SimpleNamespace(server_port=8765, personal=self.store, model="")
        self.api.connection = exchange.connection
        silent = patch.object(EditorHandler, "log_message", lambda *args: None)
        silent.start()
        self.addCleanup(silent.stop)

    def test_catch_versions_build_and_conflicts(self):
        first = self.store.generate(self.project, "")
        self.assertEqual(first["kind"], "catch")
        self.assertEqual(first["config"]["missLimit"], 3)
        self.assertEqual(self.store.generate(self.project, ""), first)
        patch_rule = {**self.pid, "revision": 1, "config": {"missLimit": 5}}
        second = self.api.call("save_catch_config", patch_rule)
        self.assertEqual(second["producer"], "外部编辑工具")
        self.assertEqual(second["revision"], 2)
        with self.assertRaisesRegex(ToolError, "409"):
            self.api.call("save_catch_config", patch_rule)
        history = self.store.versions(self.project["id"])["versions"]
        self.assertEqual([v["config"]["missLimit"] for v in history], [3, 5])
        for revision, miss_limit in [(1, 3), (2, 5)]:
            args = {**self.pid, "revision": revision, "target": "itch"}
            link = self.api.call("build_game", args)
            self.assertTrue(link["download_url"].endswith(f"/{revision}/itch"))
            body, mime, name = self.store.artifact(self.project["id"], revision, "itch", WEB_TARGETS)
            self.assertEqual((mime, name), ("application/zip", link["filename"]))
            with zipfile.ZipFile(io.BytesIO(body)) as archive:
                compiled = inner_html(archive.read("index.html"))
            embedded = json.loads(re.search(r"const config = (.*);", compiled)[1])
            self.assertEqual(embedded["missLimit"], miss_limit)
        with self.assertRaisesRegex(ToolError, "422"):
            self.api.call("build_game", {**self.pid, "revision": 2, "target": "roblox"})
        with self.assertRaises(PersonalError):
            self.store.artifact(self.project["id"], 2, "netlify", WEB_TARGETS)
        spec = {**self.project, "targets": ["netlify"]}
        self.store.update(self.project["id"], {"revision": 2, "spec": spec})
        self.store.artifact(self.project["id"], 3, "netlify", WEB_TARGETS)

    def test_codex_completes_unimplemented_brief(self):
        self.project["brief"]["gameplay"] = "用篮子接苹果，击败飞来的怪物，升级装备"
        first = self.store.generate(self.project, "")
        self.assertEqual(first["kind"], "pending")
        self.assertIsNone(first["previewUrl"])
        project = self.api.call("get_project", self.pid)
        self.assertEqual(project["brief"], self.project["brief"])
        self.assertEqual(project["context"], self.project["context"])
        source = "<button onclick='this.textContent=1'>得分</button>"
        self.api.call("save_game", {**self.pid, "revision": 1, "html": source})
        project = self.api.call("get_project", self.pid)
        self.assertEqual((project["revision"], project["kind"], project["html"]), (2, "html", source))
        self.assertTrue(self.api.call("get_preview", self.pid)["preview_url"].endswith("/apple-test/2"))

    def test_explicit_plan_and_extended_catch_contract(self):
        self.project["context"]["platforms"].append({"id": "itch", "exporter": None})
        self.store.generate(self.project, "")
        with self.assertRaisesRegex(ToolError, "422"):
            self.api.call("build_game", {**self.pid, "revision": 1, "target": "itch"})
        for i, (key, text) in enumerate([("action", "还要躲避炸弹"), ("feedback", "接住加2分"), ("acceptance", "计时三十秒结束")]):
            with self.subTest(key=key):
                payload = {**self.project, "id": f"extra-{i}", "config": {"missLimit": 5},
                           "brief": {**self.project["brief"], key: text}}
                self.assertEqual(self.store.generate(payload, "")["kind"], "pending")

    @patch("ai_service.http.client.HTTPConnection")
    def test_model_cannot_replace_explicit_catch_rules(self, connection):
        self.project["brief"] = {"gameplay": "用篮子接星星，漏接五次结束", "action": "按方向键移动"}
        self.project["config"] = {"resultTitle": "星图完成"}
        reply = connection.return_value.getresponse.return_value
        reply.status = 200
        reply.read.return_value = b'{"message":{"content":"{}"}}'
        with self.assertRaisesRegex(RuntimeError, "字段不完整"):
            self.store.generate(self.project, "test-model")
        self.assertEqual(self.store.list_projects()["projects"], [])

        wrong = {"missLimit": 3, "input": "pointer", "itemName": "苹果", "itemIcon": "🍎", "resultTitle": "结束"}
        reply.read.return_value = json.dumps({"message": {"content": json.dumps(wrong)}}).encode()
        version = self.store.generate(self.project, "test-model")
        self.assertEqual(version["config"], {"missLimit": 5, "input": "keyboard", "itemName": "星星",
                                             "itemIcon": "⭐", "resultTitle": "星图完成"})
        self.assertEqual(version["revision"], 1)

    def test_ai_receives_project_context(self):
        with patch("personal.generate_catch_config", side_effect=lambda spec, defaults, model: defaults) as generate:
            self.assertEqual(self.store.generate(self.project, "test-model")["producer"], "Ollama · test-model")
            self.assertEqual(generate.call_args.args[0]["context"], self.project["context"])
        self.project.update(id="puzzle", brief={"gameplay": "旋转拼图"})
        with patch("personal.generate_html", return_value="<canvas>") as generate:
            self.assertEqual(self.store.generate(self.project, "test-model")["kind"], "html")
            self.assertEqual(generate.call_args.args[0]["brief"], self.project["brief"])


if __name__ == "__main__":
    unittest.main()
