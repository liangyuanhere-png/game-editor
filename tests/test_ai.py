import json
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from ai_service import FIELDS, suggest


class SuggestionTests(unittest.TestCase):
    def test_disabled(self):
        with self.assertRaisesRegex(RuntimeError, "尚未配置"):
            suggest({"brief": {"goal": "测试"}}, "")

    @patch("ai_service.http.client.HTTPConnection")
    def test_local_text_only(self, connection):
        client = connection.return_value
        response = client.getresponse.return_value
        response.status = 200
        card = dict(zip(FIELDS, ("设备 1 级", "升级", "设备 2 级", "只扣款一次")))
        response.read.return_value = json.dumps({"message": {"content": json.dumps(card)}}).encode()
        project = {"brief": {"gameplay": "消耗金币升级", "imageData": "PRIVATE_BYTES", "imageNote": "外形"}}
        self.assertEqual(suggest(project, "fixture"), card)
        connection.assert_called_once_with("127.0.0.1", 11434, timeout=60)
        body = json.loads(client.request.call_args.args[2])
        self.assertEqual(json.loads(body["messages"][1]["content"]), {"gameplay": "消耗金币升级", "imageNote": "外形"})

    @patch("ai_service.http.client.HTTPConnection")
    def test_missing_fields(self, connection):
        response = connection.return_value.getresponse.return_value
        response.status = 200
        response.read.return_value = b'{"message":{"content":"{}"}}'
        with self.assertRaisesRegex(RuntimeError, "格式"):
            suggest({"brief": {"goal": "测试"}}, "fixture")


if __name__ == "__main__":
    unittest.main()
