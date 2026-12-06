"""Uploads sorted by camera (frontend/src/app/review/cameras.ts, functions/src/cameras.ts): a dual-camera flight
folder dropped whole goes into a thermal and a visual data set, paired, each image with its camera and capture (a
thermal image and its wide twin share it); zoom images come in with the visual ones, marked zoom, listed under their
capture's row and opened from its wide image's strip (and back); a single-camera upload of
thermal-sized images without camera names is one thermal data set; a visual data set doesn't offer thermal actions; the
data sets record the camera the images' metadata names (shown under each).
Made-up images.

On the new stack (Keycloak sign-in, the API on Postgres, uploads to S3 through the API's signed links, the jobs worker
preparing them). Needs the demo data. Signs in as tester@example.com (owner); removes everything it makes.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \\
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 numpy \\
      opencv-python-headless==4.10.0.84 pillow requests boto3 'psycopg[binary]==3.2.3' && python /smoke/upload_sorting_smoke.py"
"""
import os, re, sys, tempfile, time

import cv2
import numpy as np
from PIL import Image
from playwright.sync_api import sync_playwright
from stack import APP, PEOPLE, Records, doc_at, open_signed_in, put_at, remove_inspection, s3_delete

db = Records()

ASSET = "demo-turbine-b07"; ORG = "example.com"; PROJECT = "e2e-cameras"
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}")


def put(path, data):
    put_at(db, path, data)


def doc(path):
    return doc_at(db, path) or {}


def query(kind, field, value):
    """[(id, data)] of a kind whose field equals value."""
    return db.where(kind, field, value)


def wait_for(fn, seconds=25):
    end = time.time() + seconds
    while time.time() < end:
        v = fn()
        if v:
            return v
        time.sleep(1)
    return fn()




def images_now():
    return [{"id": i, **d} for i, d in query("images", "projectId", PROJECT)]


def live():
    return [i for i in images_now() if not i.get("deleted") and i.get("fileUrl")]


def sets():
    return [{"path": i, **d} for i, d in query("datasets", "projectId", PROJECT) if "deletedDate" not in d and "name" in d]   # a data set the pipeline wrote to after an earlier run removed it


tmp = tempfile.mkdtemp()
seed = [0]


def image(name, w, h, camera=True, f35=None):
    """A made-up image; a drone's carries its camera in its metadata (make, model, serial), as DJI's do, and its 35 mm
    focal length (f35)."""
    seed[0] += 1
    path = os.path.join(tmp, name)
    im = Image.fromarray(np.random.default_rng(seed[0]).integers(0, 255, (h, w, 3), dtype=np.uint8))
    exif = Image.Exif()
    if camera:
        exif[0x010F], exif[0x0110], exif[0xA431] = "DJI", "ZH20T", "E2ESERIAL01"
    if f35:
        exif.get_ifd(0x8769)[0xA405] = f35
    im.save(path, "JPEG", quality=90, exif=exif.tobytes())
    return path


def capture(k):
    return f"DJI_2026103112{k:02d}00_{k:04d}"


F35 = {"T": None, "W": 24, "Z": 96}
flight = {f"{capture(k)}_{c}.JPG": image(f"{capture(k)}_{c}.JPG", *(640, 512) if c == "T" else (1024, 768), f35=F35[c]) for k in (1, 2) for c in "TWZ"}
later = {f"{capture(3)}_{c}.JPG": image(f"{capture(3)}_{c}.JPG", *(640, 512) if c == "T" else (1024, 768), f35=F35[c]) for c in "TWZ"}
plain_thermal = [image(f"IR_{k:04d}.jpg", 640, 512, camera=False) for k in (1, 2)]
owner = PEOPLE["tester@example.com"]
put(f"projects/{PROJECT}", {"name": "Cameras (e2e)", "assetId": ASSET, "domain": ORG, "projectType": "visual", "inspectionDate": "2026-07-05",
                            "createdBy": owner, "deleted": False, "people": {owner: {"role": "owner", "readonly": False}}})

with sync_playwright() as p:
    b = p.chromium.launch()
    ctx, page, errors = open_signed_in(b, "tester@example.com", viewport={"width": 1440, "height": 900}, wait_ms=2000, accept_dialogs=False)
    try:
        page.goto(f"{APP}/dashboard/projects/{PROJECT}/review", wait_until="load")
        page.wait_for_selector("app-review-navigator", timeout=60000); page.wait_for_timeout(3000)
        chooser = page.locator("app-review-navigator input[type=file]")

        print("A dual-camera flight folder dropped whole")
        chooser.set_input_files(list(flight.values()))
        dlg = page.locator("app-upload-sort-dialog")
        text = dlg.inner_text() if wait_for(lambda: dlg.count() == 1, 30) else ""
        check(f"sorted by camera before sending ({' / '.join(l for l in text.splitlines() if '→' in l)})",
              re.search(r"2 thermal → “Upload .* · Thermal”", text) and re.search(r"4 visual\s+\(2 of them zoom\) → “Upload .* · Visual”", text))
        check("zoom images come in, nothing to tick", not dlg.locator("input[type=checkbox]").count() and "Upload 6 files" in text)
        page.screenshot(path="/out/cameras-1-sort.png")
        dlg.get_by_role("button", name="Upload 6 files").click()
        ok = wait_for(lambda: len(live()) == 6, 240)
        ims = live()
        check(f"six images, the zoom ones marked so ({sorted((i.get('fileName')[-6:], i.get('camera')) for i in ims)})",
              ok and sorted(i.get("camera") for i in ims if i["fileName"].endswith("_Z.JPG")) == ["zoom", "zoom"])
        ds = sets()
        th = next((d for d in ds if d.get("dataType") == "thermal"), {}); vi = next((d for d in ds if d.get("dataType") == "rgb"), {})
        check(f"a thermal and a visual data set ({[(d.get('name'), d.get('dataType')) for d in ds]})",
              len(ds) == 2 and th.get("name", "").endswith("· Thermal") and vi.get("name", "").endswith("· Visual"))
        check("paired with each other", th.get("pairedWith") == vi.get("path") and vi.get("pairedWith") == th.get("path"))
        by = {i["fileName"]: i for i in ims}
        check("each image in its camera's data set", all(by[n]["folderPath"] == (th.get("path") if n.endswith("_T.JPG") else vi.get("path")) for n in by))
        check(f"each with its camera and capture; twins share it ({[(n[-20:], by[n].get('camera'), by[n].get('capture', '')[-9:]) for n in sorted(by)]})",
              all(by[n].get("camera") == {"T": "thermal", "W": "wide", "Z": "zoom"}[n[-5]] and by[n].get("capture") == n[:-6] for n in by))
        check(f"the inspection covers both methods ({doc(f'projects/{PROJECT}').get('methods')})", sorted(doc(f"projects/{PROJECT}").get("methods") or []) == ["thermal", "visual"])
        check("the thermal data set is prepared (temperatures, scan); the visual one has nothing to prepare without a plant layout",
              wait_for(lambda: next((d for d in sets() if d["path"] == th.get("path")), {}).get("pipeline"), 60) and not next((d for d in sets() if d["path"] == vi.get("path")), {}).get("pipeline"))

        check(f"each data set records the camera its images' metadata names ({[(d.get('dataType'), d.get('cameras')) for d in sets()]})",
              wait_for(lambda: all(d.get("cameras") == [{"make": "DJI", "model": "ZH20T", "serial": "E2ESERIAL01", "drone": None, "droneSerial": None}] for d in sets()), 30))
        page.wait_for_timeout(2000)
        # one group once every image is in Review (the paired data sets show as one)
        ok = wait_for(lambda: page.locator(".gnote.more", has_text="DJI Zenmuse H20T").count() == 1, 30)
        lines = page.locator(".gnote.more").all_inner_texts()
        check(f"shown under the data set by its common name (its folded details' line: {lines})", ok)

        print("Zoom images, from their capture's wide image")
        rows = page.locator(".nav__item")
        wait_for(lambda: rows.count() == 2 and page.locator(".nav__item .twin.zoom").count() == 2, 30)
        check(f"listed under their capture's row, marked Z ({rows.count()} rows)", rows.count() == 2 and page.locator(".nav__item .twin.zoom").count() == 2)
        wide = by[f"{capture(1)}_W.JPG"]; zoom = by[f"{capture(1)}_Z.JPG"]
        page.evaluate("localStorage.setItem('review.captureView', 'visual')")
        page.goto(f"{APP}/dashboard/projects/{PROJECT}/review?item=images_{wide['id']}", wait_until="load")
        page.wait_for_selector("app-review-navigator", timeout=60000)
        strip = page.locator(".rw-zoom .rw-cover__item")
        check("the wide image shows its zoom image", wait_for(lambda: strip.count() == 1, 20) and "Zoom 1" in strip.first.inner_text())
        page.wait_for_timeout(5000)
        page.screenshot(path="/out/cameras-zoom-1.png")
        # the viewer's outlines (Angular's development build lets a test read its component)
        pts = page.evaluate("""() => { const v = ng.getComponent(document.querySelector('.pair app-image-viewer'));
          const z = (v.shapes || []).find(x => x.id.startsWith('zoom:')); return z ? { pts: z.geometry.points, w: v.natural.width } : null; }""")
        quarter = pts and abs((pts["pts"][2] - pts["pts"][0]) - pts["w"] / 4) < 2 and abs((pts["pts"][0] + pts["pts"][2]) / 2 - pts["w"] / 2) < 2
        check(f"where it looks outlined on the wide image: a quarter of its width (24 mm and 96 mm), in the middle ({pts})", quarter)
        strip.first.click(); page.wait_for_timeout(2000)
        back = page.locator(".zoom-of")
        check(f"opened, saying whose zoom it is ({back.inner_text().strip() if back.count() else ''})",
              zoom["id"] in page.url and back.count() == 1 and f"{capture(1)}_W.JPG" in back.inner_text() and page.locator(".nav__item.active").count() == 1)
        back.get_by_role("button", name="Back to the wide image").click(); page.wait_for_timeout(1500)
        check("and back to the wide image", wide["id"] in page.url and page.locator(".zoom-of").count() == 0)
        page.evaluate("localStorage.setItem('review.captureView', 'thermal')")
        page.goto(f"{APP}/dashboard/projects/{PROJECT}/review", wait_until="load")
        page.wait_for_selector("app-review-navigator", timeout=60000); page.wait_for_timeout(3000)
        chooser = page.locator("app-review-navigator input[type=file]")
        dlg = page.locator("app-upload-sort-dialog")

        print("Thermal actions only on the thermal data set")
        page.wait_for_timeout(2000)
        # the two data sets are one group: its menu is the data set the switch above the list shows
        def group_menu():
            page.locator(".nav__group .gmenu").first.click(); page.wait_for_timeout(400)
            text = page.locator(".mat-mdc-menu-panel").inner_text().lower(); page.keyboard.press("Escape"); page.wait_for_timeout(300)
            return text
        menus = {"thermal": group_menu()}
        page.locator(".nav__cams button", has_text="Visual").click(); page.wait_for_timeout(1500)
        menus["visual"] = group_menu()
        page.locator(".nav__cams button", has_text="Thermal").click(); page.wait_for_timeout(1500)
        tm, vm = menus["thermal"], menus["visual"]
        check(f"read temperatures and scan offered on the thermal data set only ({len(menus)} menus)",
              "read temperatures again" in tm and "scan data set" in tm and "read temperatures again" not in vm and "scan data set" not in vm)

        print("The next capture, zoom included")
        chooser.set_input_files(list(later.values()))
        wait_for(lambda: dlg.count() == 1, 30)
        dlg.get_by_role("button", name="Upload 3 files").click()
        ok = wait_for(lambda: len(live()) == 9, 240)
        z = [i for i in live() if i.get("camera") == "zoom" and capture(3) in i["fileName"]]
        ds2 = sets()
        check(f"the zoom image went with the visual images, into new paired data sets ({len(ds2)} data sets)",
              ok and len(z) == 1 and len(ds2) == 4 and next(d for d in ds2 if d["path"] == z[0]["folderPath"]).get("dataType") == "rgb"
              and all(d.get("pairedWith") for d in ds2))

        print("Thermal images without camera names, alone")
        chooser.set_input_files(plain_thermal)
        page.wait_for_timeout(3000)
        check("no sorting asked (one camera)", dlg.count() == 0)
        ok = wait_for(lambda: len(live()) == 11, 240)
        new = [d for d in sets() if d["path"] not in {x["path"] for x in ds2}]
        check(f"one thermal data set, known by the images' size ({[(d.get('name'), d.get('dataType')) for d in new]})",
              ok and len(new) == 1 and new[0].get("dataType") == "thermal" and not new[0].get("pairedWith") and not new[0].get("cameras"))
        page.screenshot(path="/out/cameras-2-sets.png")
        check("no page errors", not errors)
    finally:
        b.close()
        time.sleep(3)     # (the jobs' last writes)
        for _, f in query("images", "projectId", PROJECT):
            for key in ("fileUrl", "mediumFileUrl", "thumbFileUrl", "rawFileUrl"):
                if f.get(key) and not str(f[key]).startswith("http"):
                    s3_delete(f[key])
            if (f.get("thermal") or {}).get("mapPath"):
                s3_delete(f["thermal"]["mapPath"])
        remove_inspection(db, PROJECT)

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
sys.exit(0 if all(results) else 1)
