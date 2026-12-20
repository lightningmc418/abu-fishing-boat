import { ACHIEVEMENTS } from '../game/achievements';
import { sections, confirmSale } from './harbor';
import { showBook, sortCatch } from './book';
import type { Economy } from '../game/economy';
import { EQUIP_MAX, levelFromXp } from '../game/economy';
import { LURES, lureById, shopStock } from '../fishing/lures';
import { SPECIES } from '../fishing/species';
import type { DayPhase, Weather } from '../game/time';
import type { Hud } from './hud';
import { isTouch } from './hud';
import { fishThumbStyle } from './fishimg';
import { Warehouse } from './warehouse';
import { Achievements } from './achv';

/**
 * 主页 / 回港 / 饵盒面板 + 两个独立窗口（仓库、成就）。
 *
 * 回港只回答两件事：这批鱼卖多少钱、钱该换成什么。
 * 商店分两页——**鱼饵**（今天到货的 6 种）和**饵盒**（存饵容量 + 出海装备位）。
 * 仓库和成就各自开一个窗口：它们是"看"的地方，不是"决定"的地方，
 * 挤在回港右栏里只会把商店往下顶。
 */
interface Deps {
  root: HTMLElement;
  economy: Economy;
  hud: Hud;
  time: { day: number; phase: DayPhase; clock: string; weather: Weather };
  onStart: () => void;
  onSell: (ids?: Set<number>) => void;
  /** 冰舱整舱存入仓库（不换钱） */
  onStore: (ids?: Set<number>) => void;
  onOpenHelp: () => void;
  /** 饵/装备变化后通知甲板与状态机 */
  onLures: () => void;
}

const WEATHER_CN: Record<Weather, string> = { clear: '晴', cloudy: '多云', rain: '阵雨' };

export class Screens {
  mode: 'home' | 'port' | 'tackle' | null = null;
  readonly warehouse: Warehouse;
  readonly achv: Achievements;
  private readonly about: HTMLElement;
  private readonly el: HTMLDivElement;
  private readonly home: HTMLElement;
  private readonly port: HTMLElement;
  private readonly tackle: HTMLElement;
  private resetArmed = -Infinity;
  private tab: 'lure' | 'box' = 'lure';
  private prevMode: 'home' | 'port' | null = null;

  constructor(private readonly deps: Deps) {
    const host = document.createElement('div');
    host.id = 'screens';
    host.hidden = true;
    host.innerHTML = `
      <section id="home-win" aria-label="码头">
        <button id="language" lang="en">English</button>
        <button id="home-mute" aria-pressed="false">静音</button>
        <div class="harbor-brand">
          <svg viewBox="0 0 90 64" fill="none" stroke="currentColor" stroke-width="4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M14 35L76 29L65 44Q44 39 26 46Z" fill="currentColor"/>
            <path d="M27 32L30 19H53L60 30M40 18V7l12 4-12 3M5 52Q16 57 34 51T65 49T85 45M26 60Q45 53 58 57"/>
            <path d="M63 14q5 -5 8 0q2 -6 9 -6" stroke-width="3"/>
          </svg>
          <div><h1>阿布的渔船</h1><span>ABU’S FISHING BOAT</span></div>
        </div>
        <div id="home-clock"></div>
        <nav class="sail-menu" aria-label="主菜单">
          <button id="home-start">出海<span aria-hidden="true">▶</span></button>
          <button id="home-book">鱼类图鉴<small id="book-count"></small></button>
          <button id="home-warehouse">仓库<small id="home-meta"></small></button>
          <button id="home-achv">成就<small id="home-stamp"></small></button>
        </nav>
        <div class="sail-tools"><button id="home-help">操作说明</button><button id="home-settings">设置</button><button id="home-about">关于</button></div>
        <dialog class="boat-book" id="preferences" aria-label="游戏设置">
          <div class="window"><div class="title-bar">游戏设置<div class="title-bar-controls"><button aria-label="Close"></button></div></div>
          <div class="window-body">
            <label>画面风格 <select id="deck-quality"><option value="classic">经典千禧年</option><option value="0.55">PS1 复古</option><option value="0.8">PS2 怀旧</option><option value="1">原生清晰</option></select></label>
            <label><input type="checkbox" id="show-fps"> 显示帧率</label>
            <hr><p>存档保存在当前浏览器。清档会同时删除进度和备份。</p>
            <button id="home-reset">清档</button>
          </div></div>
        </dialog>
      </section>

      <div class="window glass active screen-win screen-port" id="port-win" hidden>
        <div class="title-bar"><div class="title-bar-text">渔港</div><button id="port-warehouse">查看仓库 ›</button></div>
        <div class="window-body">
          <div class="port-grid">
            <section class="port-col" data-section>
              <h4 style="display:flex;align-items:center;gap:6px">冰舱 <span id="port-cap" class="port-dim">0/12</span><button id="sort-catch">挑选渔获</button></h4>
              <ul class="port-hold" id="port-hold"></ul>
              <div class="port-sum" id="port-sum">空舱</div>
              <div class="port-actions">
                <button id="port-store" class="port-wide">存入仓库</button>
                <button id="port-sell" class="port-wide">卸货结算</button>
              </div>
              <p class="port-store-line" id="port-store-line">仓库 0/48 条 · 展示栏 0/8</p>
            </section>
            <section class="port-col" data-section>
              <h4 class="port-sub-h" id="market-title">本时段行情</h4>
              <ul class="port-market" id="port-market"></ul>
              <div class="level-box">
                <div class="level-head"><b>捕鱼等级 <span id="level-num">Lv.1</span></b><span id="level-xp">0 / 80</span></div>
                <div class="level-bar"><i id="level-fill" style="width:0%"></i></div>
                <p class="level-note">每级略提稀有鱼与巨物概率，并把 <b>仓库容量 +8 条</b>；每 3 级再 +2 个展示格。</p>
              </div>
            </section>
            <section class="port-col" data-section>
              <div class="shop-tabs">
                <button data-tab="lure" id="tab-lure">鱼饵</button>
                <button data-tab="box" id="tab-box">饵盒</button>
              </div>
              <div class="shop-pane" id="shop-pane"></div>

            </section>
          </div>
        </div>
        <div class="status-bar">
          <p class="status-bar-field" id="port-money">现金 ¥0</p>
          <p class="status-bar-field" id="port-clock">06:30</p>
          <button id="port-achv">成就</button>
          <button id="port-home">回主页</button>
          <button id="port-close">出海</button>
        </div>
      </div>

      <div class="window glass active screen-win" id="tackle-win" hidden>
        <div class="title-bar">
          <div class="title-bar-text">饵盒 · 一次出海最多 ${EQUIP_MAX} 种</div>
          <div class="title-bar-controls"><button aria-label="Close" id="tackle-close"></button></div>
        </div>
        <div class="window-body">
          <div class="slot-strip" id="slot-strip"></div>
          <p class="tackle-hint" id="tackle-hint">点下面的饵装上/卸下；四个位置会跟着甲板上的饵盒一起变。</p>
          <select id="lure-sort" aria-label="鱼饵排序"><option>全部鱼饵</option><option>只看已装备</option><option>等口最快</option><option>大物优先</option><option>稀有优先</option><option>咬钩时间最长</option></select>
          <ul class="lure-grid" id="lure-grid"></ul>
          <div class="tackle-foot">
            <span id="tackle-count"></span>
          </div>
        </div>
      </div>

      <div class="window glass active screen-win about-win" id="about-win" hidden>
        <div class="title-bar">
          <div class="title-bar-text">关于 · 阿布的渔船</div>
          <div class="title-bar-controls"><button aria-label="Close" data-about-close></button></div>
        </div>
        <div class="window-body">
          <div class="about-hero">
            <p class="about-title">阿布的渔船</p>
            <p class="about-ver">v0.6 · 2026</p>
          </div>
          <ul class="about-list">
            <li><b>是什么</b><span>第一人称渔船钓鱼 + 轻经营。低多边形海面、千禧年海洋风菜单；纯前端、无账号，存档在浏览器本地。</span></li>
            <li><b>鱼</b><span>60 种真实中国近海与淡水鱼（大黄鱼、真鲷、石斑、带鱼、鲤鲫草鲢鳙、金枪鱼、翻车鲀等）。分类与学名取自 GBIF / WoRMS（CC BY 4.0），分布、习性、特征、食用为本项目自写；掉率向常见种倾斜（约七成），同种鱼可反复钓到，钓获卡与仓库详情能看到学名和科普。</span></li>
            <li><b>饵</b><span>12 类 × 24 规格 = 288 种。一次出海只能带 4 种，回港才换；海上点饵盒只是在这 4 只之间轮换。</span></li>
            <li><b>仓库</b><span>回港可「卸货结算」换钱，或「存入仓库」一条不卖留着。仓库能一键出售、多选打勾卖出，标本不卖；标本可花钱制作并摆上展示栏。容量随等级长：每级 +8 条，每 3 级 +2 格。</span></li>
            <li><b>一天</b><span>15 分钟。晨昏、日月沿固定弧线轮换，天气按晴 → 多云 → 阵雨走；阵雨天会压上低厚的灰云盖，雾更近、浪更碎，鱼口与鱼价也跟着变。</span></li>
            <li><b>挂机</b><span>右下角「回港」左边的「挂机」：自动抛竿、抬竿、收线。比手钓慢（等口 ×1.9、收线半速）、每竿约三成跑鱼、稀有鱼权重只有 0.35 倍；再点一下取下，回港自动停。</span></li>
            <li><b>技术</b><span>three.js · TypeScript · Vite。鱼种底表由 <code>tools/fetch-fish.mjs</code> 从 GBIF / WoRMS 生成（CC BY 4.0），鱼侧视图由 <code>tools/fish-tex.py</code> 生成 6 套花纹变体，音效由 WebAudio 合成。</span></li>
            <li><b>操作</b><span id="about-ops">左键蓄力抛竿，咬钩点一下，搏斗按住收线；右键拖动或 <kbd>A</kbd>/<kbd>D</kbd> 环视，手机两指拖视角；右下角的「挂机」可自动钓（更慢、更少稀有鱼）。</span></li>
            <li><b>许可</b><span>代码以 MIT 许可发布；游戏内鱼图与界面素材为本项目自制，详见仓库 README。</span></li>
          </ul>
        </div>
        <div class="status-bar">
          <p class="status-bar-field">上岸的鱼，都是自己钓的</p>
        </div>
      </div>
    `;
    deps.root.appendChild(host);
    this.el = host;
    this.home = host.querySelector('#home-win') as HTMLElement;
    this.port = host.querySelector('#port-win') as HTMLElement;
    this.resetPort = sections(this.port, ['冰舱卸货','行情与等级','渔具店']);
    this.tackle = host.querySelector('#tackle-win') as HTMLElement;
    this.about = host.querySelector('#about-win') as HTMLElement;

    // 主页脚下那行、关于里的操作一条，也是操作说明：手机上不能写"左键 / 右键"
    if (isTouch) {

      (host.querySelector('#about-ops') as HTMLElement).textContent =
        '按住屏幕蓄力、松手抛竿，咬钩点一下，搏斗按住收线；两指拖动环视；右下角的「挂机」可自动钓（更慢、更少稀有鱼）。';
    }

    /* 仓库 / 成就：两个独立窗口，挂在同一个 host 里。
     * 它们不接管 mode —— 从主页、回港都能开，关掉之后回到原来那一屏。 */
    this.warehouse = new Warehouse({
      host,
      economy: deps.economy,
      hud: deps.hud,
      // 仓库里卖鱼：HUD 现金/状态栏都得跟着变，回港面板也一样
      onSold: () => {
        deps.hud.updateHold(deps.economy.hold, deps.economy.capacity, deps.economy.money);
        if (this.mode === 'port' || this.mode === 'home') this.refresh();
      },
    });
    host.querySelector('#home-book')!.addEventListener('click', () => showBook(deps.economy));
    host.querySelector('#sort-catch')!.addEventListener('click', () => {
      if (deps.economy.hold.length) sortCatch(deps.economy, (ids, store) => {
        if (store) deps.onStore(ids);
        else deps.onSell(ids);
        this.refresh();
      });
      else deps.hud.toast('冰舱还是空的');
    });
    host.querySelector('#lure-sort')!.addEventListener('change', () => this.renderTackle());
    this.achv = new Achievements({ host, economy: deps.economy });

    const prefs = host.querySelector<HTMLDialogElement>('#preferences')!;
    host.querySelector('#home-settings')!.addEventListener('click', () => prefs.showModal());
    prefs.querySelector('button')!.onclick = () => prefs.close();
    const fps = prefs.querySelector<HTMLInputElement>('#show-fps')!;
    fps.onchange = () => deps.root.classList.toggle('show-fps',fps.checked);
    const menu = host.querySelector<HTMLElement>('.sail-menu')!;
    menu.onkeydown = e => {
      if (!['ArrowUp','ArrowDown'].includes(e.key)) return;
      e.preventDefault();
      const buttons = Array.from(menu.querySelectorAll('button'));
      const i = buttons.indexOf(e.target as HTMLButtonElement);
      buttons[(i + (e.key==='ArrowDown' ? 1 : -1) + buttons.length) % buttons.length].focus();
    };
    (host.querySelector('#home-start') as HTMLButtonElement).addEventListener('click', () => {
      this.close();
      deps.onStart();
    });
    (host.querySelector('#home-warehouse') as HTMLButtonElement).addEventListener('click', () => this.openWarehouse());
    (host.querySelector('#home-achv') as HTMLButtonElement).addEventListener('click', () => this.openAchievements());
    (host.querySelector('#port-warehouse') as HTMLButtonElement).addEventListener('click', () => this.openWarehouse());
    (host.querySelector('#port-achv') as HTMLButtonElement).addEventListener('click', () => this.openAchievements());
    (host.querySelector('#home-help') as HTMLButtonElement).addEventListener('click', () => deps.onOpenHelp());
    (host.querySelector('#home-about') as HTMLButtonElement).addEventListener('click', () => this.openAbout());
    for (const b of host.querySelectorAll('[data-about-close]')) {
      b.addEventListener('click', () => this.closeAbout());
    }
    (host.querySelector('#home-reset') as HTMLButtonElement).addEventListener('click', (e) => {
      const btn = e.currentTarget as HTMLButtonElement;
      const now = performance.now();
      if (now - this.resetArmed > 2600) {
        this.resetArmed = now;
        btn.textContent = '再点一次确认';
        window.setTimeout(() => {
          if (this.resetArmed === now) {
            this.resetArmed = -Infinity;
            btn.textContent = '清档';
          }
        }, 2600);
        return;
      }
      try {
        for (const k of ['abu-boat-save-v4-backup', 'abu-boat-save-v4', 'abu-boat-save-v3', 'abu-boat-save-v1', 'abu-boat-lure-v1']) {
          localStorage.removeItem(k);
        }
      } catch {
        /* 隐私模式：静默 */
      }
      location.reload();
    });

    (host.querySelector('#port-close') as HTMLButtonElement).addEventListener('click', () => this.close());
    (host.querySelector('#port-home') as HTMLButtonElement).addEventListener('click', () => this.showHome());
    (host.querySelector('#port-sell') as HTMLButtonElement).addEventListener('click', async () => {
      if (!deps.economy.hold.length) return;
      if (deps.economy.hold.some(f => ['珍稀','传说'].includes(f.rarity)) && !await confirmSale('冰舱含珍稀或传说鱼，确定整舱出售？')) return;
      deps.onSell();
      this.refresh();
    });
    (host.querySelector('#port-store') as HTMLButtonElement).addEventListener('click', () => {
      if (!deps.economy.hold.length) return;
      deps.onStore();
      this.refresh();
    });
    (host.querySelector('#port-win') as HTMLElement).addEventListener('click', (e) => {
      const buy = (e.target as HTMLElement).closest('button[data-lure]') as HTMLButtonElement | null;
      if (buy) {
        if (deps.economy.buyLure(buy.dataset.lure!)) {
          deps.onLures();
          deps.hud.toast('买下了，已放进饵盒');
        } else if (deps.economy.money < (lureById(buy.dataset.lure!)?.price ?? 0)) {
          deps.hud.toast('现金不够');
        } else {
          deps.hud.toast('饵盒已经存不下更多，先扩容量');
        }
        this.refresh();
        return;
      }
      const box = (e.target as HTMLElement).closest('button[data-box]') as HTMLButtonElement | null;
      if (box) {
        if (deps.economy.buyBoxSlot()) {
          deps.onLures();
          deps.hud.toast('饵盒扩容了');
        } else {
          deps.hud.toast('现金不够');
        }
        this.refresh();
        return;
      }
      const tab = (e.target as HTMLElement).closest('button[data-tab]') as HTMLButtonElement | null;
      if (tab) {
        this.tab = tab.dataset.tab as 'lure' | 'box';
        this.refresh();
      }
    });

    (host.querySelector('#tackle-close') as HTMLButtonElement).addEventListener('click', () => this.closeTackle());
    (host.querySelector('#tackle-win') as HTMLElement).addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest('button[data-equip]') as HTMLButtonElement | null;
      if (!b) return;
      if (deps.economy.toggleEquip(b.dataset.equip!)) {
        deps.onLures();
        this.renderTackle();
      } else {
        deps.hud.toast(deps.economy.equipped.length >= EQUIP_MAX ? '四个饵位都满了，先卸一只' : '至少留一只饵');
      }
    });
  }

  isOpen() {
    return this.mode !== null || this.warehouse.open || this.achv.open || this.aboutOpen;
  }

  /**
   * 开仓库 / 成就。
   *
   * 必须走这两个方法而不是直接调 warehouse.show()：`#screens` 这个外层容器
   * 在海上时是 hidden 的，只把里层窗口 unhide 会出现"点了没反应"。
   */
  openWarehouse() {
    this.el.hidden = false;
    this.deps.root.classList.add('modal');
    this.warehouse.show();
  }

  openAchievements() {
    this.el.hidden = false;
    this.deps.root.classList.add('modal');
    this.achv.show();
  }

  openAbout() {
    this.el.hidden = false;
    this.deps.root.classList.add('modal');
    this.about.hidden = false;
  }

  closeAbout() {
    this.about.hidden = true;
  }

  get aboutOpen() {
    return !this.about.hidden;
  }

  /** Esc：只关最上面那层，返回 true 表示"这一下被界面吃掉了" */
  escape(): boolean {
    if (this.aboutOpen) {
      this.closeAbout();
      return true;
    }
    if (this.warehouse.detailOpen) {
      this.warehouse.closeDetail();
      return true;
    }
    if (this.warehouse.open) {
      this.warehouse.close();
      return true;
    }
    if (this.achv.open) {
      this.achv.close();
      return true;
    }
    if (this.mode === 'tackle') {
      this.closeTackle();
      return true;
    }
    if (this.mode !== null) {
      this.close();
      return true;
    }
    return false;
  }

  private setOpen(v: boolean) {
    this.el.hidden = !v;
    this.deps.root.classList.toggle('modal', v);
  }

  showHome() {
    this.resetArmed = -Infinity;
    this.el.querySelector('#home-reset')!.textContent = '清档';
    this.mode = 'home';
    this.setOpen(true);
    this.home.hidden = false;
    this.port.hidden = true;
    this.tackle.hidden = true;
    this.refresh();
  }

  showPort() {
    this.mode = 'port';
    this.setOpen(true);
    this.home.hidden = true;
    this.resetPort();
    this.port.hidden = false;
    this.tackle.hidden = true;
    this.refresh();
  }

  /** 回港点饵盒：开面板调整装备（海上点饵盒只是轮换，见 deck.activate） */
  showTackle() {
    this.prevMode = this.mode === 'port' ? 'port' : null;
    this.mode = 'tackle';
    this.setOpen(true);
    this.home.hidden = true;
    this.port.hidden = true;
    this.tackle.hidden = false;
    this.renderTackle();
  }

  closeTackle() {
    this.tackle.hidden = true;
    if (this.prevMode === 'port') {
      this.prevMode = null;
      this.showPort();
      return;
    }
    this.prevMode = null;
    this.mode = null;
    this.setOpen(false);
  }

  close() {
    this.mode = null;
    this.warehouse.close();
    this.achv.close();
    this.closeAbout();
    this.setOpen(false);
    this.home.hidden = true;
    this.port.hidden = true;
    this.tackle.hidden = true;
  }

  /** 鱼种缩略图：Species 的贴图键是 `art`，列表项要的是 `base`，在这里对一次 */
  private thumb(sp: { art: string; hue: number; sat: number; bri: number }) {
    return fishThumbStyle({ base: sp.art, hue: sp.hue, sat: sp.sat, bri: sp.bri });
  }

  /* ---------------- 渲染 ---------------- */

  private resetPort: () => void;
  private clockLabel = '';
  syncClock() {
    const time = this.deps.time;
    const label = `第 ${time.day} 天　·　${time.clock}　${WEATHER_CN[time.weather]}`;
    if (this.clockLabel !== label) {
      this.home.querySelector('#home-clock')!.textContent = label;
      this.clockLabel = label;
    }
  }

  refresh() {
    const eco = this.deps.economy;
    const hold = eco.hold;
    const money = `¥${eco.money.toLocaleString('zh-CN')}`;
    const lv = levelFromXp(eco.xp);
    const q = (sel: string) => this.el.querySelector(sel) as HTMLElement;

    this.syncClock();
    q('#book-count').textContent = eco.stats.speciesCaught.length + ' / ' + SPECIES.length;
    q('#home-meta').textContent = eco.fishLog.length + ' / ' + eco.logCap;
    q('#home-stamp').textContent = eco.achievements.length + ' / ' + ACHIEVEMENTS.length;

    q('#port-cap').textContent = `${hold.length}/${eco.capacity}`;
    q('#port-money').textContent = `现金 ${money}`;
    q('#port-clock').textContent = `${this.deps.time.clock} · ${WEATHER_CN[this.deps.time.weather]}`;
    q('#level-num').textContent = `Lv.${lv.level}`;
    q('#level-xp').textContent = `${lv.into} / ${lv.need}`;
    q('#level-fill').style.width = `${Math.round((lv.into / lv.need) * 100)}%`;

    q('#port-hold').innerHTML = hold.length
      ? hold
          .map(
            (f) => `<li class="port-fish">
              <span class="port-dot" style="${fishThumbStyle(f)}"></span>
              <span class="port-fname">${f.name}<i>${f.grade} · ${f.lenCm.toFixed(0)}cm</i></span>
              <span class="port-fmass">${f.mass.toFixed(2)}kg</span>
              <span class="port-fval">¥${f.value}</span>
            </li>`,
          )
          .join('')
      : '<li class="port-empty">冰舱是空的，出海钓两条再回来。</li>';

    const total = hold.reduce((n, f) => n + f.value, 0);
    q('#port-sum').textContent = hold.length ? `${hold.length} 条 · 合计 ¥${total.toLocaleString('zh-CN')}` : '空舱';
    const sell = q('#port-sell') as HTMLButtonElement;
    (q('#sort-catch') as HTMLButtonElement).disabled = !hold.length;
    sell.disabled = hold.length === 0;
    sell.textContent = hold.length ? `卸货结算 ¥${total.toLocaleString('zh-CN')}` : '无货可卸';
    const store = q('#port-store') as HTMLButtonElement;
    const free = this.deps.economy.logFree;
    store.disabled = hold.length === 0 || free === 0;
    store.textContent = hold.length ? `存入仓库${free < hold.length ? `（余 ${free} 位）` : ''}` : '存入仓库';
    q('#port-store-line').textContent = `仓库 ${this.deps.economy.fishLog.length}/${this.deps.economy.logCap} 条 · 展示栏 ${this.deps.economy.specCount}/${this.deps.economy.shelfSlots} 格`;

    // 行情：这一时段最贵、且**现在真的会咬**的五种
    q('#market-title').textContent = `${this.deps.time.phase === 'night' ? '夜航' : this.deps.time.phase === 'dusk' ? '黄昏' : this.deps.time.phase === 'dawn' ? '清晨' : '白天'}行情`;
    const active = SPECIES.filter((s) => s.active.includes(this.deps.time.phase));
    const pool = (active.length > 40 ? active : SPECIES).slice(0, 600);
    // 每个科只取最贵的一条：不这样排序的话，前五条全是金枪鱼/龙趸，
    // 行情板读起来像"只有一种鱼"
    const byFamily = new Map<string, (typeof pool)[number]>();
    for (const s of [...pool].sort((a, b) => b.pricePerKg - a.pricePerKg)) {
      if (!byFamily.has(s.family)) byFamily.set(s.family, s);
      if (byFamily.size >= 5) break;
    }
    const market = [...byFamily.values()];
    q('#port-market').innerHTML = market
      .map(
        (s) => `<li><span class="mkt-thumb" style="${this.thumb(s)}"></span><span class="mkt-name">${s.name}</span><b>¥${s.pricePerKg}/kg</b></li>`,
      )
      .join('');

    q('#tab-lure').classList.toggle('on', this.tab === 'lure');
    q('#tab-box').classList.toggle('on', this.tab === 'box');
    if (this.tab === 'lure') this.renderLures();
    else this.renderBox();
  }

  private renderLures() {
    const eco = this.deps.economy;
    const stock = shopStock(this.deps.time.day, 6);
    const pane = this.el.querySelector('#shop-pane') as HTMLElement;
    pane.innerHTML = `
      <p class="shop-line">今日到货 · 饵盒 ${eco.ownedLures.length}/${eco.boxCap}</p>
      <ul class="lure-shop">
        ${stock
          .map((l) => {
            const owned = eco.ownsLure(l.id);
            const can = eco.money >= l.price && eco.ownedLures.length < eco.boxCap;
            return `<li class="lure-row">
              <span class="lure-chip" style="background:${l.color}"></span>
              <div class="lure-info">
                <p class="lure-name">${l.name}<span class="lure-tier">${l.tier}</span></p>
                <p class="lure-note">${l.note}</p>
                <p class="lure-stat">口 ${(1 / l.waitMul).toFixed(1)}× · 窗口 ${l.biteWindowMul.toFixed(1)}× · 大物 ${l.bigFishMul.toFixed(1)}× · 稀有 ${l.rareMul.toFixed(1)}×</p>
              </div>
              <button class="lure-buy" data-lure="${l.id}" ${owned || !can ? 'disabled' : ''}>
                ${owned ? '已有' : `¥${l.price}`}
              </button>
            </li>`;
          })
          .join('')}
      </ul>
      <p class="shop-note">每天换一批货。稀有饵更贵，但泳层与倍率能对上特定鱼群。</p>`;
  }

  private renderBox() {
    const eco = this.deps.economy;
    const cost = eco.boxCost();
    const pane = this.el.querySelector('#shop-pane') as HTMLElement;
    pane.innerHTML = `
      <div class="box-card">
        <p class="shop-line">饵盒存放容量 ${eco.ownedLures.length}/${eco.boxCap}</p>
        <p class="shop-note">一次出海只能带 ${EQUIP_MAX} 种。饵盒存得下，才买得到稀有饵。</p>
        <button class="port-wide" data-box="1" ${cost === null ? 'disabled' : ''}>
          ${cost === null ? '已最大容量' : `扩到 ${eco.boxCap + 8} 格 · ¥${cost.toLocaleString('zh-CN')}`}
        </button>
        <p class="shop-line">当前装备（${eco.equipped.length}/${EQUIP_MAX}）</p>
        <ul class="slot-list">
          ${eco
            .equippedLures()
            .map(
              (l) => `<li class="slot-row"><span class="lure-chip" style="background:${l.color}"></span>
              <span class="slot-name">${l.name}</span>
              <span class="slot-note">${l.tier} · 口 ${(1 / l.waitMul).toFixed(1)}×</span></li>`,
            )
            .join('')}
        </ul>
        <button class="port-wide" id="port-tackle">打开饵盒调整</button>
      </div>`;
    (pane.querySelector('#port-tackle') as HTMLButtonElement).addEventListener('click', () => {
      this.showTackle();
    });
  }

  private renderTackle() {
    const eco = this.deps.economy;
    const q = (sel: string) => this.el.querySelector(sel) as HTMLElement;
    const slots = [] as string[];
    for (let i = 0; i < EQUIP_MAX; i++) {
      const l = lureById(eco.equipped[i]);
      slots.push(
        l
          ? `<button class="slot" data-equip="${l.id}" title="卸下">
               <span class="lure-chip" style="background:${l.color}"></span>
               <b>${l.name}</b><i>${l.tier}</i>
             </button>`
          : `<div class="slot empty">空位</div>`,
      );
    }
    q('#slot-strip').innerHTML = slots.join('');
    q('#tackle-count').textContent = `饵盒 ${eco.ownedLures.length}/${eco.boxCap} · 装备 ${eco.equipped.length}/${EQUIP_MAX}`;
    const sort = (q('#lure-sort') as HTMLSelectElement).selectedIndex;
    const owned = LURES.filter(l => eco.ownsLure(l.id) && (sort !== 1 || eco.equipped.includes(l.id)));
    if (sort >= 2) {
      const key = (['waitMul','bigFishMul','rareMul','biteWindowMul'] as const)[sort - 2];
      owned.sort((a,b) => (a[key] - b[key]) * (sort === 2 ? 1 : -1));
    }
    q('#lure-grid').innerHTML = owned
      .map((l) => {
        const on = eco.equipped.includes(l.id);
        return `<li><button class="grid-lure ${on ? 'on' : ''}" data-equip="${l.id}">
          <span class="lure-chip" style="background:${l.color}"></span>
          <b>${l.name}</b><i>${l.tier} · ${sort === 4 ? "稀有 " + l.rareMul.toFixed(2) : sort === 5 ? "窗口 " + l.biteWindowMul.toFixed(2) : "口 " + (1/l.waitMul).toFixed(1)}× · 大物 ${l.bigFishMul.toFixed(1)}×</i>
        </button></li>`;
      })
      .join('');
    q('#tackle-hint').textContent =
      eco.ownedLures.length < 6
        ? '饵还不多：回港商店每天换一批货，买下来就会出现在这里。'
        : '点鱼饵装上/卸下；甲板上的饵盒会同步成这四个格子。';
  }
}
