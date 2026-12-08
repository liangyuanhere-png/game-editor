"""Persistent accounts, project revisions and build artifacts for the team editor."""
from contextlib import closing, contextmanager
from datetime import datetime, timezone
import hashlib
import hmac
import json
import os
from pathlib import Path
import re
import secrets
import sqlite3
import time


class TeamError(Exception):
    def __init__(self, status, message):
        super().__init__(message)
        self.status = status
        self.message = message


_PASSWORD_ROUNDS = 600_000
_LIFETIMES = {"session": 12 * 3600, "token": 90 * 86400}
_PROJECT_FIELDS = {"name", "gameplay", "targets", "html", "editor"}
_PROJECT_DEFAULTS = {"gameplay": "", "targets": [], "html": "", "editor": {}}
_BUILD_FIELDS = "id, projectId, revision, target, filename, mime, size, createdAt, createdBy"
_SCHEMA = """
CREATE TABLE IF NOT EXISTS accounts(
    username TEXT PRIMARY KEY, salt BLOB NOT NULL, digest BLOB NOT NULL, rounds INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS credentials(
    id TEXT PRIMARY KEY, digest BLOB NOT NULL UNIQUE, username TEXT NOT NULL REFERENCES accounts,
    kind TEXT NOT NULL CHECK(kind IN ('session','token')), label TEXT NOT NULL,
    createdAt TEXT NOT NULL, expires INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS credentials_by_account ON credentials(username,kind);
CREATE INDEX IF NOT EXISTS credentials_by_expiry ON credentials(expires);
CREATE TABLE IF NOT EXISTS projects(
    id TEXT PRIMARY KEY, owner TEXT NOT NULL REFERENCES accounts, name TEXT NOT NULL,
    gameplay TEXT NOT NULL, targets TEXT NOT NULL, html TEXT NOT NULL, editor TEXT NOT NULL,
    revision INTEGER NOT NULL, updatedAt TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS projects_by_owner ON projects(owner);
CREATE TABLE IF NOT EXISTS membership(
    projectId TEXT NOT NULL REFERENCES projects, username TEXT NOT NULL REFERENCES accounts,
    role TEXT NOT NULL CHECK(role IN ('editor','viewer')), PRIMARY KEY(projectId,username)
);
CREATE INDEX IF NOT EXISTS membership_by_account ON membership(username,projectId);
CREATE TABLE IF NOT EXISTS builds(
    id TEXT PRIMARY KEY, projectId TEXT NOT NULL REFERENCES projects, revision INTEGER NOT NULL,
    target TEXT NOT NULL, filename TEXT NOT NULL, mime TEXT NOT NULL, size INTEGER NOT NULL,
    createdAt TEXT NOT NULL, createdBy TEXT NOT NULL REFERENCES accounts, content BLOB NOT NULL
);
CREATE INDEX IF NOT EXISTS builds_by_project ON builds(projectId,createdAt);
"""


def _now():
    return datetime.now(timezone.utc).isoformat(timespec="microseconds")


def _id():
    return secrets.token_urlsafe(18)


def _username(name):
    if not isinstance(name, str) or not re.fullmatch(r"[\w@.+-]{1,64}", name):
        raise TeamError(400, "用户名须为 1–64 个字母、数字或 @ . _ + -。")
    return name


def _password(password):
    if not isinstance(password, str) or not 8 <= len(password) <= 1024:
        raise TeamError(400, "密码长度须为 8–1024 个字符。")
    try:
        return password.encode("utf-8")
    except UnicodeEncodeError:
        raise TeamError(400, "密码含无效字符。") from None


def _password_hash(password, salt, rounds):
    return hashlib.pbkdf2_hmac("sha256", password, salt, rounds)


def _text(value, limit, label):
    if isinstance(value, str) and "\x00" not in value:
        try:
            if len(value.encode("utf-8")) <= limit:
                return value
        except UnicodeEncodeError:
            pass
    raise TeamError(400, f"{label}格式无效或超出大小限制。")


def _target(value):
    if not isinstance(value, str) or not re.fullmatch(r"[a-z0-9][a-z0-9-]{0,63}", value):
        raise TeamError(400, "发布目标标识无效。")
    return value


def _fields(data):
    if not isinstance(data, dict) or not data or set(data) - _PROJECT_FIELDS:
        raise TeamError(400, "请提交有效的项目字段。")
    result = {}
    for key, value in data.items():
        if key == "name":
            name = _text(value, 512, "项目名").strip()
            if not name:
                raise TeamError(400, "请填写项目名。")
            result[key] = name
        elif key == "targets":
            if not isinstance(value, list) or len(value) > 128:
                raise TeamError(400, "目标平台列表无效。")
            result[key] = json.dumps(list(dict.fromkeys(_target(t) for t in value)))
        elif key == "editor":
            if not isinstance(value, dict):
                raise TeamError(400, "编辑器状态必须为对象。")
            try:
                encoded = json.dumps(value, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
            except (TypeError, ValueError, RecursionError):
                raise TeamError(400, "编辑器状态格式无效。") from None
            result[key] = _text(encoded, 2 * 1024 * 1024, "编辑器状态")
        else:
            result[key] = _text(value, 1024 * 1024 if key == "html" else 64 * 1024, key)
    return result


def _revision(current, supplied):
    if type(supplied) is not int or supplied < 1:
        raise TeamError(400, "请求需要有效的项目修订号。")
    if current != supplied:
        raise TeamError(409, "项目版本已更新，请重新读取后再操作。")


def _decode_project(row):
    project = dict(row)
    project["targets"] = json.loads(project["targets"])
    if "editor" in project:
        project["editor"] = json.loads(project["editor"])
    return project


# All ACL queries bind the caller to the project within the same transaction.
_ACCESS = """
    FROM projects AS p
    LEFT JOIN membership AS m ON m.projectId=p.id AND m.username=:user
    WHERE (p.owner=:user OR m.username IS NOT NULL)
"""
_ROLE = "CASE WHEN p.owner=:user THEN 'owner' ELSE m.role END AS role"


class Store:
    def __init__(self, path):
        self.path = Path(path)
        self.path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        try:
            os.close(os.open(self.path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600))
        except FileExistsError:
            pass
        with closing(self._connect()) as db:
            db.execute("PRAGMA journal_mode=WAL")
            db.executescript("BEGIN IMMEDIATE;\n" + _SCHEMA + "\nCOMMIT;")

    def _connect(self):
        db = sqlite3.connect(self.path, timeout=8, isolation_level=None)
        db.row_factory = sqlite3.Row
        db.execute("PRAGMA foreign_keys=ON")
        return db

    @contextmanager
    def _db(self, write=False):
        with closing(self._connect()) as db:
            try:
                db.execute("BEGIN IMMEDIATE" if write else "BEGIN")
                yield db
                db.commit()
            except sqlite3.OperationalError as exc:
                if "locked" in str(exc).lower() or "busy" in str(exc).lower():
                    raise TeamError(503, "项目数据库繁忙，请稍后重试。") from exc
                raise
            # Closing an uncommitted connection rolls back the transaction.

    def has_users(self):
        with self._db() as db:
            return db.execute("SELECT 1 FROM accounts LIMIT 1").fetchone() is not None

    def bootstrap_user(self, username, password):
        # Reject calls to the closed setup endpoint before hashing another password.
        # _add_user repeats this check under the writer lock for simultaneous first calls.
        if self.has_users():
            raise TeamError(409, "首个账号已创建，请登录。")
        self._add_user(username, password, first_only=True)

    def add_user(self, username, password):
        self._add_user(username, password, first_only=False)

    def _add_user(self, username, password, first_only):
        username = _username(username)
        salt = secrets.token_bytes(16)
        digest = _password_hash(_password(password), salt, _PASSWORD_ROUNDS)
        with self._db(write=True) as db:
            if first_only and db.execute("SELECT 1 FROM accounts LIMIT 1").fetchone():
                raise TeamError(409, "首个账号已创建，请登录。")
            try:
                db.execute("INSERT INTO accounts VALUES(?,?,?,?)", (username, salt, digest, _PASSWORD_ROUNDS))
            except sqlite3.IntegrityError:
                raise TeamError(409, "用户名已存在。") from None

    def set_password(self, username, password):
        username = _username(username)
        salt = secrets.token_bytes(16)
        digest = _password_hash(_password(password), salt, _PASSWORD_ROUNDS)
        with self._db(write=True) as db:
            changed = db.execute("UPDATE accounts SET salt=?, digest=?, rounds=? WHERE username=?",
                                 (salt, digest, _PASSWORD_ROUNDS, username))
            if not changed.rowcount:
                raise TeamError(404, "找不到用户。")
            db.execute("DELETE FROM credentials WHERE username=?", (username,))

    @staticmethod
    def _issue(db, username, kind, label):
        now = int(time.time())
        db.execute("DELETE FROM credentials WHERE expires<=?", (now,))
        secret = secrets.token_urlsafe(32)
        identifier = _id()
        db.execute("INSERT INTO credentials VALUES(?,?,?,?,?,?,?)",
                   (identifier, hashlib.sha256(secret.encode()).digest(), username, kind, label, _now(),
                    now + _LIFETIMES[kind]))
        return identifier, secret

    def login(self, username, password):
        _username(username)
        raw = _password(password)
        with self._db() as db:
            row = db.execute("SELECT * FROM accounts WHERE username=?", (username,)).fetchone()
        salt, rounds = (row["salt"], row["rounds"]) if row else (bytes(16), _PASSWORD_ROUNDS)
        encoded = _password_hash(raw, salt, rounds)
        if not row or not hmac.compare_digest(row["digest"], encoded):
            raise TeamError(401, "用户名或密码错误。")
        with self._db(write=True) as db:
            # A password change may have happened while the expensive hash ran.
            if not db.execute("SELECT 1 FROM accounts WHERE username=? AND digest=?",
                              (username, encoded)).fetchone():
                raise TeamError(401, "用户名或密码错误。")
            return self._issue(db, username, "session", "")[1]

    def authenticate(self, secret, kind):
        if kind not in _LIFETIMES or not isinstance(secret, str) or not re.fullmatch(r"[A-Za-z0-9_-]{43}", secret):
            return None
        digest = hashlib.sha256(secret.encode()).digest()
        with self._db() as db:
            row = db.execute("SELECT username FROM credentials WHERE digest=? AND kind=? AND expires>?",
                             (digest, kind, int(time.time()))).fetchone()
            return row["username"] if row else None

    def logout(self, secret):
        if isinstance(secret, str) and re.fullmatch(r"[A-Za-z0-9_-]{43}", secret):
            with self._db(write=True) as db:
                db.execute("DELETE FROM credentials WHERE digest=? AND kind='session'",
                           (hashlib.sha256(secret.encode()).digest(),))

    def new_token(self, username, label):
        label = _text(label, 256, "令牌名称").strip()
        if not label:
            raise TeamError(400, "请填写令牌名称。")
        with self._db(write=True) as db:
            self._check_user(db, username)
            identifier, secret = self._issue(db, username, "token", label)
            return {"id": identifier, "label": label, "token": secret}

    def list_tokens(self, username):
        with self._db() as db:
            rows = db.execute("SELECT id,label,createdAt,expires FROM credentials WHERE username=? "
                              "AND kind='token' AND expires>? ORDER BY createdAt DESC",
                              (username, int(time.time())))
            return [dict(r) for r in rows]

    def revoke_token(self, username, id):
        with self._db(write=True) as db:
            changed = db.execute("DELETE FROM credentials WHERE id=? AND username=? AND kind='token'", (id, username))
            if not changed.rowcount:
                raise TeamError(404, "找不到令牌。")

    @staticmethod
    def _check_user(db, username):
        if not db.execute("SELECT 1 FROM accounts WHERE username=?", (_username(username),)).fetchone():
            raise TeamError(404, "找不到用户。")

    @staticmethod
    def _access(db, username, id, permission="viewer", full=False):
        fields = "p.*" if full else "p.id,p.owner,p.revision,p.targets"
        row = db.execute(f"SELECT {fields},{_ROLE} {_ACCESS} AND p.id=:id",
                         {"user": username, "id": id}).fetchone()
        if row is None:
            raise TeamError(404, "找不到项目。")
        if (permission == "editor" and row["role"] == "viewer") or (permission == "owner" and row["role"] != "owner"):
            raise TeamError(403, "当前项目角色没有这项权限。")
        return row

    def list_projects(self, username):
        fields = "p.id,p.owner,p.name,p.gameplay,p.targets,p.revision,p.updatedAt"
        with self._db() as db:
            rows = db.execute(f"SELECT {fields},{_ROLE} {_ACCESS} ORDER BY p.updatedAt DESC,p.id", {"user": username})
            return [_decode_project(row) for row in rows]

    def create_project(self, username, data):
        fields = _fields(data)
        if "name" not in fields:
            raise TeamError(400, "请填写项目名。")
        fields = {**_fields(_PROJECT_DEFAULTS), **fields}
        identifier = _id()
        with self._db(write=True) as db:
            self._check_user(db, username)
            db.execute("INSERT INTO projects(id,owner,name,gameplay,targets,html,editor,revision,updatedAt) "
                       "VALUES(:id,:owner,:name,:gameplay,:targets,:html,:editor,1,:updatedAt)",
                       {**fields, "id": identifier, "owner": username, "updatedAt": _now()})
            return _decode_project(self._access(db, username, identifier, full=True))

    def get_project(self, username, id):
        with self._db() as db:
            return _decode_project(self._access(db, username, id, full=True))

    def update_project(self, username, id, revision, changes):
        fields = _fields(changes)
        with self._db(write=True) as db:
            current = self._access(db, username, id, "editor")
            _revision(current["revision"], revision)
            assignments = ", ".join(f"{key}=:{key}" for key in fields)
            db.execute(f"UPDATE projects SET {assignments}, revision=revision+1, updatedAt=:updatedAt WHERE id=:id",
                       {**fields, "updatedAt": _now(), "id": id})
            return _decode_project(self._access(db, username, id, full=True))

    def members(self, username, id):
        with self._db() as db:
            project = self._access(db, username, id)
            roles = db.execute("SELECT username,role FROM membership WHERE projectId=? ORDER BY username", (id,))
            return [{"username": project["owner"], "role": "owner"}] + [dict(r) for r in roles]

    def set_member(self, username, id, member, role):
        with self._db(write=True) as db:
            project = self._access(db, username, id, "owner")
            if member == project["owner"]:
                raise TeamError(400, "项目所有者角色不可变更。")
            if role not in (None, "viewer", "editor"):
                raise TeamError(400, "成员角色无效。")
            self._check_user(db, member)
            if role is None:
                db.execute("DELETE FROM membership WHERE projectId=? AND username=?", (id, member))
            else:
                db.execute("INSERT INTO membership(projectId,username,role) VALUES(?,?,?) "
                           "ON CONFLICT(projectId,username) DO UPDATE SET role=excluded.role", (id, member, role))

    def add_build(self, username, id, revision, target, filename, mime, content):
        _target(target)
        filename = _text(filename, 255, "文件名")
        if not filename or filename in (".", "..") or re.search(r'[/\\:"\x00-\x1f\x7f]', filename):
            raise TeamError(400, "构建文件名无效。")
        if not isinstance(mime, str) or not re.fullmatch(r"[a-zA-Z0-9.+-]+/[a-zA-Z0-9.+-]+(?:; charset=utf-8)?", mime) or len(mime) > 128:
            raise TeamError(400, "构建格式无效。")
        if not isinstance(content, bytes) or not 0 < len(content) <= 16 * 1024 * 1024:
            raise TeamError(400, "构建文件为空或超过 16 MB。")
        with self._db(write=True) as db:
            current = self._access(db, username, id, "editor")
            _revision(current["revision"], revision)
            if target not in json.loads(current["targets"]):
                raise TeamError(400, "该构建目标未在项目中启用。")
            meta = {"id": _id(), "projectId": id, "revision": revision, "target": target, "filename": filename,
                    "mime": mime, "size": len(content), "createdAt": _now(), "createdBy": username}
            db.execute(f"INSERT INTO builds({_BUILD_FIELDS},content) "
                       "VALUES(:id,:projectId,:revision,:target,:filename,:mime,:size,:createdAt,:createdBy,:content)",
                       {**meta, "content": content})
            return meta

    def list_builds(self, username, id):
        with self._db() as db:
            self._access(db, username, id)
            rows = db.execute(f"SELECT {_BUILD_FIELDS} FROM builds WHERE projectId=? ORDER BY createdAt DESC,id", (id,))
            return [dict(r) for r in rows]

    def get_build(self, username, id, build_id):
        with self._db() as db:
            self._access(db, username, id)
            row = db.execute(f"SELECT {_BUILD_FIELDS},content FROM builds WHERE projectId=? AND id=?",
                             (id, build_id)).fetchone()
            if not row:
                raise TeamError(404, "找不到该项目的构建记录。")
            meta = dict(row)
            content = meta.pop("content")
            return meta, content
