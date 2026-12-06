"""An organisation's own trained detectors (the AI plan, F4a part 2c; services/ai-trainer made them): run on the images
of their capture, each kept loaded (and its files on disk) by its id, at the confidence that did best on validation.

A job's models: [{id, modality, threshold, files: {name: link}}]: the platform sends signed links to the model's files
(model.safetensors, config.json, preprocessor_config.json); its classes are its config's labels (catalogue keys).
"""
import os
import threading
from collections import OrderedDict

import requests
import torch

import detector
import tiles

CACHE = os.environ.get('MODEL_CACHE', '/tmp/trained')
KEEP = int(os.environ.get('TRAINED_KEEP', '3'))         # models kept loaded at once
FILES = ['model.safetensors', 'config.json', 'preprocessor_config.json']
_lock = threading.Lock()
_loaded = OrderedDict()


def _safe(model_id):
    return ''.join(ch for ch in str(model_id) if ch.isalnum() or ch in '-_')[:80]


def load(m):
    """(processor, model) for a model description, fetched once and kept loaded (the least used let go)."""
    from transformers import AutoImageProcessor, AutoModelForObjectDetection
    key = _safe(m['id'])
    if not key:
        raise ValueError('A model without an id')
    with _lock:
        if key in _loaded:
            _loaded.move_to_end(key)
            return _loaded[key]
        folder = os.path.join(CACHE, key)
        os.makedirs(folder, exist_ok=True)
        for name in FILES:
            p = os.path.join(folder, name)
            if not os.path.exists(p):
                url = (m.get('files') or {}).get(name)
                if not url:
                    raise ValueError(f'The model has no {name}')
                r = requests.get(url, timeout=600)
                r.raise_for_status()
                with open(p + '.part', 'wb') as f:
                    f.write(r.content)
                os.replace(p + '.part', p)
        proc = AutoImageProcessor.from_pretrained(folder)
        detector.models()                          # the device is decided with the built-in models (free GPU memory)
        model = AutoModelForObjectDetection.from_pretrained(folder).to(detector.DEVICE).eval()
        _loaded[key] = (proc, model)
        while len(_loaded) > KEEP:
            _loaded.popitem(last=False)
            if detector.DEVICE == 'cuda':
                torch.cuda.empty_cache()
        return _loaded[key]


def boxes(image, m, classes, mask=None):
    """[(class key, confidence, [x0, y0, x1, y1])] in the image's pixels: a large image (an original) tile by tile at full
    resolution, as the trainer showed the model its images (tiles.py)."""
    found = []
    for t in tiles.grid(*image.size):
        if not tiles.worth(mask, t):
            continue
        crop = image if t == (0, 0) + image.size else image.crop(t)
        for k, sc, b in _boxes_one(crop, m, classes):
            found.append((k, sc, [b[0] + t[0], b[1] + t[1], b[2] + t[0], b[3] + t[1]]))
    return tiles.merge(found)


@torch.inference_mode()
def _boxes_one(image, m, classes):
    """[(class key, confidence, [x0, y0, x1, y1])]: the model's boxes at its threshold, for the classes asked for."""
    proc, model = load(m)
    wanted = {c['key']: c for c in classes}
    enc = proc(images=image, return_tensors='pt').to(detector.DEVICE)
    with torch.autocast(detector.DEVICE, dtype=torch.bfloat16, enabled=detector.DEVICE == 'cuda'):
        out = model(pixel_values=enc['pixel_values'])
    out.logits, out.pred_boxes = out.logits.float(), out.pred_boxes.float()
    threshold = float(m.get('threshold') or 0.3)
    res = proc.post_process_object_detection(out, threshold=threshold, target_sizes=[image.size[::-1]])[0]
    labels = model.config.id2label
    found = []
    W, H = image.size
    for score, label, box in zip(res['scores'].tolist(), res['labels'].tolist(), res['boxes'].tolist()):
        key = labels.get(int(label), labels.get(str(label)))
        if key not in wanted:
            continue
        x0, y0, x1, y1 = max(0.0, box[0]), max(0.0, box[1]), min(float(W), box[2]), min(float(H), box[3])
        if x1 - x0 > 1 and y1 - y0 > 1:
            found.append((key, float(score), [x0, y0, x1, y1]))
    # each class's overlapping boxes: the most confident kept
    keep = []
    for f in sorted(found, key=lambda x: -x[1]):
        if not any(k[0] == f[0] and detector._iou(k[2], f[2]) > 0.5 for k in keep):
            keep.append(f)
    return keep


def detect(image, m, classes, with_outlines=True, mask=None):
    image = image.convert('RGB')
    found = boxes(image, m, classes, mask)
    polys = detector.outlines(image, found) if with_outlines else [None] * len(found)
    out = []
    for f, p in zip(found, polys):
        x0, y0, x1, y1 = f[2]
        out.append({'class': f[0], 'confidence': round(f[1], 3), 'shape': 'polygon' if p else 'rectangle',
                    'points': p or [x0, y0, x1, y0, x1, y1, x0, y1]})
    return out
