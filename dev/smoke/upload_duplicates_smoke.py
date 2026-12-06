"""Uploads without duplicates (functions/src/uploads.ts, frontend/src/app/review/fingerprint.ts): files uploaded in
Review, then some of them again with new ones (only the new ones go; one chosen twice goes once), one again on
purpose ("Upload all anyway": a copy), the same file sent again past the check (as a retry would: the API's signed
uploads answer it is here already, no second record, no upload link), and images uploaded twice before fingerprints
found and selected for deleting ("Find duplicates"). On the new stack (Keycloak sign-in, the API on Postgres, uploads
to S3 through the API's signed links, the jobs worker preparing them).

Needs the new stack and the demo data. Signs in as tester@example.com (owner); removes everything it makes.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \\
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 requests boto3 \\
      'psycopg[binary]==3.2.3' numpy opencv-python-headless==4.10.0.84 && python /smoke/upload_duplicates_smoke.py"
"""
import hashlib, os, re, sys, tempfile, time

import cv2
import numpy as np
from playwright.sync_api import sync_playwright
from stack import APP, PEOPLE, Records, api, open_signed_in, put_at, remove_inspection, s3_delete_prefix, sign_in

ASSET = "demo-turbine-b07"; ORG = "example.com"; PROJECT = "e2e-dupes"
db = Records()
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}")


def put(path, data):
    put_at(db, path, data)


def wait_for(fn, seconds=25):
    end = time.time() + seconds
    while time.time() < end:
        v = fn()
        if v:
            return v
        time.sleep(1)
    return fn()




def fingerprint(path):
    """As the browser makes it (fingerprint.ts)."""
    data = open(path, "rb").read()
    n, chunk = len(data), 64 * 1024
    parts = [f"{n}:".encode(), data[:chunk]]
    if n > chunk:
        mid = max(0, n // 2 - chunk // 2)
        parts += [data[mid:mid + chunk], data[max(0, n - chunk):]]
    return hashlib.sha256(b"".join(parts)).hexdigest()[:32]


def images_now():
    return [{"id": i, **d} for i, d in db.where("images", "projectId", PROJECT)]


def live():
    return [i for i in images_now() if not i.get("deleted")]


tmp = tempfile.mkdtemp()
files = {}
for k, name in enumerate("ABCD"):
    img = np.random.default_rng(k).integers(0, 255, (300, 400, 3), dtype=np.uint8)
    path = os.path.join(tmp, f"DUP_{name}.jpg")
    cv2.imwrite(path, img, [cv2.IMWRITE_JPEG_QUALITY, 92])
    files[name] = path
remove_inspection(db, PROJECT)                         # left from an interrupted run
db.delete_like(f"{PROJECT}_%")
owner = PEOPLE["tester@example.com"]
put(f"projects/{PROJECT}", {"name": "Duplicates (e2e)", "assetId": ASSET, "domain": ORG, "projectType": "visual", "inspectionDate": "2026-07-05",
                            "createdBy": owner, "deleted": False, "people": {owner: {"role": "owner", "readonly": False}}})

with sync_playwright() as p:
    b = p.chromium.launch()
    ctx, page, errors = open_signed_in(b, "tester@example.com", viewport={"width": 1440, "height": 900}, wait_ms=2000, accept_dialogs=False)
    try:
        page.goto(f"{APP}/dashboard/projects/{PROJECT}/review", wait_until="load")
        page.wait_for_selector("app-review-navigator", timeout=60000); page.wait_for_timeout(3000)
        chooser = page.locator("app-review-navigator input[type=file]")

        print("A first upload")
        chooser.set_input_files([files["A"], files["B"], files["C"]])
        check("three images, each named after the inspection and its fingerprint",
              wait_for(lambda: sorted(i["id"] for i in live() if i.get("fileUrl")) == sorted(f"{PROJECT}_{fingerprint(files[n])}" for n in "ABC"), 180))

        print("Some of them again, with a new one, one chosen twice")
        chooser.set_input_files([files["A"], files["B"], files["D"], files["D"]])
        dlg = page.locator("app-upload-check-dialog")
        check("the check says what is here already", wait_for(lambda: dlg.count() == 1, 30) and "2 already in this inspection" in dlg.inner_text()
              and "1 chosen twice" in dlg.inner_text() and "1 new" in dlg.inner_text())
        page.screenshot(path="/out/dupes-1-check.png")
        dlg.get_by_role("button", name=re.compile("Upload the 1 new")).click()
        ok = wait_for(lambda: len([i for i in live() if i.get("fileUrl")]) == 4, 300) and len(live()) == 4
        check(f"only the new one went ({[(i['id'][-12:], bool(i.get('fileUrl')), i.get('fileName')) for i in live()]})", ok)

        print("One again on purpose")
        chooser.set_input_files([files["A"]])
        dlg.get_by_role("button", name="Upload all anyway").click()
        check("added as a copy of its own", wait_for(lambda: len([i for i in live() if i.get("fileUrl")]) == 5, 300)
              and any(i["id"].startswith(f"{PROJECT}_{fingerprint(files['A'])}-") for i in live()))

        print("The same file sent again past the check (a retry)")
        fp = fingerprint(files["B"])
        b_img = next(i for i in live() if i["id"] == f"{PROJECT}_{fp}")
        had = len(live())
        s_, d = api(sign_in("tester@example.com"), "POST", f"/inspections/{PROJECT}/uploads",
                    {"dataSetPath": b_img.get("folderPath"), "files": [{"name": "DUP_B.jpg", "type": "image/jpeg", "size": os.path.getsize(files["B"]), "fingerprint": fp}]})
        f0 = (d.get("files") or [{}])[0]
        time.sleep(5)
        check(f"no second record, and nothing to send ({s_}, {f0}, {len(live())} images)", s_ == 200 and f0.get("state") == "done" and not f0.get("uploadUrl") and len(live()) == had)

        print("Uploaded twice before fingerprints")
        for k in (1, 2):
            put(f"images/e2e-dupes-old-{k}", {"projectId": PROJECT, "folderPath": "", "fileName": "OLD_0001.JPG", "deleted": False,
                                               "fileUrl": "x", "mediumFileUrl": "x", "thumbFileUrl": "x",
                                               "metaData": {"DateTimeOriginal": "2023:07:13 15:12:49", "ExifImageWidth": 640, "ExifImageHeight": 512}})
        items = page.locator(".nav__item")
        wait_for(lambda: items.count() == 7, 60)
        print("    (the API's duplicates:", api(sign_in("tester@example.com"), "GET", f"/inspections/{PROJECT}/duplicates")[1], ")")
        page.locator(".gmenu:not(.gbuild)").first.click()
        page.get_by_role("menuitem", name="Find duplicates").click()
        bar = page.locator(".nav__bulk")
        check(f"found and selected: the copy made on purpose and the second old one ({bar.inner_text().splitlines()[0] if bar.count() else 'nothing'})",
              wait_for(lambda: bar.count() == 1 and bar.inner_text().startswith("2 selected"), 30))
        page.screenshot(path="/out/dupes-2-found.png")
        check("no page errors", not errors)
    finally:
        b.close()
        time.sleep(3)     # (the jobs' last writes)
        remove_inspection(db, PROJECT)
        db.delete_like(f"{PROJECT}_%")                     # records named after the files (and copies of them)
        for k in (1, 2):
            db.delete("images", f"e2e-dupes-old-{k}")
        s3_delete_prefix(f"images/projects/{PROJECT}_")

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
sys.exit(0 if all(results) else 1)
