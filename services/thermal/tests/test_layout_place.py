"""Placing images on a plant layout (utils/layout_place.py) with a made-up plant and flights (tests/made_up_flight.py):
GPS out by a known amount (a constant shift plus one along the drone's right). Run in the service's image:

    docker compose -f dev/docker-compose.yml run --rm --no-deps --entrypoint "" -v "$PWD/services/thermal:/app" thermal-process python tests/test_layout_place.py
"""
import math
import os
import sys

import numpy as np

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from utils import layout_place as lp  # noqa: E402
from made_up_flight import H, INV, LAYOUT, W, flight, meta, temperatures  # noqa: E402

results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}")


def run(images, maps):
    return lp.place(LAYOUT, images, lambda im: maps.get(im["id"]))


def err(p, t):
    return math.hypot(p["x"] - t["x"], p["y"] - t["y"])


print("One flight, GPS 1.4 m east and 0.8 m south of the truth, plus 0.5 m to the drone's right")
ims, truth, maps = flight("A", [17.0, 52.0], (1.4, -0.8), 0, lever=0.5, bare=(6,), no_map=(9,))
r = run(ims, maps)
P = r["images"]
snapped = [i for i in P if P[i]["method"] == "snapped"]
check(f"most images fitted to the modules ({len(snapped)} of {len(ims)})", len(snapped) >= len(ims) - 6)
worst = max(err(P[i], truth[i]) for i in snapped)
check(f"fitted images are where they really are (worst {worst:.2f} m)", worst < 0.25)
check(f"the GPS error alone was more than a metre ({err(lp.gps_pose(ims[0]['metaData'], W, H, INV, LAYOUT['origin'])[0], truth['A00']):.2f} m)",
      err(lp.gps_pose(ims[0]["metaData"], W, H, INV, LAYOUT["origin"])[0], truth["A00"]) > 1.0)
m = r["flights"][0]["model"]
check(f"the flight's correction found (shift {m['x']:+.2f}, {m['y']:+.2f} m; right {m['right']:+.2f} m)",
      abs(m["x"] + 1.4) < 0.3 and abs(m["y"] - 0.8) < 0.3 and abs(m["right"] + 0.5) < 0.3)
check(f"an image over bare ground takes the flight's correction ({P['A06']['method']}, {err(P['A06'], truth['A06']):.2f} m)",
      P["A06"]["method"] == "flight" and err(P["A06"], truth["A06"]) < 0.4 and "no module surface" in (P["A06"]["reason"] or ""))
check(f"so does one without temperatures ({P['A09']['method']}, {err(P['A09'], truth['A09']):.2f} m)",
      P["A09"]["method"] == "flight" and err(P["A09"], truth["A09"]) < 0.4)
check("the flight is anchored: images at the plant's edge fit in one place only", r["flights"][0]["anchored"])
check("fitted images there are high confidence", all(P[i]["confidence"] == "high" for i in snapped if not P[i]["alike"]))
check("headings stay within the turns tried", all(abs(P[i]["turn"]) <= 3 for i in snapped))

print("Rows that look alike")
ims, truth, maps = flight("C", [37.0, 42.0], (1.0, 0.4), 0)
ims = [i for i in ims if 16 <= truth[i["id"]]["y"] <= 34]           # mid-row only: no row ends, no plant edge in view
r = run(ims, {i["id"]: maps[i["id"]] for i in ims})
P = r["images"]
alike = [i for i in P if P[i].get("alike")]
check(f"mid-plant images are marked as look-alike ({len(alike)} of {len(ims)})", len(alike) >= len(ims) - 1)
check("and not high confidence, saying why", all(P[i]["confidence"] == "medium" and "rows look alike" in P[i]["reason"] for i in alike))
check(f"the smaller correction wins: still on the right row (worst {max(err(P[i], truth[i]) for i in P):.2f} m)",
      max(err(P[i], truth[i]) for i in P) < 0.5)

print("Two flights")
a, ta, ma = flight("D", [17.0], (1.2, 0.0), 0)
b, tb, mb = flight("E", [57.0], (-1.0, 1.0), 40)                    # 40 minutes later: another flight, other GPS error
r = run(a + b, {**ma, **mb})
check(f"split into two flights by the time between them ({r['summary']['flights']})", r["summary"]["flights"] == 2)
models = [f["model"] for f in r["flights"]]
check(f"each with its own correction ({models[0]['x']:+.1f}, {models[0]['y']:+.1f} / {models[1]['x']:+.1f}, {models[1]['y']:+.1f})",
      abs(models[0]["x"] + 1.2) < 0.3 and abs(models[1]["x"] - 1.0) < 0.3 and abs(models[1]["y"] + 1.0) < 0.3)

print("Visual images, the camera's 35 mm equivalent 6 % out")
ims, truth, maps = flight("R", [17.0, 52.0], (-0.9, 1.1), 0, rgb=True, gsd_error=1.06)
r = run(ims, maps)
P = r["images"]
snapped = [i for i in P if P[i]["method"] == "snapped"]
check(f"panels found and fitted ({len(snapped)} of {len(ims)})", len(snapped) >= len(ims) - 6)
check(f"the flight's scale worked out ({r['flights'][0]['scale']})", abs(r["flights"][0]["scale"] - 1 / 1.06) < 0.015)
worst = max(err(P[i], truth[i]) for i in snapped)
check(f"each where it really is (worst {worst:.2f} m)", worst < 0.25)
check("modules in view counted", all(P[i]["modules"] > 0 for i in snapped))
bare = lp.place(LAYOUT, [{**ims[0], "id": "grass"}], lambda im: (np.full((H, W, 3), (60, 140, 95), np.uint8)))["images"]["grass"]
check(f"an image of grass only: no panels found ({bare['reason']})", bare["reason"] == "no panels found in the image")

print("Ties between overlapping images")
def entry(pose_gps, true):
    t = temperatures(true)
    mask, _ = lp.thermal_mask(t)
    return {"pose": dict(pose_gps), "w": W, "h": H, "heading": pose_gps["heading"], "tex": lp.texture("thermal", t, mask)}
base = lp.gps_pose(meta(10.0, 60.0, 0.0), W, H, INV, LAYOUT["origin"])[0]
ta, tb = {**base, "x": 10.0, "y": 60.0}, {**base, "x": 10.0, "y": 66.0}
ea, eb = np.array([0.7, -0.4]), np.array([-0.5, 0.9])
t = lp.tie_pair(entry({**ta, "x": 10.7, "y": 59.6}, ta), entry({**tb, "x": 9.5, "y": 66.9}, tb))
check(f"a tie measures the difference of two images' GPS errors ({t[0][0]:+.2f}, {t[0][1]:+.2f} m; truth {eb[0] - ea[0]:+.2f}, {eb[1] - ea[1]:+.2f})",
      t is not None and np.allclose(t[0], eb - ea, atol=0.1))

ims, truth, maps = flight("T", [32.0, 37.0, 42.0], (0.8, -0.5), 0, noise=1.2, seed=9, y_range=(14.0, 76.0))
real = lp.solve_ties
r = run(ims, maps)
P = r["images"]
worst = max(err(P[i], truth[i]) for i in P)
f0 = r["flights"][0]
check(f"each image's own GPS error 1.2 m: the flight tied together ({f0['ties']} ties, {f0['tieRms']} m apart)", f0["ties"] >= len(ims) and (f0["tieRms"] or 9) < 0.15)
check(f"every image on its true row and module (worst {worst:.2f} m)", worst < 0.3)
check(f"the row is known for the whole flight (margin {f0['rowMargin']})", f0["anchored"] and all(P[i]["confidence"] == "high" for i in P if P[i]["method"] == "snapped"))
lp.solve_ties = lambda entries: (np.zeros((len(entries), 2)), 0, None)
r0 = run(ims, maps)
lp.solve_ties = real
off = sum(1 for i in r0["images"] if err(r0["images"][i], truth[i]) > 1.0)
check(f"(without ties, {off} of {len(ims)} images would be a row or a module out)", off > 0)

print("Panels turned, and a wide lens")
ims, truth, maps = flight("K", [17.0, 52.0], (-0.9, 1.1), 0, rgb=True, k1=-0.10, wf=0.6, alt=15.0)      # 69° across: a wide lens
r = run(ims, maps)
P = r["images"]
f0 = r["flights"][0]
snapped = [i for i in P if P[i]["method"] == "snapped"]
check(f"the panels' turn worked out (width seen {f0['wf']}, about {f0['panelAngle']}°; truth 0.6, 53°)", abs(f0["wf"] - 0.6) <= 0.06)
check(f"the lens's distortion worked out (k1 {f0['k1']}; truth -0.10)", abs(f0["k1"] + 0.10) <= 0.03)
worst = max(err(P[i], truth[i]) for i in snapped) if snapped else 99
check(f"each image where it really is ({len(snapped)} fitted, worst {worst:.2f} m)", len(snapped) >= len(ims) - 6 and worst < 0.25)
uv = lp.to_pixels({**truth[snapped[0]], "k1": -0.1}, W, H, np.array([[truth[snapped[0]]["x"] + 7.0, truth[snapped[0]]["y"] + 5.0]]))[0]
uv0 = lp.to_pixels({**truth[snapped[0]], "k1": 0.0}, W, H, np.array([[truth[snapped[0]]["x"] + 7.0, truth[snapped[0]]["y"] + 5.0]]))[0]
check(f"barrel distortion draws a corner point nearer the centre ({np.hypot(*(uv0 - [W / 2, H / 2])):.0f} → {np.hypot(*(uv - [W / 2, H / 2])):.0f} px)",
      np.hypot(*(uv - [W / 2, H / 2])) < np.hypot(*(uv0 - [W / 2, H / 2])))
nl = run(*flight("N", [17.0, 52.0], (-0.9, 1.1), 0, rgb=True, k1=-0.10, alt=30.0)[::2])["flights"][0]
check(f"a narrow lens (38° across) gets no lens term ({nl['k1']})", nl["k1"] == 0.0)
check("a flat flight keeps no width or lens term", all(f.get("wf") == 1.0 and f.get("k1") == 0.0 for f in run(*flight("Z", [17.0, 52.0], (0.5, 0.5), 0)[::2])["flights"]))

print("Moving a data set by hand")
ims, truth, maps = flight("M", [37.0], (5.4, 0.0), 0, y_range=(20.0, 70.0))         # GPS a row out: the fit keeps the wrong row
r = run(ims, maps)
wrong = sum(1 for i in r["images"] if err(r["images"][i], truth[i]) > 2.0)
r2 = lp.place(LAYOUT, ims, lambda im: maps.get(im["id"]), adjust={"dx": -5.0, "dy": 0.0, "turn": 0.0})
right = max(err(r2["images"][i], truth[i]) for i in r2["images"])
check(f"a flight a row out stays there on its own ({wrong} of {len(ims)} out)", wrong == len(ims))
check(f"moved by hand about a row: placed again from there, every image right (worst {right:.2f} m)", right < 0.3)

print("Not placed")
far = meta(900.0, 900.0, 0.0)
oblique = meta(30.0, 20.0, 0.0, pitch=-45.0)
r = run([{"id": "far", "width": W, "height": H, "metaData": far, "takenAt": "2026:10:30 11:00:00"},
         {"id": "oblique", "width": W, "height": H, "metaData": oblique, "takenAt": "2026:10:30 11:00:03"},
         {"id": "nogps", "width": W, "height": H, "metaData": {}, "takenAt": "2026:10:30 11:00:06"}], {})
P = r["images"]
check("an image away from the plant (no panels in view)", P["far"] == {"method": "none", "reason": "not over the layout", "modules": 0})
check("an oblique image", P["oblique"]["method"] == "none" and P["oblique"]["reason"] == "not a nadir image")
check("an image without GPS", P["nogps"]["method"] == "none" and P["nogps"]["reason"] == "no GPS position")
check("counted as not placed", r["summary"]["notPlaced"] == 3 and r["summary"]["placed"] == 0)

print("Twins: a dual camera's thermal images placed from their visual twins")
AIM = (0.35, 0.0)                       # the thermal camera points 35 cm to the drone's right of the wide one
wide, w_truth, w_maps = flight("W", [17.0, 52.0], (-0.9, 1.1), 0, rgb=True)
therm, t_truth, t_maps = flight("T", [17.0, 52.0], (-0.9, 1.1), 0, aim=AIM, no_map=set(range(1, 26, 2)))
for k, (a, b) in enumerate(zip(wide, therm)):
    # every third capture's images named a second apart (a shot on a second's turn): still one capture
    a["capture"], b["capture"] = f"DJI_202610301000{k:02d}_{k:04d}", f"DJI_202610301000{k + (k % 3 == 0):02d}_{k:04d}"
    a["camera"], b["camera"] = "wide", "thermal"
both = {**w_maps, **t_maps}
r = lp.place(LAYOUT, wide + therm, lambda im: both.get(im["id"]) if im.get("mapPath") or im.get("surface") else None)
P = r["images"]
tf = [f for f in r["flights"] if f["camera"] == "thermal"]
check(f"the cameras placed separately, the visual first ({[f['camera'] for f in r['flights']]})", [f["camera"] for f in r["flights"]] == ["visual", "thermal"])
aim = tf[0]["aim"]
check(f"the aim between the cameras measured across the rows ({aim}, from {tf[0]['aimPairs']} pairs)", abs(aim["right"] - AIM[0]) < 0.08 and tf[0]["aimPairs"] >= 3)
err = {i: math.hypot(P[i]["x"] - t_truth[i]["x"], P[i]["y"] - t_truth[i]["y"]) for i in t_truth}
across = {i: abs(P[i]["x"] - t_truth[i]["x"]) for i in t_truth}
sure = [i for i in t_truth if P["W" + i[1:]]["method"] == "snapped"]       # twins placed surely (not the plant's edge, few modules)
with_map = [i for i in sure if therm[int(i[1:])]["mapPath"]]
without = [i for i in sure if not therm[int(i[1:])]["mapPath"]]
unsure = [i for i in t_truth if i not in sure]
check(f"thermal images with temperatures fitted near their twins (worst {max(across[i] for i in with_map):.2f} m across)",
      all(P[i]["method"] == "snapped" and P[i].get("twin") == "W" + i[1:] for i in with_map) and max(across[i] for i in with_map) < 0.12)
check(f"those without take their twin's pose and the aim (worst {max(across[i] for i in without):.2f} m across, {P[without[0]]['confidence']})",
      all(P[i]["method"] == "twin" and P[i]["confidence"] == "medium" for i in without) and max(across[i] for i in without) < 0.12)
check(f"a twin not placed surely isn't followed ({unsure}: {[P[i]['method'] for i in unsure]})", unsure and all("twin" not in P[i] for i in unsure))
check(f"counted ({r['summary']['twinned']} twinned, {r['summary']['twin']} from the twin alone)", r["summary"]["twinned"] == len(sure) and r["summary"]["twin"] == len(without))
# the visual twins in their own data set: given with each thermal image
given = [{**im, "twin": {**P["W" + im["id"][1:]], "id": "W" + im["id"][1:]}} for im in therm]
given[0]["twin"] = {**given[0]["twin"], "confidence": "low"}         # a twin placed unsurely is not followed
r2 = lp.place(LAYOUT, given, lambda im: t_maps.get(im["id"]) if im.get("mapPath") else None)
P2 = r2["images"]
check(f"twins given from another data set work the same ({r2['flights'][0]['aim']})", all(abs(P2[i]["x"] - t_truth[i]["x"]) < 0.12 for i in without if i != therm[0]["id"]))
check("a twin placed unsurely is not followed", "twin" not in P2[therm[0]["id"]])
# the two images of a capture taken a moment apart: the drone moved on (here 1.6 m across the rows, beyond NEAR_M)
LAG = (1.6, 0.0)
therm2, t2_truth, t2_maps = flight("U", [17.0, 52.0], (-0.9, 1.1), 0, aim=LAG)
for k, (a, b) in enumerate(zip(wide, therm2)):
    b["capture"], b["camera"] = a["capture"], "thermal"
both2 = {**w_maps, **t2_maps}
r3 = lp.place(LAYOUT, wide + therm2, lambda im: both2.get(im["id"]) if im.get("mapPath") or im.get("surface") else None)
P3, f3 = r3["images"], [f for f in r3["flights"] if f["camera"] == "thermal"][0]
tw3 = [i for i in t2_truth if P3[i].get("twin")]
check(f"an aim beyond a metre measured from the images fitted on their own ({f3['aim']}, {f3['aimPairs']} pairs)", abs(f3["aim"]["right"] - LAG[0]) < 0.1)
check(f"and the images fitted near their twins there ({sum(P3[i]['method'] == 'snapped' for i in tw3)} of {len(tw3)}, worst {max(abs(P3[i]['x'] - t2_truth[i]['x']) for i in tw3):.2f} m across)",
      sum(P3[i]["method"] == "snapped" for i in tw3) >= len(tw3) - 2 and max(abs(P3[i]["x"] - t2_truth[i]["x"]) for i in tw3) < 0.15)
# the drone turning: the gimbal's recorded yaw lags the image by 10° (beyond the ±4° tried), and the wide twin, taken a
# moment apart, faces another way: the twin isn't followed, the image is fitted over the wider turns
TURNING = [therm[k]["id"] for k in (4, 8, 17)]
turned = []
for im in therm:
    im2 = {k: v for k, v in im.items() if k != "twin"}
    if im["id"] in TURNING:
        im2["metaData"] = {**im["metaData"], "GimbalYawDegree": f"{float(im['metaData']['GimbalYawDegree']) + 10:+.2f}"}
    turned.append(im2)
r4 = lp.place(LAYOUT, wide + turned, lambda im: both.get(im["id"]) if im.get("mapPath") or im.get("surface") else None)
P4 = r4["images"]
check(f"an image taken while turning is fitted over the wider turns, not from its twin ({[(P4[i]['method'], P4[i].get('turning'), 'twin' in P4[i], round(P4[i]['heading'] - t_truth[i]['heading'], 1)) for i in TURNING]})",
      all(P4[i]["method"] == "snapped" and P4[i].get("turning") and "twin" not in P4[i] and abs(P4[i]["heading"] - t_truth[i]["heading"]) <= 1.0 for i in TURNING if therm[int(i[1:])]["mapPath"])
      and all("twin" not in P4[i] for i in TURNING))
check("a capture's images a second apart are one, another capture's are not",
      lp.same_capture("DJI_20230713151249_0324", "DJI_20230713151250_0324") and not lp.same_capture("DJI_20230713151249_0324", "DJI_20230713151250_0325")
      and not lp.same_capture("DJI_20230713151249_0324", "DJI_20230713151549_0324"))
check("a camera alone is placed as before", lp.place(LAYOUT, therm[:6], lambda im: t_maps.get(im["id"]))["flights"][0]["twinned"] == 0)

print("Pixels and drawing")
pose = {"x": 10.0, "y": 20.0, "heading": 30.0, "gsd": 0.05}
uv = lp.to_pixels(pose, W, H, np.array([[10.0, 20.0], [10.0 + 0.05 * math.cos(math.radians(30)), 20.0 - 0.05 * math.sin(math.radians(30))]]))
check("the image centre is the pose, one pixel right is one gsd along the heading's right", np.allclose(uv, [[W / 2, H / 2], [W / 2 + 1, H / 2]]))
d = lp.shift_of(7, -3, 0.05, 30.0)
check("shift and pixels are each other's inverse", np.allclose(lp.pixels_of(np.array(d), 0.05, 30.0), (7, -3)))

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
sys.exit(0 if all(results) else 1)
