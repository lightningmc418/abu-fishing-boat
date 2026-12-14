#!/usr/bin/env python3
"""从参考照片里抠出云，输出成天空用的 billboard 贴图。

用法：
    python tools/extract-clouds.py art/ref/sky_ref1.jpg

产物写到 public/sky/cloud_0..N.png。

原理：天空饱和度高（蓝通道远高于红），云接近中性灰，所以
    alpha = 1 - clamp(saturation / 0.30, 0, 1)
就能把蓝天变成透明，而**云的暗部会自然变成半透明** —— 真实云层的边缘
本来就是这样，不需要额外画柔边。

三步不能省：

1. MaxFilter 膨胀：把云的阴影区包进 alpha 里。不做的话云的暗部会被当成
   天空抠掉，云会变成一张镂空网。
2. 按连通域切分：一朵云一张图，布局时才能自由控制大小和位置。
3. 边缘 smoothstep 淡出：贴图是矩形，边不归零的话，云外面会套一个方框，
   放大后是一条清晰的直线。

依赖：pillow, numpy, scipy
"""

import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter
from scipy import ndimage

# 参考图是手机截图（透过窗户拍的渲染画面）。这组裁剪框只对 sky_ref1.jpg 有效，
# 换图需要重新量：裁到窗框以内、地平线以上的纯天空区域。
CROP = (290, 560, 905, 1640)  # left, top, right, bottom
SAT_KEY = 0.30  # 饱和度高于这个值判为天空
MIN_AREA = 3000  # 太小的云直接丢弃
PAD = 26  # 外扩，用来做边缘淡出
OUT_W = 512


def main(src: str) -> None:
    im = Image.open(src).convert("RGB")
    crop = np.asarray(im).astype(np.float32)[CROP[1] : CROP[3], CROP[0] : CROP[2]]
    h, w, _ = crop.shape

    mx = crop.max(axis=2)
    mn = crop.min(axis=2)
    sat = (mx - mn) / np.maximum(mx, 1.0)
    alpha = (1.0 - np.clip(sat / SAT_KEY, 0, 1)) ** 0.75

    am = Image.fromarray((alpha * 255).astype(np.uint8), "L")
    # 膨胀把云影包进来，再柔化一点抹掉膨胀的方块感
    am = am.filter(ImageFilter.MaxFilter(7)).filter(ImageFilter.GaussianBlur(2))
    al = np.asarray(am).astype(np.float32) / 255

    lab, n = ndimage.label(al > 0.42)
    sizes = ndimage.sum(al > 0.42, lab, range(1, n + 1))
    objs = ndimage.find_objects(lab)

    boxes = []
    for i, sl in enumerate(objs):
        if sl is None or sizes[i] < MIN_AREA:
            continue
        y0, y1 = sl[0].start, sl[0].stop
        x0, x1 = sl[1].start, sl[1].stop
        bw, bh = x1 - x0, y1 - y0
        if bw < 55 or bh < 30:
            continue
        # 贴着裁剪边的不要：那是被切断的云，贴图边缘会留一条硬线
        if x0 < 3 or y0 < 3 or x1 > w - 3 or y1 > h - 3:
            continue
        if bw / bh > 6 or bh / bw > 2.6:
            continue
        boxes.append((x0, y0, bw, bh))

    boxes.sort(key=lambda b: -b[2] * b[3])

    rgb = Image.fromarray(crop.astype(np.uint8), "RGB")
    rgba = Image.merge("RGBA", (*rgb.split(), am))

    out_dir = Path("public/sky")
    out_dir.mkdir(parents=True, exist_ok=True)

    def ramp(n: int) -> np.ndarray:
        """0..1 的 smoothstep，两端都是 0。"""
        d = np.minimum(np.arange(n), np.arange(n)[::-1]).astype(np.float32)
        x = np.clip(d / PAD, 0.0, 1.0)
        return x * x * (3 - 2 * x)

    for k, (x0, y0, bw, bh) in enumerate(boxes):
        bx0, by0 = max(0, x0 - PAD), max(0, y0 - PAD)
        bx1, by1 = min(w, x0 + bw + PAD), min(h, y0 + bh + PAD)
        t = np.asarray(rgba.crop((bx0, by0, bx1, by1))).astype(np.float32)
        th, tw = t.shape[:2]
        t[:, :, 3] *= np.minimum(ramp(th)[:, None], ramp(tw)[None, :])
        out = Image.fromarray(t.astype(np.uint8), "RGBA")
        scale = OUT_W / out.width
        out = out.resize((OUT_W, max(1, int(out.height * scale))), Image.LANCZOS)
        out.save(out_dir / f"cloud_{k}.png")
        print(f"cloud_{k}.png  {out.size}")


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "art/ref/sky_ref1.jpg")
