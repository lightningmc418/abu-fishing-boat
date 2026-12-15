import * as THREE from 'three';
import type { DayPhase, Weather } from '../game/time';
import zhRaw from '../data/fish.zh.json';

/**
 * 鱼种表：**60 种真实中国近海 / 淡水鱼**，数据来自 `src/data/fish.zh.json`。
 *
 * 与上一版（26 科 × 48 变体 = 1248 种程序化鱼）的区别：
 *   - 名字 / 别名 / 学名 / 目科 / 分布 / 习性 / 特征 / 食用 / 稀有度 / 活跃时段 /
 *     天气 / 泳层 / 体长 / 体重，全部来自真实鱼种底表；
 *   - 分类主干与来源 id 取 GBIF Species API、WoRMS REST（均为 CC BY 4.0），
 *     中文科普短句为本项目自写；
 *   - 底表里没有"画风"字段：8 张侧视图底图 × 6 套花纹/色调变体共 48 个贴图键，
 *     这里用 `LOOK` 表给每种鱼指定底图形状、主体颜色、估价和标签，
 *     色相偏移 / 饱和度 / 亮度由主体颜色与底图基色自动算，不再手调每一条；
 *   - 数值由 `(种, 体重)` 确定性算出：读档、重算都是同一条鱼。
 *
 * 旧存档里的鱼 id 是 `f{科}-{序}`：`resolveSpecies()` 会给它们一个确定性的
 * 新种映射，`economy.load()` 在迁移时把条目改写到新种。
 */

export type Rarity = '常见' | '少见' | '稀有' | '珍稀' | '传说';
export type SkinPattern = 'stripes' | 'bands' | 'spots' | 'marbled' | 'plain';
export type FishLayer = 'surface' | 'mid' | 'bottom';

export interface Species {
  id: string;
  name: string;
  alias: string;
  /** 科（中文），行情板按它去重 */
  family: string;
  rarity: Rarity;
  /** 出现权重 */
  weight: number;
  /** kg（成体范围，已把底表里几克的饵料鱼抬到游戏可显示的下限） */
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
   * 60 种鱼不可能一种一张照片：8 张底图 × 6 套花纹/色调变体 = 48 个贴图键，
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

  /* ---- 真实鱼种科普字段（GBIF / WoRMS 分类 + 项目自写短句） ---- */
  latin: string;
  authority: string;
  /** 目（中文） */
  order: string;
  distribution: string;
  habit: string;
  feature: string;
  use: string;
  /** 分类数据来源 id（透明许可与核对用；0 表示未取到） */
  sources: { gbif: number; worms: number };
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
type BaseKey = (typeof BASES)[number];

/** 底图的大致色相，用来算缩略图的 hue-rotate */
const BASE_HUE: Record<BaseKey, number> = {
  'round-scad': 200,
  hairtail: 205,
  'silver-pomfret': 200,
  'king-mackerel': 200,
  'red-snapper': 8,
  'green-grouper': 95,
  'yellowfin-tuna': 210,
  'giant-grouper': 38,
};

/** 底图对应的默认花纹（有照片贴图时只作后备） */
const BASE_PATTERN: Record<BaseKey, SkinPattern> = {
  'round-scad': 'plain',
  hairtail: 'plain',
  'silver-pomfret': 'plain',
  'king-mackerel': 'bands',
  'red-snapper': 'plain',
  'green-grouper': 'spots',
  'yellowfin-tuna': 'bands',
  'giant-grouper': 'spots',
};

interface ZhEntry {
  key: string;
  name: string;
  alias: string;
  latin: string;
  authority?: string;
  classification: {
    order: string;
    family: string;
    genus: string;
    orderLatin?: string;
    familyLatin?: string;
    genusLatin?: string;
  };
  lengthCm: [number, number];
  weightKg: [number, number];
  rarity: Rarity;
  active: DayPhase[];
  weather: Weather[];
  layer: FishLayer;
  distribution: string;
  habit: string;
  feature: string;
  use: string;
  sources?: { gbif?: number | null; worms?: number | null };
}

/** 底表里每种鱼的**玩法画风**：形状底图、主体颜色、估价、标签、力量/频率/权重系数 */
interface Look {
  base: BaseKey;
  /** 主体颜色（3D tint、卡片与仓库的染色；缩略图偏色也从它反算） */
  color: string;
  /** 估价 元/kg */
  price: number;
  /** 钓获卡 / 详情标签 */
  tags: string[];
  /** 力量系数（× 体重换算的基础力量；金枪、巨物偏高） */
  pow?: number;
  /** 挣扎频率系数（洄游/掠食鱼偏高，底栖鱼偏低） */
  rate?: number;
  /** 抽鱼权重系数（同稀有度内再调常见度） */
  wt?: number;
}

const LOOK: Record<string, Look> = {
  /* ---- 石首鱼科 / 鲳科 / 带鱼科 / 鲭科 / 鲹科 ---- */
  'larimichthys-crocea': { base: 'red-snapper', color: '#d6a63e', price: 160, tags: ['清蒸', '宴席', '传统海产'] },
  'larimichthys-polyactis': { base: 'red-snapper', color: '#cfa650', price: 85, tags: ['香煎', '鲜食', '黄鱼鲞'] },
  'pampus-argenteus': { base: 'silver-pomfret', color: '#d0dde3', price: 120, tags: ['清蒸', '刺少', '宴席'] },
  'trichiurus-lepturus': { base: 'hairtail', color: '#c3d3dd', price: 46, tags: ['干煎', '鲜食', '夜行'] },
  'scomberomorus-niphonius': { base: 'king-mackerel', color: '#44728f', price: 62, tags: ['鲅鱼饺子', '香煎', '洄游'], pow: 1.1, rate: 1.1 },
  'scomber-japonicus': { base: 'round-scad', color: '#3f7891', price: 26, tags: ['盐烤', '醋渍', '集群'], rate: 1.05 },
  'decapterus-maruadsi': { base: 'round-scad', color: '#6f9ab5', price: 20, tags: ['干煎', '鱼丸', '集群'], rate: 1.05, wt: 1.15 },
  /* ---- 鲷科 / 鮨科 ---- */
  'pagrus-major': { base: 'red-snapper', color: '#d0645c', price: 150, tags: ['清蒸', '刺身', '宴席'], pow: 1.05 },
  'acanthopagrus-schlegelii': { base: 'green-grouper', color: '#55615c', price: 88, tags: ['清蒸', '红烧', '海钓'], pow: 1.0 },
  'acanthopagrus-latus': { base: 'silver-pomfret', color: '#c8bb93', price: 70, tags: ['清蒸', '香煎', '河口'] },
  'epinephelus-akaara': { base: 'green-grouper', color: '#b9553f', price: 160, tags: ['清蒸', '宴席', '礁区'] },
  'epinephelus-awoara': { base: 'green-grouper', color: '#6d7f6a', price: 110, tags: ['清蒸', '鲜食', '礁区'] },
  'epinephelus-coioides': { base: 'green-grouper', color: '#8a7a5e', price: 180, tags: ['清蒸', '煲汤', '礁区'], pow: 1.1 },
  'epinephelus-lanceolatus': { base: 'giant-grouper', color: '#6a5a45', price: 360, tags: ['巨物', '清蒸', '宴席'], pow: 1.2, wt: 0.8 },
  /* ---- 花鲈科 / 鳜科 / 鲤科 ---- */
  'lateolabrax-maculatus': { base: 'king-mackerel', color: '#7b93a1', price: 72, tags: ['清蒸', '路亚目标', '河口'], rate: 1.05 },
  'siniperca-chuatsi': { base: 'silver-pomfret', color: '#b9a65f', price: 190, tags: ['臭鳜鱼', '清蒸', '淡水'], pow: 0.95 },
  'cyprinus-carpio': { base: 'green-grouper', color: '#b9823f', price: 22, tags: ['红烧', '糖醋', '淡水'] },
  'carassius-auratus': { base: 'silver-pomfret', color: '#a9a58e', price: 32, tags: ['煮汤', '红烧', '淡水'] },
  'ctenopharyngodon-idella': { base: 'king-mackerel', color: '#7f9a6b', price: 20, tags: ['水煮鱼', '酸菜鱼', '淡水'] },
  'hypophthalmichthys-molitrix': { base: 'silver-pomfret', color: '#cdd7dc', price: 14, tags: ['鱼头汤', '滤食', '淡水'] },
  'hypophthalmichthys-nobilis': { base: 'silver-pomfret', color: '#8f9ba1', price: 24, tags: ['剁椒鱼头', '煮汤', '淡水'], pow: 1.05 },
  'mylopharyngodon-piceus': { base: 'king-mackerel', color: '#4c5c63', price: 40, tags: ['红烧', '熏鱼', '淡水'], pow: 1.1 },
  'megalobrama-amblycephala': { base: 'silver-pomfret', color: '#b6bec0', price: 45, tags: ['清蒸', '武昌鱼', '淡水'] },
  'culter-alburnus': { base: 'king-mackerel', color: '#d2d9dc', price: 75, tags: ['清蒸', '干煎', '路亚目标'], rate: 1.15 },
  'parabramis-pekinensis': { base: 'silver-pomfret', color: '#c2c9c8', price: 26, tags: ['清蒸', '红烧', '淡水'] },
  'squaliobarbus-curriculus': { base: 'king-mackerel', color: '#9aa892', price: 30, tags: ['清蒸', '煮汤', '淡水'] },
  /* ---- 鲇形目 / 鳅科 / 合鳃鱼科 / 鳗鲡科 ---- */
  'tachysurus-fulvidraco': { base: 'green-grouper', color: '#c2a251', price: 48, tags: ['煮汤', '红烧', '夜行'], wt: 1.1 },
  'silurus-asotus': { base: 'green-grouper', color: '#6b6a5d', price: 22, tags: ['炖煮', '红烧', '夜行'], wt: 1.05 },
  'misgurnus-anguillicaudatus': { base: 'hairtail', color: '#8a7a55', price: 55, tags: ['红烧', '煮汤', '淡水'], wt: 1.05 },
  'monopterus-albus': { base: 'hairtail', color: '#b78a3e', price: 95, tags: ['鳝丝', '红烧', '夜行'], wt: 0.95 },
  'anguilla-japonica': { base: 'hairtail', color: '#5f7a86', price: 260, tags: ['蒲烧', '清蒸', '洄游'], pow: 1.15, rate: 1.1 },
  'anguilla-marmorata': { base: 'hairtail', color: '#b0905a', price: 420, tags: ['放流', '洄游', '夜行'], pow: 1.2, rate: 1.1, wt: 0.85 },
  /* ---- 鳕科 / 鲻科 / 鲽形目 / 鲀形目 ---- */
  'gadus-macrocephalus': { base: 'king-mackerel', color: '#8d8a7c', price: 56, tags: ['香煎', '鱼排', '冷水'], wt: 0.9 },
  'mugil-cephalus': { base: 'king-mackerel', color: '#8899a0', price: 32, tags: ['香煎', '鱼丸', '河口'] },
  'planiliza-haematocheila': { base: 'king-mackerel', color: '#a2afb2', price: 26, tags: ['红烧', '香煎', '河口'], wt: 1.1 },
  'paralichthys-olivaceus': { base: 'silver-pomfret', color: '#9a8468', price: 115, tags: ['清蒸', '红烧', '底栖'], wt: 0.9 },
  'cynoglossus-semilaevis': { base: 'silver-pomfret', color: '#b29f82', price: 210, tags: ['清蒸', '刺少', '底栖'], wt: 0.85 },
  'takifugu-rubripes': { base: 'silver-pomfret', color: '#6f7672', price: 130, tags: ['需专业处理', '河豚', '底栖'], wt: 0.85 },
  'thamnaconus-modestus': { base: 'silver-pomfret', color: '#8f9c83', price: 30, tags: ['干煎', '香烤', '剥皮鱼'], wt: 1.05 },
  /* ---- 鲭科（金枪鱼、鲣）/ 鲱科 / 鳀科 ---- */
  'thunnus-albacares': { base: 'yellowfin-tuna', color: '#2f5d82', price: 180, tags: ['刺身', '鱼排', '洄游'], pow: 1.25, rate: 1.15, wt: 0.85 },
  'thunnus-orientalis': { base: 'yellowfin-tuna', color: '#264766', price: 520, tags: ['刺身', '寿司', '巨物'], pow: 1.35, rate: 1.1, wt: 0.75 },
  'katsuwonus-pelamis': { base: 'king-mackerel', color: '#3d6d86', price: 38, tags: ['鲣节', '罐头', '集群'], pow: 1.1, rate: 1.15 },
  'sardinops-sagax': { base: 'round-scad', color: '#6f97ad', price: 16, tags: ['盐烤', '罐头', '集群'], wt: 1.2 },
  'engraulis-japonicus': { base: 'round-scad', color: '#9eb4c2', price: 46, tags: ['鱼露', '鱼干', '饵料'], wt: 1.2 },
  'setipinna-taty': { base: 'round-scad', color: '#c9c08f', price: 24, tags: ['香煎', '鱼干', '近海'], wt: 1.15 },
  'coilia-nasus': { base: 'hairtail', color: '#d5dde1', price: 240, tags: ['清蒸', '刀鱼', '洄游'], wt: 0.8, rate: 1.05 },
  'plecoglossus-altivelis': { base: 'round-scad', color: '#a7a46a', price: 180, tags: ['盐烤', '香鱼', '溪河'], wt: 0.8 },
  'protosalanx-hyalocranius': { base: 'hairtail', color: '#e3e9ec', price: 120, tags: ['银鱼炒蛋', '煮汤', '淡水'], wt: 0.9 },
  'elopichthys-bambusa': { base: 'king-mackerel', color: '#b39d5f', price: 65, tags: ['路亚目标', '凶猛', '巨物'], pow: 1.2, rate: 1.15, wt: 0.9 },
  'trachidermus-fasciatus': { base: 'green-grouper', color: '#8a7b5b', price: 800, tags: ['四鳃鲈', '清蒸', '洄游'], pow: 0.95, wt: 0.7 },
  /* ---- 石首鱼科（鮸、黄姑鱼、梅童）/ 金线鱼科 / 鲱科 ---- */
  'miichthys-miiuy': { base: 'king-mackerel', color: '#8b8478', price: 85, tags: ['鱼丸', '清蒸', '传统海产'], wt: 0.95 },
  'nibea-albiflora': { base: 'red-snapper', color: '#c9a25e', price: 70, tags: ['清蒸', '香煎', '近海'], wt: 0.95 },
  'collichthys-lucidus': { base: 'red-snapper', color: '#d6b25c', price: 60, tags: ['鲜食', '煮汤', '近海'], wt: 1.1 },
  'nemipterus-virgatus': { base: 'red-snapper', color: '#d08070', price: 68, tags: ['香煎', '鱼丸', '底栖'], wt: 0.95 },
  'clupea-pallasii': { base: 'round-scad', color: '#7fa3b5', price: 26, tags: ['盐渍', '鲜食', '冷水'], wt: 0.95 },
  'konosirus-punctatus': { base: 'silver-pomfret', color: '#9fb9b8', price: 20, tags: ['香煎', '鱼丸', '近海'], wt: 1.1 },
  'muraenesox-cinereus': { base: 'hairtail', color: '#8a8f8a', price: 80, tags: ['红烧', '鱼丸', '夜行'], pow: 1.15, rate: 1.05, wt: 0.95 },
  'thunnus-obesus': { base: 'yellowfin-tuna', color: '#3a5470', price: 200, tags: ['刺身', '鱼排', '洄游'], pow: 1.25, rate: 1.15, wt: 0.85 },
  /* ---- 剑鱼科 / 翻车鲀科 ---- */
  'xiphias-gladius': { base: 'king-mackerel', color: '#4a5f74', price: 260, tags: ['香煎', '鱼排', '巨物'], pow: 1.35, rate: 1.2, wt: 0.75 },
  'mola-mola': { base: 'giant-grouper', color: '#7b858a', price: 26, tags: ['巨物', '放流', '深海'], pow: 1.4, rate: 0.9, wt: 1.2 },
};

/** 稀有度倍率（价格 / 经验），与上一版一致 */
const RARITY_MUL: Record<Rarity, number> = { 常见: 1, 少见: 1.12, 稀有: 1.3, 珍稀: 1.6, 传说: 2.1 };
/**
 * 每种鱼的基础抽鱼权重（再乘 RARITY_DROP 与条件因子）。
 * 60 种的稀有度数量固定（22/21/11/5/1），靠这一档把总掉率拉回
 * 常见约七成、传说约 0.2% 的老手感；同档内再乘 (种内系数 × wt)。
 */
const RARITY_BASE_W: Record<Rarity, number> = {
  常见: 10,
  少见: 5.3,
  稀有: 6.8,
  珍稀: 7,
  传说: 10,
};

const RARITY_RANK: Record<Rarity, number> = { 常见: 0, 少见: 1, 稀有: 2, 珍稀: 3, 传说: 4 };
/** 稀有度掉率系数：按 rank（0 常见 … 4 传说）乘在抽鱼权重上 */
const RARITY_DROP = [1, 0.55, 0.2, 0.1, 0.06];

/** FNV-1a：同一条鱼的数值永远一样（不依赖刷新、读档） */
function fnv1a(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** 0~1 确定性小数：`(key, 盐)` 固定 */
function unit(key: string, salt: number): number {
  return fnv1a(`${key}#${salt}`) / 4294967296;
}

function hslHex(h: number, s: number, l: number): string {
  const c = new THREE.Color();
  c.setHSL(((h % 1) + 1) % 1, THREE.MathUtils.clamp(s, 0, 1), THREE.MathUtils.clamp(l, 0, 1));
  return '#' + c.getHexString();
}

const ENTRIES = (zhRaw as unknown as { species: ZhEntry[] }).species;

const SPECIES: Species[] = [];
const BY_ID = new Map<string, Species>();
/** 每个底图已经分配了多少种 → 变体号轮转，同底图的相邻种尽量不同花纹 */
const variantSeq = new Map<BaseKey, number>();

for (const entry of ENTRIES) {
  const look = LOOK[entry.key];
  if (!look) throw new Error(`fish.zh.json 缺少 ${entry.key} 的画风映射（species.ts LOOK）`);
  const baseHue = BASE_HUE[look.base];
  if (baseHue === undefined) throw new Error(`无效底图 ${look.base}（${entry.key}）`);

  const variant = (variantSeq.get(look.base) ?? 0) % 6;
  variantSeq.set(look.base, (variantSeq.get(look.base) ?? 0) + 1);
  const art = `${look.base}-${variant}`;

  const rarity = entry.rarity;
  /* 贴图偏色：缩略图是 CSS hue-rotate，底图原色相 → 目标体色色相的差；
   * 差值夹在 ±80°，再大就把银鲳染成荧光鱼了。饱和度同理：越灰的
   * 目标色，滤镜饱和度压得越低，色相偏移才不会显眼。 */
  const col = new THREE.Color(look.color);
  const hsl = { h: 0, s: 0, l: 0 };
  col.getHSL(hsl);
  const hue = Math.round(
    THREE.MathUtils.clamp((((hsl.h * 360 - baseHue + 540) % 360) - 180) * 1.05, -80, 80),
  );
  const sat = +THREE.MathUtils.clamp(0.35 + hsl.s * 1.5, 0.4, 1.15).toFixed(2);
  const bri = +THREE.MathUtils.clamp(0.84 + hsl.l * 0.42, 0.82, 1.06).toFixed(2);
  const belly = hslHex(hsl.h, Math.min(0.32, hsl.s * 0.35), 0.9);
  const accent = hslHex(hsl.h + 0.03, Math.min(0.75, hsl.s + 0.05), Math.max(0.14, hsl.l - 0.2));
  const fin = hslHex(hsl.h, Math.min(0.65, hsl.s + 0.04), Math.max(0.12, hsl.l - 0.15));

  /* 体重：底表是成体的近似范围；几克的饵料鱼抬到 0.03kg 起、
   * 上限不低于下限 1.5 倍，否则 HUD 两位小数显示 0.00kg、售价取整成 0 元。 */
  const wLo = Math.max(0.03, entry.weightKg[0]);
  const wHi = Math.max(entry.weightKg[1], wLo * 1.5, 0.08);
  const mass: [number, number] = [Math.max(0.03, Math.round(wLo * 100) / 100), Math.round(wHi * 100) / 100];

  const lenLo = Math.max(5, Math.round(entry.lengthCm[0]));
  const lenHi = Math.max(lenLo + 2, Math.round(entry.lengthCm[1]));
  const len: [number, number] = [lenLo, lenHi];

  /* 力量：按最大体重取对数，再乘鱼种劲道系数。
   * 0.1kg 级 → 0.8 左右，几公斤 → 1.6~2.1，几十公斤 → 2.6~3.0，
   * 几百公斤的金枪鱼/龙趸 → 3.5~4.5（原程序鱼 strength 上限 5.2）。 */
  const strength = +THREE.MathUtils.clamp(
    (0.72 + 1.02 * Math.log10(1 + mass[1] * 2)) * (look.pow ?? 1),
    0.65,
    4.8,
  ).toFixed(2);

  const rate = +((0.86 + unit(entry.key, 22) * 0.5) * (look.rate ?? 1)).toFixed(2);
  const weight =
    Math.round(RARITY_BASE_W[rarity] * (0.8 + unit(entry.key, 41) * 0.4) * (look.wt ?? 1) * 10) / 10;

  const layer = entry.layer;
  const depth =
    layer === 'bottom'
      ? 4 + unit(entry.key, 23) * 8
      : layer === 'surface'
        ? 0.4
        : 1.5 + unit(entry.key, 24) * 3;

  const sp: Species = {
    id: entry.key,
    name: entry.name,
    alias: entry.alias,
    family: entry.classification.family,
    rarity,
    weight,
    mass,
    pricePerKg: look.price,
    strength,
    rate,
    traits: look.tags,
    color: look.color,
    belly,
    accent,
    fin,
    pattern: BASE_PATTERN[look.base],
    base: look.base,
    art,
    variant,
    hue,
    sat,
    bri,
    len,
    active: entry.active,
    wet: entry.weather,
    layer,
    depth,
    xp: Math.round(6 + Math.log10(1 + mass[1]) * 18 + RARITY_MUL[rarity] * 8),
    latin: entry.latin,
    authority: entry.authority ?? '',
    order: entry.classification.order,
    distribution: entry.distribution,
    habit: entry.habit,
    feature: entry.feature,
    use: entry.use,
    sources: {
      gbif: entry.sources?.gbif ?? 0,
      worms: entry.sources?.worms ?? 0,
    },
  };
  SPECIES.push(sp);
  BY_ID.set(sp.id, sp);
}

if (SPECIES.length !== ENTRIES.length) throw new Error('鱼种表展开数量与底表不一致');

export { SPECIES };

export function speciesById(id: string): Species | undefined {
  return BY_ID.get(id);
}

/** 兼容旧调用：拿不到就退到第一条 */
export function speciesOr(id: string, fallback: Species = SPECIES[0]): Species {
  return BY_ID.get(id) ?? fallback;
}

const LEGACY_ID = /^f(\d+)-(\d+)$/;

/**
 * 旧存档的 `f{科}-{序}` id → 新 60 种之一。
 * 用旧 id 做确定性哈希：同一份旧存档每次迁移得到同一条鱼，不会刷新变种。
 */
export function legacySpeciesFor(id: string): Species | undefined {
  const m = LEGACY_ID.exec(id);
  if (!m) return undefined;
  return SPECIES[fnv1a(`legacy#${m[1]}#${m[2]}`) % SPECIES.length];
}

/** 当前鱼种或旧存档 id 都能解析到的新种（迁移用） */
export function resolveSpecies(id: string): Species | undefined {
  return BY_ID.get(id) ?? legacySpeciesFor(id);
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
    const rank = RARITY_RANK[s.rarity];
    if (rank >= 2) m *= rareBoost;
    // 稀有度分档：常见压倒多数，越往上越难出。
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

export function rarityRank(r: Rarity): number {
  return RARITY_RANK[r];
}
