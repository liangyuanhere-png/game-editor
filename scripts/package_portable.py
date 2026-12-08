"""Build the downloadable ZIPs on macOS or Linux using Python 3, Git, tar and zip."""
import argparse
import hashlib
from pathlib import Path
import shutil
import subprocess
import tempfile
from urllib.request import urlopen

ROOT = Path(__file__).resolve().parents[1]
UPSTREAM = "https://github.com/astral-sh/python-build-standalone"
RELEASE = "20261201"
UPSTREAM_COMMIT = "f629dd15aab2fc16cfaf0ac089b620702e08d379"
PYTHON = "3.13.18"
TARGETS = {
    "Windows-x64": ("x86_64-pc-windows-msvc", "Start.cmd", "cf57a88854708ab4db73fbc025cad94bc690edf199302e64c6dcad5723417382"),
    "Mac-arm64": ("aarch64-apple-darwin", "Start.command", "268742d897c489ab565f7d6d00079ddf27cf5960abae4901dfb9abe51a774474"),
    "Mac-Intel": ("x86_64-apple-darwin", "Start.command", "da5273ffab2c8ea9dcade58c3f9fbf9df8cc43c7838b7d1e65b0a00b8c2e4e06"),
    "Linux-x64": ("x86_64-unknown-linux-gnu", "Start.sh", "6b9a3ca15bd1a14613d89ad374d7bd2e020e7a5ac7df2ad0159fd10d8605a182"),
}


def runtime_archive(cache, target, digest):
    name = f"cpython-{PYTHON}+{RELEASE}-{target}-install_only_stripped.tar.gz"
    path = cache / name
    if not path.exists():
        url = f"{UPSTREAM}/releases/download/{RELEASE}/{name}"
        with urlopen(url, timeout=120) as response, tempfile.NamedTemporaryFile(dir=cache, delete=False) as part:
            shutil.copyfileobj(response, part)
        downloaded = Path(part.name)
    else:
        downloaded = path
    if hashlib.sha256(downloaded.read_bytes()).hexdigest() != digest:
        raise ValueError(f"Unexpected SHA-256 for {name}")
    if downloaded != path:
        downloaded.replace(path)
    return path


def package(name, cache, notices, output):
    target, launcher, digest = TARGETS[name]
    archive = runtime_archive(cache, target, digest)
    with tempfile.TemporaryDirectory(dir=output) as temp:
        work = Path(temp)
        folder = work / "Game-Editor"
        app = folder / "app"
        app.mkdir(parents=True)
        for pattern in ("*.py", "*.html", "*.css", "*.js", "README.md"):
            for file in ROOT.glob(pattern):
                shutil.copy2(file, app / file.name)
        for directory in ("adapters", "examples"):
            shutil.copytree(ROOT / directory, app / directory)
        shutil.copy2(ROOT / launcher, folder / launcher)
        subprocess.run(["tar", "-xzf", str(archive), "-C", str(folder)], check=True)
        (folder / "python").rename(folder / "runtime")
        required = folder / "runtime" / ("python.exe" if name == "Windows-x64" else "bin/python3")
        if not required.is_file():
            raise ValueError(f"Missing interpreter: {required}")
        license_dir = folder / "runtime" / "upstream-notices"
        license_dir.mkdir()
        for license_file in notices.glob("LICENSE*"):
            shutil.copy2(license_file, license_dir)
        basename = f"Game-Editor-{name}.zip"
        subprocess.run(["zip", "-qry", basename, folder.name], cwd=work, check=True)
        (work / basename).replace(output / basename)
        print(f"Built {basename}", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output-dir", type=Path, required=True)
    parser.add_argument("--cache-dir", type=Path)
    parser.add_argument("--platform", choices=TARGETS)
    args = parser.parse_args()
    output = args.output_dir.resolve()
    output.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory() as temp:
        cache = (args.cache_dir or Path(temp) / "cache").resolve()
        cache.mkdir(parents=True, exist_ok=True)
        source = Path(temp) / "python-build-standalone"
        subprocess.run(["git", "clone", "-q", "--depth=1", "--branch", RELEASE, UPSTREAM, str(source)], check=True)
        commit = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=source, text=True).strip()
        if commit != UPSTREAM_COMMIT or not (source / "LICENSE.cpython.txt").is_file():
            raise ValueError("Unexpected upstream license source")
        for name in ([args.platform] if args.platform else TARGETS):
            package(name, cache, source, output)


if __name__ == "__main__":
    main()
