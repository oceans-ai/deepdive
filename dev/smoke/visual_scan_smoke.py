"""The visual scan of a data set's modules (services/thermal/utils/visual_scan.py, functions/src/visualscan.ts): a
made-up flight of visual photos over a made-up plant layout, with plants over one module and a white patch on another
(the same in every photo that sees them). Scanned from Review's data set menu: the data set placed, each module
compared with its neighbours, the two filed once each (outlined, from their best view) for a person to classify
(Vegetation; Visual anomaly), shown with the scan's explanation in Review, and the data set says how many.

On the new stack (Keycloak sign-in, the API on Postgres, files in S3, the thermal service on the S3 store). Its own
made-up asset (beside the demo turbine), so other checks' plant layouts don't get in the way. Signs in as
tester@example.com (owner); removes everything it makes.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v "$PWD/services/thermal:/thermal:ro" \\
      -v $HOME/bakeoff-data/shots/api:/out mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q \\
      playwright==1.49.0 numpy pyproj==3.7.1 opencv-python-headless==4.10.0.84 requests boto3 'psycopg[binary]==3.2.3' \\
      && python /smoke/visual_scan_smoke.py"
"""
import json, sys, time

import cv2
import numpy as np
from playwright.sync_api import sync_playwright

sys.path.insert(0, "/thermal/tests"); sys.path.insert(0, "/thermal")
from made_up_flight import LAY, LAYOUT, H, W, flight  # noqa: E402
from utils import layout_place as lp  # noqa: E402
from stack import APP, PEOPLE, Records, delete_at, doc_at, now, open_signed_in, put_at, remove_inspection, s3_delete, s3_put  # noqa: E402

ASSET = "e2e-visual-asset"; ORG = "example.com"; PROJECT = "e2e-visual"; LAYOUT_ID = "e2e-visual-layout"
VIS = f"projects/{PROJECT}/folders/e2e-visual-wide"
LAYOUT_PATH = f"plant-layouts/{LAYOUT_ID}/v1.json"
db = Records()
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
    """Into the store; records keep its path (the app and the services get signed links to it)."""
    s3_put(name, raw, ctype)
    return name


def module_at(row, i, block=0):
    return next(k for k, m in enumerate(LAYOUT["modules"]) if m[1] == row and m[2] == i and m[0].startswith(f"B{block + 1}-"))


def on_module(pose, k, u, v):
    c = lp.to_pixels(pose, W, H, LAY.corners_for(1.0)[k]).reshape(4, 2)
    return c[0] + np.outer(u, c[1] - c[0]) + np.outer(v, c[3] - c[0])


VEG, DROP = module_at(4, 12), module_at(5, 20)
WIDE, TRUTH, PHOTOS = flight("e2e-vs-", [27.0, 37.0, 47.0], (1.2, -0.6), 0, rgb=True, y_range=(14.0, 70.0))
for i, pose in TRUTH.items():
    cv2.fillPoly(PHOTOS[i], [np.round(on_module(pose, VEG, np.array([0.0, 0.45, 0.45, 0.0]), np.array([0.0, 0.0, 1.0, 1.0]))).astype(np.int32)], (40, 150, 60))
    cv2.fillPoly(PHOTOS[i], [np.round(on_module(pose, DROP, np.array([0.35, 0.6, 0.6, 0.35]), np.array([0.3, 0.3, 0.7, 0.7]))).astype(np.int32)], (225, 225, 225))


def cleanup():
    """This test's records and files (also those an interrupted run left)."""
    remove_inspection(db, PROJECT)
    for w in WIDE:
        s3_delete("images/projects/%s-medium.jpg" % w["id"])
        db.delete("images", w["id"])
    for path in (VIS, f"plant_layouts/{LAYOUT_ID}", f"assets/{ASSET}"):
        delete_at(db, path)
    s3_delete(LAYOUT_PATH)


cleanup()
owner = PEOPLE["tester@example.com"]
demo = doc("assets/demo-turbine-b07")
put(f"assets/{ASSET}", {"assetName": "Solar block (visual scan e2e)", "assetClass": "solar-block", "assetType": "solar", "domain": ORG,
                        "companyId": demo.get("companyId"), "siteId": demo.get("siteId"), "createdBy": owner, "users": [owner], "deleted": False, "createdTime": now()})
upload(LAYOUT_PATH, json.dumps(LAYOUT).encode(), "application/octet-stream")
put(f"plant_layouts/{LAYOUT_ID}", {"assetId": ASSET, "domain": ORG, "fileName": "made-up plant (e2e).dxf", "status": "ready", "version": 1,
                                   "layoutPath": LAYOUT_PATH, "createdBy": owner, "createdAt": now(),
                                   "current": {"modules": len(LAYOUT["modules"]), "rows": 8, "stations": 0, "geo": LAYOUT["geo"]}})
put(f"projects/{PROJECT}", {"name": "Visual scan (e2e)", "assetId": ASSET, "domain": ORG, "projectType": "visual", "methods": ["visual"],
                            "inspectionDate": "2026-07-02", "createdBy": owner, "deleted": False, "people": {owner: {"role": "owner", "readonly": False}}})
put(VIS, {"name": "Flight (e2e) · Visual", "kind": "dataset", "dataType": "rgb", "createdAt": now()})
for k, w in enumerate(WIDE):
    url = upload_with_token(f"images/projects/{w['id']}-medium.jpg", cv2.imencode(".jpg", PHOTOS[w["id"]], [cv2.IMWRITE_JPEG_QUALITY, 95])[1].tobytes(), "image/jpeg")
    put(f"images/{w['id']}", {"projectId": PROJECT, "folderPath": VIS, "fileName": f"DJI_20260702100{k:03d}_{k:04d}_W.JPG", "camera": "wide",
                              "fileUrl": url, "mediumFileUrl": url, "thumbFileUrl": url, "mediumFileSize": {"width": W, "height": H}, "deleted": False,
                              "metaData": {**w["metaData"], "DateTimeOriginal": w["takenAt"]}})


def scan_findings():
    return [{"id": i, **d} for i, d in db.where("findings", "projectId", PROJECT) if d.get("origin") == "visual-scan"]


# Review lists the images once the jobs have filed their evidence (the jobs worker, a moment after)
print(f"  (evidence filed: {wait_for(lambda: len(db.ids('evidence', 'projectId', PROJECT)) >= len(WIDE), 300) and len(db.ids('evidence', 'projectId', PROJECT))})")


with sync_playwright() as p:
    b = p.chromium.launch()
    ctx, page, errors = open_signed_in(b, "tester@example.com", viewport={"width": 1500, "height": 950}, wait_ms=2000, accept_dialogs=False)
    try:
        page.goto(f"{APP}/dashboard/projects/{PROJECT}/review", wait_until="load")
        page.wait_for_selector("app-review-navigator", timeout=60000); page.wait_for_timeout(5000)

        print("Scanned from the data set's menu")
        g = page.locator(".nav__group", has_text="Flight (e2e)")
        g.locator(".gmenu:not(.gbuild)").click(); page.wait_for_timeout(400)
        page.get_by_role("menuitem", name="Scan data set").click()
        sc = wait_for(lambda: (doc(VIS).get("scan") or {}).get("method") == "visual" and doc(VIS).get("scan"), 600) or {}
        check(f"the data set placed and its modules looked at ({sc.get('judged')} images, {sc.get('modules')} modules, {sc.get('found')} found)",
              sc.get("found") == 2 and sc.get("modules", 0) > 100)
        fs = wait_for(lambda: (lambda l: l if len(l) == 2 else None)(scan_findings()), 60) or scan_findings()
        by = {f.get("visual", {}).get("pattern"): f for f in fs}
        veg, patch = by.get("vegetation") or {}, by.get("patch") or {}
        check(f"plants over a module filed under Vegetation ({veg.get('defectClass')}, {veg.get('kind')})", veg.get("defectClass") == "Vegetation" and veg.get("kind") == "visual")
        check(f"the white patch filed to classify ({patch.get('defectClass')}), outlined itself ({len((patch.get('geometry') or {}).get('points') or [])} points)",
              patch.get("defectClass") == "Visual anomaly" and (patch.get("geometry") or {}).get("shape") == "polygon")
        check("on their modules", wait_for(lambda: all((f.get("module") or {}).get("id") for f in scan_findings()), 30)
              and {(f.get("module") or {}).get("id") for f in scan_findings()} == {LAYOUT["modules"][VEG][0], LAYOUT["modules"][DROP][0]})
        al = [doc(f"images/{w['id']}").get("visualAlign") for w in WIDE]
        check(f"each image keeps its alignment to the modules, with its placement ({sum(1 for a in al if a)} of {len(al)})",
              all(a and a.get("w") and a.get("layoutId") == LAYOUT_ID and (a.get("pose") or {}).get("gsd") for a in al))
        page.wait_for_timeout(2000)
        note = page.locator(".gnote.scan", has_text="Visual scan")
        check(f"the data set says so ({note.inner_text() if note.count() else ''})", note.count() == 1 and "2 modules unlike their neighbours" in note.inner_text())

        print("In Review")
        page.goto(f"{APP}/dashboard/projects/{PROJECT}/review?item=images_{patch.get('imageId')}&finding={patch.get('id')}", wait_until="load")
        page.wait_for_selector("app-finding-panel", timeout=60000); page.wait_for_timeout(3000)
        panel = page.locator("app-finding-panel").inner_text()
        check("the panel says what the scan saw and asks for the class", "Found by the visual module scan" in panel and "a patch unlike the neighbouring modules" in panel
              and "Set the" in panel)
        page.screenshot(path="/out/visual-scan-1.png")
        check("no page errors", not errors)
    except Exception:
        page.screenshot(path="/out/visual-scan-failed.png", full_page=True)
        raise
    finally:
        b.close()
        time.sleep(3)     # (the jobs' last writes)
        cleanup()

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
sys.exit(0 if all(results) else 1)
