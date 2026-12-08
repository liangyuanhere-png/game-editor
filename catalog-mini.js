export const miniResources = {
  'wechat-devtools': {
    label: '下载微信开发者工具',
    url: 'https://developers.weixin.qq.com/miniprogram/dev/devtools/download.html',
    probe: 'wechat-devtools',
  },
  'douyin-devtools': {
    label: '下载抖音小游戏开发者工具',
    url: 'https://developer.open-douyin.com/docs/resource/zh-CN/mini-game/develop/dev-tools/developer-instrument-update-and-download',
    probe: 'douyin-devtools',
  },
  'vivo-devtools': {
    label: '配置 vivo 小游戏引擎、调试器与开发工具',
    url: 'https://h5.vivo.com.cn/vmix/vivo-unity-doc/lesson/IDETools.html',
  },
  'xiaomi-debugger': {
    label: '安装小米快游戏真机调试器',
    url: 'https://dev.mi.com/xiaomihyperos/documentation/detail?pId=2123',
  },
  'kuaishou-devtools': {
    label: '下载快手小游戏开发者工具',
    url: 'https://ks-game-docs.kuaishou.com/minigame/start/devtool.html',
  },
  'baidu-devtools': {
    label: '下载百度开发者工具',
    url: 'https://smartprogram.baidu.com/opensourcedocs/develop/devtools/show_sur/',
    probe: 'baidu-devtools',
  },
  'alipay-devtools': {
    label: '下载支付宝小程序开发者工具',
    url: 'https://open.alipay.com/tool',
    probe: 'alipay-devtools',
  },
  'taobao-devtools': {
    label: '安装淘宝开发者工具并配置小游戏工程',
    url: 'https://developer.alibaba.com/docs/doc.htm?articleId=121701&docType=1&treeId=824',
  },
  'discord-embedded-sdk': {
    label: '接入 Discord Embedded App SDK',
    url: 'https://docs.discord.com/developers/activities/building-an-activity',
  },
  'epic-launcher': {
    label: 'Epic Games Launcher（Windows 制作环境）',
    url: 'https://store.epicgames.com/en-US/download',
    probe: 'epic-launcher',
  },
  'fortnite-client': {
    label: 'Fortnite（UEFN 试玩客户端）',
    url: 'https://store.epicgames.com/en-US/p/fortnite',
    probe: 'fortnite-client',
  },
  'uefn': {
    label: '安装 Unreal Editor for Fortnite（Windows）',
    url: 'https://store.epicgames.com/en-US/p/fortnite--uefn',
    probe: 'uefn',
  },
  'gamedistribution-sdk': {
    label: '集成 GameDistribution HTML5 SDK',
    url: 'https://github.com/GameDistribution/GD-HTML5',
  },
  'poki-sdk': {
    label: '集成 Poki HTML5 SDK',
    url: 'https://developers.poki.com/guide/sdk-html5',
  },
  'yandex-sdk': {
    label: '接入 Yandex Games HTML5 SDK',
    url: 'https://yandex.com/dev/games/doc/en/sdk/sdk-about',
  },
};

export const miniTargets = {
  wechat: ['wechat-devtools'],
  douyin: ['douyin-devtools'],
  vivo: ['vivo-devtools'],
  xiaomi: ['xiaomi-debugger'],
  kuaishou: ['kuaishou-devtools'],
  oppo: ['platform-guide'],
  qq: ['platform-guide'],
  baidu: ['baidu-devtools'],
  alipay: ['alipay-devtools'],
  taobao: ['taobao-devtools'],
  discord: ['discord-embedded-sdk'],
  telegram: ['platform-guide'],
  fortnite: ['epic-launcher', 'fortnite-client', 'uefn'],
  gamedistribution: ['gamedistribution-sdk'],
  poki: ['poki-sdk'],
  'yandex-games': ['yandex-sdk'],
};
