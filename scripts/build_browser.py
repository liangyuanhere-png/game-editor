"""Prepare the browser-only editor for a static web host."""
import argparse
import hashlib
import json
from pathlib import Path
import shutil
from browser_templates import write_templates

ROOT = Path(__file__).resolve().parents[1]


def build(output):
    # A dedicated, empty output directory keeps unrelated files out of a public deployment.
    output.mkdir(parents=True, exist_ok=True)
    if any(output.iterdir()):
        raise ValueError("Choose an empty output directory.")
    for name in ("index.html", "install.html"):
        html = (ROOT / name).read_text(encoding="utf-8")
        (output / name).write_text(html.replace('<html lang="zh-CN"', '<html lang="zh-CN" data-editor-mode="browser"', 1),
                                   encoding="utf-8")
    for pattern in ("*.js", "*.css"):
        for path in ROOT.glob(pattern):
            if path.stem != "team":
                shutil.copyfile(path, output / path.name)
    adapters = output / "adapters"
    adapters.mkdir()
    for name in ("catch.html", "itch.html"):
        shutil.copyfile(ROOT / "adapters" / name, adapters / name)
    write_templates(adapters)

    files = sorted(f.relative_to(output).as_posix() for f in output.rglob("*") if f.is_file())
    worker = (ROOT / "scripts" / "offline-worker.js").read_text(encoding="utf-8")
    digest = hashlib.sha256(worker.encode("utf-8"))
    for name in files:
        digest.update(name.encode("utf-8"))
        digest.update((output / name).read_bytes())
    settings = f"const VERSION = '{digest.hexdigest()[:20]}';\nconst FILES = {json.dumps(files)};\n"
    (output / "offline-worker.js").write_text(settings + worker, encoding="utf-8")


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("output", type=Path)
    build(cli.parse_args().output)
