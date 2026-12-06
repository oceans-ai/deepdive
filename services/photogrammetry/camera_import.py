"""Cameras for a model built elsewhere (step C4b): an uploaded camera file (an OPF project or Agisoft XML or a COLMAP
model, zipped or as it is) read into the platform's format (cameras/), matched to a data set's photos, and put in
the model's own frame, so a finding marked on a photo lands on the mesh (C5).

    job: {jobId, modelId, source: path of the camera file, software?, swapP?, photos?: [names], mesh?: path of the
          model's source, shift?: [x, y, z] the model was exported with, out: {prefix}, report: {url, token}}

The model's frame: exporters write a mesh in their project's CRS less a shift of their own (Pix4D: offset.xyz next to
the OBJ; Metashape: the shift typed in its export dialog, written nowhere; COLMAP-based tools: their local frame).
So the shift is taken from what the files say (align), and the cameras are checked to be over the mesh; when they
are not, they are kept as they are and the model says they don't line up (a camera file of another project, most
often, or a shift not given).
"""
import json
import math
import os
import shutil
import statistics
import struct
import tempfile
import traceback
import zipfile

import files
from cameras import CameraFormatError, keep_matched, match, read

KEEP = ('.opf', '.json', '.xml', '.txt', '.bin', '.csv')          # what a camera file can be made of
SKIP_DIRS = ('dense', 'computed_depth_maps', 'images', '__macosx')
MAX_UNPACKED = 2 << 30


def unpack(archive, folder):
    """The camera files of a zip (no images, depth maps or point clouds), safely: no paths outside the folder."""
    n = 0
    with zipfile.ZipFile(archive) as z:
        for info in z.infolist():
            name = info.filename.replace('\\', '/')
            parts = [p for p in name.split('/') if p]
            if info.is_dir() or not parts or '..' in parts or name.startswith('/') or ':' in parts[0]:
                continue
            if any(p.lower() in SKIP_DIRS for p in parts[:-1]) or not parts[-1].lower().endswith(KEEP):
                continue
            if parts[-1].lower() in ('features.bin', 'matches.bin', 'originalmatches.bin'):      # Pix4D's, not cameras
                continue
            n += info.file_size
            if n > MAX_UNPACKED:
                raise CameraFormatError('The camera files are too large once unpacked (over 2 GB without photos and point clouds)')
            target = os.path.join(folder, *parts)
            os.makedirs(os.path.dirname(target), exist_ok=True)
            with z.open(info) as src, open(target, 'wb') as dst:
                shutil.copyfileobj(src, dst)


# --- the mesh's extent and shift ---------------------------------------------------------------------------------

def _obj_extent(stream):
    lo, hi, n = [math.inf] * 3, [-math.inf] * 3, 0
    for line in stream:
        if line.startswith(b'v '):
            v = line.split()
            try:
                x = (float(v[1]), float(v[2]), float(v[3]))
            except (IndexError, ValueError):
                continue
            n += 1
            for i in range(3):
                if x[i] < lo[i]:
                    lo[i] = x[i]
                if x[i] > hi[i]:
                    hi[i] = x[i]
    return (lo, hi) if n else None


def _gltf_extent(doc):
    """The POSITION accessors' min/max (glTF requires them), under the nodes' translations only."""
    lo, hi = [math.inf] * 3, [-math.inf] * 3
    acc = doc.get('accessors') or []
    for mesh in doc.get('meshes') or []:
        for p in mesh.get('primitives') or []:
            a = acc[p.get('attributes', {}).get('POSITION', -1)] if p.get('attributes', {}).get('POSITION') is not None else None
            if a and a.get('min') and a.get('max'):
                for i in range(3):
                    lo[i], hi[i] = min(lo[i], a['min'][i]), max(hi[i], a['max'][i])
    if lo[0] == math.inf:
        return None
    t = next((n.get('translation') for n in doc.get('nodes') or [] if n.get('translation')), None)
    if t:
        lo, hi = [lo[i] + t[i] for i in range(3)], [hi[i] + t[i] for i in range(3)]
    # glTF is y-up: the exporter turned a z-up model to it; back to z-up (x, -z, y)
    return [lo[0], -hi[2], lo[1]], [hi[0], -lo[2], hi[1]]


def _glb_json(stream):
    head = stream.read(20)
    if len(head) < 20 or head[:4] != b'glTF':
        return None
    length = struct.unpack('<I', head[12:16])[0]
    return json.loads(stream.read(length))


def mesh_frame(local):
    """{'extent': (lo, hi) or None, 'offset': [x, y, z] or None, 'offsetFrom': name} of a model's source file."""
    out = {'extent': None, 'offset': None, 'offsetFrom': None}
    low = local.lower()
    if low.endswith('.obj'):
        with open(local, 'rb') as f:
            out['extent'] = _obj_extent(f)
    elif low.endswith('.glb'):
        with open(local, 'rb') as f:
            d = _glb_json(f)
        out['extent'] = _gltf_extent(d) if d else None
    elif low.endswith('.gltf'):
        out['extent'] = _gltf_extent(json.load(open(local)))
    elif zipfile.is_zipfile(local):
        with zipfile.ZipFile(local) as z:
            names = [n for n in z.namelist() if not n.endswith('/')]
            off = next((n for n in names if os.path.basename(n).lower() == 'offset.xyz'), None)
            if off:
                try:
                    out['offset'] = [float(v) for v in z.read(off).decode('utf-8', 'replace').split()[:3]]
                    out['offsetFrom'] = 'offset.xyz'
                except ValueError:
                    pass
            for ext, fn in (('.obj', lambda f: _obj_extent(f)), ('.glb', lambda f: (lambda d: _gltf_extent(d) if d else None)(_glb_json(f))),
                            ('.gltf', lambda f: _gltf_extent(json.load(f)))):
                m = next((n for n in names if n.lower().endswith(ext)), None)
                if m:
                    with z.open(m) as f:
                        out['extent'] = fn(f)
                    break
    return out


def _over(extent, p, margin):
    lo, hi = extent
    return lo[0] - margin <= p[0] <= hi[0] + margin and lo[1] - margin <= p[1] <= hi[1] + margin


def align(doc, mesh, shift=None):
    """The cameras put in the mesh's frame. The mesh's shift, from what the files say:
        the mesh's own offset.xyz (Pix4D)                         that shift
        the mesh in full map coordinates (hundreds of km)         none
        the cameras in a local frame (COLMAP, an unplaced model)  the same frame as the cameras
        otherwise                                                 the shift the person gave, else the cameras' own
                                                                  (assumed: Metashape writes its export shift nowhere)
    Lined up: at least half the cameras over the mesh's footprint (with a tenth of its size around it).
    Returns (doc, alignment summary)."""
    extent = mesh.get('extent')
    if not extent:
        return doc, {'lined': None, 'how': 'The model\'s extent is not known (a tiled model): the cameras are kept in their own frame'}
    lo, hi = extent
    own = list(doc['frame'].get('offset') or [0, 0, 0])
    absolute = max(abs(lo[0]), abs(hi[0]), abs(lo[1]), abs(hi[1])) > 1e5
    if mesh.get('offset'):
        off, why, assumed = list(mesh['offset']), f"the model's {mesh['offsetFrom']}", False
    elif absolute:
        off, why, assumed = [0.0, 0.0, 0.0], 'the model in map coordinates', False
    elif doc['frame'].get('crs') is None:
        off, why, assumed = own, 'the model in the cameras\' own frame', False
    elif shift:
        off, why, assumed = [float(v) for v in (list(shift) + [0, 0, 0])[:3]], 'the shift given with the upload', False
    else:
        off, why, assumed = own, 'the cameras\' own shift (assumed: the model\'s export shift is not in its files)', True
    moved = [[c['position'][i] + own[i] - off[i] for i in range(3)] for c in doc['cameras']]
    size = max(hi[0] - lo[0], hi[1] - lo[1])
    over = sum(1 for p in moved if _over(extent, p, 0.1 * size)) / len(moved)
    lined = over >= 0.5
    cx, cy = (lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2
    away = statistics.median(math.hypot(p[0] - cx, p[1] - cy) for p in moved)
    if lined:
        doc = {**doc, 'frame': {**doc['frame'], 'offset': off},
               'cameras': [{**c, 'position': p} for c, p in zip(doc['cameras'], moved)]}
        how = f'Put in the model\'s frame with {why}'
    else:
        how = (f'The cameras are not over the model ({round(over * 100)}% over it, {round(away)} m from its middle with {why}): '
               'they may be of another project' + (', or the model was exported with a shift: give it' if assumed else ''))
        doc = {**doc, 'notes': list(doc.get('notes') or []) + [how]}
    return doc, {'lined': lined, 'how': how, 'over': round(over, 3), 'offset': off, 'assumed': assumed}


# --- the job ------------------------------------------------------------------------------------------------------

def run(job, report):
    work = tempfile.mkdtemp(prefix=f"cams-{job['jobId']}-", dir=os.environ.get('WORK_ROOT') or None)
    try:
        report(job, 'processing', step='Reading the camera file')
        src = job['source']
        local = os.path.join(work, 'upload', os.path.basename(src) or 'cameras')
        os.makedirs(os.path.dirname(local))
        files.download(src, local)
        folder = local
        if zipfile.is_zipfile(local):
            folder = os.path.join(work, 'unpacked')
            os.makedirs(folder)
            unpack(local, folder)
        doc = read(folder, job.get('software') or None, bool(job.get('swapP')))
        summary = {'software': doc['source']['software'], 'format': doc['source']['format'], 'inFile': len(doc['cameras'])}
        photos = [p for p in job.get('photos') or [] if isinstance(p, str)]
        if photos:
            res = match(doc, photos)
            doc = keep_matched(doc, res)
            summary.update({'matched': len(res['matched']), 'photos': len(photos), 'ambiguous': len(res['ambiguous']),
                            'cameraOnly': len(res['cameraOnly'])})
            if not doc['cameras']:
                raise CameraFormatError(f"No camera matched a photo of the data set ({summary['inFile']} cameras in the file, {len(photos)} photos): are they of the same flight?")
        if job.get('mesh'):
            report(job, 'processing', step='Lining the cameras up with the model')
            mlocal = os.path.join(work, 'mesh', os.path.basename(job['mesh']) or 'model')
            os.makedirs(os.path.dirname(mlocal))
            files.download(job['mesh'], mlocal)
            doc, summary['alignment'] = align(doc, mesh_frame(mlocal), job.get('shift'))
        out = os.path.join(work, 'cameras.json')
        with open(out, 'w') as f:
            json.dump(doc, f)
        path = f"{job['prefix']}/cameras.json"
        files.upload(path, out, 'application/json')
        report(job, 'ready', path=path, count=len(doc['cameras']), frame={k: v for k, v in doc['frame'].items() if k in ('crs', 'offset')},
               notes=doc.get('notes') or [], summary=summary)
    except CameraFormatError as e:
        report(job, 'failed', error=str(e)[:300])
    except Exception as e:
        traceback.print_exc()
        report(job, 'failed', error=f'The camera file could not be read: {str(e)[:200]}')
    finally:
        shutil.rmtree(work, ignore_errors=True)
