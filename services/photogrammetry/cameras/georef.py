"""Cameras on the earth: frames changed between CRSs (positions and rotations together), each camera's longitude,
latitude and height, and a local model placed on the earth from its photos' GPS.

pyproj and numpy come with OpenDroneMap's image (the service runs in it)."""
import math

import numpy as np
from pyproj import CRS, Transformer

from .model import CameraFormatError, inverse, matmul, nearest_rotation

ECEF = 'EPSG:4978'
GEO3D = 'EPSG:4979'


def crs_of(definition):
    """A pyproj CRS from an 'EPSG:x', 'EPSG:x+y' or WKT definition; None when it isn't on the earth (a local or
    engineering CRS) or can't be read."""
    if not definition:
        return None
    try:
        c = CRS.from_user_input(definition)
    except Exception:
        return None
    if c.is_engineering or not (c.is_projected or c.is_geographic or c.is_geocentric or c.is_compound):
        return None
    return c


def utm_for(lon, lat):
    zone = int((lon + 180) // 6) + 1
    return f"EPSG:{32600 + zone if lat >= 0 else 32700 + zone}"


def _transformer(src, dst):
    return Transformer.from_crs(src, dst, always_xy=True)


def to_geo(crs, points):
    """Longitude, latitude and height of points in a CRS (height as the CRS has it: a projected CRS's points keep
    their z)."""
    c = crs if isinstance(crs, CRS) else crs_of(crs)
    if c is None:
        return [None for _ in points]
    if c.is_geocentric:
        t = _transformer(c, GEO3D)
        return [list(t.transform(*p)) for p in points]
    t = _transformer(c, 'EPSG:4326')
    out = []
    for p in points:
        lon, lat = t.transform(p[0], p[1])[:2]
        out.append([lon, lat, p[2]])
    return out


def change_frame(cameras, src, dst):
    """Cameras from one CRS to another: positions converted, and each rotation turned by the local rotation between
    the two CRSs at the camera (worked out from small steps along the source's axes; scale and grid convergence
    taken out, so the camera still looks the same way on the earth)."""
    if isinstance(src, str):
        src = crs_of(src) or CRS.from_user_input(src)
    if isinstance(dst, str):
        dst = CRS.from_user_input(dst)
    if src.is_geocentric:
        a = _transformer(src, GEO3D)
        b = _transformer('EPSG:4326', dst)

        def f(p):
            lon, lat, h = a.transform(*p)
            x, y = b.transform(lon, lat)[:2]
            return [x, y, h]
    else:
        t = _transformer(src, dst)

        def f(p):
            x, y = t.transform(p[0], p[1])[:2]
            return [x, y, p[2]]
    out = []
    step = 1.0
    for c in cameras:
        p = c['position']
        q = f(p)
        cols = []
        for k in range(3):
            pk = list(p)
            pk[k] += step
            qk = f(pk)
            cols.append([(qk[i] - q[i]) / step for i in range(3)])
        J = [[cols[j][i] for j in range(3)] for i in range(3)]            # d(dst)/d(src)
        Jr = nearest_rotation(J)
        out.append({**c, 'position': q, 'rotation': matmul(c['rotation'], inverse(Jr))})
    return out


def offset_for(cameras):
    """A round offset near the cameras, so the frame's numbers stay small (as ODM's coords.txt)."""
    xs = [c['position'][0] for c in cameras]
    ys = [c['position'][1] for c in cameras]
    return [float(round(sum(xs) / len(xs))), float(round(sum(ys) / len(ys))), 0.0]


def shift(cameras, offset):
    return [{**c, 'position': [c['position'][i] - offset[i] for i in range(3)]} for c in cameras]


def add_geo(cameras, crs, offset=(0, 0, 0), scale=(1, 1, 1), swap_xy=False):
    """Each camera's longitude, latitude and height, from the frame's CRS."""
    c = crs_of(crs)
    if c is None:
        return cameras
    pts = []
    for cam in cameras:
        p = [cam['position'][i] + offset[i] for i in range(3)]
        if swap_xy:
            p[0], p[1] = p[1], p[0]
        pts.append([p[i] / scale[i] for i in range(3)])
    geos = to_geo(c, pts)
    return [{**cam, 'geo': g} if g else cam for cam, g in zip(cameras, geos)]


def similarity(src, dst):
    """Umeyama's least-squares similarity dst ≈ s R src + t; returns (s, R, t, rms)."""
    A = np.asarray(src, float)
    B = np.asarray(dst, float)
    ma, mb = A.mean(0), B.mean(0)
    a, b = A - ma, B - mb
    var = (a ** 2).sum() / len(A)
    if var < 1e-12:
        raise CameraFormatError('The cameras are all in one place: the model cannot be placed from them')
    U, S, Vt = np.linalg.svd(b.T @ a / len(A))
    D = np.eye(3)
    if np.linalg.det(U) * np.linalg.det(Vt) < 0:
        D[2, 2] = -1
    R = U @ D @ Vt
    s = float(np.trace(np.diag(S) @ D) / var)
    t = mb - s * R @ ma
    res = B - (s * (R @ A.T)).T - t
    return s, R, t, float(math.sqrt((res ** 2).sum(1).mean()))


def fit_to_earth(doc, gps, min_cameras=3):
    """Places a local frame on the earth from the photos' own GPS ({image: [lon, lat, height]}): a similarity
    (scale, rotation, shift) from the frame to the UTM zone of the photos, stored as frame.toEarth (the cameras
    stay in their frame, as the model's mesh does):
        utm = scale * R @ position + t        matrix: [[s R | t], [0 0 0 1]], rows first
    rmsM is how far the photos' GPS sits from the fitted positions (GPS is a few metres off on most drones)."""
    pairs = [(c['position'], gps[c['image']]) for c in doc['cameras'] if gps.get(c['image'])]
    if len(pairs) < min_cameras:
        raise CameraFormatError(f'Only {len(pairs)} placed photos have GPS: at least {min_cameras} are needed')
    lon0 = sum(p[1][0] for p in pairs) / len(pairs)
    lat0 = sum(p[1][1] for p in pairs) / len(pairs)
    utm = utm_for(lon0, lat0)
    t = _transformer('EPSG:4326', utm)
    dst = [[*t.transform(g[0], g[1])[:2], g[2]] for _, g in pairs]
    if np.linalg.matrix_rank(np.asarray(dst) - np.mean(dst, 0), tol=0.5) < 2:
        raise CameraFormatError('The photos with GPS are all along one line: the model cannot be placed from them')
    s, R, tt, rms = similarity([p for p, _ in pairs], dst)
    M = np.eye(4)
    M[:3, :3] = s * R
    M[:3, 3] = tt
    doc['frame']['toEarth'] = {'crs': utm, 'matrix': [[round(float(v), 9) for v in row] for row in M],
                               'scale': round(s, 9), 'rmsM': round(rms, 3), 'from': 'photo GPS', 'cameras': len(pairs)}
    return doc
