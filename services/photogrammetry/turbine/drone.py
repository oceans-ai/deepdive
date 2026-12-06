"""Drone photos' cameras from what the drone recorded in them (step D1b): where it was (GPS, its height above the take
off), which way the camera looked (the gimbal's yaw, pitch and roll), its lens (the focal length) and, on drones with
a laser range finder (DJI H20/H30), how far the photo's centre was. No photogrammetry: a turbine's blades are too
plain for it, and a drone hovering to zoom (DJI's high-resolution grid) sees from one place only.

    meta = read(path)            # {name, lat, lon, relAlt, yaw, pitch, roll, rangeM?, width, height, fx, source}
    doc = cameras(metas, site)   # cameras.json v1 in the turbine's frame (geometry.py), site {lat, lon, up?, yawBias?}

The turbine's frame: metres east, north and up from the tower's foot. A photo's height is its height above the take
off (RelativeAltitude) plus how far the take-off was above the tower's foot (site.up, fitted in fit.py when not
known): the barometric and GPS heights drift by metres in a flight.
"""
import math
import re

from PIL import Image

from cameras.model import document, lens

_A, _E2 = 6378137.0, 6.69437999014e-3                 # WGS84
_XMP = re.compile(rb'<x:xmpmeta.*?</x:xmpmeta>', re.S)


def _xmp(raw):
    m = _XMP.search(raw)
    if not m:
        return {}
    text = m.group(0).decode('utf-8', 'replace')
    out = {k: v for k, v in re.findall(r'drone-dji:(\w+)="([^"]*)"', text)}
    out.update({k: v for k, v in re.findall(r'<drone-dji:(\w+)>([^<]*)</drone-dji:\1>', text)})
    return out


def _num(v):
    try:
        f = float(str(v).replace('+', ''))
        return f if math.isfinite(f) else None
    except (TypeError, ValueError):
        return None


def _dms(v, ref):
    try:
        d, m, s = (float(x) for x in v)
    except (TypeError, ValueError):
        return None
    out = d + m / 60 + s / 3600
    return -out if ref in ('S', 'W') else out


def focal_px(width, height, f35=None, focal_mm=None, sensor_mm=None):
    """The focal length in pixels: from the sensor's width when known, else the 35 mm equivalent (by the diagonal; a
    16:9 photo is a crop of a 4:3 sensor, its diagonal the 4:3 one of the same width)."""
    if focal_mm and sensor_mm:
        return focal_mm / sensor_mm * width
    if f35:
        diag = width * 1.25 if width / height > 1.7 else math.hypot(width, height)
        return f35 / 43.27 * diag
    return None


def read(path, name=None):
    """A photo's recorded pose (a file on disk), or None when it has no GPS or no camera direction."""
    with open(path, 'rb') as f:
        return read_bytes(f.read(1 << 20), name or path.rsplit('/', 1)[-1])


def read_bytes(raw, name):
    """The same from the start of a photo's file (its metadata is in the first few hundred KB)."""
    import io
    x = _xmp(raw)
    im = Image.open(io.BytesIO(raw))
    exif = im.getexif()
    sub, gps = exif.get_ifd(0x8769), exif.get_ifd(0x8825)
    w, h = im.size
    lat, lon = _num(x.get('GpsLatitude') or x.get('Latitude')), _num(x.get('GpsLongitude') or x.get('Longitude'))
    if lat is None and gps:
        lat, lon = _dms(gps.get(2), gps.get(1)), _dms(gps.get(4), gps.get(3))
    yaw, pitch = _num(x.get('GimbalYawDegree')), _num(x.get('GimbalPitchDegree'))
    if lat is None or lon is None or yaw is None or pitch is None or (abs(lat) < 1e-9 and abs(lon) < 1e-9):
        return None
    f35, fmm = _num(sub.get(41989)), _num(sub.get(37386))
    fx = _num(x.get('CalibratedFocalLength')) or focal_px(w, h, f35, fmm)
    if not fx:
        return None
    cx, cy = _num(x.get('CalibratedOpticalCenterX')), _num(x.get('CalibratedOpticalCenterY'))
    rng = _num(x.get('LRFTargetDistance')) if (x.get('LRFStatus') or '').lower() == 'normal' else None
    return {'name': name, 'lat': lat, 'lon': lon,
            'relAlt': _num(x.get('RelativeAltitude')), 'absAlt': _num(x.get('AbsoluteAltitude')) or (_num(gps.get(6)) if gps else None),
            'yaw': yaw, 'pitch': pitch, 'roll': _num(x.get('GimbalRollDegree')) or 0.0,
            'rangeM': rng if rng and rng > 0.3 else None, 'width': w, 'height': h, 'fx': round(fx, 3),
            'cx': cx, 'cy': cy, 'camera': f"{exif.get(271, '')} {exif.get(272, '')}".strip(), 'source': x.get('ImageSource') or None}


def to_local(lat, lon, lat0, lon0):
    """East and north (m) of a point from an origin, on the WGS84 ellipsoid (a tangent plane: mm over a kilometre)."""
    p = math.radians(lat0)
    s = math.sin(p)
    n = _A / math.sqrt(1 - _E2 * s * s)
    m = _A * (1 - _E2) / (1 - _E2 * s * s) ** 1.5
    return math.radians(lon - lon0) * n * math.cos(p), math.radians(lat - lat0) * m


def from_local(e, n, lat0, lon0):
    p = math.radians(lat0)
    s = math.sin(p)
    N = _A / math.sqrt(1 - _E2 * s * s)
    M = _A * (1 - _E2) / (1 - _E2 * s * s) ** 1.5
    return lat0 + math.degrees(n / M), lon0 + math.degrees(e / (N * math.cos(p)))


def rotation(yaw, pitch, roll=0.0):
    """World (east, north, up) to camera (x right, y down, z forward) from a gimbal's angles: yaw clockwise from north,
    pitch up from level, roll the right side down."""
    y, p, r = (math.radians(v) for v in (yaw, pitch, roll))
    f = [math.sin(y) * math.cos(p), math.cos(y) * math.cos(p), math.sin(p)]
    r0 = [math.cos(y), -math.sin(y), 0.0]
    d0 = [f[1] * r0[2] - f[2] * r0[1], f[2] * r0[0] - f[0] * r0[2], f[0] * r0[1] - f[1] * r0[0]]
    right = [math.cos(r) * r0[i] + math.sin(r) * d0[i] for i in range(3)]
    down = [-math.sin(r) * r0[i] + math.cos(r) * d0[i] for i in range(3)]
    return [right, down, f]


def position(meta, site):
    e, n = to_local(meta['lat'], meta['lon'], site['lat'], site['lon'])
    up = (meta['relAlt'] if meta.get('relAlt') is not None else 0.0) + float(site.get('up') or 0.0)
    return [e + float(site.get('east') or 0.0), n + float(site.get('north') or 0.0), up]


def lens_key(m):
    return f"{m['camera'] or 'camera'}|{m['width']}x{m['height']}|{round(m['fx'])}"


def cameras(metas, site, notes=None):
    """cameras.json v1 in the turbine's frame. site: {lat, lon} of the tower's foot, and the fitted corrections:
    up (the take-off above the foot), east/north (the photos' shift), yawBias (the compass's error, added)."""
    lenses, cams = {}, []
    bias = float(site.get('yawBias') or 0.0)
    for m in metas:
        k = lens_key(m)
        if k not in lenses:
            lenses[k] = lens('brown', m['width'], m['height'], m['fx'], cx=m.get('cx'), cy=m.get('cy'))
        cams.append({'image': m['name'], 'lens': k, 'position': position(m, site),
                     'rotation': rotation(m['yaw'] + bias, m['pitch'], m['roll']),
                     'geo': [m['lon'], m['lat'], (m.get('relAlt') or 0.0)]})
    doc = document('Drone (recorded positions)', 'drone-exif', {'crs': None, 'offset': [0, 0, 0]}, lenses, cams, notes)
    doc['frame']['turbine'] = {'lat': site['lat'], 'lon': site['lon']}
    return doc
