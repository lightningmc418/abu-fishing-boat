import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { PALETTE, LAYOUT } from '../palette';
import { shadowBlob } from './shadow';
import {
  deckTexture,
  hullTexture,
  metalTexture,
  plasticTexture,
  nameplateTexture,
  hazardStripeTexture,
  ropeTexture,
  crateTexture,
  crateAlphaTexture,
  bucketTexture,
  bucketDecalTexture,
  coolerTexture,
  coolerDecalTexture,
  foamGrainTexture,
  netTexture,
  netAlphaTexture,
  chromeTexture,
  plasticGrainTexture,
} from '../art/textures';
import { waterNormals } from '../art/waterNormals';

/** 船体俯视轮廓（x, z），船头朝 -Z */
const OUTLINE: [number, number][] = [
  // 平艏：之前船头收成一个点，导致艏部甲板宽度趋近于零，
  // 竿座、冷藏箱这类靠前的器物只能穿出舷外。改成 0.84m 宽的平艏后，
  // 艏部才有一块能放东西的甲板。
  [0.420, -2.95],
  [0.780, -2.52],
  [1.010, -1.85],
  [1.285, -0.95],
  [1.370, 0.60],
  [1.375, 2.55],
  [-1.375, 2.55],
  [-1.370, 0.60],
  [-1.285, -0.95],
  [-1.010, -1.85],
  [-0.780, -2.52],
  [-0.420, -2.95],
];

/**
 * 甲板器物登记项。
 *
 * 器物不再只是"摆在那儿的一堆 mesh"：船会摇，它们要跟着摇、还要有一点
 * 自己的滑动；鼠标指过去要能认出来，点一下要有反应。这三件事都需要
 * 每个器物的**根节点 + 占地尺寸 + 轻重**，所以建模时就地登记。
 *
 * 约定：root 的位置就在甲板面（y = LAYOUT.deckY），几何从 y=0 往上长。
 */
export interface DeckItem {
  id: string;
  name: string;
  /** 悬停时给的动作提示，如"打水冲甲板" */
  hint: string;
  root: THREE.Object3D;
  /** 占地半宽 / 半深（米） */
  hw: number;
  hd: number;
  /** 视觉高度，用于命中盒 */
  height: number;
  /** 0 = 压得住的重物，1 = 一碰就滑的轻物 */
  lightness: number;
  /** 可动子件：盖子、饵、链环……由甲板逻辑取用 */
  parts: Record<string, THREE.Object3D | THREE.Object3D[]>;
  /** 登记时的基准位姿，运行时只叠增量 */
  basePos: THREE.Vector3;
  baseRot: THREE.Euler;
  baseScale: THREE.Vector3;
}

// 2000 年代 CG 用 Blinn-Phong，不是 Lambert。
// Lambert 没有高光，所有材质都是"哑"的；换成 Phong 后金属/塑料/漆面才有区分。
// 材质族统一到 MeshStandardMaterial。
// 原因不是"追新"：scene.environment（IBL）只会自动作用在 Standard/Physical 上，
// Phong 拿不到环境光照，金属就不反射天空、塑料没有通透亮边，
// 无论加多少盏方向光都补不出来——那些灯只会把画面越照越平。
// flatShading 保持开启，低模硬边不能丢。
function deckRepeat() {
  const t = deckTexture();
  t.repeat.set(0.34, 0.34);
  return t;
}

function lambert(color: number, extra: Record<string, unknown> = {}) {
  return new THREE.MeshStandardMaterial({
    color,
    roughness: 0.62,
    metalness: 0.0,
    flatShading: true,
    ...extra,
  });
}

function box(w: number, h: number, d: number, color: number, extra?: Record<string, unknown>) {
  return new THREE.Mesh(new THREE.BoxGeometry(w, h, d), lambert(color, extra));
}

function cylinderBetween(
  a: THREE.Vector3,
  b: THREE.Vector3,
  r0: number,
  r1: number,
  color: number,
  seg = 6,
) {
  const dir = new THREE.Vector3().subVectors(b, a);
  const len = dir.length();
  const geo = new THREE.CylinderGeometry(r1, r0, len, seg, 1, false);
  geo.translate(0, len / 2, 0);
  const mesh = new THREE.Mesh(geo, lambert(color));
  mesh.position.copy(a);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
  return mesh;
}

function tubeAlong(points: [number, number, number][], radius: number, color: number, closed = false, seg = 5) {
  const curve = new THREE.CatmullRomCurve3(
    points.map((p) => new THREE.Vector3(p[0], p[1], p[2])),
    closed,
    'catmullrom',
    0.02,
  );
  const geo = new THREE.TubeGeometry(curve, points.length * 8, radius, seg, closed);
  return new THREE.Mesh(geo, lambert(color));
}

/** 镂空塑料筐：四壁 + 底板 + 竖筋，开口可见内侧 */
function makeCrate(
  w: number,
  h: number,
  d: number,
  base: string,
  stripe: string,
  accent: number,
): THREE.Group {
  const g = new THREE.Group();
  const t = 0.024;
  // 半透明塑料：通透感靠 opacity，不靠颜色调淡
  const plastic = new THREE.MeshStandardMaterial({
    map: plasticTexture(base, stripe),
    roughness: 0.26, // 塑料：光滑但不像金属那样能照出形状
    metalness: 0.0,
    transparent: true,
    opacity: 0.9,
    depthWrite: false,
  });

  const bottom = new THREE.Mesh(new THREE.BoxGeometry(w, t, d), plastic);
  bottom.position.y = t / 2;
  g.add(bottom);

  const walls: [number, number, number, number, number, number][] = [
    [w, h, t, 0, h / 2, d / 2 - t / 2],
    [w, h, t, 0, h / 2, -d / 2 + t / 2],
    [t, h, d - 2 * t, w / 2 - t / 2, h / 2, 0],
    [t, h, d - 2 * t, -w / 2 + t / 2, h / 2, 0],
  ];
  for (const [bw, bh, bd, x, y, z] of walls) {
    const wall = new THREE.Mesh(new THREE.BoxGeometry(bw, bh, bd), plastic);
    wall.position.set(x, y, z);
    g.add(wall);
  }

  const rim = box(w + 0.018, 0.032, d + 0.018, accent);
  rim.position.y = h;
  g.add(rim);

  for (const s of [-1, 1]) {
    for (const zz of [-d / 3, 0, d / 3]) {
      const rib = box(t * 0.85, h * 0.92, 0.032, accent);
      rib.position.set((s * w) / 2 - (s * t) / 2, h / 2, zz);
      g.add(rib);
    }
  }

  return g;
}

export function createBoat(): THREE.Group {
  const group = new THREE.Group();
  const D = LAYOUT.deckY;

  /* ---------- 船体 ---------- */
  const shape = new THREE.Shape();
  OUTLINE.forEach(([x, z], i) => {
    if (i === 0) shape.moveTo(x, z);
    else shape.lineTo(x, z);
  });
  shape.closePath();

  const hullGeo = new THREE.ExtrudeGeometry(shape, {
    depth: LAYOUT.hullDepth,
    bevelEnabled: false,
    curveSegments: 1,
  });
  hullGeo.rotateX(Math.PI / 2);
  hullGeo.translate(0, D, 0);
  // 甲板单独给高 envMapIntensity：概念图的甲板是被曝掉的近白，
  // 而我们按物理算出来是浅蓝（白色表面被蓝色天光染色）。
  // 这里用材质级的环境强度把它推过 1.0，让红通道也削顶，颜色才是白而不是蓝。
  // 甲板：无贴图的干净白面。
  // 概念图的甲板几乎看不到纹理，强行贴图只会铺出一层方格，像泳池瓷砖
  // 甲板：中性白在低太阳角下会被蓝色天光整体染青
  // （实测 R 通道只有 204，目标 234），所以反其道行之——
  // 给一点暖白底色去抵消天光的蓝，而不是往上加亮度。
  // 这是"白平衡补偿"，不是"把甲板刷黄"：色相只偏了 3°，肉眼看仍是白。
  const matDeck = new THREE.MeshStandardMaterial({
    // 纯白，不再用暖白补偿。
    // 暖白 (255,246,234) 在蓝色天光下会被推成品红——R 和 B 都高、G 被压低，
    // 甲板看起来是淡紫粉而不是白。这是"加法补偿"必然的副作用：
    // 你压下去的 G 会被环境光再拉回来，但 R 和 B 已经过冲了。
    // 现在改回纯白，靠调 envMapIntensity 控制天光染色的强度。
    color: 0xffffff,
    roughness: 0.72,
    metalness: 0.0,
    // 环境贴图是蓝天，强度给高了白甲板就变成淡蓝紫。
    // 白色要靠**中性直射光**打出来，不是靠环境反射
    envMapIntensity: 0.4,
  });
  const matHull = new THREE.MeshStandardMaterial({ map: hullTexture(), roughness: 0.46, metalness: 0.0 });
  // 栏杆：真正的金属。metalness=1 时漫反射项归零，颜色完全来自环境反射，
  // 这正是概念图里那根亮银色圆管的成因
  // 镀铬栏杆：metalness=1 时漫反射归零，颜色完全来自环境反射；
  // roughness 0.10 才有概念图那种能拉出长条高光的镜面
  const matMetal = new THREE.MeshStandardMaterial({
    // 环向亮带图：圆管转动时高光沿管长流动，这是老引擎让"一根灰棍"变成
    // 镀铬管的唯一办法——真实反射在这种低模场景里根本采不到
    map: chromeTexture(),
    // 06 里的栏杆是**拉丝**金属，高光是一条柔和的纵向亮带；
    // roughness 0.22 做出来的是镜面铬，亮得像不锈钢新管，反而假
    roughness: 0.38,
    metalness: 1.0,
    color: 0xffffff,
    envMapIntensity: 2.6,
  });
  const hull = new THREE.Mesh(hullGeo, [matDeck, matHull]);
  group.add(hull);

  /* ---------- 舷墙：让甲板成为"容器"而不是一块白板 ---------- */
  const innerOutline: [number, number][] = OUTLINE.map(([x, z]) => [x * 0.9, z * 0.945]);
  const bwShape = new THREE.Shape();
  OUTLINE.forEach(([x, z], i) => (i === 0 ? bwShape.moveTo(x, z) : bwShape.lineTo(x, z)));
  bwShape.closePath();
  const bwHole = new THREE.Path();
  innerOutline.forEach(([x, z], i) => (i === 0 ? bwHole.moveTo(x, z) : bwHole.lineTo(x, z)));
  bwHole.closePath();
  bwShape.holes.push(bwHole);

  const bwGeo = new THREE.ExtrudeGeometry(bwShape, {
    depth: 0.34,
    bevelEnabled: false,
    curveSegments: 1,
  });
  bwGeo.rotateX(Math.PI / 2);
  bwGeo.translate(0, D + 0.34, 0);
  // 舷墙用**独立的纯白材质**，不共用船体的 hullTexture。
  // 共用的时候内壁会带着船体贴图的青灰，再叠上蓝色天光，
  // 读出来是淡紫粉——06 的舷墙是干净的纯白，两者差得很明显。
  // 内外壁仍然同材质：体积交给光照，单独压暗内壁会让整条船发灰。
  const matBulwark = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.74,
    metalness: 0.0,
    envMapIntensity: 0.9,
  });
  const bulwark = new THREE.Mesh(bwGeo, [matBulwark, matBulwark]);
  group.add(bulwark);

  // 舷墙与甲板的交接角：所有低模场景最缺的就是这一圈暗，缺了器物像浮在空中
  const aoRing: [number, number, number][] = innerOutline.map(([x, z]) => [x * 1.002, D + 0.022, z * 1.002]);
  const aoMesh = tubeAlong(aoRing, 0.042, 0xc3d7e0, true, 4);
  group.add(aoMesh);

  /* ---------------- 甲板可用空间 ----------------
   * 所有器物的落点都从舷墙内壁轮廓推导，不再手填坐标。
   * 之前是手填的，船体一改宽度就有一批物件穿出舷外（水桶穿左舷、
   * 冷藏箱穿艏部、塑料筐穿右舷），而且改一次要重算一批数字。
   */
  const rightEdge = innerOutline
    .filter(([x]) => x > 1e-6)
    .map(([x, z]) => ({ x, z }))
    .sort((a, b) => a.z - b.z);

  const innerHalfWidth = (z: number): number => {
    if (z <= rightEdge[0].z) return rightEdge[0].x;
    const last = rightEdge[rightEdge.length - 1];
    if (z >= last.z) return last.x;
    for (let i = 0; i < rightEdge.length - 1; i++) {
      const a = rightEdge[i];
      const b = rightEdge[i + 1];
      if (z >= a.z && z <= b.z) {
        const t = (z - a.z) / (b.z - a.z || 1);
        return a.x + (b.x - a.x) * t;
      }
    }
    return last.x;
  };

  const DECK_MARGIN = 0.015;
  const foot: { name: string; x: number; z: number; hw: number; hd: number }[] = [];

  /** 把器物放上甲板：x 会被夹到舷墙内侧，同时登记占地用于自检 */
  const put = (name: string, x: number, z: number, hw: number, hd: number) => {
    const limit = innerHalfWidth(z) - DECK_MARGIN;
    const span = Math.max(0, limit - hw);
    const fx = THREE.MathUtils.clamp(x, -span, span);
    foot.push({ name, x: fx, z, hw, hd });
    return { x: fx, z };
  };

  /* 器物登记表：位置/旋转/缩放都定好之后再登记，基准就是你看到的这一版 */
  const deckItems: DeckItem[] = [];
  const reg = (it: Omit<DeckItem, 'basePos' | 'baseRot' | 'baseScale'>) => {
    deckItems.push({
      ...it,
      basePos: it.root.position.clone(),
      baseRot: it.root.rotation.clone(),
      baseScale: it.root.scale.clone(),
    });
    return it.root;
  };

  // 甲板板缝：已移除几何板缝。
  // 之前用 5 横 4 纵的长条盒子画板缝，近景直接变成一层深蓝方格，
  // 像泳池瓷砖而不是船甲板。船甲板的接缝应该在贴图里，而且极淡。

  /* ================================================================
   * 甲板装备（按概念图 06 重做）
   *
   * 概念图的装备有三个共同点，之前全都没做到：
   *   1. **圆角**——没有一个尖角，饵盒、筐、盖板全是倒过角的
   *   2. **半透明**——塑料件能看见里面的东西，甚至能看见甲板
   *   3. **多层结构**——隔仓、加强筋、盖沿、卡扣，而不是一个实心方块
   * 这三点加起来才是"千禧年塑料件"的观感，单靠颜色调不出来。
   * ================================================================ */

  /** 圆角盒：低模但倒角，这是概念图里所有塑料件的共同特征 */
  const roundBox = (
    w: number,
    h: number,
    d: number,
    color: number,
    extra: Record<string, unknown> = {},
    radius = 0.018,
  ) => {
    const geo = new RoundedBoxGeometry(w, h, d, 2, Math.min(radius, Math.min(w, h, d) * 0.45));
    return new THREE.Mesh(
      geo,
      new THREE.MeshStandardMaterial({
        color,
        roughness: 0.42,
        metalness: 0.0,
        ...extra,
      }),
    );
  };

  /* ---------- 装备 1：盘好的缆绳（画面中心的主视觉） ---------- */
  // 概念图里最抓眼的其实是这盘绳：粗、亮、有明显的高光沿绳索走向流动。
  // 之前用一个小圆环代替，完全撑不起画面的重量
  {
    const coilPts: THREE.Vector3[] = [];
    const TURNS = 4.3;
    const SEG = 150;
    for (let i = 0; i <= SEG; i++) {
      const t = i / SEG;
      const a = t * Math.PI * 2 * TURNS;
      const rr = 0.085 + t * 0.145;
      coilPts.push(
        new THREE.Vector3(
          Math.cos(a) * rr,
          0.022 + Math.sin(t * Math.PI * TURNS * 0.5) * 0.007 + t * 0.006,
          Math.sin(a) * rr,
        ),
      );
    }
    const coilCurve = new THREE.CatmullRomCurve3(coilPts);
    const coilGeo = new THREE.TubeGeometry(coilCurve, 400, 0.0245, 9, false);
    const coil = new THREE.Mesh(
      coilGeo,
      // 三股拧绳画在贴图里：TubeGeometry 的 u 沿绳长，45° 斜纹绕管就成螺旋
      new THREE.MeshStandardMaterial({ map: ropeTexture(), roughness: 0.58, metalness: 0.0 }),
    );
    coil.scale.setScalar(1.42);
    // 缆绳盘往右让 8cm：饵盒往前挪之后两者只差 2cm，自检会报穿模。
    // 绳盘本来就是画面中心的主角，右移一点反而更正
    const pCoil = put('缆绳盘', 0.18, -1.78, 0.30, 0.30);
    coil.position.set(pCoil.x, D, pCoil.z);
    coil.rotation.y = 0.35;
    group.add(coil);
    reg({
      id: 'rope',
      name: '缆绳盘',
      hint: '抖开缆绳',
      root: coil,
      hw: 0.30,
      hd: 0.30,
      height: 0.16,
      lightness: 0.7,
      parts: {},
    });
  }

  /* ---------- 装备 2：打开的饵盒（左侧，8 格） ---------- */
  {
    const g = new THREE.Group();
    // 盒体缩小到 0.44×0.30：原来 0.62×0.42 再乘 1.24 之后，
    // 在甲板上占了整块画面前景，比冷藏箱还大——"饵盒太大"就是这个。
    // 真实路亚盒大约 35×23cm，这里给 44×30 是为了 8 只饵还看得清
    const BW = 0.44;
    const BD = 0.30;
    const BH = 0.115;

    // 外壳：半透明白塑料，能看见里面的隔仓。
    // 透明度过高会把拟饵洗成一层色斑，0.5 还留着"盒壁"的存在感
    const shell = roundBox(BW, BH, BD, 0xc2e2f0, {
      transparent: true,
      opacity: 0.5,
      depthWrite: false,
      roughness: 0.12,
      map: plasticGrainTexture(),
    });
    shell.position.y = BH / 2;
    g.add(shell);

    // 内腔不要再塞一个"实心块"当暗部。
    // 之前这里是一个 0.66BH 高的实心盒，把八个拟饵和隔仓整个埋在里面，
    // 于是饵盒看起来是个空的白色托盘——"饵盒里没有饵"的根源就在这。
    // 现在只留一块更暗的盒底，深度靠它和半透明盒壁的明度差。
    const floorP = roundBox(BW * 0.9, 0.014, BD * 0.9, 0x9fb9c8, { roughness: 0.85 }, 0.006);
    floorP.position.y = BH * 0.24;
    g.add(floorP);

    // 隔仓：4 格 —— 一次出海最多带 4 种饵（EQUIP_MAX），
    // 盒子里就该正好 4 格。这也是"饵盒"和商店装备位能对上的一条硬约束
    for (const x of [-BW * 0.3, -BW * 0.1, BW * 0.1, BW * 0.3]) {
      const dv = roundBox(0.012, BH * 0.72, BD * 0.9, 0xf0f8fc, { roughness: 0.4 }, 0.004);
      dv.position.set(x, BH * 0.5, 0);
      g.add(dv);
    }

    /* 四只饵位：颜色**不是写死的**——开局的三只与商店买到的饵会换，
       所以每格只做形状，颜色由 deck 按当前装备位刷（见 syncTackle） */
    const lureCols = [0xf2793a, 0x38b6d6, 0xd94a4a, 0xe8c15a];
    const lures: THREE.Object3D[] = [];
    lureCols.forEach((col, i) => {
      const lure = roundBox(0.050, 0.028, 0.095, col, { roughness: 0.3 }, 0.012);
      lure.position.set(-BW * 0.30 + i * BW * 0.20, BH * 0.46, 0);
      lure.rotation.y = (i - 1) * 0.12;
      g.add(lure);
      lures.push(lure);
      // 亮片：每只饵上压一片银色薄片，不然三个色块分不出"拟饵"
      const plate = roundBox(0.022, 0.006, 0.044, 0xf4fbff, { metalness: 1, roughness: 0.16 }, 0.003);
      plate.position.set(lure.position.x, BH * 0.46 + 0.018, -0.012 + i * 0.012);
      g.add(plate);
    });

    // 盖子：直接不做。
    // 立起来会在画面中间形成一块挡视线的板，折下去又像多了一块甲板，
    // 敞口的饵盒反而更像"正在使用中"，也和概念图的观感一致
    // 卡扣
    const latch = roundBox(0.06, 0.03, 0.018, 0xd0dde4, { metalness: 0.35, roughness: 0.35 }, 0.006);
    latch.position.set(0, BH * 0.62, BD / 2 + 0.006);
    g.add(latch);

    // 饵盒跟着水桶让位：桶往前挪之后，盒子留在原地就和桶压在一起了
    const pTackle = put('饵盒', -0.62, -1.50, 0.24, 0.17);
    g.position.set(pTackle.x, D, pTackle.z);
    g.rotation.y = 0.19;
    group.add(g);
    reg({
      id: 'tackle',
      name: '饵盒',
      hint: '开盒换饵',
      root: g,
      hw: 0.24,
      hd: 0.17,
      height: 0.22,
      lightness: 0.5,
      parts: { lures },
    });
  }

  /* ---------- 装备 3：半透明塑料筐（右侧，两只叠放） ---------- */
  {
    const crateG = new THREE.Group();
    const makeCrate = (w: number, h: number, d: number, y: number, rotY: number) => {
      const c = new THREE.Group();
      /* 筐壁改成**实心 + 画出来的暗孔**，不再真的镂空。
       *
       * 之前是 alphaTest 真打孔：两面墙的孔在透视里叠在一起，
       * 屏幕上是一片网状摩尔纹，远看像钢丝篮——02 概念图里的周转筐
       * 是有厚度的实心塑料，孔只是暗进去的方槽。
       * 打孔还带来两个副作用：排序要开 depthWrite:false（会透出后面的甲板），
       * 而且孔边尽是锯齿。画暗孔之后，一个材质就够了。
       */
      const plastic = new THREE.MeshStandardMaterial({
        map: crateTexture('#8fd8e6', 'rgba(36,104,128,0.75)'),
        roughness: 0.24,
        metalness: 0.0,
      });
      // 四壁（比底板薄），中间镂空
      const t = 0.018;
      const bottom = new THREE.Mesh(new RoundedBoxGeometry(w, t, d, 2, 0.008), plastic);
      bottom.position.y = t / 2;
      c.add(bottom);
      for (const [bw, bd, x, z] of [
        [w, t, 0, -d / 2 + t / 2],
        [w, t, 0, d / 2 - t / 2],
        [t, d, -w / 2 + t / 2, 0],
        [t, d, w / 2 - t / 2, 0],
      ] as [number, number, number, number][]) {
        const wall = new THREE.Mesh(new RoundedBoxGeometry(bw, h, bd, 2, 0.006), plastic);
        wall.position.set(x, h / 2, z);
        c.add(wall);
      }
      // 侧壁加强筋
      for (const s of [-1, 1]) {
        for (const zz of [-d * 0.28, 0, d * 0.28]) {
          const rib = new THREE.Mesh(new RoundedBoxGeometry(0.012, h * 0.82, 0.016, 1, 0.004), plastic);
          rib.position.set((s * w) / 2, h * 0.5, zz);
          c.add(rib);
        }
      }
      // 筐口加强框
      const lip = new THREE.Mesh(new RoundedBoxGeometry(w + 0.012, 0.022, d + 0.012, 2, 0.008), plastic);
      lip.position.y = h + 0.008;
      c.add(lip);
      // 盖子 + 凹槽把手
      const lidM = new THREE.Mesh(new RoundedBoxGeometry(w + 0.014, 0.026, d + 0.014, 2, 0.01), plastic);
      lidM.position.y = h + 0.032;
      c.add(lidM);
      const slot = new THREE.Mesh(
        new RoundedBoxGeometry(0.16, 0.014, 0.05, 1, 0.006),
        new THREE.MeshStandardMaterial({ color: 0x7fbfcb, roughness: 0.5 }),
      );
      slot.position.set(0, h + 0.046, 0);
      c.add(slot);
      c.position.y = y;
      c.rotation.y = rotY;
      return { c, lid: lidM };
    };
    // 矮一档：原来两层加起来 0.42m 再乘 1.32 → 画面正中一堵 0.55m 的墙，
    // 挡住的正好是竿子和远山。周转筐本来就只有 25~30cm 高
    const crateLower = makeCrate(0.44, 0.17, 0.38, 0, 0.0);
    const crateUpper = makeCrate(0.40, 0.155, 0.34, 0.215, 0.14);
    crateG.add(crateLower.c);
    crateG.add(crateUpper.c);
    // 两只筐叠起来 1.1m 高，在画面正中间是一堵墙。缩到 1.1 之后
    // 它退回"甲板上的道具"，不再和鱼竿抢视线
    crateG.scale.setScalar(1.02);
    const pCrate = put('塑料筐', 0.30, -2.42, 0.32, 0.29);
    crateG.position.set(pCrate.x, D, pCrate.z);
    crateG.rotation.y = -0.28;
    group.add(crateG);
    reg({
      id: 'crate',
      name: '塑料筐',
      hint: '翻一翻',
      root: crateG,
      hw: 0.32,
      hd: 0.29,
      height: 0.62,
      lightness: 0.3,
      parts: { lid: crateUpper.lid },
    });
  }

  /* ---------- 装备 4：浅蓝半透明塑料桶 ---------- */
  {
    const bucket = new THREE.Group();
    /* 半透明是这一版的关键：02 概念图里的桶能看见对面的水色和桶壁的重影。
       所以桶身不写死颜色，用 opacity 0.62 + 内壁（DoubleSide）自成层次，
       外加一圈桶口厚边——不然半透明圆筒在浅色甲板上会读成一个"雾团"。 */
    const bodyMat = new THREE.MeshStandardMaterial({
      // 环向展开图：三道加强环箍 + 纵向筋 + 磨损全在贴图里，
      // 几何只保留桶的锥度
      map: bucketTexture(),
      roughness: 0.22,
      metalness: 0.0,
      transparent: true,
      // 0.78：0.62 的时候桶身几乎只剩一个轮廓，看着像玻璃杯
      opacity: 0.78,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.155, 0.125, 0.30, 16, 1, true), bodyMat);
    body.position.y = 0.15;
    bucket.add(body);

    // 印字层：比桶身大 0.5mm 的第二层圆筒，专门放文字与刻度。
    // 直接画进桶身贴图也能看，但位置随 UV 漂移，单独一层才可控
    const decal = new THREE.Mesh(
      new THREE.CylinderGeometry(0.1556, 0.1256, 0.30, 16, 1, true),
      new THREE.MeshStandardMaterial({
        map: bucketDecalTexture(),
        transparent: true,
        roughness: 0.3,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    decal.position.y = 0.15;
    bucket.add(decal);
    const base = new THREE.Mesh(
      new THREE.CylinderGeometry(0.125, 0.125, 0.02, 16),
      new THREE.MeshStandardMaterial({ color: 0xbfe0ef, roughness: 0.3 }),
    );
    base.position.y = 0.01;
    bucket.add(base);
    const rimB = new THREE.Mesh(
      new THREE.TorusGeometry(0.155, 0.013, 6, 18),
      new THREE.MeshStandardMaterial({ color: 0xe8f7ff, roughness: 0.18, metalness: 0.1 }),
    );
    rimB.rotation.x = Math.PI / 2;
    rimB.position.y = 0.30;
    bucket.add(rimB);

    // 提手：一根半圆钢丝。没有它，桶口是三个同心圆，读起来像一只塑料杯
    const handle = new THREE.Mesh(
      new THREE.TorusGeometry(0.152, 0.0085, 5, 20, Math.PI),
      new THREE.MeshStandardMaterial({ color: 0xd6e3ea, metalness: 0.85, roughness: 0.3 }),
    );
    // 半圆**立在桶口上**：绕 x 转 90° 会把它压平在桶口，
    // 和桶沿的圆环叠成"两道口径"，读起来是一根铁丝箍
    handle.position.y = 0.30;
    handle.rotation.set(0, 0.62, 0);
    bucket.add(handle);

    bucket.scale.setScalar(1.15);
    // 桶从原来的 (-0.94,-0.72) 往船内、艏部挪了 20cm：
    // 原位置上桶底正好压在画面下沿外，只剩桶口，玩家找不到该点哪
    const pBucket = put('水桶', -0.86, -0.96, 0.19, 0.19);
    bucket.position.set(pBucket.x, D, pBucket.z);
    group.add(bucket);

    // 桶里的水：**不挂在桶上**。
    // 倒水时桶要歪，而水面永远水平——水面跟着桶一起歪是"一整块果冻"，
    // 这是之前"水桶动画很奇怪"的主因之一。所以水是船坐标系里的一个圆盘，
    // 由 deck 每帧摆到桶口内侧，桶歪的时候它不动。
    const water = new THREE.Mesh(
      new THREE.CircleGeometry(0.132, 20),
      new THREE.MeshStandardMaterial({
        color: 0x7fd0e6,
        // 桶里的水面不能是一块"蓝盘子"：给一层细法线 + 高环境反射，
        // 它才会随视角亮暗变化，读成"水面在桶里"
        normalMap: waterNormals(),
        normalScale: new THREE.Vector2(0.28, 0.28),
        roughness: 0.05,
        metalness: 0.25,
        envMapIntensity: 1.8,
        transparent: true,
        opacity: 0.86,
      }),
    );
    water.rotation.x = -Math.PI / 2;
    water.name = 'bucket-water';
    water.position.set(pBucket.x, D + 0.262, pBucket.z);
    group.add(water);

    reg({
      id: 'bucket',
      name: '水桶',
      hint: '打水冲甲板',
      root: bucket,
      hw: 0.19,
      hd: 0.19,
      height: 0.40,
      lightness: 0.85,
      parts: { water },
    });
  }

  /* ---------- 装备 5：泡沫冷藏箱（后景，压住画面右后方） ---------- */
  {
    const cooler = new THREE.Group();
    /*
     * 箱体必须**中空**。
     *
     * 原来是一个 0.56×0.28×0.4 的实心圆角块：从外面看没问题，
     * 一开盖就是一块实心泡沫面，鱼根本放不进去——
     * 这是"冷藏箱打开里面没有鱼"的结构原因，不是摆位问题。
     * 现在四壁 + 底板分开建，内壁用 BackSide 做一层暗色衬里，
     * 再铺一层冰，箱里才有真正的"腔"。
     */
    const CW = 0.56;
    const CH = 0.28;
    const CD = 0.4;
    const WT = 0.026;
    const foamMat = new THREE.MeshStandardMaterial({
      // 02/06 的箱体是**青绿白**，不是中性白，更不是灰蓝。
      // 之前一直按"泡沫箱是白的"来调，所以怎么调都和概念图差一口气
      color: 0xdcf6f3,
      map: coolerTexture(),
      // 泡沫的闭孔颗粒用 bump 表达：贴图只改明暗，轮廓不动，
      // 近看是颗粒、远看是干净白箱，正是泡沫箱的样子
      bumpMap: foamGrainTexture(),
      bumpScale: 0.0035,
      roughness: 0.74,
      envMapIntensity: 0.75,
    });
    const foamPart = (w: number, h: number, d: number) =>
      new THREE.Mesh(new RoundedBoxGeometry(w, h, d, 2, 0.008), foamMat);

    const bottom = foamPart(CW, WT, CD);
    bottom.position.y = WT / 2;
    cooler.add(bottom);
    for (const z of [-1, 1]) {
      const wall = foamPart(CW - 2 * WT, CH, WT);
      wall.position.set(0, CH / 2, z * (CD / 2 - WT / 2));
      cooler.add(wall);
    }
    for (const x of [-1, 1]) {
      const wall = foamPart(WT, CH, CD);
      wall.position.set(x * (CW / 2 - WT / 2), CH / 2, 0);
      cooler.add(wall);
    }

    // 内衬：只画背面，于是从上面看进去是一圈明显的腔壁，
    // 而不是"箱子内部和外面同一个白"
    const liner = new THREE.Mesh(
      new THREE.BoxGeometry(CW - 2 * WT - 0.002, CH - WT - 0.004, CD - 2 * WT - 0.002),
      new THREE.MeshStandardMaterial({
        color: 0x9fc0cc,
        roughness: 0.86,
        metalness: 0,
        side: THREE.BackSide,
      }),
    );
    liner.position.y = WT + (CH - WT) / 2;
    cooler.add(liner);

    // 冰床：鱼压在冰上，而不是浮在腔里
    const ice = new THREE.Mesh(
      new THREE.BoxGeometry(CW - 2 * WT - 0.02, 0.024, CD - 2 * WT - 0.02),
      new THREE.MeshStandardMaterial({ color: 0xe2f5fb, roughness: 0.3, metalness: 0 }),
    );
    ice.position.y = 0.05;
    cooler.add(ice);

    /* 箱里的水：冰化了半箱水，鱼是泡在里面的。
     *
     * 之前箱里只有冰和鱼，鱼"站在"干冰面上——这是"冷藏箱没有水"的根源。
     * 水面要盖过冰（y = 0.088），只留冰角露出来，鱼身一半在水下，
     * 这样从上方看进去才有"冰水"的层次，而不是一个空盒子摆了几条鱼。
     */
    const water = new THREE.Mesh(
      new THREE.PlaneGeometry(CW - 2 * WT - 0.016, CD - 2 * WT - 0.016),
      new THREE.MeshStandardMaterial({
        color: 0x62b8cf,
        // 水面不是一块蓝塑料片：法线起伏 + 低粗糙度，才有"反射天光"的那层
        normalMap: waterNormals(),
        normalScale: new THREE.Vector2(0.32, 0.32),
        roughness: 0.04,
        metalness: 0.0,
        transparent: true,
        // 0.42：水要能看见下面的鱼身和冰，不然读成"一块蓝塑料板"
        opacity: 0.42,
        // 环境反射给满：水面的亮度主要来自天空，不是自己的固有色
        envMapIntensity: 1.6,
      }),
    );
    water.rotation.x = -Math.PI / 2;
    water.position.y = 0.093;
    water.name = 'cooler-water';
    cooler.add(water);

    // 侧面标签：一块 14×9cm 的薄片，贴在箱体前脸
    const sticker = new THREE.Mesh(
      new THREE.PlaneGeometry(0.15, 0.094),
      new THREE.MeshStandardMaterial({
        map: coolerDecalTexture(),
        transparent: true,
        roughness: 0.55,
        depthWrite: false,
      }),
    );
    sticker.position.set(-0.13, 0.155, 0.2015);
    cooler.add(sticker);
    // 盖子挂在一个铰链上：直接把盖子往上抬会读成"盖子在飞"，
    // 必须绕后沿转，才有泡沫箱掀盖的样子。latch 留在箱身上，跟着箱体走。
    const lidPivot = new THREE.Group();
    lidPivot.position.set(0, 0.292, -0.21);
    const lid = roundBox(0.58, 0.055, 0.42, 0xcfe6ef, { roughness: 0.5 }, 0.022);
    lid.position.set(0, 0.013, 0.21);
    lidPivot.add(lid);
    cooler.add(lidPivot);
    const latch = roundBox(0.1, 0.05, 0.02, 0xe5873c, { roughness: 0.4 }, 0.008);
    latch.position.set(0, 0.27, 0.212);
    cooler.add(latch);
    const pCooler = put('冷藏箱', 0.64, -1.24, 0.30, 0.22);
    cooler.position.set(pCooler.x, D, pCooler.z);
    cooler.rotation.y = 0.12;
    group.add(cooler);
    reg({
      id: 'cooler',
      name: '冷藏箱',
      hint: '开盖看看',
      root: cooler,
      hw: 0.30,
      hd: 0.22,
      height: 0.42,
      lightness: 0.25,
      parts: { lid: lidPivot },
    });
  }

  /* ---------- 装备 7：系缆桩（左右各一，镀铬） ---------- */
  for (const side of [-1, 1]) {
    const cleat = new THREE.Group();
    const plate = roundBox(0.20, 0.016, 0.064, 0xe6eef3, { metalness: 0.85, roughness: 0.24 }, 0.006);
    cleat.add(plate);
    for (const s of [-1, 1]) {
      const postC = new THREE.Mesh(
        new THREE.CylinderGeometry(0.017, 0.020, 0.055, 8),
        new THREE.MeshStandardMaterial({ color: 0xf0f6fa, metalness: 1.0, roughness: 0.18 }),
      );
      postC.position.set(s * 0.058, 0.036, 0);
      cleat.add(postC);
    }
    const bar = new THREE.Mesh(
      new THREE.CylinderGeometry(0.021, 0.021, 0.20, 8),
      new THREE.MeshStandardMaterial({ color: 0xf6fbff, metalness: 1.0, roughness: 0.14 }),
    );
    bar.rotation.z = Math.PI / 2;
    bar.position.y = 0.068;
    cleat.add(bar);
    // 两端收成锥形，才是船用缆桩的形状
    for (const s of [-1, 1]) {
      const tip = new THREE.Mesh(
        new THREE.ConeGeometry(0.021, 0.05, 8),
        new THREE.MeshStandardMaterial({ color: 0xf6fbff, metalness: 1.0, roughness: 0.14 }),
      );
      tip.rotation.z = (s * Math.PI) / 2;
      tip.position.set(s * 0.125, 0.068, 0);
      cleat.add(tip);
    }
    const pCleat = put(side > 0 ? '右缆桩' : '左缆桩', side * 0.95, 0.90, 0.15, 0.08);
    cleat.position.set(pCleat.x, D, pCleat.z);
    cleat.rotation.y = side * 0.06;
    group.add(cleat);
    reg({
      id: side > 0 ? 'cleat-r' : 'cleat-l',
      name: side > 0 ? '右缆桩' : '左缆桩',
      hint: '绕两圈缆绳',
      root: cleat,
      hw: 0.15,
      hd: 0.09,
      height: 0.12,
      lightness: 0.0,
      parts: {},
    });
  }

  /* ---------- 装备 8：竿座（镀铬立管，管口是黑的） ---------- */
  {
    const holder = new THREE.Group();
    const tubeM = new THREE.Mesh(
      new THREE.CylinderGeometry(0.056, 0.05, 0.17, 14, 1, true),
      new THREE.MeshStandardMaterial({
        color: 0xeef4f8,
        metalness: 1.0,
        roughness: 0.16,
        side: THREE.DoubleSide,
      }),
    );
    tubeM.position.y = 0.085;
    holder.add(tubeM);
    const bore = new THREE.Mesh(
      new THREE.CircleGeometry(0.045, 14),
      new THREE.MeshStandardMaterial({ color: 0x12181c, roughness: 0.9 }),
    );
    bore.rotation.x = -Math.PI / 2;
    bore.position.y = 0.168;
    holder.add(bore);
    const foot = new THREE.Mesh(
      new THREE.CylinderGeometry(0.072, 0.078, 0.016, 14),
      new THREE.MeshStandardMaterial({ color: 0xe4ecf2, metalness: 0.9, roughness: 0.25 }),
    );
    foot.position.y = 0.008;
    holder.add(foot);
    // 竿座夹在右舷舷墙顶：甲板艏部面积不够，硬放在甲板上必然和塑料筐打架。
    // 真实渔船的竿座本来也是夹在舷墙上的
    holder.position.set(0.76, D + 0.34, -2.30);
    holder.scale.setScalar(1.05);
    group.add(holder);
    reg({
      id: 'rodholder',
      name: '竿座',
      hint: '拨一下竿梢',
      root: holder,
      hw: 0.11,
      hd: 0.11,
      height: 0.22,
      lightness: 0.0,
      parts: {},
    });
  }

  /* ---------- 装备 8b：折叠的渔网（填中部空档） ---------- */
  {
    const netG = new THREE.Group();
    for (let i = 0; i < 3; i++) {
      const layer = roundBox(
        0.34,
        0.045,
        0.26,
        0xffffff,
        {
          // 网眼：菱形网格 + alphaTest 镂空，叠三层就是"一卷网"
          map: netTexture(),
          alphaMap: netAlphaTexture(),
          alphaTest: 0.5,
          transparent: true,
          opacity: 1,
          roughness: 0.85,
          side: THREE.DoubleSide,
        },
        0.02,
      );
      layer.position.set(i * 0.012, 0.026 + i * 0.042, i * 0.008);
      layer.rotation.y = i * 0.09;
      netG.add(layer);
    }
    // 浮子：几个橙白小球露在网外
    for (let i = 0; i < 4; i++) {
      const fl = new THREE.Mesh(
        new THREE.SphereGeometry(0.022, 7, 5),
        new THREE.MeshStandardMaterial({ color: i % 2 ? 0xf6fbfd : 0xf2913f, roughness: 0.4 }),
      );
      fl.position.set(-0.13 + i * 0.085, 0.085, 0.11 + (i % 2) * 0.05);
      netG.add(fl);
    }
    const pFold = put('折叠渔网', 0.08, -1.16, 0.20, 0.16);
    netG.position.set(pFold.x, D, pFold.z);
    netG.rotation.y = -0.42;
    group.add(netG);
    reg({
      id: 'net',
      name: '折叠渔网',
      hint: '抖掉网里的水',
      root: netG,
      hw: 0.20,
      hd: 0.16,
      height: 0.16,
      lightness: 0.95,
      parts: {},
    });
  }

  /* ---------- 装备的环境光收敛 ----------
   * scene.environment 是整片亮天空，Standard 材质默认吸满 1.0，
   * 结果所有塑料件被环境光抬到和甲板同一个明度，贴图上的细节全被冲平。
   * 这里把装备的环境强度收到 0.62，让固有色和贴图重新主导。
   * 甲板（要白到削顶）、船体、镀铬栏杆不在此列——它们的亮度是设计目标。
   */
  // 材质是共享的（四壁、加强筋、盖子用同一个 plastic），
  // 遍历时不去重会把同一个材质乘上十几次，塑料筐直接变黑
  const tuned = new Set<THREE.Material>();
  group.traverse((o) => {
    const mat = (o as THREE.Mesh).material;
    const tune = (m: THREE.Material) => {
      if (
        !(m instanceof THREE.MeshStandardMaterial) ||
        m === matDeck ||
        m === matHull ||
        m === matMetal ||
        tuned.has(m)
      ) {
        return;
      }
      tuned.add(m);
      m.envMapIntensity = 0.62;
      // 太阳直射会把浅色表面推过 1.0，裁切之后 0.9 与 1.0 的差别全部消失，
      // 贴图就成了一张白纸。整体压一档，让最亮处落回 0.95 附近，
      // 明暗差才保得住。甲板例外（它就是要削顶的纯白）。
      if (m.map) m.color.multiplyScalar(0.82);
    };
    if (Array.isArray(mat)) mat.forEach(tune);
    else if (mat) tune(mat);
  });

  /* ---------- 接触阴影：直接从占地表生成 ----------
   * 之前阴影贴片的位置是另一张手写表，器物一挪，阴影就留在原地。
   * 现在两者共用同一份数据，位置永远一致。
   */
  for (const f of foot) {
    // 贴片几乎贴住甲板（8mm）：原来在 +5cm，低角度看过去阴影和器物
    // 会错开一截，器物像悬空的
    group.add(shadowBlob(f.hw * 2.1, f.hd * 2.1, f.x, D + 0.008, f.z, 1.0));
  }

  /* ---------- 甲板自检：越界与重叠 ----------
   * 穿模靠眼睛看永远漏。这里把每件器物的占地两两算一遍，
   * 越界和互相重叠都会记进 userData，启动时直接报出来。
   */
  const issues: string[] = [];
  for (const f of foot) {
    const limit = innerHalfWidth(f.z) - 0.004;
    if (Math.abs(f.x) + f.hw > limit) {
      issues.push(`${f.name} 越出舷墙 ${(Math.abs(f.x) + f.hw - limit).toFixed(3)}m`);
    }
  }
  for (let i = 0; i < foot.length; i++) {
    for (let j = i + 1; j < foot.length; j++) {
      const a = foot[i];
      const b = foot[j];
      const ox = Math.min(a.x + a.hw, b.x + b.hw) - Math.max(a.x - a.hw, b.x - b.hw);
      const oz = Math.min(a.z + a.hd, b.z + b.hd) - Math.max(a.z - a.hd, b.z - b.hd);
      if (ox > 0.015 && oz > 0.015) {
        issues.push(`${a.name} × ${b.name} 互相穿模 ${ox.toFixed(2)}×${oz.toFixed(2)}m`);
      }
    }
  }
  (group.userData as { issues?: string[]; foot?: unknown }).issues = issues;
  if (issues.length) console.warn('[deck] 布局问题:', issues);

  // 互动与摇摆的入口：main 把这份表交给甲板逻辑
  group.userData.deckItems = deckItems;

  return group;
}
