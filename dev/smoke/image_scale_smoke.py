"""Automatic image scales (functions/src/imagescale.ts): made-up drone images get millimetres per pixel from their
drone's height and lens, then from their placement on the plan once placed; a tilted image gets none; findings are
measured with the scale and re-measured when it changes; Review's measure tool and Scale line say where the scale
comes from; a length people measure wins, and they can go back to the plan's scale. On the new stack (Keycloak sign-in, the API on Postgres, files in S3, the jobs
worker doing what the triggers did). Local only; removes what it makes.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \\
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c \\
      "pip install -q playwright==1.49.0 requests boto3 pillow 'psycopg[binary]==3.2.3' && python /smoke/image_scale_smoke.py"
"""
import io, re, sys, time

from PIL import Image
from playwright.sync_api import sync_playwright
from stack import APP, PEOPLE, Records, delete_at, doc_at, now, open_signed_in, put_at, remove_inspection, s3_delete, s3_put

ASSET = "demo-turbine-b07"; ORG = "example.com"; PROJECT = "e2e-image-scale"
FOLDER = f"projects/{PROJECT}/folders/e2e-image-scale-flight"
IMG = "images/projects/e2e-image-scale.jpg"
NADIR, TILTED = "e2e-scale-nadir", "e2e-scale-tilted"
db = Records()
# 30 m up, 4.5 mm lens said to be 24 mm in 35 mm terms, 4000 x 3000: 30 * 43.27 / (24 * 5000) = 10.8175 mm a pixel
# of the original, 33.80469 of the 1280 wide medium copy; placed at 10 mm a pixel of the original: 31.25
META = {"RelativeAltitude": "+30.000", "FocalLength": "4.5 mm", "FocalLengthIn35mmFormat": "24 mm", "ExifImageWidth": 4000,
        "ExifImageHeight": 3000, "GimbalPitchDegree": "-90.0", "GimbalRollDegree": "0.0", "Model": "Made-up drone"}
CAMERA, PLAN = 33.80469, 31.25
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}")


def put(path, data, mask=None):
    if mask:
        db.merge(*__import__("stack").record_of(path), {k: data[k] for k in mask})
    else:
        put_at(db, path, data)


def doc(path):
    return doc_at(db, path) or {}


def wait_for(fn, seconds=30):
    end = time.time() + seconds
    while time.time() < end:
        v = fn()
        if v:
            return v
        time.sleep(1)
    return fn()


def auto(iid):
    return doc(f"evidence/images_{iid}").get("autoScale")


def finding():
    f = [d for _, d in db.where("findings", "imageId", NADIR)]
    return f[0] if f else None


def near(a, b, tol=0.01):
    return a is not None and abs(a - b) <= tol


owner = PEOPLE["tester@example.com"]
buf = io.BytesIO(); Image.new("RGB", (1280, 960), (90, 110, 130)).save(buf, "JPEG")
s3_put(IMG, buf.getvalue(), "image/jpeg")
url = IMG       # (stored paths: the app signs links to them)
put(f"projects/{PROJECT}", {"name": "Image scale (e2e)", "assetId": ASSET, "domain": ORG, "projectType": "visual", "inspectionDate": "2026-07-06",
                            "createdBy": owner, "deleted": False, "people": {owner: {"role": "owner", "readonly": False}}})
put(FOLDER, {"name": "Scale flight (e2e)", "kind": "dataset", "dataType": "visual", "createdAt": now()})
base = {"projectId": PROJECT, "folderPath": FOLDER, "deleted": False, "fileUrl": url, "mediumFileUrl": url, "thumbFileUrl": url,
        "mediumFileSize": {"width": 1280, "height": 960}, "createdAt": now()}
try:
    print("The backend")
    put(f"images/{NADIR}", {**base, "fileName": "DJI_0001_W.JPG", "metaData": META})
    put(f"images/{TILTED}", {**base, "fileName": "DJI_0002_W.JPG", "metaData": {**META, "GimbalPitchDegree": "-45.0"}})
    a = wait_for(lambda: auto(NADIR))
    check(f"a straight-down image: its scale from the drone's height and lens ({a})", a and a.get("source") == "camera" and near(a.get("mmPerPx"), CAMERA) and a.get("errorPct") == 10)
    time.sleep(2)
    check(f"a tilted image: none ({auto(TILTED)})", doc(f"evidence/images_{TILTED}").get("kind") == "image" and not auto(TILTED))
    put(f"annotations/e2e-scale-ann", {"imageId": NADIR, "projectId": PROJECT,
                                       "polygons": [{"id": "p1", "tag": "Crack", "closedType": "line", "points": [100.0, 100.0, 200.0, 100.0]}]})
    f = wait_for(lambda: (finding() or {}).get("measurements"))
    check(f"its finding measured with it ({f})", f and near(f.get("lengthMm"), 3380.5, 0.1) and f.get("scaleSource") == "camera")
    put(f"images/{NADIR}", {"layout": {"layoutId": "e2e-none", "version": 1, "method": "snapped", "gsd": 0.01, "w": 4000, "h": 3000,
                                       "x": 0.0, "y": 0.0, "heading": 0.0}}, mask=["layout"])
    a = wait_for(lambda: (auto(NADIR) or {}).get("source") == "plan" and auto(NADIR))
    check(f"placed on the plan: the plan's scale ({a})", a and near(a.get("mmPerPx"), PLAN) and a.get("errorPct") == 3)
    f = wait_for(lambda: (finding() or {}).get("measurements", {}).get("scaleSource") == "plan" and finding()["measurements"])
    check(f"the finding re-measured ({f})", f and near(f.get("lengthMm"), 3125.0, 0.1))

    print("Review")
    with sync_playwright() as p:
        b = p.chromium.launch()
        ctx, page, errors = open_signed_in(b, "tester@example.com", wait_ms=3000, accept_dialogs=False)
        try:
            page.goto(f"{APP}/dashboard/projects/{PROJECT}/review?item=images_{NADIR}", wait_until="load")
            page.wait_for_selector("app-image-viewer", timeout=30000); page.wait_for_timeout(3000)
            line = page.locator(".item p.muted", has_text=re.compile("per pixel|Not known")).first.inner_text()
            check(f"the Scale line says where it comes from ({line})", "31.25 mm per pixel" in line and "placement on the plan, ±3%" in line)
            page.evaluate("""() => { const w = ng.getComponent(document.querySelector('app-review-workspace'));
                                     w.measured([100, 300, 200, 300]); ng.applyChanges(w); }""")
            page.wait_for_timeout(500)
            m = page.locator(".measure").inner_text()
            check(f"measuring: about 3.13 m, from the plan ({m[:90]})", "≈ 3.13 m" in m and "plan, ±3%" in m)
            page.screenshot(path="/out/image-scale-measure.png")
            page.locator(".measure input[type=number]").press_sequentially("3000"); page.wait_for_timeout(300)
            page.locator(".measure").get_by_role("button", name="Correct the scale").click()
            e = wait_for(lambda: doc(f"evidence/images_{NADIR}").get("scale"))
            f = wait_for(lambda: (finding() or {}).get("measurements", {}).get("scaleSource") == "manual" and finding()["measurements"])
            check(f"a known length wins: 30 mm a pixel, the finding 3 m ({(e or {}).get('mmPerPx')}, {f})", e and near(e.get("mmPerPx"), 30.0) and f and near(f.get("lengthMm"), 3000.0, 0.1))
            back = page.get_by_role("button", name=re.compile("Use the plan's scale"))
            back.wait_for(timeout=10000)
            back.click()
            f = wait_for(lambda: (finding() or {}).get("measurements", {}).get("scaleSource") == "plan" and finding()["measurements"])
            check(f"back to the plan's scale ({f})", f and near(f.get("lengthMm"), 3125.0, 0.1) and not doc(f"evidence/images_{NADIR}").get("scale"))
            page.goto(f"{APP}/dashboard/projects/{PROJECT}/review?item=images_{NADIR}&finding=e2e-scale-ann_p1", wait_until="load")
            page.wait_for_selector("app-finding-panel .fp__measure", timeout=30000); page.wait_for_timeout(1500)
            t = page.locator("app-finding-panel").inner_text()
            check(f"the finding panel: about 3.13 m, a broad figure ({page.locator('app-finding-panel .fp__measure').inner_text()})",
                  "≈ 3.13 m" in t and "a broad figure" in t)
            page.screenshot(path="/out/image-scale-finding.png")
            check(f"no page errors ({errors[:2]})", not errors)
        finally:
            b.close()
finally:
    time.sleep(3)     # (the jobs' last writes)
    for path in (f"images/{NADIR}", f"images/{TILTED}", "annotations/e2e-scale-ann", FOLDER):
        delete_at(db, path)
    remove_inspection(db, PROJECT)
    s3_delete(IMG)

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
sys.exit(0 if all(results) else 1)
