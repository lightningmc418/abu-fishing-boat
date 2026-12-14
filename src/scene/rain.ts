import * as THREE from 'three';

/**
 * 雨：一组**世界坐标**的短线段，跟着镜头平移但不跟着转。
 *
 * 用 Points 做雨点会像雪；雨在屏幕上是"拉长的线"，所以必须是线段，
 * 而且长度要随下落速度给足。600 条线段 = 1200 个顶点，一次 draw call。
 */
export interface Rain {
  mesh: THREE.LineSegments;
  update: (dt: number, intensity: number, camera: THREE.Camera) => void;
}

const N = 600;
const AREA = 26;
const TOP = 14;

export function createRain(): Rain {
  const pos = new Float32Array(N * 6);
  const vel = new Float32Array(N);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const mat = new THREE.LineBasicMaterial({
    color: 0xd7e9f2,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    fog: false,
  });
  const mesh = new THREE.LineSegments(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = 20;

  const rnd = (a: number, b: number) => a + Math.random() * (b - a);
  for (let i = 0; i < N; i++) {
    const x = rnd(-AREA, AREA);
    const y = rnd(0, TOP);
    const z = rnd(-AREA, AREA);
    const v = rnd(9, 15);
    vel[i] = v;
    pos[i * 6] = x;
    pos[i * 6 + 1] = y;
    pos[i * 6 + 2] = z;
    pos[i * 6 + 3] = x + 0.05;
    pos[i * 6 + 4] = y - v * 0.09;
    pos[i * 6 + 5] = z + 0.02;
  }

  return {
    mesh,
    update(dt, intensity, camera) {
      const m = mat as THREE.LineBasicMaterial;
      m.opacity = Math.min(0.55, intensity * 0.5);
      mesh.visible = intensity > 0.01;
      if (!mesh.visible) return;
      const cx = camera.position.x;
      const cz = camera.position.z;
      for (let i = 0; i < N; i++) {
        const i6 = i * 6;
        let y = pos[i6 + 1] - vel[i] * dt * (0.5 + intensity * 0.7);
        let x = pos[i6] + dt * 1.6;
        const len = vel[i] * 0.085 * (0.6 + intensity * 0.6);
        if (y < -0.5) {
          y = TOP + Math.random() * 4;
          x = cx + (Math.random() - 0.5) * AREA * 2;
          pos[i6 + 2] = cz + (Math.random() - 0.5) * AREA * 2;
          pos[i6 + 5] = pos[i6 + 2] + 0.02;
        }
        // 水平方向包回镜头附近：雨幕永远围着玩家
        if (x - cx > AREA) x -= AREA * 2;
        if (x - cx < -AREA) x += AREA * 2;
        pos[i6] = x;
        pos[i6 + 1] = y;
        pos[i6 + 3] = x + 0.05;
        pos[i6 + 4] = y - len;
      }
      (geo.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
    },
  };
}
