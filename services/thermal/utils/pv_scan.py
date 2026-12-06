"""PV thermography scan of a data set: thermal abnormalities of PV modules from their temperature difference to normal
modules, judged across the whole flight, following IEA-PVPS T13-10:2018 ("Review on Infrared and Electroluminescence
Imaging for PV Field Applications"), sections 2.2.2 and 2.3.4. All numbers are settings (DEFAULTS, overridden by the
asset class profile's thermal.pv); nothing here claims IEC TS 62446-3 compliance.

Per image (temperature maps from utils/temperature_map.py):
  module mask     PV module surface: large, uniform, rectangular regions of one temperature class (holes filled, so
                  hot spots inside a module count as module); the whole image when none is found (flagged)
  reference       median of the normal module pixels (abnormal ones left out); spread = robust deviation
  candidates      connected module areas more than minDeltaT above the reference; smooth gradients below
                  naturalGradient (no step at their edge) are left out as natural inhomogeneity
Across the data set:
  module size     median area of clearly separate, module-shaped regions (for the pattern of an abnormality)
  reference trend images whose reference jumps away from the flight's running median (passing clouds, wind) are flagged
  abnormal share  more than maxAbnormalShare of the modules abnormal is reported (quality or installation issue)
Each abnormality: the module it is on (module_of: its row cut into modules by the frame period; for a module
classifier's crop), pattern (cell, substring, module, string; abnormality when the module size isn't known), ΔT
(hottest pixel to the reference), ΔT projected to nominal irradiance when the irradiance is known (ΔT grows in
proportion to irradiance, T13-10 eq. TDIFF), and the rule it meets (action, severity level, profile class).
"""
import copy

import cv2
import numpy as np

SOURCE = "IEA-PVPS T13-10:2018, §2.2.2 and §2.3.4"

DEFAULTS = {
    "method": "pv-iea-t13",
    "minIrradiance": 600,           # W/m², below this the image is flagged (T13-10 §2.2.4: > 600 W/m²)
    "nominalIrradiance": 1000,      # W/m², ΔT is projected to this
    "projectToNominal": True,
    "assumedIrradiance": None,      # W/m² to assume when none is recorded (None: don't project, say so)
    "minDeltaT": 2.5,               # K, smaller differences may be artificial (§2.2.2)
    "naturalGradient": 8.0,         # K, natural inhomogeneity within a module (§2.2.2)
    "maxAbnormalShare": 0.10,       # of modules (§2.3.4)
    "maxWind": None,                # m/s; "low wind speed" has no number in T13-10
    "referenceJump": 3.0,           # K from the flight's running median (and 3 robust deviations)
    "minAreaPx": 4,
    "rules": {
        "cell": {"bands": [{"min": 10, "action": "monitor", "level": 1}, {"min": 20, "action": "replace", "level": 3}], "class": "hot-spot"},
        "abnormality": {"bands": [{"min": 10, "action": "monitor", "level": 1}, {"min": 20, "action": "replace", "level": 3}], "class": "hot-spot"},
        "substring": {"bands": [{"min": 2.5, "action": "replace-diode", "level": 2}], "class": "bypass-diode"},
        "module": {"bands": [{"min": 2.5, "action": "check-wiring", "level": 2}], "class": "module-offline"},
        "string": {"bands": [{"min": 2.5, "action": "check-wiring", "level": 2}], "class": "module-offline"},
    },
}

ACTIONS = {
    "monitor": "Heated cells: watch in the next thermographic inspection",
    "replace": "Hot spot: replace the module",
    "replace-diode": "Activated bypass diode: replace the module",
    "check-wiring": "Module(s) warmer than the rest: may be disconnected, check the wiring",
    "inspect": "Clear thermal abnormality: inspect the module, consider replacing it",
    "check-equipment": "Equipment hotter than its limit: check it",
}
PATTERNS = {"cell": "hot cell(s)", "substring": "substring (bypass diode)", "module": "whole module", "string": "modules in series",
            "abnormality": "thermal abnormality", "component": "equipment"}


def settings(overrides):
    """DEFAULTS with the profile's values (rules replaced per pattern)."""
    s = copy.deepcopy(DEFAULTS)
    for k, v in (overrides or {}).items():
        if k == "rules" and isinstance(v, dict):
            s["rules"].update(v)
        elif v is not None or k == "assumedIrradiance":
            s[k] = v
    return s


def _regions(mask, min_area):
    """Outer contours of a binary mask with their area, rectangularity and minimum-area rectangle."""
    contours, _ = cv2.findContours(mask.astype(np.uint8), cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    out = []
    for c in contours:
        area = cv2.contourArea(c)
        if area < min_area:
            continue
        (cx, cy), (rw, rh), angle = cv2.minAreaRect(c)
        rect = area / max(1.0, rw * rh)
        out.append({"contour": c, "area": float(area), "rect": float(rect), "long": float(max(rw, rh)), "short": float(min(rw, rh))})
    return out


def _solid(region, mask, h, w):
    """Share of a region's outline that is inside the mask (the ground around modules is full of holes)."""
    inside = np.zeros((h, w), np.uint8)
    cv2.drawContours(inside, [region["contour"]], -1, 1, thickness=cv2.FILLED)
    sel = inside.astype(bool)
    return float(mask[sel].mean()) if sel.any() else 0.0, sel


EDGE = 2   # px the 5 x 5 smoothness window takes off a module's edge


def _smooth_limit(sd):
    """The local variation (K) below which a pixel is smooth: the split between the smooth (modules) and the speckled
    (ground) groups of the image's variation values (Otsu on their logarithm), kept within 0.25..1 K."""
    v = np.log(np.clip(sd, 0.02, 20)).astype(np.float32)
    lo, hi = float(v.min()), float(v.max())
    if hi - lo < 0.3:
        return 0.6
    u8 = ((v - lo) / (hi - lo) * 255).astype(np.uint8).reshape(-1, 1)
    t, _ = cv2.threshold(u8, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
    return float(np.clip(np.exp(lo + t / 255 * (hi - lo)), 0.25, 1.0))


def _period(fill, r):
    """The repeat length (px) of the module frames along a row of touching modules: the row straightened, averaged
    across its width, detrended, and the first clear autocorrelation peak; None when there is none."""
    (cx, cy), (rw, rh), angle = cv2.minAreaRect(r["contour"])
    if rw < rh:                                  # turn so the row runs along x
        rw, rh, angle = rh, rw, angle + 90
    rot = cv2.getRotationMatrix2D((cx, cy), angle, 1.0)
    strip = cv2.warpAffine(fill, rot, fill.shape[::-1], flags=cv2.INTER_LINEAR)
    x0, x1 = int(cx - rw / 2) + 2, int(cx + rw / 2) - 2
    y0, y1 = int(cy - rh / 2) + 2, int(cy + rh / 2) - 2
    if x1 - x0 < 30 or y1 - y0 < 3 or x0 < 0 or y0 < 0 or x1 > fill.shape[1] or y1 > fill.shape[0]:
        return None
    prof = np.median(strip[y0:y1, x0:x1], axis=0)
    k = max(3, int(rh))
    prof = prof - np.convolve(prof, np.ones(k) / k, mode="same")
    prof = prof[k // 2: len(prof) - k // 2]
    if len(prof) < 30 or prof.std() < 0.05:
        return None
    ac = np.correlate(prof - prof.mean(), prof - prof.mean(), mode="full")[len(prof) - 1:]
    ac = ac / ac[0]
    lo, hi = max(4, int(0.3 * rh)), min(len(ac) - 2, int(3.5 * rh))
    for lag in range(lo, hi):
        if ac[lag] > ac[lag - 1] and ac[lag] >= ac[lag + 1] and ac[lag] > 0.2:
            # where the frames fall: the profile folded by the period, its strongest line (a frame is a cooler or
            # warmer line across the row), as a distance from the row's start
            folded = np.array([prof[i::lag].mean() for i in range(lag)])
            dev = np.abs(folded - folded.mean())
            line = int(np.argmax(np.convolve(dev, np.ones(3) / 3, mode="same")))
            r["phase"] = float(((x0 + k // 2 + line) - (cx - rw / 2)) % lag)
            return float(lag)
    return None


def module_mask(t):
    """(mask, regions, side) for a °C map with NaN for no reading; side: 'hot' or 'cold' (modules warmer or cooler than
    the rest of the image), None when no module surface is found.

    Modules are smooth surfaces and the ground around them (soil, vegetation, gravel) is speckled, whichever is warmer:
    the modules are the large, solid, rectangular regions of low local temperature variation that are even in
    temperature and similar to each other. Smaller smooth pieces lined up with them and no wider (a warmer module or
    substring, cut off by the step at its border) are added to them. Regions are filled with their holes (so hot spots
    inside a module count as module), and grown back over the EDGE band the smoothness window takes off, where the
    temperature is module-like."""
    valid = np.isfinite(t)
    fill = np.where(valid, t, np.nanmedian(t)).astype(np.float32)
    mean = cv2.blur(fill, (5, 5))
    sq = cv2.blur(fill * fill, (5, 5))
    sd = np.sqrt(np.maximum(sq - mean * mean, 0))
    h, w = t.shape
    smooth = (valid & (sd < _smooth_limit(sd[valid]))).astype(np.uint8)
    smooth = cv2.morphologyEx(smooth, cv2.MORPH_CLOSE, np.ones((3, 3), np.uint8))   # bridge thin cell and module lines
    closed = smooth
    min_area = max(30.0, 0.002 * h * w)
    # rows of modules touching speckled ground can merge with it into ragged shapes: if none is found, again with the
    # thin links between them cut (a wider opening)
    for k in (3, 7):
        smooth = cv2.morphologyEx(closed, cv2.MORPH_OPEN, np.ones((k, k), np.uint8))
        regions = []
        for r in _regions(smooth, 12):
            if r["rect"] < 0.6:
                continue
            r["solid"], sel = _solid(r, smooth, h, w)
            vals = fill[sel & smooth.astype(bool)]
            if vals.size < 12:
                continue
            r["median"] = float(np.median(vals))
            r["even"] = float(np.percentile(vals, 90) - np.percentile(vals, 10))
            r["angle"] = cv2.minAreaRect(r["contour"])[2] % 90
            regions.append(r)
        main = [r for r in regions if r["area"] >= min_area and r["solid"] >= 0.85 and r["rect"] >= 0.8 and r["even"] <= 5]
        if main:   # similar temperature to each other: modules (smooth ground patches usually aren't)
            weights = np.array([r["area"] for r in main])
            centre = float(np.median(np.repeat([r["median"] for r in main], np.maximum(1, (weights / weights.min()).astype(int)))))
            main = [r for r in main if abs(r["median"] - centre) <= 4]   # warmer abnormal modules join their row as pieces
        if main and sum(r["area"] for r in main) >= 0.05 * h * w:
            break
    else:
        return valid, [], None
    mask = np.zeros((h, w), np.uint8)
    cv2.drawContours(mask, [r["contour"] for r in main], -1, 1, thickness=cv2.FILLED)
    near = cv2.dilate(mask, np.ones((13, 13), np.uint8)).astype(bool)   # across the step band (two smoothness windows)
    width = max(r["short"] for r in main)
    chosen = {id(r) for r in main}
    for r in regions:
        if id(r) in chosen or r["solid"] < 0.85 or r["rect"] < 0.8 or r["short"] > 1.25 * width + 2 * EDGE:
            continue
        aligned = any(min(abs(r["angle"] - m["angle"]), 90 - abs(r["angle"] - m["angle"])) <= 12 for m in main)
        piece = np.zeros((h, w), np.uint8)
        cv2.drawContours(piece, [r["contour"]], -1, 1, thickness=cv2.FILLED)
        if aligned and (piece.astype(bool) & near).any():
            mask |= piece
    mask = cv2.morphologyEx(mask, cv2.MORPH_CLOSE, np.ones((9, 9), np.uint8))       # join a piece to its module
    out = [r for r in _regions(mask, min_area) if r["rect"] >= 0.6]
    if not out:
        return valid, [], None
    filled = np.zeros((h, w), np.uint8)
    cv2.drawContours(filled, [r["contour"] for r in out], -1, 1, thickness=cv2.FILLED)   # with their holes
    typical = float(np.median(fill[filled.astype(bool)]))
    edge = cv2.dilate(filled, np.ones((2 * EDGE + 1, 2 * EDGE + 1), np.uint8)).astype(bool) & (np.abs(fill - typical) <= 3)
    m = (filled.astype(bool) | edge) & valid
    for r in out:
        (cx, cy), (rw, rh), angle = cv2.minAreaRect(r["contour"])
        if rw < rh:                              # along the row = x, as in _period
            rw, rh, angle = rh, rw, angle + 90
        r["frame"] = {"cx": float(cx), "cy": float(cy), "rw": float(rw) + 2 * EDGE, "rh": float(rh) + 2 * EDGE, "angle": float(angle)}
        r["period"] = _period(fill, r) if r["rect"] >= 0.75 and r["long"] / max(1.0, r["short"]) >= 2.5 else None
        if r["rect"] >= 0.75:   # true size: the smoothness window takes EDGE px off each side
            r["long"] += 2 * EDGE; r["short"] += 2 * EDGE; r["area"] = r["long"] * r["short"] * r["rect"]
    rest = valid & ~m
    side = "hot" if rest.any() and np.median(fill[m]) >= np.median(fill[rest]) else "cold"
    return m, out, side


def _robust(values):
    med = float(np.median(values))
    return med, float(1.4826 * np.median(np.abs(values - med)))


def analyse_image(t, s):
    """Mask, reference and candidate areas of one map (before the data set's module size is known)."""
    mask, regions, found = module_mask(t)
    if found is None:      # no module surface: the whole image would include the ground, so don't look for abnormalities
        vals = t[np.isfinite(t)]
        ref, spread = _robust(vals)
        return {"reference": round(ref, 2), "spread": round(spread, 2), "maskShare": 0.0, "maskFound": False, "side": None,
                "moduleArea": 0.0, "regions": [], "candidates": []}
    vals = t[mask]
    ref, _ = _robust(vals)
    normal = vals[vals - ref <= s["minDeltaT"]]           # leave the abnormal ones out of the reference
    ref, spread = _robust(normal if normal.size > 50 else vals)
    hot = (mask & (t - ref > s["minDeltaT"])).astype(np.uint8)
    n, labels, stats, cents = cv2.connectedComponentsWithStats(hot, connectivity=8)
    fill = np.where(np.isfinite(t), t, ref)
    # a module's outermost band may hold some ground (its rectangle is grown back by EDGE): an area wholly in it isn't
    inner = cv2.erode(mask.astype(np.uint8), np.ones((2 * EDGE + 3, 2 * EDGE + 3), np.uint8)).astype(bool)
    cands = []
    for i in range(1, n):
        area = int(stats[i, cv2.CC_STAT_AREA])
        if area < s["minAreaPx"]:
            continue
        blob = labels == i
        if (blob & inner).sum() < max(2, 0.3 * area):
            continue
        tmax, tmean = float(fill[blob].max()), float(fill[blob].mean())
        ring = cv2.dilate(blob.astype(np.uint8), np.ones((5, 5), np.uint8)).astype(bool) & ~blob & mask
        step = tmean - float(fill[ring].mean()) if ring.any() else tmean - ref
        dt = tmax - ref
        if dt < s["naturalGradient"] and step < s["minDeltaT"]:
            continue                                       # a smooth gradient, not a step: natural inhomogeneity
        ys, xs = np.nonzero(blob)
        rect = cv2.minAreaRect(np.column_stack([xs, ys]).astype(np.float32))
        x, y, bw, bh = (int(v) for v in stats[i, :4])
        where = next((j for j, r in enumerate(regions) if cv2.pointPolygonTest(r["contour"], (float(cents[i][0]), float(cents[i][1])), False) >= 0), None)
        cands.append({"region": where, "bbox": [x, y, x + bw, y + bh], "area": area, "atEdge": x <= 1 or y <= 1 or x + bw >= t.shape[1] - 1 or y + bh >= t.shape[0] - 1, "tmax": round(tmax, 2), "tmean": round(tmean, 2),
                      "deltaT": round(dt, 2), "step": round(step, 2), "centre": [float(cents[i][0]), float(cents[i][1])],
                      "long": float(max(rect[1])), "short": float(max(1.0, min(rect[1])))})
    return {"reference": round(ref, 2), "spread": round(spread, 2), "maskShare": round(float(mask.mean()), 3), "maskFound": found is not None, "side": found,
            "moduleArea": float(mask.sum()), "regions": [{"area": r["area"], "rect": r["rect"], "long": r["long"], "short": r["short"],
                                                          "period": r.get("period"), "phase": r.get("phase"), "frame": r.get("frame")} for r in regions],
            "candidates": cands}


def module_size(images, aspect=(1.5, 2.2)):
    """Module area (map px) across the data set, or None: from the frame period along rows of touching modules (one
    side of a module) and how many modules fit across the row's width with a usual module aspect ratio; else from
    separate module-shaped regions."""
    sizes = []
    for im in images:
        for r in im["regions"]:
            p = r.get("period")
            if not p:
                continue
            best = None
            for ratio in np.linspace(aspect[0], aspect[1], 15):
                for other in (p * ratio, p / ratio):      # module portrait or landscape along the row
                    n = r["short"] / other
                    if n >= 0.8:
                        err = abs(n - round(n))
                        if best is None or err < best[0]:
                            best = (err, p * r["short"] / max(1, round(n)))
            if best and best[0] < 0.15:
                sizes.append(best[1])
    if len(sizes) >= 3:
        return float(np.median(sizes))
    # no rows with a clear frame period: separate module-shaped regions (a short row can look like one, so second)
    single = [r["area"] for im in images for r in im["regions"] if r["rect"] >= 0.85 and 1.3 <= r["long"] / max(1.0, r["short"]) <= 2.4]
    return float(np.median(single)) if len(single) >= 5 else None


def module_of(c, regions, module_px):
    """The module a candidate is on, as {poly: [x, y] x 4 (map px), box: [x0, y0, x1, y1]}, or None: its row cut into
    modules by the frame period and where the frames fall (and across it into as many modules as fit), or its region
    when that is one module. For a module classifier's crop of exactly one module (services/ai-trainer)."""
    r = regions[c["region"]] if c.get("region") is not None and c["region"] < len(regions) else None
    if not r or not r.get("frame") or not module_px:
        return None
    f = r["frame"]
    rot = cv2.getRotationMatrix2D((f["cx"], f["cy"]), f["angle"], 1.0)
    inv = cv2.invertAffineTransform(rot)
    start, end = f["cx"] - f["rw"] / 2, f["cx"] + f["rw"] / 2
    top, bottom = f["cy"] - f["rh"] / 2, f["cy"] + f["rh"] / 2
    if r.get("period") and r.get("phase") is not None:
        p = r["period"]
        across = module_px / p
        n = max(1, int(round(f["rh"] / across)))
        a = f["rh"] / n
        u, v = rot @ np.array([c["centre"][0], c["centre"][1], 1.0])
        k = np.floor((u - start - r["phase"]) / p)
        u0 = max(start, start + r["phase"] + k * p); u1 = min(end, start + r["phase"] + (k + 1) * p)
        j = min(n - 1, max(0, int(np.floor((v - top) / a))))
        v0, v1 = top + j * a, top + (j + 1) * a
        if u1 - u0 < 0.4 * p:                   # a sliver at the row's end: the whole end module
            u0, u1 = (start, min(end, start + p)) if u0 <= start + 1 else (max(start, end - p), end)
    elif 0.6 <= r["area"] / module_px <= 1.6:   # a separate module
        u0, u1, v0, v1 = start, end, top, bottom
    else:
        return None
    pts = np.array([[u0, v0, 1], [u1, v0, 1], [u1, v1, 1], [u0, v1, 1]], np.float64) @ inv.T
    xs, ys = pts[:, 0], pts[:, 1]
    return {"poly": [round(float(x), 1) for xy in pts for x in xy], "box": [round(float(xs.min()), 1), round(float(ys.min()), 1),
                                                                            round(float(xs.max()), 1), round(float(ys.max()), 1)]}


def pattern(c, module_px, same_image):
    """The pattern of an abnormality, from its size relative to a module and its shape."""
    if not module_px:
        return "abnormality"
    frac = c["area"] / module_px
    if frac >= 0.6:
        modules = [o for o in same_image if o is not c and o["area"] / module_px >= 0.6]
        return "string" if modules or frac >= 1.6 else "module"   # touching warm modules make one larger area
    if frac >= 0.15 and c["long"] / c["short"] >= 2:
        return "substring"
    return "cell"


def judge(dt_eval, rule):
    """The highest band of the rule the (projected) ΔT reaches, or None."""
    met = [b for b in rule.get("bands", []) if dt_eval >= b["min"]]
    return max(met, key=lambda b: b["min"]) if met else None


def scan(maps, s, irradiance=None, wind=None, progress=None):
    """maps: [{id, map (°C array, NaN for none), takenAt}] of one data set (map may be read only when asked for, see
    main.py: thousands of maps aren't held at once). Returns per-image results and a summary."""
    s = settings(s)
    images = {}
    for k, m in enumerate(maps):
        images[m["id"]] = analyse_image(m["map"], s)
        if progress:
            progress("Scanning: %d of %d" % (k + 1, len(maps)))
    order = sorted(maps, key=lambda m: m.get("takenAt") or "")
    module_px = module_size(list(images.values()))

    # the irradiance the differences are projected from
    irr, irr_source = (float(irradiance), "recorded") if irradiance else \
        ((float(s["assumedIrradiance"]), "assumed") if s.get("assumedIrradiance") else (None, "not recorded"))
    factor = (s["nominalIrradiance"] / irr) if (irr and s["projectToNominal"]) else 1.0
    data_set_flags = []
    if irr is None:
        data_set_flags.append("irradiance not recorded: differences are not projected to %d W/m²" % s["nominalIrradiance"])
    elif irr < s["minIrradiance"]:
        data_set_flags.append("irradiance %d W/m² is below the recommended minimum of %d W/m²" % (irr, s["minIrradiance"]))
    if sum(1 for im in images.values() if im["side"] == "cold") > len(images) / 2:
        data_set_flags.append("modules are cooler than their surroundings: abnormalities along module edges may be missed "
                              "until a plant layout gives the module outlines")
    if wind is not None and s.get("maxWind") is not None and wind > s["maxWind"]:
        data_set_flags.append("wind %.1f m/s is above the set limit of %.1f m/s" % (wind, s["maxWind"]))

    # images whose reference jumps away from the flight's running median
    refs = [images[m["id"]]["reference"] for m in order]
    _, ref_spread = _robust(np.array(refs)) if len(refs) >= 3 else (0, 0)
    for i, m in enumerate(order):
        im = images[m["id"]]
        im["flags"] = [] if im["maskFound"] else ["module surface not found: not scanned"]
        del im["side"]
        if len(refs) >= 5:
            window = refs[max(0, i - 3): i + 4]
            running = float(np.median(window))
            if abs(im["reference"] - running) > max(s["referenceJump"], 3 * ref_spread):
                im["flags"].append("reference %.1f °C is %.1f K off the flight's %.1f °C: conditions may have changed"
                                   % (im["reference"], im["reference"] - running, running))

    counts, deltas, abnormal_units = {}, [], 0.0
    for m in order:
        im = images[m["id"]]
        kept = []
        for c in im["candidates"]:
            c["pattern"] = pattern(c, module_px, im["candidates"])
            c["module"] = module_of(c, im["regions"], module_px)
            c["deltaTProjected"] = round(c["deltaT"] * factor, 2) if factor != 1.0 else None
            dt_eval = c["deltaTProjected"] if c["deltaTProjected"] is not None else c["deltaT"]
            rule = s["rules"].get(c["pattern"]) or s["rules"]["abnormality"]
            band = judge(dt_eval, rule)
            deltas.append(round(dt_eval, 1))
            if module_px:
                abnormal_units += min(1.0, c["area"] / module_px) if c["pattern"] in ("module", "string") else 1.0 / 3 if c["pattern"] == "substring" else 0.05
            if not band:
                continue                                   # e.g. a single cell under 10 K: normal, not listed
            c.update({"action": band["action"], "actionText": ACTIONS.get(band["action"], band["action"]), "level": band["level"],
                      "classKey": rule.get("class"), "patternText": PATTERNS.get(c["pattern"], c["pattern"]),
                      "rule": "%s ≥ %g K → %s" % (PATTERNS.get(c["pattern"], c["pattern"]), band["min"], band["action"]),
                      "note": "at the image edge: check it in the neighbouring image" if c["atEdge"] else None})
            counts[band["action"]] = counts.get(band["action"], 0) + 1
            kept.append(c)
        im["findings"] = kept
        # every abnormality measured, under the thresholds too, so a data set can be judged again under another rule
        # set without its maps (functions/src/rulesets.ts)
        im["candidates"] = [{k: c.get(k) for k in ("bbox", "area", "tmax", "tmean", "deltaT", "pattern", "atEdge", "module")} for c in im["candidates"]]
        for c in im["findings"]:
            c.pop("region", None)
        del im["regions"]

    modules_seen = sum(im["moduleArea"] for im in images.values()) / module_px if module_px else None
    share = round(abnormal_units / modules_seen, 3) if modules_seen else None
    if share is not None and share > s["maxAbnormalShare"]:
        data_set_flags.append("%d%% of the modules show abnormalities (over %d%%): look for a quality or installation cause"
                              % (round(share * 100), round(s["maxAbnormalShare"] * 100)))
    hist = {}
    for d in deltas:
        b = int(min(d, 40) // 2.5) * 2.5
        hist[b] = hist.get(b, 0) + 1
    return {
        "images": images,
        "summary": {
            "method": s["method"], "source": SOURCE, "images": len(maps), "modulePx": round(module_px, 1) if module_px else None,
            "irradiance": irr, "irradianceSource": irr_source, "projectionFactor": round(factor, 3) if factor != 1.0 else None,
            "references": [{"id": m["id"], "at": m.get("takenAt"), "reference": images[m["id"]]["reference"],
                            "flagged": len(images[m["id"]]["flags"]) > 0} for m in order],
            "counts": counts, "deltaTHistogram": [{"from": k, "count": v} for k, v in sorted(hist.items())],
            "abnormalShare": share, "flags": data_set_flags,
            "settings": {k: s[k] for k in ("minIrradiance", "nominalIrradiance", "projectToNominal", "assumedIrradiance", "minDeltaT",
                                           "naturalGradient", "maxAbnormalShare", "maxWind", "referenceJump")},
        },
    }
