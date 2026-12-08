"""Run a local Codex CLI as a text generator for the personal game editor."""
import json
import os
from pathlib import Path
import queue
import re
import signal
import subprocess
import tempfile
import threading
import time
from urllib.parse import urlsplit

MAX_HTML = 1024 * 1024
TIMEOUT = 360
STORE_CACHE = (0, ())
IDENT = re.compile(r"[A-Za-z_][A-Za-z_0-9]*\Z")


class CodexRunError(RuntimeError):
    """An editor-authored message safe to show to the creator."""


class CodexUsageError(CodexRunError):
    """The installed CLI rejected the generator's command-line arguments."""


def _native(path):
    return path.is_absolute() and path.is_file() and os.access(path, os.X_OK)


def _store_locations():
    global STORE_CACHE
    if time.monotonic() < STORE_CACHE[0]:
        return STORE_CACHE[1]
    powershell = Path(os.environ.get("SystemRoot", r"C:\Windows")) / "System32/WindowsPowerShell/v1.0/powershell.exe"
    locations = []
    if _native(powershell):
        script = ("[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false); "
                  "Get-AppxPackage -Name OpenAI.* | Where-Object { $_.Name -in "
                  "'OpenAI.Codex','OpenAI.ChatGPT-Desktop','OpenAI.ChatGPT' } | Select-Object -ExpandProperty InstallLocation")
        try:
            result = subprocess.run([str(powershell), "-NoProfile", "-NonInteractive", "-Command", script],
                                    stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=4,
                                    creationflags=subprocess.CREATE_NO_WINDOW)
            if result.returncode == 0:
                locations = [Path(line.strip()) for line in result.stdout.decode("utf-8-sig").splitlines()
                             if line.strip() and Path(line.strip()).is_absolute()]
        except (OSError, UnicodeError, subprocess.TimeoutExpired):
            pass
    STORE_CACHE = (time.monotonic() + 30, tuple(locations))
    return STORE_CACHE[1]


def _windows_candidates(home, env):
    yield home / ".codex/packages/standalone/current/bin/codex.exe"
    if env.get("LOCALAPPDATA"):
        local = Path(env["LOCALAPPDATA"])
        for app in ("Programs/Codex", "Programs/OpenAI Codex", "OpenAI/Codex", "Programs/ChatGPT"):
            yield local / app / "resources/codex.exe"
            yield local / app / "resources/codex-cli/bin/codex.exe"
    if env.get("APPDATA"):
        package = Path(env["APPDATA"]) / "npm/node_modules/@openai/codex"
        arch = "aarch64" if env.get("PROCESSOR_ARCHITECTURE", "").lower() == "arm64" else "x86_64"
        platform = "arm64" if arch == "aarch64" else "x64"
        for root in (package, package / ("node_modules/@openai/codex-win32-" + platform)):
            yield root / "vendor" / (arch + "-pc-windows-msvc") / "codex/codex.exe"


def detect_codex():
    windows = os.name == "nt"
    name = "codex.exe" if windows else "codex"
    home = Path.home()
    override = os.environ.get("GAME_EDITOR_CODEX_EXECUTABLE")
    if override:
        path = Path(override)
        return str(path) if _native(path) and (not windows or path.suffix.lower() == ".exe") else None
    if windows:
        candidates = list(_windows_candidates(home, os.environ))
    else:
        candidates = [home / ".local/bin/codex"]
        for apps in (Path("/Applications"), home / "Applications"):
            for bundle in ("Codex.app", "ChatGPT.app"):
                resources = apps / bundle / "Contents/Resources"
                candidates.extend([resources / "codex-cli/bin/codex", resources / "codex"])
    for entry in os.get_exec_path():
        folder = Path(entry)
        if folder.is_absolute() and folder != Path.cwd():
            candidates.append(folder / name)
    for candidate in candidates:
        if _native(candidate):
            return str(candidate)
    if windows:
        for location in _store_locations():
            for relative in ("app/resources/codex.exe", "app/resources/codex-cli/bin/codex.exe",
                             "resources/codex.exe", "resources/codex-cli/bin/codex.exe"):
                candidate = location / relative
                if _native(candidate):
                    return str(candidate)
    return None


def _configuration(home):
    file = home / "config.toml"
    if not file.is_file():
        return {}
    try:
        try:
            import tomllib
        except ImportError:
            try:
                import tomli as tomllib
            except ImportError:
                from pip._vendor import tomli as tomllib
        return tomllib.loads(file.read_text(encoding="utf-8-sig"))
    except ImportError:
        raise CodexRunError("读取 Codex 配置需要 Python 3.11 或 tomli，请用便携版启动编辑器。") from None
    except (OSError, ValueError):
        raise CodexRunError("无法读取 Codex 的 config.toml，请检查本机 Codex 配置。") from None


def _credentials(file, allowed, env):
    # Read only the selected provider's variables. No interpolation or shell evaluation.
    if file.is_file():
        with file.open(encoding="utf-8-sig") as reader:
            for line in reader:
                key, sep, value = line.strip().removeprefix("export ").partition("=")
                key = key.strip()
                if not sep or key not in allowed or env.get(key):
                    continue
                value = value.strip()
                if value[:1] in ("'", '"') and value.endswith(value[0]):
                    value = value[1:-1]
                else:
                    value = value.split(" #", 1)[0].rstrip()
                if value and "\x00" not in value:
                    env[key] = value


def _toml(value):
    if isinstance(value, dict):
        return "{" + ", ".join(json.dumps(k) + "=" + _toml(v) for k, v in value.items()) + "}"
    return json.dumps(value, ensure_ascii=False)


def _settings(env):
    home = Path(env.get("CODEX_HOME") or Path.home() / ".codex").expanduser().resolve()
    env["CODEX_HOME"] = str(home)
    config = _configuration(home)
    model_fields = ("model", "model_provider", "model_reasoning_effort", "service_tier",
                    "cli_auth_credentials_store")
    profile = config.get("profile")
    if isinstance(profile, str) and re.fullmatch(r"[a-zA-Z0-9_-]+", profile):
        overrides = config.get("profiles", {}).get(profile, {})
        if isinstance(overrides, dict):
            config = {**config, **overrides}
    settings = {k: config[k] for k in model_fields if isinstance(config.get(k), str)}
    name = settings.get("model_provider", "openai")
    provider = config.get("model_providers", {}).get(name)
    allowed = {"OPENAI_API_KEY", "OPENAI_BASE_URL"}
    if provider:
        fields = ("name", "base_url", "wire_api", "env_key", "requires_openai_auth", "supports_websockets",
                  "env_http_headers", "request_max_retries", "stream_max_retries", "stream_idle_timeout_ms")
        selected = {key: provider[key] for key in fields if key in provider}
        if not re.fullmatch(r"[A-Za-z0-9_-]+", name):
            raise CodexRunError("Codex 的模型提供方名称无法用于当前连接。")
        if "base_url" in selected:
            url = urlsplit(selected["base_url"])
            if url.username or url.password or url.query or url.fragment:
                raise CodexRunError("请在 Codex 提供方中使用环境变量配置凭据，并填写纯服务地址。")
        # Convert inline credentials to child-only environment references, never command arguments.
        headers = dict(selected.get("env_http_headers") or {})
        allowed.update(v for v in headers.values() if isinstance(v, str) and IDENT.fullmatch(v))
        for i, (header, value) in enumerate((provider.get("http_headers") or {}).items()):
            variable = "GAME_EDITOR_CODEX_HEADER_" + str(i)
            env[variable] = value
            headers[header] = variable
        if headers:
            selected["env_http_headers"] = headers
        if selected.get("env_key"):
            allowed.add(selected["env_key"])
        elif provider.get("experimental_bearer_token"):
            selected["env_key"] = "GAME_EDITOR_CODEX_PROVIDER_TOKEN"
            env[selected["env_key"]] = provider["experimental_bearer_token"]
        elif not selected.get("requires_openai_auth"):
            # Some provider installers place their key under the standard name in
            # CODEX_HOME/.env without declaring env_key. Only use that explicit local
            # setting, not a potentially unrelated OpenAI key inherited from the shell.
            local = {}
            _credentials(home / ".env", {"OPENAI_API_KEY"}, local)
            if local.get("OPENAI_API_KEY"):
                selected["env_key"] = "GAME_EDITOR_CODEX_PROVIDER_TOKEN"
                env[selected["env_key"]] = local["OPENAI_API_KEY"]
        settings["model_providers." + name] = selected
    # A local config may use provider-specific key names, never allow .env to choose
    # child process execution, loader, home, proxy, or other runtime settings.
    denied = ("LD_", "DYLD_", "PYTHON", "NODE_", "CODEX_", "GIT_", "COMSPEC", "PATH", "HOME",
              "SYSTEMROOT", "WINDIR", "TEMP", "TMP", "HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY")
    _credentials(home / ".env", {k for k in allowed if IDENT.fullmatch(k) and not k.upper().startswith(denied)}, env)
    return settings


def _arguments(executable, env):
    settings = _settings(env)
    settings.update({"approval_policy": "never", "web_search": "disabled", "mcp_servers": {},
                     "project_doc_max_bytes": 0, "features.skip_host_skill_discovery": True,
                     "shell_environment_policy.inherit": "none", "analytics.enabled": False})
    # CLI feature keys tolerate Codex versions which predate a particular optional tool.
    for feature in ("shell_tool", "unified_exec", "code_mode", "code_mode_host", "apps", "plugins", "hooks",
                    "multi_agent", "multi_agent_v2", "computer_use", "browser_use", "browser_use_external",
                    "in_app_browser", "image_generation", "view_image", "artifact", "remote_plugin",
                    "workspace_dependencies", "memories", "goals", "skill_mcp_dependency_install"):
        settings["features." + feature] = False
    args = [str(executable), "exec", "--ignore-user-config", "--ignore-rules", "--ephemeral",
            "--json", "--sandbox", "read-only", "--skip-git-repo-check", "--color", "never"]
    for key, value in settings.items():
        args.extend(["-c", key + "=" + _toml(value)])
    return args + ["-"]


def _kill(process):
    if os.name == "nt":
        if process.poll() is None:
            taskkill = Path(os.environ.get("SystemRoot", r"C:\Windows")) / "System32/taskkill.exe"
            try:
                subprocess.run([str(taskkill), "/pid", str(process.pid), "/t", "/f"],
                               stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=4,
                               creationflags=subprocess.CREATE_NO_WINDOW)
            except (OSError, subprocess.TimeoutExpired):
                pass
    else:
        try:
            os.killpg(process.pid, signal.SIGKILL)
        except ProcessLookupError:
            pass
    if process.poll() is None:
        process.kill()
    process.wait(timeout=5)


def _failure(event):
    # Match only known categories. Provider messages can include credentials and URLs.
    detail = json.dumps(event, ensure_ascii=False).lower()
    rules = (
        (r"unsupported_country|country.{0,30}not supported", "当前网络地区不在模型提供方支持范围内，请核对提供方的可用地区。"),
        (r"model_not_found|model.{0,120}(?:not supported|not available|unavailable|not found|does not exist)|do not have access to.{0,20}model",
         "当前账号或提供方不支持所选模型，请在本机 Codex 选择可用模型后重试。"),
        (r"unsupported.{0,100}(?:reasoning|effort|service.tier)|(?:reasoning|service.tier).{0,100}(?:unsupported|not supported|invalid)",
         "所选模型不支持当前推理强度或服务等级，请在 Codex 配置里调整后重试。"),
        (r"invalid_api_key|incorrect api key|refresh.token|token.{0,15}(?:expired|invalidated)|unauthori[sz]ed|authentication|\b401\b",
         "Codex 身份验证失败，请在本机重新登录，或检查当前模型提供方的密钥。"),
        (r"insufficient_quota|quota|usage.limit|credits|billing|payment.required|\b402\b",
         "当前模型账号额度不足或已达使用上限，请检查提供方的用量与账单。"),
        (r"rate.limit|too many requests|\b429\b", "模型请求过于频繁，请稍后重试。"),
        (r"forbidden|\b403\b", "模型提供方拒绝访问，请检查账号权限和模型授权。"),
        (r"context.length|context.window|too many tokens", "内容超过模型上下文上限，请缩短简报或游戏代码。"),
        (r"server.error|overloaded|service unavailable|bad gateway|\b50[0234]\b", "模型提供方暂时不可用，请稍后重试。"),
        (r"connection|connect error|network|timed out|timeout|disconnected|dns|tls|certificate|sending request",
         "Codex 无法稳定连接模型服务，请检查本机网络、代理和提供方地址。"),
    )
    return next((message for pattern, message in rules if re.search(pattern, detail)), None)


def _events(process, progress):
    events = queue.Queue(maxsize=4)
    stopped = threading.Event()

    def put(value):
        while not stopped.is_set():
            try:
                events.put(value, timeout=0.1)
                return
            except queue.Full:
                pass

    def read():
        total = 0
        try:
            while not stopped.is_set():
                line = process.stdout.readline(MAX_HTML * 6 + 1024)
                if not line:
                    break
                total += len(line)
                if total > MAX_HTML * 16 or not line.endswith(b"\n"):
                    put(False)
                    return
                put(line)
        finally:
            put(None)

    reader = threading.Thread(target=read, daemon=True)
    reader.start()
    deadline = time.monotonic() + TIMEOUT
    answer = ""
    completed = False
    received_event = False
    failure_hint = None
    try:
        while True:
            try:
                line = events.get(timeout=max(0, deadline - time.monotonic()))
            except queue.Empty:
                raise CodexRunError("Codex 生成超时，请缩小修改范围后重试。") from None
            if line is None:
                break
            if line is False:
                raise CodexRunError("Codex 返回的内容过大或不完整，请缩小修改范围后重试。")
            event = json.loads(line)
            received_event = True
            kind = event.get("type")
            item = event.get("item") or {}
            if kind == "thread.started":
                progress("本机 Codex 已创建临时会话。")
            elif kind == "turn.started":
                progress("Codex 正在根据玩法简报生成游戏。")
            elif kind == "item.completed" and item.get("type") == "agent_message":
                answer = item.get("text", "")
            elif kind == "error":
                failure_hint = _failure(event) or failure_hint
            elif kind == "turn.failed":
                raise CodexRunError(_failure(event) or failure_hint or "Codex 调用失败，请检查本机登录、模型提供方和网络后重试。")
            elif kind == "turn.completed":
                completed = True
        process.wait(timeout=max(0, deadline - time.monotonic()))
        if process.returncode == 2 and not received_event:
            # Clap reports invalid arguments before starting the JSON event stream.
            raise CodexUsageError("本机 Codex 拒绝了启动参数，请更新 Codex 应用或 CLI，确保支持 --ignore-user-config 和 --ephemeral。")
        if process.returncode or not completed:
            raise CodexRunError(failure_hint or "Codex 未完成生成，请检查本机登录及模型配置。")
        return answer
    finally:
        stopped.set()
        if process.poll() is None or (os.name != "nt" and reader.is_alive()):
            _kill(process)
        reader.join(timeout=2)


def _capabilities(executable, args, cwd, env):
    result = subprocess.run([str(executable), *args], cwd=cwd, env=env, stdin=subprocess.DEVNULL,
                            stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=6,
                            creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0)
    return result.stdout[:256 * 1024].decode("utf-8", "replace") if result.returncode == 0 else ""


def _legacy_arguments(executable, args, env, work, clean_home):
    # A temporary home can replace newer isolation flags only for a provider
    # with its own key. Never copy or silently switch the user's ChatGPT login.
    settings = _settings(env)
    name = settings.get("model_provider")
    provider = settings.get("model_providers." + name, {}) if name else {}
    key = provider.get("env_key")
    if not key or not env.get(key) or provider.get("requires_openai_auth"):
        return None
    env["CODEX_HOME"] = clean_home
    for other in ("OPENAI_API_KEY", "CODEX_API_KEY"):
        if key != other:
            env.pop(other, None)
    # System credential managers must not be consulted in explicit key mode.
    probe = _capabilities(executable, ["exec", "--help"], work, env)
    optional = ("--ignore-user-config", "--ignore-rules", "--ephemeral")
    missing = {flag for flag in optional if flag not in probe}
    if not missing or not all(flag in probe for flag in ("--json", "--sandbox", "--skip-git-repo-check", "--color")):
        return None
    features = _capabilities(executable, ["-c", "features.shell_tool=false", "-c", "features.unified_exec=false",
                                          "features", "list"], work, env)
    # shell_tool gates all command execution tools. unified_exec selects a shell
    # backend and some builds keep that backend enabled even when no shell is exposed.
    if not re.search(r"^shell_tool\s+[^\n]*\bfalse\s*$", features, re.M):
        return None
    return [arg for arg in args[:-1] if arg not in missing] + ["-c", 'cli_auth_credentials_store="file"', "-"]


def _execute(args, work, env, source, progress):
    source.seek(0)
    with subprocess.Popen(args, cwd=work, env=env, stdin=source, stdout=subprocess.PIPE,
                          stderr=subprocess.DEVNULL, start_new_session=os.name != "nt",
                          creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0) as process:
        return _events(process, progress)


def generate_game(executable, spec, current_html, instruction, progress):
    if not executable or not _native(Path(executable)):
        raise CodexRunError("找不到本机 Codex，请安装 Codex 或 Codex CLI 后重新检测。")
    prompt = ("Only return a complete playable standalone HTML document from <!doctype html> to </html>. "
              "Use inline scripts, styling and assets for offline play. Do not use any tools or open local files. "
              "Use the supplied brief and revision request. Preserve existing gameplay unless asked to change it.\n" +
              json.dumps({"project": spec, "current_html": current_html, "request": instruction}, ensure_ascii=False))
    if len(prompt.encode()) > 2 * MAX_HTML:
        raise CodexRunError("简报和当前游戏的内容过大，请缩小修改范围。")
    env = os.environ.copy()
    try:
        args = _arguments(executable, env)
        with tempfile.TemporaryDirectory(prefix="game-editor-codex-") as work, tempfile.TemporaryFile() as source:
            source.write(prompt.encode("utf-8"))
            try:
                answer = _execute(args, work, env, source, progress)
            except CodexUsageError:
                with tempfile.TemporaryDirectory(prefix="game-editor-key-session-") as clean_home:
                    compatible = _legacy_arguments(executable, args, env, work, clean_home)
                    if compatible is None:
                        raise
                    answer = _execute(compatible, work, env, source, progress)
        if not isinstance(answer, str):
            raise ValueError()
        html = re.sub(r"^\s*`{3}(?:html)?\s*\n([\s\S]*?)\n?\s*`{3}\s*$", r"\1", answer, flags=re.I).strip()
        if len(html.encode()) > MAX_HTML or not re.fullmatch(r"(?:<!doctype\s+html\s*>\s*)?<html\b[^>]*>.*</html\s*>", html, re.I | re.S):
            raise CodexRunError("Codex 未返回完整的单文件 HTML（上限 1 MiB），请重试。")
        return html
    except subprocess.TimeoutExpired:
        raise CodexRunError("Codex 生成超时，请重试。") from None
    except (OSError, ValueError, TypeError, AttributeError, KeyError):
        raise CodexRunError("无法读取本机 Codex 配置或生成结果，请检查本机 Codex 后重试。") from None
