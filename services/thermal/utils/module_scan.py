"""PV thermography module by module, for images placed on the asset's plant layout (utils/layout_place.py): the layout
says where each module is in the image, so only the modules are looked at (roads, soil and equipment never are), each
module is judged against the modules around it rather than the whole image, its outline tells the pattern, and a
module seen in several overlapping images is judged once, from its best view. Same settings and rules as
utils/pv_scan.py (IEA-PVPS T13-10:2018 starting values; nothing here claims IEC TS 62446-3 compliance).

Per image (placed snapped, by hand, or from the flight's correction with medium or high confidence):
  modules     the layout's modules wholly in the image, drawn at the placement (narrowed for turned trackers, the
              lens's distortion), each shrunk by MARGIN_M all round so placement error doesn't take in the ground
  reference   per module: the median of the modules within NEIGHBOURS_M around it (abnormal ones left out), so one
              side of the image being warmer (wind, the sun's angle, the image edge) isn't an abnormality
  pattern     from the hot pixels (over the reference by minDeltaT) and the module's outline: most of the module hot,
              a whole module (several in a row: a string); one third across its width hot, a substring (each bypass
              diode protects a third of the cells, in strips along the module's length); a small area, cells
  mismatch    panels in the image where the layout has none, or modules of the layout with no panel seen, are
              flagged for a person to check (an extension the drawing doesn't show, modules removed)
Across the data set: each module's abnormality is reported from the image where the module is nearest the centre
(least lens distortion and lean); the other images that see it confirm it (views: seen, confirmed). With enough
overlap (about 70 %) every module is seen inside the central zone (CORE_VIEW) of some image; one seen only further out
is still judged, from its best view, and marked so (edgeOnly): its temperatures and outline are less sure there.
Images without a usable placement are scanned as before (utils/pv_scan.py).

Equipment (inverter and transformer stations, combiner boxes) is judged on its own limit, not against the modules: the
drawing's rectangles on equipment layers (equipment_from), each hotter than componentMaxTemp anywhere inside it (shrunk
by EQUIPMENT_MARGIN_M) is filed once, from its best view, as 'component'. Ground, vegetation and racking are never
judged: only modules and equipment are looked at.
"""
import math
import re

import cv2
import numpy as np

from utils import layout_place as lp
from utils import pv_scan

MARGIN_M = 0.12           # each module shrunk by this much all round (placement error, frames)
NEIGHBOURS_M = 8.0        # modules within this distance are a module's neighbours
MIN_NEIGHBOURS = 4
MIN_MODULE_PX = 30        # modules smaller than this in the image are too small to judge
MISMATCH_SHARE = 0.03     # panel area outside the layout (share of the image) that is flagged
MISSING_MODULES = 4       # this many layout modules with no panel seen are flagged
CORE_VIEW = 0.6           # the central zone: within this share of the half diagonal from an image's centre
EDGE_PX = 2               # a hot cell within this many pixels (beyond the margin) of a module's edge touches it
GROUND_EDGE_PX = 3        # ground pixels beside a hot area at a module's edge needed to compare it with (_ground_at_edge)
EQUIPMENT_LAYERS = re.compile(r"PDT|PDL|POSTE|ONDUL|INVERT|TRANSFO|COMBIN|BOITE|STATION|SKID|SHELTER|CABIN", re.I)
EQUIPMENT_SIZE = (1.0, 40.0)   # sides of an equipment outline (m)
EQUIPMENT_MARGIN_M = 0.3       # equipment outlines shrunk by this all round (placement error, the ground beside it)
EQUIPMENT_LABEL_M = 25.0       # a label this near names the equipment
EQUIPMENT_PER_LAYER = 40       # a layer with more matching rectangles than this is an array (module tables named after their
                               # station, VAL-STI-PDT1-2T), not equipment


def usable(p):
    """Whether a placement is good enough to judge modules by it (from its twin too: utils/layout_place.py)."""
    return bool(p and p.get("method") in ("snapped", "manual", "flight", "twin")
                and not (p.get("method") in ("flight", "twin") and p.get("confidence") == "low")
                and p.get("gsd") and p.get("modules", 1) != 0)


def equipment_from(extract, layout_file):
    """Equipment outlines from the drawing the layout was read from (its extract: services/plant-layout): rectangles on
    equipment layers (stations, inverters, combiner boxes), each named by the nearest label, in layout metres:
    [{name, layer, x, y, w, h, angle}]. The layout's origin is subtracted (a layout turned from its drawing is not)."""
    if not extract:
        return []
    ox, oy = layout_file["origin"]
    # labels with letters (PDT 4, Inverter 2): a drawing's numbers (row numbers, levels) don't name equipment
    texts = [(str(t.get("text") or "").strip(), float(t["x"]), float(t["y"])) for t in extract.get("texts", [])
             if t.get("text") and "x" in t and len(re.findall(r"[A-Za-z]", str(t["text"]))) >= 2]
    out = []
    rects = [r for r in extract.get("rects", []) if EQUIPMENT_LAYERS.search(str(r[5]))
             and EQUIPMENT_SIZE[0] <= min(r[2], r[3]) and max(r[2], r[3]) <= EQUIPMENT_SIZE[1]]
    per_layer = {}
    for r in rects:
        per_layer[r[5]] = per_layer.get(r[5], 0) + 1
    lay = lp.Layout(layout_file)
    for r in rects:
        cx, cy, w, h, a, layer = r[:6]
        if per_layer[layer] > EQUIPMENT_PER_LAYER or len(lay.near(cx - ox, cy - oy, 0.5)):
            continue                                       # module tables, or a rectangle on the layout's modules
        near = sorted((math.hypot(x - cx, y - cy), t) for t, x, y in texts if math.hypot(x - cx, y - cy) <= EQUIPMENT_LABEL_M)
        out.append({"name": near[0][1] if near else str(layer), "layer": str(layer), "x": cx - ox, "y": cy - oy, "w": float(w), "h": float(h),
                    "angle": float(a or 0.0)})
    return out


def _equipment_corners(e, margin):
    """An equipment outline's corners (layout metres), shrunk by margin."""
    t = math.radians(e["angle"])
    u, v = np.array([math.cos(t), math.sin(t)]), np.array([-math.sin(t), math.cos(t)])
    hw, hh = max(0.1, e["w"] / 2 - margin), max(0.1, e["h"] / 2 - margin)
    c = np.array([e["x"], e["y"]])
    return np.array([c - hw * u - hh * v, c + hw * u - hh * v, c + hw * u + hh * v, c - hw * u + hh * v])


def analyse_equipment(t, p, equipment, limit):
    """One placed image's equipment wholly in view, each hotter than limit (°C): candidates (pattern 'component'), and
    each one's view (its distance from the image centre, for the best view)."""
    if not equipment or limit is None:
        return [], {}
    h, w = t.shape
    pose = {**p, "w": w, "h": h, "gsd": p["gsd"] * p["w"] / w}
    cands, views = [], {}
    for k, e in enumerate(equipment):
        uv = lp.to_pixels(pose, w, h, _equipment_corners(e, EQUIPMENT_MARGIN_M))
        if not ((uv[:, 0] >= 1).all() and (uv[:, 0] <= w - 2).all() and (uv[:, 1] >= 1).all() and (uv[:, 1] <= h - 2).all()):
            continue
        x0, y0 = np.floor(uv.min(0)).astype(int); x1, y1 = np.ceil(uv.max(0)).astype(int)
        m = np.zeros((h, w), np.uint8)
        cv2.fillPoly(m, [np.round(uv * 16).astype(np.int32)], 1, shift=4)
        vals = t[(m > 0) & np.isfinite(t)]
        if vals.size < MIN_MODULE_PX:
            continue
        c = uv.mean(0)
        views[k] = math.hypot(c[0] - w / 2, c[1] - h / 2) / math.hypot(w / 2, h / 2)
        tmax = float(vals.max())
        if tmax > limit:
            cands.append({"bbox": [int(x0), int(y0), int(x1) + 1, int(y1) + 1], "area": int(vals.size), "tmax": round(tmax, 2),
                          "tmean": round(float(vals.mean()), 2), "deltaT": round(tmax - limit, 2), "reference": round(float(limit), 2),
                          "pattern": "component", "atEdge": False, "equipment": k, "component": {"name": e["name"], "layer": e["layer"]}})
    return cands, views


def _modules_in_image(lay, p, w, h):
    """The layout modules in view: ([(index, polygon px (4, 2), centre px)] of those wholly in the image, the polygons
    of all those in view, partly too)."""
    idx = lay.near(p["x"], p["y"], math.hypot(w, h) / 2 * p["gsd"])
    if not len(idx):
        return [], []
    corners = lay.corners_for(p.get("wf", 1.0))[idx]
    uv = lp.to_pixels(p, w, h, corners.reshape(-1, 2)).reshape(-1, 4, 2)
    cuv = lp.to_pixels(p, w, h, lay.centres[idx])
    inside = (uv[..., 0] >= 1).all(1) & (uv[..., 0] <= w - 2).all(1) & (uv[..., 1] >= 1).all(1) & (uv[..., 1] <= h - 2).all(1)
    seen = (uv[..., 0] >= 0).any(1) & (uv[..., 0] < w).any(1) & (uv[..., 1] >= 0).any(1) & (uv[..., 1] < h).any(1)
    return [(int(idx[k]), uv[k], cuv[k]) for k in np.where(inside)[0]], [uv[k] for k in np.where(seen)[0]]


def analyse_placed(t, p, lay, s):
    """One placed image, module by module. Returns the per-image result (as pv_scan) with module candidates, or None
    when no module is wholly in view."""
    h, w = t.shape
    pose = {**p, "w": w, "h": h, "gsd": p["gsd"] * p["w"] / w}            # the map may be another size than placed
    mods, in_view = _modules_in_image(lay, pose, w, h)
    if not mods:
        return None
    fill = np.where(np.isfinite(t), t, np.nanmedian(t)).astype(np.float32)
    shrink = max(1, int(round(MARGIN_M / pose["gsd"])))
    gsd_px = pose["gsd"]
    layout_mask = np.zeros((h, w), np.uint8)                 # every module in view, those cut by the image edge too
    cv2.fillPoly(layout_mask, [np.round(q * 16).astype(np.int32) for q in in_view], 1, shift=4)
    stats = []
    for k, (i, poly, c) in enumerate(mods):
        x0, y0 = np.floor(poly.min(0)).astype(int); x1, y1 = np.ceil(poly.max(0)).astype(int)
        x0, y0, x1, y1 = max(0, x0), max(0, y0), min(w - 1, x1), min(h - 1, y1)
        m = np.zeros((y1 - y0 + 1, x1 - x0 + 1), np.uint8)
        cv2.fillPoly(m, [np.round((poly - [x0, y0]) * 16).astype(np.int32)], 1, shift=4)
        inner = cv2.erode(m, np.ones((2 * shrink + 1, 2 * shrink + 1), np.uint8)).astype(bool)
        if inner.sum() < MIN_MODULE_PX:
            continue
        vals = fill[y0:y1 + 1, x0:x1 + 1][inner]
        stats.append({"index": i, "poly": poly, "centre": c, "box": (x0, y0, x1, y1), "inner": inner, "median": float(np.median(vals)),
                      "area": int(inner.sum()), "row": int(lay.f["modules"][i][1]), "pos": int(lay.f["modules"][i][2]),
                      "xy": lay.centres[i]})
    if not stats:
        return None
    medians = np.array([m["median"] for m in stats])
    overall, spread = pv_scan._robust(medians)
    typical = medians[medians - overall <= s["minDeltaT"]]
    overall, spread = pv_scan._robust(typical if typical.size >= 3 else medians)
    xy = np.array([m["xy"] for m in stats])
    cands = []
    for k, m in enumerate(stats):
        d = np.hypot(*(xy - m["xy"]).T)
        near = (d <= NEIGHBOURS_M) & (d > 0)
        nb = medians[near]
        nb = nb[nb - overall <= s["minDeltaT"]]
        ref = float(np.median(nb)) if nb.size >= MIN_NEIGHBOURS else overall
        m["reference"] = ref
        x0, y0, x1, y1 = m["box"]
        patch = fill[y0:y1 + 1, x0:x1 + 1]
        hot = m["inner"] & (patch - ref > s["minDeltaT"])
        frac = float(hot.sum()) / m["area"]
        whole = m["median"] - ref
        tmax = float(patch[m["inner"]].max())
        if whole >= s["minDeltaT"] and frac >= 0.6:
            pat, dt, area_px = "module", whole, m["area"]
        else:
            # thirds across the module's width (strips along its length): the bypass diodes' substrings
            third = _third_of(m["poly"], x0, y0, patch.shape)
            shares = [float((hot & (third == j) & m["inner"]).sum()) / max(1, int(((third == j) & m["inner"]).sum())) for j in range(3)]
            j = int(np.argmax(shares))
            if shares[j] >= 0.5 and sorted(shares)[1] < 0.2:
                strip = (third == j) & m["inner"]
                pat, dt, area_px = "substring", float(np.median(patch[strip])) - ref, int(strip.sum())
            elif hot.any():
                blob = hot.astype(np.uint8)
                n, labels, st, _ = cv2.connectedComponentsWithStats(blob, connectivity=8)
                big = 1 + int(np.argmax(st[1:, cv2.CC_STAT_AREA])) if n > 1 else 0
                if not big or st[big, cv2.CC_STAT_AREA] < s["minAreaPx"]:
                    continue
                sel = labels == big
                step = float(patch[sel].mean()) - m["median"]
                dt = float(patch[sel].max()) - ref
                if dt < s["naturalGradient"] and step < s["minDeltaT"]:
                    continue                              # a smooth gradient across the module, not a step: natural
                if _ground_at_edge(sel, (x0, y0, x1, y1), fill, layout_mask, shrink + EDGE_PX + 1, s["minDeltaT"]):
                    continue                              # the ground's heat through a placement a little out: not a cell
                pat, area_px = "cell", int(sel.sum())
                ys, xs = np.nonzero(sel)
                cands.append(_cand(m, pat, dt, area_px, tmax, float(patch[sel].mean()), (x0 + xs.min(), y0 + ys.min(), x0 + xs.max() + 1, y0 + ys.max() + 1), w, h))
                continue
            else:
                continue
        if dt < s["minDeltaT"]:
            continue
        hot_box = (x0, y0, x1 + 1, y1 + 1)
        if pat == "substring":
            ys, xs = np.nonzero((third == j) & m["inner"])
            hot_box = (x0 + xs.min(), y0 + ys.min(), x0 + xs.max() + 1, y0 + ys.max() + 1)
        cands.append(_cand(m, pat, dt, area_px, tmax, m["median"], hot_box, w, h))

    # several warm modules side by side in a row: a string
    whole_mods = [c for c in cands if c["pattern"] == "module"]
    by_row = {}
    for c in whole_mods:
        by_row.setdefault(c["module"]["row"], []).append(c)
    for row in by_row.values():
        row.sort(key=lambda c: c["module"]["pos"])
        run = [row[0]]
        for c in row[1:] + [None]:
            if c is not None and c["module"]["pos"] - run[-1]["module"]["pos"] == 1:
                run.append(c)
                continue
            if len(run) >= 3:
                for r in run:
                    r["pattern"] = "string"
            run = [c] if c is not None else []

    # a "cell" at the edge of a module whose neighbour in the row is warm as a whole is that neighbour's heat (a
    # placement a decimetre or two out puts its edge inside this module): not filed
    warm = {(c["module"]["row"], c["module"]["pos"]) for c in cands if c["pattern"] in ("module", "string", "substring")}
    box_of = {m["index"]: m["box"] for m in stats}
    def leaked(c):
        if c["pattern"] != "cell":
            return False
        row, pos = c["module"]["row"], c["module"]["pos"]
        if (row, pos - 1) not in warm and (row, pos + 1) not in warm:
            return False
        x0, y0, x1, y1 = box_of[c["module"]["index"]]
        b = c["bbox"]
        edge = EDGE_PX + max(1, int(round(MARGIN_M / gsd_px)))
        return b[0] - x0 <= edge or b[1] - y0 <= edge or (x1 + 1) - b[2] <= edge or (y1 + 1) - b[3] <= edge
    cands = [c for c in cands if not leaked(c)]

    # does the image agree with the layout?
    flags = []
    own, _, side = pv_scan.module_mask(t)
    if side is not None:
        buffer = cv2.dilate(layout_mask, np.ones((2 * shrink * 3 + 1,) * 2, np.uint8)).astype(bool)
        extra = own & ~buffer
        extra = cv2.morphologyEx(extra.astype(np.uint8), cv2.MORPH_OPEN, np.ones((5, 5), np.uint8)).astype(bool)
        if extra.mean() > MISMATCH_SHARE:
            flags.append("panels in the image where the layout has none: check the layout here (an extension it doesn't show?)")
        missing = sum(1 for m in stats if own[m["box"][1]:m["box"][3] + 1, m["box"][0]:m["box"][2] + 1][m["inner"]].mean() < 0.3)
        if missing >= MISSING_MODULES:
            flags.append("%d modules of the layout show no panel in the image: check them (removed, covered, or the layout differs)" % missing)
    return {"reference": round(overall, 2), "spread": round(spread, 2), "maskShare": round(float(layout_mask.mean()), 3), "maskFound": True,
            "moduleArea": float(layout_mask.sum()), "modulesJudged": len(stats), "byModules": True, "flags": flags,
            "candidates": cands, "_view": {m["index"]: math.hypot(m["centre"][0] - w / 2, m["centre"][1] - h / 2) / math.hypot(w / 2, h / 2) for m in stats},
            "_modules": {m["index"]: m["area"] for m in stats}}


def _ground_at_edge(sel, box, fill, layout_mask, reach, step):
    """Whether a hot area of a module (sel, in the module's box) is the ground's heat: at the module's edge, with the
    ground just beyond the layout's modules (within reach px of it) as warm as it is. In summer the ground between the
    rows is warmer than the panels, and a placement a decimetre or two out takes a strip of it into a module's edge (Vinod's
    Solar block, July 2023: "hot cells" of 5 to 8 K on the modules' edges and the ground beside them). A real hot cell
    at a module's edge hotter than the ground beside it by more than step (the scan's minDeltaT) stays; one no hotter
    than that cannot be told from the ground's heat at the edge, and is not filed."""
    x0, y0, x1, y1 = box
    hh, ww = fill.shape
    X0, Y0, X1, Y1 = max(0, x0 - reach), max(0, y0 - reach), min(ww - 1, x1 + reach), min(hh - 1, y1 + reach)
    win = np.zeros((Y1 - Y0 + 1, X1 - X0 + 1), np.uint8)
    win[y0 - Y0:y1 - Y0 + 1, x0 - X0:x1 - X0 + 1] = sel
    grown = cv2.dilate(win, np.ones((2 * reach + 1,) * 2, np.uint8)).astype(bool)
    ring = grown & ~layout_mask[Y0:Y1 + 1, X0:X1 + 1].astype(bool)
    if ring.sum() < GROUND_EDGE_PX:
        return False                                          # not at the edge: nothing of the ground beside it
    # the ground is speckled and the strip taken in is its warmest part: its warm end against the strip's middle
    beside = float(np.percentile(fill[Y0:Y1 + 1, X0:X1 + 1][ring], 90))
    return float(np.median(fill[y0:y1 + 1, x0:x1 + 1][sel])) - beside < step


def _third_of(poly, x0, y0, shape):
    """Each pixel's third across the module's width (0, 1, 2), in strips along its length."""
    a, b, c = poly[0], poly[1], poly[3]
    e1, e2 = b - a, c - a                                   # the module's two sides from corner a
    short, long_ = (e1, e2) if np.hypot(*e1) < np.hypot(*e2) else (e2, e1)
    ys, xs = np.mgrid[0:shape[0], 0:shape[1]].astype(np.float32)
    px, py = xs + x0 - a[0], ys + y0 - a[1]
    s = (px * short[0] + py * short[1]) / max(1e-6, float(short @ short))
    return np.clip(np.floor(s * 3), 0, 2).astype(int)


def _cand(m, pat, dt, area_px, tmax, tmean, box, w, h):
    x0, y0, x1, y1 = (int(v) for v in box)
    return {"bbox": [x0, y0, x1, y1], "area": int(area_px), "tmax": round(tmax, 2), "tmean": round(tmean, 2), "deltaT": round(float(dt), 2),
            "reference": round(m["reference"], 2), "pattern": pat, "atEdge": x0 <= 1 or y0 <= 1 or x1 >= w - 1 or y1 >= h - 1,
            "module": {"index": m["index"], "row": m["row"], "pos": m["pos"]}}


def scan(maps, placements, layout_file, s, irradiance=None, wind=None, progress=None, placed_maps=None, equipment=None):
    """maps: [{id, map, takenAt}] of one data set; placements: {id: images/{id}.layout} (those placed on this layout).
    placed_maps: the placed images' maps for the second pass (main.py reads them again rather than holding them).
    Returns pv_scan.scan's result, with the placed images judged module by module."""
    base = pv_scan.scan(maps, s, irradiance, wind, progress)   # the flight as a whole (irradiance, reference trend) and the rest
    st = pv_scan.settings(s)
    lay = lp.Layout(layout_file)
    factor = base["summary"].get("projectionFactor") or 1.0
    per, views = {}, {}
    eq_per, eq_views = {}, {}
    limit = s.get("componentMaxTemp") if s else None
    second = placed_maps if placed_maps is not None else maps
    for k, mp in enumerate(second):
        p = placements.get(mp["id"])
        if progress:
            progress("Judging the modules: %d of %d" % (k + 1, len(second)))
        if not usable(p):
            continue
        ec, ev = analyse_equipment(mp["map"], p, equipment, limit)
        if ev:
            eq_per[mp["id"]] = ec
            for k, v in ev.items():
                eq_views.setdefault(k, []).append((v, mp["id"]))
        r = analyse_placed(mp["map"], p, lay, st)
        if r is None:
            base["images"][mp["id"]].update({"findings": [], "candidates": [], "byModules": True, "modulesJudged": 0,
                                             "flags": ["no modules of the layout wholly in view: not scanned"]})
            continue
        per[mp["id"]] = r
        for i, v in r["_view"].items():
            views.setdefault(i, []).append((v, mp["id"]))
    # each module's abnormality from its best view; the other views confirm it
    found_in, box_in = {}, {}
    for iid, r in per.items():
        for c in r["candidates"]:
            found_in.setdefault(c["module"]["index"], set()).add(iid)
            box_in.setdefault((c["module"]["index"], iid), c["bbox"])
    counts, judged = {}, 0
    for iid, r in per.items():
        im = base["images"][iid]
        kept, cands = [], []
        for c in r["candidates"]:
            i = c["module"]["index"]
            best_view, best = min(views[i])
            seen = len(views[i])
            c["views"] = {"seen": seen, "confirmed": len(found_in.get(i, ()))}
            c["deltaTProjected"] = round(c["deltaT"] * factor, 2) if factor != 1.0 else None
            cands.append({k: c.get(k) for k in ("bbox", "area", "tmax", "tmean", "deltaT", "pattern", "atEdge")})
            if best != iid:
                continue                                  # judged in the image where this module is nearest the centre
            dt_eval = c["deltaTProjected"] if c["deltaTProjected"] is not None else c["deltaT"]
            rule = st["rules"].get(c["pattern"]) or st["rules"]["abnormality"]
            band = pv_scan.judge(dt_eval, rule)
            if not band:
                continue
            note = None
            if seen > 1:
                note = "seen in %d images, abnormal in %d" % (seen, c["views"]["confirmed"])
            c["view"] = round(float(best_view), 2)
            if best_view > CORE_VIEW:
                c["edgeOnly"] = True
                note = (note + "; " if note else "") + "seen only near the edge of the images: less sure there"
            c.update({"action": band["action"], "actionText": pv_scan.ACTIONS.get(band["action"], band["action"]), "level": band["level"],
                      "classKey": rule.get("class"), "patternText": pv_scan.PATTERNS.get(c["pattern"], c["pattern"]),
                      "rule": "%s ≥ %g K → %s" % (pv_scan.PATTERNS.get(c["pattern"], c["pattern"]), band["min"], band["action"]),
                      "note": note, "byModule": True,
                      # the other images it is abnormal in, with its box in each: the same defect's other views (one finding,
                      # shown on each of them; labels there for training)
                      "otherViews": [{"image": o, "bbox": box_in[(i, o)]} for o in sorted(found_in.get(i, ())) if o != iid and (i, o) in box_in]})
            counts[band["action"]] = counts.get(band["action"], 0) + 1
            kept.append(c)
        judged += r["modulesJudged"]
        im.update({"findings": kept, "candidates": cands, "byModules": True, "modulesJudged": r["modulesJudged"],
                   "reference": r["reference"], "spread": r["spread"], "maskShare": r["maskShare"], "maskFound": True,
                   "flags": [f for f in im.get("flags", []) if "module surface not found" not in f] + r["flags"]})
    # equipment hotter than its limit: each from its best view, the others confirming it
    eq_found = {}
    for iid, cs in eq_per.items():
        for c in cs:
            eq_found.setdefault(c["equipment"], set()).add(iid)
    for iid, cs in eq_per.items():
        im = base["images"].setdefault(iid, {"findings": [], "candidates": [], "flags": []})
        for c in cs:
            k = c["equipment"]
            if min(eq_views[k])[1] != iid:
                continue
            level = 3 if c["deltaT"] >= 20 else 2
            c.update({"views": {"seen": len(eq_views[k]), "confirmed": len(eq_found[k])}, "deltaTProjected": None, "action": "check-equipment",
                      "actionText": pv_scan.ACTIONS["check-equipment"], "level": level, "classKey": "equipment-overheating",
                      "patternText": "equipment: %s" % c["component"]["name"], "byModule": False,
                      "rule": "equipment hotter than %g °C → check it%s" % (limit, " (20 K over: level 3)" if level == 3 else ""),
                      "note": "seen in %d images, hot in %d" % (len(eq_views[k]), len(eq_found[k])) if len(eq_views[k]) > 1 else None})
            im.setdefault("findings", []).append(c)
            counts["check-equipment"] = counts.get("check-equipment", 0) + 1
    # counts: images judged by module replace theirs
    other = {}
    for iid, im in base["images"].items():
        if iid in per or im.get("byModules"):
            continue
        for f in im.get("findings", []):
            other[f["action"]] = other.get(f["action"], 0) + 1
    for k, v in other.items():
        counts[k] = counts.get(k, 0) + v
    sm = base["summary"]
    sm["counts"] = counts
    sm["byModules"] = {"images": len(per), "modules": len(views), "judged": judged,
                       "edgeOnly": sum(1 for v in views.values() if min(v)[0] > CORE_VIEW),
                       "mismatch": sum(1 for r in per.values() if r["flags"])}
    return base
