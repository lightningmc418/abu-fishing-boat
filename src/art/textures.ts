import * as THREE from 'three';

/**
 * 程序化低分辨率贴图工厂。
 *
 * 核心思路（也是这类复古项目唯一可行的做法）：
 * **不要用建模去表达微小结构，把结构画进贴图里。**
 *
 * 2000 年前后的游戏用 32×32 到 128×128 的小贴图，靠 UV 平铺把
 * 塑料的合模线、金属的拉丝、鱼鳞的排列、绳索的拧股表达出来，
 * 几何体只负责大轮廓。这条路子成本极低、辨识度极高，
 * 而且天然带像素颗粒——正好是我们要的味道。
 *
 * 所有贴图都用 canvas 现画，没有外部素材，也不存在授权问题。
 */

/* ================================================================
 * 基础设施
 * ================================================================ */

function canvasTexWH(
  w: number,
  h: number,
  draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void,
  repeat: [number, number] = [1, 1],
): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  ctx.imageSmoothingEnabled = false;
  draw(ctx, w, h);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(repeat[0], repeat[1]);
  t.magFilter = THREE.NearestFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.anisotropy = 8;
  // 颜色贴图必须声明 sRGB。开了色彩管理后，贴图如果被当成线性数据，
  // 会被多做一次 gamma 解码，结果就是整体褪色、发白、没有对比。
  t.colorSpace = THREE.SRGBColorSpace;
  t.needsUpdate = true;
  return t;
}

function canvasTex(
  size: number,
  draw: (ctx: CanvasRenderingContext2D, s: number) => void,
  repeat: [number, number] = [1, 1],
): THREE.CanvasTexture {
  return canvasTexWH(size, size, (ctx, w) => draw(ctx, w), repeat);
}

/** 圆角矩形路径（canvas 没有现成的；塑料件的孔/卡扣全靠这个圆角） */
function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

/** 确定性伪随机，保证每次刷新纹理一致 */
function rnd(seed: number) {
  let s = seed;
  return () => {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    return s / 0x7fffffff;
  };
}

/** #rrggbb / #rgb → [r,g,b] */
function rgb(hex: string): [number, number, number] {
  let h = hex.replace('#', '');
  if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
  const n = parseInt(h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** 两色按 t 混合 */
function mix(a: string, b: string, t: number, alpha = 1): string {
  const [r1, g1, b1] = rgb(a);
  const [r2, g2, b2] = rgb(b);
  const k = Math.max(0, Math.min(1, t));
  return `rgba(${Math.round(r1 + (r2 - r1) * k)},${Math.round(g1 + (g2 - g1) * k)},${Math.round(
    b1 + (b2 - b1) * k,
  )},${alpha})`;
}

/**
 * 铺一层确定性噪点。`amp` 是**最大不透明度**（0~1）。
 * 这个参数很容易写成"乘数"然后 alpha 冲到 1，整张贴图就变成撒满白芝麻——
 * 所以这里按比例归一到 amp，宁可淡一点也不要有白点。
 */
function grain(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  r: () => number,
  amp: number,
  dark = '0,0,0',
  light = '255,255,255',
) {
  // 按 2×2 打块：逐像素随机会在贴图被放大时读成"竖条纹"
  // （一列像素一个色，放大后就是一条线），打块之后才是颗粒
  for (let y = 0; y < h; y += 2) {
    for (let x = 0; x < w; x += 2) {
      const v = r();
      if (v > 0.55) {
        ctx.fillStyle = `rgba(${light},${(((v - 0.55) / 0.45) * amp).toFixed(3)})`;
        ctx.fillRect(x, y, 2, 2);
      } else if (v < 0.22) {
        ctx.fillStyle = `rgba(${dark},${(((0.22 - v) / 0.22) * amp).toFixed(3)})`;
        ctx.fillRect(x, y, 2, 2);
      }
    }
  }
}

/* ================================================================
 * 鱼皮
 *
 * 低模鱼只有一个球体，所有"这是一条鱼"的信息都必须由贴图承担：
 * 背深腹浅的体色、鳞片排列、体侧斑纹、侧线、腹部反光。
 *
 * UV 约定（SphereGeometry）：
 *   u —— 沿体长绕一圈（头部 ↔ 尾部）
 *   v —— 1 在背部、0 在腹部（canvas 的 y=0 对应 v=1，所以画布顶部就是背）
 * ================================================================ */

export type FishPattern = 'stripes' | 'bands' | 'spots' | 'marbled' | 'plain';

export interface FishSkinOptions {
  /** 背部主色 */
  back: string;
  /** 腹部色 */
  belly: string;
  /** 斑纹色 */
  accent: string;
  /** 斑纹类型 */
  pattern?: FishPattern;
  seed?: number;
  /** 鳞片强度 0~1，大鱼/光身鱼可以调低 */
  scales?: number;
}

const FISH_W = 128;
const FISH_H = 80;

/** 画鱼皮。抽成独立函数，HUD 卡片可以复用它生成缩略图 */
function drawFishSkin(ctx: CanvasRenderingContext2D, w: number, h: number, o: FishSkinOptions) {
  const r = rnd(o.seed ?? 5);
  const accent = o.accent;
  const pattern = o.pattern ?? 'plain';
  const scaleAmt = o.scales ?? 1;

  /* 1. 背腹体色：三段渐变，不是两色线性插值 */
  const g = ctx.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, mix(o.back, '#0b2030', 0.3)); // 背脊压暗，低模球的顶部否则会平
  g.addColorStop(0.22, o.back);
  g.addColorStop(0.5, o.back);
  g.addColorStop(0.68, mix(o.back, o.belly, 0.62));
  g.addColorStop(0.82, o.belly);
  g.addColorStop(1, mix(o.belly, '#ffffff', 0.35));
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);

  /* 2. 体侧斑纹 */
  ctx.save();
  if (pattern === 'stripes') {
    // 竖纹（沿体长重复）：蓝圆鲹、马鲛这一类的体侧横带
    // 体侧横带：要"有"，但不能变成笼子。
    // 宽度 1~2px、间隔 14px、alpha 0.2~0.36，远看是斑驳，近看才是一条条
    for (let x = 0; x < w; x += 14) {
      ctx.fillStyle = mix(accent, o.back, 0.2, 0.2 + r() * 0.16);
      const ww = 1 + Math.floor(r() * 2);
      const top = h * (0.04 + r() * 0.06);
      ctx.fillRect(x, top, ww, h * 0.56);
      // 条纹下缘压一道更深的芯：像素画的老办法，两道色代替抗锯齿
      ctx.fillStyle = mix(accent, '#000000', 0.25, 0.18);
      ctx.fillRect(x + ww / 2, top, 1, h * 0.56);
    }
  } else if (pattern === 'bands') {
    // 纵带（沿体长走向）：带鱼、鲷科的侧带
    for (const y of [h * 0.2, h * 0.36, h * 0.52]) {
      ctx.fillStyle = mix(accent, o.back, 0.2, 0.38);
      ctx.fillRect(0, y, w, 3);
      ctx.fillStyle = 'rgba(255,255,255,0.16)';
      ctx.fillRect(0, y - 1, w, 1);
    }
  } else if (pattern === 'spots') {
    // 斑点：石斑、笛鲷
    for (let i = 0; i < 46; i++) {
      const x = r() * w;
      const y = h * (0.05 + r() * 0.55);
      const rad = 1.5 + r() * 3.2;
      ctx.fillStyle = mix(accent, o.back, 0.1, 0.3 + r() * 0.35);
      ctx.beginPath();
      ctx.ellipse(x, y, rad, rad * 0.85, r() * 3, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (pattern === 'marbled') {
    // 云斑：青石斑的碎斑，用一堆小方块堆出像素云
    for (let i = 0; i < 90; i++) {
      const x = Math.floor(r() * w);
      const y = Math.floor(h * (0.05 + r() * 0.55));
      const s = 1 + Math.floor(r() * 3);
      ctx.fillStyle = mix(accent, o.back, r() * 0.5, 0.22 + r() * 0.3);
      ctx.fillRect(x, y, s + 1, s);
    }
  }
  ctx.restore();

  /* 3. 鳞片：交错排列的半圆
   *
   * 画"下缘弧 + 上缘弧"会围出菱形网格，看起来像编织袋。
   * 真正的鳞片是**一片片半圆叠在一起**：每片填一个极淡的上半圆，
   * 再描一道暗边，相邻两行错半格，重叠关系自己就出来了。
   */
  if (scaleAmt > 0.02) {
    const sw = 11;
    const sh = 8;
    let row = 0;
    for (let y = 0; y < h + sh; y += sh) {
      const off = (row % 2) * (sw / 2);
      for (let x = -sw; x < w + sw; x += sw) {
        const cx = x + off + sw / 2;
        const rad = sw * 0.62;
        // 鳞面：上凸的半圆，极淡的白
        ctx.beginPath();
        ctx.arc(cx, y, rad, Math.PI, Math.PI * 2);
        ctx.fillStyle = `rgba(255,255,255,${(0.07 + r() * 0.05) * scaleAmt})`;
        ctx.fill();
        // 鳞缘：下半弧的暗线，是"一片压着一片"的那条边
        ctx.beginPath();
        ctx.arc(cx, y, rad, 0.1, Math.PI - 0.1);
        ctx.strokeStyle = `rgba(12,36,52,${(0.2 + r() * 0.1) * scaleAmt})`;
        ctx.lineWidth = 1.1;
        ctx.stroke();
      }
      row++;
    }
  }

  /* 3b. 鳃盖：头部那条弧形线
   *
   * SphereGeometry 的 u 是绕 y 轴一圈，u=0.5 正好落在 +x（鱼头）那条经线上，
   * 所以画布中央的一条竖弧就是鳃盖——这是唯一能"指认头部"的标记，
   * 没有它，鱼皮在球上无论怎么转都只是一个花纹壳。
   */
  const gx = Math.round(w * 0.54);
  ctx.beginPath();
  ctx.moveTo(gx - 3, h * 0.16);
  ctx.quadraticCurveTo(gx + 7, h * 0.5, gx - 3, h * 0.84);
  ctx.strokeStyle = 'rgba(14,40,58,0.42)';
  ctx.lineWidth = 2.5;
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(gx - 4.5, h * 0.16);
  ctx.quadraticCurveTo(gx + 5.5, h * 0.5, gx - 4.5, h * 0.84);
  ctx.strokeStyle = 'rgba(255,255,255,0.2)';
  ctx.lineWidth = 1;
  ctx.stroke();

  /* 4. 侧线：一条贯穿体侧的浅线。位置必须贴着中线偏上一点点，
     抬到 0.44 会从背脊上划过去，读成一条拉链 */
  const ly = Math.round(h * 0.52);
  ctx.fillStyle = 'rgba(255,255,255,0.34)';
  for (let x = 0; x < w; x += 5) ctx.fillRect(x, ly, 2, 1);
  ctx.fillStyle = 'rgba(20,50,70,0.12)';
  for (let x = 0; x < w; x += 5) ctx.fillRect(x, ly + 1, 2, 1);

  /* 5. 背脊暗带 + 腹部反光：让球体的上下两极在光照之外还有固有的明度差 */
  const ridge = ctx.createLinearGradient(0, 0, 0, h * 0.16);
  ridge.addColorStop(0, 'rgba(10,28,42,0.28)');
  ridge.addColorStop(1, 'rgba(10,28,42,0)');
  ctx.fillStyle = ridge;
  ctx.fillRect(0, 0, w, h * 0.16);

  const glow = ctx.createLinearGradient(0, h * 0.8, 0, h);
  glow.addColorStop(0, 'rgba(255,255,255,0)');
  glow.addColorStop(1, 'rgba(255,255,255,0.5)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, h * 0.8, w, h * 0.2);

  /* 5a. 体侧金属光：鲹、鲳这一类的体侧会泛一层蓝绿，
   * 位置在背腹之间，只占中间一条带，太宽就变成"涂了漆" */
  const iri = ctx.createLinearGradient(0, h * 0.24, 0, h * 0.62);
  iri.addColorStop(0, 'rgba(120,210,230,0)');
  iri.addColorStop(0.45, 'rgba(150,225,240,0.1)');
  iri.addColorStop(0.75, 'rgba(170,215,245,0.1)');
  iri.addColorStop(1, 'rgba(120,210,230,0)');
  ctx.fillStyle = iri;
  ctx.fillRect(0, h * 0.24, w, h * 0.38);

  /* 5b. 整体提亮：概念图是高调的，鱼若按物理算出来会偏灰。
     一层 8% 的白只抬明度、不洗色相，比调材质颜色更可控 */
  ctx.fillStyle = 'rgba(255,255,255,0.05)';
  ctx.fillRect(0, 0, w, h);

  /* 6. 一层极细的亮鳞（鲹、鲳这一类体侧的反光点） */
  for (let i = 0; i < 70; i++) {
    ctx.fillStyle = r() > 0.5 ? 'rgba(255,255,255,0.26)' : 'rgba(200,232,246,0.24)';
    ctx.fillRect(Math.floor(r() * w), Math.floor(h * (0.2 + r() * 0.5)), 1, 1);
  }
}

export function fishSkin(o: FishSkinOptions): THREE.CanvasTexture {
  return canvasTexWH(FISH_W, FISH_H, (ctx, w, h) => drawFishSkin(ctx, w, h, o));
}

/**
 * 钓获卡片上的鱼形图标。
 * 直接铺一块鱼皮色块，在浅色鱼身上等于一块白灰板；画成侧影之后，
 * 无论什么鱼种、什么配色，一眼都能认出"这是条鱼"。
 */
export function fishBadgeDataURL(o: FishSkinOptions): string {
  const W = 88;
  const H = 56;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, W, H);

  // 尾鳍（先画，被身体压住根部）
  ctx.beginPath();
  ctx.moveTo(W * 0.2, H * 0.5);
  ctx.lineTo(W * 0.03, H * 0.12);
  ctx.lineTo(W * 0.09, H * 0.5);
  ctx.lineTo(W * 0.03, H * 0.88);
  ctx.closePath();
  ctx.fillStyle = o.accent;
  ctx.fill();

  // 身体：椭圆裁切后铺鱼皮
  ctx.save();
  ctx.beginPath();
  ctx.ellipse(W * 0.5, H * 0.5, W * 0.42, H * 0.34, 0, 0, Math.PI * 2);
  ctx.closePath();
  ctx.clip();
  drawFishSkin(ctx, W, H, o);
  ctx.restore();

  // 背鳍
  ctx.beginPath();
  ctx.moveTo(W * 0.42, H * 0.24);
  ctx.lineTo(W * 0.6, H * 0.22);
  ctx.lineTo(W * 0.5, H * 0.04);
  ctx.closePath();
  ctx.fillStyle = o.accent;
  ctx.globalAlpha = 0.85;
  ctx.fill();
  ctx.globalAlpha = 1;

  // 轮廓：鱼身是浅色时，没有描边会和卡片白底糊在一起
  ctx.beginPath();
  ctx.ellipse(W * 0.5, H * 0.5, W * 0.42, H * 0.34, 0, 0, Math.PI * 2);
  ctx.strokeStyle = 'rgba(26, 62, 82, 0.45)';
  ctx.lineWidth = 1.4;
  ctx.stroke();

  // 眼
  ctx.beginPath();
  ctx.arc(W * 0.76, H * 0.44, 3.4, 0, Math.PI * 2);
  ctx.fillStyle = '#f4fbff';
  ctx.fill();
  ctx.beginPath();
  ctx.arc(W * 0.765, H * 0.44, 1.9, 0, Math.PI * 2);
  ctx.fillStyle = '#12212b';
  ctx.fill();

  return c.toDataURL();
}

/** 给 HUD 用的鱼皮缩略图（pattern 当背景铺满一个小圆角块） */
export function fishSkinDataURL(o: FishSkinOptions, width = 96): string {
  const sx = width / FISH_W;
  const c = document.createElement('canvas');
  c.width = Math.round(FISH_W * sx);
  c.height = Math.round(FISH_H * sx);
  const ctx = c.getContext('2d')!;
  ctx.imageSmoothingEnabled = false;
  drawFishSkin(ctx, c.width, c.height, o);
  return c.toDataURL();
}

/* ================================================================
 * 船体与甲板
 * ================================================================ */

/** 甲板：浅色涂层 + 板缝 + 防滑颗粒 + 轻微磨损 */
export function deckTexture(): THREE.CanvasTexture {
  // 平铺尺度必须够大：ExtrudeGeometry 的 UV 以世界单位计，
  // 默认 1 格 1m，会在 6m 长的甲板上铺出 6×6 的方格，像瓷砖
  return canvasTex(
    64,
    (ctx, s) => {
      const r = rnd(7);
      ctx.fillStyle = '#f8f7f3';
      ctx.fillRect(0, 0, s, s);

      // 补漆块：不同批次的漆面明度不同，这是打破大片纯白最有效的一招
      for (let i = 0; i < 4; i++) {
        const x = Math.floor(r() * s);
        const y = Math.floor(r() * s);
        const w = 12 + Math.floor(r() * 26);
        const h = 8 + Math.floor(r() * 18);
        ctx.fillStyle = r() > 0.5 ? 'rgba(214,230,238,0.22)' : 'rgba(255,255,255,0.28)';
        ctx.fillRect(x, y, w, h);
      }

      // 板缝（横向）
      for (let y = 0; y < s; y += 16) {
        ctx.fillStyle = 'rgba(150,178,192,0.28)';
        ctx.fillRect(0, y, s, 1);
        ctx.fillStyle = 'rgba(255,255,255,0.55)';
        ctx.fillRect(0, y + 1, s, 1);
      }

      // 局部水渍
      for (let i = 0; i < 6; i++) {
        const x = Math.floor(r() * s);
        const y = Math.floor(r() * s);
        ctx.fillStyle = 'rgba(168,196,210,0.3)';
        ctx.beginPath();
        ctx.ellipse(x, y, 3 + r() * 6, 2 + r() * 3, r() * 3, 0, Math.PI * 2);
        ctx.fill();
      }

      // 防滑颗粒
      for (let i = 0; i < 260; i++) {
        const x = Math.floor(r() * s);
        const y = Math.floor(r() * s);
        ctx.fillStyle = r() > 0.45 ? 'rgba(176,203,214,0.55)' : 'rgba(255,255,255,0.7)';
        ctx.fillRect(x, y, 1, 1);
      }

      // 磨损斑块
      for (let i = 0; i < 14; i++) {
        const x = Math.floor(r() * s);
        const y = Math.floor(r() * s);
        ctx.fillStyle = 'rgba(196,216,226,0.28)';
        ctx.fillRect(x, y, 3 + Math.floor(r() * 5), 1);
      }
    },
    [1.6, 1.6],
  );
}

/** 玻璃钢船体：白漆 + 极淡的竖向流痕，别做脏，只做"有涂层" */
export function hullTexture(): THREE.CanvasTexture {
  return canvasTex(
    64,
    (ctx, s) => {
      const r = rnd(21);
      ctx.fillStyle = '#f4fafc';
      ctx.fillRect(0, 0, s, s);
      for (let i = 0; i < 40; i++) {
        const x = Math.floor(r() * s);
        const w = 1 + Math.floor(r() * 2);
        const h = 6 + Math.floor(r() * 22);
        const y = Math.floor(r() * s);
        ctx.fillStyle = `rgba(214,232,240,${0.16 + r() * 0.2})`;
        ctx.fillRect(x, y, w, h);
      }
      // 分模线
      ctx.fillStyle = 'rgba(196,216,226,0.5)';
      ctx.fillRect(0, s / 2, s, 1);
    },
    [1.2, 1.2],
  );
}

/** 拉丝金属：水平细线 */
export function metalTexture(): THREE.CanvasTexture {
  return canvasTex(64, (ctx, s) => {
    const r = rnd(33);
    ctx.fillStyle = '#c9d5dc';
    ctx.fillRect(0, 0, s, s);
    for (let y = 0; y < s; y++) {
      const v = 0.5 + r() * 0.5;
      ctx.fillStyle = `rgba(255,255,255,${v * 0.22})`;
      ctx.fillRect(0, y, s, 1);
      ctx.fillStyle = `rgba(120,146,160,${(1 - v) * 0.18})`;
      ctx.fillRect(0, y, s, 1);
    }
  });
}

/**
 * 镀铬栏杆用的"环境条纹"。
 * 金属的观感八成来自反射，但环境贴图是均匀天空时，圆管会变成一条灰棍。
 * 叠一张竖向亮暗条纹上去，圆管转动时高光就会沿长度流动，这是老引擎的做法。
 */
export function chromeTexture(): THREE.CanvasTexture {
  return canvasTex(64, (ctx, s) => {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, s, s);
    // 沿 u（环向）扫一条亮带：圆柱的高光沿长度方向延伸、环向一圈有亮暗，
    // 渐变必须走在 u 上，走 v 会变成"管子上套了几道箍"
    const g = ctx.createLinearGradient(0, 0, s, 0);
    g.addColorStop(0.0, 'rgba(255,255,255,0)');
    g.addColorStop(0.42, 'rgba(255,255,255,0.9)');
    g.addColorStop(0.5, 'rgba(226,244,252,0.65)');
    g.addColorStop(0.58, 'rgba(255,255,255,0.9)');
    g.addColorStop(1.0, 'rgba(190,214,226,0.0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, s, s);
    // 极淡的竖向接缝，让长管子不是一整条无缝亮带
    ctx.fillStyle = 'rgba(160,186,198,0.16)';
    ctx.fillRect(0, 0, 1, s);
  });
}

/**
 * 塑料件通用膜：细颗粒 + 极淡的色差。
 * RoundedBoxGeometry 每面 UV 都是 0~1，所以这层只能是"无方向"的，
 * 有方向的结构（合模线、贴纸）一律做成独立的薄片贴上去。
 */
export function plasticGrainTexture(): THREE.CanvasTexture {
  return canvasTex(64, (ctx, s) => {
    const r = rnd(61);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, s, s);
    grain(ctx, s, s, r, 0.16);
    // 模压留下的轻微云斑
    for (let i = 0; i < 10; i++) {
      ctx.fillStyle = r() > 0.5 ? 'rgba(226,236,242,0.35)' : 'rgba(255,255,255,0.5)';
      ctx.beginPath();
      ctx.ellipse(r() * s, r() * s, 4 + r() * 10, 3 + r() * 7, r() * 3, 0, Math.PI * 2);
      ctx.fill();
    }
  });
}

/** 泡沫箱：细密的闭孔颗粒，比塑料膜更密更暗 */
export function foamGrainTexture(): THREE.CanvasTexture {
  return canvasTex(64, (ctx, s) => {
    const r = rnd(88);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, s, s);
    for (let i = 0; i < 900; i++) {
      const x = Math.floor(r() * s);
      const y = Math.floor(r() * s);
      ctx.fillStyle = r() > 0.5 ? 'rgba(214,228,236,0.5)' : 'rgba(255,255,255,0.8)';
      ctx.fillRect(x, y, 1, 1);
    }
    // 发泡不均的大泡孔
    for (let i = 0; i < 24; i++) {
      ctx.strokeStyle = 'rgba(206,222,232,0.55)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(r() * s, r() * s, 1 + r() * 2, 0, Math.PI * 2);
      ctx.stroke();
    }
  });
}

/* ================================================================
 * 搏斗水花
 * ================================================================ */

/**
 * 鱼在水里翻腾时的白沫贴图（透明底，环形碎裂水花）。
 *
 * 之前直接画一圈实心白 RingGeometry，在 9m 外读成"水面漂着一个白盘子"。
 * 改成噪点水沫：环形分布的白点和短弧、边缘随机散开，透明底，
 * 叠在鱼身边才像被搅起来的水花而不是几何环。
 */
export function splashFoamTexture(): THREE.CanvasTexture {
  return canvasTexWH(128, 128, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    const r = rnd(311);
    const cx = w / 2;
    const cy = h / 2;
    // 环带内密、内外稀的泡沫粒：越靠环中心越实
    for (let i = 0; i < 760; i++) {
      const a = r() * Math.PI * 2;
      const band = 0.34 + (r() + r() - 1) * 0.16;
      const rad = band * w;
      const x = cx + Math.cos(a) * rad;
      const y = cy + Math.sin(a) * rad;
      const size = 0.5 + r() * 2.4;
      const alpha = 0.18 + r() * 0.62;
      ctx.fillStyle = `rgba(244,251,255,${alpha.toFixed(2)})`;
      ctx.beginPath();
      ctx.arc(x, y, size, 0, Math.PI * 2);
      ctx.fill();
    }
    // 零星甩出去的水珠（环内外都有，给"翻腾"的飞溅感）
    for (let i = 0; i < 110; i++) {
      const a = r() * Math.PI * 2;
      const rad = (0.16 + r() * 0.32) * w;
      const x = cx + Math.cos(a) * rad;
      const y = cy + Math.sin(a) * rad;
      ctx.strokeStyle = `rgba(250,254,255,${(0.25 + r() * 0.45).toFixed(2)})`;
      ctx.lineWidth = 0.8 + r() * 1.1;
      const len = 1.2 + r() * 2.6;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + Math.cos(a) * len, y + Math.sin(a) * len);
      ctx.stroke();
    }
  });
}

/* ================================================================
 * 装备
 * ================================================================ */

/** 塑料筐：菱形网格 + 加强筋 + 边缘磨白 */
export function crateTexture(base: string, line: string): THREE.CanvasTexture {
  const t = canvasTex(64, (ctx, s) => {
    const r = rnd(45);
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, s, s);

    /* 筐壁的孔：**16px 一格、10px 一个孔**。
     *
     * 原来是 10px 一格、5px 一孔再 repeat(4,4)，孔只有 3cm——
     * 在甲板上读出来是一片"蓝色华夫饼"，不是鱼筐。
     * 真实周转筐的孔是 4~5cm，格数也更少，孔边是圆角。
     */
    for (let y = 0; y < s; y += 16) {
      for (let x = 0; x < s; x += 16) {
        ctx.fillStyle = 'rgba(24,72,92,0.42)';
        roundRect(ctx, x + 3, y + 3, 10, 10, 3);
        ctx.fill();
        ctx.fillStyle = 'rgba(255,255,255,0.45)';
        roundRect(ctx, x + 3, y + 2, 10, 1.6, 0.8);
        ctx.fill();
      }
    }

    // 横向加强筋：两道，压住孔的节奏
    for (const y of [14, 46]) {
      ctx.fillStyle = line;
      ctx.fillRect(0, y, s, 2.5);
      ctx.fillStyle = 'rgba(255,255,255,0.55)';
      ctx.fillRect(0, y - 1.2, s, 1.2);
    }

    // 使用痕迹：摩擦发白 + 一点水渍
    for (let i = 0; i < 16; i++) {
      ctx.fillStyle = 'rgba(255,255,255,0.5)';
      ctx.fillRect(r() * s, r() * s, 1 + r() * 4, 1);
    }
  });
  // 一块筐壁约 0.46m 宽。贴图铺 1.44 次 → 一格 5cm、孔 5cm、筋 3cm
  t.repeat.set(1.44, 1.44);
  return t;
}

/** 塑料筐的镂空 alpha：真正的孔，能看见里面的东西 */
export function crateAlphaTexture(): THREE.CanvasTexture {
  return canvasTex(64, (ctx, s) => {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, s, s);
    ctx.fillStyle = '#000000';
    for (let y = 0; y < s; y += 16) {
      for (let x = 0; x < s; x += 16) {
        // 孔和颜色图里的暗格完全对齐：10px 的方孔 + 3px 圆角
        roundRect(ctx, x + 3, y + 3, 10, 10, 3);
        ctx.fill();
      }
    }
  });
}

/**
 * 橙色水桶：环向展开图。
 * u 绕桶一圈、v 沿桶高，所以横向的箍、纵向的加强筋都能精确画。
 */
export function bucketTexture(): THREE.CanvasTexture {
  return canvasTexWH(96, 48, (ctx, w, h) => {
    const r = rnd(19);
    // 桶身基色：02 概念图里这是一只**半透明浅蓝塑料桶**，不是橙色铁桶。
    // 橙色在这套高调冷色画面里是唯一的暖色，反而把视线从鱼竿上拽走；
    // 而且实心橙桶和"塑料件都是半透明"的整体语言不一致
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, '#e2f4fd');
    g.addColorStop(0.5, '#c6e8f7');
    g.addColorStop(1, '#a8d4e8');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);

    // 两道环箍：桶身的加强环，是水桶最容易被认出的结构。
    // 三道会读成竹编，两道才是注塑桶
    for (const y of [h * 0.16, h * 0.66]) {
      ctx.fillStyle = 'rgba(255,255,255,0.42)';
      ctx.fillRect(0, y, w, 2);
      ctx.fillStyle = 'rgba(96,140,162,0.34)';
      ctx.fillRect(0, y + 2, w, 2);
      ctx.fillStyle = 'rgba(255,255,255,0.26)';
      ctx.fillRect(0, y + 4, w, 1);
    }

    // 纵向加强筋：注塑桶只有 4 条。alpha 必须很低——
    // 贴图沿环向只有 96px，1px 的线在桶身上会被放大成一条很宽的色带
    for (let x = 0; x < w; x += w / 4) {
      ctx.fillStyle = 'rgba(255,255,255,0.07)';
      ctx.fillRect(x, 0, 1, h);
      ctx.fillStyle = 'rgba(92,134,156,0.09)';
      ctx.fillRect(x + 1, 0, 1, h);
    }

    // 磨损：桶底边缘拖出来的白痕
    for (let i = 0; i < 40; i++) {
      ctx.fillStyle = `rgba(255,255,255,${0.16 + r() * 0.28})`;
      ctx.fillRect(r() * w, h * (0.72 + r() * 0.28), 1 + r() * 5, 1);
    }

    grain(ctx, w, h, r, 0.06);
  });
}

/** 水桶贴花：一圈白色印字（"ABU" 与刻度），单独贴一层，位置可控 */
export function bucketDecalTexture(): THREE.CanvasTexture {
  return canvasTexWH(96, 48, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = 'rgba(255,252,248,0.86)';
    ctx.font = 'bold 11px "Consolas", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    // 四个字均匀分布在环向上，绕一圈正好接得上
    const words = ['ABU', '20L', 'ABU', '20L'];
    words.forEach((t, i) => ctx.fillText(t, (i + 0.5) * (w / 4), h * 0.62));
    // 刻度线
    ctx.fillStyle = 'rgba(255,252,248,0.55)';
    for (let i = 0; i < 6; i++) ctx.fillRect(i * (w / 6) + 4, h * 0.30, 1, 5);
  });
}

/** 冷藏箱：白泡沫箱体，接缝/棱边/污渍/把手暗槽都在贴图里 */
export function coolerTexture(): THREE.CanvasTexture {
  return canvasTex(64, (ctx, s) => {
    const r = rnd(52);
    // 基色不能是纯白：甲板已经是近白，箱体必须低一个明度档，
    // 否则两者在强光下融成一片，只能靠轮廓硬撑
    ctx.fillStyle = '#c3dde2';
    ctx.fillRect(0, 0, s, s);

    // 泡沫颗粒（比 foamGrain 轻一档，避免整箱看起来发灰）
    for (let i = 0; i < 420; i++) {
      ctx.fillStyle = r() > 0.5 ? 'rgba(198,220,232,0.45)' : 'rgba(255,255,255,0.8)';
      ctx.fillRect(Math.floor(r() * s), Math.floor(r() * s), 1, 1);
    }

    // 合模线：箱体上下两半的接缝。这条线是"泡沫箱"最重要的识别特征，
    // 之前画到 0.55 的 alpha 在强光下直接消失，现在加深并加一道高光配平
    ctx.fillStyle = 'rgba(104,138,158,0.92)';
    ctx.fillRect(0, s * 0.5, s, 2);
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    ctx.fillRect(0, s * 0.5 + 1, s, 2);

    // 棱边压暗：泡沫箱的圆角处会积一点灰，四边都要有，只做上边会像渐变
    const edgeTop = ctx.createLinearGradient(0, 0, 0, s * 0.2);
    edgeTop.addColorStop(0, 'rgba(120,154,174,0.6)');
    edgeTop.addColorStop(1, 'rgba(138,170,188,0)');
    ctx.fillStyle = edgeTop;
    ctx.fillRect(0, 0, s, s * 0.2);
    const edgeBottom = ctx.createLinearGradient(0, s, 0, s * 0.82);
    edgeBottom.addColorStop(0, 'rgba(138,170,188,0.34)');
    edgeBottom.addColorStop(1, 'rgba(138,170,188,0)');
    ctx.fillStyle = edgeBottom;
    ctx.fillRect(0, s * 0.82, s, s * 0.18);

    // 竖向的泡沫拼接痕（发泡模具的分块）
    for (const x of [s * 0.26, s * 0.68]) {
      ctx.fillStyle = 'rgba(186,210,222,0.5)';
      ctx.fillRect(x, 0, 1, s);
      ctx.fillStyle = 'rgba(255,255,255,0.6)';
      ctx.fillRect(x + 1, 0, 1, s);
    }

    // 把手暗槽：箱体两侧的凹槽，是"能抬起来"的暗示
    ctx.fillStyle = 'rgba(110,142,160,0.8)';
    ctx.fillRect(s * 0.40, s * 0.28, s * 0.2, 4);
    ctx.fillStyle = 'rgba(255,255,255,0.75)';
    ctx.fillRect(s * 0.40, s * 0.28 + 4, s * 0.2, 2);
  });
}

/** 冷藏箱贴纸：贴在侧面的一张小标签，带 alpha */
export function coolerDecalTexture(): THREE.CanvasTexture {
  return canvasTexWH(64, 40, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = 'rgba(255,255,255,0.94)';
    ctx.fillRect(1, 1, w - 2, h - 2);
    ctx.strokeStyle = 'rgba(60,120,150,0.55)';
    ctx.lineWidth = 1;
    ctx.strokeRect(1.5, 1.5, w - 3, h - 3);
    // 蓝色横条
    ctx.fillStyle = 'rgba(58,138,178,0.9)';
    ctx.fillRect(1, 1, w - 2, 9);
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 7px "Consolas", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('KEEP COLD', w / 2, 5.5);
    // 两行"规格"小字（不写实内容，避免缩小时糊成一团）
    ctx.fillStyle = 'rgba(60,100,120,0.7)';
    for (let i = 0; i < 2; i++) ctx.fillRect(6, 15 + i * 7, w - 14 - i * 10, 2);
    ctx.fillStyle = 'rgba(60,140,90,0.85)';
    ctx.fillRect(6, 30, 18, 5);
  });
}

/** 网：菱形网眼，带 alpha 做真正的镂空 */
export function netTexture(): THREE.CanvasTexture {
  const t = canvasTex(32, (ctx, s) => {
    ctx.fillStyle = '#eef7fb';
    ctx.fillRect(0, 0, s, s);
    ctx.strokeStyle = 'rgba(140,180,198,0.75)';
    ctx.lineWidth = 1;
    const g = s / 4;
    for (let i = -4; i < 8; i++) {
      ctx.beginPath();
      ctx.moveTo(i * g, 0);
      ctx.lineTo(i * g + s, s);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(i * g, 0);
      ctx.lineTo(i * g - s, s);
      ctx.stroke();
    }
  });
  // 折叠网每层只有 34cm，网眼落在 3cm 左右才有"一卷网"的密度
  t.repeat.set(3, 3);
  return t;
}

/** 渔网 alpha：菱形孔是透明的 */
export function netAlphaTexture(): THREE.CanvasTexture {
  const t = canvasTex(32, (ctx, s) => {
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, s, s);
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2;
    const g = s / 4;
    for (let i = -4; i < 8; i++) {
      ctx.beginPath();
      ctx.moveTo(i * g, 0);
      ctx.lineTo(i * g + s, s);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(i * g, 0);
      ctx.lineTo(i * g - s, s);
      ctx.stroke();
    }
  });
  t.repeat.set(3, 3);
  return t;
}

/** 缆绳：三股拧绳。TubeGeometry 的 u 沿绳长、v 绕绳一圈，斜纹正好绕成螺旋 */
export function ropeTexture(): THREE.CanvasTexture {
  const t = canvasTexWH(64, 32, (ctx, w, h) => {
    ctx.fillStyle = '#b8e3f2';
    ctx.fillRect(0, 0, w, h);
    // 拧股：45° 斜纹，平铺后绕管成螺旋
    ctx.lineWidth = 3;
    for (let i = -h; i < w + h; i += 8) {
      ctx.strokeStyle = 'rgba(255,255,255,0.62)';
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i + h, h);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(88,150,178,0.42)';
      ctx.beginPath();
      ctx.moveTo(i + 3, 0);
      ctx.lineTo(i + h + 3, h);
      ctx.stroke();
    }
    // 绳芯的纤维点
    const r = rnd(72);
    for (let i = 0; i < 60; i++) {
      ctx.fillStyle = 'rgba(255,255,255,0.28)';
      ctx.fillRect(r() * w, r() * h, 1, 1);
    }
  });
  // TubeGeometry 的 u 是沿绳长 0~1、v 是绕绳一圈 0~1。
  // 整条绳只铺一次贴图，斜纹必然被拉成同心圆——必须沿 u 重复。
  t.repeat.set(15, 1);
  return t;
}

/** 钓竿：深色碳布 + 缠线纹。CylinderGeometry 的 u 绕竿一圈 */
export function rodTexture(): THREE.CanvasTexture {
  /* 竿身：**一片碳布**，不是一节一节的竹子。
   *
   * 这张图是按"每节一张"贴的（9 段各从 0 到 1 采样），所以图上任何
   * 横向结构都会重复 9 次。原来画了 5 道亮色缠线环 + 5 道暗环，
   * 一乘就是 45 道——屏幕上整根竿变成一根"竹节管/拉杆天线"，
   * 这是"鱼竿怪怪的"最直接的原因。
   *
   * 现在只留亚像素级的斜纹碳布（方向 45°，接近无缝），
   * 导环改成真的几何圆环（见 rig.ts），那才是鱼竿该有的重复结构。
   */
  return canvasTexWH(32, 32, (ctx, w, h) => {
    const g = ctx.createLinearGradient(0, 0, w, 0);
    // 横向明暗：管子的受光侧亮、背光侧暗。整根竿因此有圆柱感，
    // 而不是一块均匀的灰
    g.addColorStop(0, '#8ea7b6');
    g.addColorStop(0.42, '#6d8593');
    g.addColorStop(0.7, '#4e636f');
    g.addColorStop(1, '#7b929f');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);

    // 斜纹碳布：极低对比，只在近看时给一层"织纹"
    ctx.lineWidth = 1;
    for (let i = -h; i < w + h; i += 3) {
      ctx.strokeStyle = 'rgba(210,232,244,0.055)';
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i + h, h);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(28,44,54,0.05)';
      ctx.beginPath();
      ctx.moveTo(i + 2, 0);
      ctx.lineTo(i + h + 2, h);
      ctx.stroke();
    }
  });
}


/** 水花：一圈**软边**的白环，倒水时铺在甲板上。
 *
 * 之前用的是 RingGeometry：两个硬边同心圆，在亮甲板上是一个"塑料圈"。
 * 真实的溅开是一圈雾状的水膜，边缘化在甲板上——所以必须用带 alpha 的
 * 径向渐变，而不是几何体自己去描边。
 */
export function splashTexture(): THREE.CanvasTexture {
  return canvasTex(96, (ctx, s) => {
    ctx.clearRect(0, 0, s, s);
    const g = ctx.createRadialGradient(s / 2, s / 2, s * 0.10, s / 2, s / 2, s * 0.5);
    g.addColorStop(0.0, 'rgba(255,255,255,0)');
    g.addColorStop(0.30, 'rgba(246,253,255,0.18)');
    g.addColorStop(0.52, 'rgba(255,255,255,0.62)');
    g.addColorStop(0.66, 'rgba(240,251,255,0.30)');
    g.addColorStop(0.82, 'rgba(230,248,255,0.10)');
    g.addColorStop(1.0, 'rgba(230,248,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, s, s);
    // 几颗甩出去的碎水珠：贴图里画，省掉几十个网格
    const rr = rnd(7);
    for (let i = 0; i < 14; i++) {
      const a = rr() * Math.PI * 2;
      const d = s * (0.36 + rr() * 0.16);
      const r = 1 + rr() * 2.2;
      ctx.fillStyle = `rgba(255,255,255,${0.25 + rr() * 0.4})`;
      ctx.beginPath();
      ctx.arc(s / 2 + Math.cos(a) * d, s / 2 + Math.sin(a) * d, r, 0, Math.PI * 2);
      ctx.fill();
    }
  });
}

/** 冰：碎冰块的棱面。用在冰舱口和冷藏箱内 */
export function iceTexture(): THREE.CanvasTexture {
  return canvasTex(48, (ctx, s) => {
    const r = rnd(96);
    ctx.fillStyle = '#dff3fb';
    ctx.fillRect(0, 0, s, s);
    for (let i = 0; i < 26; i++) {
      const x = r() * s;
      const y = r() * s;
      const w = 4 + r() * 9;
      const h = 3 + r() * 7;
      ctx.fillStyle = `rgba(255,255,255,${0.4 + r() * 0.5})`;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + w, y + h * 0.3);
      ctx.lineTo(x + w * 0.7, y + h);
      ctx.lineTo(x + w * 0.1, y + h * 0.75);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = 'rgba(150,200,220,0.55)';
      ctx.lineWidth = 1;
      ctx.stroke();
    }
  });
}

/** 塑料筐（旧接口，保留给船体里未使用的那份实现） */
export function plasticTexture(base: string, stripe: string): THREE.CanvasTexture {
  return canvasTex(32, (ctx, s) => {
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, s, s);
    for (let x = 0; x < s; x += 4) {
      ctx.fillStyle = stripe;
      ctx.fillRect(x, 0, 2, s);
      ctx.fillStyle = 'rgba(255,255,255,0.35)';
      ctx.fillRect(x + 2, 0, 1, s);
    }
  });
}

/** 水面泡沫细节：给海面着色器采样，打破纯色的"塑料感" */
export function foamTexture(): THREE.CanvasTexture {
  return canvasTex(
    64,
    (ctx, s) => {
      const r = rnd(91);
      ctx.fillStyle = '#000';
      ctx.fillRect(0, 0, s, s);
      for (let i = 0; i < 90; i++) {
        const x = r() * s;
        const y = r() * s;
        const rad = 1 + r() * 3;
        const g = ctx.createRadialGradient(x, y, 0, x, y, rad);
        g.addColorStop(0, `rgba(255,255,255,${0.35 + r() * 0.4})`);
        g.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.fillStyle = g;
        ctx.fillRect(x - rad, y - rad, rad * 2, rad * 2);
      }
    },
    [14, 14],
  );
}

/** 船名铭牌：写在船头的漆字 */
export function nameplateTexture(text: string, sub: string): THREE.CanvasTexture {
  return canvasTexWH(128, 40, (ctx, w, h) => {
    ctx.fillStyle = '#eef6fa';
    ctx.fillRect(0, 0, w, h);

    ctx.strokeStyle = 'rgba(96,128,144,0.45)';
    ctx.lineWidth = 1;
    ctx.strokeRect(1.5, 1.5, w - 3, h - 3);

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    ctx.fillStyle = '#1e3d4d';
    ctx.font = 'bold 19px "Microsoft YaHei", "PingFang SC", sans-serif';
    ctx.fillText(text, w / 2, h * 0.38);

    ctx.fillStyle = '#5d8a9c';
    ctx.font = '10px "Consolas", monospace';
    ctx.fillText(sub, w / 2, h * 0.76);
  });
}

/** 舷侧警示条纹：红白斜纹，老式渔船很常见 */
export function hazardStripeTexture(): THREE.CanvasTexture {
  return canvasTex(32, (ctx, s) => {
    ctx.fillStyle = '#f2f8fb';
    ctx.fillRect(0, 0, s, s);
    ctx.fillStyle = '#c8552f';
    for (let i = -s; i < s * 2; i += 12) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i + 6, 0);
      ctx.lineTo(i + 6 - s, s);
      ctx.lineTo(i - s, s);
      ctx.closePath();
      ctx.fill();
    }
  });
}

/**
 * 鳍：贴图里画鳍条。
 * 鳍片只有三个顶点，轮廓是死的——能表达"这是鳍"的只有鳍条和边缘透光。
 */
export function finTexture(color: string): THREE.CanvasTexture {
  return canvasTex(32, (ctx, s) => {
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, s, s);
    // 鳍条：沿尺寸方向排列的亮线
    ctx.fillStyle = 'rgba(255,255,255,0.22)';
    for (let x = 0; x < s; x += 3) ctx.fillRect(x, 0, 1, s);
    // 越靠近鳍缘越薄，透光越强
    const g = ctx.createLinearGradient(0, 0, 0, s);
    g.addColorStop(0, 'rgba(255,255,255,0.26)');
    g.addColorStop(1, 'rgba(0,0,0,0.16)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, s, s);
  });
}

/** 兼容旧调用：鱼皮旧签名 */
export function fishTexture(
  back: string,
  belly: string,
  stripe: string,
  seed = 5,
  pattern: FishPattern = 'stripes',
): THREE.CanvasTexture {
  return fishSkin({ back, belly, accent: stripe, seed, pattern });
}
