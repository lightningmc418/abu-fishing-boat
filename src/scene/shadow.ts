import * as THREE from 'three';

/**
 * 单位径向衰减圆盘（半径 1，位于 XY 平面）。
 * 用顶点色 alpha 做衰减，不用贴图也不用自定义着色器——
 * 这两条路在本工程里都验证过不可靠（贴图 alpha 丢失 / 着色器静默失败）。
 */
export function falloffDisc(segments = 22): THREE.BufferGeometry {
  const rings = [0, 0.5, 1.0];
  const alphas = [1.0, 0.5, 0.0];

  const pos: number[] = [0, 0, 0];
  const col: number[] = [1, 1, 1, alphas[0]];

  for (let r = 1; r < rings.length; r++) {
    for (let i = 0; i < segments; i++) {
      const a = (i / segments) * Math.PI * 2;
      pos.push(Math.cos(a) * rings[r], Math.sin(a) * rings[r], 0);
      col.push(1, 1, 1, alphas[r]);
    }
  }

  const idx: number[] = [];
  for (let i = 0; i < segments; i++) {
    const a = 1 + i;
    const b = 1 + ((i + 1) % segments);
    idx.push(0, b, a);
  }
  const off2 = 1 + segments;
  for (let i = 0; i < segments; i++) {
    const a = 1 + i;
    const b = 1 + ((i + 1) % segments);
    const c = off2 + i;
    const d = off2 + ((i + 1) % segments);
    idx.push(a, b, c);
    idx.push(b, d, c);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 4));
  geo.setIndex(idx);
  return geo;
}

/**
 * 接触阴影贴片。
 * 没有它，所有器物都像悬在白甲板上——这是低模场景"像布景"和"像现场"的分界。
 * 比开实时阴影便宜得多，也符合烘焙光照的设定。
 */
export function shadowBlob(w: number, d: number, x: number, y: number, z: number, opacity = 1) {
  const mesh = new THREE.Mesh(
    falloffDisc(),
    new THREE.MeshBasicMaterial({
      color: 0x2b4a58,
      vertexColors: true,
      transparent: true,
      opacity: 0.6 * opacity,
      depthWrite: false,
      fog: false,
      side: THREE.DoubleSide,
    }),
  );
  mesh.scale.set(w / 2, d / 2, 1);
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.set(x, y, z);
  mesh.renderOrder = 2;
  return mesh;
}
