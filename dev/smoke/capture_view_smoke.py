"""One entry per capture in Review (review/cameras.ts twinsOf, review-navigator, review-workspace): a made-up
dual-camera flight uploaded whole lists each capture once (its thermal image, marked T+V, the visual data set saying
the two data sets one group, marked T+V); the Thermal / Visual / Side by side switch opens the visual twin, lists the
visual images instead, and shows both (marking on one, swapped by a click); a capture's findings counted together (split by camera on hover) and all listed in Details, the twin's opening it;
deleting a capture deletes both its images.

On the new stack (Keycloak sign-in, the API on Postgres, uploads through the API's signed links to the S3 store,
the jobs worker pairing the data sets). Needs the demo data. Signs in as tester@example.com (owner); removes everything it makes.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out mcr.microsoft.com/playwright/python:v1.49.0-noble \\
      bash -c "pip install -q playwright==1.49.0 requests boto3 'psycopg[binary]==3.2.3' numpy pillow && python /smoke/capture_view_smoke.py"
"""
import os, re, sys, tempfile, time
from datetime import datetime

import numpy as np
from PIL import Image
from playwright.sync_api import sync_playwright
from stack import PEOPLE, Records, browser_sign_in, delete_at, doc_at, put_at, s3_client

APP = "http://localhost:4200"; ASSET = "demo-turbine-b07"; ORG = "example.com"; PROJECT = "e2e-captures"
db = Records()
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


def live():
    return [d for d in query("images", "projectId", PROJECT) if not d.get("deleted") and d.get("fileUrl")]


tmp = tempfile.mkdtemp()


def image(name, w, h, seed):
    path = os.path.join(tmp, name)
    Image.fromarray(np.random.default_rng(seed).integers(0, 255, (h, w, 3), dtype=np.uint8)).save(path, "JPEG", quality=90)
    return path


# the second capture's images named a second apart (a shot on a second's turn): still one capture
files = [image(f"DJI_2026110312{k:02d}{'01' if k == 2 and c == 'W' else '00'}_{k:04d}_{c}.JPG", *((640, 512) if c == "T" else (1024, 768)), k * 10 + i)
         for k in (1, 2) for i, c in enumerate("TW")]
owner = PEOPLE["tester@example.com"]
put(f"projects/{PROJECT}", {"name": "Captures (e2e)", "assetId": ASSET, "domain": ORG, "projectType": "visual", "inspectionDate": "2026-07-05",
                            "createdBy": owner, "deleted": False, "people": {owner: {"role": "owner", "readonly": False}}})

with sync_playwright() as p:
    b = p.chromium.launch()
    page = b.new_page(viewport={"width": 1600, "height": 950})
    errors = []; page.on("pageerror", lambda e: errors.append(str(e)[:200]))
    page.add_init_script("try { localStorage.setItem('review.captureView', 'thermal') } catch (e) {}")
    try:
        browser_sign_in(page, "tester@example.com", settle=2000)
        page.goto(f"{APP}/dashboard/projects/{PROJECT}/review", wait_until="load")
        page.wait_for_selector("app-review-navigator", timeout=60000); page.wait_for_timeout(3000)
        page.locator("app-review-navigator input[type=file]").set_input_files(files)
        page.locator("app-upload-sort-dialog").get_by_role("button", name=re.compile("Upload 4 files")).click()
        wait_for(lambda: len(live()) == 4, 240)
        by = {i["fileName"]: i for i in live()}
        rows = page.locator(".nav__item")
        wait_for(lambda: rows.count() == 2, 60)

        print("One row per capture")
        # the two data sets are paired a moment after the upload: the list settles when they are
        wait_for(lambda: page.locator(".nav__item .twin").count() == 2 and page.locator(".nav__group").count() == 1, 30)
        names = [r.get_attribute("title") for r in rows.all()]
        check(f"two captures listed, by their thermal images ({names})", len(names) == 2 and all(n.endswith("_T.JPG") for n in names)
              and page.locator(".nav__item .twin").count() == 2)
        check("the thermal and visual data sets are one group, marked T+V", page.locator(".nav__group").count() == 1
              and page.locator(".nav__gtitle .tv").count() == 1 and not page.locator(".gnote.twins").count())
        page.screenshot(path="/out/captures-1-list.png")

        print("The switch")
        rows.first.locator(".nav__open").click(); page.wait_for_timeout(1500)
        seg = page.locator(".seg.capture")
        check("shown for a capture with twins, on Thermal", seg.count() == 1 and seg.locator("button.on").inner_text() == "Thermal")
        first = names[0]; twin = first.replace("_T.JPG", "_W.JPG")       # the first capture: both named alike
        seg.get_by_role("radio", name="Visual").click(); page.wait_for_timeout(2000)
        check(f"Visual opens its twin ({page.url.split('item=')[1][:60] if 'item=' in page.url else ''})", by[twin]["id"] in page.url and seg.locator("button.on").inner_text() == "Visual")
        vis = [r.get_attribute("title") for r in rows.all()]
        check(f"and the list shows the visual images instead ({vis})", len(vis) == 2 and all(n.endswith("_W.JPG") for n in vis)
              and page.locator(".nav__group").count() == 1 and page.locator(".nav__cams button.on").inner_text() == "Visual")
        seg.get_by_role("radio", name="Side by side").click(); page.wait_for_timeout(2500)
        labels = [l.strip() for l in page.locator(".pane__label").all_inner_texts()]
        check(f"Side by side shows both ({labels})", page.locator(".pane app-image-viewer").count() == 2 and len(labels) == 2
              and labels[0].startswith("Visual · marking here") and labels[1].startswith("Thermal · mark on this one"))
        pos = page.locator(".pos").inner_text().strip()
        check(f"its place in the list is its capture's, its row marked ({pos})", pos == "1 of 2" and page.locator(".nav__item.active").count() == 1)
        page.screenshot(path="/out/captures-2-side.png")
        page.locator(".pane__label.link").click(); page.wait_for_timeout(2000)
        labels = [l.strip() for l in page.locator(".pane__label").all_inner_texts()]
        check(f"a click on the other makes it the one marked ({labels})", by[first]["id"] in page.url and labels[0].startswith("Thermal · marking here"))

        print("A capture's findings together")
        for img, n in ((first, 1), (twin, 1), (twin, 2)):
            put(f"findings/e2e-cap-{by[img]['id'][-6:]}-{n}", {"projectId": PROJECT, "assetId": ASSET, "imageId": by[img]["id"], "defectClass": "Corrosion", "status": "open",
                                                      "severity": n, "geometry": {"shape": "rectangle", "points": [10.0, 10.0, 60.0, 10.0, 60.0, 50.0, 10.0, 50.0]}})
        cnt = page.locator(f".nav__item[title='{first}'] .count")
        check(f"counted on its row ({cnt.inner_text() if cnt.count() else 'none'})", wait_for(lambda: cnt.count() == 1 and cnt.inner_text() == "3", 30))
        tip = cnt.get_attribute("title")
        check(f"split by camera on hover ({tip})", tip == "3 findings: 1 thermal + 2 visual")
        item = page.locator(".item")
        check(f"the Details panel accounts for all of them ({item.inner_text()[item.inner_text().find('FINDINGS'):][:140]!r})",
              wait_for(lambda: "(3)" in item.inner_text() and "1 on this thermal image, 2 on its visual image" in item.inner_text(), 15)
              and item.locator(".frow").count() == 3 and item.locator(".frow.other").count() == 2 and "On its visual image (2)" in item.inner_text())
        page.screenshot(path="/out/captures-3-findings.png")
        # one camera's view: its findings only, the twin's in a line (the user, 2026-11-19)
        seg.get_by_role("radio", name="Thermal").click(); page.wait_for_timeout(2000)
        tip = cnt.get_attribute("title") if cnt.count() else ''
        check(f"Thermal: its row counts the thermal image's ({cnt.inner_text() if cnt.count() else 'none'}; {tip})",
              wait_for(lambda: cnt.count() == 1 and cnt.inner_text() == "1", 15) and cnt.get_attribute("title") == "1 thermal finding · 2 visual on its twin")
        check(f"…and Details lists them, the twin's in a line ({item.inner_text()[item.inner_text().find('FINDINGS'):][:120]!r})",
              wait_for(lambda: "(1)" in item.inner_text() and "2 more on its visual image" in item.inner_text(), 15) and item.locator(".frow.other").count() == 0)
        seg.get_by_role("radio", name="Visual").click(); page.wait_for_timeout(2000)
        vrow = page.locator(f".nav__item[title='{twin}'] .count")
        check(f"Visual: its row counts the visual image's ({vrow.inner_text() if vrow.count() else 'none'})", wait_for(lambda: vrow.count() == 1 and vrow.inner_text() == "2", 15))
        seg.get_by_role("radio", name="Side by side").click(); page.wait_for_timeout(2500)
        if by[first]["id"] not in page.url:
            page.locator(".pane__label.link").click(); page.wait_for_timeout(2000)
        other = item.locator(".frow.other").first
        fid = other.get_attribute("data-id")
        twin_pct = page.locator(".pane app-image-viewer .iv__zoom .pct").nth(1)
        tb = twin_pct.inner_text().strip()
        other.locator(".seen-at").click(); page.wait_for_timeout(1200)
        check(f"a click on the twin's text zooms to it in the pane beside, the image staying ({tb} → {twin_pct.inner_text().strip()})",
              twin_pct.inner_text().strip() != tb and by[first]["id"] in page.url)
        other.locator(".seen-go").click()
        check(f"a finding on the twin opens the twin with it selected", wait_for(lambda: by[twin]["id"] in page.url and f"finding={fid}" in page.url
                                                                                   and page.locator("app-finding-panel").count() == 1, 15))
        page.wait_for_timeout(1500)
        main_pct = page.locator(".pane app-image-viewer .iv__zoom .pct").first
        check(f"…zoomed to it there ({main_pct.inner_text().strip()})", main_pct.inner_text().strip() != "100 %")
        main_pct.click(); page.wait_for_timeout(500)                         # fitted again
        page.keyboard.press("Escape"); page.wait_for_timeout(500)
        page.goto(page.url.split("&finding=")[0].split("?")[0] + f"?item=images_{by[twin]['id']}", wait_until="load"); page.wait_for_timeout(5000)
        own = page.locator(".item .frow:not(.other)").first
        before = main_pct.inner_text().strip()
        own.click(); page.wait_for_timeout(1200)
        check(f"a click on one of the image's own zooms to it ({before} → {main_pct.inner_text().strip()})", main_pct.inner_text().strip() != before)

        print("Deleting a capture")
        second = names[1]
        page.locator(f".nav__item[title='{second}'] input.sel").check()
        page.locator(".nav__bulk").get_by_role("button", name=re.compile("Delete")).click(); page.wait_for_timeout(500)
        dlg = page.locator("mat-dialog-container")
        check(f"the twin is named in the question ({dlg.inner_text()[:90] if dlg.count() else ''})", "with 1 visual or thermal twin" in dlg.inner_text())
        dlg.get_by_role("button", name="Delete").click()
        check("both its images deleted", wait_for(lambda: sorted(i["fileName"] for i in live()) == sorted([first, twin]), 30))
        check("no page errors", not errors)
    except Exception:
        page.screenshot(path="/out/captures-failed.png", full_page=True)
        raise
    finally:
        b.close()
        for coll in ("findings", "evidence", "images", "annotations", "datasets"):
            for d in query(coll, "projectId", PROJECT):
                drop_files(d); remove(coll, d["id"])
        remove("projects", PROJECT)

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
sys.exit(0 if all(results) else 1)
