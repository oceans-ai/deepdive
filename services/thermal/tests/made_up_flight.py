"""A made-up PV plant and drone flights over it, for placing images on a layout (utils/layout_place.py): two blocks
of north-south rows with a road between them, temperature maps drawn where each image really is, and GPS out by a
known amount. Used by tests/test_layout_place.py and dev/smoke/layout_placement_smoke.py.
"""
import math
import os
import sys

import cv2
import numpy as np
from pyproj import Transformer

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
from utils import layout_place as lp  # noqa: E402

W, H = 320, 256
ORIGIN = (655000, 6745000)                  # Lambert-93, somewhere in France
rng = np.random.default_rng(3)


def plant():
    """8 rows 5 m apart, each two runs of portrait modules (1.0 m along the row, 2.0 m across) with a road between."""
    modules = []
    for r in range(8):
        for block, (y0, n) in enumerate(((0.0, 30), (38.0, 24 if r % 2 else 30))):
            for i in range(n):
                modules.append([f"B{block + 1}-R{r + 1:02d}-M{i + 1:02d}", r, i, 20.0 + 5.0 * r, 10.0 + y0 + 1.02 * i, -1])
    return {"origin": list(ORIGIN), "angle": 0.0, "moduleSize": [2.0, 1.0], "stations": [], "rows": [], "modules": modules,
            "footprints": [], "geo": {"kind": "crs", "crs": "EPSG:2154"}}


# the ground's own pattern (soil, grass), the same in every image that sees it: 10 cm cells over -20..110 m
GROUND_RES, GROUND_X0 = 0.1, -20.0
GROUND = cv2.GaussianBlur(np.random.default_rng(11).normal(0, 1.0, (1300, 1300)).astype(np.float32), (0, 0), 1.2)
GROUND /= GROUND.std()


def ground(pose):
    """The ground pattern as the camera sees it at this pose (W x H, mean 0, about 1 deviation)."""
    v, u = np.mgrid[0:H, 0:W].astype(np.float32)
    th = math.radians(pose["heading"]); c, s = math.cos(th), math.sin(th)
    right, up = (u - W / 2) * pose["gsd"], (H / 2 - v) * pose["gsd"]
    gx, gy = pose["x"] + right * c + up * s, pose["y"] - right * s + up * c
    return cv2.remap(GROUND, ((gx - GROUND_X0) / GROUND_RES).astype(np.float32), ((gy - GROUND_X0) / GROUND_RES).astype(np.float32),
                     cv2.INTER_LINEAR, borderMode=cv2.BORDER_REFLECT)


LAYOUT = plant()
LAY = lp.Layout(LAYOUT)
TO_LL = Transformer.from_crs(2154, 4326, always_xy=True)
INV = lp.inverse(LAYOUT["geo"])


def meta(x, y, yaw, alt=30.0, pitch=-90.0, gsd_error=1.0):
    lon, lat = TO_LL.transform(x + ORIGIN[0], y + ORIGIN[1])
    # 35 mm equivalent for 5 cm pixels at this height: gsd = alt * (43.27 / f35) / hypot(W, H)
    return {"GPSLatitude": f"{lat:.8f}", "GPSLongitude": f"{lon:.8f}", "GimbalYawDegree": f"{yaw:+.2f}", "GimbalPitchDegree": pitch,
            "RelativeAltitude": f"+{alt}", "FocalLength": "13.5 mm", "FocalLengthIn35mmFormat": f"{43.27 * alt / (0.05 * math.hypot(W, H)) / gsd_error:.3f} mm"}


def photo(pose):
    """A visual image of what the camera sees at its true pose (BGR): blue panels with light frames on speckled grass."""
    grass = np.array([60, 140, 95], np.float32) + 18 * ground(pose)[..., None] + rng.normal(0, 4, (H, W, 3)).astype(np.float32)
    mask, _ = LAY.render(pose, W, H)
    img = np.where(mask[..., None] > 0, np.array([150, 85, 45], np.float32) + rng.normal(0, 4, (H, W, 3)), grass)
    idx = LAY.near(pose["x"], pose["y"], 20)
    uv = lp.to_pixels(pose, W, H, LAY.corners_for(pose.get("wf", 1.0))[idx].reshape(-1, 2)).reshape(-1, 4, 2)
    cv2.polylines(img, np.round(uv).astype(np.int32), True, (200, 200, 200), 1)
    return np.clip(img, 0, 255).astype(np.uint8)


def temperatures(pose):
    """A map of what the camera sees at its true pose: smooth modules (1 K cooler frames) on speckled ground."""
    t = 30.0 + 3.0 * ground(pose) + rng.normal(0, 0.3, (H, W)).astype(np.float32)
    mask, _ = LAY.render(pose, W, H)
    t = np.where(mask > 0, 40.0 + rng.normal(0, 0.05, (H, W)), t).astype(np.float32)
    idx = LAY.near(pose["x"], pose["y"], 20)
    uv = lp.to_pixels(pose, W, H, LAY.corners_for(pose.get("wf", 1.0))[idx].reshape(-1, 2)).reshape(-1, 4, 2)
    frames = np.zeros((H, W), np.uint8)
    cv2.polylines(frames, np.round(uv).astype(np.int32), True, 1, 1)
    t[(frames > 0) & (mask > 0)] -= 1.0
    return t


def flight(name, xs, error, start, lever=0.0, bare=(), no_map=(), y_range=(4.0, 82.0), rgb=False, gsd_error=1.0, noise=0.0, seed=5,
           k1=0.0, wf=1.0, alt=30.0, aim=(0.0, 0.0)):
    """Images along north-south lines at xs (alternating north and south), every 6 m; error = GPS minus truth
    (drawing metres), lever = a further error along the drone's right (m); rgb: visual images instead of temperature
    maps; gsd_error: how far the camera's stated 35 mm equivalent makes the ground size of a pixel out (1.06: 6 %);
    noise: a further GPS error of each image on its own (metres, standard deviation); k1: the lens's radial
    distortion; wf: the share of the panels' width seen (trackers turned); alt: the height flown (lower: a wider lens
    for the same pixel size); aim: where this camera points from the drone's GPS position, (right, up) m in the image
    (a second camera of the same drone: its images are taken at the same GPS, a little off)."""
    images, truth, maps = [], {}, {}
    jitter = np.random.default_rng(seed)
    k = 0
    for li, x in enumerate(xs):
        yaw = 0.0 if li % 2 == 0 else 180.0
        ys = np.arange(y_range[0], y_range[1], 6.0) if li % 2 == 0 else np.arange(y_range[1], y_range[0], -6.0)
        for y in ys:
            iid = f"{name}{k:02d}"
            j = jitter.normal(0, noise, 2) if noise else (0.0, 0.0)
            g = {"x": x + error[0] + j[0], "y": y + error[1] + j[1]}
            right = np.array([math.cos(math.radians(yaw)), -math.sin(math.radians(yaw))])
            g["x"] += lever * right[0]
            g["y"] += lever * right[1]
            m = meta(g["x"], g["y"], yaw, alt=alt, gsd_error=gsd_error)
            pose, _ = lp.gps_pose(m, W, H, INV, LAYOUT["origin"])
            true = {**pose, "x": x, "y": y, "gsd": pose["gsd"] / gsd_error, "k1": k1, "wf": wf}
            if aim != (0.0, 0.0):
                r_, u_ = lp._right_up(true["heading"])
                true["x"] += aim[0] * r_[0] + aim[1] * u_[0]
                true["y"] += aim[0] * r_[1] + aim[1] * u_[1]
            truth[iid] = true
            taken = f"2026:10:30 10:{start + k // 60:02d}:{k % 60:02d}"
            im = {"id": iid, "width": W, "height": H, "metaData": m, "takenAt": taken, "mapPath": None if k in no_map or rgb else f"thermal/{iid}.i16"}
            if rgb:
                im["surface"] = "rgb"
                maps[iid] = photo(true)
            elif k in bare:      # the drone over bare ground: the map shows no modules
                maps[iid] = 30.0 + 3.0 * ground(true) + rng.normal(0, 0.3, (H, W)).astype(np.float32)
            else:
                maps[iid] = temperatures(true)
            images.append(im)
            k += 1
    return images, truth, maps
