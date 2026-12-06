"""Checks the camera readers (services/photogrammetry/cameras) on real outputs of public data sets: the cameras we
read must put each 3D point of the source's own reconstruction where the source saw it on the photo.

    odm <project>       an ODM project folder (opensfm/reconstruction.json); OpenSfM's own projection is the
                        reference (run in the photogrammetry image, which has OpenSfM)
    colmap <folder>     a COLMAP sparse model (cameras, images, points3D; text): the points' observations
    opf <folder>        an OPF project with its calibrated tracks (Pix4D's matched points, and where each was seen
                        on each photo) and control point marks

Prints the pixel differences (median, 95th percentile, max). Run in the photogrammetry image:
    docker run --rm -v $PWD/services/photogrammetry:/svc/app -v $PWD/dev/bakeoff:/b -v <data>:/data \
      -w /svc/app -e PYTHONPATH=/svc/lib:/svc/app:/code/SuperBuild/install/bin/opensfm <image> python3 /b/cameras_check.py odm /data
"""
import json
import os
import sys

import cameras
from cameras.model import project


def stats(d):
    d = sorted(d)
    return f'{len(d)} observations: median {d[len(d) // 2]:.4f} px, 95% {d[int(len(d) * .95)]:.4f} px, max {d[-1]:.4f} px'


def odm(path):
    from opensfm import io, features
    doc = cameras.read(path)
    with open(os.path.join(path, 'opensfm', 'reconstruction.json')) as f:
        rec = io.reconstructions_from_json(json.load(f))
    rec = max(rec, key=lambda r: len(r.shots))
    by = {c['image']: c for c in doc['cameras']}
    d = []
    pts = list(rec.points.values())[:3000]
    for sid, shot in rec.shots.items():
        c = by[sid]
        ln = doc['lenses'][c['lens']]
        w, h = ln['width'], ln['height']
        for p in pts:
            n = shot.project(p.coordinates)
            ref = features.denormalized_image_coordinates(n.reshape(1, 2), w, h)[0] + 0.5   # to the corner origin
            ours = project(ln, c['rotation'], c['position'], p.coordinates)
            if ours and 0 <= ref[0] < w and 0 <= ref[1] < h:
                d.append(((ours[0] - ref[0]) ** 2 + (ours[1] - ref[1]) ** 2) ** 0.5)
    print('ODM vs OpenSfM\'s own projection:', stats(d))
    print('frame', doc['frame'], 'first geo', doc['cameras'][0].get('geo'))


def colmap(path):
    doc = cameras.read(path)
    pts = {}
    for line in open(os.path.join(path, 'points3D.txt')):
        if line.startswith('#') or not line.strip():
            continue
        v = line.split()
        pts[v[0]] = [float(x) for x in v[1:4]]
    lines = [l.rstrip('\n') for l in open(os.path.join(path, 'images.txt')) if not l.startswith('#')]
    by = {c['image']: c for c in doc['cameras']}
    d = []
    for i in range(0, len(lines) - 1, 2):
        head, obs = lines[i].split(), lines[i + 1].split()
        c = by[' '.join(head[9:])]
        ln = doc['lenses'][c['lens']]
        for k in range(0, len(obs), 3):
            pid = obs[k + 2]
            if pid != '-1' and pid in pts:
                u = project(ln, c['rotation'], c['position'], pts[pid])
                d.append(((u[0] - float(obs[k])) ** 2 + (u[1] - float(obs[k + 1])) ** 2) ** 0.5)
    print('COLMAP reprojection with our cameras:', stats(d), '| lens', next(iter(doc['lenses'].values()))['model'])


def opf(path):
    import numpy as np
    doc = cameras.read(path)
    proj = cameras.opf.find_project(path)
    base = os.path.dirname(proj)
    names = {}
    res = lambda kind, fmt: next(r['uri'] for i in json.load(open(proj))['items'] if i['type'] == kind for r in i['resources'] if r['format'] == fmt)
    for c in json.load(open(os.path.join(base, res('camera_list', 'application/opf-camera-list+json'))))['cameras']:
        names[c['id']] = cameras.opf.image_name(c['uri'])
    by = {c['image']: c for c in doc['cameras']}

    def px(uid, point):
        c = by.get(names.get(uid))
        return project(doc['lenses'][c['lens']], c['rotation'], c['position'], point) if c else None

    # Pix4D's matched points (calibratedTracks.gltf), in the processing CRS as stored: the node's matrix is only the
    # z-up to y-up turn the OPF specification adds for glTF viewers
    pj = json.load(open(proj))
    cal_item = next(i for i in pj['items'] if i['type'] == 'calibration')
    gl = next(r['uri'] for r in cal_item['resources'] if r['format'] == 'model/gltf+json')
    gdir = os.path.dirname(os.path.normpath(os.path.join(base, gl)))
    g = json.load(open(os.path.join(base, gl)))
    prim = g['meshes'][0]['primitives'][0]
    ext = prim['extensions']['OPF_mesh_primitive_matches']

    def acc(i):
        a = g['accessors'][i]
        v = g['bufferViews'][a['bufferView']]
        dt = {5126: np.float32, 5125: np.uint32}[a['componentType']]
        n = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4}[a['type']]
        raw = np.fromfile(os.path.join(gdir, g['buffers'][v['buffer']]['uri']), dtype=np.uint8)
        off = v.get('byteOffset', 0) + a.get('byteOffset', 0)
        return np.frombuffer(raw[off:off + a['count'] * n * 4].tobytes(), dtype=dt).reshape(a['count'], n)
    pts = acc(prim['attributes']['POSITION']).astype(np.float64)
    ranges = acc(ext['pointIndexRanges'])
    packed = ranges[:, 0].astype(np.uint64) | (ranges[:, 1].astype(np.uint64) << np.uint64(32))
    start, count = packed & np.uint64((1 << 40) - 1), packed >> np.uint64(40)
    cam_idx = acc(ext['cameraIds'])[:, 0]
    pix = acc(ext['imagePoints']['pixelCoordinates'])
    uids = ext['cameraUids']
    rng = np.random.default_rng(1)
    d = []
    for k in rng.choice(len(pts), size=min(20000, len(pts)), replace=False):
        for m in range(int(start[k]), int(start[k] + count[k])):
            u = px(uids[cam_idx[m]], pts[k])
            if u:
                d.append(float(np.hypot(u[0] - pix[m, 0], u[1] - pix[m, 1])))
    print("Pix4D's matched points with our cameras:", stats(d))
    # ground control and manual tie points: calibrated position, marks clicked on the photos
    cal = {p['id']: p['coordinates'] for p in json.load(open(os.path.join(base, res('calibration', 'application/opf-calibrated-control-points+json'))))['points']}
    d = []
    icp = json.load(open(os.path.join(base, res('input_control_points', 'application/opf-input-control-points+json'))))
    for gcp in icp.get('gcps', []) + icp.get('mtps', []):
        if gcp['id'] in cal:
            for mk in gcp['marks']:
                u = px(mk['camera_id'], cal[gcp['id']])
                if u:
                    d.append(float(np.hypot(u[0] - mk['position_px'][0], u[1] - mk['position_px'][1])))
    if d:
        print('Control and tie point marks (clicked by a person) with our cameras:', stats(d))
    print('frame', {k: (v[:60] + '...' if isinstance(v, str) and len(v) > 60 else v) for k, v in doc['frame'].items()},
          '| cameras', len(doc['cameras']), '| first geo', doc['cameras'][0].get('geo'), '| notes', doc['notes'])


{'odm': odm, 'colmap': colmap, 'opf': opf}[sys.argv[1]](sys.argv[2])
