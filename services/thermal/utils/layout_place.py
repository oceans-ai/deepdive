"""Nadir images placed on a PV plant layout (services/plant-layout makes the layout file): where each image is on the
drawing, so Review can draw the modules over it and a finding can be named by its module.

An image starts where its GPS and heading put it: the camera's position, the gimbal's yaw, and the ground size of a
pixel from the height above ground and the camera. That is usually 0.5 to 4 m out, about a row at a typical plant,
so each flight of a data set (images less than FLIGHT_GAP apart) is placed as a whole:

  snap    each image's module surface (from its temperatures: pv_scan.module_mask; from a visual image: panel_mask) is
          compared with the layout drawn at its GPS pose, for shifts up to SEARCH_M and turns up to 3°: a score for
          every shift (normalised correlation, -1..1).
  tie     overlapping images of a flight are tied to each other by their ground's own pattern (soil, grass, roads;
          the panels are left out, their rows look alike): each pair's GPS error difference, then every image's GPS
          error relative to the others, so the flight moves as one block and an image that can tell where it is (a
          plant edge, a road, a gap) tells the others too.
  flight  most of the GPS error is the same for a whole flight: a constant shift, plus one that turns with the drone
          (antenna to camera offset, a timing lag along the track), plus a small linear drift across the flight (a
          shift growing with the distance from its centre: ties measured at a slightly wrong scale add up along a
          line, the GPS drifts). The shift model that best explains every image's
          scores is found (candidates from the best shifts of single images and of pairs flown in different
          directions, each scored on all images), so a look-alike position a row away doesn't win for one image.
  place   each image takes its best score within NEAR_M of the flight model ('snapped'); one whose best turn is at an
          end of the turns tried (the drone turning: the gimbal's recorded yaw lags) is tried over WIDE_TURNS. Without a clear score there
          (no module surface found, or no modules in view) it takes the model's shift ('flight'), and without a
          model, its GPS ('gps').

The camera is calibrated per flight from its images with the most modules, each step kept only when it fits clearly
better (CALIBRATION_GAIN):
  scale   the ground size of a pixel comes from the height above ground and the camera's 35 mm equivalent focal
          length, which cameras often round (a wide camera saying 24 mm for 25.4 mm makes every distance 6 % too long,
          metres at the edge of the image). It also takes in the panels' height above the ground: seen straight down,
          panels 1.5 m up at 47 m look 3 % larger, evenly across the image, exactly as a scale does.
  width   trackers turn their panels through the day, so seen from above they look narrower across the row (cos of
          the angle: half as wide at 60°); fixed racks are tilted. wf, the share of the width seen (1 when flat).
  lens    wide lenses bend straight lines near the edges: one radial term, k1 (a pixel at a fraction r of the half
          diagonal from the centre is drawn at r (1 + k1 r²); barrel distortion is negative).
The gimbal keeps the camera pointing down while the drone tilts; the angle left (pitch from -90° and roll) is recorded
per image and reported (tilt). At the 0.1° typical of a stabilised gimbal its keystone effect is under a centimetre
across the image, so it isn't modelled; images more than 10° from straight down are not taken as nadir.

Dual-camera drones take a thermal and a wide visual image of each capture (twins: the same capture name). The wide
image sees more of the plant (row ends, roads, gaps), so it is placed first and more surely; a thermal image then
starts from its twin's pose, moved by the aim between the two cameras, and is fitted to its own modules only within
NEAR_M of there, so it can't take a look-alike row. The aim is not only the lenses' (decimetres): the two images of a
capture aren't taken at quite the same instant, so the drone has moved on (a real H20T flight: 2.5 m along the track,
the names of a capture's two images a second apart now and then). It is measured per flight in the image's own axes,
as the median of the pairs whose thermal image fitted on its own (its own flight model: any distance), outliers left
out; with too few of those, from the pairs that fit near their twin. A thermal image that can't fit its
own modules (no temperatures, a weak map) takes its twin's pose and the aim ('twin'). Twins come from the same call
(a data set holding both cameras: the visual images are placed first) or are given (twin: the placement of its
visual twin in its own data set). The cameras are calibrated and their flights fitted separately.

A data set can be moved by hand as a whole (adjust: a shift and turn of all its GPS positions): it is then placed
again from there, so the fit follows the person's choice of row.

Each placed image also counts the modules in its view (modules: 0 for an image with no panels in it, which reviewers
may want to delete).

Poses are in drawing metres from the layout's origin: x, y the ground under the image centre, heading the direction
the top of the image faces (degrees clockwise from the drawing's +y), gsd the ground size of a pixel (m).
A drawing point (X, Y) is at image pixel u = w/2 + right/gsd, v = h/2 - up/gsd, where right = dx cos h - dy sin h,
up = dx sin h + dy cos h, (dx, dy) = (X - x, Y - y). The layout's location (geo) is that of plant-layout's georef.py.
"""
import datetime
import math
import re

import cv2
import numpy as np
from pyproj import CRS, Transformer

from utils.pv_scan import module_mask

SEARCH_M = 6.0            # largest GPS error searched (m)
TURNS = np.arange(-4.0, 4.01, 0.5)   # heading corrections tried (°); a best fit at either end is not taken (it found nothing)
CENTRE_CROP = 0.08        # the share of an image's width left out at each edge when it is fitted (lens and lean at the edges)
WIDE_TURNS = np.arange(-20.0, 20.01, 1.0)   # tried again for an image whose best fit is at an end of TURNS (the drone turning:
                                            # the gimbal's recorded yaw lags the image by more than TURNS)
TWIN_TURN_MAX = 3.0       # a twin whose heading differs more than this (°) was taken while the drone turned: not followed
WIDE_LENS = 60.0          # lenses wider than this (diagonal field of view, °) may bend straight lines; narrower ones aren't corrected
SCALES = np.arange(0.90, 1.101, 0.02)  # corrections to the ground size of a pixel tried per flight
WIDTHS = (1.0, 0.9, 0.8, 0.7, 0.6, 0.5, 0.4)   # shares of the panels' width seen (trackers turned, racks tilted)
LENS = (-0.15, -0.10, -0.05, 0.0, 0.05)        # radial distortion terms tried
CALIBRATION_GAIN = 0.01   # a width or lens term other than none is kept when the fit is this much better (share)
SCALE_IMAGES = 8          # images (those with the most modules) a flight's scale is worked out from
NEAR_M = 1.0              # how far an image's own best fit may be from the flight model (m)
PEAK_SEP_M = 0.8          # distinct candidate shifts of one image are at least this far apart (m)
MIN_SCORE = 0.3           # a fit at least this good counts as one
FLAT = 0.02               # fits this close to the best are as good as it
GOOD_SCORE = 0.5          # a fit this good is high confidence
MAX_PX = 640              # maps are compared at this width at most
FLIGHT_GAP = 600          # seconds between images that start another flight
MAX_PAIRS = 4000          # pairs of images tried for the flight model
TIE_OVERLAP = 0.35        # images whose views overlap by this share of their width are tied
TIE_MAX_M = 4.5           # the largest GPS error difference between tied images taken as real (m; under half the patch)
TIE_MIN_RESPONSE = 0.05   # weaker texture matches are not used
TIE_PX = 192              # side of the ground patch compared (pixels)
TIE_NEIGHBOURS = 8        # each image is tied to at most this many of its nearest overlapping images
MIN_AIM_PAIRS = 3         # pairs a flight's camera aim is measured from (fewer: none)
AIM_SPREAD_M = 0.75       # pairs this far from the median aim are left out of it
TEX_PX = 320              # the ground pattern is kept at this width (it is compared on a coarser patch anyway)


# ---------- where the layout is (as services/plant-layout/layout/georef.py) ----------

def inverse(geo):
    """A function (lon, lat) → (x, y) metres in the drawing."""
    if geo["kind"] == "crs":
        t = Transformer.from_crs(4326, geo["crs"], always_xy=True)
        return lambda lon, lat: t.transform(lon, lat)
    aeqd = Transformer.from_crs(4326, CRS.from_proj4(f"+proj=aeqd +lat_0={geo['lat0']} +lon_0={geo['lon0']} +datum=WGS84 +units=m"), always_xy=True)
    a, b, tx, ty = geo["a"], geo["b"], geo["tx"], geo["ty"]
    k = a * a + b * b

    def f(lon, lat):
        u, v = aeqd.transform(lon, lat)
        u, v = u - tx, v - ty
        return (a * u + b * v) / k, (-b * u + a * v) / k
    return f


def _num(v):
    if v is None:
        return None
    s = str(v)
    m = re.match(r"\s*([\d.]+) deg ([\d.]+)' ([\d.]+)\"\s*([NSEW])?", s)
    if m:
        x = float(m.group(1)) + float(m.group(2)) / 60 + float(m.group(3)) / 3600
        return -x if m.group(4) in ("S", "W") else x
    m = re.search(r"[-+]?\d+(?:\.\d+)?", s)
    return float(m.group(0)) if m else None


def image_pose(meta, width, height):
    """GPS, height above ground, heading and ground size of a pixel of an image from its metadata, or None."""
    lat, lon = _num(meta.get("GPSLatitude")), _num(meta.get("GPSLongitude"))
    if lat is None or lon is None:
        return None
    if str(meta.get("GPSLatitudeRef", "")).upper().startswith("S") and lat > 0:
        lat = -lat
    if str(meta.get("GPSLongitudeRef", "")).upper().startswith("W") and lon > 0:
        lon = -lon
    pitch = _num(meta.get("GimbalPitchDegree"))
    roll = _num(meta.get("GimbalRollDegree")) or 0.0
    alt = _num(meta.get("RelativeAltitude"))
    yaw = _num(meta.get("GimbalYawDegree"))
    if yaw is None:
        yaw = _num(meta.get("FlightYawDegree"))
    pose = {"lat": lat, "lon": lon, "nadir": pitch is not None and pitch <= -80 and abs(roll) <= 10, "alt": alt, "yaw": yaw,
            "tilt": round(math.hypot(pitch + 90, roll), 2) if pitch is not None else None}
    f = _num(meta.get("FocalLength"))
    f35 = _num(meta.get("FocalLengthIn35mmFormat"))
    if f35:
        pose["fov"] = math.degrees(2 * math.atan(43.27 / 2 / f35))     # diagonal field of view
    if alt and f and f35 and width and height:
        diag_mm = 43.27 * f / f35          # the sensor diagonal from the 35 mm equivalent
        pose["gsd"] = alt * (diag_mm / math.hypot(width, height)) / f
    elif alt and meta.get("FOV") and width:
        pose["gsd"] = 2 * alt * math.tan(math.radians(_num(meta["FOV"]) / 2)) / width
    return pose


def gps_pose(meta, width, height, inv, origin):
    """An image's pose on the drawing from its GPS and heading, or (None, why)."""
    p = image_pose(meta or {}, width, height)
    if not p:
        return None, "no GPS position"
    if not p["nadir"]:
        return None, "not a nadir image"
    if not p.get("gsd") or p.get("yaw") is None:
        return None, "no height above ground, camera or heading recorded"
    x, y = inv(p["lon"], p["lat"])
    x2, y2 = inv(p["lon"], p["lat"] + 0.001)       # grid north differs from true north away from a central meridian
    heading = p["yaw"] + math.degrees(math.atan2(x2 - x, y2 - y))
    return {"x": x - origin[0], "y": y - origin[1], "heading": heading, "gsd": p["gsd"], "tilt": p.get("tilt"), "fov": p.get("fov")}, None


# ---------- the layout ----------

class Layout:
    def __init__(self, f):
        self.f = f
        self.origin = f["origin"]
        a = math.radians(f["angle"])
        c, s = math.cos(a), math.sin(a)
        hl, hs = f["moduleSize"][0] / 2, f["moduleSize"][1] / 2
        self.centres = np.array([[m[3], m[4]] for m in f["modules"]], dtype=np.float64).reshape(-1, 2)
        offs = np.array([[u * c - v * s, u * s + v * c] for u, v in ((-hl, -hs), (hl, -hs), (hl, hs), (-hl, hs))])
        self.corners = self.centres[:, None, :] + offs[None, :, :]
        self.reach = math.hypot(hl, hs)
        self.axes = (np.array([c, s]), np.array([-s, c]))          # a module's long and short side
        self.across_long = self._across_long()
        self._narrowed = {1.0: self.corners}

    def _across_long(self):
        """Whether rows run across the modules' long side (modules touch along it: the long side is across the row,
        as on most trackers), from the nearest neighbours of a sample of modules."""
        n = len(self.centres)
        if n < 2:
            return True
        along_long = along_short = 0
        for i in np.linspace(0, n - 1, min(n, 200)).astype(int):
            d = self.centres - self.centres[i]
            d2 = (d * d).sum(1)
            d2[i] = np.inf
            j = int(np.argmin(d2))
            if abs(d[j] @ self.axes[0]) > abs(d[j] @ self.axes[1]):
                along_long += 1
            else:
                along_short += 1
        return along_short >= along_long          # neighbours along the short side: rows run that way, the long side is across

    @property
    def across(self):
        """The direction across the rows (drawing), as [x, y]."""
        return self.axes[0] if self.across_long else self.axes[1]

    def corners_for(self, wf):
        """Module corners with the width across the row seen at share wf (trackers turned, racks tilted)."""
        wf = round(float(wf), 3)
        if wf not in self._narrowed:
            a = self.across
            centre_off = self.corners - self.centres[:, None, :]
            across = centre_off @ a
            self._narrowed[wf] = self.corners - (across * (1 - wf))[..., None] * a
        return self._narrowed[wf]

    def near(self, x, y, r):
        r += self.reach
        return np.where((np.abs(self.centres[:, 0] - x) <= r) & (np.abs(self.centres[:, 1] - y) <= r))[0]

    def render(self, pose, w, h, pad=0):
        """The modules as 1 on 0, in the image's pixel frame at this pose (pad px added on every side)."""
        g, th = pose["gsd"], math.radians(pose["heading"])
        out = np.zeros((h + 2 * pad, w + 2 * pad), np.float32)
        idx = self.near(pose["x"], pose["y"], (math.hypot(w, h) / 2 + pad) * g)
        if not len(idx):
            return out, 0
        uv = to_pixels(pose, w, h, self.corners_for(pose.get("wf", 1.0))[idx].reshape(-1, 2)).reshape(-1, 4, 2) + pad
        cv2.fillPoly(out, np.round(uv * 16).astype(np.int32), 1.0, lineType=cv2.LINE_8, shift=4)
        return out, len(idx)


def to_pixels(pose, w, h, pts):
    """Drawing points → image pixels: the camera straight down at the pose, with its lens's radial distortion (k1)."""
    g, th = pose["gsd"], math.radians(pose["heading"])
    c, s = math.cos(th), math.sin(th)
    dx, dy = pts[:, 0] - pose["x"], pts[:, 1] - pose["y"]
    u, v = (dx * c - dy * s) / g, -(dx * s + dy * c) / g
    k1 = pose.get("k1") or 0.0
    if k1:
        f = 1 + k1 * (u * u + v * v) / ((w / 2) ** 2 + (h / 2) ** 2)
        u, v = u * f, v * f
    return np.stack([w / 2 + u, h / 2 + v], 1)


def moved(pose, shift, turn=0.0):
    """The pose shifted by (dx, dy) drawing metres and turned by `turn` degrees."""
    return {**pose, "x": pose["x"] + shift[0], "y": pose["y"] + shift[1], "heading": pose["heading"] + turn}


def _right_up(heading):
    th = math.radians(heading)
    return np.array([math.cos(th), -math.sin(th)]), np.array([math.sin(th), math.cos(th)])


# ---------- one image ----------

def score_image(lay, pose, mask, width, turns=TURNS, crop=CENTRE_CROP):
    """The scores of the shifts and turns of one image's GPS pose against its module surface (mask: 1 on modules, any
    size; width: the image's own width in pixels, which the pose's gsd is for), or (None, why).
    Returns {scale, gsd, pad, best (max over turns), turn (index of the best turn), peaks [(score, dx, dy)]}."""
    h0, w0 = mask.shape
    k = min(1.0, MAX_PX / w0)
    m = mask.astype(np.float32)
    if k < 1:
        m = cv2.resize(m, (int(round(w0 * k)), int(round(h0 * k))), interpolation=cv2.INTER_AREA)
    h, w = m.shape
    g = pose["gsd"] * width / w
    p = {**pose, "gsd": g}
    pad = int(math.ceil(SEARCH_M / g))
    best, turn = None, None
    seen = 0
    # matched on the image's central part: its edges, where a lens bends lines most and the ground leans, don't pull
    # the fit (the search is unchanged: the scores are taken back to the whole image's shifts)
    c = int(round(min(w, h) * crop))
    mc = m[c:h - c, c:w - c] if c else m
    for i, dt in enumerate(turns):
        r, n = lay.render(moved(p, (0, 0), dt), w, h, pad)
        seen = max(seen, n)
        if not n or r.max() == 0:
            continue
        s = np.nan_to_num(cv2.matchTemplate(r, mc, cv2.TM_CCOEFF_NORMED), nan=-1.0)
        if c:
            s = s[c:s.shape[0] - c, c:s.shape[1] - c]
        if best is None:
            best, turn = s, np.full(s.shape, i, np.int16)
        else:
            better = s > best
            best[better], turn[better] = s[better], i
    if best is None:
        return None, "no modules of the layout in view"
    near = cv2.dilate(best, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2 * _px(NEAR_M, g) + 1,) * 2))[::2, ::2]   # half size: it is only for comparing models
    peaks = _peaks(best, g, pad, pose["heading"])
    # kept for every image of a flight until it is placed: half precision (thousands of images)
    return {"scale": k, "gsd": g, "pad": pad, "w": w, "h": h, "best": best.astype(np.float16), "turn": turn.astype(np.int8),
            "near": near.astype(np.float16), "peaks": peaks, "turns": np.asarray(turns, np.float32)}, None


def _px(metres, g):
    return max(1, int(round(metres / g)))


def _peaks(best, g, pad, heading, k=4):
    """The best distinct shifts (score, dx, dy in drawing metres), not at the edge of the search."""
    sep = _px(PEAK_SEP_M, g)
    local = best >= cv2.dilate(best, np.ones((2 * sep + 1,) * 2, np.uint8))
    local[:2, :] = local[-2:, :] = local[:, :2] = local[:, -2:] = False
    ys, xs = np.where(local & (best >= MIN_SCORE * 0.6))
    order = np.argsort(-best[ys, xs])[:k]
    return [(float(best[ys[i], xs[i]]), *shift_of(xs[i] - pad, ys[i] - pad, g, heading)) for i in order]


def shift_of(su, sv, g, heading):
    """The drawing shift (dx, dy) of the camera when the layout matches the image su, sv pixels from its GPS pose: the
    layout's pixel (u + su, v + sv) is at the image's (u, v), so the image centre sees what the GPS pose has at the
    pixel (w/2 + su, h/2 + sv)."""
    right, up = _right_up(heading)
    d = right * su * g - up * sv * g
    return float(d[0]), float(d[1])


def pixels_of(d, g, heading):
    """The inverse of shift_of."""
    right, up = _right_up(heading)
    return float(np.dot(d, right) / g), float(-np.dot(d, up) / g)



def _local_best(sc, d):
    """The best fit within NEAR_M of shift d: (score, shift, turn °, at the edge of the shifts searched, at an end of the
    turns tried), or None. Along a row
    the score is flat (the module surface is one long strip), so of the shifts that score within FLAT of the best,
    the one nearest d is taken: the flight model, not noise, decides where along the ridge the image is."""
    g = sc["gsd"]
    su, sv = pixels_of(np.asarray(d), g, sc["heading"])
    ci, cj = int(round(su)) + sc["pad"], int(round(sv)) + sc["pad"]
    r = _px(NEAR_M, g)
    j0, j1 = max(0, cj - r), min(sc["best"].shape[0], cj + r + 1)
    i0, i1 = max(0, ci - r), min(sc["best"].shape[1], ci + r + 1)
    if j0 >= j1 or i0 >= i1:
        return None
    win = sc["best"][j0:j1, i0:i1].astype(np.float32)
    yy, xx = np.mgrid[j0:j1, i0:i1]
    dist2 = (yy - cj) ** 2 + (xx - ci) ** 2
    inside = dist2 <= r * r
    if not inside.any():
        return None
    top = float(win[inside].max())
    near_top = inside & (win >= top - FLAT)
    k = int(np.argmin(np.where(near_top, dist2, np.iinfo(np.int64).max)))
    j, i = np.unravel_index(k, win.shape)
    j, i = j + j0, i + i0
    on_edge = j in (0, sc["best"].shape[0] - 1) or i in (0, sc["best"].shape[1] - 1)
    turns = sc.get("turns", TURNS)
    turn = float(turns[sc["turn"][j, i]])
    return float(sc["best"][j, i]), shift_of(i - sc["pad"], j - sc["pad"], g, sc["heading"]), turn, on_edge, abs(turn) >= float(np.abs(turns).max()) - 1e-6


def _fits(lb):
    """Whether an image's best fit near the flight's prediction counts: good enough, inside the shifts searched, and
    not turned to the end of the turns tried (a fit pinned there found nothing real)."""
    return bool(lb and lb[0] >= MIN_SCORE and not lb[3] and not lb[4])


def _alike(sc, shift, score):
    """Whether another shift, away from this one, fits as well (rows that look alike: the image alone can't tell)."""
    return any(math.hypot(p[1] - shift[0], p[2] - shift[1]) > 1.5 * NEAR_M and p[0] >= score - 0.03 for p in sc["peaks"])


# ---------- module surfaces ----------

def pack_mask(mask):
    """A module surface kept compactly while a flight's images are read: at working width (MAX_PX), one bit a pixel."""
    m = mask.astype(np.uint8)
    h0, w0 = m.shape
    k = min(1.0, MAX_PX / w0)
    if k < 1:
        m = (cv2.resize(m.astype(np.float32), (int(round(w0 * k)), int(round(h0 * k))), interpolation=cv2.INTER_AREA) >= 0.5).astype(np.uint8)
    return {"shape": m.shape, "bits": np.packbits(m), "share": float(m.mean())}


def unpack_mask(packed):
    h, w = packed["shape"]
    return np.unpackbits(packed["bits"], count=h * w).reshape(h, w)


def calibrate(lay, entries):
    """The flight's camera: {scale, wf, k1} at which its images with the most modules fit the layout best (summed best
    scores, heading as recorded and 1° either side). See the module's notes."""
    use = sorted([e for e in entries if e["mask"] is not None], key=lambda e: -e["mask"]["share"])[:SCALE_IMAGES]
    cal = {"scale": 1.0, "wf": 1.0, "k1": 0.0}
    masks = {id(e): unpack_mask(e["mask"]) for e in use}
    if len(use) < 2:
        return cal
    memo = {}

    def total(k, wf, k1):
        key = (round(k, 3), round(wf, 3), round(k1, 3))
        if key not in memo:
            t = 0.0
            for e in use:
                # the whole image: its edges are where a lens's bending (and a scale's error) shows
                sc, _ = score_image(lay, {**e["pose"], "gsd": e["pose"]["gsd"] * k, "wf": wf, "k1": k1}, masks[id(e)], e["w"], turns=(-1.0, 0.0, 1.0), crop=0.0)
                t += float(sc["best"].max()) if sc else 0.0
            memo[key] = t
        return memo[key]

    def best_of(values, fn):
        scores = {round(float(v), 3): fn(v) for v in values}
        b = max(scores, key=scores.get)
        return b, scores[b]

    k, _ = best_of(SCALES, lambda v: total(v, 1.0, 0.0))
    k, base = best_of((k - 0.01, k, k + 0.01), lambda v: total(v, 1.0, 0.0))
    wf, t = best_of(WIDTHS, lambda v: total(k, v, 0.0))
    if wf < 1.0:
        wf, t = best_of((max(0.3, wf - 0.05), wf, min(1.0, wf + 0.05)), lambda v: total(k, v, 0.0))
    if wf > 0.9 or t < base * (1 + 2 * CALIBRATION_GAIN):     # small turns change little: flat unless clearly not
        wf, t = 1.0, base
    # a narrow lens (a thermal camera's ~40°) doesn't bend lines enough to see: no lens term, only the scale (a term
    # fitted anyway trades off against the scale and bends the outlines for nothing)
    fovs = [e["pose"].get("fov") for e in use if e["pose"].get("fov")]
    if not fovs or float(np.median(fovs)) <= WIDE_LENS:
        k, _ = best_of((k - 0.02, k - 0.01, k, k + 0.01, k + 0.02), lambda v: total(v, wf, 0.0))
        return {"scale": k, "wf": wf, "k1": 0.0}
    # the lens and the scale trade off (barrel distortion shrinks the edges as a smaller scale would): each lens term
    # with its own best scale
    def with_scale(k1):
        c, _ = best_of([k + d for d in (-0.08, -0.06, -0.04, -0.02, 0.0, 0.02, 0.04)], lambda v: total(v, wf, k1))
        return best_of((c - 0.01, c, c + 0.01), lambda v: total(v, wf, k1))
    lens = {round(float(v), 3): with_scale(v) for v in LENS}
    k1 = max(lens, key=lambda v: lens[v][1])
    for v in (k1 - 0.025, k1 + 0.025):
        lens[round(v, 3)] = with_scale(v)
    k1 = max(lens, key=lambda v: lens[v][1])
    flat = lens[0.0]
    if k1 != 0.0 and lens[k1][1] < flat[1] * (1 + CALIBRATION_GAIN):
        k1 = 0.0
    return {"scale": lens[k1][0], "wf": wf, "k1": k1}


def thermal_mask(t):
    """The module surface of a °C map (NaN: no reading), or (None, why)."""
    mask, _, side = module_mask(t)
    return (mask, None) if side is not None else (None, "no module surface found in the image")


def panel_mask(bgr):
    """The PV panels of a visual image (BGR, any size), or (None, why). Panels are blue (crystalline cells) or dark
    and even (thin film, black cells); grass, soil, gravel and concrete are neither. The blue excess (blue over the
    larger of red and green) is split at its Otsu threshold, dark even areas are added, cell and frame lines are
    bridged, and only large solid regions are kept (filled, so glare or soiling inside a row still counts)."""
    h0, w0 = bgr.shape[:2]
    k = min(1.0, MAX_PX / w0)
    img = cv2.resize(bgr, (int(round(w0 * k)), int(round(h0 * k))), interpolation=cv2.INTER_AREA) if k < 1 else bgr
    f = img.astype(np.float32)
    b, g, r = f[..., 0], f[..., 1], f[..., 2]
    blue = b - np.maximum(g, r)
    u8 = np.clip(blue * 2 + 128, 0, 255).astype(np.uint8)
    t, _ = cv2.threshold(u8, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
    cand = (u8 >= max(t, 128 + 2 * 8)).astype(np.uint8)          # at least 8 levels bluer than red and green
    grey = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY).astype(np.float32)
    mean = cv2.blur(grey, (7, 7))
    sd = np.sqrt(np.maximum(cv2.blur(grey * grey, (7, 7)) - mean * mean, 0))
    cand |= ((grey < 60) & (sd < 6) & (np.abs(g - r) < 12)).astype(np.uint8)   # dark, even and colourless
    cand = cv2.morphologyEx(cand, cv2.MORPH_CLOSE, np.ones((5, 5), np.uint8))
    cand = cv2.morphologyEx(cand, cv2.MORPH_OPEN, np.ones((3, 3), np.uint8))
    h, w = cand.shape
    contours, _ = cv2.findContours(cand, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    keep = []
    for c in contours:
        area = cv2.contourArea(c)
        if area < max(40.0, 0.001 * h * w):
            continue
        (_, _), (rw, rh), _ = cv2.minAreaRect(c)
        if area / max(1.0, rw * rh) >= 0.55:
            keep.append(c)
    mask = np.zeros((h, w), np.uint8)
    cv2.drawContours(mask, keep, -1, 1, thickness=cv2.FILLED)
    if mask.mean() < 0.03:
        return None, "no panels found in the image"
    return mask, None


def modules_in_view(lay, pose, w, h):
    """How many modules have their centre inside the image."""
    idx = lay.near(pose["x"], pose["y"], math.hypot(w, h) / 2 * pose["gsd"])
    if not len(idx):
        return 0
    uv = to_pixels(pose, w, h, lay.centres[idx])
    return int(((uv[:, 0] >= 0) & (uv[:, 0] < w) & (uv[:, 1] >= 0) & (uv[:, 1] < h)).sum())


# ---------- ties between overlapping images ----------

def texture(kind, a, mask):
    """An image's ground pattern at working size (MAX_PX wide): temperatures or grey levels, slow changes taken out,
    scaled to one deviation, panels blanked (their rows repeat, so they would tie images a row apart)."""
    if kind == "thermal":
        g = np.where(np.isfinite(a), a, np.nanmedian(a)).astype(np.float32)
    else:
        g = cv2.cvtColor(a, cv2.COLOR_BGR2GRAY).astype(np.float32)
    h0, w0 = g.shape
    k = min(1.0, TEX_PX / w0)
    if k < 1:
        g = cv2.resize(g, (int(round(w0 * k)), int(round(h0 * k))), interpolation=cv2.INTER_AREA)
    g = g - cv2.GaussianBlur(g, (0, 0), 8 * max(k, 0.5))
    sd = float(g.std()) or 1.0
    g /= sd
    if mask is not None:
        m = cv2.resize(mask.astype(np.uint8), (g.shape[1], g.shape[0]), interpolation=cv2.INTER_NEAREST)
        g[cv2.dilate(m, np.ones((5, 5), np.uint8)) > 0] = 0.0
    return g.astype(np.float16)


def _ground_patch(e, centre, r, n, heading):
    """The image's texture resampled on an n x n ground grid of r metres, centred and turned as given; and where it
    covers the grid."""
    tex = e["tex"]
    hh, ww = tex.shape
    p = {**e["pose"], "gsd": e["pose"]["gsd"] * e["w"] / ww}
    th = math.radians(heading); c, s_ = math.cos(th), math.sin(th)
    v, u = np.mgrid[0:n, 0:n].astype(np.float64)
    right, up = (u - n / 2) * r, (n / 2 - v) * r
    pts = np.stack([centre[0] + right * c + up * s_, centre[1] - right * s_ + up * c], -1).reshape(-1, 2)
    uv = to_pixels(p, ww, hh, pts).reshape(n, n, 2).astype(np.float32)
    inside = (uv[..., 0] >= 0) & (uv[..., 0] < ww - 1) & (uv[..., 1] >= 0) & (uv[..., 1] < hh - 1)
    return cv2.remap(tex.astype(np.float32), uv[..., 0], uv[..., 1], cv2.INTER_LINEAR, borderValue=0.0), inside


def tie_pair(a, b):
    """The difference of two overlapping images' GPS errors (b's minus a's, drawing metres) from their ground pattern,
    and how strong the match is; or None."""
    ga, gb = a["pose"]["gsd"] * a["w"] / a["tex"].shape[1], b["pose"]["gsd"] * b["w"] / b["tex"].shape[1]
    r = max(ga, gb)
    centre = ((a["pose"]["x"] + b["pose"]["x"]) / 2, (a["pose"]["y"] + b["pose"]["y"]) / 2)
    pa, ia = _ground_patch(a, centre, r, TIE_PX, a["heading"])
    pb, ib = _ground_patch(b, centre, r, TIE_PX, a["heading"])
    both = ia & ib
    if both.mean() < 0.4:
        return None
    pa, pb = np.where(both, pa, 0).astype(np.float32), np.where(both, pb, 0).astype(np.float32)
    if (pa != 0).mean() < 0.2 or (pb != 0).mean() < 0.2:      # mostly panels: nothing of the ground to go by
        return None
    (sx, sy), resp = cv2.phaseCorrelate(pa, pb, cv2.createHanningWindow((TIE_PX, TIE_PX), cv2.CV_32F))
    if resp < TIE_MIN_RESPONSE:
        return None
    # b's patch is a's moved by (sx, sy) grid pixels (x along a's right, y along its down): that is b's GPS error minus a's
    right, up = _right_up(a["heading"])
    d = right * sx * r - up * sy * r
    if math.hypot(*d) > TIE_MAX_M:
        return None
    return d, float(resp)


def _tie_candidates(entries, have):
    """Pairs of images whose views overlap enough to be tied: each image with its nearest TIE_NEIGHBOURS (a grid of
    image centres, so thousands of images don't mean millions of pairs)."""
    if not have:
        return []
    side = min(entries[have[0]]["w"], entries[have[0]]["h"]) * entries[have[0]]["pose"]["gsd"]
    cell = max(1.0, side)
    grid = {}
    for i in have:
        p = entries[i]["pose"]
        grid.setdefault((int(p["x"] // cell), int(p["y"] // cell)), []).append(i)
    pairs = set()
    for i in have:
        a = entries[i]
        reach = side - TIE_OVERLAP * side
        cx, cy = int(a["pose"]["x"] // cell), int(a["pose"]["y"] // cell)
        near = []
        for dx in (-1, 0, 1):
            for dy in (-1, 0, 1):
                for j in grid.get((cx + dx, cy + dy), ()):
                    if j != i:
                        d = math.hypot(a["pose"]["x"] - entries[j]["pose"]["x"], a["pose"]["y"] - entries[j]["pose"]["y"])
                        if d <= reach:
                            near.append((d, j))
        for _, j in sorted(near)[:TIE_NEIGHBOURS]:
            pairs.add((min(i, j), max(i, j)))
    return sorted(pairs)


def _solve_sparse(n, ties, w):
    """Least squares offsets for the ties (r_j - r_i = d, weights w) with a weak pull to 0: the normal equations by
    conjugate gradients (a sparse graph: thousands of images, a few ties each)."""
    I = np.array([t[0] for t in ties]); J = np.array([t[1] for t in ties])
    D = np.array([t[2] for t in ties])
    diag = np.full(n, 0.01)
    np.add.at(diag, I, w); np.add.at(diag, J, w)
    B = np.zeros((n, 2))
    np.add.at(B, J, w[:, None] * D); np.add.at(B, I, -w[:, None] * D)

    def M(x):                                             # (λI + Σ w (e_j - e_i)(e_j - e_i)ᵀ) x
        y = diag[:, None] * x
        np.add.at(y, I, -w[:, None] * x[J]); np.add.at(y, J, -w[:, None] * x[I])
        return y
    x = np.zeros((n, 2))
    r = B - M(x); z = r / diag[:, None]; p = z.copy()
    rz = (r * z).sum(0)
    for _ in range(2000):                                 # per axis, preconditioned by the diagonal
        Ap = M(p)
        alpha = rz / np.maximum((p * Ap).sum(0), 1e-30)
        x += alpha * p; r -= alpha * Ap
        if np.abs(r).max() < 1e-6:
            break
        z = r / diag[:, None]
        rz_new = (r * z).sum(0)
        p = z + (rz_new / np.maximum(rz, 1e-30)) * p
        rz = rz_new
    return x


def solve_ties(entries):
    """Every image's GPS error relative to the others (drawing metres, mean about 0) from the ties between overlapping
    images; images without ties get 0. Returns (offsets, number of ties, rms residual m)."""
    n = len(entries)
    offs = np.zeros((n, 2))
    have = [i for i, e in enumerate(entries) if e.get("tex") is not None]
    ties = []
    for i, j in _tie_candidates(entries, have):
        t = tie_pair(entries[i], entries[j])
        if t:
            ties.append((i, j, t[0], t[1]))
    if not ties:
        return offs, 0, None
    w = np.array([t[3] for t in ties])
    for _ in range(3):                                   # least squares, then down-weighting ties that disagree
        offs = _solve_sparse(n, ties, w)
        res = np.array([math.hypot(*(offs[j] - offs[i] - d)) for i, j, d, _ in ties])
        w = np.array([t[3] for t in ties]) * np.where(res > 0.3, 0.3 / np.maximum(res, 1e-9), 1.0)
    used = [k for k, rr in enumerate(res) if rr <= 0.5]
    return offs, len(ties), round(float(np.sqrt(np.mean(res[used] ** 2))), 3) if used else None


# ---------- a flight ----------

N_TERMS = 8


def _design(heading, rel=(0.0, 0.0)):
    """The shift model's terms for an image: [cx, cy, right, up, dxx, dxy, dyx, dyy], rel its GPS position from the
    flight's centre (the drift: a shift of (dxx rel_x + dxy rel_y, dyx rel_x + dyy rel_y))."""
    right, up = _right_up(heading)
    return np.array([[1, 0, right[0], up[0], rel[0], rel[1], 0, 0], [0, 1, right[1], up[1], 0, 0, rel[0], rel[1]]])


def _predict(model, heading, rel=(0.0, 0.0)):
    return _design(heading, rel) @ model


def fit_flight(scored):
    """The flight's shift model [cx, cy, right, up] (a constant drawing shift plus one along the image's right and
    up) that best explains the images' scores, and the images that support it. scored: [{heading, sc}]."""
    with_peaks = [s for s in scored if s["sc"]["peaks"]]
    if not with_peaks:
        return None, 0, None
    hyps = [np.zeros(N_TERMS)]
    for s in with_peaks:
        for p in s["sc"]["peaks"]:
            hyps.append(np.concatenate([[p[1] + s["tie"][0], p[2] + s["tie"][1]], np.zeros(N_TERMS - 2)]))
    differ = lambda a, b: abs((a["heading"] - b["heading"] + 180) % 360 - 180) > 45     # noqa: E731
    m = len(with_peaks)
    if m * (m - 1) / 2 <= MAX_PAIRS:
        pairs = [(a, b) for ai, a in enumerate(with_peaks) for b in with_peaks[ai + 1:] if differ(a, b)]
    else:                                                 # thousands of images: a sample of pairs, not all of them
        rng = np.random.default_rng(1)
        picks = {tuple(sorted(rng.choice(m, 2, replace=False))) for _ in range(MAX_PAIRS * 2)}
        pairs = [(with_peaks[i], with_peaks[j]) for i, j in picks if differ(with_peaks[i], with_peaks[j])][:MAX_PAIRS]
    for a, b in pairs:
        A = np.vstack([_design(a["heading"])[:, :4], _design(b["heading"])[:, :4]])
        for pa in a["sc"]["peaks"]:
            for pb in b["sc"]["peaks"]:
                try:
                    hyps.append(np.concatenate([np.linalg.solve(A, np.array([pa[1] + a["tie"][0], pa[2] + a["tie"][1], pb[1] + b["tie"][0], pb[2] + b["tie"][1]])), np.zeros(N_TERMS - 4)]))
                except np.linalg.LinAlgError:
                    pass
    H = np.array(hyps)
    H = H[np.hypot(H[:, 0], H[:, 1]) + np.hypot(H[:, 2], H[:, 3]) <= 2 * SEARCH_M]
    turning = _directions_differ([s["heading"] for s in scored])
    if not turning:
        H[:, 2:] = 0.0
    near_totals = _totals(scored, H, "near")
    model = H[int(np.argmax(near_totals))]
    # refine on the scores themselves (not each image's own best: along a row most images can't tell, the few that
    # see a row end or a gap can): small steps in each parameter while the flight's total gets better
    params = [0, 1, 2, 3, 4, 5, 6, 7] if turning else [0, 1, 4, 5, 6, 7]
    extent = max(10.0, max(math.hypot(*s["rel"]) for s in scored))
    unit = np.array([1, 1, 1, 1] + [1 / extent] * 4)   # a step of a drift term moves the flight's far end by step metres
    current = _totals(scored, model[None, :], "best")[0]
    for step in (0.4, 0.2, 0.1, 0.05, 0.025):
        improved = True
        while improved:
            improved = False
            trials = []
            for k in params:
                for sign in (-1, 1):
                    t = model.copy()
                    t[k] += sign * step * unit[k]
                    trials.append(t)
            T = np.array(trials)
            tot = _totals(scored, T, "best")
            i = int(np.argmax(tot))
            if tot[i] > current + 1e-6:
                model, current, improved = T[i], tot[i], True
    support = sum(1 for s in scored if _fits(_local_best(s["sc"], _predict(model, s["heading"], s["rel"]) - s["tie"])))
    # how much better this is than the best look-alike (the flight a row or more away): whether the row is known
    away = np.hypot(H[:, 0] - model[0], H[:, 1] - model[1]) > 1.5 * NEAR_M
    margin = float(_totals(scored, model[None, :], "near")[0] - near_totals[away].max()) if away.any() else None
    return model, support, margin


def _totals(scored, H, grid):
    """The flight's total score for each shift model (rows of H), from each image's scores ('near': its best within
    NEAR_M, 'best': exactly there). Equal fits (rows that look alike): the smaller correction, the turning part
    counted double (a lever arm or timing lag of metres is less likely than a GPS error of metres)."""
    total = np.zeros(len(H))
    for s in scored:
        sc = s["sc"]
        D = H @ _design(s["heading"], s["rel"]).T - s["tie"]      # an image's own GPS error (tie) is corrected the other way
        right, up = _right_up(s["heading"])
        i = np.round(D @ right / sc["gsd"]).astype(int) + sc["pad"]
        j = np.round(-(D @ up) / sc["gsd"]).astype(int) + sc["pad"]
        if grid == "near":                                # kept at half size
            i, j = i // 2, j // 2
        ok = (i >= 0) & (j >= 0) & (i < sc[grid].shape[1]) & (j < sc[grid].shape[0])
        total[ok] += np.maximum(sc[grid][j[ok], i[ok]].astype(np.float32), 0.0)
    extent = max(10.0, max(math.hypot(*s["rel"]) for s in scored)) if scored else 10.0
    return total - 0.01 * (np.hypot(H[:, 0], H[:, 1]) + 2 * np.hypot(H[:, 2], H[:, 3]) + 2 * extent * np.sqrt((H[:, 4:] ** 2).sum(1)))


def _directions_differ(headings):
    """Whether the images were flown in clearly different directions (else a shift that turns with the drone can't be
    told from a constant one)."""
    return any(abs((a - b + 180) % 360 - 180) > 45 for a in headings for b in headings)


def flights(images):
    """Images split into flights: sorted by time, a new flight after a gap of FLIGHT_GAP seconds."""
    def secs(s):
        m = re.match(r"(\d{4})[:\-](\d\d)[:\-](\d\d)[ T](\d\d):(\d\d):(\d\d)", str(s or ""))
        if not m:
            m = re.search(r"(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)", str(s or ""))      # DJI file names
        if not m:
            return None
        y, mo, d, hh, mm, ss = map(int, m.groups())
        return (((y * 400 + mo * 32 + d) * 24 + hh) * 60 + mm) * 60 + ss
    timed = sorted(images, key=lambda i: (secs(i.get("takenAt")) is None, secs(i.get("takenAt")) or 0))
    out, last = [], None
    for im in timed:
        t = secs(im.get("takenAt"))
        if not out or (t is not None and last is not None and t - last > FLIGHT_GAP):
            out.append([])
        out[-1].append(im)
        last = t if t is not None else last
    return out


def surface_of(im):
    """What an image's modules are found in: 'thermal' (its temperature map), 'rgb' (the image itself) or None."""
    return im.get("surface") or ("thermal" if im.get("mapPath") else None)


def _adjusted(pose, adjust, centre):
    """A GPS pose with the data set's adjustment by hand: turned (degrees clockwise) about the data set's centre, then shifted."""
    if not adjust:
        return pose
    t = math.radians(adjust.get("turn") or 0.0); c, s_ = math.cos(t), math.sin(t)
    dx, dy = pose["x"] - centre[0], pose["y"] - centre[1]
    return {**pose, "x": centre[0] + dx * c + dy * s_ + (adjust.get("dx") or 0.0), "y": centre[1] - dx * s_ + dy * c + (adjust.get("dy") or 0.0),
            "heading": pose["heading"] + (adjust.get("turn") or 0.0)}


def _camera(im):
    """An image's camera for placing: 'thermal', 'visual' (wide, zoom, single-camera visual images) or None (not said,
    and nothing to tell by: a thermal image whose temperatures aren't read, say)."""
    c = im.get("camera")
    if c:
        return "thermal" if c == "thermal" else "visual"
    return {"thermal": "thermal", "rgb": "visual"}.get(surface_of(im))


_DJI_CAPTURE = re.compile(r"^(.*?)(\d{14})_(\d+)$")
TWIN_SECONDS = 3          # a capture's thermal and wide images can be named this far apart (a shot on a second's turn)


def same_capture(a, b):
    """Whether two captures are one: the same name, or (DJI_{yyyyMMddHHmmss}_{nnnn}) the same capture number with times
    at most TWIN_SECONDS apart (DJI_20230713151249_0324_T and DJI_20230713151250_0324_W)."""
    if not a or not b:
        return False
    if a == b:
        return True
    ma, mb = _DJI_CAPTURE.match(a), _DJI_CAPTURE.match(b)
    if not ma or not mb or (ma.group(1), ma.group(3)) != (mb.group(1), mb.group(3)):
        return False
    t = lambda m: datetime.datetime.strptime(m.group(2), "%Y%m%d%H%M%S")
    return abs((t(ma) - t(mb)).total_seconds()) <= TWIN_SECONDS


def _wrap(a):
    return (a + 180.0) % 360.0 - 180.0


def _from_twins(posed, twins, anchored):
    """Thermal images of a flight with a visual twin placed surely (snapped, not low confidence, or by hand): the flight's camera
    aim (right, up m; turn °) measured from the pairs whose image fitted on its own (anchored: the flight knows its row,
    so a look-alike fit counts too), else from those that fit near their twin; then each image moved
    to its twin's pose and the aim, and fitted to its own modules only near there. Returns (aim, pairs)."""
    usable = []
    for e in posed:
        tw = twins.get(e["im"]["id"]) or e["im"].get("twin")
        sure = tw and (tw.get("method") == "manual" or (tw.get("method") == "snapped" and tw.get("confidence") in ("high", "medium")))
        # taken while the drone turned: the two images face different ways, the twin's pose isn't this image's
        turning = tw and tw.get("heading") is not None and abs(_wrap(e["pose"]["heading"] - tw["heading"])) > TWIN_TURN_MAX
        if sure and not turning and tw.get("x") is not None:
            e["twin"] = tw
            usable.append(e)
    if not usable:
        return None, 0
    def sample(tw, base, shift, turn):
        right, up = _right_up(tw["heading"])
        d = np.array([base["x"] + shift[0] - tw["x"], base["y"] + shift[1] - tw["y"]])
        return float(d @ right), float(d @ up), _wrap(base["heading"] + turn - tw["heading"])
    # the thermal images fitted on their own (their flight's model: at any distance from their twins); where rows look
    # alike, only when the flight as a whole knows its row
    samples = [sample(e["twin"], e["pose"], e["shift"], e["turn"]) for e in usable
               if e["method"] == "snapped" and (anchored or not e["alike"])]
    if len(samples) < MIN_AIM_PAIRS:                 # else those that fit near their twins
        samples = []
        for e in usable:
            tw, base = e["twin"], e["pose"]
            lb = _local_best(e["sc"], np.array([tw["x"] - base["x"], tw["y"] - base["y"]])) if e["sc"] else None
            if _fits(lb):
                samples.append(sample(tw, base, lb[1], lb[2]))
    if len(samples) >= MIN_AIM_PAIRS:
        a = np.array(samples)
        m = np.median(a, axis=0)
        near = a[np.hypot(a[:, 0] - m[0], a[:, 1] - m[1]) <= AIM_SPREAD_M]       # a look-alike row or a bad fit left out
        m = np.median(near, axis=0) if len(near) >= MIN_AIM_PAIRS else m
        aim = {"right": round(float(m[0]), 3), "up": round(float(m[1]), 3), "turn": round(float(m[2]), 2)}
        samples = near if len(near) >= MIN_AIM_PAIRS else a
    else:
        aim = {"right": 0.0, "up": 0.0, "turn": 0.0}
    for e in usable:
        tw, base = e["twin"], e["pose"]
        right, up = _right_up(tw["heading"])
        target = np.array([tw["x"], tw["y"]]) + aim["right"] * right + aim["up"] * up
        e["shift"], e["turn"] = target - np.array([base["x"], base["y"]]), _wrap(tw["heading"] + aim["turn"] - base["heading"])
        e["method"], e["reason"], e["alike"] = "twin", None, False
        lb = _local_best(e["sc"], e["shift"]) if e["sc"] else None
        if _fits(lb):
            e["score"], e["shift"], e["turn"], e["method"] = lb[0], np.asarray(lb[1]), lb[2], "snapped"
    return aim, len(samples)


def overlap(poses):
    """A flight's overlap from its placed images ([{x, y, heading, gsd, w, h}] in time order): forward, the share of an
    image's length the next one along the line shares; side, the share of its width the nearest image on the next
    line shares (medians, or None). The share decides whether every module is seen near the centre of some image."""
    fwd, side = [], []
    for a, b in zip(poses, poses[1:]):
        if abs(_wrap(a["heading"] - b["heading"])) > 5:
            continue                                      # a turn between lines
        length = a["h"] * a["gsd"]
        d = math.hypot(a["x"] - b["x"], a["y"] - b["y"])
        if d < length:
            fwd.append(1 - d / length)
    for a in poses:
        right, up = _right_up(a["heading"])
        width, length = a["w"] * a["gsd"], a["h"] * a["gsd"]
        best = None
        for b in poses:
            dxy = np.array([b["x"] - a["x"], b["y"] - a["y"]])
            across, along = abs(float(dxy @ right)), abs(float(dxy @ up))
            if along < length / 2 and 0.2 * width < across < width and (best is None or across < best):
                best = across                             # on another line (not the same one, a little apart)
        if best is not None:
            side.append(1 - best / width)
    return {"forward": round(float(np.median(fwd)), 2) if fwd else None, "side": round(float(np.median(side)), 2) if side else None}


def _place_group(lay, inv, images, read_surface, adjust, centre, tell, counter, twins, first, camera):
    """Places one camera's images of a call, flight by flight (see place)."""
    out, fl_out = {}, []
    for n, flight in enumerate(flights(images), start=first):
        scored, posed = [], []
        for im in flight:
            tell("Reading images: %d of %d" % (counter[0] + 1, counter[1]))
            counter[0] += 1
            pose, why = gps_pose(im.get("metaData"), int(im.get("width") or 0), int(im.get("height") or 0), inv, lay.origin)
            if not pose:
                out[im["id"]] = {"method": "none", "reason": why}
                continue
            pose = _adjusted(pose, adjust, centre)
            w, h = int(im["width"]), int(im["height"])
            if not len(lay.near(pose["x"], pose["y"], math.hypot(w, h) / 2 * pose["gsd"] + SEARCH_M)):
                out[im["id"]] = {"method": "none", "reason": "not over the layout", "modules": 0}
                continue
            entry = {"im": im, "pose": pose, "w": w, "h": h, "heading": pose["heading"], "sc": None, "mask": None, "why": None, "tex": None}
            kind = surface_of(im)
            a = read_surface(im) if kind else None
            if a is not None:
                mask, entry["why"] = thermal_mask(a) if kind == "thermal" else panel_mask(a)
                entry["tex"] = texture(kind, a, mask)
                entry["mask"] = pack_mask(mask) if mask is not None else None
                del a, mask                                   # thousands of images: only the compact forms are kept
            else:
                entry["why"] = "no temperatures read" if kind == "thermal" or not kind else "the image could not be read"
            posed.append(entry)
        tell("Calibrating the camera (flight %d)" % (n + 1))
        cal = calibrate(lay, posed)
        scale = cal["scale"]
        for entry in posed:
            entry["pose"]["gsd"] *= scale
            entry["pose"]["wf"], entry["pose"]["k1"] = cal["wf"], cal["k1"]
        tell("Tying overlapping images (flight %d)" % (n + 1))
        offsets, n_ties, tie_rms = solve_ties(posed)
        mx = sum(e["pose"]["x"] for e in posed) / max(1, len(posed)); my = sum(e["pose"]["y"] for e in posed) / max(1, len(posed))
        for entry, o in zip(posed, offsets):
            entry["tie"] = o
            entry["tex"] = None
            entry["rel"] = (entry["pose"]["x"] - mx, entry["pose"]["y"] - my)
        for entry in posed:
            if entry["mask"] is not None:
                sc, why = score_image(lay, entry["pose"], unpack_mask(entry["mask"]), entry["w"])
                if sc:
                    sc["heading"] = entry["heading"]
                    entry["sc"] = sc
                    scored.append(entry)
                else:
                    entry["why"] = why
        tell("Fitting the flight to the layout (flight %d)" % (n + 1))
        model, support, margin = fit_flight(scored) if scored else (None, 0, None)
        counts = {"snapped": 0, "flight": 0, "gps": 0, "twin": 0}
        for e in posed:
            e["shift"], e["turn"], e["score"], e["alike"] = np.zeros(2), 0.0, None, False
            e["method"], e["reason"] = "gps", e["why"]
            if model is not None:
                e["shift"], e["method"] = _predict(model, e["heading"], e["rel"]) - e["tie"], "flight"
            if e["sc"]:
                lb = _local_best(e["sc"], e["shift"])
                if _fits(lb):
                    e["score"], e["shift"], e["turn"], e["method"], e["reason"] = lb[0], np.asarray(lb[1]), lb[2], "snapped", None
                    e["alike"] = _alike(e["sc"], e["shift"], e["score"])
                elif lb and lb[4] and e["mask"] is not None:
                    # its best fit turned to an end of TURNS: the drone was turning, try a wider range of turns
                    sc2, _ = score_image(lay, e["pose"], unpack_mask(e["mask"]), e["w"], turns=WIDE_TURNS)
                    lb2 = None
                    if sc2:
                        sc2["heading"] = e["heading"]
                        lb2 = _local_best(sc2, e["shift"])
                    if _fits(lb2):
                        e["sc"] = sc2
                        e["score"], e["shift"], e["turn"], e["method"], e["reason"] = lb2[0], np.asarray(lb2[1]), lb2[2], "snapped", None
                        e["alike"], e["wide"] = _alike(sc2, e["shift"], e["score"]), True
                    else:
                        e["score"] = (lb2 or lb)[0]
                        e["reason"] = "the modules in the image don't match the layout clearly here"
                elif lb:
                    e["score"] = lb[0]
                    e["reason"] = "the modules in the image don't match the layout clearly here"
        for e in posed:
            e["mask"] = None
        # the row is known when the flight as a whole fits clearly better here than a row away (with ties, an image that
        # sees a plant edge or a road tells the others); without ties, when one image's own fit is unique
        anchored = (margin is not None and margin >= 0.15 + 0.005 * len(scored)) if n_ties else \
            any(e["method"] == "snapped" and not e["alike"] for e in posed)
        aim, aim_pairs = _from_twins(posed, twins, anchored)
        for e in posed:
            method, shift, turn, score, base, reason = e["method"], e["shift"], e["turn"], e["score"], e["pose"], e["reason"]
            if e.get("twin") and method == "snapped":
                conf = "high" if score >= GOOD_SCORE else "medium"              # the twin knew the row
                reason = None
            elif method == "twin":
                conf = "medium" if e["twin"].get("confidence") == "high" and aim_pairs >= MIN_AIM_PAIRS else "low"
            elif method == "snapped":
                conf = "high" if score >= GOOD_SCORE and (anchored or not e["alike"]) else "medium"
                if e["alike"] and not anchored:
                    reason = "rows look alike here: the row is taken from GPS (right when GPS is within half a row)"
            elif method == "flight":
                conf = "medium" if support >= 3 and anchored else "low"
            else:
                conf = "low"
            p = moved(base, shift, turn)
            n_view = modules_in_view(lay, p, e["w"], e["h"])
            if not n_view and not reason:
                reason = "no modules of the layout in view"
            if method == "flight" and n_view:
                # modules in view, but not fitted to them: the flight's correction alone can be a row or so out here
                # (a turn, smooth ground like the panels); the module scan doesn't go by it
                conf = "low"
            counts[method] += 1
            out[e["im"]["id"]] = {"method": method, "confidence": conf, "reason": reason, "flight": n, "alike": e["alike"],
                                  "x": round(p["x"], 3), "y": round(p["y"], 3), "heading": round(p["heading"], 3), "gsd": round(p["gsd"], 5),
                                  "k1": cal["k1"], "wf": cal["wf"], "across": [round(float(lay.across[0]), 5), round(float(lay.across[1]), 5)],
                                  "tilt": base.get("tilt"),
                                  "w": e["w"], "h": e["h"], "modules": n_view, "score": None if score is None else round(score, 3),
                                  "shift": [round(float(shift[0]), 3), round(float(shift[1]), 3)], "turn": turn,
                                  "camera": camera, **({"twin": e["twin"]["id"]} if e.get("twin") else {}), **({"turning": True} if e.get("wide") else {})}
        tilts = [e["pose"].get("tilt") for e in posed if e["pose"].get("tilt") is not None]
        placed_poses = [dict(out[e["im"]["id"]]) for e in posed if out.get(e["im"]["id"], {}).get("x") is not None]
        fl_out.append({"camera": camera, "images": len(flight), "placed": len(posed), **counts, "twinned": sum(1 for e in posed if e.get("twin")),
                       "overlap": overlap(placed_poses),
                       "turning": sum(1 for e in posed if e.get("wide")),
                       "aim": aim, "aimPairs": aim_pairs, "support": support, "anchored": anchored, "scale": scale,
                       "wf": cal["wf"], "k1": cal["k1"], "panelAngle": round(math.degrees(math.acos(min(1.0, cal["wf"]))), 1),
                       "tiltMax": max(tilts) if tilts else None,
                       "ties": n_ties, "tieRms": tie_rms, "rowMargin": None if margin is None else round(margin, 3),
                       "model": None if model is None else {"x": round(float(model[0]), 3), "y": round(float(model[1]), 3),
                                                             "right": round(float(model[2]), 3), "up": round(float(model[3]), 3),
                                                             "drift": [round(float(v), 5) for v in model[4:]]}})
    return out, fl_out


def place(layout_file, images, read_surface, adjust=None, progress=None):
    """Places a data set's images. images: [{id, width, height, metaData, takenAt, surface?, mapPath?, camera?, capture?,
    twin?}] (width and height: the image's own size; camera: 'thermal', 'wide', 'zoom'; capture: the capture name its
    twin shares; twin: the placement of its visual twin in another data set); read_surface(image) gives its °C map
    (surface 'thermal', NaN: no reading) or its pixels (surface 'rgb', BGR), or None. adjust: {dx, dy, turn} moving every
    GPS position by hand (see _adjusted). progress(text) is told how far it has got (thousands of images take minutes).
    Returns {images: {id: placement}, flights: [summary], summary}."""
    lay = Layout(layout_file)
    inv = inverse(layout_file["geo"])
    out, fl_out = {}, []
    centre = None
    tell = progress or (lambda text: None)
    counter = [0, len(images)]
    if adjust:
        ps = [gps_pose(im.get("metaData"), int(im.get("width") or 0), int(im.get("height") or 0), inv, lay.origin)[0] for im in images]
        ps = [q for q in ps if q]
        centre = (sum(q["x"] for q in ps) / len(ps), sum(q["y"] for q in ps) / len(ps)) if ps else (0.0, 0.0)
    # the visual images first, then the thermal ones, starting from their visual twins placed here (same capture)
    cams = [_camera(im) for im in images]
    unknown = "thermal" if "thermal" in cams else "visual"          # images that don't say go with the thermal ones, if any
    visual = [im for im, c in zip(images, cams) if (c or unknown) == "visual"]
    thermal = [im for im, c in zip(images, cams) if (c or unknown) == "thermal"]
    o, f = _place_group(lay, inv, visual, read_surface, adjust, centre, tell, counter, {}, 0, "visual")
    out.update(o); fl_out += f
    placed_visual = [im for im in visual if im.get("capture") and out.get(im["id"], {}).get("x") is not None]
    twins = {}
    for im in thermal:
        tw = next((v for v in placed_visual if same_capture(im.get("capture"), v["capture"])), None) if im.get("capture") else None
        if tw:
            twins[im["id"]] = {**out[tw["id"]], "id": tw["id"]}
    o, f = _place_group(lay, inv, thermal, read_surface, adjust, centre, tell, counter, twins, len(fl_out), "thermal")
    out.update(o); fl_out += f
    summary = {"images": len(images), **{k: sum(f[k] for f in fl_out) for k in ("placed", "snapped", "flight", "gps", "twin", "twinned")},
               "notPlaced": sum(1 for v in out.values() if v["method"] == "none"),
               "noPanels": sum(1 for v in out.values() if v.get("modules") == 0), "flights": len(fl_out)}
    return {"images": out, "flights": fl_out, "summary": summary}
