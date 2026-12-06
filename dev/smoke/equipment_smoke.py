"""The equipment register (frontend/src/app/models/equipment.ts, workspace/equipment-page.component.ts,
functions/src/cameras.ts): a thermal camera added from a template with its serial and an out-of-date calibration and
certificate, and a drone; a new inspection listing the camera (flagged on its first day); images of that camera
uploaded and their data set linked to it by its serial, its calibration shown; an unknown camera's images offered to
the register (prefilled); the drone ticked on a data set by hand; the drone retired. Made-up images and certificate.

On the new stack (Keycloak sign-in, the API on Postgres, uploads and the certificate in S3, the jobs worker linking
data sets). Needs the demo data. Signs in as tester@example.com (owner); removes everything it makes.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \\
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 numpy pillow \\
      requests boto3 'psycopg[binary]==3.2.3' && python /smoke/equipment_smoke.py"
"""
import os, re, sys, tempfile, time

import numpy as np
from PIL import Image
from playwright.sync_api import sync_playwright
from stack import APP, Records, doc_at, open_signed_in, put_at, remove_inspection, s3_delete

db = Records()

ASSET = "demo-turbine-b07"; ORG = "example.com"
CAM_SERIAL, DRONE_SERIAL = "E2E-H20T-0001", "E2E-M300-0001"
results = []


def open_details():
    """Open each data set's folded details (camera, conditions, placement) in Review's list."""
    for b_ in page.locator(".gnote.more .info").all():
        if b_.get_attribute("aria-expanded") != "true":
            b_.click(); page.wait_for_timeout(300)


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




def equipment():
    return [{"id": i, **d} for i, d in query("equipment", "domain", ORG)]


def ours():
    return [e for e in equipment() if e.get("serial") in (CAM_SERIAL, DRONE_SERIAL)]


def images(project):
    return [{"id": i, **d} for i, d in query("images", "projectId", project)]


def sets(project):
    return [{"path": i, **d} for i, d in query("datasets", "projectId", project) if "name" in d]


tmp = tempfile.mkdtemp()


def upload_anyway(page):
    """The upload's "some of these files are here already" question, if asked: upload the new ones."""
    btn = page.get_by_role("button", name=re.compile(r"^Upload (the \d+ new|anyway|all)"))
    try:
        btn.first.wait_for(timeout=4000)
        btn.first.click()
    except Exception:
        pass


def image(name, model, serial, seed):
    path = os.path.join(tmp, name)
    exif = Image.Exif()
    exif[0x010F], exif[0x0110], exif[0xA431] = "DJI", model, serial
    # different pixels every run: the upload's duplicate check doesn't hold them back as copies of an earlier run's
    Image.fromarray(np.random.default_rng([seed, int(time.time())]).integers(0, 255, (480, 640, 3), dtype=np.uint8)).save(path, "JPEG", quality=90, exif=exif.tobytes())
    return path


ours_cam = [image(f"DJI_2026110310{k}000_000{k}_W.JPG", "ZH20T", CAM_SERIAL, k) for k in (1, 2)]
other_cam = [image("DJI_20261103110000_0009_W.JPG", "ZH20N", "E2E-UNKNOWN-9", 9)]
cert = os.path.join(tmp, "certificate.pdf")
open(cert, "wb").write(b"%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n")
for e in ours(): db.delete("equipment", e["id"])         # left from an interrupted run

made = None
with sync_playwright() as p:
    b = p.chromium.launch()
    ctx, page, errors = open_signed_in(b, "tester@example.com", viewport={"width": 1440, "height": 1000}, wait_ms=2000, accept_dialogs=False)
    try:

        print("The register")
        page.goto(f"{APP}/dashboard/admin", wait_until="load"); page.wait_for_timeout(3000)
        link = page.locator(".admin__nav a.admin__link", has_text="Equipment")
        check("the admin menu leads to it", link.count() == 1)
        link.click()
        page.wait_for_url(re.compile(".*/admin/equipment"), timeout=20000); page.wait_for_timeout(2000)
        page.get_by_role("button", name=re.compile("Add equipment")).click(); page.wait_for_timeout(500)
        page.select_option("select[aria-label='Start from']", label="DJI Zenmuse H20T"); page.wait_for_timeout(300)
        check("the template fills in its sensors", page.locator(".sensor").count() == 3 and page.locator("input[aria-label='Thermal NETD']").input_value() == "≤50")
        page.fill("input[aria-label='Serial number']", CAM_SERIAL)
        page.fill("input[aria-label='Calibrated on']", "2025-01-10"); page.fill("input[aria-label='Calibration due']", "2026-01-10")
        page.fill("input[aria-label='Calibrated by']", "E2E calibration lab")
        page.locator(".cert input[type=file]").set_input_files(cert)
        page.get_by_role("button", name="Save").click()
        cam = wait_for(lambda: next((e for e in ours() if e.get("serial") == CAM_SERIAL and (e.get("calibration") or {}).get("certificatePath")), None), 20) or {}
        check(f"saved with what matches its images, its sensors and its certificate ({cam.get('modelCodes')}, {len(cam.get('sensors') or [])} sensors, {cam.get('owner', {}).get('kind')})",
              cam.get("modelCodes") == ["ZH20T"] and len(cam.get("sensors") or []) == 3 and cam.get("owner", {}).get("kind") == "organisation"
              and (cam.get("calibration") or {}).get("certificateName") == "certificate.pdf")
        page.wait_for_timeout(1000)
        page.get_by_role("button", name=re.compile("Add equipment")).click(); page.wait_for_timeout(500)
        page.select_option("select[aria-label='Start from']", label="DJI Matrice 300 RTK"); page.wait_for_timeout(300)
        page.fill("input[aria-label='Serial number']", DRONE_SERIAL); page.fill("input[aria-label='Registration']", "E2E-REG-1")
        page.get_by_role("button", name="Save").click()
        drone = wait_for(lambda: next((e for e in ours() if e.get("serial") == DRONE_SERIAL), None), 20) or {}
        check("a drone too, with its registration", drone.get("kind") == "drone" and (drone.get("specs") or {}).get("registration") == "E2E-REG-1")
        page.wait_for_timeout(1500)
        row = page.locator("tr.eq-row", has_text="Zenmuse H20T")
        check(f"the camera's calibration shown out of date ({row.inner_text().replace(chr(10), ' ')[:120] if row.count() else ''})", row.count() >= 1 and "Calibration out of date" in row.first.inner_text())
        page.screenshot(path="/out/equipment-1-register.png", full_page=True)

        print("A new inspection that lists the camera")
        page.goto(f"{APP}/dashboard/assets/{ASSET}/inspections/new", wait_until="load"); page.wait_for_timeout(5000)
        page.locator(".kind", has_text=re.compile(r"^\s*Drone blade inspection")).first.click(); page.fill("#inspection-date", "2026-11-03"); page.wait_for_timeout(300)
        eq = page.locator("label.eq", has_text="Zenmuse H20T")
        check("offered, flagged out of calibration on its first day", eq.count() == 1 and "Calibration out of date" in eq.inner_text())
        eq.locator("input").check()
        page.screenshot(path="/out/equipment-2-form.png", full_page=True)
        page.get_by_role("button", name="Create").click()
        page.wait_for_url(re.compile(r".*/dashboard/projects/[^/]+"), timeout=30000)
        made = re.search(r"/dashboard/projects/([^/?]+)", page.url).group(1)
        pr = wait_for(lambda: (lambda d: d if d.get("equipment") else None)(doc(f"projects/{made}")), 15) or {}
        u = (pr.get("equipment") or [{}])[0]
        check(f"kept with a copy of its record then ({u.get('name')}, {u.get('serial')}, due {(u.get('calibration') or {}).get('due')})",
              u.get("id") == cam.get("id") and u.get("serial") == CAM_SERIAL and (u.get("calibration") or {}).get("due") == "2026-01-10" and len(u.get("sensors") or []) == 3)

        print("Images of the camera, and of one not in the register")
        page.goto(f"{APP}/dashboard/projects/{made}/review", wait_until="load"); page.wait_for_selector("app-review-navigator", timeout=60000); page.wait_for_timeout(3000)
        chooser = page.locator("app-review-navigator input[type=file]")
        chooser.set_input_files(ours_cam)
        upload_anyway(page)
        check("the camera's images uploaded", wait_for(lambda: len([i for i in images(made) if i.get("fileUrl")]) == 2, 180))
        ds = wait_for(lambda: next((d for d in sets(made) if d.get("equipment")), None), 30) or {}
        link = (ds.get("equipment") or [{}])[0]
        check(f"the data set linked to the camera by its serial ({link.get('name')}, {link.get('linkedBy')})", link.get("id") == cam.get("id") and link.get("linkedBy") == "serial")
        page.wait_for_timeout(2500)
        open_details()
        shown = page.locator(".gnote.cams", has_text="Zenmuse H20T")
        check(f"shown under the data set with its calibration then ({shown.first.inner_text() if shown.count() else ''})", shown.count() >= 1 and "calibration out of date" in shown.first.inner_text())
        # a name of its own (both uploads in the same minute get the same one)
        db.merge("datasets", ds["path"], {"name": "E2E camera set"})
        ds["name"] = "E2E camera set"
        chooser.set_input_files(other_cam)
        upload_anyway(page)
        check("the other camera's image uploaded", wait_for(lambda: len([i for i in images(made) if i.get("fileUrl")]) == 3, 180))
        page.wait_for_timeout(3000)
        open_details()
        add = page.locator(".gnote.cams a", has_text="not in the register")
        check("a camera not in the register is offered to it", add.count() == 1)
        page.screenshot(path="/out/equipment-3-review.png", full_page=True)
        add.click(); page.wait_for_url(re.compile(".*/admin/equipment.*"), timeout=20000); page.wait_for_timeout(2000)
        check(f"the register starts it with what the images say ({page.locator('input[aria-label=Model]').input_value()}, {page.locator('input[aria-label=\'Serial number\']').input_value()})",
              page.locator("input[aria-label=Model]").input_value() == "ZH20N" and page.locator("input[aria-label='Serial number']").input_value() == "E2E-UNKNOWN-9")
        page.get_by_role("button", name="Cancel").click()

        print("The drone ticked on a data set by hand")
        page.goto(f"{APP}/dashboard/projects/{made}/review", wait_until="load"); page.wait_for_selector("app-review-navigator", timeout=60000); page.wait_for_timeout(3000)
        g = page.locator(".nav__group", has_text=ds.get("name", "~"))
        g.locator(".gmenu:not(.gbuild)").click(); page.wait_for_timeout(400)
        page.get_by_role("menuitem", name="Name, source, type and note").click(); page.wait_for_timeout(400)
        page.locator("label.eq-pick", has_text="Matrice 300 RTK").locator("input").check()
        page.locator(".nav__edit").get_by_role("button", name="Save").click()
        ok = wait_for(lambda: (lambda d: d and {u["id"]: u["linkedBy"] for u in d.get("equipment") or []} == {cam["id"]: "serial", drone["id"]: "hand"})(
            next((d for d in sets(made) if d["path"] == ds["path"]), None)), 15)
        check("linked, the camera's own link kept", ok)

        print("Equipment used, in a report")
        # the report engine's equipment collection (functions/src/reports/equipment.ts; the reports plan, R8: the Word
        # report editor's "Equipment used" section is retired)
        from stack import api as stack_api, sign_in as stack_sign_in
        tok = stack_sign_in("tester@example.com")
        recipe = next(r for r in stack_api(tok, "GET", "/templates/catalogue")[1]["recipes"] if r["key"] == "equipment")
        s_, out = stack_api(tok, "POST", "/templates/render", {"template": {"title": "Equipment (e2e)", "body": recipe["blocks"]}, "inspectionId": made, "format": "html"})
        html = out.get("html", "")
        import re as _re
        rows = [_re.sub(r"<[^>]+>", " ", x) for x in _re.findall(r"<tr>(.*?)</tr>", html, _re.S)]
        cam_row = next((" ".join(r.split()) for r in rows if CAM_SERIAL in r), "")
        check(f"a section with the camera: serial, data set, sensors and its calibration on the day ({cam_row[-200:]})",
              "Equipment used" in html and "Whole inspection: E2E camera set" in cam_row and "NETD ≤50 mK" in cam_row
              and "Calibration out of date on 2026-11-03" in cam_row and "E2E calibration lab" in cam_row)
        check(f"the drone ticked by hand, and the camera not in the register ({len(rows)} rows)",
              any(DRONE_SERIAL in r and "E2E-REG-1" in r for r in rows) and any("not in the equipment register" in r for r in rows))

        print("Retired")
        page.goto(f"{APP}/dashboard/organisation/equipment", wait_until="load"); page.wait_for_timeout(3000)
        page.locator("tr.eq-row", has_text="Matrice 300 RTK").get_by_role("button", name="Change").click(); page.wait_for_timeout(400)
        page.get_by_role("button", name="Retire").click()
        check("no longer offered, listed as retired", wait_for(lambda: next((e for e in ours() if e["id"] == drone["id"]), {}).get("retired") is True, 15)
              and wait_for(lambda: page.locator("tr.eq-row", has_text="Matrice 300 RTK").count() == 0 and page.locator(".eq-retired", has_text="Matrice 300 RTK").count() == 1, 10))
        check("no page errors", not errors)
    except Exception:
        page.screenshot(path="/out/equipment-failed.png", full_page=True)
        raise
    finally:
        b.close()
        time.sleep(3)     # (the jobs' last writes)
        for e in ours():
            cp = (e.get("calibration") or {}).get("certificatePath")
            if cp: s3_delete(cp)
            db.delete("equipment", e["id"])
        db.delete("reports", "e2e-eq-template")
        for i in db.ids("reports", "projectId", made or "~"): db.delete("reports", i)
        if made:
            for _, f in query("images", "projectId", made):
                for key in ("fileUrl", "mediumFileUrl", "thumbFileUrl", "rawFileUrl"):
                    if f.get(key) and not str(f[key]).startswith("http"):
                        s3_delete(f[key])
            remove_inspection(db, made)

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
sys.exit(0 if all(results) else 1)
