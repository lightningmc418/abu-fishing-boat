/**
 * 海面高度函数的 CPU 版本。
 *
 * 它与 `scene/sea.ts` 顶点着色器里的 `waveHeight` 是同一个公式。
 * 这点很关键：浮标必须坐在**同一套波形**上，否则浮标会浮在浪面之上或陷进水里，
 * 而玩家会立刻发现"这个东西没有真的在水上"。
 *
 * 唯一差异是衰减用的距离：着色器里 `atten` 跟随顶点位置，这里跟随世界坐标，
 * 近岸（<30m）范围内两者一致。
 */
const smoothstep = (edge0: number, edge1: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
};

export function waveHeightAt(x: number, z: number, t: number): number {
  const warp =
    Math.sin(x * 0.31 + z * 0.17) * 1.65 +
    Math.sin(z * 0.23 - x * 0.11) * 1.05 +
    Math.sin((x + z) * 0.071) * 2.3;

  let h = 0;
  h += Math.sin(x * 0.3 + z * 0.18 + t * 1.3 + warp) * 0.11;
  h += Math.sin(-x * 0.165 + z * 0.27 - t * 1.05 + warp * 0.72) * 0.082;
  h += Math.sin(x * 0.33 - z * 0.31 + t * 1.6 + warp * 1.31) * 0.052;
  h += Math.sin(x * 0.52 + z * 0.55 + t * 2.1 + warp * 1.9) * 0.028;

  const atten = 1 - smoothstep(30, 260, Math.hypot(x, z));
  return h * atten;
}

/** 浮标吃水线：略低于波面，看起来才是"浸在水里"而不是贴在浪上 */
export const FLOAT_DRAFT = 0.028;

/* ---------------- 渲染面高度 ----------------
 * 海面网格是 3400m / 170 段，一格 20m，顶点级远稀于波浪波长。
 * 也就是说屏幕上看到的水面**不等于**上面的解析波形，而是顶点高度插值出来的。
 *
 * 直接拿解析值当水面用，浮标最多会被埋到水面下 10cm——正好是浮标半径，
 * 于是"浮标消失了"。这里按网格插值算，浮标就真的坐在渲染出来的那张面上。
 */
export const SEA_SIZE = 3400;
export const SEA_SEGMENTS = 170;
const SEA_CELL = SEA_SIZE / SEA_SEGMENTS;
const SEA_HALF = SEA_SIZE / 2;

function vertexHeight(ix: number, iz: number, t: number) {
  const x = -SEA_HALF + ix * SEA_CELL;
  const z = -SEA_HALF + iz * SEA_CELL;
  const atten = 1 - smoothstep(30, 260, Math.hypot(x, z));
  return waveHeightAtRaw(x, z, t) * atten;
}

/** 与 sea.ts 顶点着色器同式，但去掉衰减（衰减在顶点层处理） */
function waveHeightAtRaw(x: number, z: number, t: number): number {
  const warp =
    Math.sin(x * 0.31 + z * 0.17) * 1.65 +
    Math.sin(z * 0.23 - x * 0.11) * 1.05 +
    Math.sin((x + z) * 0.071) * 2.3;
  let h = 0;
  h += Math.sin(x * 0.3 + z * 0.18 + t * 1.3 + warp) * 0.11;
  h += Math.sin(-x * 0.165 + z * 0.27 - t * 1.05 + warp * 0.72) * 0.082;
  h += Math.sin(x * 0.33 - z * 0.31 + t * 1.6 + warp * 1.31) * 0.052;
  h += Math.sin(x * 0.52 + z * 0.55 + t * 2.1 + warp * 1.9) * 0.028;
  return h;
}

/** 水面在 (x,z) 处的实际渲染高度 */
export function surfaceHeightAt(x: number, z: number, t: number): number {
  const gx = (x + SEA_HALF) / SEA_CELL;
  const gz = (z + SEA_HALF) / SEA_CELL;
  const ix = Math.floor(gx);
  const iz = Math.floor(gz);
  const fx = gx - ix;
  const fz = gz - iz;

  const h00 = vertexHeight(ix, iz, t);
  const h10 = vertexHeight(ix + 1, iz, t);
  const h01 = vertexHeight(ix, iz + 1, t);
  const h11 = vertexHeight(ix + 1, iz + 1, t);

  // PlaneGeometry 的两个三角形沿 (0,0)-(1,1) 对角线切分，
  // 所以下三角和上三角各用各的平面方程，和 GPU 光栅化完全一致
  if (fx + fz <= 1) {
    return h00 + (h10 - h00) * fx + (h01 - h00) * fz;
  }
  return h11 + (h01 - h11) * (1 - fx) + (h10 - h11) * (1 - fz);
}
