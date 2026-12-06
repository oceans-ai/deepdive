"""Photos placed on the turbine from a photogrammetry model of the same flight (step T2): for photos without GPS (or
to use the cameras photogrammetry found rather than the drone's records). The photogrammetry model's frame is its own
(no scale or north without GPS), so it is brought into the turbine's:

  - up: the ground, the largest plane among the mesh's points (the field around the turbine matches best of all);
  - the tower's foot: below the point nearest every photo's centre ray (an inspection flight looks at the rotor), on
    the ground;
  - the scale: the hub's height over the ground at first, then fitted with the turbine's pose (turbine/fit.py) while
    the foot is kept on the ground (the take-off correction `up` held near 0);
  - north: not known without GPS: the rotor's heading is found in the photos' frame (said in the notes).

Each camera then becomes a drone's record (position, yaw, pitch, roll) and the turbine's pose is fitted as for GPS
photos; its lens is the photogrammetry's own (distortion and all).

    frame_of(doc, points)                         -> {foot, Rw (rows east, north, up), hubHeight (model units), ...}
    metas_of(doc, frame, scale, site)            -> the photos as drone records (drone.py)
    align(spec, doc, points, site, given, keep)  -> fit's result, site.scale added, and the metas
"""
import math
import zipfile

import numpy as np

from . import drone
from .fit import _cost, _simplex, _weights, fit, kept

UP_SIGMA = 1.0          # m: how far off the ground the tower's foot may be
SCALES = (0.85, 1.0, 1.15)


def mesh_points(path, every=None, limit=200000):
    """The vertices of an OBJ (or the first OBJ in a zip), read line by line, an even sample of at most `limit`."""
    def lines():
        if zipfile.is_zipfile(path):
            with zipfile.ZipFile(path) as z:
                name = next((n for n in z.namelist() if n.lower().endswith('.obj')), None)
                if not name:
                    raise ValueError('The photogrammetry model has no OBJ mesh')
                with z.open(name) as f:
                    for ln in f:
                        yield ln
        else:
            with open(path, 'rb') as f:
                for ln in f:
                    yield ln
    pts = []
    for ln in lines():
        if ln.startswith(b'v '):
            p = ln.split()
            pts.append((float(p[1]), float(p[2]), float(p[3])))
    P = np.asarray(pts, float)
    if len(P) > limit:
        P = P[np.linspace(0, len(P) - 1, limit).astype(int)]
    return P


def _plane(P, C, seed=1):
    """The ground: the plane most points lie on (RANSAC, then least squares), its normal towards the cameras."""
    rng = np.random.default_rng(seed)
    span = np.linalg.norm(np.percentile(P, 95, 0) - np.percentile(P, 5, 0))
    tol = 0.02 * span
    best, plane = 0, None
    for _ in range(300):
        a, b, c = P[rng.choice(len(P), 3, replace=False)]
        n = np.cross(b - a, c - a)
        nn = np.linalg.norm(n)
        if nn < 1e-12:
            continue
        n /= nn
        k = int((np.abs((P - a) @ n) < tol).sum())
        if k > best:
            best, plane = k, (n, a)
    if plane is None:
        raise ValueError('No ground found in the photogrammetry model')
    n, a = plane
    Q = P[np.abs((P - a) @ n) < tol]
    c0 = Q.mean(0)
    n = np.linalg.svd(Q - c0, full_matrices=False)[2][2]
    if ((C - c0) @ n).mean() < 0:
        n = -n
    return n, c0, len(Q) / len(P)


def frame_of(doc, P):
    C = np.array([c['position'] for c in doc['cameras']], float)
    F = np.array([c['rotation'][2] for c in doc['cameras']], float)
    if len(C) < 3:
        raise ValueError('The photogrammetry model has fewer than 3 cameras')
    n, g, share = _plane(P, C)
    # the point nearest all the centre rays: about the hub
    A, B = np.zeros((3, 3)), np.zeros(3)
    for o, d in zip(C, F):
        M = np.eye(3) - np.outer(d, d)
        A += M
        B += M @ o
    hub = np.linalg.solve(A, B)
    h = float((hub - g) @ n)
    if h <= 0:
        raise ValueError('The photos don\'t look at something standing on the ground: is this a model of the turbine?')
    foot = hub - h * n
    # east: the model's x axis laid on the ground. A georeferenced model (GPS photos: a map grid, x east) keeps its
    # north so; one without GPS has an arbitrary x, and the fit finds the heading in it
    x = np.array([1.0, 0.0, 0.0]) if abs(n[0]) < 0.9 else np.array([0.0, 1.0, 0.0])
    e = x - (x @ n) * n
    e = e / np.linalg.norm(e)
    Rw = np.vstack([e, np.cross(n, e), n])
    return {'foot': foot, 'Rw': Rw, 'hubHeight': h, 'groundShare': round(share, 3)}


def metas_of(doc, fr, scale, site, nudges=None):
    turn = {}
    for n in nudges or []:
        for name in n.get('names') or []:
            turn[name] = (float(n.get('yaw') or 0), float(n.get('pitch') or 0))
    out = []
    for c in doc['cameras']:
        p = scale * fr['Rw'] @ (np.asarray(c['position'], float) - fr['foot'])
        Rl = np.asarray(c['rotation'], float) @ fr['Rw'].T            # (east, north, up) to the camera
        f, r = Rl[2], Rl[0]
        yaw = math.degrees(math.atan2(f[0], f[1]))
        pitch = math.degrees(math.asin(max(-1.0, min(1.0, f[2]))))
        y = math.radians(yaw)
        r0 = np.array([math.cos(y), -math.sin(y), 0.0])
        d0 = np.cross(f, r0)
        roll = math.degrees(math.atan2(r @ d0, r @ r0))
        dy, dp = turn.get(c['image'], (0.0, 0.0))        # a capture nudged by hand on a check picture (D3)
        yaw, pitch = yaw + dy, pitch + dp
        lat, lon = drone.from_local(float(p[0]), float(p[1]), site['lat'], site['lon'])
        ln = doc['lenses'][c['lens']]
        out.append({'name': c['image'], 'lat': lat, 'lon': lon, 'relAlt': float(p[2]), 'yaw': yaw, 'pitch': pitch, 'roll': roll,
                    'width': ln['width'], 'height': ln['height'], 'fx': ln['fx'], 'cx': ln.get('cx'), 'cy': ln.get('cy'),
                    'camera': 'photogrammetry', 'rangeM': None, 'lensId': c['lens']})
    return out


def _x(r):
    s = r['site']
    return [r['spec']['yaw'], r['spec']['azimuth'], s['east'], s['north'], s['up'], s['yawBias']]


def _total(spec, metas, site, x):
    return _cost(spec, metas, site, x, _weights(metas, site)) + (x[4] / UP_SIGMA) ** 2


def align(spec, doc, P, site, given=None, keep=None, nudges=None):
    from scipy.optimize import minimize
    fr = frame_of(doc, P)
    s0 = spec['hubHeight'] / fr['hubHeight']
    if keep:
        scale = float((keep.get('corrections') or {}).get('scale') or s0)
        metas = metas_of(doc, fr, scale, site, nudges)
        r = kept(spec, metas, site, keep['pose'], keep.get('corrections') or {})
    else:
        # the pose at a few scales (each a full search), then the scale with it, the foot held on the ground
        tries = []
        for k in SCALES:
            m = metas_of(doc, fr, s0 * k, site, nudges)
            r = fit(spec, m, site, given)
            tries.append((_total(spec, m, site, _x(r)), s0 * k, r))
        _, s1, r1 = min(tries, key=lambda t: t[0])
        x0 = _x(r1)

        def cost(v):
            s = s1 * math.exp(v[6])
            return _total(spec, metas_of(doc, fr, s, site, nudges), site, list(v[:6]))
        simplex = np.vstack([np.append(p, 0.0) for p in _simplex(x0, [0, 1, 2, 3, 4, 5], 0.3)] + [np.append(x0, 0.05)])
        res = minimize(cost, np.append(x0, 0.0), method='Nelder-Mead', options={'xatol': 1e-3, 'fatol': 1e-4, 'maxiter': 3000, 'initial_simplex': simplex})
        scale = s1 * math.exp(res.x[6])
        metas = metas_of(doc, fr, scale, site, nudges)
        pose = {'yaw': float(res.x[0]) % 360, 'azimuth': float(res.x[1]) % 360}
        corr = dict(zip(('east', 'north', 'up', 'yawBias'), (float(v) for v in res.x[2:6])))
        # kept() works out the parts and misses and names blade A as a fit does
        r = kept(spec, metas, site, pose, corr)
        fitted = fit(spec, metas, site, {**(given or {}), 'yaw': pose['yaw']})
        if fitted['quality']['onModel'] >= r['quality']['onModel']:
            r = fitted
    r['site']['scale'] = round(scale, 5)
    # the photogrammetry model's frame to the turbine's (4 x 4, rows): what drew its cameras there (metas_of, then
    # drone.position's shift), so the turbine can be drawn over that model (the API's turbine overlay)
    s = r['site']
    A = scale * fr['Rw']
    t = -A @ fr['foot'] + np.array([float(s.get('east') or 0), float(s.get('north') or 0), float(s.get('up') or 0)])
    r['frame'] = {'fromModel': [[*map(float, A[i]), float(t[i])] for i in range(3)] + [[0.0, 0.0, 0.0, 1.0]]}
    georef = bool((doc.get('frame') or {}).get('crs'))
    notes = [n for n in r['notes'] if not n.startswith('The photos are far off')]
    notes.insert(0, 'Placed from the photogrammetry model\'s cameras, its scale from the turbine\'s hub height and the ground '
                    f'({round(scale * fr["hubHeight"], 1)} m to the hub). '
                    + ('North from its map grid' if georef else 'Without GPS north isn\'t known: the rotor\'s heading is in the photos\' own frame'))
    r['notes'] = notes
    r['quality']['scale'] = round(scale, 5)
    return r, metas


def cameras(metas, site, doc, notes):
    """cameras.json in the turbine's frame, each camera with its photogrammetry lens (no GPS: no geo)."""
    out = drone.cameras(metas, site, notes)
    out['lenses'] = {k: dict(v) for k, v in doc['lenses'].items()}
    by = {m['name']: m['lensId'] for m in metas}
    for c in out['cameras']:
        c['lens'] = by[c['image']]
        c.pop('geo', None)
    out['source'] = {'software': 'Photogrammetry fitted to the turbine', 'format': 'opensfm'}
    return out
