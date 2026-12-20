/**
 * 程序化音效。
 *
 * 不下载任何素材：全部用 WebAudio 现场合成。
 * 理由不是省事，是这套玩法需要**连续变化**的声音——
 * 线张力从 0 到 1 的过程中，绞盘的吱呀声要跟着升调，
 * 采样素材做这件事只能靠叠几十层，合成则是改一个频率参数。
 *
 * 所有方法在没有 AudioContext 时静默返回：浏览器要求先有用户手势。
 */
export class Sfx {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noise: AudioBuffer | null = null;

  // 搏斗层的持续音
  private creak: OscillatorNode | null = null;
  private creakGain: GainNode | null = null;
  private tickTimer = 0;

  private muted = false;
  private nextLap = 0;
  private nextRain = 0;
  private nextHull = 0;
  private channel = 0;
  private beatAt = 0;
  private beat = 0;
  radio() {
    this.unlock();
    this.channel = (this.channel+1)%3;
    this.beatAt = this.beat = 0;
    return this.channel;
  }
  private surfGain?: GainNode;
  private surfFilter?: BiquadFilterNode;

  surf(time: number, rain: number) {
    if (!this.ctx || !this.surfGain || !this.surfFilter) return;
    if (this.channel && this.ctx.currentTime >= this.beatAt) {
      const calm = this.channel === 1;
      const notes = calm ? [0,7,11,14,12,7,4,9,-3,4,7,11,9,4,0,4] : [0,12,10,7,3,7,5,3,-2,5,10,12,15,10,7,5];
      const step = this.beat++ % notes.length;
      const freq = (calm ? 220 : 293.66)*2**(notes[step]/12);
      this.tone({freq,dur:calm ? 0.75 : 0.32,gain:0.068,type:calm?'sine':'triangle'});
      if (step%4===0) this.tone({freq:freq/2,dur:1.08,gain:0.07});
      this.beatAt=this.ctx.currentTime+(calm?0.46:0.3);
    }
    // Schedule against the audio clock so a slow frame never queues missed effects.
    const now = this.ctx.currentTime;
    if (!this.muted && !document.hidden && this.ctx.state === 'running') {
      if (now >= this.nextLap) {
        this.burst({ dur: 1.15, attack: .28, gain: .055, freq: 520, sweepTo: 150, q: .8 });
        this.burst({ dur: .68, attack: .14, gain: .026, freq: 1600, sweepTo: 760, delay: .26 });
        this.nextLap = now + 2.8 + Math.random() * 4;
      }
      if (rain > .02 && now >= this.nextRain) {
        this.drops(5, .018 * rain, .28);
        this.nextRain = now + .25 + Math.random() * .14;
      }
      if (now >= this.nextHull) {
        this.burst({ dur: .42, attack: .08, gain: .065, freq: 270, sweepTo: 145, q: 7 });
        this.burst({ dur: .16, gain: .04, freq: 165, q: 4, delay: .38 });
        this.nextHull = now + 11 + Math.random() * 15;
      }
    }
    const swell = 0.5 + Math.sin(time * 0.91 + Math.sin(time * 0.34)) * 0.5;
    this.surfGain.gain.setTargetAtTime(0.06 + swell * 0.08 + rain * 0.04, this.ctx.currentTime, 0.18);
    this.surfFilter.frequency.setTargetAtTime(430 + 440 * swell + rain * 1300, this.ctx.currentTime, 0.25);
  }

  /** 首次用户手势后调用，之后所有音效才有效 */
  unlock() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') void this.ctx.resume();
      return;
    }
    try {
      const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new Ctx();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.muted ? 0 : 0.32;
      this.master.connect(this.ctx.destination);

      // 1 秒白噪声，所有"水声/爆裂声"都从它派生
      const len = Math.floor(this.ctx.sampleRate * 1.0);
      const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
      this.noise = buf;
      const source = this.ctx.createBufferSource();
      source.buffer = buf;
      source.loop = true;
      this.surfFilter = this.ctx.createBiquadFilter();
      this.surfFilter.type = 'lowpass';
      this.surfGain = this.ctx.createGain();
      this.surfGain.gain.value = 0;
      source.connect(this.surfFilter).connect(this.surfGain).connect(this.master);
      source.start();
    } catch {
      this.ctx = null;
    }
  }

  setMuted(v: boolean) {
    this.muted = v;
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(v ? 0 : 0.32, this.ctx.currentTime, 0.05);
    }
  }

  private now() {
    return this.ctx ? this.ctx.currentTime : 0;
  }

  /** 噪声爆：水花、断线、抛竿风声都是它的不同切片 */
  private drops(count: number, gain: number, duration: number, delay = 0) {
    for (let i = 0; i < count; i++) {
      const freq = 900 + Math.random() * 3200;
      this.burst({ freq, sweepTo: freq * .52, gain: gain * (.45 + Math.random() * .55),
        q: 3, dur: .045 + Math.random() * .07, delay: delay + Math.random() * duration });
    }
  }

  private burst(opts: {
    attack?: number;
    dur: number;
    gain: number;
    freq: number;
    q?: number;
    type?: BiquadFilterType;
    sweepTo?: number;
    delay?: number;
  }) {
    const ctx = this.ctx;
    if (!ctx || !this.master || !this.noise) return;
    const t0 = ctx.currentTime + (opts.delay ?? 0);

    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    src.loop = true;

    const filter = ctx.createBiquadFilter();
    filter.type = opts.type ?? 'bandpass';
    filter.frequency.setValueAtTime(opts.freq, t0);
    if (opts.sweepTo) filter.frequency.exponentialRampToValueAtTime(opts.sweepTo, t0 + opts.dur);
    filter.Q.value = opts.q ?? 1.2;

    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t0);
    g.gain.linearRampToValueAtTime(opts.gain, t0 + (opts.attack ?? Math.min(0.02, opts.dur * 0.2)));
    g.gain.exponentialRampToValueAtTime(0.0008, t0 + opts.dur);

    src.connect(filter).connect(g).connect(this.master);
    src.start(t0, Math.random() * this.noise.duration);
    src.stop(t0 + opts.dur + 0.05);
  }

  /** 单音：金属响、提示音 */
  private tone(opts: {
    freq: number;
    to?: number;
    dur: number;
    gain: number;
    type?: OscillatorType;
    delay?: number;
  }) {
    const ctx = this.ctx;
    if (!ctx || !this.master) return;
    const t0 = ctx.currentTime + (opts.delay ?? 0);

    const osc = ctx.createOscillator();
    osc.type = opts.type ?? 'sine';
    osc.frequency.setValueAtTime(opts.freq, t0);
    if (opts.to) osc.frequency.exponentialRampToValueAtTime(opts.to, t0 + opts.dur);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t0);
    g.gain.linearRampToValueAtTime(opts.gain, t0 + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0008, t0 + opts.dur);

    osc.connect(g).connect(this.master);
    osc.start(t0);
    osc.stop(t0 + opts.dur + 0.03);
  }

  /* ---------------- 具体音效 ---------------- */

  cast() {
    this.latch();
    this.burst({ dur: 0.32, gain: 0.16, freq: 900, sweepTo: 2600, q: 0.8 });
  }

  splash() {
    this.drops(8, .048, .35, .06);
    this.burst({ dur: 0.26, gain: 0.22, freq: 1400, sweepTo: 420, q: 0.7 });
    this.tone({ freq: 320, to: 180, dur: 0.14, gain: 0.08, type: 'sine' });
  }

  bite() {
    this.tone({ freq: 900, to: 1400, dur: 0.09, gain: 0.16, type: 'triangle' });
    this.tone({ freq: 1500, to: 1150, dur: 0.12, gain: 0.1, type: 'sine', delay: 0.07 });
    this.burst({ dur: 0.18, gain: 0.14, freq: 700, sweepTo: 300, q: 1.4 });
  }

  snap() {
    this.burst({ dur: 0.16, gain: 0.34, freq: 5200, q: 0.6 });
    this.tone({ freq: 220, to: 60, dur: 0.28, gain: 0.16, type: 'sawtooth' });
  }

  landed(rare = false) {
    this.burst({ dur: .18, gain: .14, freq: 240, sweepTo: 90, q: 1.6 });
    this.drops(6, .03, .25);
    if (rare) this.tone({ freq: 1760, dur: 0.48, gain: 0.08, type: 'sine', delay: 0.34 });
    this.tone({ freq: 660, dur: 0.14, gain: 0.14, type: 'triangle' });
    this.tone({ freq: 880, dur: 0.18, gain: 0.12, type: 'triangle', delay: 0.1 });
    this.tone({ freq: 1320, dur: 0.26, gain: 0.1, type: 'sine', delay: 0.2 });
  }

  miss() {
    this.tone({ freq: 420, to: 150, dur: 0.34, gain: 0.12, type: 'sawtooth' });
  }

  /* ---------------- 甲板互动音 ---------------- */

  /** 塑料卡扣 / 盖子合上：短促、略闷 */
  click() {
    this.burst({ dur: 0.045, gain: 0.12, freq: 2400, q: 4 });
    this.tone({ freq: 620, to: 380, dur: 0.055, gain: 0.05, type: 'square' });
  }

  /** 锁扣弹开：比 click 亮一档 */
  latch() {
    this.burst({ dur: 0.06, gain: 0.16, freq: 3600, q: 3 });
    this.tone({ freq: 1200, to: 700, dur: 0.07, gain: 0.06, type: 'triangle' });
  }

  /** 锚链 / 金属磕碰：高频碎裂 + 低频闷响 */
  metal() {
    this.burst({ dur: 0.22, gain: 0.14, freq: 4200, q: 1.1 });
    this.tone({ freq: 900, to: 420, dur: 0.16, gain: 0.09, type: 'square' });
    this.tone({ freq: 240, to: 120, dur: 0.24, gain: 0.08, type: 'sine', delay: 0.03 });
  }

  /** 倒水：连着一股低通噪声 */
  pour() {
    this.drops(16, .038, .72, .22);
    this.burst({ dur: 0.55, gain: 0.14, freq: 1100, sweepTo: 520, q: 0.8 });
    this.burst({ dur: 0.5, gain: 0.09, freq: 2600, sweepTo: 1400, q: 1.6, delay: 0.05 });
  }

  /** 缆绳：粗糙的摩擦，没有音调 */
  rope() {
    this.burst({ dur: 0.26, gain: 0.09, freq: 1500, q: 1.8 });
    this.burst({ dur: 0.2, gain: 0.06, freq: 800, q: 1.2, delay: 0.06 });
  }

  /** 渔网抖水 */
  cloth() {
    this.drops(7, .032, .36, .1);
    this.burst({ dur: 0.3, gain: 0.1, freq: 950, sweepTo: 500, q: 1.0 });
    this.burst({ dur: 0.14, gain: 0.07, freq: 1800, q: 1.4, delay: 0.12 });
  }

  /** 塑料筐翻找：空腔的咚咚声 */
  knock() {
    this.tone({ freq: 190, to: 130, dur: 0.09, gain: 0.1, type: 'sine' });
    this.tone({ freq: 260, to: 160, dur: 0.12, gain: 0.06, type: 'sine', delay: 0.11 });
    this.burst({ dur: 0.08, gain: 0.07, freq: 900, q: 1.4 });
  }

  /**
   * 搏斗层：每帧调用。
   * 张力越高，绞盘的吱呀声越尖、越密；收线时叠加"咔哒"的排线声。
   */
  setFight(active: boolean, tension: number, reeling: boolean, dt: number) {
    const ctx = this.ctx;
    if (!ctx || !this.master) return;

    if (!active) {
      if (this.creak && this.creakGain) {
        this.creakGain.gain.setTargetAtTime(0, ctx.currentTime, 0.05);
        try {
          this.creak.stop(ctx.currentTime + 0.2);
        } catch {
          /* 已经停过 */
        }
        this.creak = null;
        this.creakGain = null;
      }
      this.tickTimer = 0;
      return;
    }

    // 持续层：锯齿波过低通，音高随张力上升，模拟线在导环里摩擦
    if (!this.creak) {
      this.creak = ctx.createOscillator();
      this.creak.type = 'sawtooth';
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 1400;
      this.creakGain = ctx.createGain();
      this.creakGain.gain.value = 0;
      this.creak.connect(lp).connect(this.creakGain).connect(this.master);
      this.creak.start();
    }
    const freq = 92 + tension * 260 + (reeling ? 26 : 0);
    this.creak.frequency.setTargetAtTime(freq, ctx.currentTime, 0.05);
    const gain = 0.012 + tension * 0.05 + (reeling ? 0.02 : 0);
    this.creakGain?.gain.setTargetAtTime(gain, ctx.currentTime, 0.06);

    // 收线排线的咔哒声：张力越高越密
    if (reeling) {
      this.tickTimer -= dt;
      if (this.tickTimer <= 0) {
        this.tickTimer = 0.14 - tension * 0.06;
        this.burst({ dur: 0.05, gain: 0.05, freq: 3200, q: 6 });
      }
    } else {
      this.tickTimer = 0;
    }
  }
}
