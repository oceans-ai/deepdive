"""The checker (relearning step 3, docs/AI.md "Relearning: find, then check"): for each candidate a scan or the
built-in AI found, on its crop, is it real, and if so what is it. Learnt from an organisation's review decisions on
exactly those candidates (confirmed or reclassified: real, as that class; marked wrong: not), so it needs far fewer
examples than a detector: the candidate already says where to look.

  crop      thermal: from the temperature map, as degrees above the image's reference (-5 to +25 K, grey), the box
            and its surroundings (three times its size, at least 48 px of the map); visual: from the original, twice the
            box, at least 64 px
  features  DINOv2-small's description of the crop (its class token and mean patch, 768 numbers) and what the scan
            measured (ΔT, size, pattern, how many images saw it and found it, how far out its best view was, the AI's
            confidence), standardised
  model     a softmax regression over "not a defect" and the classes seen as real (class-balanced, L2), scored by
            5-fold cross-validation before the final fit on all; stored as plain numbers (checker.npz: no code)

  train(job)  {examples: [{id, crop source, box, features, label, weight}], classes} -> {files, metrics}
  check(job)  {model: url, items: [{id, crop source, box, features}]} -> {results: {id: {real, classKey, probs}}}
"""
import io
import os

import numpy as np
import requests
import torch
from PIL import Image, ImageOps

DEVICE = 'cuda' if torch.cuda.is_available() else 'cpu'
BACKBONE = os.environ.get('CHECK_BACKBONE', 'facebook/dinov2-small')
NOT = '__not__'
PATTERNS = ['cell', 'substring', 'module', 'string', 'abnormality', 'component']
_m = {}


def backbone():
    if 'model' not in _m:
        from transformers import AutoImageProcessor, AutoModel
        _m['proc'] = AutoImageProcessor.from_pretrained(BACKBONE)
        global DEVICE
        DEVICE = 'cpu'
        if torch.cuda.is_available():
            try:
                DEVICE = 'cuda' if torch.cuda.mem_get_info()[0] / 2 ** 30 >= 1.5 else 'cpu'    # room left on the GPU, else the processor
            except Exception:
                DEVICE = 'cpu'
        _m['model'] = AutoModel.from_pretrained(BACKBONE).to(DEVICE).eval()
    return _m['proc'], _m['model']


def _get(url):
    r = requests.get(url, timeout=120)
    r.raise_for_status()
    return r.content


_cache = {}
CACHE = 8              # pictures kept decoded at once: a drone photo is some 60 MB decoded (the trainer has a few GB)
KEEP = 448             # a crop kept at most this size: DINOv2 reads 224 px


def _source(it):
    """The picture a candidate is cut from: a temperature map (degrees above its reference) or a photo, cached per job."""
    key = it.get('mapUrl') or it.get('imageUrl')
    if key in _cache:
        return _cache[key]
    if it.get('mapUrl'):
        a = np.frombuffer(_get(it['mapUrl']), dtype='<i2').reshape(int(it['mapHeight']), int(it['mapWidth'])).astype(np.float32)
        a[a == -32768] = np.nan
        src = ('map', a / 100.0)
    else:
        src = ('photo', ImageOps.exif_transpose(Image.open(io.BytesIO(_get(it['imageUrl'])))).convert('RGB'))
    if len(_cache) >= CACHE:
        _cache.clear()
    _cache[key] = src
    return src


def crop(it):
    """The candidate and its surroundings, as an RGB picture."""
    kind, src = _source(it)
    x0, y0, x1, y1 = [float(v) for v in it['box']]               # in the pixels of (width, height): the medium copy's
    if kind == 'map':
        h, w = src.shape
        kx, ky = w / float(it['width']), h / float(it['height'])
        bx0, by0, bx1, by1 = x0 * kx, y0 * ky, x1 * kx, y1 * ky
        side = max(3 * max(bx1 - bx0, by1 - by0), 48)
        cx, cy = (bx0 + bx1) / 2, (by0 + by1) / 2
        X0, Y0 = int(max(0, cx - side / 2)), int(max(0, cy - side / 2))
        X1, Y1 = int(min(w, cx + side / 2)), int(min(h, cy + side / 2))
        part = src[Y0:Y1, X0:X1]
        ref = float(it.get('reference')) if it.get('reference') is not None else float(np.nanmedian(src))
        g = np.clip((np.nan_to_num(part - ref, nan=0.0) + 5) / 30.0, 0, 1)
        return Image.fromarray((g * 255).astype(np.uint8)).convert('RGB')
    w, h = src.size
    kx, ky = w / float(it['width']), h / float(it['height'])
    bx0, by0, bx1, by1 = x0 * kx, y0 * ky, x1 * kx, y1 * ky
    side = max(2 * max(bx1 - bx0, by1 - by0), 64)
    cx, cy = (bx0 + bx1) / 2, (by0 + by1) / 2
    part = src.crop((int(max(0, cx - side / 2)), int(max(0, cy - side / 2)), int(min(w, cx + side / 2)), int(min(h, cy + side / 2))))
    part.thumbnail((KEEP, KEEP))      # a copy of its own, small: not the decoded photo
    return part


@torch.inference_mode()
def embed(images, batch=32):
    proc, model = backbone()
    out = []
    for i in range(0, len(images), batch):
        inp = proc(images=images[i:i + batch], return_tensors='pt').to(DEVICE)
        hs = model(**inp).last_hidden_state
        out.append(torch.cat([hs[:, 0], hs[:, 1:].mean(1)], 1).float().cpu().numpy())
    return np.concatenate(out) if out else np.zeros((0, 768), np.float32)


def measured(f):
    """What the scan (or the AI) measured of a candidate, as numbers."""
    f = f or {}
    pat = [1.0 if f.get('pattern') == p else 0.0 for p in PATTERNS]
    return [float(f.get('deltaT') or 0) / 10.0, np.log1p(float(f.get('areaPx') or 0)) / 5.0, float(f.get('view') or 0),
            np.log1p(float(f.get('seen') or 0)), np.log1p(float(f.get('confirmed') or 0)), 1.0 if f.get('edgeOnly') else 0.0,
            float(f.get('confidence') if f.get('confidence') is not None else -1.0), 1.0 if f.get('origin') == 'ai' else 0.0] + pat


def _features(items, progress=None):
    # cut picture by picture (each decoded once, few kept at a time), in the items' order again after
    order = sorted(range(len(items)), key=lambda i: str(items[i].get('mapUrl') or items[i].get('imageUrl') or ''))
    crops = [None] * len(items)
    for n, i in enumerate(order):
        crops[i] = crop(items[i])
        if progress and n % 50 == 0:
            progress(stage='cropping', done=n, total=len(items))
    _cache.clear()
    e = embed(crops)
    m = np.array([measured(it.get('features')) for it in items], np.float32).reshape(len(items), -1)
    return np.concatenate([e, m], 1)


def _fit(X, y, w, k, steps=300, l2=1e-2):
    Xt, yt, wt = torch.tensor(X), torch.tensor(y), torch.tensor(w)
    W = torch.zeros(X.shape[1], k, requires_grad=True)
    b = torch.zeros(k, requires_grad=True)
    opt = torch.optim.LBFGS([W, b], lr=0.5, max_iter=steps, line_search_fn='strong_wolfe')

    def closure():
        opt.zero_grad()
        loss = (torch.nn.functional.cross_entropy(Xt @ W + b, yt, reduction='none') * wt).sum() / wt.sum() + l2 * (W ** 2).sum()
        loss.backward()
        return loss
    opt.step(closure)
    return W.detach().numpy(), b.detach().numpy()


def _probs(X, W, b):
    z = X @ W + b
    z = z - z.max(1, keepdims=True)
    p = np.exp(z)
    return p / p.sum(1, keepdims=True)


def train(job, progress=None):
    ex = job['examples']
    classes = [NOT] + sorted({e['label'] for e in ex if e['label'] != NOT})
    idx = {c: i for i, c in enumerate(classes)}
    X = _features(ex, progress)
    mean, std = X.mean(0), X.std(0) + 1e-6
    Xs = ((X - mean) / std).astype(np.float32)
    y = np.array([idx[e['label']] for e in ex])
    counts = np.bincount(y, minlength=len(classes)).astype(np.float32)
    w = np.array([float(e.get('weight') or 1) / counts[c] for e, c in zip(ex, y)], np.float32)   # each class counts alike
    # 5-fold cross-validation (by example, folds keeping each class's share)
    rng = np.random.default_rng(0)
    fold = np.zeros(len(y), int)
    for c in range(len(classes)):
        ids = np.where(y == c)[0]
        rng.shuffle(ids)
        fold[ids] = np.arange(len(ids)) % 5
    pred = np.zeros(len(y), int)
    real_p = np.zeros(len(y))
    for f in range(5):
        tr, te = fold != f, fold == f
        if not te.any() or len(set(y[tr])) < 2:
            continue
        W, b = _fit(Xs[tr], y[tr], w[tr], len(classes))
        p = _probs(Xs[te], W, b)
        pred[te], real_p[te] = p.argmax(1), 1 - p[:, 0]
    if progress:
        progress(stage='fitting')
    W, b = _fit(Xs, y, w, len(classes))
    real, said = y != 0, real_p >= 0.5
    tp = int((real & said).sum())
    metrics = {'examples': int(len(y)), 'real': int(real.sum()), 'notReal': int((~real).sum()),
               'accuracy': round(float((pred == y).mean()), 3),
               'realRecall': round(tp / max(1, int(real.sum())), 3), 'realPrecision': round(tp / max(1, int(said.sum())), 3),
               'notRecall': round(int((~real & ~said).sum()) / max(1, int((~real).sum())), 3),
               'byClass': {c: int(counts[i]) for i, c in enumerate(classes)}, 'backbone': BACKBONE, 'device': DEVICE}
    buf = io.BytesIO()
    np.savez(buf, W=W.astype(np.float32), b=b.astype(np.float32), mean=mean.astype(np.float32), std=std.astype(np.float32),
             classes=np.array(classes), backbone=np.array(BACKBONE))
    up = job['upload']
    r = requests.put(up['url'], data=buf.getvalue(), headers={'Content-Type': up.get('contentType') or 'application/octet-stream'}, timeout=120)
    r.raise_for_status()
    _cache.clear()
    return {'metrics': metrics, 'bytes': len(buf.getvalue()), 'classes': classes}


def check(job):
    z = np.load(io.BytesIO(_get(job['model'])), allow_pickle=False)
    classes = [str(c) for c in z['classes']]
    items = job['items']
    X = (_features(items) - z['mean']) / z['std']
    p = _probs(X.astype(np.float32), z['W'], z['b'])
    out = {}
    for it, row in zip(items, p):
        k = int(np.argmax(row[1:])) + 1 if len(classes) > 1 else 0
        out[it['id']] = {'real': round(float(1 - row[0]), 3), 'classKey': classes[k] if k else None,
                         'probs': {c: round(float(v), 3) for c, v in zip(classes, row)}}
    _cache.clear()
    return {'results': out}
