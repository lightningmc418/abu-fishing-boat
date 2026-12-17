import { resolveSpecies, type CatchInfo } from '../fishing/species';
import { ACHIEVEMENTS } from './achievements';
import { LURES, STARTER_LURES, lureById } from '../fishing/lures';

/**
 * 存档与所有"横跨一趟出海"的状态：钱、冰舱、**仓库**、等级、饵库、成就、统计。
 *
 * 三件容器，各管一件事，不要混：
 *   hold    冰舱：这一趟带回来的鱼，满 12 条装不下
 *   fishLog 仓库：**真正存下来的鱼**——只有回港"存入仓库"才进来，
 *           可以卖出换钱（卖一条少一条），也可以做成标本
 *   shelf   展示栏：摆做好的标本（可拖动换位），格数随等级长
 *
 * 上一版 fishLog 是"钓到过什么"的台账，钓上来就自动记一笔、卖鱼也不删，
 * 于是"仓库"里全是卖掉的鱼，存与不存没有区别。现在它是库存：
 * 回港两条路——「卸货结算」换钱（鱼没了）、「存入仓库」留着（以后能卖能展）。
 * 图鉴/成就走 stats.speciesCaught，和库存无关，卖光了也不掉进度。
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
  locked?: boolean;
}

export interface Stats {
  casts: number;
  catches: number;
  misses: number;
  soldValue: number;
  bestMass: number;
  bestName: string;
  speciesCaught: string[];
  records: Record<string, {count:number; mass:number; length:number}>;
  nightCatches: number;
  rainCatches: number;
  daysAtSea: number;
}

export const EQUIP_MAX = 4;
/** 展示栏基础格数（2 行 × 4 + 一层底座），升级后每 3 级 +2 格 */
export const SHELF_SLOTS = 8;
/** 仓库基础容量，之后每级 +8 条 */
export const LOG_BASE = 48;

/** 仓库容量（条）：Lv.1 = 48，Lv.7 = 96，一路涨 */
export function logCapFor(level: number): number {
  return LOG_BASE + (Math.max(1, level) - 1) * 8;
}

/** 展示栏格数：Lv.1 = 8，Lv.4 = 10，Lv.7 = 12，Lv.10 = 14… */
export function shelfSlotsFor(level: number): number {
  return SHELF_SLOTS + Math.floor((Math.max(1, level) - 1) / 3) * 2;
}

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
    records: {},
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
    return logCapFor(this.level.level);
  }

  /** 展示栏格数（随等级长） */
  get shelfSlots() {
    return shelfSlotsFor(this.level.level);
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
    // 冰舱满了这条就放回海里：容量上限要在"下一次抛竿"那一刻起作用，
    // 而不是偷偷让它掉进仓库。仓库只收"玩家自己决定存下"的鱼。
    if (room) this.hold.push(fish);
    const first = !this.stats.speciesCaught.includes(sp.id);
    if (first) this.stats.speciesCaught.push(sp.id);
    const record = this.stats.records[sp.id] ??= { count: 0, mass: 0, length: 0 };
    record.count++;
    record.mass = Math.max(record.mass, info.mass);
    record.length = Math.max(record.length, info.lenCm);
    this.stats.catches += 1;
    if (info.mass > this.stats.bestMass) {
      this.stats.bestMass = info.mass;
      this.stats.bestName = sp.name;
    }
    if (env?.night) this.stats.nightCatches += 1;
    if (env?.rain) this.stats.rainCatches += 1;
    const gain = Math.round(sp.xp * (first ? 1.6 : 1));
    this.xp += gain;
    // 升级会加仓库容量与展示栏格数：数组也要跟着长，否则新格子点不到
    this.syncShelf();
    this.trimLog();
    this.save();
    return gain;
  }

  /** 展示栏数组补齐到当前等级应有的格数（只长不缩） */
  private syncShelf() {
    while (this.shelf.length < this.shelfSlots) this.shelf.push(null);
  }

  /**
   * 仓库容量兜底：理论上存不进来，但等级/改档之后老存档可能超。
   * 超了先丢最旧的**没做标本**的鱼，标本永远留着。
   */
  private trimLog() {
    while (this.fishLog.length > this.logCap) {
      let idx = -1;
      for (let i = this.fishLog.length - 1; i >= 0; i--) {
        if (!this.fishLog[i].spec && !this.fishLog[i].locked) {
          idx = i;
          break;
        }
      }
      if (idx < 0) break;
      this.fishLog.splice(idx, 1);
    }
  }

  /** 冰舱 → 仓库（不换钱）。装不下的留在冰舱里 */
  storeAll(ids?: Set<number>): { moved: number; left: number; value: number } {
    let moved = 0;
    let value = 0;
    while (this.hold.length && this.fishLog.length < this.logCap) {
      const index = ids ? this.hold.findIndex(f => ids.has(f.uid)) : 0;
      if (index < 0) break;
      const [f] = this.hold.splice(index, 1);
      // unshift + 逐条前移 = 存进去的顺序仍然是"最新在上"
      this.fishLog.unshift(f);
      value += f.value;
      moved++;
    }
    if (moved) this.save();
    return { moved, left: this.hold.filter(f => !ids || ids.has(f.uid)).length, value };
  }

  /** 仓库里还能不能再存 */
  get logFree() {
    return Math.max(0, this.logCap - this.fishLog.length);
  }

  /**
   * 卖仓库里的鱼：卖一条少一条（标本不卖——那是摆出来的展示品）。
   * 返回实际卖掉的条数/金额。
   */
  sellStored(uids: number[]): { total: number; count: number } {
    const want = new Set(uids);
    const keep: StoredFish[] = [];
    let total = 0;
    let count = 0;
    for (const f of this.fishLog) {
      if (want.has(f.uid) && !f.spec && !f.locked) {
        total += f.value;
        count++;
      } else {
        keep.push(f);
      }
    }
    if (!count) return { total: 0, count: 0 };
    this.fishLog = keep;
    this.money += total;
    this.stats.soldValue += total;
    this.save();
    return { total, count };
  }

  /** 一键出售：仓库里所有没做标本的鱼 */
  sellAllStored(): { total: number; count: number } {
    return this.sellStored(this.fishLog.filter((f) => !f.spec && !f.locked).map((f) => f.uid));
  }

  sellAll(ids?: Set<number>): { total: number; count: number } {
    const sold = this.hold.filter(f => !ids || ids.has(f.uid));
    const total = sold.reduce((sum, f) => sum + f.value, 0);
    const count = sold.length;
    this.money += total;
    this.stats.soldValue += total;
    this.hold = this.hold.filter(f => !sold.includes(f));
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
    if (this.specCount >= this.shelfSlots) return { ok: false, cost, why: '展示栏满了，先取下一件' };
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
    if (from < 0 || to < 0 || from >= this.shelfSlots || to >= this.shelfSlots) return false;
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

  private warned = false;
  save() {
    try {
      const previous = localStorage.getItem(SAVE_KEY);
      if (previous) {
        try {
          if (JSON.parse(previous)?.v === 4) localStorage.setItem(SAVE_KEY + '-backup', previous);
        } catch { /* 备份空间不足时仍尝试主存档 */ }
      }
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
      if (!this.warned) window.dispatchEvent(new Event('abu-save-error'));
      this.warned = true;
    }
  }

  load() {
    const valid = (id: string) => !!lureById(id);
    try {
      let raw = localStorage.getItem(SAVE_KEY);
      try {
        if (!raw || !Array.isArray(JSON.parse(raw)?.hold)) raw = null;
      } catch { raw = null; }
      raw ??= localStorage.getItem(SAVE_KEY + '-backup') ?? OLD_KEYS.map((k) => localStorage.getItem(k)).find((v) => !!v) ?? null;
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
      /* 成就清了旧 id：sp120（120 种图鉴）→ sp60（60 种全图鉴），
       * 同时丢掉不认识的成就 id，免得计数超过成就总数。 */
      const achvIds = new Set(ACHIEVEMENTS.map((a) => a.id));
      this.achievements = Array.isArray(d.achievements)
        ? [...new Set(d.achievements.map((id) => (id === 'sp120' ? 'sp60' : id)).filter((id) => achvIds.has(id)))]
        : [];
      this.stats = { ...this.stats, ...(d.stats ?? {}) };
      this.stats.records ??= {};
      if (!Array.isArray(this.stats.speciesCaught)) this.stats.speciesCaught = [];

      /* 鱼种表已换成 60 种真实鱼（id 是拉丁名 key）。旧存档里的 `f{科}-{序}`
       * 在图鉴里确定性映射到新种并去重；解析不到的坏 id 丢掉。 */
      const caught = new Set<string>();
      for (const oldId of this.stats.speciesCaught) {
        const sp = resolveSpecies(oldId);
        if (sp) caught.add(sp.id);
      }
      this.stats.speciesCaught = [...caught];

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
      /* 旧鱼 id → 新种：把 id 与显示字段一起改写到新种（体重/估价/体长规格
       * 保留原来的）；解析不到（不是已知种也不是旧 f#-# 格式）就丢弃这条，
       * 否则仓库里会留下一条查不到资料、卖不掉也做不成标本的空壳。 */
      const adopt = (f: StoredFish): boolean => {
        const sp = resolveSpecies(f.id);
        if (!sp) return false;
        if (sp.id !== f.id) {
          f.id = sp.id;
          f.name = sp.name;
          f.rarity = sp.rarity;
          f.color = sp.color;
          f.belly = sp.belly;
          f.base = sp.art;
          f.hue = sp.hue;
          f.sat = sp.sat;
          f.bri = sp.bri;
        }
        return true;
      };
      this.hold = this.hold.filter((f) => {
        if (!adopt(f)) return false;
        fix(f);
        return true;
      });
      // v3 没有仓库：至少把冰舱里那几条先当成历史
      const logRaw = Array.isArray(d.log) ? d.log : this.hold.slice();
      this.fishLog = logRaw
        .filter((f) => {
          if (!adopt(f)) return false;
          fix(f);
          return true;
        })
        .slice(0, this.logCap);
      this.uidSeq = Math.max(seq, ...this.fishLog.map((f) => f.uid + 1), ...this.hold.map((f) => f.uid + 1), 1);

      const uidSet = new Set(this.fishLog.map((f) => f.uid));
      const shelf = new Array<number | null>(this.shelfSlots).fill(null);
      if (Array.isArray(d.shelf)) {
        for (let i = 0; i < this.shelfSlots; i++) {
          const u = d.shelf[i];
          if (typeof u === 'number' && uidSet.has(u)) shelf[i] = u;
        }
      }
      this.shelf = shelf;
      // 老存档按当时的等级重建展示栏：等级涨过之后，新格子要补 null
      this.syncShelf();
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
