"""The turbine model's files (step D1a): an OBJ with its materials and the blades' textures, zipped like a model built
from photos (mesh.zip: the model's source, which the tiler then tiles), and its specification (turbine.json).

Each blade's texture carries a scale along its span (a line every metre, a stronger one and the distance every 5 m),
its leading edge and its letter at the root: what a photo shows can be read off along the blade.
"""
import io
import json
import zipfile

import numpy as np
from PIL import Image, ImageDraw, ImageFont

from .geometry import BLADES, build

COLOURS = {'tower': (0.86, 0.87, 0.88), 'nacelle': (0.80, 0.81, 0.83), 'hub': (0.83, 0.84, 0.86)}
TEX_W, TEX_H = 4096, 512


def _font(size):
    for path in ('/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf', '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf'):
        try:
            return ImageFont.truetype(path, size)
        except OSError:
            continue
    return ImageFont.load_default()


def blade_texture(length_m, letter):
    """The blade's surface unrolled: x along the span (root at the left), y around it (the trailing edge at the top
    and bottom, the suction side, the leading edge in the middle, the pressure side)."""
    im = Image.new('RGB', (TEX_W, TEX_H), (236, 238, 240))
    d = ImageDraw.Draw(im)
    px = TEX_W / length_m
    small, big = _font(22), _font(64)
    step = 1 if length_m <= 90 else 2
    for m in range(0, int(length_m) + 1, step):
        x = int(m * px)
        strong = m % 5 == 0
        d.line([(x, 0), (x, TEX_H)], fill=(150, 156, 164) if strong else (205, 209, 214), width=3 if strong else 1)
        if strong and m:
            for y in (TEX_H * 0.25, TEX_H * 0.75):           # on both faces
                d.text((x + 6, y - 12), f'{m} m', fill=(90, 96, 104), font=small)
    d.line([(0, TEX_H // 2), (TEX_W, TEX_H // 2)], fill=(214, 120, 60), width=3)       # the leading edge
    for y in (TEX_H * 0.25, TEX_H * 0.75):
        d.text((40, y - 34), letter, fill=(70, 46, 120), font=big)
    return im


def obj_zip(spec):
    """mesh.zip's bytes: model.obj, model.mtl, blade-A.png... and turbine.json."""
    parts = build(spec)
    # all vertices, then all texture coordinates, then each part's faces under its material, no object lines: the
    # layout photogrammetry meshes have, which Obj2Tiles reads (parts interleaved stop its decimation)
    verts, uvs, faces, mtl = [], [], [], []
    vbase = tbase = 1
    for name, (V, F, UV) in parts.items():
        verts += [f'v {x:.4f} {y:.4f} {z:.4f}' for x, y, z in V]
        faces.append(f'usemtl {name}')
        if UV is not None:
            uvs += [f'vt {u:.5f} {v:.5f}' for u, v in UV]
            faces += [f'f {a + vbase}/{a + tbase} {b + vbase}/{b + tbase} {c + vbase}/{c + tbase}' for a, b, c in F]
            tbase += len(UV)
        else:
            faces += [f'f {a + vbase} {b + vbase} {c + vbase}' for a, b, c in F]
        vbase += len(V)
        if name.startswith('blade-'):
            mtl += [f'newmtl {name}', 'Ka 1 1 1', 'Kd 1 1 1', 'Ks 0 0 0', 'd 1', 'illum 1', f'map_Kd {name}.png', '']
        else:
            r, g, b = COLOURS[name]
            mtl += [f'newmtl {name}', f'Ka {r} {g} {b}', f'Kd {r} {g} {b}', 'Ks 0 0 0', 'd 1', 'illum 1', '']
    lines = ['# A wind turbine from its specification (deepdive, step D1a); metres, x east, y north, z up', 'mtllib model.mtl',
             *verts, *uvs, *faces]
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, 'w', zipfile.ZIP_DEFLATED) as z:
        z.writestr('model.obj', '\n'.join(lines) + '\n')
        z.writestr('model.mtl', '\n'.join(mtl))
        for letter in BLADES:
            png = io.BytesIO()
            blade_texture(spec['bladeLength'], letter).save(png, 'PNG', optimize=True)
            z.writestr(f'blade-{letter}.png', png.getvalue())
        z.writestr('turbine.json', json.dumps({'version': 1, 'spec': spec}, indent=1))
    return buf.getvalue(), {name: int(len(F)) for name, (V, F, UV) in parts.items()}


def bounds(spec):
    pts = np.vstack([V for V, F, UV in build(spec).values()])
    return pts.min(0).round(2).tolist(), pts.max(0).round(2).tolist()
