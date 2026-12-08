"""End-to-end checks against a temporary HTTP server and the production stdio bridge."""
import base64
import http.client
import io
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import threading
import unittest
from unittest.mock import patch
from urllib.parse import urlsplit
import zipfile

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from team_server import SharedServer, TeamHandler
from team_store import Store

GAME = """<!doctype html><html><head><title>星星计数</title></head><body>
<button id="star">⭐</button><output id="score">0</output>
<script>let count=0; document.getElementById('star').onclick=()=>{
document.getElementById('score').textContent = String(++count);
};</script></body></html>"""
TEAM = "/api/team"


class TeamHTTPTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.db_path = Path(temp.name, "team.db")
        self.store = Store(self.db_path)
        silent = patch.object(TeamHandler, "log_message", lambda *args: None)
        silent.start()
        self.addCleanup(silent.stop)

    def start(self, origin=None):
        server = SharedServer(("127.0.0.1", 0), self.store, origin=origin)
        worker = threading.Thread(target=server.serve_forever, daemon=True)
        worker.start()
        self.addCleanup(server.server_close)
        self.addCleanup(worker.join, 5)
        self.addCleanup(server.shutdown)
        self.server = server

    def request(self, verb, path, status, *, json_body=None, cookie=None, token=None, headers=None):
        conn = http.client.HTTPConnection("127.0.0.1", self.server.server_port, timeout=8)
        outgoing = {"Host": self.server.authority}
        if headers:
            outgoing.update(headers)
        if cookie:
            outgoing["Cookie"] = cookie
        if token:
            outgoing["Authorization"] = "Bearer " + token
        body = None
        if json_body is not None:
            body = json.dumps(json_body).encode()
            outgoing.setdefault("Content-Type", "application/json")
        try:
            conn.request(verb, path, body, outgoing)
            resp = conn.getresponse()
            data, hdr = resp.read(), resp.headers
            self.assertEqual(resp.status, status, f"{verb} {path}")
            return (json.loads(data) if hdr.get_content_type() == "application/json" else data), hdr
        finally:
            conn.close()

    def account(self, name, bootstrap=False):
        payload = {"username": name, "password": "private-test-password"}
        route = "/bootstrap" if bootstrap else "/login"
        if not bootstrap:
            self.store.add_user(name, payload["password"])
        _, hdr = self.request("POST", TEAM + route, 200, json_body=payload,
                              headers={"Origin": self.server.origin})
        cookie = hdr["Set-Cookie"]
        self.assertIn("HttpOnly", cookie)
        self.assertIn("SameSite=Strict", cookie)
        return cookie.split(";", 1)[0]

    def mcp(self, token, name, args, error=None):
        # Exercise the bridge entry point and its JSON-RPC handshake, stdin, stdout,
        # bearer authentication, HTTP encoding and real SQLite-backed handlers.
        messages = [
            {"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {
                "protocolVersion": "2025-11-25", "clientInfo": {"name": "team-test", "version": "1"}, "capabilities": {}}},
            {"jsonrpc": "2.0", "method": "notifications/initialized"},
            {"jsonrpc": "2.0", "id": 2, "method": "tools/call", "params": {"name": name, "arguments": args}},
        ]
        env = {**os.environ, "GAME_SANDBOX_URL": self.server.origin, "GAME_SANDBOX_TOKEN": token}
        run = subprocess.run([sys.executable, "-B", str(ROOT / "team_mcp.py")], env=env,
                             input="".join(json.dumps(m) + "\n" for m in messages),
                             text=True, capture_output=True, timeout=12, check=True)
        replies = [json.loads(line) for line in run.stdout.splitlines()]
        self.assertEqual([r["id"] for r in replies], [1, 2])
        self.assertNotIn(token, run.stdout + run.stderr)
        result = replies[1]["result"]
        self.assertEqual(result["isError"], bool(error))
        message = result["content"][0]["text"]
        if error:
            self.assertIn(str(error), message)
        else:
            return json.loads(message)

    def test_login_csrf_and_nonlocal_bootstrap(self):
        self.start("https://sandbox.example.internal")
        status, _ = self.request("GET", TEAM + "/status", 200)
        self.assertEqual(status, {"setupRequired": True, "bootstrapAllowed": False})
        creds = {"username": "owner", "password": "private-test-password"}
        self.request("POST", TEAM + "/bootstrap", 403, json_body=creds)
        self.assertFalse(self.store.has_users())
        cookie = self.account("owner")
        self.assertTrue(cookie.startswith("__Host-"))
        me, _ = self.request("GET", TEAM + "/me", 200, cookie=cookie)
        self.assertEqual(me["username"], "owner")
        self.request("POST", TEAM + "/projects", 403, cookie=cookie, json_body={"name": "禁止写入"},
                     headers={"Origin": "https://wrong.example"})
        self.request("POST", TEAM + "/projects", 415, cookie=cookie, json_body={"name": "禁止写入"},
                     headers={"Content-Type": "text/plain"})
        self.request("GET", TEAM + "/projects", 403, cookie=cookie, headers={"Host": "wrong.example"})
        private, _ = self.request("GET", TEAM + "/projects", 200, cookie=cookie)
        self.assertEqual(private, {"projects": []})
        self.request("POST", TEAM + "/logout", 200, cookie=cookie, json_body={})
        self.request("GET", TEAM + "/me", 401, cookie=cookie)

    def test_shared_game_lifecycle_over_http_and_stdio(self):
        self.start()
        owner = self.account("owner", bootstrap=True)
        self.request("POST", TEAM + "/bootstrap", 409, json_body={"username":"intruder","password":"test-password"})
        other = self.account("colleague")
        token_record, _ = self.request("POST", TEAM + "/tokens", 201, cookie=other, json_body={"label":"MCP"})
        token = token_record["token"]
        self.request("POST", TEAM + "/tokens", 401, token=token, json_body={"label": "again"})
        p, _ = self.request("POST", TEAM + "/projects", 201, cookie=owner,
                            json_body={"name": "星星计数", "gameplay": "点击星星加一分", "targets": ["web"]})
        args = {"project_id": p["id"]}
        path = TEAM + "/projects/" + p["id"]
        self.assertEqual(self.mcp(token, "list_projects", {})["projects"], [])
        self.mcp(token, "get_project", args, 404)
        self.request("POST", path + "/members", 200, cookie=owner,
                     json_body={"username": "colleague", "role": "editor"})
        result = self.mcp(token, "save_game", {**args, "revision": 1, "html": GAME})
        self.assertEqual((result["revision"], result["html"]), (2, GAME))
        self.mcp(token, "save_game", {**args, "revision": 1, "html": "stale"}, 409)
        self.request("POST", path + "/members", 403, cookie=other,
                     json_body={"username": "colleague", "role": "viewer"})
        preview = urlsplit(self.mcp(token, "get_preview", args)["preview_url"]).path
        frame, headers = self.request("GET", preview, 200, cookie=other)
        self.assertIn("frame-ancestors 'self'", headers["Content-Security-Policy"])
        self.assertIn(b'sandbox="allow-scripts"', frame)
        inner = base64.b64decode(re.search(rb'data:text/html;charset=utf-8;base64,([^"]+)', frame)[1])
        self.assertIn(GAME.encode(), inner)
        self.assertIn(b"connect-src 'none'", inner)
        self.request("GET", preview, 401)
        self.mcp(token, "build_game", {**args, "revision": 1, "target":"web"}, 409)
        build = self.mcp(token, "build_game", {**args, "revision": 2, "target":"web"})
        download = urlsplit(build["download_url"]).path
        data, _ = self.request("GET", download, 200, cookie=other)
        with zipfile.ZipFile(io.BytesIO(data)) as bundle:
            self.assertEqual(bundle.namelist(), ["index.html"])
            self.assertEqual(bundle.read("index.html"), frame)
        self.mcp(token, "update_project", {**args, "revision": 2, "name":"新名称"})
        self.assertEqual(self.mcp(token, "list_builds", args)["builds"], [build])
        old, _ = self.request("GET", download, 200, cookie=owner)
        self.assertEqual(old, data)
        self.request("POST", path + "/members", 200, cookie=owner,
                     json_body={"username": "colleague", "role": "viewer"})
        self.mcp(token, "save_game", {**args, "revision": 3, "html": "修改"}, 403)
        self.mcp(token, "build_game", {**args, "revision": 3, "target": "web"}, 403)
        self.request("GET", preview, 200, cookie=other)
        self.request("POST", path + "/members", 200, cookie=owner, json_body={"username": "colleague", "role": None})
        self.request("GET", preview, 404, cookie=other)
        self.request("GET", download, 404, cookie=other)
        self.mcp(token, "get_preview", args, 404)
        self.mcp(token, "list_builds", args, 404)
        self.request("DELETE", TEAM + "/tokens/" + token_record["id"], 200, cookie=other)
        self.mcp(token, "list_projects", {}, 401)

        out = self.db_path.with_name("backup.sqlite3")
        cmd = [sys.executable, "-B", str(ROOT / "team_server.py"), "backup", "--db", str(self.db_path), "--out", str(out)]
        subprocess.run(cmd, capture_output=True, check=True, timeout=8)
        self.assertNotEqual(subprocess.run(cmd, capture_output=True, timeout=8).returncode, 0)
        restored = Store(out)
        self.assertEqual(restored.get_project("owner", p["id"])["revision"], 3)
        self.assertEqual(restored.get_build("owner", p["id"], build["id"])[1], data)


if __name__ == "__main__":
    unittest.main()
