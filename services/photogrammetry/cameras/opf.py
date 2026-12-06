"""Pix4D's Open Photogrammetry Format (OPF 1.0, https://pix4d.github.io/opf-spec, CC BY 4.0): a project
(project.opf) listing items: the camera list (ids and image files), input cameras (sensors' image sizes), the
calibration (calibrated cameras and sensors) and the scene reference frame.

Conventions (the specification, checked against Pix4D's pyopf, Apache 2.0):
  position          the camera's centre in the processing CRS, the "translated canonical" frame of the scene reference
                    frame: canonical = swapXY(base * scale) + shift
  orientation_deg   omega, phi, kappa: R = Rx(ω) Ry(φ) Rz(κ) turns the image's axes (x right, y up, z back, the
                    photogrammetrist's) into the processing CRS; the platform's world-to-camera rotation (x right,
                    y down, z forward) is diag(1, -1, -1) Rᵀ
  perspective       principal point in pixels from the top-left pixel's corner, focal length in pixels, radial
                    R1-R3 and tangential T1, T2 as OpenCV's k1-k3, p1, p2
Pix4D's fisheye and spherical sensors are not supported yet.
"""
import json
import math
import os
from urllib.parse import unquote, urlparse

from . import georef
from .model import CameraFormatError, document, lens, matmul, transpose

SOFTWARE = 'Pix4D'
FLIP = [[1, 0, 0], [0, -1, 0], [0, 0, -1]]


def opk_matrix(o, p, k):
    o, p, k = (math.radians(v) for v in (o, p, k))
    rx = [[1, 0, 0], [0, math.cos(o), -math.sin(o)], [0, math.sin(o), math.cos(o)]]
    ry = [[math.cos(p), 0, math.sin(p)], [0, 1, 0], [-math.sin(p), 0, math.cos(p)]]
    rz = [[math.cos(k), -math.sin(k), 0], [math.sin(k), math.cos(k), 0], [0, 0, 1]]
    return matmul(matmul(rx, ry), rz)


def world_to_camera(opk):
    return matmul(FLIP, transpose(opk_matrix(*opk)))


def image_name(uri):
    """The image's path from a camera list URI (a relative path, or file:///c:/data/x.jpg; '#page=0' dropped)."""
    u = urlparse(uri)
    path = unquote(u.path if u.scheme in ('file', 'http', 'https') else uri.split('#')[0])
    return path.replace('\\', '/').lstrip('/') if u.scheme == 'file' else path.replace('\\', '/')


def _load(base, uri):
    p = os.path.normpath(os.path.join(base, unquote(uri)))
    if not p.startswith(os.path.normpath(base) + os.sep):
        raise CameraFormatError('An OPF resource points outside the project')
    if not os.path.exists(p):
        raise CameraFormatError(f'The OPF project refers to {uri}, which is not in the upload')
    with open(p, encoding='utf-8') as f:
        return json.load(f)


def find_project(path):
    if os.path.isfile(path):
        return path
    for root, _, files in os.walk(path):
        for f in sorted(files):
            if f.lower().endswith('.opf'):
                return os.path.join(root, f)
    return None


def _resource(item, fmt):
    return next((r['uri'] for r in item.get('resources') or [] if r.get('format') == fmt), None)


def read(path):
    proj_path = find_project(path)
    if not proj_path:
        raise CameraFormatError('No OPF project (.opf) in the upload')
    base = os.path.dirname(proj_path)
    with open(proj_path, encoding='utf-8') as f:
        try:
            proj = json.load(f)
        except ValueError:
            raise CameraFormatError('The OPF project is not valid JSON')
    if proj.get('format') != 'application/opf-project+json':
        raise CameraFormatError('The .opf file is not an OPF project')
    items = proj.get('items') or []
    by_id = {i.get('id'): i for i in items}
    calib = next((i for i in items if i.get('type') == 'calibration' and _resource(i, 'application/opf-calibrated-cameras+json')), None)
    if not calib:
        raise CameraFormatError('The OPF project has no calibrated cameras (was it calibrated in Pix4D?)')
    cal = _load(base, _resource(calib, 'application/opf-calibrated-cameras+json'))

    names, sizes = {}, {}
    for i in items:
        if i.get('type') == 'camera_list':
            for c in _load(base, _resource(i, 'application/opf-camera-list+json')).get('cameras') or []:
                names.setdefault(c['id'], image_name(c.get('uri') or str(c['id'])))
        elif i.get('type') == 'input_cameras':
            for s in _load(base, _resource(i, 'application/opf-input-cameras+json')).get('sensors') or []:
                sizes[s['id']] = s.get('image_size_px')

    # the scene reference frame the calibration was made in (its source), else the project's only one
    srf_item = next((by_id[s['id']] for s in calib.get('sources') or [] if by_id.get(s.get('id'), {}).get('type') == 'scene_reference_frame'), None)
    srf_item = srf_item or next((i for i in items if i.get('type') == 'scene_reference_frame'), None)
    srf_uri = _resource(srf_item, 'application/opf-scene-reference-frame+json') if srf_item else None
    srf = _load(base, srf_uri) if srf_uri else None

    lenses, skipped = {}, set()
    for s in cal.get('sensors') or []:
        it = s.get('internals') or {}
        if it.get('type') != 'perspective':
            skipped.add(s['id'])
            continue
        size = sizes.get(s['id'])
        if not size:
            raise CameraFormatError(f"OPF sensor {s['id']} has no image size in the input cameras")
        rd = (list(it.get('radial_distortion') or []) + [0, 0, 0])[:3]
        td = (list(it.get('tangential_distortion') or []) + [0, 0])[:2]
        pp = it['principal_point_px']
        lenses[str(s['id'])] = lens('brown', size[0], size[1], it['focal_length_px'], it['focal_length_px'], pp[0], pp[1],
                                    k1=rd[0], k2=rd[1], k3=rd[2], p1=td[0], p2=td[1])
    cams = []
    for c in cal.get('cameras') or []:
        if c['sensor_id'] in skipped or str(c['sensor_id']) not in lenses:
            continue
        cams.append({'image': names.get(c['id'], str(c['id'])), 'lens': str(c['sensor_id']),
                     'position': list(c['position']), 'rotation': world_to_camera(c['orientation_deg'])})
    notes = []
    if skipped:
        notes.append('Pix4D fisheye and spherical cameras are not supported yet: their photos were left out')
    if not cams:
        raise CameraFormatError('No camera in the OPF project has a supported lens')

    frame = {'crs': None, 'offset': [0, 0, 0]}
    if srf:
        b2c = srf.get('base_to_canonical') or {}
        sh = list(b2c.get('shift') or [0, 0, 0])
        definition = (srf.get('crs') or {}).get('definition')
        frame = {'crs': definition if georef.crs_of(definition) else None, 'offset': [-v for v in sh],
                 'scale': list(b2c.get('scale') or [1, 1, 1]), 'swapXY': bool(b2c.get('swap_xy'))}
        if frame['crs']:
            cams = georef.add_geo(cams, frame['crs'], frame['offset'], frame['scale'], frame['swapXY'])
        else:
            notes.append('The OPF project is in a local frame: it is placed on the earth from the photos\' GPS or ground control')
    else:
        notes.append('The OPF project has no scene reference frame: a local frame')
    return document(SOFTWARE, 'opf', frame, lenses, cams, notes)
