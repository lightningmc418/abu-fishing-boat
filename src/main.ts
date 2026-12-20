import { setupLanguage } from './ui/language';
import { announceAchievement } from './ui/harbor';
import { outfit, reef } from './scene/coast';
import './style.css';
import './ocean.css';
import * as THREE from 'three';

import { PALETTE, LAYOUT } from './palette';
import { createSky } from './scene/sky';
import { createSea } from './scene/sea';
import { createShoal } from './scene/shoal';
import { createBoat } from './scene/boat';
import type { DeckItem } from './scene/boat';
import { createIslands } from './scene/islands';
import { createGulls, updateGulls } from './scene/gulls';
import { createFish, SwimmingFish } from './fish/fish';
import { BoatMotion } from './scene/motion';
import { DeckLife } from './scene/deck';
import { shadowBlob } from './scene/shadow';
import { Pipeline } from './core/pipeline';
import { createHud } from './ui/hud';
import { Screens } from './ui/screens';
import { RodRig, CATCH_CARD_DELAY_MS } from './fishing/rig';
import { FishingGame } from './fishing/game';
import { SPECIES, speciesById } from './fishing/species';
import { Sfx } from './audio/sfx';
import { Economy } from './game/economy';
import { Inspect } from './scene/inspect';
import { createRain } from './scene/rain';
import { GameTime, WEATHER_NAME } from './game/time';
import { makeLook, sampleLook } from './game/daynight';
import { checkAchievements } from './game/achievements';
import { measure } from './game/fishvalue';
import { lureById, shopStock } from './fishing/lures';
import { fishFilter, fishImg } from './ui/fishimg';

/*
 * 色彩管线：这里是整轮改造的地基。
 *
 * 之前这里写的是 `ColorManagement.enabled = false` + `outputColorSpace = LinearSRGBColorSpace`，
 * 也就是整条链路不做 gamma 编码、不做色调映射、高光硬切到 1.0。
 * 后果是：白只能是死白，暗部糊成一团，任何材质都没有层次——这是"画面平"的结构性原因，
 * 靠加灯、加贴图、加模型都补不回来。
 *
 * 现在的做法是标准 HDR 管线：
 *   线性 HDR 渲染 → Bloom（阈值在线性空间）→ ACES 色调映射 → sRGB 编码 → 调色
 */
THREE.ColorManagement.enabled = true;

// 临时诊断：把运行期错误和着色器编译错误写进标题，便于无头环境读取
window.addEventListener('error', (e) => {
  document.title = 'ERR:' + (e.message || '').slice(0, 120);
});

const canvas = document.getElementById('game') as HTMLCanvasElement;
const hud = createHud();

/* 时间与天气：一天 15 分钟。?hour=18.3&weather=rain 直接摆到某个时刻 */
const time = new GameTime();
const bootQuery = new URLSearchParams(location.search);
{
  const h = bootQuery.get('hour');
  if (h !== null) time.set(Number(h));
  const w = bootQuery.get('weather');
  if (w === 'clear' || w === 'cloudy' || w === 'rain') time.set(time.hour, w);
}

const renderer = new THREE.WebGLRenderer({
  canvas,
  antialias: false, // 抗锯齿交给 SMAA，不在光栅化上付两遍代价
  powerPreference: 'high-performance',
  stencil: false,
});
renderer.outputColorSpace = THREE.SRGBColorSpace;
/*
 * 色调映射：这里刻意**不用** ACES。
 *
 * 试过一轮 ACES 之后发现它是个死路，原因在数学上：ACES 会强烈去饱和，
 * 概念图里那些高饱和的亮青（#62d9fd、#86ffff）根本不在它的可达色域里——
 * 反解出来的线性值需要负的红色分量，也就是说物理上无法达到。
 *
 * 而概念图那种"高光直接硬切到纯白"的做法，正是千禧年这批 CG 的特征：
 * 没有电影级滚降，亮部就是直接爆掉。所以正确的映射是 NoToneMapping。
 *
 * 额外好处：开启色彩管理 + NoToneMapping 时，十六进制色值进出完全一致，
 * 色板填 #62d9fd，屏幕上就是 #62d9fd——这让"对齐概念图"变成可测的算术。
 */
renderer.toneMapping = THREE.NoToneMapping;
renderer.toneMappingExposure = 1.0;
renderer.setPixelRatio(
  // ?px=0.55：复古低模档——内部按 CSS 像素的比例渲染，CSS 再拉回全屏，
  // 边缘就是硬像素（配合 image-rendering: pixelated）。
  // 默认仍是原生分辨率，因为这一版是按概念图对齐过的。
  Number(new URLSearchParams(location.search).get('px') ?? 0) > 0
    ? Math.min(1, Math.max(0.3, Number(new URLSearchParams(location.search).get('px'))))
    : Math.min(window.devicePixelRatio, 2),
);
if (Number(new URLSearchParams(location.search).get('px') ?? 0) > 0) {
  canvas.style.imageRendering = 'pixelated';
}
renderer.setClearColor(PALETTE.skyHorizon, 1);
renderer.debug.onShaderError = (gl, _prog, vs, fs) => {
  const e = [gl.getShaderInfoLog(vs), gl.getShaderInfoLog(fs)]
    .filter(Boolean)
    .join(' || ')
    .replace(/\s+/g, ' ')
    .slice(0, 200);
  document.title = 'SHADER:' + e;
};

const scene = new THREE.Scene();
scene.fog = new THREE.Fog(PALETTE.skyHorizon, 420, 2000);

// far 要能装下 7200 半径的天球。near 从 0.12 提到 0.15 换一点深度精度：
// 0.12/9000 的比值已经到 1e5，甲板上的接触阴影会出现 z-fighting
const camera = new THREE.PerspectiveCamera(70, 1, 0.15, 9000);
camera.rotation.order = 'YXZ';
// 相机必须进场景，否则挂在它下面的鱼竿不会被渲染
scene.add(camera);

/* ---------------- 太阳与环境光照 ---------------- */
// 太阳压低到 24° 仰角：这是让水面出现"长条碎光带"的关键。
// 太阳越高，镜面高光越集中成一个小点；压低之后反射路径拉长，
// 才会出现概念图里横铺海面的那一片碎金。
// 太阳偏右约 15°。概念图里太阳几乎正中，但正中的太阳意味着"朝正前方抛竿"
// 必然把浮标抛进那条高光带里，浮标会彻底看不见。
// 偏 15° 既保住"低太阳 + 长光路"的构图，又把正前方让给了干净水面
const sunDir = new THREE.Vector3(0.262, 0.088, -0.960).normalize();

/* ---------------- 场景内容 ---------------- */
// 天空是一层渐变 + 一层会漂移的碎云贴图。云在 shader 里按方位角/仰角采样，
// 所以在船上转头时云是"贴在天空上"的，不会跟着镜头平移
const sky = createSky(sunDir);
scene.add(sky.mesh);

const sea = createSea(sunDir);
scene.add(sea.mesh);
// 排查用：?hide=sea|sky 单独关掉一层
if (new URLSearchParams(location.search).get('hide') === 'sea') sea.mesh.visible = false;
const rain = createRain();
scene.add(rain.mesh);
const look = makeLook();

/*
 * 环境光照（IBL）：从天空实时生成 PMREM 环境贴图。
 *
 * 这一步替代了之前那六盏补光。方向光只能照亮"朝向它的那一个面"，
 * 剩下的面必然掉进暗部，于是只能不断加灯去填——灯越多越平，因为没有遮蔽关系。
 * IBL 给的是"来自整个半球的光"，金属才会反射天空、塑料才有通透的亮边，
 * 物体之间也才有正确的明暗层次。
 */
const pmrem = new THREE.PMREMGenerator(renderer);
const envScene = new THREE.Scene();
// IBL 只取天空渐变，不带云：云要等贴图加载完才有，而环境贴图只算一次，
// 带云会让"有没有云"变成一个跟加载时序有关的隐藏变量
envScene.add(createSky(sunDir, false).mesh);
const envRT = pmrem.fromScene(envScene, 0.0, 0.1, 12000);
scene.environment = new URLSearchParams(location.search).get("noenv") ? null : envRT.texture;
// IBL 强度是关键数字。之前给 0.78，天空本身接近纯白，
    // 环境辐照度乘下来已经让甲板全部超过 1.0 —— 全部削平成白色，明暗全丢。
    // 压到 0.30，白色表面才有 0.6~0.95 的过渡区间
// 这个数是"甲板变蓝紫"的直接原因。
// 环境贴图是青蓝的天空，1.36 的强度意味着白色表面收到的间接光**大部分是蓝的**，
// 而甲板处在舷墙的阴影里、几乎收不到直射太阳，于是整块甲板被染成 (181,183,245)。
// 白色必须靠**中性直射光**打出来，环境光只负责金属反射和暗部层次，所以压到 0.6。
scene.environmentIntensity = 0.42;
pmrem.dispose();

// 主光：唯一的直射光。其余全靠 IBL 与水面反弹
// 太阳色温收到接近中性（0xfff4e4 的橙分量太重，白色表面会整体偏暖）
const sunLight = new THREE.DirectionalLight(0xfffdfa, 1.18);
sunLight.position.copy(sunDir).multiplyScalar(180);
scene.add(sunLight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
sunLight.castShadow = true;
sunLight.shadow.mapSize.set(1024,1024);
Object.assign(sunLight.shadow.camera,{left:-4,right:4,top:4,bottom:-4,near:172,far:188});
sunLight.shadow.camera.updateProjectionMatrix();
sunLight.shadow.normalBias=0.008;
sunLight.shadow.bias=-0.00035;
sunLight.shadow.intensity=0.68;

// 高雾暖光：天空不是纯蓝的，靠地平线那一段被太阳烘成暖白。
// 缺了它，所有白色表面都会被天光染成青蓝，甲板始终白不回来
// 补光必须是中性白。
// 原来这盏是 0xffe6d2（暖橙）强度 0.92，从正上方照下来，
// 白色甲板被它染暖、又被蓝色天光染冷，两边一夹就成了**品红**——
// 甲板看起来是淡紫粉，怎么调甲板材质都没用，因为问题在灯不在材质。
// 补光必须是**纯中性白**（0xffffff）。
// 之前是 0xfff6ee，G 比 R 低 9 —— 暖光叠上蓝色的环境光，
// 白甲板就变成品红：R 和 B 都高、G 被两边同时压低。
// 这是"白平衡补偿"最典型的陷阱：想用暖色去抵消冷色，结果两边都不够，反而出紫。
const hazeLight = new THREE.DirectionalLight(0xffffff, 1.95);
hazeLight.position.set(-0.1, 1.0, 0.25);
scene.add(hazeLight);

// 水面反弹光：从下方偏前的青色补一点，模拟海面把光反打到船底和舷侧。
// 强度很小，但不加的话船体下缘会脏掉，和概念图差一档
const bounce = new THREE.DirectionalLight(0x9fe8ea, 0.22);
bounce.position.set(0, -1, 0.6);
scene.add(bounce);

const boat = createBoat();
// ?hideboat=1：只留竿与海面，用来核对第一人称竿在画面里的位置/粗细
if (new URLSearchParams(location.search).get('hideboat') === '1') boat.visible = false;
// 甲板上每一件能互动的器物都在建模时登记过：根节点、占地、轻重
const deckItems = (boat.userData.deckItems ?? []) as DeckItem[];
scene.add(boat);
const updateCabin = outfit(boat,deckItems);
const updateReef = reef(scene);
const snap = {value:0};
const glimmer = {value:0};
boat.traverse(obj=>{
  if (!(obj instanceof THREE.Mesh) || !obj.material) return;
  const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
  obj.castShadow = mats.some(m=>m.isMeshStandardMaterial && !m.transparent);
  obj.receiveShadow = obj.castShadow;
  for (const m of mats) {
    if (!(m instanceof THREE.MeshStandardMaterial)) continue;
    m.onBeforeCompile = shader=>{
      shader.uniforms.uSnap = snap;
      shader.uniforms.uBounceTime = glimmer;
      shader.vertexShader = 'uniform float uSnap; uniform float uBounceTime; varying float vSeaLight;\n'+shader.vertexShader.replace('#include <project_vertex>', `#include <project_vertex>
        vec3 pBoat=(modelMatrix*vec4(transformed,1.)).xyz;
        vSeaLight=0.045*pow(abs(sin(pBoat.z*10.+uBounceTime)*cos(pBoat.x*8.-uBounceTime*0.7)),4.);
        if(uSnap>0.0 && gl_Position.w>0.1) gl_Position.xy=mix(gl_Position.xy, floor(gl_Position.xy/gl_Position.w*220.+0.5)/220.*gl_Position.w,0.42);`);
      shader.fragmentShader = 'varying float vSeaLight;\n'+shader.fragmentShader.replace('#include <opaque_fragment>', 'outgoingLight *= vec3(1.,1.+vSeaLight,1.+2.*vSeaLight);\n#include <opaque_fragment>');
    };
  }
});

// 甲板布局自检：穿模问题写进隐藏节点，无头环境可以直接读出来，
// 不必靠肉眼看截图猜"这两件是不是打架了"
const deckIssues = (boat.userData as { issues?: string[] }).issues ?? [];
if (deckIssues.length) {
  const el = document.createElement('pre');
  el.id = 'deck-issues';
  el.style.cssText = 'position:fixed;left:0;top:0;display:none';
  el.textContent = deckIssues.join(' | ');
  document.body.appendChild(el);
}

/* ---------------- 钓组与玩法 ---------------- */
const sfx = new Sfx();
document.addEventListener('click', e => {
  if (e.target instanceof Element && e.target.closest('#home-win button:not(#home-mute)')) {
    sfx.unlock();
    sfx.click();
  }
}, true);
const economy = new Economy();
window.addEventListener('abu-save-error', () => hud.toast('保存失败，请检查浏览器存储空间，暂勿关闭页面'));
// ?reset=1：截图/自检前清档（无头浏览器 profile 会留着 localStorage，不清就叠着跑）
if (import.meta.env.DEV && new URLSearchParams(location.search).get('reset') === '1') {
  try {
    for (const k of ['abu-boat-save-v4-backup', 'abu-boat-save-v4', 'abu-boat-save-v3', 'abu-boat-save-v1', 'abu-boat-lure-v1']) {
      localStorage.removeItem(k);
    }
  } catch {
    /* 隐私模式：静默 */
  }
}
economy.load();

const rig = new RodRig(scene, camera);
/** 钓获卡延时令牌：同一时间只认最新一竿 */
let catchToken = 0;
const game = new FishingGame(rig, camera, {
  onCast: () => sfx.cast(),
  onSplash: () => sfx.splash(),
  onBite: () => {
    hud.toast('咬钩！');
    sfx.bite();
  },
  onCatch: (info) => {
    stl(`CATCH ${info.species.name} ${info.mass.toFixed(2)}kg ¥${info.value}`);
    const best = economy.stats.records[info.species.id];
    const record = best && (info.mass > best.mass || info.lenCm > best.length);
    sfx.landed(['稀有','珍稀','传说'].includes(info.species.rarity));
    const before = economy.level.level;
    const discovered = !economy.stats.speciesCaught.includes(info.species.id);
    const gain = economy.add(info, { night: time.phase === 'night', rain: time.weather === 'rain' });
    hud.updateHold(economy.hold, economy.capacity, economy.money);
    if (economy.level.level > before) {
      hud.toast(`捕鱼等级 Lv.${economy.level.level} · 仓库 ${economy.logCap} 条`);
      sfx.landed();
    } else if (gain > 0) {
      hud.toast(`+${gain} 经验 · ${info.species.rarity}`);
    }
    for (const a of checkAchievements(economy)) announceAchievement(a.name);
    if (discovered) hud.toast('图鉴解锁 · ' + info.species.name);
    if (economy.isFull) { document.body.classList.remove('quiet-deck'); hud.toast('冰舱满了，回港卸货'); }
    /* 卡片要等动画亮完再弹：先看鱼被甩到脸前亮相、再摆回竿梢（rig 里约 1.1 秒），
     * 竖屏卡片居中才不会第一时间糊住鱼。只认最新一竿（catchToken）——
     * 自检/意外 reset 在延时里发生的话，到点发现 phase 不是 landed 就不弹。 */
    const token = ++catchToken;
    let closed = false;
    const closeCard = () => {
      if (closed) return;
      closed = true;
      hud.hideCatch();
      game.reset();
    };
    window.setTimeout(() => {
      if (closed || token !== catchToken || game.getPhase() !== 'landed') return;
      hud.showCatch(info, closeCard, discovered ? '图鉴初见' : record ? '刷新纪录' : '');
      // 自动挂机时卡片只停 1.6 秒（从真正弹出来算起）
      if (game.isAuto) window.setTimeout(closeCard, 1600);
    }, CATCH_CARD_DELAY_MS);
  },
  env: () => ({ phase: time.phase, weather: time.weather, level: economy.level.level }),
  priceMul: () => time.priceMul,
  // 自动挂机抛竿前问一句：冰舱满了/有界面开着/特写中就别抛
  canAutoCast: () => !screens.isOpen() && !inspect?.busy && !economy.isFull,
  onMiss: (reason) => {
    hud.toast(reason);
    if (reason.includes('断')) sfx.snap();
    else sfx.miss();
    game.reset();
  },
});

const islands = createIslands();
scene.add(islands);
const gulls = createGulls();
scene.add(gulls);
const updateShoal = createShoal(scene);

hud.updateHold(economy.hold, economy.capacity, economy.money);

/* ---------------- 船体姿态与甲板互动 ---------------- */
/*
 * 相机是"坐在船上"的：位置由船的位姿变换得到，姿态再叠一层船的横摇纵摇。
 * 之前相机自己算一份 bob、船体再算一份，两者相位不同步，
 * 看起来是画面在抖，而不是甲板在浪上起伏。
 */
const motion = new BoatMotion();
// 拨竿梢的余振：game 每帧都会重设弯度，这里在它之后叠一段衰减
let twang = 0;
let inspect: Inspect | null = null;
const deck = new DeckLife(boat, deckItems, camera, canvas, {
  hud,
  sfx,
  game,
  economy,
  motion,
  twang: (v) => {
    twang = Math.max(twang, v);
  },
  inspectCooler: () => {
    const it = deckItems.find((i) => i.id === 'cooler');
    if (it) inspect?.open(it.root);
  },
});
boat.rotation.order = 'YXZ';

// 指针移到 HUD 面板上时，canvas 收不到事件，悬停提示会僵在最后一处
for (const id of ['hud-hold', 'hud-help', 'hud-catch']) {
  document.getElementById(id)?.addEventListener('pointerleave', () => deck.setPointer(0, 0, false));
}

/* ---------------- 物件特写（冷藏箱 / 饵盒） ---------------- */
inspect = new Inspect({
  boat,
  hud,
  economy,
  onExit: () => deck.setLidOpen(false),
});

/* ---------------- 主页 / 回港 ---------------- */
const screens = new Screens({
  root: document.getElementById('hud') as HTMLElement,
  economy,
  hud,
  time,
  onStart: () => {
    sfx.unlock();
    hud.toast('点甲板上的物品试试');
  },
  onSell: (ids) => {
    const { total, count } = economy.sellAll(ids);
    hud.updateHold(economy.hold, economy.capacity, economy.money);
    for (const a of checkAchievements(economy)) announceAchievement(a.name);
    if (count > 0) {
      sfx.landed();
      hud.toast(`卸货 ${count} 条 · ¥${total.toLocaleString('zh-CN')}`);
    }
  },
  // 冰舱整舱存进仓库：不换钱，但鱼留下来了（以后能卖、能做标本）
  onStore: (ids) => {
    const { moved, left, value } = economy.storeAll(ids);
    hud.updateHold(economy.hold, economy.capacity, economy.money);
    if (moved > 0) {
      sfx.landed();
      const tail = left ? ` · 仓库满了，${left} 条还在冰舱` : '';
      hud.toast(`存入 ${moved} 条 · 估值 ¥${value.toLocaleString('zh-CN')}${tail}`);
    }
  },
  onOpenHelp: () => hud.openHelp(),
  onLures: () => {
    deck.syncTackle();
    // 当前挂的饵被卸掉了：换到第一只还装着的
    if (!economy.equipped.includes(deck.lureNow)) {
      const first = economy.equippedLures()[0];
      if (first) deck.selectLure(first.id);
    }
  },
});

hud.bindSell(() => {
  if (game.isAuto) game.setAuto(false);
  screens.showPort();
});
hud.bindAuto(() => {
  if (screens.isOpen() || inspect?.busy) return;
  game.setAuto(!game.isAuto);
  hud.toast(game.isAuto ? '挂机中 · 自动抛竿收线（慢、容易跑鱼）' : '挂机已停');
});

/* ---------------- 鱼：水下巡游 + 甲板一条渔获 ---------------- */
// 水下这几条同样用鱼种照片贴图：之前是四条没名没姓的灰鱼，
// 现在转过来的时候能认出"石斑 / 笛鲷 / 金枪"
const swimmers: SwimmingFish[] = [
  new SwimmingFish({ length: 0.82, girth: 0.3, width: 0.13, color: 0x5d8fa6, belly: 0xeaf7fb, stripe: 0x2f5568, seed: 3, pattern: 'marbled', species: 'green-grouper-1' }, 5.2, 0.55, 0.11, 0.2),
  new SwimmingFish({ length: 0.62, girth: 0.24, width: 0.1, color: 0x86b3c4, belly: 0xf2fbfd, stripe: 0x436e80, seed: 11, pattern: 'spots', species: 'red-snapper-2' }, 6.8, 0.75, -0.08, 2.1),
  new SwimmingFish({ length: 0.95, girth: 0.36, width: 0.15, color: 0x476f84, belly: 0xe6f4f9, stripe: 0x274653, seed: 17, pattern: 'bands', species: 'yellowfin-tuna-3' }, 4.2, 0.42, 0.14, 4.3),
  new SwimmingFish({ length: 0.5, girth: 0.2, width: 0.08, color: 0x9dc0cf, belly: 0xf4fcfe, stripe: 0x5b8496, seed: 23, pattern: 'stripes', species: 'round-scad-4' }, 8.4, 0.95, 0.06, 5.4),
];
for (const f of swimmers) scene.add(f.group);

// 甲板上的渔获：必须侧躺，否则俯视只能看到细长轮廓，像鲸鱼
const deckFish = createFish({ length: 0.74, girth: 0.34, width: 0.15, color: 0x6d93a8, belly: 0xfbfeff, stripe: 0x3c5f72, fin: 0x4a7386, seed: 7, pattern: 'marbled' });
deckFish.position.set(-0.30, LAYOUT.deckY + 0.15, -2.60);
deckFish.rotation.set(Math.PI * 0.47, 0.55, 0);
// 甲板渔获暂时不上场：概念图里没有它，深色鱼身在这个高调画面里读起来像一块污渍
// scene.add(deckFish);


/* ---------------- 后处理 ---------------- */
const pipeline = new Pipeline(renderer, scene, camera, window.innerWidth, window.innerHeight);

function resize() {
  const w = window.innerWidth;
  const h = window.innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / Math.max(1, h);
  /* 竖屏：横向可视角度只有 36° 左右，竿和浮标会互相挤在中间。
   * 拉大垂直 fov 到 78°，横向换到约 42°，同时保留桌面的 70° 不变。 */
  camera.fov = camera.aspect < 0.85 ? 78 : 70;
  camera.updateProjectionMatrix();
  pipeline.setSize(w, h);
}
const quality = document.querySelector<HTMLSelectElement>('#deck-quality')!;
function applyQuality() {
  snap.value = Number(quality.value==='0.55');
  pipeline.style(quality.value);
  const ratio = quality.value === 'classic' ? Math.min(devicePixelRatio,1.5) : quality.value === '1' ? Math.min(devicePixelRatio, 2) : Number(quality.value);
  renderer.setPixelRatio(ratio);
  pipeline.setRatio(ratio);
  canvas.style.imageRendering = ratio < 0.7 ? 'pixelated' : 'auto';
  resize();
}
if (!bootQuery.has('px')) applyQuality();
quality.onchange = () => {
  applyQuality();
  try { localStorage.setItem('abu-quality', quality.value); } catch { /* 本次有效 */ }
};
try {
  const saved = localStorage.getItem('abu-quality');
  if (saved && ['classic','1', '0.8', '0.55'].includes(saved) && !bootQuery.has('px')) {
    quality.value = saved;
    applyQuality();
  }
} catch { /* 无存储时保留默认值 */ }
window.addEventListener('resize', resize);
resize();

// 调试用 URL 参数：?view=top 俯视甲板、?yaw= / ?pitch= 固定视角、?demo=bite|fight 强制状态
const query = new URLSearchParams(location.search);
const debugView = query.get('view');

let yaw = Number(query.get('yaw') ?? 0);
let pitch = Number(query.get('pitch') ?? -0.215);

/* ---------------- 自检（?selftest=1） ----------------
 * 无头环境点不了鼠标，但状态机必须验证。
 * 这里不依赖 rAF 帧数，而是在一帧里用固定步长把整条循环跑完：
 * 蓄力抛竿 → 等口 → 咬钩抬竿 → 按张力区间收线 → 上鱼 → 重置，跑两轮。
 * 结果写进隐藏节点，可用 --dump-dom 读出来。
 */
const selftest = query.get('selftest') === '1';
const stLog: string[] = [];

function stl(msg: string) {
  stLog.push(msg);
  let el = document.getElementById('selftest');
  if (!el) {
    el = document.createElement('pre');
    el.id = 'selftest';
    el.style.cssText = 'position:fixed;left:0;top:0;display:none';
    document.body.appendChild(el);
  }
  el.textContent = stLog.join(' | ');
}

function runSelfTest() {
  const dt = 1 / 60;
  let t = 0;
  let phase = '';
  let inPhase = 0;
  let cycles = 0;
  const maxT = 200;

  while (t < maxT && cycles < 2) {
    const s = game.snapshot();
    if (s.phase !== phase) {
      stl(`${s.phase}@${t.toFixed(1)}`);
      phase = s.phase;
      inPhase = 0;
    }
    inPhase += dt;

    if (s.phase === 'idle') {
      if (inPhase > 0.3) {
        game.pointerDown();
        game.pointerUp();
      }
    } else if (s.phase === 'bite') {
      game.pointerDown();
      game.pointerUp();
    } else if (s.phase === 'fight') {
      if (s.tension < 0.58) game.pointerDown();
      else game.pointerUp();
    } else if (s.phase === 'landed') {
      if (inPhase > 0.4) {
        hud.hideCatch();
        game.reset();
        cycles++;
      }
    }

    game.update(dt, t);
    t += dt;
  }

  stl(`END cycles=${cycles} simT=${t.toFixed(1)}s`);
}

// ?demo=hold 预填冰舱 + 仓库 + 两件标本，用来核对面板排版
if (query.get('demo') === 'hold') {
  const catchOne = (i: number, mass: number) => {
    const sp = SPECIES[(i * 37 + 5) % SPECIES.length];
    const m = measure(sp, mass);
    economy.add({
      species: sp,
      mass,
      bonus: 1.2,
      value: Math.round(sp.pricePerKg * mass * 1.2 * m.gmul),
      lenCm: m.lenCm,
      ageY: m.ageY,
      grade: m.grade,
    });
  };
  // 先钓满三舱（每舱 12 条）存进仓库，再钓 6 条留在冰舱里：两块面板都要有东西。
  // 冰舱容量 12 之后，一舱一存才是"存仓库"的真实用法，一口气加 36 条只会溢出。
  for (let round = 0; round < 3; round++) {
    for (let n = 0; n < 12; n++) catchOne(round * 12 + n, 0.4 + ((n * 7 + round) % 19) / 3);
    economy.storeAll();
  }
  for (let n = 0; n < 6; n++) catchOne(n + 36, 0.9 + ((n * 11) % 13) / 2);
  // 挑两条做成标本，仓库里才有东西可看（钱给够，不然 canSpecimen 会拦）
  economy.money = Math.max(economy.money, 4000);
  for (const f of economy.fishLog.slice(0, 2)) economy.makeSpecimen(f.uid);
  hud.updateHold(economy.hold, economy.capacity, economy.money);
}

// ?demo=card 直接弹一张钓获卡，用来核对卡片排版
// ?card=1 可与其它 demo 叠加（如 ?demo=hold&card=1：满冰舱上方摆卡片）
if (query.get('demo') === 'card' || query.get('card') === '1') {
  window.setTimeout(() => {
    hud.showCatch(
      (() => {
        const sp = SPECIES[2];
        const m = measure(sp, 0.92);
        return { species: sp, mass: 0.92, bonus: 1.32, value: 107, lenCm: m.lenCm, ageY: m.ageY, grade: m.grade };
      })(),
      () => hud.hideCatch(),
    );
  }, 900);
}

/* ---------------- 输入 ----------------
 * 左键 = 钓鱼动作（蓄力/抬竿/收线），右键或双指 = 环视。
 * 不做"拖一下算环视还是算蓄力"这类启发式判定：机器猜不准，玩家也会觉得手感飘。
 */
const activePointers = new Set<number>();
let actionPointer: number | null = null;
let lookPointer: number | null = null;
let lastX = 0;
let lastY = 0;

canvas.addEventListener('contextmenu', (e) => e.preventDefault());

canvas.addEventListener('pointerdown', (e) => {
  // 合成事件（无头验证）没有真实的 pointerId，捕获会抛 NotFoundError
  try {
    canvas.setPointerCapture(e.pointerId);
  } catch {
    /* 合成指针没有捕获，不影响判定 */
  }
  activePointers.add(e.pointerId);

  // 主页/回港/特写会接管整屏输入：先退出，再做别的
  if (screens.isOpen()) return;
  if (inspect?.busy) {
    // 特写里点一下就退出（饵盒里点中某只饵则是"换上并退出"）
    if (inspect.active) inspect.tap();
    return;
  }

  const wantsLook = e.button === 2 || e.button === 1 || (e.pointerType === 'touch' && actionPointer !== null);
  if (wantsLook) {
    lookPointer = e.pointerId;
    lastX = e.clientX;
    lastY = e.clientY;
    deck.setPointer(e.clientX, e.clientY, false);
    return;
  }

  sfx.unlock();

  // 自动挂机中：画布上的点击不再触发手抛（点冰舱里的「挂机中」才停）
  if (game.isAuto) return;

  // 先问甲板：点中器物就是互动，不能再触发一次抛竿。
  // 这一步必须在"冰舱满了"之前——满舱时还是得能开箱看货、抛锚
  deck.setPointer(e.clientX, e.clientY, true);
  if (deck.tryActivate()) return;

  // 冰舱满了就不让开钓：容量上限要在"下一次抛竿"这一刻起作用，
  // 否则玩家会一直钓到 99 条才发现有个上限
  if (economy.isFull && game.getPhase() === 'idle') {
    hud.toast('冰舱满了，先回港卸货');
    return;
  }

  actionPointer = e.pointerId;
  game.pointerDown();
});

canvas.addEventListener('pointermove', (e) => {
  const blocked = screens.isOpen() || !!inspect?.busy;
  deck.setPointer(e.clientX, e.clientY, !blocked && lookPointer === null);
  if (blocked) return;
  if (e.pointerId !== lookPointer) return;
  const dx = e.clientX - lastX;
  const dy = e.clientY - lastY;
  lastX = e.clientX;
  lastY = e.clientY;
  yaw -= dx * 0.0026;
  pitch -= dy * 0.0022;
  yaw = THREE.MathUtils.clamp(yaw, -1.15, 1.15);
  pitch = THREE.MathUtils.clamp(pitch, -0.62, 0.28);
});

canvas.addEventListener('pointerleave', () => {
  deck.setPointer(0, 0, false);
});

const releasePointer = (e: PointerEvent) => {
  activePointers.delete(e.pointerId);
  if (canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId);
  if (e.pointerId === lookPointer) lookPointer = null;
  if (e.pointerId === actionPointer) {
    actionPointer = null;
    game.pointerUp();
  }
  deck.setPointer(e.clientX, e.clientY, true);
};
canvas.addEventListener('pointerup', releasePointer);
canvas.addEventListener('pointercancel', releasePointer);

// 键盘环视，桌面端比右键拖动顺手
const keys = new Set<string>();
const muteButton = document.querySelector<HTMLButtonElement>('#home-mute')!;
let muted = false;
try { muted = localStorage.getItem('abu-muted') === '1'; } catch {}
function syncMute() {
  sfx.setMuted(muted);
  muteButton.setAttribute('aria-pressed', String(muted));
  muteButton.textContent = muted ? '声音关' : '声音开';
}
function toggleMute() {
  muted = !muted;
  syncMute();
  sfx.unlock();
  try { localStorage.setItem('abu-muted', muted ? '1' : '0'); } catch {}
}
syncMute();
muteButton.onclick = toggleMute;
setupLanguage();
window.addEventListener('keydown', (e) => {
  if (document.querySelector('dialog[open]')) return;
  const k = e.key.toLowerCase();
  if (e.key === 'Escape' || k === 'h' && !e.repeat && !screens.isOpen()) {
    document.body.classList.toggle('quiet-deck', k === 'h' && !document.body.classList.contains('quiet-deck'));
  }
  keys.add(k);
  if (k === 'escape') {
    if (inspect?.active) inspect.close();
    else if (screens.escape()) {
      /* 界面自己收了这一下（仓库→详情→窗口→港口，一层一层关） */
    } else if (screens.mode === 'port') screens.close();
  }
  if (k === 'm' && !e.repeat) {
    toggleMute();
    hud.toast(muted ? '已静音' : '已开声');
  }
});
window.addEventListener('keyup', (e) => keys.delete(e.key.toLowerCase()));

/* ---------------- 昼夜 / 天气 应用到场景 ---------------- */
const cloudColor = new THREE.Color();
const skyLook = {
  skyTop: look.skyTop,
  skyMid: look.skyMid,
  skyHorizon: look.skyHorizon,
  sunDir: look.sunDir,
  sunColor: look.sunColor,
  sunAmt: 1,
  moonDir: look.moonDir,
  moonColor: look.moonColor,
  moonAmt: 0,
  stars: 0,
  cloud: 0.2,
  cloudColor,
  storm: 0,
};
const WHITE = new THREE.Color(0xffffff);
function applyLook() {
  sampleLook(time, look);
  skyLook.sunAmt = look.sunAmt;
  skyLook.moonAmt = look.moonAmt;
  skyLook.stars = look.stars;
  skyLook.cloud = time.cloud;
  // 雨云盖：天气云量 0.62（多云）→ 1（阵雨）之间起步，平滑长满
  const _st = Math.min(1, Math.max(0, (time.cloud - 0.64) / 0.33));
  skyLook.storm = _st * _st * (3 - 2 * _st);
  /* 云的受光色。关键是**亮度要跟地平线同源**：
   * 之前用 lightIntensity × 常数，夜里还剩 0.5 的乘子，云在夜空里是灰白的，
   * 地平线上方还会多出一条"白雾带"。改成按地平线色的线性亮度给，
   * 夜云就真的压进天色里，日出/黄昏则自动带暖。 */
  const lum = look.skyHorizon.r * 0.3 + look.skyHorizon.g * 0.55 + look.skyHorizon.b * 0.15;
  cloudColor.copy(WHITE).lerp(look.skyHorizon, 0.5).multiplyScalar(Math.min(1.1, lum * 1.25 + 0.02));
  if (new URLSearchParams(location.search).get('hide') !== 'sky') sky.setLook(skyLook);
  sea.setLook({
    near: look.waterNear,
    far: look.waterFar,
    shallow: look.waterShallow,
    skyTop: look.skyTop,
    horizon: look.skyHorizon,
    lightDir: look.lightDir,
    lightColor: look.lightColor,
    lightIntensity: look.lightIntensity,
    chop: 1 + time.cloud * 0.55,
  });

  // 主光：太阳/月亮共用一盏平行光，位置与颜色按 look 走
  sunLight.position.copy(look.lightDir).multiplyScalar(180);
  sunLight.color.copy(look.lightColor);
  sunLight.intensity = look.lightIntensity;
  // 补光跟着天空亮度走：夜里只剩一点冷光，甲板才不会平
  const daylight = THREE.MathUtils.smoothstep(look.sunDir.y, -0.08, 0.48) * (1 - time.wet * 0.65);
  hazeLight.intensity = 0.20 + look.hazeIntensity * 0.62 + daylight * 0.92;
  hazeLight.color.copy(look.skyHorizon).lerp(new THREE.Color(0xffffff), 0.55);
  bounce.intensity = 0.06 + look.envIntensity * 0.5 + daylight * 0.52;
  bounce.color.copy(look.waterNear).lerp(new THREE.Color(0xa8e4e8), 0.5);

  scene.environmentIntensity = look.envIntensity;
  /* 远山：按"当前地平线色 / 烘焙时地平线色"的比值整体调色。
   * 这样白天是淡青脊、黄昏自带暖、夜里直接沉成暗剪影，
   * 不需要给山脊做第二套材质。 */
  const base = new THREE.Color(PALETTE.skyHorizon);
  (islands.userData as { setLight?: (r: number, g: number, b: number) => void }).setLight?.(
    THREE.MathUtils.clamp(look.skyHorizon.r / Math.max(0.02, base.r), 0.04, 1.6),
    THREE.MathUtils.clamp(look.skyHorizon.g / Math.max(0.02, base.g), 0.04, 1.6),
    THREE.MathUtils.clamp(look.skyHorizon.b / Math.max(0.02, base.b), 0.04, 1.6),
  );

  const fog = scene.fog as THREE.Fog;
  fog.color.copy(look.fog);
  // 雨天把雾拉近：远处糊成一片，才有"下大了"的体感。
  // 用平滑的 wet 而不是 weather 现判，雨来雨停时雾是慢慢收拢/散开的
  const rainK = 1 - Math.min(1, time.wet / 0.82) * 0.5;
  fog.near = 420 * rainK;
  fog.far = 2000 * (0.55 + 0.45 * rainK);
  renderer.setClearColor(look.fog, 1);
}

/* ---------------- 主循环 ---------------- */
const clock = new THREE.Clock();
const eye = new THREE.Vector3();
const poseEuler = new THREE.Euler(0, 0, 0, 'YXZ');
let fpsAccum = 0;
let fpsFrames = 0;

// 无头截图用的状态注入：?demo=wait|bite|fight 直接摆出对应画面
const demo = query.get('demo');
const demoSettle = demo === 'wait' || demo === 'bite' || demo === 'fight' ? demo : null;
let demoStep = 0;
let frameCount = 0;
/** 场景已运行的秒数：雨/云在刚进场时淡入，不"啪"地满屏 */
let sceneAge = 0;

function tick() {
  const dt = Math.min(clock.getDelta(), 0.05);
  const t = clock.elapsedTime;
  frameCount++;
  sceneAge += dt;

  // 键盘环视（右键拖动的键盘版）
  const lookSpeed = 1.5 * dt;
  if (!screens.isOpen() && !inspect?.busy) {
    if (keys.has('a') || keys.has('arrowleft')) yaw += lookSpeed;
    if (keys.has('d') || keys.has('arrowright')) yaw -= lookSpeed;
    if (keys.has('w') || keys.has('arrowup')) pitch += lookSpeed * 0.7;
    if (keys.has('s') || keys.has('arrowdown')) pitch -= lookSpeed * 0.7;
    yaw = THREE.MathUtils.clamp(yaw, -1.15, 1.15);
    pitch = THREE.MathUtils.clamp(pitch, -0.62, 0.28);
  }

  // 咬钩与断线的震屏：幅度小、衰减快，只做"手上顿一下"的提示
  const shake = game.getShake();
  const shx = Math.sin(t * 71) * shake * 0.012;
  const shy = Math.sin(t * 63 + 1.1) * shake * 0.008;

  time.update(dt);
  applyLook();
  if (screens.mode === "home") screens.syncClock();
  hud.setWorld({
    clock: time.clock,
    weather: WEATHER_NAME[time.weather],
    level: economy.level.level,
    phase: time.phase,
  });

  /* ---------- 船与相机共用一套姿态 ---------- */
  motion.update(dt);
  const pose = motion.pose;
  boat.rotation.set(pose.pitch, pose.yaw, pose.roll);
  boat.position.y = pose.heave;

  if (debugView === 'top') {
    camera.position.set(0, Number(query.get('h') ?? 9.5), Number(query.get('z') ?? -1.15));
    camera.rotation.set(-Math.PI / 2, 0, 0);
  } else {
    // 眼位是船体坐标里的固定点，用船的姿态旋转后再叠升沉；
    // 相机姿态 = 视线角 + 船的姿态。两者同源，才不会"人跟船分开晃"
    eye.set(0, LAYOUT.deckY + LAYOUT.eyeHeight, LAYOUT.camZ);
    eye.applyEuler(poseEuler.set(pose.pitch, pose.yaw, pose.roll, 'YXZ'));
    eye.y += pose.heave;
    camera.position.copy(eye);
    camera.rotation.set(
      // castKick：出手时视线跟着抬一点，竿尖才不会甩出画面
      pitch + pose.pitch + shy + (game.getCastKick?.() ?? 0),
      yaw + pose.yaw + shx,
      pose.roll + Math.sin(t * 0.53) * 0.003,
    );
  }
  camera.updateMatrixWorld();

  // 冰舱面板的挂机按钮状态（挂在「回港」右边）
  hud.setAuto(game.isAuto);

  // 冷藏箱特写：镜头推上去、盖子掀开、箱里摆着真渔获。
  // 它会直接改写相机位姿，所以必须排在玩家相机之后
  const closeUp = inspect ? inspect.apply(camera, dt) : false;
  rig.root.visible = !closeUp;

  // 雨量用 GameTime 的平滑值（天气切换时慢慢变大/变小），
  // 再乘一个进场淡入：刚打开页面时雨丝从 0 渐显
  const inK = Math.min(1, Math.max(0, (sceneAge - 0.25) / 1.95));
  const rainIn = inK * inK * (3 - 2 * inK);
  rain.update(dt, time.rain * rainIn, camera);
  sea.update(t,time.rain,look.moonAmt);
  sky.update(t);
  for (const f of swimmers) f.update(t);
  updateGulls(gulls, t);
  updateShoal(t);
  glimmer.value=t;
  updateCabin(t,look.sunDir.y);
  updateReef(t,look.sunDir.y);
  sfx.surf(t, time.rain);
  // 面板/特写打开时不该还在算悬停
  if (screens.isOpen() || inspect?.active) {
    document.body.classList.remove('quiet-deck');
    deck.setPointer(0, 0, false);
  }
  // 器物跟着船摇，还会顺着横摇滑一点；悬停/点击也在这里收口
  deck.update(dt, pose);

  // ?dbg=deck：把船姿态与滑动量写进 DOM，验证"真的在动"而不是靠感觉
  if (query.get('dbg') === 'deck') {
    let el = document.getElementById('deck-dbg');
    if (!el) {
      el = document.createElement('pre');
      el.id = 'deck-dbg';
      el.style.cssText = 'position:fixed;left:0;top:0;display:none';
      document.body.appendChild(el);
    }
    el.textContent = deck.debugState();
  }

  // 无头截图：状态由 debugSettle 一次性摆好，不依赖时间推进
  if (demo === 'land' && demoStep === 0 && frameCount > 2) {
    demoStep = 1;
    game.debugLand(t);
    // ?demo=land&catcht=0.45：把甩鱼动画定在那一秒（逐帧核对用）
    const ct = query.get('catcht');
    if (ct !== null) game.debugCatchAt(Number(ct));
  }

  if (demoSettle && demoStep === 0 && frameCount > 2) {
    demoStep = 1;
    game.debugSettle(demoSettle as 'wait' | 'bite' | 'fight');
    if (demoSettle === 'bite') hud.toast('咬钩！');
  }

  // 演示模式：搏斗阶段按张力自动收线，截图里才有真实进度
  if (demoSettle && game.getPhase() === 'fight') {
    if (game.snapshot().tension < 0.62) game.pointerDown();
    else game.pointerUp();
  }

  // 钓鱼状态机（内部会驱动鱼竿、鱼线、浮标）
  // 主页/回港打开时**整段暂停**：不然在商店里挑装备的十秒钟里，
  // 水下的鱼会咬钩然后又脱钩，回来只看到"线松了"
  if (!screens.isOpen()) {
    game.update(dt, t);

    // 竿梢余振：叠在状态机算出的弯度之上，衰减完就彻底交还
    if (twang > 0.002) {
      twang = Math.max(0, twang - dt * 2.0);
      // 振幅 0.26 → 0.09：setBend 的数值改成"挠度比例"之后（内部 ×4
      // 换成折角），原来的 0.26 会抖出 60° 的弯，竿像根面条
      rig.setBend(0.04 + Math.sin(twang * 26) * 0.09 * twang);
    }

    const snap = game.snapshot();
    hud.update(snap);
    sfx.setFight(snap.phase === 'fight', snap.tension, snap.reeling, dt);
  } else {
    sfx.setFight(false, 0, false, dt);
  }

  // ?dbg=1：把浮标的世界坐标与屏幕坐标写进 DOM，排查"浮标去哪儿了"
  if (query.get('dbg') === '1') {
    const v = rig.float.position.clone().project(camera);
    let el = document.getElementById('float-dbg');
    if (!el) {
      el = document.createElement('pre');
      el.id = 'float-dbg';
      el.style.cssText = 'position:fixed;left:0;top:0;display:none';
      document.body.appendChild(el);
    }
    el.textContent = `vis=${rig.float.visible} world=(${rig.float.position.x.toFixed(2)},${rig.float.position.y.toFixed(3)},${rig.float.position.z.toFixed(2)}) screen=(${((v.x + 1) / 2 * innerWidth).toFixed(0)},${((1 - v.y) / 2 * innerHeight).toFixed(0)}) z=${v.z.toFixed(3)}`;
  }


  pipeline.render();

  fpsAccum += dt;
  fpsFrames++;
  if (fpsAccum >= 0.5) {
    hud.setFps(fpsFrames / fpsAccum);
    fpsAccum = 0;
    fpsFrames = 0;
  }

  requestAnimationFrame(tick);
}

if (selftest) window.setTimeout(runSelfTest, 600);

// 头一回来不知道甲板能点：给一次轻提示（演示与自检模式不弹，主页打开时由 onStart 弹）
if (!selftest && !query.get('demo') && query.get('skipintro') === '1') {
  window.setTimeout(() => hud.toast('点右上角 ≡ 查看操作'), 3200);
}

/* ---------------- 主页 ---------------- */
// 正常开局先停在码头；调试与自检直进场景
const skipHome =
  selftest ||
  query.get('demo') !== null ||
  query.get('skipintro') === '1' ||
  query.get('act') !== null ||
  query.get('hover') !== null;
if (!skipHome) screens.showHome();
else if (!selftest && query.get('demo') === null) {
  window.setTimeout(() => hud.toast('点右上角 ≡ 查看操作'), 3200);
}

// 无头验证：?act=bucket|cooler|anchor 触发一次互动，?hover=cooler 强制悬停
// ?clicks=1600,900 上的一串真实点击，用来验证"点开→再点关"这类闭环
const clicksArg = query.get('clicks');
if (clicksArg) {
  for (const spec of clicksArg.split(';')) {
    const [xy, delay] = spec.split('@');
    const [cx, cy] = xy.split(',').map(Number);
    window.setTimeout(() => {
      const opts = {
        clientX: cx,
        clientY: cy,
        pointerId: 991,
        button: 0,
        buttons: 1,
        bubbles: true,
        cancelable: true,
        pointerType: 'mouse' as const,
      };
      canvas.dispatchEvent(new PointerEvent('pointerdown', opts));
      canvas.dispatchEvent(new PointerEvent('pointerup', { ...opts, buttons: 0 }));
    }, Number(delay ?? 700));
  }
}

// ?mark=cooler：把该器物的投影点画成一个红十字，核对屏幕坐标与命中
const markArg = query.get('mark');
if (markArg) {
  window.setInterval(() => {
    const it = deckItems.find((i) => i.id === markArg);
    if (!it) return;
    const v = it.root.position.clone();
    v.y += it.height * 0.5;
    v.project(camera);
    let el = document.getElementById('mark-dbg');
    if (!el) {
      el = document.createElement('div');
      el.id = 'mark-dbg';
      el.style.cssText =
        'position:fixed;width:14px;height:14px;margin:-7px 0 0 -7px;border-radius:50%;' +
        'background:#ff2f2f;box-shadow:0 0 0 2px #fff;z-index:999;pointer-events:none';
      document.body.appendChild(el);
      const info = document.createElement('pre');
      info.id = 'mark-info';
      info.style.cssText = 'position:fixed;left:0;top:0;display:none';
      document.body.appendChild(info);
    }
    el.style.left = `${((v.x + 1) / 2) * window.innerWidth}px`;
    el.style.top = `${((1 - v.y) / 2) * window.innerHeight}px`;
    const info = document.getElementById('mark-info')!;
    info.textContent = `css=${el.style.left},${el.style.top} win=${window.innerWidth}x${window.innerHeight} rect=${canvas.getBoundingClientRect().width}x${canvas.getBoundingClientRect().height}`;
  }, 400);
}

// ?pick=x,y：把一次命中判定写进 DOM，核对点击坐标到底落在哪件器物上
const pickArg = query.get('pick');
if (pickArg) {
  const [px, py] = pickArg.split(',').map(Number);
  window.setTimeout(() => {
    const el = document.createElement('pre');
    el.id = 'pick-dbg';
    el.style.cssText = 'position:fixed;left:0;top:0;display:none';
    el.textContent = `pick(${px},${py})=${deck.debugPick(px, py) || '(none)'}`;
    document.body.appendChild(el);
  }, 900);
}

const actId = query.get('act');
if (actId) {
  // ?repeat=n：同一件器物连按 n 下（验证"海上点饵盒依次轮换"这类多步逻辑）
  const n = Math.max(1, Math.min(8, Number(query.get('repeat') ?? 1)));
  const t0 = Number(query.get('actdelay') ?? 700);
  for (let i = 0; i < n; i++) window.setTimeout(() => deck.debugActivate(actId), t0 + i * 460);
}
const hoverId = query.get('hover');
if (hoverId) {
  window.setTimeout(
    () => deck.debugHover(hoverId, Number(query.get('hx') ?? 700), Number(query.get('hy') ?? 470)),
    400,
  );
}

// ?help=1：直接把说明窗打开，方便截图核对排版
if (query.get('help') === '1') {
  window.setTimeout(() => hud.openHelp(), 500);
}
// ?stroke=0.1..1：把上甩动作冻在某个进度，核对姿势（无头截图用）
const strokeArg = Number(query.get('stroke') ?? -1);
if (strokeArg >= 0) window.setTimeout(() => game.debugSnapStroke(strokeArg), 600);

// ?pourhold=1：把倒水动作定在中段，方便检查水流与湿痕
if (query.get('pourhold') === '1') deck.holdPour = true;

// 无头验证：?rod=charge 直接进蓄力姿势；?rod=strike 蓄满后松手
if (query.get('rod') === 'charge') {
  window.setTimeout(() => game.pointerDown(), 400);
}
if (query.get('rod') === 'strike') {
  window.setTimeout(() => game.pointerDown(), 300);
  window.setTimeout(() => game.pointerUp(), 1700);
}
// ?port=1 打开回港界面；?inspect=1 打开冷藏箱特写（截图用：跳过过渡直接到位）
if (query.get('port') === '1') window.setTimeout(() => screens.showPort(), 500);
// ?inspect=cooler|1：直接进冷箱特写（跳过推轨，截图用）
const inspectArg = query.get('inspect');
if (inspectArg) {
  window.setTimeout(() => {
    const it = deckItems.find((i) => i.id === 'cooler');
    if (!it) return;
    deck.debugSnapLid();
    inspect?.open(it.root);
    inspect?.debugSnap();
  }, 600);
}
// ?tackle=1：直接开饵盒面板（截图用）
if (query.get('tackle') === '1') window.setTimeout(() => screens.showTackle(), 600);
// ?cash=5000：截图/联调时给一笔钱，看商店的可购买态（不写存档）
const cash = Number(query.get('cash') ?? 0);
if (cash > 0) {
  economy.money = cash;
  hud.updateHold(economy.hold, economy.capacity, economy.money);
  screens.refresh();
}
// ?fishgrid=石斑：把名字/科/目匹配的鱼铺成一屏，核对贴图与偏色
const gridArg = query.get('fishgrid');
if (gridArg) {
  window.setTimeout(() => {
    const list = SPECIES.filter(
      (s) =>
        gridArg === '*' ||
        s.family.includes(gridArg) ||
        s.order.includes(gridArg) ||
        s.name.includes(gridArg) ||
        s.alias.includes(gridArg),
    ).slice(0, 60);
    const host = document.createElement('div');
    host.id = 'fish-grid-dbg';
    host.style.cssText =
      'position:fixed;inset:0;z-index:9999;display:grid;grid-template-columns:repeat(8,minmax(0,1fr));' +
      'gap:2px;background:#eef7fb;padding:6px;font:9px/1.2 sans-serif;color:#123';
    host.innerHTML = list
      .map(
        (s) => `<div style="display:flex;flex-direction:column;align-items:center;overflow:hidden">
          <img src="${fishImg({ base: s.art, hue: s.hue })}" style="width:100%;height:46px;object-fit:contain;filter:${fishFilter({ base: s.art, hue: s.hue, sat: s.sat, bri: s.bri })}">
          <span style="color:#234">${s.name}</span></div>`,
      )
      .join('');
    document.body.appendChild(host);
  }, 700);
}

/* ?uidebug=1：把关键面板的 getBoundingClientRect 写进 DOM。
 * 竖屏适配最容易犯的错是"窗口比视口宽 / 按钮低于 24px"，
 * 截图看不准，直接量矩形最省事（也方便以后回归）。 */
if (query.get('uidebug') === '1') {
  window.setTimeout(() => {
    const ids = [
      'hud-main', 'hud-hold', 'cast-guide', 'hold-tab', 'hud-catch', 'hud-help',
      'home-win', 'port-win', 'tackle-win', 'warehouse-win', 'achv-win', 'about-win', 'wh-detail',
    ];
    const lines: string[] = [`viewport=${window.innerWidth}x${window.innerHeight}`];
    for (const id of ids) {
      const el = document.getElementById(id);
      if (!el) continue;
      const r = el.getBoundingClientRect();
      const shown = !el.hidden && r.width > 0;
      if (!shown) continue;
      lines.push(
        `${id} ${Math.round(r.left)},${Math.round(r.top)} ${Math.round(r.width)}x${Math.round(r.height)}` +
          (r.right > window.innerWidth + 1 || r.bottom > window.innerHeight + 1 || r.left < -1 || r.top < -1
            ? ' OUT-OF-VIEW'
            : ''),
      );
    }
    const bad: string[] = [];
    for (const b of document.querySelectorAll<HTMLButtonElement>('button')) {
      const r = b.getBoundingClientRect();
      if (r.width > 0 && (r.height < 22 || r.width < 22)) {
        bad.push(`${(b.textContent ?? '').trim().slice(0, 6) || b.getAttribute('aria-label') || '?'} ${Math.round(r.width)}x${Math.round(r.height)}`);
      }
    }
    lines.push(`small-buttons(${bad.length})=${bad.slice(0, 8).join(' | ')}`);
    const el = document.createElement('pre');
    el.id = 'ui-dbg';
    el.style.cssText = 'position:fixed;left:0;top:0;display:none';
    el.textContent = lines.join('\n');
    document.body.appendChild(el);
  }, 1200);
}

// ?wh=1 / ?achv=1：直接打开仓库 / 成就（截图与冒烟用）
if (query.get('wh') === '1') window.setTimeout(() => screens.openWarehouse(), 700);
// ?whpick=0：仓库开好后点开第 0 条（详情窗排版核对）
const whPick = query.get('whpick');
if (whPick !== null) {
  window.setTimeout(() => screens.warehouse.debugPickIndex(Number(whPick)), 1200);
}
// ?makespec=2：把仓库第 2 条做成标本（验证钱、展示栏、标记三件事一起动）
const makeSpec = query.get('makespec');
if (makeSpec !== null) {
  window.setTimeout(() => {
    const f = economy.fishLog[Number(makeSpec)];
    if (!f) return;
    const r = economy.makeSpecimen(f.uid);
    screens.warehouse.show();
    const el = document.createElement('pre');
    el.id = 'spec-dbg';
    el.style.cssText = 'position:fixed;left:0;top:0;display:none';
    el.textContent = `make=${r.ok} cost=${r.cost} why=${r.why} shelf=${JSON.stringify(economy.shelf)} money=${economy.money}`;
    document.body.appendChild(el);
  }, 900);
}

// ?shelfmove=0,1：验证展示栏拖动换位（无头拖不了 dnd，直接调同一入口）
const shelfMove = query.get('shelfmove');
if (shelfMove) {
  const [a, b] = shelfMove.split(',').map(Number);
  window.setTimeout(() => {
    economy.moveSpecimen(a, b);
    const el = document.createElement('pre');
    el.id = 'shelf-dbg';
    el.style.cssText = 'position:fixed;left:0;top:0;display:none';
    el.textContent = `shelf=${JSON.stringify(economy.shelf)}`;
    document.body.appendChild(el);
  }, 900);
}
if (query.get('achv') === '1') window.setTimeout(() => screens.openAchievements(), 700);
if (query.get('about') === '1') window.setTimeout(() => screens.openAbout(), 700);

// ?buyLures=n：给钱并买下当日货架前 n 个（联调饵盒面板用）
const buyLures = Number(query.get('buyLures') ?? 0);
if (buyLures > 0) {
  economy.money = Math.max(economy.money, 20000);
  for (const l of shopStock(time.day, 6).slice(0, buyLures)) economy.buyLure(l.id);
  deck.syncTackle();
  screens.refresh();
}


// ?start=1：自动点"出海"，用来验证主页关闭后 HUD 是否恢复
if (query.get('start') === '1') {
  window.setTimeout(() => (document.getElementById('home-start') as HTMLButtonElement | null)?.click(), 600);
}

// ?auto=1：出海后直接把竿挂上自动架（无头验证"挂机会不会自己上鱼"）
if (query.get('auto') === '1') {
  window.setTimeout(() => game.setAuto(true), 1200);
}

// ?dbg=rod：把竿/卷线器状态写成 DOM，供无头浏览器读取
if (query.get('dbg') === 'rod') {
  const el = document.createElement('pre');
  el.id = 'rod-dbg';
  el.style.cssText = 'position:fixed;left:0;top:0;z-index:99;font-size:11px;opacity:.01;pointer-events:none';
  document.body.appendChild(el);
  window.setInterval(() => {
    el.textContent = JSON.stringify(game.debugRod());
  }, 120);
}

// ?dbg=catch：上鱼甩鱼动画的进度、鱼在屏幕上的占比（验证"甩到脸前、看着很大"）
if (query.get('dbg') === 'catch') {
  const el = document.createElement('pre');
  el.id = 'catch-dbg';
  el.style.cssText = 'position:fixed;left:0;top:0;z-index:99;font-size:11px;opacity:.01;pointer-events:none';
  document.body.appendChild(el);
  window.setInterval(() => {
    el.textContent = game.catchDebug();
  }, 40);
}

tick();
