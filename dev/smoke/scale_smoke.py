"""Placing and scanning at scale, through the real path on the new stack (the platform API on Postgres, the thermal
service reading every map from the S3 store, results written back): a made-up flight of N images (default 400) over a made-up layout
(services/thermal/tests/made_up_flight.py), on a solar inspection. Reports the time per image for placing and
scanning, and checks the progress written to the data set while they run. Local only; removes what it makes.
Run it alone: N images queue several thousand background jobs (evidence, thermal, audit) that the jobs worker takes
some minutes to work through, slowing every other check on the stack meanwhile.

    docker run --rm --network host -v "$PWD/dev/smoke:/smoke:ro" -v "$PWD/services/thermal:/thermal:ro" \\
      mcr.microsoft.com/playwright/python:v1.49.0-noble \\
      bash -c "pip install -q numpy pyproj==3.7.1 opencv-python-headless==4.10.0.84 boto3 'psycopg[binary]==3.2.3' && python /smoke/scale_smoke.py 400"
"""
import json, math, sys, threading, time
from datetime import datetime, timezone

import numpy as np

sys.path.insert(0, "/thermal/tests"); sys.path.insert(0, "/thermal")
from made_up_flight import LAYOUT, H, W, flight  # noqa: E402
sys.path.insert(0, "/smoke")
from stack import PEOPLE, Records, api, delete_at, doc_at, put_at, s3_client, s3_delete_prefix, s3_put, sign_in, finished  # noqa: E402

N = int(sys.argv[1]) if len(sys.argv) > 1 else 400
ASSET = "e2e-scale-asset"; ORG = "example.com"; PROJECT = "e2e-scale"; LAYOUT_ID = "e2e-scale-layout"; PROFILE = f"{ORG}__e2e-scale-solar__v1"
db = Records()
FOLDER = f"projects/{PROJECT}/folders/e2e-scale-flight"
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
    put_at(db, path, j(data))


def doc(path):
    return doc_at(db, path) or {}


def query(kind, field, value):
    return db.where(kind, field, value)


def wait_for(fn, seconds=25):
    end = time.time() + seconds
    while time.time() < end:
        v = fn()
        if v:
            return v
        time.sleep(1)
    return fn()


def upload(name, raw, ctype):
    s3_put(name, raw, ctype)


TOKEN = sign_in("tester@example.com")


def call(route, body):
    s, d = api(TOKEN, "POST", route, body, timeout=3600)
    return d if s < 300 else {"error": s, "message": str(d)[:300]}


def batch_write(docs):
    """Many records at once."""
    with db.db.transaction():
        for p, d in docs:
            put(p, d)


lines = max(1, N // 12)
xs = list(np.linspace(14.0, 60.0, lines))
IMAGES, TRUTH, MAPS = flight("e2e-sc-", xs, (1.0, -0.6), 0, noise=0.4, y_range=(10.0, 80.0))
IMAGES = IMAGES[:N]
for im in IMAGES:
    im["takenAt"] = "2026:10:30 10:00:00"
owner = PEOPLE["tester@example.com"]
# what an interrupted run of this test left (its own records only)
for coll in ("findings", "annotations", "tags", "evidence", "images"):
    for i in db.ids(coll, "projectId", PROJECT): db.delete(coll, i)
for path in (f"projects/{PROJECT}", f"plant_layouts/{LAYOUT_ID}"):
    delete_at(db, path)
assert not [d for _, d in query("plant_layouts", "assetId", ASSET) if d.get("status", "") != "replaced"], f"{ASSET} has a plant layout already"
upload(LAYOUT_PATH, json.dumps(LAYOUT).encode(), "application/octet-stream")
# a made-up PV block of its own (the plant layout and the PV module scan are a solar block's modules: industry packs P5)
put(f"assets/{ASSET}", {"assetName": "Made-up PV block (e2e)", "domain": ORG, "ownerOrg": ORG, "siteId": "demo-site-1", "assetClass": "solar-block",
                         "assetType": "solar", "users": [owner], "createdBy": owner})
put(f"plant_layouts/{LAYOUT_ID}", {"assetId": ASSET, "domain": ORG, "fileName": "made-up plant (e2e).dxf", "status": "ready", "version": 1, "layoutPath": LAYOUT_PATH,
                                   "createdBy": owner, "createdAt": datetime.now(timezone.utc), "current": {"modules": len(LAYOUT["modules"]), "geo": LAYOUT["geo"]}})
iea = doc("thermal_rule_sets/pv-iea-t13__v1")
pv = {**iea["settings"], "method": "pv-iea-t13", "source": iea["source"],
      "ruleSet": {"key": "pv-iea-t13", "version": 1, "title": iea["title"], "source": iea["source"], "licence": iea.get("licence") or "", "custom": False}}
levels = [{"level": 1, "label": "Monitor", "condition": "minor"}, {"level": 2, "label": "Thermal abnormality", "condition": "moderate"},
          {"level": 3, "label": "Safety-relevant abnormality", "condition": "severe"}]
put(f"asset_profiles/{PROFILE}", {"domain": ORG, "key": "e2e-scale-solar", "version": 1, "status": "active", "title": "Solar (e2e scale)",
                                  "severityScale": {"name": "Abnormality class", "levels": levels}, "defectClasses": [], "components": [], "thermal": {"pv": pv}})
put(f"projects/{PROJECT}", {"name": "Scale (e2e)", "assetId": ASSET, "domain": ORG, "projectType": "thermal", "cameraType": "Radiometric TIFF",
                            "inspectionDate": "2026-07-06", "createdBy": owner, "deleted": False,
                            "profile": {"key": "e2e-scale-solar", "version": 1, "title": "Solar (e2e scale)"}, "people": {owner: {"role": "owner", "readonly": False}}})
put(FOLDER, {"name": "Scale flight (e2e)", "kind": "dataset", "dataType": "thermal", "createdAt": datetime.now(timezone.utc), "conditions": {"irradiance": 900}})
t0 = time.time()
docs = []
for im in IMAGES:
    iid = im["id"]
    upload(f"thermal/{iid}.i16", np.round(MAPS[iid] * 100).astype("<i2").tobytes(), "application/octet-stream")
    docs.append((f"images/{iid}", {"projectId": PROJECT, "folderPath": FOLDER, "fileName": f"{iid}_T.jpg", "deleted": False,
                                    "metaData": {**im["metaData"], "DateTimeOriginal": im["takenAt"]},
                                    "thermal": {"mapPath": f"thermal/{iid}.i16", "width": W, "height": H, "min": 20.0, "max": 45.0, "mean": 33.0,
                                                "median": 32.0, "reader": "tiff", "at": datetime.now(timezone.utc)}}))
batch_write(docs)
print(f"  {N} made-up images stored in {time.time() - t0:.0f} s")
try:
    seen = []
    stop = threading.Event()

    def watch():
        while not stop.is_set():
            t = (doc(FOLDER).get("progress") or {}).get("text")
            if t and (not seen or seen[-1] != t):
                seen.append(t)
            time.sleep(2)
    threading.Thread(target=watch, daemon=True).start()
    t0 = time.time(); r = finished(db, call(f"/inspections/{PROJECT}/placement", {"dataSetPath": FOLDER})); tp = time.time() - t0
    s = r.get("summary") or {}
    check(f"placed {s.get('snapped')} of {N} by fitting, in {tp:.0f} s ({1000 * tp / N:.0f} ms an image) ({r.get('message', '')})", s.get("snapped", 0) >= 0.9 * N)
    P = {i: d["layout"] for i, d in query("images", "projectId", PROJECT) if d.get("layout")}
    worst = max(math.hypot(P[i]["x"] - TRUTH[i]["x"], P[i]["y"] - TRUTH[i]["y"]) for i in P if P[i].get("method") == "snapped")
    check(f"each where it really is (worst {worst:.2f} m)", worst < 0.3)
    t0 = time.time(); r2 = finished(db, call(f"/inspections/{PROJECT}/scan", {"dataSetPath": FOLDER})); ts = time.time() - t0
    check(f"scanned module by module in {ts:.0f} s ({1000 * ts / N:.0f} ms an image) ({(r2.get('summary') or {}).get('byModules')})",
          ((r2.get("summary") or {}).get("byModules") or {}).get("images", 0) >= 0.9 * N)
    stop.set()
    reading = [t for t in seen if t.startswith("Reading images")]
    check(f"progress written while they ran ({len(seen)} updates, e.g. {seen[:1] + seen[-1:]})", len(reading) >= 2 and any("Judging" in t or "Scanning" in t for t in seen))
finally:
    for coll in ("findings", "annotations", "tags", "evidence"):
        for i in db.ids(coll, "projectId", PROJECT): db.delete(coll, i)
    c = s3_client()
    for im in IMAGES:
        iid = im["id"]
        db.delete("images", iid)
        c.delete_object(Bucket="deepdive", Key=f"thermal/{iid}.i16")
    for path in (f"assets/{ASSET}", FOLDER, f"projects/{PROJECT}", f"plant_layouts/{LAYOUT_ID}", f"asset_profiles/{PROFILE}"):
        delete_at(db, path)
    s3_delete_prefix(f"plant-layouts/{LAYOUT_ID}/")

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
sys.exit(0 if all(results) else 1)
