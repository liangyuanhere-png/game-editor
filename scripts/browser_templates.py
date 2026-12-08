"""Prepare the Roblox template for the browser edition from the desktop exporter."""
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from server import render_roblox


def write_templates(adapters_output: Path):
    fields = ("name", "version", "theme", "price", "rule", "accent")
    markers = {field: f"__GAME_EDITOR_{field}__" for field in fields}
    adapters_output.mkdir(parents=True, exist_ok=True)
    (adapters_output / "upgrade-place.xml").write_bytes(render_roblox(markers))
