"""Run the local editor with python3 server.py [--port 8765] [--model MODEL]."""
import argparse
import errno
import io
import json
import os
import shlex
import socket
from datetime import datetime, timezone
import re
import sys
import webbrowser
from threading import Thread
import zipfile
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit
import xml.etree.ElementTree as ET

from ai_service import installed_models, suggest
from codex_tasks import CodexTasks
from toolchain_status import installed_tools
from personal import DEFAULT_DB, ID, PersonalStore, PersonalError, metadata

ROOT = Path(__file__).resolve().parent
ADAPTERS = ROOT / "adapters"
WEB_TARGETS = frozenset((
    "itch", "web", "github-pages", "cloudflare-pages", "netlify", "vercel",
    "newgrounds", "crazygames", "gamejolt",
))
MIME = {".html": "text/html", ".css": "text/css", ".js": "application/javascript"}
# Reject controls and unpaired surrogates that cannot be represented in place XML.
ILLEGAL_XML = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\ud800-\udfff\ufffe\uffff]")


def codex_command(port):
    args = ["codex", "mcp", "add", "game-editor-personal", "--env",
            f"GAME_SANDBOX_PERSONAL_URL=http://127.0.0.1:{port}", "--", sys.executable, str(ROOT / "team_mcp.py")]
    if os.name == "nt":
        # PowerShell passes single-quoted arguments literally, including spaces and dollar signs.
        return "codex " + " ".join("'" + word.replace("'", "''") + "'" for word in args[1:])
    return shlex.join(args)


def normalize_build(payload):
    if not isinstance(payload, dict):
        raise ValueError("缺少构建设置")
    config = {}
    for key, limit in (("target", 40), ("name", 160), ("theme", 2000), ("version", 128),
                       ("rule", 3), ("accent", 7)):
        value = payload.get(key)
        if not isinstance(value, str) or len(value) > limit or ILLEGAL_XML.search(value):
            raise ValueError(f"无效字段 {key}")
        config[key] = value.strip()
    if not config["name"] or not config["version"]:
        raise ValueError("项目名和构建版本不能为空")
    if config["target"] not in WEB_TARGETS | {"roblox"} or config["rule"] not in ("gte", "gt"):
        raise ValueError("不支持的目标或升级条件")
    if not re.fullmatch(r"#[0-9a-fA-F]{6}", config["accent"]):
        raise ValueError("强调色需要六位十六进制颜色值")
    price = payload.get("price")
    if type(price) is not int or not 1 <= price <= 1_000_000:
        raise ValueError("价格必须是 1 到 1,000,000 之间的整数")
    config["price"] = price
    return config


def render_web(config):
    # Embed the same pure evaluator used in the editor so the ZIP also runs offline.
    engine = (ROOT / "engine.js").read_text(encoding="utf-8")
    engine = engine.replace("export function evaluateUpgrade", "function evaluateUpgrade", 1)
    config_js = json.dumps(config, ensure_ascii=True).replace("<", r"\u003c")
    template = (ADAPTERS / "itch.html").read_text(encoding="utf-8")
    page = template.replace("/*__ENGINE__*/", engine).replace("/*__CONFIG__*/", config_js)
    result = io.BytesIO()
    with zipfile.ZipFile(result, "w") as archive:
        archive.writestr(zipfile.ZipInfo("index.html"), page.encode("utf-8"), zipfile.ZIP_DEFLATED)
    return result.getvalue()


def render_roblox(config):
    root = ET.Element("roblox", {"version": "4"})
    for external in ("null", "nil"):
        ET.SubElement(root, "External").text = external
    refs = iter(range(1, 100))

    def instance(parent, class_name, name, properties=()):
        node = ET.SubElement(parent, "Item", {"class": class_name, "referent": f"RBX{next(refs)}"})
        props = ET.SubElement(node, "Properties")
        ET.SubElement(props, "string", {"name": "Name"}).text = name
        for kind, key, value in properties:
            ET.SubElement(props, kind, {"name": key}).text = str(value)
        return node

    instance(root, "Workspace", "Workspace")
    # This is a standalone UI scenario, so players can interact before spawning.
    instance(root, "Players", "Players", [("bool", "CharacterAutoLoads", "false")])
    storage = instance(root, "ReplicatedStorage", "ReplicatedStorage")
    instance(storage, "RemoteFunction", "UpgradeAction")
    folder = instance(storage, "Folder", "BuildConfig")
    for key, name in (("name", "ProjectName"), ("version", "Version"), ("theme", "Theme"),
                      ("price", "Price"), ("rule", "Rule"), ("accent", "Accent")):
        numeric = key == "price"
        instance(folder, "IntValue" if numeric else "StringValue", name,
                 [("int64" if numeric else "string", "Value", config[key])])
    server = instance(root, "ServerScriptService", "ServerScriptService")
    server_source = (ADAPTERS / "Upgrade.server.luau").read_text(encoding="utf-8")
    instance(server, "Script", "UpgradeServer", [("ProtectedString", "Source", server_source)])
    # PlayerGui can exist before a character but StarterGui copies on spawn. Mount
    # from StarterPlayerScripts to support a UI-only project with auto-spawn off.
    starter = instance(root, "StarterPlayer", "StarterPlayer")
    scripts = instance(starter, "StarterPlayerScripts", "StarterPlayerScripts")
    client_source = (ADAPTERS / "Upgrade.client.luau").read_text(encoding="utf-8")
    instance(scripts, "LocalScript", "UpgradeClient", [("ProtectedString", "Source", client_source)])
    return ET.tostring(root, encoding="utf-8", xml_declaration=True)


def build(payload):
    config = normalize_build(payload)
    if config["target"] in WEB_TARGETS:
        return render_web(config), "application/zip", f'equipment-upgrade-{config["target"]}.zip'
    return render_roblox(config), "application/xml", "equipment-upgrade-roblox.rbxlx"


class EditorHandler(BaseHTTPRequestHandler):
    server_version = "GameEditor/0.1"

    def _send(self, status, content_type, data, filename=None):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        if filename:
            self.send_header("Content-Disposition", f'attachment; filename="{filename}"')
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(data)

    def _json(self, status, data):
        self._send(status, "application/json; charset=utf-8",
                   json.dumps(data, ensure_ascii=False).encode("utf-8"))

    def _connection(self, settings=None, discover=False):
        if settings is not None and (set(settings) != {"model"} or not isinstance(settings["model"], str)):
            raise ValueError("请提交模型名称，或用空字符串关闭本地模型")
        # Read-only settings also serve the external-editor connection panel.
        check_inventory = discover or bool(settings and settings["model"])
        names = installed_models() if check_inventory else None
        if settings is not None:
            model = settings["model"]
            if model and names is None:
                raise RuntimeError("无法读取本机 Ollama 模型列表，请先启动 Ollama")
            if model and model not in names:
                raise ValueError("这个模型未安装，请刷新模型列表后重新选择")
            self.server.model = model
        self._json(200, {"model": self.server.model, "ollamaAvailable": (names is not None) if check_inventory else None,
                         "models": names or [], "codexCommand": codex_command(self.server.server_port),
                         "lastCodexAccess": getattr(self.server, "last_codex_access", None)})

    def _mark_bridge_request(self):
        self.server.last_codex_access = datetime.now(timezone.utc).isoformat(timespec="seconds")

    def _is_local_request(self):
        port = self.server.server_port
        host = self.headers.get("Host", "")
        hosts = {f"localhost:{port}", f"127.0.0.1:{port}"}
        if port == 80:
            hosts.update(("localhost", "127.0.0.1"))
        if host not in hosts or self.headers.get("Origin") not in (None, "http://" + host):
            self._json(403, {"error": "请通过编辑器本机地址访问"})
            return False
        return True

    def do_HEAD(self):
        self.do_GET()

    def do_GET(self):
        if not self._is_local_request():
            return
        path = self.path.partition("?")[0]
        if path == "/api/ai/connection":
            self._connection(discover=urlsplit(self.path).query == "discover=ollama")
            return
        if path == "/api/toolchain-status":
            self._json(200, installed_tools())
            return
        if path.startswith(("/api/personal/", "/personal/")):
            try:
                store = self.server.personal
                task = re.fullmatch(rf"/api/personal/projects/({ID})/codex-task", path)
                if task:
                    self._json(200, self.server.codex_tasks.status(task[1]))
                    return
                if path == "/api/personal/projects":
                    projects = store.list_projects()
                    self._mark_bridge_request()
                    self._json(200, projects)
                    return
                match = re.fullmatch(rf"/api/personal/projects/({ID})(/codex)?", path)
                if match:
                    if match[2]:
                        row = store.record(match[1])
                        self._mark_bridge_request()
                        self._json(200, {**json.loads(row["spec"]), **metadata(row),
                                         "html": row["source"]})
                    else:
                        self._json(200, store.versions(match[1]))
                    return
                match = re.fullmatch(rf"/api/personal/projects/({ID})/versions/([0-9]{{1,12}})/source", path)
                if match:
                    row = store.record(match[1], int(match[2]))
                    if not row["source"]:
                        raise PersonalError(422, "这个版本尚无源码")
                    self._send(200, "text/plain; charset=utf-8", row["source"].encode())
                    return
                match = re.fullmatch(rf"/personal/preview/({ID})/([0-9]{{1,12}})", path)
                if match:
                    self._send(200, *self._artifact(store, match[1], int(match[2]), None, True))
                    return
                match = re.fullmatch(rf"/personal/build/({ID})/([0-9]{{1,12}})/([a-z0-9-]+)", path)
                if match:
                    self._send(200, *self._artifact(store, match[1], int(match[2]), match[3]))
                    return
            except PersonalError as exc:
                self._json(exc.status, {"error": str(exc)})
                return
        if path == "/":
            path = "/index.html"
        if path not in ("/index.html", "/install.html") and not re.fullmatch(r"/[\w-]+\.(?:js|css)", path, re.ASCII):
            self._json(404, {"error": "找不到该资源"})
            return
        resource = ROOT / path[1:]
        if not resource.is_file() or resource.is_symlink():
            self._json(404, {"error": "找不到该资源"})
            return
        self._send(200, MIME[resource.suffix] + "; charset=utf-8", resource.read_bytes())

    @staticmethod
    def _artifact(store, identifier, revision, target, preview=False):
        body, mime, filename = store.artifact(identifier, revision, target, WEB_TARGETS, preview)
        return mime, body, filename

    def _generate_pending(self, identifier, data):
        if set(data) != {"revision"} or type(data["revision"]) is not int or data["revision"] < 1:
            raise ValueError("请提供当前项目的有效版本号")
        store = self.server.personal
        row = store.record(identifier)
        if row["revision"] != data["revision"]:
            raise PersonalError(409, "项目版本已更新，请刷新项目版本后再生成")
        if row["kind"] != "pending":
            raise PersonalError(422, "此版本已有可玩游戏，仅待制作版本可以继续生成")
        model = self.server.model
        if not model:
            raise PersonalError(422, "请先在 AI 设置里选择 Ollama 模型，或返回项目导入游戏网页。")
        spec = json.loads(row["spec"])
        # generate() checks this revision again in its write transaction after model inference.
        return store.generate({**spec, "id": identifier, "revision": row["revision"],
                               "config": spec.get("templateConfig")}, model)

    def do_PATCH(self):
        self._write_request()

    def do_POST(self):
        self._write_request()

    def _write_request(self):
        if not self._is_local_request():
            return
        edit = re.fullmatch(rf"/api/personal/projects/({ID})(/codex)?", self.path)
        build_link = re.fullmatch(rf"/api/personal/projects/({ID})/builds", self.path)
        generate_pending = re.fullmatch(rf"/api/personal/projects/({ID})/generate", self.path)
        codex_task = re.fullmatch(rf"/api/personal/projects/({ID})/codex-task", self.path)
        if not (self.command == "PATCH" and edit or self.command == "POST" and
                (build_link or generate_pending or codex_task or self.path in ("/api/build", "/api/suggest", "/api/personal/generate", "/api/ai/connection"))):
            self._json(404, {"error": "找不到该操作"})
            return
        if codex_task and self.headers.get("Origin") != "http://" + self.headers["Host"]:
            self._json(403, {"error": "请从本机编辑器页面启动 Codex 制作任务"})
            return
        if self.headers.get_content_type() != "application/json":
            self._json(415, {"error": "请发送 JSON"})
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
            limit = 8 * 1024 * 1024 if edit or self.path == "/api/personal/generate" else 128 * 1024
            if not 0 < length <= limit:
                raise ValueError("请求为空或超过大小限制")
            data = json.loads(self.rfile.read(length))
            if not isinstance(data, dict):
                raise ValueError("请求体须为 JSON 对象")
            if self.path == "/api/ai/connection":
                self._connection(data)
            elif edit:
                producer = "外部编辑工具" if edit[2] else None
                version = self.server.personal.update(edit[1], data, producer)
                if edit[2]:
                    self._mark_bridge_request()
                self._json(200, version)
            elif generate_pending:
                self._json(200, self._generate_pending(generate_pending[1], data))
            elif codex_task:
                self._json(202, self.server.codex_tasks.start(codex_task[1], data))
            elif build_link:
                rev, target = data.get("revision"), data.get("target")
                mime, body, filename = self._artifact(self.server.personal, build_link[1], rev, target)
                self._mark_bridge_request()
                self._json(200, {"revision": rev, "target": target, "filename": filename, "mime": mime,
                                 "size": len(body), "download_url": f"/personal/build/{build_link[1]}/{rev}/{target}"})
            elif self.path == "/api/personal/generate":
                # Creating a project from the ordinary form never contacts a model.
                self._json(200, self.server.personal.generate(data, ""))
            elif self.path == "/api/build" and "personalId" in data:
                self._send(200, *self._artifact(self.server.personal, data["personalId"],
                                                data.get("revision"), data.get("target")))
            elif self.path == "/api/suggest":
                self._json(200, suggest(data, self.server.model))
            else:
                body, mime, filename = build(data)
                self._send(200, mime, body, filename)
        except (UnicodeError, json.JSONDecodeError, RecursionError):
            self._json(400, {"error": "JSON 内容无效"})
        except PersonalError as exc:
            self._json(exc.status, {"error": str(exc)})
        except ValueError as exc:
            self._json(400, {"error": str(exc)})
        except (RuntimeError, TimeoutError) as exc:
            self._json(503, {"error": str(exc)})


class LocalEditorServer(ThreadingHTTPServer):
    # On Windows SO_REUSEADDR can let another process bind a listening port.
    allow_reuse_address = os.name != "nt"

    def server_bind(self):
        if os.name == "nt":
            self.socket.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        super().server_bind()


def main():
    cli = argparse.ArgumentParser(description="启动独立游戏编辑器")
    cli.add_argument("--port", type=int, default=8765)
    cli.add_argument("--open", action="store_true", help="启动后在默认浏览器打开编辑器")
    cli.add_argument("--model", default="", help="启用本地 Ollama 中指定的模型")
    cli.add_argument("--db", type=Path, default=DEFAULT_DB, help="个人版游戏版本数据库")
    args = cli.parse_args()
    try:
        server = LocalEditorServer(("127.0.0.1", args.port), EditorHandler)
    except OSError as exc:
        if exc.errno == errno.EADDRINUSE or getattr(exc, "winerror", None) == 10048:
            cli.exit(1, f"端口 {args.port} 已被占用。如果编辑器已经启动，请切回原来的窗口。"
                        "要重新启动，请先关闭占用端口的程序。\n")
        cli.exit(1, f"无法启动本地编辑器：{exc}\n")
    server.model = args.model
    server.personal = PersonalStore(args.db)
    server.codex_tasks = CodexTasks(server.personal)
    url = f"http://127.0.0.1:{server.server_port}/"
    print(f"编辑器 {url}", flush=True)
    with server:
        if args.open:
            print("请保持此窗口打开。浏览器没有自动打开时，请复制上方地址访问。按 Ctrl+C 可退出。", flush=True)
            Thread(target=webbrowser.open, args=(url,), daemon=True).start()
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
