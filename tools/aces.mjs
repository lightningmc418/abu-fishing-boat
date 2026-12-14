/**
 * ACES 反解工具。
 *
 * 用途：概念图的颜色是「最终显示值」（sRGB）。而着色器必须输出「线性场景值」，
 * 中间还夹着 ACES 色调映射和 sRGB 编码。靠肉眼试色是无效的——
 * ACES 会压高光、去饱和，输入 1.0 出来只有 0.8 左右，怎么调都对不上。
 *
 * 这个脚本把目标色反解成着色器应该填的线性值，让"对齐概念图"变成一道算术题。
 */

const ACES_IN = [
  [0.59719, 0.35458, 0.04823],
  [0.076, 0.90834, 0.01566],
  [0.0284, 0.13383, 0.83777],
];
const ACES_OUT = [
  [1.60475, -0.53108, -0.07367],
  [-0.10208, 1.10813, -0.00605],
  [-0.00327, -0.07276, 1.07602],
];

const mul = (m, v) => [
  m[0][0] * v[0] + m[0][1] * v[1] + m[0][2] * v[2],
  m[1][0] * v[0] + m[1][1] * v[1] + m[1][2] * v[2],
  m[2][0] * v[0] + m[2][1] * v[1] + m[2][2] * v[2],
];

const rrt = (v) => {
  const a = v * (v + 0.0245786) - 0.000090537;
  const b = v * (0.983729 * v + 0.432951) + 0.238081;
  return a / b;
};

const sat = (v) => Math.min(1, Math.max(0, v));

export function acesForward(lin, exposure) {
  const s = exposure / 0.6;
  let c = [lin[0] * s, lin[1] * s, lin[2] * s];
  c = mul(ACES_IN, c);
  c = [rrt(c[0]), rrt(c[1]), rrt(c[2])];
  c = mul(ACES_OUT, c);
  return [sat(c[0]), sat(c[1]), sat(c[2])];
}

export const srgbEncode = (v) =>
  v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;

export const srgbDecode = (v) =>
  v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);

/** 目标 sRGB(0..1) → 需要的线性场景值 */
export function acesInverse(targetSrgb, exposure, guess = [0.5, 0.5, 0.5]) {
  const target = targetSrgb.map(srgbDecode);
  let x = [...guess];

  for (let iter = 0; iter < 60; iter++) {
    const f = acesForward(x, exposure);
    const err = [target[0] - f[0], target[1] - f[1], target[2] - f[2]];
    if (Math.hypot(...err) < 1e-5) break;

    // 数值雅可比
    const J = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
    for (let k = 0; k < 3; k++) {
      const d = Math.max(1e-5, Math.abs(x[k]) * 1e-4);
      const xp = [...x];
      xp[k] += d;
      const fp = acesForward(xp, exposure);
      for (let i = 0; i < 3; i++) J[i][k] = (fp[i] - f[i]) / d;
    }

    // 3x3 高斯消元解 J * dx = err
    const A = J.map((row, i) => [...row, err[i]]);
    for (let c = 0; c < 3; c++) {
      let p = c;
      for (let r = c + 1; r < 3; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
      [A[c], A[p]] = [A[p], A[c]];
      if (Math.abs(A[c][c]) < 1e-12) return x;
      for (let r = 0; r < 3; r++) {
        if (r === c) continue;
        const factor = A[r][c] / A[c][c];
        for (let k = c; k <= 3; k++) A[r][k] -= factor * A[c][k];
      }
    }
    const dx = [A[0][3] / A[0][0], A[1][3] / A[1][1], A[2][3] / A[2][2]];

    // 阻尼，避免非线性区震荡
    for (let k = 0; k < 3; k++) x[k] = Math.max(0, x[k] + dx[k] * 0.85);
  }
  return x;
}

export const hex2rgb = (hex) => {
  const n = parseInt(hex.replace('#', ''), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
};

const toHex = (rgb) =>
  '#' +
  rgb
    .map((v) =>
      Math.round(sat(v) * 255)
        .toString(16)
        .padStart(2, '0'),
    )
    .join('');

// 直接运行时：node tools/aces.mjs
if (process.argv[1].endsWith('aces.mjs')) {
  const exposure = Number(process.argv[2] ?? 0.86);
  const targets = {
    'sky-top       #91beff': '#91beff',
    'sky-mid       #baeaff': '#baeaff',
    'sky-horizon   #cdf2ff': '#cdf2ff',
    'water-far     #65d7ff': '#65d7ff',
    'water-mid     #62d9fd': '#62d9fd',
    'water-teal    #58c5d3': '#58c5d3',
    'deck-lit      #eaf9fe': '#eaf9fe',
    'deck-shade    #9dcde5': '#9dcde5',
    'rail          #86ffff': '#86ffff',
  };
  console.log(`exposure = ${exposure}\n`);
  for (const [label, hex] of Object.entries(targets)) {
    const lin = acesInverse(hex2rgb(hex), exposure);
    const round = acesForward(lin, exposure);
    console.log(
      `${label}  →  linear(${lin.map((v) => v.toFixed(3)).join(', ')})  校验 ${toHex(round)}`,
    );
  }
}
