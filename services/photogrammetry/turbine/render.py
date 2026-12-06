"""The turbine's model drawn over a photo from its camera (step D1b): how well the fit put the photo on the model.
Each part's triangles are filled faintly (the blades in their own colours) and its outline drawn; nearer triangles over
farther ones.

    overlay(photo_image, spec, camera, lens, scale=1.0) -> PIL image
"""
import numpy as np
from PIL import Image, ImageDraw

from .geometry import build
from .model import _font

COLOURS = {'blade-A': (122, 82, 199), 'blade-B': (230, 140, 40), 'blade-C': (40, 160, 120), 'tower': (90, 120, 160),
           'nacelle': (90, 120, 160), 'hub': (90, 120, 160)}


def _project(ln, R, C, P):
    """Points to pixels (the lens' distortion applied), and their depth; behind the camera: depth <= 0."""
    X = (np.asarray(P) - np.asarray(C)) @ np.asarray(R).T
    Z = X[:, 2]
    safe = np.where(Z > 1e-6, Z, 1e-6)
    x, y = X[:, 0] / safe, X[:, 1] / safe
    r2 = x * x + y * y
    radial = 1 + ln['k1'] * r2 + ln['k2'] * r2 ** 2 + ln['k3'] * r2 ** 3 + ln['k4'] * r2 ** 4
    xd = x * radial + 2 * ln['p1'] * x * y + ln['p2'] * (r2 + 2 * x * x)
    yd = y * radial + ln['p1'] * (r2 + 2 * y * y) + 2 * ln['p2'] * x * y
    return np.stack([ln['fx'] * xd + ln['skew'] * yd + ln['cx'], ln['fy'] * yd + ln['cy']], 1), Z


def overlay(photo, spec, camera, ln, scale=1.0, labels=True, clear=False):
    """The photo (a PIL image, already scaled by `scale` from the lens' size) with the model drawn over it; `clear`:
    the model alone (on a clear photo), filled more strongly so it reads over any photo."""
    base = photo.convert('RGBA')
    W, H = base.size
    layer = Image.new('RGBA', base.size, (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    tris = []
    for name, (V, F, _) in build(spec).items():
        uv, z = _project(ln, camera['rotation'], camera['position'], V)
        uv = uv * scale
        for f in F:
            if (z[f] <= 0.5).any():
                continue
            p = uv[f]
            if (p[:, 0] < -W).all() or (p[:, 0] > 2 * W).all() or (p[:, 1] < -H).all() or (p[:, 1] > 2 * H).all():
                continue
            tris.append((float(z[f].mean()), name, p))
    tris.sort(key=lambda t: -t[0])
    for _, name, p in tris:
        c = COLOURS[name]
        d.polygon([tuple(q) for q in p], fill=(*c, 110 if clear else 70))
    out = Image.alpha_composite(base, layer)
    if labels:
        dd = ImageDraw.Draw(out)
        size = max(14, W // 45)
        font = _font(size)
        for name, (V, F, _) in build(spec).items():
            if not name.startswith('blade-'):
                continue
            uv, z = _project(ln, camera['rotation'], camera['position'], V[::40])
            uv = uv * scale
            ok = (z > 0.5) & (uv[:, 0] > 20) & (uv[:, 0] < W - 3 * size) & (uv[:, 1] > 20) & (uv[:, 1] < H - 3 * size)
            if ok.any():
                x, y = uv[ok][len(uv[ok]) // 2]
                dd.rounded_rectangle([x - 4, y - 4, x + size * 0.9 + 4, y + size * 1.25], radius=4, fill=(255, 255, 255))
                dd.text((x + 2, y - 2), name[-1], fill=COLOURS[name], font=font)
    return out if clear else out.convert('RGB')
