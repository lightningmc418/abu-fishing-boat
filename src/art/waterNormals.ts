import * as THREE from 'three';

/**
 * 可平铺的水面法线贴图。
 *
 * 为什么必须有它：之前的海面法线是片元里对解析正弦波求梯度算出来的。
 * 那套做法能出"大起伏"，但**永远出不了细密波纹**——因为解析波函数本身
 * 是低频的，几个正弦叠加后最高频率也只有米级波长，屏幕上就是一片光滑的膜。
 *
 * 概念图里那种横铺整个海面的碎高光带，来源是**厘米级**的微观波纹法线。
 * 这类细节只能靠法线贴图，而且要在片元里多尺度滚动采样。
 *
 * 生成方式：可平铺的多倍频价值噪声 → 中央差分求梯度 → 归一化到 RGB。
 * 4 个倍频、持久度 0.5，天然带大浪套小浪的层次。
 */
export function waterNormals(size = 256, seed = 1337): THREE.DataTexture {
  const data = new Uint8Array(size * size * 4);

  // 确定性随机
  let s = seed;
  const rnd = () => {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    return s / 0x7fffffff;
  };

  // 各倍频的随机格点。格子边长取 2 的幂，保证按 size 取模时仍可平铺
  const OCT = 4;
  const grids: { res: number; g: Float32Array }[] = [];
  for (let o = 0; o < OCT; o++) {
    const res = 4 << o; // 4, 8, 16, 32
    const g = new Float32Array(res * res);
    for (let i = 0; i < g.length; i++) g[i] = rnd();
    grids.push({ res, g });
  }

  // 双线性采样 + 环绕
  const sample = (res: number, g: Float32Array, x: number, y: number) => {
    const fx = x * res;
    const fy = y * res;
    const x0 = Math.floor(fx);
    const y0 = Math.floor(fy);
    const tx = fx - x0;
    const ty = fy - y0;
    // smoothstep 插值，避免出现格点菱形
    const sx = tx * tx * (3 - 2 * tx);
    const sy = ty * ty * (3 - 2 * ty);
    const i00 = ((y0 % res + res) % res) * res + ((x0 % res + res) % res);
    const i10 = ((y0 % res + res) % res) * res + (((x0 + 1) % res + res) % res);
    const i01 = (((y0 + 1) % res + res) % res) * res + ((x0 % res + res) % res);
    const i11 = (((y0 + 1) % res + res) % res) * res + (((x0 + 1) % res + res) % res);
    return (
      g[i00] * (1 - sx) * (1 - sy) +
      g[i10] * sx * (1 - sy) +
      g[i01] * (1 - sx) * sy +
      g[i11] * sx * sy
    );
  };

  const height = new Float32Array(size * size);
  let amp = 1;
  let norm = 0;
  for (let o = 0; o < OCT; o++) {
    const { res, g } = grids[o];
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        // 横向拉伸 0.6：波纹沿 X 长、沿 Z 密，形成概念图那种横向条带
        height[y * size + x] += sample(res, g, x / size, y / size) * amp;
      }
    }
    norm += amp;
    amp *= 0.5;
  }
  for (let i = 0; i < height.length; i++) height[i] /= norm;

  // 中央差分求梯度 → 法线。强度 2.6 是视觉上"波纹清晰但不碎"的档位
  const STRENGTH = 2.6;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const xm = ((x - 1) + size) % size;
      const xp = (x + 1) % size;
      const ym = ((y - 1) + size) % size;
      const yp = (y + 1) % size;

      const dx = height[y * size + xp] - height[y * size + xm];
      const dy = height[yp * size + x] - height[ym * size + x];

      let nx = -dx * STRENGTH;
      let ny = -dy * STRENGTH;
      let nz = 1.0;
      const len = Math.hypot(nx, ny, nz);
      nx /= len;
      ny /= len;
      nz /= len;

      const i = (y * size + x) * 4;
      data[i + 0] = Math.round((nx * 0.5 + 0.5) * 255);
      data[i + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      data[i + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      // alpha 存**高度**本身，不是填充 255。
      //
      // 水面上那些铺满整片海的柔白光斑（02 概念图最抓眼的一层）
      // 不是太阳高光——它和太阳方向无关，近处远处都有。
      // 它是浪面把亮天空碎成一小块一小块反射出来的结果，
      // 所以需要一份"高度场"来做软阈值：只用法线求不出块状分布，
      // 而高度噪声的多倍频结构天然就有"大小夹杂的斑块"。
      // 这里直接把它塞进 alpha 通道，片元里多一次采样就能取到。
      data[i + 3] = Math.round(Math.min(1, Math.max(0, height[y * size + x])) * 255);
    }
  }

  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.colorSpace = THREE.NoColorSpace; // 数据贴图，绝不能被当成 sRGB
  tex.needsUpdate = true;
  return tex;
}
