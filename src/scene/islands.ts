import * as THREE from 'three';
import { PALETTE } from '../palette';

/**
 * 远处的海岸（02 概念图里那条几乎化进雾里的低矮山脊）。
 *
 * 之前用的是**圆锥**：五座锥体摆在 1 公里外，形状是"抹茶蛋糕"，
 * 颜色还是饱和的薄荷绿。问题不在参数，在形状——
 * 远山在海上看过去只有十几像素高，全是**剪影**：
 *   1. 轮廓是一条起伏的带子，不是几个尖；
 *   2. 越靠底越淡（被海面雾吞掉一半），所以几乎看不出"山脚"；
 *   3. 颜色只比天空偏一点点绿，饱和度低到像照片过曝。
 *
 * 所以这里不用任何立体几何，只沿方位角拉一条**竖带**：
 * 每个方位角一根 quad，高度由几条高斯峰叠出来，
 * 顶点色从"雾色"渐变到"很淡的青绿"，alpha 底部为 0 让它化进海雾。
 * 这样无论怎么摇船，远山都只是地平线上的一个色阶差。
 */

interface Ridge {
  /** 距离（米）。02 里它在地平线上，基本贴着海 */
  radius: number;
  /** 最高处（米）：1500m 外 26m ≈ 1°，屏幕上是十来个像素 */
  height: number;
  /** 山脊本色（会被雾冲淡一半） */
  tint: number;
  /** 整体不透明度 */
  alpha: number;
  /** 方位中心 / 展开角度（弧度） */
  center: number;
  spread: number;
  /** 峰值位置与高度，θ 相对中心 */
  peaks: [number, number, number][];
  seed: number;
}

const RIDGES: Ridge[] = [
  {
    radius: 1520,
    height: 27,
    tint: 0x9ec9bb,
    alpha: 0.92,
    center: 0.16,
    spread: 1.15,
    // 02 里右边有一段最高的，往左越来越低，最后断成几个小丘
    peaks: [
      [-0.62, 0.34, 0.34],
      [-0.18, 0.52, 0.40],
      [0.16, 1.0, 0.26],
      [0.52, 0.66, 0.30],
      [0.92, 0.40, 0.38],
    ],
    seed: 3,
  },
  {
    radius: 2350,
    height: 44,
    tint: 0xafd3cd,
    alpha: 0.55,
    center: -0.5,
    spread: 1.5,
    peaks: [
      [-0.7, 0.75, 0.55],
      [-0.1, 0.45, 0.45],
      [0.55, 0.6, 0.6],
    ],
    seed: 11,
  },
];

/** 低幅「岸线毛刺」：山脊最上面那条边不能是数学曲线 */
function jag(seed: number) {
  return (t: number) =>
    Math.sin(t * 21.3 + seed) * 0.5 + Math.sin(t * 47.1 + seed * 2.3) * 0.28 + Math.sin(t * 93.7 + seed * 1.7) * 0.14;
}

export function createIslands(): THREE.Group {
  const group = new THREE.Group();
  const horizon = new THREE.Color(PALETTE.skyHorizon);

  for (const R of RIDGES) {
    const N = 220;
    const positions: number[] = [];
    const colors: number[] = [];
    const alphas: number[] = [];
    const noise = jag(R.seed);

    const tint = new THREE.Color(R.tint);
    // 山体本身已经很淡：和雾色只差"一点点青绿"。
    // 一浓就变成 90 年代 3D 桌面壁纸上那种塑料岛
    const top = tint.clone().lerp(horizon, 0.42);
    const base = horizon.clone();

    for (let i = 0; i < N; i++) {
      const t0 = R.center - R.spread + (2 * R.spread * i) / N;
      const t1 = R.center - R.spread + (2 * R.spread * (i + 1)) / N;

      const hAt = (t: number) => {
        let h = 0.06;
        for (const [c, amp, w] of R.peaks) {
          const d = (t - (R.center + c)) / w;
          h = Math.max(h, amp * Math.exp(-d * d));
        }
        // 两端收到 0：山脊从画面边缘"长"出来，不能有一堵竖墙
        const edge = Math.min(1, (t - (R.center - R.spread)) / 0.35) * Math.min(1, ((R.center + R.spread) - t) / 0.35);
        return h * Math.max(0, edge) * R.height * (1 + noise(t * 9) * 0.10);
      };

      const h0 = hAt(t0);
      const h1 = hAt(t1);
      const p0 = new THREE.Vector3(Math.sin(t0) * R.radius, 0, -Math.cos(t0) * R.radius);
      const p1 = new THREE.Vector3(Math.sin(t1) * R.radius, 0, -Math.cos(t1) * R.radius);

      // 竖带：底（-6m，沉到水面下）→ 顶（山脊线）
      const quad = [
        [p0.x, -6, p0.z, 0],
        [p1.x, -6, p1.z, 0],
        [p1.x, h1, p1.z, 1],
        [p0.x, -6, p0.z, 0],
        [p1.x, h1, p1.z, 1],
        [p0.x, h0, p0.z, 1],
      ] as [number, number, number, number][];

      for (const [x, y, z, v] of quad) {
        positions.push(x, y, z);
        // v=0 山脚 = 纯雾色；v=1 顶 = 淡青绿
        const c = base.clone().lerp(top, Math.pow(v, 0.65));
        colors.push(c.r, c.g, c.b);
        // 底部 alpha 0：远山的下半截被海面雾吃掉，本来就看不清山脚
        alphas.push((v === 0 ? 0.0 : R.alpha) * (v === 0 ? 1 : 1));
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    geo.setAttribute('aAlpha', new THREE.Float32BufferAttribute(alphas, 1));
    geo.computeBoundingSphere();

    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      fog: false,
      side: THREE.DoubleSide,
      uniforms: {
        // 天色倍率：烘焙时用的是白天色板，到夜里必须整体压暗，
        // 否则远山会变成一条发光的白带（夜里最亮的东西）
        uLight: { value: new THREE.Color(1, 1, 1) },
        uAlpha: { value: 1 },
      },
      vertexShader: /* glsl */ `
        attribute float aAlpha;
        varying vec3 vCol;
        varying float vA;
        uniform vec3 uLight;
        uniform float uAlpha;
        void main() {
          vCol = color * uLight;
          vA = aAlpha * uAlpha;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        precision highp float;
        varying vec3 vCol;
        varying float vA;
        void main() {
          gl_FragColor = vec4(vCol, vA);
        }
      `,
      vertexColors: true,
    });

    const mesh = new THREE.Mesh(geo, mat);
    mesh.frustumCulled = false;
    mesh.renderOrder = -900;
    group.add(mesh);
  }

  // 每帧按当前天色更新（main 的 applyLook 调）
  const mats = group.children
    .map((c) => (c as THREE.Mesh).material as THREE.ShaderMaterial)
    .filter((m) => !!m?.uniforms?.uLight);
  (group.userData as { setLight?: (r: number, g: number, b: number) => void }).setLight = (r, g, b) => {
    for (const m of mats) (m.uniforms.uLight.value as THREE.Color).setRGB(r, g, b);
  };

  return group;
}
