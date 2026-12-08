"""Versioned games for the loopback-only personal workbench and external editors."""
from contextlib import closing
import json
import os
from pathlib import Path
import re
import sqlite3

from ai_service import generate_html, generate_catch_config
from web_artifact import html_artifact

ROOT = Path(__file__).resolve().parent
DEFAULT_DB = Path.home() / ".game-sandbox" / "personal.sqlite3"
ID = r"[a-zA-Z0-9_-]{1,96}"
CATCH = {"missLimit": 3, "itemName": "苹果", "itemIcon": "🍎", "input": "both", "resultTitle": "本轮结束"}
ITEMS = {"苹果": "🍎", "星星": "⭐", "金币": "🪙", "草莓": "🍓", "橙子": "🍊"}
NUMBERS = {"一": 1, "二": 2, "两": 2, "三": 3, "四": 4, "五": 5, "六": 6, "七": 7, "八": 8, "九": 9}


class PersonalError(ValueError):
    def __init__(self, status, message):
        super().__init__(message)
        self.status = status


def checked_config(fields):
    if not isinstance(fields, dict) or fields.keys() - CATCH.keys():
        raise ValueError("接物游戏设置格式无效")
    config = {**CATCH, **fields}
    if type(config["missLimit"]) is not int or not 1 <= config["missLimit"] <= 99:
        raise ValueError("漏接上限须为 1–99 的整数")
    if config["input"] not in ("both", "keyboard", "pointer"):
        raise ValueError("请选择有效的输入方式")
    for key, limit in (("itemName", 40), ("itemIcon", 16), ("resultTitle", 80)):
        value = config[key]
        if not isinstance(value, str) or not value.strip() or len(value) > limit:
            raise ValueError(f"{key} 不能为空或超过 {limit} 字")
        config[key] = value.strip()
    return config


def catch_constraints(brief, overrides):
    if not isinstance(overrides, dict):
        raise ValueError("模板设置无效")
    idea = brief["gameplay"]
    item_words = [*ITEMS, "物品"]
    if overrides.get("itemName") and isinstance(overrides["itemName"], str):
        item_words.append(overrides["itemName"])
    items = "|".join(re.escape(word) for word in item_words)
    item = re.search(r"(?:接(?:住|取|到|下)?|收集)\s*(?:掉落的|落下的|下落的)?(" + items + ")", idea)
    if not item:
        return None
    text = " ".join(str(brief.get(k) or "") for k in ("gameplay", "start", "action", "feedback", "acceptance", "goal"))
    # Consume only known actions and rules. Hand additional requirements to the HTML workflow.
    number = r"[0-9]+|[一二两三四五六七八九十]+"
    miss_rule = rf"(?:漏接|漏掉|错过)\s*(?:累计|达到|第)?\s*({number})\s*(?:次|个)|第\s*({number})\s*次漏接"
    point_rule = rf"(?:加|得)\s*({number})\s*分"
    if any(value not in ("一", "1") for value in re.findall(point_rule, text)):
        return None
    plain = re.sub(point_rule, "", re.sub(miss_rule, "", text))
    vocabulary = (
        "玩家 左右 移动 控制 操控 拖动 用 一个 每个 篮子 小篮子 来 不断 从天而降的 掉落的 下落的 落下的 "
        "在屏幕上 横向 接住 接取 接到 接下 接 收集 每 能 会 一次 加 得 分 计分 加分 漏接 漏掉 错过 第 "
        "累计 达到 次 就 时 则 后 游戏 本轮 回合 结束 失败 结算 显示 最终得分 结算页 打开 方向键 键盘 "
        "指针 触屏 触摸 鼠标 轻点 或 使用 按 拖动 得分 仍然"
    ).split()
    words = sorted([*vocabulary, *item_words], key=len, reverse=True)
    if any(re.split(r"(?:[\s，。！？、；,.!;：:（）()]+|" + "|".join(re.escape(w) for w in words) + ")", plain)):
        return None
    config = {}
    if item[1] in ITEMS:
        config.update(itemName=item[1], itemIcon=ITEMS[item[1]])
    keyboard = re.search(r"方向键|键盘", text)
    pointer = re.search(r"拖动|指针|触屏|触摸|鼠标|轻点", text)
    if keyboard or pointer:
        config["input"] = "both" if keyboard and pointer else "keyboard" if keyboard else "pointer"
    match = re.search(miss_rule, text)
    if match:
        token = match[1] or match[2]
        if token.isascii():
            config["missLimit"] = int(token)
        elif token in NUMBERS:
            config["missLimit"] = NUMBERS[token]
        elif token.count("十") == 1:
            tens, ones = token.split("十")
            config["missLimit"] = NUMBERS.get(tens, 1) * 10 + NUMBERS.get(ones, 0)
    return {**config, **overrides}


def catch_html(name, config):
    engine = (ROOT / "catch-engine.js").read_text(encoding="utf-8").replace("export function", "function")
    embedded = json.dumps({**config, "name": name}, ensure_ascii=True).replace("<", r"\u003c")
    page = (ROOT / "adapters/catch.html").read_text(encoding="utf-8")
    return page.replace("/*__ENGINE__*/", engine).replace("/*__CONFIG__*/", embedded)


def checked_spec(payload):
    if not isinstance(payload, dict):
        raise ValueError("简报格式无效")
    name = payload.get("name")
    targets = payload.get("targets")
    brief = payload.get("brief")
    context = payload.get("context", {})
    if (not isinstance(name, str) or not 0 < len(name.strip()) <= 256 or not isinstance(brief, dict)
            or not isinstance(brief.get("gameplay"), str) or not brief["gameplay"].strip()
            or not isinstance(targets, list) or not targets or not isinstance(context, dict)
            or not all(isinstance(t, str) and re.fullmatch(r"[a-z0-9-]{1,64}", t) for t in targets)):
        raise ValueError("请提供项目名、目标平台与玩法简报")
    if not isinstance(context.get("platforms", []), list):
        raise ValueError("平台制作计划格式无效")
    spec = {"name": name.strip(), "targets": targets, "brief": brief, "context": context}
    if len(json.dumps(spec, ensure_ascii=False).encode()) > 512 * 1024:
        raise ValueError("简报和调研数据超过 512 KiB")
    return spec


def metadata(row):
    producer = row["producer"]
    if row["kind"] == "pending" and producer == "待 Codex 写入":
        producer = "等待游戏文件"
    return {"id": row["id"], "revision": row["revision"], "kind": row["kind"],
            "config": json.loads(row["config"]), "producer": producer,
            "previewUrl": f"/personal/preview/{row['id']}/{row['revision']}" if row["kind"] != "pending" else None}


class PersonalStore:
    def __init__(self, path):
        self.path = Path(path)

    def connect(self):
        self.path.parent.mkdir(exist_ok=True, parents=True, mode=0o700)
        os.close(os.open(self.path, os.O_CREAT | os.O_RDWR, 0o600))
        db = sqlite3.connect(self.path, timeout=8)
        db.row_factory = sqlite3.Row
        db.execute("""CREATE TABLE IF NOT EXISTS games (
            id TEXT NOT NULL, revision INTEGER NOT NULL, kind TEXT NOT NULL, producer TEXT NOT NULL,
            config TEXT NOT NULL, spec TEXT NOT NULL, source TEXT NOT NULL,
            PRIMARY KEY (id,revision))""")
        return db

    def record(self, identifier, revision=None):
        with closing(self.connect()) as db:
            if revision is None:
                row = db.execute("SELECT * FROM games WHERE id=? ORDER BY revision DESC LIMIT 1", (identifier,)).fetchone()
            else:
                row = db.execute("SELECT * FROM games WHERE id=? AND revision=?", (identifier, revision)).fetchone()
        if row is None:
            raise PersonalError(404, "找不到该项目或版本")
        return row

    def versions(self, identifier):
        with closing(self.connect()) as db:
            rows = db.execute("SELECT id,revision,kind,config,producer FROM games WHERE id=? ORDER BY revision", (identifier,))
            history = [metadata(row) for row in rows]
        if not history:
            raise PersonalError(404, "找不到该项目")
        return {**history[-1], "versions": history}

    def list_projects(self):
        with closing(self.connect()) as db:
            rows = db.execute("SELECT id,kind,json_extract(spec,'$.name') AS name, max(revision) AS revision FROM games GROUP BY id")
            return {"projects": [dict(row) for row in rows]}

    def save(self, identifier, expected, spec, kind, producer, config, source):
        if type(expected) is not int or expected < 0:
            raise ValueError("请提供有效的项目版本号")
        with closing(self.connect()) as db, db:
            db.execute("BEGIN IMMEDIATE")
            current = db.execute("SELECT max(revision) FROM games WHERE id=?", (identifier,)).fetchone()[0] or 0
            if expected == 0 and current:
                row = db.execute("SELECT * FROM games WHERE id=? AND revision=1", (identifier,)).fetchone()
                if json.loads(row["spec"]) == spec:
                    return metadata(row)
            if current != expected:
                raise PersonalError(409, "项目版本已更新，请刷新项目版本后再修改")
            db.execute("INSERT INTO games VALUES(?,?,?,?,?,?,?)", (identifier, current+1, kind, producer,
                       json.dumps(config), json.dumps(spec), source))
            row = db.execute("SELECT id,revision,kind,producer,config FROM games WHERE id=? AND revision=?",
                             (identifier, current+1)).fetchone()
            return metadata(row)

    def generate(self, payload, model):
        identifier = payload.get("id")
        if not isinstance(identifier, str) or not re.fullmatch(ID, identifier):
            raise ValueError("项目标识无效")
        spec = checked_spec(payload)
        name, brief = spec["name"], spec["brief"]
        revision = payload.get("revision", 0)
        if payload.get("config"):
            spec["templateConfig"] = payload["config"]
        if revision == 0:
            # A lost generation response can be retried even if the model is now offline.
            with closing(self.connect()) as db:
                row = db.execute("SELECT * FROM games WHERE id=? AND revision=1", (identifier,)).fetchone()
                if row:
                    if json.loads(row["spec"]) == spec:
                        return metadata(row)
                    raise PersonalError(409, "该项目已生成，请刷新项目版本后再修改")
        constraints = catch_constraints(brief, payload.get("config") or {})
        if constraints is not None:
            config = checked_config(constraints)
            producer = "内置接物玩法"
            if model:
                proposal = generate_catch_config(spec, config, model)
                if not isinstance(proposal, dict) or proposal.keys() != CATCH.keys():
                    raise RuntimeError("模型返回的接物设置字段不完整或不匹配，请重试")
                # The model fills the open design choices. The brief and template own explicit rules.
                config = checked_config({**proposal, **constraints})
                producer = "Ollama · " + model
            return self.save(identifier, revision, spec, "catch", producer, config, catch_html(name, config))
        if model:
            source = generate_html(spec, model)
            return self.save(identifier, revision, spec, "html", "Ollama · " + model, {}, source)
        return self.save(identifier, revision, spec, "pending", "等待游戏文件", {}, "")

    def update(self, identifier, payload, producer=None):
        current = self.record(identifier)
        revision = payload.get("revision")
        if type(revision) is not int or revision != current["revision"]:
            raise PersonalError(409, "项目版本已更新，请刷新项目版本后再修改")
        spec = json.loads(current["spec"])
        if set(payload) == {"revision", "spec"}:
            spec = checked_spec(payload["spec"])
            config = json.loads(current["config"])
            source = catch_html(spec["name"], config) if current["kind"] == "catch" else current["source"]
            return self.save(identifier, revision, spec, current["kind"], "简报更新", config, source)
        if set(payload) == {"revision", "html"}:
            source = payload["html"]
            if not isinstance(source, str) or not source.strip() or len(source.encode()) > 1024 * 1024:
                raise ValueError("游戏 HTML 不能为空或超过 1 MiB")
            return self.save(identifier, revision, spec, "html", producer or "导入的网页", {}, source)
        if set(payload) != {"revision", "config"} or current["kind"] != "catch":
            raise ValueError("当前版本不支持修改接物规则")
        if not isinstance(payload["config"], dict):
            raise ValueError("接物规则格式无效")
        config = checked_config({**json.loads(current["config"]), **payload["config"]})
        return self.save(identifier, revision, spec, "catch", producer or "工作台", config, catch_html(spec["name"], config))

    def artifact(self, identifier, revision, target, web_targets, preview=False):
        if not isinstance(identifier, str) or type(revision) is not int:
            raise ValueError("请提供项目与构建版本")
        row = self.record(identifier, revision)
        spec = json.loads(row["spec"])
        if not row["source"]:
            raise PersonalError(422, "请先生成可玩的网页版本")
        if not preview:
            if not isinstance(target, str) or target not in web_targets or target not in spec["targets"]:
                raise PersonalError(422, "请选择这个版本已启用的 HTML5 发布目标")
            platforms = spec["context"].get("platforms", [])
            if any(plan.get("id") == target and not plan.get("exporter") for plan in platforms if isinstance(plan, dict)):
                raise PersonalError(422, "这个版本将该平台保留在计划中，请先启用导出器并保存简报")
        return html_artifact(row["source"], spec["name"], revision, target, preview)
