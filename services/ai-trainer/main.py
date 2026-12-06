"""The built-in trainer (the AI plan, F4a part 2b; docs/AI.md): a detector fine-tuned on an organisation's training set.

  POST /train   {jobId, family, classes: [{key, name}], images: [{id, url, width, height, split, annotations: [{class,
                 bbox: [x, y, w, h], weight}]}], params?: {epochs, batch, imageSize, lr, patience},
                 init?: {fileName: url} (the family's previous model, to start from), upload: {fileName: {url,
                 contentType}} (where the model goes), callback: {url, token}}   (signed by the platform API)
                202; trained in turn, and reported back:
                  {jobId, token, status: processing, stage: fetching|training, done?, total?, epoch?, epochs?, loss?,
                   valMap50?, best?, bestEpoch?}
                  {jobId, token, status: ready, metrics, files: {name: bytes}, model, version}
                  {jobId, token, status: failed, error}
  POST /evaluate {jobId, classes, images (as for /train, with their annotations), model: {fileName: url}, threshold?,
                 callback}: a model scored on these images (F4a part 2c: the model in use on a candidate's test images);
                 reported back as {status: ready, evaluation: {map50, perClass, at: {threshold, precision, recall, f1}}}
  POST /check/train {examples: [{id, mapUrl+mapWidth+mapHeight+reference | imageUrl, width, height, box: [x0, y0, x1,
                 y1], features, label ('__not__' or a class key), weight}], upload: {url, contentType}}: the checker
                 (checker.py, relearning step 3) learnt from review decisions on candidates; answered when done:
                 {metrics, bytes, classes}
  POST /check/run {model: url, items: [{id, crop source, width, height, box, features}]}: candidates checked:
                 {results: {id: {real, classKey, probs}}}
  POST /jobs/<id>/cancel   (signed) stopped after the epoch in hand
  GET  /health   {ok, device, baseModel, busy, waiting}

It reads and writes no records and holds no storage keys: images come by signed links and the model goes to the
upload links it is given. One job at a time (a GPU is taken by one).
"""
import queue
import threading
import traceback

import requests
from flask import Flask, jsonify, request

import checker
import trainer
from service_auth import signed_by_api

app = Flask(__name__)
jobs = queue.Queue()
cancelled = set()
state = {'busy': None}
MODEL = 'RF-DETR medium (fine-tuned)'
VERSION = '1'
MAX_IMAGES = 50000


def report(job, **b):
    cb = job.get('callback') or {}
    try:
        requests.post(cb['url'], json={'jobId': job['jobId'], 'token': cb['token'], **b}, timeout=60)
    except Exception as e:
        print('report failed', e)


def worker():
    while True:
        job = jobs.get()
        state['busy'] = job['jobId']
        try:
            report(job, status='processing', stage='starting')
            work = trainer.evaluate if job.get('kind') == 'evaluate' else trainer.train
            out = work(job, lambda **p: report(job, status='processing', **p), lambda: job['jobId'] in cancelled)
            report(job, status='ready', model=MODEL, version=VERSION, **out)
        except InterruptedError:
            report(job, status='failed', error='Cancelled')
        except Exception as e:
            traceback.print_exc()
            report(job, status='failed', error=f'Training failed: {str(e)[:300]}')
        finally:
            state['busy'] = None
            cancelled.discard(job['jobId'])
            try:
                import torch
                torch.cuda.empty_cache()
            except Exception:
                pass


threading.Thread(target=worker, daemon=True).start()


@app.get('/health')
def health():
    return jsonify(ok=True, device=trainer.DEVICE, baseModel=trainer.BASE, busy=state['busy'], waiting=jobs.qsize())


@app.post('/train')
def train_job():
    if not signed_by_api(request):
        return jsonify(message='Not signed by the platform'), 403
    b = request.get_json(silent=True) or {}
    imgs, classes, cb = b.get('images') or [], b.get('classes') or [], b.get('callback') or {}
    if not b.get('jobId') or not cb.get('url') or not cb.get('token'):
        return jsonify(message='A job, and where to call back'), 400
    if not imgs or len(imgs) > MAX_IMAGES or not all(i.get('id') and i.get('url') for i in imgs):
        return jsonify(message=f'1 to {MAX_IMAGES} images, each with its id and url'), 400
    if not classes or not all(c.get('key') for c in classes):
        return jsonify(message='The classes, each with its key'), 400
    if not b.get('upload'):
        return jsonify(message='Where the model goes (upload links)'), 400
    jobs.put({'jobId': str(b['jobId']), 'images': imgs, 'classes': classes, 'params': b.get('params') or {}, 'init': b.get('init') or None,
              'upload': b['upload'], 'callback': cb})
    return jsonify(accepted=True, waiting=jobs.qsize()), 202


@app.post('/evaluate')
def evaluate_job():
    if not signed_by_api(request):
        return jsonify(message='Not signed by the platform'), 403
    b = request.get_json(silent=True) or {}
    imgs, classes, cb = b.get('images') or [], b.get('classes') or [], b.get('callback') or {}
    if not b.get('jobId') or not cb.get('url') or not cb.get('token'):
        return jsonify(message='A job, and where to call back'), 400
    if not imgs or len(imgs) > MAX_IMAGES or not all(i.get('id') and i.get('url') for i in imgs):
        return jsonify(message=f'1 to {MAX_IMAGES} images, each with its id and url'), 400
    if not classes or not all(c.get('key') for c in classes):
        return jsonify(message='The classes, each with its key'), 400
    if not b.get('model'):
        return jsonify(message='The model to score (its files)'), 400
    jobs.put({'jobId': str(b['jobId']), 'kind': 'evaluate', 'images': imgs, 'classes': classes, 'model': b['model'],
              'threshold': b.get('threshold'), 'callback': cb})
    return jsonify(accepted=True, waiting=jobs.qsize()), 202


check_lock = threading.Lock()


@app.post('/check/train')
def check_train():
    if not signed_by_api(request):
        return jsonify(message='Not signed by the platform'), 403
    b = request.get_json(silent=True) or {}
    ex = b.get('examples') or []
    if not ex or len(ex) > 20000 or not all(e.get('id') and e.get('box') and e.get('label') and (e.get('mapUrl') or e.get('imageUrl')) for e in ex):
        return jsonify(message='1 to 20,000 examples, each with its id, box, label and what to cut it from'), 400
    if not b.get('upload', {}).get('url'):
        return jsonify(message='Where the checker goes (upload link)'), 400
    try:
        with check_lock:
            return jsonify(checker.train(b))
    except Exception as e:
        traceback.print_exc()
        return jsonify(message=f'The checker could not be learnt ({e.__class__.__name__})'), 422


@app.post('/check/run')
def check_run():
    if not signed_by_api(request):
        return jsonify(message='Not signed by the platform'), 403
    b = request.get_json(silent=True) or {}
    items = b.get('items') or []
    if not b.get('model') or not items or len(items) > 2000:
        return jsonify(message='The checker (its link) and 1 to 2,000 candidates'), 400
    try:
        with check_lock:
            return jsonify(checker.check(b))
    except Exception as e:
        traceback.print_exc()
        return jsonify(message=f'The candidates could not be checked ({e.__class__.__name__})'), 422


@app.post('/jobs/<job_id>/cancel')
def cancel(job_id):
    if not signed_by_api(request):
        return jsonify(message='Not signed by the platform'), 403
    cancelled.add(job_id)
    return jsonify(ok=True)
