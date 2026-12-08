"""Coordinate background Codex requests for a versioned personal project."""
from contextlib import closing
import hashlib
import json
import sqlite3
from threading import Thread
from uuid import uuid4

from codex_runner import CodexRunError, detect_codex, generate_game
from personal import PersonalError


WORKER_LIMIT = 2
PRODUCER = "本机 Codex"
STOPPED = "上次制作已中断，请重新提交。"
FAILED = "Codex 未能完成制作，请检查本机登录、模型设置和网络后重试。"


class CodexTasks:
    def __init__(self, store):
        self.store = store
        with closing(store.connect()) as db, db:
            db.execute("""CREATE TABLE IF NOT EXISTS codex_tasks (
                project TEXT PRIMARY KEY, id TEXT UNIQUE NOT NULL, revision INTEGER NOT NULL,
                request_hash TEXT NOT NULL, slot INTEGER NOT NULL, state TEXT NOT NULL,
                message TEXT NOT NULL, result_revision INTEGER)""")
            # Record success in the same transaction as PersonalStore.update's version insert.
            db.execute("""CREATE TRIGGER IF NOT EXISTS codex_task_saved AFTER INSERT ON games
                WHEN NEW.producer = '本机 Codex' BEGIN
                  UPDATE codex_tasks SET state='succeeded', message='已保存可试玩的新版本。',
                      result_revision=NEW.revision
                  WHERE project=NEW.id AND revision=NEW.revision-1 AND state='running';
                END""")

    def _slot(self, number):
        # SQLite's OS-backed locks work across Windows and Unix and release on process exit.
        # Keep this lock separate from the games DB so editing stays available during a run.
        lease = sqlite3.connect(str(self.store.path) + ".codex-" + str(number), timeout=0,
                                check_same_thread=False)
        try:
            lease.execute("BEGIN IMMEDIATE")
        except sqlite3.OperationalError as error:
            lease.close()
            if "locked" not in str(error):
                raise
            return None
        return lease

    def _current(self, db, project):
        row = db.execute("SELECT * FROM codex_tasks WHERE project=?", (project,)).fetchone()
        if row and row["state"] in ("queued", "running"):
            lease = self._slot(row["slot"])
            if lease:
                # The owning process ended between admission and saving its result.
                lease.close()
                db.execute("UPDATE codex_tasks SET state='failed',message=? WHERE id=?", (STOPPED, row["id"]))
                row = db.execute("SELECT * FROM codex_tasks WHERE project=?", (project,)).fetchone()
        return row

    @staticmethod
    def _snapshot(available, row):
        task = None
        if row:
            task = {key: row[key] for key in ("id", "revision", "state", "message")}
            if row["result_revision"] is not None:
                task["resultRevision"] = row["result_revision"]
        return {"available": available, "task": task}

    def status(self, project):
        available = bool(detect_codex())
        with closing(self.store.connect()) as db, db:
            db.execute("BEGIN IMMEDIATE")
            if not db.execute("SELECT 1 FROM games WHERE id=? LIMIT 1", (project,)).fetchone():
                raise PersonalError(404, "找不到该项目")
            return self._snapshot(available, self._current(db, project))

    def start(self, project, payload):
        if not isinstance(payload, dict) or set(payload) != {"revision", "instruction"}:
            raise PersonalError(400, "请提供版本号与制作要求")
        revision, instruction = payload["revision"], payload["instruction"]
        if type(revision) is not int or not 0 < revision <= 2**63-1:
            raise PersonalError(400, "请提供有效的版本号")
        if not isinstance(instruction, str) or len(instruction) > 16000:
            raise PersonalError(400, "制作要求不能超过 16000 字")
        instruction = instruction.strip()
        request_hash = hashlib.sha256(instruction.encode()).hexdigest()
        executable = detect_codex()
        lease = None
        try:
            with closing(self.store.connect()) as db, db:
                db.execute("BEGIN IMMEDIATE")
                current = db.execute("SELECT max(revision) FROM games WHERE id=?", (project,)).fetchone()[0]
                if current is None:
                    raise PersonalError(404, "找不到该项目")
                row = self._current(db, project)
                if row and row["state"] != "failed" and row["revision"] == revision and row["request_hash"] == request_hash:
                    return self._snapshot(bool(executable), row)
                if revision != current:
                    raise PersonalError(409, "项目版本已更新，请刷新项目后再制作")
                if row and row["state"] in ("queued", "running"):
                    raise PersonalError(409, "该项目正在制作，请等待任务结束")
                if not executable:
                    raise PersonalError(503, "找不到本机 Codex，请安装 Codex 或 Codex CLI 后重新检测")
                for slot in range(WORKER_LIMIT):
                    lease = self._slot(slot)
                    if lease:
                        break
                if not lease:
                    raise PersonalError(429, "本机正在制作其他项目，请稍后重试")
                # Resolve any interrupted task for this slot before transferring ownership.
                db.execute("UPDATE codex_tasks SET state='failed',message=? WHERE slot=? AND state IN ('queued','running')",
                           (STOPPED, slot))
                task_id = uuid4().hex
                db.execute("""INSERT OR REPLACE INTO codex_tasks
                    (project,id,revision,request_hash,slot,state,message)
                    VALUES (?,?,?,?,?,'queued','正在启动本机 Codex。')""",
                           (project, task_id, revision, request_hash, slot))
                queued = db.execute("SELECT * FROM codex_tasks WHERE id=?", (task_id,)).fetchone()
            try:
                Thread(target=self._run, args=(lease, executable, project, task_id, revision, instruction),
                       name="codex-game-" + task_id[:8], daemon=False).start()
            except RuntimeError:
                self._set_state(task_id, "failed", FAILED)
                raise PersonalError(503, FAILED) from None
            lease = None  # Worker owns the lock until it has persisted the outcome.
            return self._snapshot(True, queued)
        finally:
            if lease:
                lease.close()

    def _set_state(self, task_id, state, message):
        with closing(self.store.connect()) as db, db:
            db.execute("UPDATE codex_tasks SET state=?,message=? WHERE id=? AND state IN ('queued','running')",
                       (state, message, task_id))

    def _run(self, lease, executable, project, task_id, revision, instruction):
        with closing(lease):
            try:
                def progress(message):
                    # The runner reports editor-owned event labels only, never raw CLI output.
                    self._set_state(task_id, "running", message)

                progress("正在读取当前游戏和玩法简报。")
                version = self.store.record(project, revision)
                html = generate_game(executable, json.loads(version["spec"]), version["source"], instruction, progress)
                self.store.update(project, {"revision": revision, "html": html}, producer=PRODUCER)
            except CodexRunError as error:
                self._set_state(task_id, "failed", str(error))
            except PersonalError as error:
                message = "制作期间项目已更新，请基于最新版本重新提交。" if error.status == 409 else FAILED
                self._set_state(task_id, "failed", message)
            except Exception:
                self._set_state(task_id, "failed", FAILED)
