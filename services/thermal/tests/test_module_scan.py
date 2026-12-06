"""PV thermography module by module (utils/module_scan.py) on a made-up flight placed on its made-up layout
(tests/made_up_flight.py), with known defects on given modules, the same in every image that sees them. Run in the
service's image:

    docker compose -f dev/docker-compose.yml run --rm --no-deps --entrypoint "" -v "$PWD/services/thermal:/app" thermal-process python tests/test_module_scan.py
"""
import math
import os
import sys

import cv2
import numpy as np

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from utils import layout_place as lp, module_scan  # noqa: E402
from made_up_flight import H, LAY, LAYOUT, W, flight  # noqa: E402

results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}")


def module_at(row, i, block=0):
    return next(k for k, m in enumerate(LAYOUT["modules"]) if m[1] == row and m[2] == i and m[0].startswith(f"B{block + 1}-"))


HOT_CELL, WARM_MODULE, SUBSTRING = module_at(4, 12), module_at(5, 20), module_at(3, 8)
STRING = [module_at(6, k) for k in (5, 6, 7)]
GROUND_SPOT = (42.5, 30.0)                    # between rows 5 and 6 (x 40 and 45): bare ground
EXTRA_ROW_X = 62.0                            # panels east of the plant that the layout doesn't have


def polygon(pose, k):
    return lp.to_pixels(pose, W, H, LAY.corners_for(pose.get("wf", 1.0))[k]).reshape(4, 2)


def defects(t, pose, warm_side=False):
    """The defects, drawn where the modules really are in this image."""
    def fill(poly, add):
        m = np.zeros((H, W), np.uint8)
        cv2.fillPoly(m, [np.round(poly).astype(np.int32)], 1)
        t[m > 0] += add
    for k, add in [(WARM_MODULE, 6.0)] + [(k, 6.0) for k in STRING]:
        fill(polygon(pose, k), add)
    p = polygon(pose, SUBSTRING)                  # the third across the module's width at corner 0's side
    a, b, d = p[0], p[1], p[3]
    short, long_ = (b - a, d - a) if np.hypot(*(b - a)) < np.hypot(*(d - a)) else (d - a, b - a)
    fill(np.array([a, a + short / 3, a + short / 3 + long_, a + long_]), 5.0)
    c = lp.to_pixels(pose, W, H, LAY.centres[[HOT_CELL]])[0]
    t[int(c[1]) - 1:int(c[1]) + 2, int(c[0]) - 1:int(c[0]) + 2] += 25.0
    g = lp.to_pixels(pose, W, H, np.array([GROUND_SPOT]))[0]
    if 3 <= g[0] < W - 3 and 3 <= g[1] < H - 3:
        t[int(g[1]) - 2:int(g[1]) + 3, int(g[0]) - 2:int(g[0]) + 3] += 30.0
    if warm_side:
        t += np.linspace(0, 4.0, W)[None, :].astype(np.float32)        # the right of every image 4 K warmer
    return t


def extra_row(t, pose):
    """A run of panels at x = 62 m that isn't in the layout (as warm and smooth as the others)."""
    pts = np.array([[EXTRA_ROW_X - 1, 20], [EXTRA_ROW_X + 1, 20], [EXTRA_ROW_X + 1, 60], [EXTRA_ROW_X - 1, 60]])
    m = np.zeros((H, W), np.uint8)
    cv2.fillPoly(m, [np.round(lp.to_pixels(pose, W, H, pts)).astype(np.int32)], 1)
    t[m > 0] = 40.0 + np.random.default_rng(1).normal(0, 0.05, int(m.sum()))
    return t


ims, truth, maps = flight("S", [27.0, 37.0, 47.0, 57.0], (1.1, -0.7), 0, y_range=(10.0, 76.0))
for i in maps:
    maps[i] = defects(maps[i], truth[i], warm_side=True)
    maps[i] = extra_row(maps[i], truth[i])
placed = lp.place(LAYOUT, ims, lambda im: maps.get(im["id"]))["images"]
data = [{"id": i["id"], "map": maps[i["id"]], "takenAt": i["takenAt"]} for i in ims]
r = module_scan.scan(data, placed, LAYOUT, {}, irradiance=1000)
found = [dict(f, image=iid) for iid, im in r["images"].items() for f in im.get("findings", [])]
by_mod = {}
for f in found:
    by_mod.setdefault(f["module"]["index"], []).append(f)


def at(k):
    return by_mod.get(k, [])


print("Module by module")
check(f"images judged by their modules ({r['summary']['byModules']['images']} of {len(ims)}, {r['summary']['byModules']['modules']} modules)",
      r["summary"]["byModules"]["images"] >= len(ims) - 4)
hc = at(HOT_CELL)
check(f"the hot cell, on its module ({[(f['pattern'], f['deltaT']) for f in hc]})", len(hc) == 1 and hc[0]["pattern"] == "cell" and hc[0]["deltaT"] >= 20)
wm = at(WARM_MODULE)
check(f"the warm module ({[(f['pattern'], f['deltaT']) for f in wm]})", len(wm) == 1 and wm[0]["pattern"] == "module" and 4.5 <= wm[0]["deltaT"] <= 7.5)
ss = at(SUBSTRING)
check(f"the substring: a third across the module's width ({[(f['pattern'], f['deltaT']) for f in ss]})", len(ss) == 1 and ss[0]["pattern"] == "substring")
st = [f for k in STRING for f in at(k)]
check(f"three warm modules side by side: a string ({[f['pattern'] for f in st]})", len(st) == 3 and all(f["pattern"] == "string" for f in st))
check(f"each judged once, from its best view, the others confirming ({hc[0]['views'] if hc else None})",
      all(len(v) == 1 for v in by_mod.values()) and hc and hc[0]["views"]["seen"] >= 2 and hc[0]["views"]["confirmed"] >= 2)
best = min(((math.hypot(*(lp.to_pixels(truth[i], W, H, LAY.centres[[HOT_CELL]])[0] - [W / 2, H / 2])), i) for i in truth
            if 0 <= lp.to_pixels(truth[i], W, H, LAY.centres[[HOT_CELL]])[0][0] < W and 0 <= lp.to_pixels(truth[i], W, H, LAY.centres[[HOT_CELL]])[0][1] < H))[1]
ov = hc[0].get("otherViews") if hc else None
check(f"its other views: each image it is abnormal in too, with its box there ({[(o['image'], o['bbox']) for o in ov or []]})",
      ov is not None and len(ov) == hc[0]["views"]["confirmed"] - 1 and all(o["image"] != hc[0]["image"] and 0 <= o["bbox"][0] < o["bbox"][2] <= W for o in ov))
check(f"the best view is the image where the module is nearest the centre ({hc[0]['image'] if hc else None}, {best})", hc and hc[0]["image"] == best)
check(f"nothing else: the hot spot on the ground and the warmer side of the images are not abnormalities ({len(found)} found)",
      set(by_mod) == {HOT_CELL, WARM_MODULE, SUBSTRING, *STRING})
flags = [f for im in r["images"].values() for f in im.get("flags", [])]
sees_extra = {i for i in truth if (lambda u: ((u[:, 0] >= 0) & (u[:, 0] < W) & (u[:, 1] >= 0) & (u[:, 1] < H)).mean() > 0.05)(
    lp.to_pixels(truth[i], W, H, np.array([[EXTRA_ROW_X, y] for y in np.arange(20, 60, 0.5)])))}
flagged = {i for i, im in r["images"].items() if any("where the layout has none" in f for f in im.get("flags", []))}
check(f"panels the layout doesn't have are flagged, in the images that see them ({len(flagged)} flagged, {len(sees_extra)} see them)",
      flagged and flagged <= sees_extra and len(flagged) >= len(sees_extra) // 2)
check("modules the layout has are not reported missing", not any("show no panel" in f for f in flags))
for f in found:
    x0, y0, x1, y1 = f["bbox"]
    if not (0 <= x0 < x1 <= W and 0 <= y0 < y1 <= H):
        check("finding boxes inside the image", False)
        break
else:
    check("finding boxes inside the image", True)
check("each kept with its rule and action", all(f.get("action") and f.get("rule") for f in found))
check("candidates kept for judging again under another rule set", all("candidates" in im for im in r["images"].values()))

print("The central zone")
check(f"each finding says how far out its best view is ({sorted(f['view'] for f in found)})", all(0 <= f.get("view", -1) <= 1 for f in found))
check(f"modules seen only near the edges counted ({r['summary']['byModules'].get('edgeOnly')} of {r['summary']['byModules']['modules']})",
      0 <= r["summary"]["byModules"]["edgeOnly"] < r["summary"]["byModules"]["modules"])
def view_of(i):
    """How far out the hot cell's module is in image i (its whole outline in view), or None."""
    corners = lp.to_pixels(truth[i], W, H, LAY.corners_for(1.0)[HOT_CELL])
    if not ((corners[:, 0] >= 3).all() and (corners[:, 0] <= W - 4).all() and (corners[:, 1] >= 3).all() and (corners[:, 1] <= H - 4).all()):
        return None
    u, v = corners.mean(0)
    return math.hypot(u - W / 2, v - H / 2) / math.hypot(W / 2, H / 2)
far = max((i for i in truth if view_of(i) is not None), key=view_of)           # the hot cell furthest out, its module wholly in view
was, module_scan.CORE_VIEW = module_scan.CORE_VIEW, view_of(far) - 0.05         # (this made-up flight's views are all fairly central)
r7 = module_scan.scan([d for d in data if d["id"] == far], {far: placed[far]}, LAYOUT, {}, irradiance=1000)
module_scan.CORE_VIEW = was
hc7 = [f for f in r7["images"][far].get("findings", []) if f["module"]["index"] == HOT_CELL]
check(f"seen only outside the central zone, it is marked so ({[(f.get('view'), f.get('edgeOnly'), (f.get('note') or '')[-45:]) for f in hc7]})",
      len(hc7) == 1 and hc7[0].get("edgeOnly") and "near the edge" in hc7[0]["note"])

print("Equipment on its own limit")
# a made-up drawing extract: two inverter stations on the ground between rows 5 and 6 (x 42.5), one 60 °C, one cool
ox, oy = LAYOUT["origin"]
extract = {"rects": [[ox + 42.5, oy + 30.0, 3.0, 2.0, 90.0, "VAL-PDT", -1], [ox + 42.5, oy + 52.0, 3.0, 2.0, 90.0, "VAL-PDT", -1],
                     [ox + 42.5, oy + 60.0, 0.3, 0.3, 0.0, "VAL-PDT", -1], [ox + 30.0, oy + 40.0, 3.0, 2.0, 0.0, "L93_VEGETATION", -1]],
           "texts": [{"text": "PDT 1", "x": ox + 44.0, "y": oy + 33.0}, {"text": "PDT 2", "x": ox + 44.0, "y": oy + 55.0},
                     {"text": "110", "x": ox + 42.5, "y": oy + 31.0}]}                  # a number nearer than the label: not a name
# the module tables on a layer named after their station (as LASSI's VAL-STI-PDT1-2T): not equipment
extract["rects"] += [[ox + m[3], oy + m[4], 2.0, 1.0, 0.0, "VAL-STI-PDT1-2T", -1] for m in LAYOUT["modules"][:60]]
eq = module_scan.equipment_from(extract, LAYOUT)
check(f"equipment from the drawing's station layers, named by the nearest label ({[(e['name'], e['layer']) for e in eq]})",
      [e["name"] for e in eq] == ["PDT 1", "PDT 2"])
maps2 = {}
for i in maps:
    t = maps[i].copy()
    for k, e in enumerate(eq):
        m = np.zeros((H, W), np.uint8)
        cv2.fillPoly(m, [np.round(lp.to_pixels(truth[i], W, H, module_scan._equipment_corners(e, 0.0))).astype(np.int32)], 1)
        t[m > 0] = 60.0 if k == 0 else 35.0
    maps2[i] = t
data2 = [{"id": i["id"], "map": maps2[i["id"]], "takenAt": i["takenAt"]} for i in ims]
r5 = module_scan.scan(data2, placed, LAYOUT, {"componentMaxTemp": 45.0}, irradiance=1000, equipment=eq)
comp = [dict(f, image=iid) for iid, im in r5["images"].items() for f in im.get("findings", []) if f["pattern"] == "component"]
check(f"the hot station filed once, from its best view, at its level ({[(f['component']['name'], f['level'], f['deltaT'], f['views']) for f in comp]})",
      len(comp) == 1 and comp[0]["component"]["name"] == "PDT 1" and comp[0]["level"] == 2 and comp[0]["classKey"] == "equipment-overheating"
      and comp[0]["views"]["seen"] >= 1)
check("the cool one and the ground are not", not any(f["component"]["name"] == "PDT 2" for f in comp)
      and not [f for im in r5["images"].values() for f in im.get("findings", []) if f["pattern"] != "component" and f["module"]["index"] not in by_mod])
r6 = module_scan.scan(data2, placed, LAYOUT, {}, irradiance=1000, equipment=eq)
check("no equipment limit: equipment not judged", not any(f["pattern"] == "component" for im in r6["images"].values() for f in im.get("findings", [])))
check("images placed from their visual twin are judged by module", module_scan.usable({"method": "twin", "confidence": "medium", "gsd": 0.05, "modules": 5})
      and not module_scan.usable({"method": "twin", "confidence": "low", "gsd": 0.05, "modules": 5}))

print("Images without a usable placement")
placed_low = {k: dict(v, method="gps", confidence="low") for k, v in placed.items()}
r2 = module_scan.scan(data, placed_low, LAYOUT, {}, irradiance=1000)
check("scanned as before (the image's own module surface)", not r2["summary"]["byModules"]["images"] and any(im.get("findings") for im in r2["images"].values()))

print("Warm ground at the modules' edges")
# a summer flight: the ground between the rows warmer than the panels (about 45 against 40 °C), the images placed 0.2 m
# east of where they are (a placement a decimetre or two out takes a strip of ground into the modules' east edges); one
# real hot cell (70 °C) at a module's west edge, inside its outline
from made_up_flight import temperatures  # noqa: E402
EDGE_CELL = module_at(4, 16)
ims3, truth3, _ = flight("G", [37.0], (0.0, 0.0), 0, y_range=(18.0, 42.0))
maps3 = {}
for i in truth3:
    t = temperatures(truth3[i])
    mask, _ = LAY.render(truth3[i], W, H)
    t[mask == 0] += 15.0
    x_w = LAYOUT["modules"][EDGE_CELL][3] - 1.0                       # the module's west edge (drawing metres from the origin)
    y_c = LAYOUT["modules"][EDGE_CELL][4]
    sq = np.array([[x_w + 0.35, y_c - 0.15], [x_w + 0.65, y_c - 0.15], [x_w + 0.65, y_c + 0.15], [x_w + 0.35, y_c + 0.15]])
    m = np.zeros((H, W), np.uint8)
    cv2.fillPoly(m, [np.round(lp.to_pixels(truth3[i], W, H, sq)).astype(np.int32)], 1)
    t[m > 0] = 70.0
    maps3[i] = t
off = {i: dict(truth3[i], x=truth3[i]["x"] + 0.2, w=W, h=H, method="manual", confidence="high", modules=10) for i in truth3}
data3 = [{"id": i["id"], "map": maps3[i["id"]], "takenAt": i["takenAt"]} for i in ims3]
r3 = module_scan.scan(data3, off, LAYOUT, {}, irradiance=1000)
f3 = [f for im in r3["images"].values() for f in im.get("findings", [])]
check(f"judged by their modules ({r3['summary']['byModules']['images']} of {len(ims3)} images, {r3['summary']['byModules']['modules']} modules)",
      r3["summary"]["byModules"]["images"] >= len(ims3) - 1 and r3["summary"]["byModules"]["modules"] > 20)
check(f"the ground's heat at the modules' edges is not filed as hot cells ({[(f['module']['index'], f['pattern'], f['deltaT']) for f in f3 if f['module']['index'] != EDGE_CELL]})",
      not [f for f in f3 if f["module"]["index"] != EDGE_CELL])
check(f"the real hot cell at a module's edge is ({[(f['pattern'], f['deltaT']) for f in f3 if f['module']['index'] == EDGE_CELL]})",
      [f["pattern"] for f in f3 if f["module"]["index"] == EDGE_CELL] == ["cell"])

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
sys.exit(0 if all(results) else 1)
