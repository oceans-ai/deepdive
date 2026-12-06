"""Model tiler: turns an uploaded 3D model into something the viewer can stream, and serves it.

  POST /jobs     {jobId, modelId, source: {path}, engine?, options?, engines: [registered], report: {url, token}}
                 tile the model's uploaded source; how it goes is reported to report.url (processing, ready, failed)
  GET  /engines                 the built-in engines (their names: no sign-in needed)
  GET  /tiles/<model>/<version>/<path>   a file of a stored tileset or model (with a tile pass for the model)
  POST /callback/<job>          an external engine reports back (see engines.HttpEngine)
  GET  /healthz

The tiler reads and writes no records: the platform API (functions/src/api/models.ts) checks who may tile or see a
model, sends a job what it needs and writes what is reported to the model's record (tiling, below). Reports carry
the job's own token.

A model record (models/{id}) for this pipeline has:
  source  {path, fileName, sizeMB}           the uploaded file in storage (GLB, a zip of OBJ+MTL+textures,
                                             a .3tz, or a zip of a tileset folder)
  tiling  {status: queued|processing|ready|failed, engine, format: 3dtiles|glb, version, entry, stats, error,
           queuedAt, startedAt, finishedAt}
  upAxis  '+y' | '+z'
  pipeline: 'v2'                             (older models use the Cesium viewer and the cloud tiler)

Jobs run one at a time per instance (tiling large models takes a lot of memory). After the engine, the output is
made light to stream (optimise.py: a coarse first view and compressed tiles); options.optimise=false skips that.
"""
import hmac
import mimetypes
import os
import queue
import shutil
import tempfile
import threading
import time
import traceback
import zipfile

import requests
from flask import Flask, Response, jsonify, request
from flask_cors import CORS
from access import Denied, require_pass
from service_auth import signed_by_api
import files
from engines import ENGINES, EngineError, HttpEngine, choose_engine
from optimise import optimise_glb, optimise_tileset
import tilestore

app = Flask(__name__)
CORS(app)
jobs = queue.Queue()
DEFAULT_ENGINE = os.environ.get('DEFAULT_TILING_ENGINE', 'obj2tiles')
PUBLIC_URL = os.environ.get('PUBLIC_URL', 'http://localhost:5012').rstrip('/')
mimetypes.add_type('model/gltf-binary', '.glb')
mimetypes.add_type('application/octet-stream', '.b3dm')
mimetypes.add_type('application/octet-stream', '.pnts')
mimetypes.add_type('application/octet-stream', '.subtree')


external = {}      # jobId -> the job, while an external engine has it (its callback is checked against it)


def report(job, status, **fields):
    """Tells the platform API how a job is going (it writes the model's tiling record); tried a few times."""
    rep = job.get('report') or {}
    if not rep.get('url'):
        return
    for attempt in range(4):
        try:
            r = requests.post(rep['url'], json={'jobId': job['jobId'], 'token': rep.get('token'), 'status': status, **fields}, timeout=30)
            if r.status_code < 500:
                if r.status_code >= 400:
                    print('report refused', job['jobId'], r.status_code, r.text[:200])
                return
        except Exception as e:
            print('report not sent', job['jobId'], e)
        time.sleep(2 * (attempt + 1))


def http_engines(job):
    return {f"http:{e['id']}": HttpEngine(e) for e in job.get('engines') or [] if e.get('id') and e.get('url')}


@app.errorhandler(Denied)
def denied(e):
    return jsonify({'message': str(e)}), e.status


@app.get('/healthz')
def healthz():
    return {'ok': True, 'queued': jobs.qsize()}


@app.get('/engines')
def engines():
    return jsonify({'default': DEFAULT_ENGINE, 'engines': [{'id': e.name, 'title': e.title} for e in ENGINES.values()]})


@app.post('/jobs')
def create_job():
    if not signed_by_api(request):                   # it trusts the job's paths and report address: the API's only
        raise Denied(403, 'Only the platform API may start jobs')
    body = request.get_json(force=True) or {}
    job_id, model_id = str(body.get('jobId') or ''), str(body.get('modelId') or '')
    source = body.get('source') or {}
    if not job_id or not model_id or not source.get('path'):
        return jsonify({'message': 'A job, its model and the uploaded file are required'}), 400
    job = {'jobId': job_id, 'modelId': model_id, 'source': source, 'engine': body.get('engine') or 'auto',
           'options': {k: v for k, v in (body.get('options') if isinstance(body.get('options'), dict) else {}).items() if k == 'optimise' and isinstance(v, bool)}, 'engines': body.get('engines') or [], 'report': body.get('report') or {}}
    if job['engine'] != 'auto' and job['engine'] not in ENGINES and job['engine'] not in http_engines(job):
        return jsonify({'message': 'Unknown engine'}), 400
    jobs.put(job)
    return jsonify({'jobId': job_id, 'queued': jobs.qsize()})


def safe_extract(archive, target):
    """Unzip, refusing entries that would land outside the target folder."""
    with zipfile.ZipFile(archive) as z:
        for member in z.infolist():
            dest = os.path.realpath(os.path.join(target, member.filename))
            if not dest.startswith(os.path.realpath(target) + os.sep) and dest != os.path.realpath(target):
                raise EngineError('The zip contains unsafe paths')
        z.extractall(target)


def process(job):
    model_id, job_id = job['modelId'], job['jobId']
    work = tempfile.mkdtemp(prefix=f'tile-{model_id}-')
    try:
        report(job, 'processing')                       # (a job replaced meanwhile: the API ignores its reports)
        source = job['source']
        src_dir, out_dir = os.path.join(work, 'source'), os.path.join(work, 'out')
        os.makedirs(src_dir); os.makedirs(out_dir)
        local = os.path.join(src_dir, os.path.basename(source['path']))
        files.download(source['path'], local)
        if local.lower().endswith('.zip'):
            safe_extract(local, src_dir)
            os.remove(local)
        engine_name = choose_engine(src_dir, job['engine'], DEFAULT_ENGINE)
        if engine_name.startswith('http:'):
            start_external(http_engines(job)[engine_name], job, engine_name)
            return
        result = ENGINES[engine_name].run(src_dir, out_dir, job['options'])
        if job['options'].get('optimise', True) and engine_name != 'pretiled':
            try:
                extra = optimise_tileset(out_dir, result.entry) if result.format == '3dtiles' else optimise_glb(out_dir, result.entry)
                result.stats.update(extra)
            except Exception as e:  # the engine's output is still usable as it is
                traceback.print_exc()
                result.stats['optimiseError'] = str(e)[:200]
        version = time.strftime('%Y%m%d%H%M%S') + '-' + job_id[:6]
        archive = os.path.join(work, 'tileset.3tz')
        tilestore.pack(out_dir, archive)
        tilestore.upload_archive(archive, model_id, version)
        report(job, 'ready', engine=engine_name, format=result.format, version=version, entry=result.entry,
               stats={**result.stats, 'archiveMB': round(os.path.getsize(archive) / 1048576, 1)})
    except Exception as e:  # report every failure on the model so the person sees it
        traceback.print_exc()
        report(job, 'failed', error=str(e)[:300])
    finally:
        shutil.rmtree(work, ignore_errors=True)


def start_external(engine, job, engine_name):
    """Hand the job to an external engine; it reports back to /callback/<job>."""
    source_path = job['source']['path']
    source_url = files.read_link(source_path, 6 * 3600)
    resp = requests.post(engine.config['url'], timeout=30, headers={'X-Engine-Secret': engine.config.get('secret', '')}, json={
        'jobId': job['jobId'], 'modelId': job['modelId'], 'sourceUrl': source_url, 'sourceFormat': os.path.splitext(source_path)[1][1:],
        'options': job['options'], 'callbackUrl': f"{PUBLIC_URL}/callback/{job['jobId']}"})
    resp.raise_for_status()
    external[job['jobId']] = {**job, 'engineName': engine_name}
    report(job, 'processing', engine=engine_name, external=True)


@app.post('/callback/<job_id>')
def callback(job_id):
    body = request.get_json(force=True) or {}
    job = external.get(job_id)
    if not job:
        return jsonify({'message': 'Unknown job'}), 404
    model_id = job['modelId']
    engine = http_engines(job).get(job['engineName'])
    # the engine's secret compared in constant time (security review A12)
    if not engine or not engine.config.get('secret') or not hmac.compare_digest(str(request.headers.get('X-Engine-Secret') or ''), str(engine.config.get('secret'))):
        return jsonify({'message': 'Not allowed'}), 403
    # its result only from the engine's own host (the address the platform checked when it was registered), never
    # redirected elsewhere: the tiler never fetches an address an outside party chooses
    from urllib.parse import urlparse
    got, own = urlparse(str(body.get('resultUrl') or '')), urlparse(str(engine.config.get('url') or ''))
    if body.get('status') == 'ready' and (got.scheme not in ('https', own.scheme) or not got.hostname or got.hostname != own.hostname):
        return jsonify({'message': "resultUrl: on the engine's own host"}), 400
    external.pop(job_id, None)
    if body.get('status') != 'ready':
        report(job, 'failed', error=str(body.get('error') or 'The engine reported a failure')[:300])
        return {'ok': True}
    work = tempfile.mkdtemp(prefix=f'cb-{model_id}-')
    try:
        local = os.path.join(work, 'result.zip')
        cap = int(os.environ.get('TILER_RESULT_MAX_BYTES', 20 * 1024 ** 3))
        with requests.get(body['resultUrl'], stream=True, timeout=600, allow_redirects=False) as r:
            r.raise_for_status()
            n = 0
            with open(local, 'wb') as f:
                for chunk in r.iter_content(1024 * 1024):
                    n += len(chunk)
                    if n > cap:
                        raise ValueError('the result is larger than this installation takes')
                    f.write(chunk)
        out = os.path.join(work, 'out'); os.makedirs(out)
        safe_extract(local, out)
        checked = os.path.join(work, 'checked'); os.makedirs(checked)
        result = ENGINES['pretiled'].run(out, checked, {})
        version = time.strftime('%Y%m%d%H%M%S') + '-' + job_id[:6]
        archive = os.path.join(work, 'tileset.3tz')
        tilestore.pack(checked, archive)
        tilestore.upload_archive(archive, model_id, version)
        report(job, 'ready', format=result.format, version=version, entry=result.entry, stats=result.stats)
        return {'ok': True}
    except Exception as e:
        report(job, 'failed', error=str(e)[:300])
        return jsonify({'message': 'Could not take the result'}), 400
    finally:
        shutil.rmtree(work, ignore_errors=True)


@app.get('/tiles/<model_id>/<version>/<path:name>')
def tile(model_id, version, name):
    require_pass(request, model_id)
    data = tilestore.read_entry(model_id, version, name)
    if data is None:
        return jsonify({'message': 'Not found'}), 404
    # only a tileset's own kinds of file are served as themselves: anything else an uploaded archive held (an .html, an
    # .svg) goes as a download, never run on the app's address (the security review of 2026-11-30, A5)
    ext = name.rsplit('.', 1)[-1].lower() if '.' in name else ''
    kind = TILE_TYPES.get(ext)
    # a version never changes, so the browser may keep it (private: it needs the person's access)
    # Timing-Allow-Origin lets the viewer count downloaded bytes (its statistics panel) across origins
    headers = {'Cache-Control': 'private, max-age=86400', 'Timing-Allow-Origin': '*', 'X-Content-Type-Options': 'nosniff',
               'Content-Security-Policy': "sandbox; default-src 'none'"}
    if not kind:
        kind = 'application/octet-stream'
        headers['Content-Disposition'] = 'attachment'
    return Response(data, mimetype=kind, headers=headers)


# what a tileset holds: 3D Tiles (tileset and subtree json, b3dm, i3dm, pnts, cmpt, glTF, its buffers and textures)
TILE_TYPES = {'json': 'application/json', 'b3dm': 'application/octet-stream', 'i3dm': 'application/octet-stream', 'pnts': 'application/octet-stream',
              'cmpt': 'application/octet-stream', 'subtree': 'application/octet-stream', 'glb': 'model/gltf-binary', 'gltf': 'model/gltf+json',
              'bin': 'application/octet-stream', 'png': 'image/png', 'jpg': 'image/jpeg', 'jpeg': 'image/jpeg', 'webp': 'image/webp',
              'ktx2': 'image/ktx2', 'basis': 'application/octet-stream', 'drc': 'application/octet-stream'}


def worker():
    while True:
        job = jobs.get()
        try:
            process(job)
        finally:
            jobs.task_done()


threading.Thread(target=worker, daemon=True).start()

if __name__ == '__main__':
    app.run(host='0.0.0.0', port=int(os.environ.get('PORT', 5012)), threaded=True)
