import { sections, confirmSale } from './harbor';
import type { Economy, StoredFish } from '../game/economy';
import { specimenCost } from '../game/economy';
import { ageText } from '../game/fishvalue';
import { speciesById } from '../fishing/species';
import { fishFilter, fishImg } from './fishimg';
import type { Hud } from './hud';

/**
 * 仓库：库存 + 标本展示栏。
 *
 * 仓库是**真的库存**：回港点「存入仓库」才进来，卖出就少一条。
 * 四件事：
 *   1. 列表：每条鱼的图、体重/体长/鱼龄/规格、估价；点开看详情
 *   2. 卖：**一键出售**（所有没做标本的）、**多选**打勾后卖出选中、
 *      或者点开一条单独卖
 *   3. 详情窗：完整属性 + 做成标本（花钱）/ 取下标本
 *   4. 展示栏：格数随等级长，标本可以拖动换位，摆成自己的陈列柜
 *
 * 拖动用 HTML5 dnd 而不是鼠标坐标：格子是等宽的，换位语义比"自由摆放"
 * 更清楚，也不会出现标本叠在一起、移动端拖不动的问题。
 */
interface Deps {
  host: HTMLElement;
  economy: Economy;
  hud: Hud;
  onOpenChange?: () => void;
  /** 仓库卖鱼之后：刷新状态栏/主页上的现金 */
  onSold?: () => void;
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
  private readonly toolsEl: HTMLElement;
  /** 当前详情窗里的鱼（null = 关着） */
  private picked: number | null = null;
  /** 详情窗是为展示栏打开的（显示"取下"而不是"做标本"） */
  private pickedSlot: number | null = null;
  private dragFrom: number | null = null;
  /** 多选模式 + 已勾选的 uid */
  private picking = false;
  private marks = new Set<number>();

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
            <section class="wh-col" data-section>
              <h4>渔获记录 <span id="wh-count" class="port-dim"></span></h4>
              <div class="wh-tools" id="wh-tools">
                <button id="wh-pick">多选</button>
                <button id="wh-sell-sel" hidden>卖出选中</button>
                <button id="wh-sell-all">一键出售</button>
              </div>
              <ul class="wh-list" id="wh-list"></ul>
            </section>
            <section class="wh-col wh-shelf-col" data-section>
              <h4>展示栏 <span id="wh-shelf-count" class="port-dim"></span></h4>
              <p class="wh-note">做好的标本摆在这里，可以拖动换位；点一件看详情。</p>
              <div class="wh-shelf" id="wh-shelf"></div>
              <p class="wh-note wh-note-dim">标本是用仓库里的鱼做的，不会占冰舱。</p>
            </section>
          </div>
        </div>
        <div class="status-bar">
          <p class="status-bar-field" id="wh-stat">—</p>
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
    this.resetView = sections(this.win, ['渔获管理','标本展示']);
    this.detail = wrap.querySelector('#wh-detail') as HTMLElement;
    this.listEl = wrap.querySelector('#wh-list') as HTMLElement;
    this.shelfEl = wrap.querySelector('#wh-shelf') as HTMLElement;
    this.countEl = wrap.querySelector('#wh-count') as HTMLElement;
    this.shelfCountEl = wrap.querySelector('#wh-shelf-count') as HTMLElement;
    this.statEl = wrap.querySelector('#wh-stat') as HTMLElement;
    this.detailBody = wrap.querySelector('#wh-detail-body') as HTMLElement;
    this.toolsEl = wrap.querySelector('#wh-tools') as HTMLElement;

    for (const b of this.win.querySelectorAll('[data-close]')) {
      b.addEventListener('click', () => this.close());
    }
    (wrap.querySelector('#wh-detail-close') as HTMLButtonElement).addEventListener('click', () => this.closeDetail());

    /* 工具栏：多选 / 卖出选中 / 一键出售 */
    this.toolsEl.addEventListener('click', async (e) => {
      const btn = (e.target as HTMLElement).closest('button') as HTMLButtonElement | null;
      if (!btn) return;
      const eco = this.deps.economy;
      if (btn.id === 'wh-pick') {
        this.picking = !this.picking;
        this.marks.clear();
        this.render();
      } else if (btn.id === 'wh-sell-sel') {
        if (!this.marks.size) return;
        const r = eco.sellStored([...this.marks]);
        this.marks.clear();
        this.picking = false;
        this.render();
        if (r.count) {
          this.deps.hud.toast(`卖出 ${r.count} 条 · ¥${r.total.toLocaleString('zh-CN')}`);
          this.deps.onSold?.();
        }
      } else if (btn.id === 'wh-sell-all') {
        if (!await confirmSale('出售所有未锁定、未制成标本的渔获？')) return;
        const r = eco.sellAllStored();
        this.marks.clear();
        this.render();
        if (r.count) {
          this.deps.hud.toast(`一键出售 ${r.count} 条 · ¥${r.total.toLocaleString('zh-CN')}`);
          this.deps.onSold?.();
        } else {
          this.deps.hud.toast(eco.fishLog.length ? '剩下的都是标本，不卖' : '仓库是空的');
        }
      }
    });

    this.listEl.addEventListener('click', (e) => {
      const li = (e.target as HTMLElement).closest('li[data-uid]') as HTMLElement | null;
      if (!li) return;
      const uid = Number(li.dataset.uid);
      if (this.picking) {
        const f = this.deps.economy.fishLog.find((x) => x.uid === uid);
        if (f?.spec || f?.locked) {
          this.deps.hud.toast(f.locked ? '已锁定，先在详情解锁' : '标本不卖，先取下');
          return;
        }
        if (this.marks.has(uid)) this.marks.delete(uid);
        else this.marks.add(uid);
        this.render();
        return;
      }
      this.openDetail(uid, null);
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
      if (btn.dataset.act === 'lock') {
        const f = eco.fishLog.find(item => item.uid === Number(btn.dataset.uid));
        if (!f) return;
        f.locked = !f.locked;
        this.marks.delete(f.uid);
        eco.save();
        this.render();
        this.openDetail(f.uid, null);
      } else if (btn.dataset.act === 'make') {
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
        const uid = Number(btn.dataset.uid);
        const r = eco.sellStored([uid]);
        if (r.count) {
          this.deps.hud.toast(`卖出 1 条 · ¥${r.total.toLocaleString('zh-CN')}`);
          this.closeDetail();
          this.render();
          this.deps.onSold?.();
        } else {
          this.deps.hud.toast('标本不卖，先取下');
        }
      }
    });
  }

  private resetView: () => void;
  show() {
    this.resetView();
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
    this.shelfCountEl.textContent = `${eco.specCount}/${eco.shelfSlots}`;
    this.statEl.textContent = `仓库 ${eco.fishLog.length}/${eco.logCap} 条 · 标本 ${eco.specCount} 件 · 现金 ¥${eco.money.toLocaleString('zh-CN')}`;

    // 多选时列表里出现勾选框；已经卖不掉的（标本）点不动，直接在这里挡
    const sellable = eco.fishLog.filter((f) => !f.spec && !f.locked);
    const sellAllSum = sellable.reduce((n, f) => n + f.value, 0);
    const pickedSum = eco.fishLog.reduce((n, f) => (this.marks.has(f.uid) && !f.spec && !f.locked ? n + f.value : n), 0);
    const pickBtn = this.toolsEl.querySelector('#wh-pick') as HTMLButtonElement;
    const selBtn = this.toolsEl.querySelector('#wh-sell-sel') as HTMLButtonElement;
    const allBtn = this.toolsEl.querySelector('#wh-sell-all') as HTMLButtonElement;
    pickBtn.textContent = this.picking ? '退出多选' : '多选';
    pickBtn.classList.toggle('default', this.picking);
    selBtn.hidden = !this.picking;
    selBtn.disabled = this.marks.size === 0;
    selBtn.textContent = this.marks.size
      ? `卖出选中 ${this.marks.size} 条 · ¥${pickedSum.toLocaleString('zh-CN')}`
      : '卖出选中';
    allBtn.hidden = this.picking;
    allBtn.disabled = sellable.length === 0;
    allBtn.textContent = sellable.length ? `一键出售 ¥${sellAllSum.toLocaleString('zh-CN')}` : '一键出售';

    this.listEl.classList.toggle('picking', this.picking);
    this.listEl.innerHTML = eco.fishLog.length
      ? eco.fishLog
          .map(
            (f) => `<li class="wh-row${this.marks.has(f.uid) ? ' picked' : ''}${f.spec ? ' is-spec' : ''}" data-uid="${f.uid}">
              ${this.picking ? `<span class="wh-check${this.marks.has(f.uid) ? ' on' : ''}">${f.spec ? '—' : ''}</span>` : ''}
              <span class="wh-thumb" style="background-image:url(${fishImg(f)});filter:${fishFilter(f)}"></span>
              <span class="wh-main">
                <b>${f.name}</b>
                <i>${f.mass.toFixed(2)}kg · ${f.lenCm.toFixed(0)}cm · ${ageText(f.ageY)} · ${f.grade}</i>
              </span>
              ${f.locked ? '<span class="wh-badge">锁</span>' : f.spec ? '<span class="wh-badge">标本</span>' : ''}
              <span class="wh-val">¥${f.value}</span>
            </li>`,
          )
          .join('')
      : '<li class="wh-empty">仓库还是空的。回港时点「存入仓库」，钓到的鱼才会留在这里。</li>';

    const slots: string[] = [];
    for (let i = 0; i < eco.shelfSlots; i++) {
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
          <p class="wh-hero-sub">${sp ? `${sp.family} · ${sp.alias.split('、')[0]} · ${f.rarity}` : f.rarity}</p>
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
      ${
        sp
          ? `<p class="wh-latin"><i>${sp.latin}</i>${sp.order ? ` · ${sp.order} · ${sp.family}` : ''}</p>
      <p class="wh-traits">${sp.traits.join(' · ')}</p>
      <dl class="wh-sci">
        <div><dt>特征</dt><dd>${sp.feature}</dd></div>
        <div><dt>习性</dt><dd>${sp.habit}</dd></div>
        <div><dt>分布</dt><dd>${sp.distribution}</dd></div>
        <div><dt>食用</dt><dd>${sp.use}</dd></div>
      </dl>`
          : ''
      }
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
        <button data-act="lock" data-uid="${f.uid}">${f.locked ? "解锁" : "锁定"}</button>
        <button data-act="sell" data-uid="${f.uid}" ${isSpec || f.locked ? 'disabled' : ''}>${
          isSpec ? '标本不卖' : `卖出这条 · ¥${f.value.toLocaleString('zh-CN')}`
        }</button>
      </div>
    `;
    this.detail.hidden = false;
  }
}
