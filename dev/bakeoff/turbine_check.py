"""Drone photos of a real turbine placed on its model from its specification (step D1): reads the photos' recorded
poses, fits the turbine, writes the fit (fit.json) and the model drawn over some photos (overlay-*.jpg).

Local only, on data that stays on this machine (a customer's, or a public set licensed for non-commercial use):

    docker run --rm --entrypoint python3 -e PYTHONPATH=/svc/lib:/svc/app -v $PWD/services/photogrammetry:/svc/app:ro \\
      -v $PWD/dev/bakeoff:/bake:ro -v <photos>:/photos:ro -v <out>:/out deepdive-dev-photogrammetry \\
      /bake/turbine_check.py --rotor 41 --hub 36 [--lat .. --lon ..] [--yaw ..] [--show 6]
"""
import argparse
import glob
import json
import os
import sys
import time

sys.path.insert(0, '/svc/app')
import numpy as np  # noqa: E402
from PIL import Image  # noqa: E402

from turbine import drone  # noqa: E402
from turbine.fit import fit  # noqa: E402
from turbine.geometry import locate, resolve  # noqa: E402
from turbine.render import overlay  # noqa: E402

ap = argparse.ArgumentParser()
ap.add_argument('--photos', default='/photos')
ap.add_argument('--out', default='/out')
ap.add_argument('--rotor', type=float, required=True)
ap.add_argument('--hub', type=float, required=True)
ap.add_argument('--lat', type=float)
ap.add_argument('--lon', type=float)
ap.add_argument('--yaw', type=float)
ap.add_argument('--pitch', type=float, default=0)
ap.add_argument('--show', type=int, default=6)
ap.add_argument('--only', default='', help='a substring the photo names must hold (e.g. _SUPR)')
a = ap.parse_args()

files = sorted(f for f in glob.glob(os.path.join(a.photos, '**', '*.[Jj][Pp][Gg]'), recursive=True) if a.only in os.path.basename(f))
metas = [m for m in (drone.read(f) for f in files) if m]
print(f'{len(files)} photos, {len(metas)} with a recorded pose')
lat = a.lat if a.lat is not None else float(np.mean([m['lat'] for m in metas]))
lon = a.lon if a.lon is not None else float(np.mean([m['lon'] for m in metas]))
site = {'lat': lat, 'lon': lon}
spec = resolve({'rotorDiameter': a.rotor, 'hubHeight': a.hub, 'pitch': a.pitch})
t = time.time()
r = fit(spec, metas, site, given={'yaw': a.yaw} if a.yaw is not None else {})
print(f'fitted in {time.time() - t:.1f} s')
print(json.dumps({k: r[k] for k in ('spec', 'site', 'quality', 'notes')}, indent=1))
json.dump(r, open(os.path.join(a.out, 'fit.json'), 'w'), indent=1)
doc = drone.cameras(metas, r['site'])
json.dump(doc, open(os.path.join(a.out, 'cameras.json'), 'w'))
by = {p['name']: p for p in r['photos']}
cams = {c['image']: c for c in doc['cameras']}
path_of = {os.path.basename(f): f for f in files}
picks = [m['name'] for m in metas][:: max(1, len(metas) // max(1, a.show))][:a.show]
for name in picks:
    im = Image.open(path_of[name])
    ln = doc['lenses'][cams[name]['lens']]
    k = 1400 / im.size[0]
    im = im.resize((1400, int(im.size[1] * k)))
    out = overlay(im, r['spec'], cams[name], ln, scale=k)
    out.save(os.path.join(a.out, f'overlay-{os.path.splitext(name)[0]}.jpg'), quality=85)
    print(name, by[name])
