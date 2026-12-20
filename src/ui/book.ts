import { confirmSale } from './harbor';
import * as THREE from 'three';
import {createFish} from '../fish/fish';
import type { Economy } from '../game/economy';
import { SPECIES } from '../fishing/species';
import { fishFilter, fishImg } from './fishimg';

function panel(title: string, content: string) {
  const dialog = document.createElement('dialog');
  dialog.className = 'boat-book';
  dialog.setAttribute('aria-label', title);
  dialog.innerHTML = `<div class="window glass active"><div class="title-bar">
    <div class="title-bar-text">${title}</div><div class="title-bar-controls"><button aria-label="Close"></button></div>
    </div><div class="window-body">${content}</div></div>`;
  dialog.querySelector('button')!.onclick = () => dialog.close();
  dialog.onclose = () => dialog.remove();
  document.body.append(dialog);
  dialog.showModal();
  return dialog;
}

export function showBook(eco: Economy) {
  const seen = new Set(eco.stats.speciesCaught);
  const dialog = panel('阿布的鱼类图鉴', `
    <div class="book-tools"><b>已发现 ${seen.size} / ${SPECIES.length}</b>
    <select aria-label="筛选图鉴">${['全部','已发现','未发现','常见','少见','稀有','珍稀','传说'].map(t => '<option value="'+t+'">'+t+'</option>').join('')}</select></div>
    <article aria-live="polite"></article><div class="book-list"></div>
    <small>出售后，图鉴仍保留每种鱼的纪录。</small>`);
  const filter = dialog.querySelector('select')!;
  const list = dialog.querySelector<HTMLElement>('.book-list')!;
  const info = dialog.querySelector('article')!;
  let viewer: THREE.WebGLRenderer | undefined;
  let fish: THREE.Group | undefined;
  let frame = 0;
  function clearFish() {
    cancelAnimationFrame(frame);
    fish?.traverse(o=>{
      if(o instanceof THREE.Mesh) {
        o.geometry.dispose();
        o.material.dispose();
      }
    });
    fish=undefined;
    viewer?.domElement.remove();
  }
  dialog.addEventListener('close',()=>{
    clearFish();
    viewer?.dispose();
    viewer?.forceContextLoss();
  });
  function preview(s: typeof SPECIES[number]) {
    viewer ??= new THREE.WebGLRenderer({alpha:true,antialias:true});
    const canvas=viewer.domElement;
    canvas.style.cssText='display:block;width:100%;height:125px;cursor:grab;touch-action:none;background:linear-gradient(#c8ebff,#83bfdb)';
    canvas.title='拖动旋转';
    info.prepend(canvas);
    const width=canvas.clientWidth || 280;
    viewer.setSize(width,125,false);
    const camera=new THREE.PerspectiveCamera(38,width/125,0.01,10);
    camera.position.z=1.12;
    const scene=new THREE.Scene();
    const sun=new THREE.DirectionalLight(0xffffff,2.1);
    sun.position.set(1,3,4);
    const model=createFish({species:s.art,length:1,girth:0.36,width:0.18,tint:s.color,fin:new THREE.Color(s.fin).getHex()});
    fish=model;
    scene.add(model,sun,new THREE.HemisphereLight(0xffffff,0xadcce9,1.85));
    canvas.onpointerdown=e=>canvas.setPointerCapture(e.pointerId);
    canvas.onpointermove=e=>{
      if(!canvas.hasPointerCapture(e.pointerId))return;
      model.rotation.y+=e.movementX*0.022;
      model.rotation.x+=e.movementY*0.022;
    };
    const tail=model.getObjectByName('caudal');
    function draw() {
      if(tail)tail.rotation.y=Math.sin(performance.now()*0.005)*0.22;
      viewer!.render(scene,camera);
      frame=requestAnimationFrame(draw);
    }
    draw();
  }
  function render() {
    clearFish();
    const group = SPECIES.filter(s => filter.selectedIndex === 0 || s.rarity === filter.value ||
      (filter.selectedIndex === 1 && seen.has(s.id)) || (filter.selectedIndex === 2 && !seen.has(s.id)));
    list.replaceChildren();
    info.textContent = group.length ? '选择一条鱼查看资料。' : '暂无符合条件的鱼。';
    for (const s of group) {
      const known = seen.has(s.id);
      const art = {...s, base: s.art};
      const btn = document.createElement('button');
      btn.innerHTML = `<small>No. ${String(SPECIES.indexOf(s)+1).padStart(2,"0")}</small><img alt="" src="${fishImg(art)}" style="filter:${known ? fishFilter(art) : 'brightness(0) opacity(.32)'}">${known ? s.name : '未发现'}`;
      btn.onclick = () => {
        clearFish();
        list.querySelector('[aria-pressed]')?.removeAttribute('aria-pressed');
        btn.setAttribute('aria-pressed','true');
        const r = eco.stats.records[s.id];
        info.innerHTML = known ? `<b>${s.name} · ${s.rarity}</b>　<i>${s.latin}</i><br>${s.habit}<br>${s.feature}<br>
          ${r ? '钓获 ' + r.count + ' 条 · 最重 ' + r.mass.toFixed(2) + ' kg · 最长 ' + r.length.toFixed(1) + ' cm' : '已收录，等待新纪录'}`
          : '尚未发现 · ' + s.rarity + '。首次钓获后解锁资料。';
        if(known) preview(s);
      };
      list.append(btn);
    }
    list.scrollTop = 0;
  }
  filter.onchange = render;
  render();
}

export function sortCatch(eco: Economy, apply: (ids: Set<number>, store: boolean) => void) {
  const dialog = panel('冰舱分拣', `<p>选择要处理的渔获，其余留在冰舱。</p>
    <div class="catch-list">${eco.hold.map(f => `<button data-id="${f.uid}" aria-pressed="false"><img alt="" src="${fishImg(f)}" style="filter:${fishFilter(f)}"><span>${f.name}<small>${f.rarity} · ${f.mass.toFixed(2)} kg</small></span>¥${f.value}</button>`).join('')}</div>
    <div class="book-tools"><b></b><button disabled>存入仓库</button><button disabled>出售</button></div>`);
  const selected = new Set<number>();
  const [store, sell] = dialog.querySelectorAll<HTMLButtonElement>('.book-tools button');
  function update() {
    const sum = eco.hold.reduce((n,f) => n + (selected.has(f.uid) ? f.value : 0), 0);
    dialog.querySelector('b')!.textContent = selected.size + ' 条 · ¥' + sum;
    sell.disabled = !selected.size;
    store.disabled = !selected.size || selected.size > eco.logFree;
    store.textContent = selected.size > eco.logFree ? '余 ' + eco.logFree + ' 位' : '存入仓库';
  }
  for (const btn of dialog.querySelectorAll<HTMLButtonElement>('[data-id]')) {
    btn.onclick = () => {
      const id = Number(btn.dataset.id);
      if (!selected.delete(id)) selected.add(id);
      btn.setAttribute('aria-pressed', String(selected.has(id)));
      update();
    };
  }
  store.onclick = () => { dialog.close(); apply(selected, true); };
  sell.onclick = async () => {
    if (!await confirmSale('确定出售选中的 ' + selected.size + ' 条鱼？')) return;
    dialog.close();
    apply(selected, false);
  };
  update();
}
