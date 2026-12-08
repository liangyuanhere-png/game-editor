"""Exercise Codex process isolation, local credentials and playable HTML output."""
import json
import os
from pathlib import Path
import sys
import tempfile
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import codex_runner as runner

GAME = "<!doctype html><html><body><button onclick='this.textContent=2'>接苹果</button></body></html>"
SAMPLE_KEY = "synthetic-private-provider-value"


class RunnerTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.home = Path(temp.name)
        environment = patch.dict(os.environ, {"CODEX_HOME": str(self.home)})
        environment.start()
        self.addCleanup(environment.stop)
        for key in ("TOKENHUB_API_KEY", "UNRELATED_TEST_SECRET"):
            os.environ.pop(key, None)
        (self.home / ".env").write_text("TOKENHUB_API_KEY='" + SAMPLE_KEY + "'\n"
                                        "UNRELATED_TEST_SECRET=private\nPATH=invalid\n", encoding="utf-8")
        self.config("http://127.0.0.1:9/v1")

    def config(self, base_url):
        (self.home / "config.toml").write_text(
            'model="gpt-5.4"\nmodel_provider="tokenhub"\n[mcp_servers.ignored]\ncommand="unknown"\n'
            '[model_providers.tokenhub]\nname="TokenHub"\nwire_api="responses"\n'
            'env_key="TOKENHUB_API_KEY"\nbase_url=' + json.dumps(base_url) +
            '\nrequest_max_retries=0\nstream_max_retries=0\n', encoding="utf-8")

    def test_credentials_are_private_and_configuration_is_restricted(self):
        config = self.home / "config.toml"
        config.write_text(config.read_text(encoding="utf-8"), encoding="utf-8-sig")
        env = os.environ.copy()
        args = runner._arguments("/path/to/codex", env)
        self.assertEqual(env["TOKENHUB_API_KEY"], SAMPLE_KEY)
        self.assertEqual(env["PATH"], os.environ["PATH"])
        self.assertNotIn("UNRELATED_TEST_SECRET", env)
        self.assertNotIn("TOKENHUB_API_KEY", os.environ)
        self.assertNotIn(SAMPLE_KEY, repr(args))
        self.assertNotIn("ignored", repr(args))
        self.assertIn("--ignore-user-config", args)
        self.assertIn("features.shell_tool=false", args)
        self.assertIn("features.unified_exec=false", args)
        self.assertIn("read-only", args)

    def test_windows_npm_and_standalone_candidates(self):
        paths = list(runner._windows_candidates(self.home, {"APPDATA": str(self.home / "Roaming"),
                                                            "PROCESSOR_ARCHITECTURE":"ARM64"}))
        self.assertIn(self.home / ".codex/packages/standalone/current/bin/codex.exe", paths)
        self.assertTrue(any("aarch64-pc-windows-msvc" in p.parts for p in paths))

    def test_legacy_provider_key_only_falls_back_to_explicit_local_dotenv(self):
        config = self.home / "config.toml"
        config.write_text(config.read_text().replace('env_key="TOKENHUB_API_KEY"\n', ""))
        env = {**os.environ, "OPENAI_API_KEY":"unrelated-shell-key"}
        provider = runner._settings(env)["model_providers.tokenhub"]
        self.assertNotIn("env_key", provider)
        (self.home / ".env").write_text("OPENAI_API_KEY=" + SAMPLE_KEY)
        provider = runner._settings(env)["model_providers.tokenhub"]
        self.assertEqual(env[provider["env_key"]], SAMPLE_KEY)

    def run_fake(self, code, progress):
        # Use a real Python executable on every OS, including Windows where scripts cannot be exec'd.
        script = self.home / "fake_cli.py"
        script.write_text(code, encoding="utf-8")
        native_arguments = runner._arguments

        def fake_arguments(executable, env):
            args = native_arguments(executable, env)
            return [sys.executable, str(script), *args[1:]]
        with patch.object(runner, "_arguments", side_effect=fake_arguments):
            return runner.generate_game(sys.executable, {"gameplay":"接苹果"}, "<html>previous</html>", "计分", progress)

    def test_success_uses_stdin_and_ignores_untrusted_output(self):
        progress = []
        result = self.run_fake(
            "import sys,os,json\nfrom pathlib import Path\n"
            "assert Path.cwd() != Path(os.environ['CODEX_HOME'])\n"
            "assert 'previous' in sys.stdin.buffer.read().decode()\n"
            "assert os.environ['TOKENHUB_API_KEY'] not in str(sys.argv)\n"
            "print(json.dumps({'type':'turn.started'}))\n"
            "print(json.dumps({'type':'item.completed','item':{'type':'reasoning','text':os.environ['TOKENHUB_API_KEY']}}))\n"
            "print(json.dumps({'type':'item.completed','item':{'type':'agent_message','text':" + repr(GAME) + "}}))\n"
            "print(json.dumps({'type':'turn.completed'}))\n", progress.append)
        self.assertEqual(result, GAME)
        self.assertEqual(progress, ["Codex 正在根据玩法简报生成游戏。"])

    def test_failure_hides_raw_text(self):
        progress = []
        with self.assertRaises(runner.CodexRunError) as error:
            self.run_fake("import os,json,sys\nkey=os.environ['TOKENHUB_API_KEY']\n"
                          "print(key,file=sys.stderr)\nprint(json.dumps({'type':'turn.failed','error':key}))",
                          progress.append)
        self.assertNotIn(SAMPLE_KEY, str(error.exception))
        self.assertNotIn(SAMPLE_KEY, repr(progress))

    def test_model_auth_quota_and_network_events_are_translated_without_details(self):
        for detail, expected in [("401 invalid_api_key","身份验证"), ("usage_limit_reached","额度"),
                                 ("model is not supported for this account","模型"),
                                 ("stream disconnected","网络"), ("429 too many requests","频繁")]:
            with self.subTest(detail=detail), self.assertRaisesRegex(runner.CodexRunError, expected) as error:
                self.run_fake("import json\nprint(json.dumps(" + repr({"type":"error", "message":detail + SAMPLE_KEY}) +
                              "))\nprint(json.dumps({'type':'turn.failed','error':{'message':'failed'}}))", lambda _: None)
            self.assertNotIn(SAMPLE_KEY, str(error.exception))

    def test_older_cli_requires_isolated_home_confirmed_key_and_disabled_shell(self):
        env = os.environ.copy()
        args = runner._arguments(sys.executable, env)
        help_text = "--json --sandbox --skip-git-repo-check --color"
        features = "shell_tool stable false\nunified_exec stable false"
        with tempfile.TemporaryDirectory() as clean, patch.object(runner, "_capabilities", side_effect=[help_text,features]):
            legacy_env = env.copy()
            result = runner._legacy_arguments(sys.executable, args, legacy_env, clean, clean)
            self.assertNotIn("--ignore-user-config", result)
            self.assertNotIn("--ephemeral", result)
            self.assertIn("read-only", result)
            self.assertEqual(legacy_env["CODEX_HOME"], clean)
            self.assertEqual(legacy_env["TOKENHUB_API_KEY"], SAMPLE_KEY)
            self.assertFalse((Path(clean)/"auth.json").exists())
        with patch.object(runner, "_capabilities", side_effect=[help_text,"unified_exec stable false"]):
            self.assertIsNone(runner._legacy_arguments(sys.executable, args, env.copy(), ".", "."))
        (self.home / ".env").unlink()
        with patch.object(runner, "_capabilities") as probe:
            self.assertIsNone(runner._legacy_arguments(sys.executable, args, os.environ.copy(), ".", "."))
            probe.assert_not_called()

    def test_cli_rejecting_isolation_flags_has_distinct_safe_error(self):
        with self.assertRaises(runner.CodexUsageError) as error:
            self.run_fake("import os,sys\nprint(os.environ['TOKENHUB_API_KEY'],file=sys.stderr)\nsys.exit(2)",
                          lambda _: None)
        self.assertIn("--ignore-user-config", str(error.exception))
        self.assertNotIn(SAMPLE_KEY, str(error.exception))

    def test_timeout(self):
        with patch.object(runner, "TIMEOUT", 0.4), self.assertRaisesRegex(RuntimeError, "超时"):
            self.run_fake("import time\ntime.sleep(30)", lambda _: None)

    def test_missing_complete_event_or_incomplete_document(self):
        with self.assertRaisesRegex(RuntimeError, "未完成"):
            self.run_fake('print(\'{"type":"turn.started"}\')', lambda _: None)
        with self.assertRaisesRegex(RuntimeError, "完整"):
            self.run_fake('print(\'{"type":"turn.completed"}\')', lambda _: None)

    @unittest.skipUnless(os.environ.get("GAME_EDITOR_TEST_NATIVE_CODEX"), "requires local Codex CLI")
    def test_native_cli_and_tokenhub_style_mock_responses(self):
        # No real provider credentials, auth files or remote model requests participate in this test.
        cli = runner.detect_codex()
        self.assertIsNotNone(cli)
        received = []

        class Provider(BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def do_POST(self):
                body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
                received.append((self.path, self.headers.get("Authorization"), body))
                message = {"id":"msg_test", "type":"message", "role":"assistant", "status":"completed",
                           "content":[{"type":"output_text","text":GAME,"annotations":[]}]}
                response = {"id":"resp_test","object":"response","status":"completed","model":"gpt-5.4","output":[message]}
                events = [
                    {"type":"response.created", "response":{**response, "status":"in_progress","output":[]}},
                    {"type":"response.output_item.added", "output_index":0,
                     "item":{**message,"status":"in_progress","content":[]}},
                    {"type":"response.output_text.delta", "item_id":"msg_test","output_index":0,"content_index":0,"delta":GAME},
                    {"type":"response.output_item.done", "output_index":0, "item":message},
                    {"type":"response.completed", "response":response},
                ]
                data = "".join("event: " + e["type"] + "\ndata: " + json.dumps(e) + "\n\n" for e in events).encode()
                self.send_response(200)
                self.send_header("Content-Type","text/event-stream")
                self.send_header("Content-Length",str(len(data)))
                self.end_headers()
                self.wfile.write(data)

        server = ThreadingHTTPServer(("127.0.0.1", 0), Provider)
        worker = threading.Thread(target=server.serve_forever, daemon=True)
        worker.start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        self.config("http://127.0.0.1:" + str(server.server_port) + "/v1")
        # Only loopback traffic is reachable through these proxy settings.
        env = {k:v for k,v in os.environ.items() if k in ("HOME","USERPROFILE","SYSTEMROOT","PATH","TEMP","TMP")}
        env.update({"CODEX_HOME":str(self.home), "HTTP_PROXY":"http://127.0.0.1:1",
                    "HTTPS_PROXY":"http://127.0.0.1:1", "ALL_PROXY":"http://127.0.0.1:1", "NO_PROXY":"127.0.0.1"})
        progress = []
        with patch.dict(os.environ, env, clear=True), patch.object(runner, "TIMEOUT", 20):
            html = runner.generate_game(cli, {"name":"苹果"}, "", "增加计分", progress.append)
        self.assertEqual(html, GAME)
        self.assertTrue(progress)
        self.assertEqual(len(received), 1)
        path, authorization, body = received[0]
        self.assertEqual(path, "/v1/responses")
        self.assertEqual(authorization, "Bearer " + SAMPLE_KEY)
        self.assertEqual(body["model"], "gpt-5.4")
        self.assertNotIn(SAMPLE_KEY, json.dumps(body))
        tool_names = {tool.get("name", tool["type"]) for tool in body.get("tools", [])}
        self.assertLessEqual(tool_names, {"apply_patch","request_user_input","update_plan"})

    @unittest.skipUnless(os.environ.get("GAME_EDITOR_TEST_NATIVE_CODEX"), "requires local Codex CLI")
    def test_native_cli_via_legacy_key_fallback(self):
        execute, probe = runner._execute, runner._capabilities

        def older_exec(args, cwd, env, source, progress):
            if "--ignore-user-config" in args:
                raise runner.CodexUsageError("模拟旧版参数解析器")
            self.assertIn("game-editor-key-session-", env["CODEX_HOME"])
            return execute(args, cwd, env, source, progress)

        def older_help(executable, args, cwd, env):
            if args == ["exec", "--help"]:
                return "--json --sandbox --skip-git-repo-check --color"
            return probe(executable, args, cwd, env)

        with patch.object(runner, "_execute", side_effect=older_exec), patch.object(runner, "_capabilities", side_effect=older_help):
            self.test_native_cli_and_tokenhub_style_mock_responses()


if __name__ == "__main__":
    unittest.main()
