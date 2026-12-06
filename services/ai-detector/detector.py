"""Open-vocabulary detection (the AI plan, F4a): defects found by name, with no training of our own.

  OWLv2 (base, Google; Apache-2.0)            boxes for phrases ("dirt on a solar panel", "a bright hot spot")
  Segment Anything (base, Meta; Apache-2.0)   each box's outline (its largest region, simplified)

Neither comes from a party a sovereignty-minded customer would object to (docs/AI.md, "Where the models come from");
Grounding DINO (IDEA Research, China) was the first look until 2026-11-18.

detect(image, classes) -> [{class, confidence, shape: 'polygon', points: [x, y, ...]}] in the image's own pixels.

classes: [{key, prompts: [phrase...], minConfidence?, maxArea?}]: all classes' phrases go to the model together (OWLv2 scores
each box against every phrase: a box is the class of the phrase it matched best). Overlapping boxes of one class keep the most
confident (IoU 0.5). background: phrases for what is around the asset; a box matching one of them best is dropped.
It is a first look: what it proposes, reviewers confirm or correct, and that is what the trained
models later learn from.
"""
import os
import threading

import numpy as np
import torch
from PIL import Image

import tiles

OWL = os.environ.get('OWL_MODEL', 'google/owlv2-base-patch16-ensemble')
SAM = os.environ.get('SAM_MODEL', 'facebook/sam-vit-base')
DEVICE = 'cuda' if torch.cuda.is_available() else 'cpu'
# the GPU memory the detector needs (GB): with less free when it loads (the language model has the card: a model that
# fits only on its own), it runs on the processor instead (slower), rather than failing
NEED_GB = float(os.environ.get('DETECTOR_GPU_GB', '3'))


def pick_device(need_gb):
    """cuda when a GPU has need_gb free now, else cpu."""
    if not torch.cuda.is_available():
        return 'cpu'
    try:
        free, _total = torch.cuda.mem_get_info()
    except Exception:
        return 'cpu'
    return 'cuda' if free / 2 ** 30 >= need_gb else 'cpu'
BOX_THRESHOLD = float(os.environ.get('BOX_THRESHOLD', '0.10'))   # OWLv2's scores run lower than Grounding DINO's
MAX_PHRASES = 48                      # phrases per call

_lock = threading.Lock()
_models = {}


def models():
    with _lock:
        if not _models:
            global DEVICE
            DEVICE = pick_device(NEED_GB)          # decided when the models load: the GPU's free memory then
            from transformers import Owlv2ForObjectDetection, Owlv2Processor, SamModel, SamProcessor
            _models['dp'] = Owlv2Processor.from_pretrained(OWL)
            dm, sm = Owlv2ForObjectDetection.from_pretrained(OWL), SamModel.from_pretrained(SAM)
            try:
                dm, sm = dm.to(DEVICE), sm.to(DEVICE)
            except torch.cuda.OutOfMemoryError:
                # the GPU filled up meanwhile (a free-memory reading isn't always right, under WSL for one): the processor
                DEVICE = 'cpu'
                torch.cuda.empty_cache()
                dm, sm = dm.to('cpu'), sm.to('cpu')
            _models['dm'] = dm.eval()
            _models['sp'] = SamProcessor.from_pretrained(SAM)
            _models['sm'] = sm.eval()
        return _models


def _iou(a, b):
    ix = max(0.0, min(a[2], b[2]) - max(a[0], b[0])); iy = max(0.0, min(a[3], b[3]) - max(a[1], b[1]))
    inter = ix * iy
    u = (a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - inter
    return inter / u if u > 0 else 0.0


def boxes(image, classes, background=(), mask=None):
    """[(class key, confidence, [x0, y0, x1, y1])] for the classes' phrases, in the image's pixels: a large image (an
    original) looked at tile by tile at full resolution (tiles.py), tiles with none of the asset in view (mask) skipped."""
    found = []
    for t in tiles.grid(*image.size):
        if not tiles.worth(mask, t):
            continue
        crop = image if t == (0, 0) + image.size else image.crop(t)
        for k, sc, b in _boxes_one(crop, classes, background):
            found.append((k, sc, [b[0] + t[0], b[1] + t[1], b[2] + t[0], b[3] + t[1]]))
    return tiles.merge(found)


@torch.inference_mode()
def _boxes_one(image, classes, background=()):
    """[(class key, confidence, [x0, y0, x1, y1])] for the classes' phrases, in one image (or tile) as given.

    background: phrases for what is around the asset (shadow, grass, sky), sent with every chunk of the classes'
    phrases: a box takes the phrase it matches best, and one that matches a background phrase best is dropped."""
    m = models()
    phrases = [(c['key'], p.strip().lower().rstrip('.')) for c in classes for p in (c.get('prompts') or [c.get('name') or c['key']]) if p and p.strip()]
    bg = [(None, p.strip().lower().rstrip('.')) for p in (background or []) if isinstance(p, str) and p.strip()][:MAX_PHRASES // 2]
    per = MAX_PHRASES - len(bg)
    found = []
    for i in range(0, len(phrases), per):
        chunk = phrases[i:i + per] + bg
        inputs = m['dp'](text=[[p for _, p in chunk]], images=image, return_tensors='pt').to(DEVICE)
        out = m['dm'](**inputs)
        # OWLv2 pads the image to a square (at its bottom and right): its boxes are in that square's pixels
        side = max(image.size)
        res = m['dp'].post_process_grounded_object_detection(out, threshold=BOX_THRESHOLD, target_sizes=[(side, side)])[0]
        W, H = image.size
        for score, label, box in zip(res['scores'].tolist(), res['labels'].tolist(), res['boxes'].tolist()):
            x0, y0, x1, y1 = max(0.0, box[0]), max(0.0, box[1]), min(float(W), box[2]), min(float(H), box[3])
            if x1 - x0 > 1 and y1 - y0 > 1 and chunk[int(label)][0] is not None:
                found.append((chunk[int(label)][0], float(score), [x0, y0, x1, y1]))
    # each class's overlapping boxes: the most confident kept; a box larger than its class can be (a share of the
    # image or tile looked at: a defect is a small part of what is seen, while the open-vocabulary model readily boxes a
    # whole roof or a blade's tip) dropped
    keep = []
    area = float(image.size[0] * image.size[1]) or 1.0
    for f in sorted(found, key=lambda x: -x[1]):
        c = next((c for c in classes if c['key'] == f[0]), {})
        if f[1] < float(c.get('minConfidence') or 0):
            continue
        b = f[2]
        if (b[2] - b[0]) * (b[3] - b[1]) / area > float(c.get('maxArea') or 0.5):
            continue
        if not any(k[0] == f[0] and _iou(k[2], f[2]) > 0.5 for k in keep):
            keep.append(f)
    return keep


def outlines(image, found):
    """Each box's outline (Segment Anything, the box as its prompt): polygon points, else the box. On a large image (an
    original) each box is outlined in a window around it, at full resolution: Segment Anything reads 1,024 px."""
    if max(image.size) <= tiles.TILE * 1.25:
        return _outlines_one(image, found)
    W, H = image.size
    out = []
    for f in found:
        x0, y0, x1, y1 = f[2]
        m = max(x1 - x0, y1 - y0, 256)
        win = (int(max(0, x0 - m)), int(max(0, y0 - m)), int(min(W, x1 + m)), int(min(H, y1 + m)))
        local = (f[0], f[1], [x0 - win[0], y0 - win[1], x1 - win[0], y1 - win[1]])
        p = _outlines_one(image.crop(win), [local])[0]
        out.append([round(v + (win[0] if i % 2 == 0 else win[1]), 1) for i, v in enumerate(p)])
    return out


@torch.inference_mode()
def _outlines_one(image, found):
    if not found:
        return []
    import cv2
    m = models()
    inputs = m['sp'](image, input_boxes=[[f[2] for f in found]], return_tensors='pt').to(DEVICE)
    out = m['sm'](**inputs, multimask_output=False)
    masks = m['sp'].image_processor.post_process_masks(out.pred_masks.cpu(), inputs['original_sizes'].cpu(), inputs['reshaped_input_sizes'].cpu())[0]
    polys = []
    for i, f in enumerate(found):
        x0, y0, x1, y1 = f[2]
        box = [x0, y0, x1, y0, x1, y1, x0, y1]
        mask = masks[i, 0].numpy().astype(np.uint8) if i < masks.shape[0] else None
        pts = box
        if mask is not None and mask.any():
            cs, _ = cv2.findContours(mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
            if cs:
                c = max(cs, key=cv2.contourArea)
                if cv2.contourArea(c) >= 0.15 * max(1.0, (x1 - x0) * (y1 - y0)):
                    c = cv2.approxPolyDP(c, max(1.0, 0.01 * cv2.arcLength(c, True)), True)
                    if len(c) >= 3:
                        pts = [round(float(v), 1) for p in c[:, 0, :] for v in p]
        polys.append(pts)
    return polys


def detect(image: Image.Image, classes, with_outlines=True, background=(), mask=None):
    image = image.convert('RGB')
    found = boxes(image, classes, background, mask)
    polys = outlines(image, found) if with_outlines else [None] * len(found)
    out = []
    for f, p in zip(found, polys):
        x0, y0, x1, y1 = f[2]
        out.append({'class': f[0], 'confidence': round(f[1], 3), 'shape': 'polygon' if p else 'rectangle',
                    'points': p or [x0, y0, x1, y0, x1, y1, x0, y1]})
    return out
