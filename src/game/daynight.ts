import * as THREE from 'three';

import type { GameTime, Weather } from './time';

/**
 * 一天的光：把"时刻"换算成整套色值。
 *
 * 关键帧写在表里，不在代码里连乘。手写一条 `mix(day, night, sin)` 出来的
 * 黄昏永远是"白天变暗"——没有色相偏移，而真实黄昏是整片天从蓝翻成橙、
 * 再从橙落到紫，三个通道各自走不同的曲线。
 *
 * 所以这里列 11 个时刻的关键色，中间线性插值。表好读、好调、好测，
 * 也不怕以后加"阴天/雨天"的第二套覆盖。
 */
interface Key {
  h: number;
  top: number;
  mid: number;
  hor: number;
  sun: number;
  sunI: number;
  haze: number;
  env: number;
  near: number;
  far: number;
  shallow: number;
}

const KEYS: Key[] = [
  { h: 0.0, top: 0x050b1e, mid: 0x0c1730, hor: 0x1d3350, sun: 0xaec6ea, sunI: 0.20, haze: 0.22, env: 0.07, near: 0x101d2c, far: 0x223448, shallow: 0x1b3a44 },
  { h: 4.6, top: 0x0a1530, mid: 0x162a4c, hor: 0x3c4f6a, sun: 0xb9cbe6, sunI: 0.26, haze: 0.28, env: 0.09, near: 0x1a2a3a, far: 0x35485c, shallow: 0x24444c },
  { h: 5.8, top: 0x2a3f74, mid: 0x6c7fa8, hor: 0xc8a894, sun: 0xffb98a, sunI: 0.62, haze: 0.82, env: 0.22, near: 0x53657a, far: 0x8b95a2, shallow: 0x6f8b8e },
  { h: 6.9, top: 0x33538f, mid: 0x93aed3, hor: 0xf0cfb4, sun: 0xffd3a6, sunI: 1.02, haze: 1.55, env: 0.34, near: 0x8aa5b6, far: 0xbcc9cd, shallow: 0x9fbcb4 },
  { h: 8.6, top: 0x27489c, mid: 0x91b5e6, hor: 0xd6eef4, sun: 0xfff6ea, sunI: 1.22, haze: 1.86, env: 0.40, near: 0x8dbcd6, far: 0xa5cfe2, shallow: 0xb7e2da },
  { h: 12.0, top: 0x24439c, mid: 0x8fb4e8, hor: 0xcfeff7, sun: 0xfffdfa, sunI: 1.30, haze: 1.98, env: 0.44, near: 0x8dbcd6, far: 0xa5cfe2, shallow: 0xb7e2da },
  { h: 16.2, top: 0x2b4a96, mid: 0x9db6dd, hor: 0xdcE7e2, sun: 0xfff0dc, sunI: 1.18, haze: 1.80, env: 0.40, near: 0x8fb6c8, far: 0xb2c8cc, shallow: 0xaed3c6 },
  { h: 17.9, top: 0x3b4a86, mid: 0x9b9cbe, hor: 0xf2b183, sun: 0xffb072, sunI: 0.98, haze: 1.25, env: 0.32, near: 0x93959f, far: 0xc4ac9c, shallow: 0x9fa48e },
  { h: 18.9, top: 0x2c3368, mid: 0x6b6f9c, hor: 0xd07a6a, sun: 0xff8158, sunI: 0.60, haze: 0.78, env: 0.22, near: 0x6b6c7c, far: 0x9a8382, shallow: 0x7a7168 },
  { h: 20.2, top: 0x111a3c, mid: 0x263358, hor: 0x4b4a6b, sun: 0x9fb0cf, sunI: 0.28, haze: 0.30, env: 0.10, near: 0x23283a, far: 0x3d4056, shallow: 0x2e3a42 },
  { h: 22.5, top: 0x060d22, mid: 0x0e1a36, hor: 0x223755, sun: 0xaec6ea, sunI: 0.20, haze: 0.22, env: 0.07, near: 0x101d2c, far: 0x223448, shallow: 0x1b3a44 },
  { h: 24.0, top: 0x050b1e, mid: 0x0c1730, hor: 0x1d3350, sun: 0xaec6ea, sunI: 0.20, haze: 0.22, env: 0.07, near: 0x101d2c, far: 0x223448, shallow: 0x1b3a44 },
];

export interface Look {
  skyTop: THREE.Color;
  skyMid: THREE.Color;
  skyHorizon: THREE.Color;
  /** 太阳圆盘：日落后落到地平线以下，被海面遮住（不再瞬间换成月亮） */
  sunDir: THREE.Vector3;
  sunColor: THREE.Color;
  sunAmt: number;
  /** 月亮圆盘：18:00 东边升、6:00 西边落 */
  moonDir: THREE.Vector3;
  moonColor: THREE.Color;
  moonAmt: number;
  /** 星星可见度 0~1 */
  stars: number;
  /** 主光（太阳或月亮） */
  lightDir: THREE.Vector3;
  lightColor: THREE.Color;
  lightIntensity: number;
  hazeIntensity: number;
  envIntensity: number;
  waterNear: THREE.Color;
  waterFar: THREE.Color;
  waterShallow: THREE.Color;
  fog: THREE.Color;
}

const c = (hex: number) => new THREE.Color(hex);

function lerpKey(a: Key, b: Key, k: number): Key {
  const ch = (x: number, y: number) => Math.round((x + (y - x) * k) * 1000) / 1000;
  return {
    h: a.h + (b.h - a.h) * k,
    top: (new THREE.Color(a.top).lerp(c(b.top), k).getHex()),
    mid: (new THREE.Color(a.mid).lerp(c(b.mid), k).getHex()),
    hor: (new THREE.Color(a.hor).lerp(c(b.hor), k).getHex()),
    sun: (new THREE.Color(a.sun).lerp(c(b.sun), k).getHex()),
    sunI: ch(a.sunI, b.sunI),
    haze: ch(a.haze, b.haze),
    env: ch(a.env, b.env),
    near: (new THREE.Color(a.near).lerp(c(b.near), k).getHex()),
    far: (new THREE.Color(a.far).lerp(c(b.far), k).getHex()),
    shallow: (new THREE.Color(a.shallow).lerp(c(b.shallow), k).getHex()),
  };
}

export function makeLook(): Look {
  return {
    skyTop: new THREE.Color(),
    skyMid: new THREE.Color(),
    skyHorizon: new THREE.Color(),
    sunDir: new THREE.Vector3(0, 1, 0),
    sunColor: new THREE.Color(),
    sunAmt: 1,
    moonDir: new THREE.Vector3(0, -1, 0),
    moonColor: new THREE.Color(0xd8e6ff),
    moonAmt: 0,
    stars: 0,
    lightDir: new THREE.Vector3(0, 1, 0),
    lightColor: new THREE.Color(),
    lightIntensity: 1,
    hazeIntensity: 1,
    envIntensity: 0.4,
    waterNear: new THREE.Color(),
    waterFar: new THREE.Color(),
    waterShallow: new THREE.Color(),
    fog: new THREE.Color(),
  };
}

const tmpKey: Key = { ...KEYS[0] };

/** 把当前时刻写进 look（复用对象，不每帧分配） */
export function sampleLook(time: GameTime, out: Look): Look {
  const h = time.hour;
  let i = 0;
  while (i < KEYS.length - 2 && KEYS[i + 1].h <= h) i++;
  const a = KEYS[i];
  const b = KEYS[i + 1];
  const k = (h - a.h) / Math.max(1e-4, b.h - a.h);
  const key = lerpKey(a, b, Math.min(1, Math.max(0, k)));
  Object.assign(tmpKey, key);

  out.skyTop.setHex(tmpKey.top);
  out.skyMid.setHex(tmpKey.mid);
  out.skyHorizon.setHex(tmpKey.hor);
  out.waterNear.setHex(tmpKey.near);
  out.waterFar.setHex(tmpKey.far);
  out.waterShallow.setHex(tmpKey.shallow);
  out.fog.copy(out.skyHorizon);

  // 云 / 雨把整片天压灰、压暗：不是加一层灰，而是**去饱和 + 降亮**，
  // 否则会变成贴了一张灰纸
  const wet = time.weather === 'rain' ? 0.82 : time.weather === 'cloudy' ? 0.34 : 0;
  out.skyTop.lerp(c(0x46545f), wet * 0.62).multiplyScalar(1 - wet * 0.26);
  out.skyMid.lerp(c(0x76848c), wet * 0.60).multiplyScalar(1 - wet * 0.22);
  out.skyHorizon.lerp(c(0xa2aeb2), wet * 0.48).multiplyScalar(1 - wet * 0.12);
  out.waterNear.lerp(out.skyMid, wet * 0.25);
  out.waterFar.lerp(out.skyHorizon, wet * 0.30);
  out.fog.copy(out.skyHorizon);

  /* 太阳/月亮：**固定的两条弧**，轮流上岗。
   *
   * 太阳 6:00 东边（+x）起、12:00 到顶、18:00 西边（-x）落；
   * 月亮 18:00 东边起、24:00 到顶、6:00 西边落，走同一条弧。
   *
   * 弧线从"正午 62°、东西 ±90°"压扁成"正午 28°、东西 ±38°"：
   * 第一人称镜头朝前略俯（fov 70、pitch ≈ -12°），原来太阳一天里
   * 大半时间在画面上沿/侧边外面，所以玩家"看不见太阳和月亮"。
   * 现在整条弧都在正前方海面上方，rising→noon→setting 一整天都在画面里。
   */
  const ARC_X = 0.62;
  const ARC_Y = 0.42;
  const ARC_Z = -0.78;

  const ang = ((h - 6) / 12) * Math.PI;
  const sunUp = Math.sin(ang);
  const sx = Math.cos(ang);
  out.lightDir.set(sx * ARC_X, Math.max(0.06, sunUp * ARC_Y), ARC_Z).normalize();

  // 月亮：18:00 起算，跨过 24:00 要回绕（否则 0~6 点月亮在地平线下）
  const angM = (((((h - 18) % 24) + 24) % 24) / 12) * Math.PI;
  const moonUp = Math.sin(angM);

  /* 太阳与月亮**同时**各自画在天上：日落后太阳沉到海面以下（由海遮住），
   * 月亮从东边升起来。之前只画"当前那个圆盘"，18:00 一到太阳原地消失、
   * 月亮瞬移到东边，正好卡在晚霞最亮的时候，一眼假。
   * 两条轨迹都是固定的圆弧，一天里只沿弧走，不做任何自由运动。 */
  out.sunDir.set(sx * ARC_X, sunUp * ARC_Y, ARC_Z).normalize();
  out.sunColor.setHex(tmpKey.sun);
  // 贴着地平线时淡一点（大气消光），落下去就归零
  out.sunAmt = THREE.MathUtils.clamp((sunUp + 0.03) * 7, 0, 1) * (0.9 + Math.max(0, sunUp) * 1.5) * (1 - wet * 0.55);

  out.moonDir.set(Math.cos(angM) * ARC_X, moonUp * ARC_Y, ARC_Z).normalize();
  out.moonColor.setHex(0xd8e6ff);
  out.moonAmt = THREE.MathUtils.clamp((moonUp + 0.02) * 9, 0, 1) * 0.82 * (1 - wet * 0.55);

  const isNight = sunUp < 0.02;
  if (isNight) {
    // 主光切到月亮（同一条弧）：水面月光带、影子和月光方向才对得上
    out.lightDir.copy(out.moonDir);
    if (out.lightDir.y < 0.08) out.lightDir.y = 0.08;
    out.lightDir.normalize();
    out.stars = THREE.MathUtils.clamp((-sunUp - 0.16) * 4.2, 0, 1) * (time.weather === 'clear' ? 1 : time.weather === 'cloudy' ? 0.3 : 0);
    out.lightColor.setHex(0x9db8dc);
    out.lightIntensity = 0.20 * (1 - wet * 0.5);
  } else {
    out.stars = 0;
    out.lightColor.setHex(tmpKey.sun);
    out.lightIntensity = tmpKey.sunI * (1 - wet * 0.45);
  }

  out.hazeIntensity = tmpKey.haze * (1 - wet * 0.30);
  out.envIntensity = tmpKey.env * (1 - wet * 0.25);
  return out;
}
