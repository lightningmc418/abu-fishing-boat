# 阿布的渔船

第一人称渔船钓鱼 + 轻经营。低多边形海面、Win7 Aero 玻璃界面，**60 种真实中国近海与淡水鱼**
（分类与学名来自 GBIF / WoRMS，CC BY 4.0）+ 288 种饵、一日 15 分钟的昼夜与天气。
钓上来的鱼进冰舱，回港可以卸货换钱，也可以整舱存进仓库留着以后卖；花点钱还能做成标本摆上展示栏。

three.js · TypeScript · Vite · 7.css。纯前端、无后端、无账号，存档在浏览器 `localStorage`。

线上试玩：**https://lightningmc418.github.io/abu-fishing-boat/**

![甲板](docs/screenshots/deck.jpg)

| 仓库与标本 | 回港 | 夜航 |
|---|---|---|
| ![仓库](docs/screenshots/warehouse.jpg) | ![回港](docs/screenshots/port.jpg) | ![夜航](docs/screenshots/night.jpg) |

![阵雨](docs/screenshots/rain.jpg)

竖屏（390×844 实测）：

<img src="docs/screenshots/portrait.jpg" width="300" alt="竖屏" />

---

## 玩法

- **钓鱼手感**：按住左键蓄力 → 松手抛竿 → 咬钩点一下抬竿 → 搏斗时按住收线，
  在张力区间里走线（绿=收得动、黄=空转、红=快断）。线会真的从卷线器里出去、绕回线杯。
- **上鱼动画**：收线完成时鱼被竿的惯性甩到镜头前，占半屏多亮个相（横屏约 56%、竖屏约 78% 画宽），
  再荡回竿梢挂稳；整段用五次曲线按 G2 连续拼接（位置、速度、加速度在节点上都不跳）。
  钓获卡等这段约 1.1 秒的动画演完才弹出。竖屏上卡片可点标题栏「—」收起，
  左下角「上鱼 鱼名」标签点一下还原。
- **一套时间**：一天 15 分钟。晨昏、日月沿固定弧线轮换，太阳 6:00 东升 18:00 西落，
  月亮 18:00 东升 6:00 西落；天气按马尔可夫链走晴 → 多云 → 阵雨。阵雨天会压上一整片
  低厚的灰云盖（约 98% 覆盖），雾更近、浪更碎，鱼口和鱼价也不同。
- **鱼**：60 种真实中国近海与淡水鱼——大黄鱼、小黄鱼、带鱼、银鲳、真鲷、石斑、花鲈、
  鲤鲫草鲢鳙、鳜、鳗鲡、鲻、牙鲆、河豚、马鲛、鲣、沙丁鱼、蓝鳍金枪鱼、剑鱼、翻车鲀等。
  分类与学名来自 GBIF / WoRMS（CC BY 4.0），分布、习性、特征、食用为本项目自写；
  钓获卡显示学名，仓库详情有科普四行。稀有度分常见到传说（22 / 21 / 11 / 5 / 1 种），
  体重、体长、鱼龄、规格由 `(种, 体重)` 确定性算出，读档不变；同种鱼可反复钓到，
  只有首次新种多给 60% 经验。实测掉率：常见约 75% / 少见 19% / 稀有 4.6% / 珍稀 1.1% / 传说 0.3%。
- **饵**：12 类 × 24 规格 = 288 种，四个倍率（等口/咬钩窗口/大个体/稀有）真实参与抽鱼。
  **一次出海只能带 4 种**；海上点饵盒只是在这 4 只之间轮换，换哪 4 只要回港配。
- **冰舱与挂机**：本趟渔获最多 12 条。冰舱面板里「回港」右边是「挂机」：点一下自动抛竿、
  抬竿、收线，再点取下。挂机比手钓慢（等口 ×1.9、收线半速），每竿约三成跑鱼，
  稀有鱼权重只有手钓的 0.35 倍；回港时自动停。标题栏的「—」可收起冰舱，竖屏不挡船头。
- **仓库（真库存）**：回港两个按钮——「卸货结算」整舱换钱（鱼就没了）、「存入仓库」一条不卖全留着。
  仓库里有「一键出售」，也有「多选」打勾后「卖出选中」；点开一条还能单独卖。
  标本不能卖（先取下）。仓库容量与展示格随等级长：每级 +8 条，每 3 级 +2 个展示格
  （Lv.1 是 48 条 / 8 格）。任一条没做标本的鱼都能花钱做成标本，摆进展示栏，拖动换位。
- **成长**：捕鱼等级（新鱼种额外经验）+ 19 条成就（全部从统计现算）。

## 操作

| 输入 | 动作 |
|---|---|
| 左键按住 / 松开 | 蓄力 / 抛竿 |
| 咬钩时点一下 | 抬竿 |
| 搏斗时按住 | 收线 |
| 右键拖动、`A` / `D` | 环视（手机：先按住抛竿，另一指拖动） |
| 点甲板物件 | 冷藏箱、饵盒、水桶、缆绳、塑料筐…… |
| 冰舱面板「回港」/「挂机」 | 进港（卸货、卖鱼、买饵）/ 开关自动挂机 |
| 冰舱标题栏的「—」 | 收起冰舱；同一个角上的「冰舱 3/12」点一下放回来 |
| 钓获卡标题栏的「—」（竖屏） | 收起钓获卡；左下角「上鱼 鱼名」点一下还原 |
| `M` | 静音 |
| `Esc` | 关最上面一层界面 |

触屏设备（`pointer: coarse` / `hover: none`）会自动把文案换成「按住 / 两指」。
窗口右上角是关闭按钮，HUD 上的 `?` 随时打开操作说明。

## 快速开始

```bash
npm install
npm run dev        # http://localhost:5173
npm run build      # 产物在 dist/
npm run typecheck
```

Node 20+。`tools/fish-tex.py` 只在需要重新生成鱼贴图时用（Python 3 + numpy + Pillow）。

## 部署（GitHub Pages）

纯静态站点，`vite.config.ts` 里 `base: './'`，子路径部署不用改配置：
`https://<user>.github.io/<repo>/` 这种项目页、根域名页、Cloudflare Pages 都能直接跑。

1. 仓库 **Settings → Pages → Build and deployment → Source** 选 **GitHub Actions**（一次即可）；
2. 之后每次 push 到 `main`，`.github/workflows/pages.yml` 会 `npm ci → typecheck → build`，
   再把 `dist/` 发到 Pages。

也可以本地 `npm run build` 后把 `dist/` 丢进任意静态托管。

> 运行时资源不要写 `/fish/xxx.png` 这种根绝对路径——项目页在 `/<repo>/` 下面会 404。
> 统一走 `import.meta.env.BASE_URL`（见 `src/fish/fish.ts`、`src/ui/fishimg.ts`、`src/scene/sky.ts`）。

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
  scene/             海面、天空、船与甲板、甲板物件、冷藏箱特写、雨
  fish/              鱼的低模与贴图
  game/              存档经济、时间、昼夜关键帧、规格定价、成就
  ui/                HUD、码头/回港/饵盒/仓库/成就/关于、鱼图统一入口
  art/               程序化贴图（鱼皮、鳍、冰、水花……）
public/fish/         鱼侧视图源图 + tex/（3D 不透明）+ var/（UI 透明变体）
public/sky/          天空云层贴图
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
- **云层**：`public/sky/sky_clouds.png` 由 `tools/extract-sky-clouds.py` 从概念图抠出；
  雨天的阴云盖是 shader 里的 fbm，不占贴图。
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

常见 URL 参数（生产构建同样可用）：

| 参数 | 作用 |
|---|---|
| `?selftest=1` | 两轮自动钓鱼，结束时写入 `END cycles=2` |
| `?uidebug=1` | 关键面板矩形与过小按钮写进 `#ui-dbg` |
| `?hour=18.6` / `?weather=rain` | 摆到某个时刻 / 天气 |
| `?port=1` `?wh=1` `?achv=1` `?about=1` `?tackle=1` `?help=1` | 直接打开对应界面 |
| `?demo=hold&wh=1` | 预填冰舱/仓库，配合上面的窗口参数 |
| `?auto=1` | 出海 1.2 秒后自动开启挂机 |
| `?reset=1` | 先清档再加载（无头截图会复用 profile） |
| `?touch=1` | 强制触屏文案 |
| `?holdhide=1` | 开局收起冰舱 |
| `?demo=land&dbg=catch` | 直接上鱼并输出甩鱼动画进度/屏幕占比；加 `&catcht=0.45` 定格在某一秒 |
| `?fishgrid=石斑` | 把名字/科/目匹配的鱼铺成一屏，核对贴图与偏色（60 种里 4 种石斑鱼）；`?fishgrid=*` 铺全部 60 种 |

竖屏自检：

```bash
node tools/shot.mjs "http://localhost:5173/?uidebug=1&touch=1" shots/p.png 390 844 1 \
  "document.getElementById('ui-dbg').textContent"
```

## 许可

代码以 [MIT](LICENSE) 许可发布。游戏内鱼侧视图与界面素材为本项目自制；鱼种底表与代码分离，分类与学名按 CC BY 4.0 署名如下。

真实鱼种科普底表 `src/data/fish.zh.json` 的分类与学名数据来自：

- **GBIF Backbone Taxonomy** — GBIF Secretariat (2026). *GBIF Backbone Taxonomy*.
  https://doi.org/10.15468/39omei ，GBIF Species API（CC BY 4.0）；
- **WoRMS** — WoRMS Editorial Board (2026). *World Register of Marine Species*.
  https://www.marinespecies.org ，WoRMS REST API（CC BY 4.0）。

中文名、别名、分布、习性、特征、食用等说明文字为项目自写；如再引入第三方图片或数据，
请自行确认许可并在本文件注明。
