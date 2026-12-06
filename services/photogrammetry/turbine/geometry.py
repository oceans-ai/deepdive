"""A wind turbine's 3D model from its specification (step D1a): tower, nacelle, hub and three blades, in the turbine's
frame (metres, x east, y north, z up, the origin at the tower's foot), the frame drone photos are placed in (drone.py).

The blades' shape is the NREL 5-MW reference blade's (Jonkman et al. 2009, NREL/TP-500-38060, a US Government work)
scaled to the turbine's: its chord, twist and thickness along the span, a cylinder at the root turning into airfoils
(NACA four-digit thickness, a small camber) by mid-span. It is a fair likeness of a modern blade, not the turbine
maker's geometry: good for seeing where a photo looks and where a finding is along the blade, not for measuring the
blade's shape.

    spec = resolve({'rotorDiameter': 110, 'hubHeight': 95})      # anything else from the reference turbine's
    parts = build(spec)                                           # {name: (vertices, faces, uv)}
    locate(spec, point)                                           # {part, blade?, distanceFromRoot?, bladeSide?, ...}

Its pose: `yaw` the compass heading the rotor faces (the hub points into the wind), `azimuth` blade A's angle from
straight up, clockwise as seen from in front of the rotor (B 120° on, C 240°), `pitch` the blades' pitch (90 feathered).
The rotor turns clockwise seen from in front, so a blade's leading edge leads that way; its pressure side faces the
wind (the front), its suction side the tower.
"""
import math

import numpy as np

# The NREL 5-MW blade (61.5 m, from the hub's 1.5 m radius): span fraction from the root, chord (m), twist (°), relative
# thickness (aerodynamic table, its element centres; the root and tip ends added).
_S = [0.0, 0.0222, 0.0667, 0.1111, 0.1667, 0.2333, 0.3000, 0.3667, 0.4333, 0.5000, 0.5667, 0.6333, 0.7000, 0.7667, 0.8333, 0.8889, 0.9333, 0.9778, 1.0]
_CHORD = [3.542, 3.542, 3.854, 4.167, 4.557, 4.652, 4.458, 4.249, 4.007, 3.748, 3.502, 3.256, 3.010, 2.764, 2.518, 2.313, 2.086, 1.419, 0.9]
_TWIST = [13.308, 13.308, 13.308, 13.308, 13.308, 11.48, 10.162, 9.011, 7.795, 6.544, 5.361, 4.188, 3.125, 2.319, 1.526, 0.863, 0.370, 0.106, 0.0]
_THICK = [1.0, 1.0, 1.0, 1.0, 0.405, 0.35, 0.35, 0.30, 0.25, 0.25, 0.21, 0.21, 0.18, 0.18, 0.18, 0.18, 0.18, 0.18, 0.18]
_REF_D = 126.0

BLADES = ('A', 'B', 'C')
LIMITS = {'rotorDiameter': (5, 320), 'hubHeight': (5, 250), 'bladeLength': (2, 155), 'hubRadius': (0.2, 5), 'maxChord': (0.2, 12),
          'rootDiameter': (0.2, 8), 'towerBaseDiameter': (0.3, 15), 'towerTopDiameter': (0.2, 10), 'overhang': (0, 20),
          'tilt': (0, 10), 'cone': (-5, 10), 'nacelleLength': (1, 40), 'nacelleWidth': (0.5, 15), 'nacelleHeight': (0.5, 15),
          'yaw': (-360, 360), 'azimuth': (-360, 360), 'pitch': (-10, 100)}


def resolve(given):
    """The full specification: the given values (checked), the rest from the reference turbine scaled to the rotor."""
    g = {k: float(v) for k, v in (given or {}).items() if k in LIMITS and v is not None and v != ''}
    for k, v in g.items():
        lo, hi = LIMITS[k]
        if not (lo <= v <= hi) or not math.isfinite(v):
            raise ValueError(f'{k} must be between {lo} and {hi}')
    D = g.get('rotorDiameter') or (2 * (g['bladeLength'] / 0.976) if 'bladeLength' in g else None)
    if not D:
        raise ValueError('The rotor diameter (or the blade length) is needed')
    k = D / _REF_D
    spec = {'rotorDiameter': D, 'hubHeight': 90 * k, 'hubRadius': 1.5 * k, 'bladeLength': 61.5 * k, 'maxChord': 4.652 * k,
            'rootDiameter': 3.542 * k, 'towerBaseDiameter': 6.0 * k, 'towerTopDiameter': 3.87 * k, 'overhang': 5.0 * k,
            'tilt': 5.0, 'cone': 2.5, 'nacelleLength': 14 * k, 'nacelleWidth': 3.8 * k, 'nacelleHeight': 3.8 * k,
            'yaw': 0.0, 'azimuth': 0.0, 'pitch': 0.0}
    spec.update(g)
    if 'rotorDiameter' not in g:
        spec['rotorDiameter'] = 2 * (spec['hubRadius'] + spec['bladeLength'])
    if 'hubRadius' not in g and 'bladeLength' in g:
        spec['hubRadius'] = max(0.2, spec['rotorDiameter'] / 2 - spec['bladeLength'])
    if spec['rootDiameter'] > spec['maxChord']:
        spec['rootDiameter'] = spec['maxChord']
    return {k: round(v, 4) for k, v in spec.items()}


def _unit(v):
    return v / np.linalg.norm(v)


def frame(spec):
    """The rotor's axes: a (from the nacelle to the hub, into the wind), the hub's centre, and per blade its direction b
    (root to tip), t (the way it turns: its leading edge's side at no twist)."""
    yaw, tilt = math.radians(spec['yaw']), math.radians(spec['tilt'])
    a = np.array([math.sin(yaw) * math.cos(tilt), math.cos(yaw) * math.cos(tilt), math.sin(tilt)])
    hub = np.array([0.0, 0.0, spec['hubHeight']]) + spec['overhang'] * a
    z = np.array([0.0, 0.0, 1.0])
    up = _unit(z - z.dot(a) * a)
    right = _unit(np.cross(-a, z))                     # the right hand of someone in front of the rotor, facing it
    cone = math.radians(spec['cone'])
    blades = {}
    for i, name in enumerate(BLADES):
        phi = math.radians(spec['azimuth'] + 120 * i)
        b0 = math.cos(phi) * up + math.sin(phi) * right
        t = -math.sin(phi) * up + math.cos(phi) * right   # clockwise, seen from in front
        b = _unit(math.cos(cone) * b0 + math.sin(cone) * a)
        blades[name] = {'b': b, 't': _unit(t - t.dot(b) * b)}
    return {'a': a, 'hub': hub, 'blades': blades}


def distributions(spec, s):
    """Chord (m), twist (°), relative thickness and the pitch axis' place on the chord at span fractions s."""
    s = np.asarray(s, float)
    k = spec['maxChord'] / 4.652
    chord = np.interp(s, _S, _CHORD) * k
    root = spec['rootDiameter'] - 3.542 * k                 # a root wider or narrower than the scaled reference's
    chord = chord + root * np.clip(1 - s / 0.2333, 0, 1)
    tip = np.clip((1 - s) / 0.02, 0, 1)                     # the tip rounded off over its last 2 %
    chord = chord * np.sqrt(np.clip(1 - (1 - tip) ** 2, 0.0004, 1))
    twist = np.interp(s, _S, _TWIST)
    # thickness in metres follows the reference (a smooth fall from the cylinder), then relative to this chord
    thick_m = np.interp(s, _S, np.array(_CHORD) * np.array(_THICK)) * k + root * np.clip(1 - s / 0.2333, 0, 1)
    rel = np.clip(thick_m / np.maximum(chord, 1e-6), 0.12, 1.0)
    axis = np.interp(rel, [0.405, 1.0], [0.25, 0.5])        # the pitch axis: the cylinder's centre, a quarter chord out on airfoils
    return chord, twist, rel, axis


def section(rel, n):
    """A blade section's outline in chord units (x from the leading edge to the trailing edge, y to the suction side),
    n points: from the trailing edge over the suction side to the leading edge (halfway) and back under the pressure
    side. A circle at relative thickness 1, an airfoil at 0.405 and thinner, a blend between."""
    th = np.linspace(0, 2 * math.pi, n, endpoint=False)
    xc = (1 + np.cos(th)) / 2                              # 1 at the trailing edge (θ 0), 0 at the leading edge (θ π)
    upper = np.sin(th) >= 0
    t = min(rel, 0.405)
    yt = 5 * t * (0.2969 * np.sqrt(xc) - 0.1260 * xc - 0.3516 * xc ** 2 + 0.2843 * xc ** 3 - 0.1036 * xc ** 4)
    m, p = 0.02 * (1 - min(1, max(0, (rel - 0.21) / 0.2))), 0.4  # camber on the thinner sections only
    yc = np.where(xc < p, m / p ** 2 * (2 * p * xc - xc ** 2), m / (1 - p) ** 2 * ((1 - 2 * p) + 2 * p * xc - xc ** 2))
    foil = np.stack([xc, np.where(upper, yc + yt, yc - yt)], 1)
    circle = np.stack([0.5 + 0.5 * np.cos(th), 0.5 * np.sin(th)], 1)
    w = min(1.0, max(0.0, (1 - rel) / (1 - 0.405)))
    return w * foil + (1 - w) * circle


def _blade_axes(spec, fr, name, twist_deg):
    """Per span station: x (leading edge to trailing edge) and y (to the suction side), unit vectors."""
    b, t, a = fr['blades'][name]['b'], fr['blades'][name]['t'], fr['a']
    an = _unit(a - a.dot(b) * b)
    ang = np.radians(np.asarray(twist_deg) + spec['pitch'])
    lead = np.cos(ang)[:, None] * t + np.sin(ang)[:, None] * an     # the leading edge turned into the wind by twist and pitch
    suction = -(np.cos(ang)[:, None] * an - np.sin(ang)[:, None] * t)
    return -lead, suction


SPAN_N, RING_N = 90, 72


def _span_stations(n=SPAN_N):
    """Span fractions, half even and half closer together at the root and the tip (where the shape changes most)."""
    u = np.linspace(0, 1, n)
    return (u + (1 - np.cos(np.pi * u)) / 2) / 2


def blade_mesh(spec, fr, name):
    s = _span_stations()
    chord, twist, rel, axis = distributions(spec, s)
    xs, ys = _blade_axes(spec, fr, name, twist)
    b, hub = fr['blades'][name]['b'], fr['hub']
    L, r0 = spec['bladeLength'], spec['hubRadius']
    verts, uv = [], []
    for i in range(len(s)):
        sec = section(rel[i], RING_N)
        X = (sec[:, 0] - axis[i]) * chord[i]
        Y = sec[:, 1] * chord[i]
        centre = hub + b * (r0 + s[i] * L)
        ring = centre + X[:, None] * xs[i] + Y[:, None] * ys[i]
        verts.append(np.vstack([ring, ring[:1]]))               # the seam repeated: its own texture coordinate
        uv.append(np.stack([np.full(RING_N + 1, s[i]), np.linspace(0, 1, RING_N + 1)], 1))
    V, UV = np.vstack(verts), np.vstack(uv)
    m = RING_N + 1
    F = []
    for i in range(len(s) - 1):
        for j in range(RING_N):
            p, q = i * m + j, i * m + j + 1
            F += [[p, p + m, q], [q, p + m, q + m]]
    # closed at the root and the tip
    for i, flip in ((0, True), (len(s) - 1, False)):
        c = len(V)
        V = np.vstack([V, V[i * m:i * m + RING_N].mean(0)])
        UV = np.vstack([UV, [s[i], 0.5]])
        for j in range(RING_N):
            f = [i * m + j, i * m + j + 1, c]
            F.append(f[::-1] if flip else f)
    return V, np.array(F), UV


def _frustum(c0, c1, r0, r1, n=48):
    d = _unit(np.asarray(c1) - np.asarray(c0))
    ref = np.array([1.0, 0, 0]) if abs(d[0]) < 0.9 else np.array([0, 1.0, 0])
    e1 = _unit(np.cross(d, ref)); e2 = np.cross(d, e1)
    th = np.linspace(0, 2 * math.pi, n, endpoint=False)
    ring = lambda c, r: np.asarray(c) + r * (np.cos(th)[:, None] * e1 + np.sin(th)[:, None] * e2)
    V = np.vstack([ring(c0, r0), ring(c1, r1), [c0], [c1]])
    F = []
    for j in range(n):
        k = (j + 1) % n
        F += [[j, k, n + j], [k, n + k, n + j], [2 * n, k, j], [2 * n + 1, n + j, n + k]]
    return V, np.array(F)


def _box(centre, ax, ay, az, size):
    hx, hy, hz = (s / 2 for s in size)
    corners = [centre + sx * hx * ax + sy * hy * ay + sz * hz * az for sx in (-1, 1) for sy in (-1, 1) for sz in (-1, 1)]
    F = [[0, 2, 1], [1, 2, 3], [4, 5, 6], [5, 7, 6], [0, 1, 4], [1, 5, 4], [2, 6, 3], [3, 6, 7], [0, 4, 2], [2, 4, 6], [1, 3, 5], [3, 7, 5]]
    return np.array(corners), np.array(F)


def _ellipsoid(c, axes_r):
    import trimesh
    sph = trimesh.creation.icosphere(subdivisions=3)
    V = sph.vertices
    (e1, r1), (e2, r2), (e3, r3) = axes_r
    return np.asarray(c) + V[:, :1] * r1 * e1 + V[:, 1:2] * r2 * e2 + V[:, 2:3] * r3 * e3, sph.faces


def build(spec):
    """The turbine's parts: {name: (vertices, faces, uv or None)}; blades 'blade-A'... with (span, around) coordinates."""
    fr = frame(spec)
    a, hub = fr['a'], fr['hub']
    H = spec['hubHeight']
    nl, nw, nh = spec['nacelleLength'], spec['nacelleWidth'], spec['nacelleHeight']
    flat = _unit(np.array([a[0], a[1], 0.0]))
    side = np.cross(np.array([0, 0, 1.0]), flat)
    parts = {}
    parts['tower'] = (*_frustum([0, 0, 0], [0, 0, H - nh / 2], spec['towerBaseDiameter'] / 2, spec['towerTopDiameter'] / 2), None)
    ncentre = np.array([0, 0, H]) - flat * (nl / 2 - spec['overhang'] * 0.6)
    parts['nacelle'] = (*_box(ncentre, flat, side, np.array([0, 0, 1.0]), (nl, nw, nh)), None)
    rh = max(spec['hubRadius'], spec['rootDiameter'] * 0.7)
    e2 = _unit(np.cross(a, [0, 0, 1.0])); e3 = np.cross(e2, a)
    parts['hub'] = (*_ellipsoid(hub, ((a, rh * 1.3), (e2, rh), (e3, rh))), None)
    for name in BLADES:
        parts[f'blade-{name}'] = blade_mesh(spec, fr, name)
    return parts


NACELLE_FACES = ('Nacelle front', 'Nacelle rear', 'Nacelle left side', 'Nacelle right side', 'Nacelle roof', 'Nacelle underside')


def nacelle_place(spec, P):
    """Where a point is on the nacelle (step D5): the face it is nearest (left and right as seen from behind the
    nacelle, looking towards the hub), and its place on the nacelle: alongM from the front, acrossM from the middle
    (left positive), upM from the middle (as build() places the box)."""
    fr = frame(spec)
    a = fr['a']
    nl, nw, nh = spec['nacelleLength'], spec['nacelleWidth'], spec['nacelleHeight']
    flat = _unit(np.array([a[0], a[1], 0.0]))
    side = np.cross(np.array([0, 0, 1.0]), flat)               # the nacelle's left, seen from behind it
    centre = np.array([0, 0, spec['hubHeight']]) - flat * (nl / 2 - spec['overhang'] * 0.6)
    d = np.asarray(P, float) - centre
    u, v, w = float(d.dot(flat)), float(d.dot(side)), float(d[2])
    gaps = [nl / 2 - u, u + nl / 2, nw / 2 - v, v + nw / 2, nh / 2 - w, w + nh / 2]
    zone = NACELLE_FACES[int(np.argmin(np.abs(gaps)))]
    return {'part': 'nacelle', 'zone': zone, 'alongM': round(nl / 2 - u, 2), 'acrossM': round(v, 2), 'upM': round(w, 2)}


def locate(spec, point, tolerance=None):
    """Where a point on (or near) the model is: a blade (which, its distance from the root along the span, its side,
    its chord position 0 at the leading edge to 100 at the trailing edge), the hub (the spinner, its nearest blade), the
    nacelle (its face and place: nacelle_place) or the tower (its height above the foot, and the bearing it faces). None when it is on none of them."""
    P = np.asarray(point, float)
    fr = frame(spec)
    hub, L, r0 = fr['hub'], spec['bladeLength'], spec['hubRadius']
    best = None
    for name in BLADES:
        b = fr['blades'][name]['b']
        along = (P - hub).dot(b) - r0
        if along < -0.5 or along > L + 0.5:
            continue
        s = float(np.clip(along / L, 0, 1))
        chord, twist, rel, axis = distributions(spec, [s])
        xs, ys = _blade_axes(spec, fr, name, twist)
        centre = hub + b * (r0 + s * L)
        X, Y = float((P - centre).dot(xs[0])), float((P - centre).dot(ys[0]))
        c = float(chord[0])
        sec = section(float(rel[0]), 360)
        pts = np.stack([(sec[:, 0] - axis[0]) * c, sec[:, 1] * c], 1)
        d = np.hypot(pts[:, 0] - X, pts[:, 1] - Y)
        j = int(d.argmin())
        off = float(d[j])
        tol = tolerance if tolerance is not None else 0.3 + 0.1 * c
        if off > tol:
            continue
        if best is None or off < best[0]:
            xc = float(sec[j, 0])
            upper = math.sin(2 * math.pi * j / 360) > 0
            side = 'Leading edge' if xc <= 0.05 else 'Trailing edge' if xc >= 0.95 else ('Suction side' if upper else 'Pressure side')
            best = (off, {'part': 'blade', 'blade': name, 'distanceFromRoot': round(max(0.0, float(along)), 2),
                          'spanPercent': round(100 * s, 1), 'bladeSide': side, 'chordPosition': round(100 * xc),
                          'offM': round(off, 3)})
    if best:
        return best[1]
    rel = P - hub
    if np.linalg.norm(rel) < max(spec['hubRadius'], spec['rootDiameter'] * 0.7) * 1.6:
        # the spinner, by the blade root it is nearest (step D5)
        near = max(BLADES, key=lambda n: float(rel.dot(fr['blades'][n]['b'])))
        return {'part': 'hub', 'zone': 'Spinner', 'nearBlade': near}
    H, nh = spec['hubHeight'], spec['nacelleHeight']
    if abs(P[2] - H) < nh and np.hypot(P[0], P[1]) < spec['nacelleLength'] + 1:
        return nacelle_place(spec, P)
    r = np.hypot(P[0], P[1])
    if -0.5 <= P[2] <= H and r < spec['towerBaseDiameter'] / 2 + 1.0:
        # its height above the foot, and the compass bearing it faces from the tower's axis (x east, y north)
        return {'part': 'tower', 'heightM': round(max(0.0, float(P[2])), 2), 'bearing': round(math.degrees(math.atan2(P[0], P[1])) % 360, 1)}
    return None
