"""stdio MCP bridge for the authenticated team workspace or a loopback personal editor."""
import http.client
import ipaddress
import json
import os
import re
import ssl
import sys
from urllib.parse import urlsplit


VERSIONS = ("2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05")
PROJECTS = "/api/team/projects"
MAX_RESPONSE = 16 * 1024 * 1024
IDENTIFIER = re.compile(r"[a-zA-Z0-9_-]+")
TEXT = {"type": "string", "minLength": 1}
ID = {**TEXT, "pattern": "^[a-zA-Z0-9_-]+$"}
FIELDS = {
    "project_id": ID, "revision": {"type": "integer", "minimum": 1},
    "config": {"type": "object", "properties": {
        "missLimit": {"type": "integer", "minimum": 1, "maximum": 99},
        "itemName": TEXT, "itemIcon": TEXT, "resultTitle": TEXT,
        "input": {"enum": ["keyboard", "pointer", "both"]}
    }, "additionalProperties": False, "minProperties": 1},
    "name": TEXT, "gameplay": {"type": "string"},
    "html": {**TEXT, "description": "One UTF-8 HTML document up to 1 MiB. Inline the JavaScript and CSS. Embed assets as data URLs. The preview has no network or parent-page access."},
    "target": {**TEXT, "description": "One of the project's selected target IDs. Use web for a standalone HTML5 ZIP."},
    "targets": {"type": "array", "items": TEXT, "uniqueItems": True,
                "description": "Use web for a standalone HTML game. Other HTML5 build targets include itch, github-pages, cloudflare-pages, netlify, vercel, newgrounds, crazygames and gamejolt. roblox builds require the equipment-upgrade prototype."},
}


def tool(name, description, required=(), optional=()):
    return {
        "name": name, "description": description,
        "inputSchema": {"type": "object", "additionalProperties": False,
                        "properties": {k: FIELDS[k] for k in (*required, *optional)},
                        "required": list(required)},
    }


TOOLS = {entry["name"]: entry for entry in (
    tool("list_projects", "List team projects visible to the signed-in employee."),
    tool("create_project", "Create a team game project with its gameplay idea and target IDs.",
         ("name",), ("gameplay", "targets")),
    tool("get_project", "Read a project and its current revision before editing or building.", ("project_id",)),
    tool("update_project", "Change the name, gameplay idea, or target IDs using the last read revision.",
         ("project_id", "revision"), ("name", "gameplay", "targets")),
    tool("save_game", "Save the complete playable, self-contained HTML game at the expected revision.",
         ("project_id", "revision", "html")),
    tool("get_preview", "Get an authenticated browser preview link for the project.", ("project_id",)),
    tool("build_game", "Build one target at the specified revision and return its protected download URL.",
         ("project_id", "revision", "target")),
    tool("list_builds", "List this project's builds and their authenticated download links.", ("project_id",)),
)}


PERSONAL_TOOLS = {name: TOOLS[name] for name in ("list_projects", "get_project", "save_game", "get_preview", "build_game")}
PERSONAL_TOOLS["list_projects"] = tool("list_projects", "List projects created through this local personal editor.")
PERSONAL_TOOLS["get_project"] = tool("get_project", "Read the current source, revision, gameplay brief, platform plan and research.",
                                     ("project_id",))
PERSONAL_TOOLS["get_preview"] = tool("get_preview", "Get a local browser link to the current playable revision.", ("project_id",))
PERSONAL_TOOLS["build_game"] = tool("build_game", "Build an enabled web target at the specified revision and return a local ZIP download.",
                                    ("project_id", "revision", "target"))
PERSONAL_TOOLS["save_catch_config"] = tool(
    "save_catch_config", "Change a catch game's rule, art, controls or results while keeping its editable nodes.",
    ("project_id", "revision", "config"))


class ToolError(Exception):
    pass


class RpcError(Exception):
    def __init__(self, code, message):
        super().__init__(message)
        self.code = code


def check_arguments(name, args, catalog=TOOLS):
    spec = catalog[name]["inputSchema"]
    if not isinstance(args, dict) or args.keys() - spec["properties"].keys():
        raise ToolError("Unexpected tool arguments.")
    if set(spec["required"]) - args.keys():
        raise ToolError("Missing required tool arguments: " + ", ".join(sorted(set(spec["required"]) - args.keys())))
    for key, value in args.items():
        if key == "revision":
            if type(value) is not int or value < 1:
                raise ToolError("revision must be a positive integer.")
        elif key == "config":
            if not isinstance(value, dict) or not value or value.keys() - FIELDS["config"]["properties"].keys():
                raise ToolError("Supply one or more catch configuration fields.")
        elif key == "targets":
            if (not isinstance(value, list) or not all(isinstance(x, str) and x.strip() for x in value)
                    or len(set(value)) != len(value)):
                raise ToolError("targets must be a list of distinct target IDs.")
        elif not isinstance(value, str) or (key != "gameplay" and not value.strip()):
            raise ToolError(key + " must be a nonempty string.")
    if "project_id" in args and not IDENTIFIER.fullmatch(args["project_id"]):
        raise ToolError("Invalid project ID.")
    if name == "update_project" and not args.keys() & {"name", "gameplay", "targets"}:
        raise ToolError("Supply at least one project field to change.")


class TeamAPI:
    catalog = TOOLS
    personal = False

    def __init__(self, url, token):
        if not self.personal and (not token or not token.isascii() or not all(32 < ord(ch) < 127 for ch in token)):
            raise ValueError("Set GAME_SANDBOX_TOKEN to your employee access token.")
        if not url or any(ch.isspace() or ord(ch) < 32 for ch in url) or "\\" in url:
            raise ValueError("Set GAME_SANDBOX_URL to the team server URL.")
        parts = urlsplit(url)
        if (parts.scheme not in ("http", "https") or not parts.hostname or parts.username is not None
                or parts.password is not None or parts.query or parts.fragment):
            raise ValueError("GAME_SANDBOX_URL requires a hostname and no embedded credentials, query or fragment.")
        if self.personal and (parts.scheme != "http" or parts.hostname not in ("127.0.0.1", "localhost") or parts.path not in ("", "/")):
            raise ValueError("GAME_SANDBOX_PERSONAL_URL must be the local personal editor's loopback HTTP origin.")
        self.host, self.port, self.scheme = parts.hostname, parts.port, parts.scheme
        if self.scheme == "http":
            if self.host.lower() == "localhost":
                self.host = "127.0.0.1"
            try:
                loopback = ipaddress.ip_address(self.host).is_loopback
            except ValueError:
                loopback = False
            if not loopback:
                raise ValueError("Use HTTPS for a non-loopback team server.")
        self.prefix = parts.path.rstrip("/")
        if not re.fullmatch(r"(/[A-Za-z0-9_~.-]+)*", self.prefix) or any(
                seg in (".", "..") for seg in self.prefix.split("/")):
            raise ValueError("Invalid path prefix in GAME_SANDBOX_URL.")
        self.authority = parts.netloc
        self.url = parts.scheme + "://" + self.authority + self.prefix
        self.token = token

    def connection(self):
        if self.scheme == "https":
            return http.client.HTTPSConnection(self.host, self.port, timeout=45, context=ssl.create_default_context())
        return http.client.HTTPConnection(self.host, self.port, timeout=45)

    def request(self, method, path, payload=None):
        conn = self.connection()
        headers = {"Host": self.authority, "Accept": "application/json"}
        if self.token:
            headers["Authorization"] = "Bearer " + self.token
        body = None
        if payload is not None:
            body = json.dumps(payload, ensure_ascii=True).encode("ascii")
            headers["Content-Type"] = "application/json; charset=utf-8"
        try:
            conn.request(method, self.prefix + path, body=body, headers=headers)
            reply = conn.getresponse()
            if 300 <= reply.status < 400:
                raise ToolError("Team server redirected the request. Set GAME_SANDBOX_URL to the final endpoint.")
            raw = reply.read(MAX_RESPONSE + 1)
            if len(raw) > MAX_RESPONSE:
                raise ToolError("Team server response is too large.")
            if reply.status >= 400:
                detail = ""
                try:
                    error = json.loads(raw)
                    if isinstance(error, dict) and isinstance(error.get("error"), str):
                        detail = error["error"][:500]
                        if self.token:
                            detail = detail.replace(self.token, "[redacted]")
                except (ValueError, UnicodeError):
                    pass
                message = f"Team server HTTP {reply.status}" + (": " + detail if detail else "")
                if reply.status == 409:
                    message += ". Read the current project revision and reconcile changes."
                raise ToolError(message)
            result = json.loads(raw)
            if not isinstance(result, dict):
                raise ValueError("Invalid JSON response")
            return result
        except (OSError, http.client.HTTPException) as exc:
            raise ToolError("Unable to reach the team server. Check its URL, network and TLS certificate.") from exc
        except (ValueError, UnicodeError) as exc:
            raise ToolError("Team server returned an invalid JSON response.") from exc
        finally:
            conn.close()

    def call(self, name, args):
        check_arguments(name, args)
        if name == "list_projects":
            return self.request("GET", PROJECTS)
        if name == "create_project":
            return self.request("POST", PROJECTS, args)
        project_id = args["project_id"]
        path = PROJECTS + "/" + project_id
        if name == "get_project":
            return self.request("GET", path)
        if name == "get_preview":
            project = self.request("GET", path)
            editor = project.get("editor")
            brief = editor.get("brief") if isinstance(editor, dict) else None
            if not (project.get("html") or "").strip() and not (isinstance(brief, dict) and brief.get("loop") == "upgrade"):
                raise ToolError("Save playable HTML or enable the upgrade prototype before previewing.")
            return {"project_id": project_id, "revision": project["revision"],
                    "preview_url": self.url + "/team/preview/" + project_id}
        if name in ("update_project", "save_game"):
            changes = {k: v for k, v in args.items() if k not in ("project_id", "revision")}
            return self.request("PATCH", path, {"revision": args["revision"], "changes": changes})
        builds_path = path + "/builds"

        def downloadable(build):
            build_id = build.get("id") if isinstance(build, dict) else None
            if not isinstance(build_id, str) or not IDENTIFIER.fullmatch(build_id):
                raise ToolError("Team server returned an invalid build ID.")
            return {**build, "download_url": self.url + builds_path + "/" + build_id}

        if name == "build_game":
            build = self.request("POST", builds_path, {"revision": args["revision"], "target": args["target"]})
            return downloadable(build)
        return {"builds": [downloadable(item) for item in self.request("GET", builds_path)["builds"]]}


class PersonalAPI(TeamAPI):
    personal = True
    catalog = PERSONAL_TOOLS

    def __init__(self, url):
        super().__init__(url, "")

    def call(self, name, args):
        check_arguments(name, args, self.catalog)
        path = "/api/personal/projects"
        if name == "list_projects":
            return self.request("GET", path)
        path += "/" + args["project_id"]
        if name == "get_project":
            return self.request("GET", path + "/codex")
        if name == "get_preview":
            project = self.request("GET", path)
            if not project["previewUrl"]:
                raise ToolError("Save a playable game before previewing.")
            return {"project_id": args["project_id"], "revision": project["revision"],
                    "preview_url": self.url + project["previewUrl"]}
        changes = {k: v for k, v in args.items() if k != "project_id"}
        if name == "build_game":
            build = self.request("POST", path + "/builds", changes)
            return {**build, "download_url": self.url + build["download_url"]}
        return self.request("PATCH", path + "/codex", changes)


class Session:
    def __init__(self, api):
        self.api = api
        self.version = None

    def dispatch(self, method, params):
        if method == "ping":
            return {}
        if method == "initialize":
            if self.version:
                raise RpcError(-32600, "Session already initialized.")
            requested = params.get("protocolVersion")
            if not isinstance(requested, str):
                raise RpcError(-32602, "Missing protocolVersion.")
            self.version = requested if requested in VERSIONS else VERSIONS[0]
            return {"protocolVersion": self.version,
                    "serverInfo": {"name": "game-sandbox-personal" if self.api.personal else "game-sandbox-team", "version": "1.0"},
                    "capabilities": {"tools": {}}}
        if not self.version:
            raise RpcError(-32002, "Initialize the MCP session first.")
        if method == "tools/list":
            return {"tools": list(self.api.catalog.values())}
        if method != "tools/call":
            raise RpcError(-32601, "Method not found.")
        name = params.get("name")
        if not isinstance(name, str) or name not in self.api.catalog:
            raise RpcError(-32602, "Unknown tool.")
        try:
            result = self.api.call(name, params.get("arguments", {}))
            return {"content": [{"type": "text", "text": json.dumps(result, ensure_ascii=False)}], "isError": False}
        except ToolError as exc:
            return {"content": [{"type": "text", "text": str(exc)}], "isError": True}

    def handle(self, request):
        request_id = None
        try:
            if not isinstance(request, dict) or request.get("jsonrpc") != "2.0" or not isinstance(request.get("method"), str):
                raise RpcError(-32600, "Invalid JSON-RPC request.")
            if "id" not in request:  # Notifications never receive a response or execute a tool.
                return None
            if type(request["id"]) not in (int, str):
                raise RpcError(-32600, "Invalid request ID.")
            request_id = request["id"]
            params = request.get("params", {})
            if not isinstance(params, dict):
                raise RpcError(-32602, "Expected object params.")
            result = self.dispatch(request["method"], params)
            return {"jsonrpc": "2.0", "id": request_id, "result": result}
        except RpcError as exc:
            return {"jsonrpc": "2.0", "id": request_id, "error": {"code": exc.code, "message": str(exc)}}
        except Exception:
            return {"jsonrpc": "2.0", "id": request_id, "error": {"code": -32603, "message": "Unexpected internal error."}}


def serve(session, input_stream, output_stream):
    for line in input_stream:
        try:
            request = json.loads(line.decode("utf-8"))
            # The March 2025 revision supports received JSON-RPC batches.
            if isinstance(request, list) and request and session.version == "2025-03-26":
                replies = [session.handle(entry) for entry in request]
                reply = [item for item in replies if item is not None] or None
            else:
                reply = session.handle(request)
        except (UnicodeError, ValueError, RecursionError):
            reply = {"jsonrpc": "2.0", "id": None, "error": {"code": -32700, "message": "Invalid JSON."}}
        if reply is not None:
            output_stream.write(json.dumps(reply, ensure_ascii=True, separators=(",", ":")).encode("ascii") + b"\n")
            output_stream.flush()


if __name__ == "__main__":
    try:
        personal_url = os.getenv("GAME_SANDBOX_PERSONAL_URL")
        api = PersonalAPI(personal_url) if personal_url else TeamAPI(os.getenv("GAME_SANDBOX_URL", ""), os.getenv("GAME_SANDBOX_TOKEN", ""))
    except ValueError as exc:
        sys.exit(str(exc))
    serve(Session(api), sys.stdin.buffer, sys.stdout.buffer)
