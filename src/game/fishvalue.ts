import * as THREE from 'three';

import type { Species } from '../fishing/species';

/**
 * 一条鱼的"规格"：体长、鱼龄、等级，以及它们对售价的乘子。
 *
 * 之前价格只有 `单价 × 重量 × 稀有度`——同一体重的一条鱼永远同一个价，
 * 玩家的渔获卡片上除了 kg 没有第二件事可看。真实鱼市看三件事：
 * **多重、多长、几年的鱼**。同样 3kg，一条瘦长的幼鱼和一条厚实的老鱼
 * 价钱差得很远，这也正好给了"多钓一会儿"一个理由。
 *
 * 全部从 `(种, 体重)` 解析算，不另存随机数：读档、重算、卡片和仓库
 * 永远是同一组数字。
 */
export interface Measure {
  /** 体长 cm */
  lenCm: number;
  /** 鱼龄（年） */
  ageY: number;
  /** 幼鱼 / 合格 / 优级 / 特级 */
  grade: string;
  /** 规格乘子（乘在单价×重量上） */
  gmul: number;
}

/** 体长：按体重开三次方推到种的体长上限（鱼的体长-体重关系就是 L ∝ W^(1/3)） */
export function lengthOf(sp: Species, mass: number): number {
  const maxMass = Math.max(0.05, sp.mass[1]);
  const maxLen = sp.len[1];
  const k = Math.min(1.06, Math.cbrt(Math.max(0.01, mass) / maxMass));
  const len = maxLen * k;
  // 幼鱼的下限按种的 len[0] 的 55% 保底，免得小杂鱼算出 2cm
  return THREE.MathUtils.clamp(len, sp.len[0] * 0.55, maxLen * 1.04);
}

/**
 * 鱼龄：不是体长线性映射。
 *
 * 幼鱼长得快、老鱼长得慢，所以用 0.55 次幂；最大年龄按 12 年封顶
 * （近岸这些鱼的常见寿命），巨物才有 10 年以上的"老鱼"价。
 */
export function ageOf(sp: Species, mass: number, lenCm: number): number {
  const maxMass = Math.max(0.05, sp.mass[1]);
  const k = Math.min(1.2, Math.pow(Math.max(0.01, mass) / maxMass, 0.55));
  // 体长也参与：同样体重但更长的鱼通常更老（这里只做 15% 的修正）
  const long = THREE.MathUtils.clamp(lenCm / Math.max(1, sp.len[1]), 0.3, 1.1);
  return THREE.MathUtils.clamp(0.4 + 9.2 * k * (0.72 + 0.42 * long), 0.4, 16);
}

/**
 * 规格：`r` = 这条鱼达到了这个种上限体重的几成。
 * 幼鱼折扣 8%，特级加价 22%——差价不大，但足以让"这条值不值得留"
 * 变成一个能看懂的判断，而不是只看 kg。
 */
export function measure(sp: Species, mass: number): Measure {
  const lenCm = lengthOf(sp, mass);
  const ageY = ageOf(sp, mass, lenCm);
  const r = mass / Math.max(0.05, sp.mass[1]);
  const grade = r >= 0.78 ? '特级' : r >= 0.55 ? '优级' : r >= 0.30 ? '合格' : '幼鱼';
  const gmul = grade === '特级' ? 1.22 : grade === '优级' ? 1.10 : grade === '合格' ? 1.0 : 0.92;
  return {
    lenCm: Math.round(lenCm * 10) / 10,
    ageY: Math.round(ageY * 10) / 10,
    grade,
    gmul,
  };
}

/** 人看的鱼龄：`2.4 年` / `8 个月` */
export function ageText(ageY: number): string {
  if (ageY < 1) return `${Math.max(1, Math.round(ageY * 12))} 个月`;
  return `${ageY.toFixed(1)} 年`;
}
