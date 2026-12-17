import * as THREE from 'three';
import { PALETTE } from '../palette';


const VERT = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const FRAG = /* glsl */ `
precision highp float;
uniform vec3 uTop;
uniform vec3 uMid;
uniform vec3 uHorizon;
uniform vec3 uSunDir;
uniform vec3 uMoonDir;
uniform vec3 uMoonCol;
uniform float uMoonAmt;
uniform float uTime;
uniform float uCloud;
uniform float uStorm;
uniform float uCloudIn;
uniform float uSunAmt;
uniform vec3 uSunCol;
uniform vec3 uCloudCol;
uniform float uStars;
varying vec3 vDir;

float hash21(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x),
    mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

// 晴天和雨天共用四层噪声。
float fbm4(vec2 p) {
  float s = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) {
    s += a * vnoise(p);
    p = mat2(0.80, 0.60, -0.60, 0.80) * p * 2.03 + vec2(13.7, 7.3);
    a *= 0.5;
  }
  return s / 0.9375;
}


void main() {
  vec3 d = normalize(vDir);
  float h = clamp(d.y, 0.0, 1.0);

  /* 三段渐变，不是两段。
   *
   * 两段怎么调都差 20 个蓝：照片里的天空渐变是大气散射的物理曲线，
   * 不是 sRGB 空间里的一条直线，用 mix(horizon, top, pow(...)) 拟合
   * 必然顾此失彼——中段要么发白要么发灰。
   *
   * 三段色全部直接采样自参考图：
   *   h=0     地平线  (168,212,255)
   *   h=0.21  仰角 12° (109,131,208)
   *   h=0.39  仰角 23° (36,56,158)
   * 两段 smoothstep 各自负责一个区间，接缝在 0.19 附近重叠，不会出现硬边。
   */
  vec3 col = mix(uHorizon, uMid, smoothstep(0.0, 0.20, h));
  col = mix(col, uTop, smoothstep(0.18, 0.40, h));

  /* ---------------- 云层 ---------------- */
  float el = asin(clamp(d.y, -1.0, 1.0));
  float nearH = smoothstep(0.004, 0.075, el);
  vec3 cloudCol = uCloudCol;
  // 空气透视：低仰角的云被大气冲淡，向地平线色靠
  // 空气透视的"亮端"不能是纯白：夜晚那样会给云灌进 35% 白，
  // 整片云在夜空里发灰。改成跟着云的受光色走
  float cLum = clamp(dot(uCloudCol, vec3(0.33, 0.5, 0.17)) * 1.7, 0.0, 1.0);
  vec3 tint = mix(mix(uHorizon, vec3(1.0), 0.25), vec3(1.0), smoothstep(0.0, 0.35, el));
  tint *= 0.34 + 0.66 * cLum;
  cloudCol = mix(cloudCol, tint, 0.35);

  // uCloud 是总开关：水面反射时不需要云（反射里加云又贵又脏）
  /* ---- 太阳 / 月亮圆盘（两个各自独立，同时挂在天上） ----
   * 之前这里只有 pow(sd, 900) 一团高斯光晕：能量全挤在一个点上，
   * 又小又淡，天空底色一压就看不见，月亮更是根本没画。
   * 现在按 CPU 给的两条固定弧线各画一个盘面：
   *   太阳 = 硬边圆盘（角半径 ~1.2°）+ 光环；落到海平线以下就归零
   *   月亮 = 大一圈（~2.2°）的冷白盘，中心略暗、边缘略亮
   * 圆盘都画在云层之前（下面），云厚的时候会被云挡掉一部分。
   */
  float sds = max(dot(d, normalize(uSunDir)), 0.0);
  float sunDisc = smoothstep(0.99955, 0.99978, sds);
  col += uSunCol * sunDisc * 1.9 * uSunAmt;
  col += uSunCol * pow(sds, 1600.0) * 0.9 * uSunAmt;
  col += uSunCol * pow(sds, 90.0) * 0.17 * uSunAmt;
  col += uSunCol * pow(sds, 14.0) * 0.05 * uSunAmt;

  float sdm = max(dot(d, normalize(uMoonDir)), 0.0);
  float moonDisc = smoothstep(0.99920, 0.99952, sdm);
  float limb = 0.78 + 0.22 * smoothstep(0.99920, 0.99968, sdm);
  // 用 mix 而不是相加：相加会把盘面冲过 1.0 变成一颗纯白椭圆，
  // 中心暗、边缘亮的层次全丢了；mix 到 0.96 还能留住 limb 的明暗
  col = mix(col, uMoonCol * (0.74 + 0.26 * limb), moonDisc * min(1.0, uMoonAmt * 1.15));
  col += uMoonCol * pow(sdm, 320.0) * 0.16 * uMoonAmt;
  col += uMoonCol * pow(sdm, 22.0) * 0.045 * uMoonAmt;

  // 雨云盖底下的天：先压成灰（不是晴蓝），缝里才是"亮灰"而非蓝天；
  // 顺带把缝里漏出的日/月晕压住，阵雨天不该看见一轮亮太阳
  col = mix(col, uHorizon, 0.58 * uStorm * uCloudIn);

  // 透视云层，暗底和向光的亮边随昼夜过渡。
  float night = smoothstep(0.0,0.22,-uSunDir.y);
  vec2 sheet = d.xz * 1.45 / (h + 0.075) + vec2(uTime * 0.012,1.7);
  float field = fbm4(sheet);
  float bank = smoothstep(0.525,0.655,field) * nearH * (1.0-uStorm) * uCloudIn * uCloud;
  float rim = (1.0-smoothstep(0.55,0.81,field)) * (0.48+0.52*smoothstep(-0.01,0.01,dFdy(field)));
  vec3 cotton = mix(vec3(0.27,0.44,0.91),vec3(1.12),rim);
  cotton = mix(cotton,vec3(0.055,0.11,0.56)*(0.27+rim),night);
  bank *= max(night*0.54,smoothstep(0.04,0.42,uSunDir.y)) * 0.92;
  col = mix(col,cotton,bank);

  /* ---------------- 雨云：低而厚的阴云盖 ----------------
   * 阵雨不是"晴天那几朵碎云再蓝一点"，而是一整片压得很低的云盖：
   * 九成以上的天被连成片的灰云铺满，只在云盖薄的地方漏几道灰白亮缝。
   *
   *   - 坐标是**云平面投影**（d.xz / d.y）：头顶云块大、越往地平线
   *     越扁越密，读起来像一片悬在船头上方的云底，而不是贴在球面上的墙纸；
   *   - 阈值 lo 随 uStorm（0 晴 → 1 雨）下压，云盖从几片薄云长成满天的盖；
   *   - 云盖内部按 fbm 值分厚薄：厚的中心压暗（云底吸光），薄边留亮，
   *     这样满天灰里仍有起伏，不会变成一张均匀的灰纸；
   *   - 地平线附近淡出并并入地平线雾色，避免云底与海雾之间出现硬边。
   */
  if (uStorm > 0.001) {
    vec2 pp = d.xz / (max(d.y, 0.0) + 0.16);
    pp = pp * 1.05 - vec2(uTime * 0.0062, uTime * 0.0024);
    float n = fbm4(pp);
    // 边缘再撒一点高频碎絮，云盖边缘才毛躁
    n += (vnoise(pp * 5.1 + vec2(3.7, 1.9)) - 0.5) * 0.08;

    float lo = mix(0.92, 0.235, uStorm);
    float deck = smoothstep(lo, lo + 0.17, n);
    float thick = smoothstep(lo + 0.02, lo + 0.30, n);

    vec3 deckCol = cloudCol * mix(1.03, 0.46, thick);
    // 越靠近地平线云底越薄、越被低空气溶胶提亮
    deckCol = mix(deckCol, uHorizon, smoothstep(0.20, 0.0, el) * 0.52);
    deck *= smoothstep(0.002, 0.055, el);
    col = mix(col, deckCol, clamp(deck * uStorm * uCloud * uCloudIn, 0.0, 1.0));
  }

  // 地平线附近压一层薄雾，让远景有空气透视
  // 雾带只压 0.03（1.7°）以内、强度 0.5。
  // 之前压到 0.038/0.7，地平线上方整片变成白青，
  // 白色的云贴上去和天空同一个色，等于把云擦掉了
  float haze = 1.0 - smoothstep(0.0, 0.030, h);
  col = mix(col, uHorizon, haze * 0.5);

  // 星：只在夜里出现，用方向做 2D 哈希；云量高时被压掉大半
  if (uStars > 0.001) {
    vec2 sp = vec2(atan(d.x,-d.z)*64.0,el*64.0);
    vec2 cell = floor(sp);
    float seed = hash21(cell);
    vec2 offset = vec2(hash21(cell+8.0),hash21(cell+23.0));
    float r = length(fract(sp)-0.25-0.5*offset);
    float star = smoothstep(0.90,0.995,seed) * (1.0-smoothstep(0.042,0.20,r));
    star *= 0.82 + 0.18*sin(uTime*1.8+seed*420.0);
    col += vec3(1.25,1.48,2.0)*star*uStars*(1.0-bank)*smoothstep(0.025,0.14,d.y);
  }

  gl_FragColor = vec4(col, 1.0);
}
`;

export interface Sky {
  mesh: THREE.Mesh;
  update: (t: number) => void;
  /** 逐帧的光照/天色（时段 + 天气） */
  setLook: (l: {
    skyTop: THREE.Color;
    skyMid: THREE.Color;
    skyHorizon: THREE.Color;
    sunDir: THREE.Vector3;
    sunColor: THREE.Color;
    sunAmt: number;
    moonDir: THREE.Vector3;
    moonColor: THREE.Color;
    moonAmt: number;
    stars: number;
    cloud: number;
    cloudColor: THREE.Color;
    /** 雨云盖密度 0 晴 → 1 雨 */
    storm: number;
  }) => void;
}

export function createSky(sunDir: THREE.Vector3, withClouds = true): Sky {
  const geo = new THREE.SphereGeometry(7200, 48, 28);

  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      uTop: { value: new THREE.Color(PALETTE.skyTop) },
      uMid: { value: new THREE.Color(PALETTE.skyMid) },
      uHorizon: { value: new THREE.Color(PALETTE.skyHorizon) },
      uSunDir: { value: sunDir.clone() },
      uMoonDir: { value: new THREE.Vector3(0, -1, 0) },
      uMoonCol: { value: new THREE.Color(0xd8e6ff) },
      uMoonAmt: { value: 0 },
      uTime: { value: 0 },
      uCloud: { value: withClouds ? 1 : 0 },
      uStorm: { value: 0 },
      uCloudIn: { value: 0 },
      uSunAmt: { value: 1 },
      uSunCol: { value: new THREE.Color(0xffffff) },
      uStars: { value: 0 },
      uCloudCol: { value: new THREE.Color(0xffffff) },
    },
    vertexShader: VERT,
    fragmentShader: FRAG,
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = -1000;

  return {
    mesh,
    update(t: number) {
      mat.uniforms.uTime.value = t;
      mat.uniforms.uCloudIn.value = THREE.MathUtils.smoothstep(t, 0, 2.2);
    },
    setLook(l) {
      const u = mat.uniforms;
      (u.uTop.value as THREE.Color).copy(l.skyTop);
      (u.uMid.value as THREE.Color).copy(l.skyMid);
      (u.uHorizon.value as THREE.Color).copy(l.skyHorizon);
      (u.uSunDir.value as THREE.Vector3).copy(l.sunDir);
      (u.uSunCol.value as THREE.Color).copy(l.sunColor);
      u.uSunAmt.value = l.sunAmt;
      (u.uMoonDir.value as THREE.Vector3).copy(l.moonDir);
      (u.uMoonCol.value as THREE.Color).copy(l.moonColor);
      u.uMoonAmt.value = l.moonAmt;
      u.uStars.value = l.stars;
      (u.uCloudCol.value as THREE.Color).copy(l.cloudColor);
      u.uStorm.value = l.storm;
    },
  };
}
