"""Shared HTTP service and account administration for game sandbox."""
import argparse
from collections import deque
from contextlib import closing
import getpass
from http import cookies
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import io
import ipaddress
import json
import os
from pathlib import Path
import re
import sqlite3
import threading
import time
from urllib.parse import urlsplit
import zipfile

from server import ROOT, WEB_TARGETS, build
from web_artifact import html_artifact, FRAME_POLICY, GAME_PERMISSIONS
from team_store import Store, TeamError


DEFAULT_DB = Path.home() / ".game-sandbox" / "team.sqlite3"
ID = r"[A-Za-z0-9_-]+"
PUBLIC_FILES = {"team.css", "workbench.css", "team.js", "platforms.js", "workbench.js", "engine.js"}
WORKSPACE_POLICY = ("default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
                    "img-src 'self' data: blob:; object-src 'none'; base-uri 'none'; "
                    "frame-ancestors 'self'; form-action 'self'")
def loopback(host):
    if host == "localhost":
        return True
    try:
        return ipaddress.ip_address(host).is_loopback
    except ValueError:
        return False


def public_origin(value):
    url = urlsplit(value)
    if (url.scheme not in ("http", "https") or not url.hostname or url.username is not None
            or url.password is not None or url.path not in ("", "/") or url.query or url.fragment
            or re.search(r"[\s\\]", value)):
        raise ValueError("请提供完整的站点源地址，例如 https://games.example.internal")
    if url.scheme == "http" and not loopback(url.hostname):
        raise ValueError("公司内网地址需要 HTTPS。请在反向代理终止 TLS。")
    url.port  # Reject invalid port numbers at startup.
    return url.scheme + "://" + url.netloc.lower()


def project_artifact(project, target, preview=False):
    if target not in WEB_TARGETS | {"roblox"}:
        raise TeamError(422, "该平台还没有可用的构建适配器。")
    source = project["html"]
    if source.strip():
        if target not in WEB_TARGETS:
            raise TeamError(422, "当前游戏是 HTML5 源码，请选择网页目标。")
    else:
        editor = project["editor"]
        brief = editor.get("brief", {})
        work = editor.get("work", {})
        if not isinstance(brief, dict) or brief.get("loop") != "upgrade":
            raise TeamError(422, "先保存游戏 HTML，或在工作台中启用设备升级原型。")
        if not isinstance(work, dict):
            raise TeamError(400, "工作台数据格式无效。")
        try:
            body, mime, filename = build({
                "target": target, "name": project["name"], "version": str(project["revision"]),
                "price": work.get("price", 100), "rule": work.get("rule", "gte"),
                "accent": work.get("accent", "#668cff"), "theme": brief.get("theme", "")
            })
        except ValueError as exc:
            raise TeamError(400, str(exc)) from None
        if not preview:
            return body, mime, filename
        with zipfile.ZipFile(io.BytesIO(body)) as archive:
            source = archive.read("index.html").decode("utf-8")
    return html_artifact(source, project["name"], project["revision"], target, preview)


class SharedServer(ThreadingHTTPServer):
    def __init__(self, address, store, origin=None):
        super().__init__(address, TeamHandler)
        self.store = store
        self.origin = public_origin(origin or f"http://127.0.0.1:{self.server_port}")
        self.authority = urlsplit(self.origin).netloc
        self.bootstrap_local = loopback(urlsplit(self.origin).hostname) and loopback(self.server_address[0])
        self.login_attempts = {}
        self.login_lock = threading.Lock()

    def check_login_rate(self, address, name):
        # A proxy can give all employees the same peer IP. Limit each account there,
        # as well as the total number of attempts on the connection source.
        now = time.monotonic()
        with self.login_lock:
            for key in list(self.login_attempts):
                if self.login_attempts[key][-1] <= now - 300:
                    del self.login_attempts[key]
            queues = []
            for key, limit in (((address, None), 300), ((address, name[:64] if isinstance(name, str) else ''), 15)):
                attempts = self.login_attempts.setdefault(key, deque())
                while attempts and attempts[0] <= now - 300:
                    attempts.popleft()
                if len(attempts) >= limit:
                    raise TeamError(429, "登录尝试过多，请稍后再试。")
                queues.append(attempts)
            for attempts in queues:
                attempts.append(now)


class TeamHandler(BaseHTTPRequestHandler):
    server_version = "GameSandbox/1"
    timeout = 30

    def respond(self, status, body, mime, headers=None, policy=None):
        self.send_response(status)
        for key, value in {
            "Content-Type": mime, "Content-Length": str(len(body)), "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer",
            "Content-Security-Policy": policy or WORKSPACE_POLICY,
            "Permissions-Policy": GAME_PERMISSIONS, **(headers or {})
        }.items():
            self.send_header(key, value)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def json(self, status, obj, headers=None):
        self.respond(status, json.dumps(obj, ensure_ascii=False).encode(), "application/json; charset=utf-8", headers)

    def body(self):
        if self.headers.get_content_type() != "application/json":
            raise TeamError(415, "请发送 JSON。")
        try:
            size = int(self.headers.get("Content-Length", ""))
        except ValueError:
            raise TeamError(411, "需要有效的 Content-Length。") from None
        if not 0 < size <= 12 * 1024 * 1024:
            raise TeamError(413, "请求体为空或过大。")
        try:
            obj = json.loads(self.rfile.read(size))
        except (ValueError, UnicodeError, RecursionError):
            raise TeamError(400, "JSON 无效。") from None
        if not isinstance(obj, dict):
            raise TeamError(400, "请求体须为 JSON 对象。")
        return obj

    @property
    def store(self):
        return self.server.store

    @property
    def cookie_name(self):
        return "__Host-game_sandbox" if self.server.origin.startswith("https://") else "game_sandbox"

    def session_secret(self):
        jar = cookies.SimpleCookie()
        try:
            jar.load(self.headers.get("Cookie", ""))
        except cookies.CookieError:
            return ""
        return jar[self.cookie_name].value if self.cookie_name in jar else ""

    def session_cookie(self, secret):
        flags = "; Secure" if self.server.origin.startswith("https://") else ""
        return {"Set-Cookie": f"{self.cookie_name}={secret}; Path=/; Max-Age={43200 if secret else 0}; HttpOnly; SameSite=Strict{flags}"}

    def user(self, session_only=False):
        auth = self.headers.get("Authorization")
        if auth is None:
            name = self.store.authenticate(self.session_secret(), "session")
        elif auth.startswith("Bearer ") and not session_only:
            name = self.store.authenticate(auth[7:], "token")
        else:
            name = None
        if not name:
            raise TeamError(401, "请登录团队工作区或使用有效的个人令牌。")
        return name

    def browser_user(self, fragment):
        try:
            return self.user()
        except TeamError:
            if "text/html" not in self.headers.get("Accept", "") or "Authorization" in self.headers:
                raise
            self.respond(302, b"", "text/plain", {"Location": "/team/#" + fragment})
            return None

    def bootstrap_allowed(self):
        return self.server.bootstrap_local and loopback(self.client_address[0])

    def dispatch(self):
        if (self.headers.get("Host", "").lower() != self.server.authority
                or self.headers.get("Origin") not in (None, self.server.origin)):
            raise TeamError(403, "请求来源与工作区地址不符。")
        path = self.path.partition("?")[0]
        verb = "GET" if self.command == "HEAD" else self.command
        if verb == "GET" and path in ("/", "/team"):
            return self.respond(302, b"", "text/plain", {"Location": "/team/"})
        if verb == "GET" and path == "/team/":
            return self.respond(200, (ROOT / "team.html").read_bytes(), "text/html; charset=utf-8")
        if verb == "GET" and path[1:] in PUBLIC_FILES:
            mime = "text/css" if path.endswith(".css") else "application/javascript"
            return self.respond(200, (ROOT / path[1:]).read_bytes(), mime + "; charset=utf-8")
        if path == "/api/team/status" and verb == "GET":
            empty = not self.store.has_users()
            return self.json(200, {"setupRequired": empty, "bootstrapAllowed": empty and self.bootstrap_allowed()})
        if path in ("/api/team/login", "/api/team/bootstrap") and verb == "POST":
            payload = self.body()
            name, password = payload.get("username"), payload.get("password")
            self.server.check_login_rate(self.client_address[0], name)
            if path.endswith("bootstrap"):
                if not self.bootstrap_allowed():
                    raise TeamError(403, "请由服务器管理员创建账号。")
                self.store.bootstrap_user(name, password)
            secret = self.store.login(name, password)
            return self.json(200, {"username": name}, self.session_cookie(secret))
        if path == "/api/team/logout" and verb == "POST":
            self.user(session_only=True)
            self.body()
            self.store.logout(self.session_secret())
            return self.json(200, {}, self.session_cookie(""))
        if path == "/api/team/me" and verb == "GET":
            return self.json(200, {"username": self.user()})
        if path == "/team/team_mcp.py" and verb == "GET":
            self.user()
            return self.respond(200, (ROOT / "team_mcp.py").read_bytes(), "application/octet-stream",
                                {"Content-Disposition": 'attachment; filename="team_mcp.py"'})
        if path == "/api/team/tokens":
            user = self.user(session_only=True)
            if verb == "GET":
                return self.json(200, {"tokens": self.store.list_tokens(user)})
            if verb == "POST":
                return self.json(201, self.store.new_token(user, self.body().get("label")))
        token = re.fullmatch(r"/api/team/tokens/(" + ID + ")", path)
        if token and verb == "DELETE":
            self.store.revoke_token(self.user(session_only=True), token[1])
            return self.json(200, {})
        preview = re.fullmatch(r"/team/preview/(" + ID + ")", path)
        if preview and verb == "GET":
            user = self.browser_user("preview=" + preview[1])
            if user is None:
                return
            project = self.store.get_project(user, preview[1])
            body, mime, _ = project_artifact(project, "web", preview=True)
            return self.respond(200, body, mime, policy=FRAME_POLICY + "; frame-ancestors 'self'")
        if path == "/api/team/projects":
            user = self.user()
            if verb == "GET":
                return self.json(200, {"projects": self.store.list_projects(user)})
            if verb == "POST":
                return self.json(201, self.store.create_project(user, self.body()))
        project = re.fullmatch(r"/api/team/projects/(" + ID + r")(?:/(members|builds)(?:/(" + ID + r"))?)?", path)
        if project:
            pid, resource, item = project.groups()
            if resource == "builds" and item and verb == "GET":
                user = self.browser_user("build=" + pid + "/" + item)
                if user is None:
                    return
            else:
                user = self.user()
            return self.project_route(user, pid, resource, item, verb)
        raise TeamError(404, "找不到该资源。")

    def project_route(self, user, pid, resource, item, verb):
        if resource is None:
            if verb == "GET":
                return self.json(200, self.store.get_project(user, pid))
            if verb == "PATCH":
                payload = self.body()
                return self.json(200, self.store.update_project(user, pid, payload.get("revision"), payload.get("changes")))
        if resource == "members" and item is None and verb in ("GET", "POST"):
            if verb == "POST":
                data = self.body()
                if "role" not in data:
                    raise TeamError(400, "请指定成员角色。")
                self.store.set_member(user, pid, data.get("username"), data["role"])
            return self.json(200, {"members": self.store.members(user, pid)})
        if resource == "builds":
            if verb == "GET" and not item:
                return self.json(200, {"builds": self.store.list_builds(user, pid)})
            if item and verb == "GET":
                meta, body = self.store.get_build(user, pid, item)
                return self.respond(200, body, meta["mime"], {"Content-Disposition": f'attachment; filename="{meta["filename"]}"'})
            if not item and verb == "POST":
                data = self.body()
                project = self.store.get_project(user, pid)
                revision, target = data.get("revision"), data.get("target")
                if project["role"] == "viewer":
                    raise TeamError(403, "查看者无法创建构建。")
                if type(revision) is not int or revision < 1:
                    raise TeamError(400, "请指定项目修订号。")
                if project["revision"] != revision:
                    raise TeamError(409, "项目版本已更新，请重新读取后再构建。")
                if not isinstance(target, str) or target not in project["targets"]:
                    raise TeamError(400, "请先在项目中选择这个发布目标。")
                body, mime, filename = project_artifact(project, target)
                return self.json(201, self.store.add_build(user, pid, revision, target, filename, mime, body))
        raise TeamError(404, "找不到该操作。")

    def handle_route(self):
        try:
            self.dispatch()
        except TeamError as exc:
            self.json(exc.status, {"error": exc.message})

    do_GET = do_HEAD = do_POST = do_PATCH = do_DELETE = handle_route


def backup(source, destination):
    if not source.is_file():
        raise ValueError("找不到共享数据库。")
    # Never overwrite a previous backup. SQLite's backup API includes committed WAL pages.
    fd = os.open(destination, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
    os.close(fd)
    try:
        with closing(sqlite3.connect(source)) as old, closing(sqlite3.connect(destination)) as new:
            old.backup(new)
    except BaseException:
        destination.unlink()
        raise


def main():
    parser = argparse.ArgumentParser(description="game sandbox 内网工作区")
    commands = parser.add_subparsers(dest="command", required=True)
    serve = commands.add_parser("serve")
    serve.add_argument("--port", type=int, default=8777)
    serve.add_argument("--bind", default="127.0.0.1")
    serve.add_argument("--origin", help="浏览器访问的 HTTPS 源地址")
    for command in ("serve", "add-user", "set-password", "backup"):
        sub = serve if command == "serve" else commands.add_parser(command)
        sub.add_argument("--db", type=Path, default=DEFAULT_DB)
        if command in ("add-user", "set-password"):
            sub.add_argument("--user", required=True)
        elif command == "backup":
            sub.add_argument("--out", required=True, type=Path)
    args = parser.parse_args()
    try:
        if args.command == "backup":
            backup(args.db, args.out)
            print(args.out)
        elif args.command == "serve":
            origin = public_origin(args.origin) if args.origin else None
            if not loopback(args.bind) and (not origin or not origin.startswith("https://")):
                raise ValueError("绑定非本机地址时请指定 HTTPS --origin 并限制后端只接受代理流量。")
            with SharedServer((args.bind, args.port), Store(args.db), origin) as server:
                print(f"game sandbox {server.origin}/team/", flush=True)
                server.serve_forever()
        else:
            value = getpass.getpass("密码（至少 8 个字符）：")
            if value != getpass.getpass("再次输入密码："):
                raise ValueError("两次输入不同。")
            store = Store(args.db)
            if args.command == "add-user":
                store.add_user(args.user, value)
            else:
                store.set_password(args.user, value)
            print("账号已更新。")
    except KeyboardInterrupt:
        pass
    except (TeamError, ValueError, OSError, sqlite3.Error) as exc:
        parser.exit(1, str(exc) + "\n")


if __name__ == "__main__":
    main()
