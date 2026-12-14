import type { CatchInfo } from '../fishing/species';
import { LURES, STARTER_LURES, lureById } from '../fishing/lures';

/**
 * 存档与所有"横跨一趟出海"的状态：钱、冰舱、**仓库**、等级、饵库、成就、统计。
 *
 * 三件容器，各管一件事，不要混：
 *   hold    冰舱：这一趟带回来的鱼，回港能卖（满 12 条就装不下）
 *   fishLog 仓库：**所有**钓到过的鱼，一条一条留着，可以拿来做标本
 *   shelf   展示栏：8 个格子，摆做好的标本（可拖动换位）
 *
 * 之前只有 hold：鱼一卖就消失了，玩家没有任何"收藏"的东西。
 * 现在卖鱼只清 hold，fishLog 不动——所以卖完回港还能打开仓库
 * 看见"我钓过什么"，标本也是从这里取。
 */
export interface StoredFish {
  /** 仓库内唯一号（标本摆位、详情窗都用它） */
  uid: number;
  id: string;
  name: string;
  mass: number;
  value: number;
  rarity: string;
  color: string;
  belly: string;
  /** 贴图键：/fish/var/{base}.png（3D 用 /fish/tex/{base}.png） */
  base: string;
  hue: number;
  sat: number;
  bri: number;
  /** 体长 cm / 鱼龄 年 / 规格等级 */
  lenCm: number;
  ageY: number;
  grade: string;
  /** 已经做成标本（标本在 shelf 上占一格） */
  spec?: boolean;
}

export interface Stats {
  casts: number;
  catches: number;
  misses: number;
  soldValue: number;
  bestMass: number;
  bestName: string;
  speciesCaught: string[];
  nightCatches: number;
  rainCatches: number;
  daysAtSea: number;
}

export const EQUIP_MAX = 4;
/** 展示栏格数：2 行 × 4 + 一层底座 */
export const SHELF_SLOTS = 8;
/** 仓库最多留多少条记录（超了丢最旧的未做标本的） */
const LOG_CAP = 96;

const BOX_COSTS = [0, 400, 1200, 3000, 6400];
const BOX_CAPS = [8, 14, 22, 32, 48];

const SAVE_KEY = 'abu-boat-save-v4';
const OLD_KEYS = ['abu-boat-save-v3', 'abu-boat-save-v1'];

/** 标本制作费：按这条鱼的价钱抽成 + 底价 */
export function specimenCost(fish: StoredFish): number {
  return Math.round(70 + fish.value * 0.4);
}

export function levelFromXp(totalXp: number): { level: number; into: number; need: number } {
  let lv = 1;
  let rest = Math.max(0, totalXp);
  let need = 80;
  while (rest >= need && lv < 99) {
    rest -= need;
    lv += 1;
    need = Math.round(80 + (lv - 1) * 55);
  }
  return { level: lv, into: rest, need };
}

export class Economy {
  money = 0;
  hold: StoredFish[] = [];
  /** 仓库：最新在前 */
  fishLog: StoredFish[] = [];
  /** 展示栏：下标 = 格号，值是 uid */
  shelf: (number | null)[] = new Array(SHELF_SLOTS).fill(null);
  xp = 0;
  ownedLures: string[] = [...STARTER_LURES];
  equipped: string[] = [...STARTER_LURES];
  /** 饵盒扩容档位 0~4 */
  boxTier = 0;
  achievements: string[] = [];
  private uidSeq = 1;
  stats: Stats = {
    casts: 0,
    catches: 0,
    misses: 0,
    soldValue: 0,
    bestMass: 0,
    bestName: '',
    speciesCaught: [],
    nightCatches: 0,
    rainCatches: 0,
    daysAtSea: 0,
  };

  get capacity() {
    return 12;
  }

  get isFull() {
    return this.hold.length >= this.capacity;
  }

  get holdValue() {
    return this.hold.reduce((sum, f) => sum + f.value, 0);
  }

  get boxCap() {
    return BOX_CAPS[this.boxTier];
  }

  get level() {
    return levelFromXp(this.xp);
  }

  get logCap() {
    return LOG_CAP;
  }

  /** 展示栏上已摆的标本数 */
  get specCount() {
    return this.shelf.filter((u) => u !== null).length;
  }

  specimens(): StoredFish[] {
    return this.shelf.map((u) => (u === null ? null : this.fishLog.find((f) => f.uid === u) ?? null)).filter((f): f is StoredFish => !!f);
  }

  boxCost(): number | null {
    return BOX_COSTS[this.boxTier + 1] ?? null;
  }

  buyBoxSlot(): boolean {
    const cost = this.boxCost();
    if (cost === null || this.money < cost) return false;
    this.money -= cost;
    this.boxTier += 1;
    this.save();
    return true;
  }

  ownsLure(id: string) {
    return this.ownedLures.includes(id);
  }

  buyLure(id: string): boolean {
    const lure = lureById(id);
    if (!lure || this.ownsLure(id)) return false;
    if (this.ownedLures.length >= this.boxCap) return false;
    if (this.money < lure.price) return false;
    this.money -= lure.price;
    this.ownedLures.push(id);
    if (this.equipped.length < EQUIP_MAX) this.equipped.push(id);
    this.save();
    return true;
  }

  /** 装/卸一只饵。装备位最多 4 个（一次出海只能带 4 种） */
  toggleEquip(id: string): boolean {
    if (!this.ownsLure(id)) return false;
    const i = this.equipped.indexOf(id);
    if (i >= 0) {
      if (this.equipped.length <= 1) return false;
      this.equipped.splice(i, 1);
    } else {
      if (this.equipped.length >= EQUIP_MAX) return false;
      this.equipped.push(id);
    }
    this.save();
    return true;
  }

  equippedLures() {
    return this.equipped.map((id) => lureById(id)).filter((l): l is NonNullable<typeof l> => !!l);
  }

  /** 加鱼 + 加经验，返回本次经验（成就由调用方检查） */
  add(info: CatchInfo, env?: { night?: boolean; rain?: boolean }): number {
    const sp = info.species;
    const room = !this.isFull;
    const fish: StoredFish = {
      uid: this.uidSeq++,
      id: sp.id,
      name: sp.name,
      mass: info.mass,
      value: info.value,
      rarity: sp.rarity,
      color: sp.color,
      belly: sp.belly,
      base: sp.art,
      hue: sp.hue,
      sat: sp.sat,
      bri: sp.bri,
      lenCm: info.lenCm,
      ageY: info.ageY,
      grade: info.grade,
    };
    // 冰舱满的时候鱼进不了冰舱，但**仓库照样记一笔**：
    // 仓库是"我钓到过什么"的台账，不是运货单。否则满了之后
    // 连图鉴和成就都不动，"钓上来却什么都没发生"。
    if (room) this.hold.push(fish);
    this.log(fish);
    const first = !this.stats.speciesCaught.includes(sp.id);
    if (first) this.stats.speciesCaught.push(sp.id);
    this.stats.catches += 1;
    if (info.mass > this.stats.bestMass) {
      this.stats.bestMass = info.mass;
      this.stats.bestName = sp.name;
    }
    if (env?.night) this.stats.nightCatches += 1;
    if (env?.rain) this.stats.rainCatches += 1;
    const gain = Math.round(sp.xp * (first ? 1.6 : 1));
    this.xp += gain;
    this.save();
    return gain;
  }

  /**
   * 入库。仓库是"台账"，卖鱼不动它；超过上限时先丢最旧的**没做标本**的鱼
   * （标本永远留着——那是花了钱做出来的展示品）。
   */
  private log(fish: StoredFish) {
    this.fishLog.unshift(fish);
    while (this.fishLog.length > LOG_CAP) {
      let idx = -1;
      for (let i = this.fishLog.length - 1; i >= 0; i--) {
        if (!this.fishLog[i].spec) {
          idx = i;
          break;
        }
      }
      if (idx < 0) break;
      this.fishLog.splice(idx, 1);
    }
  }

  sellAll(): { total: number; count: number } {
    const total = this.holdValue;
    const count = this.hold.length;
    this.money += total;
    this.stats.soldValue += total;
    this.hold = [];
    this.save();
    return { total, count };
  }

  /* ---------------- 标本 ---------------- */

  /** 这只鱼现在能不能做标本：仓库里有、还没做过、展示栏有空位、钱够 */
  canSpecimen(uid: number): { ok: boolean; cost: number; why: string } {
    const f = this.fishLog.find((x) => x.uid === uid);
    const cost = f ? specimenCost(f) : 0;
    if (!f) return { ok: false, cost, why: '仓库里没有这条鱼' };
    if (f.spec) return { ok: false, cost, why: '已经做成标本了' };
    if (this.specCount >= SHELF_SLOTS) return { ok: false, cost, why: '展示栏满了，先取下一件' };
    if (this.money < cost) return { ok: false, cost, why: `现金不够（¥${cost.toLocaleString('zh-CN')}）` };
    return { ok: true, cost, why: '' };
  }

  makeSpecimen(uid: number): { ok: boolean; cost: number; why: string } {
    const chk = this.canSpecimen(uid);
    if (!chk.ok) return chk;
    const f = this.fishLog.find((x) => x.uid === uid)!;
    this.money -= chk.cost;
    f.spec = true;
    const slot = this.shelf.indexOf(null);
    if (slot >= 0) this.shelf[slot] = uid;
    this.save();
    return chk;
  }

  /** 取下标本：鱼回到"未做标本"状态（钱不退，标本拆了就是拆了） */
  removeSpecimen(slot: number): boolean {
    const uid = this.shelf[slot];
    if (uid === null || uid === undefined) return false;
    const f = this.fishLog.find((x) => x.uid === uid);
    if (f) f.spec = false;
    this.shelf[slot] = null;
    this.save();
    return true;
  }

  /** 摆放：把某格拖到另一格（两格互换，空格就是挪过去） */
  moveSpecimen(from: number, to: number): boolean {
    if (from === to) return false;
    if (from < 0 || to < 0 || from >= SHELF_SLOTS || to >= SHELF_SLOTS) return false;
    const a = this.shelf[from];
    if (a === null) return false;
    this.shelf[from] = this.shelf[to];
    this.shelf[to] = a;
    this.save();
    return true;
  }

  unlock(id: string): boolean {
    if (this.achievements.includes(id)) return false;
    this.achievements.push(id);
    this.save();
    return true;
  }

  save() {
    try {
      localStorage.setItem(
        SAVE_KEY,
        JSON.stringify({
          v: 4,
          money: this.money,
          hold: this.hold,
          log: this.fishLog,
          shelf: this.shelf,
          uid: this.uidSeq,
          xp: this.xp,
          ownedLures: this.ownedLures,
          equipped: this.equipped,
          boxTier: this.boxTier,
          achievements: this.achievements,
          stats: this.stats,
        }),
      );
    } catch {
      /* 隐私模式忽略 */
    }
  }

  load() {
    const valid = (id: string) => !!lureById(id);
    try {
      const raw = localStorage.getItem(SAVE_KEY) ?? OLD_KEYS.map((k) => localStorage.getItem(k)).find((v) => !!v) ?? null;
      if (!raw) return;
      const d = JSON.parse(raw) as Partial<{
        money: number;
        hold: StoredFish[];
        log: StoredFish[];
        shelf: (number | null)[];
        uid: number;
        xp: number;
        ownedLures: string[];
        equipped: string[];
        boxTier: number;
        achievements: string[];
        stats: Partial<Stats>;
      }>;
      this.money = typeof d.money === 'number' ? d.money : 0;
      this.hold = Array.isArray(d.hold) ? d.hold.slice(0, this.capacity) : [];
      this.xp = typeof d.xp === 'number' ? d.xp : 0;
      this.ownedLures = (d.ownedLures ?? []).filter(valid);
      if (!this.ownedLures.length) this.ownedLures = [...STARTER_LURES];
      this.equipped = (d.equipped ?? []).filter(valid).slice(0, EQUIP_MAX);
      if (!this.equipped.length) this.equipped = this.ownedLures.slice(0, EQUIP_MAX);
      this.boxTier = Math.max(0, Math.min(BOX_COSTS.length - 1, d.boxTier ?? 0));
      this.achievements = Array.isArray(d.achievements) ? d.achievements : [];
      this.stats = { ...this.stats, ...(d.stats ?? {}) };
      if (!Array.isArray(this.stats.speciesCaught)) this.stats.speciesCaught = [];

      /* 老存档迁移：v3 的鱼没有 uid / lenCm / ageY / sat / bri。
       * uid 必须在这里补，而且要和标本的摆位对得上，所以先补编号再读 shelf。 */
      let seq = typeof d.uid === 'number' && d.uid > 0 ? d.uid : 1;
      const fix = (f: StoredFish) => {
        if (!f.uid) f.uid = seq++;
        if (!f.base) f.base = 'round-scad-0';
        if (typeof f.sat !== 'number') f.sat = 1;
        if (typeof f.bri !== 'number') f.bri = 1;
        if (!f.lenCm) f.lenCm = Math.round(Math.cbrt(Math.max(0.05, f.mass)) * 42 * 10) / 10;
        if (!f.ageY) f.ageY = Math.round((0.8 + Math.cbrt(Math.max(0.05, f.mass)) * 2.6) * 10) / 10;
        if (!f.grade) f.grade = '合格';
      };
      for (const f of this.hold) fix(f);
      // v3 没有仓库：至少把冰舱里那几条先当成历史
      const logRaw = Array.isArray(d.log) ? d.log : this.hold.slice();
      this.fishLog = logRaw.slice(0, LOG_CAP);
      for (const f of this.fishLog) fix(f);
      this.uidSeq = Math.max(seq, ...this.fishLog.map((f) => f.uid + 1), ...this.hold.map((f) => f.uid + 1), 1);

      const uidSet = new Set(this.fishLog.map((f) => f.uid));
      const shelf = new Array<number | null>(SHELF_SLOTS).fill(null);
      if (Array.isArray(d.shelf)) {
        for (let i = 0; i < SHELF_SLOTS; i++) {
          const u = d.shelf[i];
          if (typeof u === 'number' && uidSet.has(u)) shelf[i] = u;
        }
      }
      this.shelf = shelf;
      for (const u of shelf) {
        const f = u === null ? null : this.fishLog.find((x) => x.uid === u);
        if (f) f.spec = true;
      }
    } catch {
      /* 读不到就用默认值 */
    }
  }
}

export const LURE_COUNT = LURES.length;
