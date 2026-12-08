"""Exercise local discovery against fixture layouts, without launching a tool."""
import plistlib
from pathlib import Path
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from toolchain_status import _detect


class ToolchainStatusTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.home = Path(temp.name)
        self.apps = self.home / "apps"
        self.env = {}

    def file(self, path, data=b"fixture", executable=False):
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)
        path.chmod(0o755 if executable else 0o644)

    def detect(self, system="Darwin"):
        return _detect(system, self.home, self.env, [self.apps])

    def test_bundle_requires_manifest_and_executable(self):
        bundle = self.apps / "RobloxStudio.app/Contents"
        self.file(bundle / "Info.plist", plistlib.dumps({"CFBundleExecutable": "RobloxStudio"}))
        self.assertFalse(self.detect()["roblox-studio"])
        self.file(bundle / "MacOS/RobloxStudio", executable=True)
        result = self.detect()
        self.assertTrue(result["roblox-studio"])
        self.assertFalse(result["xcode"])
        for damaged in (b"invalid", b"<plist><dict></plist>"):
            self.file(bundle / "Info.plist", damaged)
            self.assertFalse(self.detect()["roblox-studio"])

    def test_command_line_tools_and_simulators_are_independent(self):
        android = self.home / "my-android-sdk"
        self.env["ANDROID_HOME"] = str(android)
        self.file(android / "platform-tools/adb", executable=True)
        result = self.detect("Linux")
        self.assertTrue(result["adb"])
        self.assertFalse(result["android-sdk"])
        self.assertFalse(result["android-build-tools"])
        self.file(android / "platforms/android-35/android.jar")
        self.file(android / "build-tools/35.0.0/aapt2", executable=True)
        self.file(android / "build-tools/34.0.0/zipalign", executable=True)
        self.assertFalse(self.detect("Linux")["android-build-tools"])
        self.file(android / "build-tools/35.0.0/zipalign", executable=True)
        result = self.detect("Linux")
        self.assertTrue(result["android-sdk"])
        self.assertTrue(result["android-build-tools"])

    def test_xcode_requires_developer_platform_not_clt_stub(self):
        self.file(self.home / "bin/xcodebuild", executable=True)
        self.env["PATH"] = str(self.home / "bin")
        dev = self.apps / "Xcode-beta.app/Contents/Developer"
        self.file(dev / "usr/bin/xcodebuild", executable=True)
        self.assertFalse(self.detect()["xcode"])
        self.file(dev / "Platforms/MacOSX.platform/Developer/SDKs/MacOSX.sdk/SDKSettings.json")
        self.assertTrue(self.detect()["xcode"])

    def test_linux_templates_match_version_and_actual_binaries(self):
        root = self.home / ".local/share/godot/export_templates/4.5.stable"
        self.file(root / "version.txt", b"4.4.stable")
        self.file(root / "linux_release.x86_64")
        self.assertFalse(self.detect("Linux")["godot-templates-linux"])
        self.file(root / "version.txt", b"4.5.stable\n")
        result = self.detect("Linux")
        self.assertTrue(result["godot-templates-linux"])
        self.assertFalse(result["godot"])
        self.file(root / "linux_release.x86_64", b"")
        self.assertFalse(self.detect("Linux")["godot-templates-linux"])

    def test_steam_runtime_and_unrelated_pdc_are_insufficient(self):
        sdk = self.home / "steamworks_sdk/sdk"
        self.file(sdk / "redistributable_bin/win64/steam_api64.dll")
        pdc_root = self.home / "PlaydateSDK"
        self.file(pdc_root / "bin/pdc.exe", executable=True)
        self.assertFalse(self.detect("Windows")["steamworks"])
        self.assertFalse(self.detect("Windows")["playdate-sdk"])
        self.file(sdk / "public/steam/steam_api.h")
        self.file(pdc_root / "C_API/pd_api.h")
        result = self.detect("Windows")
        self.assertTrue(result["steamworks"])
        self.assertTrue(result["playdate-sdk"])

    def test_release_templates_are_specific_to_target(self):
        root = self.home / ".local/share/godot/export_templates/4.5.stable"
        self.file(root / "version.txt", b"4.5.stable")
        self.file(root / "web_release.zip")
        self.file(root / "windows_debug_x86_64.exe")
        self.file(root / "linux_release.placeholder")
        targets = {"windows": "windows_release_x86_64.exe", "linux": "linux_release.arm64", "macos": "macos.zip"}
        for target, artifact in targets.items():
            with self.subTest(target=target):
                self.assertFalse(self.detect("Linux")["godot-templates-" + target])
                self.file(root / artifact)
                result = self.detect("Linux")
                for other in targets:
                    self.assertEqual(result["godot-templates-" + other], other == target)
                (root / artifact).unlink()

    def test_unity_hub_and_editor_are_independent(self):
        self.env["ProgramFiles"] = str(self.apps)
        self.file(self.apps / "Unity Hub/Unity Hub.exe", executable=True)
        result = self.detect("Windows")
        self.assertFalse(result["unity-editor"])
        self.file(self.apps / "Unity/Hub/Editor/6000.2/Editor/Unity.exe", executable=True)
        self.assertTrue(self.detect("Windows")["unity-editor"])

    def test_windows_installed_editor_separate_from_player(self):
        self.env["LOCALAPPDATA"] = str(self.apps)
        version = self.apps / "Roblox/Versions/version-demo"
        self.file(version / "RobloxPlayerBeta.exe", executable=True)
        self.assertFalse(self.detect("Windows")["roblox-studio"])
        self.file(version / "RobloxStudioBeta.exe", executable=True)
        result = self.detect("Windows")
        self.assertTrue(result["roblox-studio"])
        self.assertFalse(result["uefn"])
        self.assertTrue(all(type(value) is bool for value in result.values()))


if __name__ == "__main__":
    unittest.main()
