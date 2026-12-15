/**
 * 上鱼动画的纯数学曲线（不依赖 three / DOM，方便单测连续性）。
 *
 * 整条动画按 **G2 连续** 拼接：位置、速度、加速度在每个节点都连续
 * （时间参数曲线的二阶导连续 ⇒ 曲率连续，不会在接缝处"折一下"）。
 *
 * 做法：
 *   - 段内的时间参数化统一用五次 smootherstep（两端一、二阶导都是 0）；
 *   - 摆动的标量曲线用两段五次 Hermite，节点处速度、加速度显式对齐；
 *   - 摇晃/拖尾的包络用 bell5 = (4u(1−u))³（端点是三阶零点，一二阶导为 0）。
 *
 * 时间轴（秒）：
 *   0 ~ .24     抽飞：弹性能把鱼从水面甩到镜头右上过冲点（位移 = hero + A）
 *   .24 ~ .50   摆到对面左下极值（位移 = hero − r·A），极值处速度 0、带回弹加速度
 *   .50 ~ .74   摆回眼前亮相（位移 = hero），速度、加速度归零
 *   .74 ~ 1.08  摆回竿梢挂点（位移/姿态插值，端点一二阶导 0）
 *   ≥ 1.08      挂稳，沿用竿梢下的挣扎
 */

/** 抽飞段结束（甩到右上过冲点）的时刻 */
export const CATCH_LAUNCH = 0.24;
/** 摆到对面极值的时刻 */
export const CATCH_ACROSS = 0.50;
/** 回到眼前亮相的时刻（摆动结束、摆回竿梢起点） */
export const CATCH_STOP = 0.74;
/** 从眼前荡回竿梢挂点用时 */
export const CATCH_BACK = 0.34;
/** 整段上鱼动画结束时刻 */
export const CATCH_END = CATCH_STOP + CATCH_BACK;
/** 钓获卡等动画演完再弹（main.ts 用它延时 showCatch） */
export const CATCH_CARD_DELAY_MS = Math.round(CATCH_END * 1000);

/** 对面极值的摆幅（以过冲偏移 A 为单位）；为负表示在过冲点另一侧 */
const ACROSS_R = 0.55;
/** 极值处的回弹加速度（标量 s 的二阶导，s 无量纲、t 为秒）：给摆动一点弹性 */
const ACROSS_ACC = 78;

/** 五次 smootherstep：6u⁵−15u⁴+10u³，两端 v=0、a=0，段内 C∞ */
export function smoother5(u: number): number {
  const x = u < 0 ? 0 : u > 1 ? 1 : u;
  return x * x * x * (x * (x * 6 - 15) + 10);
}

/**
 * 五次 Hermite 段：给定两端的位置、速度、加速度，段内是一条 C∞ 的五次曲线。
 * 相邻段只要在节点上位置/速度/加速度对齐，拼起来就是 C2（G2）。
 */
export function hermite5(
  u: number,
  p0: number,
  p1: number,
  v0: number,
  v1: number,
  a0: number,
  a1: number,
  T: number,
): number {
  const x = u < 0 ? 0 : u > 1 ? 1 : u;
  const x2 = x * x;
  const x3 = x2 * x;
  const x4 = x3 * x;
  const x5 = x4 * x;
  const h00 = 1 - 10 * x3 + 15 * x4 - 6 * x5;
  const h10 = x - 6 * x3 + 8 * x4 - 3 * x5;
  const h20 = 0.5 * x2 - 1.5 * x3 + 1.5 * x4 - 0.5 * x5;
  const h01 = 10 * x3 - 15 * x4 + 6 * x5;
  const h11 = -4 * x3 + 7 * x4 - 3 * x5;
  const h21 = 0.5 * x3 - x4 + 0.5 * x5;
  const T2 = T * T;
  return (
    h00 * p0 +
    h10 * T * v0 +
    h20 * T2 * a0 +
    h01 * p1 +
    h11 * T * v1 +
    h21 * T2 * a1
  );
}

/**
 * 五次钟形包络：`(4u(1−u))³`，u∈[0,1] 时 0→1→0。
 * 两端是三阶零点，所以值、一阶导、二阶导在端点全为 0，
 * 拿它乘任何有界的摇晃/拖尾项，都不会在段首段尾把速度或加速度带跳。
 */
export function bell5(u: number): number {
  const x = u < 0 ? 0 : u > 1 ? 1 : u;
  const k = 4 * x * (1 - x);
  return k * k * k;
}

/**
 * 摆动段的标量 s(t)：1（右上过冲）→ −r（对面左下极值）→ 0（回到眼前）。
 * 两段五次 Hermite 在 CATCH_ACROSS 处以相同位置、速度 0、加速度 +ACC 相接，
 * 在 CATCH_LAUNCH / CATCH_STOP 两端速度为 0、加速度为 0，能与抽飞/摆回段 C2 拼接。
 */
export function catchSwingScalar(t: number): number {
  if (t <= CATCH_LAUNCH) return 1;
  if (t >= CATCH_STOP) return 0;
  if (t < CATCH_ACROSS) {
    const T = CATCH_ACROSS - CATCH_LAUNCH;
    return hermite5((t - CATCH_LAUNCH) / T, 1, -ACROSS_R, 0, 0, 0, ACROSS_ACC, T);
  }
  const T = CATCH_STOP - CATCH_ACROSS;
  return hermite5((t - CATCH_ACROSS) / T, -ACROSS_R, 0, 0, 0, ACROSS_ACC, 0, T);
}
