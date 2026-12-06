"""The service's turbine jobs (step D1), called from main.py:

  build(b)              {spec, out: {path}}  the model's mesh.zip written there (geometry.py, model.py); returns the
                        full specification, its size and its triangles. Quick (a second): answered at once
  place(job, report)    {jobId, modelId, photos: [{path, name, medium?}], spec, site: {lat, lon}, given: {yaw?, azimuth?},
                         nudges?: [{names, yaw, pitch}] (captures nudged by hand: their gimbal corrected, degrees),
                         keep?: {pose {yaw, azimuth}, corrections {east, north, up, yawBias}} (no fit: the turbine kept),
                         show?: [names] (check pictures of these first), out: {prefix}, report}   a data set's drone photos placed on the turbine (drone.py, fit.py):
                        <prefix>/cameras.json (the platform's cameras, C5 places findings with them), <prefix>/turbine-fit.json
                        (the fit, per photo), <prefix>/checks/<photo>.jpg (the model drawn over a few photos, on their
                        medium copies); reported with the fitted pose and corrections
                        align?: {cameras, mesh}: the photos placed from a photogrammetry model of the flight (its cameras
                        and mesh, align.py) instead of from what the drone recorded (no GPS needed); site.scale reported
"""
import io
import json
import traceback

import files
from . import drone
from .fit import fit, kept
from .geometry import resolve
from .model import obj_zip
from .render import overlay

HEAD = 512 * 1024
CHECKS = 6


def build(b):
    spec = resolve(b.get('spec') or {})
    path = str((b.get('out') or {}).get('path') or '')
    data, faces = obj_zip(spec)
    files.write(path, data, 'application/zip')
    return {'spec': spec, 'path': path, 'sizeMB': round(len(data) / 1048576, 2), 'triangles': sum(faces.values())}


def _meta(photo):
    st = files.stat(photo['path'])
    if not st:
        return None
    for n in (HEAD, 4 * HEAD, None):
        try:
            raw = st.read(0, min(n, st.size) - 1) if n and n < st.size else st.read()
            return drone.read_bytes(raw, photo['name'])
        except (OSError, SyntaxError, ValueError):
            if n is None:
                return None
    return None


def _checks(result, doc, photos, prefix, first=()):
    """The model drawn over a few photos, spread over the parts they show (the blades first); `first`: photos shown
    whatever (one just nudged). Each check also as the model alone on a clear layer (-model.png) over the photo's own
    medium copy, with the lens' focal length in its pixels: a person drags it onto the photo to nudge the capture."""
    from PIL import Image
    by_name = {p['name']: p for p in photos}
    cams = {c['image']: c for c in doc['cameras']}
    on = [p for p in result['photos'] if p['missDeg'] < 2 and p['name'] in cams]
    picks = [p for p in result['photos'] if p['name'] in first and p['name'] in cams][:2]
    for part in ('A', 'B', 'C', 'tower', 'nacelle'):
        mine = sorted((p for p in on if p['part'] == part and p not in picks), key=lambda p: p['name'])
        if mine and not any(q['part'] == part for q in picks):
            picks.append(mine[len(mine) // 2])
    rest = sorted((p for p in on if p not in picks), key=lambda p: p['name'])
    while len(picks) < CHECKS and rest:
        picks.append(rest.pop(len(rest) // 2))
    out = []
    for p in picks[:CHECKS]:
        src = by_name[p['name']]
        path = src.get('medium') or src['path']
        try:
            im = Image.open(io.BytesIO(files.read(path)))
            im.load()
        except Exception:
            continue
        ln = doc['lenses'][cams[p['name']]['lens']]
        if im.size[0] > 1600:
            im = im.resize((1600, round(im.size[1] * 1600 / im.size[0])))
        scale = im.size[0] / ln['width']
        drawn = overlay(im, result['spec'], cams[p['name']], ln, scale=scale)
        buf = io.BytesIO()
        drawn.save(buf, 'JPEG', quality=82)
        key = f"{prefix}/checks/{len(out):02d}.jpg"
        files.write(key, buf.getvalue(), 'image/jpeg')
        layer = overlay(Image.new('RGBA', im.size, (0, 0, 0, 0)), result['spec'], cams[p['name']], ln, scale=scale, clear=True)
        buf = io.BytesIO()
        layer.save(buf, 'PNG', optimize=True)
        files.write(f"{prefix}/checks/{len(out):02d}-model.png", buf.getvalue(), 'image/png')
        out.append({'name': p['name'], 'part': p['part'], 'path': key, 'model': f"{prefix}/checks/{len(out):02d}-model.png",
                    'photo': path, 'width': im.size[0], 'height': im.size[1], 'fx': round(ln['fx'] * scale, 2), 'capture': p.get('capture')})
    return out


def _aligned(job, report):
    """From a photogrammetry model of the flight (align.py): (result, cameras.json doc)."""
    import os
    import tempfile
    from .align import align, cameras, mesh_points
    a = job['align']
    report(job, 'processing', step='Reading the photogrammetry model')
    doc = json.loads(files.read(a['cameras']))
    with tempfile.TemporaryDirectory() as work:
        local = os.path.join(work, 'mesh' + ('.zip' if a['mesh'].endswith('.zip') else '.obj'))
        files.download(a['mesh'], local)
        P = mesh_points(local)
    spec = resolve(job.get('spec') or {})
    site = {'lat': float(job['site']['lat']), 'lon': float(job['site']['lon'])}
    report(job, 'processing', step=f'Fitting the turbine to {len(doc["cameras"])} photos and their scale')
    result, metas = align(spec, doc, P, site, job.get('given') or {}, job.get('keep'), job.get('nudges'))
    return result, cameras(metas, result['site'], doc, result['notes'])


def place(job, report):
    prefix = job['out']['prefix']
    if job.get('align'):
        try:
            result, doc = _aligned(job, report)
            notes = result['notes']
            files.write(f'{prefix}/cameras.json', json.dumps(doc), 'application/json')
            files.write(f'{prefix}/turbine-fit.json', json.dumps(result), 'application/json')
            report(job, 'processing', step='Drawing the model over some photos')
            nudged = {nm for n in job.get('nudges') or [] for nm in n.get('names') or []}
            checks = _checks(result, doc, job['photos'], prefix, first=[n for n in (job.get('show') or []) if n in nudged or not nudged])
            report(job, 'ready', path=f'{prefix}/cameras.json', fitPath=f'{prefix}/turbine-fit.json', count=len(doc['cameras']),
                   spec=result['spec'], site=result['site'], quality=result['quality'], notes=notes, checks=checks,
                   missing=max(0, len(job['photos']) - len(doc['cameras'])))
        except ValueError as e:
            report(job, 'failed', error=str(e)[:300])
        except Exception as e:
            traceback.print_exc()
            report(job, 'failed', error=f'The photos could not be placed: {str(e)[:200]}')
        return
    try:
        photos = job['photos']
        report(job, 'processing', step=f'Reading {len(photos)} photos\' positions')
        metas, missing = [], 0
        for i, p in enumerate(photos):
            m = _meta(p)
            if m:
                metas.append(m)
            else:
                missing += 1
            if i % 50 == 49:
                report(job, 'processing', step=f'Reading the photos\' positions ({i + 1} of {len(photos)})')
        if len(metas) < 3:
            raise ValueError('Fewer than 3 of the photos carry the drone\'s position and camera angles (GPS and gimbal): '
                             'they can\'t be placed on the turbine')
        # captures nudged by hand on a check picture (D3): their gimbal's reading corrected
        nudged = set()
        for n in job.get('nudges') or []:
            names = set(n.get('names') or [])
            for m in metas:
                if m['name'] in names:
                    m['yaw'] += float(n.get('yaw') or 0)
                    m['pitch'] += float(n.get('pitch') or 0)
                    nudged.add(m['name'])
        spec = resolve(job.get('spec') or {})
        site = {'lat': float(job['site']['lat']), 'lon': float(job['site']['lon'])}
        keep = job.get('keep')
        if keep:
            report(job, 'processing', step='Placing the photos with the turbine kept where it was')
            result = kept(spec, metas, site, keep['pose'], keep.get('corrections') or {})
        else:
            report(job, 'processing', step=f'Fitting the turbine to {len(metas)} photos')
            result = fit(spec, metas, site, job.get('given') or {})
        notes = list(result['notes'])
        if missing:
            notes.insert(0, f'{missing} photos have no recorded position or camera angles: left out')
        doc = drone.cameras(metas, result['site'], notes)
        files.write(f'{prefix}/cameras.json', json.dumps(doc), 'application/json')
        files.write(f'{prefix}/turbine-fit.json', json.dumps({**result, 'notes': notes}), 'application/json')
        report(job, 'processing', step='Drawing the model over some photos')
        checks = _checks(result, doc, photos, prefix, first=[n for n in (job.get('show') or []) if n in nudged or not nudged])
        report(job, 'ready', path=f'{prefix}/cameras.json', fitPath=f'{prefix}/turbine-fit.json', count=len(doc['cameras']),
               spec=result['spec'], site=result['site'], quality=result['quality'], notes=notes, checks=checks, missing=missing)
    except ValueError as e:
        report(job, 'failed', error=str(e)[:300])
    except Exception as e:
        traceback.print_exc()
        report(job, 'failed', error=f'The photos could not be placed: {str(e)[:200]}')
