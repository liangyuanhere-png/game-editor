"""Run with python3 -m unittest discover -s game-editor/tests."""
import io
import json
from pathlib import Path
import re
import sys
import unittest
import xml.etree.ElementTree as ET
import zipfile

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import server


class ExportTests(unittest.TestCase):
    def setUp(self):
        self.config = dict(target="itch", name="温室 </script>", theme="新题材 & 造型",
                           version="v3", rule="gte", accent="#2178B3", price=100)

    def test_offline_html(self):
        data, mime, filename = server.build(self.config)
        self.assertEqual(mime, "application/zip")
        self.assertTrue(filename.endswith(".zip"))
        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            self.assertEqual(archive.namelist(), ["index.html"])
            page = archive.read("index.html").decode()
        self.assertNotIn("/*__ENGINE__*/", page)
        self.assertNotIn("export function", page)
        self.assertEqual(page.count("</script>"), 1)
        config = re.search(r"const config = (.*);", page).group(1)
        self.assertEqual(json.loads(config), self.config)

    def test_web_channels_keep_their_target(self):
        for target in server.WEB_TARGETS:
            with self.subTest(target=target):
                data, mime, filename = server.build({**self.config, "target": target})
                self.assertEqual(mime, "application/zip")
                self.assertIn(target, filename)
                with zipfile.ZipFile(io.BytesIO(data)) as archive:
                    page = archive.read("index.html").decode()
                config = json.loads(re.search(r"const config = (.*);", page).group(1))
                self.assertEqual(config["target"], target)

    def test_place_structure(self):
        self.config.update(target="roblox", rule="gt", price=120)
        data, _, filename = server.build(self.config)
        self.assertTrue(filename.endswith(".rbxlx"))
        root = ET.fromstring(data)
        self.assertEqual(root.attrib["version"], "4")
        config = root.find("Item[@class='ReplicatedStorage']/Item[@class='Folder']")
        values = {item.findtext("Properties/string[@name='Name']"):
                  item.findtext("Properties/*[@name='Value']") for item in config.findall("Item")}
        self.assertEqual(values, {"ProjectName": self.config["name"], "Rule": "gt", "Price": "120",
                                 "Theme": self.config["theme"], "Accent": "#2178B3", "Version": "v3"})
        self.assertIsNotNone(root.find("Item[@class='ReplicatedStorage']/Item[@class='RemoteFunction']"))
        for item_class, path, source in (
            ("Script", "Item[@class='ServerScriptService']", "Upgrade.server.luau"),
            ("LocalScript", "Item[@class='StarterPlayer']/Item[@class='StarterPlayerScripts']", "Upgrade.client.luau"),
        ):
            stored = root.findtext(f"{path}/Item[@class='{item_class}']/Properties/ProtectedString[@name='Source']")
            self.assertEqual(stored, (server.ADAPTERS / source).read_text(encoding="utf-8"))

    def test_invalid_configs(self):
        for field, value in (("price", True), ("price", -1), ("target", "other"),
                             ("rule", ">="), ("accent", "red"), ("version", ""),
                             ("name", "\0"), ("theme", "\ud800")):
            with self.subTest(field=field):
                with self.assertRaises(ValueError):
                    server.build({**self.config, field: value})


if __name__ == "__main__":
    unittest.main()
