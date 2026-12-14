import * as THREE from 'three';

/**
 * 程序化天空立方体贴图，用作环境反射。
 *
 * 这是整套画风的关键补丁：Lambert 材质没有高光也没有反射，
 * 所以船体、栏杆、塑料件全是"哑"的，画面必然发平。
 * 2000 年代的 CG 用的就是 Blinn-Phong + 环境反射，
 * 给它一个天空 cube map，金属和塑料才会有当年的那种反光。
 */
export function createSkyEnv(): THREE.CubeTexture {
  const S = 64;
  const faces: HTMLCanvasElement[] = [];

  // 顺序：+X, -X, +Y, -Y, +Z, -Z
  for (let i = 0; i < 6; i++) {
    const c = document.createElement('canvas');
    c.width = S;
    c.height = S;
    const ctx = c.getContext('2d')!;

    if (i === 2) {
      ctx.fillStyle = '#63b8de';
      ctx.fillRect(0, 0, S, S);
    } else if (i === 3) {
      ctx.fillStyle = '#2b8f9d';
      ctx.fillRect(0, 0, S, S);
    } else {
      const g = ctx.createLinearGradient(0, 0, 0, S);
      g.addColorStop(0, '#7cc8e8');
      g.addColorStop(0.44, '#dcf3f9');
      g.addColorStop(0.52, '#eafcff');
      g.addColorStop(0.58, '#79cfc6');
      g.addColorStop(1, '#1f7f92');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, S, S);
    }

    faces.push(c);
  }

  const tex = new THREE.CubeTexture(faces);
  tex.needsUpdate = true;
  tex.colorSpace = THREE.NoColorSpace;
  return tex;
}
