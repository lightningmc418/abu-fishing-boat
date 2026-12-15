import * as THREE from 'three';
import type { DayPhase, Weather } from '../game/time';

/**
 * 鱼种表：**程序化展开**，不是手写 1200 条。
 *
 * 需求是"几千条不同种类"，手写不可能，也维护不了。但鱼名不是乱码：
 * 中文鱼名基本是「修饰词 + 科属」——蓝鳍金枪鱼、赤点石斑、纹带鱼。
 * 所以这里只写 26 个**科**（含体型、价位、图库底图、基色），
 * 再用 54 个真实渔获里常见的修饰词组合出每个科的 48 个种，
 * 一共 1248 种。名字像真的，id 稳定（`f{科}-{序}`），存档能对上。
 *
 * 数值全部由 `hash(科, 序)` 决定：同一个 id 每次刷新都是同一条鱼，
 * 不会出现"读档后蓝鳍金枪鱼变成小杂鱼"。
 */

export type Rarity = '常见' | '少见' | '稀有' | '珍稀' | '传说';
export type SkinPattern = 'stripes' | 'bands' | 'spots' | 'marbled' | 'plain';
export type FishLayer = 'surface' | 'mid' | 'bottom';

export interface Species {
  id: string;
  name: string;
  alias: string;
  family: string;
  rarity: Rarity;
  /** 出现权重 */
  weight: number;
  /** kg */
  mass: [number, number];
  pricePerKg: number;
  strength: number;
  rate: number;
  traits: string[];
  color: string;
  belly: string;
  accent: string;
  fin: string;
  pattern: SkinPattern;
  /** 科的底图 key（public/fish/{base}.png） */
  base: string;
  /**
   * 贴图键：`{base}-{variant}`。
   *
   * 8 张底图 + 48 个种 → 同科的种原本**一模一样**（仓库里一屏同一条鱼，
   * 只有名字不同）。变体是离线的（tools/fish-tex.py 生成 6 套花纹/色调），
   * 3D 用 /fish/tex/{art}.png，列表用 /fish/var/{art}.png。
   */
  art: string;
  /** 0~5，对应底图的 6 个花纹/色调变体 */
  variant: number;
  /** 缩略图色相偏移（deg），让同底图的不同种再拉开一档 */
  hue: number;
  /** 缩略图饱和 / 亮度倍率 */
  sat: number;
  bri: number;
  /** 体长范围（cm），成鱼的 min~max；用来算单条鱼的 size 与价格 */
  len: [number, number];
  /** 活跃时段 */
  active: DayPhase[];
  /** 活跃天气 */
  wet: Weather[];
  layer: FishLayer;
  depth: number;
  xp: number;
}

export interface CatchInfo {
  species: Species;
  mass: number;
  bonus: number;
  value: number;
  /** 体长 cm（按体重与种的体长上限算，见 game/fishvalue.ts） */
  lenCm: number;
  /** 鱼龄（年） */
  ageY: number;
  /** 规格等级：幼鱼 / 合格 / 优级 / 特级 */
  grade: string;
}

const BASES = [
  'round-scad',
  'hairtail',
  'silver-pomfret',
  'king-mackerel',
  'red-snapper',
  'green-grouper',
  'yellowfin-tuna',
  'giant-grouper',
] as const;

/** 底图的大致色相，用来算缩略图的 hue-rotate */
const BASE_HUE: Record<string, number> = {
  'round-scad': 200,
  hairtail: 205,
  'silver-pomfret': 200,
  'king-mackerel': 200,
  'red-snapper': 8,
  'green-grouper': 95,
  'yellowfin-tuna': 210,
  'giant-grouper': 38,
};

interface Family {
  key: string;
  cn: string;
  alias: string;
  base: (typeof BASES)[number];
  color: string;
  belly: string;
  pattern: SkinPattern;
  /** 体重区间（log10 kg） */
  log: [number, number];
  /** 成鱼体长区间（cm） */
  len: [number, number];
  price: number;
  /** 力量区间 */
  str: [number, number];
  layer: FishLayer;
  traits: string[];
  /** 稀有度偏置：>1 更容易抽到稀有 */
  bias?: number;
}

const FAMILIES: Family[] = [
  { key: 'grouper', cn: '石斑', alias: '斑', base: 'green-grouper', color: '#6b7f62', belly: '#e9eee2', pattern: 'marbled', len: [55, 120], log: [-0.1, 1.3], price: 170, str: [2.4, 3.4], layer: 'bottom', traits: ['宴席', '钻礁', '贵价'], bias: 1.25 },
  { key: 'giant', cn: '龙趸', alias: '巨斑', base: 'giant-grouper', color: '#4a4438', belly: '#e6e0d2', pattern: 'spots', len: [140, 270], log: [1.0, 1.9], price: 430, str: [3.6, 4.8], layer: 'bottom', traits: ['招牌菜', '巨物', '稀缺'], bias: 4 },
  { key: 'snapper', cn: '笛鲷', alias: '红鱼', base: 'red-snapper', color: '#c4655c', belly: '#f7e6df', pattern: 'spots', len: [38, 80], log: [-0.4, 0.6], price: 110, str: [1.6, 2.4], layer: 'mid', traits: ['清蒸', '活鲜', '宴席'], bias: 1.15 },
  { key: 'porgy', cn: '鲷', alias: '鲷鱼', base: 'red-snapper', color: '#b98a86', belly: '#f6ece8', pattern: 'bands', len: [28, 55], log: [-0.5, 0.4], price: 78, str: [1.3, 2.0], layer: 'mid', traits: ['刺身级', '清蒸'] },
  { key: 'pomfret', cn: '鲳', alias: '白鲳', base: 'silver-pomfret', color: '#c9dae3', belly: '#f8fdff', pattern: 'plain', len: [25, 60], log: [-0.4, 0.5], price: 92, str: [1.4, 2.2], layer: 'mid', traits: ['刺身级', '宴席', '清蒸'], bias: 1.2 },
  { key: 'tuna', cn: '金枪鱼', alias: '吞拿', base: 'yellowfin-tuna', color: '#2f4c6b', belly: '#dce9f2', pattern: 'bands', len: [110, 230], log: [0.7, 1.9], price: 320, str: [3.2, 4.6], layer: 'mid', traits: ['刺身级', '高端', '持续冲刺'], bias: 3.4 },
  { key: 'mackerel', cn: '马鲛', alias: '鲅鱼', base: 'king-mackerel', color: '#4d7f96', belly: '#eaf6fa', pattern: 'stripes', len: [40, 90], log: [-0.1, 0.9], price: 66, str: [2.0, 2.8], layer: 'mid', traits: ['鱼丸', '香煎', '冲击力强'] },
  { key: 'trevally', cn: '鲹', alias: '巴浪', base: 'round-scad', color: '#5d8fa6', belly: '#e8f6fb', pattern: 'stripes', len: [25, 60], log: [-0.9, 0.1], price: 15, str: [0.8, 1.3], layer: 'surface', traits: ['易加工', '鱼糜', '饵料'] },
  { key: 'hairtail', cn: '带鱼', alias: '牙带', base: 'hairtail', color: '#b9cbd6', belly: '#f4fbfe', pattern: 'bands', len: [60, 150], log: [-0.5, 0.4], price: 33, str: [1.0, 1.5], layer: 'mid', traits: ['鲜食', '香煎', '易加工'] },
  { key: 'scomber', cn: '鲭', alias: '鲐鱼', base: 'round-scad', color: '#57788c', belly: '#e4f0f6', pattern: 'bands', len: [24, 45], log: [-0.7, 0.2], price: 19, str: [0.9, 1.4], layer: 'surface', traits: ['盐烤', '鱼糜', '饵料'] },
  { key: 'herring', cn: '鲱', alias: '青鳞', base: 'round-scad', color: '#7d9fb0', belly: '#eef8fc', pattern: 'plain', len: [18, 40], log: [-1.0, -0.2], price: 11, str: [0.6, 1.0], layer: 'surface', traits: ['鱼干', '饵料'] },
  { key: 'sardine', cn: '沙丁', alias: '沙丁鱼', base: 'round-scad', color: '#8fb0c0', belly: '#f2fafd', pattern: 'plain', len: [12, 26], log: [-1.3, -0.5], price: 8, str: [0.5, 0.9], layer: 'surface', traits: ['罐头', '饵料'] },
  { key: 'anchovy', cn: '鳀', alias: '海燕', base: 'hairtail', color: '#9fb9c6', belly: '#f4fcff', pattern: 'plain', len: [8, 18], log: [-1.5, -0.7], price: 7, str: [0.5, 0.8], layer: 'surface', traits: ['鱼露', '饵料'] },
  { key: 'seabass', cn: '海鲈', alias: '鲈鱼', base: 'king-mackerel', color: '#6d8798', belly: '#eef7fb', pattern: 'stripes', len: [40, 95], log: [-0.3, 0.8], price: 54, str: [1.8, 2.6], layer: 'mid', traits: ['清蒸', '路亚目标'] },
  { key: 'grunt', cn: '石鲈', alias: '头鲈', base: 'red-snapper', color: '#a8827a', belly: '#f2e9e4', pattern: 'stripes', len: [25, 50], log: [-0.6, 0.3], price: 42, str: [1.2, 1.8], layer: 'mid', traits: ['鲜食', '汤'], bias: 0.9 },
  { key: 'emperor', cn: '裸颊鲷', alias: '龙占', base: 'red-snapper', color: '#c08a6e', belly: '#f8ece1', pattern: 'bands', len: [30, 60], log: [-0.5, 0.5], price: 88, str: [1.6, 2.3], layer: 'bottom', traits: ['宴席', '刺身级'] },
  { key: 'goatfish', cn: '羊鱼', alias: '秋姑', base: 'red-snapper', color: '#cf8f74', belly: '#f9eee6', pattern: 'spots', len: [20, 45], log: [-0.7, 0.2], price: 58, str: [1.1, 1.7], layer: 'bottom', traits: ['汤', '鲜食'] },
  { key: 'threadfin', cn: '金线鱼', alias: '红杉', base: 'red-snapper', color: '#c47a72', belly: '#f8eae5', pattern: 'stripes', len: [20, 42], log: [-0.8, 0.1], price: 48, str: [1.0, 1.6], layer: 'bottom', traits: ['鱼丸', '鲜食'] },
  { key: 'parrot', cn: '鹦嘴鱼', alias: '鹦哥', base: 'green-grouper', color: '#4f8f86', belly: '#e6f6f1', pattern: 'marbled', len: [30, 70], log: [-0.3, 0.7], price: 72, str: [1.8, 2.6], layer: 'bottom', traits: ['礁区', '清蒸'] },
  { key: 'wrasse', cn: '隆头鱼', alias: '青衣', base: 'green-grouper', color: '#5d9070', belly: '#e8f5ec', pattern: 'marbled', len: [20, 50], log: [-0.7, 0.3], price: 64, str: [1.2, 2.0], layer: 'bottom', traits: ['礁区', '观赏', '清蒸'] },
  { key: 'puffer', cn: '河豚', alias: '气泡鱼', base: 'silver-pomfret', color: '#c9c3a4', belly: '#fbf8ec', pattern: 'spots', len: [25, 60], log: [-0.7, 0.4], price: 130, str: [1.4, 2.4], layer: 'bottom', traits: ['处理需持证', '贵价', '风险'], bias: 1.6 },
  { key: 'ray', cn: '鳐', alias: '老板鱼', base: 'silver-pomfret', color: '#a8a89a', belly: '#f4f4ea', pattern: 'spots', len: [50, 200], log: [-0.2, 0.9], price: 60, str: [2.4, 3.6], layer: 'bottom', traits: ['软骨', '炖', '大件'], bias: 1.1 },
  { key: 'shark', cn: '鲨', alias: '鲛', base: 'yellowfin-tuna', color: '#6a7b88', belly: '#eef4f7', pattern: 'plain', len: [120, 380], log: [0.6, 2.1], price: 90, str: [3.8, 5.2], layer: 'mid', traits: ['巨物', '危险', '放流'], bias: 2.6 },
  { key: 'eel', cn: '鳗', alias: '鳝', base: 'hairtail', color: '#66755c', belly: '#ecefe2', pattern: 'marbled', len: [40, 120], log: [-0.5, 0.6], price: 120, str: [1.8, 2.8], layer: 'bottom', traits: ['蒲烧', '贵价', '夜行'], bias: 1.3 },
  { key: 'cobia', cn: '军曹鱼', alias: '海鲡', base: 'king-mackerel', color: '#57808f', belly: '#e8f4f8', pattern: 'bands', len: [60, 180], log: [0.2, 1.3], price: 86, str: [3.0, 4.0], layer: 'mid', traits: ['鱼生', '巨物'] },
  { key: 'mullet', cn: '鲻', alias: '乌头', base: 'round-scad', color: '#8fa6b0', belly: '#f0f8fa', pattern: 'plain', len: [25, 60], log: [-0.5, 0.3], price: 26, str: [1.2, 1.8], layer: 'surface', traits: ['鱼籽', '香煎'] },
];

/** 修饰词：全部来自真实渔获名（蓝鳍/赤点/大眼/深海……），不含地名——
 *  这一版把地域设定整个去掉了，鱼名只描述鱼自己。 */
const PRE = [
  '蓝鳍', '黄鳍', '黑鳍', '长鳍', '短鳍', '大眼', '小眼', '尖头', '圆头', '大嘴',
  '厚唇', '细鳞', '粗鳞', '赤点', '蓝点', '黑斑', '白斑', '黄斑', '银线', '金线',
  '条纹', '网纹', '云纹', '星点', '月斑', '巨口', '短身', '长身', '细尾', '外海',
  '深海', '浅滩', '礁岩', '沙泥', '夜行', '晨昏', '暖水', '冷水', '红', '青',
  '银', '金', '灰', '褐', '紫', '白', '黑', '斑', '带', '双',
  '单', '宽体', '细体', '钝吻',
];

/** 稀有度：按权重抽，之后再乘科的偏置 */
const RARITY: { name: Rarity; w: number; mul: number }[] = [
  { name: '常见', w: 46, mul: 1.0 },
  { name: '少见', w: 27, mul: 1.12 },
  { name: '稀有', w: 16, mul: 1.3 },
  { name: '珍稀', w: 8, mul: 1.6 },
  { name: '传说', w: 3, mul: 2.1 },
];

const PHASES: DayPhase[] = ['dawn', 'day', 'dusk', 'night'];
const WETS: Weather[] = ['clear', 'cloudy', 'rain'];
const PATTERNS: SkinPattern[] = ['stripes', 'bands', 'spots', 'marbled', 'plain'];

/** 32 位确定性哈希：同一个 (科, 序, 盐) 永远同一个数 */
function h32(a: number, b: number, salt = 0): number {
  let x = (a * 374761393 + b * 668265263 + salt * 2246822519) | 0;
  x = (x ^ (x >>> 13)) * 1274126177;
  return ((x ^ (x >>> 16)) >>> 0) / 4294967295;
}

function hslShift(hex: string, dh: number, ds: number, dl: number): string {
  const c = new THREE.Color(hex);
  const hsl = { h: 0, s: 0, l: 0 };
  c.getHSL(hsl);
  c.setHSL(
    (hsl.h + dh + 1) % 1,
    THREE.MathUtils.clamp(hsl.s + ds, 0.02, 0.95),
    THREE.MathUtils.clamp(hsl.l + dl, 0.03, 0.96),
  );
  return '#' + c.getHexString();
}

const SPECIES: Species[] = [];
const BY_ID = new Map<string, Species>();
const VARIANT_COUNT = 48;

for (let fi = 0; fi < FAMILIES.length; fi++) {
  const f = FAMILIES[fi];
  for (let vi = 0; vi < VARIANT_COUNT; vi++) {
    const r = h32(fi, vi, 2) * 100;
    let acc = 0;
    let rar = RARITY[0];
    const biased = RARITY.map((x) => ({ ...x, w: x.w * (x.name === '常见' ? 1 : (f.bias ?? 1)) }));
    const tot = biased.reduce((s, x) => s + x.w, 0);
    for (const x of biased) {
      acc += (x.w / tot) * 100;
      if (r <= acc) {
        rar = x;
        break;
      }
    }

    const lo = Math.pow(10, f.log[0] + (h32(fi, vi, 3) - 0.5) * 0.35);
    const hi = Math.pow(10, f.log[1] + (h32(fi, vi, 4) - 0.5) * 0.3);
    const mass: [number, number] = [
      Math.max(0.03, Math.min(lo, hi) * rar.mul),
      Math.max(Math.min(lo, hi) * 1.25, Math.max(lo, hi) * rar.mul),
    ];

    const price = Math.round(
      f.price * (0.72 + h32(fi, vi, 5) * 0.66) * rar.mul * (0.88 + (mass[1] / Math.max(0.1, mass[0])) * 0.02),
    );
    const color = hslShift(f.color, (h32(fi, vi, 6) - 0.5) * 0.09, (h32(fi, vi, 7) - 0.5) * 0.12, (h32(fi, vi, 8) - 0.5) * 0.14);
    const belly = hslShift(f.belly, (h32(fi, vi, 9) - 0.5) * 0.05, 0, (h32(fi, vi, 10) - 0.5) * 0.06);
    const accent = hslShift(color, 0, 0.05, -0.22);
    const fin = hslShift(color, 0, 0.08, -0.1);

    /* 名字：每科一个起始修饰词，按序取，保证 48 个种**不重名**。
     * 直接用哈希取的话，48 次从 54 个词里抽必然撞车（同一科里两条
     * "蓝鳍石斑"）。取不到就以族名首字开头会读成"斑石斑"，顺延一个。 */
    const offset = Math.floor(h32(fi, 99, 1) * PRE.length);
    let pi = (offset + vi) % PRE.length;
    for (let g = 0; g < 8 && PRE[pi].endsWith(f.cn[0]); g++) pi = (pi + 1) % PRE.length;
    const name = PRE[pi] + f.cn;

    // 活跃时段：一条鱼挑 1~2 个时段；底层鱼更偏夜，表层鱼更偏晨昏
    const active: DayPhase[] = [PHASES[Math.floor(h32(fi, vi, 11) * 4)]];
    if (h32(fi, vi, 12) > 0.45) {
      const p2 = PHASES[Math.floor(h32(fi, vi, 13) * 4)];
      active.push(active.includes(p2) ? PHASES[(PHASES.indexOf(p2) + 2) % 4] : p2);
    }
    if (f.layer === 'bottom' && h32(fi, vi, 14) > 0.55 && !active.includes('night')) active.push('night');
    if (f.layer === 'surface' && h32(fi, vi, 15) > 0.5 && !active.includes('dawn')) active.push('dawn');

    const wet: Weather[] = [WETS[Math.floor(h32(fi, vi, 16) * 3)]];
    if (h32(fi, vi, 17) > 0.55) {
      const w2 = WETS[(WETS.indexOf(wet[0]) + 1 + Math.floor(h32(fi, vi, 18) * 2)) % 3];
      if (!wet.includes(w2)) wet.push(w2);
    }

    const pattern = h32(fi, vi, 19) > 0.78 ? PATTERNS[Math.floor(h32(fi, vi, 20) * 5)] : f.pattern;
    const spColor = new THREE.Color(color);
    const hsl = { h: 0, s: 0, l: 0 };
    spColor.getHSL(hsl);
    /* 贴图变体：同科的种按 (科, 序) 均匀分到 6 套花纹上。
     * 用 `(vi + fi) % 6` 而不是 hash：hash 会撞（48 次分 6 组必然不均），
     * 而均匀轮转能保证一屏 12 条里不会出现两张相同的图。 */
    const variant = (vi + fi) % 6;
    const art = `${f.base}-${variant}`;
    // 色相：从"种色 vs 底图基色"的差算，夹在 ±70° 内——
    // 再大就成荧光鱼了；4 个底图共用的科也能靠这一档拉开
    /* 再加一段 ±24° 的哈希偏色：科色只差 ±0.09 HSL，落到同一个变体上的
     * 8 个种会撞成一个颜色（"48 种石斑看着像 6 种"）。这一段让同变体
     * 的种也能分开，合计夹在 ±85° 内，仍不会漂成荧光鱼。 */
    const hue = Math.round(
      THREE.MathUtils.clamp(
        ((hsl.h * 360 - (BASE_HUE[f.base] ?? 200) + 540) % 360 - 180) * 1.25 + (h32(fi, vi, 35) - 0.5) * 48,
        -85,
        85,
      ),
    );
    const sat = 0.90 + h32(fi, vi, 32) * 0.42;
    const bri = 0.90 + h32(fi, vi, 33) * 0.20;
    const lenMax = f.len[0] + (f.len[1] - f.len[0]) * h32(fi, vi, 31);
    const lenMin = lenMax * (0.42 + h32(fi, vi, 34) * 0.16);

    const sp: Species = {
      id: `f${fi}-${vi}`,
      name,
      alias: f.alias,
      family: f.cn,
      rarity: rar.name,
      // 常见种里再分"常客 / 路人"：0.35~2.95 倍的偏斜（平方分布），
      // 让十来种常见鱼占掉大部分渔获——"一般捕到的都是常见的几种"
      weight: Math.round(
        (120 / rar.mul + (f.bias ?? 1) * 10) *
          (rar.name === '常见' ? 0.35 + Math.pow(h32(fi, vi, 41), 1.9) * 2.6 : 1),
      ),
      mass,
      pricePerKg: price,
      strength: f.str[0] + (f.str[1] - f.str[0]) * h32(fi, vi, 21) + (rar.mul - 1) * 0.5,
      rate: 0.9 + h32(fi, vi, 22) * 0.8,
      traits: f.traits.slice(0, 2).concat(rar.name === '传说' ? ['传说渔获'] : []),
      color,
      belly,
      accent,
      fin,
      pattern,
      base: f.base,
      art,
      variant,
      hue,
      sat,
      bri,
      len: [Math.round(lenMin), Math.round(lenMax)],
      active,
      wet,
      layer: f.layer,
      depth: f.layer === 'bottom' ? 4 + h32(fi, vi, 23) * 8 : f.layer === 'surface' ? 0.4 : 1.5 + h32(fi, vi, 24) * 3,
      xp: Math.round(6 + Math.log10(1 + mass[1]) * 18 + rar.mul * 8),
    };
    SPECIES.push(sp);
    BY_ID.set(sp.id, sp);
  }
}

export { SPECIES };

export function speciesById(id: string): Species | undefined {
  return BY_ID.get(id);
}

/** 兼容旧调用：拿不到就退到第一条 */
export function speciesOr(id: string, fallback: Species = SPECIES[0]): Species {
  return BY_ID.get(id) ?? fallback;
}

export const BASE_SKINS = BASES;

/** 贴图变体数：与 tools/fish-tex.py 的 VARIANTS 长度必须一致 */
export const FISH_VARIANTS = 6;

export interface PickEnv {
  phase: DayPhase;
  weather: Weather;
  /** 饵的泳层（不传 = 不限） */
  layer?: FishLayer;
  /** 饵的大个体偏好 / 稀有偏好 */
  bigMul?: number;
  rareMul?: number;
  level?: number;
}

/**
 * 抽鱼：权重 = 基础权重 × 时段 × 天气 × 泳层 × 等级。
 * 所有倍率都乘在同一张表上再归一化，不是"先抽再改判"——
 * 后者会让稀有鱼在补偿时集中出现，手感像保底。
 */
/** 稀有度掉率系数：按 rank（0 常见 … 4 传说）乘在抽鱼权重上 */
const RARITY_DROP = [1, 0.55, 0.2, 0.10, 0.06];

export function pickSpecies(rng: () => number = Math.random, env?: PickEnv): Species {
  const n = SPECIES.length;
  const w = new Array<number>(n);
  let total = 0;
  const phase = env?.phase ?? 'day';
  const weather = env?.weather ?? 'clear';
  const lv = env?.level ?? 1;
  const rareBoost = 1 + Math.min(1.2, lv * 0.015) + (env?.rareMul ?? 1) - 1;
  for (let i = 0; i < n; i++) {
    const s = SPECIES[i];
    let m = s.active.includes(phase) ? 2.5 : 0.5;
    m *= s.wet.includes(weather) ? 1.9 : 0.82;
    if (env?.layer) m *= s.layer === env.layer ? 1.6 : 0.72;
    const rank = s.rarity === '常见' ? 0 : s.rarity === '少见' ? 1 : s.rarity === '稀有' ? 2 : s.rarity === '珍稀' ? 3 : 4;
    if (rank >= 2) m *= rareBoost;
    // 稀有度分档：常见压倒多数，越往上越难出。
    // 之前只靠"每科偏置 + 等级加成"拉不开——实测常见只占 44%、
    // 传说 2.65%，河里钓两条就有一条稀货。现在直接乘在权重上：
    // 常见 1 / 少见 0.55 / 稀有 0.2 / 珍稀 0.10 / 传说 0.06。
    m *= RARITY_DROP[rank];
    m *= (s.mass[1] >= 3 ? 1 : 0.55) * (env?.bigMul ?? 1);
    w[i] = Math.max(1e-4, s.weight * m);
    total += w[i];
  }
  let r = rng() * total;
  for (let i = 0; i < n; i++) {
    r -= w[i];
    if (r <= 0) return SPECIES[i];
  }
  return SPECIES[n - 1];
}

const RANK: Record<Rarity, number> = { 常见: 0, 少见: 1, 稀有: 2, 珍稀: 3, 传说: 4 };

export function rarityRank(r: Rarity): number {
  return RANK[r];
}
