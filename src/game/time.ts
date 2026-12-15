/**
 * 游戏时间与天气。
 *
 * 一天 = 15 分钟真实时间（60 倍速）。选这个数是因为：
 * 太慢（1 小时/天）看不到黄昏，太快（3 分钟/天）玩家还没钓上一条就天黑了。
 * 15 分钟刚好"一趟出海能经历一次光色变化"。
 *
 * 天气不是纯随机：用一条马尔可夫链，晴天容易转多云，多云才可能下雨，
 * 雨停之后回到多云——直接从"暴雨"切回"大晴"是最假的跳变。
 * 每次切换给 4~9 分钟（游戏内 1~2 小时）的持续，并让云量平滑过渡。
 */
export type Weather = 'clear' | 'cloudy' | 'rain';

export const WEATHER_NAME: Record<Weather, string> = {
  clear: '晴',
  cloudy: '多云',
  rain: '阵雨',
};

/** 每个天气对咬口的影响：雨天鱼更敢靠边，晴天上层杂鱼多 */
export const WEATHER_BITE: Record<Weather, number> = {
  clear: 1.0,
  cloudy: 1.12,
  rain: 1.24,
};

/** 天气对售价的影响：雨天码头上人少，收价反而高一点 */
export const WEATHER_PRICE: Record<Weather, number> = {
  clear: 1.0,
  cloudy: 1.02,
  rain: 1.08,
};

const DAY_SECONDS = 15 * 60;

export type DayPhase = 'dawn' | 'day' | 'dusk' | 'night';

export class GameTime {
  /** 1 起算的天数 */
  day = 1;
  /** 0~24 */
  hour = 6.4;
  weather: Weather = 'clear';
  /** 云量 0~1（平滑值，渲染用） */
  cloud = 0.16;
  /**
   * 天气的"湿度/阴沉度" 0~0.82（平滑值）：晴 0、多云 0.34、阵雨 0.82。
   * 天色压灰、日月变淡、星星减少、雾拉近都用它——**不能用 weather 现判**，
   * 否则切天气那一帧整片天会"啪"地跳一下。
   */
  wet = 0;
  /** 雨量 0~1（平滑值）：雨丝的密度/透明度/下落速度用 */
  rain = 0;

  private wTimer = 90;
  private wCloud = 0.16;
  private wWet = 0;
  private wRain = 0;

  update(dt: number) {
    this.hour += (dt / DAY_SECONDS) * 24;
    if (this.hour >= 24) {
      this.hour -= 24;
      this.day += 1;
    }

    this.wTimer -= dt;
    if (this.wTimer <= 0) this.nextWeather();

    // 所有天气量按同一个时间常数追目标：约 6 秒走完大半，十几秒完全落定。
    // 切天气只改目标，不直接改渲染量——云、雨、天色都是慢慢长出来的。
    const ease = Math.min(1, dt * 0.16);
    this.wCloud += ((this.weather === 'rain' ? 1 : this.weather === 'cloudy' ? 0.62 : 0.16) - this.wCloud) * ease;
    this.wWet += ((this.weather === 'rain' ? 0.82 : this.weather === 'cloudy' ? 0.34 : 0) - this.wWet) * ease;
    this.wRain += ((this.weather === 'rain' ? 1 : 0) - this.wRain) * ease;
    this.cloud = this.wCloud;
    this.wet = this.wWet;
    this.rain = this.wRain;
  }

  private nextWeather() {
    const r = Math.random();
    const cur = this.weather;
    if (cur === 'clear') this.weather = r < 0.34 ? 'clear' : r < 0.86 ? 'cloudy' : 'rain';
    else if (cur === 'cloudy') this.weather = r < 0.30 ? 'clear' : r < 0.70 ? 'cloudy' : 'rain';
    else this.weather = r < 0.55 ? 'cloudy' : r < 0.85 ? 'rain' : 'clear';
    this.wTimer = 120 + Math.random() * 240;
  }

  /** 调试/读档用：直接摆到某个时刻 */
  set(hour: number, weather?: Weather) {
    this.hour = ((hour % 24) + 24) % 24;
    if (weather) {
      this.weather = weather;
      // 调试/读档：直接摆到最终态，不要等过渡
      this.wCloud = weather === 'rain' ? 1 : weather === 'cloudy' ? 0.62 : 0.16;
      this.wWet = weather === 'rain' ? 0.82 : weather === 'cloudy' ? 0.34 : 0;
      this.wRain = weather === 'rain' ? 1 : 0;
      this.cloud = this.wCloud;
      this.wet = this.wWet;
      this.rain = this.wRain;
    }
  }

  /** 时钟字符串 HH:MM */
  get clock(): string {
    const h = Math.floor(this.hour);
    const m = Math.floor((this.hour - h) * 60);
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  }

  get phase(): DayPhase {
    const h = this.hour;
    if (h < 5.2 || h >= 19.6) return 'night';
    if (h < 7.6) return 'dawn';
    if (h < 17.2) return 'day';
    return 'dusk';
  }

  /** 光照强度 0（夜）~1（正午），给环境光/曝光用 */
  get daylight(): number {
    const e = Math.sin(((this.hour - 6) / 12) * Math.PI);
    return Math.max(0, e);
  }

  /** 时间段售价倍率：黄昏的鱼最贵（晚市），深夜最便宜 */
  get priceMul(): number {
    const p = this.phase;
    const base = p === 'dawn' ? 1.06 : p === 'day' ? 1.0 : p === 'dusk' ? 1.14 : 0.96;
    return base * WEATHER_PRICE[this.weather];
  }

  get biteMul(): number {
    return WEATHER_BITE[this.weather] * (this.phase === 'dusk' || this.phase === 'dawn' ? 1.15 : 1);
  }
}
