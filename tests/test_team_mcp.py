"""Exercise the stdio bridge and real HTTP wire format without an account or listening port."""
import http.client
import io
import json
import os
from pathlib import Path
import socket
import ssl
import subprocess
import sys
import threading
import tempfile
from types import SimpleNamespace
import unittest
from http.server import BaseHTTPRequestHandler
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
import team_mcp as mcp


class Exchange:
    def __init__(self):
        self.requests = []
        self.replies = []
        self.handler = None
        self.server = None

    def connection(self):
        client, server = socket.socketpair()
        captured, replies = self.requests, self.replies

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def respond(self):
                content = self.rfile.read(int(self.headers.get("Content-Length", "0")))
                captured.append((self.command, self.path, self.headers.get("Authorization"),
                                 json.loads(content) if content else None))
                status, result = replies.pop(0)
                body = json.dumps(result).encode()
                self.send_response(status)
                if status == 302:
                    self.send_header("Location", "https://another.example/next")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            do_GET = do_POST = do_PATCH = respond

        def respond_once():
            with server:
                (self.handler or Handler)(server, ("127.0.0.1", 1), self.server)

        threading.Thread(target=respond_once, daemon=True).start()
        conn = http.client.HTTPConnection("localhost", timeout=3)
        conn.sock = client
        client.settimeout(3)
        return conn


class TeamBridgeTests(unittest.TestCase):
    def setUp(self):
        self.api = mcp.TeamAPI("https://team.example/editor/", "employee-test")
        self.session = mcp.Session(self.api)
        self.exchange = Exchange()
        self.api.connection = self.exchange.connection
        self.session.dispatch("initialize", {"protocolVersion": "2025-11-25"})

    def call(self, tool, args, response, status=200):
        self.exchange.replies.append((status, response))
        result = self.session.dispatch("tools/call", {"name": tool, "arguments": args})
        return result["content"][0]["text"] if result["isError"] else json.loads(result["content"][0]["text"])

    def test_project_and_build_http_contract(self):
        project = {"id": "p-1", "name": "游戏", "revision": 3, "html": "<canvas></canvas>"}
        info = {"name": "游戏", "gameplay": "收集星星", "targets": ["web"]}
        html = "<!doctype html><canvas></canvas><script>document.title='⭐';</script>"
        pid = {"project_id": "p-1"}
        rev = {**pid, "revision": 3}
        self.call("list_projects", {}, {"projects": [project]})
        self.assertEqual(self.call("create_project", info, project), project)
        self.assertEqual(self.call("get_project", pid, project), project)
        self.call("update_project", {**rev, "name": "新游戏"}, project)
        self.call("save_game", {**rev, "html": html}, project)
        preview = self.call("get_preview", pid, project)
        self.assertEqual(preview["preview_url"], "https://team.example/editor/team/preview/p-1")
        build = self.call("build_game", {**rev, "target": "web"}, {"id": "b-2", "revision": 3})
        self.assertEqual(build["download_url"], "https://team.example/editor/api/team/projects/p-1/builds/b-2")
        self.assertEqual(self.call("list_builds", pid, {"builds": [{"id": "b-2"}]})["builds"][0]["download_url"],
                         build["download_url"])
        p = "/editor/api/team/projects"
        uri = p + "/p-1"
        expected = [
            ("GET", p, None), ("POST", p, info), ("GET", uri, None),
            ("PATCH", uri, {"revision": 3, "changes": {"name": "新游戏"}}),
            ("PATCH", uri, {"revision": 3, "changes": {"html": html}}), ("GET", uri, None),
            ("POST", uri + "/builds", {"revision": 3, "target": "web"}), ("GET", uri + "/builds", None),
        ]
        self.assertEqual([(m, path, data) for m, path, _, data in self.exchange.requests], expected)
        self.assertTrue(all(auth == "Bearer employee-test" for _, _, auth, _ in self.exchange.requests))

    def test_errors_never_follow_redirects_or_retry_writes(self):
        message = self.call("get_project", {"project_id": "p"}, {}, 302)
        self.assertIn("redirected", message)
        args = {"project_id": "p", "revision": 2, "gameplay": "play"}
        self.assertIn("409", self.call("update_project", args, {"error": "version conflict"}, 409))
        response = self.call("get_preview", {"project_id": "p"}, {"error": "denied employee-test"}, 403)
        self.assertNotIn("preview_url", response)
        self.assertNotIn("employee-test", response)
        self.assertEqual(len(self.exchange.requests), 3)

    def test_tls_and_loopback_policy(self):
        for url in ["http://team.example", "http://10.0.0.1", "ftp://localhost", "https://u:p@host",
                    "https://host/?token=x", "https://host/../api", "https://host#x"]:
            with self.subTest(url=url), self.assertRaises(ValueError):
                mcp.TeamAPI(url, "token")
        for url in ["http://localhost:8765", "http://127.0.0.1", "http://[::1]:8765"]:
            self.assertIsInstance(mcp.TeamAPI(url, "token").connection(), http.client.HTTPConnection)
        with patch("team_mcp.http.client.HTTPSConnection") as https:
            mcp.TeamAPI("https://team.example", "token").connection()
            tls = https.call_args.kwargs["context"]
            self.assertTrue(tls.check_hostname)
            self.assertEqual(tls.verify_mode, ssl.CERT_REQUIRED)

    def test_schema_checks_reject_invalid_writes(self):
        for name, args in [
            ("save_game", {"project_id": "../p", "revision": 1, "html": "demo"}),
            ("save_game", {"project_id": "p", "revision": False, "html": "demo"}),
            ("update_project", {"project_id": "p", "revision": 1}),
            ("create_project", {"name": "p", "gameplay": "idea", "targets": ["web", "web"]}),
            ("list_projects", {"bearer": "unexpected"}),
        ]:
            with self.subTest(name=name):
                result = self.session.dispatch("tools/call", {"name": name, "arguments": args})
                self.assertTrue(result["isError"])
        self.assertEqual(self.exchange.requests, [])

    def test_real_stdio_executable(self):
        def message(method, id=None, **params):
            rpc = {"jsonrpc": "2.0", "method": method, "params": params}
            if id is not None:
                rpc["id"] = id
            return json.dumps(rpc)
        lines = [message("ping", "a"), message("initialize", 1, protocolVersion="2025-06-18",
                 capabilities={}, clientInfo={"name": "smoke", "version": "1"}),
                 message("notifications/initialized"), message("notifications/cancelled", requestId=123),
                 message("tools/list", 2), "{not json}", message("unsupported", 3),
                 message("tools/call", 4, name="missing")]
        env = {**os.environ, "GAME_SANDBOX_URL": "http://localhost", "GAME_SANDBOX_TOKEN": "employee-test"}
        child = subprocess.run([sys.executable, "-B", str(ROOT / "team_mcp.py")], env=env, text=True,
                               input="\n".join(lines) + "\n", capture_output=True, check=True, timeout=10)
        self.assertEqual(child.stderr, "")
        replies = [json.loads(line) for line in child.stdout.splitlines()]
        self.assertEqual([r["id"] for r in replies], ["a", 1, 2, None, 3, 4])
        self.assertEqual(replies[1]["result"]["protocolVersion"], "2025-06-18")
        self.assertEqual({tool["name"] for tool in replies[2]["result"]["tools"]}, set(mcp.TOOLS))
        self.assertEqual([r["error"]["code"] for r in replies[-3:]], [-32700, -32601, -32602])

    def test_team_handler_and_store_integration(self):
        from team_server import TeamHandler
        from team_store import Store

        class QuietHandler(TeamHandler):
            def log_message(self, *args):
                pass

        with tempfile.TemporaryDirectory() as directory:
            store = Store(Path(directory) / "team.sqlite3")
            store.add_user("employee", "temporary-test-password")
            token = store.new_token("employee", "test")["token"]
            api = mcp.TeamAPI("http://localhost:8777", token)
            self.exchange.handler = QuietHandler
            self.exchange.server = SimpleNamespace(store=store, authority="localhost:8777", origin=api.url)
            api.connection = self.exchange.connection
            project = api.call("create_project", {"name": "合作游戏", "targets": ["web"]})
            pid = {"project_id": project["id"]}
            game = api.call("save_game", {**pid, "revision": project["revision"], "html": "<canvas></canvas>"})
            self.assertEqual(api.call("get_project", pid)["html"], game["html"])
            build = api.call("build_game", {**pid, "revision": game["revision"], "target": "web"})
            self.assertTrue(build["download_url"].endswith("/builds/" + build["id"]))
            self.assertEqual(build["id"], api.call("list_builds", pid)["builds"][0]["id"])
            self.assertEqual(api.call("get_preview", pid)["revision"], game["revision"])

    def test_march_batch_and_notifications(self):
        session = mcp.Session(self.api)
        session.dispatch("initialize", {"protocolVersion": "2025-03-26"})
        stream = io.BytesIO(b'[{"jsonrpc":"2.0","id":1,"method":"ping"},{"jsonrpc":"2.0","method":"notifications/initialized"}]\n')
        output = io.BytesIO()
        mcp.serve(session, stream, output)
        self.assertEqual(json.loads(output.getvalue()), [{"jsonrpc":"2.0","id":1,"result":{}}])

    def test_version_negotiation_and_preinit(self):
        session = mcp.Session(self.api)
        reply = session.handle({"jsonrpc": "2.0", "method": "tools/list", "id": 0})
        self.assertEqual(reply["error"]["code"], -32002)
        self.assertEqual(session.dispatch("initialize", {"protocolVersion": "other"})["protocolVersion"], mcp.VERSIONS[0])


if __name__ == "__main__":
    unittest.main()
