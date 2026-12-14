import type { Economy } from '../game/economy';
import { ACHIEVEMENTS } from '../game/achievements';

/**
 * 成就窗口：19 条，全部从 stats / hold / xp 现算（见 game/achievements.ts），
 * 所以这里只负责画进度条，不存任何东西。
 *
 * 它从回港面板里独立出来，因为那一栏只放得下 6 行，
 * 而成就真正要看的是"还差多少"——挤在右栏里只能当装饰。
 */
interface Deps {
  host: HTMLElement;
  economy: Economy;
  onOpenChange?: () => void;
}

export class Achievements {
  open = false;
  private readonly win: HTMLElement;
  private readonly listEl: HTMLElement;
  private readonly countEl: HTMLElement;

  constructor(private readonly deps: Deps) {
    const wrap = document.createElement('div');
    wrap.innerHTML = `
      <div class="window glass active screen-win achv-win" id="achv-win" hidden>
        <div class="title-bar">
          <div class="title-bar-text">成就 · 渔获志</div>
          <div class="title-bar-controls"><button aria-label="Close" data-close></button></div>
        </div>
        <div class="window-body">
          <p class="achv-hint">解锁时会在海上提示。全部都是自动判定的，不需要手动领。</p>
          <ul class="achv-grid" id="achv-grid"></ul>
        </div>
        <div class="status-bar">
          <p class="status-bar-field" id="achv-count">0/0</p>
          <button data-close>关闭</button>
        </div>
      </div>
    `;
    deps.host.appendChild(wrap);
    this.win = wrap.querySelector('#achv-win') as HTMLElement;
    this.listEl = wrap.querySelector('#achv-grid') as HTMLElement;
    this.countEl = wrap.querySelector('#achv-count') as HTMLElement;
    for (const b of this.win.querySelectorAll('[data-close]')) {
      b.addEventListener('click', () => this.close());
    }
  }

  show() {
    this.open = true;
    this.win.hidden = false;
    this.render();
    this.deps.onOpenChange?.();
  }

  close() {
    this.open = false;
    this.win.hidden = true;
    this.deps.onOpenChange?.();
  }

  private render() {
    const eco = this.deps.economy;
    const done = eco.achievements.length;
    this.countEl.textContent = `已解锁 ${done}/${ACHIEVEMENTS.length}`;
    this.listEl.innerHTML = ACHIEVEMENTS.map((a) => {
      const got = eco.achievements.includes(a.id);
      const v = Math.min(a.goal, Math.max(0, a.value(eco)));
      const pct = Math.round((v / a.goal) * 100);
      // 体重类的 value 是浮点：直接拼进去会显示 1.701188666688351/10。
      // 向下取整再格式化——否则 9.96kg 会显示成"10.0/10"却还没解锁
      const shown = a.unit ? (Math.floor(v * 10) / 10).toFixed(1) : String(Math.floor(v));
      return `<li class="achv-row ${got ? 'got' : ''}">
        <div class="achv-head"><b>${got ? '✔' : '·'} ${a.name}</b><i>${got ? '已解锁' : `${shown}/${a.goal}${a.unit ? ` ${a.unit}` : ''}`}</i></div>
        <p class="achv-desc">${a.desc}</p>
        <div class="achv-bar"><i style="width:${got ? 100 : pct}%"></i></div>
      </li>`;
    }).join('');
  }
}
