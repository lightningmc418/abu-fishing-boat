#!/usr/bin/env python3
"""把生成的鱼图抠成带 alpha 的透明 PNG，供钓获卡片使用。

用法：
    python tools/extract-fish.py

输入：art/gen-fish/*.png（ImageGen 生成的灰底侧视图）
输出：public/fish/{species-id}.png

抠图判据是**背景色距离**，不是饱和度也不是亮度：
生成的图背景是一块均匀的中性灰，而鱼是银白、蓝、红、褐各种颜色，
唯一的共性是"和那块灰不一样"。所以取四角中值当背景色，
逐像素算欧氏距离，距离越小越透明。

三个细节：
1. 右下角有生成水印，先抹成背景色，否则会被当成鱼的一部分留下
2. 只保留最大连通域，去掉零散的噪点和水印残渣
3. 裁 bbox 后统一宽度，卡片用 object-fit 适配，不用每张单独调
"""

from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter
from scipy import ndimage

# species.ts 里的 id → 生成图文件名
SPECIES = {
    "silver-pomfret": "鱼_银鲳2.png",
    "round-scad": "鱼_蓝圆鯹.png",
    "green-grouper": "鱼_青石斑.png",
    "king-mackerel": "fish_kingmackerel.png",
    "red-snapper": "fish_snapper.png",
    "yellowfin-tuna": "fish_yellowfin.png",
    "giant-grouper": "fish_giantgrouper2.png",
    "hairtail": "fish_hairtail2.png",
}

# 这几张生成图是朝左的，翻转一下和其余鱼统一朝向
FLIP = {"giant-grouper"}

SRC = Path("art/gen-fish")
DST = Path("public/fish")
OUT_W = 420
PAD = 10


def cut(path: Path) -> Image.Image:
    im = Image.open(path).convert("RGB")
    a = np.asarray(im).astype(np.float32)
    h, w, _ = a.shape

    # 抹掉右下角的水印
    a[int(h * 0.86) :, int(w * 0.82) :] = a[0:20, 0:20].reshape(-1, 3).mean(axis=0)

    corners = np.concatenate(
        [
            a[0:40, 0:40].reshape(-1, 3),
            a[0:40, -40:].reshape(-1, 3),
            a[-40:, 0:40].reshape(-1, 3),
            a[-40:, -40:].reshape(-1, 3),
        ]
    )
    bg = np.median(corners, axis=0)

    dist = np.linalg.norm(a - bg, axis=2)

    # 洪水填充：从图像四边出发，把"和背景同色且连通到边界"的区域标成外部。
    #
    # 这是银鲳、带鱼这类**通体银白**的鱼唯一可行的抠法。
    # 它们腹部的颜色和灰背景几乎一模一样（实测 dist 只有 3~7），
    # 任何基于颜色阈值的判据都会在腹部掏一个洞；
    # 但腹部被鱼体轮廓（dist 18~40）完整包住，泛洪进不去，所以能被安全保留。
    # 阈值取 6：背景实测 dist 只有 1~2（p99 = 1.7），留 6 已经足够安全，
    # 而鱼的腹鳍、尾鳍边缘是半透明的淡色，dist 往往在 6~12 之间，
    # 阈值给到 10 会把它们当成背景吃掉，鳍缘出现锯齿
    bg_cand = dist < 6
    lab_bg, n_bg = ndimage.label(bg_cand)
    edge = np.concatenate([lab_bg[0, :], lab_bg[-1, :], lab_bg[:, 0], lab_bg[:, -1]])
    edge = np.unique(edge)
    edge = edge[edge > 0]
    external = np.isin(lab_bg, edge)
    fish = ~external

    # 投影：比背景暗且中性的那一块。腹部虽然也中性，但亮度在背景附近（不会被误判），
    # 深色鱼（石斑、金枪鱼背）有明确色相，也过不了这一条。
    lum = a.mean(axis=2)
    sat = (a.max(axis=2) - a.min(axis=2)) / np.maximum(a.max(axis=2), 1.0)
    fish &= ~((lum < 110) & (sat < 0.10))

    # 有的图会带一块浅灰"底板"（AI 自作主张加的地面），它和鱼接触，
    # 连通域分不开，颜色又和鱼差得远。
    # 底板唯一的特征是**完全均匀**：局部方差接近 0。鱼身再光滑也有鳞片纹理。
    mean = ndimage.uniform_filter(lum, 9)
    sq = ndimage.uniform_filter(lum * lum, 9)
    local_std = np.sqrt(np.maximum(sq - mean * mean, 0))
    fish &= ~((local_std < 2.5) & (lum > 140))

    # 填掉鱼身内部因为反光而与背景同色的小块
    fish = ndimage.binary_fill_holes(fish)
    lab, n = ndimage.label(fish)
    if n > 1:
        sizes = ndimage.sum(fish, lab, range(1, n + 1))
        fish = lab == int(np.argmax(sizes)) + 1

    fish = ndimage.binary_dilation(fish, iterations=2)
    am = Image.fromarray((fish * 255).astype(np.uint8), "L").filter(
        ImageFilter.GaussianBlur(1.1)
    )
    rgba = Image.merge("RGBA", (*Image.fromarray(a.astype(np.uint8), "RGB").split(), am))

    bbox = am.getbbox()
    if bbox:
        x0, y0, x1, y1 = bbox
        rgba = rgba.crop(
            (max(0, x0 - PAD), max(0, y0 - PAD), min(w, x1 + PAD), min(h, y1 + PAD))
        )

    scale = OUT_W / rgba.width
    return rgba.resize((OUT_W, max(1, round(rgba.height * scale))), Image.LANCZOS)


def main() -> None:
    DST.mkdir(parents=True, exist_ok=True)
    for sid, fname in SPECIES.items():
        src = SRC / fname
        if not src.exists():
            print(f"skip {sid}: {src} not found")
            continue
        out = cut(src)
        if sid in FLIP:
            out = out.transpose(Image.FLIP_LEFT_RIGHT)
        out.save(DST / f"{sid}.png")
        print(f"{sid:16s} {out.size}")


if __name__ == "__main__":
    main()
