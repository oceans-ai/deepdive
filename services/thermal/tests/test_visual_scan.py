"""Visual inspection of PV modules module by module (utils/visual_scan.py) on a made-up flight of visual images placed on
its made-up layout (tests/made_up_flight.py), with known defects drawn on given modules, the same in every image that
sees them: plants growing over one, a white patch (droppings) on another, one darker all over (a film of dirt), one
with cracks. Run in the service's image:

    docker compose -f dev/docker-compose.yml run --rm --no-deps --entrypoint "" -v "$PWD/services/thermal:/app" thermal-process python tests/test_visual_scan.py
"""
import os
import sys

import cv2
import numpy as np

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from utils import layout_place as lp, visual_scan  # noqa: E402
from made_up_flight import H, LAY, LAYOUT, W, flight  # noqa: E402

results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}")


def module_at(row, i, block=0):
    return next(k for k, m in enumerate(LAYOUT["modules"]) if m[1] == row and m[2] == i and m[0].startswith(f"B{block + 1}-"))


VEG, DROP, DARK, CRACK = module_at(4, 12), module_at(5, 20), module_at(3, 8), module_at(6, 16)
rng = np.random.default_rng(7)
CRACKS = [(rng.uniform(0.1, 0.9, 2), rng.uniform(0.1, 0.9, 2)) for _ in range(9)]      # in the module's own unit square


def on_module(pose, k, u, v):
    """Image pixels of points (u, v in 0..1 across the module's corners) of module k."""
    c = lp.to_pixels(pose, W, H, LAY.corners_for(1.0)[k]).reshape(4, 2)
    a, b, d = c[0], c[1], c[3]
    return a + np.outer(u, b - a) + np.outer(v, d - a)


def draw(img, pose):
    poly = lambda k: np.round(lp.to_pixels(pose, W, H, LAY.corners_for(1.0)[k]).reshape(4, 2)).astype(np.int32)
    # plants over a third of one module
    p = on_module(pose, VEG, np.array([0.0, 0.45, 0.45, 0.0]), np.array([0.0, 0.0, 1.0, 1.0]))
    cv2.fillPoly(img, [np.round(p).astype(np.int32)], (40, 150, 60))
    # a white patch
    p = on_module(pose, DROP, np.array([0.35, 0.6, 0.6, 0.35]), np.array([0.3, 0.3, 0.7, 0.7]))
    cv2.fillPoly(img, [np.round(p).astype(np.int32)], (225, 225, 225))
    # a film of dirt: the whole module duller
    m = np.zeros(img.shape[:2], np.uint8)
    cv2.fillPoly(m, [poly(DARK)], 1)
    img[m > 0] = np.clip(img[m > 0].astype(np.int16) * 0.55, 0, 255).astype(np.uint8)
    # cracks: light lines across one module
    for a, b in CRACKS:
        q = on_module(pose, CRACK, np.array([a[0], b[0]]), np.array([a[1], b[1]]))
        cv2.line(img, tuple(np.round(q[0]).astype(int)), tuple(np.round(q[1]).astype(int)), (200, 190, 180), 1)
    return img


ims, truth, photos = flight("V", [27.0, 37.0, 47.0, 57.0], (1.1, -0.7), 0, rgb=True, y_range=(10.0, 76.0))
for i in photos:
    photos[i] = draw(photos[i], truth[i])
placed = lp.place(LAYOUT, ims, lambda im: photos.get(im["id"]))["images"]
r = visual_scan.scan(ims, placed, LAYOUT, lambda i: photos.get(i))
found = [dict(f, image=iid) for iid, im in r["images"].items() for f in im["findings"]]
by = {}
for f in found:
    by.setdefault(f["module"]["index"], []).append(f)
print(f"    {r['summary']}")

print("Module by module")
check(f"images judged ({r['summary']['judged']} of {len(ims)}, {r['summary']['modules']} modules)", r["summary"]["judged"] >= len(ims) - 4)
for name, k, pat in (("plants over a module", VEG, "vegetation"), ("a white patch", DROP, "patch"), ("a module darker all over", DARK, "tone"),
                     ("cracks", CRACK, "texture")):
    fs = by.get(k, [])
    check(f"{name}: found once, as {pat} ({[(f['pattern'], f['score'], f['others']) for f in fs]})", len(fs) == 1 and fs[0]["pattern"] == pat)
check(f"nothing else: normal modules and the ground aren't filed ({len(found)} found)", set(by) == {VEG, DROP, DARK, CRACK})
drop = by.get(DROP, [{}])[0]
area = lambda pts: cv2.contourArea(np.float32(pts).reshape(-1, 2))
mod = lp.to_pixels(truth[drop.get("image", ims[0]["id"])], W, H, LAY.corners_for(1.0)[DROP]).reshape(4, 2)
check(f"a patch is outlined itself, not its whole module ({area(drop.get('polygon', [0] * 8)):.0f} of {area(mod):.0f} px)",
      drop and 0 < area(drop["polygon"]) < 0.5 * area(mod))
check("each says how many images saw it and how far out its best view is",
      all(f["views"]["seen"] >= 1 and 0 <= f["view"] <= 1 for f in found))

print("The alignment kept with each image")
from utils import module_scan  # noqa: E402
iid = next(i for i, im in r["images"].items() if im.get("align"))
al = r["images"][iid]["align"]
img = photos[iid]; pose = {**placed[iid], "w": W, "h": H, "gsd": placed[iid]["gsd"] * placed[iid]["w"] / W}
mods, seen = module_scan._modules_in_image(LAY, pose, W, H)
snap = {i: q for i, q, _ in visual_scan.snapped(img, mods, pose["gsd"], LAY, seen)}
gap = max(float(np.abs(visual_scan.aligned(q, LAYOUT["modules"][i][1], al) - snap[i]).max()) for i, q, _ in mods)
check(f"each image's alignment returned, and applied it puts the modules where the scan judged them (within {gap:.1f} px)",
      all(k in al for k in ("w", "h", "rot", "scale", "d", "tables")) and gap <= visual_scan.SNAP_EACH_M / pose["gsd"] + 0.6)

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
sys.exit(0 if all(results) else 1)
