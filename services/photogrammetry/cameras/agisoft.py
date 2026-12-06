"""Agisoft Metashape's cameras export (File › Export › Export Cameras, "Agisoft XML").

The lens model is from Metashape's manual (appendix D, Camera models; Metashape Professional 2.2):
    x' = x(1 + K1r² + K2r⁴ + K3r⁶ + K4r⁸) + (P1(r² + 2x²) + 2P2xy)
    y' = y(1 + K1r² + K2r⁴ + K3r⁶ + K4r⁸) + (P2(r² + 2y²) + 2P1xy)
    u = w/2 + cx + x'f + x'B1 + y'B2,  v = h/2 + cy + y'f
camera axes right-down-forward, the top-left pixel's centre at (0.5, 0.5). So in the platform's terms
fx = f + B1, fy = f, skew = B2, cx = w/2 + cx, cy = h/2 + cy, p1 = P2, p2 = P1 (OpenCV's order is the other way).
Equidistant fisheye: the same with x, y scaled by atan(r)/r first.

Each camera's <transform> is camera → the chunk's internal frame (in Metashape 2 through its component's
<transform> when there is one); the chunk's <transform> (rotation, translation, scale) is internal → geocentric
(ECEF) when the chunk is georeferenced, its <reference> the CRS. Georeferenced cameras are put in the UTM zone of
the model; a chunk in a local CRS, or without a transform, stays in its own frame.

Cameras with a GPS <reference> are checked against it: when a component's transform is there, both readings (with
and without it) are tried and the one that agrees with the GPS is kept.
"""
import math
import statistics

try:
    from defusedxml import ElementTree as ET
except ImportError:                       # the service's image has defusedxml (requirements.txt)
    import xml.etree.ElementTree as ET

from . import georef
from .model import CameraFormatError, document, lens, nearest_rotation, transpose

SOFTWARE = 'Agisoft Metashape'


def _floats(el, n=None):
    vals = [float(v) for v in (el.text or '').split()] if el is not None else []
    if n and len(vals) != n:
        return None
    return vals


def _num(el, name, default=0.0):
    e = el.find(name)
    try:
        return float(e.text) if e is not None and e.text else default
    except ValueError:
        return default


def _mat(vals):
    return [vals[0:4], vals[4:8], vals[8:12], vals[12:16]]


def _mul4(a, b):
    return [[sum(a[i][k] * b[k][j] for k in range(4)) for j in range(4)] for i in range(4)]


def _similarity(el):
    """<transform><rotation>9</rotation><translation>3</translation><scale>s</scale></transform> as a 4x4."""
    if el is None:
        return None
    r = _floats(el.find('rotation'), 9)
    t = _floats(el.find('translation'), 3)
    s = _floats(el.find('scale'), 1)
    if not r and not t:
        m = _floats(el, 16)           # some exports write the matrix itself
        return _mat(m) if m else None
    r = r or [1, 0, 0, 0, 1, 0, 0, 0, 1]
    t = t or [0, 0, 0]
    s = (s or [1.0])[0]
    return [[s * r[0], s * r[1], s * r[2], t[0]], [s * r[3], s * r[4], s * r[5], t[1]],
            [s * r[6], s * r[7], s * r[8], t[2]], [0, 0, 0, 1]]


def _identity(m):
    return m is None or all(abs(m[i][j] - (1.0 if i == j else 0.0)) < 1e-12 for i in range(4) for j in range(4))


def sensor_lens(s):
    kind = s.get('type') or 'frame'
    if kind not in ('frame', 'fisheye'):
        raise CameraFormatError(f'Metashape {kind} sensors are not supported yet')
    cal = None
    for c in s.findall('calibration'):
        if cal is None or c.get('class') == 'adjusted':
            cal = c
    if cal is None or cal.find('f') is None:
        return None
    res = cal.find('resolution') if cal.find('resolution') is not None else s.find('resolution')
    if res is None:
        raise CameraFormatError(f"Metashape sensor {s.get('label') or s.get('id')} has no resolution")
    w, h = int(res.get('width')), int(res.get('height'))
    f = _num(cal, 'f')
    if _num(cal, 'p3') or _num(cal, 'p4'):
        raise CameraFormatError('Metashape lenses with P3/P4 are not supported yet')
    return lens('brown' if kind == 'frame' else 'fisheye', w, h, f + _num(cal, 'b1'), f, w / 2 + _num(cal, 'cx'),
                h / 2 + _num(cal, 'cy'), skew=_num(cal, 'b2'), k1=_num(cal, 'k1'), k2=_num(cal, 'k2'),
                k3=_num(cal, 'k3'), k4=_num(cal, 'k4'), p1=_num(cal, 'p2'), p2=_num(cal, 'p1'))


def _is_local(wkt):
    w = (wkt or '').lstrip().upper()
    return not w or w.startswith(('LOCAL_CS', 'ENGCRS', 'ENGINEERINGCRS', 'LOCAL'))


def read(path):
    try:
        root = ET.parse(path).getroot()
    except Exception as e:
        raise CameraFormatError(f'The Metashape XML could not be read: {str(e)[:120]}')
    chunks = [root] if root.tag == 'chunk' else root.findall('chunk')
    chunks = [c for c in chunks if c.find('cameras') is not None]
    if not chunks:
        raise CameraFormatError('No Metashape chunk with cameras in the file')
    chunk = chunks[0]
    notes = [f'The file has {len(chunks)} chunks: the first, "{chunk.get("label") or "Chunk 1"}", was read'] if len(chunks) > 1 else []

    lenses, unknown_sensors = {}, set()
    for s in chunk.iter('sensor'):
        ln = sensor_lens(s)
        if ln:
            lenses[s.get('id')] = ln
        else:
            unknown_sensors.add(s.get('id'))
    comps = {c.get('id'): _similarity(c.find('transform')) for c in chunk.iter('component')}
    chunk_t = _similarity(chunk.find('transform'))
    ref_el = chunk.find('reference')
    wkt = ref_el.text if ref_el is not None else None
    on_earth = chunk_t is not None and not _is_local(wkt)

    raw, unplaced = [], 0
    for c in chunk.find('cameras').iter('camera'):
        m = _floats(c.find('transform'), 16)
        if not m or c.get('sensor_id') in unknown_sensors or c.get('sensor_id') not in lenses:
            unplaced += 1
            continue
        gps = c.find('reference')
        g = None
        if gps is not None and gps.get('x') and gps.get('y'):
            try:
                g = [float(gps.get('x')), float(gps.get('y')), float(gps.get('z') or 0)]
            except ValueError:
                g = None
        raw.append({'image': c.get('label') or c.get('id'), 'lens': c.get('sensor_id'), 'm': _mat(m),
                    'comp': comps.get(c.get('component_id')), 'ref': g})
    if not raw:
        raise CameraFormatError('No camera in the Metashape file is aligned')
    if unplaced:
        notes.append(f'{unplaced} photos were not aligned in Metashape')

    def cameras_with(use_comp):
        out = []
        for r in raw:
            m = r['m']
            if use_comp and not _identity(r['comp']):
                m = _mul4(r['comp'], m)
            if chunk_t is not None:
                m = _mul4(chunk_t, m)
            A = [row[:3] for row in m[:3]]
            out.append({'image': r['image'], 'lens': r['lens'], 'position': [m[0][3], m[1][3], m[2][3]],
                        'rotation': transpose(nearest_rotation(A))})
        return out

    use_comp = any(not _identity(r['comp']) for r in raw)
    cams = cameras_with(use_comp)
    frame = {'crs': None, 'offset': [0, 0, 0]}
    if on_earth:
        ref_crs = georef.crs_of(wkt)
        geo = georef.to_geo(georef.ECEF, [c['position'] for c in cams])
        if use_comp and ref_crs is not None:
            # which reading agrees with the photos' GPS (the component's transform applied or not)
            alt = cameras_with(False)
            alt_geo = georef.to_geo(georef.ECEF, [c['position'] for c in alt])
            e1, e2 = _gps_error(raw, geo, ref_crs), _gps_error(raw, alt_geo, ref_crs)
            if e1 is not None and e2 is not None and e2 < e1:
                cams, geo = alt, alt_geo
        utm = georef.utm_for(geo[0][0], geo[0][1])
        cams = georef.change_frame(cams, georef.ECEF, utm)
        off = georef.offset_for(cams)
        cams = [{**c, 'geo': g} for c, g in zip(georef.shift(cams, off), geo)]
        frame = {'crs': utm, 'offset': off}
        err = _gps_error(raw, geo, ref_crs) if ref_crs is not None else None
        if err is not None and err > 50:
            notes.append(f'The cameras are {round(err)} m from their GPS on average: check the export')
    else:
        notes.append('The Metashape chunk is in a local frame: it is placed on the earth from the photos\' GPS or ground control')
    return document(SOFTWARE, 'agisoft-xml', frame, lenses, cams, notes)


def _gps_error(raw, geo, ref_crs):
    """Median distance (m, horizontal) between the cameras and their GPS reference."""
    try:
        to = georef.Transformer.from_crs(ref_crs, 'EPSG:4326', always_xy=True)
    except Exception:
        return None
    d = []
    for r, g in zip(raw, geo):
        if r['ref'] and g:
            lon, lat = to.transform(r['ref'][0], r['ref'][1])[:2]
            dx = (lon - g[0]) * 111320 * max(0.01, abs(math.cos(math.radians(lat))))
            dy = (lat - g[1]) * 110540
            d.append((dx * dx + dy * dy) ** 0.5)
    return statistics.median(d) if d else None
