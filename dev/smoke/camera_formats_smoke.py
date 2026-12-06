"""Camera readers (services/photogrammetry/cameras, step C4a) on made-up scenes: for each format, files are written
the way the software writes them, each 3D point is projected with that software's own published formula on its own
parameters, and the cameras we read must put the point on the same pixel.

    Metashape   the manual's appendix D formulas (f, cx, cy from the centre, B1, B2, K1-K4, P1/P2 in its order),
                camera transform camera → internal, chunk transform internal → ECEF, components
    OPF         omega-phi-kappa from the image's right-up-back axes, T1/T2, the scene reference frame's shift
    COLMAP      text and binary, quaternions, OPENCV / SIMPLE_RADIAL / OPENCV_FISHEYE lenses
plus matching cameras to photos, placing a local frame from GPS, and the formats refused with a reason.

Runs in the photogrammetry service's image (pyproj, numpy); started from the host it starts that image itself:
    python3 dev/smoke/camera_formats_smoke.py
"""
import json
import math
import os
import struct
import subprocess
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
SVC = os.path.join(HERE, '..', '..', 'services', 'photogrammetry')

try:
    import numpy as np
    import pyproj  # noqa: F401
except ImportError:
    root = os.path.abspath(os.path.join(HERE, '..', '..'))
    sys.exit(subprocess.call(['docker', 'run', '--rm', '-v', f'{root}/services/photogrammetry:/svc/app:ro',
                              '-v', f'{root}/dev/smoke:/smoke:ro', '-w', '/svc/app', '-e', 'PYTHONPATH=/svc/lib:/svc/app',
                              '--entrypoint', 'python3', 'deepdive-dev-photogrammetry', '/smoke/camera_formats_smoke.py']))

sys.path.insert(0, os.path.abspath(SVC))
import cameras  # noqa: E402
from cameras import georef  # noqa: E402
from cameras.model import CameraFormatError, project  # noqa: E402
from pyproj import Transformer  # noqa: E402

PASS, FAIL = [], []


def check(name, ok, detail=''):
    (PASS if ok else FAIL).append(name)
    print(('PASS ' if ok else 'FAIL ') + name + (f'  ({detail})' if detail else ''))


rng = np.random.default_rng(7)


def rot_xyz(a, b, c):
    ca, sa, cb, sb, cc, sc = math.cos(a), math.sin(a), math.cos(b), math.sin(b), math.cos(c), math.sin(c)
    rx = np.array([[1, 0, 0], [0, ca, -sa], [0, sa, ca]])
    ry = np.array([[cb, 0, sb], [0, 1, 0], [-sb, 0, cb]])
    rz = np.array([[cc, -sc, 0], [sc, cc, 0], [0, 0, 1]])
    return rx @ ry @ rz


def look_down(yaw, tilt):
    """World-to-camera (x right, y down, z forward) for a camera looking down, turned by yaw and tilted by tilt."""
    down = np.array([[1, 0, 0], [0, -1, 0], [0, 0, -1]])          # camera z forward = world -z
    turn = np.array([[math.cos(yaw), math.sin(yaw), 0], [-math.sin(yaw), math.cos(yaw), 0], [0, 0, 1]])
    tip = np.array([[1, 0, 0], [0, math.cos(tilt), -math.sin(tilt)], [0, math.sin(tilt), math.cos(tilt)]])
    return tip @ down @ turn


# a scene in a local metric frame (east, north, up), metres
POINTS = np.column_stack([rng.uniform(-40, 40, 60), rng.uniform(-30, 30, 60), rng.uniform(0, 8, 60)])
CAMS = [(np.array([x, y, 60 + 5 * i]), look_down(0.3 * i, 0.25 * (i % 3))) for i, (x, y) in
        enumerate([(-20, -10), (0, -12), (20, -8), (-18, 12), (2, 10), (22, 14)])]
W, H = 4000, 3000


def errors(doc, truth_fn, to_frame=lambda p: p):
    """Pixel differences between the cameras read and the software's own projection, for every point seen."""
    d = []
    for i, c in enumerate(doc['cameras']):
        ln = doc['lenses'][c['lens']]
        for p in POINTS:
            ref = truth_fn(i, p)
            if ref is None or not (0 <= ref[0] < W and 0 <= ref[1] < H):
                continue
            ours = project(ln, c['rotation'], c['position'], to_frame(p))
            d.append(math.hypot(ours[0] - ref[0], ours[1] - ref[1]) if ours else 1e9)
    return d


def report(name, d, tol):
    check(name, bool(d) and max(d) < tol, f'{len(d)} points, max {max(d) if d else 0:.2e} px')


# --- Metashape --------------------------------------------------------------------------------------------------

MS = dict(f=3100.0, cx=12.5, cy=-8.25, b1=1.75, b2=0.4, k1=-0.08, k2=0.11, k3=-0.03, k4=0.004, p1=0.0007, p2=-0.0011)


def metashape_px(cam_xyz, fisheye=False):
    """Appendix D, Camera models (Metashape Professional 2.2 manual), verbatim."""
    X, Y, Z = cam_xyz
    if Z <= 0:
        return None
    x, y = X / Z, Y / Z
    if fisheye:
        r0 = math.hypot(x, y)
        norm = math.atan(r0) / r0
        x, y = x * norm, y * norm
    r = math.hypot(x, y)
    K1, K2, K3, K4, P1, P2 = MS['k1'], MS['k2'], MS['k3'], MS['k4'], MS['p1'], MS['p2']
    rad = 1 + K1 * r ** 2 + K2 * r ** 4 + K3 * r ** 6 + K4 * r ** 8
    xp = x * rad + (P1 * (r ** 2 + 2 * x ** 2) + 2 * P2 * x * y)
    yp = y * rad + (P2 * (r ** 2 + 2 * y ** 2) + 2 * P1 * x * y)
    u = W * 0.5 + MS['cx'] + xp * MS['f'] + xp * MS['b1'] + yp * MS['b2']
    v = H * 0.5 + MS['cy'] + yp * MS['f']
    return [u, v]


def enu_to_ecef(lon, lat, h):
    """4x4: local east-north-up metres at (lon, lat, h) to ECEF."""
    t = Transformer.from_crs('EPSG:4979', 'EPSG:4978', always_xy=True)
    o = np.array(t.transform(lon, lat, h))
    lo, la = math.radians(lon), math.radians(lat)
    R = np.array([[-math.sin(lo), -math.sin(la) * math.cos(lo), math.cos(la) * math.cos(lo)],
                  [math.cos(lo), -math.sin(la) * math.sin(lo), math.cos(la) * math.sin(lo)],
                  [0, math.cos(la), math.sin(la)]])
    M = np.eye(4)
    M[:3, :3], M[:3, 3] = R, o
    return M


LON, LAT, ALT = 103.8, 1.35, 20.0           # made-up place (Singapore's latitude, UTM 48N)


def metashape_xml(path, georef_chunk=True, fisheye=False, component=False, label_ext=False):
    """Writes a Metashape cameras XML for the scene. Internal frame: the ENU scene scaled by 0.5 and turned, so
    nothing lines up by chance; chunk transform internal → ECEF."""
    enu2ecef = enu_to_ecef(LON, LAT, ALT)
    s_int = 0.5
    R_int = rot_xyz(0.2, -0.1, 0.7)                     # ENU -> internal rotation
    int_from_enu = np.eye(4)
    int_from_enu[:3, :3] = s_int * R_int
    int_from_enu[:3, 3] = [3, -2, 1]
    chunk_t = enu2ecef @ np.linalg.inv(int_from_enu)     # internal -> ECEF
    comp = np.eye(4)
    if component:                                        # component -> internal
        comp[:3, :3] = rot_xyz(0.05, 0.02, -0.3)
        comp[:3, 3] = [0.5, 0.25, -0.75]
    lines = ['<?xml version="1.0" encoding="UTF-8"?>', '<document version="2.0.0">', '<chunk label="Chunk 1" enabled="true">',
             f'<sensors next_id="1"><sensor id="0" label="test" type="{"fisheye" if fisheye else "frame"}">',
             f'<resolution width="{W}" height="{H}"/>', '<calibration type="frame" class="adjusted">',
             f'<resolution width="{W}" height="{H}"/>'] + [f'<{k}>{v!r}</{k}>' for k, v in MS.items()] + ['</calibration></sensor></sensors>']
    if component:
        r, t = comp[:3, :3], comp[:3, 3]
        lines += ['<components next_id="1" active_id="0"><component id="0" label="Component 1"><transform>',
                  f'<rotation>{" ".join(repr(float(v)) for v in r.ravel())}</rotation>',
                  f'<translation>{" ".join(repr(float(v)) for v in t)}</translation><scale>1</scale></transform></component></components>']
    lines.append('<cameras next_id="7" next_group_id="1"><group id="0" label="Folder" type="folder">')
    to_geo = Transformer.from_crs('EPSG:4978', 'EPSG:4979', always_xy=True)
    for i, (C, Rw) in enumerate(CAMS):
        # camera -> ENU: [Rwᵀ | C]; camera -> internal = int_from_enu @ that; in the component's frame: comp⁻¹ @ it
        cam2enu = np.eye(4)
        cam2enu[:3, :3], cam2enu[:3, 3] = Rw.T, C
        m = np.linalg.inv(comp) @ int_from_enu @ cam2enu
        m[:3, :3] /= s_int                               # camera rotations are pure rotations; the chunk carries the scale
        lon, lat, h = to_geo.transform(*(enu2ecef @ np.append(C, 1))[:3])
        name = f'IMG_{i:04d}' + ('.JPG' if label_ext else '')
        lines.append(f'<camera id="{i}" sensor_id="0" component_id="0" label="{name}"><transform>{" ".join(repr(float(v)) for v in m.ravel())}</transform>'
                     f'<reference x="{lon!r}" y="{lat!r}" z="{h!r}" enabled="true"/></camera>')
    lines.append('<camera id="6" sensor_id="0" label="IMG_9999"/>')     # not aligned
    lines.append('</group></cameras>')
    if georef_chunk:
        r = chunk_t[:3, :3]
        s = float(np.cbrt(np.linalg.det(r)))
        lines += ['<transform>', f'<rotation>{" ".join(repr(float(v)) for v in (r / s).ravel())}</rotation>',
                  f'<translation>{" ".join(repr(float(v)) for v in chunk_t[:3, 3])}</translation>', f'<scale>{s!r}</scale>', '</transform>',
                  '<reference>GEOGCS["WGS 84",DATUM["World Geodetic System 1984",SPHEROID["WGS 84",6378137,298.257223563]],PRIMEM["Greenwich",0],UNIT["degree",0.0174532925199433],AUTHORITY["EPSG","4326"]]</reference>']
    lines += ['</chunk>', '</document>']
    with open(path, 'w') as f:
        f.write('\n'.join(lines))

    def truth(i, p):
        C, Rw = CAMS[i]
        return metashape_px(Rw @ (p - C), fisheye)
    return truth, enu2ecef, int_from_enu


def ecef_points_in(doc, enu2ecef):
    t = Transformer.from_crs('EPSG:4978', 'EPSG:4979', always_xy=True)
    u = Transformer.from_crs('EPSG:4326', doc['frame']['crs'], always_xy=True)
    off = doc['frame']['offset']

    def f(p):
        lon, lat, h = t.transform(*(enu2ecef @ np.append(p, 1))[:3])
        x, y = u.transform(lon, lat)
        return [x - off[0], y - off[1], h - off[2]]
    return f


with tempfile.TemporaryDirectory() as tmp:
    p = os.path.join(tmp, 'cams.xml')
    truth, e2e, _ = metashape_xml(p)
    doc = cameras.read(p)
    check('Metashape: georeferenced chunk put in UTM 48N', doc['frame']['crs'] == 'EPSG:32648', str(doc['frame']))
    check('Metashape: lens converted (fx = f + B1, cx from the centre, P1/P2 swapped)',
          abs(doc['lenses']['0']['fx'] - 3101.75) < 1e-9 and abs(doc['lenses']['0']['cx'] - 2012.5) < 1e-9 and doc['lenses']['0']['p1'] == MS['p2'])
    # in UTM east and north carry the grid scale factor (0.99982 here) and heights don't: no rigid camera fits that
    # frame exactly (a mesh exported in UTM has the same stretch), so within a pixel there; exact in a local frame
    report('Metashape frame camera: same pixels as the manual\'s formula (via ECEF and UTM, within 1 px)', errors(doc, truth, ecef_points_in(doc, e2e)), 1.0)
    check('Metashape: the camera not aligned is left out and said', len(doc['cameras']) == 6 and any('not aligned' in n for n in doc['notes']), str(doc['notes']))
    g = doc['cameras'][0]['geo']
    t = Transformer.from_crs('EPSG:4978', 'EPSG:4979', always_xy=True)
    lon, lat, h = t.transform(*(e2e @ np.append(CAMS[0][0], 1))[:3])
    check('Metashape: camera longitude, latitude, height', abs(g[0] - lon) < 1e-7 and abs(g[1] - lat) < 1e-7 and abs(g[2] - h) < 0.01, f'{g} vs {[lon, lat, h]}')

    truth, e2e, _ = metashape_xml(p, fisheye=True)
    doc = cameras.read(p)
    report('Metashape equidistant fisheye: same pixels as the manual (UTM, within 1 px)', errors(doc, truth, ecef_points_in(doc, e2e)), 1.0)

    truth, e2e, _ = metashape_xml(p, component=True)
    doc = cameras.read(p)
    report('Metashape 2 with a component transform: same pixels (UTM, within 1 px)', errors(doc, truth, ecef_points_in(doc, e2e)), 1.0)

    truth, _, int_from_enu = metashape_xml(p, georef_chunk=False)
    doc = cameras.read(p)
    check('Metashape: a chunk without a transform stays local', doc['frame']['crs'] is None and any('local frame' in n for n in doc['notes']))
    report('Metashape local chunk: same pixels in its internal frame', errors(doc, truth, lambda q: (int_from_enu @ np.append(q, 1))[:3]), 1e-4)

    bad = os.path.join(tmp, 'bad.xml')
    open(bad, 'w').write('<?xml version="1.0"?><!DOCTYPE d [<!ENTITY a "aaaa"><!ENTITY b "&a;&a;&a;&a;">]><document><chunk><cameras/></chunk></document>')
    try:
        cameras.read(bad)
        check('Metashape: an XML with entities is refused', False)
    except CameraFormatError as e:
        check('Metashape: an XML with entities is refused', 'could not be read' in str(e), str(e)[:80])

# --- OPF (Pix4D) ------------------------------------------------------------------------------------------------

PIX = dict(f=3050.0, pp=[2010.25, 1490.75], r=[-0.05, 0.07, -0.01], t=[0.0009, -0.0004])
SHIFT = [-361000.0, -149000.0, -20.0]


def opk_from(Rw):
    """Omega-phi-kappa of a world-to-camera rotation (right-down-forward): R_opk = Rwᵀ diag(1, -1, -1)."""
    R = Rw.T @ np.diag([1, -1, -1])
    phi = math.asin(R[0, 2])
    omega = math.atan2(-R[1, 2], R[2, 2])
    kappa = math.atan2(-R[0, 1], R[0, 0])
    return [math.degrees(omega), math.degrees(phi), math.degrees(kappa)]


def pix4d_px(opk, pos, p):
    """As Pix4D's pyopf examples/compute_reprojection_error.py: OPK from right-up-back, flip y and z, K, T1/T2."""
    o, ph, k = (math.radians(v) for v in opk)
    R = rot_xyz(o, ph, k) @ np.diag([1, -1, -1])
    c = R.T @ (np.asarray(p) - pos)
    if c[2] <= 0:
        return None
    ux = (PIX['f'] * c[0] / c[2] + PIX['pp'][0] - PIX['pp'][0]) / PIX['f']
    uy = (PIX['f'] * c[1] / c[2] + PIX['pp'][1] - PIX['pp'][1]) / PIX['f']
    r = ux * ux + uy * uy
    k1, k2, k3 = PIX['r']
    t1, t2 = PIX['t']
    dr = 1 + r * k1 + r ** 2 * k2 + r ** 3 * k3
    dtx = 2 * t1 * ux * uy + t2 * (r + 2 * ux * ux)
    dty = 2 * t2 * ux * uy + t1 * (r + 2 * uy * uy)
    return [PIX['f'] * (dr * ux + dtx) + PIX['pp'][0], PIX['f'] * (dr * uy + dty) + PIX['pp'][1]]


def write_opf(folder, crs='EPSG:32648'):
    os.makedirs(folder, exist_ok=True)
    base = np.array([361200.0, 149250.0, 30.0])        # the scene's origin in UTM 48N (made-up)

    def dump(name, obj):
        with open(os.path.join(folder, name), 'w') as f:
            json.dump(obj, f)
    dump('camera_list.json', {'format': 'application/opf-camera-list+json', 'version': '1.0',
                              'cameras': [{'id': 1000 + i, 'uri': f'file:///c:/survey/images/DJI_{i:04d}.JPG'} for i in range(len(CAMS))]})
    dump('input_cameras.json', {'format': 'application/opf-input-cameras+json', 'version': '1.0',
                                'sensors': [{'id': 77, 'name': 'test', 'image_size_px': [W, H], 'internals': {'type': 'perspective'}}], 'captures': []})
    dump('srf.json', {'format': 'application/opf-scene-reference-frame+json', 'version': '1.0', 'crs': {'definition': crs},
                      'base_to_canonical': {'shift': SHIFT, 'scale': [1, 1, 1], 'swap_xy': False}})
    cams = []
    for i, (C, Rw) in enumerate(CAMS):
        cams.append({'id': 1000 + i, 'sensor_id': 77, 'position': list(C + base + SHIFT), 'orientation_deg': opk_from(Rw)})
    dump('calibrated_cameras.json', {'format': 'application/opf-calibrated-cameras+json', 'version': '1.0', 'cameras': cams,
                                     'sensors': [{'id': 77, 'internals': {'type': 'perspective', 'principal_point_px': PIX['pp'], 'focal_length_px': PIX['f'],
                                                                         'radial_distortion': PIX['r'], 'tangential_distortion': PIX['t']}}]})
    item = lambda i, t, uri, fmt, src=(): {'id': i, 'type': t, 'resources': [{'uri': uri, 'format': fmt}] if uri else [], 'sources': [{'id': s, 'type': st} for s, st in src]}
    dump('project.opf', {'format': 'application/opf-project+json', 'version': '1.0', 'items': [
        item('cl', 'camera_list', 'camera_list.json', 'application/opf-camera-list+json'),
        item('ic', 'input_cameras', 'input_cameras.json', 'application/opf-input-cameras+json', [('cl', 'camera_list')]),
        item('srf', 'scene_reference_frame', 'srf.json', 'application/opf-scene-reference-frame+json'),
        item('cal', 'calibration', 'calibrated_cameras.json', 'application/opf-calibrated-cameras+json', [('ic', 'input_cameras'), ('srf', 'scene_reference_frame')])]})
    return base, cams


with tempfile.TemporaryDirectory() as tmp:
    base, raw = write_opf(os.path.join(tmp, 'p4d', 'opf'))
    doc = cameras.read(tmp)
    check('OPF: found in the upload, frame in its CRS with the shift as offset',
          doc['source']['format'] == 'opf' and doc['frame']['crs'] == 'EPSG:32648' and doc['frame']['offset'] == [-v for v in SHIFT], str(doc['frame']))
    check('OPF: image names from the camera list', doc['cameras'][0]['image'] == 'c:/survey/images/DJI_0000.JPG', doc['cameras'][0]['image'])
    d = errors(doc, lambda i, p: pix4d_px(raw[i]['orientation_deg'], np.array(raw[i]['position']), p + base + SHIFT), lambda p: p + base + SHIFT)
    report('OPF: same pixels as Pix4D\'s own projection (pyopf)', d, 1e-4)
    g = doc['cameras'][0]['geo']
    lon, lat = Transformer.from_crs('EPSG:32648', 'EPSG:4326', always_xy=True).transform(*(CAMS[0][0] + base)[:2])
    check('OPF: camera longitude, latitude', abs(g[0] - lon) < 1e-8 and abs(g[1] - lat) < 1e-8, f'{g[:2]} vs {[lon, lat]}')
    base, raw = write_opf(os.path.join(tmp, 'local'), crs='ENGCRS["Local",EDATUM["x"],CS[Cartesian,3],AXIS["x",east],AXIS["y",north],AXIS["z",up],LENGTHUNIT["metre",1]]')
    doc = cameras.read(os.path.join(tmp, 'local', 'project.opf'))
    check('OPF: an engineering (local) CRS stays local', doc['frame']['crs'] is None and 'geo' not in doc['cameras'][0], str(doc['notes']))

# --- COLMAP -----------------------------------------------------------------------------------------------------


def quat(R):
    """A rotation matrix as COLMAP's quaternion (w, x, y, z), any angle (Shepperd)."""
    t = np.trace(R)
    if t > 0:
        w = math.sqrt(1 + t) / 2
        return [w, (R[2, 1] - R[1, 2]) / (4 * w), (R[0, 2] - R[2, 0]) / (4 * w), (R[1, 0] - R[0, 1]) / (4 * w)]
    i = int(np.argmax(np.diag(R)))
    j, k = (i + 1) % 3, (i + 2) % 3
    v = math.sqrt(1 + R[i, i] - R[j, j] - R[k, k]) / 2
    q = [0.0, 0.0, 0.0, 0.0]
    q[0] = (R[k, j] - R[j, k]) / (4 * v)
    q[1 + i] = v
    q[1 + j] = (R[j, i] + R[i, j]) / (4 * v)
    q[1 + k] = (R[k, i] + R[i, k]) / (4 * v)
    return q


def opencv_px(model, params, c):
    """COLMAP's camera models (src/colmap/sensor/models.h)."""
    if c[2] <= 0:
        return None
    x, y = c[0] / c[2], c[1] / c[2]
    if model == 'SIMPLE_RADIAL':
        f, cx, cy, k = params
        r2 = x * x + y * y
        return [f * x * (1 + k * r2) + cx, f * y * (1 + k * r2) + cy]
    if model == 'OPENCV':
        fx, fy, cx, cy, k1, k2, p1, p2 = params
        r2 = x * x + y * y
        rad = 1 + k1 * r2 + k2 * r2 * r2
        xd = x * rad + 2 * p1 * x * y + p2 * (r2 + 2 * x * x)
        yd = y * rad + 2 * p2 * x * y + p1 * (r2 + 2 * y * y)
        return [fx * xd + cx, fy * yd + cy]
    if model == 'OPENCV_FISHEYE':
        fx, fy, cx, cy, k1, k2, k3, k4 = params
        r = math.hypot(x, y)
        th = math.atan(r)
        thd = th * (1 + k1 * th ** 2 + k2 * th ** 4 + k3 * th ** 6 + k4 * th ** 8)
        s = thd / r if r > 1e-12 else 1
        return [fx * x * s + cx, fy * y * s + cy]


LENSES = {'SIMPLE_RADIAL': [3000.0, 2001.5, 1499.25, -0.04], 'OPENCV': [3010.0, 3005.0, 1990.0, 1510.0, -0.06, 0.08, 0.0008, -0.0005],
          'OPENCV_FISHEYE': [1500.0, 1498.0, 2003.0, 1497.0, 0.02, -0.01, 0.003, -0.0004]}


def write_colmap(folder, model, binary):
    os.makedirs(folder, exist_ok=True)
    params = LENSES[model]
    from cameras.colmap import BY_NAME
    if binary:
        with open(os.path.join(folder, 'cameras.bin'), 'wb') as f:
            f.write(struct.pack('<Q', 1) + struct.pack('<iiQQ', 1, BY_NAME[model][0], W, H) + struct.pack(f'<{len(params)}d', *params))
        with open(os.path.join(folder, 'images.bin'), 'wb') as f:
            f.write(struct.pack('<Q', len(CAMS)))
            for i, (C, Rw) in enumerate(CAMS):
                t = -Rw @ C
                f.write(struct.pack('<i7di', i + 1, *quat(Rw), *t, 1) + f'photos/DJI_{i:04d}.JPG'.encode() + b'\0' +
                        struct.pack('<Q', 1) + struct.pack('<ddq', 10.0, 20.0, -1))
    else:
        with open(os.path.join(folder, 'cameras.txt'), 'w') as f:
            f.write('# Camera list\n1 ' + model + f' {W} {H} ' + ' '.join(repr(v) for v in params) + '\n')
        with open(os.path.join(folder, 'images.txt'), 'w') as f:
            f.write('# Image list with two lines of data per image:\n')
            for i, (C, Rw) in enumerate(CAMS):
                t = -Rw @ C
                f.write(f'{i + 1} ' + ' '.join(repr(float(v)) for v in quat(Rw) + list(t)) + f' 1 photos/DJI_{i:04d}.JPG\n')
                f.write('' if i % 2 else '10.0 20.0 -1\n')       # COLMAP leaves the points line empty for some images
                if i % 2:
                    f.write('\n')
    return params


with tempfile.TemporaryDirectory() as tmp:
    for model in LENSES:
        for binary in (False, True):
            d = os.path.join(tmp, model + str(binary), 'sparse', '0')
            params = write_colmap(d, model, binary)
            doc = cameras.read(os.path.join(tmp, model + str(binary)), software='RealityScan')
            report(f'COLMAP {model} ({"binary" if binary else "text"}): same pixels as COLMAP\'s model',
                   errors(doc, lambda i, p: opencv_px(model, params, CAMS[i][1] @ (p - CAMS[i][0]))), 1e-4)
    check('COLMAP: the software named by the person, local frame', doc['source']['software'] == 'RealityScan' and doc['frame']['crs'] is None)
    d = os.path.join(tmp, 'swap')
    write_colmap(d, 'OPENCV', False)
    doc = cameras.read(d, swap_p=True)
    check('COLMAP from an older Metashape: p1/p2 put back', doc['lenses']['1']['p1'] == LENSES['OPENCV'][7] and doc['lenses']['1']['p2'] == LENSES['OPENCV'][6])
    d = os.path.join(tmp, 'full')
    os.makedirs(d)
    open(os.path.join(d, 'cameras.txt'), 'w').write(f'1 FULL_OPENCV {W} {H} 1 1 1 1 0 0 0 0 0 0.1 0 0\n')
    open(os.path.join(d, 'images.txt'), 'w').write('1 1 0 0 0 0 0 0 1 a.jpg\n\n')
    try:
        cameras.read(d)
        check('COLMAP: rational lenses refused with a reason', False)
    except CameraFormatError as e:
        check('COLMAP: rational lenses refused with a reason', 'rational' in str(e), str(e))

# --- matching, placing on the earth, what is refused ---------------------------------------------------------------

doc = {'cameras': [{'image': n} for n in ['photos/DJI_0001.JPG', 'C:\\survey\\dji_0002.jpg', 'IMG_0003', 'IMG_0004', 'DJI_0009.JPG', 'A/X.JPG', 'B/X.JPG']]}
res = cameras.match(doc, ['DJI_0001.JPG', 'DJI_0002.JPG', 'IMG_0003.JPG', 'IMG_0004.JPG', 'IMG_0004.TIF', 'X.JPG', 'DJI_0005.JPG'])
check('Match: by file name in any folder and case', res['matched'].get('photos/DJI_0001.JPG') == 'DJI_0001.JPG' and res['matched'].get('C:\\survey\\dji_0002.jpg') == 'DJI_0002.JPG', str(res['matched']))
check('Match: Metashape labels without an extension', res['matched'].get('IMG_0003') == 'IMG_0003.JPG')
check('Match: a name two photos share is not guessed', 'IMG_0004' in res['ambiguous'])
check('Match: two cameras on one photo are not trusted', 'A/X.JPG' in res['ambiguous'] and 'B/X.JPG' in res['ambiguous'])
check('Match: cameras and photos left over', res['cameraOnly'] == ['DJI_0009.JPG'] and 'DJI_0005.JPG' in res['photoOnly'])
kept = cameras.keep_matched({**doc, 'notes': []}, res)
check('Match: kept cameras renamed to their photos, the rest said in notes', [c['image'] for c in kept['cameras']] == ['DJI_0001.JPG', 'DJI_0002.JPG', 'IMG_0003.JPG'] and len(kept['notes']) == 2, str(kept['notes']))

# a local frame (scaled 0.1, turned) placed from GPS a metre or so off
with tempfile.TemporaryDirectory() as tmp:
    write_colmap(tmp, 'OPENCV', False)
    doc = cameras.read(tmp)
    utm = Transformer.from_crs('EPSG:32648', 'EPSG:4326', always_xy=True)
    S, Rl, tl = 0.1, rot_xyz(0.1, 0.05, 1.2), np.array([5.0, -3.0, 2.0])
    local = {c['image']: np.array(c['position']) for c in doc['cameras']}
    gps = {}
    for i, (C, _) in enumerate(CAMS):
        e = C + np.array([361200.0, 149250.0, 30.0]) + rng.normal(0, 0.5, 3)
        gps[f'photos/DJI_{i:04d}.JPG'] = [*utm.transform(e[0], e[1]), e[2]]
    # the COLMAP frame is the scene's own; make it a different local frame
    for c in doc['cameras']:
        c['position'] = list(S * Rl @ np.array(c['position']) + tl)
    georef.fit_to_earth(doc, gps)
    te = doc['frame']['toEarth']
    M = np.array(te['matrix'])
    back = M[:3, :3] @ np.array(doc['cameras'][2]['position']) + M[:3, 3]
    truth = CAMS[2][0] + np.array([361200.0, 149250.0, 30.0])
    check('Earth from GPS: a local model placed in UTM, its scale found', te['crs'] == 'EPSG:32648' and abs(te['scale'] - 10) < 0.2 and np.linalg.norm(back - truth) < 2,
          f"scale {te['scale']}, rms {te['rmsM']} m, camera off by {np.linalg.norm(back - truth):.2f} m")
    try:
        georef.fit_to_earth(doc, dict(list(gps.items())[:2]))
        check('Earth from GPS: two photos are not enough', False)
    except CameraFormatError:
        check('Earth from GPS: two photos are not enough', True)

with tempfile.TemporaryDirectory() as tmp:
    for name, content, want in [('calibrated_external_camera_parameters.txt', 'x', 'OPF'), ('DJI_0001.xmp', '<x/>', 'COLMAP'),
                                ('blocks.xml', '<?xml version="1.0"?><BlocksExchange version="3.2"/>', 'BlocksExchange'), ('readme.txt', 'x', 'No camera file')]:
        d = os.path.join(tmp, name)
        os.makedirs(d)
        open(os.path.join(d, name), 'w').write(content)
        try:
            cameras.read(d)
            check(f'Refused with a way forward: {name}', False)
        except CameraFormatError as e:
            check(f'Refused with a way forward: {name}', want in str(e), str(e))

print(f'\n{len(PASS)} passed, {len(FAIL)} failed')
sys.exit(1 if FAIL else 0)
