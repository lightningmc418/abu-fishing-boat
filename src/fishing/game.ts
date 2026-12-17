import * as THREE from 'three';
import { CATCH_STOP, type RodRig } from './rig';
import { surfaceHeightAt, FLOAT_DRAFT } from './wave';
import { pickSpecies, rarityRank, type CatchInfo, type PickEnv, type Species } from './species';
import { measure } from '../game/fishvalue';
import { LURES, type Lure } from './lures';

export type Phase = 'idle' | 'charging' | 'casting' | 'waiting' | 'bite' | 'fight' | 'landed';

export interface FishingSnapshot {
  phase: Phase;
  prompt: string;
  /** 蓄力 0..1 */
  power: number;
  /** 线张力 0..1 */
  tension: number;
  /** 收线进度 0..1 */
  progress: number;
  /** 张力是否进入危险区 */
  danger: boolean;
  /** 张力是否在有效收线区间 */
  inBand: boolean;
  /** 咬钩瞬间，用于屏幕提示闪烁 */
  bite: boolean;
  /** 是否按住收线（音效与 UI 都要用） */
  reeling: boolean;
  /** 自动挂机中（竿挂在竿架上） */
  auto: boolean;
}

interface Hooks {
  onCast?: () => void;
  onSplash?: () => void;
  onBite?: () => void;
  onCatch?: (info: CatchInfo) => void;
  onMiss?: (reason: string) => void;
  /** 当前时段 / 天气 / 等级：抽鱼用（没有就按白天晴天算） */
  env?: () => PickEnv;
  /** 售价倍率（时段 × 天气） */
  priceMul?: () => number;
  /** 自动挂机想抛竿时问一句：冰舱满了/界面开着就别抛 */
  canAutoCast?: () => boolean;
}

const CHARGE_TIME = 1.15;
const BITE_WINDOW = 1.15;
/**
 * 出杆：一次**向上**的甩竿。
 *
 * 时序（`STROKE` = 0.30s，`RELEASE_AT` = 0.70）：
 *
 *   0.00~0.20  在蓄势姿态上定一拍（"拉满弓"）
 *   0.20~0.70  上甩：p^1.55 加速，抬角 0.62→0.98、同时向内横扫
 *   0.70       脱手：竿尖速度最大，浮标从这里起飞
 *   0.70~1.00  跟随（`follow` 姿态），之后由弹簧自己回稳
 *
 * 三件事是这几轮才对的：
 *   1. **甩是向上的**。最早那版把竿从 +0.55 甩到 -0.62（往下），
 *      看起来像在拍水面，不是抛投。
 *   2. **力度不参与挥竿**。姿势只跟状态与时间走，力度只决定抛多远。
 *      之前 swing/bend/wrist 全乘 charge，半力只甩一半行程——
 *      手上动作和线飞出去的距离对不上。
 *   3. **回位不靠手写曲线**。收竿的余振现在由弯曲的阻尼弹簧自己给出，
 *      见 `animateRod`。
 */
const STROKE = 0.30;
const RELEASE_AT = 0.70;

/**
 * 竿的姿态表：仰角 / 横摆 / 腕翻，**全部是绝对量**。
 *
 * 这是从 [tidewater](https://github.com/dgreenheck/tidewater) 的
 * `src/game/FishingRod.js` 搬过来的结构（MIT）。它把每个状态的
 * `{ elev, side, hand }` 列成一张表，每帧只做一件事：
 * **向表里的目标做指数逼近**。
 *
 * 为什么这一条比之前的三套时间轴好：
 *   之前蓄力用 smoothstep、上甩用 p^1.55、收竿用 e^-4.6t·sin，
 *   三套公式各写各的。任何两个状态交界处（蓄力中途松手、
 *   咬钩窗口里鱼跑了、搏斗中松手）都没有人负责"从当前姿态续上"，
 *   于是要么跳一帧、要么两套公式同时推一下。
 *   改成"目标 + 追踪速度"之后，交界处天然连续——因为动画状态
 *   就是当前姿态本身，没有第二处存它。
 *
 * 数值是我们这套第一人称构图调的，不能照抄它的：
 * 它的 windup 是 elev 2.0 rad（举到脑后 115°），
 * 在我们的画面里竿会整根出画。
 */
interface RodPose {
  elev: number;
  side: number;
  twist: number;
  /** 手部位移（相对基准位，米）。见 `RodRig.setHand` */
  hand: [number, number, number];
}

const POSES: Record<string, RodPose> = {
  /** 待机：抬 17°、略向右 */
  idle: { elev: 0.30, side: 0.16, twist: 0.05 , hand: [0, 0, 0] },
  /**
   * 蓄势：**举到后上方**（53°），向外收。
   *
   * 这一项的方向是这一版才纠正的：之前蓄势 0.62、出手 0.98，
   * 是"越甩越往上举"，出来像把竿当旗杆立起来——而线是往前方平飞的，
   * 两边各说各话。真实抛投是**从后上方把竿压向前方**：
   * tidewater 的 windup 是 elev 2.0（举到脑后），flick 是 0.16（几乎水平前指），
   * 行程是"大幅下降"。我们这边就是 0.92 → 0.34。
   */
  windup: { elev: 0.92, side: 0.30, twist: 0.14 , hand: [0.02, 0.03, 0.135] },
  /**
   * 出手：压向前方、腕向内翻。竿尖这一下是**往下扫**的，不是往上抬。
   *
   * 但压不到水平：`elev` 是竿相对**视线**的仰角，0 就是竿指向画面正中，
   * 透视上被压成很短一截，玩家看到的是"竿躺倒了"。
   * 所以收在 0.38 —— 和待机的 0.30 相当，只是不再高举。
   */
  flick: { elev: 0.38, side: -0.10, twist: -0.10 , hand: [-0.025, -0.025, -0.115] },
  /** 跟随：线已脱手，梢头继续前送一点再回落 */
  follow: { elev: 0.30, side: 0.06, twist: -0.04 , hand: [-0.012, -0.012, -0.085] },
  /** 等口：回中、略偏外 */
  floating: { elev: 0.32, side: 0.15, twist: 0.03 , hand: [0, 0, 0] },
  /** 搏斗：竿抬起来顶着鱼，腕内扣 */
  fighting: { elev: 0.72, side: 0.06, twist: -0.05 , hand: [0, 0.005, -0.03] },
  /** 上鱼：竿挑到最高 */
  landing: { elev: 0.96, side: 0.13, twist: -0.02 , hand: [0, 0.02, -0.05] },
  /** 自动挂机：竿搁在竿架上，比待机更立一点、手收回去 */
  rest: { elev: 0.52, side: 0.22, twist: 0.02 , hand: [0, 0.01, 0.045] },
};

/**
 * 钓鱼状态机。
 *
 * 状态：待机 → 蓄力 → 抛竿（飞行）→ 等口 → 咬钩 → 搏斗 → 上鱼
 *
 * 三个数值是这套玩法的全部骨架：
 *   - 抛竿距离由蓄力决定（6~22m）
 *   - 咬钩窗口 1.15 秒，错过就是错过
 *   - 搏斗的核心是"张力维持"：按住涨张力、松开泄张力，
 *     只有把张力压在 0.32~0.86 之间收线才有效
 */
export class FishingGame {
  private phase: Phase = 'idle';
  private clock = 0;

  // 抛竿
  private charge = 0;
  private castFrom = new THREE.Vector3();
  private castTo = new THREE.Vector3();
  private castT = 0;
  private castDur = 0.7;
  private castDist = 0;
  private strokeT = 0;
  private released = false;
  /** 蓄力入姿的时间进度（0~1），与力度无关 */
  private spin = 0;

  /* ---------------- 竿的动画状态 ----------------
   * 整个竿只有这三组数，没有第二处存姿态。
   * `pose` 是当前姿态（每帧向 POSES 里的目标逼近），
   * `bend/bendVel` 是弯曲弹簧的二阶状态，
   * `load` 是"弯到哪里"（0 只弯梢、1 弯到握把）。
   */
  // hand 必须是新数组：`{...POSES.idle}` 是浅拷贝，
  // 直接写 pose.hand[0] 会改到 POSES 表本身，第二竿就不对了
  private pose: RodPose = { ...POSES.idle, hand: [0, 0, 0] };
  private bend = -0.055;
  private bendVel = 0;
  private load = 0.15;
  /** 上鱼后经过的秒数：给竿的"提鱼余势"用（见 animateRod） */
  private landClock = 0;
  /** 鱼的冲刺量 0~1：搏斗时叠在姿态上，鱼一冲竿就被拽下去 */
  private surge = 0;

  /* 卷线器：三个运动都搬了 tidewater 的做法，见 `updateReel` */
  private rotorAng = 0;
  private crankAng = 0;
  private bailOpen = 0;
  private spoolAng = 0;
  private spoolOsc = 0;
  private lineFill = 1;
  /** 调试：锁住"按住收线"，无头截图里能持续摇轮 */
  private reelLock = false;
  private reelCalls = 0;
  private reelRate = -1;

  /* ---------------- 自动挂机（冰舱面板里的「挂机」按钮） ----------------
   * 挂上之后自动抛竿/等口/抬竿/收线，但比手钓慢、也更容易跑鱼：
   * 等口 ×1.9、抬竿慢 0.42s、收线速度 ×0.5，并且每竿有 30% 概率
   * 在中途被鱼甩钩；抽鱼时稀有鱼权重再乘 0.35。
   */
  private auto = false;
  private autoTimer = 0;
  private autoEscape = 0;
  private biteWindow = BITE_WINDOW;

  get isAuto(): boolean {
    return this.auto;
  }

  setAuto(on: boolean) {
    if (this.auto === on) return;
    this.auto = on;
    this.autoEscape = 0;
    if (on) {
      this.autoTimer = 0.5;
    } else if (this.phase === 'fight') {
      this.reeling = false;
    }
  }

  private readonly tmpA = new THREE.Vector3();
  private readonly tmpB = new THREE.Vector3();
  private frozen = false;

  // 等口
  private waitTimer = 0;
  private nibbleTimer = 0;
  private nibble = 0;
  private biteTimer = 0;

  // 搏斗
  private tension = 0.35;
  private progress = 0;
  private reeling = false;
  private slack = 0;
  private hooked: Species | null = null;
  private hookedMass = 0;

  private shake = 0;
  private biteFlash = 0;

  /** 当前挂的饵：只影响下一次抛竿之后的等口与抽鱼 */
  private lure: Lure = LURES[0];

  /** 泄力升级：收线时张力涨得慢一点（不是改鱼的拉力，改的是轮） */
  private tensionMul = 1;

  private readonly dir = new THREE.Vector3();

  constructor(
    private readonly rig: RodRig,
    private readonly camera: THREE.Camera,
    private readonly hooks: Hooks = {},
  ) {
    this.rig.setBend(-0.055);
    this.rig.setFloatVisible(false);
    this.rig.setIdleTackle(true);
  }

  getPhase(): Phase {
    return this.phase;
  }

  getShake(): number {
    return this.shake;
  }

  /**
   * 出手时抬一下视线（弧度）。
   *
   * 竿尖在上甩末段会抬到画面上沿外，如果不跟一下镜头，
   * 玩家看到的是"竿子突然消失"，而不是"甩出去"。
   * 这只是摄影机的一点跟随，不是把视角接管——所以幅度小、跟手感有关：
   * 上甩越靠后越大，收竿时立刻回零。
   */
  getCastKick(): number {
    if (this.phase === 'casting') {
      const p = Math.min(1, this.strokeT / STROKE);
      return 0.055 * Math.pow(Math.max(0, (p - 0.25) / 0.75), 1.3);
    }
    if (this.phase === 'waiting') {
      // 收竿期间快速回落。用 castT 而不是新开一个计时器：
      // 视线回落和竿归位本来就该同步，两个计时器只会先错开再补
      return 0.055 * Math.exp(-6 * Math.min(1.4, this.castT));
    }
    return 0;
  }

  /* ---------------- 饵 ---------------- */

  setLure(l: Lure) {
    this.lure = l;
  }

  getLure(): Lure {
    return this.lure;
  }

  /** 商店的"泄力升级"：0.93^等级，满级收线时张力只涨 86% */
  setTensionMul(v: number) {
    this.tensionMul = v;
  }

  /* ---------------- 输入 ---------------- */

  pointerDown() {
    if (this.phase === 'idle') {
      this.phase = 'charging';
      this.charge = 0;
    } else if (this.phase === 'bite') {
      this.beginFight();
    } else if (this.phase === 'fight') {
      this.reeling = true;
    }
  }

  pointerUp() {
    if (this.phase === 'charging') {
      this.cast(Math.max(0.12, this.charge));
    } else if (this.phase === 'fight' && !this.reelLock) {
      this.reeling = false;
    }
  }

  /* ---------------- 状态转移 ---------------- */

  private cast(power: number) {
    this.phase = 'casting';
    this.strokeT = 0;
    this.castT = 0;
    this.released = false;
    // 10~15m：最弱的抛投也要落在船头轮廓之上的水面里。
    // 之前 8m 起步，落点正好在船头（第一人称视角下 <7.4m 的水面
    // 会被船头挡住）——浮标和鱼一收线就"沉"到船后面去了
    this.castDist = 10 + power * 5;
    this.castDur = 0.5 + this.castDist * 0.022;

    this.rig.setFloatVisible(false);
    this.rig.clearCatch();
    this.rig.setLineSag(0.22);
    this.charge = power;
  }

  /** 竿尖速度最大的那一刻脱手：浮标从这里开始飞 */
  private release() {
    this.rig.getTipWorld(this.castFrom);
    this.camera.getWorldDirection(this.dir);
    this.dir.y = 0;
    this.dir.normalize();

    this.castTo.set(
      this.camera.position.x + this.dir.x * this.castDist,
      0,
      this.camera.position.z + this.dir.z * this.castDist,
    );

    this.rig.setFloatVisible(true);
    // 先把浮标挪到竿尖：否则脱手的第一帧它还停在上一竿的落点上，
    // 画面会闪一下"浮标瞬移"
    this.rig.float.position.copy(this.castFrom);
    this.rig.setLineSag(0.06);
    this.released = true;
    this.castT = 0;
    this.hooks.onCast?.();
  }

  private beginFight() {
    this.phase = 'fight';
    /* 抽鱼：时段 / 天气 / 饵的泳层与稀有偏好 / 等级，全部交给鱼种表乘权重。
     * 这一层不"先抽再改判"，否则补偿会把稀有鱼集中堆在几竿里。 */
    const env = this.hooks.env?.() ?? { phase: 'day' as const, weather: 'clear' as const, level: 1 };
    this.hooked = pickSpecies(Math.random, {
      ...env,
      layer: this.lure.layer,
      // 自动挂机：抽到稀有以上的权重再打三折，大个体也压一档
      bigMul: this.lure.bigFishMul * (this.auto ? 0.8 : 1),
      rareMul: this.lure.rareMul * (this.auto ? 0.35 : 1),
    });
    const [lo, hi] = this.hooked.mass;
    // 自动模式每竿 30% 中途跑鱼（手钓不会）
    this.autoEscape = 0;
    if (this.auto && Math.random() < 0.3) this.autoEscape = 1.2 + Math.random() * 2.2;
    this.autoTimer = 0;
    // 偏向小个体：大个体稀有，不该随手就出
    this.hookedMass = lo + Math.pow(Math.random(), 1.7) * (hi - lo);
    this.tension = 0.34;
    this.progress = 0;
    this.slack = 0;
    this.reeling = false;
    this.biteFlash = 0;
    // 抬竿中鱼的一刻鱼就在钩上（贴水面挣扎），不是等拉上来才出现
    this.rig.setFightFish(this.hooked, this.hookedMass);
  }

  /** 玩家关掉钓获卡后回到待机 */
  reset() {
    this.phase = 'idle';
    if (this.auto) this.autoTimer = 1.2 + Math.random();
    this.hooked = null;
    this.progress = 0;
    this.tension = 0.35;
    this.rig.setFloatVisible(false);
    this.rig.clearCatch();
    // 归位交给 animateRod：phase 变 idle 之后它自己会把姿态追回去。
    // **不要在这里直接赋 pose**——那是一个瞬移，追踪层再平滑也救不了，
    // 而"关卡片时竿突然弹一下"正是这种赋值留下的
    this.bendVel = 0;
    this.rig.setLineSag(0.22);
  }

  private land() {
    this.phase = 'landed';
    this.rig.setFloatVisible(false);
    /* 提竿的惯性：给弯曲弹簧一记向上的冲量，竿梢先被带过去再回稳；
     * 同时 landClock 归零，animateRod 在后面同步"甩竿 → 停杆 → 余振"。 */
    this.landClock = 0;
    this.bendVel += 2.15;
    const s = this.hooked!;
    // 鱼被甩到脸前亮相、再荡回竿梢挂稳（动画在 rig.updateCatch）
    this.rig.hangCatch(s, this.hookedMass);
    const rank = rarityRank(s.rarity);
    const bonus = 1 + rank * 0.16;
    const priceMul = this.hooks.priceMul?.() ?? 1;
    /* 规格（体长/鱼龄/等级）也进价：同样 3kg，一条厚实的老鱼
     * 和一条瘦长的幼鱼不该同价。gmul 只有 0.92~1.22，
     * 不至于盖过稀有度与时段，但足够让卡片上多两个能看的数字。 */
    const m = measure(s, this.hookedMass);
    this.hooks.onCatch?.({
      species: s,
      mass: this.hookedMass,
      bonus,
      value: Math.round(s.pricePerKg * this.hookedMass * bonus * priceMul * m.gmul),
      lenCm: m.lenCm,
      ageY: m.ageY,
      grade: m.grade,
    });
  }

  private miss(reason: string) {
    this.phase = 'idle';
    if (this.auto) this.autoTimer = 1.5 + Math.random();
    this.autoEscape = 0;
    this.rig.setFloatVisible(false);
    this.rig.clearCatch();
    // 归位交给 animateRod：phase 变 idle 之后它自己会把姿态追回去。
    // **不要在这里直接赋 pose**——那是一个瞬移，追踪层再平滑也救不了，
    // 而"关卡片时竿突然弹一下"正是这种赋值留下的
    this.bendVel = 0;
    this.rig.setLineSag(0.22);
    this.hooks.onMiss?.(reason);
  }

  /** 调试：上鱼动画进度与屏幕占比（?dbg=catch） */
  catchDebug(): string {
    return this.rig.catchDebug();
  }

  /** 调试：把上鱼甩鱼动画定在某一秒（?catcht=0.4） */
  debugCatchAt(t: number | null) {
    this.rig.debugCatchAt(t);
  }

  /** 调试用：直接抛竿（绕过蓄力输入），供无头截图使用 */
  debugCast(power = 0.55) {
    if (this.phase !== 'idle') return;
    this.cast(power);
  }

  /**
   * 调试用：直接摆出目标状态的静态画面。
   * 无头截图靠时间推进不可靠（帧率不稳、虚拟时间与 rAF 不同步），
   * 所以这里不跑动画，直接把状态和数据摆到位，下一帧就能拍。
   */
  debugSettle(mode: 'wait' | 'bite' | 'fight') {
    this.rig.getTipWorld(this.castFrom);
    this.camera.getWorldDirection(this.dir);
    this.dir.y = 0;
    this.dir.normalize();

    const dist = 11;
    this.castTo.set(
      this.camera.position.x + this.dir.x * dist,
      0,
      this.camera.position.z + this.dir.z * dist,
    );

    this.rig.setFloatVisible(true);
    this.pose = { ...POSES.floating, hand: [...POSES.floating.hand] as [number, number, number] };
    this.bend = 0.035;
    this.bendVel = 0;
    this.castDist = dist;

    if (mode === 'wait') {
      this.phase = 'waiting';
      this.waitTimer = 99999;
      this.rig.setLineSag(0.30);
    } else if (mode === 'bite') {
      this.phase = 'bite';
      this.biteTimer = 99999;
      this.rig.setLineSag(0.12);
    } else {
      const env = this.hooks.env?.() ?? { phase: 'day' as const, weather: 'clear' as const, level: 1 };
      this.hooked = pickSpecies(Math.random, env);
      this.hookedMass = (this.hooked.mass[0] + this.hooked.mass[1]) / 2;
      this.tension = 0.55;
      this.progress = 0.34;
      this.reeling = true;
      // 不锁摇臂：main 的演示循环会按张力自动 pointerDown/Up 稳住，
      // 锁住反而只涨不放、一秒内断线，截不到搏斗中段
      this.reelLock = false;
      this.phase = 'fight';
      this.slack = 0;
      this.rig.setFightFish(this.hooked, this.hookedMass);
    }
  }

  /** 调试用：把上甩进程冻在 p 处（0~1），核对姿势有没有穿模 */
  debugSnapStroke(p: number) {
    this.phase = 'casting';
    this.frozen = true;
    this.charge = 1;
    this.released = false;
    // 走和真实上甩同一条路径：windup → follow 的 p^1.55
    const u = THREE.MathUtils.clamp((p - 0.2) / 0.8, 0, 1);
    const e = Math.pow(u, 1.55);
    const a = POSES.windup;
    const b = POSES.follow;
    this.rig.setRod(
      a.elev + (b.elev - a.elev) * e,
      a.side + (b.side - a.side) * e,
      a.twist + (b.twist - a.twist) * e,
    );
    this.rig.setBend(-0.26 * (1 - e) * (1 - e) + 0.18 * e, 0, 0.55);
  }

  /** 调试用：直接摆成"刚上鱼"（挂鱼 + 卡片），核对挣扎与卡片排版 */
  debugLand(time = 0) {
    const env = this.hooks.env?.() ?? { phase: 'day' as const, weather: 'clear' as const, level: 1 };
    this.hooked = pickSpecies(Math.random, env);
    const [lo, hi] = this.hooked.mass;
    this.hookedMass = Math.min(hi, lo + (hi - lo) * 0.62);
    // 摆成"搏斗刚收完、鱼还在 8.8m 外水面"——与真实 land() 的起手一致，
    // 无头截图/调试才能看到完整的弹射出水，而不是从原点或竿梢起飞
    this.camera.getWorldDirection(this.dir);
    this.dir.y = 0;
    this.dir.normalize();
    const dist = 8.8;
    const tx = this.camera.position.x + this.dir.x * dist;
    const tz = this.camera.position.z + this.dir.z * dist;
    this.castDist = dist;
    this.castTo.set(tx, 0, tz);
    this.rig.setFloatVisible(true);
    this.rig.placeFloatOnWater(tx, tz, time);
    this.rig.setLineSag(0.12);
    this.progress = 0.98;
    this.tension = 0.55;
    this.reeling = false;
    this.pose = { ...POSES.fighting, hand: [...POSES.fighting.hand] as [number, number, number] };
    this.bend = -0.09;
    this.bendVel = 0;
    this.rig.setFightFish(this.hooked, this.hookedMass);
    this.rig.setFloatVisible(false);
    this.land();
  }

  /** 调试用：把等口计时器冻结，方便截图看浮标 */
  debugHoldWaiting() {
    if (this.phase === 'waiting') this.waitTimer = 99999;
  }

  /** 调试用：跳过等待直接进入指定状态 */
  debugForce(p: 'bite' | 'fight') {
    if (this.phase !== 'waiting' && this.phase !== 'casting') return;
    this.castT = this.castDur;
    this.phase = 'waiting';
    this.biteTimer = BITE_WINDOW;
    this.phase = 'bite';
    this.biteFlash = 1;
    if (p === 'fight') this.beginFight();
  }

  /**
   * 每帧的竿：姿态追踪 + 弯曲弹簧 + 活手。
   *
   * 三件都是从 tidewater 的 `FishingRod.update()` 搬的结构（MIT），
   * 数值按我们这套第一人称构图重调：
   *
   *   1. `POSES` 目标 + 按状态给追踪速度，指数逼近。
   *      上甩 30（几乎追平，读起来是"甩"）、蓄力 7、其余 5。
   *   2. 弯曲是**阻尼弹簧**（K=250, C=8，约 2.5Hz），不是曲线。
   *      之前每个状态手写一条 `e^-4.6t·sin(12t)`，那是假弹簧：
   *      频率和衰减跟实际受力无关，收竿的"余振"永远长一个样。
   *      现在甩竿的反向蓄力、咬钩的点头、搏斗的顶劲都只是
   *      "给一个目标弯度"，二阶系统自己会过冲、自己会回稳。
   *   3. 活手：两个不同频率的呼吸。竿挂在相机下，
   *      没有这一层，它就是一根焊在镜头上的棍。
   */
  private animateRod(dt: number) {
    const pose = this.pose;

    /* ---- 目标姿态：只按状态查表 ---- */
    let target = POSES.idle;
    if (this.auto && this.phase === 'idle') target = POSES.rest;
    switch (this.phase) {
      case 'charging':
        target = POSES.windup;
        break;
      case 'casting':
        target = this.released ? POSES.follow : POSES.flick;
        break;
      case 'waiting':
      case 'bite':
        target = POSES.floating;
        break;
      case 'fight':
        target = POSES.fighting;
        break;
      case 'landed':
        target = POSES.landing;
        break;
    }

    let speed = 5;
    if (this.phase === 'casting') speed = this.released ? 9 : 30;
    else if (this.phase === 'charging') speed = 7;
    // 提鱼瞬间手抽得快（竿梢才甩得出去）；到停杆时刻收住，之后慢慢回稳
    else if (this.phase === 'landed') {
      if (this.landClock < 0.26) speed = 15;
      else if (this.landClock < CATCH_STOP) speed = 7;
      else speed = 5;
    }
    // 帧率无关的指数逼近：丢一帧时不会"补一大步"跳过去
    const k = 1 - Math.exp(-speed * dt);

    /* 追踪：**只推进追踪状态本身**。
     *
     * 这里必须写回 pose，而下面的叠加层绝不能写回——这是一个真 bug 的修法：
     * 之前先算 `elev = pose + (target-pose)*k`，再 `elev += sin(...)`，
     * 然后把带正弦的结果存回 pose。于是一阶系统在追的不是 target，
     * 而是"target + 上一帧残余的正弦"，同号的几帧会一路累积：
     * 蓄力时 elev 漂到 1.026（目标是 0.92，竿比设计更举高、梢出画），
     * 收竿时又冲到 0.177（比待机的 0.30 还低，竿被压得发平）。
     * 叠加是"看出来的"，不是"存起来的"。
     */
    pose.elev += (target.elev - pose.elev) * k;
    pose.side += (target.side - pose.side) * k;
    pose.twist += (target.twist - pose.twist) * k;
    for (let i = 0; i < 3; i++) pose.hand[i] += (target.hand[i] - pose.hand[i]) * k;

    let elev = pose.elev;
    let side = pose.side;
    let twist = pose.twist;

    /* ---- 叠加层：手在呼吸、满力发抖、鱼在拽（不写回 pose） ---- */
    elev += Math.sin(this.clock * 1.3) * 0.012;
    side += Math.sin(this.clock * 0.9 + 1.7) * 0.01;
    twist += Math.sin(this.clock * 0.7 + 0.6) * 0.008;

    if (this.phase === 'charging' && this.charge > 0.75) {
      // 满力时手在抖。只动姿态、不动 bend：发抖是"握不住"，
      // 不是"竿在弯"，混进弹簧会把竿抖成一条蛇
      const d = (this.charge - 0.75) / 0.25;
      elev += Math.sin(this.clock * 17) * 0.006 * d;
      side += Math.cos(this.clock * 13) * 0.004 * d;
    }

    if (this.phase === 'fight') {
      // 鱼一冲，竿被拽下去，同时被带偏到一侧
      elev += -0.3 * this.surge + 0.1 * Math.sin(this.clock * 2.3);
      side += 0.1 * Math.sin(this.clock * 1.1 + this.surge * 2.4);
    }

    if (this.phase === 'landed') {
      /* 提鱼上头：竿被自己的惯性带过头再弹回来（约 2.5Hz、0.6s 衰减）。
       * 和 rig 里"鱼甩到眼前"同一拍——竿在动，鱼才有被甩出来的来处；
       * 停杆之后只留一点余振，手收住。 */
      const lt = this.landClock;
      const weight = Math.min(1, Math.sqrt(this.hookedMass / 18));
      const decay = Math.exp(-(6 - weight*2) * lt);
      elev -= weight * 0.09 * Math.sin(Math.min(1,lt/0.24)*Math.PI);
      elev += decay * Math.sin(lt * 16.5) * 0.085;
      side += decay * Math.sin(lt * 14.5 + 0.7) * 0.028;
      twist += decay * Math.sin(lt * 18 + 0.3) * 0.022;
      // 停杆一刻鱼的分量挂上来：竿梢向下点一下再回弹（和 CATCH_STOP 同步）
      if (lt >= CATCH_STOP) {
        const after = lt - CATCH_STOP;
        elev += -Math.exp(-7 * after) * Math.sin(after * 21) * 0.03;
        side += Math.exp(-8 * after) * Math.sin(after * 17) * 0.012;
      }
    }

    /* ---- 弯曲：给目标，弹簧算过程 ---- */
    // 待机的竿不是一根尺子：自重让梢头垂一点（负 = 梢头朝下）。
    // 弯量摊到靠近竿腰的位置（load 0.3），弯出来是一条弧，不是梢部一折
    let bendT = -0.055;
    let loadT = 0.38;
    switch (this.phase) {
      case 'charging':
        // 蓄势：手往回带，梢头被压住一点
        bendT = -0.012 - 0.045 * this.spin;
        loadT = 0.1;
        break;
      case 'casting':
        if (!this.released) {
          /* 上甩：先把竿**反向**压住，然后目标归零，让弹簧自己弹回。
           * 这一下反向蓄力就是"甩"和"点头"的全部区别——
           * 线的初速从这里来，收竿的余振也从这里来 */
          // 用 u 而不是 u²：上甩只有 0.2s，平方项前半段太小，
          // 弹簧还没来得及弯就被释放了，等于没蓄
          const u = Math.min(1, this.strokeT / STROKE);
          bendT = -0.17 * u;
          loadT = 0.55;
        } else {
          // 线脱手后梢头被拽着往前，随飞行衰减
          bendT = 0.09 - 0.06 * Math.min(1, this.castT / 0.3);
          loadT = 0.6;
        }
        break;
      case 'waiting':
        // 鱼在试口时梢头跟着点（nibble 驱动，不再是一条固定正弦）
        bendT = 0.03 + Math.max(0, this.nibble) * 0.1;
        loadT = 0.12;
        break;
      case 'bite': {
        const f = Math.sin(this.clock * 34) * 0.5 + 0.5;
        bendT = -0.035 - f * 0.055;
        loadT = 0.4;
        break;
      }
      case 'fight':
        // 张力直接当弯度目标：这是"手上顶着劲"的唯一可视信号
        bendT = -0.03 - 0.11 * Math.min(1.15, this.tension);
        // load 必须推得够高：张力大时整根竿一起弯。
        // 只调 bend 不改 load 的话，弯永远堆在梢部两段，越弯越像钩子
        loadT = Math.min(1, 0.45 + this.tension * 0.75);
        break;
      case 'landed':
        bendT = 0.05;
        loadT = 0.35;
        break;
    }

    /* ---- 弯向：线绷紧时，竿尖朝浮标偏 ---- */
    let lateral = 0;
    if (this.phase === 'fight' || this.phase === 'bite') {
      // 转到相机局部空间取左右分量（正 = 浮标在右手边）。
      // 只有这两个状态偏：等口时线是松的，竿跟着浮标转
      // 反像被一只看不见的手拽着
      const local = this.tmpA.copy(this.rig.float.position);
      this.camera.worldToLocal(local);
      const flat = Math.hypot(local.x, local.z);
      if (flat > 0.8) lateral = THREE.MathUtils.clamp(local.x / flat, -1, 1) * 0.4;
    }

    const K = 250;
    const C = 8; // 约 2.5Hz，轻阻尼
    this.bendVel += ((bendT - this.bend) * K - this.bendVel * C) * dt;
    this.bend += this.bendVel * dt;
    this.load += (loadT - this.load) * (1 - Math.exp(-dt * 6));

    this.rig.setRod(elev, side, twist);
    // 手部位移单独一层：手比竿"重"，呼吸也挂在手上而不是竿上
    this.rig.setHand(
      pose.hand[0],
      pose.hand[1] + Math.sin(this.clock * 1.7) * 0.006,
      pose.hand[2],
    );
    this.rig.setBend(this.bend, lateral, this.load);

    this.updateReel(dt);
  }

  /**
   * 卷线器：转盘 / 摇臂 / bail / 线杯。
   *
   * 这三组运动都是 tidewater 的 `FishingRod` 里搬的（MIT），
   * 逻辑它写在 `update()` 尾段，我们这边独立成一个方法：
   *
   *   1. **转盘与摇臂同轴同步**，传动比 5.2（摇一圈 = 转盘 5.2 圈）。
   *      它那句 `const GEAR = 5.2` 就是这个数。
   *   2. **bail 在蓄力时打开**——手指压着线，甩出去线才能脱手；
   *      出手后合上。它那里的条件就是 `bailTarget = state === 'windup' || ...`。
   *   3. **线杯随收线自转**，张力过高（泄力在打滑）时**反向**，
   *      并且随出线量变细。这是"鱼在拽线"的第二条视觉证据
   *      （第一条是竿被拉弯）。
   *
   * 低模不做转盘的离心摆动、也不做导线轮细节：0.3m 距离下看不见。
   */
  private updateReel(dt: number) {
    // bail：蓄力打开，其余合上。给它一点弹簧感（16/s），不要开关式跳变
    // 打开的两个时刻：蓄力（手指压着线，线才能被甩出去）、
    // 出手后线在飞（自由放线）。落水就合上，等下一次摇轮
    const wantBail =
      this.phase === 'charging' || (this.phase === 'casting' && this.released) ? 1 : 0;
    this.bailOpen += (wantBail - this.bailOpen) * (1 - Math.exp(-dt * 16));

    // 摇轮速度：只有搏斗中按住收线才转。1.9 圈/s 是手摇的舒适档
    this.reelCalls++;
    const rate = this.phase === 'fight' && this.reeling ? 1.9 : 0;
    this.reelRate = rate;
    if (rate > 0) {
      this.crankAng += rate * Math.PI * 2 * dt;
      // 取模：不取的话，玩一小时后 float 精度掉到"一圈只剩几十个刻度"
      this.crankAng %= Math.PI * 2;
    }
    this.rotorAng = this.crankAng * 5.2;

    /* 线杯的自转：收线时它被线带着转一点点（真实是线绕上去，
     * 杯不怎么转），泄力打滑时**反向**甩出去。 */
    const slip = this.phase === 'fight' && this.tension > 0.9 ? 1 : 0;
    this.spoolAng += (slip * 5.5 - rate * 0.9) * dt;

    // 排线往复：真实轮子靠这个把线均匀缠满，幅度很小
    this.spoolOsc = Math.sin(this.crankAng * 2) * 0.0016;

    // 出线越多，杯上的线越细
    this.lineFill = 1 - this.progress * 0.45;

    this.rig.setReel(
      this.rotorAng,
      this.crankAng,
      this.bailOpen,
      this.spoolOsc,
      this.spoolAng,
      this.lineFill,
    );
  }

  /* ---------------- 每帧 ---------------- */

  update(dt: number, time: number) {
    // 截图用：姿势冻结时整段不推进，避免被下一帧覆盖
    if (this.frozen) {
      this.rig.update(dt);
      return;
    }
    this.clock += dt;
    this.shake = Math.max(0, this.shake - dt * 2.6);
    this.biteFlash = Math.max(0, this.biteFlash - dt * 1.8);
    // 停杆同步：摆到眼前那一刻给弯曲弹簧一记向下的冲量（鱼的分量）
    if (this.phase === 'landed') {
      const prev = this.landClock;
      this.landClock += dt;
      if (prev < CATCH_STOP && this.landClock >= CATCH_STOP) this.bendVel -= 0.46 + Math.min(0.65, Math.sqrt(this.hookedMass)*0.14);
    }

    if (this.auto) this.autoTick(dt);

    switch (this.phase) {
      case 'charging': {
        this.charge = Math.min(1, this.charge + dt / CHARGE_TIME);
        this.spin = Math.min(1, this.spin + dt / 0.45);
        break;
      }
      case 'casting': {
        this.strokeT += dt;
        const sp = Math.min(1, this.strokeT / STROKE);

        // 松线：放在上甩后段，浮标脱手时竿尖正处在速度峰值
        if (!this.released && sp >= RELEASE_AT) this.release();

        if (this.released) {
          this.castT += dt;
          const p = Math.min(1, this.castT / this.castDur);
          const x = THREE.MathUtils.lerp(this.castFrom.x, this.castTo.x, p);
          const z = THREE.MathUtils.lerp(this.castFrom.z, this.castTo.z, p);
          // 抛物线别太"彩虹"：初速高的抛投前半段几乎是直线，末段才落
          const arc = Math.pow(Math.sin(p * Math.PI), 0.72) * (1.1 + this.castDist * 0.075);
          const y = THREE.MathUtils.lerp(this.castFrom.y, surfaceHeightAt(x, z, time) - FLOAT_DRAFT, p) + arc;
          this.rig.float.position.set(x, y, z);

          if (p >= 1) {
            this.phase = 'waiting';
            this.hooks.onSplash?.();
            // 亮片口快、软饵口慢：这里乘的是"等口时长"，不是概率
            this.waitTimer = (2.6 + Math.random() * 7.5) * this.lure.waitMul * (this.auto ? 1.9 : 1);
            this.nibbleTimer = 0.7 + Math.random();
            this.rig.setLineSag(0.30);
          }
        }
        break;
      }
      case 'waiting': {
        this.rig.placeFloatOnWater(this.castTo.x, this.castTo.z, time);
        this.rig.setLineSag(0.30);
        this.waitTimer -= dt;
        this.nibbleTimer -= dt;
        if (this.nibbleTimer <= 0) {
          this.nibble = 0.16;
          this.nibbleTimer = 0.9 + Math.random() * 1.4;
        }
        if (this.nibble > 0) {
          this.nibble -= dt * 1.6;
          this.rig.dipFloat(Math.max(0, this.nibble) * 0.07);
        }
        if (this.waitTimer <= 0) {
          this.phase = 'bite';
          this.biteTimer = BITE_WINDOW * this.lure.biteWindowMul;
          this.biteWindow = this.biteTimer;
          this.shake = 0.6;
          this.biteFlash = 1;
          this.hooks.onBite?.();
        }
        break;
      }
      case 'bite': {
        this.biteTimer -= dt;
        this.rig.placeFloatOnWater(this.castTo.x, this.castTo.z, time);
        // 浮标连续点动，是"鱼在试探"的可视化
        const f = Math.sin(this.clock * 34) * 0.5 + 0.5;
        this.rig.dipFloat(0.16 + f * 0.1);
        this.rig.setLineSag(0.12);
        // 自动抬竿：慢 0.42 秒（人点一下也差不多这么快），
        // 所以短窗口的饵（biteWindowMul < 0.4）在自动模式下会直接错过
        if (this.auto && this.biteTimer <= this.biteWindow - 0.42) {
          this.beginFight();
          break;
        }
        if (this.biteTimer <= 0) this.miss('鱼把饵吐了出来');
        break;
      }
      case 'fight': {
        this.fightStep(dt, time);
        break;
      }
      case 'landed':
      case 'idle':
      default:
        break;
    }

    /* 姿势与弯曲统一在这里算：分支只管推进逻辑（计时、蓄力、浮标轨迹）。
     * 状态机不知道竿长什么样、竿不知道现在是哪个状态——
     * 这也是从 tidewater 搬来的一层分界：它那边 `update()` 里
     * 先按 state 定 target，再统一做一次 pose ease 与 bend 弹簧。 */
    // 待机才挂着竿梢那截线：抛出去之后真线在外，再挂一只饵就是两只
    this.rig.setIdleTackle(this.phase === 'idle');
    this.animateRod(dt);
    this.rig.update(dt);
  }

  /** 自动挂机：只在 idle 负责"该抛下一竿了"；抬竿/收线在各自分支里 */
  private autoTick(dt: number) {
    if (this.phase !== 'idle') return;
    this.autoTimer -= dt;
    if (this.autoTimer > 0) return;
    if (this.hooks.canAutoCast && !this.hooks.canAutoCast()) {
      this.autoTimer = 0.8;
      return;
    }
    this.cast(0.44);
  }

  private fightStep(dt: number, time: number) {
    const s = this.hooked!;

    // 自动收线：张力低于 0.58 就摇，高于就松手——只求不爆线，不求快
    if (this.auto && !this.reelLock) this.reeling = this.tension < 0.58;

    // 自动模式的跑鱼：倒计时到了就脱钩
    if (this.autoEscape > 0) {
      this.autoEscape -= dt;
      if (this.autoEscape <= 0) {
        this.autoEscape = 0;
        this.shake = 0.6;
        this.miss('自动竿：鱼甩钩跑了');
        return;
      }
    }

    // 鱼的拉力：两条频率不同的正弦叠加，避免"匀速拉"这种一眼假的手感
    const beat = this.clock * s.rate;
    const wave = /金枪鱼|剑鱼/.test(s.name) ? 0.38 + 0.95 * Math.pow(Math.max(0, Math.sin(beat * 1.85)), 4)
      : s.name.includes('石斑') ? 0.69 + 0.26 * Math.sin(beat * 2.1)
      : s.name.includes('带鱼') ? 0.54 + 0.49 * Math.sin(beat * 7.8)
      : 0.55 +
      0.45 * Math.sin(this.clock * s.rate * 2.6) +
      0.30 * Math.sin(this.clock * s.rate * 6.1 + 1.7);
    const pull = 0.20 * s.strength * Math.max(0.05, wave);
    /* 冲刺量：只有波峰上沿算"鱼在冲"。
     * 之前竿的摆动是 `sin(clock*2.3)` 自己摇的，跟鱼的拉力毫无关系——
     * 玩家看不出"这一下是它在跑"。现在同一个 wave 既推张力、
     * 也推姿态偏移与弯度，手感和画面才连在一起。 */
    this.surge = THREE.MathUtils.clamp((wave - 0.86) / 0.34, 0, 1);

    this.tension += dt * (this.reeling ? (0.98 + pull) * this.tensionMul : -0.92 + pull * 0.35);
    this.tension = Math.max(0, this.tension);

    const inBand = this.tension > 0.32 && this.tension < 0.86;
    if (inBand && this.reeling) {
      // 自动挂机收得慢：进度只有手钓的一半
      this.progress += dt * ((this.auto ? 0.15 : 0.30) / (0.55 + s.strength * 0.30));
    } else if (this.tension > 0.93) {
      // 张力过高，鱼在反过来拉走线
      this.progress -= dt * 0.16;
    } else if (this.tension < 0.14) {
      this.progress -= dt * 0.05;
    }
    this.progress = THREE.MathUtils.clamp(this.progress, 0, 1);

    // 断线
    if (this.tension >= 1) {
      this.shake = 1;
      this.miss('线绷断了');
      return;
    }

    // 松线太久，鱼脱钩
    if (this.tension < 0.08) this.slack += dt;
    else this.slack = Math.max(0, this.slack - dt * 1.5);
    if (this.slack > 2.4) {
      this.shake = 0.7;
      this.miss('线松了，鱼脱钩');
      return;
    }

    // 浮标被逐渐拉近，进度越高越靠船。
    // **最近只到 8.8m**：再往里，浮标和钩上的鱼会落到船头的遮挡区
    // （第一人称机位下 <7.4m 的水面在船头轮廓之后）——玩家会看到
    // 线抽进船头、鱼不见了，直到收完杆挂上来才重新出现。
    // 收线的"近"交给最后 14% 的提离水面来完成：从 8.8m 直接甩到竿梢
    const kMin = Math.min(1, 8.8 / Math.max(1, this.castDist));
    const k = Math.max(kMin, 1 - this.progress * 0.62);
    const tx = this.castTo.x * k;
    const tz = this.castTo.z * k;
    this.rig.placeFloatOnWater(tx, tz, time);
    this.rig.dipFloat(0.05 + Math.sin(this.clock * 9) * 0.03);

    this.rig.setLineSag(0.02 + Math.max(0, 0.32 - this.tension) * 0.5);

    // 搏斗中鱼一直可见：半浸在水里被钩着翻腾、随着收线被拖近。
    // 收线到 8.8m 就交给 land()：由甩鱼动画把它弹射出水、摆到眼前；
    // 不再在最后 14% 先把浮标和鱼滑到竿梢（那样会先预演一遍再甩）。
    this.rig.updateFightFish(dt, this.reeling, this.tension, time);

    if (this.progress >= 1) this.land();
  }

  /** 调试：把竿与卷线器的实时状态吐出来（?dbg=rod） */
  debugRod() {
    return {
      phase: this.phase,
      reeling: this.reeling,
      elev: +this.pose.elev.toFixed(3),
      side: +this.pose.side.toFixed(3),
      hand: this.pose.hand.map((v) => +v.toFixed(3)),
      bend: +this.bend.toFixed(3),
      theta: +(this.bend * 4).toFixed(2),
      load: +this.load.toFixed(2),
      crank: +this.crankAng.toFixed(2),
      rotor: +this.rotorAng.toFixed(2),
      bail: +this.bailOpen.toFixed(2),
      fill: +this.lineFill.toFixed(2),
      tension: +this.tension.toFixed(2),
      calls: this.reelCalls,
      rate: this.reelRate,
    };
  }

  snapshot(): FishingSnapshot {
    let prompt = '按住左键蓄力，松手抛竿';
    if (this.phase === 'charging') prompt = '松手抛竿';
    else if (this.phase === 'casting') prompt = this.released ? '出线…' : '挥竿…';
    else if (this.phase === 'waiting') prompt = '等口 · 盯住浮标';
    else if (this.phase === 'bite') prompt = '咬钩了！点一下抬竿';
    else if (this.phase === 'fight') prompt = '按住收线 · 松开泄力 · 张力留绿段';
    else if (this.phase === 'landed') prompt = '';

    if (this.auto) {
      if (this.phase === 'idle') prompt = '自动挂机 · 点冰舱「挂机」停手';
      else if (this.phase === 'waiting') prompt = '自动挂机 · 等口…';
      else if (this.phase === 'bite') prompt = '自动挂机 · 抬竿…';
      else if (this.phase === 'fight') prompt = '自动挂机 · 慢慢收线';
      else if (this.phase === 'landed') prompt = '';
      else prompt = '自动挂机…';
    }

    return {
      phase: this.phase,
      prompt,
      power: this.charge,
      tension: this.tension,
      progress: this.progress,
      danger: this.phase === 'fight' && this.tension > 0.86,
      inBand: this.phase === 'fight' && this.tension > 0.32 && this.tension < 0.86,
      bite: this.biteFlash > 0,
      reeling: this.phase === 'fight' && this.reeling,
      auto: this.auto,
    };
  }
}
