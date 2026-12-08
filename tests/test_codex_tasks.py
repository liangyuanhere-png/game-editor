from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from pathlib import Path
import tempfile
from threading import Barrier, Event
from time import monotonic, sleep
import unittest
from unittest.mock import patch

from codex_runner import CodexRunError
from codex_tasks import CodexTasks
from personal import PersonalError, PersonalStore


class CodexTaskTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.store = PersonalStore(Path(folder.name, "games.db"))
        self.store.generate({"id":"demo", "name":"灯塔", "targets":["itch"], "brief":{"gameplay":"点亮灯塔"}}, "")
        self.tasks = CodexTasks(self.store)
        self.detect = patch("codex_tasks.detect_codex", return_value="codex").start()
        self.generate = patch("codex_tasks.generate_game", return_value="<html>game</html>").start()
        self.addCleanup(patch.stopall)
        self.payload = {"revision":1, "instruction":"加入计分"}

    def finished(self, project="demo", tasks=None):
        deadline = monotonic() + 5
        while monotonic() < deadline:
            task = (tasks or self.tasks).status(project)["task"]
            if task["state"] in ("succeeded", "failed"):
                return task
            sleep(0.01)
        self.fail("task did not finish")

    def block_generation(self):
        entered, release = Event(), Event()

        def generate(exe, spec, source, instruction, progress):
            progress("正在生成游戏。")
            entered.set()
            if not release.wait(5):
                raise RuntimeError("test timed out")
            return "<html>generated</html>"

        self.generate.side_effect = generate
        self.addCleanup(release.set)
        return entered, release

    def test_simultaneous_tabs_share_one_worker_and_one_revision(self):
        other = CodexTasks(self.store)
        entered, release = self.block_generation()
        barrier = Barrier(2)

        def submit(tasks):
            barrier.wait(3)
            return tasks.start("demo", self.payload)["task"]["id"]

        with ThreadPoolExecutor(2) as executor:
            first, second = list(executor.map(submit, [self.tasks, other]))
        self.assertEqual(first, second)
        self.assertTrue(entered.wait(3))
        self.assertEqual(other.status("demo")["task"]["message"], "正在生成游戏。")
        with self.assertRaises(PersonalError) as refused:
            other.start("demo", {**self.payload, "instruction":"更换角色"})
        self.assertEqual(refused.exception.status, 409)
        release.set()
        done = self.finished(tasks=other)
        self.assertEqual((done["state"], done["resultRevision"]), ("succeeded", 2))
        self.assertEqual(other.start("demo", self.payload)["task"], done)
        self.assertEqual(other.status("demo")["task"], done)
        self.assertEqual(self.store.record("demo")["source"], "<html>generated</html>")
        self.generate.assert_called_once()

    def test_new_edit_during_generation_is_kept(self):
        entered, release = self.block_generation()
        self.tasks.start("demo", self.payload)
        self.assertTrue(entered.wait(3))
        self.store.update("demo", {"revision":1, "html":"<html>new edit</html>"})
        release.set()
        result = self.finished()
        self.assertEqual(result["state"], "failed")
        self.assertIn("项目已更新", result["message"])
        self.assertEqual(self.store.record("demo")["source"], "<html>new edit</html>")
        with self.assertRaises(PersonalError) as refused:
            self.tasks.start("demo", self.payload)
        self.assertEqual(refused.exception.status, 409)

    def test_failure_hides_raw_output_and_allows_retry(self):
        self.generate.side_effect = RuntimeError("raw output: PRIVATE-TOKEN")
        self.tasks.start("demo", self.payload)
        result = self.finished()
        self.assertEqual(result["state"], "failed")
        self.assertNotIn("PRIVATE", str(result))
        self.assertEqual(self.store.record("demo")["revision"], 1)
        self.generate.side_effect = None
        self.tasks.start("demo", self.payload)
        self.assertEqual(self.finished()["resultRevision"], 2)

    def test_runner_diagnostic_is_preserved(self):
        reason = "Codex 生成超时，请缩小修改范围后重试。"
        self.generate.side_effect = CodexRunError(reason)
        self.tasks.start("demo", self.payload)
        result = self.finished()
        self.assertEqual(result["state"], "failed")
        self.assertEqual(result["message"], reason)
        self.assertEqual(self.store.record("demo")["revision"], 1)

    def test_recover_interrupted_job_without_replay(self):
        with closing(self.store.connect()) as db, db:
            db.execute("""INSERT INTO codex_tasks (project,id,revision,request_hash,slot,state,message)
                       VALUES ('demo','old',1,'hash',0,'running','...')""")
        restarted = CodexTasks(self.store)
        self.assertEqual(restarted.status("demo")["task"]["state"], "failed")
        self.generate.assert_not_called()
        restarted.start("demo", self.payload)
        self.assertEqual(self.finished(tasks=restarted)["state"], "succeeded")

    def test_missing_executable_or_invalid_inputs_do_not_start_work(self):
        self.detect.return_value = None
        self.assertEqual(self.tasks.status("demo"), {"available":False, "task":None})
        for project, payload, code in [
            ("demo", self.payload, 503), ("none", self.payload, 404),
            ("demo", {"revision":True, "instruction":""}, 400), ("demo", {"revision":1}, 400),
            ("demo", {**self.payload, "instruction": "a" * 16001}, 400),
        ]:
            with self.subTest(code=code), self.assertRaises(PersonalError) as error:
                self.tasks.start(project, payload)
            self.assertEqual(error.exception.status, code)
        self.generate.assert_not_called()

    def test_concurrency_bound_across_projects(self):
        for name in ("second","third"):
            self.store.generate({"id":name, "name":name, "targets":["itch"], "brief":{"gameplay":"点灯"}}, "")
        entered, release = self.block_generation()
        self.tasks.start("demo", self.payload)
        self.assertTrue(entered.wait(3))
        self.tasks.start("second", self.payload)
        with self.assertRaises(PersonalError) as error:
            self.tasks.start("third", self.payload)
        self.assertEqual(error.exception.status, 429)
        release.set()
        for name in ("demo", "second"):
            self.assertEqual(self.finished(name)["state"], "succeeded")
