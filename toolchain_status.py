"""Read-only discovery of known game-development tools on the editor host."""
import os
from pathlib import Path
import platform
import plistlib
import stat
from xml.parsers.expat import ExpatError


# Conventional application names for the supported desktop editors.
MAC_APPS = {
    "godot": ("Godot", "Godot_mono"),
    "deveco-studio": ("DevEco-Studio", "DevEco Studio"),
    "roblox-studio": ("RobloxStudio",),
    "wechat-devtools": ("wechatwebdevtools", "微信开发者工具"),
    "douyin-devtools": ("抖音开发者工具", "字节跳动开发者工具", "Douyin DevTools"),
    "baidu-devtools": ("百度开发者工具", "百度智能小程序开发者工具"),
    "alipay-devtools": ("小程序开发者工具", "支付宝小程序开发者工具", "Alipay Mini Program Studio"),
}

WIN_APPS = {
    "unity-editor": ("Unity/Hub/Editor/*/Editor/Unity.exe",),
    "deveco-studio": ("Huawei/DevEco Studio/bin/devecostudio64.exe",),
    "roblox-studio": ("Roblox/Versions/version-*/RobloxStudioBeta.exe",),
    "wechat-devtools": ("Tencent/微信web开发者工具/微信开发者工具.exe", "Tencent/微信开发者工具/微信开发者工具.exe"),
    "douyin-devtools": ("抖音开发者工具/抖音开发者工具.exe", "字节跳动开发者工具/字节跳动开发者工具.exe"),
    "baidu-devtools": ("百度开发者工具/百度开发者工具.exe",),
    "alipay-devtools": ("小程序开发者工具/小程序开发者工具.exe",),
    "epic-launcher": ("Epic Games/Launcher/Portal/Binaries/Win*/EpicGamesLauncher.exe",),
    "fortnite-client": ("Epic Games/Fortnite/FortniteGame/Binaries/Win64/FortniteClient-Win64-Shipping.exe",),
    "uefn": ("Epic Games/Fortnite/FortniteGame/Binaries/Win64/UnrealEditorFortnite-Win64-Shipping.exe",),
}


def _file(path, executable=False):
    try:
        info = path.stat()
        return (stat.S_ISREG(info.st_mode) and info.st_size > 0
                and (not executable or os.access(path, os.X_OK)))
    except OSError:
        return False


def _matches(root, patterns, executable=False):
    return any(_file(path, executable) for pattern in patterns for path in root.glob(pattern))


def _mac_app(bundle):
    # The manifest names the actual executable. A leftover .app directory or a
    # downloader's icon alone does not mean the editor is present.
    info = bundle / "Contents/Info.plist"
    if not _file(info):
        return False
    try:
        with info.open("rb") as stream:
            metadata = plistlib.loads(stream.read(512 * 1024))
        if not isinstance(metadata, dict):
            return False
        name = metadata.get("CFBundleExecutable")
        return (isinstance(name, str) and bool(name) and name not in (".", "..") and "/" not in name
                and _file(bundle / "Contents/MacOS" / name, executable=True))
    except (OSError, ValueError, TypeError, ExpatError):
        return False


GODOT_DESKTOP_TEMPLATES = {
    "windows": tuple("windows_release_" + arch + ".exe" for arch in ("x86_32", "x86_64", "arm64")),
    "linux": tuple("linux_release." + arch for arch in ("x86_32", "x86_64", "arm32", "arm64")),
    "macos": ("macos.zip",),
}


def _template_versions(root):
    # A version directory often exists before the download has finished.
    for version in root.glob("*/version.txt"):
        if not _file(version):
            continue
        try:
            with version.open("rb") as stream:
                stamp = stream.read(128).strip().decode("utf-8")
        except (OSError, UnicodeError):
            continue
        if stamp == version.parent.name:
            yield version.parent


def _detect(system, home, env, apps):
    mac = system == "Darwin"
    win = system == "Windows"
    suffix = ".exe" if win else ""
    paths = [Path(p) for p in env.get("PATH", "").split(os.pathsep) if p and Path(p).is_absolute()]

    def env_dirs(*keys):
        return [Path(env[k]) for k in keys if env.get(k) and Path(env[k]).is_absolute()]

    def command(names):
        return any(_file(directory / (name + suffix), True) for directory in paths for name in names)

    found = {key: False for key in (*MAC_APPS, *WIN_APPS, "xcode")}
    if mac:
        for key, names in MAC_APPS.items():
            found[key] = any(_mac_app(directory / (name + ".app")) for directory in apps for name in names)
        found["unity-editor"] = any(_mac_app(bundle) for directory in apps
                                    for bundle in directory.glob("Unity/Hub/Editor/*/Unity.app"))
        xcode_dirs = env_dirs("DEVELOPER_DIR")
        for directory in apps:
            xcode_dirs.extend(bundle / "Contents/Developer" for bundle in directory.glob("Xcode*.app"))
        found["xcode"] = any(_file(dev / "usr/bin/xcodebuild", True)
                             and _matches(dev, ("Platforms/MacOSX.platform/Developer/SDKs/*.sdk/SDKSettings.*",))
                             for dev in xcode_dirs)
    elif win:
        installs = env_dirs("ProgramFiles", "ProgramFiles(x86)", "LOCALAPPDATA")
        installs += [directory / "Programs" for directory in env_dirs("LOCALAPPDATA")]
        for key, patterns in WIN_APPS.items():
            found[key] = any(_matches(directory, patterns, True) for directory in installs)
        found["godot"] = any(_matches(directory, ("Godot*/Godot_v*-stable_win*.exe", "Godot/Godot.exe"), True)
                             for directory in installs)
    elif system == "Linux":
        found["unity-editor"] = _matches(home, ("Unity/Hub/Editor/*/Editor/Unity",), True)
        found["deveco-studio"] = any(
            _matches(root / "deveco-studio", ("bin/devecostudio", "bin/devecostudio.sh"), True) for root in apps)

    found["godot"] = found["godot"] or command(("godot", "godot4"))

    if mac:
        godot_data = [home / "Library/Application Support/Godot"]
        android = [home / "Library/Android/sdk"]
    elif win:
        godot_data = [p / "Godot" for p in env_dirs("APPDATA")]
        android = [p / "Android/Sdk" for p in env_dirs("LOCALAPPDATA")]
    else:
        godot_data = [p / "godot" for p in env_dirs("XDG_DATA_HOME") or [home / ".local/share"]]
        android = [home / "Android/Sdk"]
    versions = [directory for root in godot_data for directory in _template_versions(root / "export_templates")]
    for target, names in GODOT_DESKTOP_TEMPLATES.items():
        found["godot-templates-" + target] = any(_file(directory / name) for directory in versions for name in names)

    android += env_dirs("ANDROID_HOME", "ANDROID_SDK_ROOT")
    found["android-sdk"] = any(_matches(root, ("platforms/android-*/android.jar",)) for root in android)
    found["android-build-tools"] = any(
        _file(aapt, True) and _file(aapt.parent / ("zipalign" + suffix), True)
        for root in android for aapt in root.glob("build-tools/*/aapt2" + suffix))
    found["adb"] = command(("adb",)) or any(_file(root / "platform-tools" / ("adb" + suffix), True)
                                             for root in android)

    playdate = [*env_dirs("PLAYDATE_SDK_PATH"), home / "Developer/PlaydateSDK", home / "PlaydateSDK"]
    if win:
        playdate.extend(p / "PlaydateSDK" for p in env_dirs("ProgramFiles", "LOCALAPPDATA"))
        playdate.append(home / "Documents/PlaydateSDK")
    playdate.extend(p.parent for p in paths if p.name.lower() == "bin")
    found["playdate-sdk"] = any(_file(root / "bin" / ("pdc" + suffix), True)
                                and _file(root / "C_API/pd_api.h") for root in playdate)

    steamworks = [*env_dirs("STEAMWORKS_SDK", "STEAMWORKS_SDK_PATH"), home / "Developer/steamworks_sdk",
                  home / "steamworks_sdk"]
    found["steamworks"] = any(_file(root / "public/steam/steam_api.h") and _matches(
        root / "redistributable_bin", ("win64/steam_api64.dll", "osx/libsteam_api.dylib", "linux64/libsteam_api.so"))
        for base in steamworks for root in (base, base / "sdk"))
    return found


def installed_tools():
    """Report detected components. No arguments, spawned commands or network access."""
    system = platform.system()
    home = Path.home()
    apps = [Path("/Applications"), home / "Applications"] if system == "Darwin" else [Path("/opt"), home / ".local"]
    return _detect(system, home, os.environ, apps)
