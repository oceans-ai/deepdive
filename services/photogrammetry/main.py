"""Photogrammetry: turns a data set's photos into a 3D model, its cameras and a quality report (the plan's step C).

  POST /jobs               {jobId, modelId, images: [{path, name}], gcp?: path, positions?: [{name, path}], engine?,
                            options?, out: {prefix}, report: {url, token}}   (signed by the platform API)
                           positions: a photo's twin (the visual image of the same moment), whose GPS places the
                           photo when it has none of its own (positions.py)
                           build the model; how it goes is reported to report.url (processing with step and percent,
                           ready, failed)
  POST /jobs/<id>/cancel   (signed) stop it
  POST /cameras            {jobId, modelId, source, software?, swapP?, photos?: [names], mesh?, shift?, out: {prefix},
                            report: {url, token}}   (signed) the cameras of a model built elsewhere (camera_import.py):
                           read, matched to the photos, put in the model's frame; <prefix>/cameras.json. Light: its
                           own two workers, never behind a build
  POST /place-findings     {jobId, modelId, mesh, cameras, findings: [{id, image, width, shape, points}], turbine?, out: {path},
                            report}   (signed) findings marked on photos placed on the model (findings_place.py), in the
                           mesh's frame; the same two light workers
  POST /model-regions      {jobId, modelId, mesh?, cameras, turbine?, photos: [{image, imageId, width, height}], out: {path},
                            report}   (signed) where the model's parts are in each photo (model_regions.py; F4a part 2e)
  POST /turbine            {spec, out: {path}}   (signed) a wind turbine's model from its specification (turbine/,
                           step D1a): its mesh.zip written there at once; answers the full specification
  POST /turbine-photos     {jobId, modelId, photos: [{path, name, medium?}], spec, site: {lat, lon}, given?, out: {prefix},
                            report}   (signed) a data set's drone photos placed on the turbine from what the drone
                           recorded (turbine/job.py, D1b); the same two light workers. nudges?, keep?, show? (D3);
                           align?: {cameras, mesh} placed from a photogrammetry model of the flight instead (align.py)
  GET  /engines            the engines
  GET  /healthz

Like the model tiler, it reads and writes no records: the platform API (functions/src/api/reconstructions.ts) checks
who may build a model, sends what the job needs and writes what is reported to the model's record. It writes files
under out.prefix only:
  <prefix>/mesh.zip        the textured mesh (OBJ + MTL + textures): the model's source, which the tiler then tiles
  <prefix>/cameras.json    the cameras in the platform's format (cameras/model.py)
  <prefix>/orthophoto.tif, report.pdf, point-cloud.laz, reconstruction.json   when the engine made them

Jobs run one at a time per instance: photogrammetry takes most of a machine (the container's memory limit stops a
job that needs more instead of the machine). The engines run unmodified as separate processes.
"""
import json
import os
import queue
import shutil
import tempfile
import threading
import time
import traceback
import zipfile

import requests
from flask import Flask, jsonify, request

import assess
import camera_import
import findings_place
import model_regions
from turbine import job as turbine_job
import files
from engines import ENGINES, Cancelled, EngineError, memory_limit
from prepare import downscale, scale_gcp
from positions import write_geo
from service_auth import signed_by_api

app = Flask(__name__)
jobs = queue.Queue()
running = {}            # jobId -> the engine running it
waiting = set()         # jobIds taken and not started yet
cancelled = set()
DEFAULT_ENGINE = os.environ.get('DEFAULT_PHOTOGRAMMETRY_ENGINE', 'odm')
WORK_ROOT = os.environ.get('WORK_ROOT') or tempfile.gettempdir()
MIN_IMAGES = 5
MAX_IMAGES = int(os.environ.get('MAX_IMAGES', '3000'))


class Denied(Exception):
    def __init__(self, status, message):
        super().__init__(message)
        self.status = status


@app.errorhandler(Denied)
def denied(e):
    return jsonify({'message': str(e)}), e.status


def report(job, status, **fields):
    """Tells the platform API how a job is going; tried a few times."""
    rep = job.get('report') or {}
    if not rep.get('url'):
        return
    for attempt in range(4):
        try:
            r = requests.post(rep['url'], json={'jobId': job['jobId'], 'token': rep.get('token'), 'status': status, **fields}, timeout=30)
            if r.status_code < 500:
                if r.status_code >= 400:
                    print('report refused', job['jobId'], r.status_code, r.text[:200], flush=True)
                return
        except Exception as e:
            print('report not sent', job['jobId'], e, flush=True)
        time.sleep(2 * (attempt + 1))


@app.get('/healthz')
def healthz():
    return {'ok': True, 'queued': jobs.qsize(), 'running': list(running)}


@app.get('/engines')
def engines():
    return jsonify({'default': DEFAULT_ENGINE, 'engines': [{'id': k, 'title': v.title} for k, v in ENGINES.items()]})


def safe_name(n):
    n = os.path.basename(str(n or ''))
    return n if n and not n.startswith('.') and len(n) <= 200 else None


@app.post('/jobs')
def create_job():
    if not signed_by_api(request):                   # it trusts the job's paths and report address: the API's only
        raise Denied(403, 'Only the platform API may start jobs')
    b = request.get_json(force=True) or {}
    job_id, model_id = str(b.get('jobId') or ''), str(b.get('modelId') or '')
    images = [i for i in (b.get('images') or []) if isinstance(i, dict) and i.get('path') and safe_name(i.get('name'))]
    prefix = str((b.get('out') or {}).get('prefix') or '').strip('/')
    if not job_id or not model_id or not prefix or '..' in prefix:
        return jsonify({'message': 'A job, its model and where to write are required'}), 400
    if len(images) < MIN_IMAGES or len(images) > MAX_IMAGES:
        return jsonify({'message': f'Between {MIN_IMAGES} and {MAX_IMAGES} photos are needed'}), 400
    engine = b.get('engine') or DEFAULT_ENGINE
    if engine not in ENGINES:
        return jsonify({'message': 'Unknown engine'}), 400
    positions = {p['name']: p['path'] for p in (b.get('positions') or [])
                 if isinstance(p, dict) and safe_name(p.get('name')) and isinstance(p.get('path'), str) and p['path']}
    waiting.add(job_id)
    jobs.put({'jobId': job_id, 'modelId': model_id, 'images': images, 'gcp': b.get('gcp'), 'engine': engine, 'positions': positions,
              'options': b.get('options') or {}, 'prefix': prefix, 'report': b.get('report') or {}})
    return jsonify({'jobId': job_id, 'queued': jobs.qsize()})


camera_jobs = queue.Queue()


@app.post('/cameras')
def import_cameras():
    if not signed_by_api(request):
        raise Denied(403, 'Only the platform API may start jobs')
    b = request.get_json(force=True) or {}
    job_id, model_id, source = str(b.get('jobId') or ''), str(b.get('modelId') or ''), str(b.get('source') or '')
    prefix = str((b.get('out') or {}).get('prefix') or '').strip('/')
    if not job_id or not model_id or not source or not prefix or '..' in prefix or '..' in source:
        return jsonify({'message': 'A job, its model, the camera file and where to write are required'}), 400
    photos = [str(p) for p in (b.get('photos') or []) if isinstance(p, str)][:20000]
    camera_jobs.put({'jobId': job_id, 'modelId': model_id, 'source': source, 'software': b.get('software'), 'swapP': bool(b.get('swapP')),
                     'photos': photos, 'mesh': b.get('mesh') or None, 'prefix': prefix, 'report': b.get('report') or {},
                     'shift': b.get('shift') if isinstance(b.get('shift'), list) and len(b['shift']) in (2, 3) and all(isinstance(v, (int, float)) for v in b['shift']) else None})
    return jsonify({'jobId': job_id, 'queued': camera_jobs.qsize()})


@app.post('/place-findings')
def place_findings():
    if not signed_by_api(request):
        raise Denied(403, 'Only the platform API may start jobs')
    b = request.get_json(force=True) or {}
    job_id, model_id = str(b.get('jobId') or ''), str(b.get('modelId') or '')
    mesh, cams, out = str(b.get('mesh') or ''), str(b.get('cameras') or ''), str((b.get('out') or {}).get('path') or '')
    if not job_id or not model_id or not mesh or not cams or not out or any('..' in v for v in (mesh, cams, out)):
        return jsonify({'message': 'A job, its model, its mesh, its cameras and where to write are required'}), 400
    findings = [f for f in (b.get('findings') or []) if isinstance(f, dict) and f.get('id') and f.get('image')][:20000]
    camera_jobs.put({'kind': 'place', 'jobId': job_id, 'modelId': model_id, 'mesh': mesh, 'cameras': cams, 'findings': findings,
                     'frame': 'mesh', 'out': {'path': out}, 'report': b.get('report') or {},
                     'turbine': b['turbine'] if isinstance(b.get('turbine'), dict) else None})
    return jsonify({'jobId': job_id, 'queued': camera_jobs.qsize()})


@app.post('/model-regions')
def model_regions_job():
    if not signed_by_api(request):
        raise Denied(403, 'Only the platform API may start jobs')
    b = request.get_json(force=True) or {}
    job_id, model_id = str(b.get('jobId') or ''), str(b.get('modelId') or '')
    mesh, cams, out = str(b.get('mesh') or ''), str(b.get('cameras') or ''), str((b.get('out') or {}).get('path') or '')
    turbine = b['turbine'] if isinstance(b.get('turbine'), dict) else None
    if not job_id or not model_id or not cams or not out or (not mesh and not turbine) or any('..' in v for v in (mesh, cams, out)):
        return jsonify({'message': 'A job, its model, its mesh or turbine, its cameras and where to write are required'}), 400
    photos = [p for p in (b.get('photos') or []) if isinstance(p, dict) and p.get('image') and p.get('imageId')][:20000]
    camera_jobs.put({'kind': 'regions', 'jobId': job_id, 'modelId': model_id, 'mesh': mesh or None, 'cameras': cams, 'turbine': turbine,
                     'photos': photos, 'out': {'path': out}, 'report': b.get('report') or {}})
    return jsonify({'jobId': job_id, 'queued': camera_jobs.qsize()})


@app.post('/turbine')
def turbine_model():
    if not signed_by_api(request):
        raise Denied(403, 'Only the platform API may start jobs')
    b = request.get_json(force=True) or {}
    path = str((b.get('out') or {}).get('path') or '')
    if not path.startswith('models-source/') or '..' in path or not isinstance(b.get('spec'), dict):
        return jsonify({'message': 'A specification and where to write are required'}), 400
    try:
        return jsonify(turbine_job.build(b))
    except ValueError as e:
        return jsonify({'message': str(e)}), 400


@app.post('/turbine-photos')
def turbine_photos():
    if not signed_by_api(request):
        raise Denied(403, 'Only the platform API may start jobs')
    b = request.get_json(force=True) or {}
    job_id, model_id = str(b.get('jobId') or ''), str(b.get('modelId') or '')
    prefix = str((b.get('out') or {}).get('prefix') or '').strip('/')
    site = b.get('site') or {}
    photos = [p for p in (b.get('photos') or []) if isinstance(p, dict) and isinstance(p.get('path'), str) and '..' not in p['path']
              and safe_name(p.get('name'))][:5000]
    if not job_id or not model_id or not prefix or '..' in prefix or not isinstance(b.get('spec'), dict) \
            or not all(isinstance(site.get(k), (int, float)) for k in ('lat', 'lon')):
        return jsonify({'message': 'A job, its model, the turbine\'s specification and place, and where to write are required'}), 400
    if len(photos) < 3:
        return jsonify({'message': 'At least 3 photos are needed'}), 400
    given = {k: float(v) for k, v in (b.get('given') or {}).items() if k in ('yaw', 'azimuth') and isinstance(v, (int, float))}
    align = b.get('align') if isinstance(b.get('align'), dict) else None
    if align and not all(isinstance(align.get(k), str) and align[k] and '..' not in align[k] for k in ('cameras', 'mesh')):
        return jsonify({'message': 'Placing from a photogrammetry model needs its cameras and mesh'}), 400
    # captures nudged by hand, the turbine kept where it was, the check pictures to draw first (D3)
    nudges = [n for n in (b.get('nudges') or []) if isinstance(n, dict) and isinstance(n.get('names'), list)][:500]
    keep = b.get('keep') if isinstance(b.get('keep'), dict) and isinstance((b.get('keep') or {}).get('pose'), dict) else None
    show = [str(n) for n in (b.get('show') or []) if isinstance(n, str)][:10]
    camera_jobs.put({'kind': 'turbine', 'jobId': job_id, 'modelId': model_id, 'photos': photos, 'spec': b['spec'], 'site': site,
                     'given': given, 'nudges': nudges, 'keep': keep, 'show': show,
                     **({'align': {'cameras': align['cameras'], 'mesh': align['mesh']}} if align else {}),
                     'out': {'prefix': prefix}, 'report': b.get('report') or {}})
    return jsonify({'jobId': job_id, 'queued': camera_jobs.qsize()})


def camera_worker():
    while True:
        job = camera_jobs.get()
        try:
            run = {'place': findings_place.run, 'turbine': turbine_job.place, 'regions': model_regions.run}.get(job.get('kind'), camera_import.run)
            run(job, report)
        finally:
            camera_jobs.task_done()


for _ in range(2):
    threading.Thread(target=camera_worker, daemon=True).start()


@app.post('/assess')
def assess_photos():
    # a sample of the photos looked at, before a build: is a decent model likely? (assess.py) Answered at once.
    if not signed_by_api(request):
        raise Denied(403, 'Only the platform API may ask')
    b = request.get_json(force=True) or {}
    images = [i for i in (b.get('images') or []) if isinstance(i, dict) and i.get('path') and safe_name(i.get('name'))]
    if len(images) < 2:
        return jsonify({'message': 'At least 2 photos are needed'}), 400
    pairs = assess.sample(len(images))
    work = tempfile.mkdtemp(prefix='assess-', dir=WORK_ROOT)
    try:
        local = {}
        for n in sorted({i for p in pairs for i in p}):
            local[n] = os.path.join(work, f'{n}-{safe_name(images[n]["name"])}')
            files.download(images[n]['path'], local[n])
        return jsonify(assess.assess([(local[x], local[y]) for x, y in pairs], bool(b.get('thermal'))))
    finally:
        shutil.rmtree(work, ignore_errors=True)


@app.post('/jobs/<job_id>/status')
def job_status(job_id):
    # the API asks after a restart of its own, to wait on a build already under way rather than start it again
    if not signed_by_api(request):
        raise Denied(403, 'Only the platform API may ask after jobs')
    state = 'cancelled' if job_id in cancelled else 'running' if job_id in running else 'queued' if job_id in waiting else 'unknown'
    return jsonify({'jobId': job_id, 'state': state})


@app.post('/jobs/<job_id>/cancel')
def cancel(job_id):
    if not signed_by_api(request):
        raise Denied(403, 'Only the platform API may stop jobs')
    cancelled.add(job_id)
    e = running.get(job_id)
    if e:
        e.cancel()
    return jsonify({'ok': True, 'running': bool(e)})


def zip_dir(folder, archive, entry):
    MESH_PREFIX = os.path.splitext(entry)[0]
    with zipfile.ZipFile(archive, 'w', zipfile.ZIP_DEFLATED) as z:
        for root, _, names in os.walk(folder):
            for n in names:
                p = os.path.join(root, n)
                # the mesh, its materials and textures (odm_textured_model_geo*; not the engine's working files)
                if n.startswith(MESH_PREFIX) and n.lower().endswith(('.obj', '.mtl', '.png', '.jpg', '.jpeg')):
                    z.write(p, os.path.relpath(p, folder))


def photo_side(images):
    """The prepared photos' longest side (the first one's), so small photos (thermal) get features at full size."""
    from PIL import Image
    for n in sorted(os.listdir(images)):
        if n.lower().endswith(('.jpg', '.jpeg', '.tif', '.tiff')):
            with Image.open(os.path.join(images, n)) as im:
                return max(im.size)
    return None


def process(job):
    job_id = job['jobId']
    waiting.discard(job_id)
    if job_id in cancelled:
        return
    work = tempfile.mkdtemp(prefix=f'pg-{job["modelId"]}-', dir=WORK_ROOT)
    engine = ENGINES[job['engine']]()
    running[job_id] = engine
    last = {'at': 0, 'step': None}

    def progress(step, percent):
        # a new step always; the same step's progress at most every few seconds
        if step != last['step'] or time.time() - last['at'] > 3:
            last.update(at=time.time(), step=step)
            report(job, 'processing', step=step, percent=percent)
    try:
        progress('Fetching the photos', 1)
        images = os.path.join(work, 'images')
        os.makedirs(images)
        for n, im in enumerate(job['images']):
            if job_id in cancelled:
                raise Cancelled('Cancelled')
            files.download(im['path'], os.path.join(images, safe_name(im['name'])))
            if n % 20 == 0:
                progress(f'Fetching the photos ({n + 1} of {len(job["images"])})', 1 + int(2 * n / len(job['images'])))
        if job.get('gcp'):
            files.download(job['gcp'], os.path.join(images, 'gcp_list.txt'))
        placed = 0
        if job.get('positions'):
            progress('Placing the photos from their twins', 3)
            placed = write_geo(images, {safe_name(k): v for k, v in job['positions'].items()},
                               lambda path: files.stat(path).read(0, 256 * 1024 - 1))
        progress('Preparing the photos', 3)
        scales = downscale(images, job['options'].get('preset'), memory_limit())
        scale_gcp(os.path.join(images, 'gcp_list.txt'), scales, images)
        kept, given = downscale.thinned
        if kept < given:
            progress(f'Using {kept} of {given} photos to fit the memory', 3)
        job['options']['photoSide'] = photo_side(images)
        result = engine.run(work, images, job['options'], progress)
        result.quality['placedFromTwins'] = placed or None
        result.quality['imagesGiven'] = given
        result.quality['imagesThinnedTo'] = kept if kept < given else None
        progress('Saving the model', 99)
        prefix = job['prefix']
        mesh_zip = os.path.join(work, 'mesh.zip')
        zip_dir(result.mesh_dir, mesh_zip, result.mesh_entry)
        files.upload(f'{prefix}/mesh.zip', mesh_zip, 'application/zip')
        cams = os.path.join(work, 'cameras.json')
        if result.cameras:
            json.dump(result.cameras, open(cams, 'w'))
            files.upload(f'{prefix}/cameras.json', cams, 'application/json')
        stored = {}
        for name, local in result.files.items():
            target = {'orthophoto': 'orthophoto.tif', 'report': 'report.pdf', 'pointCloud': 'point-cloud.laz',
                      'reconstruction': 'reconstruction.json'}[name]
            ctype = {'tif': 'image/tiff', 'pdf': 'application/pdf', 'laz': 'application/octet-stream', 'json': 'application/json'}[target.rsplit('.', 1)[1]]
            files.upload(f'{prefix}/{target}', local, ctype)
            stored[name] = {'path': f'{prefix}/{target}', 'sizeMB': round(os.path.getsize(local) / 1048576, 1)}
        report(job, 'ready', engine=job['engine'],
               source={'path': f'{prefix}/mesh.zip', 'fileName': 'mesh.zip', 'sizeMB': round(os.path.getsize(mesh_zip) / 1048576, 1)},
               cameras={'path': f'{prefix}/cameras.json', 'count': len(result.cameras['cameras']), 'frame': result.frame} if result.cameras else None,
               quality=result.quality, files=stored, view=result.view)
    except Cancelled:
        report(job, 'failed', error='Cancelled')
    except Exception as e:  # every failure reported on the model so the person sees it
        traceback.print_exc()
        report(job, 'failed', error=str(e)[:300] if isinstance(e, EngineError) else f'The model could not be built: {str(e)[:200]}')
    finally:
        running.pop(job_id, None)
        cancelled.discard(job_id)
        if os.environ.get('KEEP_WORK') != '1':
            shutil.rmtree(work, ignore_errors=True)


def worker():
    while True:
        job = jobs.get()
        try:
            process(job)
        finally:
            jobs.task_done()


threading.Thread(target=worker, daemon=True).start()
