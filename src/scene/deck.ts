import * as THREE from 'three';

import type { DeckItem } from './boat';
import type { BoatPose, BoatMotion } from './motion';
import { LAYOUT } from '../palette';
import { falloffDisc } from './shadow';
import { splashTexture } from '../art/textures';
import { LURES } from '../fishing/lures';
import type { Sfx } from '../audio/sfx';
import type { Hud } from '../ui/hud';
import type { FishingGame } from '../fishing/game';
import type { Economy } from '../game/economy';

/**
 * 甲板上的活物逻辑。
 *
 * 三件事，缺一件都不像"船"：
 *   1. **跟着摇**：器物是 boat 的子节点，船的横摇会自动带上它们。
 *      但只做这一层是"焊死在地板上"——真实甲板上的桶会往低舷滑一点、
 *      被摩擦拉住、船回正时再慢慢滑回来。所以这里给每件器物叠一层
 *      与横摇角/角速度相关的位移与反相倾斜。
 *   2. **能指认**：鼠标扫过去要知道"这是什么"。命中盒是独立的一层
 *      （layer 1，相机不渲），比直接对复杂几何求交稳得多。
 *   3. **点了有反应**：开盖、换饵、抛锚、打水。反应要落在器物自己身上
 *      （盖子转、桶歪、链子响），不能只弹一行字。
 */

const HIT_LAYER = 1;

interface ItemState {
  ox: number;
  oz: number;
  hover: number;
}

interface DeckHooks {
  hud: Hud;
  sfx: Sfx;
  game: FishingGame;
  economy: Economy;
  motion: BoatMotion;
  /** 拨竿梢：主循环里叠加一段衰减的竿身弯度 */
  twang: (v: number) => void;
  /** 冷藏箱特写：主循环接管镜头 */
  inspectCooler: () => void;
}


export class DeckLife {
  private readonly raycaster = new THREE.Raycaster();
  private readonly ndc = new THREE.Vector2(2, 2);
  private readonly proxies = new Map<string, THREE.Mesh>();
  private readonly state = new Map<string, ItemState>();
  private readonly extra = new Map<string, { rx: number; rz: number; y: number }>();
  private readonly lureBase = new Map<THREE.Object3D, { y: number; s: number }>();
  private readonly lidBase = new Map<THREE.Object3D, { y: number; rx: number }>();

  private hovered: DeckItem | null = null;
  private pointerActive = false;
  private clientX = 0;
  private clientY = 0;
  /** 无头截图用：强制悬停/强制触发，不依赖真实指针 */
  private forced: string | null = null;

  private readonly ring: THREE.Mesh;
  private readonly puddle: THREE.Mesh;
  private readonly splash: THREE.Mesh;
  /** 倒出的水：一串水滴，不是一根水柱。见 `animateWater` */
  private readonly spray: THREE.InstancedMesh;
  private readonly drops: { p: THREE.Vector3; v: THREE.Vector3; life: number; size: number }[] = [];
  private readonly dropMat: THREE.MeshStandardMaterial;
  private readonly dropDummy = new THREE.Object3D();
  private readonly dropUp = new THREE.Vector3(0, 1, 0);
  private readonly dropDir = new THREE.Vector3();
  private spawnAcc = 0;

  private t = 0;
  /** 调试：把倒水动作定在中段，方便无头截图检查水流 */
  holdPour = false;
  /** 当前挂的饵 id（不是格号：饵有 288 种，格号只有 4 个） */
  private lureId = 'lspoon-0';
  private lidOpen = 0;
  private lidTarget = 0;
  private pourT = 0;
  private crateT = 0;
  private crateOpen = false;
  private loose = false;
  private netT = 0;
  private ropeT = 0;
  private puddleT = 0;
  private readonly sheet = new THREE.Mesh(new THREE.PlaneGeometry(1,1,1,10),
    new THREE.MeshBasicMaterial({color:0x9be9ff,transparent:true,opacity:0.56,side:THREE.DoubleSide,depthWrite:false}));
  /** 换饵的弹跳量：1 之后按指数回落，只用来做"盒子被翻了一下" */
  private swapT = 0;

  constructor(
    private readonly boat: THREE.Group,
    private readonly items: DeckItem[],
    private readonly camera: THREE.Camera,
    private readonly canvas: HTMLCanvasElement,
    private readonly hooks: DeckHooks,
  ) {
    this.raycaster.layers.set(HIT_LAYER);

    for (const it of items) {
      this.state.set(it.id, { ox: 0, oz: 0, hover: 0 });
      this.extra.set(it.id, { rx: 0, rz: 0, y: 0 });
      this.addProxy(it);

      const lures = it.parts.lures as THREE.Object3D[] | undefined;
      if (lures) {
        for (const l of lures) this.lureBase.set(l, { y: l.position.y, s: l.scale.x });
      }
      const lid = it.parts.lid;
      if (lid && !Array.isArray(lid)) this.lidBase.set(lid, { y: lid.position.y, rx: lid.rotation.x });
    }

    // 上次选的饵要记住：换饵是玩家的决定，不该每次刷新都退回亮片
    try {
      const saved = localStorage.getItem('abu-boat-lure-v1');
      const eq = hooks.economy.equippedLures();
      const lure = eq.find((l) => l.id === saved) ?? eq[0];
      if (lure) {
        this.lureId = lure.id;
        hooks.game.setLure(lure);
        hooks.hud.setLure(lure.name);
      }
    } catch {
      /* 隐私模式下读不到存档，用默认饵 */
    }
    this.syncTackle();

    /* 悬停环：贴甲板的一圈青光。比"整件发光"稳——
       发光要克隆材质，而这里的材质是跨器物共享的。
       用正常混合而不是叠加：甲板本身接近削顶的白，
       叠加只会把青色烧成白，读不出"被选中" */
    this.ring = new THREE.Mesh(
      new THREE.RingGeometry(0.44, 0.468, 36),
      new THREE.MeshBasicMaterial({
        color: 0x0d6f9c,
        transparent: true,
        opacity: 0.0,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    );
    this.ring.rotation.x = -Math.PI / 2;
    this.ring.renderOrder = 3;
    this.boat.add(this.ring);

    /* 打水后的湿痕：径向衰减圆盘，边缘自己就散了，不需要贴图。
       用深一点的青灰而不是亮白——白甲板上的湿痕是**微微压暗 + 偏青**，
       画成高光会变成一圈发光的地灯 */
    this.puddle = new THREE.Mesh(
      falloffDisc(24),
      new THREE.MeshBasicMaterial({
        color: 0x7fb0c4,
        vertexColors: true,
        transparent: true,
        opacity: 0,
        depthWrite: false,
      }),
    );
    this.puddle.rotation.x = -Math.PI / 2;
    this.puddle.renderOrder = 2;
    this.boat.add(this.puddle);

    // 溅开的水：**一张软边贴图**，不是一个几何圆环。
    // RingGeometry 有两条硬边，在近处的白甲板上就是一个塑料圈。
    this.splash = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 1),
      new THREE.MeshBasicMaterial({
        color: 0xe4f7ff,
        map: splashTexture(),
        transparent: true,
        opacity: 0,
        depthWrite: false,
      }),
    );
    this.splash.rotation.x = -Math.PI / 2;
    this.splash.renderOrder = 3;
    this.boat.add(this.splash);
    this.sheet.frustumCulled=false;
    this.sheet.visible=false;
    this.boat.add(this.sheet);

    // 倒水：一把水滴，不是一个水柱。
    //
    // 原来这里是一根细锥柱（"水流"），从桶沿斜插到甲板。它在亮甲板上
    // 读起来就是一条白线——真实倒水在 30° 倾角下本来就**散开**：
    // 桶沿先出一层薄水，然后被重力撕成一颗颗，落点比桶口宽两倍。
    // 所以这里换成 InstancedMesh 的液滴群：每颗有初速、受重力、落地消失，
    // 近处的连成一小片、远处的散成点，边缘还是毛的。
    this.dropMat = new THREE.MeshStandardMaterial({
      // 水珠本身几乎无色：偏蓝的珠子在亮甲板上读成"塑料粒"。
      // 亮度交给环境光和太阳高光，颜色只留一点冷
      color: 0xf4fdff,
      roughness: 0.05,
      metalness: 0.18,
      transparent: true,
      opacity: 0.82,
      depthWrite: false,
      emissive: new THREE.Color(0xbfe6f2),
      emissiveIntensity: 0.10,
    });
    const DROPS = 128;
    this.spray = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 1), this.dropMat, DROPS);
    this.spray.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.spray.frustumCulled = false;
    this.spray.renderOrder = 2;
    this.spray.visible = false;
    for (let i = 0; i < DROPS; i++) {
      this.drops.push({ p: new THREE.Vector3(), v: new THREE.Vector3(), life: 0, size: 0.006 });
      this.dropDummy.scale.setScalar(0);
      this.dropDummy.updateMatrix();
      this.spray.setMatrixAt(i, this.dropDummy.matrix);
    }
    this.spray.instanceMatrix.needsUpdate = true;
    this.boat.add(this.spray);
  }

  /* ---------------- 命中盒 ---------------- */

  private addProxy(it: DeckItem) {
    // 小物件的手点目标要放大一点，否则在 1080p 上只有几个像素
    const pad = 0.03 + Math.max(0, 0.13 - Math.max(it.hw, it.hd)) * 0.6;
    const mesh = new THREE.Mesh(
      new THREE.BoxGeometry(it.hw * 2 + pad, Math.max(0.14, it.height), it.hd * 2 + pad),
      new THREE.MeshBasicMaterial(),
    );
    mesh.position.y = Math.max(0.14, it.height) / 2;
    mesh.layers.set(HIT_LAYER);
    mesh.visible = true;
    it.root.add(mesh);
    this.proxies.set(it.id, mesh);
  }

  private pickAt(cx: number, cy: number): DeckItem | null {
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width < 4 || rect.height < 4) return null;
    this.ndc.set(((cx - rect.left) / rect.width) * 2 - 1, -((cy - rect.top) / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(this.ndc, this.camera);
    const hits = this.raycaster.intersectObjects([...this.proxies.values()], false);
    if (!hits.length) return null;
    const id = [...this.proxies.entries()].find(([, m]) => m === hits[0].object)?.[0];
    return this.items.find((i) => i.id === id) ?? null;
  }

  /** 主循环每帧告知指针位置；active=false 表示正在右键环视或指针不在画布上 */
  setPointer(x: number, y: number, active: boolean) {
    this.clientX = x;
    this.clientY = y;
    this.pointerActive = active;
    if (active) this.forced = null;
  }

  /* ---------------- 无头验证入口 ---------------- */

  debugHover(id: string | null, x = 0, y = 0) {
    this.forced = id;
    this.clientX = x;
    this.clientY = y;
  }

  /** 无头验证：按屏幕坐标做一次命中判定，返回命中的器物 id（没中返回空串） */
  debugPick(x: number, y: number): string {
    this.clientX = x;
    this.clientY = y;
    return this.pickAt(x, y)?.id ?? '';
  }

  debugActivate(id: string) {
    const it = this.items.find((i) => i.id === id);
    if (it) this.activate(it);
  }

  /** 甲板/面板挑饵：写进状态机、HUD、存档 */
  selectLure(id: string): boolean {
    const lure = LURES.find((l) => l.id === id);
    if (!lure || lure.id === this.lureId) return false;
    this.lureId = lure.id;
    // 换饵要"蹦一下"：只把名字写进状态栏的话，盒子本身看不出被动过
    this.swapT = 1;
    this.hooks.game.setLure(lure);
    this.hooks.hud.setLure(lure.name);
    try {
      localStorage.setItem('abu-boat-lure-v1', lure.id);
    } catch {
      /* 存不了就算了，不影响这一次 */
    }
    this.hooks.sfx.click();
    this.syncTackle();
    return true;
  }

  /** 当前饵 id */
  get lureNow(): string {
    return this.lureId;
  }

  /**
   * 把饵盒里 4 个格子刷成"当前装备的 4 只饵"的颜色，空格留灰。
   * 盒子是甲板上唯一能看见"我今天带了什么"的地方，颜色必须跟装备位一致。
   */
  syncTackle() {
    const it = this.items.find((i) => i.id === 'tackle');
    const lures = it?.parts.lures as THREE.Object3D[] | undefined;
    if (!lures) return;
    const eq = this.hooks.economy.equippedLures();
    for (let i = 0; i < lures.length; i++) {
      const body = lures[i].children[0] as THREE.Mesh | undefined;
      const mat = body?.material as THREE.MeshStandardMaterial | undefined;
      const l = eq[i];
      if (mat) mat.color.set(l ? l.color : 0xdfeaf0);
      lures[i].visible = !!l;
    }
  }

  /** 特写退出时把盖子放下来 */
  setLidOpen(v: boolean) {
    this.lidTarget = v ? 1 : 0;
  }

  /** 无头截图用：盖子直接开到位 */
  debugSnapLid() {
    this.lidTarget = 1;
    this.lidOpen = 1;
  }

  /** 无头验证：把船姿态与每件器物的滑动量写成一行 */
  debugState(): string {
    const p = this.hooks.motion.pose;
    const parts = this.items.map((it) => {
      const st = this.state.get(it.id)!;
      return `${it.id}:${(st.ox * 1000).toFixed(1)}/${(st.oz * 1000).toFixed(1)}`;
    });
    return `roll=${p.roll.toFixed(4)} pitch=${p.pitch.toFixed(4)} heave=${p.heave.toFixed(4)} anch=${p.anchored.toFixed(2)} lid=${this.lidOpen.toFixed(2)} | ${parts.join(' ')}`;
  }

  private canInteract(): boolean {
    const p = this.hooks.game.getPhase();
    return p === 'idle' || p === 'waiting' || p === 'casting';
  }

  /**
   * 点击入口：命中物件就执行并返回 true，让主循环知道"这次点击不是在抛竿"。
   * 顺序很重要——玩家点的是桶，不能同时触发一次抛竿。
   */
  tryActivate(): boolean {
    if (!this.canInteract()) return false;
    const it = this.pickAt(this.clientX, this.clientY);
    if (!it) return false;
    this.activate(it);
    return true;
  }

  /* ---------------- 动作 ---------------- */

  private activate(it: DeckItem) {
    const { hud, sfx, game } = this.hooks;

    if (it.id === 'radio') {
      const n = sfx.radio();
      it.root.userData.on = n > 0;
      hud.toast(['收音机已关闭','FM 86.2 · 岛屿慢调','FM 99.5 · 夏日航线'][n]);
      return;
    }
    if (it.id === 'lamp') {
      const mode = ((it.root.userData.mode ?? 0)+1)%3;
      it.root.userData.mode = mode;
      sfx.latch();
      hud.toast(['船灯 · 自动','船灯 · 常亮','船灯 · 关闭'][mode]);
      return;
    }
    if (it.id === 'soda') {
      const juice=it.root.getObjectByName('juice')!;
      const refill=juice.scale.y<0.25;
      juice.scale.y=refill ? 1 : juice.scale.y-0.28;
      juice.position.y=0.009+0.07*juice.scale.y;
      it.root.userData.sip=1;
      sfx.pour();
      hud.toast(refill ? '换了一瓶冰汽水' : '喝了一口冰汽水');
      return;
    }
    if (it.id === 'rope') {
      this.ropeT = 1;
      sfx.rope();
      this.loose = !this.loose;
      const end = it.parts.end as THREE.Object3D;
      end.visible = this.loose;
      hud.toast(this.loose ? '绳头已放出 · 再点收回' : '缆绳已盘好');
      return;
    }

    if (it.id === 'tackle') {
      /* 海上点饵盒 = 在**已装备的 4 只**之间轮换，不打开管理面板。
       *
       * 换饵本身要留（钓不上来就该换一只），但"带哪 4 只"必须是
       * 回港时才做的决定：如果海上也能翻 288 种货架，
       * 这个决定就不存在了，饵盒也就退化成第二个商店。
       * 所以这里只做一件事：循环切换，并说清换成了什么。 */
      if (this.hooks.game.getPhase() !== 'idle') {
        hud.toast('先把线收回来，再换饵');
        return;
      }
      const eq = this.hooks.economy.equippedLures();
      if (eq.length <= 1) {
        hud.toast('饵盒里只有一只饵 · 回港再配饵');
        return;
      }
      const i = eq.findIndex((l) => l.id === this.lureId);
      const next = eq[(i + 1) % eq.length];
      this.selectLure(next.id);
      sfx.latch();
      hud.toast(`换上 ${next.name} · ${next.note}`);
      return;
    }

    if (it.id === 'crate') {
      this.crateOpen = !this.crateOpen;
      sfx.knock();
      hud.toast(this.crateOpen ? '备用浮子 · 再点合盖' : '浮子筐已合上');
      return;
    }

    if (it.id === 'bucket') {
      this.pourT = 1;
      this.puddleT = 0;
      sfx.pour();
      hud.toast('打了一桶海水，冲掉甲板上的鱼腥');
      return;
    }

    if (it.id === 'cooler') {
      // 特写要接管镜头：线在水里的时候不让进，否则咬钩窗口会在"看箱子"时溜走
      if (this.hooks.game.getPhase() !== 'idle') {
        hud.toast('先把线收回来，再看冰舱');
        return;
      }
      this.lidTarget = 1;
      sfx.latch();
      this.hooks.inspectCooler();
      return;
    }

    if (it.id === 'net') {
      this.netT = 1;
      sfx.cloth();
      hud.toast('抄网里的水抖干了');
      return;
    }

    if (it.id.startsWith('cleat')) {
      sfx.rope();
      hud.toast('缆绳在桩上绕了两圈，收紧');
      return;
    }

    if (it.id === 'rodholder') {
      this.hooks.twang(1);
      sfx.cast();
      hud.toast('拨了一下竿梢，弹性还在');
    }
  }

  /* ---------------- 每帧 ---------------- */

  update(dt: number, pose: BoatPose) {
    this.t += dt;
    const t = this.t;

    // 悬停：只在指针真的在画布上、且不在搏斗/咬钩时判定
    const forcedItem = this.forced ? this.items.find((i) => i.id === this.forced) ?? null : null;
    const hover = forcedItem ?? (this.pointerActive && this.canInteract() ? this.pickAt(this.clientX, this.clientY) : null);
    if (hover !== this.hovered) {
      this.hovered = hover;
      this.canvas.style.cursor = hover ? 'pointer' : '';
    }
    if (hover) this.hooks.hud.deckTip(hover.name, hover.hint, this.clientX, this.clientY);
    else this.hooks.hud.deckTip(null);

    // 计时器
    if (this.holdPour) this.pourT = 0.5;
    else this.pourT = Math.max(0, this.pourT - dt / 1.25);
    this.crateT = THREE.MathUtils.damp(this.crateT, Number(this.crateOpen), 7, dt);
    this.netT = Math.max(0, this.netT - dt / 1.35);
    this.ropeT = Math.max(0, this.ropeT - dt / 1.0);
    this.puddleT = this.puddleT > 0 ? Math.min(6, this.puddleT + dt) : 0;
    this.swapT = Math.max(0, this.swapT - dt * 2.6);

    this.lidOpen += (this.lidTarget - this.lidOpen) * Math.min(1, dt * 7);
    this.animateParts(t, dt);
    this.sway(dt, pose, t);
    this.animateHover(dt, t);
    this.animateWater(dt);
  }

  /** 器物自身动作：盖子、饵、网、绳 */
  private animateParts(t: number, dt: number) {
    const pourK = Math.sin(Math.PI * (1 - this.pourT)) * (this.pourT > 0 ? 1 : 0);
    const crateK = this.crateT;
    const netK = Math.sin(Math.PI * (1 - this.netT)) * (this.netT > 0 ? 1 : 0);
    const ropeK = Math.sin(Math.PI * (1 - this.ropeT)) * (this.ropeT > 0 ? 1 : 0);

    for (const it of this.items) {
      const e = this.extra.get(it.id)!;
      e.rx = 0;
      e.rz = 0;
      e.y = 0;

      if (it.id === 'soda' && it.root.userData.sip > 0) {
        it.root.userData.sip=Math.max(0,it.root.userData.sip-dt);
        e.y=0.19*Math.sin(Math.PI*it.root.userData.sip);
        e.rz=-e.y*5;
      }
      if (it.id === 'bucket' && pourK > 0) {
        // 提起来、向外歪，倒完自己回正
        e.rz = -0.52 * pourK;
        e.y = 0.05 * pourK;
      }

      if (it.id === 'cooler') {
        const lid = it.parts.lid as THREE.Object3D | undefined;
        if (lid) {
          const base = this.lidBase.get(lid);
          // 掀 83°，不是 98°：过了 90° 盖子会**平躺**在箱后方，
          // 从船上俯视看就是一块悬空的板。83° 是"立着、略后仰"
          lid.rotation.x = (base?.rx ?? 0) - 1.45 * this.lidOpen;
        }
      }

      if (it.id === 'crate') {
        const lid = it.parts.lid as THREE.Object3D | undefined;
        if (lid && !Array.isArray(lid) && crateK > 0) {
          const base = this.lidBase.get(lid);
          lid.position.y = (base?.y ?? lid.position.y);
          lid.rotation.x = (base?.rx ?? 0) - 1.48 * crateK;
        } else if (lid && !Array.isArray(lid)) {
          const base = this.lidBase.get(lid);
          lid.position.y = base?.y ?? lid.position.y;
          lid.rotation.x = base?.rx ?? 0;
        }
      }

      if (it.id === 'net' && netK > 0) {
        e.y = 0.23 * netK;
        e.rz = Math.sin(t * 26) * 0.09 * netK;
        e.rx = Math.sin(t * 19 + 1.0) * 0.05 * netK;
      }

      if (it.id === 'rope' && ropeK > 0) {
        e.rz = Math.sin(t * 21) * 0.07 * ropeK;
        e.y = 0.012 * ropeK;
      }

    }

    // 饵盒：当前饵放大并抬起一格，其它回到原位。
    // 这里必须按 **LURES 里的 slot** 对号，不能拿数组下标去比：
    // slot 是给盒子里 8 格用的格号（0/3/5），而 lures 只有三只。
    // 之前直接 `i === lureSlot`，于是只有 slot 0 能亮，另外两只永远是平的——
    // "饵盒里看不出换没换饵"有一半是这个。
    const tackle = this.items.find((i) => i.id === 'tackle');
    const lures = tackle?.parts.lures as THREE.Object3D[] | undefined;
    if (lures) {
      const pop = this.swapT;
      const eq = this.hooks.economy.equippedLures();
      const cur = eq.findIndex((x) => x.id === this.lureId);
      for (let i = 0; i < lures.length; i++) {
        const l = lures[i];
        const base = this.lureBase.get(l)!;
        const on = i === (cur < 0 ? 0 : cur);
        const target = on ? base.s * 1.4 : base.s;
        l.scale.setScalar(THREE.MathUtils.lerp(l.scale.x, target, Math.min(1, dt * 8)));
        // 换饵那一下整体弹一下：只改"选中哪只"的话，动作太轻
        const hop = on ? 0.012 + 0.05 * pop : 0;
        l.position.y = THREE.MathUtils.lerp(l.position.y, base.y + hop, Math.min(1, dt * 12));
      }
    }
  }

  /** 随船摇晃 + 滑动 + 反相倾斜 */
  private sway(dt: number, pose: BoatPose, t: number) {
    for (const it of this.items) {
      const st = this.state.get(it.id)!;
      const e = this.extra.get(it.id)!;
      const l = it.lightness;

      // 滑动目标：横摇越大越往低舷滑；摩擦决定"轻的滑得多"
      const slideX = THREE.MathUtils.clamp(-pose.roll * (0.26 + l * 0.95), -0.024, 0.024);
      const slideZ = THREE.MathUtils.clamp(pose.pitch * (0.10 + l * 0.44), -0.016, 0.016);
      // 角速度造成一点"追不上"的惯性，回正时才不会像磁铁吸回去
      const kickX = THREE.MathUtils.clamp(-pose.rollVel * 0.0011 * (0.3 + l), -0.008, 0.008);

      const k = Math.min(1, dt * 7);
      st.ox += (slideX + kickX - st.ox) * k;
      st.oz += (slideZ - st.oz) * k;

      // 反相倾斜：重心高的轻物件更"站稳"，不跟着甲板倒
      const leanZ = -pose.roll * (0.18 + l * 0.55);
      const leanX = pose.pitch * (0.15 + l * 0.45);
      // 极轻的东西（网、水桶）再加一丝自转的浮动
      const idle = l > 0.7 ? Math.sin(t * 0.6 + it.basePos.z) * 0.006 * l : 0;

      it.root.position.set(
        it.basePos.x + st.ox,
        it.basePos.y + e.y + st.hover * 0.012,
        it.basePos.z + st.oz,
      );
      it.root.rotation.x = it.baseRot.x + leanX + e.rx;
      it.root.rotation.z = it.baseRot.z + leanZ + e.rz + idle;
      // rotation.y 归位（某些动作不改 yaw，这里不做额外处理）
      it.root.rotation.y = it.baseRot.y + (it.id === 'rope' ? (this.loose ? 1 : -1)*0.8*Math.sin(Math.PI*this.ropeT) : 0);
      if (it.id === 'net') {
        const bag = it.parts.bag as THREE.Mesh;
        bag.scale.y = 1 + Math.sin(Math.PI*this.netT)*0.75;
      }
      // 悬停时整件微微放大 1.8%：比发光便宜，也比发光更像"被拿起来了"
      const hs = 1 + st.hover * 0.018;
      it.root.scale.set(it.baseScale.x * hs, it.baseScale.y * hs, it.baseScale.z * hs);
    }
  }

  private animateHover(dt: number, t: number) {
    const hov = this.hovered;
    for (const it of this.items) {
      const st = this.state.get(it.id)!;
      const target = hov && hov.id === it.id ? 1 : 0;
      st.hover += (target - st.hover) * Math.min(1, dt * 9);
    }

    const ring = this.ring.material as THREE.MeshBasicMaterial;
    if (hov) {
      const st = this.state.get(hov.id)!;
      this.ring.visible = true;
      this.ring.position.set(hov.basePos.x + st.ox, hov.basePos.y + 0.012, hov.basePos.z + st.oz);
      this.ring.scale.set(hov.hw * 2.28 + 0.08, hov.hd * 2.28 + 0.08, 1);
      ring.opacity = 0.88 + Math.sin(t * 4.2) * 0.08;
    } else {
      ring.opacity = Math.max(0, ring.opacity - dt * 2.2);
      if (ring.opacity <= 0.001) this.ring.visible = false;
    }
  }

  private animateWater(dt: number) {
    const bucket = this.items.find((i) => i.id === 'bucket');
    const st = bucket ? this.state.get(bucket.id)! : null;
    // 用水桶的**实时**位置（含摇晃滑动），否则船一摇水面和桶沿就错开
    const bx = (bucket?.basePos.x ?? -0.86) + (st?.ox ?? 0);
    const bz = (bucket?.basePos.z ?? -0.96) + (st?.oz ?? 0);
    const water = bucket?.parts.water as THREE.Mesh | undefined;

    const pourK = Math.sin(Math.PI * (1 - this.pourT)) * (this.pourT > 0 ? 1 : 0);

    /* 桶里的水：一个**水平**圆盘，跟着桶走但永远不跟着桶歪。
     * 倒水时水位下沉、半径收小（水在流走），倒完自动"打回来"。
     * 这一层是"水桶没有水"的直接修复：原来桶是个空筒，
     * 歪出去什么也没有，只剩下一条凭空出现的水流。
     */
    if (water) {
      water.visible = true;
      /* 水位随倾倒**快速退下去**。
       *
       * 水盘永远水平（这是对的，跟着桶歪就是果冻），但水平盘放在
       * 一个歪 30° 的桶里必须"看起来快倒空了"——不然盘面会从桶壁里
       * 探出来，读成桶里浮着一块蓝玻璃。所以倒水时水位下沉、半径收小、
       * 顺带淡出；倒完再"打回来"。
       */
      const level = 0.262 - 0.20 * pourK;
      water.position.set(bx + 0.02 * pourK, LAYOUT.deckY + level, bz);
      const s = 1 - 0.44 * pourK;
      water.scale.set(s, s, 1);
      const m = water.material as THREE.MeshStandardMaterial;
      m.opacity = 0.86 - 0.46 * pourK;
    }

    /* ---- 倒出去的水 ---- */
    const deckY = LAYOUT.deckY;
    // 桶歪出去的角度决定"水从哪儿出、往哪儿泼"。
    // 0.52 rad 是 animateParts 里的倾倒角，这里必须共用同一个数，
    // 否则水滴会从桶壁里冒出来
    const tilt = 0.52 * pourK;
    const rimR = 0.155 * 1.15;
    const rimH = 0.30 * 1.15;
    // 桶沿最低点（桶已经整体转过 tilt，再抬了 0.05）
    const lipX = bx + rimR * Math.cos(tilt) + rimH * Math.sin(tilt);
    const lipY = deckY + 0.05 * pourK + rimH * Math.cos(tilt) - rimR * Math.sin(tilt);
    const lipZ = bz;

    this.sheet.visible = pourK>0.42;
    if (this.sheet.visible) {
      const positions=this.sheet.geometry.attributes.position;
      const duration=Math.sqrt(Math.max(0,2*(lipY-deckY)/9.8));
      for(let i=0;i<positions.count;i++){
        const u=Math.floor(i/2)/10;
        const width=(0.028+u*0.056)*(pourK-0.42)*1.7;
        positions.setXYZ(i,lipX+0.76*u*duration,lipY-4.9*u*u*duration*duration+0.004,lipZ+(i%2?1:-1)*width);
      }
      positions.needsUpdate=true;
    }
    if (pourK > 0.32) {
      this.spray.visible = true;
      // 出流速率：稀疏时读成"滴"，一桶水是**一片**
      this.spawnAcc += dt * 270 * pourK;
      const spawn = Math.min(14, Math.floor(this.spawnAcc));
      this.spawnAcc -= spawn;
      for (let s = 0; s < spawn; s++) this.spawnDrop(lipX, lipY, lipZ, pourK);
    } else {
      this.spawnAcc = 0;
    }

    if (this.netT > 0.35 && this.netT < 0.77) {
      const net = this.items.find(i => i.id === 'net')!;
      this.spray.visible = true;
      for (let i=0;i<2;i++) this.spawnDrop(net.root.position.x+Math.random()*0.24-0.12,net.root.position.y+0.03,net.root.position.z,0.05);
    }
    // 积分：重力 + 空气阻力不要（水滴在 0.3m 的下落距离里几乎是纯重力）
    let any = false;
    for (let i = 0; i < this.drops.length; i++) {
      const d = this.drops[i];
      if (d.life <= 0) continue;
      d.life -= dt;
      d.v.y -= 9.8 * dt;
      d.p.addScaledVector(d.v, dt);
      // 落地：直接消失，留下一圈已画好的水环。
      // 不做反弹——小水滴撞在湿甲板上不会弹起来，弹起来反而像塑料珠
      if (d.p.y <= deckY + 0.006) {
        if (this.pourT > 0 && !this.puddleT) this.puddleT = 0.001;
        d.life = 0;
      }
      if (d.life > 0) { any = true; this.writeDrop(i, d); }
      else this.hideDrop(i);
    }
    if (!any && pourK <= 0.32) this.spray.visible = false;
    this.spray.instanceMatrix.needsUpdate = true;

    // 溅开的水环：落在"水滴实际散开的中心"，不是桶边
    if (pourK > 0.05 && this.puddleT > 0) {
      const k = 1 - pourK;
      this.splash.visible = true;
      this.splash.position.set(lipX + 0.135, deckY + 0.010, bz + 0.01);
      this.splash.scale.set(0.42 + k * 0.34, 0.40 + k * 0.32, 1);
      (this.splash.material as THREE.MeshBasicMaterial).opacity = 0.42 * pourK;
    } else {
      this.splash.visible = false;
    }

    // 湿痕：先铺开，再慢慢干掉。
    // 落点故意偏开桶心——正对着桶放，看起来像桶自己在发光
    const wet = this.puddleT > 0 ? Math.min(1, this.puddleT * 2.2) * Math.max(0, 1 - Math.max(0, this.puddleT - 2.2) / 3.4) : 0;
    const pm = this.puddle.material as THREE.MeshBasicMaterial;
    pm.opacity = wet * 0.34;
    this.puddle.visible = wet > 0.01;
    if (this.puddle.visible) {
      this.puddle.position.set(bx + 0.43, LAYOUT.deckY + 0.007, bz + 0.10);
      const s = 0.36 + Math.min(1, this.puddleT * 2.0) * 0.34;
      this.puddle.scale.set(s * 1.7, s, 1);
    }

    void dt;
  }

  /** 从桶沿甩出一颗水滴：初速带一点随机，才有"泼"的扇形而不是一根线 */
  private spawnDrop(x: number, y: number, z: number, k: number) {
    const slot = this.drops.find((d) => d.life <= 0);
    if (!slot) return;
    const r1 = Math.random();
    const r2 = Math.random();
    const r3 = Math.random();
    slot.p.set(
      x - 0.012 + r1 * 0.018,
      y - 0.004 + r2 * 0.012,
      z + (r3 - 0.5) * 0.06,
    );
    // 速度：沿倾倒方向（+x）为主，向下一点点，横向散开 ±0.35。
    // k 是倒水力度的包络，收尾时水流自己变小
    slot.v.set(
      (0.42 + r1 * 0.62) * (0.55 + 0.45 * k),
      -0.02 + r2 * 0.30,
      (r3 - 0.5) * 0.95,
    );
    slot.size = 0.0050 + r1 * 0.0062;
    slot.life = 0.6;
    this.writeDrop(this.drops.indexOf(slot), slot);
  }

  private writeDrop(i: number, d: { p: THREE.Vector3; v: THREE.Vector3; size: number }) {
    // 沿速度方向拉长：静止的圆珠是"珠子"，拉长之后才是**在飞的水**
    this.dropDir.copy(d.v).normalize();
    this.dropDummy.quaternion.setFromUnitVectors(this.dropUp, this.dropDir);
    this.dropDummy.position.copy(d.p);
    this.dropDummy.scale.set(d.size, d.size * 2.4, d.size);
    this.dropDummy.updateMatrix();
    this.spray.setMatrixAt(i, this.dropDummy.matrix);
  }

  private hideDrop(i: number) {
    this.dropDummy.position.set(0, -50, 0);
    this.dropDummy.scale.setScalar(0);
    this.dropDummy.updateMatrix();
    this.spray.setMatrixAt(i, this.dropDummy.matrix);
  }
}
