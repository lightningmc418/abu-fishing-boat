# 参与《阿布的渔船》

简体中文 · [English](CONTRIBUTING.en.md)

[玩家指南](docs/PLAYING.md) · [本地运行与调试](docs/DEVELOPMENT.md) · [提交反馈](https://github.com/lightningmc418/abu-fishing-boat/issues/new/choose)

## 反馈问题

先搜索已有 Issue。遇到画面或输入问题，请附上游戏时段、天气、画质、浏览器和设备型号。涉及存档时，说明问题发生在刷新、回港还是升级之后，避免公开完整存档或浏览器个人信息。

安全问题请按[安全策略](.github/SECURITY.md)私下报告。

## 提交改动

从最新的 `main` 创建分支。一次提交集中解决一个问题，说明玩家能看到的变化和验证方法。文档改动请预览 Markdown，检查图片与相对链接。

代码改动可以先运行以下检查。

```bash
npm ci
npm run typecheck
npm test
npm run build
```

| 改动范围 | 推荐验证 |
| --- | --- |
| 钓鱼与动画 | 运行[两轮钓鱼自检](docs/DEVELOPMENT.md#截图与自检)，再手动测试抛竿、脱钩、上鱼 |
| 界面和甲板 | 检查桌面与 390 × 844 竖屏，确认窗口可关闭、按钮可点、互动不会同时抛竿 |
| 存档和经济 | 在测试配置中验证旧档加载、分拣入库、锁定后批量出售和刷新恢复 |
| 昼夜和海面 | 对照晴天、午夜和阵雨，检查浮漂、鱼线及提示文字是否清楚 |

新增素材或鱼种数据时，请在[数据署名](docs/CREDITS.md)中记录来源与许可。运行时资源要兼容 GitHub Pages 子路径。仅把需要展示的截图放入 `docs/screenshots/`，调试截图留在 `shots/`。
