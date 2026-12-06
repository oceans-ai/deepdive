"""Where a 3D model's components are in each of its photos (the AI plan, F4a part 2e: AI looks only at the asset; the
user, 2026-11-18): the model seen from each photo's camera (cameras.json, cameras/model.py), its parts' outlines in the
photo's pixels. A turbine's model (turbine/geometry.py) by its parts (blade-A, blade-B, blade-C, hub, nacelle, tower);
any other model as a whole (its mesh: an OBJ, or a zip with one).

    job: {jobId, modelId, mesh?, cameras, turbine?: a turbine's specification, photos: [{image: the photo's name in the
          cameras, imageId, width, height: its medium copy's}], out: {path}, report: {url, token}}
    → <out.path>  {version: 1, grid, images: {imageId: {parts: {name: [[x0, y0, x1, y0, x1, y1, x0, y1], ...]}}}}

Each photo is drawn small (GRID pixels across), its parts' triangles filled (a large mesh: its vertices splatted and
the gaps closed), and each part's cells kept as rectangles (rows' runs, merged down the rows), in the medium copy's
pixels. A photo whose camera sees none of the model has parts {} (nothing of the asset to look at); a photo with no
camera is left out (the platform looks at it whole).
"""
import json
import os
import shutil
import tempfile
import traceback

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

import files

GRID = int(os.environ.get('REGIONS_GRID', '256'))
MAX_DRAWN_FACES = 150000          # more faces than this: the vertices are splatted instead (a photogrammetry mesh)


def project(ln, R, C, P):
    """Points to pixels of the lens' size (its distortion applied), and their depth (behind the camera: <= 0)."""
    X = (np.asarray(P, float) - np.asarray(C, float)) @ np.asarray(R, float).T
    Z = X[:, 2]
    safe = np.where(Z > 1e-6, Z, 1e-6)
    x, y = X[:, 0] / safe, X[:, 1] / safe
    g = lambda k: float(ln.get(k) or 0.0)
    r2 = x * x + y * y
    radial = 1 + g('k1') * r2 + g('k2') * r2 ** 2 + g('k3') * r2 ** 3 + g('k4') * r2 ** 4
    xd = x * radial + 2 * g('p1') * x * y + g('p2') * (r2 + 2 * x * x)
    yd = y * radial + g('p1') * (r2 + 2 * y * y) + 2 * g('p2') * x * y
    fx = float(ln['fx']); fy = float(ln.get('fy') or fx)
    cx = float(ln['cx']) if ln.get('cx') is not None else float(ln['width']) / 2
    cy = float(ln['cy']) if ln.get('cy') is not None else float(ln['height']) / 2
    return np.stack([fx * xd + g('skew') * yd + cx, fy * yd + cy], 1), Z


def mask_of(ln, cam, V, F, gw, gh):
    """The part's cells (a gw x gh mask) as seen from the camera; None when none of it is in view."""
    uv, z = project(ln, cam['rotation'], cam['position'], V)
    k = gw / float(ln['width'])
    uv = uv * k
    front = z > 1e-3
    m = Image.new('L', (gw, gh), 0)
    if len(F) <= MAX_DRAWN_FACES:
        F = np.asarray(F)
        ok = front[F].all(1)
        tri = uv[F[ok]]
        inside = ~((tri[:, :, 0].max(1) < 0) | (tri[:, :, 0].min(1) > gw) | (tri[:, :, 1].max(1) < 0) | (tri[:, :, 1].min(1) > gh))
        d = ImageDraw.Draw(m)
        for t in tri[inside]:
            d.polygon([(float(t[0, 0]), float(t[0, 1])), (float(t[1, 0]), float(t[1, 1])), (float(t[2, 0]), float(t[2, 1]))], fill=255)
    else:
        p = uv[front]
        p = p[(p[:, 0] >= 0) & (p[:, 0] < gw) & (p[:, 1] >= 0) & (p[:, 1] < gh)].astype(int)
        if len(p):
            a = np.zeros((gh, gw), np.uint8)
            a[p[:, 1], p[:, 0]] = 255
            # the gaps between a dense mesh's vertices closed: grown, then shrunk back
            m = Image.fromarray(a).filter(ImageFilter.MaxFilter(5)).filter(ImageFilter.MinFilter(3))
    a = np.asarray(m) > 0
    return a if a.any() else None


def rectangles(a, sx, sy):
    """A mask's cells as rectangles (each row's runs, merged with the same runs on the rows below), scaled to pixels."""
    out, open_ = [], {}
    h = a.shape[0]
    for y in range(h + 1):
        runs = set()
        if y < h:
            row = np.concatenate([[0], a[y].astype(np.int8), [0]])
            d = np.diff(row)
            runs = set(zip(np.where(d == 1)[0].tolist(), np.where(d == -1)[0].tolist()))
        for r in list(open_):
            if r not in runs:
                y0 = open_.pop(r)
                x0, x1 = r
                out.append([round(x0 * sx, 1), round(y0 * sy, 1), round(x1 * sx, 1), round(y0 * sy, 1),
                            round(x1 * sx, 1), round(y * sy, 1), round(x0 * sx, 1), round(y * sy, 1)])
        for r in runs:
            open_.setdefault(r, y)
    return out


def parts_of(job, work):
    """The model's parts: {name: (vertices, faces)}."""
    if isinstance(job.get('turbine'), dict):
        from turbine.geometry import build, resolve
        return {name: (np.asarray(V, float), np.asarray(F, int)) for name, (V, F, _) in build(resolve(job['turbine'])).items()}
    from findings_place import load_mesh
    local = os.path.join(work, os.path.basename(job['mesh']) or 'model')
    files.download(job['mesh'], local)
    mesh = load_mesh(local, work)
    return {'model': (np.asarray(mesh.vertices, float), np.asarray(mesh.faces, int))}


def regions(job, report=lambda **_: None):
    work = tempfile.mkdtemp(prefix=f"regions-{job['jobId']}-", dir=os.environ.get('WORK_ROOT') or None)
    try:
        doc = json.loads(files.read(job['cameras']))
        if doc.get('version') != 1:
            raise ValueError('The model\'s cameras are in an older format: build it again, or upload its camera file again')
        parts = parts_of(job, work)
        by = {c['image']: c for c in doc['cameras']}
        images = {}
        photos = [p for p in job.get('photos') or [] if p.get('image') in by and p.get('imageId') and p.get('width')]
        for i, p in enumerate(photos):
            cam = by[p['image']]
            ln = doc['lenses'][cam['lens']]
            gw = GRID
            gh = max(1, int(round(GRID * float(ln['height']) / float(ln['width']))))
            sx = float(p['width']) / gw
            sy = float(p.get('height') or p['width'] * ln['height'] / ln['width']) / gh
            seen = {}
            for name, (V, F) in parts.items():
                a = mask_of(ln, cam, V, F, gw, gh)
                if a is not None:
                    seen[name] = rectangles(a, sx, sy)
            images[p['imageId']] = {'parts': seen}
            if (i + 1) % 25 == 0:
                report(step=f'Seeing the model from the photos ({i + 1} of {len(photos)})')
        return {'version': 1, 'grid': GRID, 'images': images}
    finally:
        shutil.rmtree(work, ignore_errors=True)


def run(job, report):
    try:
        report(job, 'processing', step='Reading the model')
        out = regions(job, lambda **k: report(job, 'processing', **k))
        fd, local = tempfile.mkstemp(suffix='.json')
        with os.fdopen(fd, 'w') as f:
            json.dump(out, f)
        files.upload(job['out']['path'], local, 'application/json')
        os.remove(local)
        report(job, 'ready', path=job['out']['path'], images=len(out['images']),
               inView=sum(1 for v in out['images'].values() if v['parts']))
    except ValueError as e:
        report(job, 'failed', error=str(e)[:300])
    except Exception as e:
        traceback.print_exc()
        report(job, 'failed', error=f'The model could not be seen from its photos: {str(e)[:200]}')
