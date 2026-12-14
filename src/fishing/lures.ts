import type { FishLayer } from './species';

/**
 * 鱼饵：同样是**程序化展开**，但比鱼更讲究手感分层。
 *
 * 真实路亚/饵料只有十来个大类（亮片、米诺、软饵、铁板、波爬、胡须佬、
 * 串钩、活饵……），差别落在"重量 / 颜色 / 泳层"上。所以这里写 12 个
 * **大类**，每类 24 个规格（颜色 × 克重），共 288 种。
 *
 * 四个倍率直接乘进状态机（见 game.ts）：
 *   waitMul   等口时长（小 = 口快）
 *   biteWin   咬钩窗口（大 = 容错高）
 *   bigMul    大个体权重
 *   rareMul   稀有鱼权重
 * 另外 `layer` 决定抽鱼时的泳层偏好——这是"今天该用哪种饵"的真正答案。
 */
export type LureTier = '普通' | '精良' | '稀有' | '传说';

export interface Lure {
  id: string;
  name: string;
  /** UI 第二行：类别 + 规格 */
  note: string;
  arch: string;
  tier: LureTier;
  price: number;
  waitMul: number;
  biteWindowMul: number;
  bigFishMul: number;
  rareMul: number;
  layer?: FishLayer;
  /** 图标色（商店卡片左色条） */
  color: string;
}

interface Arch {
  key: string;
  name: string;
  note: string;
  layer?: FishLayer;
  wait: number;
  bite: number;
  big: number;
  rare: number;
  price: number;
  color: string;
}

const ARCH: Arch[] = [
  { key: 'spoon', name: '亮片', note: '反光片，口快杂鱼多', layer: 'mid', wait: 0.70, bite: 1.0, big: 0.85, rare: 0.95, price: 38, color: '#cfe6f2' },
  { key: 'soft', name: '软饵', note: '慢摇挑逗，大物偏爱', layer: 'bottom', wait: 1.18, bite: 1.0, big: 2.6, rare: 1.1, price: 26, color: '#f2793a' },
  { key: 'shrimp', name: '活虾', note: '活饵，咬口稳窗口长', layer: 'bottom', wait: 1.0, bite: 1.6, big: 1.15, rare: 1.0, price: 58, color: '#d94a4a' },
  { key: 'minnow', name: '米诺', note: '模仿小鱼，中上层巡游', layer: 'surface', wait: 0.86, bite: 1.12, big: 1.4, rare: 1.05, price: 72, color: '#8fd0e8' },
  { key: 'popper', name: '波爬', note: '水面炸水，晨昏最好', layer: 'surface', wait: 0.78, bite: 1.25, big: 1.5, rare: 1.0, price: 66, color: '#f0c24a' },
  { key: 'jig', name: '铁板', note: '重铅直落，专攻底层大物', layer: 'bottom', wait: 1.1, bite: 0.95, big: 2.2, rare: 1.25, price: 96, color: '#c9d7e0' },
  { key: 'spinnerbait', name: '胡须佬', note: '防挂礁，礁区通吃', layer: 'bottom', wait: 0.95, bite: 1.2, big: 1.3, rare: 1.05, price: 88, color: '#a8c46a' },
  { key: 'crank', name: '小胖子', note: '深潜摆动，匀速就咬', layer: 'mid', wait: 0.92, bite: 1.1, big: 1.35, rare: 1.0, price: 78, color: '#e08a4a' },
  { key: 'worm', name: '软虫', note: '德州钓组，贴底搜', layer: 'bottom', wait: 1.24, bite: 1.05, big: 2.0, rare: 1.15, price: 22, color: '#7a4a8a' },
  { key: 'sabiki', name: '串钩', note: '一竿多钩，杂鱼成群', layer: 'surface', wait: 0.62, bite: 0.9, big: 0.55, rare: 0.8, price: 30, color: '#e6f2f8' },
  { key: 'fly', name: '毛钩', note: '轻投，表层小鱼', layer: 'surface', wait: 0.8, bite: 1.3, big: 0.7, rare: 0.9, price: 44, color: '#f2a0b4' },
  { key: 'livebait', name: '小鱼活饵', note: '整条挂，掠食者最爱', layer: 'mid', wait: 0.98, bite: 1.45, big: 2.4, rare: 1.2, price: 120, color: '#9fc4d8' },
];

const COLOR = ['银鳞', '金鳞', '夜光', '荧光橙', '水纹', '红头', '白尾', '虎纹', '青背', '紫背', '电镀', '哑光'];
const SIZE: Record<string, number> = { 普通: 0, 精良: 1, 稀有: 2, 传说: 3 };
const TIER: { name: LureTier; mul: number; price: number }[] = [
  { name: '普通', mul: 1.0, price: 1.0 },
  { name: '精良', mul: 1.18, price: 2.4 },
  { name: '稀有', mul: 1.42, price: 6.5 },
  { name: '传说', mul: 1.75, price: 18 },
];

/** 规格：3~24g / 3~14cm，按品类给量级 */
const WEIGHTS = ['3g', '5g', '7g', '10g', '14g', '20g', '28g', '40g'];
const LENGTHS = ['3cm', '4cm', '5cm', '7cm', '9cm', '11cm', '14cm', '18cm'];

const LURES: Lure[] = [];
const BY_ID = new Map<string, Lure>();

ARCH.forEach((a, ai) => {
  for (let vi = 0; vi < 24; vi++) {
    // 每类 24 个 = 12 色 × 2 档规格；档位决定稀有度与价格
    const tierIdx = vi < 12 ? 0 : vi < 18 ? 1 : vi < 22 ? 2 : 3;
    const tier = TIER[tierIdx];
    const color = COLOR[vi % 12];
    const light = a.layer === 'surface' || a.key === 'fly' || a.key === 'popper';
    const spec = light ? LENGTHS[(vi + tierIdx) % 8] : WEIGHTS[(vi + tierIdx) % 8];
    const jitter = 1 + ((vi * 37 + ai * 11) % 17) / 100;
    const id = `l${a.key}-${vi}`;
    const lure: Lure = {
      id,
      name: `${color}${a.name}`,
      note: `${a.name} · ${spec} · ${a.note}`,
      arch: a.key,
      tier: tier.name,
      price: Math.round(a.price * tier.price * jitter),
      waitMul: a.wait / tier.mul,
      biteWindowMul: a.bite * (1 + SIZE[tier.name] * 0.05),
      bigFishMul: a.big * (1 + SIZE[tier.name] * 0.1),
      rareMul: a.rare * (1 + SIZE[tier.name] * 0.12),
      layer: a.layer,
      color: a.color,
    };
    LURES.push(lure);
    BY_ID.set(id, lure);
  }
});

export { LURES };

export function lureById(id: string | null | undefined): Lure | undefined {
  return id ? BY_ID.get(id) : undefined;
}

/** 开局白送的三只：亮片 / 软饵 / 活虾，各取一个普通档 */
export const STARTER_LURES = ['lspoon-0', 'lsoft-1', 'lshrimp-2'];

/**
 * 码头今天的鱼饵货架：按天数确定性地挑 6 个（同一天反复进出港不乱跳），
 * 价位从低到高各来两档，保证新手也买得起。
 */
export function shopStock(day: number, count = 6): Lure[] {
  const out: Lure[] = [];
  const used = new Set<string>();
  const pools: LureTier[] = ['普通', '普通', '精良', '精良', '稀有', '传说'];
  for (let i = 0; i < count; i++) {
    const tier = pools[i % pools.length];
    const band = LURES.filter((l) => l.tier === tier);
    let idx = Math.floor(((day * 977 + i * 613) % 997) / 997 * band.length);
    for (let g = 0; g < band.length && used.has(band[idx].id); g++) idx = (idx + 1) % band.length;
    const l = band[idx];
    used.add(l.id);
    out.push(l);
  }
  return out;
}
