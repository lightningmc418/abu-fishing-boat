/**
 * 船体姿态：升沉 / 横摇 / 纵摇 / 艏摇。
 *
 * 为什么要单独一个模块，而不是在 tick 里写两个 sin：
 *   1. 相机、船体、甲板上的器物必须共用**同一份姿态**。
 *      之前相机自己 bob 一次、船体再 bob 一次，两者相位不同步，
 *      读起来是"画面在晃"而不是"人在船上"——后者要求地平线、
 *      甲板、器物一起动，且相对关系不变。
 *   2. 抛锚要能改变幅度与节奏。频率一变，`sin(t * f)` 的相位会跳，
 *      所以这里用**相位累加**，不直接乘时间。
 *   3. 器物滑动的驱动力是横摇角速度，这个数值只有在这里算才一致。
 *
 * 幅度是手感值，不是物理值：1.5 米浪的横摇能到 4°，相机跟着摇会晕；
 * 这里压到 1.6° 左右——只够让地平线轻轻呼吸。
 */

export interface BoatPose {
  heave: number;
  roll: number;
  pitch: number;
  yaw: number;
  /** 横摇角速度（rad/s），甲板器物滑动就靠它 */
  rollVel: number;
  pitchVel: number;
  /** 0 = 航行，1 = 已抛锚 */
  anchored: number;
}

export class BoatMotion {
  readonly pose: BoatPose = {
    heave: 0,
    roll: 0,
    pitch: 0,
    yaw: 0,
    rollVel: 0,
    pitchVel: 0,
    anchored: 0,
  };

  private t = 0;
  private anchor = 0;
  private anchorTarget = 0;
  /** 商店"稳舵鳍"：只压幅度，不改周期（周期一变，浪的节奏就假） */
  private stability = 1;

  // 六路相位累加器：频率被 anchor 拖慢时相位仍然连续
  private ph = [0.4, 2.2, 0.9, 2.6, 1.2, 0.8, 0.3];
  private kick = 0;
  private kickT = 0;

  get isAnchored(): boolean {
    return this.anchorTarget > 0.5;
  }

  setAnchored(v: boolean) {
    if (v === this.isAnchored) return;
    this.anchorTarget = v ? 1 : 0;
    // 落锚/起锚的一下顿挫：衰减正弦，别做成"开关"
    this.kick = v ? 1 : 0.55;
    this.kickT = 0;
  }

  /** 稳舵鳍：0.72^等级，满级只剩 72% 的横摇 */
  setStability(v: number) {
    this.stability = Math.max(0.3, Math.min(1, v));
  }

  update(dt: number) {
    this.t += dt;
    const d = Math.min(dt, 0.05);
    this.anchor += (this.anchorTarget - this.anchor) * Math.min(1, d * 1.1);

    // 抛锚后：幅度剩 26%，节奏慢一半；稳舵鳍再叠一层
    const calm = (1 - this.anchor * 0.74) * this.stability;
    const slow = 1 - this.anchor * 0.5;

    const f = [0.66, 1.27, 0.72, 1.53, 0.61, 1.19, 0.19];
    for (let i = 0; i < this.ph.length; i++) this.ph[i] += d * f[i] * slow;

    // 浪组包络：偶尔来一组大浪，避免"节拍器"感
    const swell = 0.80 + 0.20 * Math.sin(this.t * 0.121) + 0.07 * Math.sin(this.t * 0.293 + 2.1);

    const roll =
      (0.0245 * Math.sin(this.ph[2]) + 0.0085 * Math.sin(this.ph[3])) * swell * calm;
    const pitch =
      (0.0105 * Math.sin(this.ph[4]) + 0.0042 * Math.sin(this.ph[5])) * swell * calm;
    const heave =
      (0.030 * Math.sin(this.ph[0]) + 0.011 * Math.sin(this.ph[1] + 1.1)) * swell * calm;
    const yaw = 0.0065 * Math.sin(this.ph[6]) * calm;

    // 落锚顿挫
    if (this.kick > 0.001) {
      this.kickT += d;
      this.kick *= Math.exp(-d * 2.1);
    }

    const swing = Math.sin(this.kickT * 4.4) * this.kick * 0.014;

    const p = this.pose;
    p.rollVel = (roll + swing - p.roll) / Math.max(1e-4, d);
    p.pitchVel = (pitch - p.pitch) / Math.max(1e-4, d);
    p.roll = roll + swing;
    p.pitch = pitch;
    p.yaw = yaw;
    p.heave = heave;
    p.anchored = this.anchor;
  }
}
