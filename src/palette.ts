/**
 * 定稿色板（见 docs/阿布的渔船-需求规格.md 1.4 节）
 * 所有数值直接以 sRGB 空间使用，关闭了 three 的色彩管理，保证画面与色板一一对应。
 */
export const PALETTE = {
  // 千禧年蓝天：顶部是纯正的钴蓝，不带紫。
  // 之前 0x6ba0f8 的红分量偏高，混出来发紫，和 XP 那种干净的天蓝不是一回事
  // 直接从参考图的天空区域采样：顶部 (41,66,158)、12° 处 (109,131,208)、
  // 地平线 (204,236,251)。这三个数比之前手调的任何一组都准
  // 三段采样自参考图：地平线 (168,212,255)、12° 处 (109,131,208)、
  // 23° 处 (36,56,158)。两段渐变怎么调都差 20 个蓝——
  // 照片的渐变是大气散射曲线，不是 sRGB 空间里的直线
  skyTop: 0x24439c,
  skyMid: 0x8fb4e8,
  // 地平线色换成 02 概念图的实测值 (205,252,252)：那一版整个海天交界
  // 是一条**被曝掉的白青光带**，不是一条饱和的蓝天边。
  // 这个数同时喂给天空、雾、水面反射和远景雾化，改一处整条地平线一起对
  skyHorizon: 0xcfeff7,
  seaNear: 0x8dbcd6,
  seaFar: 0xa5cfe2,
  deckWhite: 0xf2f7f9,
  hull: 0xe6eef2,
  metal: 0xc3cfd6,
  shadow: 0xb9cdd6,
  accentBlue: 0x1c9ad6,
  dangerRed: 0xc42b1c,
  accentOrange: 0xf08a3c,
  crateBlue: 0xa9dff0,
  rope: 0xd9d2c2,
  foam: 0xffffff,
  islandGreen: 0xb8ddc8,
} as const;

/** 关键场景高度基准（单位：米） */
export const LAYOUT = {
  waterline: 0,
  deckY: 1.05,
  hullDepth: 1.5,
  eyeHeight: 1.72,
  camZ: 0.78,
} as const;
