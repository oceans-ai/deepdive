"""A dual camera's flight placed on the plant layout (services/thermal/utils/layout_place.py twins, functions/src/
pipeline.ts, layouts.ts): a made-up flight (services/thermal/tests/made_up_flight.py) as a visual data set of wide
photos and a thermal data set of temperature maps, paired, the thermal camera aimed 30 cm to the drone's right of the
wide one. Both prepared at once: the thermal data set waits for the visual one to be placed, then each thermal image
starts from its visual twin and the aim measured between the cameras.

On the new stack: records in Postgres, files in S3, the preparation through the platform API (POST
/v1/inspections/:id/process) with a Keycloak sign-in, the thermal service on the S3 store. Needs the demo data. Calls
the API as tester@example.com (owner), on its own made-up asset (so other checks' plant layouts don't get in the way);
removes everything it makes.

    docker run --rm --network host -v "$PWD/dev/smoke:/smoke:ro" -v "$PWD/services/thermal:/thermal:ro" \\
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q numpy pyproj==3.7.1 \\
      opencv-python-headless==4.10.0.84 requests boto3 'psycopg[binary]==3.2.3' && python /smoke/twin_placement_smoke.py"
"""
import json, sys, threading, time
from datetime import datetime

import cv2
import numpy as np

sys.path.insert(0, "/thermal/tests"); sys.path.insert(0, "/thermal")
from made_up_flight import LAYOUT, H, W, flight  # noqa: E402
from stack import PEOPLE, Records, api, delete_at, doc_at, now, put_at, remove_inspection, s3_delete, s3_put, sign_in  # noqa: E402

db = Records()
ASSET = "e2e-twins-asset"; ORG = "example.com"; PROJECT = "e2e-twins"; LAYOUT_ID = "e2e-twins-layout"
PROFILE = f"{ORG}__e2etwins__v1"
VIS, THERM = f"projects/{PROJECT}/folders/e2e-twins-wide", f"projects/{PROJECT}/folders/e2e-twins-thermal"
LAYOUT_PATH = f"plant-layouts/{LAYOUT_ID}/v1.json"
AIM = (0.3, 0.0)
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}")


def put(path, data):
    put_at(db, path, data)


def doc(path):
    return doc_at(db, path) or {}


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


def upload_with_token(name, raw, ctype):
    """Into the store; records keep its path (the API signs links for the thermal service)."""
    s3_put(name, raw, ctype)
    return name


TOKEN = sign_in("tester@example.com")


def call(name, body):
    """The pipeline through the platform API (processDataSet's route)."""
    assert name == "processDataSet"
    s, d = api(TOKEN, "POST", f"/inspections/{body['projectId']}/process", {k: v for k, v in body.items() if k != "projectId"}, timeout=900)
    if s != 200: return {"error": s, "message": str(d)[:300]}
    # queued (the work queue, functions/src/work): the task's result once it is done
    end = time.time() + 900
    while d.get("taskId") and time.time() < end:
        w = doc(f"work/{d['taskId']}")
        if w.get("status") in ("done", "failed", "cancelled"): return w.get("result") or {"error": w.get("error")}
        time.sleep(2)
    return d


WIDE, W_TRUTH, W_PHOTOS = flight("e2e-tw-w", [17.0, 40.0], (1.2, -0.6), 0, rgb=True, y_range=(16.0, 70.0))
TH, T_TRUTH, T_MAPS = flight("e2e-tw-t", [17.0, 40.0], (1.2, -0.6), 0, aim=AIM, y_range=(16.0, 70.0))
owner = PEOPLE["tester@example.com"]
demo = doc("assets/demo-turbine-b07")
put(f"assets/{ASSET}", {"assetName": "Solar block (twins e2e)", "assetClass": "solar-block", "assetType": "solar", "domain": ORG,
                        "companyId": demo.get("companyId"), "siteId": demo.get("siteId"), "createdBy": owner, "users": [owner], "deleted": False, "createdTime": now()})
assert not [d for _, d in db.where("plant_layouts", "assetId", ASSET) if d.get("status") != "replaced" and _ != LAYOUT_ID], \
    f"{ASSET} has a plant layout already: this test gives it its own"
upload(LAYOUT_PATH, json.dumps(LAYOUT).encode(), "application/octet-stream")
put(f"plant_layouts/{LAYOUT_ID}", {"assetId": ASSET, "domain": ORG, "fileName": "made-up plant (e2e).dxf", "status": "ready", "version": 1,
                                   "layoutPath": LAYOUT_PATH, "createdBy": owner, "createdAt": now(),
                                   "current": {"modules": len(LAYOUT["modules"]), "rows": 8, "stations": 0, "geo": LAYOUT["geo"]}})
iea = doc("thermal_rule_sets/pv-iea-t13__v1")
pv = {**iea["settings"], "method": "pv-iea-t13", "source": iea["source"],
      "ruleSet": {"key": "pv-iea-t13", "version": 1, "title": iea["title"], "source": iea["source"], "licence": iea.get("licence") or "", "custom": False}}
put(f"asset_profiles/{PROFILE}", {"domain": ORG, "key": "e2etwins", "version": 1, "status": "active", "title": "Solar (e2e twins)",
                                  "severityScale": {"name": "Abnormality class", "levels": [{"level": 1, "label": "Monitor", "condition": "minor"},
                                  {"level": 2, "label": "Thermal abnormality", "condition": "moderate"}, {"level": 3, "label": "Safety-relevant abnormality", "condition": "severe"}]},
                                  "defectClasses": [], "components": [], "thermal": {"pv": pv}})
put(f"projects/{PROJECT}", {"name": "Twins (e2e)", "assetId": ASSET, "domain": ORG, "projectType": "thermal", "methods": ["thermal", "visual"],
                            "cameraType": "Radiometric TIFF", "cameraModel": "Radiometric TIFF (any camera)", "inspectionDate": "2026-07-02",
                            "createdBy": owner, "deleted": False, "profile": {"key": "e2etwins", "version": 1, "title": "Solar (e2e twins)"},
                            "people": {owner: {"role": "owner", "readonly": False}}})
put(VIS, {"name": "Flight (e2e) · Visual", "kind": "dataset", "dataType": "rgb", "pairedWith": THERM, "camera": "visual", "createdAt": now()})
put(THERM, {"name": "Flight (e2e) · Thermal", "kind": "dataset", "dataType": "thermal", "pairedWith": VIS, "camera": "thermal",
            "createdAt": now(), "conditions": {"irradiance": 900}})
for k, (w, t) in enumerate(zip(WIDE, TH)):
    t0 = 2 * k                                                       # captures 2 s apart, as a drone takes them
    cap = f"DJI_202607021{t0 // 60:03d}{t0 % 60:02d}_{k:04d}"
    url = upload_with_token(f"images/projects/{w['id']}-medium.jpg", cv2.imencode(".jpg", W_PHOTOS[w["id"]], [cv2.IMWRITE_JPEG_QUALITY, 92])[1].tobytes(), "image/jpeg")
    put(f"images/{w['id']}", {"projectId": PROJECT, "folderPath": VIS, "fileName": f"{cap}_W.JPG", "capture": cap, "camera": "wide",
                              "fileUrl": url, "mediumFileUrl": url, "mediumFileSize": {"width": W, "height": H}, "deleted": False,
                              "metaData": {**w["metaData"], "DateTimeOriginal": w["takenAt"]}})
    upload(f"thermal/{t['id']}.i16", np.round(T_MAPS[t["id"]] * 100).astype("<i2").tobytes(), "application/octet-stream")
    tcap = cap if k % 3 else f"DJI_202607021{(t0 + 1) // 60:03d}{(t0 + 1) % 60:02d}_{k:04d}"   # every third named a second later: still its twin, not its neighbour
    put(f"images/{t['id']}", {"projectId": PROJECT, "folderPath": THERM, "fileName": f"{tcap}_T.JPG", "capture": tcap, "camera": "thermal",
                              "fileUrl": url, "mediumFileUrl": url, "mediumFileSize": {"width": W, "height": H}, "deleted": False,
                              "metaData": {**t["metaData"], "DateTimeOriginal": t["takenAt"]},
                              "thermal": {"mapPath": f"thermal/{t['id']}.i16", "width": W, "height": H, "min": 20.0, "max": 45.0, "mean": 33.0,
                                          "median": 32.0, "reader": "tiff", "at": now()}})

try:
    print("Both data sets prepared at once")
    outs = {}
    threads = [threading.Thread(target=lambda p=p: outs.update({p: call("processDataSet", {"projectId": PROJECT, "dataSetPath": p, "expected": len(WIDE)})}))
               for p in (VIS, THERM)]
    threads[0].start(); time.sleep(2); threads[1].start()          # as an upload starts them: the visual data set first
    steps = set()
    end = time.time() + 900
    while any(t.is_alive() for t in threads) and time.time() < end:
        steps.add((doc(THERM).get("pipeline") or {}).get("step")); time.sleep(2)
    for t in threads: t.join(10)
    ms = lambda path: (lambda t: datetime.fromisoformat(str((t or {}).get("$time") if isinstance(t, dict) else t).replace("Z", "+00:00")).timestamp())(
        (doc(path).get("placement") or {}).get("at"))
    check(f"the visual data set placed before the thermal one ({sorted(s for s in steps if s)})",
          "Waiting for the visual images to be placed" in steps or ms(VIS) < ms(THERM))
    vp, tp = doc(VIS).get("placement") or {}, doc(THERM).get("placement") or {}
    check(f"the visual images placed ({(vp.get('summary') or {}).get('snapped')} of {len(WIDE)} fitted)", (vp.get("summary") or {}).get("snapped", 0) >= len(WIDE) - 4)
    ts = tp.get("summary") or {}
    check(f"the thermal images started from their twins ({ts.get('twinned')} of {len(TH)})", ts.get("twinned", 0) >= len(TH) - 4)
    aim = next((f.get("aim") for f in tp.get("flights") or [] if f.get("camera") == "thermal" and f.get("aim")), None) or {}
    check(f"the aim between the cameras measured ({aim})", abs((aim.get("right") or 0) - AIM[0]) < 0.08)
    lays = {t["id"]: doc(f"images/{t['id']}").get("layout") or {} for t in TH}
    twinned = [i for i, l in lays.items() if l.get("twin")]
    across = max(abs(lays[i]["x"] - T_TRUTH[i]["x"]) for i in twinned) if twinned else 99
    check(f"each where it really is (worst {across:.2f} m across the rows), its twin named", across < 0.15
          and all(lays[i]["twin"] == "e2e-tw-w" + i[len("e2e-tw-t"):] for i in twinned))
    check(f"both prepared ({(doc(VIS).get('pipeline') or {}).get('status')}, {(doc(THERM).get('pipeline') or {}).get('status')}: {(doc(THERM).get('pipeline') or {}).get('error')} {outs.get(THERM)})",
          (doc(VIS).get("pipeline") or {}).get("status") == "done" and (doc(THERM).get("pipeline") or {}).get("status") == "done")
finally:
    time.sleep(3)     # (the jobs' last writes)
    for w, t in zip(WIDE, TH):
        for name in ("thermal/%s.i16" % t["id"], "images/projects/%s-medium.jpg" % w["id"]):
            s3_delete(name)
        db.delete("images", w["id"]); db.delete("images", t["id"])
    for path in (VIS, THERM, f"plant_layouts/{LAYOUT_ID}", f"asset_profiles/{PROFILE}", f"assets/{ASSET}"):
        delete_at(db, path)
    remove_inspection(db, PROJECT)
    s3_delete(LAYOUT_PATH)

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
sys.exit(0 if all(results) else 1)
