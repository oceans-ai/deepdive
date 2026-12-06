"""Findings marked on photos put on the 3D model (step C5): each point of a finding's shape is a ray from its photo's
camera (cameras.json, cameras/model.py) through that pixel, and lands where the ray first meets the model's mesh.

    job: {jobId, modelId, mesh: path of the model's source (an OBJ, or a zip with one), cameras: path of cameras.json,
          turbine: a turbine model's specification (turbine/geometry.py), when it is one: each finding's place on it too,
          frame: 'obj-tiles' (the viewer's frame of a model tiled from the OBJ: (x, -z, y), 3D Tiles' y-up turn) | 'mesh',
          findings: [{id, image: the photo's name in the cameras, width: the width the shape was drawn at (the medium
                      copy's), shape, points: [x, y, ...]}],
          out: {path}, report: {url, token}}
    → <out.path>  {version: 1, frame, placed: [{id, image, point, polygon?, distanceM, missed, where?}],
                   notPlaced: [{id, why}]}

Pixels are scaled from the size the shape was drawn at to the camera's (both are the same photo, shrunk), undistorted
(the lens model inverted by iteration), turned into a ray in the mesh's frame, and cast with trimesh (rtree for the
search). A shape's points that miss the mesh (sky, beyond its edge) are counted; a finding with none on the mesh is
not placed. `point` is where the shape's middle lands (its centroid's ray, else the mean of its points' hits).

On a turbine's model (step D2), `where` says which part that is (turbine/geometry.py locate): a blade, its distance from
the root, its side and chord position, and how far along the blade the outline runs (`spanM`: [from, to]); or the
hub, the nacelle, the tower (its height).
"""
import json
import math
import os
import shutil
import tempfile
import traceback
import zipfile

import numpy as np

import files

FRAMES = {'obj-tiles': lambda p: [p[0], -p[2], p[1]], 'mesh': lambda p: list(p)}


def undistort(ln, u, v):
    """A pixel to the camera's normalised ray (x, y, 1), the lens model (cameras/model.py) inverted by iteration."""
    yd = (v - ln['cy']) / ln['fy']
    xd = (u - ln['cx'] - ln.get('skew', 0) * yd) / ln['fx']
    x, y = xd, yd
    k1, k2, k3, k4, p1, p2 = (ln.get(k, 0) for k in ('k1', 'k2', 'k3', 'k4', 'p1', 'p2'))
    for _ in range(30):
        r2 = x * x + y * y
        radial = 1 + k1 * r2 + k2 * r2 ** 2 + k3 * r2 ** 3 + k4 * r2 ** 4
        dx = 2 * p1 * x * y + p2 * (r2 + 2 * x * x)
        dy = p1 * (r2 + 2 * y * y) + 2 * p2 * x * y
        nx, ny = (xd - dx) / radial, (yd - dy) / radial
        if abs(nx - x) < 1e-12 and abs(ny - y) < 1e-12:
            x, y = nx, ny
            break
        x, y = nx, ny
    if ln['model'] == 'fisheye':
        th = math.hypot(x, y)                     # the angle off the axis (equidistant)
        if th > 1e-12:
            s = math.tan(min(th, 1.55)) / th
            x, y = x * s, y * s
    return x, y


def ray(cam, ln, u, v):
    x, y = undistort(ln, u, v)
    R = np.asarray(cam['rotation'], float)
    d = R.T @ np.array([x, y, 1.0])
    return np.asarray(cam['position'], float), d / np.linalg.norm(d)


def load_mesh(local, work):
    """The model's mesh (trimesh), from an OBJ or the first OBJ in a zip (its textures not needed)."""
    import trimesh
    path = local
    if zipfile.is_zipfile(local):
        with zipfile.ZipFile(local) as z:
            obj = next((n for n in z.namelist() if n.lower().endswith('.obj')), None)
            if not obj:
                raise ValueError('The model has no OBJ mesh to place findings on (a tiled or glTF model is not supported yet)')
            path = os.path.join(work, 'mesh.obj')
            with z.open(obj) as src, open(path, 'wb') as dst:
                shutil.copyfileobj(src, dst)
    elif not local.lower().endswith('.obj'):
        raise ValueError('The model has no OBJ mesh to place findings on (a tiled or glTF model is not supported yet)')
    m = trimesh.load(path, force='mesh', process=False, skip_materials=True)
    return trimesh.Trimesh(vertices=m.vertices, faces=m.faces, process=False)


def centroid(shape, pts):
    if shape == 'circle' or len(pts) < 3:
        return [sum(p[0] for p in pts) / len(pts), sum(p[1] for p in pts) / len(pts)]
    a = cx = cy = 0.0
    for i in range(len(pts)):
        x0, y0 = pts[i]
        x1, y1 = pts[(i + 1) % len(pts)]
        c = x0 * y1 - x1 * y0
        a += c; cx += (x0 + x1) * c; cy += (y0 + y1) * c
    if abs(a) < 1e-9:
        return [sum(p[0] for p in pts) / len(pts), sum(p[1] for p in pts) / len(pts)]
    return [cx / (3 * a), cy / (3 * a)]


def outline(f):
    """The shape's points to cast ([[x, y]]), in the pixels it was drawn at; a rectangle by its corners."""
    p = [float(v) for v in f.get('points') or []]
    pts = [[p[i], p[i + 1]] for i in range(0, len(p) - 1, 2)]
    if f.get('shape') == 'rectangle' and len(pts) == 2:
        (x0, y0), (x1, y1) = pts
        pts = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]
    if f.get('shape') == 'circle' and f.get('circle'):
        c = f['circle']
        pts = [[c['cx'] + c['r'] * math.cos(a), c['cy'] + c['r'] * math.sin(a)] for a in np.linspace(0, 2 * math.pi, 12, endpoint=False)]
    return pts[:200]


def where_on(turbine, middle, outline_hits):
    """A placed finding's place on a turbine (step D2): its middle's part, and how far its outline runs along the blade."""
    from turbine.geometry import locate
    w = locate(turbine, middle)
    if not w:
        return None
    if w.get('part') == 'blade':
        along = [o['distanceFromRoot'] for o in (locate(turbine, h) for h in outline_hits) if o and o.get('blade') == w['blade']]
        if along:
            w['spanM'] = [round(min(along + [w['distanceFromRoot']]), 2), round(max(along + [w['distanceFromRoot']]), 2)]
    elif w.get('part') == 'tower':
        ups = [o['heightM'] for o in (locate(turbine, h) for h in outline_hits) if o and o.get('part') == 'tower']
        if ups:
            w['spanM'] = [round(min(ups + [w['heightM']]), 2), round(max(ups + [w['heightM']]), 2)]
    return w


def place(mesh, doc, findings, frame='obj-tiles', turbine=None):
    by = {c['image']: c for c in doc['cameras']}
    to_frame = FRAMES[frame]
    placed, missing = [], []
    for f in findings:
        cam = by.get(f.get('image'))
        if not cam:
            missing.append({'id': f['id'], 'why': 'Its photo has no camera in the model'})
            continue
        ln = doc['lenses'][cam['lens']]
        pts = outline(f)
        if not pts or not f.get('width'):
            missing.append({'id': f['id'], 'why': 'No shape to place'})
            continue
        k = ln['width'] / float(f['width'])            # drawn on the medium copy; the camera's size may differ
        cast = [centroid(f.get('shape'), pts)] + pts
        origins, dirs = [], []
        for u, v in cast:
            o, d = ray(cam, ln, u * k, v * k)
            origins.append(o); dirs.append(d)
        locs, idx_ray, _ = mesh.ray.intersects_location(np.array(origins), np.array(dirs), multiple_hits=False)
        hits = {int(r): locs[i] for i, r in enumerate(idx_ray)}
        if not hits:
            missing.append({'id': f['id'], 'why': 'Its rays miss the model (outside it, or the photo looks past it)'})
            continue
        middle = hits.get(0)
        outline_hits = [hits[i] for i in range(1, len(cast)) if i in hits]
        if middle is None:
            middle = np.mean(outline_hits, axis=0)
        item = {'id': f['id'], 'image': f['image'], 'point': [round(v, 3) for v in to_frame(middle)],
                'distanceM': round(float(np.linalg.norm(middle - np.asarray(cam['position']))), 2),
                'missed': len(cast) - 1 - len(outline_hits)}
        if f.get('shape') in ('polygon', 'rectangle', 'circle', 'line') and len(outline_hits) >= 2:
            item['polygon'] = [[round(v, 3) for v in to_frame(h)] for h in outline_hits]
        if turbine:
            w = where_on(turbine, middle, outline_hits)
            if w:
                item['where'] = w
        placed.append(item)
    return placed, missing


def run(job, report):
    work = tempfile.mkdtemp(prefix=f"place-{job['jobId']}-", dir=os.environ.get('WORK_ROOT') or None)
    try:
        report(job, 'processing', step='Reading the model')
        mlocal = os.path.join(work, os.path.basename(job['mesh']) or 'model')
        files.download(job['mesh'], mlocal)
        mesh = load_mesh(mlocal, work)
        doc = json.loads(files.read(job['cameras']))
        if doc.get('version') != 1:
            raise ValueError('The model\'s cameras are in an older format: build it again, or upload its camera file again')
        report(job, 'processing', step=f"Placing {len(job['findings'])} findings")
        spec = None
        if isinstance(job.get('turbine'), dict):
            from turbine.geometry import resolve
            spec = resolve(job['turbine'])
        placed, missing = place(mesh, doc, job['findings'], job.get('frame') or 'obj-tiles', spec)
        out = os.path.join(work, 'findings.json')
        with open(out, 'w') as f:
            json.dump({'version': 1, 'frame': job.get('frame') or 'obj-tiles', 'placed': placed, 'notPlaced': missing}, f)
        files.upload(job['out']['path'], out, 'application/json')
        report(job, 'ready', path=job['out']['path'], placed=len(placed), notPlaced=len(missing))
    except ValueError as e:
        report(job, 'failed', error=str(e)[:300])
    except Exception as e:
        traceback.print_exc()
        report(job, 'failed', error=f'The findings could not be placed: {str(e)[:200]}')
    finally:
        shutil.rmtree(work, ignore_errors=True)
