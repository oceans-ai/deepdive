"""The built-in detector service (the AI plan, F4a), behind the platform's detector contract v1 (docs/AI.md):

  POST /detect   {jobId, model?, classes: [{key, name, prompts?, minConfidence?}], images: [{id, url, width, height, modality}],
                  images[].regions?: [[x, y, ...]] (the asset's components in view, in the pixels of `width`: the rest
                  is masked out; F4a part 2e), images[].fallbackUrl? (the medium copy, when url is the original: a
                  large original is looked at in tiles at full resolution, tiles.py; results in the pixels of `width`),
                  models?: [{id, modality, threshold, files: {name: link}}]  (an organisation's trained models, F4a part 2c:
                  each image looked at by the one for its capture; without, the open-vocabulary first look),
                  background?: [phrase] (what is around the asset: a box matching one best is dropped),
                  visualBackground?: [phrase] (more of it, for visual images only: a solar farm's clean panels),
                  learnedBackground?: {visual?: [phrase], thermal?: [phrase]} (more, learnt from the organisation's
                  reviews: functions/src/ai-calibration.ts), classes[].floors?: {visual?, thermal?} (its floor by capture,
                  learnt likewise; else minConfidence),
                  context?: {assetClass, inspectionId}, callback: {url, token}}   (signed by the platform API)
                 202; the images are worked through in turn and what is found is called back:
                   {jobId, token, status: processing, done, total}            as it goes (every few images)
                   {jobId, token, status: ready, results: [{imageId, detections: [{class, confidence, shape, points}]}],
                    model, version}                                           at the end
                   {jobId, token, status: failed, error}
                 Points are in the image's own pixels (as sent: the platform sends its medium copies).
  POST /jobs/<id>/cancel   (signed) stopped after the image in hand
  GET  /health   {ok, device, model, version, busy}

It reads and writes no records; the platform checks who may run it and writes what it finds as proposals people review.
One job at a time (a GPU, or the CPU, is taken by one).
"""
import io
import queue
import threading
import time
import traceback

import requests
from flask import Flask, jsonify, request
from PIL import Image, ImageOps

import detector
import trained
import regions
from service_auth import signed_by_api

app = Flask(__name__)
jobs = queue.Queue()
cancelled = set()
state = {'busy': None}
MODEL = 'open-vocabulary (OWLv2 base + SAM base)'
VERSION = '1'
MAX_IMAGES = 5000


def report(job, **b):
    cb = job.get('callback') or {}
    try:
        requests.post(cb['url'], json={'jobId': job['jobId'], 'token': cb['token'], **b}, timeout=60)
    except Exception as e:
        print('report failed', e)


def fetch(im):
    """The image AI reads: its original (url) at full resolution, turned upright as its camera said; the medium copy
    (fallbackUrl) when the original can't be opened or isn't the same picture (its shape differs from width x height)."""
    for key in ('url', 'fallbackUrl'):
        if not im.get(key):
            continue
        try:
            r = requests.get(im[key], timeout=300)
            r.raise_for_status()
            img = ImageOps.exif_transpose(Image.open(io.BytesIO(r.content)))
            img.load()
            w, h = img.size
            if key == 'url' and im.get('fallbackUrl') and im.get('width') and im.get('height') \
                    and abs(w / h - im['width'] / im['height']) > 0.01 * im['width'] / im['height']:
                continue
            return img
        except Exception:
            if key == 'fallbackUrl' or not im.get('fallbackUrl'):
                raise
    raise ValueError('The image could not be read')


def run(job):
    results, total = [], len(job['images'])
    report(job, status='processing', done=0, total=total)
    t0 = time.time()
    for i, im in enumerate(job['images']):
        if job['jobId'] in cancelled:
            report(job, status='failed', error='Cancelled'); return
        try:
            img = fetch(im)
            # only the asset's components in view are looked at (F4a part 2e): the rest masked out
            mask = None
            if im.get('regions'):
                mask = regions.mask_of(img.size, im['regions'], im.get('width'))
                img = regions.masked(img, im['regions'], im.get('width'))
            mod = im.get('modality') or 'visual'
            classes = [{**c, 'minConfidence': (c.get('floors') or {}).get(mod, c.get('minConfidence'))}
                       for c in job['classes'] if not c.get('modalities') or mod in c['modalities']]
            own = None
            if job.get('models'):
                # an organisation's trained models: the one for this image's capture (none: the image is not for them)
                own = next((m for m in job['models'] if m.get('modality') == mod), None)
                if not own:
                    results.append({'imageId': im['id'], 'detections': [], 'error': f'No model for {mod} images'})
                    continue
                dets = trained.detect(img, own, job['classes'], mask=mask)
            else:
                bg = list(job.get('background') or []) + (list(job.get('visualBackground') or []) if mod == 'visual' else []) \
                    + list((job.get('learnedBackground') or {}).get(mod) or [])
                dets = detector.detect(img, classes, background=bg, mask=mask) if classes else []
            # in the sent image's pixels when it was sent at another size than said
            w, h = img.size
            if im.get('width') and w and abs(w - im['width']) > 1:
                k = im['width'] / w
                for d in dets:
                    d['points'] = [round(v * k, 1) for v in d['points']]
            results.append({'imageId': im['id'], 'detections': dets, **({'modelId': own['id']} if own else {})})
        except Exception as e:
            traceback.print_exc()
            results.append({'imageId': im['id'], 'detections': [], 'error': str(e)[:200]})
        if (i + 1) % 5 == 0 or i + 1 == total:
            report(job, status='processing', done=i + 1, total=total, secondsPerImage=round((time.time() - t0) / (i + 1), 2))
    report(job, status='ready', results=results, model=MODEL, version=VERSION)


def worker():
    while True:
        job = jobs.get()
        state['busy'] = job['jobId']
        try:
            run(job)
        except Exception as e:
            traceback.print_exc()
            report(job, status='failed', error=f'The detector failed: {str(e)[:200]}')
        finally:
            state['busy'] = None
            cancelled.discard(job['jobId'])


threading.Thread(target=worker, daemon=True).start()


@app.get('/health')
def health():
    return jsonify(ok=True, device=detector.DEVICE, model=MODEL, version=VERSION, busy=state['busy'], waiting=jobs.qsize())


@app.post('/detect')
def detect_job():
    if not signed_by_api(request):
        return jsonify(message='Not signed by the platform'), 403
    b = request.get_json(silent=True) or {}
    imgs, classes, cb = b.get('images') or [], b.get('classes') or [], b.get('callback') or {}
    if not b.get('jobId') or not cb.get('url') or not cb.get('token'):
        return jsonify(message='A job, and where to call back'), 400
    if not imgs or len(imgs) > MAX_IMAGES or not all(i.get('id') and i.get('url') for i in imgs):
        return jsonify(message=f'1 to {MAX_IMAGES} images, each with its id and url'), 400
    if not classes or not all(c.get('key') for c in classes):
        return jsonify(message='The classes to look for, each with its key'), 400
    models = b.get('models') or None
    if models is not None and (not isinstance(models, list) or not all(m.get('id') and m.get('modality') and m.get('files') for m in models)):
        return jsonify(message='Each model with its id, capture and files'), 400
    jobs.put({'jobId': str(b['jobId']), 'images': imgs, 'classes': classes, 'models': models, 'callback': cb,
              'background': [str(p)[:120] for p in (b.get('background') or [])[:24] if isinstance(p, str)],
              'visualBackground': [str(p)[:120] for p in (b.get('visualBackground') or [])[:24] if isinstance(p, str)],
              'learnedBackground': {m: [str(p)[:120] for p in v[:12] if isinstance(p, str)] for m, v in (b.get('learnedBackground') or {}).items()
                                    if m in ('visual', 'thermal') and isinstance(v, list)}})
    return jsonify(accepted=True, waiting=jobs.qsize()), 202


@app.post('/jobs/<job_id>/cancel')
def cancel(job_id):
    if not signed_by_api(request):
        return jsonify(message='Not signed by the platform'), 403
    cancelled.add(job_id)
    return jsonify(ok=True)
