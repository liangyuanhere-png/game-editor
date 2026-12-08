// Official installation and onboarding resources, checked 2026-12-08.
// Named engines describe an implementation option for this project.
export const nativeResources = {
  godot: {
    label: 'Godot 编辑器（桌面移植方案）',
    url: 'https://godotengine.org/download/',
    probe: 'godot',
  },
  'android-sdk': {
    label: 'Android SDK Platform（按项目编译版本安装）',
    url: 'https://developer.android.com/studio/intro/update',
    probe: 'android-sdk',
  },
  'android-build-tools': {
    label: 'Android SDK Build-Tools',
    url: 'https://developer.android.com/tools/releases/build-tools',
    probe: 'android-build-tools',
  },
  adb: {
    label: 'Android Platform-Tools（ADB 真机调试）',
    url: 'https://developer.android.com/tools/releases/platform-tools',
    probe: 'adb',
  },
  xcode: {
    label: 'Xcode（macOS）',
    url: 'https://developer.apple.com/xcode/',
    probe: 'xcode',
  },
  'mac-notarization': {
    label: 'Developer ID 签名与 macOS 公证',
    url: 'https://developer.apple.com/documentation/security/notarizing-macos-software-before-distribution',
  },
  steamworks: {
    label: 'Steamworks SDK（含 SteamPipe 上传工具）',
    url: 'https://partner.steamgames.com/doc/sdk',
    probe: 'steamworks',
  },
  'epic-buildpatch': {
    label: 'BuildPatch Tool（从 Epic 产品后台下载）',
    url: 'https://dev.epicgames.com/docs/epic-games-store/publishing-tools/uploading-binaries/bpt-instructions-170?lang=en-US',
  },
  'gog-pipeline': {
    label: 'GOG Pipeline Builder（获邀开发者后台）',
    url: 'https://docs.gog.com/pb-quick-start/',
  },
  'msix-packager': {
    label: 'MSIX Packaging Tool（选择 MSIX 格式时）',
    url: 'https://learn.microsoft.com/en-us/windows/msix/packaging-tool/tool-overview',
  },
  'galaxy-seller': {
    label: 'Galaxy Store Seller Portal 入驻',
    url: 'https://developer.samsung.com/galaxy-store/prepare.html',
  },
  'fire-tools': {
    label: 'Fire 平板开发环境与设备驱动',
    url: 'https://developer.amazon.com/docs/fire-tablets/ft-set-up-your-development-environment',
  },
  'deveco-studio': {
    label: 'DevEco Studio（含 HarmonyOS SDK）',
    url: 'https://developer.huawei.com/consumer/en/doc/harmonyos-guides/ide-software-install/',
    probe: 'deveco-studio',
  },
  'xbox-gdkx': {
    label: 'Xbox 主机 GDKX（获批后下载）',
    url: 'https://aka.ms/gdkdl',
  },
  'playstation-partners': {
    label: 'PlayStation Partners（申请开发工具权限）',
    url: 'https://partners.playstation.net/',
  },
  'nintendo-enroll': {
    label: 'Nintendo 开发者注册及主机开发权限申请步骤',
    url: 'https://developer.nintendo.com/the-process',
  },
  'playdate-sdk': {
    label: 'Playdate SDK（含模拟器与 pdc 编译器）',
    url: 'https://play.date/dev/',
    probe: 'playdate-sdk',
  },
  'unity-editor': {
    label: 'Unity 编辑器（XR 移植方案）',
    url: 'https://docs.unity.com/en-us/hub/add-editor',
    probe: 'unity-editor',
  },
  'meta-xr': {
    label: 'Quest Unity 工程与 XR SDK 配置',
    url: 'https://developers.meta.com/vr/documentation/unity/unity-project-setup/',
  },
  'meta-hub': {
    label: 'Meta VR Developer Hub（设备与测试构建）',
    url: 'https://developers.meta.com/vr/documentation/unity/ts-mqdh-getting-started/',
  },
  'pico-sdk': {
    label: 'PICO Unity SDK 下载与配置',
    url: 'https://developer.picoxr.com/resources/?platform=unity',
  },
  'pico-center': {
    label: 'PICO Developer Center（头显调试）',
    url: 'https://developer.picoxr.com/document/unity/pdc-basic-info/',
  },
  steamvr: {
    label: 'SteamVR（PC VR 路线的设备测试运行时）',
    url: 'https://store.steampowered.com/app/250820/SteamVR/',
  },
  'vive-pc': {
    label: 'VIVEPORT 开发者后台与 PC VR 提交设置',
    url: 'https://developer.vive.com/resources/viveport/store-guide/store-submission-guide/english/submitting-your-viveopenvr-content/',
  },
  'roblox-studio': {
    label: 'Roblox Studio（打开与测试 Place 工程）',
    url: 'https://create.roblox.com/docs/studio/setup',
    probe: 'roblox-studio',
  },
};

const desktopTargets = {windows:'Windows', macos:'macOS', linux:'Linux'};
for (const [id,name] of Object.entries(desktopTargets)) {
  const key = 'godot-templates-' + id;
  nativeResources[key] = {
    label:name + ' 导出模板（选择与 Godot 版本匹配的模板）',
    url:'https://docs.godotengine.org/en/stable/tutorials/export/exporting_projects.html',
    probe:key,
  };
}

const android = ['android-sdk', 'android-build-tools', 'adb'];
export const nativeTargets = {
  'windows-download': ['godot', 'godot-templates-windows'],
  'macos-download': ['godot', 'godot-templates-macos', 'xcode', 'mac-notarization'],
  'linux-download': ['godot', 'godot-templates-linux'],
  'android-apk': android,
  steam: ['steamworks', 'platform-guide'],
  epic: ['epic-buildpatch', 'platform-guide'],
  gog: ['gog-pipeline', 'platform-guide'],
  'microsoft-store': ['msix-packager', 'platform-guide'],
  apple: ['xcode', 'platform-guide'],
  'google-play': [...android, 'platform-guide'],
  'galaxy-store': [...android, 'galaxy-seller'],
  'amazon-fire': [...android, 'fire-tools'],
  huawei: ['deveco-studio', 'platform-guide'],
  taptap: [...android, 'platform-guide'],
  xbox: ['platform-guide', 'xbox-gdkx'],
  playstation: ['playstation-partners'],
  nintendo: ['nintendo-enroll'],
  playdate: ['playdate-sdk'],
  'meta-quest': ['unity-editor', 'meta-xr', 'meta-hub'],
  pico: ['unity-editor', 'pico-sdk', 'pico-center'],
  viveport: ['unity-editor', 'steamvr', 'vive-pc'],
  roblox: ['roblox-studio'],
};
