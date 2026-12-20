# 阿布的渔船

简体中文 · [English](README.en.md) · [Play in English](https://lightningmc418.github.io/abu-fishing-boat/?lang=en)

**[在线试玩](https://lightningmc418.github.io/abu-fishing-boat/)** · [玩家指南](docs/PLAYING.md) · [开发与部署](docs/DEVELOPMENT.md) · [反馈问题](https://github.com/lightningmc418/abu-fishing-boat/issues/new/choose)

主页右上角可切换中英文和声音，切换语言不会重置进度。

一款第一人称海钓小游戏。选好四种饵，开船去灯塔附近钓鱼。回港后可以卖掉渔获，也可以把最满意的一条做成标本。

[![船头的浮子筐、收音机和钓具，左侧海面远处有一座灯塔](docs/screenshots/deck.jpg)](https://lightningmc418.github.io/abu-fishing-boat/)

## 第一次出海

1. 在码头点 **出海**。按住画面空白处蓄力，松开抛竿。
2. 出现 **咬钩** 提示时点一下抬竿。按住收线，张力偏高就松手，尽量让指针留在绿色区间。
3. 冰舱能装 **12 条**鱼。回港点 **挑选渔获**，选出想留下的鱼存入仓库，再结算剩余渔获。

电脑和手机都能玩，无需登录。进度保存在当前浏览器，换设备、换网址或清除站点数据后不会自动同步。先别用无痕窗口开始长期收藏。

## 在海上待一天

海浪间有船体轻响，下雨时能听见雨点，倒水和抄网也有各自的水声。游戏里的一天约 **15 分钟**。点收音机换台，天黑时船灯会亮起。想安静看海，可以开启挂机，电脑按 **H** 隐藏或恢复界面。

| [午夜看灯塔](https://lightningmc418.github.io/abu-fishing-boat/?hour=0&weather=clear&skipintro=1) | [傍晚遇阵雨](https://lightningmc418.github.io/abu-fishing-boat/?hour=17&weather=rain&skipintro=1) |
| --- | --- |
| ![夜空下的灯塔与暖色船灯](docs/screenshots/night.jpg) | ![雨滴在海面荡开涟漪](docs/screenshots/rain.jpg) |

**60 种鱼 · 288 种鱼饵 · 19 项成就**。首次钓到的鱼会解锁三维图鉴，卖掉后仍能翻看。码头提供经典千禧年、PS1 复古、PS2 怀旧和原生清晰四档画质。

[看手机竖屏与图鉴](docs/PLAYING.md#手机与图鉴) · [查看回港与仓库](docs/PLAYING.md#回港与仓库)

## 本地运行

使用 Node.js 22.12+（22.x）和 npm，在仓库根目录运行以下命令。

```bash
npm ci
npm run dev
```

打开终端显示的地址，通常是 <http://127.0.0.1:5173/>。项目使用 Three.js、TypeScript、Vite 和自定义 CSS，无需启动后端服务。

[开发与部署](docs/DEVELOPMENT.md) · [贡献指南](CONTRIBUTING.md) · [安全报告](.github/SECURITY.md) · [Pages 构建记录](https://github.com/lightningmc418/abu-fishing-boat/actions/workflows/pages.yml)

代码采用 [MIT 许可](LICENSE)。鱼类分类与学名来自 GBIF 和 WoRMS，详见[数据署名与许可](docs/CREDITS.md)。
