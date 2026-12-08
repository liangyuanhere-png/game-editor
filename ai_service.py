"""Local Ollama discovery, goal-card suggestions and game generation."""
import http.client
import json

FIELDS = ("start", "action", "feedback", "acceptance")


def installed_models():
    """Read the local model inventory on demand; None means the inventory is unavailable."""
    client = http.client.HTTPConnection("127.0.0.1", 11434, timeout=1.5)
    try:
        client.request("GET", "/api/tags")
        reply = client.getresponse()
        if reply.status != 200:
            return None
        limit = 1024 * 1024
        raw = reply.read(limit + 1)
        if len(raw) > limit:
            return None
        rows = json.loads(raw)["models"]
        if not isinstance(rows, list):
            return None
        names = set()
        for row in rows:
            if not isinstance(row, dict) or not isinstance(row.get("name"), str):
                return None
            name = row["name"]
            if not name or not name.isprintable() or len(name) > 512:
                return None
            names.add(name)
        return sorted(names)
    except (OSError, http.client.HTTPException, ValueError, TypeError, KeyError, RecursionError):
        return None
    finally:
        client.close()


def suggest(payload, model):
    if not model:
        raise RuntimeError("尚未配置本地模型。可以直接填写玩法，或在 AI 设置里选择 Ollama 模型后再试。")
    if not isinstance(payload, dict) or not isinstance(payload.get("brief"), dict):
        raise ValueError("缺少创作简报")
    brief = payload["brief"]
    # Keep reference images local. This text-only prompt transmits the creator's annotation.
    context = {key: brief[key][:3000] for key in
               ("original", "goal", "gameplay", "theme", "style", "reference", "imageNote", *FIELDS)
               if isinstance(brief.get(key), str) and brief[key].strip()}
    if not context:
        raise ValueError("请先填写项目目标或核心玩法")
    plan = payload.get("context")
    if isinstance(plan, dict):
        context["production"] = {k: plan[k] for k in ("language", "platforms", "research") if k in plan}
    instruction = ("为游戏设计者整理可测试的项目目标卡。根据用户资料用简体中文填写四个短字符串。"
                   "start 是起始状态，action 是玩家动作，feedback 是系统反馈，acceptance 是可检查的完成条件。"
                   "这是一份可由用户修改的建议。保留用户明确写下的数值与约束，只返回 JSON 对象。")
    body = json.dumps({"model": model, "stream": False, "format": "json", "messages": [
        {"role": "system", "content": instruction},
        {"role": "user", "content": json.dumps(context, ensure_ascii=False)}
    ]}).encode()
    client = http.client.HTTPConnection("127.0.0.1", 11434, timeout=60)
    try:
        client.request("POST", "/api/chat", body, {"Content-Type": "application/json"})
        response = client.getresponse()
        raw = response.read(128 * 1024 + 1)
        if response.status != 200:
            raise RuntimeError("本地模型调用失败，请检查 Ollama 是否运行，以及模型是否已安装。")
        if len(raw) > 128 * 1024:
            raise RuntimeError("本地模型回答过长，请重试。")
        card = json.loads(json.loads(raw)["message"]["content"])
        if not isinstance(card, dict) or not all(isinstance(card.get(k), str) and
                                                0 < len(card[k].strip()) <= 1500 for k in FIELDS):
            raise ValueError("fields")
        return {k: card[k].strip() for k in FIELDS}
    except (KeyError, TypeError, ValueError) as exc:
        raise RuntimeError("模型返回的目标卡格式无效，请重试或手动填写。") from exc
    except (OSError, http.client.HTTPException) as exc:
        raise RuntimeError("无法连接本机 Ollama，请检查服务或手动填写目标卡。") from exc
    finally:
        client.close()


def _generate_game(spec, model, instruction):
    body = json.dumps({"model": model, "stream": False, "format": "json", "messages": [
        {"role": "system", "content": instruction},
        {"role": "user", "content": json.dumps(spec, ensure_ascii=False)}
    ]}).encode()
    client = http.client.HTTPConnection("127.0.0.1", 11434, timeout=180)
    try:
        client.request("POST", "/api/chat", body, {"Content-Type": "application/json"})
        response = client.getresponse()
        raw = response.read(2 * 1024 * 1024 + 1)
        if response.status != 200 or len(raw) > 2 * 1024 * 1024:
            raise RuntimeError("本机模型生成失败，请检查模型和服务后重试")
        result = json.loads(json.loads(raw)["message"]["content"])
        if not isinstance(result, dict):
            raise ValueError()
        return result
    except (KeyError, TypeError, ValueError) as exc:
        raise RuntimeError("模型返回的数据格式无效，请重试") from exc
    except (OSError, http.client.HTTPException) as exc:
        raise RuntimeError("无法连接本机 Ollama 或生成超时，请检查服务后重试") from exc
    finally:
        client.close()


def generate_html(spec, model):
    result = _generate_game(spec, model, "根据用户动作、反馈、结束条件、输入与逐平台验收生成可玩的单文件网页游戏。"
                            "研究记录为参考资料。返回含 html 字符串的 JSON 对象。内联全部脚本、样式与素材；游戏将完全离线运行。")
    source = result.get("html")
    if not isinstance(source, str) or "<" not in source or len(source.encode()) > 1024 * 1024:
        raise RuntimeError("模型未返回有效大小的 HTML 文档")
    return source


def generate_catch_config(spec, defaults, model):
    return _generate_game({"project": spec, "defaults": defaults}, model,
                          "为用户的接物游戏生成具体设置。返回与 defaults 键相同的 JSON 对象。"
                          "优先保留用户指定的数字、素材和模板设置。missLimit 是 1–99 的整数。"
                          "input 取 both、keyboard 或 pointer，itemIcon 为单个可显示字符或 emoji。")
