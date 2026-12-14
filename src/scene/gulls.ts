import * as THREE from 'three';

/**
 * 远处几只海鸥。
 *
 * 天空换成照片贴图之后，画面上半部是"静止的"，只有云在缓慢平移。
 * 加几只小到只有几像素的鸟，整幅画的"活"就回来了——成本是 5 个
 * 两三角面的翅膀，连阴影都不用。
 *
 * 用深一点的灰蓝而不是纯白：逆光看海鸥是**暗剪影**，
 * 画成白色在亮天空上会直接消失。
 */
export function createGulls(): THREE.Group {
  const group = new THREE.Group();

  const mat = new THREE.MeshBasicMaterial({
    // 远处海鸥是**暗剪影**：天空与云都比它亮。
    // 画成白色会整只消失在云里，这是"有鸟但看不见"的典型
    // 亮天空前的海鸥是**浅灰蓝的剪影**，不是黑点。之前 0x506a7c + 0.88
    // 在过曝的天空上读成几只飞虫
    color: 0x9cb6c8,
    side: THREE.DoubleSide,
    fog: true,
    transparent: true,
    opacity: 0.72,
  });

  // 单片翅膀：从身体向外的三角，平面在 XZ 上，绕 z 轴扇动
  const wingGeo = new THREE.BufferGeometry();
  wingGeo.setAttribute(
    'position',
    new THREE.Float32BufferAttribute([0, 0, 0.055, 0.46, 0, 0.01, 0, 0, -0.1], 3),
  );
  wingGeo.computeVertexNormals();

  const bodyGeo = new THREE.SphereGeometry(0.055, 5, 4);
  bodyGeo.scale(1, 0.8, 2.1);

  interface Gull {
    root: THREE.Group;
    wingL: THREE.Mesh;
    wingR: THREE.Mesh;
    cx: number;
    cz: number;
    r: number;
    h: number;
    speed: number;
    phase: number;
    flap: number;
  }

  const gulls: Gull[] = [];
  // 落点贴着正前方那片天：放在 ±40m 之外会全部落在视锥外，
  // 6 只鸟白做。这里给的是"抬头能看见"的一组坐标。
  const CX = [-11, 6.5, -3.5, 13, 2, -16];
  const CZ = [-22, -28, -33, -19, -40, -26];
  const HH = [8.6, 11.5, 7.4, 13.2, 9.6, 6.9];
  const RR = [5.0, 6.8, 4.2, 7.6, 5.8, 4.6];
  for (let i = 0; i < 6; i++) {
    const root = new THREE.Group();
    const wingL = new THREE.Mesh(wingGeo, mat);
    const wingR = new THREE.Mesh(wingGeo, mat);
    wingR.scale.x = -1;
    const body = new THREE.Mesh(bodyGeo, mat);
    root.add(wingL, wingR, body);
    root.scale.setScalar(0.9 + (i % 3) * 0.18);
    group.add(root);

    gulls.push({
      root,
      wingL,
      wingR,
      cx: CX[i],
      cz: CZ[i],
      r: RR[i],
      h: HH[i],
      speed: 0.10 + (i % 3) * 0.035,
      phase: i * 1.7,
      flap: 2.2 + (i % 3) * 0.35,
    });
  }

  group.userData.gulls = gulls;

  return group;
}

export function updateGulls(group: THREE.Group, t: number) {
  const gulls = group.userData.gulls as
    | {
        root: THREE.Group;
        wingL: THREE.Mesh;
        wingR: THREE.Mesh;
        cx: number;
        cz: number;
        r: number;
        h: number;
        speed: number;
        phase: number;
        flap: number;
      }[]
    | undefined;
  if (!gulls) return;

  for (const g of gulls) {
    const a = t * g.speed + g.phase;
    g.root.position.set(
      g.cx + Math.cos(a) * g.r,
      g.h + Math.sin(t * 0.53 + g.phase) * 0.35,
      g.cz + Math.sin(a) * g.r,
    );
    // 朝切线方向飞：sin/cos 求导后就是 (-sin, cos)
    g.root.rotation.y = -a;
    const flap = Math.sin(t * g.flap + g.phase) * 0.55;
    g.wingL.rotation.z = flap;
    g.wingR.rotation.z = -flap;
  }
}
