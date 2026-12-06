"""After an upload, a data set made ready on its own (functions/src/pipeline.ts): a solar inspection over an asset with a
made-up plant layout, its data set a made-up flight (services/thermal/tests/made_up_flight.py) with a hot cell on one
module, seen by the images overlapping it. Processing (POST /v1/inspections/:id/process) waits for the temperatures (a map arriving on an asset with a
layout doesn't start the per-image scan), places the data set and scans it module by module: the hot cell filed once,
on its module, from its best view. Then placing all (POST /v1/layouts/:id/place-all) puts another inspection's data set on the layout.

On the new stack: the platform API on Postgres (POST /v1/inspections/:id/process, /v1/layouts/:id/place-all), the
thermal service reading maps from the S3 store. Needs the demo data. Calls the API as tester@example.com (owner);
removes everything it makes.

    docker run --rm --network host -v "$PWD/dev/smoke:/smoke:ro" -v "$PWD/services/thermal:/thermal:ro" \\
      mcr.microsoft.com/playwright/python:v1.49.0-noble \\
      bash -c "pip install -q numpy pyproj==3.7.1 opencv-python-headless==4.10.0.84 boto3 'psycopg[binary]==3.2.3' && python /smoke/pipeline_smoke.py"
"""
import json, math, re, sys, time, urllib.parse, urllib.request
from datetime import datetime, timezone

import numpy as np

sys.path.insert(0, "/thermal/tests"); sys.path.insert(0, "/thermal")
from made_up_flight import LAYOUT, H, W, flight, photo  # noqa: E402
from utils import layout_place as lp  # noqa: E402
sys.path.insert(0, "/smoke")
from stack import PEOPLE, Records, api, browser_sign_in, delete_at, doc_at, put_at, s3_client, s3_delete_prefix, s3_put, sign_in  # noqa: E402

APP = "http://localhost:4200"; ASSET = "e2e-pipe-asset"; ORG = "example.com"; PROJECT = "e2e-pipe"; LAYOUT_ID = "e2e-pipe-layout"
PROFILE = f"{ORG}__e2e-pipe-solar__v1"; PROJECT2 = "e2e-pipe-2"
db = Records()
FOLDER = f"projects/{PROJECT}/folders/e2e-pipe-flight"; FOLDER2 = f"projects/{PROJECT2}/folders/e2e-pipe-rgb"
LAYOUT_PATH = f"plant-layouts/{LAYOUT_ID}/v1.json"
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


def finished(q, seconds=600):
    """A queued task's result, once it has finished (the work record, work/kinds.ts)."""
    if not q.get("taskId"): return q
    w = wait_for(lambda: (lambda d: d if d.get("status") in ("done", "failed", "cancelled") else None)(doc(f"work/{q['taskId']}")), seconds) or {}
    return w.get("result") or {"failed": w.get("error")}


def call(route, body, timeout=600):
    """A platform API route (what the callable function did), as tester@example.com."""
    s, d = api(TOKEN, "POST", route, body, timeout=timeout)
    return d if s < 300 else {"error": s, "message": str(d)[:300]}


# the made-up flight, a hot cell (25 K) on row 5 (x = 40 m) under the centre of one image, and seen by the images
# overlapping it too: one defect, several views
IMAGES, TRUTH, MAPS = flight("e2e-pp-", [17.0, 40.0], (1.2, -0.6), 0, lever=0.3, y_range=(16.0, 70.0))
HOT = sorted([i for i in TRUTH if abs(TRUTH[i]["x"] - 40.0) < 0.01])[2]
SPOT = np.array([[TRUTH[HOT]["x"], TRUTH[HOT]["y"]]])
SEEN = []
for iid, pose in TRUTH.items():
    u, v = lp.to_pixels(pose, W, H, SPOT)[0]
    if 6 <= u < W - 6 and 6 <= v < H - 6:
        MAPS[iid][int(v) - 2:int(v) + 2, int(u) - 2:int(u) + 2] += 25.0
        SEEN.append(iid)
GROUND = sorted([i for i in TRUTH if abs(TRUTH[i]["x"] - 17.0) < 0.01])[3]      # its centre is between rows: bare ground
owner = PEOPLE["tester@example.com"]
demo = query("images", "projectId", "demo-demo-tur-2026")[0]
assert not [d for d in query("plant_layouts", "assetId", ASSET) if d.get("status", "") != "replaced"], \
    f"{ASSET} has a plant layout already: this test gives it its own"
upload(LAYOUT_PATH, json.dumps(LAYOUT).encode(), "application/octet-stream")
# a made-up PV block of its own (the plant layout and the PV module scan are a solar block's modules: industry packs P5)
put(f"assets/{ASSET}", {"assetName": "Made-up PV block (e2e)", "domain": ORG, "ownerOrg": ORG, "siteId": "demo-site-1", "assetClass": "solar-block",
                         "assetType": "solar", "users": [owner], "createdBy": owner})
put(f"plant_layouts/{LAYOUT_ID}", {"assetId": ASSET, "domain": ORG, "fileName": "made-up plant (e2e).dxf", "status": "ready", "version": 1,
                                   "layoutPath": LAYOUT_PATH, "createdBy": owner, "createdAt": datetime.now(timezone.utc),
                                   "current": {"modules": len(LAYOUT["modules"]), "rows": 8, "stations": 0, "geo": LAYOUT["geo"]}})
levels = [{"level": 1, "label": "Monitor", "condition": "minor"}, {"level": 2, "label": "Thermal abnormality", "condition": "moderate"},
          {"level": 3, "label": "Safety-relevant abnormality", "condition": "severe"}]
iea = doc("thermal_rule_sets/pv-iea-t13__v1")
pv = {**iea["settings"], "method": "pv-iea-t13", "source": iea["source"],
      "ruleSet": {"key": "pv-iea-t13", "version": 1, "title": iea["title"], "source": iea["source"], "licence": iea.get("licence") or "", "custom": False}}
put(f"asset_profiles/{PROFILE}", {"domain": ORG, "key": "e2e-pipe-solar", "version": 1, "status": "active", "title": "Solar (e2e plant map)",
                                  "severityScale": {"name": "Abnormality class", "levels": levels}, "defectClasses": [], "components": [], "thermal": {"pv": pv}})
put(f"projects/{PROJECT}", {"name": "Pipeline (e2e)", "assetId": ASSET, "domain": ORG, "projectType": "thermal", "cameraType": "Radiometric TIFF",
                            "cameraModel": "Radiometric TIFF (any camera)", "inspectionDate": "2026-07-02", "createdBy": owner, "deleted": False,
                            "profile": {"key": "e2e-pipe-solar", "version": 1, "title": "Solar (e2e plant map)"},
                            "people": {owner: {"role": "owner", "readonly": False}}})
put(FOLDER, {"name": "Block A flight (e2e)", "kind": "dataset", "dataType": "thermal", "createdAt": datetime.now(timezone.utc),
             "conditions": {"irradiance": 900, "wind": 2}})
for im in IMAGES:
    iid = im["id"]
    upload(f"thermal/{iid}.i16", np.round(MAPS[iid] * 100).astype("<i2").tobytes(), "application/octet-stream")
    put(f"images/{iid}", {"projectId": PROJECT, "folderPath": FOLDER, "fileName": f"{iid}_T.jpg", "fileUrl": demo["fileUrl"],
                          "mediumFileUrl": demo["mediumFileUrl"], "thumbFileUrl": demo["thumbFileUrl"], "mediumFileSize": {"width": W * 4, "height": H * 4},
                          "deleted": False, "metaData": {**im["metaData"], "DateTimeOriginal": im["takenAt"]}})




def findings_of(image_id):
    return query("findings", "imageId", image_id)


import threading
try:
    print("After an upload")
    out = {}
    # queued (the work queue, functions/src/work): the task's result once it is done
    th = threading.Thread(target=lambda: out.update(finished(call(f"/inspections/{PROJECT}/process", {"dataSetPath": FOLDER, "expected": len(IMAGES)}))))
    th.start()
    check("it waits for the temperatures", wait_for(lambda: (doc(FOLDER).get("pipeline") or {}).get("status") == "temperatures", 30))
    # the temperatures arrive (as the thermal service would write them): the per-image scan waits for the layout
    for im in IMAGES:
        iid = im["id"]
        db.merge("images", iid, {"thermal": j({"mapPath": f"thermal/{iid}.i16", "width": W, "height": H, "min": 20.0,
                     "max": 70.0, "mean": 33.0, "median": 32.0, "reader": "tiff", "at": datetime.now(timezone.utc)})})
    pend = wait_for(lambda: (doc(f"images/{IMAGES[0]['id']}").get("thermal") or {}).get("scan"), 120) or {}
    th.join(600)
    # the jobs worker can mark the image (scan pending, method layout) after the pipeline has already scanned the data
    # set by modules: either way no per-image scan is run on it
    time.sleep(20)
    last = (doc(f"images/{IMAGES[0]['id']}").get("thermal") or {}).get("scan") or {}
    check(f"a temperature map on an asset with a layout doesn't start the per-image scan ({pend.get('reason') or pend.get('method')}, then {last.get('method')})",
          (pend.get("method") == "layout" and pend.get("pending") is True) or (pend.get("method") == "pv" and last.get("method") == "pv"))
    pl = doc(FOLDER).get("pipeline") or {}
    check(f"then placed and scanned: {pl.get('status')} ({out.get('placement', {}).get('snapped')} fitted, {out.get('scan', {}).get('found')} found)",
          pl.get("status") == "done" and (out.get("placement") or {}).get("snapped", 0) >= len(IMAGES) - 3 and out.get("scan", {}).get("found", 0) >= 1)
    hot = wait_for(lambda: [f for f in findings_of(HOT) if f.get("origin") == "thermal-scan" and f.get("module") is not None], 180) or []
    views = [f for i in SEEN for f in findings_of(i) if f.get("origin") == "thermal-scan"]
    check(f"the hot cell judged on its module ({(hot[0]['module'] or {}).get('id') if hot else None}, {(hot[0].get('thermal') or {}).get('pv', {}).get('patternText') if hot else None})",
          len(hot) == 1 and hot[0]["thermal"]["pv"].get("byModule") is True and re.fullmatch(r"B[12]-R05-M\d\d", str(hot[0]["module"].get("id"))))
    seen = (hot[0]["thermal"]["pv"].get("views") or {}) if hot else {}
    check(f"filed once, from its best view, though {len(SEEN)} images see it ({len(views)} filed; wholly in view in {seen.get('seen')}, abnormal in {seen.get('confirmed')})",
          len(views) == 1 and 2 <= seen.get("seen", 0) <= len(SEEN) and seen.get("confirmed", 0) >= 2)
    sc = doc(FOLDER).get("scan") or {}
    check(f"the data set's scan says it went by modules ({sc.get('byModules')})", (sc.get("byModules") or {}).get("images", 0) >= len(IMAGES) - 3)
    check("the image over bare ground isn't scanned for hotspots", not [f for f in findings_of(GROUND) if f.get("origin") == "thermal-scan"])

    print("A layout confirmed: the asset's other data sets are placed on it")
    put(f"projects/{PROJECT2}", {"name": "Pipeline RGB (e2e)", "assetId": ASSET, "domain": ORG, "projectType": "visual", "inspectionDate": "2026-07-03",
                                 "createdBy": owner, "deleted": False, "people": {owner: {"role": "owner", "readonly": False}}})
    put(FOLDER2, {"name": "RGB flight (e2e)", "kind": "dataset", "dataType": "rgb", "createdAt": datetime.now(timezone.utc)})
    R_IMAGES, R_TRUTH, _ = flight("e2e-pr-", [40.0], (0.8, 0.4), 30, rgb=True, y_range=(16.0, 70.0))
    for im in R_IMAGES:
        put(f"images/{im['id']}", {"projectId": PROJECT2, "folderPath": FOLDER2, "fileName": f"{im['id']}_W.jpg", "fileUrl": demo["fileUrl"],
                                   "mediumFileUrl": demo["mediumFileUrl"], "thumbFileUrl": demo["thumbFileUrl"], "mediumFileSize": {"width": W * 4, "height": H * 4},
                                   "deleted": False, "metaData": {**im["metaData"], "DateTimeOriginal": im["takenAt"]}})
    r = finished(call(f"/layouts/{LAYOUT_ID}/place-all", {}))
    placed2 = [doc(f"images/{im['id']}").get("layout") or {} for im in R_IMAGES]
    check(f"placed ({r})", r.get("dataSets", 0) >= 1 and all(p.get("layoutId") == LAYOUT_ID for p in placed2))
finally:
    for pid in (PROJECT, PROJECT2):
        for coll in ("findings", "annotations", "tags", "evidence", "images"):
            for d in query(coll, "projectId", pid): remove(coll, d["id"])
    c = s3_client()
    for im in IMAGES:
        c.delete_object(Bucket="deepdive", Key=f"thermal/{im['id']}.i16")
    for path in (f"assets/{ASSET}", FOLDER, FOLDER2, f"projects/{PROJECT}", f"projects/{PROJECT2}", f"plant_layouts/{LAYOUT_ID}", f"asset_profiles/{PROFILE}"):
        delete_at(db, path)
    s3_delete_prefix(f"plant-layouts/{LAYOUT_ID}/")

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
sys.exit(0 if all(results) else 1)
