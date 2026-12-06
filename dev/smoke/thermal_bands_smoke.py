"""Solar thermography judged module by module with the inspection's own severity bands (functions/src/rulesets.ts
pvSettingsOf, withInspectionSettings; services/thermal/utils/module_scan.py): an inspection with bands 5 / 10 / 20 K and
equipment hotter than 45 °C, its asset's profile without a PV rule set, over a made-up plant layout with a drawing
extract holding an inverter station. The data set is scanned by the PV scan (the library's rule set, the inspection's
bands): a hot cell 25 K above its neighbours is Safety-relevant, a module 7 K warm is Monitor, hot ground isn't filed,
and the station at 60 °C is filed as equipment (not off the panels).

On the new stack: the platform API on Postgres (POST /v1/inspections/:id/scan), the thermal service reading the maps
from the S3 store. Needs the demo data and the library rule sets. Calls the API as tester@example.com (owner); removes everything it makes.

    docker run --rm --network host -v "$PWD/dev/smoke:/smoke:ro" -v "$PWD/services/thermal:/thermal:ro" \\
      mcr.microsoft.com/playwright/python:v1.49.0-noble \\
      bash -c "pip install -q numpy pyproj==3.7.1 opencv-python-headless==4.10.0.84 boto3 'psycopg[binary]==3.2.3' && python /smoke/thermal_bands_smoke.py"
"""
import json, math, sys, time
from datetime import datetime, timezone

import cv2
import numpy as np

sys.path.insert(0, "/thermal/tests"); sys.path.insert(0, "/thermal")
from made_up_flight import LAY, LAYOUT, H, W, flight  # noqa: E402
from utils import layout_place as lp, module_scan  # noqa: E402
sys.path.insert(0, "/smoke")
from stack import PEOPLE, Records, api, browser_sign_in, delete_at, doc_at, put_at, s3_client, s3_delete_prefix, s3_put, sign_in, finished  # noqa: E402

ASSET = "e2e-bands-asset"; ORG = "example.com"; PROJECT = "e2e-bands"; LAYOUT_ID = "e2e-bands-layout"
PROFILE = f"{ORG}__e2ebands__v1"
db = Records()
FOLDER = f"projects/{PROJECT}/folders/e2e-bands-flight"
LAYOUT_PATH, EXTRACT_PATH = f"plant-layouts/{LAYOUT_ID}/v1.json", f"plant-layouts/{LAYOUT_ID}/extract.json"
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}")


def j(v):
    """Datetimes as the records keep them ({"$time": ISO})."""
    if isinstance(v, datetime): return {"$time": v.strftime("%Y-%m-%dT%H:%M:%S.000Z")}
    if isinstance(v, list): return [j(x) for x in v]
    if isinstance(v, dict): return {k: j(x) for k, x in v.items()}
    return v


def put(path, data):
    """A record written whole at its record path (stack.record_of)."""
    put_at(db, path, j(data))


def doc(path):
    return doc_at(db, path) or {}


def query(kind, field, value):
    """[{id, ...data}] of a kind whose field equals value."""
    return [{"id": i, **d} for i, d in db.where(kind, field, value)]


def remove(kind, id):
    db.delete(kind, id)


def wait_for(fn, seconds=25):
    end = time.time() + seconds
    while time.time() < end:
        v = fn()
        if v:
            return v
        time.sleep(1)
    return fn()


def drop_files(rec):
    """The stored files a record names (its upload's paths) removed from the S3 store."""
    c = s3_client()
    for k in ("fileUrl", "thumbFileUrl", "mediumFileUrl", "largeFileUrl", "posterImage"):
        v = rec.get(k)
        if isinstance(v, str) and v and not v.startswith("http"):
            try:
                c.delete_object(Bucket="deepdive", Key=v)
            except Exception:
                pass


def upload(name, raw, ctype):
    s3_put(name, raw, ctype)


TOKEN = sign_in("tester@example.com")


def call(route, body, timeout=600):
    """A platform API route (what the callable function did), as tester@example.com."""
    s, d = api(TOKEN, "POST", route, body, timeout=timeout)
    return d if s < 300 else {"error": s, "message": str(d)[:300]}


def module_at(row, i, block=0):
    return next(k for k, m in enumerate(LAYOUT["modules"]) if m[1] == row and m[2] == i and m[0].startswith(f"B{block + 1}-"))


IMAGES, TRUTH, MAPS = flight("e2e-bd-", [27.0, 37.0, 47.0], (1.1, -0.7), 0, y_range=(14.0, 70.0))
HOT_CELL, WARM = module_at(4, 12), module_at(6, 20)
ox, oy = LAYOUT["origin"]
EXTRACT = {"units": {"code": 6, "name": "metres"}, "rects": [[ox + 42.5, oy + 30.0, 3.0, 2.0, 90.0, "VAL-PDT", -1]],
           "texts": [{"text": "PDT 1", "x": ox + 44.0, "y": oy + 33.0}]}
STATION = module_scan.equipment_from(EXTRACT, LAYOUT)[0]
for i, pose in TRUTH.items():
    t = MAPS[i]
    def fill(poly, val, add=True):
        m = np.zeros((H, W), np.uint8); cv2.fillPoly(m, [np.round(poly).astype(np.int32)], 1)
        if add: t[m > 0] += val
        else: t[m > 0] = val
    fill(lp.to_pixels(pose, W, H, LAY.corners_for(1.0)[WARM]), 7.0)
    c = lp.to_pixels(pose, W, H, LAY.centres[[HOT_CELL]])[0]
    t[int(c[1]) - 1:int(c[1]) + 2, int(c[0]) - 1:int(c[0]) + 2] += 25.0
    fill(lp.to_pixels(pose, W, H, module_scan._equipment_corners(STATION, 0.0)), 60.0, add=False)
    g = lp.to_pixels(pose, W, H, np.array([[32.5, 50.0]]))[0]         # hot ground between rows 3 and 4 (x 30, 35)
    if 3 <= g[0] < W - 3 and 3 <= g[1] < H - 3:
        t[int(g[1]) - 2:int(g[1]) + 3, int(g[0]) - 2:int(g[0]) + 3] += 30.0
owner = PEOPLE["tester@example.com"]
assert not [d for d in query("plant_layouts", "assetId", ASSET) if d.get("status", "") != "replaced"], \
    f"{ASSET} has a plant layout already: this test gives it its own"
upload(LAYOUT_PATH, json.dumps(LAYOUT).encode(), "application/octet-stream")
upload(EXTRACT_PATH, json.dumps(EXTRACT).encode(), "application/octet-stream")
# a made-up PV block of its own (the plant layout and the PV module scan are a solar block's modules: industry packs P5)
put(f"assets/{ASSET}", {"assetName": "Made-up PV block (e2e)", "domain": ORG, "ownerOrg": ORG, "siteId": "demo-site-1", "assetClass": "solar-block",
                         "assetType": "solar", "users": [owner], "createdBy": owner})
put(f"plant_layouts/{LAYOUT_ID}", {"assetId": ASSET, "domain": ORG, "fileName": "made-up plant (e2e).dxf", "status": "ready", "version": 1,
                                   "layoutPath": LAYOUT_PATH, "extractPath": EXTRACT_PATH, "createdBy": owner, "createdAt": datetime.now(timezone.utc),
                                   "current": {"modules": len(LAYOUT["modules"]), "rows": 8, "stations": 0, "geo": LAYOUT["geo"]}})
levels = [{"level": 1, "label": "Monitor", "condition": "minor"}, {"level": 2, "label": "Thermal abnormality", "condition": "moderate"},
          {"level": 3, "label": "Safety-relevant abnormality", "condition": "severe"}]
put(f"asset_profiles/{PROFILE}", {"domain": ORG, "key": "e2ebands", "version": 1, "status": "active", "title": "Solar (e2e bands)",
                                  "assetClasses": ["solar-block"], "severityScale": {"name": "Abnormality class", "levels": levels},
                                  "defectClasses": [], "components": []})              # no PV rule set
put(f"projects/{PROJECT}", {"name": "Bands (e2e)", "assetId": ASSET, "domain": ORG, "projectType": "thermal", "cameraType": "Radiometric TIFF",
                            "cameraModel": "Radiometric TIFF (any camera)", "inspectionDate": "2026-07-02", "createdBy": owner, "deleted": False,
                            "profile": {"key": "e2ebands", "version": 1, "title": "Solar (e2e bands)"}, "methods": ["thermal"],
                            "settings": {"thermal": {"monitorFrom": 5, "abnormalFrom": 10, "severeFrom": 20, "maxTemp": 45}},
                            "people": {owner: {"role": "owner", "readonly": False}}})
put(FOLDER, {"name": "Flight (e2e)", "kind": "dataset", "dataType": "thermal", "createdAt": datetime.now(timezone.utc), "conditions": {"irradiance": 1000}})
demo = query("images", "projectId", "demo-demo-tur-2026")[0]
for im in IMAGES:
    iid = im["id"]
    upload(f"thermal/{iid}.i16", np.round(MAPS[iid] * 100).astype("<i2").tobytes(), "application/octet-stream")
    put(f"images/{iid}", {"projectId": PROJECT, "folderPath": FOLDER, "fileName": f"{iid}_T.jpg", "fileUrl": demo["fileUrl"], "camera": "thermal",
                          "mediumFileUrl": demo["mediumFileUrl"], "thumbFileUrl": demo["thumbFileUrl"], "mediumFileSize": {"width": W * 4, "height": H * 4},
                          "deleted": False, "metaData": {**im["metaData"], "DateTimeOriginal": im["takenAt"]},
                          "thermal": {"mapPath": f"thermal/{iid}.i16", "width": W, "height": H, "min": 20.0, "max": 70.0, "mean": 33.0, "median": 32.0,
                                      "reader": "tiff", "at": datetime.now(timezone.utc)}})


def scan_findings():
    return [d for d in query("findings", "projectId", PROJECT) if d.get("origin") == "thermal-scan"]


try:
    print("Scanned module by module, with the inspection's bands")
    r = finished(db, call(f"/inspections/{PROJECT}/scan", {"dataSetPath": FOLDER}))
    check(f"the PV scan, though the profile has no rule set ({r.get('method')}, {r.get('found')} found, {r.get('message', '')})", r.get("method") == "pv")
    fs = wait_for(lambda: (lambda l: l if len(l) >= 3 else None)(scan_findings()), 60) or scan_findings()
    by = {}
    for f in fs:
        key = "component" if f.get("component") else ((f.get("thermal") or {}).get("pv") or {}).get("pattern")
        by.setdefault(key, []).append(f)
    print("   ", [(k, [(x.get("severity"), (x.get("thermal") or {}).get("deltaT"), (x.get("module") or {}).get("id"), x.get("imageId"), (x.get("thermal") or {}).get("max"), (x.get("thermal") or {}).get("areaPx")) for x in v]) for k, v in by.items()])
    cells = by.get("cell", [])
    check(f"a hot cell 25 K above its neighbours: Safety-relevant ({[(c.get('severity'), c['thermal']['deltaT']) for c in cells]})",
          len(cells) == 1 and cells[0].get("severity") == 3 and cells[0]["thermal"]["pv"]["action"] == "replace")
    mods = by.get("module", [])
    check(f"a module 7 K warm: Monitor ({[(c.get('severity'), c['thermal']['deltaT']) for c in mods]})", len(mods) == 1 and mods[0].get("severity") == 1)
    comp = by.get("component", [])
    check(f"the station at 60 °C filed as equipment ({[(c['component'], c.get('severity'), c.get('defectClass')) for c in comp]})",
          len(comp) == 1 and comp[0]["component"]["name"] == "PDT 1" and comp[0].get("defectClass") == "Equipment overheating" and comp[0].get("severity") == 2)
    check("on the plant as that equipment, not off the panels",
          wait_for(lambda: (lambda c: c and (c[0].get("module") or {}).get("component") == "PDT 1" and not (c[0].get("module") or {}).get("outside"))(
              [f for f in scan_findings() if f.get("component")]), 30))
    check(f"nothing else: the hot ground isn't judged ({len(fs)} findings)", set(by) == {"cell", "module", "component"})
    check("the rule set says the bands came from the inspection", ((cells[0]["thermal"]["pv"].get("source") or "") if cells else "").endswith("(adjusted)"))
finally:
    for coll in ("findings", "annotations", "tags", "evidence", "images"):
        for d in query(coll, "projectId", PROJECT): remove(coll, d["id"])
    c = s3_client()
    for im in IMAGES:
        c.delete_object(Bucket="deepdive", Key="thermal/%s.i16" % im["id"])
    for path in (f"assets/{ASSET}", FOLDER, f"projects/{PROJECT}", f"plant_layouts/{LAYOUT_ID}", f"asset_profiles/{PROFILE}"):
        delete_at(db, path)
    s3_delete_prefix(f"plant-layouts/{LAYOUT_ID}/")

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
sys.exit(0 if all(results) else 1)
