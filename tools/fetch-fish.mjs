#!/usr/bin/env node
/**
 * P1：真实鱼种科普表（MIT 兼容路线）
 *
 * 只从两个 CC BY 4.0 数据源取**分类主干与来源 id**：
 *   - GBIF Species API（https://api.gbif.org/v1/species，CC BY 4.0，需引用）
 *   - WoRMS REST API（https://www.marinespecies.org/rest/，CC BY 4.0，需引用）
 *
 * 中文名、别名、分布、习性、特征、食用全部是本项目自写短句，
 * 不使用 FishBase / iNaturalist 的 CC BY-NC 内容，也不整段搬运任何百科。
 *
 * 运行：node tools/fetch-fish.mjs
 * 产出：src/data/fish.zh.json
 * 网络结果缓存在 .workbuddy/fish-api-cache.json（不入库），重复运行很快。
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = resolve(ROOT, 'src/data/fish.zh.json');
const CACHE = resolve(ROOT, '.workbuddy/fish-api-cache.json');
const UA = 'abu-fishing-boat/0.5 (+https://github.com/lightningmc418/abu-fishing-boat)';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ------------------------------------------------------------------ */
/* 种子：中文科普字段 + 学名（用于向 GBIF / WoRMS 核对分类与来源 id）。  */
/* 长/重为常见成体的近似范围，只用于游戏数值与科普提示。               */
/* ------------------------------------------------------------------ */
const SEED = [
  // ---------- 近海 / 海洋 ----------
  { key: 'larimichthys-crocea', name: '大黄鱼', alias: '黄鱼、黄花鱼', latin: 'Larimichthys crocea', order: '鲈形目', family: '石首鱼科', genus: '黄鱼属', len: [30, 60], kg: [0.3, 1.5], rarity: '少见', active: ['dawn', 'dusk', 'night'], weather: ['clear', 'cloudy'], layer: 'mid',
    dist: '黄海中部以南至南海近海，东海种群最盛。', habit: '暖温性近海中下层鱼类，成鱼结群洄游，繁殖季会发出“咕咕”的鸣声。', feat: '体延长而侧扁，头钝圆、口大，体背侧金黄，鳞片小而圆。', use: '肉质细嫩，清蒸、红烧或香煎皆宜，是我国传统海产。' },
  { key: 'larimichthys-polyactis', name: '小黄鱼', alias: '黄花鱼、小鲜', latin: 'Larimichthys polyactis', order: '鲈形目', family: '石首鱼科', genus: '黄鱼属', len: [18, 30], kg: [0.08, 0.35], rarity: '常见', active: ['dawn', 'dusk', 'night'], weather: ['clear', 'cloudy'], layer: 'bottom',
    dist: '渤海、黄海至东海近海。', habit: '近底层鱼类，有季节性越冬与产卵洄游，常结群活动。', feat: '外形似大黄鱼但体形较小，鳞片较大，尾柄较短。', use: '肉嫩刺细，油炸、清蒸或晒成鱼鲞都常见。' },
  { key: 'pampus-argenteus', name: '银鲳', alias: '平鱼、白鲳、鲳鳊鱼', latin: 'Pampus argenteus', order: '鲈形目', family: '鲳科', genus: '鲳属', len: [20, 40], kg: [0.3, 1.2], rarity: '常见', active: ['dawn', 'dusk'], weather: ['clear', 'cloudy'], layer: 'mid',
    dist: '东海、南海近海，黄海也有分布。', habit: '近海中下层，喜成群在河口附近觅食。', feat: '体卵圆形、高而侧扁，银白光亮，背鳍与臀鳍镰刀状，尾鳍深叉。', use: '刺少肉嫩，清蒸或干煎都合适。' },
  { key: 'trichiurus-lepturus', name: '带鱼', alias: '牙带、刀鱼', latin: 'Trichiurus lepturus', order: '鲈形目', family: '带鱼科', genus: '带鱼属', len: [40, 110], kg: [0.2, 1.5], rarity: '常见', active: ['night', 'dusk'], weather: ['clear', 'cloudy', 'rain'], layer: 'mid',
    dist: '黄海、东海至南海近海。', habit: '凶猛肉食性中下层鱼，常夜间上浮追食小鱼虾。', feat: '体侧扁如长带，银白无鳞，口大齿锐，尾端细如鞭。', use: '干煎、红烧或清蒸，是我国产量很大的经济鱼。' },
  { key: 'scomberomorus-niphonius', name: '蓝点马鲛', alias: '鲅鱼、马鲛', latin: 'Scomberomorus niphonius', order: '鲈形目', family: '鲭科', genus: '马鲛属', len: [40, 90], kg: [1, 5], rarity: '少见', active: ['dawn', 'dusk'], weather: ['clear', 'cloudy'], layer: 'mid',
    dist: '黄渤海、东海。', habit: '中上层掠食鱼，游速快，常追击小鱼群。', feat: '体纺锤形，背部蓝黑带浅蓝横斑，吻尖、牙锋利。', use: '肉厚刺少，做鲅鱼饺子、熏鱼或红烧都常见。' },
  { key: 'scomber-japonicus', name: '日本鲭', alias: '鲐鱼、青花鱼', latin: 'Scomber japonicus', order: '鲈形目', family: '鲭科', genus: '鲭属', len: [22, 40], kg: [0.2, 1.0], rarity: '常见', active: ['dawn', 'day'], weather: ['clear', 'cloudy'], layer: 'surface',
    dist: '黄海、东海、南海。', habit: '中上层集群鱼类，季节性洄游明显。', feat: '体纺锤形，背侧青蓝带深色波状纹，腹侧银白。', use: '盐烤、醋渍或做罐头，油脂丰富。' },
  { key: 'decapterus-maruadsi', name: '蓝圆鲹', alias: '巴浪鱼、池鱼', latin: 'Decapterus maruadsi', order: '鲈形目', family: '鲹科', genus: '圆鲹属', len: [15, 30], kg: [0.08, 0.35], rarity: '常见', active: ['dawn', 'dusk'], weather: ['clear', 'cloudy', 'rain'], layer: 'mid',
    dist: '东海、南海近海。', habit: '中上层集群鱼类，有趋光性，常围绕礁区与河口活动。', feat: '体梭形侧扁，背侧蓝绿，尾柄上有一道棱鳞。', use: '干煎、煮汤或做鱼丸，是南方常见的“巴浪鱼”。' },
  { key: 'pagrus-major', name: '真鲷', alias: '加吉鱼、红立', latin: 'Pagrus major', order: '鲈形目', family: '鲷科', genus: '真鲷属', len: [30, 70], kg: [0.5, 4.0], rarity: '稀有', active: ['dawn', 'day'], weather: ['clear'], layer: 'bottom',
    dist: '黄渤海、东海、南海近岸。', habit: '近岸礁石区底栖肉食鱼，喜食贝类与甲壳类。', feat: '体红色，背侧散布蓝绿色斑点，额高口小，尾鳍叉形。', use: '清蒸、刺身或盐烤，常上宴席。' },
  { key: 'acanthopagrus-schlegelii', name: '黑鲷', alias: '乌颊、黑加吉', latin: 'Acanthopagrus schlegelii', order: '鲈形目', family: '鲷科', genus: '棘鲷属', len: [20, 50], kg: [0.3, 2.5], rarity: '少见', active: ['dawn', 'dusk'], weather: ['clear', 'cloudy'], layer: 'bottom',
    dist: '黄渤海、东海、南海近岸。', habit: '近岸礁石与堤坝附近的底层鱼，食性杂，也吃小鱼虾。', feat: '体灰黑带银，侧扁而高，背鳍硬棘发达。', use: '清蒸或红烧，也是海钓常见目标。' },
  { key: 'acanthopagrus-latus', name: '黄鳍棘鲷', alias: '黄脚立、黄鳍鲷', latin: 'Acanthopagrus latus', order: '鲈形目', family: '鲷科', genus: '棘鲷属', len: [15, 35], kg: [0.15, 1.0], rarity: '少见', active: ['dawn', 'dusk'], weather: ['clear', 'cloudy'], layer: 'bottom',
    dist: '东海以南海湾与河口，华南沿海常见。', habit: '近岸底层鱼，能进入咸淡水水域。', feat: '体银灰，腹鳍与臀鳍黄色，尾鳍边缘暗色，背鳍棘强硬。', use: '清蒸、香煎或做汤。' },
  { key: 'epinephelus-akaara', name: '赤点石斑鱼', alias: '花斑、红斑', latin: 'Epinephelus akaara', order: '鲈形目', family: '鮨科', genus: '石斑鱼属', len: [20, 45], kg: [0.3, 1.5], rarity: '稀有', active: ['dawn', 'dusk'], weather: ['clear'], layer: 'bottom',
    dist: '东海、南海岩礁海区。', habit: '暖温性底层鱼，多独居在礁洞附近，肉食。', feat: '体红褐色，全身散布橙红色小斑点，口大。', use: '清蒸或红烧，是名贵食用鱼。' },
  { key: 'epinephelus-awoara', name: '青石斑鱼', alias: '青斑、青石斑', latin: 'Epinephelus awoara', order: '鲈形目', family: '鮨科', genus: '石斑鱼属', len: [20, 40], kg: [0.2, 1.2], rarity: '少见', active: ['dusk', 'night'], weather: ['clear', 'cloudy'], layer: 'bottom',
    dist: '黄渤海至南海近岸岩礁。', habit: '礁区底层鱼，昼伏夜出，肉食。', feat: '体青灰色，体侧有数条深色斜带，体表斑纹较细。', use: '清蒸最能吃出鲜味。' },
  { key: 'epinephelus-coioides', name: '斜带石斑鱼', alias: '石斑鱼、青斑', latin: 'Epinephelus coioides', order: '鲈形目', family: '鮨科', genus: '石斑鱼属', len: [40, 100], kg: [1.5, 15], rarity: '稀有', active: ['dusk', 'night'], weather: ['clear', 'cloudy'], layer: 'bottom',
    dist: '南海、台湾海峡。', habit: '岩礁与珊瑚礁区底层肉食鱼，生长较快。', feat: '体淡褐色，体侧有数条深色斜带，头部与体侧带小斑点。', use: '清蒸或煲汤，养殖量也很大。' },
  { key: 'epinephelus-lanceolatus', name: '鞍带石斑鱼', alias: '龙趸、猪羔斑', latin: 'Epinephelus lanceolatus', order: '鲈形目', family: '鮨科', genus: '石斑鱼属', len: [100, 250], kg: [30, 200], rarity: '珍稀', active: ['dusk', 'night'], weather: ['clear'], layer: 'bottom',
    dist: '南海、台湾沿海珊瑚礁区。', habit: '大型礁区肉食鱼，性迟缓但吞食范围大。', feat: '体巨大，体侧有不规则鞍状深斑，幼鱼偏黄色。', use: '巨物，清蒸或分切煲汤。' },
  { key: 'lateolabrax-maculatus', name: '花鲈', alias: '七星鲈、花寨', latin: 'Lateolabrax maculatus', order: '鲈形目', family: '花鲈科', genus: '花鲈属', len: [40, 90], kg: [1, 8], rarity: '少见', active: ['dawn', 'dusk', 'night'], weather: ['clear', 'cloudy', 'rain'], layer: 'mid',
    dist: '渤海至南海近岸与河口。', habit: '广盐性肉食鱼，常逆流进入淡水，性凶猛。', feat: '体延长侧扁，背侧青灰散布黑斑，口大、下颌稍突出。', use: '清蒸、红烧或做鱼片。' },
  { key: 'siniperca-chuatsi', name: '鳜', alias: '桂鱼、季花鱼', latin: 'Siniperca chuatsi', order: '鲈形目', family: '鳜科', genus: '鳜属', len: [25, 50], kg: [0.4, 2.0], rarity: '少见', active: ['dusk', 'night'], weather: ['clear', 'cloudy'], layer: 'bottom',
    dist: '长江、珠江、黑龙江等水系。', habit: '淡水底层肉食鱼，喜藏在水草与石缝附近。', feat: '体侧扁而高，黄绿色带不规则黑斑，口大。', use: '臭鳜鱼、清蒸鳜鱼都是名菜。' },
  { key: 'cyprinus-carpio', name: '鲤', alias: '鲤拐子、毛子', latin: 'Cyprinus carpio', order: '鲤形目', family: '鲤科', genus: '鲤属', len: [30, 90], kg: [0.5, 8], rarity: '常见', active: ['dawn', 'dusk'], weather: ['clear', 'cloudy', 'rain'], layer: 'bottom',
    dist: '全国淡水水域。', habit: '底层杂食鱼，适应力强，常在泥底翻找食物。', feat: '体侧扁而厚，鳞片大，口角有须两对，背鳍较长。', use: '红烧、糖醋或做汤。' },
  { key: 'carassius-auratus', name: '鲫', alias: '鲫瓜子、月鲫', latin: 'Carassius auratus', order: '鲤形目', family: '鲤科', genus: '鲫属', len: [12, 30], kg: [0.1, 0.8], rarity: '常见', active: ['dawn', 'day', 'dusk'], weather: ['clear', 'cloudy', 'rain'], layer: 'bottom',
    dist: '全国淡水水域。', habit: '底层杂食鱼，耐低氧，多在浅水与水草间觅食。', feat: '体侧扁背厚，无须，鳞片较大，尾鳍叉形。', use: '鲫鱼汤、红烧鲫鱼。' },
  { key: 'ctenopharyngodon-idella', name: '草鱼', alias: '鲩鱼、草鲩', latin: 'Ctenopharyngodon idella', order: '鲤形目', family: '鲤科', genus: '草鱼属', len: [40, 100], kg: [1, 12], rarity: '常见', active: ['dawn', 'dusk'], weather: ['clear', 'cloudy'], layer: 'mid',
    dist: '长江、珠江等水系，南北均有养殖。', habit: '中下层草食鱼，常成群活动。', feat: '体长筒形，背青绿、腹部银白，无须。', use: '水煮鱼、酸菜鱼常用鱼种。' },
  { key: 'hypophthalmichthys-molitrix', name: '鲢', alias: '白鲢、跳鲢', latin: 'Hypophthalmichthys molitrix', order: '鲤形目', family: '鲤科', genus: '鲢属', len: [40, 90], kg: [1, 10], rarity: '常见', active: ['dawn', 'day'], weather: ['clear', 'cloudy'], layer: 'surface',
    dist: '全国淡水水域，以长江中下游最典型。', habit: '中上层滤食性鱼，主食浮游植物，受惊善跳跃。', feat: '体侧扁，头较大，眼位低，鳞片细小。', use: '鱼头汤或做鱼丸。' },
  { key: 'hypophthalmichthys-nobilis', name: '鳙', alias: '花鲢、胖头鱼', latin: 'Hypophthalmichthys nobilis', order: '鲤形目', family: '鲤科', genus: '鳙属', len: [40, 110], kg: [1.5, 15], rarity: '常见', active: ['dawn', 'day'], weather: ['clear', 'cloudy'], layer: 'surface',
    dist: '全国淡水水域。', habit: '中上层滤食性鱼，主食浮游动物。', feat: '头大而宽，俗称胖头鱼，体侧有不规则黑斑。', use: '剁椒鱼头、鱼头汤。' },
  { key: 'mylopharyngodon-piceus', name: '青鱼', alias: '乌青、螺蛳青', latin: 'Mylopharyngodon piceus', order: '鲤形目', family: '鲤科', genus: '青鱼属', len: [60, 130], kg: [2, 20], rarity: '少见', active: ['dawn', 'dusk'], weather: ['clear', 'cloudy'], layer: 'mid',
    dist: '长江、珠江水系。', habit: '中下层肉食鱼，喜食螺蛳、蚌类。', feat: '体长筒形，青黑色，咽喉齿坚硬。', use: '红烧、熏鱼。' },
  { key: 'megalobrama-amblycephala', name: '团头鲂', alias: '武昌鱼、团头鳊', latin: 'Megalobrama amblycephala', order: '鲤形目', family: '鲤科', genus: '鲂属', len: [25, 45], kg: [0.3, 1.5], rarity: '少见', active: ['dawn', 'dusk'], weather: ['clear', 'cloudy'], layer: 'mid',
    dist: '长江中下游湖泊。', habit: '中下层草食鱼，喜栖息水草较多的静水水域。', feat: '体高侧扁呈菱形，腹棱完整，肉细。', use: '清蒸武昌鱼。' },
  { key: 'culter-alburnus', name: '翘嘴鲌', alias: '白鱼、鲌鱼', latin: 'Culter alburnus', order: '鲤形目', family: '鲤科', genus: '鲌属', len: [30, 90], kg: [0.3, 6], rarity: '少见', active: ['dawn', 'dusk'], weather: ['clear', 'cloudy'], layer: 'surface',
    dist: '全国江河湖泊。', habit: '中上层凶猛肉食鱼，游速快，善跳跃。', feat: '体细长侧扁，口上位，下颌上翘，银白。', use: '清蒸、干煎。' },
  { key: 'parabramis-pekinensis', name: '鳊', alias: '长春鳊、鲂鱼', latin: 'Parabramis pekinensis', order: '鲤形目', family: '鲤科', genus: '鳊属', len: [20, 40], kg: [0.2, 1.2], rarity: '常见', active: ['dawn', 'dusk'], weather: ['clear', 'cloudy'], layer: 'mid',
    dist: '长江、黑龙江等水系。', habit: '中下层草食鱼。', feat: '体高侧扁呈菱形，头小，银灰色。', use: '清蒸、红烧。' },
  { key: 'squaliobarbus-curriculus', name: '赤眼鳟', alias: '红眼鳟、红眼鱼', latin: 'Squaliobarbus curriculus', order: '鲤形目', family: '鲤科', genus: '赤眼鳟属', len: [20, 45], kg: [0.2, 1.5], rarity: '少见', active: ['dawn', 'dusk'], weather: ['clear', 'cloudy'], layer: 'mid',
    dist: '长江、珠江水系。', habit: '中上层杂食鱼，常混在草鱼群中。', feat: '形似草鱼，眼上缘有红斑，体侧银白。', use: '清蒸、煮汤。' },
  { key: 'tachysurus-fulvidraco', name: '黄颡鱼', alias: '黄骨、昂刺、嘎鱼', latin: 'Tachysurus fulvidraco', order: '鲇形目', family: '鲿科', genus: '黄颡鱼属', len: [10, 20], kg: [0.05, 0.25], rarity: '常见', active: ['dusk', 'night'], weather: ['clear', 'cloudy', 'rain'], layer: 'bottom',
    dist: '全国淡水水域。', habit: '底层杂食鱼，昼伏夜出。', feat: '体无鳞，黄褐色，口周有须，背鳍与胸鳍硬棘带毒腺。', use: '煮汤、红烧，处理时小心硬棘。' },
  { key: 'silurus-asotus', name: '鲇', alias: '土鲶、鲶巴郎', latin: 'Silurus asotus', order: '鲇形目', family: '鲇科', genus: '鲇属', len: [30, 80], kg: [0.3, 4], rarity: '常见', active: ['night', 'dusk'], weather: ['clear', 'cloudy', 'rain'], layer: 'bottom',
    dist: '全国淡水水域。', habit: '底层肉食鱼，夜间活动，喜藏于洞穴。', feat: '体长无鳞，灰褐色带斑，头宽扁，口周有须。', use: '炖煮、红烧。' },
  { key: 'misgurnus-anguillicaudatus', name: '泥鳅', alias: '鳅、鱼鳅', latin: 'Misgurnus anguillicaudatus', order: '鲤形目', family: '鳅科', genus: '泥鳅属', len: [8, 20], kg: [0.01, 0.08], rarity: '常见', active: ['dawn', 'dusk'], weather: ['clear', 'cloudy', 'rain'], layer: 'bottom',
    dist: '全国淡水水域。', habit: '底层小型鱼，耐低氧，常钻入泥中。', feat: '体细长圆柱形，黄褐色带黑斑，口周有须。', use: '红烧、煮汤。' },
  { key: 'monopterus-albus', name: '黄鳝', alias: '鳝鱼、鳝丝', latin: 'Monopterus albus', order: '合鳃鱼目', family: '合鳃鱼科', genus: '黄鳝属', len: [25, 70], kg: [0.05, 0.5], rarity: '常见', active: ['night', 'dusk'], weather: ['clear', 'cloudy', 'rain'], layer: 'bottom',
    dist: '全国淡水水域。', habit: '底层穴居肉食鱼，夜间活动。', feat: '体细长似蛇、无鳞，黄褐色，无胸鳍与腹鳍。', use: '鳝丝、红烧鳝段。' },
  { key: 'anguilla-japonica', name: '日本鳗鲡', alias: '鳗鱼、白鳗', latin: 'Anguilla japonica', order: '鳗鲡目', family: '鳗鲡科', genus: '鳗鲡属', len: [40, 90], kg: [0.3, 1.5], rarity: '稀有', active: ['night'], weather: ['clear', 'cloudy', 'rain'], layer: 'bottom',
    dist: '长江、珠江等入海江河及沿海。', habit: '降海洄游鱼类，成鱼游向深海产卵。', feat: '体长圆筒形，背灰黑、腹白，无鳞。', use: '蒲烧、清蒸。' },
  { key: 'anguilla-marmorata', name: '花鳗鲡', alias: '鲈鳗、花鳗', latin: 'Anguilla marmorata', order: '鳗鲡目', family: '鳗鲡科', genus: '鳗鲡属', len: [60, 150], kg: [1, 12], rarity: '珍稀', active: ['night'], weather: ['rain', 'cloudy'], layer: 'bottom',
    dist: '华南沿海、台湾及海南岛溪河。', habit: '大型降海洄游鱼类，多在夜间活动。', feat: '体大型，背侧黄褐带云状黑斑。', use: '属保护动物，误捕应放流。' },
  { key: 'gadus-macrocephalus', name: '太平洋鳕', alias: '大头鳕、鳕鱼', latin: 'Gadus macrocephalus', order: '鳕形目', family: '鳕科', genus: '鳕属', len: [25, 70], kg: [0.5, 4], rarity: '少见', active: ['dawn', 'dusk'], weather: ['clear', 'cloudy'], layer: 'bottom',
    dist: '黄海北部、渤海冷水区。', habit: '冷水性底层肉食鱼。', feat: '体延长，背鳍三个，颏部有一短须，灰褐色带斑。', use: '香煎、做鱼排。' },
  { key: 'mugil-cephalus', name: '鲻', alias: '乌鱼、乌鲻', latin: 'Mugil cephalus', order: '鲻形目', family: '鲻科', genus: '鲻属', len: [25, 70], kg: [0.3, 4], rarity: '常见', active: ['dawn', 'day'], weather: ['clear', 'cloudy'], layer: 'surface',
    dist: '黄渤海、东海、南海河口与近岸。', habit: '广盐性底层滤食鱼，常入河口。', feat: '体长梭形，背青灰、腹银白，眼大，体侧有纵纹。', use: '香煎、做鱼丸，鱼子也很常见。' },
  { key: 'planiliza-haematocheila', name: '鮻', alias: '梭鱼、红眼梭鲻', latin: 'Planiliza haematocheila', order: '鲻形目', family: '鲻科', genus: '鮻属', len: [20, 60], kg: [0.2, 2.5], rarity: '常见', active: ['dawn', 'day'], weather: ['clear', 'cloudy'], layer: 'bottom',
    dist: '黄渤海、东海近岸河口。', habit: '河口近岸底层鱼，耐低盐。', feat: '形似鲻但眼较小，尾鳍凹入，银白色。', use: '红烧、香煎。' },
  { key: 'paralichthys-olivaceus', name: '牙鲆', alias: '比目鱼、左口鱼', latin: 'Paralichthys olivaceus', order: '鲽形目', family: '牙鲆科', genus: '牙鲆属', len: [30, 80], kg: [0.5, 5], rarity: '少见', active: ['dusk', 'night'], weather: ['clear', 'cloudy'], layer: 'bottom',
    dist: '黄渤海、东海沙泥底海区。', habit: '底层肉食鱼，常埋沙伏击猎物。', feat: '体扁平卵圆，两眼位于左侧，有眼侧灰褐带斑。', use: '清蒸、红烧。' },
  { key: 'cynoglossus-semilaevis', name: '半滑舌鳎', alias: '龙舌鱼、牛舌鳎', latin: 'Cynoglossus semilaevis', order: '鲽形目', family: '舌鳎科', genus: '舌鳎属', len: [30, 70], kg: [0.3, 2.5], rarity: '稀有', active: ['night', 'dusk'], weather: ['clear', 'cloudy'], layer: 'bottom',
    dist: '黄渤海沙泥底海区。', habit: '底层肉食鱼，适应较低水温。', feat: '体扁长如舌，两眼位于左侧，有眼侧褐灰带斑。', use: '清蒸、红烧，刺少肉细。' },
  { key: 'takifugu-rubripes', name: '红鳍东方鲀', alias: '河豚、艇巴', latin: 'Takifugu rubripes', order: '鲀形目', family: '鲀科', genus: '东方鲀属', len: [30, 70], kg: [0.5, 4], rarity: '稀有', active: ['dawn', 'dusk'], weather: ['clear', 'cloudy'], layer: 'mid',
    dist: '黄渤海、东海近海。', habit: '近海底层肉食鱼，遇险会把身体鼓成球。', feat: '体圆润，背黑褐、腹白，胸鳍后有一黑斑，内脏含河豚毒素。', use: '须由专业人员处理后方可食用。' },
  { key: 'thamnaconus-modestus', name: '绿鳍马面鲀', alias: '剥皮鱼、马面鱼', latin: 'Thamnaconus modestus', order: '鲀形目', family: '单角鲀科', genus: '马面鲀属', len: [18, 35], kg: [0.1, 0.6], rarity: '少见', active: ['dawn', 'dusk'], weather: ['clear', 'cloudy'], layer: 'mid',
    dist: '黄海、东海近海。', habit: '近海底层鱼，常结成大群。', feat: '体侧扁呈菱形，皮厚无鳞，背鳍第一鳍棘粗长。', use: '剥皮后干煎或香烤。' },
  { key: 'thunnus-albacares', name: '黄鳍金枪鱼', alias: '黄鳍吞拿', latin: 'Thunnus albacares', order: '鲈形目', family: '鲭科', genus: '金枪鱼属', len: [100, 200], kg: [15, 100], rarity: '稀有', active: ['dawn', 'day'], weather: ['clear'], layer: 'surface',
    dist: '南海、台湾以东外海。', habit: '大洋性上层鱼，高速洄游，常随暖流活动。', feat: '体纺锤形，背部深蓝，背鳍、腹鳍及臀鳍黄色，尾柄细。', use: '刺身、生食或做鱼排。' },
  { key: 'thunnus-orientalis', name: '太平洋蓝鳍金枪鱼', alias: '黑鲔、蓝鳍吞拿', latin: 'Thunnus orientalis', order: '鲈形目', family: '鲭科', genus: '金枪鱼属', len: [150, 300], kg: [60, 300], rarity: '珍稀', active: ['dawn', 'day'], weather: ['clear'], layer: 'mid',
    dist: '黄东海、西北太平洋。', habit: '大洋性鱼，季节性洄游，可作长距离跨洋移动。', feat: '体粗壮，背侧蓝黑、腹部银白，尾柄有隆起脊。', use: '刺身、寿司，属高价值渔获。' },
  { key: 'katsuwonus-pelamis', name: '鲣', alias: '正鲣、柴鱼', latin: 'Katsuwonus pelamis', order: '鲈形目', family: '鲭科', genus: '鲣属', len: [40, 90], kg: [1.5, 10], rarity: '少见', active: ['dawn', 'day'], weather: ['clear', 'cloudy'], layer: 'surface',
    dist: '南海、台湾以东外海。', habit: '大洋性上层鱼，结成大群追食小鱼。', feat: '体纺锤形，背侧蓝黑有纵纹，腹部银白，尾鳍新月形。', use: '制作鲣节、刺身或罐头。' },
  { key: 'sardinops-sagax', name: '远东拟沙丁鱼', alias: '沙丁鱼、鰯', latin: 'Sardinops sagax', order: '鲱形目', family: '鲱科', genus: '拟沙丁鱼属', len: [15, 30], kg: [0.05, 0.25], rarity: '常见', active: ['dawn', 'day'], weather: ['clear', 'cloudy'], layer: 'surface',
    dist: '黄渤海、东海近海。', habit: '中上层集群鱼类，随水温变化洄游。', feat: '体侧扁梭形，背青绿、腹银白，体侧有一列小斑点。', use: '罐头、盐烤或做饵料。' },
  { key: 'engraulis-japonicus', name: '鳀', alias: '鳀鱼、海蜒', latin: 'Engraulis japonicus', order: '鲱形目', family: '鳀科', genus: '鳀属', len: [8, 16], kg: [0.005, 0.03], rarity: '常见', active: ['dawn', 'day'], weather: ['clear', 'cloudy'], layer: 'surface',
    dist: '黄渤海、东海。', habit: '中上层小型鱼，常密集成群。', feat: '体细长侧扁，背黑褐、腹银白，口大。', use: '做鱼露、晒鱼干或作饵料。' },
  { key: 'setipinna-taty', name: '黄鲫', alias: '黄雀、黄鲫鱼', latin: 'Setipinna taty', order: '鲱形目', family: '鳀科', genus: '黄鲫属', len: [10, 20], kg: [0.02, 0.1], rarity: '常见', active: ['dawn', 'dusk'], weather: ['clear', 'cloudy'], layer: 'mid',
    dist: '黄渤海、东海近海。', habit: '近海中上层小鱼，常集群活动。', feat: '体侧扁，背青黄、腹银白，口小。', use: '油炸或晒干，是常见小杂鱼。' },
  { key: 'coilia-nasus', name: '刀鲚', alias: '刀鱼、鲚鱼', latin: 'Coilia nasus', order: '鲱形目', family: '鳀科', genus: '鲚属', len: [15, 35], kg: [0.05, 0.3], rarity: '稀有', active: ['dawn', 'dusk'], weather: ['clear', 'cloudy'], layer: 'mid',
    dist: '长江中下游及河口。', habit: '溯河洄游鱼类，春季上溯产卵。', feat: '体侧扁长如刀，背青灰、腹银白，尾细长。', use: '清蒸或红烧，是“长江三鲜”之一。' },
  { key: 'plecoglossus-altivelis', name: '香鱼', alias: '香鱼、年鱼', latin: 'Plecoglossus altivelis', order: '胡瓜鱼目', family: '香鱼科', genus: '香鱼属', len: [12, 25], kg: [0.05, 0.2], rarity: '稀有', active: ['dawn', 'dusk'], weather: ['clear', 'cloudy'], layer: 'mid',
    dist: '东南沿海溪流与河口。', habit: '溯河洄游，幼鱼入河生长，寿命多约一年。', feat: '体细长侧扁，背青褐带小斑点，腹银白。', use: '盐烤香鱼，肉带清香。' },
  { key: 'protosalanx-hyalocranius', name: '大银鱼', alias: '银鱼、面条鱼', latin: 'Protosalanx hyalocranius', order: '胡瓜鱼目', family: '银鱼科', genus: '大银鱼属', len: [8, 16], kg: [0.005, 0.02], rarity: '少见', active: ['dawn', 'dusk'], weather: ['clear', 'cloudy'], layer: 'mid',
    dist: '黄渤海、东海河口及部分湖泊。', habit: '江海洄游的小型鱼，常在水体中上层活动。', feat: '体细长半透明，无鳞，银白色。', use: '银鱼炒蛋、银鱼羹。' },
  { key: 'elopichthys-bambusa', name: '鳡', alias: '鳡鱼、黄钻', latin: 'Elopichthys bambusa', order: '鲤形目', family: '鲤科', genus: '鳡属', len: [40, 120], kg: [1, 15], rarity: '稀有', active: ['dawn', 'dusk'], weather: ['clear', 'cloudy'], layer: 'mid',
    dist: '长江、珠江、黑龙江等水系。', habit: '中上层凶猛肉食鱼，游速极快。', feat: '体细长如梭，背青黄、腹白，口大无须。', use: '红烧、清蒸。' },
  { key: 'trachidermus-fasciatus', name: '松江鲈', alias: '四鳃鲈、松江鱼', latin: 'Trachidermus fasciatus', order: '鲉形目', family: '杜父鱼科', genus: '松江鲈属', len: [8, 15], kg: [0.02, 0.08], rarity: '珍稀', active: ['night', 'dusk'], weather: ['clear', 'cloudy'], layer: 'bottom',
    dist: '长江口、黄渤海沿海。', habit: '降海洄游的小型底栖鱼。', feat: '体前部平扁、后部侧扁，无鳞，鳃盖及背侧有斑纹。', use: '肉质细嫩，为传统名鱼；野生种群需保护。' },
  { key: 'miichthys-miiuy', name: '鮸', alias: '米鱼、鮸鱼', latin: 'Miichthys miiuy', order: '鲈形目', family: '石首鱼科', genus: '鮸属', len: [40, 80], kg: [1, 6], rarity: '少见', active: ['dawn', 'dusk'], weather: ['clear', 'cloudy'], layer: 'mid',
    dist: '东海、南海近海。', habit: '近海底层肉食鱼。', feat: '体延长侧扁，背灰褐、腹白，耳石发达。', use: '鮸鱼丸、清蒸。' },
  { key: 'nibea-albiflora', name: '黄姑鱼', alias: '黄姑、黄姑子', latin: 'Nibea albiflora', order: '鲈形目', family: '石首鱼科', genus: '黄姑鱼属', len: [20, 45], kg: [0.2, 1.5], rarity: '少见', active: ['dawn', 'dusk'], weather: ['clear', 'cloudy'], layer: 'mid',
    dist: '黄渤海、东海近海。', habit: '近海中下层鱼类，常结群活动。', feat: '体侧扁，背青灰、腹银白，体侧有细斜纹。', use: '清蒸、红烧。' },
  { key: 'collichthys-lucidus', name: '棘头梅童鱼', alias: '梅童、梅子鱼', latin: 'Collichthys lucidus', order: '鲈形目', family: '石首鱼科', genus: '梅童鱼属', len: [8, 16], kg: [0.02, 0.1], rarity: '常见', active: ['dawn', 'dusk'], weather: ['clear', 'cloudy'], layer: 'bottom',
    dist: '黄海、东海、南海近岸河口。', habit: '河口浅海底层小型鱼。', feat: '体小延长，头大钝圆，灰黄带褐。', use: '油炸、清蒸，肉嫩。' },
  { key: 'nemipterus-virgatus', name: '金线鱼', alias: '红衫鱼、红哥鲤', latin: 'Nemipterus virgatus', order: '鲈形目', family: '金线鱼科', genus: '金线鱼属', len: [15, 30], kg: [0.1, 0.5], rarity: '少见', active: ['dawn', 'dusk'], weather: ['clear', 'cloudy'], layer: 'bottom',
    dist: '东海、南海近海。', habit: '近海底层鱼类。', feat: '体侧扁延长，背红褐、腹银白，体侧有几条黄色纵线。', use: '清蒸、香煎。' },
  { key: 'clupea-pallasii', name: '太平洋鲱', alias: '鲱鱼、黄线鲱', latin: 'Clupea pallasii', order: '鲱形目', family: '鲱科', genus: '鲱属', len: [20, 40], kg: [0.2, 0.8], rarity: '少见', active: ['dawn', 'day'], weather: ['clear', 'cloudy'], layer: 'mid',
    dist: '黄海冷水区。', habit: '冷水性中上层鱼，集群活动。', feat: '体侧扁纺锤形，背青蓝、腹银白，鳞片易脱落。', use: '盐渍、烤制或做罐头。' },
  { key: 'konosirus-punctatus', name: '斑鰶', alias: '花鰶、油筒鱼', latin: 'Konosirus punctatus', order: '鲱形目', family: '鲱科', genus: '鰶属', len: [12, 25], kg: [0.05, 0.3], rarity: '常见', active: ['dawn', 'day'], weather: ['clear', 'cloudy'], layer: 'surface',
    dist: '黄渤海、东海近岸。', habit: '近海中上层鱼，常进入河口。', feat: '体侧扁，背青绿、腹银白，体侧有一块大黑斑。', use: '红烧、晒干。' },
  { key: 'muraenesox-cinereus', name: '海鳗', alias: '牙鳗、海鳗鲡', latin: 'Muraenesox cinereus', order: '鳗鲡目', family: '海鳗科', genus: '海鳗属', len: [50, 130], kg: [0.5, 8], rarity: '少见', active: ['night', 'dusk'], weather: ['clear', 'cloudy', 'rain'], layer: 'bottom',
    dist: '黄海、东海、南海近海。', habit: '近海底层肉食鱼，性凶猛。', feat: '体长圆柱形，无鳞，背灰褐、腹白，牙齿尖锐。', use: '鳗鱼羹、红烧。' },
  { key: 'thunnus-obesus', name: '大眼金枪鱼', alias: '大目鲔、大眼吞拿', latin: 'Thunnus obesus', order: '鲈形目', family: '鲭科', genus: '金枪鱼属', len: [100, 200], kg: [30, 150], rarity: '稀有', active: ['dawn', 'dusk'], weather: ['clear'], layer: 'mid',
    dist: '南海、台湾以东外海。', habit: '大洋性鱼，常在较深水层活动，昼夜垂直移动。', feat: '体粗壮圆润，眼大，背蓝黑、腹白。', use: '刺身或罐头。' },
  { key: 'xiphias-gladius', name: '剑鱼', alias: '剑鱼、箭鱼', latin: 'Xiphias gladius', order: '鲈形目', family: '剑鱼科', genus: '剑鱼属', len: [150, 300], kg: [50, 300], rarity: '珍稀', active: ['dusk', 'night'], weather: ['clear'], layer: 'mid',
    dist: '南海、台湾以东外海。', habit: '大洋性上层凶猛鱼，游速极快。', feat: '上颌延长成剑状，体流线形，背蓝黑、腹银白。', use: '煎鱼排、刺身。' },
  { key: 'mola-mola', name: '翻车鲀', alias: '翻车鱼、曼波鱼', latin: 'Mola mola', order: '鲀形目', family: '翻车鲀科', genus: '翻车鲀属', len: [100, 300], kg: [200, 2000], rarity: '传说', active: ['day', 'dusk'], weather: ['clear'], layer: 'surface',
    dist: '南海、台湾以东外海。', habit: '大洋性鱼类，常侧浮水面晒太阳，主食水母。', feat: '体侧扁近圆形似盘，背鳍与臀鳍高长，尾鳍退化。', use: '体大肉少，多作观赏或放流。' },
];

/* ------------------------------------------------------------------ */
/* 网络 + 缓存                                                         */
/* ------------------------------------------------------------------ */
let cache = {};
if (existsSync(CACHE)) {
  try { cache = JSON.parse(readFileSync(CACHE, 'utf8')); } catch { cache = {}; }
}
let dirty = 0;
function flushCache() {
  if (!dirty) return;
  mkdirSync(dirname(CACHE), { recursive: true });
  writeFileSync(CACHE, JSON.stringify(cache));
  dirty = 0;
}
async function getJson(url, tag) {
  if (cache[url] !== undefined) return cache[url];
  let lastErr;
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 20000);
      const res = await fetch(url, {
        headers: { 'User-Agent': UA, Accept: 'application/json' },
        signal: ctrl.signal,
      });
      clearTimeout(timer);
      if (res.status === 404) { cache[url] = null; dirty++; return null; }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      cache[url] = data;
      dirty++;
      if (dirty >= 8) flushCache();
      await sleep(90);
      return data;
    } catch (err) {
      lastErr = err;
      await sleep(600 * (attempt + 1));
    }
  }
  console.warn(`  ! ${tag}: ${lastErr?.message ?? lastErr}`);
  return null;
}

async function gbifFor(sp) {
  const url = `https://api.gbif.org/v1/species/match?name=${encodeURIComponent(sp.latin)}&kingdom=Animalia&verbose=true`;
  const m = await getJson(url, `GBIF match ${sp.latin}`);
  if (!m || !m.usageKey) return null;
  let key = m.usageKey;
  if (m.status === 'SYNONYM' && m.acceptedUsageKey) key = m.acceptedUsageKey;
  const rec = await getJson(`https://api.gbif.org/v1/species/${key}`, `GBIF species ${key}`);
  if (!rec) return null;
  return {
    key: rec.key ?? key,
    scientificName: rec.canonicalName ?? m.canonicalName ?? null,
    authorship: (rec.authorship ?? '').trim() || null,
    status: rec.taxonomicStatus ?? m.status ?? null,
    order: rec.order ?? m.order ?? null,
    family: rec.family ?? m.family ?? null,
    genus: rec.genus ?? m.genus ?? null,
    matchType: m.matchType ?? null,
    note: m.note ?? null,
  };
}

async function wormsFor(sp) {
  const url = `https://www.marinespecies.org/rest/AphiaRecordsByName/${encodeURIComponent(sp.latin)}?like=false&marine_only=false`;
  const list = await getJson(url, `WoRMS ${sp.latin}`);
  if (!Array.isArray(list) || !list.length) return null;
  const hit = list.find((x) => x.status === 'accepted') || list.find((x) => x.valid_AphiaID) || list[0];
  const id = hit.valid_AphiaID || hit.AphiaID;
  let rec = hit;
  if (hit.status !== 'accepted' || hit.rank !== 'Species') {
    const full = await getJson(`https://www.marinespecies.org/rest/AphiaRecordByAphiaID/${id}`, `WoRMS record ${id}`);
    if (Array.isArray(full) && full.length) rec = full[0];
    else if (full && typeof full === 'object') rec = full;
  }
  return {
    aphiaId: rec.AphiaID ?? id,
    scientificName: rec.scientificname ?? null,
    authority: rec.authority ?? null,
    status: rec.status ?? null,
    class: rec.class ?? null,
    order: rec.order ?? null,
    family: rec.family ?? null,
    genus: rec.genus ?? null,
  };
}

function today() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const out = [];
let missing = 0;
console.log(`fetching ${SEED.length} species...`);
for (let i = 0; i < SEED.length; i++) {
  const s = SEED[i];
  const g = await gbifFor(s);
  const w = await wormsFor(s);
  if (!g) missing++;
  // 只在该源接受名与种子学名一致时才取它的命名人；
  // GBIF 与 WoRMS 对少数种（如花鲈）的接受名有分歧，分歧写进 sources 备查
  const sameName = (a, b) => !!a && !!b && a.toLowerCase() === b.toLowerCase();
  const gMatch = sameName(g?.scientificName, s.latin);
  const wMatch = sameName(w?.scientificName, s.latin);
  const authority = gMatch ? g.authorship : wMatch ? w.authority : null;
  const row = {
    key: s.key,
    name: s.name,
    alias: s.alias,
    latin: s.latin,
    authority,
    classification: {
      order: s.order,
      family: s.family,
      genus: s.genus,
      orderLatin: g?.order ?? w?.order ?? null,
      familyLatin: g?.family ?? w?.family ?? null,
      genusLatin: g?.genus ?? w?.genus ?? null,
    },
    lengthCm: s.len,
    weightKg: s.kg,
    rarity: s.rarity,
    active: s.active,
    weather: s.weather,
    layer: s.layer,
    distribution: s.dist,
    habit: s.habit,
    feature: s.feat,
    use: s.use,
    sources: {
      gbif: g ? g.key : null,
      worms: w ? w.aphiaId : null,
      ...(g && g.scientificName && !gMatch ? { gbifAccepted: g.scientificName } : {}),
      ...(w && w.scientificName && !wMatch ? { wormsAccepted: w.scientificName } : {}),
    },
  };
  out.push(row);
  if (i % 10 === 0 || i === SEED.length - 1) console.log(`  ${i + 1}/${SEED.length} ${s.name} gbif=${row.sources.gbif ?? '-'} worms=${row.sources.worms ?? '-'}`);
}

const doc = {
  meta: {
    schema: 1,
    updated: today(),
    count: out.length,
    licenseNote: '本项目代码以 MIT 发布；鱼种分类字段与来源 id 来自 CC BY 4.0 数据源，中文名、别名、分布、习性、特征、食用为项目自写短句（不搬运百科正文）。',
    sources: [
      { name: 'GBIF Species API', url: 'https://api.gbif.org/v1/species', license: 'CC BY 4.0', citation: 'GBIF Secretariat (2026). GBIF Backbone Taxonomy. https://doi.org/10.15468/39omei' },
      { name: 'WoRMS REST API', url: 'https://www.marinespecies.org/rest/', license: 'CC BY 4.0', citation: 'WoRMS Editorial Board (2026). World Register of Marine Species. https://www.marinespecies.org' },
    ],
  },
  species: out,
};

mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, JSON.stringify(doc, null, 2) + '\n');
flushCache();
console.log(`wrote ${OUT} (${out.length} species)${missing ? `, ${missing} without GBIF key` : ''}`);
