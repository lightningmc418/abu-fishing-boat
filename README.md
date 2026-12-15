# 阿布的渔船

第一人称渔船钓鱼 + 轻经营。低多边形海面、Win7 Aero 玻璃界面，鱼与鱼饵全部由种子程序化展开：
**1248 种鱼、288 种饵、一日 15 分钟的昼夜与天气**。钓上来的鱼进冰舱，回港可以卸货换钱，
也可以整舱存进仓库留着以后卖；花点钱还能做成标本摆上展示栏。

three.js · TypeScript · Vite · 7.css。纯前端，无后端、无账号、无网络请求（除静态资源）。

![甲板](docs/screenshots/deck.jpg)

| 仓库与标本 | 回港 | 夜航 |
|---|---|---|
| ![仓库](docs/screenshots/warehouse.jpg) | ![回港](docs/screenshots/port.jpg) | ![夜航](docs/screenshots/night.jpg) |

竖屏（390×844，`tools/portrait-test.html` 实测）：

<img src="docs/screenshots/portrait.jpg" width="300" alt="竖屏" />

---

## 玩法

- **钓鱼手感**：按住左键蓄力 → 松手抛竿 → 咬钩点一下抬竿 → 搏斗时按住收线，
  在张力区间里走线（绿=收得动、黄=空转、红=快断）。线会真的从卷线器里出去、绕回线杯。
- **一套时间**：一天 15 分钟。晨、昼、昏、夜各有天色、日月、活跃鱼种与鱼价；
  天气是按马尔可夫链走的晴 → 多云 → 阵雨；阵雨天换成压低的灰云盖（fbm 云底、约 98% 覆盖，
  不再是晴天那几朵碎云），雾更近、浪更碎。
- **鱼**：26 科 × 48 种 = 1248 种。每条鱼的体重、体长、鱼龄、稀有度、花纹、活跃时段与天气
  都由 `hash(科, 序)` 决定，读档不会变种。体长/鱼龄/规格还会影响成交价。
- **饵**：12 类 × 24 规格 = 288 种，四个倍率（等口/咬钩窗口/大个体/稀有）真实参与抽鱼。
  **一次出海只能带 4 种**；海上点饵盒只是在这 4 只之间轮换，换哪 4 只要回港配。
- **仓库（真库存）**：回港两个按钮——「卸货结算」整舱换钱（鱼就没了）、「存入仓库」一条不卖全留着。
  仓库里有「一键出售」、也有「多选」打勾后「卖出选中」；点开一条还能单独卖。
  标本不能卖（先取下）。仓库容量与展示格随等级长：每级 +8 条，每 3 级 +2 个展示格（Lv.1 是 48 条 / 8 格）。
  任一条没做标本的鱼都能花钱做成标本，摆进展示栏，拖动换位。
- **竿稍挂机**：点竿稍那颗「挂机」把竿架上去，自动抛竿/抬竿/收线。比手钓慢（等口 ×1.9、收线半速）、
  每竿约三成跑鱼、稀有鱼权重只有 0.35 倍，但可以一边看海一边等。再点一下取下。
- **掉率**：常见 74% / 少见 20% / 稀有 4.8% / 珍稀 1% / 传说 0.2%（实测 6 万次）；
  同一鱼种可以反复钓到，只有首次新种多给 60% 经验。
- **成长**：捕鱼等级（新鱼种额外经验）+ 19 条成就（全部从统计现算）。

## 快速开始

```bash
npm install
npm run dev        # http://localhost:5173
npm run build      # 产物在 dist/
npm run typecheck
```

Node 20+。`tools/fish-tex.py` 只在需要重新生成鱼贴图时用（Python 3 + numpy + Pillow）。

## 部署（GitHub Pages）

纯静态站点，`vite.config.ts` 里 `base: './'`，所以**子路径部署不用改配置**：
`https://<user>.github.io/<repo>/` 这种项目页、根域名页、Cloudflare Pages 都能直接跑。

1. 把仓库推上去（`dist/` 在 `.gitignore` 里，不需要提交产物）；
2. 仓库 **Settings → Pages → Build and deployment → Source** 选 **GitHub Actions**；
3. 之后每次 push 到 `main`，`.github/workflows/pages.yml` 会 `npm ci → typecheck → build`，
   再把 `dist/` 发到 Pages。首次跑完约 1~2 分钟，地址在 Actions 的 deploy 步骤里。

不想用 Actions，也可以本地 `npm run build` 后把 `dist/` 里的东西丢进 `gh-pages` 分支
（同样能跑，因为没有根绝对路径）。

> 代码里**不要**再写 `/fish/xxx.png` 这种根绝对路径——项目页在 `/<repo>/` 下面，
> 根绝对的会 404。运行时资源统一走 `import.meta.env.BASE_URL`（见 `src/fish/fish.ts`、
> `src/ui/fishimg.ts`、`src/scene/sky.ts`）。

竖屏自检（`npm run dev` 之后）：

- 肉眼看：`http://localhost:5173/tools/portrait-test.html`（390×844 的 iframe）；
- 量尺寸：`node tools/shot.mjs "http://localhost:5173/?uidebug=1&touch=1" shots/p.png 390 844 1 "document.getElementById('ui-dbg').textContent"`
  ——CDP 直接改视口并开触摸模拟。无头窗口本身最小约 492px，`--window-size=390,844` 量不到手机宽度。

## 操作

| 输入 | 动作 |
|---|---|
| 左键按住 / 松开 | 蓄力 / 抛竿 |
| 咬钩时点一下 | 抬竿 |
| 搏斗时按住 | 收线 |
| 右键拖动、`A` / `D` | 环视（手机：先按住抛竿，另一指拖动） |
| 点甲板物件 | 冷藏箱、饵盒、水桶、缆绳、塑料筐…… |
| 冰舱标题栏的「—」 | 收起冰舱（竖屏下它正好挡船头），同一个角上的「冰舱 3/12」点一下放回来 |
| `M` | 静音 |
| `Esc` | 关最上面一层界面 |

触屏设备（`pointer: coarse` / `hover: none`）会自动把文案换成"按住 / 两指"：
底部提示、HUD 提示、主页脚注、帮助窗与关于里的操作说明都是。底部提示本身是
一条 7.css 状态栏（桌面居中三段，竖屏贴屏幕底拉满），不是另画的一层玻璃。

关闭窗口只有**右上角那个 ×**（7.css 原生，22px 高，贴着上边框、右侧留一条玻璃边）；
底部状态栏只显示状态，不再放重复的「关闭 / 合上…」。回港底栏的「成就 / 收工 / 出港」
是动作，不是关闭。HUD 主面板的 `?` 随时打开操作说明。

## 内容规模

| 项 | 数量 | 来源 |
|---|---|---|
| 鱼种 | 1248（26 科 × 48） | `src/fishing/species.ts` 程序化展开 |
| 鱼饵 | 288（12 类 × 24 规格） | `src/fishing/lures.ts` |
| 成就 | 19 | `src/game/achievements.ts` |
| 鱼贴图 | 8 底图 × 6 变体 = 48 键 | `tools/fish-tex.py` |
| 展示栏 | 8 格 | `SHELF_SLOTS` |
| 仓库 | 48 条起，每级 +8（Lv.7 = 96、Lv.15 = 160） | `logCapFor(level)` |

## 项目结构

```
src/
  main.ts            入口：场景、主循环、输入、调试参数
  fishing/           钓鱼状态机、竿/卷线器模型、鱼种表、鱼饵表
  scene/             海面、天空、船与甲板、甲板物件、冷藏箱特写、雨
  fish/              鱼的低模与贴图
  game/              存档经济、时间、昼夜关键帧、规格定价、成就
  ui/                HUD、码头/回港/饵盒/仓库/成就/关于、鱼图统一入口
  art/               程序化贴图（鱼皮、鳍、冰、水花……）
public/fish/         鱼侧视图源图 + tex/（3D 不透明）+ var/（UI 透明变体）
tools/
  fish-tex.py        生成 48 个贴图键（花纹/色调变体）
  portrait-test.html 390×844 竖屏自检（iframe）
  caption-ref.html   7.css 原生窗口基准（量标题栏按钮离窗框多远）
  shot.mjs           无头截图 + 读 `?uidebug=1` 矩形（CDP，可设手机视口/触摸）
docs/                设计与验收文档
```

## 素材与生成

- **鱼贴图**：`public/fish/*.png` 是 8 张侧视图源图，`python tools/fish-tex.py` 生成
  `tex/{base}-{0..5}.png`（不透明，3D 的 x/y 投影采样）与 `var/{base}-{0..5}.png`（透明，列表缩略图）。
  变体 = 色相/饱和/明度 + 竖纹/斜纹/浅斑/云纹。换鱼图只要替换源图再跑脚本。
- 代码里所有鱼图都走 `src/ui/fishimg.ts`，不要在别处拼 URL。
- 鱼名/数值不手写：`species.ts` 只写 26 个科与 54 个修饰词，其余由确定性哈希生成。

## 调试参数

开发时挂 URL 参数（生产构建同样可用，方便排错）：

| 参数 | 作用 |
|---|---|
| `?selftest=1` | 两轮自动钓鱼，结束时页面写入 `END cycles=2` |
| `?uidebug=1` | 把关键面板矩形与过小按钮写进 `#ui-dbg`（竖屏回归用） |
| `?hour=18.6` / `?weather=rain` | 摆到某个时刻 / 天气 |
| `?demo=0\|hold\|land\|fight\|bite` | 跳过主页 / 预填仓库 / 直接上鱼 / 搏斗 / 咬钩 |
| `?port=1` `?wh=1` `?achv=1` `?about=1` `?tackle=1` | 直接打开对应界面 |
| `?whpick=2` `?makespec=2` `?shelfmove=0,1` | 仓库详情 / 制作标本 / 展示栏换位 |
| `?reset=1` | 先清档再加载（无头截图会复用浏览器 profile，不清就叠着上一次的数据） |
| `?auto=1` | 出海 1.2 秒后自动把竿挂上（验证挂机） |
| `?inspect=1` `?pourhold=1` | 冷藏箱特写 / 定住倒水 |
| `?act=tackle&repeat=3` | 连点饵盒（验证 4 只轮换） |
| `?fishgrid=石斑` | 铺一屏该科 48 个种，查重 |
| `?cash=3000` `?buyLures=4` | 给钱 / 买当日饵 |
| `?touch=1` | 强制触屏文案（无头浏览器报的是 fine，测竖屏文案用） |
| `?holdhide=1` | 开局就把冰舱收起，看还原按钮的位置 |
| `?dbg=deck\|rod` | 甲板或竿的数值写进 DOM |

## 自检

```bash
npm run typecheck
npm run build
# dev server 起后：
curl -s "http://localhost:5173/?selftest=1" # 或在浏览器里看页面文本 / 控制台
```

自检会跑：抛竿 → 等口 → 抬竿 → 搏斗 → 上鱼 → 收线两轮，最后写入 `END cycles=2`；
期间不抛异常、不出现 shader 编译错误即算通过。UI 与竖屏清单见 `docs/验收清单.md`。

## 许可

代码 MIT，见 [LICENSE](LICENSE)。
游戏内鱼侧视图为本项目素材（`public/fish`）；如果替换为第三方图片，请自行确认其许可并在本文件注明。
