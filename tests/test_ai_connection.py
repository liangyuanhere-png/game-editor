"""Local AI discovery, model selection and communication status."""
import http.client
import json
from pathlib import Path
import shlex
import sys
import tempfile
import threading
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import ai_service
import server


class AIConnectionTests(unittest.TestCase):
    @patch("ai_service.http.client.HTTPConnection")
    def test_local_discovery_and_invalid_replies(self, connect):
        client = connect.return_value
        reply = client.getresponse.return_value
        reply.status = 200
        reply.read.return_value = b'{"models":[{"name":"z:latest"},{"name":"a:1"},{"name":"a:1"}]}'
        self.assertEqual(ai_service.installed_models(), ["a:1", "z:latest"])
        connect.assert_called_with("127.0.0.1", 11434, timeout=1.5)
        client.request.assert_called_with("GET", "/api/tags")
        for raw in (b"[]", b'{"models":null}', b'{"models":[1]}', b"?", b"x" * (1024 * 1024 + 1)):
            with self.subTest(raw_length=len(raw)):
                reply.read.return_value = raw
                self.assertIsNone(ai_service.installed_models())
        reply.read.return_value = b'{"models":[]}'
        self.assertEqual(ai_service.installed_models(), [])
        client.request.side_effect = TimeoutError()
        self.assertIsNone(ai_service.installed_models())
        self.assertEqual(client.close.call_count, 8)

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        quiet = patch.object(server.EditorHandler, "log_message", lambda *args: None)
        quiet.start()
        self.addCleanup(quiet.stop)
        self.http = server.ThreadingHTTPServer(("127.0.0.1", 0), server.EditorHandler)
        self.http.model = "startup"
        self.http.personal = server.PersonalStore(Path(tmp.name) / "personal.db")
        thread = threading.Thread(target=self.http.serve_forever, daemon=True)
        thread.start()
        self.addCleanup(self.http.server_close)
        self.addCleanup(thread.join, 5)
        self.addCleanup(self.http.shutdown)

    def request(self, method="GET", path="/api/ai/connection", payload=None, origin=None):
        conn = http.client.HTTPConnection("127.0.0.1", self.http.server_port, timeout=3)
        try:
            headers = {"Content-Type": "application/json"}
            if origin:
                headers["Origin"] = origin
            conn.request(method, path, None if payload is None else json.dumps(payload).encode(), headers)
            res = conn.getresponse()
            return res.status, json.loads(res.read())
        finally:
            conn.close()

    @patch("server.installed_models", return_value=["small:latest"])
    def test_configure_and_disable_for_this_process(self, inventory):
        status, current = self.request()
        self.assertEqual(status, 200)
        self.assertEqual(current["model"], "startup")
        inventory.assert_not_called()
        self.assertIsNone(current["ollamaAvailable"])
        self.assertEqual(current["models"], [])
        self.assertIsNone(current["lastCodexAccess"])
        if sys.platform != "win32":
            args = shlex.split(current["codexCommand"])
            self.assertIn(f"GAME_SANDBOX_PERSONAL_URL=http://127.0.0.1:{self.http.server_port}", args)
            self.assertEqual(args[-2:], [sys.executable, str(server.ROOT / "team_mcp.py")])
        status, available = self.request(path="/api/ai/connection?discover=ollama")
        inventory.assert_called_once_with()
        self.assertEqual((status, available["ollamaAvailable"], available["models"]), (200, True, ["small:latest"]))
        status, updated = self.request("POST", payload={"model": "small:latest"})
        self.assertEqual((status, updated["model"], self.http.model), (200, "small:latest", "small:latest"))
        with patch("server.suggest", return_value={"action": "测试"}) as suggest:
            self.request("POST", "/api/suggest", {"brief": {"goal": "测试"}})
            self.assertEqual(suggest.call_args.args[1], "small:latest")
        self.assertEqual(self.request("POST", payload={"model": "missing"})[0], 400)
        self.assertEqual(self.request("POST", payload={"model": 3})[0], 400)
        self.assertEqual(self.request("POST", payload={"model": ""}, origin="https://example.org")[0], 403)
        self.assertEqual(self.http.model, "small:latest")
        inventory.return_value = None
        self.assertEqual(self.request("POST", payload={"model": "small:latest"})[0], 503)
        inventory.reset_mock()
        status, disabled = self.request("POST", payload={"model": ""})
        inventory.assert_not_called()
        self.assertEqual((status, disabled["model"], disabled["ollamaAvailable"], disabled["models"]), (200, "", None, []))

    @patch("personal.generate_html")
    @patch("personal.generate_catch_config")
    def test_ordinary_creation_and_import_skip_configured_model(self, generate_catch, generate_html):
        base = {"name": "小游戏", "targets": ["web"]}
        for identifier, idea, kind in (("fruit", "用篮子接苹果", "catch"), ("mirrors", "旋转镜片", "pending")):
            status, saved = self.request("POST", "/api/personal/generate",
                                         {**base, "id": identifier, "brief": {"gameplay": idea}})
            self.assertEqual((status, saved["kind"]), (200, kind))
        self.assertEqual(saved["producer"], "等待游戏文件")
        status, imported = self.request("PATCH", "/api/personal/projects/mirrors",
                                        {"revision": 1, "html": "<button>旋转</button>"})
        self.assertEqual((status, imported["revision"], imported["producer"]), (200, 2, "导入的网页"))
        generate_catch.assert_not_called()
        generate_html.assert_not_called()

    def test_resume_pending_uses_saved_brief_and_keeps_failed_version(self):
        spec = {"name": "拼图", "targets": ["itch"], "brief": {"gameplay": "旋转拼图"},
                "context": {"research": ["色块参考"]}}
        self.http.personal.generate({**spec, "id": "puzzle"}, "")
        url = "/api/personal/projects/puzzle/generate"
        self.http.model = ""
        self.assertEqual(self.request("POST", url, {"revision": 1})[0], 422)
        self.http.model = "local"
        for bad_payload in ({}, {"revision": True}, {"revision": 0}, {"revision": 1, "brief": {}}):
            self.assertEqual(self.request("POST", url, bad_payload)[0], 400)
        self.assertEqual(self.request("POST", url, {"revision": 2})[0], 409)
        with patch("personal.generate_html", side_effect=RuntimeError("模型离线")):
            status, error = self.request("POST", url, {"revision": 1})
            self.assertEqual((status, error["error"]), (503, "模型离线"))
        current = self.http.personal.record("puzzle")
        self.assertEqual((current["kind"], current["revision"]), ("pending", 1))
        spec["brief"] = {"gameplay": "旋转最新修订中的七巧板"}
        self.http.personal.update("puzzle", {"revision": 1, "spec": spec})
        with patch("personal.generate_html", return_value="<button>旋转</button>") as generate:
            status, version = self.request("POST", url, {"revision": 2})
            self.assertEqual((status, version["id"], version["revision"], version["kind"]), (200, "puzzle", 3, "html"))
            generate.assert_called_once_with(spec, "local")
        self.assertEqual(self.request("POST", url, {"revision": 3})[0], 422)

    def test_concurrent_codex_save_wins_over_pending_generation(self):
        self.http.personal.generate({"id": "race", "name": "拼图", "targets": ["itch"],
                                     "brief": {"gameplay": "旋转拼图"}}, "")
        def concurrent_save(spec, model):
            status, _ = self.request("PATCH", "/api/personal/projects/race/codex",
                                     {"revision": 1, "html": "<button>Codex</button>"})
            self.assertEqual(status, 200)
            return "<button>Ollama</button>"

        with patch("personal.generate_html", side_effect=concurrent_save):
            self.assertEqual(self.request("POST", "/api/personal/projects/race/generate", {"revision": 1})[0], 409)
        row = self.http.personal.record("race")
        self.assertEqual((row["revision"], row["source"]), (2, "<button>Codex</button>"))

    @patch("server.installed_models", return_value=[])
    def test_only_successful_bridge_routes_mark_activity(self, inventory):
        self.assertEqual(self.request(path="/api/personal/projects/absent/codex")[0], 404)
        self.assertFalse(inventory.called)
        self.assertIsNone(self.request()[1]["lastCodexAccess"])
        self.assertEqual(self.request(path="/api/personal/projects")[0], 200)
        stamp = self.request()[1]["lastCodexAccess"]
        self.assertRegex(stamp, r"^\d{4}-\d\d-\d\dT")
        self.assertEqual(self.request()[1]["lastCodexAccess"], stamp)
        self.assertIsNone(self.request()[1]["ollamaAvailable"])
        inventory.assert_not_called()


if __name__ == "__main__":
    unittest.main()
