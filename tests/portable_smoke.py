"""Check the actual extracted GitHub Release assets on a fresh hosted runner."""
import io
import json
import os
from pathlib import Path
import shlex
import signal
import socket
import subprocess
import sys
import tempfile
import time
from urllib.error import URLError
from urllib.request import Request, urlopen
from uuid import uuid4
from zipfile import ZipFile

ORIGIN = "http://127.0.0.1:8776"


def request(path, payload=None):
    data = json.dumps(payload).encode() if payload is not None else None
    req = Request(ORIGIN + path, data=data, headers={"Content-Type": "application/json"})
    with urlopen(req, timeout=5) as response:
        return response.read()


def check(package):
    # Fail before launch if an existing service could answer in its place.
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 8776))
    with tempfile.TemporaryDirectory() as cwd:
        database = Path(cwd) / "test games.sqlite3"
        if os.name == "nt":
            cmd = f'cmd.exe /d /s /c ""{package / "Start.cmd"}" --db "{database}""'
            executable = package / "runtime" / "python.exe"
        else:
            launcher = package / ("Start.command" if sys.platform == "darwin" else "Start.sh")
            cmd = [launcher, "--db", database]
            executable = package / "runtime" / "bin" / "python3"
        proc = subprocess.Popen(cmd, cwd=cwd, start_new_session=os.name != "nt")
        try:
            deadline = time.monotonic() + 60
            while True:
                if proc.poll() is not None:
                    raise RuntimeError(f"Launcher exited with status {proc.returncode}")
                try:
                    page = request("/")
                    break
                except URLError:
                    if time.monotonic() >= deadline:
                        raise
                    time.sleep(0.25)

            app = package / "app"
            assert page == (app / "index.html").read_bytes()
            for name in ("app.js", "app.css", "creator-guide.js", "creator-guide.css"):
                assert request("/" + name) == (app / name).read_bytes()
            command = json.loads(request("/api/ai/connection"))["codexCommand"]
            python, bridge = map(Path, shlex.split(command)[-2:])
            assert python.samefile(executable) and bridge.samefile(app / "team_mcp.py"), command

            project = {"id": "portable-" + uuid4().hex, "name": "接苹果", "targets": ["itch"],
                       "brief": {"gameplay": "用篮子接苹果，漏接三次结束。"}}
            version = json.loads(request("/api/personal/generate", project))
            assert version["kind"] == "catch" and version["config"]["missLimit"] == 3
            if (app / "codex_tasks.py").is_file():
                status = json.loads(request("/api/personal/projects/" + project["id"] + "/codex-task"))
                assert type(status["available"]) is bool and status["task"] is None
                assert request("/codex-workshop.js") == (app / "codex-workshop.js").read_bytes()
            assert database.is_file(), "Launcher did not pass the database option to the editor"
            preview = request(version["previewUrl"])
            assert b"<iframe" in preview
            archive = request("/api/build", {"personalId": project["id"], "revision": version["revision"], "target": "itch"})
            with ZipFile(io.BytesIO(archive)) as result:
                assert b"<iframe" in result.read("index.html")
        finally:
            if proc.poll() is None:
                if os.name == "nt":
                    subprocess.run(["taskkill", "/pid", str(proc.pid), "/t", "/f"], check=True)
                else:
                    os.killpg(proc.pid, signal.SIGTERM)
                proc.wait(timeout=15)


if __name__ == "__main__":
    check(Path(os.environ["RUNNER_TEMP"]) / "Editor download" / "Game-Editor")
    print("Portable launcher, bundled runtime, preview, and game ZIP passed.")
