import labels from '../data/ui.en.json';
import notes from '../data/fish.en.json';
import fish from '../data/fish.zh.json';

// Display text only. Keep the save format, species IDs, rarity keys and option values stable.
const words = new Map(Object.entries(labels));
const descriptions = new Map<string,string>();
for (const row of fish.species) {
  const en = notes[row.name as keyof typeof notes];
  words.set(row.name,en.name);
  words.set(row.classification.family,row.classification.familyLatin);
  words.set(row.classification.order,row.classification.orderLatin);
  words.set(row.name + '（' + row.alias.split('、')[0] + '）', en.name);
  words.set(row.classification.family + ' · ' + row.alias.split('、')[0], row.classification.familyLatin);
  for (const field of ['feature','habit','distribution','use'] as const)
    descriptions.set(row[field],en[field]);
}

const about = [
  ['Game','First-person fishing and a small harbor business in a low-poly ocean. No login. Progress stays in this browser.'],
  ['Fish','Discover 60 marine and freshwater species. Common fish turn up most often. See the guide for records, habits and identification. Taxonomy from GBIF and WoRMS (CC BY 4.0).'],
  ['Bait','12 families, 288 variants. Equip up to four at port and tap the tackle box on deck to cycle through them.'],
  ['Storage','Sell your catch or store it. Mount fish for display. Gain eight storage spaces per level and two display slots every three levels.'],
  ['Time','One day takes 15 minutes. Weather and daylight affect the sea, bites and prices.'],
  ['Auto','Auto casts, hooks and reels. Expect longer waits, half-speed reeling, more escapes and fewer rare fish. Tap again to stop.'],
  ['Tech','Three.js, TypeScript, Vite and Web Audio. Fish data and texture tools are included in the repository.'],
  ['Controls','Hold to charge, release to cast. Tap when a fish bites. Hold to reel. Right-drag or use two fingers to look around.'],
  ['License','MIT code. See Credits in the repository for data attribution and artwork.']
];
const help = [
  ['Cast','Hold an empty spot to charge. Release to cast. Tap on a bite, then hold to reel. Release when tension rises.'],
  ['Look','Drag with two fingers or the right mouse button. A/D turn, H hides the HUD, M mutes and Esc exits close-up.'],
  ['Deck','Tap the crate, rope, net, bucket or cooler. Cycle stations with the radio and change the lamp mode.'],
  ['Auto','Tap Auto to start or stop. Expect longer waits, slower reeling and more escapes.'],
  ['Bait','Tap the box to cycle equipped bait. Change your four slots at the harbor.'],
  ['Port','Sort fish, sell your catch or store it. Visit the bait shop for upgrades.'],
  ['Storage','Select several fish to sell or open a fish to lock it or mount it for display.'],
  ['Weather','A day lasts 15 minutes. Time and rain affect bites and prices.']
];

const keys = [...words.keys()].sort((a,b)=>b.length-a.length);
const phrases = new RegExp(keys.map(k=>k.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')).join('|'),'g');
const chinese = /[一-龥]/;
export function english(text:string):string {
  if (!chinese.test(text)) return text;
  if (words.has(text.trim())) return text.replace(text.trim(),words.get(text.trim())!);
  if (descriptions.has(text.trim())) return descriptions.get(text.trim())!;
  const slot = text.match(/^标本摆在展示栏第 (\d+) 格/);
  if (slot) return 'Display slot ' + slot[1] + '. Drag to rearrange. Removal returns the fish to storage without a refund.';
  return text.replace(/第 (\d+) 天/g,'Day $1')
    .replace(phrases, word => words.get(word)!)
    .replace(/，|、/g,', ').replace(/。/g,'. ').replace(/：/g,': ').replace(/；/g,'; ')
    .replace(/（/g,' (').replace(/）/g,')').replace(/[「」]/g,'"').replace(/！/g,'!').replace(/？/g,'?');
}

export function setupLanguage() {
  const toggle = document.querySelector<HTMLButtonElement>('#language')!;
  const original = new WeakMap<Node,string>();
  const longLists = [ ['.about-list',about], ['.help-list',help] ] as const;
  for (const [selector,entries] of longLists) {
    const zh = document.querySelector(selector)!;
    const en = zh.cloneNode(false) as HTMLElement;
    en.lang = 'en';
    zh.setAttribute('lang','zh-CN');
    for (const [title,body] of entries) {
      const li = document.createElement('li');
      const b = document.createElement('b');
      const span = document.createElement('span');
      b.textContent = title;
      span.textContent = ' ' + body;
      li.append(b,span);
      en.append(li);
    }
    zh.after(en);
  }

  let active = false;
  function translate(node:Node) {
    if (node === toggle || node instanceof HTMLScriptElement || node instanceof HTMLStyleElement) return;
    if (node instanceof Text || node instanceof Attr) {
      if (active) {
        const value = node.nodeValue ?? '';
        if (!chinese.test(value)) return;
        const result = english(value);
        if (value === result) return;
        original.set(node,value);
        node.nodeValue = result;
      } else if (original.has(node)) {
        node.nodeValue = original.get(node)!;
        original.delete(node);
      }
      return;
    }
    if (node instanceof Element) {
      if (node.matches('.about-list,.help-list')) return;
      for (const key of ['title','aria-label','alt']) {
        const attr = node.getAttributeNode(key);
        if (attr) translate(attr);
      }
      node.childNodes.forEach(translate);
    }
  }
  // New catches, tooltips, dialogs and HUD messages are created after startup.
  const observer = new MutationObserver(changes=>{
    for (const change of changes) {
      if (change.type === 'childList') change.addedNodes.forEach(translate);
      else if (change.type === 'attributes') {
        const attr = (change.target as Element).getAttributeNode(change.attributeName!);
        if (attr) translate(attr);
      } else translate(change.target);
    }
  });
  function set(en:boolean) {
    observer.disconnect();
    active = en;
    document.documentElement.lang = en ? 'en' : 'zh-CN';
    document.title = en ? 'Abu’s Fishing Boat' : '阿布的渔船';
    toggle.textContent = en ? '中文' : 'English';
    toggle.lang = en ? 'zh-CN' : 'en';
    translate(document.body);
    if (en) observer.observe(document.body,{subtree:true,childList:true,characterData:true,attributeFilter:['title','aria-label','alt']});
  }
  let language = new URLSearchParams(location.search).get('lang');
  try { language ??= localStorage.getItem('abu-language'); } catch {}
  set(language === 'en');
  toggle.onclick = () => {
    set(!active);
    const lang = active ? 'en' : 'zh';
    try { localStorage.setItem('abu-language',lang); } catch {}
    const url = new URL(location.href);
    if (url.searchParams.has('lang')) {
      url.searchParams.set('lang',lang);
      history.replaceState(null,'',url);
    }
  };
}
