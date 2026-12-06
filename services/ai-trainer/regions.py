"""Only the asset is looked at (the AI plan, F4a part 2e; functions/src/ai-regions.ts): an image's regions (the asset's
components in view, as outlines in the pixels of the size the platform says) kept, the rest masked out (filled with the
regions' own median, so nothing new stands out), with an allowance for the placement's error (1.5 % of the diagonal).
The same in services/ai-detector and services/ai-trainer, so a model learns on what it is later shown.
"""
import math

import numpy as np
from PIL import Image, ImageDraw, ImageFilter


def mask_of(size, regions, width=None):
    """A mask (L, 255 inside) of the regions, at the image's size, grown by the allowance; None when there are none."""
    if not regions:
        return None
    w, h = size
    # drawn and grown at no more than 1,600 px across (the regions' own medium-copy scale), then enlarged: growing a
    # 15-megapixel original's mask pixel by pixel takes minutes
    s = min(1.0, 1600.0 / max(w, h))
    sw, sh = max(1, int(round(w * s))), max(1, int(round(h * s)))
    k = (sw / width) if width else s
    m = Image.new('L', (sw, sh), 0)
    d = ImageDraw.Draw(m)
    for r in regions:
        pts = [(float(r[i]) * k, float(r[i + 1]) * k) for i in range(0, len(r) - 1, 2)]
        if len(pts) >= 3:
            d.polygon(pts, fill=255)
    grow = int(round(0.015 * math.hypot(sw, sh)))
    if grow >= 1:
        m = m.filter(ImageFilter.MaxFilter(min(2 * grow + 1, 61)))
    return m if (sw, sh) == (w, h) else m.resize((w, h), Image.NEAREST)


def masked(img, regions, width=None):
    """The image with everything off its regions filled with the regions' median colour (the image itself when none)."""
    m = mask_of(img.size, regions, width)
    if m is None:
        return img
    img = img.convert('RGB')
    a = np.asarray(img)
    inside = np.asarray(m) > 0
    if not inside.any():
        return img
    fill = np.median(a[inside], axis=0).astype(np.uint8)
    out = a.copy()
    out[~inside] = fill
    return Image.fromarray(out)
