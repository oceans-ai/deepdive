"""Visual inspection of PV modules, module by module, for visual images placed on the asset's plant layout
(utils/layout_place.py): each module in view is cut out and straightened (its four corners to a standard crop, long
side across), and compared with the modules around it in the same image (same light, same angle). What differs is
filed for a person to classify (soiling, bird droppings, broken glass, delamination, a different module...): the
scan doesn't name defects, it points at modules that don't look like their neighbours. One rule names its finding:
vegetation over a module (green in the crop).

The modules are first laid onto those the image shows (snapped): placement is decimetres and a degree or two out on
real flights, and raised, tilted tables are off by their own parallax, which at a module's size puts its frame or the
ground in its crop. The whole drawing is turned, sized and shifted onto the blue of the glass, each table (a run of
modules in a row) shifted on its own, across onto the glass and along onto the frames between its modules.

Per module (wholly in view, shrunk by MARGIN_M), on its glass: what isn't glass and runs in from the crop's edge (a
frame, the gap, the ground) is left out, and modules with too little glass in their crop are judged for vegetation only:
  tone        its median lightness against its neighbours': a whole module darker or lighter (a film of dirt, glass
              missing, another module type)
  patch       the largest area enclosed by its glass that isn't glass, or is much lighter or darker than its glass
              (droppings, a dirt patch, an impact, a burn mark), against the neighbours' (straight bars along the module
              are its own lines)
  texture     its edges against its neighbours': cracked or shattered glass, delamination
  vegetation  its share of green pixels in its middle (plants growing over it, shading it)
Each is a robust z-score against the neighbours (median and spread); a module is filed for its strongest.
Across the data set each module is judged once, from the image where it is nearest the centre (the central zone, as
utils/module_scan.py): the other images that see it confirm it (views: seen, confirmed). A module seen in several
images is filed only when it looks unlike its neighbours in at least two of them: a defect is there in every view, a
reflection or the sun's glare moves with the drone.
"""
import math

import cv2
import numpy as np

from utils import layout_place as lp
from utils import module_scan

CROP = (120, 60)              # a module's straightened crop (long side across), pixels
MARGIN_M = 0.12               # each module shrunk by this much all round (placement error, frame), as the thermal scan
NEIGHBOURS_M = 8.0
MIN_NEIGHBOURS = 4
SNAP_M = 0.6                  # the module outlines are moved up to this far (all together) onto the glass in the image
SNAP_TABLE_M = 0.4            # then each table (a run of modules in a row) up to this far on its own (parallax)
SNAP_EACH_M = 0.05            # then each module up to this far on its own (lens)
ROTATIONS = np.arange(-3.0, 3.01, 0.5)    # and turned by up to 3 degrees
SCALES = (0.94, 0.97, 1.0, 1.03, 1.06)    # and sized by up to 6 % (the height above the modules)
FIT_COST = 0.03               # the share of the modules' area turning or sizing by the most must lay better on the glass
MIN_MODULE_PX = 400           # modules smaller than this (pixels in the image) are too small to judge
VEG_SHARE = 0.08              # a module with this share of green (and over twice its neighbours') has vegetation over it
PATCH_SHARE = 0.012           # the differing area (share of the crop) that is a patch
PATCH_LEVEL = 22.0            # lightness difference (0-255) a patch pixel differs by at least
TONE_Z = 4.0                  # tone and texture: this many spreads from the neighbours
TONE_MIN = 10.0               # and at least this much lightness (0-255)
TEXTURE_Z = 4.0
TEXTURE_MIN = 0.04            # and this much more edge share
CORE_VIEW = module_scan.CORE_VIEW
BORDER = 0.12                 # each crop's border (share of its sides) left out of patches and texture: the frame and a
                              # sliver of ground, at a slightly different place in each crop (placement is centimetres out)
MIN_GLASS = 0.5               # a module is judged when at least this share of its crop's middle is its glass (or enclosed by it)
BAR = 3.0                     # a filled area this many times longer than wide, along the crop, is one of the module's lines
LINE_FILL = 0.3               # a differing area filling less of its box than this is lines (cracks), not a patch
TONE_SPREAD = 2.0             # the least spread of the neighbours' lightness and edges taken (alike neighbours: no inflated scores)
EDGE_SPREAD = 0.01

PATTERNS = {"vegetation": "vegetation over the module", "patch": "a patch unlike the neighbouring modules",
            "tone": "the whole module darker or lighter than its neighbours", "texture": "lines or marks unlike the neighbouring modules (cracks?)"}


def _ordered(poly):
    """The polygon's corners from the one that starts its long side across (so crops are all the same way round)."""
    a, b, d = poly[0], poly[1], poly[3]
    return poly if np.hypot(*(b - a)) >= np.hypot(*(d - a)) else poly[[1, 2, 3, 0]]


def _shrunk(poly, px):
    c = poly.mean(0)
    v = poly - c
    n = np.linalg.norm(v, axis=1, keepdims=True)
    return c + v * np.maximum(0.0, (n - px * math.sqrt(2)) / np.maximum(n, 1e-6))


def _outline_points(poly, n=16):
    t = np.linspace(0, 1, n, endpoint=False)[:, None]
    return np.concatenate([poly[k] + t * (poly[(k + 1) % 4] - poly[k]) for k in range(4)])


def _fit(grad, pts, reach, step):
    """The shift (dx, dy, pixels, within reach) that puts pts on the strongest edges; ties go to the smaller shift."""
    h, w = grad.shape
    r = np.arange(-reach, reach + 1e-6, step)
    best, at = -1.0, (0.0, 0.0)
    for dy in r:
        for dx in r:
            x = np.clip(np.round(pts[:, 0] + dx).astype(int), 0, w - 1)
            y = np.clip(np.round(pts[:, 1] + dy).astype(int), 0, h - 1)
            v = float(grad[y, x].mean()) * (1 - 0.02 * math.hypot(dx, dy) / max(reach, 1))
            if v > best:
                best, at = v, (dx, dy)
    return np.array(at, np.float32)


def _slide(score, pts, u, reach):
    """How far along u (pixels, within reach) puts pts on the highest score."""
    h, w = score.shape
    best, at = -1e18, 0.0
    for t in np.arange(-reach, reach + 1e-6, 0.5):
        x = np.clip(np.round(pts[:, 0] + t * u[0]).astype(int), 0, w - 1)
        y = np.clip(np.round(pts[:, 1] + t * u[1]).astype(int), 0, h - 1)
        v = float(score[y, x].mean()) - 0.02 * abs(t) / max(reach, 1)
        if v > best:
            best, at = v, t
    return at


def _frames(img, gsd):
    """How much each pixel looks like a module frame: light and grey (the darkest channel high), blurred over a few
    centimetres so the frames (wide) count more than the cells' thin lines."""
    m = img.min(axis=2).astype(np.float32)
    return cv2.GaussianBlur(m, (0, 0), max(1.0, 0.02 / gsd))


def panel_mask(img):
    """Where the image shows PV cells: blue to violet glass, not grey, not dark."""
    hsv = cv2.cvtColor(img, cv2.COLOR_BGR2HSV)
    return (hsv[..., 0] >= 95) & (hsv[..., 0] <= 140) & (hsv[..., 1] >= 50) & (hsv[..., 2] >= 40)


def _similar(polys, about, rot, scale, d):
    c, s_ = math.cos(math.radians(rot)) * scale, math.sin(math.radians(rot)) * scale
    R = np.array([[c, -s_], [s_, c]], np.float32)
    return [(q - about) @ R.T + about + d for q in polys]


def _fit_panels(mask, polys, reach):
    """The rotation, scale and shift (about the image centre) that best lay polys over the blue of the panels: rendered at
    a quarter size, each rotation and scale tried, the shift by correlation (in panel +1, out -1)."""
    f = 0.25
    h, w = mask.shape
    sm = cv2.resize(mask.astype(np.float32), (int(w * f), int(h * f)), interpolation=cv2.INTER_AREA) * 2 - 1
    R = max(2, int(math.ceil(reach * f)))
    padded = cv2.copyMakeBorder(sm, R, R, R, R, cv2.BORDER_CONSTANT, value=0)
    about = np.float32([w / 2, h / 2])
    best = (-1e18, 0.0, 1.0, np.zeros(2, np.float32))
    for rot in ROTATIONS:
        for scale in SCALES:
            t = np.zeros_like(sm)
            qs = _similar(polys, about, rot, scale, 0)
            cv2.fillPoly(t, [np.round(q * f * 16).astype(np.int32) for q in qs], 1.0, shift=4)
            if t.sum() < 10:
                continue
            res = cv2.matchTemplate(padded, t, cv2.TM_CCORR)
            yy, xx = np.mgrid[-R:R + 1, -R:R + 1]
            res = res - 0.002 * res.max() * np.hypot(xx, yy) / R              # ties: the smaller shift
            _, v, _, (x, y) = cv2.minMaxLoc(res)
            v -= FIT_COST * float(t.sum()) * (abs(rot) / ROTATIONS[-1] + abs(scale - 1) / (SCALES[-1] - 1))   # turned or sized: only when clearly better
            if v > best[0]:
                best = (v, rot, scale, np.float32([(x - R) / f, (y - R) / f]))
    return best[1:]


def _tables(lay, idx):
    """The modules (indices into idx) in runs of one row: a table, which the camera sees shifted as one (raised and
    tilted, it is off by its own parallax)."""
    rows = {}
    for k, i in enumerate(idx):
        rows.setdefault(lay.f["modules"][i][1], []).append(k)
    out = []
    for ks in rows.values():
        xy = lay.centres[[idx[k] for k in ks]]
        if len(ks) > 1:                                    # along the row's own direction (blocks may share row numbers)
            _, _, vt = np.linalg.svd(xy - xy.mean(0), full_matrices=False)
            order = np.argsort(xy @ vt[0])
            ks, xy = [ks[o] for o in order], xy[order]
        gaps = np.hypot(*np.diff(xy, axis=0).T) if len(ks) > 1 else np.zeros(0)
        pitch = float(np.median(gaps)) if len(gaps) else 0.0
        run = [ks[0]]
        for k, g in zip(ks[1:], gaps):
            if g > 1.5 * pitch:
                out.append(run)
                run = []
            run.append(k)
        out.append(run)
    return out


def _fit_window(score, polys, reach):
    """The shift (within reach, pixels) that best lays polys over score (+1 panel, -1 not)."""
    h, w = score.shape
    R = max(1, int(math.ceil(reach)))
    allp = np.concatenate(polys)
    x0, y0 = np.floor(allp.min(0)).astype(int) - R
    x1, y1 = np.ceil(allp.max(0)).astype(int) + R + 1
    if x0 < 0 or y0 < 0 or x1 > w or y1 > h:
        x0, y0, x1, y1 = max(0, x0), max(0, y0), min(w, x1), min(h, y1)
    win = score[y0:y1, x0:x1]
    th, tw = win.shape[0] - 2 * R, win.shape[1] - 2 * R
    if th < 4 or tw < 4:
        return np.zeros(2, np.float32)
    t = np.zeros((th, tw), np.float32)
    cv2.fillPoly(t, [np.round((q - [x0 + R, y0 + R]) * 16).astype(np.int32) for q in polys], 1.0, shift=4)
    res = cv2.matchTemplate(win, t, cv2.TM_CCORR)
    yy, xx = np.mgrid[:res.shape[0], :res.shape[1]]
    res = res - 0.002 * max(res.max(), 1) * np.hypot(xx - R, yy - R) / R
    _, _, _, (x, y) = cv2.minMaxLoc(res)
    return np.float32([x - R, y - R])


def snapped(img, mods, gsd, lay=None, seen=None, info=None):
    """The modules' polygons moved onto the modules seen in the image: placement is decimetres and a degree or two out
    on real flights, and raised, tilted tables are off by their own parallax; at a module's size either puts a frame or
    the ground in its crop. First all together (rotation, scale and shift onto the blue of the panels), then each table
    on its own (a run of modules in a row), then each module a little (onto its frame's edges). mods: [(index, poly,
    centre)] as module_scan._modules_in_image; seen: the polygons of all the modules in view, partly too (theirs too is
    the blue the image shows). info (a dict) is given the alignment found, to keep with the image: {w, h, rot, scale, d,
    tables: {layout row: shift}} in this image's pixels (the modules' own small shifts left out)."""
    if not mods:
        return mods
    h, w = img.shape[:2]
    polys = [np.asarray(q, np.float32) for _, q, _ in mods]
    mask = panel_mask(img)
    if mask.mean() < 0.01:
        return mods
    rot, scale, d = _fit_panels(mask, [np.asarray(q, np.float32) for q in seen] if seen else polys, SNAP_M / gsd)
    if info is not None:
        info.update({"w": int(w), "h": int(h), "rot": float(rot), "scale": float(scale), "d": [round(float(d[0]), 2), round(float(d[1]), 2)], "tables": {}})
    about = np.float32([w / 2, h / 2])
    polys = _similar(polys, about, rot, scale, d)
    cs = [c[0] for c in _similar([np.asarray(c, np.float32)[None] for _, _, c in mods], about, rot, scale, d)]
    frames = _frames(img, gsd)
    if lay is not None:
        score = mask.astype(np.float32) * 2 - 1
        reach = SNAP_TABLE_M / gsd
        for ks in _tables(lay, [i for i, _, _ in mods]):
            e = _fit_window(score, [polys[k] for k in ks], reach)                                   # across: the glass
            if len(ks) > 1:                                                                          # along: the frames between them
                u = cs[ks[-1]] - cs[ks[0]]
                u = u / max(1e-6, float(np.hypot(*u)))
                e = e + u * _slide(frames, np.concatenate([_outline_points(polys[k] + e) for k in ks]), u, reach)
            for k in ks:
                polys[k], cs[k] = polys[k] + e, cs[k] + e
            if info is not None and (abs(float(e[0])) > 0.25 or abs(float(e[1])) > 0.25):
                info["tables"][str(int(lay.f["modules"][mods[ks[0]][0]][1]))] = [round(float(e[0]), 2), round(float(e[1]), 2)]
    each = SNAP_EACH_M / gsd
    out = []
    for (i, _, _), q, c in zip(mods, polys, cs):
        e = _fit(frames, _outline_points(q), each, max(0.5, each / 8)) if each >= 1 else np.zeros(2, np.float32)
        out.append((i, q + e, c + e))
    return out


def aligned(poly, row, align):
    """A module's outline in an image (pixels of the image the alignment was found in, align["w"] wide) moved as the
    scan aligned the image (align: snapped's info): turned and sized about the image's centre, shifted, then its table's
    shift. The frontend's module card does the same (frontend/src/app/workspace/module-card.component.ts)."""
    q = np.asarray(poly, np.float32)
    if not align:
        return q
    about = np.float32([align["w"] / 2, align["h"] / 2])
    q = _similar([q], about, align["rot"], align["scale"], np.float32(align["d"]))[0]
    return q + np.float32(align.get("tables", {}).get(str(int(row)), [0.0, 0.0]))


def crops(img, p, lay, info=None):
    """The modules wholly in a placed visual image (BGR, any size): [{index, crop, poly, centre, view, M}] (M: the
    image to crop transform)."""
    h, w = img.shape[:2]
    pose = {**p, "w": w, "h": h, "gsd": p["gsd"] * p["w"] / w}
    mods, seen = module_scan._modules_in_image(lay, pose, w, h)
    mods = snapped(img, mods, pose["gsd"], lay, seen, info)
    shrink = MARGIN_M / pose["gsd"]
    dst = np.float32([[0, 0], [CROP[0], 0], [CROP[0], CROP[1]], [0, CROP[1]]])
    out = []
    for i, poly, c in mods:
        q = _ordered(_shrunk(np.asarray(poly, np.float32), shrink)).astype(np.float32)
        if cv2.contourArea(q) < MIN_MODULE_PX:
            continue
        M = cv2.getPerspectiveTransform(q, dst)
        crop = cv2.warpPerspective(img, M, CROP, flags=cv2.INTER_AREA)
        out.append({"index": int(i), "crop": crop, "poly": q, "centre": c, "M": M,
                    "view": math.hypot(c[0] - w / 2, c[1] - h / 2) / math.hypot(w / 2, h / 2)})
    return out


_INNER = np.zeros((CROP[1], CROP[0]), bool)
_bx, _by = int(round(CROP[0] * BORDER)), int(round(CROP[1] * BORDER))
_INNER[_by:CROP[1] - _by, _bx:CROP[0] - _bx] = True
_CLOSE = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (5, 5))


def _features(crop):
    """A module's crop: its glass (the cells' thin lines closed over), what is enclosed by the glass but isn't glass
    or is much lighter or darker than the module's own glass (odd), and what isn't glass and runs in from the crop's
    edge (a frame, the gap, the ground where the module is a little out: left out)."""
    lab = cv2.cvtColor(crop, cv2.COLOR_BGR2LAB)
    L = cv2.GaussianBlur(lab[..., 0].astype(np.float32), (0, 0), 1.5)
    hsv = cv2.cvtColor(crop, cv2.COLOR_BGR2HSV)
    green = (hsv[..., 0] >= 35) & (hsv[..., 0] <= 85) & (hsv[..., 1] >= 60) & (hsv[..., 2] >= 40)
    glass = cv2.morphologyEx(panel_mask(crop).astype(np.uint8), cv2.MORPH_CLOSE, _CLOSE) > 0
    n, labels, st, _ = cv2.connectedComponentsWithStats((~glass).astype(np.uint8), connectivity=4)
    edge = set(np.unique(np.concatenate([labels[0], labels[-1], labels[:, 0], labels[:, -1]]))) - {0}
    outside = np.isin(labels, list(edge)) & ~glass
    zone = cv2.erode((~outside & _INNER).astype(np.uint8), np.ones((3, 3), np.uint8), iterations=2) > 0
    tone = float(np.median(L[glass & zone])) if (glass & zone).any() else float(np.median(L))
    odd = (~glass | (np.abs(L - tone) >= PATCH_LEVEL)) & zone
    odd = cv2.morphologyEx(odd.astype(np.uint8), cv2.MORPH_OPEN, np.ones((3, 3), np.uint8))
    edges = cv2.Canny(lab[..., 0], 40, 120) > 0
    area = max(1, int(zone.sum()))
    # vegetation: green in its middle, not the ground beside it
    return {"tone": tone, "veg": float(green[_INNER].mean()), "edges": float(edges[zone].mean()) if zone.any() else 0.0,
            "odd": odd, "glass": float(zone.sum()) / _INNER.sum(), "area": area}


def _robust(vals, least):
    v = np.asarray(vals, np.float32)
    med = float(np.median(v))
    mad = float(np.median(np.abs(v - med))) * 1.4826
    return med, max(mad, least)


def _largest(odd, area):
    """The largest odd area: (its share, box, how much of its box it fills). Straight filled bars along the crop are
    left out: the module's own lines (the white gap across a split-cell module, a busbar) where the crop takes in more
    or less of them."""
    n, labels, st, _ = cv2.connectedComponentsWithStats(odd, connectivity=8)
    best = (0.0, None, 0.0)
    for k in range(1, n):
        x, y, bw, bh, a = st[k]
        fill = float(a) / max(1, bw * bh)
        if fill >= LINE_FILL and max(bw, bh) >= BAR * min(bw, bh):
            continue
        if float(a) / area > best[0]:
            best = (float(a) / area, (x, y, x + bw, y + bh), fill)
    return best


def analyse(img, p, lay, info=None):
    """One placed visual image: candidates [{module, pattern, score, bbox, polygon, view, ...}] and each module's view
    (the modules judged: enough of their glass in their crop)."""
    cs = crops(img, p, lay, info)
    for c in cs:
        c.update(_features(c["crop"]))
        c["patch"] = _largest(c["odd"], c["area"])
    if len(cs) < MIN_NEIGHBOURS + 1:
        return [], {c["index"]: c["view"] for c in cs}
    xy = lay.centres[[c["index"] for c in cs]]
    cands = []
    for k, c in enumerate(cs):
        d = np.hypot(*(xy - xy[k]).T)
        near = [cs[j] for j in np.where((d <= NEIGHBOURS_M) & (d > 0))[0]]
        nb = [n for n in near if n["glass"] >= MIN_GLASS]
        if len(near) < MIN_NEIGHBOURS or len(nb) < MIN_NEIGHBOURS:
            continue
        veg_m = float(np.median([n["veg"] for n in near]))
        found = []
        if c["veg"] >= VEG_SHARE and c["veg"] >= 2 * veg_m and c["veg"] - veg_m >= VEG_SHARE:
            found.append(("vegetation", c["veg"], None))
        if c["glass"] < MIN_GLASS and not found:
            continue                              # too little of its glass in its crop to judge it otherwise
        tone_m, tone_s = _robust([n["tone"] for n in nb], TONE_SPREAD)
        edge_m, edge_s = _robust([n["edges"] for n in nb], EDGE_SPREAD)
        patch_m = float(np.median([n["patch"][0] for n in nb]))
        patch_share, box, fill = c["patch"] if c["glass"] >= MIN_GLASS else (0.0, None, 0.0)
        if patch_share >= PATCH_SHARE and patch_share - patch_m >= PATCH_SHARE:
            # thin lines (little of their box filled) are cracks or scratches, not a patch of something on the glass
            found.append(("texture" if fill < LINE_FILL else "patch", (patch_share - patch_m) / PATCH_SHARE, box))
        dz = (c["tone"] - tone_m) / tone_s if c["glass"] >= MIN_GLASS else 0.0
        if abs(dz) >= TONE_Z and abs(c["tone"] - tone_m) >= TONE_MIN:
            found.append(("tone", abs(dz) / TONE_Z, None))
        ez = (c["edges"] - edge_m) / edge_s if c["glass"] >= MIN_GLASS else 0.0
        if ez >= TEXTURE_Z and c["edges"] - edge_m >= TEXTURE_MIN:
            found.append(("texture", ez / TEXTURE_Z, None))
        if not found:
            continue
        pat, score, box = max(found, key=lambda f: (f[0] == "vegetation", f[2] is not None, f[1]))   # vegetation names itself; an outlined area next
        if box is not None:                       # the patch's own outline in the image
            pts = np.float32([[box[0], box[1]], [box[2], box[1]], [box[2], box[3]], [box[0], box[3]]]).reshape(-1, 1, 2)
            poly = cv2.perspectiveTransform(pts, np.linalg.inv(c["M"])).reshape(-1, 2)
        else:
            poly = c["poly"]
        x0, y0 = np.floor(poly.min(0)); x1, y1 = np.ceil(poly.max(0))
        cands.append({"module": {"index": c["index"], "row": int(lay.f["modules"][c["index"]][1]), "pos": int(lay.f["modules"][c["index"]][2])},
                      "pattern": pat, "patternText": PATTERNS[pat], "score": round(float(score), 2), "others": [f[0] for f in found if f[0] != pat],
                      "polygon": [round(float(v), 1) for v in poly.reshape(-1)], "bbox": [int(x0), int(y0), int(x1), int(y1)],
                      "tone": round(c["tone"] - tone_m, 1), "veg": round(c["veg"], 3), "patchShare": round(patch_share, 4),
                      "edges": round(c["edges"] - edge_m, 3), "neighbours": len(nb)})
    return cands, {c["index"]: c["view"] for c in cs}


def scan(images, placements, layout_file, read_image, progress=None):
    """images: [{id}] of one data set; placements: {id: images/{id}.layout}; read_image(id) gives its pixels (BGR, the
    original: at the medium copy's size a module is too few pixels to see its frames and marks). Each image's alignment
    to the modules it shows (snapped: info) is returned with it (align), for showing its modules where they are.
    Returns {images: {id: {findings, modules, align}}, summary}."""
    lay = lp.Layout(layout_file)
    per, views, aligned = {}, {}, {}
    usable = [im for im in images if module_scan.usable(placements.get(im["id"]))]
    for k, im in enumerate(usable):
        if progress:
            progress("Looking at the modules: %d of %d images" % (k + 1, len(usable)))
        img = read_image(im["id"])
        if img is None:
            continue
        info = {}
        cands, v = analyse(img, placements[im["id"]], lay, info)
        per[im["id"]] = cands
        if info:
            aligned[im["id"]] = info
        for i, x in v.items():
            views.setdefault(i, []).append((x, im["id"]))
    found_in = {}
    for iid, cs in per.items():
        for c in cs:
            found_in.setdefault(c["module"]["index"], set()).add(iid)
    out, counts = {}, {}
    for iid, cs in per.items():
        kept = []
        for c in cs:
            i = c["module"]["index"]
            best_view, best = min(views[i])
            if best != iid:
                continue                                   # judged where the module is nearest the centre
            if len(views[i]) >= 2 and len(found_in[i]) < 2:
                continue                                   # in one view only: a reflection or glare, not the module
            c["views"] = {"seen": len(views[i]), "confirmed": len(found_in[i])}
            c["view"] = round(float(best_view), 2)
            notes = []
            if len(views[i]) > 1:
                notes.append("seen in %d images, unlike its neighbours in %d" % (len(views[i]), len(found_in[i])))
            if best_view > CORE_VIEW:
                c["edgeOnly"] = True
                notes.append("seen only near the edge of the images: less sure there")
            c["note"] = "; ".join(notes) or None
            counts[c["pattern"]] = counts.get(c["pattern"], 0) + 1
            kept.append(c)
        out[iid] = {"findings": kept, "modules": sum(1 for v in views.values() if any(x[1] == iid for x in v)),
                    "align": aligned.get(iid)}
    return {"images": out, "summary": {"images": len(images), "judged": len(per), "modules": len(views), "counts": counts,
                                       "edgeOnly": sum(1 for v in views.values() if min(v)[0] > CORE_VIEW)}}
