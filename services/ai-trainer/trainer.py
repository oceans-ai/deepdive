"""Fine-tuning a detector on an organisation's training set (the AI plan, F4a part 2b; docs/AI.md).

  RF-DETR (medium, COCO-pretrained; Apache-2.0, Roboflow; its DINOv2 backbone Apache-2.0, Meta)
                                                https://huggingface.co/Roboflow/rf-detr-medium
  Any detector transformers loads as AutoModelForObjectDetection can be the base instead (BASE_MODEL): where the weights
  come from is a choice an installation makes (docs/AI.md, "Where the models come from").

train(job, progress, cancelled) -> {metrics, files, ...}:
  - the set's images fetched (signed links from the platform: the originals, the medium copies as a fallback) and kept for
    the job; boxes in the images' pixels (scaled when an image comes at another size than the set says); a large
    original cut into tiles at full resolution (tiles.py), as the detector will look at it;
  - started from the family's previous model when it has the same classes and the same kind of model (job.init), else
    from the base's COCO weights;
  - trained with flips and brightness and contrast changes; images drawn by their labels' weights (checked findings more
    often than reviewed ones), an epoch at least 40 batches (a small set drawn again);
  - scored on val after each epoch (AP at IoU 0.5 by class, their mean); the best epoch kept; stopped early when val
    has not improved for a while;
  - the best scored on val and on the held-out test: AP50 by class, and the precision, recall and F1 at the confidence
    that does best on val (what detection then uses as its threshold);
  - saved (safetensors, its config and its image processor) and uploaded to the links the platform gave.
"""
import io
import json
import math
import os
import random
import shutil
import time
from concurrent.futures import ThreadPoolExecutor

import numpy as np
import requests
import torch
from PIL import Image, ImageEnhance, ImageOps

import regions as asset_regions
import tiles

BASE = os.environ.get('BASE_MODEL', 'Roboflow/rf-detr-medium')
DEVICE = 'cuda' if torch.cuda.is_available() else 'cpu'
# the GPU memory training needs (GB): with less free when a job starts (the language model has the card), the job
# trains on the processor instead (much slower), rather than failing
NEED_GB = float(os.environ.get('TRAINER_GPU_GB', '6'))


def pick_device(need_gb=NEED_GB):
    global DEVICE
    DEVICE = 'cpu'
    if torch.cuda.is_available():
        try:
            free, _total = torch.cuda.mem_get_info()
            DEVICE = 'cuda' if free / 2 ** 30 >= need_gb else 'cpu'
        except Exception:
            DEVICE = 'cpu'
    return DEVICE
WORK = os.environ.get('WORK_DIR', '/work')
MIN_IMAGES = int(os.environ.get('MIN_IMAGES_PER_EPOCH', '320'))


def _get(url, timeout=300):
    r = requests.get(url, timeout=timeout)
    r.raise_for_status()
    return r.content


def fetch_images(job, folder, progress):
    """Each image on disk once: {id: (path, width, height)} (those that can't be fetched left out)."""
    out, total = {}, len(job['images'])

    def one(im):
        # the original (url) when it opens and is the same picture as the medium copy (fallbackUrl), else that copy;
        # kept upright as its camera said (the medium copy was made upright)
        p = os.path.join(folder, f"{abs(hash(im['id'])) % 10**12}.img")
        if not os.path.exists(p):
            for key in ('url', 'fallbackUrl'):
                if not im.get(key):
                    continue
                try:
                    with Image.open(io.BytesIO(_get(im[key]))) as raw:
                        img = ImageOps.exif_transpose(raw).convert('RGB')
                    w, h = img.size
                    if key == 'url' and im.get('fallbackUrl') and im.get('width') and im.get('height') \
                            and abs(w / h - im['width'] / im['height']) > 0.01 * im['width'] / im['height']:
                        continue
                    img.save(p, 'JPEG', quality=95)
                    break
                except Exception:
                    if key == 'fallbackUrl' or not im.get('fallbackUrl'):
                        raise
        with Image.open(p) as i:
            return im['id'], (p, i.size[0], i.size[1])

    done = 0
    with ThreadPoolExecutor(8) as ex:
        for f in [ex.submit(one, im) for im in job['images']]:
            try:
                k, v = f.result()
                out[k] = v
            except Exception as e:
                print('image not fetched', e)
            done += 1
            if done % 50 == 0 or done == total:
                progress(stage='fetching', done=done, total=total)
    return out


class Images(torch.utils.data.Dataset):
    """A split's images (tiles of the originals, cut by items_of) and their boxes ([x, y, w, h] in its pixels, category index)."""

    def __init__(self, items, augment):
        self.items, self.augment = items, augment

    def __len__(self):
        return len(self.items)

    def __getitem__(self, i):
        path, boxes = self.items[i]['path'], [list(b) for b in self.items[i]['boxes']]
        img = Image.open(path).convert('RGB')
        # only the asset's components in view (F4a part 2e): the rest masked out, as detection will show it
        if self.items[i].get('regions'):
            img = asset_regions.masked(img, self.items[i]['regions'], self.items[i].get('width'))
        w, h = img.size
        if self.augment:
            if random.random() < 0.5:
                img = img.transpose(Image.FLIP_LEFT_RIGHT)
                boxes = [[w - b[0] - b[2], b[1], b[2], b[3], b[4]] for b in boxes]
            if random.random() < 0.5:
                img = img.transpose(Image.FLIP_TOP_BOTTOM)
                boxes = [[b[0], h - b[1] - b[3], b[2], b[3], b[4]] for b in boxes]
            img = ImageEnhance.Brightness(img).enhance(random.uniform(0.8, 1.2))
            img = ImageEnhance.Contrast(img).enhance(random.uniform(0.8, 1.2))
        anns = [{'bbox': b[:4], 'category_id': int(b[4]), 'area': float(b[2] * b[3]), 'iscrowd': 0} for b in boxes if b[2] > 1 and b[3] > 1]
        return img, {'image_id': i, 'annotations': anns}, (h, w)


def items_of(job, files, classes, folder=None):
    """The set's images by split, as the detector will see them (tiles.py): each original cut into tiles at full
    resolution (masked to the asset's regions first, then saved once): every tile with a label, and as many without
    (at least one an image, two for an image with no labels): first those holding a patch people said is not a defect
    (hard negatives), then chosen at random among those showing the asset, only from an image everything on which is
    marked (complete: of one that isn't, what isn't marked may be there). Areas of real but minor defects (ignore) are
    blanked out, so they are neither a label nor "nothing here". Each: path, boxes (in the tile's pixels), weight."""
    idx = {c['key']: n for n, c in enumerate(classes)}
    by = {'train': [], 'val': [], 'test': []}
    rnd = random.Random(0)
    for im in job['images']:
        f = files.get(im['id'])
        if not f:
            continue
        path, w, h = f
        kx = w / im['width'] if im.get('width') else 1.0
        ky = h / im['height'] if im.get('height') else 1.0
        boxes, weights = [], []
        for a in im.get('annotations') or []:
            if a['class'] not in idx:
                continue
            x, y, bw, bh = a['bbox']
            boxes.append((x * kx, y * ky, bw * kx, bh * ky, idx[a['class']]))
            weights.append(float(a.get('weight') or 1))
        weight = float(np.mean(weights)) if weights else 0.8
        scale = lambda b: (b[0] * kx, b[1] * ky, b[2] * kx, b[3] * ky)
        hard = [scale(b) for b in im.get('hardNegatives') or []]
        ignore = [scale(b) for b in im.get('ignore') or []]
        complete = im.get('complete', True)
        cuts = tiles.grid(w, h)
        if not folder:
            by.setdefault(im.get('split') or 'train', []).append({'path': path, 'boxes': boxes, 'weight': weight, 'image': im['id'],
                                                                 'regions': im.get('regions'), 'width': im.get('width')})
            continue
        with Image.open(path) as raw:
            img = raw.convert('RGB')
        mask = None
        if im.get('regions'):
            mask = asset_regions.mask_of(img.size, im['regions'], im.get('width'))
            img = asset_regions.masked(img, im['regions'], im.get('width'))
        if ignore:
            img = blanked(img, ignore)
        pos, neg = [], []
        for t in cuts:
            inside = tiles.labels_in(boxes, t)
            (pos if inside else neg).append((t, inside))
        neg = [x for x in neg if tiles.worth(mask, x[0])]
        rnd.shuffle(neg)
        hard_neg = [x for x in neg if tiles.labels_in([(*b, 0) for b in hard], x[0])]
        rest = [x for x in neg if x not in hard_neg] if complete else []
        want = max(len(pos), 1 if pos else 2)
        if len(cuts) == 1 and pos:
            hard_neg, rest = [], []                       # the whole image is the one tile, with its labels
        for n, (t, inside) in enumerate(pos + hard_neg + rest[:max(0, want - len(hard_neg))]):
            tp = f"{path}.t{n}.jpg"
            img.crop(t).save(tp, 'JPEG', quality=95)
            by.setdefault(im.get('split') or 'train', []).append({'path': tp, 'boxes': inside, 'weight': weight if inside else 0.8, 'image': im['id']})
    return by


def held_back(items):
    """A tenth of these items' images (at least one with defects on it when any has), every item of each: a val made
    from train."""
    images = sorted({it.get('image') or it['path'] for it in items})
    random.Random(0).shuffle(images)
    with_defects = [i for i in images if any(it['boxes'] for it in items if (it.get('image') or it['path']) == i)]
    k = max(1, len(images) // 10)
    keep = images[:k]
    if with_defects and not set(keep) & set(with_defects):
        keep = keep[:-1] + with_defects[:1]
    keep = set(keep)
    return [it for it in items if (it.get('image') or it['path']) in keep]


def blanked(img, boxes):
    """The image with these areas ([x, y, w, h] in its pixels) filled with the image's median colour: left out of
    training (neither a defect to learn nor "nothing here")."""
    a = np.asarray(img.convert('RGB')).copy()
    fill = np.median(a.reshape(-1, 3), axis=0).astype(np.uint8)
    for x, y, bw, bh in boxes:
        x0, y0 = max(0, int(x)), max(0, int(y))
        a[y0:int(y + bh) + 1, x0:int(x + bw) + 1] = fill
    return Image.fromarray(a)


def _iou(a, b):
    ix = max(0.0, min(a[2], b[2]) - max(a[0], b[0])); iy = max(0.0, min(a[3], b[3]) - max(a[1], b[1]))
    inter = ix * iy
    u = (a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - inter
    return inter / u if u > 0 else 0.0


@torch.inference_mode()
def predict(model, processor, ds, batch=8):
    """[(predictions [(class, score, box xyxy)], truths [(class, box xyxy)])] per image."""
    model.eval()
    out = []
    for s in range(0, len(ds), batch):
        part = [ds[i] for i in range(s, min(len(ds), s + batch))]
        enc = processor(images=[p[0] for p in part], return_tensors='pt').to(DEVICE)
        with torch.autocast(DEVICE, dtype=torch.bfloat16, enabled=DEVICE == 'cuda'):
            o = model(pixel_values=enc['pixel_values'])
        o.logits, o.pred_boxes = o.logits.float(), o.pred_boxes.float()
        res = processor.post_process_object_detection(o, threshold=0.01, target_sizes=[p[2] for p in part])
        for p, r in zip(part, res):
            preds = [(int(l), float(sc), [float(v) for v in b]) for sc, l, b in zip(r['scores'], r['labels'], r['boxes'])]
            truths = [(a['category_id'], [a['bbox'][0], a['bbox'][1], a['bbox'][0] + a['bbox'][2], a['bbox'][1] + a['bbox'][3]]) for a in p[1]['annotations']]
            out.append((preds, truths))
    return out


def score(results, classes, threshold=None):
    """AP at IoU 0.5 by class (all-point), their mean; precision, recall and F1 at a confidence (the best F1's when not given)."""
    per, matched_all = {}, []
    for ci, c in enumerate(classes):
        preds, n_true = [], 0
        for k, (p, t) in enumerate(results):
            n_true += sum(1 for x in t if x[0] == ci)
            preds += [(sc, k, b) for (l, sc, b) in p if l == ci]
        preds.sort(key=lambda x: -x[0])
        used, tp = set(), []
        for sc, k, b in preds:
            best, bj = 0.0, None
            for j, (l, tb) in enumerate(results[k][1]):
                if l != ci or (k, j) in used:
                    continue
                v = _iou(b, tb)
                if v > best:
                    best, bj = v, j
            hit = best >= 0.5
            if hit:
                used.add((k, bj))
            tp.append(hit)
            matched_all.append((sc, hit))
        if n_true == 0:
            per[c['key']] = {'ap50': None, 'truths': 0, 'predictions': len(preds)}
            continue
        tps = np.cumsum(tp) if tp else np.array([0])
        fps = np.cumsum([not x for x in tp]) if tp else np.array([0])
        rec = tps / n_true
        prec = tps / np.maximum(tps + fps, 1)
        mrec, mpre = np.concatenate([[0], rec, [1]]), np.concatenate([[1], prec, [0]])
        for i in range(len(mpre) - 2, -1, -1):
            mpre[i] = max(mpre[i], mpre[i + 1])
        ap = float(np.sum((mrec[1:] - mrec[:-1]) * mpre[1:]))
        per[c['key']] = {'ap50': round(ap, 4), 'truths': n_true, 'predictions': len(preds)}
    aps = [v['ap50'] for v in per.values() if v['ap50'] is not None]
    n_true = sum(v['truths'] for v in per.values())
    # the operating point: precision, recall and F1 when only predictions at or above a confidence are kept
    cands = [threshold] if threshold is not None else [round(t, 2) for t in np.arange(0.05, 0.96, 0.05)]
    best = None
    for th in cands:
        kept = [h for sc, h in matched_all if sc >= th]
        tp = sum(kept)
        p = tp / len(kept) if kept else 0.0
        r = tp / n_true if n_true else 0.0
        f1 = 2 * p * r / (p + r) if p + r else 0.0
        if best is None or f1 > best['f1']:
            best = {'threshold': th, 'precision': round(p, 4), 'recall': round(r, 4), 'f1': round(f1, 4)}
    return {'map50': round(float(np.mean(aps)), 4) if aps else None, 'images': len(results), 'truths': n_true, 'perClass': per, 'at': best}


def _kind(folder):
    """A saved model's kind (its config's model_type), None when it can't be read."""
    try:
        with open(os.path.join(folder, 'config.json')) as f:
            return json.load(f).get('model_type')
    except Exception:
        return None


def base_kind():
    from huggingface_hub import snapshot_download
    return _kind(snapshot_download(BASE))


def train(job, progress, cancelled):
    global DEVICE
    pick_device()
    from transformers import AutoImageProcessor, AutoModelForObjectDetection
    t0 = time.time()
    classes = job['classes']
    params = {'epochs': 50, 'batch': 4, 'imageSize': 576, 'lr': 1e-4, 'patience': None, **(job.get('params') or {})}
    epochs = int(params['epochs'])
    patience = int(params['patience'] or max(10, epochs // 4))
    folder = os.path.join(WORK, job['jobId'])
    os.makedirs(folder, exist_ok=True)
    try:
        files = fetch_images(job, folder, progress)
        split = items_of(job, files, classes, folder)
        if not split['train']:
            raise ValueError('No training images could be fetched')
        # what each epoch is scored on: val, unless it has no defects on it (a small set's val can have none; scoring
        # nothing would keep the first epoch): then a tenth of train's images, held back from training whole (tiles
        # of an image it trains on would score it on what it has seen, and stop it at the wrong epoch)
        val, val_from = split['val'], 'val'
        if not any(it['boxes'] for it in val):
            held = held_back(split['train'])
            out = {id(it) for it in held}
            val, split['train'], val_from = split['val'] + held, [it for it in split['train'] if id(it) not in out], 'train (val had no defects)'
        # where it starts: the family's previous model (same classes, same kind of model), else the base's COCO weights.
        # A previous model of another kind (made before the base was changed) is not learnt on from.
        init, base = BASE, 'coco'
        if job.get('init'):
            prev = os.path.join(folder, 'init')
            os.makedirs(prev, exist_ok=True)
            for name, url in job['init'].items():
                with open(os.path.join(prev, name), 'wb') as f:
                    f.write(_get(url))
            if _kind(prev) == base_kind():
                init, base = prev, 'previous'
            else:
                base = 'coco (the previous model is another kind)'
        size = int(params['imageSize'])
        processor = AutoImageProcessor.from_pretrained(BASE, size={'height': size, 'width': size})
        id2label = {i: c['key'] for i, c in enumerate(classes)}
        model = AutoModelForObjectDetection.from_pretrained(init, id2label=id2label, label2id={v: k for k, v in id2label.items()},
                                                            ignore_mismatched_sizes=True)
        try:
            model = model.to(DEVICE)
        except torch.cuda.OutOfMemoryError:
            # the GPU filled up meanwhile: this job trains on the processor (much slower) rather than failing
            DEVICE = 'cpu'
            torch.cuda.empty_cache()
            model = model.to('cpu')

        def collate(batch):
            enc = processor(images=[b[0] for b in batch], annotations=[b[1] for b in batch], return_tensors='pt')
            return enc['pixel_values'], enc['labels']

        tr = Images(split['train'], augment=True)
        # an epoch is at least MIN_IMAGES images: a small set drawn again (with its flips and changes), so it still gets
        # the steps a detector of this kind needs to learn
        per_epoch = max(len(split['train']), MIN_IMAGES)
        sampler = torch.utils.data.WeightedRandomSampler([it['weight'] for it in split['train']], num_samples=per_epoch, replacement=True)
        loader = torch.utils.data.DataLoader(tr, batch_size=int(params['batch']), sampler=sampler, collate_fn=collate, num_workers=2, persistent_workers=True)
        backbone = [p for n, p in model.named_parameters() if 'backbone' in n]
        rest = [p for n, p in model.named_parameters() if 'backbone' not in n]
        lr = float(params['lr'])
        opt = torch.optim.AdamW([{'params': backbone, 'lr': lr * 0.1}, {'params': rest, 'lr': lr}], weight_decay=1e-4)
        steps = max(1, epochs * len(loader))
        warm = min(200, steps // 10)
        sched = torch.optim.lr_scheduler.LambdaLR(opt, lambda s: (s + 1) / warm if s < warm else 0.5 * (1 + math.cos(math.pi * (s - warm) / max(1, steps - warm))))
        val_ds = Images(val, augment=False)
        best, best_state, best_epoch, history, since = -1.0, None, 0, [], 0
        for epoch in range(1, epochs + 1):
            if cancelled():
                raise InterruptedError('Cancelled')
            model.train()
            losses = []
            for pixels, labels in loader:
                pixels = pixels.to(DEVICE)
                labels = [{k: v.to(DEVICE) for k, v in l.items()} for l in labels]
                with torch.autocast(DEVICE, dtype=torch.bfloat16, enabled=DEVICE == 'cuda'):
                    out = model(pixel_values=pixels, labels=labels)
                loss = out.loss.float()
                opt.zero_grad(set_to_none=True)
                loss.backward()
                torch.nn.utils.clip_grad_norm_(model.parameters(), 0.1)
                opt.step()
                sched.step()
                losses.append(loss.item())
            v = score(predict(model, processor, val_ds), classes)
            m = v['map50'] or 0.0
            history.append({'epoch': epoch, 'loss': round(float(np.mean(losses)), 4), 'valMap50': v['map50']})
            if m > best:
                best, best_epoch, since = m, epoch, 0
                best_state = {k: t.detach().to('cpu', copy=True) for k, t in model.state_dict().items()}
            else:
                since += 1
            progress(stage='training', epoch=epoch, epochs=epochs, loss=history[-1]['loss'], valMap50=v['map50'], best=round(best, 4), bestEpoch=best_epoch)
            if since >= patience:
                break
        model.load_state_dict(best_state)
        vs = score(predict(model, processor, val_ds), classes)
        ts = score(predict(model, processor, Images(split['test'], augment=False)), classes, threshold=vs['at']['threshold']) if split['test'] else None
        out_dir = os.path.join(folder, 'model')
        model.save_pretrained(out_dir, safe_serialization=True)
        processor.save_pretrained(out_dir)
        metrics = {'val': vs, 'test': ts, 'valFrom': val_from, 'history': history, 'bestEpoch': best_epoch, 'epochs': len(history), 'base': base, 'baseModel': BASE,
                   'images': {k: len(v) for k, v in split.items()}, 'seconds': round(time.time() - t0), 'device': DEVICE, 'params': params}
        with open(os.path.join(out_dir, 'metrics.json'), 'w') as f:
            json.dump(metrics, f)
        sizes = {}
        for name, link in (job.get('upload') or {}).items():
            p = os.path.join(out_dir, name)
            if not os.path.exists(p):
                continue
            with open(p, 'rb') as f:
                data = f.read()
            r = requests.put(link['url'], data=data, headers={'content-type': link.get('contentType') or 'application/octet-stream'}, timeout=600)
            r.raise_for_status()
            sizes[name] = len(data)
        return {'metrics': metrics, 'files': sizes}
    finally:
        shutil.rmtree(folder, ignore_errors=True)


def evaluate(job, progress, cancelled):
    pick_device(2)
    """A model scored on images it is given (the AI plan, F4a part 2c: the model in use scored on a candidate's held-out
    test images, so the two compare on the same images): AP50 by class and precision, recall and F1 at its threshold."""
    from transformers import AutoImageProcessor, AutoModelForObjectDetection
    t0 = time.time()
    classes = job['classes']
    folder = os.path.join(WORK, job['jobId'])
    os.makedirs(folder, exist_ok=True)
    try:
        files = fetch_images(job, folder, progress)
        items = [it for split in items_of(job, files, classes, folder).values() for it in split]
        if not items:
            raise ValueError('No images could be fetched')
        mdir = os.path.join(folder, 'model')
        os.makedirs(mdir, exist_ok=True)
        for name, url in (job.get('model') or {}).items():
            with open(os.path.join(mdir, name), 'wb') as f:
                f.write(_get(url))
        if cancelled():
            raise InterruptedError('Cancelled')
        processor = AutoImageProcessor.from_pretrained(mdir)
        model = AutoModelForObjectDetection.from_pretrained(mdir).to(DEVICE)
        # the model's own class numbers to this job's (both by catalogue key)
        idx = {c['key']: n for n, c in enumerate(classes)}
        own = {int(k): v for k, v in model.config.id2label.items()}
        results = []
        for preds, truths in predict(model, processor, Images(items, augment=False)):
            mapped = [(idx[own[l]], sc, b) for (l, sc, b) in preds if own.get(l) in idx]
            results.append((mapped, truths))
        threshold = job.get('threshold')
        s = score(results, classes, threshold=float(threshold) if threshold is not None else None)
        return {'evaluation': {**s, 'seconds': round(time.time() - t0), 'device': DEVICE}}
    finally:
        shutil.rmtree(folder, ignore_errors=True)
