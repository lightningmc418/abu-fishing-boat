import type { Economy, StoredFish } from '../game/economy';
import { SHELF_SLOTS, specimenCost } from '../game/economy';
import { ageText } from '../game/fishvalue';
import { speciesById } from '../fishing/species';
import { fishFilter, fishImg } from './fishimg';
import type { Hud } from './hud';

/**
 * 仓库：渔获台账 + 标本展示栏。
 *
 * 卖鱼只清冰舱，仓库不动（见 economy 的注释），所以这里是玩家唯一
 * 能看见"我一共钓过什么"的地方。三件事：
 *   1. 列表：每条鱼的图、体重/体长/鱼龄/规格、估价；点开看详情
 *   2. 详情窗：完整属性 + **做成标本**（花钱），或把标本取下来
 *   3. 展示栏：8 个格子，标本可以**拖动换位**，摆成自己的陈列柜
 *
 * 拖动用 HTML5 dnd 而不是鼠标坐标：格子是等宽的，换位语义比"自由摆放"
 * 更清楚，也不会出现标本叠在一起、移动端拖不动的问题。
 */
interface Deps {
  host: HTMLElement;
  economy: Economy;
  hud: Hud;
  onOpenChange?: () => void;
}

export class Warehouse {
  open = false;
  private readonly win: HTMLElement;
  private readonly detail: HTMLElement;
  private readonly listEl: HTMLElement;
  private readonly shelfEl: HTMLElement;
  private readonly countEl: HTMLElement;
  private readonly shelfCountEl: HTMLElement;
  private readonly statEl: HTMLElement;
  private readonly detailBody: HTMLElement;
  /** 当前详情窗里的鱼（null = 关着） */
  private picked: number | null = null;
  /** 详情窗是为展示栏打开的（显示"取下"而不是"做标本"） */
  private pickedSlot: number | null = null;
  private dragFrom: number | null = null;

  constructor(private readonly deps: Deps) {
    const wrap = document.createElement('div');
    wrap.innerHTML = `
      <div class="window glass active screen-win wh-win" id="warehouse-win" hidden>
        <div class="title-bar">
          <div class="title-bar-text">仓库 · 渔获与标本</div>
          <div class="title-bar-controls"><button aria-label="Close" data-close></button></div>
        </div>
        <div class="window-body">
          <div class="wh-grid">
            <section class="wh-col">
              <h4>渔获记录 <span id="wh-count" class="port-dim"></span></h4>
              <ul class="wh-list" id="wh-list"></ul>
            </section>
            <section class="wh-col wh-shelf-col">
              <h4>展示栏 <span id="wh-shelf-count" class="port-dim"></span></h4>
              <p class="wh-note">做好的标本摆在这里，可以拖动换位；点一件看详情。</p>
              <div class="wh-shelf" id="wh-shelf"></div>
              <p class="wh-note wh-note-dim">标本是用仓库里的鱼做的，不会占冰舱。</p>
            </section>
          </div>
        </div>
        <div class="status-bar">
          <p class="status-bar-field" id="wh-stat">—</p>
          <button data-close>合上仓库</button>
        </div>
      </div>

      <div class="window glass active screen-win wh-detail" id="wh-detail" hidden>
        <div class="title-bar">
          <div class="title-bar-text">渔获详情</div>
          <div class="title-bar-controls"><button aria-label="Close" id="wh-detail-close"></button></div>
        </div>
        <div class="window-body" id="wh-detail-body"></div>
      </div>
    `;
    deps.host.appendChild(wrap);
    this.win = wrap.querySelector('#warehouse-win') as HTMLElement;
    this.detail = wrap.querySelector('#wh-detail') as HTMLElement;
    this.listEl = wrap.querySelector('#wh-list') as HTMLElement;
    this.shelfEl = wrap.querySelector('#wh-shelf') as HTMLElement;
    this.countEl = wrap.querySelector('#wh-count') as HTMLElement;
    this.shelfCountEl = wrap.querySelector('#wh-shelf-count') as HTMLElement;
    this.statEl = wrap.querySelector('#wh-stat') as HTMLElement;
    this.detailBody = wrap.querySelector('#wh-detail-body') as HTMLElement;

    for (const b of this.win.querySelectorAll('[data-close]')) {
      b.addEventListener('click', () => this.close());
    }
    (wrap.querySelector('#wh-detail-close') as HTMLButtonElement).addEventListener('click', () => this.closeDetail());

    this.listEl.addEventListener('click', (e) => {
      const li = (e.target as HTMLElement).closest('li[data-uid]') as HTMLElement | null;
      if (!li) return;
      this.openDetail(Number(li.dataset.uid), null);
    });

    /* 展示栏：点开详情 + 拖动换位 */
    this.shelfEl.addEventListener('click', (e) => {
      const slot = (e.target as HTMLElement).closest('[data-slot]') as HTMLElement | null;
      if (!slot) return;
      const i = Number(slot.dataset.slot);
      const uid = this.deps.economy.shelf[i];
      if (uid === null || uid === undefined) {
        this.deps.hud.toast('空格子：在左边点一条鱼，做成标本');
        return;
      }
      this.openDetail(uid, i);
    });
    this.shelfEl.addEventListener('dragstart', (e) => {
      const slot = (e.target as HTMLElement).closest('[data-slot]') as HTMLElement | null;
      if (!slot) return;
      const i = Number(slot.dataset.slot);
      if (this.deps.economy.shelf[i] === null) {
        e.preventDefault();
        return;
      }
      this.dragFrom = i;
      slot.classList.add('dragging');
      e.dataTransfer?.setData('text/plain', String(i));
      if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
    });
    this.shelfEl.addEventListener('dragend', () => {
      this.dragFrom = null;
      for (const el of this.shelfEl.querySelectorAll('.dragging')) el.classList.remove('dragging');
    });
    this.shelfEl.addEventListener('dragover', (e) => {
      if (this.dragFrom === null) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
      const slot = (e.target as HTMLElement).closest('[data-slot]') as HTMLElement | null;
      for (const el of this.shelfEl.querySelectorAll('.drop')) el.classList.remove('drop');
      slot?.classList.add('drop');
    });
    this.shelfEl.addEventListener('dragleave', () => {
      for (const el of this.shelfEl.querySelectorAll('.drop')) el.classList.remove('drop');
    });
    this.shelfEl.addEventListener('drop', (e) => {
      e.preventDefault();
      const slot = (e.target as HTMLElement).closest('[data-slot]') as HTMLElement | null;
      const from = this.dragFrom ?? Number(e.dataTransfer?.getData('text/plain'));
      for (const el of this.shelfEl.querySelectorAll('.drop')) el.classList.remove('drop');
      this.dragFrom = null;
      if (!slot || from === null || Number.isNaN(from)) return;
      const to = Number(slot.dataset.slot);
      if (this.deps.economy.moveSpecimen(from, to)) {
        this.deps.hud.toast('换了个位置');
        this.render();
      }
    });

    // 详情窗里的按钮：做标本 / 取下 / 关闭（事件委托，重渲染不用重新绑）
    this.detailBody.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest('button[data-act]') as HTMLButtonElement | null;
      if (!btn) return;
      const eco = this.deps.economy;
      if (btn.dataset.act === 'make') {
        const uid = Number(btn.dataset.uid);
        const r = eco.makeSpecimen(uid);
        if (r.ok) {
          this.deps.hud.toast(`标本做好了 · ¥${r.cost.toLocaleString('zh-CN')}`);
          this.render();
          this.openDetail(uid, null);
        } else {
          this.deps.hud.toast(r.why);
        }
      } else if (btn.dataset.act === 'remove') {
        const slot = Number(btn.dataset.slot);
        if (eco.removeSpecimen(slot)) {
          this.deps.hud.toast('标本取下来了，鱼还在仓库里');
          this.closeDetail();
          this.render();
        }
      } else if (btn.dataset.act === 'sell') {
        this.deps.hud.toast('仓库是收藏，卖鱼在回港的冰舱里');
      }
    });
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
    this.closeDetail();
    this.deps.onOpenChange?.();
  }

  get detailOpen() {
    return !this.detail.hidden;
  }

  /** 无头验证：按仓库序号直接开一条鱼的详情 */
  debugPickIndex(i: number) {
    const f = this.deps.economy.fishLog[i];
    if (f) this.openDetail(f.uid, null);
    return f ? f.name : '';
  }

  closeDetail() {
    this.picked = null;
    this.pickedSlot = null;
    this.detail.hidden = true;
  }

  /* ---------------- 渲染 ---------------- */

  private render() {
    const eco = this.deps.economy;
    this.countEl.textContent = `${eco.fishLog.length}/${eco.logCap} 条`;
    this.shelfCountEl.textContent = `${eco.specCount}/${SHELF_SLOTS}`;
    this.statEl.textContent = `仓库 ${eco.fishLog.length} 条 · 标本 ${eco.specCount} 件 · 现金 ¥${eco.money.toLocaleString('zh-CN')}`;

    this.listEl.innerHTML = eco.fishLog.length
      ? eco.fishLog
          .map(
            (f) => `<li class="wh-row" data-uid="${f.uid}">
              <span class="wh-thumb" style="background-image:url(${fishImg(f)});filter:${fishFilter(f)}"></span>
              <span class="wh-main">
                <b>${f.name}</b>
                <i>${f.mass.toFixed(2)}kg · ${f.lenCm.toFixed(0)}cm · ${ageText(f.ageY)} · ${f.grade}</i>
              </span>
              ${f.spec ? '<span class="wh-badge">标本</span>' : ''}
              <span class="wh-val">¥${f.value}</span>
            </li>`,
          )
          .join('')
      : '<li class="wh-empty">仓库还是空的。钓上来的鱼都会记在这里，卖鱼不会清掉。</li>';

    const slots: string[] = [];
    for (let i = 0; i < SHELF_SLOTS; i++) {
      const uid = eco.shelf[i];
      const f = uid === null ? null : eco.fishLog.find((x) => x.uid === uid) ?? null;
      slots.push(
        f
          ? `<div class="wh-slot filled" data-slot="${i}" draggable="true" title="拖动换位 · 点击看详情">
               <span class="wh-spec-fish" style="background-image:url(${fishImg(f)});filter:${fishFilter(f)}"></span>
               <b>${f.name}</b>
               <i>${f.grade} · ${f.mass.toFixed(2)}kg</i>
             </div>`
          : `<div class="wh-slot" data-slot="${i}"><span class="wh-slot-empty">空位</span></div>`,
      );
    }
    // 两层：8 个格子 + 一条底座横档（css 画的木板）
    this.shelfEl.innerHTML = `<div class="wh-shelf-grid">${slots.join('')}</div><div class="wh-shelf-board"></div>`;
  }

  private openDetail(uid: number, slot: number | null) {
    const eco = this.deps.economy;
    const f = eco.fishLog.find((x) => x.uid === uid);
    if (!f) return;
    this.picked = uid;
    this.pickedSlot = slot;
    const sp = speciesById(f.id);
    const cost = specimenCost(f);
    const can = eco.canSpecimen(uid);
    const isSpec = !!f.spec;
    // 这一件现在摆在哪一格：详情可能是从列表点开的（slot 为 null），
    // 所以位置要从 shelf 反查，否则刚做好的标本会显示成"不能做、也不能取"
    const shelfSlot = slot !== null ? slot : eco.shelf.indexOf(uid);

    this.detailBody.innerHTML = `
      <div class="wh-hero">
        <span class="wh-hero-fish" style="background-image:url(${fishImg(f)});filter:${fishFilter(f)}"></span>
        <div class="wh-hero-text">
          <p class="wh-hero-name">${f.name}</p>
          <p class="wh-hero-sub">${sp ? `${sp.family} · ${sp.alias} · ${f.rarity}` : f.rarity}</p>
          <p class="wh-hero-tag ${f.grade === '特级' ? 'top' : ''}">${f.grade}${isSpec ? ' · 已制标本' : ''}</p>
        </div>
      </div>
      <ul class="wh-attrs">
        <li><span>体重</span><b>${f.mass.toFixed(2)} kg</b></li>
        <li><span>体长</span><b>${f.lenCm.toFixed(1)} cm</b></li>
        <li><span>鱼龄</span><b>${ageText(f.ageY)}</b></li>
        <li><span>单价</span><b>¥${sp?.pricePerKg ?? '—'}/kg</b></li>
        <li><span>估价</span><b>¥${f.value.toLocaleString('zh-CN')}</b></li>
        <li><span>编号</span><b>#${String(f.uid).padStart(4, '0')}</b></li>
      </ul>
      ${sp ? `<p class="wh-traits">${sp.traits.join(' · ')}</p>` : ''}
      <p class="wh-detail-note">${
        isSpec && shelfSlot >= 0
          ? `标本摆在展示栏第 ${shelfSlot + 1} 格，可以拖到任意一格；取下会回到"未做标本"，钱不退。`
          : isSpec
            ? '这件标本暂时不在展示栏上（先取下一件再摆）。'
            : `做成标本：¥${cost.toLocaleString('zh-CN')}。标本会出现在右边展示栏，能拖动摆位。`
      }</p>
      <div class="wh-detail-foot">
        ${
          isSpec && shelfSlot >= 0
            ? `<button data-act="remove" data-slot="${shelfSlot}">取下标本</button>`
            : `<button class="default" data-act="make" data-uid="${f.uid}" ${can.ok ? '' : 'disabled'}>${
                can.ok ? `制作标本 · ¥${cost.toLocaleString('zh-CN')}` : can.why
              }</button>`
        }
        <button data-act="close" id="wh-detail-ok">关闭</button>
      </div>
    `;
    this.detail.hidden = false;
    (this.detailBody.querySelector('#wh-detail-ok') as HTMLButtonElement | null)?.addEventListener('click', () =>
      this.closeDetail(),
    );
  }
}
