import * as THREE from 'three';
import { rodTexture, foamGrainTexture, splashFoamTexture } from '../art/textures';
import { createFish } from '../fish/fish';
import type { Species } from './species';
import { surfaceHeightAt, waveHeightAt, FLOAT_DRAFT } from './wave';
import {
  CATCH_LAUNCH,
  CATCH_STOP,
  CATCH_BACK,
  CATCH_END,
  catchSwingScalar,
  smoother5,
  bell5,
} from './curve';
export { CATCH_STOP, CATCH_CARD_DELAY_MS } from './curve';

/**
 * 第一人称钓组：鱼竿挂在相机下（所以永远在画面右下），
 * 鱼线、浮标、涟漪在世界空间（所以不会被视角带着走）。
 *
 * 竿身用 9 段圆柱串成链，每段按 bend 累加一点旋转——这就是"竿子会弯"的实现。
 * 换成重建整条曲线的话每帧都要重算几何体，而链式变换只要改 9 个 rotation。
 */
/** 线杯在轮子局部坐标里的高度，`setReel` 的排线往复绕它叠加 */
const SPOOL_Y = -0.045;

/* ---------------- 上鱼甩鱼动画（秒） ----------------
 * 时间轴与标量摆动曲线在 ./curve（纯数学、G2 连续）：
 *   0 ~ .24     抽飞：弹性能把鱼从水面沿高弧甩到镜头右上过冲点
 *   .24 ~ .50   摆到对面左下极值；.50 ~ .74 摆回眼前亮相
 *   .74 ~ 1.08  摆回竿梢下方挂稳
 * 这里只管画面常量与相机局部空间的插值。所有段的时间参数化都用
 * 五次 smootherstep（端点 V=A=0），姿态摇晃/拖尾用五次钟形包络 bell5，
 * 段与段在节点上速度、加速度都对齐 → 整条曲线 C2（几何上 G2）。
 */
/** 脸前亮相时鱼体长占画面宽度的比例（竖屏更窄，占比更高才够大） */
const CATCH_FACE_FILL_WIDE = 0.48;
const CATCH_FACE_FILL_TALL = 0.70;
/** 亮相时比正常挂鱼略大一点：让"贴脸"更有冲击力 */
const CATCH_FACE_SCALE = 1.12;
/** 飞出去时的缩放：比亮相略大一点，甩到脸前再收回来 */
const CATCH_SWING_SCALE = 1.24;

export class RodRig {
  private readonly drops = new THREE.InstancedMesh(new THREE.OctahedronGeometry(1),new THREE.MeshBasicMaterial({color:0xb6efff,transparent:true,opacity:0.74}),12);
  private readonly drip = new THREE.Object3D();
  readonly root = new THREE.Group();
  /** 竿尖（世界坐标由 getWorldPosition 取） */
  private readonly tipNode = new THREE.Object3D();
  readonly float = new THREE.Group();

  private readonly segments: THREE.Object3D[] = [];
  private readonly lineGeo = new THREE.BufferGeometry();
  private readonly line: THREE.Line;
  /** 待机时挂在竿梢的那截线 + 饵：见 `buildIdleTackle` */
  private readonly idleWire: THREE.Mesh;
  private readonly idleLure = new THREE.Group();
  private readonly idleA = new THREE.Vector3();
  private readonly idleB = new THREE.Vector3();
  private readonly ripple: THREE.Mesh;
  /** 搏斗时鱼在水里翻腾的白沫圈 */
  private readonly fightFoam: THREE.Mesh;
  private readonly tipWorld = new THREE.Vector3();
  private readonly floatWorld = new THREE.Vector3();
  private readonly points: THREE.Vector3[] = [];

  private bend = 0;
  private swing = 0;
  /** 竿根在相机坐标里的基准位；手部位移是相对它的偏移 */
  private readonly basePos = new THREE.Vector3(0.34, -0.33, -0.62);
  /* 卷线器的活动件（都在 reel 组里，绕各自的轴转） */
  private rotorNode!: THREE.Group;
  private spoolNode!: THREE.Group;
  private bailNode!: THREE.Group;
  private crankNode!: THREE.Group;
  private braid!: THREE.Mesh;
  private lineSag = 0.22;
  private timeIdle = 0;
  private readonly dropUpAxis = new THREE.Vector3(0, 1, 0);
  private readonly tmpDir = new THREE.Vector3();
  private rippleT = 0;

  private catchFish: THREE.Group | null = null;
  private catchT = 0;
  private catchFrozen = false;
  private catchLen = 0.4;
  private catchLine: THREE.Mesh | null = null;
  /* 上鱼甩鱼：从"搏斗时贴在水面的那条"被竿的弹性能甩出水面，
   * 在镜头前做 G2 连续的摆动（五次 Hermite），到眼前亮相后再摆回竿梢挂稳。
   * catchFrom* 是起点（水面那条鱼当时的世界位姿），
   * 后面所有位置/姿态都在**相机局部空间**里算，再乘回相机矩阵——
   * 这样"眼前/右上/左下"是相对取景框的，横竖屏都成立。 */
  private readonly catchFromPos = new THREE.Vector3();
  private readonly catchFromQuat = new THREE.Quaternion();
  private readonly catchFromLocal = new THREE.Vector3();
  private readonly catchStartQuat = new THREE.Quaternion();
  private readonly catchCamQuat = new THREE.Quaternion();
  private readonly catchCamInv = new THREE.Quaternion();
  private readonly catchHero = new THREE.Vector3();
  private readonly catchLocal = new THREE.Vector3();
  private readonly catchControl = new THREE.Vector3();
  private readonly catchSwing = new THREE.Vector3();
  private readonly catchHeroQuat = new THREE.Quaternion();
  private readonly catchLaunchQuat = new THREE.Quaternion();
  private readonly catchBaseQuat = new THREE.Quaternion();
  private readonly catchOscQuat = new THREE.Quaternion();
  private readonly catchLocalQuat = new THREE.Quaternion();
  private readonly catchEuler = new THREE.Euler();
  private readonly catchMouth = new THREE.Vector3();
  /** 竿梢挂点（相机局部）与挂姿（相机局部四元数）：亮相完要摆回这里 */
  private readonly catchHang = new THREE.Vector3();
  private readonly catchHangWorldQuat = new THREE.Quaternion();
  private readonly catchHangLocalQuat = new THREE.Quaternion();

  /** 搏斗阶段：浮标旁贴水面挣扎的鱼（被 land 接管后置空） */
  private fightFish: THREE.Group | null = null;
  private fightT = 0;
  private fightLen = 0.4;
  /** 搏斗里的鱼放大 1.45 倍：8.8m 外的真尺寸只有二十来像素，
   *  玩家根本看不出"鱼还在钩上"。上鱼时再平滑缩回正常大小 */
  private static readonly FIGHT_SCALE = 1.45;
  private catchFromScale = 1;

  constructor(private readonly scene: THREE.Scene, private readonly camera: THREE.Camera) {
    /* ---------------- 竿 ---------------- */
    // 竿根放在右下、略低于视平线：这样它从画面右下角伸进来，
    // 竿尖落在视平线附近、靠中线，是标准的第一人称持竿构图。
    // 之前给到 (0.30,-0.40,-0.26) + 0.60 仰角，竿子整根戳进天空，像一根球棒
    // 竿根从 (0.40,-0.44,-0.74) 收进来一点、抬高一点：
    // 原来下半截全部落在画面外，屏幕上只剩一根"针"，
    // 而且 2.3m 的竿在 0.74m 处起手，透视上细得不像竿
    this.root.position.copy(this.basePos);
    this.root.rotation.set(0.30, 0.16, 0.05);
    camera.add(this.root);

    const SEGS = 9;
    const LEN = 1.72;
    const segLen = LEN / SEGS;

    // 竿身的碳布纹与导环缠线全在贴图里：9 段等锥度圆柱光靠明暗
    // 读起来是"一根黑棍"，加上每节接口的缠线环才有鱼竿的层叠感
    const rodMat = new THREE.MeshStandardMaterial({
      map: rodTexture(),
      roughness: 0.24,
      // 碳布本身有漆面：金属度给一点，竿身才会顺着弯度扫出一条天光的亮带，
      // 而不是一根均匀的灰棍
      metalness: 0.35,
      envMapIntensity: 1.8,
    });
    let parent: THREE.Object3D = this.root;
    for (let i = 0; i < SEGS; i++) {
      const seg = new THREE.Object3D();
      seg.position.z = -segLen;
      parent.add(seg);

      // 锥度要够大：等粗的圆柱无论怎么调角度看都是"棍子"，
      // 从 13.5mm 收到 1.6mm 才有竿梢的弹性感
      const r0 = 0.0185 * (1 - (i / SEGS) * 0.74);
      const r1 = 0.0185 * (1 - ((i + 1) / SEGS) * 0.74);
      const geo = new THREE.CylinderGeometry(r1, r0, segLen, 6, 1, false);
      geo.rotateX(-Math.PI / 2);
      geo.translate(0, 0, -segLen / 2);
      const mesh = new THREE.Mesh(geo, rodMat);
      if(i===0) {
        const label=document.createElement('canvas');
        label.width=128; label.height=64;
        const ctx=label.getContext('2d')!;
        ctx.fillStyle='#18354b'; ctx.fillRect(0,0,128,64);
        ctx.fillStyle='#f6d685'; ctx.font='bold italic 13px Arial';
        for(let y=13;y<64;y+=16) ctx.fillText('ABU   •   SURF  72',5,y);
        const tag=new THREE.CanvasTexture(label);
        tag.colorSpace=THREE.SRGBColorSpace;
        const decal=new THREE.Mesh(new THREE.CylinderGeometry(r1+0.001,r0+0.001,segLen*0.66,6,1,true),
          new THREE.MeshStandardMaterial({map:tag,roughness:0.45}));
        decal.rotation.x=-Math.PI/2;
        decal.position.z=-segLen*0.54;
        seg.add(decal);
      }
      seg.add(mesh);
      const binding = new THREE.Mesh(new THREE.CylinderGeometry(r0*1.09,r0*1.09,0.018,8),new THREE.MeshStandardMaterial({color:i%2 ? 0x459cd0 : 0xd3ac66,metalness:0.62,roughness:0.29}));
      binding.rotation.x = Math.PI/2;
      binding.position.z = -segLen*0.13;
      seg.add(binding);
      this.segments.push(seg);
      parent = seg;
    }
    parent.add(this.tipNode);
    this.tipNode.position.z = -0.02;

    /* 导环：一圈圈小圆环，套在竿身上。
     *
     * 这是鱼竿**唯一**该有的重复结构。之前把"每节缠线"画进贴图里，
     * 于是整根竿长出一节一节的竹节；改成真的圆环之后，
     * 弯竿时导环跟着每段一起转，环的间距还会在透视里自然收窄——
     * 一眼就认得出这是竿，而不是一根天线。
     * 圆环默认躺在 xy 平面、法线朝 z，而竿轴就是 -z，所以不用旋转。
     */
    for (const i of [1, 3, 5, 7]) {
      const r = 0.0185 * (1 - (i / SEGS) * 0.74);
      const guide = new THREE.Mesh(
        new THREE.TorusGeometry(r + 0.0055, 0.0016, 4, 10),
        new THREE.MeshStandardMaterial({ color: 0xcfdee8, metalness: 0.95, roughness: 0.2 }),
      );
      guide.position.z = -segLen * 0.62;
      this.segments[i].add(guide);
    }
    // 竿梢的顶环：一个小一号的圈，竿尖因此不是一根尖刺
    const tipTop = new THREE.Mesh(
      new THREE.TorusGeometry(0.0085, 0.0014, 4, 9),
      new THREE.MeshStandardMaterial({ color: 0xcfdee8, metalness: 0.95, roughness: 0.2 }),
    );
    tipTop.position.z = -0.012;
    this.segments[SEGS - 1].add(tipTop);

    // 握把 + 卷线器：第一人称最容易被看见的就是这两块
    const grip = new THREE.Mesh(
      new THREE.CylinderGeometry(0.018, 0.020, 0.54, 8),
      // 握把是 EVA 发泡 + 缠线：用泡沫颗粒图，比纯色灰筒更像"手能握住"的东西
      new THREE.MeshStandardMaterial({ map: foamGrainTexture(), color: 0x5a707d, roughness: 0.78 }),
    );
    grip.rotation.x = Math.PI / 2;
    grip.position.z = -0.10;
    this.root.add(grip);
    const wrap = new THREE.MeshStandardMaterial({color:0x233242,roughness:0.82});
    for(let i=0;i<9;i++) {
      const strip = new THREE.Mesh(new THREE.TorusGeometry(0.0195,0.0016,4,8),wrap);
      strip.position.z=-0.055-i*0.018;
      strip.rotation.x=0.14;
      this.root.add(strip);
    }

    /* ---------------- 卷线器 ----------------
     * 之前这里是空的（注释写"第一人称没有手，单个黑筒会读成穿模"）。
     * 现在补上，因为"摇轮"是搏斗时唯一能看见的手上动作——
     * 按住收线却只有浮标在靠近，玩家读不出"我在摇"。
     *
     * 结构照 tidewater 的 FishingRod：机身 → 转盘（rotor）→ 线杯（spool），
     * 转盘上挂 bail，机身侧面伸摇臂（crank）。
     * 它的三个运动都搬了：
     *   1. 转盘与摇臂按 5.2 的传动比同步转（摇一圈 = 转盘 5.2 圈）；
     *   2. bail 绕两侧支点连线翻 112°：蓄力时打开（手指压着线），
     *      出手后合上；
     *   3. 线杯随收线自转、张力过高时反向（泄力在打滑），
     *      并且随出线量变细。
     *
     * 低模：全部 6~8 段圆柱 + 盒体，不做螺纹与轴承。
     * 02 那套画风里，这只轮子在 0.3m 处只占画面 7%，再加细节是浪费。
     */
    const reel = new THREE.Group();
    // 轮子挂在竿的**左下方**一点：正下方会被竿身挡掉上半截，
    // 从第一人称只看得见半颗球。真实持竿时轮子本来就略偏身体外侧
    // 往镜头这一侧（-x）让 1.2cm：正在竿下方时，竿身会把轮子的上半截
    // 整个挡掉，屏幕上只剩下一个"银色的杯底"，认不出是卷线器
    reel.position.set(-0.013, -0.040, -0.300);
    // 1.0 倍：1.15 的时候机身比竿粗一截，像挂了个玩具
    reel.scale.setScalar(1.0);
    this.root.add(reel);

    // 机身用中灰蓝，不用纯黑：这套画面的暗部只有竿和轮廓线，
    // 一块 0x2f4048 的黑盒子在冷藏箱上方比鱼竿还抓眼
    const darkMetal = new THREE.MeshStandardMaterial({
      // 机身是深色塑料/阳极铝，但不是黑洞：0x53697a 在这片高调天空前
      // 会读成一块洞，提亮到 0x7b919e 才有"深灰的金属"而不失重量
      color: 0x7b919e,
      metalness: 0.55,
      roughness: 0.36,
    });
    const lightMetal = new THREE.MeshStandardMaterial({
      color: 0xa9bcc8,
      metalness: 0.7,
      roughness: 0.28,
    });
    const chrome = new THREE.MeshStandardMaterial({
      color: 0xd3e2ec,
      metalness: 0.92,
      roughness: 0.14,
    });

    /* 轮座（脚）：把机身和竿连起来。
     * 原来是一块 4.6cm 高的方柱，从相机看是一根"黑柱子"顶着竿。
     * 真实的轮座是两片夹箍 + 一根短颈，所以这里拆成
     * "上夹箍（贴竿）+ 短颈 + 机身"，中间那截收细，轮廓才不是一根柱。
     */
    const clampTop = new THREE.Mesh(new THREE.BoxGeometry(0.016, 0.010, 0.030), darkMetal);
    clampTop.position.set(0, 0.030, 0);
    reel.add(clampTop);
    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.0075, 0.010, 0.026, 8), darkMetal);
    neck.position.set(0, 0.014, 0);
    reel.add(neck);

    /* 机身：**扁盒**，不是圆柱。
     * 圆柱从侧面读成"竖着的一根柱"，而真实机身是沿竿向前伸的扁长方块
     * （约 3×4×5cm），转盘从它前端下方伸出去。 */
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.021, 0.021, 0.040), darkMetal);
    body.position.set(0, -0.002, 0.002);
    reel.add(body);
    // 机身侧盖：一块亮一点的圆片，轮子侧面才有"这是机械"的层次
    const sidePlate = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.011, 0.003, 10), lightMetal);
    sidePlate.rotation.z = Math.PI / 2;
    sidePlate.position.set(-0.0128, -0.004, 0.004);
    reel.add(sidePlate);

    // 轴：机身到转盘。细一点，不然上下连成一整根柱子
    const axle = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.020, 7), lightMetal);
    axle.position.set(0, -0.028, 0);
    reel.add(axle);

    // 转盘：绕轮轴（局部 y）转。**只做侧壁**，上下都开——
    // 封闭的罩会把线杯整个盖住，屏幕上就只剩"机身 + 一摞金属盘"
    this.rotorNode = new THREE.Group();
    this.rotorNode.position.set(0, -0.044, 0);
    reel.add(this.rotorNode);

    const cup = new THREE.Mesh(
      new THREE.CylinderGeometry(0.029, 0.025, 0.020, 14, 1, true),
      new THREE.MeshStandardMaterial({
        color: 0xa9bcc8,
        metalness: 0.7,
        roughness: 0.28,
        side: THREE.DoubleSide,
      }),
    );
    this.rotorNode.add(cup);
    // 杯口一圈厚边：没有它，开口圆筒在亮背景下只剩一条淡淡的弧
    const cupRim = new THREE.Mesh(new THREE.TorusGeometry(0.029, 0.0032, 4, 16), chrome);
    cupRim.rotation.x = Math.PI / 2;
    cupRim.position.y = 0.010;
    this.rotorNode.add(cupRim);
    // 转盘的两根臂：从杯沿往前伸，bail 架在它们末端（这是 spinning reel 的骨架）
    for (const sgn of [-1, 1]) {
      const arm = new THREE.Mesh(new THREE.BoxGeometry(0.006, 0.020, 0.008), lightMetal);
      arm.position.set(sgn * 0.026, 0.012, 0.010);
      arm.rotation.x = 0.22;
      this.rotorNode.add(arm);
    }

    // bail：一根钢丝，绕两臂末端的连线（x 轴）翻 112°
    this.bailNode = new THREE.Group();
    this.bailNode.position.set(0, 0.018, 0.008);
    this.rotorNode.add(this.bailNode);

    const wire = new THREE.Mesh(new THREE.TorusGeometry(0.028, 0.0022, 4, 18, Math.PI), chrome);
    // Torus 默认躺在 xy 平面：转 90° 让它绕在轮轴周围（xz 平面）
    wire.rotation.x = -Math.PI / 2;
    wire.rotation.z = Math.PI;
    this.bailNode.add(wire);
    // 导线的滚轮：bail 末端那颗小轮，是唯一"线从这里过"的证据
    const roller = new THREE.Mesh(new THREE.CylinderGeometry(0.0038, 0.0038, 0.008, 6), darkMetal);
    roller.rotation.z = Math.PI / 2;
    roller.position.set(-0.028, 0, 0);
    this.bailNode.add(roller);

    // 线杯：不跟转盘转，只自转一点点
    this.spoolNode = new THREE.Group();
    this.spoolNode.position.set(0, SPOOL_Y, 0);
    reel.add(this.spoolNode);

    const spool = new THREE.Mesh(new THREE.CylinderGeometry(0.020, 0.019, 0.024, 12), lightMetal);
    this.spoolNode.add(spool);
    for (let i=0;i<8;i++) {
      const vent = new THREE.Mesh(new THREE.BoxGeometry(0.005,0.004,0.002), darkMetal);
      const angle=i*Math.PI/4;
      vent.position.set(Math.sin(angle)*0.0196,-0.009,Math.cos(angle)*0.0196);
      vent.rotation.y=angle;
      this.spoolNode.add(vent);
    }

    // 杯沿：不给这一圈，线杯就是一根圆柱，"绕线"这件事读不出来
    const lip = new THREE.Mesh(new THREE.TorusGeometry(0.0195, 0.0022, 4, 16), chrome);
    lip.rotation.x = Math.PI / 2;
    lip.position.y = 0.011;
    this.spoolNode.add(lip);

    // 缠在杯上的线：出线越多越细
    this.braid = new THREE.Mesh(
      new THREE.CylinderGeometry(0.0198, 0.0198, 0.015, 12),
      new THREE.MeshStandardMaterial({ color: 0xc2d8e4, roughness: 0.5, metalness: 0.1 }),
    );
    this.spoolNode.add(this.braid);

    // 摇臂：从机身左侧伸出，绕 x 轴转圈
    this.crankNode = new THREE.Group();
    // 摇臂装在**左侧**（-x）。右手轮的摇臂本来就在左边，
    // 而且相机在轮子的左前上方——装在右边等于装到背面，玩家一辈子看不见
    this.crankNode.position.set(-0.025, -0.006, 0.010);
    reel.add(this.crankNode);

    const armMesh = new THREE.Mesh(new THREE.BoxGeometry(0.006, 0.060, 0.012), lightMetal);
    armMesh.position.y = -0.030;
    this.crankNode.add(armMesh);

    const knob = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.024, 8), darkMetal);
    knob.rotation.z = Math.PI / 2;
    knob.position.set(-0.014, -0.058, 0);
    this.crankNode.add(knob);

    /* ---------------- 浮标 ---------------- */
    const upper = new THREE.Mesh(
      new THREE.SphereGeometry(0.10, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2),
      new THREE.MeshStandardMaterial({ color: 0xf0752c, roughness: 0.34 }),
    );
    upper.position.y = 0.004;
    this.float.add(upper);

    const lower = new THREE.Mesh(
      new THREE.SphereGeometry(0.10, 10, 6, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2),
      new THREE.MeshStandardMaterial({ color: 0xf6fbfd, roughness: 0.3 }),
    );
    lower.position.y = 0.004;
    this.float.add(lower);

    // 吃水带：一圈深色，让浮标在任何背景下都有硬边界
    const band = new THREE.Mesh(
      new THREE.TorusGeometry(0.098, 0.010, 5, 16),
      new THREE.MeshStandardMaterial({ color: 0x1e2a30, roughness: 0.6 }),
    );
    band.rotation.x = Math.PI / 2;
    band.position.y = 0.006;
    this.float.add(band);

    // 立漂的漂尾：34cm 长的橙杆。这是唯一能在 12 米外被看见的部分，
    // 球体本身在那个距离上只有三四个像素
    const stem = new THREE.Mesh(
      new THREE.CylinderGeometry(0.013, 0.016, 0.34, 6),
      new THREE.MeshStandardMaterial({ color: 0xf4481f, roughness: 0.42 }),
    );
    stem.position.y = 0.19;
    this.float.add(stem);

    // 漂尾两段白环，远处能看出漂尾的长度，咬钩下沉时更容易察觉
    for (const [y, r] of [[0.25, 0.017], [0.33, 0.017]] as [number, number][]) {
      const ring = new THREE.Mesh(
        new THREE.CylinderGeometry(r, r, 0.045, 6),
        new THREE.MeshStandardMaterial({ color: 0xf7fcff, roughness: 0.45 }),
      );
      ring.position.y = y;
      this.float.add(ring);
    }

    const flag = new THREE.Mesh(
      new THREE.SphereGeometry(0.021, 6, 4),
      new THREE.MeshStandardMaterial({ color: 0xf0752c, roughness: 0.5 }),
    );
    flag.position.y = 0.375;
    this.float.add(flag);
    this.drops.visible=false;
    this.drops.frustumCulled=false;
    scene.add(this.drops);
    scene.add(this.float);

    /* ---------------- 涟漪 ---------------- */
    this.ripple = new THREE.Mesh(
      new THREE.RingGeometry(0.055, 0.075, 24),
      new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.5,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    );
    this.ripple.rotation.x = -Math.PI / 2;
    this.ripple.position.y = 0.006;
    scene.add(this.ripple);

    /* 搏斗时鱼身边的白沫：鱼在水里翻腾，浪花比半沉的鱼身更远就能看见。
     * 透明底的噪点水沫贴图（不是实心白环——那在远处读成漂着一个白盘子），
     * 随鱼走、随挣扎变亮变大。 */
    this.fightFoam = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 1),
      new THREE.MeshBasicMaterial({
        map: splashFoamTexture(),
        color: 0xffffff,
        transparent: true,
        opacity: 0.8,
        depthWrite: false,
      }),
    );
    (this.fightFoam.material as THREE.MeshBasicMaterial).map!.needsUpdate = true;
    this.fightFoam.rotation.x = -Math.PI / 2;
    this.fightFoam.visible = false;
    scene.add(this.fightFoam);

    /* ---------------- 鱼线 ---------------- */
    for (let i = 0; i < 14; i++) this.points.push(new THREE.Vector3());
    this.lineGeo.setFromPoints(this.points);
    this.line = new THREE.Line(
      this.lineGeo,
      new THREE.LineBasicMaterial({ color: 0xc4d9e4, transparent: true, opacity: 0.85 }),
    );
    this.line.frustumCulled = false;
    scene.add(this.line);

    /* ---------------- 待机挂在竿梢的线组 ----------------
     *
     * 竿尖在待机时是**露在画面里**的（就在水平线上方一点）。
     * 没有这一段的时候，它是一根悬空的黑棍，末端干干净净地断在空气里——
     * "鱼竿怪怪的"有一半是这个：不是竿的形状，是竿梢**没有收尾**。
     *
     * 真实持竿待机时，饵是挂在竿梢垂下来的。补上这一截 35cm 的线和
     * 一只小饵，竿尖就有了"挂着东西"的重量感，也不会再像天线。
     * 抛竿/等口/搏斗时这段必须收起（那时真线在外），由 game 每帧开关。
     */
    /* 用一根细圆柱而不是 Line：Line 的线宽在 WebGL 里恒为 1px，
     * 亮水面上那条待机线直接消失，饵就变成"悬在空中"。
     * 圆柱有真实宽度，远近都留得住。 */
    this.idleWire = new THREE.Mesh(
      new THREE.CylinderGeometry(0.0021, 0.0021, 1, 4, 1, true),
      new THREE.MeshStandardMaterial({
        color: 0x7b93a2,
        roughness: 0.42,
        metalness: 0.1,
        transparent: true,
        opacity: 0.9,
      }),
    );
    this.idleWire.visible = false;
    scene.add(this.idleWire);

    // 小饵：一枚 5cm 的软饵 + 钩，只在 0.5m 内看得清，正好
    const lureBody = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.012, 0.030, 3, 7),
      new THREE.MeshStandardMaterial({ color: 0xf2793a, roughness: 0.34, metalness: 0.15 }),
    );
    // 挂着的饵是**竖着**的：横过来会读成"飘在空中的一块橙色"，
    // 只有垂直于线，才像被钩住的重量
    lureBody.position.y = -0.026;
    this.idleLure.add(lureBody);
    const lureHook = new THREE.Mesh(
      new THREE.TorusGeometry(0.011, 0.0028, 4, 8, Math.PI * 1.15),
      new THREE.MeshStandardMaterial({ color: 0xd6e2ea, metalness: 1.0, roughness: 0.26 }),
    );
    lureHook.position.set(0.004, -0.062, 0);
    lureHook.rotation.z = -0.5;
    this.idleLure.add(lureHook);
    this.idleLure.visible = false;
    scene.add(this.idleLure);
  }

  /**
   * 竿身弯度。
   *
   *   正数抬竿梢，负数被鱼拉弯。
   *
   *   `lateral` 是**水平的弯向**（-1 全靠左，+1 全靠右）。
   *   之前所有弯曲都在垂直面里，竿只会点头——可线是挂在侧面的，
   *   鱼往左跑的时候竿尖应该跟着往左偏。这一项让竿尖朝着线。
   *
   *   `load` 决定弯**从哪里开始**：0 只有竿梢那几段动，1 一直弯到握把。
   *   这是"快调竿"的物理——之前所有载荷用同一个指数，
   *   大鱼和咬钩的弯曲形状一模一样，只是幅度不同，
   *   看起来就只是"角度变大了"，没有"这根竿软了/硬了"的分别。
   *
   * 指数取 3.4→1.7（轻载→重载），是照 tidewater 的 `BEND_P` 定的。
   *
   * 数值换算：`θ = 4·v`。
   *
   * 这条系数是量出来的，不是拍的：**链式折线不是连续曲线**。
   * 9 段折线在总折角 40° 左右读作"一条漂亮的弓"，
   * 到 80° 就变成"梢部两段拧成钩子"，像竿断了。
   * 真实竿弯到 25% 挠度时圆心角约 126°，但那是连续曲率——
   * 低模用不了那个数，只能按"折线读得出来"的上限收。
   */
  setBend(v: number, lateral = 0, load = 0.15) {
    this.bend = v;
    const p = THREE.MathUtils.lerp(3.4, 1.7, THREE.MathUtils.clamp(load, 0, 1));
    const n = this.segments.length;
    // 挠度比例 → 总折角，夹在 137° 以内：
    // 再大就是"把竿对折"，链式旋转会卷成一团（真实竿弯到 25% 挠度
    // 时圆心角约 126°，已经是物理极限）
    const theta = THREE.MathUtils.clamp(this.bend * 4, -1.25, 1.25);
    for (let i = 0; i < n; i++) {
      // 每段分到的折角 = 挠曲线在这一段上的增量（不是累计值）。
      // 用增量而不是 pow(s,p)，改 p 时竿尖的总弯度才不会跟着放大缩小——
      // p 只改"弯的分布"，总量恒等于 theta
      const share = Math.pow((i + 1) / n, p) - Math.pow(i / n, p);
      this.segments[i].rotation.x = theta * share;
      this.segments[i].rotation.y = -theta * share * lateral;
    }
  }

  /**
   * 竿的**绝对姿态**（不是增量）。
   *
   * 之前是两条独立的增量接口：setSwing 只写 rotation.x，
   * setWrist 只写 z / y，调用方各自叠自己的基数——于是"竿子归位"
   * 这件事被拆到两个地方，先后顺序一错就有一帧的穿模，
   * 而且没人能一眼看出"手现在到底在哪儿"。
   *
   * 抛投是三维的：肩抬（x）、横摆（y）、转腕（z）一起走，
   * 竿尖才会划一条斜弧而不是上下点头。所以这三个角必须一起给。
   */
  setRod(x: number, y: number, z: number) {
    this.swing = x;
    this.root.rotation.set(x, y, z);
  }

  /**
   * 手部位移（相对基准位，米）。
   *
   * 从 tidewater 搬的第二件：它的手在蓄力时**往回收 25cm**、出手时**往前送 35cm**。
   * 这一项是第一人称"送竿"的主要来源——只转竿的话，竿像被一根看不见的轴拧，
   * 手在动才有"我把它甩出去"的感觉。
   *
   * 我们没有手模型，所以只借它的**行程感**：给 ±12cm，不是 35cm。
   * 再多，观者就会注意到"竿根在自己平移"——那正是没有手时最露馅的地方。
   */
  setHand(x: number, y: number, z: number) {
    this.root.position.set(this.basePos.x + x, this.basePos.y + y, this.basePos.z + z);
  }

  /**
   * 卷线器状态，全部由 `FishingGame` 推。
   *
   *   rotor    转盘角（rad）—— 摇臂 × 5.2
   *   crank    摇臂角（rad）
   *   bail     bail 开度 0 合 / 1 开（内部翻 112°）
   *   spoolOsc 线杯沿轮轴的往复（米），真实轮子是靠这个把线排匀的
   *   spoolAng 线杯自转角 —— 泄力打滑时反向
   *   fill     线杯上剩多少线 0~1
   */
  setReel(
    rotor: number,
    crank: number,
    bail: number,
    spoolOsc: number,
    spoolAng: number,
    fill: number,
  ) {
    this.rotorNode.rotation.y = rotor;
    this.crankNode.rotation.x = crank;
    // 112°：再翻就转到机身后背去了，看着像掉了个零件
    this.bailNode.rotation.x = -1.95 * bail;
    this.spoolNode.position.y = SPOOL_Y + spoolOsc;
    this.spoolNode.rotation.y = spoolAng;
    // 线越少，缠得越细。0.45 是满线到空杯的半径比
    const r = 0.45 + 0.55 * fill;
    this.braid.scale.set(r, 1, r);
  }

  getTipWorld(out = this.tipWorld): THREE.Vector3 {
    this.tipNode.getWorldPosition(out);
    return out;
  }

  /** 浮标落在浪面上 */
  placeFloatOnWater(x: number, z: number, t: number) {
    const y = surfaceHeightAt(x, z, t) - FLOAT_DRAFT;
    this.float.position.set(x, y, z);
    this.floatWorld.set(x, y, z);

    // 浮标姿态跟着浪面倾斜一点点，静止直立会像插在水上的旗子
    const hx = waveHeightAt(x + 0.35, z, t) - waveHeightAt(x - 0.35, z, t);
    const hz = waveHeightAt(x, z + 0.35, t) - waveHeightAt(x, z - 0.35, t);
    this.float.rotation.set(hz * 0.55, 0, -hx * 0.55);
  }

  /** 按鱼种 + 体重建一条 3D 鱼（搏斗与挂鱼共用） */
  private makeCatchFish(sp: Species, mass: number, len: number): THREE.Group {
    return createFish({
      species: sp.art,
      tint: sp.color,
      length: len,
      girth: len * 0.36,
      width: len * 0.15,
      color: sp.color,
      belly: sp.belly,
      stripe: sp.accent,
      fin: new THREE.Color(sp.fin).getHex(),
      pattern: sp.pattern,
      seed: (sp.name.length * 7 + Math.round(mass * 10)) % 29,
    });
  }

  private static fishLen(mass: number): number {
    // 巨物也会把画面塞满，所以压到 0.74 封顶：钓上 50kg 的鱼时
    // 屏幕上是一条"提得起来的大鱼"，而不是一块挡住半屏的黑幕
    return THREE.MathUtils.clamp(0.20 + Math.sqrt(Math.max(0.05, mass)) * 0.085, 0.24, 0.74);
  }

  private disposeFish(fish: THREE.Group) {
    this.scene.remove(fish);
    fish.traverse((o) => {
      const m = o as THREE.Mesh;
      m.geometry?.dispose();
      const mat = m.material as THREE.Material | THREE.Material[] | undefined;
      if (Array.isArray(mat)) mat.forEach((x) => x.dispose());
      else mat?.dispose();
    });
  }

  private disposeCatch() {
    this.drops.visible=false;
    if (this.catchLine) {
      this.scene.remove(this.catchLine);
      this.catchLine.geometry.dispose();
      (this.catchLine.material as THREE.Material).dispose();
      this.catchLine = null;
    }
    if (!this.catchFish) return;
    this.disposeFish(this.catchFish);
    this.catchFish = null;
  }

  /**
   * 搏斗开始（抬竿中鱼）：把鱼摆到浮标旁边。
   *
   * 之前只有 land() 才建鱼——整个搏斗过程只有浮标和线，鱼"消失",
   * 拉完杆才挂在竿梢冒出来。现在抬竿的一刻鱼就在水面挣，一直跟到手里。
   */
  setFightFish(sp: Species, mass: number) {
    this.clearCatch();
    const baseLen = RodRig.fishLen(mass);
    const fish = this.makeCatchFish(sp, mass, baseLen);
    fish.scale.setScalar(RodRig.FIGHT_SCALE);
    fish.name = 'fight-fish';
    this.fightFish = fish;
    this.fightLen = baseLen * RodRig.FIGHT_SCALE;
    this.fightT = 0;
    const f = this.float.position;
    fish.position.set(f.x, f.y + this.fightLen * 0.05, f.z);
    this.scene.add(fish);
  }

  /**
   * 搏斗每帧：鱼半浸在水里被钩着翻腾；收线越紧、张力越大，摆得越凶。
   *
   * 鱼是**在水里**的：重心压在浪面附近，背、背鳍和尾露在水上，
   * 腹部沉在水下（海面不透明，自然遮住）。挣扎靠翻滚、扭身和身边
   * 的白沫圈来表现——不再整条跃到水面上"飞"。
   *
   * 拉出水面不在这里做：鱼一直跟到收线尾声（8.8m 外），
   * 由 land() 交给甩鱼动画一次性"弹射出水→眼前亮相→摆回竿梢"，
   * 中间不再有一次"浮标先滑到竿梢"的预演。
   */
  updateFightFish(dt: number, reeling: boolean, tension: number, time: number) {
    const f = this.fightFish;
    if (!f) return;
    this.fightT += dt;
    const t = this.fightT;
    const L = this.fightLen;
    const fp = this.float.position;
    const thrash = 0.55 + Math.min(1, Math.max(0, tension)) * 0.8 + (reeling ? 0.35 : 0);

    // 鱼头方向：先朝向船（镜头），再侧过约 50°——正对着看是一条线，
    // 侧着才看得清花纹和体形；再叠一段横向挣扎的摆动
    const dist = Math.hypot(fp.x, fp.z) || 1;
    const faceBoat = Math.atan2(fp.z / dist, -fp.x / dist);
    const yaw = faceBoat + 0.95 + Math.sin(t * 2.3) * 0.24 + Math.sin(t * 9.5) * 0.42 * thrash;

    /* 鱼在水里：鱼体高约 0.36L（半高 0.18L），重心压在浪面略下，
     * 随挣扎上下小幅起伏 ±0.028L——背和背鳍一直露在水上、腹部沉在水下，
     * 海浪起落时偶尔整条没进水里再冒出来。
     * 之前是 0.12L 起步 + 最多 0.55L 的跃起，整条鱼都悬在水面上：
     * 收线时看着像鱼在天上飞，而不是被钩在水里拉。 */
    const mouthX = fp.x + Math.sin(t * 5.3) * L * 0.05;
    const mouthZ = fp.z + Math.cos(t * 4.7) * L * 0.05;
    // 嘴在浮标下方，鱼身沿 -头方向伸展，嘴不离钩
    const cx = mouthX - Math.cos(yaw) * L * 0.42;
    const cz = mouthZ + Math.sin(yaw) * L * 0.42;
    // 水面高度要取**鱼身所在处**的（离浮标最多 0.4L，浪面斜率不小）
    const surfaceY = surfaceHeightAt(cx, cz, time);
    const churn =
      Math.sin(t * 5.7) * 0.028 * L + Math.sin(t * 12.1 + 1.1) * 0.012 * L * thrash;
    const cy = surfaceY - L * 0.01 + churn;

    // 挣扎靠"半沉的鱼身翻滚 + 扭尾"：不再抬高
    const roll = Math.sin(t * 11.3) * 0.46 * thrash;
    const pitch = Math.sin(t * 6.1 + 0.4) * 0.18 * thrash;

    f.position.set(cx, cy, cz);
    f.rotation.set(roll, yaw, pitch);

    /* 鱼身边的白沫圈：鱼半沉在水里，白沫比鱼身更远就看得见；
     * 张力越大、越收线越亮越大，鱼一停就收掉。 */
    const churnAmt = THREE.MathUtils.clamp((thrash - 0.55) / 1.15, 0, 1);
    const fs = L * (1.9 + 0.24 * Math.sin(t * 6.3) + 0.45 * churnAmt);
    this.fightFoam.visible = true;
    // 抬高 3cm：贴海面会被海面网格深度挡出条缝
    this.fightFoam.position.set(cx, surfaceY + 0.03, cz);
    this.fightFoam.scale.set(fs, fs, fs);
    (this.fightFoam.material as THREE.MeshBasicMaterial).opacity =
      0.5 + 0.34 * churnAmt + 0.08 * Math.sin(t * 9.1);
  }

  /** 上鱼：把一条**真的 3D 鱼**挂在竿梢下面，并且一直在挣扎。 */
  hangCatch(sp: Species, mass: number) {
    const adopted = this.fightFish;
    this.fightFish = null;
    // 清掉可能残留的旧挂鱼/钩线（不动正要接管的 fightFish）
    this.disposeCatch();

    let fish: THREE.Group;
    let len: number;
    if (adopted) {
      fish = adopted;
      len = RodRig.fishLen(mass);
      this.catchFromPos.copy(fish.position);
      this.catchFromQuat.copy(fish.quaternion);
      this.catchFromScale = fish.scale.x;
    } else {
      len = RodRig.fishLen(mass);
      fish = this.makeCatchFish(sp, mass, len);
      // 极端情况（没经过搏斗直接上鱼）：从浮标处起手，不要从世界原点飞
      this.catchFromPos.set(this.float.position.x, this.float.position.y + len * 0.1, this.float.position.z);
      this.catchFromQuat.setFromEuler(this.catchEuler.set(0, 0, 0));
      this.catchFromScale = 1;
    }
    this.catchLen = len;
    fish.name = 'catch-fish';
    this.catchFish = fish;
    this.catchT = 0;
    if (!fish.parent) this.scene.add(fish);

    // 钩线：从竿梢到鱼嘴。没有这一截，鱼是"飘在竿边上"，不像挂上去的
    this.catchLine = new THREE.Mesh(
      new THREE.CylinderGeometry(0.0018, 0.0018, 1, 4, 1, true),
      new THREE.MeshStandardMaterial({ color: 0xb6c9d4, roughness: 0.4, metalness: 0.1 }),
    );
    this.catchLine.frustumCulled = false;
    this.scene.add(this.catchLine);
  }

  clearCatch() {
    this.disposeCatch();
    if (this.fightFish) {
      this.disposeFish(this.fightFish);
      this.fightFish = null;
    }
  }

  /**
   * 上鱼动画：弹性能甩出水面 → 摆动到眼前亮相 → **摆回竿梢挂稳**。
   *
   *   - 抽飞：从水面沿高弧甩到镜头右上过冲点（五次 smootherstep，两端 v=a=0）；
   *   - 摆动：hero + A·s(t)，s 为两段五次 Hermite（1 → −r → 0），
   *           右上过冲 → 左下极值 → 回到眼前（CATCH_STOP）；
   *   - 摆回：沿略下垂的弧线荡回竿梢挂点，姿态翻正成"头朝上、侧腹对镜头"，
   *           鱼身拖在后面甩一下（bell5 包络）；
   *   - 挂稳：贴在竿梢下延续原来的挂鱼挣扎。
   *
   * 整条曲线 G2 连续：节点上位置、速度、加速度都对齐（多数为 0），
   * 曲率不断；段内时间参数化全用五次函数，摇晃/拖尾用 bell5 包络。
   * 所有偏移都在相机局部空间量取，再乘回相机矩阵：横竖屏、
   * 不同 FOV 下"眼前/右上/竿梢"都还是同一个构图关系。
   */
  private updateCatch(dt: number) {
    const f = this.catchFish;
    if (!f) return;
    if (!this.catchFrozen) this.catchT += dt;
    const tail = f.getObjectByName('caudal');
    if (tail) tail.rotation.y = Math.sin(this.catchT*31) * (0.64*Math.exp(-this.catchT*2.1)+0.09);
    const t = this.catchT;
    const tip = this.getTipWorld(this.tipWorld);

    /* ---- 眼前亮相点：按相机 FOV / 宽高比反算距离 ----
     * 目标是让鱼体长占画面宽 fill（横屏 48%、竖屏 70%）：
     * 可见宽 = 2·d·tan(fov/2)·aspect，直接解 d，竖屏才不会被拉出画。
     * 再给个下限 0.30m，避免小鱼贴穿近裁剪面（near=0.15）。 */
    const cam = this.camera as THREE.PerspectiveCamera;
    const aspect = cam.aspect || 1;
    const narrow = aspect < 0.85;
    const tanV = Math.tan(THREE.MathUtils.degToRad((cam.fov || 70) * 0.5));
    const fill = narrow ? CATCH_FACE_FILL_TALL : CATCH_FACE_FILL_WIDE;
    const faceLen = this.catchLen * CATCH_FACE_SCALE;
    const dist = THREE.MathUtils.clamp(faceLen / (fill * 2 * tanV * aspect), 0.30, 1.35);
    // 相机局部坐标：略偏右、略低于视平线（"甩到脸前"而不是挡死准星）
    const offX = narrow ? 0.012 : 0.02;
    const offY = narrow ? -0.085 : -0.062;
    this.catchHero.set(offX, offY, -dist);

    // 相机朝向 / 逆变换，起点与初始姿态换到相机局部空间
    this.camera.getWorldQuaternion(this.catchCamQuat);
    this.catchCamInv.copy(this.catchCamQuat).invert();
    this.catchFromLocal.copy(this.catchFromPos);
    this.camera.worldToLocal(this.catchFromLocal);
    this.catchStartQuat.copy(this.catchCamInv).multiply(this.catchFromQuat);

    // 亮相基础姿态：鱼身横在眼前、头略抬略偏，侧腹对着镜头
    this.catchHeroQuat.setFromEuler(this.catchEuler.set(0.08, 0.24, 0.26, 'YXZ'));
    // 甩到右上过冲点时的姿态：头被线向上提、身体侧翻（接下来摆回时翻正）
    this.catchLaunchQuat.setFromEuler(this.catchEuler.set(-0.22, -0.55, 0.98, 'YXZ'));

    /* 摆动幅度按当前画幅的半宽/半高来定：横竖屏都刚好留在画面里。 */
    const halfW = dist * tanV * aspect;
    const halfH = dist * tanV;
    const A = this.catchSwing.set(
      halfW * (narrow ? 0.46 : 0.54),
      halfH * (narrow ? 0.50 : 0.58),
      dist * 0.12,
    );

    /* 竿梢挂点（相机局部空间）：鱼被钩住后最终是挂在竿梢下的，
     * 不是停"糊在脸上"。挂姿沿用原来挂鱼那套（头朝上、侧腹对镜头、
     * 小幅挣扎），这里换算到相机局部空间，和亮相姿态在同一坐标系插值。 */
    this.catchHang.copy(tip);
    this.camera.worldToLocal(this.catchHang);
    // 线 12cm + 鱼身半长：鱼头（挂线上）在竿梢下，鱼身竖着垂下来
    this.catchHang.y -= 0.12 + this.catchLen * 0.5;
    this.catchHang.x += Math.sin(t * 6.2) * 0.03;
    this.catchHang.y += Math.sin(t * 8.4) * 0.02;
    this.catchHang.z += Math.cos(t * 5.1) * 0.025;
    // 挂姿的世界朝向（原本挂鱼的活蹦乱跳：鱼头朝上，yaw -0.9 侧腹对镜头）
    this.catchHangWorldQuat.setFromEuler(
      this.catchEuler.set(
        Math.sin(t * 7.6) * 0.26,
        -0.9 + Math.sin(t * 3.1) * 0.22,
        Math.PI / 2 + Math.sin(t * 10.5) * 0.34 + Math.sin(t * 3.7) * 0.1,
      ),
    );
    // 相机局部挂姿 = 相机逆朝向 · 世界挂姿
    this.catchHangLocalQuat.copy(this.catchCamInv).multiply(this.catchHangWorldQuat);

    let scale = CATCH_FACE_SCALE;
    if (t < CATCH_LAUNCH) {
      /* 1. 抽飞：弹性能释放，从水面沿高弧猛甩到右上过冲点。
       *    开头留 5% 蓄势（竿先绷紧），随后五次 smootherstep（两端 v=a=0）；
       *    控制点抬高，鱼先出水跃过地平线再扑向镜头。 */
      const u = t / CATCH_LAUNCH;
      const w = THREE.MathUtils.clamp((u - 0.05) / 0.95, 0, 1);
      const e = smoother5(w);
      const sx = this.catchFromLocal.x;
      const sy = this.catchFromLocal.y;
      const sz = this.catchFromLocal.z;
      const p0x = this.catchHero.x + A.x;
      const p0y = this.catchHero.y + A.y;
      const p0z = this.catchHero.z + A.z;
      this.catchControl.set(
        sx + (p0x - sx) * 0.46 - (narrow ? 0.04 : 0.18),
        sy + (p0y - sy) * 0.46 + (1.15 + Math.min(1.8, Math.abs(sz) * 0.13)) * (narrow ? 0.85 : 1),
        sz + (p0z - sz) * 0.46,
      );
      const a = (1 - e) * (1 - e);
      const b = 2 * (1 - e) * e;
      const c = e * e;
      this.catchLocal.set(
        sx * a + this.catchControl.x * b + p0x * c,
        sy * a + this.catchControl.y * b + p0y * c,
        sz * a + this.catchControl.z * b + p0z * c,
      );
      this.catchLocalQuat.slerpQuaternions(this.catchStartQuat, this.catchLaunchQuat, e);
      scale = THREE.MathUtils.lerp(this.catchFromScale, CATCH_SWING_SCALE, e);
    } else if (t < CATCH_STOP) {
      /* 2. 摆动：位移 = hero + A·s(t)，s 是 curve 里的两段五次 Hermite
       *    1（过冲）→ −r（对面极值）→ 0（回到眼前）。
       *    极值处速度 0、加速度 +ACC 自然回弹；两端 v=a=0，
       *    与抽飞终点（0,0）和摆回起点（0,0）精确对上。 */
      const s = catchSwingScalar(t);
      this.catchLocal.set(
        this.catchHero.x + A.x * s,
        this.catchHero.y + A.y * s,
        this.catchHero.z + A.z * s,
      );
      const u = THREE.MathUtils.clamp((t - CATCH_LAUNCH) / (CATCH_STOP - CATCH_LAUNCH), 0, 1);
      const es = smoother5(u);
      scale = THREE.MathUtils.lerp(CATCH_SWING_SCALE, CATCH_FACE_SCALE, es);

      /* 姿态：侧翻 → 亮相基础姿态，再叠一层摇晃。
       * 摇晃幅度用 bell5(u) 包络（端点三阶零点 → 值/一阶/二阶导都是 0），
       * 在段首段尾不会把角速度/角加速度带跳。 */
      this.catchBaseQuat.slerpQuaternions(this.catchLaunchQuat, this.catchHeroQuat, es);
      const wenv = bell5(u);
      const ph = u * Math.PI * 2;
      const bank = wenv * 0.36 * Math.cos(ph + 0.5);
      const wobYaw = wenv * 0.26 * Math.sin(ph);
      const wobPitch = wenv * 0.2 * Math.sin(ph + 1.0);
      const flop = wenv * 0.06 * Math.sin(ph * 5 + 0.6);
      this.catchOscQuat.setFromEuler(this.catchEuler.set(bank, wobYaw, wobPitch + flop, 'XYZ'));
      this.catchLocalQuat.copy(this.catchBaseQuat).multiply(this.catchOscQuat);
    } else if (t < CATCH_END) {
      /* 3. 摆回竿梢：从眼前 hero 荡回竿梢挂点。
       *    五次 smootherstep 插值位置/缩放/姿态（两端 v=a=0），
       *    升弧与拖尾都用 bell5(u) 包络：中段最沉、两端平滑归零。 */
      const u = THREE.MathUtils.clamp((t - CATCH_STOP) / CATCH_BACK, 0, 1);
      const e = smoother5(u);
      const env = bell5(u);
      this.catchLocal.lerpVectors(this.catchHero, this.catchHang, e);
      this.catchLocal.y -= env * (0.04 + this.catchLen * 0.1);
      scale = THREE.MathUtils.lerp(CATCH_FACE_SCALE, 1, e);
      this.catchBaseQuat.slerpQuaternions(this.catchHeroQuat, this.catchHangLocalQuat, e);
      // 摆回时鱼身拖在后面甩一下：中段最大、两头（含一二阶导）为 0
      const drag = env * 0.55;
      this.catchOscQuat.setFromEuler(
        this.catchEuler.set(drag * 0.25, -drag * 0.34, drag * 0.55, 'XYZ'),
      );
      this.catchLocalQuat.copy(this.catchBaseQuat).multiply(this.catchOscQuat);
    } else {
      /* 4. 挂稳：挂在竿梢下小幅挣扎（沿用挂鱼姿态）。 */
      this.catchLocal.copy(this.catchHang);
      scale = 1;
      this.catchLocalQuat.copy(this.catchHangLocalQuat);
    }

    f.position.copy(this.catchLocal).applyMatrix4(this.camera.matrixWorld);
    f.scale.setScalar(scale);
    f.quaternion.copy(this.catchCamQuat).multiply(this.catchLocalQuat);
    this.drops.visible=this.catchT>0.22 && this.catchT<1.06;
    if(this.drops.visible) {
      for(let i=0;i<12;i++) {
        const age=this.catchT-0.22-i*0.046;
        const r=age>0 && age<0.32 ? this.catchLen*0.009*(1-age/0.32) : 0;
        this.drip.position.set(((i*7)%12-6)*0.065,-0.1,0.02).multiplyScalar(this.catchLen*scale).applyQuaternion(f.quaternion).add(f.position);
        this.drip.position.y-=4.9*age*age;
        this.drip.scale.set(r,r*(1+age*7),r);
        this.drip.updateMatrix();
        this.drops.setMatrixAt(i,this.drip.matrix);
      }
      this.drops.instanceMatrix.needsUpdate=true;
    }

    if (this.catchLine) {
      // 线头咬在鱼嘴（模型头端 +x 略往里），随朝向和缩放走；
      // 之前按"鱼身竖直"直接加 y 偏移，甩到脸前时会指到腹底
      this.catchMouth
        .set(this.catchLen * 0.44 * f.scale.x, 0, 0)
        .applyQuaternion(f.quaternion)
        .add(f.position);
      this.idleA.set(tip.x, tip.y, tip.z);
      this.idleB.copy(this.catchMouth);
      this.catchLine.position.copy(this.idleA).add(this.idleB).multiplyScalar(0.5);
      this.catchLine.scale.set(1, this.idleA.distanceTo(this.idleB), 1);
      this.catchLine.quaternion.setFromUnitVectors(this.dropUpAxis, this.tmpDir.copy(this.idleB).sub(this.idleA).normalize());
    }
  }

  /** 调试：把上鱼甩鱼动画定在某个时刻（?catcht=0.4），null 恢复播放 */
  debugCatchAt(t: number | null) {
    if (t === null) {
      this.catchFrozen = false;
      return;
    }
    this.catchFrozen = true;
    this.catchT = t;
  }

  /** 调试：上鱼动画进度与鱼在屏幕上的占比（?dbg=catch 用） */
  catchDebug(): string {
    const f = this.catchFish;
    if (!f) return JSON.stringify({ t: -1 });
    const half = this.catchLen * 0.5 * f.scale.x;
    const a = new THREE.Vector3(half, 0, 0).applyQuaternion(f.quaternion).add(f.position).project(this.camera);
    const b = new THREE.Vector3(-half, 0, 0).applyQuaternion(f.quaternion).add(f.position).project(this.camera);
    const c = f.position.clone().project(this.camera);
    const loc = f.position.clone();
    this.camera.worldToLocal(loc);
    return JSON.stringify({
      t: +this.catchT.toFixed(2),
      screen: [+(c.x * 0.5 + 0.5).toFixed(3), +(-c.y * 0.5 + 0.5).toFixed(3)],
      width: +(Math.abs(a.x - b.x) * 0.5).toFixed(3),
      height: +(Math.abs(a.y - b.y) * 0.5).toFixed(3),
      dist: +f.position.distanceTo(this.camera.position).toFixed(2),
      local: [+loc.x.toFixed(2), +loc.y.toFixed(2), +loc.z.toFixed(2)],
      len: +this.catchLen.toFixed(2),
      scale: +f.scale.x.toFixed(2),
      bend: +this.bend.toFixed(2),
    });
  }

  setFloatVisible(v: boolean) {
    this.float.visible = v;
    this.ripple.visible = v;
  }

  /**
   * 待机线组（竿梢垂下的那截线 + 小饵）的开关。
   *
   * 不能只按"浮标可不可见"判断：抛竿起飞时浮标已经在飞，但竿梢还在挥，
   * 这时候挂着一只小饵就是两只饵。所以由状态机直接告诉它"现在是待机"。
   */
  setIdleTackle(v: boolean) {
    this.idleWire.visible = v;
    this.idleLure.visible = v;
  }

  /** 咬钩：浮标整支沉下去再弹回 */
  dipFloat(amount: number) {
    this.float.position.y -= amount;
  }

  /** 线松紧：待机时下垂，中鱼时绷直 */
  setLineSag(v: number) {
    this.lineSag = v;
  }

  update(dt: number) {
    this.updateCatch(dt);
    // 鱼没了（等口/咬钩/上鱼/跑鱼）就收起搏斗水花
    if (!this.fightFish) this.fightFoam.visible = false;
    // 浮标没下水时不画线也不画涟漪，否则竿尖下面会挂一截没有尽头的短线
    if (!this.float.visible) {
      this.line.visible = false;
      this.ripple.visible = false;
      this.updateIdleTackle(dt);
      return;
    }
    this.line.visible = true;
    this.ripple.visible = true;

    const tip = this.getTipWorld();
    const end = this.float.position;

    // 线用抛物线近似下垂：连续几张网里最短的一条线，成本可以忽略
    for (let i = 0; i < this.points.length; i++) {
      const k = i / (this.points.length - 1);
      const p = this.points[i];
      p.lerpVectors(tip, end, k);
      p.y -= Math.sin(k * Math.PI) * this.lineSag;
    }
    const attr = this.lineGeo.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < this.points.length; i++) {
      const p = this.points[i];
      attr.setXYZ(i, p.x, p.y, p.z);
    }
    attr.needsUpdate = true;
    this.lineGeo.computeBoundingSphere();

    // 涟漪
    if (this.float.visible) {
      this.ripple.position.set(this.float.position.x, this.float.position.y + 0.004, this.float.position.z);
      this.rippleT = (this.rippleT + dt * 0.55) % 1;
      const s = 1 + this.rippleT * 2.4;
      this.ripple.scale.set(s, s, s);
      (this.ripple.material as THREE.MeshBasicMaterial).opacity = (1 - this.rippleT) * 0.34;
    }
  }

  /**
   * 待机线组：从竿梢垂下的 35cm 线与饵。
   *
   * 只做"垂 + 轻微摆"：这是**挂着的重量**，不是抛投。
   * 每帧按竿梢世界坐标重画，所以竿在呼吸、在摇的时候，饵跟着轻轻荡。
   */
  private updateIdleTackle(dt: number) {
    if (!this.idleWire.visible) return;
    this.timeIdle += dt;
    const tip = this.getTipWorld(this.tipWorld);
    const sway = Math.sin(this.timeIdle * 2.1) * 0.030;
    const sway2 = Math.sin(this.timeIdle * 1.3 + 0.8) * 0.020;
    const len = 0.34;
    const a = this.idleA.copy(tip);
    const b = this.idleB.set(tip.x + sway, tip.y - len, tip.z + sway2);

    // 圆柱默认沿 +y、中心在原点：摆到 a→b 的中点，长度缩放到两点的距离
    this.idleWire.position.copy(a).add(b).multiplyScalar(0.5);
    this.idleWire.scale.set(1, a.distanceTo(b), 1);
    this.idleWire.quaternion.setFromUnitVectors(
      this.dropUpAxis,
      this.tmpDir.copy(b).sub(a).normalize(),
    );

    this.idleLure.position.copy(b);
    this.idleLure.rotation.z = sway * 1.5;
    this.idleLure.rotation.x = sway2 * 1.5;
  }

}
