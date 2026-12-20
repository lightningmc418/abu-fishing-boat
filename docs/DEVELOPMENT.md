# 开发与部署

简体中文 · [English](DEVELOPMENT.en.md)

[回到首页](../README.md) · [玩家指南](PLAYING.md)

推荐 Node.js 22.12+（22.x）。在仓库根目录执行。

## 本地运行

```bash
npm ci
npm run dev        # http://127.0.0.1:5173，以终端输出为准
npm run build      # 产物在 dist/
npm run typecheck
npm test
```

用 `npm run preview` 预览生产构建。`tools/fish-tex.py` 只在需要重新生成鱼贴图时用（Python 3 + numpy + Pillow）。

## 部署（GitHub Pages）

纯静态站点，`vite.config.ts` 里 `base: './'`，子路径部署不用改配置：
`https://<user>.github.io/<repo>/` 这种项目页、根域名页、Cloudflare Pages 都能直接跑。

1. 仓库 **Settings → Pages → Build and deployment → Source** 选 **GitHub Actions**（一次即可）；
2. 之后每次 push 到 `main`，`.github/workflows/pages.yml` 会 `npm ci → typecheck → test → build`，
   再把 `dist/` 发到 Pages。

也可以本地 `npm run build` 后把 `dist/` 丢进任意静态托管。

> 运行时资源不要写 `/fish/xxx.png` 这种根绝对路径——项目页在 `/<repo>/` 下面会 404。
> 统一走 `import.meta.env.BASE_URL`（见 `src/fish/fish.ts`、`src/ui/fishimg.ts`）。

## 双语与音效

主页语言开关保存到 `abu-language`，`?lang=en` 与 `?lang=zh` 可临时指定语言。界面词条见 `src/data/ui.en.json`，英文鱼种笔记见 `src/data/fish.en.json`。改动数据后运行 `npm test`。甲板、水花和雨滴使用 `src/audio/sfx.ts` 的 Web Audio 合成，受主页静音和 M 键控制。

## 内容规模

| 项 | 数量 | 来源 |
|---|---|---|
| 鱼种 | 60 种真实鱼（22 常见 / 21 少见 / 11 稀有 / 5 珍稀 / 1 传说） | `src/data/fish.zh.json` + `src/fishing/species.ts` |
| 鱼饵 | 288（12 类 × 24 规格） | `src/fishing/lures.ts` |
| 成就 | 19 | `src/game/achievements.ts` |
| 鱼贴图 | 8 底图 × 6 变体 = 48 键 | `tools/fish-tex.py` |
| 展示栏 | 8 格起，每 3 级 +2（Lv.4 = 10、Lv.7 = 12） | `shelfSlotsFor(level)` |
| 仓库 | 48 条起，每级 +8（Lv.7 = 96、Lv.15 = 160） | `logCapFor(level)` |

## 项目结构

```
src/
  main.ts            入口：场景、主循环、输入、调试参数
  fishing/           钓鱼状态机、竿/卷线器模型、鱼种表（60 种真实鱼）、鱼饵表、G2 动画曲线
  data/              fish.zh.json：真实鱼种底表（GBIF / WoRMS 分类 + 自写科普）
  scene/             海面与天空、船体、甲板互动、冷藏箱、岛屿与鱼群
  core/              后处理、抗锯齿和复古调色
  audio/             Web Audio 合成音效和电台旋律
  fish/              鱼的低模与贴图
  game/              存档经济、时间、昼夜关键帧、规格定价、成就
  ui/                HUD、码头/回港/饵盒/仓库/图鉴/成就/关于、鱼图统一入口
  art/               程序化贴图（鱼皮、鳍、冰、水花……）
public/fish/         鱼侧视图源图 + tex/（3D 不透明）+ var/（UI 透明变体）
public/sky/          旧版云图存档，当前天空不加载
tools/
  fetch-fish.mjs     从 GBIF / WoRMS 生成鱼种底表（CC BY 4.0，来源 id 留痕）
  fish-tex.py        生成 48 个贴图键（花纹/色调变体）
  extract-sky-clouds.py  从概念图抠出带 alpha 的云层
  shot.mjs           无头截图 + 读页面状态（CDP，可设手机视口/触摸）
  portrait-test.html 390×844 竖屏自检（iframe）
.github/workflows/   Pages 自动构建发布
docs/screenshots/    README 用的截图
```

## 素材与生成

- **鱼贴图**：`public/fish/*.png` 是 8 张侧视图源图，`python tools/fish-tex.py` 生成
  `tex/{base}-{0..5}.png`（不透明，3D 用）与 `var/{base}-{0..5}.png`（透明，列表缩略图）。
  变体 = 色相/饱和/明度 + 竖纹/斜纹/浅斑/云纹。换鱼图只要替换源图再跑脚本。
- **云层**由 `src/scene/sky.ts` 的着色器生成。旧版抠图脚本需要未随仓库分发的概念图，正常构建无需执行。
- 代码里所有鱼图都走 `src/ui/fishimg.ts`，不要在别处拼 URL。
- **真实鱼种表（已接入）**：`src/data/fish.zh.json` 收录 60 种中国近海与淡水代表种，
  由 `node tools/fetch-fish.mjs` 生成。分类、学名与 `gbif` / `worms` 来源 id 取 **GBIF Species API**
  与 **WoRMS REST**（均为 CC BY 4.0）；中文名、别名、分布、习性、特征、食用为本项目自写短句，
  不使用 FishBase / iNaturalist 的 CC BY-NC 内容。`species.ts` 直接读它当 `SPECIES`：
  `LOOK` 表给每种鱼选底图形状、主体色、估价与标签，数值（力量/频率/权重/经验）与贴图偏色
  都由底表字段 + 确定性哈希推出来；旧存档的 `f{科}-{序}` 鱼 id 在 `economy.load()` 时
  确定性映射到新种（鱼体重量/估价/规格与仓库摆位保留）。
- 音效由 WebAudio 实时合成，没有外部音频文件。

## 开发调试

请用独立浏览器配置进行测试。`selftest` 和 `demo=hold` 都会写入当前站点的存档。截图脚本会复用独立的浏览器配置。

| 参数 | 作用 |
|---|---|
| `?selftest=1` | 两轮自动钓鱼，结束时写入 `END cycles=2` |
| `?uidebug=1` | 关键面板矩形与过小按钮写进 `#ui-dbg` |
| `?hour=18.6` / `?weather=rain` | 摆到某个时刻 / 天气 |
| `?port=1` `?wh=1` `?achv=1` `?about=1` `?tackle=1` `?help=1` | 直接打开对应界面 |
| `?demo=hold&wh=1` | 预填冰舱/仓库，配合上面的窗口参数 |
| `?auto=1` | 出海 1.2 秒后自动开启挂机 |
| `?reset=1` | 仅开发模式可用，会清除游戏进度及其备份 |
| `?touch=1` | 强制触屏文案 |
| `?holdhide=1` | 开局收起冰舱 |
| `?demo=land&dbg=catch` | 直接上鱼并输出甩鱼动画进度/屏幕占比；加 `&catcht=0.45` 定格在某一秒 |
| `?fishgrid=石斑` | 把名字/科/目匹配的鱼铺成一屏，核对贴图与偏色（60 种里 4 种石斑鱼）；`?fishgrid=*` 铺全部 60 种 |

## 截图与自检

竖屏自检页 `/tools/portrait-test.html` 默认预览海上界面。使用 `?scene=home`、`?scene=port` 或 `?scene=warehouse` 切换预设场景。其他值保留默认场景，不接受自定义地址。

先启动开发服务器并创建 `shots/` 目录。Windows 默认使用 Edge，可用环境变量 `BROWSER` 指定 Chromium 系浏览器的可执行文件路径。若端口变化，请同步修改命令中的地址。

```bash
node tools/shot.mjs "http://127.0.0.1:5173/?uidebug=1&touch=1" shots/p.png 390 844 1 "document.getElementById('ui-dbg').textContent"
```

预期自检输出包含 `END cycles=2`。

```bash
node tools/shot.mjs "http://127.0.0.1:5173/?selftest=1" shots/test.png 960 600 0 "document.getElementById('selftest').textContent"
```
