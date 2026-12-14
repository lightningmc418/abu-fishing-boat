import type { Economy } from './economy';
import { speciesById } from '../fishing/species';

/**
 * 成就：全部是**从已有数据算出来的**，不另存进度。
 *
 * 存档里只放"解锁了哪几个 id"，判定函数读 stats / hold / xp。
 * 这样加一条成就不需要迁移存档，也不会出现"统计和成就对不上"。
 */
export interface Achievement {
  id: string;
  name: string;
  desc: string;
  goal: number;
  value: (e: Economy) => number;
  /** 小数目标的量词（体重是 kg，其余都是"条/种/次"这类整数） */
  unit?: string;
}

const legendCount = (e: Economy) =>
  e.stats.speciesCaught.filter((id) => speciesById(id)?.rarity === '传说').length;
const rareCount = (e: Economy) =>
  e.stats.speciesCaught.filter((id) => {
    const r = speciesById(id)?.rarity;
    return r === '稀有' || r === '珍稀' || r === '传说';
  }).length;

export const ACHIEVEMENTS: Achievement[] = [
  { id: 'first', name: '开张', desc: '钓上第一条鱼', goal: 1, value: (e) => e.stats.catches },
  { id: 'ten', name: '熟练手', desc: '累计上鱼 10 条', goal: 10, value: (e) => e.stats.catches },
  { id: 'fifty', name: '老渔民', desc: '累计上鱼 50 条', goal: 50, value: (e) => e.stats.catches },
  { id: 'big10', name: '十斤级', desc: '单条 10kg 以上', goal: 10, unit: 'kg', value: (e) => e.stats.bestMass },
  { id: 'big30', name: '巨物猎人', desc: '单条 30kg 以上', goal: 30, unit: 'kg', value: (e) => e.stats.bestMass },
  { id: 'sp10', name: '认鱼的人', desc: '钓到 10 个不同鱼种', goal: 10, value: (e) => e.stats.speciesCaught.length },
  { id: 'sp40', name: '博物志', desc: '钓到 40 个不同鱼种', goal: 40, value: (e) => e.stats.speciesCaught.length },
  { id: 'sp120', name: '鱼类图鉴', desc: '钓到 120 个不同鱼种', goal: 120, value: (e) => e.stats.speciesCaught.length },
  { id: 'rare5', name: '稀有收藏', desc: '钓到 5 种稀有以上', goal: 5, value: rareCount },
  { id: 'legend', name: '传说一尾', desc: '钓到一条传说鱼', goal: 1, value: legendCount },
  { id: 'full', name: '满舱而归', desc: '一次把冰舱装满', goal: 12, value: (e) => e.hold.length },
  { id: 'night', name: '夜航', desc: '夜里上鱼 10 条', goal: 10, value: (e) => e.stats.nightCatches },
  { id: 'rain', name: '风雨无阻', desc: '雨天里上鱼 10 条', goal: 10, value: (e) => e.stats.rainCatches },
  { id: 'lv5', name: '五级船工', desc: '捕鱼等级到 5 级', goal: 5, value: (e) => e.level.level },
  { id: 'lv10', name: '十级船长', desc: '捕鱼等级到 10 级', goal: 10, value: (e) => e.level.level },
  { id: 'lure10', name: '饵料收藏家', desc: '饵盒里存了 10 种饵', goal: 10, value: (e) => e.ownedLures.length },
  { id: 'equip4', name: '四种武器', desc: '四个饵位全部装满', goal: 4, value: (e) => e.equipped.length },
  { id: 'rich', name: '一船好价', desc: '累计卖出 ¥5,000', goal: 5000, value: (e) => e.stats.soldValue },
  { id: 'snap', name: '断线常客', desc: '跑鱼 5 次（也是经验）', goal: 5, value: (e) => e.stats.misses },
];

/** 检查并解锁；返回本次新解锁的成就（调用方负责 toast） */
export function checkAchievements(e: Economy): Achievement[] {
  const out: Achievement[] = [];
  for (const a of ACHIEVEMENTS) {
    if (e.achievements.includes(a.id)) continue;
    if (a.value(e) >= a.goal && e.unlock(a.id)) out.push(a);
  }
  return out;
}
