"""Large originals looked at in tiles, at full resolution (the user, 2026-11-19: AI scans and learns on the originals).

A detector reads well under 1,000 px (OWLv2 960, RF-DETR its training size): a 5280 px drone photo given whole is
shrunk five times over and a crack or an eroded edge is gone. So an image larger than 1.25 tiles across is cut into
overlapping tiles of TILE px (OVERLAP shared between neighbours), each looked at as it is; a tile with next to none of the
asset in view (its regions) is skipped; what the tiles find is put back in the image's pixels and merged (the same
class's boxes that overlap, or one mostly inside another, kept once: the most confident).

The same in services/ai-detector and services/ai-trainer, so a model learns on what it is later shown.
"""
import math
import os

import numpy as np

TILE = int(os.environ.get('AI_TILE', '1280'))
OVERLAP = int(os.environ.get('AI_TILE_OVERLAP', '192'))
LEAST = 0.01          # a tile with less of the asset in view than this share: skipped


def _spans(n, tile, overlap):
    if n <= tile * 1.25:
        return [(0, n)]
    k = math.ceil((n - overlap) / (tile - overlap))
    step = (n - tile) / (k - 1)
    return [(int(round(i * step)), int(round(i * step)) + tile) for i in range(k)]


def grid(w, h, tile=TILE, overlap=OVERLAP):
    """[(x0, y0, x1, y1)] covering a w x h image: one tile (the whole image) when it is no larger than 1.25 tiles each way."""
    return [(x0, y0, x1, y1) for (y0, y1) in _spans(h, tile, overlap) for (x0, x1) in _spans(w, tile, overlap)]


def worth(mask, box, least=LEAST):
    """Whether a tile shows enough of the asset (mask: regions.mask_of at the image's size; None: all of it)."""
    if mask is None:
        return True
    a = np.asarray(mask.crop(box))
    return a.size > 0 and float((a > 0).mean()) >= least


def _iou(a, b):
    ix = max(0.0, min(a[2], b[2]) - max(a[0], b[0])); iy = max(0.0, min(a[3], b[3]) - max(a[1], b[1]))
    inter = ix * iy
    u = (a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - inter
    return inter / u if u > 0 else 0.0


def _inside(a, b):
    """The share of the smaller box inside the other."""
    ix = max(0.0, min(a[2], b[2]) - max(a[0], b[0])); iy = max(0.0, min(a[3], b[3]) - max(a[1], b[1]))
    m = min((a[2] - a[0]) * (a[3] - a[1]), (b[2] - b[0]) * (b[3] - b[1]))
    return ix * iy / m if m > 0 else 0.0


def merge(found):
    """[(key, score, [x0, y0, x1, y1])] in the image's pixels: each class's duplicates (tiles overlap) kept once."""
    keep = []
    for f in sorted(found, key=lambda x: -x[1]):
        if not any(k[0] == f[0] and (_iou(k[2], f[2]) > 0.5 or _inside(k[2], f[2]) > 0.7) for k in keep):
            keep.append(f)
    return keep


def labels_in(boxes, tile, least=0.5):
    """Training labels ([x, y, w, h, class] in the image's pixels) in a tile: those at least half inside it, clipped,
    in the tile's pixels."""
    x0, y0, x1, y1 = tile
    out = []
    for b in boxes:
        bx0, by0, bx1, by1 = b[0], b[1], b[0] + b[2], b[1] + b[3]
        cx0, cy0, cx1, cy1 = max(bx0, x0), max(by0, y0), min(bx1, x1), min(by1, y1)
        if cx1 <= cx0 or cy1 <= cy0 or b[2] * b[3] <= 0:
            continue
        if (cx1 - cx0) * (cy1 - cy0) / (b[2] * b[3]) < least:
            continue
        out.append((cx0 - x0, cy0 - y0, cx1 - cx0, cy1 - cy0, b[4]))
    return out
