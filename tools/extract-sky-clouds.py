"""从 art/gen-sky/天空_碎云.png 里把云单独抠成一层带 alpha 的天空图。

为什么要抠而不是整张当天空球：

1. 整张图自带它自己的渐变（顶部深蓝、底部白雾）。一旦把它当地面天空，
   我们的天空色就被这张图锁死了，水面反射、雾色、地平线全都要跟着改，
   而且云的亮度不可调（想压暗一点云就得整张重新生成）。
2. 云层单独出来之后，天空渐变仍然是 shader 里的三段色，
   云只是叠在上面的一层，可以单独调亮度/漂移速度/两层视差。

抠法（这张图很干净，不需要洪水填充）：
  云的饱和度低（灰白），天空饱和度高（蓝）
  → alpha = (1 - sat) 的软阈值 × 亮度阈值
  云内部的暗部保留一点灰蓝，正是体积感的来源，不要一律拉成纯白。
"""
from PIL import Image
import numpy as np

SRC = 'art/gen-sky/天空_碎云.png'
DST = 'public/sky/sky_clouds.png'
W, H = 2048, 1024


def main():
    im = Image.open(SRC).convert('RGB').resize((W, H), Image.LANCZOS)
    a = np.asarray(im).astype(np.float32) / 255.0
    r, g, b = a[..., 0], a[..., 1], a[..., 2]
    mx = a.max(axis=2)
    mn = a.min(axis=2)
    sat = (mx - mn) / np.maximum(mx, 1e-4)
    lum = 0.2126 * r + 0.7152 * g + 0.0722 * b

    def smooth(e0, e1, x):
        t = np.clip((x - e0) / (e1 - e0), 0.0, 1.0)
        return t * t * (3 - 2 * t)

    # 云：低饱和 + 较亮。两个软阈值相乘，边缘才不会一刀切
    alpha = smooth(0.30, 0.06, sat) * smooth(0.34, 0.66, lum)
    # 极暗的天顶深处（若有）不算云
    alpha *= smooth(0.16, 0.30, lum)

    # 云色：保留亮度信息当明暗（云底灰、云顶白），再整体推到高调。
    # 02 那张概念图里的云几乎全是过曝的白，只留一点点内部结构
    shade = np.clip((lum - 0.55) / 0.45, 0.0, 1.0)
    col = 0.80 + 0.20 * shade
    out = np.stack([col, col * 1.0 + 0.01, col * 1.02 + 0.02, alpha], axis=2)
    out = np.clip(out, 0, 1)

    # 右下角有生成水印，直接抹掉（那里本来也是天空）
    out[H - 170:, W - 420:, 3] = 0.0

    Image.fromarray((out * 255).astype(np.uint8), 'RGBA').save(DST)
    print('wrote', DST, Image.open(DST).size,
          'cover=%.1f%%' % (100 * (np.asarray(Image.open(DST))[..., 3] > 96).mean()))


if __name__ == '__main__':
    main()
