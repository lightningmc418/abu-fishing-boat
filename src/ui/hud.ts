import type { CatchInfo } from '../fishing/species';
import type { StoredFish } from '../game/economy';
import type { FishingSnapshot } from '../fishing/game';
import { fishFilter, fishImg } from './fishimg';
import { ageText } from '../game/fishvalue';

/**
 * HUD：7.css 的 Aero 窗口叠在 canvas 上。
 *
 * 三条原则：
 *   1. 只显示当前状态需要的东西——蓄力条和张力条不同时出现
 *   2. 张力条的颜色就是玩法信息：绿=可收线，红=快断了
 *   3. 所有数字每秒改几十次，只在变化时写 DOM，避免每帧重排
 */
export interface Hud {
  setFps: (v: number) => void;
  update: (s: FishingSnapshot) => void;
  showCatch: (info: CatchInfo, onClose: () => void) => void;
  hideCatch: () => void;
  toast: (msg: string) => void;
  updateHold: (hold: StoredFish[], capacity: number, money: number) => void;
  bindSell: (fn: () => void) => void;
  /** 甲板物件悬停提示：name 传 null 收起 */
  deckTip: (name: string | null, act?: string, x?: number, y?: number) => void;
  /** 时间 / 天气 / 等级写进状态栏 */
  setWorld: (w: { clock: string; weather: string; level: number; phase: string }) => void;
  /** 当前挂的饵写进状态栏：饵影响等口与抽鱼，玩家必须随时看得到 */
  setLure: (name: string) => void;
  /** 冷藏箱特写的说明条（null 收起） */
  setInspect: (text: string | null) => void;
  openHelp: () => void;
  /** 冰舱面板的挂机按钮状态（挂在「回港」右边） */
  setAuto: (on: boolean) => void;
  /** 点挂机按钮时回调（main 里开关 game.setAuto） */
  bindAuto: (fn: () => void) => void;
}

/**
 * 触屏设备：所有"左键 / 右键"的文案这里换一套。
 *
 * 判断不能只看宽度——横屏手机也是宽的，笔记本窗口缩窄了却是鼠标。
 * `pointer: coarse` + `hover: none` 才是"手指"的可靠特征；
 * `?touch=1` 是给无头自检用的开关（无头浏览器报的是 fine）。
 */
const isTouch =
  window.matchMedia('(pointer: coarse)').matches ||
  window.matchMedia('(hover: none)').matches ||
  new URLSearchParams(location.search).get('touch') === '1';

export { isTouch };

/** 底部一条：鼠标一套，手指一套 */
const TIP_MOUSE = ['左键：蓄力 / 抛竿 / 收线', '右键拖动：环视', '点甲板物件：互动'];
const TIP_TOUCH = ['按住屏幕：蓄力，松手抛竿', '两指拖动：环视', '点甲板物件：互动'];

export function createHud(): Hud {
  const root = document.getElementById('hud');
  if (!root) throw new Error('#hud not found');
  root.classList.toggle('touch', isTouch);

  root.innerHTML = `
    <div class="window glass active" id="hud-main">
      <div class="title-bar">
        <div class="title-bar-text">阿布的渔船</div>
        <div class="title-bar-controls">
          <button aria-label="Help" id="help-open">?</button>
        </div>
      </div>
      <div class="window-body">
        <p id="hud-prompt">按住左键蓄力，松手抛竿</p>

        <div class="hud-row" id="row-power" hidden>
          <span class="hud-label">蓄力</span>
          <div role="progressbar" id="bar-power"><div style="width:0%"></div></div>
        </div>

        <div class="hud-row" id="row-tension" hidden>
          <span class="hud-label">张力</span>
          <div role="progressbar" id="bar-tension"><div style="width:34%"></div></div>
        </div>

        <div class="hud-row" id="row-progress" hidden>
          <span class="hud-label">收线</span>
          <div role="progressbar" id="bar-progress"><div style="width:0%"></div></div>
        </div>
      </div>
      <div class="status-bar">
        <p class="status-bar-field" id="hud-lure">亮片</p>
        <p class="status-bar-field" id="hud-clock">06:30 · 晴</p>
        <p class="status-bar-field" id="hud-fps">-- fps</p>
      </div>
    </div>

    <div class="window glass active" id="hud-catch" hidden>
      <div class="title-bar">
        <div class="title-bar-text">上鱼</div>
        <div class="title-bar-controls">
          <button aria-label="Minimize" id="catch-hide" title="收起钓获卡" hidden></button>
          <button aria-label="Close" id="catch-close"></button>
        </div>
      </div>
      <div class="window-body">
        <div class="catch-head">
          <div class="catch-chip" id="catch-chip"></div>
          <div>
            <p class="catch-name" id="catch-name">—</p>
            <p class="catch-sub" id="catch-sub">—</p>
          </div>
        </div>
        <fieldset class="catch-traits">
          <legend>食材属性</legend>
          <ul id="catch-traits"></ul>
        </fieldset>
        <div class="catch-foot">
          <span class="catch-price" id="catch-price">¥ 0</span>
          <button id="catch-ok">收进冰舱</button>
        </div>
      </div>
    </div>

    <div class="window glass active" id="hud-hold">
      <div class="title-bar">
        <div class="title-bar-text">冰舱 <span id="hold-count">0/12</span></div>
        <div class="title-bar-controls">
          <button aria-label="Minimize" id="hold-hide" title="收起冰舱"></button>
        </div>
      </div>
      <div class="window-body">
        <div class="hold-money">
          <span class="hold-money-label">现金</span>
          <span id="hold-money">¥ 0</span>
        </div>
        <ul class="hold-list" id="hold-list"></ul>
        <div class="hold-actions">
          <button id="hold-sell">回港</button>
          <button id="hold-auto" title="自动挂机：慢、且容易跑鱼">挂机</button>
        </div>
      </div>
      <div class="status-bar">
        <p class="status-bar-field" id="hold-stat">空舱</p>
      </div>
    </div>

    <!-- 收起后的"任务栏按钮"：竖屏上冰舱正好压在船头，玩家要能一键收起来，
         也得能一键放回来——不然就再也点不到"回港"了 -->
    <button id="hold-tab" hidden>冰舱 <b id="hold-tab-count">0/12</b></button>

    <!-- 竖屏上钓获卡居中会挡画面，和冰舱一样能收起来：
         收起后左下角留一个还原标签，写字是为了知道收的是哪条鱼 -->
    <button id="catch-tab" hidden>上鱼 <b id="catch-tab-name">—</b></button>

    <div id="hud-toast"></div>

    <!-- 冷藏箱特写的说明条：一条压在海面下缘的窄玻璃 -->
    <div id="inspect-tip" hidden></div>

    <!-- 甲板物件的悬停提示：跟着指针走，不接事件 -->
    <div id="deck-tip"><b id="deck-tip-name"></b><span id="deck-tip-act"></span></div>

    <!-- 操作说明：塞进一个真正的 Aero 窗口，比一行 toc 更像"软件" -->
    <div class="window glass active" id="hud-help" hidden>
      <div class="title-bar">
        <div class="title-bar-text">操作与甲板</div>
        <div class="title-bar-controls">
          <button aria-label="Close" id="help-close"></button>
        </div>
      </div>
      <div class="window-body">
        <ul class="help-list">
          ${
            isTouch
              ? '<li><b>按住屏幕</b>：蓄力 → 松手抛竿；咬钩时点一下抬竿；搏斗时按住收线</li>' +
                '<li><b>两指拖动</b>：环视；右上角 <b>?</b> 随时再打开这张说明</li>'
              : '<li><b>左键</b>：蓄力 → 松手抛竿；咬钩时点一下抬竿；搏斗时按住收线</li>' +
                '<li><b>右键拖动</b>：环视，<b>A / D</b> 也能转，<b>H</b> 隐藏或恢复界面，<b>M</b> 静音，<b>Esc</b> 退出特写</li>'
          }
          <li><b>点甲板上的东西</b>：开浮子筐、放绳、抖网、冲水、换饵、查看冰舱。收音机循环切台，船灯可选自动、常亮或关闭。</li>
          <li><b>冰舱里的「挂机」</b>：在「回港」右边。点一下自动抛竿/抬竿/收线；慢（等口 ×1.9、收线半速）、约三成跑鱼、稀有鱼权重只有手钓的三分之一。再点一下取下</li>
          <li><b>饵盒</b>：海上点它只在<b>已装备的 4 只饵</b>之间轮换；换哪 4 只，要回港在商店的饵盒页配</li>
          <li><b>回港</b>：<b>卸货结算</b>换钱，或<b>整舱存入仓库</b>留着以后卖/做标本；商店买鱼饵、扩饵盒</li>
          <li><b>仓库</b>：一键出售、或多选打勾卖几条；点开一条能看体重/体长/鱼龄，也能花钱做成标本摆展示栏</li>
          <li><b>时间与天气</b>：一天 15 分钟，黄昏和雨天的鱼口、鱼价都不一样</li>
        </ul>
      </div>
      <div class="status-bar">
        <p class="status-bar-field">一天 15 分钟 · 出海带 4 只饵</p>
      </div>
    </div>

    <!-- 底部提示：用 7.css 的 .status-bar（和每个窗口最下面那条是同一种灰色分段），
         不再自定义玻璃胶囊——"第二个视觉体系"看着像贴上去的 -->
    <div id="hud-tip" class="status-bar"></div>
  `;

  const $ = <T extends HTMLElement>(sel: string) => root.querySelector(sel) as T;

  // 提示条：一段一个 field（7.css 的分段竖线），触屏换一套动词
  const tipEl = $('#hud-tip');
  tipEl.innerHTML = (isTouch ? TIP_TOUCH : TIP_MOUSE)
    .map((t) => `<p class="status-bar-field">${t}</p>`)
    .join('');

  const promptEl = $('#hud-prompt');
  if (isTouch) promptEl.textContent = '按住蓄力，松手抛竿';
  const rowPower = $('#row-power');
  const rowTension = $('#row-tension');
  const rowProgress = $('#row-progress');
  const barPower = $('#bar-power');
  const barTension = $('#bar-tension');
  const barProgress = $('#bar-progress');
  const powerFill = barPower.firstElementChild as HTMLElement;
  const tensionFill = barTension.firstElementChild as HTMLElement;
  const progressFill = barProgress.firstElementChild as HTMLElement;
  const fpsEl = $('#hud-fps');

  const catchWin = $('#hud-catch');
  const catchChip = $('#catch-chip');
  const catchName = $('#catch-name');
  const catchSub = $('#catch-sub');
  const catchTraits = $('#catch-traits');
  const catchPrice = $('#catch-price');
  const catchOk = $('#catch-ok') as HTMLButtonElement;
  const catchClose = $('#catch-close') as HTMLButtonElement;
  const catchHide = $('#catch-hide') as HTMLButtonElement;
  const catchTab = $('#catch-tab') as HTMLButtonElement;
  const catchTabName = $('#catch-tab-name');

  const holdCount = $('#hold-count');
  const holdMoney = $('#hold-money');
  const holdStat = $('#hold-stat');
  const holdList = $('#hold-list');
  const holdSell = $('#hold-sell') as HTMLButtonElement;
  const holdAuto = $('#hold-auto') as HTMLButtonElement;
  const holdWin = $('#hud-hold');
  const holdHide = $('#hold-hide') as HTMLButtonElement;
  const holdTab = $('#hold-tab') as HTMLButtonElement;
  const holdTabCount = $('#hold-tab-count');
  const inspectTip = $('#inspect-tip');
  let autoCb: (() => void) | null = null;
  holdAuto.addEventListener('click', (e) => {
    e.stopPropagation();
    autoCb?.();
  });

  const toastEl = $('#hud-toast');
  const deckTipEl = $('#deck-tip');
  const deckTipName = $('#deck-tip-name');
  const deckTipAct = $('#deck-tip-act');
  const clockEl = $('#hud-clock');
  const lureEl = $('#hud-lure');
  const helpWin = $('#hud-help');
  const helpOpen = $('#help-open') as HTMLButtonElement;
  const helpClose = $('#help-close') as HTMLButtonElement;
  helpOpen.addEventListener('click', () => {
    helpWin.hidden = !helpWin.hidden;
  });
  helpClose.addEventListener('click', () => {
    helpWin.hidden = true;
  });
  // Esc 关说明窗：这是网页里最自然的"退出"，否则只能再去点那个小叉
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !helpWin.hidden) helpWin.hidden = true;
  });

  let toastTimer = 0;
  let lastPrompt = '';
  let lastPhase = '';

  let sellCb: (() => void) | null = null;
  holdSell.addEventListener('click', () => sellCb?.());

  /* ---------------- 钓获卡片：摆放 + 竖屏收起 ----------------
   * 宽屏（>780px，桌面与横屏手机）上卡片不再压画面正中：
   * 贴到冰舱窗口正上方、右缘对齐；冰舱过高、上面放不下时退到它左侧。
   * 窄屏（竖屏手机）卡片仍居中——会挡视野，所以给一套和冰舱一样的
   * 「标题栏 — 收起 / 左下角标签还原」；收起只是藏起来，鱼还挂在钩上，
   * 点还原继续看，点「收进冰舱」或 × 才算收下这一竿。 */
  const narrowMq = window.matchMedia('(max-width: 780px)');
  let catchStowed = false;

  const setCatchStowed = (stowed: boolean) => {
    // 宽屏上卡片本来就不挡画面，不允许收成一个标签
    if (stowed && !narrowMq.matches) return;
    catchStowed = stowed;
    catchWin.classList.toggle('stow', stowed);
    catchTab.hidden = !stowed;
  };

  /** 把卡片摆到冰舱上方（宽屏）；窄屏交回 CSS 居中 */
  const placeCatch = () => {
    if (catchWin.hidden) return;
    if (narrowMq.matches) {
      catchWin.classList.remove('dock');
      catchWin.style.right = '';
      catchWin.style.bottom = '';
      return;
    }
    // 竖屏收起过、转成横屏时自动展开：横屏没有还原标签可用
    if (catchStowed) setCatchStowed(false);
    catchWin.classList.add('dock');
    const anchor = holdWin.classList.contains('stow') ? holdTab : holdWin;
    const r = anchor.getBoundingClientRect();
    const W = window.innerWidth;
    const H = window.innerHeight;
    const cardW = catchWin.offsetWidth || 300;
    const cardH = catchWin.offsetHeight || 200;
    const gap = 8;
    const edge = 14;
    // 优先：冰舱正上方，右缘对齐
    let right = Math.max(edge, W - r.right);
    let bottom = H - r.top + gap;
    if (H - bottom - cardH < edge) {
      // 上方放不下（矮横屏）：退到冰舱左侧、底边对齐
      right = W - r.left + gap;
      bottom = Math.max(edge, H - r.bottom);
      if (W - right - cardW < edge) right = Math.max(edge, W - cardW - edge);
    }
    catchWin.style.right = `${Math.round(right)}px`;
    catchWin.style.bottom = `${Math.round(bottom)}px`;
  };

  const syncCatchChrome = () => {
    catchHide.hidden = !narrowMq.matches;
    if (!narrowMq.matches) setCatchStowed(false);
    placeCatch();
  };

  catchHide.addEventListener('click', () => setCatchStowed(true));
  catchTab.addEventListener('click', () => setCatchStowed(false));
  window.addEventListener('resize', syncCatchChrome);
  narrowMq.addEventListener('change', syncCatchChrome);

  /* 冰舱收起 / 放回。
   * 竖屏上它正好压在船头（右下 186px 宽），挡着甲板物件；
   * 收起后留一个"任务栏按钮"在同一个角上，否则连"回港"都点不到了。
   * 状态只在这次会话里：刷新就恢复，免得玩家忘了自己收过什么。 */
  const setHoldStowed = (stowed: boolean) => {
    holdWin.classList.toggle('stow', stowed);
    holdTab.hidden = !stowed;
    placeCatch();
  };
  holdHide.addEventListener('click', () => setHoldStowed(true));
  holdTab.addEventListener('click', () => setHoldStowed(false));
  // ?holdhide=1：截图/自检时直接看收起态
  if (new URLSearchParams(location.search).get('holdhide') === '1') setHoldStowed(true);
  syncCatchChrome();

  let holdSig = '';
  let onCloseCb: (() => void) | null = null;
  /** 把卡片连同收起标签一起收干净（关卡片、结算、?demo 都走这里） */
  const hideCatchView = () => {
    catchWin.hidden = true;
    catchStowed = false;
    catchWin.classList.remove('stow', 'dock');
    catchWin.style.right = '';
    catchWin.style.bottom = '';
    catchTab.hidden = true;
  };
  const close = () => {
    hideCatchView();
    onCloseCb?.();
    onCloseCb = null;
  };
  catchOk.addEventListener('click', close);
  catchClose.addEventListener('click', close);

  return {
    setFps(v: number) {
      fpsEl.textContent = `${Math.round(v)} fps`;
    },
    update(s: FishingSnapshot) {
      // 手机上"左键"是不存在的：同一句提示换成"按住屏幕"
      const text = isTouch ? s.prompt.replace('按住左键', '按住屏幕') : s.prompt;
      if (text !== lastPrompt) {
        promptEl.textContent = text;
        lastPrompt = text;
      }
      if (s.phase !== lastPhase) {
        lastPhase = s.phase;
        rowPower.hidden = !(s.phase === 'charging' || s.phase === 'casting');
        rowTension.hidden = s.phase !== 'fight';
        rowProgress.hidden = s.phase !== 'fight';
      }

      if (!rowPower.hidden) powerFill.style.width = `${Math.round(s.power * 100)}%`;

      if (s.phase === 'fight') {
        tensionFill.style.width = `${Math.round(s.tension * 100)}%`;
        progressFill.style.width = `${Math.round(s.progress * 100)}%`;
        // 直接写 fill 的背景色：7.css 的 fill 上叠了多层渐变，
        // 只改 CSS 变量时颜色会被渐变盖住。
        // 三个颜色全部取自 7.css 自己的调色板，和进度条的绿保持一致：
        //   绿 #0bd82c = 可收线 / 红 #ef0000 = 断线临界 / 黄 #e6df1b = 张力过低空转
        const color = s.danger ? '#ef0000' : s.inBand ? '#0bd82c' : '#e6df1b';
        tensionFill.style.backgroundColor = color;
      }
    },

    showCatch(info: CatchInfo, onClose: () => void) {
      // 卡片图标：生成图抠出的鱼侧影（public/fish/{id}.png）。
      // 之前是 canvas 画的鱼形色块，形状和鳞片都是算出来的，
      // 和甲板上那条 3D 鱼、和真实的鱼种都对不上；换成生成图之后，
      // 玩家看到的就是"这条鱼长什么样"。
      // 60 种真实鱼也没有一种一张照片：8 张侧视图底图 × 6 套花纹变体，
      // 再用该种的 hue/sat/bri 染色。走 fishimg 统一入口，和冰舱/仓库/行情同一张图
      const sp = info.species;
      catchChip.style.backgroundImage = `url(${fishImg({ base: sp.art, hue: sp.hue })})`;
      catchChip.style.backgroundSize = 'contain';
      catchChip.style.backgroundRepeat = 'no-repeat';
      catchChip.style.backgroundPosition = 'center';
      catchChip.style.filter = fishFilter({ base: sp.art, hue: sp.hue, sat: sp.sat, bri: sp.bri });
      // 名字后面只带第一个别名（底表里别名是"黄鱼、黄花鱼"这种串），少占一行
      catchName.textContent = `${sp.name}（${sp.alias.split('、')[0]}）`;
      catchSub.textContent = `${sp.rarity} · ${info.mass.toFixed(2)} kg · ${sp.pricePerKg} 元/kg`;
      // 属性：学名 + 规格三项（这条鱼自己的属性）在前，后面是鱼种的标签
      catchTraits.innerHTML = [
        sp.latin ? `<li><b>学名</b> <i>${sp.latin}</i></li>` : '',
        `<li><b>体长</b> ${info.lenCm.toFixed(0)} cm</li>`,
        `<li><b>鱼龄</b> ${ageText(info.ageY)}</li>`,
        `<li><b>规格</b> ${info.grade}</li>`,
        ...sp.traits.map((t) => `<li>${t}</li>`),
      ].join('');
      catchPrice.textContent = `¥ ${info.value.toLocaleString('zh-CN')}`;
      catchTabName.textContent = sp.name;
      catchWin.hidden = false;
      setCatchStowed(false);
      onCloseCb = onClose;
      placeCatch();
      // 字体/图加载完高度可能变一点，下一帧再对一次位置
      window.requestAnimationFrame(placeCatch);
    },

    hideCatch() {
      hideCatchView();
      onCloseCb = null;
    },

    updateHold(hold, capacity, money) {
      holdMoney.textContent = `¥ ${money.toLocaleString('zh-CN')}`;
      holdCount.textContent = `${hold.length}/${capacity}`;
      holdCount.classList.toggle('full', hold.length >= capacity);
      holdTabCount.textContent = `${hold.length}/${capacity}`;
      // 空舱也要能进港：商店里的升级不看鱼舱满不满
      holdSell.disabled = false;
      // 状态栏放"均价"：卸货前最想知道的就是这批鱼值不值，
      // 总价在按钮上、均价在状态栏，两个数一起才够判断
      if (hold.length) {
        const mass = hold.reduce((n, f) => n + f.mass, 0);
        const value = hold.reduce((n, f) => n + f.value, 0);
        holdStat.textContent = `均价 ¥ ${Math.round(value / Math.max(0.01, mass))}/kg`;
      } else {
        holdStat.textContent = '空舱';
      }
      holdSell.textContent = hold.length ? `回港 · 卸货 / 存货` : '回港 · 商店';

      // 列表只在内容变化时重建：这段 DOM 每帧重排会拖慢主循环
      const sig = hold.map((f) => `${f.id}${f.mass.toFixed(2)}`).join('|');
      if (sig !== holdSig) {
        holdSig = sig;
        if (!hold.length) {
          holdList.innerHTML = '<li class="hold-empty">空舱，去钓一条</li>';
        } else {
          holdList.innerHTML = hold
            .map(
              (f) => `<li class="hold-item">
                <span class="hold-chip" style="background-image:url(${fishImg(f)});filter:${fishFilter(f)}"></span>
                <span class="hold-name">${f.name}</span>
                <span class="hold-mass">${f.mass.toFixed(2)}kg</span>
                <span class="hold-val">¥${f.value}</span>
              </li>`,
            )
            .join('');
        }
      }
      // 冰舱高度跟着列表变，贴在它上方的卡片要跟着挪
      placeCatch();
    },

    bindSell(fn: () => void) {
      sellCb = fn;
    },

    toast(msg: string) {
      toastEl.textContent = msg;
      toastEl.classList.add('show');
      window.clearTimeout(toastTimer);
      toastTimer = window.setTimeout(() => toastEl.classList.remove('show'), 1900);
    },

    deckTip(name, act = '', x = 0, y = 0) {
      if (!name) {
        deckTipEl.classList.remove('show');
        return;
      }
      deckTipName.textContent = name;
      deckTipAct.textContent = act;
      // 贴边时翻到指针左侧，免得提示被窗口边缘裁掉
      const w = 176;
      const left = x + 16 + w > window.innerWidth ? x - 16 - w : x + 16;
      deckTipEl.style.transform = `translate(${Math.round(left)}px, ${Math.round(y - 34)}px)`;
      deckTipEl.classList.add('show');
    },

    setWorld(w) {
      const text = `${w.clock} · ${w.weather} · Lv.${w.level}`;
      if (clockEl.textContent !== text) clockEl.textContent = text;
      clockEl.classList.toggle('night', w.phase === 'night');
    },

    setLure(name: string) {
      lureEl.textContent = name;
    },

    setInspect(text: string | null) {
      root.classList.toggle('inspect', text !== null);
      if (text === null) {
        inspectTip.hidden = true;
        return;
      }
      inspectTip.textContent = text;
      inspectTip.hidden = false;
    },

    setAuto(on: boolean) {
      if (holdAuto.classList.contains('on') !== on) {
        holdAuto.classList.toggle('on', on);
        holdAuto.textContent = on ? '挂机中' : '挂机';
        holdAuto.title = on ? '挂机中：点一下取下' : '自动挂机：慢、且容易跑鱼';
      }
    },
    bindAuto(fn: () => void) {
      autoCb = fn;
    },
    openHelp() {
      helpWin.hidden = false;
    },
  };
}
