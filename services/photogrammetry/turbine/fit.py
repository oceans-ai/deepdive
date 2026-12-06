"""The turbine's pose and the photos' corrections that put drone photos on its model (step D1b).

What is fitted: the way the rotor faces (yaw), where its blades stand (azimuth), how far the photos' GPS is off the
tower's recorded place (east, north), how high the take-off was above the tower's foot (up) and the compass' error
(yawBias). What it fits to: an inspection photo looks at the turbine, so the ray through its centre meets a blade, the
tower or the nacelle; where the drone measured the range to the centre (a laser range finder) it meets it that far
away. Each photo's miss is the angle by which its ray passes the nearest part (its axis, less half its width), with
the range's error alongside; misses are weighed robustly (a photo of the sky or the ground counts little).

What the photos can't tell, said in the result's notes:
  - which blade is A: the three look alike. A is the blade the first photo looks at, unless the azimuth was given;
  - which way the rotor faces, when the photos fit it facing either way about as well (mirror images but for the
    rotor's tilt, cone and overhang): the given yaw then decides, else the better fit.

    fit(spec, metas, site, given={yaw?, azimuth?})  ->  {spec (yaw, azimuth), site (up, east, north, yawBias),
                                                          photos [{name, part, missDeg, capture}], quality, notes}
    kept(spec, metas, site, pose, corrections)     the same, the pose and corrections kept (a capture nudged by hand)
"""
import math

import numpy as np

from . import drone
from .geometry import BLADES, distributions, frame

DEG = math.pi / 180
SIGMA = 1.0 * DEG
RANGE_SIGMA = 0.5                                     # m
BOUNDS = {'east': 40.0, 'north': 40.0, 'up': 15.0, 'yawBias': 12.0}


def _rays(metas, site, bias):
    o = np.array([drone.position(m, {**site, 'east': 0, 'north': 0, 'up': 0}) for m in metas])
    d = np.array([drone.rotation(m['yaw'] + bias, m['pitch'], m['roll'])[2] for m in metas])
    return o, d


def _segments(spec):
    """The parts as segments: (name, p0, p1, half widths at 0 and 1)."""
    fr = frame(spec)
    hub, a = fr['hub'], fr['a']
    L, r0 = spec['bladeLength'], spec['hubRadius']
    out = []
    for name in BLADES:
        b = fr['blades'][name]['b']
        # in three pieces, each with its own width (the chord: wide near the root, narrow at the tip)
        for s0, s1 in ((0.0, 0.25), (0.25, 0.6), (0.6, 1.0)):
            c0, c1 = distributions(spec, [s0, s1])[0]
            out.append((name, hub + b * (r0 + s0 * L), hub + b * (r0 + s1 * L), c0 * 0.5, c1 * 0.5))
    H = spec['hubHeight']
    out.append(('tower', np.array([0, 0, 0.0]), np.array([0, 0, H]), spec['towerBaseDiameter'] / 2, spec['towerTopDiameter'] / 2))
    flat = np.array([a[0], a[1], 0.0]) / max(1e-9, math.hypot(a[0], a[1]))
    out.append(('nacelle', hub, np.array([0, 0, H]) - flat * spec['nacelleLength'] * 0.8, spec['nacelleHeight'] * 0.6, spec['nacelleHeight'] * 0.5))
    return out


class Surface:
    """The model's surface, sampled once with the rotor facing north and blade A upright: a point is measured against it
    after turning it back by the turbine's heading (about the tower) and, for the rotor, by its blades' azimuth (about
    the rotor's axis), so a fit tries poses without building the model again."""

    def __init__(self, spec):
        import trimesh
        from scipy.spatial import cKDTree
        from .geometry import build
        self.spec = {**spec, 'yaw': 0.0, 'azimuth': 0.0}
        parts = build(self.spec)
        rotor = [k for k in parts if k.startswith('blade-') or k == 'hub']

        def samples(names, n):
            Vs, Fs, k = [], [], 0
            for name in names:
                V, F, _ = parts[name]
                Vs.append(V); Fs.append(F + k); k += len(V)
            m = trimesh.Trimesh(np.vstack(Vs), np.vstack(Fs), process=False)
            pts, _ = trimesh.sample.sample_surface(m, n, seed=1)
            return cKDTree(np.vstack([pts, m.vertices]))
        self.rotor = samples(rotor, 250000)
        self.fixed = samples(['tower', 'nacelle'], 80000)
        fr = frame(self.spec)
        self.hub, self.a = fr['hub'], fr['a']
        # which way the azimuth turns about the axis (as frame() has it)
        b0 = fr['blades']['A']['b']
        b1 = frame({**self.spec, 'azimuth': 30.0})['blades']['A']['b']
        self.sign = 1.0 if np.allclose(_turn(b0, self.a, math.radians(30)), b1, atol=1e-6) else -1.0

    def distance(self, P, yaw, azimuth):
        y = math.radians(yaw)
        M = np.array([[math.cos(y), math.sin(y), 0], [-math.sin(y), math.cos(y), 0], [0, 0, 1.0]])   # heading 0 to yaw (clockwise)
        Q = P @ M                                      # each row turned back: Mᵀ p
        fixed, _ = self.fixed.query(Q)
        Qr = self.hub + _turn(Q - self.hub, self.a, -self.sign * math.radians(azimuth))
        rotor, _ = self.rotor.query(Qr)
        return np.minimum(fixed, rotor)


def _turn(v, k, angle):
    """Vectors v (one, or rows) turned by angle about the unit axis k (Rodrigues)."""
    v = np.asarray(v, float)
    c, s = math.cos(angle), math.sin(angle)
    return v * c + np.cross(k, v) * s + np.multiply.outer(v @ k, k) * (1 - c)


def _miss(o, d, segs):
    """Per photo and part: the angle (rad) by which the centre ray misses it, and the range along the ray to it."""
    N, S = len(o), len(segs)
    ang, along = np.full((N, S), np.inf), np.zeros((N, S))
    for j, (_, p0, p1, w0, w1) in enumerate(segs):
        u = p1 - p0
        w = o - p0
        b, c = d @ u, u @ u                            # the closest points of two lines (the ray's direction is a unit)
        dd, e = (d * w).sum(1), w @ u
        den = c - b * b
        ok = np.abs(den) > 1e-9
        s = np.clip(np.where(ok, (e - b * dd) / np.where(ok, den, 1), 0), 0, 1)
        q = p0 + s[:, None] * u                       # the nearest point of the part's axis, then the ray's nearest to it
        t = np.maximum(((q - o) * d).sum(1), 0.0)
        dist = np.linalg.norm(o + t[:, None] * d - q, axis=1)
        half = w0 + (w1 - w0) * s
        # past the part's edge it misses; within it, a quarter of the way to its axis counts (a photo is centred on the
        # blade it shows): what holds the compass' error
        gap = np.maximum(dist - half, 0) + 0.25 * np.minimum(dist, half)
        ang[:, j] = np.arctan2(gap, np.maximum(t, 1.0))
        along[:, j] = t
    return ang, along


def _ranged(spec, metas):
    """The photos whose range to their centre is usable: within reach of the turbine (a longer one measured past it,
    through a gap onto the field or another turbine)."""
    reach = 0.5 * spec['rotorDiameter'] + 60.0
    return np.array([bool(m.get('rangeM')) and m['rangeM'] < reach for m in metas])


def _weights(metas, site):
    """Photos taken from one spot (a drone hovering for a zoom grid) count together as one view."""
    o, _ = _rays(metas, site, 0.0)
    near = (np.linalg.norm(o[:, None, :] - o[None, :, :], axis=2) < 1.0).sum(1)
    return 1.0 / near


def residuals(spec, metas, site, x, surface=None):
    """Per photo: the angle (rad) by which its centre ray misses the model, and the part it looks at; and per photo
    with a usable range, how far (m) the point it measured is off the model."""
    yaw, az, east, north, up, bias = x
    s = {**spec, 'yaw': yaw, 'azimuth': az}
    o, d = _rays(metas, site, bias)
    o = o + np.array([east, north, up])
    segs = _segments(s)
    ang, _ = _miss(o, d, segs)
    j = ang.argmin(1)
    ranged = _ranged(spec, metas)
    off = np.zeros(len(metas))
    if ranged.any():
        P = o[ranged] + d[ranged] * np.array([m['rangeM'] for m, r in zip(metas, ranged) if r])[:, None]
        if surface is not None:
            off[ranged] = surface.distance(P, yaw, az)
        else:
            best = np.full(len(P), np.inf)
            for _, p0, p1, w0, w1 in segs:
                u = p1 - p0
                t = np.clip(((P - p0) @ u) / max(u @ u, 1e-9), 0, 1)
                gap = np.linalg.norm(P - (p0 + t[:, None] * u), axis=1) - (w0 + (w1 - w0) * t)
                best = np.minimum(best, np.maximum(gap, 0))
            off[ranged] = best
    return ang[np.arange(len(ang)), j], [segs[k][0] for k in j], off


def _cost(spec, metas, site, x, w=None, surface=None):
    e, _, off = residuals(spec, metas, site, x, surface)
    w = _weights(metas, site) if w is None else w
    pen = sum(max(0.0, abs(x[i]) - BOUNDS[k]) ** 2 for i, k in ((2, 'east'), (3, 'north'), (4, 'up'), (5, 'yawBias')))
    pen += (x[5] / 5.0) ** 2 + (x[4] / 8.0) ** 2          # a compass is seldom more than a few degrees out, a take-off
                                                         # seldom far above or below the tower's foot
    return float((w * np.log1p((e / SIGMA) ** 2)).sum() + np.log1p((off / RANGE_SIGMA) ** 2).sum()) + pen


def _converge(metas, site):
    """Where the photos look, on the ground plan: the point nearest all their centre rays (east, north)."""
    o, d = _rays(metas, site, 0.0)
    A, B = np.zeros((2, 2)), np.zeros(2)
    for oi, di in zip(o[:, :2], d[:, :2]):
        n = np.linalg.norm(di)
        if n < 0.2:
            continue                                   # looking straight up or down: no direction on the plan
        di = di / n
        P = np.eye(2) - np.outer(di, di)
        A += P; B += P @ oi
    try:
        return np.linalg.solve(A, B)
    except np.linalg.LinAlgError:
        return np.zeros(2)


def fit(spec, metas, site, given=None):
    from scipy.optimize import minimize
    given = given or {}
    if len(metas) < 3:
        raise ValueError('At least 3 photos with their GPS and camera angles are needed')
    seeds_xy = [(0.0, 0.0)]
    c = _converge(metas, site)
    if np.hypot(*c) > 8:                                 # the tower's recorded place far from where the photos look
        seeds_xy.append((-float(c[0]), -float(c[1])))
    ups = [-10.0, 0.0, 10.0]
    # the points the range finder measured are on the turbine, most near the hub: where it stands, and how high
    o, d = _rays(metas, site, 0.0)
    ranged = _ranged(spec, metas)
    pts = np.array([o[i] + d[i] * m['rangeM'] for i, m in enumerate(metas) if ranged[i]])
    if len(pts) >= 2:
        mid = np.median(pts, axis=0)
        seeds_xy.append((-float(mid[0]), -float(mid[1])))
        ups.append(float(np.clip(spec['hubHeight'] - mid[2], -BOUNDS['up'], BOUNDS['up'])))
    w = _weights(metas, site)
    fixed_yaw = given.get('yaw')
    yaws = [fixed_yaw] if fixed_yaw is not None else list(range(0, 360, 10))
    found = []
    for ex, ny in seeds_xy:
        for up in ups:
            for yaw in yaws:
                for az in range(0, 120, 10):
                    found.append((_cost(spec, metas, site, [yaw, az, ex, ny, up, 0.0], w), [yaw, az, ex, ny, up, 0.0]))
    found.sort(key=lambda f: f[0])
    best = []
    free = [1, 2, 3, 4, 5] if fixed_yaw is not None else [0, 1, 2, 3, 4, 5]

    def full(v, x0):
        x = list(x0)
        for i, k in enumerate(free):
            x[k] = v[i]
        return x
    for cost0, x0 in found[:10]:
        r = minimize(lambda v: _cost(spec, metas, site, full(v, x0), w), [x0[k] for k in free], method='Nelder-Mead',
                     options={'xatol': 0.01, 'fatol': 1e-4, 'maxiter': 4000, 'initial_simplex': _simplex([x0[k] for k in free], free)})
        best.append((float(r.fun), full(r.x, x0)))
    best.sort(key=lambda f: f[0])
    cost, x = best[0]
    surface = None
    if _ranged(spec, metas).any():
        # the measured points against the model's surface (not its parts' axes): the last few decimetres, from the three
        # best fits, the simplex started again where it settles (it stalls on a long narrow valley otherwise)
        surface = Surface(spec)
        refined = []
        for _, x0 in best[:3]:
            for _ in range(3):
                r = minimize(lambda v: _cost(spec, metas, site, full(v, x0), w, surface), [x0[k] for k in free], method='Nelder-Mead',
                             options={'xatol': 0.005, 'fatol': 1e-5, 'maxiter': 3000, 'initial_simplex': _simplex([x0[k] for k in free], free, 0.3)})
                x0 = full(r.x, x0)
            refined.append((float(r.fun), x0))
        cost, x = min(refined, key=lambda f: f[0])
    x[0] %= 360
    x[1] %= 120
    return _result(spec, metas, site, x, surface, given, best, cost)


def _groups(metas, site):
    """Captures: photos in time order (their names), together while each is taken within 1.5 m of the one before (a
    drone hovering for a zoom grid); a flight that moves on makes a capture of each photo."""
    o, _ = _rays(metas, site, 0.0)
    order = sorted(range(len(metas)), key=lambda i: metas[i]['name'])
    g, k, prev = [0] * len(metas), -1, None
    for i in order:
        if prev is None or np.linalg.norm(o[i] - o[prev]) > 1.5:
            k += 1
        g[i] = k
        prev = i
    return g


def kept(spec, metas, site, pose, corrections):
    """The turbine's pose and the photos' corrections kept as they were (a capture nudged by hand, D3): only the
    photos' parts and misses worked out again."""
    x = [float(pose['yaw']), float(pose['azimuth']), float(corrections.get('east') or 0), float(corrections.get('north') or 0),
         float(corrections.get('up') or 0), float(corrections.get('yawBias') or 0)]
    surface = Surface(spec) if _ranged(spec, metas).any() else None
    return _result(spec, metas, site, x, surface, {'yaw': x[0], 'azimuth': x[1]}, None, None)


def _result(spec, metas, site, x, surface, given, best, cost):
    notes = []
    # facing the other way: the best fit within 60° of the opposite heading
    opposite = [b for b in (best or [])[1:] if 120 < abs((b[1][0] - x[0] + 180) % 360 - 180)]
    if given.get('yaw') is None and best:
        alt = min((b[0] for b in opposite), default=None)
        if alt is not None and alt - cost < max(2.0, 0.1 * cost):
            notes.append('Which way the rotor faces is not clear from the photos (it fits either way about as well): check it, '
                         'its pressure side faces the wind')
    e, parts, _ = residuals(spec, metas, site, x, surface)
    # blade A: the given azimuth's, else the blade the first photo looks at
    order = sorted(range(len(metas)), key=lambda i: metas[i]['name'])
    first = next((parts[i] for i in order if parts[i] in BLADES and e[i] < 3 * DEG), None)
    if given.get('azimuth') is not None:
        k = round(((given['azimuth'] - x[1]) % 360) / 120) % 3
        x[1] = (x[1] + 120 * k) % 360
    elif first:
        x[1] = (x[1] + 120 * BLADES.index(first)) % 360
        notes.append(f'Blade A is the blade the first photo ({metas[order[0]]["name"]}) looks at: rename them if the turbine\'s '
                     'own marking differs')
    e, parts, off = residuals(spec, metas, site, x, surface)
    ranged = _ranged(spec, metas)
    groups = _groups(metas, site)
    on = e < 2 * DEG
    quality = {'photos': len(metas), 'onModel': int(on.sum()), 'medianMissDeg': round(float(np.median(e)) / DEG, 2),
               'withRange': int(ranged.sum()), 'rangeOffM': round(float(np.median(off[ranged])), 2) if ranged.any() else None,
               'byPart': {p: int(sum(1 for i, q in enumerate(parts) if q == p and on[i])) for p in (*BLADES, 'tower', 'nacelle')}}
    if on.mean() < 0.6:
        notes.append(f'Only {int(on.sum())} of {len(metas)} photos look at the model as fitted: check the turbine\'s place and size')
    for k, i in (('east', 2), ('north', 3)):
        if abs(x[i]) > BOUNDS[k] * 0.9:
            notes.append('The photos are far off the tower\'s recorded place: check the turbine\'s coordinates')
            break
    return {'spec': {**spec, 'yaw': round(x[0], 2), 'azimuth': round(x[1], 2)},
            'site': {**site, 'east': round(x[2], 3), 'north': round(x[3], 3), 'up': round(x[4], 3), 'yawBias': round(x[5], 3)},
            'photos': [{'name': m['name'], 'part': parts[i], 'missDeg': round(float(e[i]) / DEG, 2), 'capture': groups[i],
                        **({'rangeOffM': round(float(off[i]), 2)} if ranged[i] else {})} for i, m in enumerate(metas)],
            'quality': quality, 'notes': notes}


def _simplex(x0, free, scale=1.0):
    steps = [6.0, 6.0, 3.0, 3.0, 3.0, 2.0]
    pts = [list(x0)]
    for i, k in enumerate(free):
        p = list(x0); p[i] += steps[k] * scale; pts.append(p)
    return np.array(pts)
