"""Whether a set of photos is likely to make a decent 3D model, before hours are spent building it.

A sample of the photos (evenly through the set, each with the one taken after it) is looked at small (1,024 px):
  - detail: the features found on each photo (SIFT). Photos of plain surfaces (white paint, overcast sky, still
    water) give few, and a model needs many on the structure itself;
  - overlap: the features neighbouring photos share once their geometry is checked (RANSAC, fundamental matrix).

Calibrated on photo sets whose builds are known: the DTU Nordtank 2017 blade close-ups against an overcast sky (93 %
plain photos, 23 % of neighbours sharing 100 features: built, but a blob of far fields) against its 2018 flight,
a gas flare, a rooftop, the Sheffield cross, Brighton beach and Flatås facades (0-17 % plain, 44-100 % sharing):
all built well. Thermal photos (640 x 512) are always plain by this measure; their models are placed from the visual
twins, so for them it is only said.
"""

import cv2
import numpy as np

SIDE = 1024
PLAIN_FEATURES = 500       # fewer than this on a photo: a plain one
SHARED = 100               # neighbours sharing at least this many checked features overlap well
SAMPLES = 24


def sample(n, k=SAMPLES):
    """Indexes of up to k photos evenly through n, each paired with the next one."""
    if n < 2:
        return []
    starts = sorted(set(np.linspace(0, n - 2, min(k, n - 1)).astype(int).tolist()))
    return [(i, i + 1) for i in starts]


def _load(path):
    im = cv2.imread(path, cv2.IMREAD_GRAYSCALE)
    if im is None:
        return None
    h, w = im.shape
    s = SIDE / max(h, w)
    return cv2.resize(im, (max(1, int(w * s)), max(1, int(h * s))), interpolation=cv2.INTER_AREA if s < 1 else cv2.INTER_LINEAR)


def measure(paths):
    """paths: [(a, b)] neighbouring photos on disk. -> features per photo, shared features per pair."""
    sift, bf, feats, shared = cv2.SIFT_create(3000), cv2.BFMatcher(), {}, []

    def feat(p):
        if p not in feats:
            im = _load(p)
            feats[p] = sift.detectAndCompute(im, None) if im is not None else ([], None)
        return feats[p]

    for a, b in paths:
        (k1, d1), (k2, d2) = feat(a), feat(b)
        n = 0
        if d1 is not None and d2 is not None and len(k1) >= 20 and len(k2) >= 20:
            m = [x for x, y in (pair for pair in bf.knnMatch(d1, d2, k=2) if len(pair) == 2) if x.distance < 0.8 * y.distance]
            if len(m) >= 15:
                p1 = np.float32([k1[x.queryIdx].pt for x in m])
                p2 = np.float32([k2[x.trainIdx].pt for x in m])
                F, mask = cv2.findFundamentalMat(p1, p2, cv2.FM_RANSAC, 1.5, 0.999)
                n = int(mask.sum()) if F is not None and mask is not None else 0
        shared.append(n)
    return [len(k) for k, _ in feats.values()], shared


def verdict(features, shared, thermal=False):
    """-> {verdict: good | doubtful | poor, plainShare, overlapShare, features, shared, reasons}"""
    f, s = np.array(features or [0]), np.array(shared or [0])
    plain, overlap = float(np.mean(f < PLAIN_FEATURES)), float(np.mean(s >= SHARED))
    reasons = []
    if plain >= 0.3:
        reasons.append('plain' if plain >= 0.6 else 'some-plain')
    if overlap < 0.4:
        reasons.append('little-overlap' if overlap < 0.25 or np.median(s) < 40 else 'some-overlap')
    poor = 'plain' in reasons or 'little-overlap' in reasons
    v = 'good' if not reasons else ('poor' if poor else 'doubtful')
    if thermal and v != 'good':
        v = 'doubtful'                   # placed from their visual twins (positions.py): it can still come out
    return {'verdict': v, 'plainShare': round(plain, 2), 'overlapShare': round(overlap, 2),
            'features': int(np.median(f)), 'shared': int(np.median(s)), 'photosLookedAt': len(f), 'reasons': reasons}


def assess(pairs_on_disk, thermal=False):
    feats, shared = measure(pairs_on_disk)
    return verdict(feats, shared, thermal)
