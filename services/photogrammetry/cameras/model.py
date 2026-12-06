"""The platform's one camera format (cameras.json, version 1), whatever built the model: OpenDroneMap here, or
Pix4D, Agisoft Metashape, RealityCapture/RealityScan and COLMAP elsewhere (step C4). C5 and step D put findings
marked on photos onto the model through it.

    {
      "version": 1,
      "source": {"software": "Agisoft Metashape", "format": "agisoft-xml"},
      "frame":  {"crs": "EPSG:32631" | WKT | null, "offset": [x, y, z], "scale": [1, 1, 1], "swapXY": false,
                 "toEarth": {...} (a local frame placed on the earth afterwards, georef.fit_to_earth)},
      "lenses": {"<id>": {"model": "brown" | "fisheye", "width", "height", "fx", "fy", "cx", "cy", "skew",
                          "k1", "k2", "k3", "k4", "p1", "p2"}},
      "cameras": [{"image": "DJI_0001.JPG", "lens": "<id>", "position": [x, y, z], "rotation": [[3], [3], [3]],
                   "geo": [lon, lat, ellipsoidal height] (when the frame is on the earth)}],
      "notes": ["12 photos were not placed in the source"]
    }

Conventions (each reader converts to these):
  frame     the model's coordinates: crs coordinates = unswapXY(position + offset) / scale (scale and swapXY only
            for an OPF frame that isn't isometric or is left-handed; normally crs = position + offset). crs null:
            a local frame (COLMAP, an unreferenced project): metres only if the source says so.
  rotation  world (the frame) to camera, a 3x3 matrix, rows first; the camera's axes are x right, y down, z
            forward (looking along +z), as in OpenCV, COLMAP and OpenSfM.
  position  the camera's centre in the frame.
  pixels    (0, 0) is the top-left corner of the top-left pixel, whose centre is (0.5, 0.5) (COLMAP, OPF and
            Metashape agree; OpenCV's own pixel centres are whole numbers: subtract 0.5).
  lenses    brown: x = X/Z, y = Y/Z, r2 = x² + y²
                   radial = 1 + k1 r2 + k2 r2² + k3 r2³ + k4 r2⁴
                   x' = x radial + 2 p1 x y + p2 (r2 + 2 x²)
                   y' = y radial + p1 (r2 + 2 y²) + 2 p2 x y
                   u = fx x' + skew y' + cx,  v = fy y' + cy
            fisheye (equidistant): r = sqrt(x² + y²), θ = atan(r), x and y scaled by θ / r, then as brown with
                   r2 = θ² (OpenCV's fisheye model when p1 = p2 = skew = 0; Metashape's equidistant fisheye).
"""
import math

VERSION = 1
LENS_KEYS = ('width', 'height', 'fx', 'fy', 'cx', 'cy', 'skew', 'k1', 'k2', 'k3', 'k4', 'p1', 'p2')
MODELS = ('brown', 'fisheye')


class CameraFormatError(Exception):
    """A camera file the platform can't read, in words for the person who uploaded it."""


def lens(model='brown', width=0, height=0, fx=0.0, fy=None, cx=None, cy=None, **dist):
    if model not in MODELS:
        raise CameraFormatError(f'Lens model {model} is not supported')
    out = {'model': model, 'width': int(width), 'height': int(height), 'fx': float(fx), 'fy': float(fx if fy is None else fy),
           'cx': float(width / 2 if cx is None else cx), 'cy': float(height / 2 if cy is None else cy)}
    for k in ('skew', 'k1', 'k2', 'k3', 'k4', 'p1', 'p2'):
        out[k] = float(dist.get(k) or 0.0)
    return out


# --- rotations ---------------------------------------------------------------------------------------------------

def matmul(a, b):
    return [[sum(a[i][k] * b[k][j] for k in range(len(b))) for j in range(len(b[0]))] for i in range(len(a))]


def transpose(a):
    return [list(r) for r in zip(*a)]


def apply(m, v):
    return [sum(m[i][k] * v[k] for k in range(3)) for i in range(3)]


def from_axis_angle(r):
    """Rodrigues: a rotation vector (axis × angle in radians) to a matrix."""
    theta = math.sqrt(sum(c * c for c in r))
    if theta < 1e-12:
        return [[1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [0.0, 0.0, 1.0]]
    x, y, z = (c / theta for c in r)
    c, s, C = math.cos(theta), math.sin(theta), 1 - math.cos(theta)
    return [[c + x * x * C, x * y * C - z * s, x * z * C + y * s],
            [y * x * C + z * s, c + y * y * C, y * z * C - x * s],
            [z * x * C - y * s, z * y * C + x * s, c + z * z * C]]


def from_quaternion(w, x, y, z):
    n = math.sqrt(w * w + x * x + y * y + z * z) or 1.0
    w, x, y, z = w / n, x / n, y / n, z / n
    return [[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
            [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
            [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]]


def nearest_rotation(m):
    """The rotation closest to a 3x3 matrix (strips scale and small shear; polar decomposition by Newton's
    iteration, no numpy needed)."""
    r = [row[:] for row in m]
    for _ in range(30):
        inv_t = transpose(_inverse(r))
        nxt = [[(r[i][j] + inv_t[i][j]) / 2 for j in range(3)] for i in range(3)]
        if max(abs(nxt[i][j] - r[i][j]) for i in range(3) for j in range(3)) < 1e-14:
            r = nxt
            break
        r = nxt
    return r


def _inverse(m):
    a, b, c = m[0]
    d, e, f = m[1]
    g, h, i = m[2]
    det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g)
    if abs(det) < 1e-300:
        raise CameraFormatError('A camera rotation is degenerate')
    return [[(e * i - f * h) / det, (c * h - b * i) / det, (b * f - c * e) / det],
            [(f * g - d * i) / det, (a * i - c * g) / det, (c * d - a * f) / det],
            [(d * h - e * g) / det, (b * g - a * h) / det, (a * e - b * d) / det]]


inverse = _inverse


# --- projection ---------------------------------------------------------------------------------------------------

def project(ln, rotation, position, point):
    """Where a point of the frame lands on the photo, in pixels; None behind the camera."""
    d = [point[i] - position[i] for i in range(3)]
    X, Y, Z = apply(rotation, d)
    if Z <= 0:
        return None
    x, y = X / Z, Y / Z
    if ln['model'] == 'fisheye':
        r = math.hypot(x, y)
        if r > 1e-12:
            s = math.atan(r) / r
            x, y = x * s, y * s
    r2 = x * x + y * y
    radial = 1 + ln['k1'] * r2 + ln['k2'] * r2 ** 2 + ln['k3'] * r2 ** 3 + ln['k4'] * r2 ** 4
    xd = x * radial + 2 * ln['p1'] * x * y + ln['p2'] * (r2 + 2 * x * x)
    yd = y * radial + ln['p1'] * (r2 + 2 * y * y) + 2 * ln['p2'] * x * y
    return [ln['fx'] * xd + ln['skew'] * yd + ln['cx'], ln['fy'] * yd + ln['cy']]


# --- the document -------------------------------------------------------------------------------------------------

def document(software, fmt, frame, lenses, cameras, notes=None):
    """Checks and rounds a reader's result into the cameras.json document."""
    if not cameras:
        raise CameraFormatError('The file has no placed cameras')
    for k, ln in lenses.items():
        if ln['model'] not in MODELS or not ln['width'] or not ln['height'] or not ln['fx']:
            raise CameraFormatError(f'Lens {k} has no size or focal length')
    out_cams = []
    for c in cameras:
        if c['lens'] not in lenses:
            raise CameraFormatError(f"Camera {c['image']} refers to a lens the file doesn't describe")
        item = {'image': c['image'], 'lens': str(c['lens']),
                'position': [round(v, 6) for v in c['position']],
                'rotation': [[round(v, 9) for v in row] for row in c['rotation']]}
        if c.get('geo'):
            g = c['geo']
            item['geo'] = [round(g[0], 9), round(g[1], 9), round(g[2], 3)]
        out_cams.append(item)
    fr = {'crs': frame.get('crs'), 'offset': [round(v, 4) for v in (list(frame.get('offset') or [0, 0, 0]) + [0, 0, 0])[:3]]}
    if frame.get('scale') and any(abs(s - 1) > 1e-12 for s in frame['scale']):
        fr['scale'] = list(frame['scale'])
    if frame.get('swapXY'):
        fr['swapXY'] = True
    if frame.get('toEarth'):
        fr['toEarth'] = frame['toEarth']
    return {'version': VERSION, 'source': {'software': software, 'format': fmt}, 'frame': fr,
            'lenses': {str(k): {kk: (round(v, 12) if isinstance(v, float) else v) for kk, v in ln.items()} for k, ln in lenses.items()},
            'cameras': out_cams, 'notes': list(notes or [])}
