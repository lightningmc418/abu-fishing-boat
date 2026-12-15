import * as THREE from 'three';
import { rodTexture, foamGrainTexture } from '../art/textures';
import { createFish } from '../fish/fish';
import type { Species } from './species';
import { surfaceHeightAt, waveHeightAt, FLOAT_DRAFT } from './wave';

/**
 * 第一人称钓组：鱼竿挂在相机下（所以永远在画面右下），
 * 鱼线、浮标、涟漪在世界空间（所以不会被视角带着走）。
 *
 * 竿身用 9 段圆柱串成链，每段按 bend 累加一点旋转——这就是"竿子会弯"的实现。
 * 换成重建整条曲线的话每帧都要重算几何体，而链式变换只要改 9 个 rotation。
 */
/** 线杯在轮子局部坐标里的高度，`setReel` 的排线往复绕它叠加 */
const SPOOL_Y = -0.045;

export class RodRig {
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
  private catchLen = 0.4;
  private catchLine: THREE.Mesh | null = null;
  /* 上鱼交接：从"搏斗时贴在水面的那条"无缝过渡到"挂在竿梢的这条"。
   * 之前 land() 永远新建一条鱼，搏斗全程画面里只有浮标——鱼直到
   * 拉完杆才凭空出现。现在搏斗一开始就有鱼，land 只是把同一条鱼接过去。 */
  private catchBlend = 1;
  private readonly catchFromPos = new THREE.Vector3();
  private readonly catchFromQuat = new THREE.Quaternion();
  private readonly catchTargetPos = new THREE.Vector3();
  private readonly catchTargetQuat = new THREE.Quaternion();
  private readonly catchEuler = new THREE.Euler();

  /** 搏斗阶段：浮标旁贴水面挣扎的鱼（被 land 接管后置空） */
  private fightFish: THREE.Group | null = null;
  private fightT = 0;
  private fightLen = 0.4;
  /** 搏斗里的鱼放大 1.45 倍：8.8m 外的真尺寸只有二十来像素，
   *  玩家根本看不出"鱼还在钩上"。上鱼时再平滑缩回正常大小 */
  private static readonly FIGHT_SCALE = 1.45;
  private catchFromScale = 1;

  constructor(private readonly scene: THREE.Scene, camera: THREE.Camera) {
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
      seg.add(mesh);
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
   * 搏斗每帧：鱼贴着浮标在浪面上挣扎；收线越紧、张力越大，摆得越凶。
   * 最后 14% 收线（progress > .86）浮标被提向竿尖，鱼也跟着离水，
   * 姿态从"横着游"渐变到"竖着挂"——land() 接管时就不会跳一下。
   */
  updateFightFish(dt: number, progress: number, reeling: boolean, tension: number) {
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

    // 浮标是 surface - FLOAT_DRAFT，反过来求水面高度。
    // 鱼身要"跃出水面"：贴着水面只露一条背脊，从俯视机位看是根细线。
    // 抬到水面上方一点，再叠一段 0~0.55 倍体长的抛物线跃起——
    // 钩上的鱼甩头、翻腹、跃出水花，才是玩家在拉杆时看得见的东西
    const surfaceY = fp.y + FLOAT_DRAFT;
    const leap = Math.pow(Math.max(0, Math.sin(t * 3.3 + 0.5)), 1.6) * L * 0.55;
    const mouthX = fp.x + Math.sin(t * 5.3) * L * 0.05;
    const mouthZ = fp.z + Math.cos(t * 4.7) * L * 0.05;
    // 嘴在浮标下方，鱼身沿 -头方向伸展，嘴不离钩
    const cx = mouthX - Math.cos(yaw) * L * 0.42;
    const cz = mouthZ + Math.sin(yaw) * L * 0.42;
    const cy = surfaceY + L * 0.12 + leap + Math.sin(t * 8.4) * L * 0.05 * thrash;

    const roll = Math.sin(t * 11.3) * 0.5 * thrash;
    const pitch = Math.sin(t * 6.1 + 0.4) * 0.18 * thrash;

    const lift = progress > 0.86 ? Math.min(1, (progress - 0.86) / 0.14) : 0;
    const e = lift * lift * (3 - 2 * lift);

    if (e > 0) {
      // 离水后靠近"挂在竿梢"的姿态
      const hx = fp.x + Math.sin(t * 6.2) * 0.03;
      const hy = fp.y - L * 0.46 + Math.sin(t * 8.4) * L * 0.03;
      const hz = fp.z + Math.cos(t * 5.1) * 0.025;
      f.position.set(
        THREE.MathUtils.lerp(cx, hx, e),
        THREE.MathUtils.lerp(cy, hy, e),
        THREE.MathUtils.lerp(cz, hz, e),
      );
      f.rotation.set(
        THREE.MathUtils.lerp(roll, Math.sin(t * 7.6) * 0.26, e),
        THREE.MathUtils.lerp(yaw, -0.9 + Math.sin(t * 3.1) * 0.22, e),
        THREE.MathUtils.lerp(pitch, Math.PI / 2 + Math.sin(t * 10.5) * 0.34 + Math.sin(t * 3.7) * 0.1, e),
      );
    } else {
      f.position.set(cx, cy, cz);
      f.rotation.set(roll, yaw, pitch);
    }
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
      this.catchBlend = 0;
    } else {
      len = RodRig.fishLen(mass);
      fish = this.makeCatchFish(sp, mass, len);
      this.catchBlend = 1;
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
    this.catchBlend = 1;
  }

  /** 挂在钩上的鱼：整体摆动 + 尾巴方向翻转，读起来是"活蹦乱跳" */
  private updateCatch(dt: number) {
    const f = this.catchFish;
    if (!f) return;
    this.catchT += dt;
    const t = this.catchT;
    const tip = this.getTipWorld(this.tipWorld);
    const mouthY = tip.y - 0.12;
    this.catchTargetPos.set(
      tip.x + Math.sin(t * 6.2) * 0.03,
      mouthY - this.catchLen * 0.5 + Math.sin(t * 8.4) * 0.02,
      tip.z + Math.cos(t * 5.1) * 0.025,
    );
    // 头朝上（模型头在 +x，绕 z 转 90°），再叠两种频率的挣扎。
    // yaw 收在 -0.9：侧腹对着镜头，才看得见是哪种鱼（正面看是一条暗片）
    const rx = Math.sin(t * 7.6) * 0.26;
    const ry = -0.9 + Math.sin(t * 3.1) * 0.22;
    const rz = Math.PI / 2 + Math.sin(t * 10.5) * 0.34 + Math.sin(t * 3.7) * 0.1;

    if (this.catchBlend < 1) {
      // 刚从搏斗里的鱼接手：从它当时的位置/朝向平滑收到竿梢下
      this.catchBlend = Math.min(1, this.catchBlend + dt / 0.28);
      const k = this.catchBlend;
      const e = k * k * (3 - 2 * k);
      f.position.lerpVectors(this.catchFromPos, this.catchTargetPos, e);
      this.catchTargetQuat.setFromEuler(this.catchEuler.set(rx, ry, rz));
      f.quaternion.slerpQuaternions(this.catchFromQuat, this.catchTargetQuat, e);
      f.scale.setScalar(THREE.MathUtils.lerp(this.catchFromScale, 1, e));
    } else {
      f.position.copy(this.catchTargetPos);
      f.rotation.set(rx, ry, rz);
      if (f.scale.x !== 1) f.scale.setScalar(1);
    }

    if (this.catchLine) {
      this.idleA.set(tip.x, tip.y, tip.z);
      this.idleB.set(f.position.x, f.position.y + this.catchLen * 0.42, f.position.z);
      this.catchLine.position.copy(this.idleA).add(this.idleB).multiplyScalar(0.5);
      this.catchLine.scale.set(1, this.idleA.distanceTo(this.idleB), 1);
      this.catchLine.quaternion.setFromUnitVectors(this.dropUpAxis, this.tmpDir.copy(this.idleB).sub(this.idleA).normalize());
    }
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
