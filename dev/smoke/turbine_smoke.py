"""A wind turbine modelled from its specification and drone photos placed on it (services/photogrammetry/turbine,
step D1), on made-up turbines and made-up flights:

  - the specification: the reference turbine scaled, values refused out of range;
  - the model: the blades' length, chord and cone where the specification puts them, its files (OBJ, materials, the
    blades' textures, turbine.json), and points on it located back (blade, distance from the root, side, chord);
  - the cameras: a gimbal's angles and GPS to a camera that sees the point it was aimed at;
  - the fit: flights round each blade (its four sides) with GPS and compass errors and the take-off above the tower's
    foot: the rotor's heading, the blades' azimuth and the corrections found again; blade A the first photo's; with a
    range finder; the place found when the tower's recorded place is 25 m out;
  - findings: a mark on a photo placed on the model (C5's ray cast) lands at its blade, distance and side.

Runs in the photogrammetry service's image; started from the host it starts that image itself:
    python3 dev/smoke/turbine_smoke.py
"""
import io
import json
import math
import os
import random
import subprocess
import sys
import zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
SVC = os.path.join(HERE, '..', '..', 'services', 'photogrammetry')

try:
    import numpy as np
    import scipy  # noqa: F401
    import trimesh  # noqa: F401
except ImportError:
    root = os.path.abspath(os.path.join(HERE, '..', '..'))
    sys.exit(subprocess.call(['docker', 'run', '--rm', '-v', f'{root}/services/photogrammetry:/svc/app:ro',
                              '-v', f'{root}/dev/smoke:/smoke:ro', '-w', '/svc/app', '-e', 'PYTHONPATH=/svc/lib:/svc/app',
                              '--entrypoint', 'python3', 'deepdive-dev-photogrammetry', '/smoke/turbine_smoke.py']))

sys.path.insert(0, os.path.abspath(SVC))
import trimesh  # noqa: E402
from cameras.model import project  # noqa: E402
from turbine import drone  # noqa: E402
from turbine.fit import fit  # noqa: E402
from turbine.geometry import BLADES, _blade_axes, build, distributions, frame, locate, resolve, section  # noqa: E402
from turbine.model import obj_zip  # noqa: E402
import findings_place  # noqa: E402

PASS, FAIL = [], []
SITE = {'lat': 47.21731, 'lon': -1.55362}                 # a made-up turbine's foot


def check(name, ok, detail=''):
    (PASS if ok else FAIL).append(name)
    print(('PASS ' if ok else 'FAIL ') + name + (f'  ({detail})' if detail else ''), flush=True)


def surface_point(spec, name, s, xc, upper):
    """A point on blade `name` at span fraction s, chord fraction xc, on its suction (upper) or pressure side."""
    fr = frame(spec)
    chord, twist, rel, axis = distributions(spec, [s])
    xs, ys = _blade_axes(spec, fr, name, twist)
    sec = section(float(rel[0]), 720)
    side = np.sin(np.linspace(0, 2 * math.pi, 720, endpoint=False)) > 0
    cand = np.where(side == upper)[0]
    j = cand[np.abs(sec[cand, 0] - xc).argmin()]
    c = float(chord[0])
    centre = fr['hub'] + fr['blades'][name]['b'] * (spec['hubRadius'] + s * spec['bladeLength'])
    return centre + (sec[j, 0] - axis[0]) * c * xs[0] + sec[j, 1] * c * ys[0]


def aim(cam, target):
    d = np.asarray(target) - np.asarray(cam)
    d = d / np.linalg.norm(d)
    return math.degrees(math.atan2(d[0], d[1])), math.degrees(math.asin(d[2]))


def flight(spec, site_truth, gps_sd=0.6, yaw_sd=1.0, seed=1, ranges=False, blades=BLADES):
    """Photos round each blade, 10 m off each side (pressure, suction, leading and trailing edges), root to tip, the
    way a blade inspection is flown; what the drone records, with its errors."""
    rnd = random.Random(seed)
    fr = frame(spec)
    metas, truth = [], []
    n = 0
    for name in blades:
        b, t, a = fr['blades'][name]['b'], fr['blades'][name]['t'], fr['a']
        for side, off in (('Pressure side', a), ('Leading edge', t), ('Suction side', -a), ('Trailing edge', -t)):
            for s in np.linspace(0.08, 0.95, 9):
                target = fr['hub'] + b * (spec['hubRadius'] + s * spec['bladeLength'])
                cam = target + off * 10.0
                if cam[2] < 3:
                    continue
                yaw, pitch = aim(cam, target)
                e = cam[0] - site_truth['east'] + rnd.gauss(0, gps_sd)
                nn = cam[1] - site_truth['north'] + rnd.gauss(0, gps_sd)
                lat, lon = drone.from_local(e, nn, SITE['lat'], SITE['lon'])
                n += 1
                metas.append({'name': f'DJI_{n:04d}.JPG', 'lat': lat, 'lon': lon, 'relAlt': cam[2] - site_truth['up'] + rnd.gauss(0, 0.3),
                              'yaw': yaw - site_truth['yawBias'] + rnd.gauss(0, yaw_sd), 'pitch': pitch + rnd.gauss(0, 0.5), 'roll': 0.0,
                              'rangeM': 10.0 + rnd.gauss(0, 0.2) if ranges else None, 'width': 4000, 'height': 3000, 'fx': 3200.0,
                              'cx': None, 'cy': None, 'camera': 'Made-up camera', 'source': None})
                truth.append({'blade': name, 's': s, 'side': side, 'cam': cam, 'target': target})
    return metas, truth


def angdiff(a, b, period=360):
    return abs((a - b + period / 2) % period - period / 2)


print('Specification')
spec = resolve({'rotorDiameter': 110, 'hubHeight': 95})
check('a 110 m rotor: blades 53.7 m from the reference', abs(spec['bladeLength'] - 53.69) < 0.05 and spec['hubHeight'] == 95, spec['bladeLength'])
check('a blade length alone gives the rotor', abs(resolve({'bladeLength': 19.1})['rotorDiameter'] - 39.14) < 0.1)
for bad in ({'rotorDiameter': 900}, {'rotorDiameter': 100, 'hubHeight': -3}, {}):
    try:
        resolve(bad); check(f'refused: {bad}', False)
    except ValueError as e:
        check(f'refused: {bad}', True, str(e))

print('The model')
spec = resolve({'rotorDiameter': 110, 'hubHeight': 95, 'yaw': 230, 'azimuth': 17, 'pitch': 0})
fr = frame(spec)
parts = build(spec)
for name in BLADES:
    V = parts[f'blade-{name}'][0]
    reach = np.max((V - fr['hub']) @ fr['blades'][name]['b'])
    check(f'blade {name} reaches the hub radius plus its length', abs(reach - (spec['hubRadius'] + spec['bladeLength'])) < 0.05, round(reach, 2))
A = parts['blade-A'][0]
b = fr['blades']['A']['b']
along = (A - fr['hub']) @ b - spec['hubRadius']
band = A[np.abs(along - 0.2333 * spec['bladeLength']) < 0.4]
width = max(np.linalg.norm(p - q) for p in band[::3] for q in band[::3])
check('its widest chord where the reference has it', abs(width - spec['maxChord']) < 0.15 * spec['maxChord'], f'{width:.2f} m of {spec["maxChord"]}')
tipA = fr['hub'] + b * (spec['hubRadius'] + spec['bladeLength'])
lean = (tipA - fr['hub']) @ fr['a']
check('the blades lean into the wind by the cone', abs(lean - math.sin(math.radians(2.5)) * (spec['hubRadius'] + spec['bladeLength'])) < 0.05, round(lean, 2))
up = (np.array([0, 0, 1.0]) @ b)
check('blade A stands about 17° off straight up (the rotor\'s tilt and cone aside)', abs(math.degrees(math.acos(up)) - 17) < 3, round(math.degrees(math.acos(up)), 1))
data, faces = obj_zip(spec)
z = zipfile.ZipFile(io.BytesIO(data))
names = set(z.namelist())
check('its files: OBJ, materials, the three blades\' textures, turbine.json',
      {'model.obj', 'model.mtl', 'blade-A.png', 'blade-B.png', 'blade-C.png', 'turbine.json'} <= names, sorted(names))
check('turbine.json holds the specification', json.loads(z.read('turbine.json'))['spec'] == spec)
m = trimesh.load(io.BytesIO(z.read('model.obj')), file_type='obj', force='mesh', process=False, skip_materials=True)
check(f'the OBJ reads back ({len(m.faces)} triangles, under 60,000)', len(m.faces) == sum(faces.values()) and len(m.faces) < 60000)

print('Located on the model')
for name, s, xc, upper, want in (('A', 0.5, 0.40, True, 'Suction side'), ('B', 0.3, 0.5, False, 'Pressure side'),
                                 ('C', 0.8, 0.0, True, 'Leading edge'), ('A', 0.65, 1.0, False, 'Trailing edge'),
                                 ('B', 0.04, 0.5, True, 'Suction side')):
    p = surface_point(spec, name, s, xc, upper)
    where = locate(spec, p)
    ok = where and where['blade'] == name and where['bladeSide'] == want and abs(where['distanceFromRoot'] - s * spec['bladeLength']) < 0.3 \
        and abs(where['chordPosition'] - 100 * xc) <= 6
    check(f'blade {name} at {s * spec["bladeLength"]:.1f} m, {want}, {round(100 * xc)} %', ok, where)
check('the tower at 40 m', (locate(spec, [spec['towerBaseDiameter'] / 2 * 0.9, 0, 40]) or {}).get('part') == 'tower')
check('nothing in the air beside it', locate(spec, [30, 30, 30]) is None)

print('A camera from a gimbal\'s angles')
R = drone.rotation(90, -30, 0)
check('yaw 90, pitch -30: it looks east and down', np.allclose(R[2], [math.cos(math.radians(30)), 0, -0.5], atol=1e-9))
ln = {'model': 'brown', 'width': 4000, 'height': 3000, 'fx': 3200.0, 'fy': 3200.0, 'cx': 2000.0, 'cy': 1500.0, 'skew': 0.0,
      'k1': 0, 'k2': 0, 'k3': 0, 'k4': 0, 'p1': 0, 'p2': 0}
pt = project(ln, drone.rotation(30, 10, 5), [0, 0, 0], [10 * math.sin(math.radians(30)) * math.cos(math.radians(10)),
                                                         10 * math.cos(math.radians(30)) * math.cos(math.radians(10)), 10 * math.sin(math.radians(10))])
check('the point it was aimed at at its centre', abs(pt[0] - 2000) < 1e-6 and abs(pt[1] - 1500) < 1e-6, pt)
check('the 35 mm equivalent: 24 mm on a 4:3 photo of 4056 px is 2811 px', abs(drone.focal_px(4056, 3040, f35=24) - 2811) < 2)
check('and a 16:9 crop of a 4:3 sensor (Zenmuse X5S, 15 mm: 30 mm equivalent)', abs(drone.focal_px(5280, 2970, f35=30) - 4576) < 3)
e, n = drone.to_local(*drone.from_local(123.4, -56.7, 47.2, -1.5), 47.2, -1.5)
check('GPS to the turbine\'s frame and back', abs(e - 123.4) < 1e-6 and abs(n + 56.7) < 1e-6)

print('The fit')
base = resolve({'rotorDiameter': 110, 'hubHeight': 95})
truth_spec = {**base, 'yaw': 230.0, 'azimuth': 17.0}
truth_site = {'east': 2.0, 'north': -1.5, 'up': 6.0, 'yawBias': 4.0}
metas, truth = flight(truth_spec, truth_site)
r = fit(base, metas, SITE)
got, s = r['spec'], r['site']
check(f'the rotor\'s heading found again ({got["yaw"]}° of 230)', angdiff(got['yaw'], 230) < 2.0)
check(f'blade A\'s azimuth ({got["azimuth"]}° of 17)', angdiff(got['azimuth'], 17) < 2.0)
check(f'the photos\' shift ({s["east"]}, {s["north"]} of 2, -1.5), take-off height ({s["up"]} of 6), compass ({s["yawBias"]} of 4)',
      abs(s['east'] - 2) < 0.8 and abs(s['north'] + 1.5) < 0.8 and abs(s['up'] - 6) < 0.6 and abs(s['yawBias'] - 4) < 1.0)
q = r['quality']
right = sum(1 for p, t in zip(r['photos'], truth) if p['part'] == t['blade'])
check(f'each photo\'s blade ({right} of {len(truth)}); on the model {q["onModel"]}, median miss {q["medianMissDeg"]}°',
      right >= 0.95 * len(truth) and q['medianMissDeg'] < 1.0)
check('blade A is the first photo\'s, said in the notes', any('Blade A' in n for n in r['notes']), r['notes'])
# blade B first: the letters follow the first photo
metas2, _ = flight(truth_spec, truth_site, seed=2, blades=('B', 'C', 'A'))
r2 = fit(base, metas2, SITE)
check(f'flown from blade B: that one is called A ({r2["spec"]["azimuth"]}° = B\'s {(17 + 120) % 360})', angdiff(r2['spec']['azimuth'], 137) < 2.5)
r3 = fit(base, metas2, SITE, given={'azimuth': 17})
check(f'with blade A\'s azimuth given, the letters are the turbine\'s ({r3["spec"]["azimuth"]})', angdiff(r3['spec']['azimuth'], 17) < 2.5)
# the tower's recorded place 25 m out
far = {'east': 18.0, 'north': -17.0, 'up': 4.0, 'yawBias': -3.0}
metas4, _ = flight(truth_spec, far, seed=3, ranges=True)
r4 = fit(base, metas4, SITE)
check(f'the tower\'s place 25 m out, a range finder: found ({r4["site"]["east"]}, {r4["site"]["north"]}), heading {r4["spec"]["yaw"]}',
      abs(r4['site']['east'] - 18) < 1.0 and abs(r4['site']['north'] + 17) < 1.0 and angdiff(r4['spec']['yaw'], 230) < 2.5)

print('Zoom grids from three hovers (DJI H20 style)')


def grid_flight(spec, st, seed=5):
    """Hovering behind the nacelle and below the hub, a 9 x 2 grid of zoom photos over a blade each time, the range
    finder's reading on the ones whose centre is on the turbine (one more far past it, onto the field)."""
    rnd = random.Random(seed)
    fr = frame(spec)
    import trimesh as tm
    Vs, Fs, k = [], [], 0
    for V, F, _ in build(spec).values():
        Vs.append(V); Fs.append(F + k); k += len(V)
    mesh = tm.Trimesh(np.vstack(Vs), np.vstack(Fs), process=False)
    flat = np.array([fr['a'][0], fr['a'][1], 0]) / math.hypot(fr['a'][0], fr['a'][1])
    hovers = [(fr['hub'] - flat * 22 + np.array([0, 0, 10.0]), 'A', 0.12), (fr['hub'] - flat * 22 + np.array([0, 0, 38.0]), 'A', 0.55),
              (fr['hub'] - flat * 16 + np.array([-3, 2, -8.0]), 'B', 0.1)]
    metas, n = [], 0
    for cam, name, s in hovers:
        target = fr['hub'] + fr['blades'][name]['b'] * (spec['hubRadius'] + s * spec['bladeLength'])
        yaw0, pitch0 = aim(cam, target)
        e0, n0 = cam[0] - st['east'] + rnd.gauss(0, 0.5), cam[1] - st['north'] + rnd.gauss(0, 0.5)
        lat, lon = drone.from_local(e0, n0, SITE['lat'], SITE['lon'])
        for row in range(9):
            for col in (-1, 1):
                yaw, pitch = yaw0 + 3.3 * col, pitch0 + 18 - 4.5 * row
                f = np.array(drone.rotation(yaw, pitch)[2])
                hit, _, _ = mesh.ray.intersects_location([cam], [f], multiple_hits=False)
                n += 1
                rng = float(np.linalg.norm(hit[0] - cam)) + rnd.gauss(0, 0.1) if len(hit) else None
                if n == 7:
                    rng = 270.0                       # past the turbine, onto the field
                metas.append({'name': f'DJI_G{n:04d}_SUPR.JPG', 'lat': lat, 'lon': lon, 'relAlt': cam[2] - st['up'],
                              'yaw': yaw - st['yawBias'], 'pitch': pitch, 'roll': 0.0, 'rangeM': rng, 'width': 5184, 'height': 3888,
                              'fx': 35193.0, 'cx': None, 'cy': None, 'camera': 'Made-up zoom', 'source': 'ZoomCamera'})
    return metas


grid_truth = {**base, 'yaw': 224.5, 'azimuth': 0.0, 'pitch': 90.0}
gst = {'east': 10.0, 'north': 11.0, 'up': -5.0, 'yawBias': 1.0}
gm = grid_flight(grid_truth, gst)
rg = fit({**base, 'pitch': 90.0}, gm, SITE, given={'yaw': 224.5})
check(f'with the heading given: blade A upright ({rg["spec"]["azimuth"]}°), the photos\' shift ({rg["site"]["east"]}, {rg["site"]["north"]}), '
      f'take-off ({rg["site"]["up"]})', angdiff(rg['spec']['azimuth'], 0) < 2.5 and abs(rg['site']['east'] - 10) < 1.2
      and abs(rg['site']['north'] - 11) < 1.2 and abs(rg['site']['up'] + 5) < 1.2, rg['quality'])
check('the range measured past the turbine is left out', rg['quality']['withRange'] == sum(1 for m in gm if m['rangeM'] and m['rangeM'] < 100))

print('A finding placed on it')
spec_f = {**base, 'yaw': got['yaw'], 'azimuth': got['azimuth']}
doc = drone.cameras(metas, r['site'])
Vs, Fs, k = [], [], 0
for V, F, _ in build(spec_f).values():
    Vs.append(V); Fs.append(F + k); k += len(V)
mesh = trimesh.Trimesh(np.vstack(Vs), np.vstack(Fs), process=False)
# a made-up mark round the centre of the photo of blade C's pressure side, halfway along
i = next(i for i, t in enumerate(truth) if t['blade'] == 'C' and t['side'] == 'Pressure side' and abs(t['s'] - 0.515) < 0.06)
finding = {'id': 'f1', 'image': metas[i]['name'], 'width': 1280, 'shape': 'rectangle', 'points': [600, 440, 680, 520]}
placed, missing = findings_place.place(mesh, doc, [finding], 'mesh')
where = locate(spec_f, placed[0]['point']) if placed else None
want = truth[i]['s'] * base['bladeLength']
check(f'it lands on blade C\'s pressure side near {want:.1f} m from the root ({where})',
      bool(where) and where['blade'] == 'C' and where['bladeSide'] == 'Pressure side' and abs(where['distanceFromRoot'] - want) < 1.5)
# the tower (D4): a point on its east side 30 m up, and one on its south-west side; a mark's outline up the tower
rt = lambda h: (spec_f['towerBaseDiameter'] + (spec_f['towerTopDiameter'] - spec_f['towerBaseDiameter']) * h / spec_f['hubHeight']) / 2
we = locate(spec_f, [rt(30), 0, 30]) or {}
sw = locate(spec_f, [-rt(12) * 0.7071, -rt(12) * 0.7071, 12]) or {}
span = findings_place.where_on(spec_f, [rt(30), 0, 30], [[rt(28), 0, 28], [rt(33), 0, 33]]) or {}
check(f'on the tower: east side 30 m up {we}, south-west 12 m up {sw}, a mark from 28 to 33 m {span.get("spanM")}',
      we.get('part') == 'tower' and abs(we.get('heightM', 0) - 30) < 0.01 and abs(we.get('bearing', 0) - 90) < 0.5
      and sw.get('part') == 'tower' and abs(sw.get('bearing', 0) - 225) < 0.5 and span.get('spanM') == [28.0, 33.0])
# the nacelle and the spinner (D5): the nacelle's own axes, as build() places it
yw = math.radians(spec_f['yaw'])
fwd = np.array([math.sin(yw), math.cos(yw), 0.0]); left = np.cross([0, 0, 1.0], fwd)
nl, nw, nh = spec_f['nacelleLength'], spec_f['nacelleWidth'], spec_f['nacelleHeight']
nc = np.array([0, 0, spec_f['hubHeight']]) - fwd * (nl / 2 - spec_f['overhang'] * 0.6)
roof = locate(spec_f, nc + fwd * (nl / 2 - 3) + np.array([0, 0, nh / 2])) or {}
lft = locate(spec_f, nc - fwd * 2 + left * nw / 2) or {}
rear = locate(spec_f, nc - fwd * nl / 2 + np.array([0, 0, 0.5])) or {}
fra = frame(spec_f)
spin = locate(spec_f, fra['hub'] + fra['blades']['B']['b'] * spec_f['hubRadius'] * 0.8) or {}
check(f'on the nacelle: roof 3 m from the front {roof}, left side {lft.get("zone")}, rear {rear.get("zone")}; the spinner by blade B {spin}',
      roof.get('zone') == 'Nacelle roof' and abs(roof.get('alongM', 0) - 3) < 0.01 and lft.get('zone') == 'Nacelle left side'
      and rear.get('zone') == 'Nacelle rear' and spin.get('part') == 'hub' and spin.get('nearBlade') == 'B')

print(f'\n{len(PASS)}/{len(PASS) + len(FAIL)} checks passed')
sys.exit(1 if FAIL else 0)
