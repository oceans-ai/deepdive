"""OpenDroneMap's cameras (OpenSfM's reconstruction.json) in the platform's format.

OpenSfM: rotation (axis × angle) and translation world-to-camera, camera axes right-down-forward; lens values
normalised by the photo's longer side S, principal point offsets from the centre; pixel centres whole numbers (so
the platform's cx = w/2 + c_x S). ODM writes reconstruction.json in its UTM frame less the offset in
odm_georeferencing/coords.txt ("WGS84 UTM 15N", then "576705 5188170"), the frame of its textured mesh.
"""
import json
import os
import re

from . import georef
from .model import CameraFormatError, document, from_axis_angle, lens, transpose, apply

SOFTWARE = 'OpenDroneMap'


def odm_crs(text):
    """coords.txt's first line as an EPSG code ('WGS84 UTM 15N' -> EPSG:32615), or the line itself when pyproj reads it."""
    m = re.match(r'\s*WGS84 UTM (\d+)\s*([NS])', text or '', re.I)
    if m:
        return f"EPSG:{(32600 if m.group(2).upper() == 'N' else 32700) + int(m.group(1))}"
    return text.strip() if georef.crs_of(text) else None


def to_lens(cam):
    t = cam.get('projection_type')
    w, h = int(cam.get('width') or 0), int(cam.get('height') or 0)
    S = max(w, h)
    if t in ('perspective', 'fisheye'):
        f = cam['focal'] * S
        return lens('brown' if t == 'perspective' else 'fisheye', w, h, f, f, w / 2, h / 2, k1=cam.get('k1'), k2=cam.get('k2'))
    if t in ('brown', 'fisheye_opencv'):
        fx, fy = cam['focal_x'] * S, cam['focal_y'] * S
        cx, cy = w / 2 + cam.get('c_x', 0) * S, h / 2 + cam.get('c_y', 0) * S
        if t == 'brown':
            return lens('brown', w, h, fx, fy, cx, cy, k1=cam.get('k1'), k2=cam.get('k2'), k3=cam.get('k3'), p1=cam.get('p1'), p2=cam.get('p2'))
        return lens('fisheye', w, h, fx, fy, cx, cy, k1=cam.get('k1'), k2=cam.get('k2'), k3=cam.get('k3'), k4=cam.get('k4'))
    raise CameraFormatError(f'OpenSfM {t} cameras are not supported yet')


def read(project):
    """ODM's project folder: opensfm/reconstruction.json and odm_georeferencing/coords.txt."""
    rec_path = os.path.join(project, 'opensfm', 'reconstruction.json')
    if not os.path.exists(rec_path):
        raise CameraFormatError('No OpenSfM reconstruction')
    with open(rec_path) as f:
        recs = json.load(f)
    if not recs:
        raise CameraFormatError('The OpenSfM reconstruction is empty')
    rec = max(recs, key=lambda r: len(r.get('shots') or {}))
    frame = {'crs': None, 'offset': [0, 0, 0]}
    coords = os.path.join(project, 'odm_georeferencing', 'coords.txt')
    if os.path.exists(coords):
        lines = [l.strip() for l in open(coords) if l.strip()]
        crs = odm_crs(lines[0]) if lines else None
        if crs:
            try:
                off = [float(v) for v in lines[1].split()[:2]] if len(lines) > 1 else [0, 0]
            except ValueError:
                off = [0, 0]
            frame = {'crs': crs, 'offset': [off[0], off[1], 0.0]}
    lenses, cams = {}, []
    for name, s in sorted((rec.get('shots') or {}).items()):
        cid = s.get('camera')
        if cid not in lenses:
            lenses[cid] = to_lens((rec.get('cameras') or {})[cid])
        R = from_axis_angle(s.get('rotation') or [0, 0, 0])
        c = apply(transpose(R), s.get('translation') or [0, 0, 0])
        cams.append({'image': name, 'lens': cid, 'position': [-v for v in c], 'rotation': R})
    keys = {cid: str(i) for i, cid in enumerate(lenses)}         # short lens ids
    lenses = {keys[k]: v for k, v in lenses.items()}
    cams = [{**c, 'lens': keys[c['lens']]} for c in cams]
    notes = []
    if len(recs) > 1:
        notes.append(f'OpenSfM made {len(recs)} separate pieces: the largest was kept')
    if frame['crs']:
        cams = georef.add_geo(cams, frame['crs'], frame['offset'])
    return document(SOFTWARE, 'opensfm', frame, lenses, cams, notes)

