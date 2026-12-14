/**
 * 鱼缩略图的统一入口。
 *
 * 1248 种鱼不可能一种一张照片（见 tools/fish-tex.py）：底图 8 张 × 6 套
 * 花纹变体 = 48 个贴图键，再加上每个种的色相/饱和/亮度偏移。
 *
 * **所有**显示鱼的地方都必须走这里：钓获卡、冰舱列表、港口行情、
 * 仓库、标本展示栏。之前各处自己拼 `url(/fish/xxx.png)` + `hue-rotate`，
 * 改一次底图命名就要改五处，而且一定会有一处漏掉、404 成空白。
 */
export interface FishArt {
  /** 贴图键：`{科底图}-{变体}` */
  base: string;
  hue: number;
  sat?: number;
  bri?: number;
}

/** 缩略图 URL（透明背景，列表/卡片用） */
export function fishImg(f: FishArt): string {
  return `${import.meta.env.BASE_URL}fish/var/${f.base}.png`;
}

/** 3D 用贴图键：`createFish({ species })` 拿它拼 /fish/tex/{key}.png */
export function fishTexKey(f: FishArt): string {
  return f.base;
}

/** 该种的偏色滤镜：色相 + 饱和 + 亮度一起，才拉得开同变体的两个种 */
export function fishFilter(f: FishArt): string {
  const sat = (f.sat ?? 1).toFixed(2);
  const bri = (f.bri ?? 1).toFixed(2);
  return `hue-rotate(${f.hue}deg) saturate(${sat}) brightness(${bri}) contrast(1.02)`;
}

/** 一行 CSS：背景图 + 滤镜，列表项直接塞进 style */
export function fishThumbStyle(f: FishArt): string {
  return `background-image:url(${fishImg(f)});filter:${fishFilter(f)}`;
}
