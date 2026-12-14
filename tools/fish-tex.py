#!/usr/bin/env python3
"""把 public/fish 里抠好的鱼侧影做成两套贴图：**3D 用的不透明皮** + **UI 用的品种变体**。

用法：
    python tools/fish-tex.py

输入：public/fish/{id}.png（透明背景的侧视图，全部朝右，共 8 条）
输出：
    public/fish/tex/{id}-{k}.png   不透明、宽 384，贴到 3D 鱼身上
    public/fish/var/{id}-{k}.png   透明背景、宽 256，给列表/卡片当缩略图

为什么要有 {k}：1248 种鱼不可能一种一张照片。只有 8 张底图时，同科的
48 个种会**长得一模一样**——玩家在仓库里看到一屏"同一条鱼"，只是名字不同。
所以对每张底图生成 6 个变体（色相/饱和/明度 + 斑纹方向），
鱼种表按 `(科, 序)` 取变体，同科的种至少分成 6 组不同的花纹与色调。

不透明皮的必要性：球体/纺锤体的 UV 是按 x/y 平面投影的，整张矩形都会被
采样到，透明区域会变成黑色或白边。所以把背景**填成鱼身自己的颜色**：
按每一行不透明像素的中位色横向铺满——背是背色、腹是腹色，边界看不出来。
"""
from pathlib import Path

import numpy as np
from PIL import Image

SRC = Path("public/fish")
TEX = SRC / "tex"
VAR = SRC / "var"
TEX_W = 384
VAR_W = 256

# 6 个变体：hue 度、饱和、明度、斑纹
#   斑纹是"在鱼身上压一层暗纹"，全部按 alpha 裁切，不会画出鱼身之外
VARIANTS = [
    dict(hue=0, sat=1.00, bri=1.00, pat=None),
    dict(hue=16, sat=1.10, bri=1.04, pat="bars"),
    dict(hue=-20, sat=0.90, bri=0.94, pat="spots"),
    dict(hue=30, sat=1.04, bri=0.98, pat="stripes"),
    dict(hue=-34, sat=1.16, bri=1.06, pat="marbled"),
    dict(hue=8, sat=0.76, bri=0.88, pat="back"),
]


def hue_matrix(deg: float) -> np.ndarray:
    a = np.radians(deg)
    c, s = np.cos(a), np.sin(a)
    return np.array(
        [
            [0.213 + c * 0.787 - s * 0.213, 0.715 - c * 0.715 - s * 0.715, 0.072 - c * 0.072 + s * 0.928],
            [0.213 - c * 0.213 + s * 0.143, 0.715 + c * 0.285 + s * 0.140, 0.072 - c * 0.072 - s * 0.283],
            [0.213 - c * 0.213 - s * 0.787, 0.715 - c * 0.715 + s * 0.715, 0.072 + c * 0.928 + s * 0.072],
        ]
    )


def blobs(h: int, w: int, cell: int, seed: int, thr: float) -> np.ndarray:
    """不规则斑块：低分辨率随机场放大。

    之前用 sin×sin 的交点当斑点，出来是一张**规整的波点布**——
    真实石斑的斑点大小不齐、位置也不成行。随机场放大之后块是圆的、
    边界是软的，而且每个 seed 固定，同一张底图每次生成都一样。
    """
    gh, gw = max(2, h // cell), max(2, w // cell)
    rng = np.random.default_rng(seed)
    small = (rng.random((gh, gw)) * 255).astype(np.uint8)
    up = Image.fromarray(small).resize((w, h), Image.BICUBIC)
    return np.asarray(up, dtype=np.float32) / 255.0 > thr


def pattern_mask(kind: str, h: int, w: int) -> np.ndarray | None:
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    u, v = xx / max(1, w - 1), yy / max(1, h - 1)
    if kind == "bars":  # 竖纹：沿体侧一道道，鲈/鲷常见
        m = np.sin(u * np.pi * 8.0) > 0.45
    elif kind == "stripes":  # 斜细纹：马鲛/金枪那种
        m = np.sin((v * 6.0 + u * 4.0) * np.pi) > 0.55
    elif kind == "spots":  # 斑点：石斑/笛鲷（浅色圆斑，不规则）
        m = blobs(h, w, 8, 11, 0.60)
    elif kind == "marbled":  # 云纹：更大更连片的暗纹
        m = blobs(h, w, 22, 23, 0.48)
    else:
        return None
    # 边缘（背/腹）不压纹：真实鱼的花纹也不会糊到鳍尖
    edge = (v > 0.12) & (v < 0.88)
    return (m & edge).astype(np.float32)


def make_variant(im: Image.Image, k: int) -> Image.Image:
    cfg = VARIANTS[k]
    a = np.asarray(im.convert("RGBA")).astype(np.float32)
    rgb, alpha = a[:, :, :3], a[:, :, 3:]
    h, w = rgb.shape[:2]

    rgb = rgb @ hue_matrix(cfg["hue"]).T
    # 饱和/明度：绕自身灰度缩放，避免直接乘造成过曝
    gray = rgb @ np.array([0.299, 0.587, 0.114], dtype=np.float32)
    rgb = gray[..., None] + (rgb - gray[..., None]) * cfg["sat"]
    rgb = rgb * cfg["bri"]

    # 背深腹浅：所有变体都加一点纵向渐变，照片本身太平的地方就有了体积
    v = np.linspace(0.0, 1.0, h, dtype=np.float32)[:, None, None]
    rgb = rgb * (0.90 + 0.16 * (1.0 - v))

    pat = pattern_mask(cfg["pat"], h, w)
    if pat is not None:
        # 每种花纹的力度：竖纹最该看得见（鱼身上最典型的识别特征），
        # 云纹已经连片了，不需要那么重
        strength = {"bars": 0.55, "stripes": 0.42, "spots": 0.40, "marbled": 0.42}.get(cfg["pat"], 0.40)
        m = pat[..., None] * (alpha / 255.0) * strength
        # 斑点是浅色的（石斑/笛鲷身上的奶白点），条纹/云纹是深色的。
        # 目标色都从鱼身自己身上取（压暗 55% 或提亮到 82% 白），
        # 所以同一个花纹在红斑上偏酒红、在青斑上偏米白，不会浮一层灰点
        light = cfg["pat"] == "spots"
        target = np.full_like(rgb, 210.0) if light else rgb * 0.45
        rgb = rgb * (1.0 - m) + target * m

    out = np.concatenate([np.clip(rgb, 0, 255), alpha], axis=2).astype(np.uint8)
    return Image.fromarray(out, "RGBA")


def opaque(im: Image.Image) -> Image.Image:
    """把透明背景铺成"逐行鱼身中位色"，供 3D 投影采样。"""
    a = np.asarray(im).astype(np.float32)
    rgb, alpha = a[:, :, :3], a[:, :, 3]
    h, w = alpha.shape

    rows = []
    for y in range(h):
        m = alpha[y] > 40
        rows.append(np.median(rgb[y][m].reshape(-1, 3), axis=0) if m.any() else None)
    filled = 0
    for y in range(h):
        if rows[y] is None:
            continue
        if filled < y:
            for k in range(filled, y):
                rows[k] = rows[y]
        filled = y + 1
    for k in range(filled, h):
        rows[k] = rows[filled - 1] if filled else np.array([180, 190, 195])
    bg = np.stack([np.broadcast_to(r, (w, 3)) for r in rows]).astype(np.float32)

    fg = alpha[:, :, None] / 255.0
    out = np.clip(rgb * fg + bg * (1.0 - fg), 0, 255).astype(np.uint8)
    return Image.fromarray(out, "RGB")


def convert(path: Path) -> None:
    im = Image.open(path).convert("RGBA")
    a = np.asarray(im)
    ys, xs = np.where(a[:, :, 3] > 20)
    if len(xs) == 0:
        print("skip", path.name)
        return
    im = im.crop((xs.min(), ys.min(), xs.max() + 1, ys.max() + 1))

    VAR.mkdir(parents=True, exist_ok=True)
    TEX.mkdir(parents=True, exist_ok=True)
    for k in range(len(VARIANTS)):
        v = make_variant(im, k)
        small = v.copy()
        small.thumbnail((VAR_W, VAR_W), Image.LANCZOS)
        small.save(VAR / f"{path.stem}-{k}.png", optimize=True)

        t = opaque(v)
        t.thumbnail((TEX_W, TEX_W), Image.LANCZOS)
        t.save(TEX / f"{path.stem}-{k}.png", optimize=True)
    print(f"{path.name}: {im.width}x{im.height} -> {len(VARIANTS)} variants")


def main() -> None:
    for p in sorted(SRC.glob("*.png")):
        convert(p)


if __name__ == "__main__":
    main()
