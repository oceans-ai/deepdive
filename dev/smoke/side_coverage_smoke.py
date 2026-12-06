"""Side by side with a dual camera's flight placed on the plant layout (review/coverage.ts, review-workspace): a made-up
thermal flight and its visual twins (the visual camera covering about twice the width), both placed on a made-up layout
and paired, flown in lines north and south. A visual image in side by side lists every thermal image at least half
inside it (its twin first; as many as the placements say), in a strip under the thermal image (and the visual images over
the thermal one under the visual image), titled shortly with the whole in a tooltip; one chosen changes the image above
the strip: a thermal one beside the same visual image, which stays open; a visual one beside the same thermal image; a thermal finding
on a neighbour is counted in the strip; Align to the plan turns each image by its heading
(the strip's thumbnails too) and is remembered; a thermal image lists every visual image overlapping it even partly
(its twin first), outlined and numbered on it, and one chosen shows beside it; an unplaced capture shows its twin only,
with nothing to align.

On the new stack (Keycloak sign-in, the API on Postgres, files in S3, the jobs worker filing evidence). Its own
made-up asset, so other checks' plant layouts don't get in the way. Signs in as tester@example.com (owner); removes
everything it makes.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v "$PWD/services/thermal:/thermal:ro" \\
      -v $HOME/bakeoff-data/shots/api:/out mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q \\
      playwright==1.49.0 numpy pyproj==3.7.1 opencv-python-headless==4.10.0.84 requests boto3 'psycopg[binary]==3.2.3' \\
      && python /smoke/side_coverage_smoke.py"
"""
import json, math, re, sys, time

import cv2
import numpy as np
from playwright.sync_api import sync_playwright

sys.path.insert(0, "/thermal/tests"); sys.path.insert(0, "/thermal")
from made_up_flight import LAYOUT, H, W, flight, photo  # noqa: E402
from stack import APP, PEOPLE, Records, browser_sign_in, delete_at, doc_at, now, put_at, remove_inspection, s3_delete, s3_put  # noqa: E402

ASSET = "e2e-sidecover-asset"; ORG = "example.com"; PROJECT = "e2e-sidecover"; LAYOUT_ID = "e2e-sidecover-layout"
TH, VI = f"projects/{PROJECT}/folders/e2e-sc-thermal", f"projects/{PROJECT}/folders/e2e-sc-visual"
LAYOUT_PATH = f"plant-layouts/{LAYOUT_ID}/v1.json"
WIDER = 2.2                     # the visual camera's ground size of a pixel against the thermal one's (same pixels)
db = Records()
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


def upload(name, raw, ctype):
    s3_put(name, raw, ctype)


def upload_with_token(name, raw, ctype):
    """Into the store; records keep its path (the app gets signed links to it)."""
    s3_put(name, raw, ctype)
    return name


# ---------- the covering, as review/coverage.ts works it out ----------

def ground(p, u, v):
    th = math.radians(p["heading"]); c, s = math.cos(th), math.sin(th)
    du, dv = (u - p["w"] / 2) * p["gsd"], (v - p["h"] / 2) * p["gsd"]
    return p["x"] + c * du - s * dv, p["y"] - s * du - c * dv


def inside(poly, x, y):
    hit = False
    for i in range(len(poly)):
        (xi, yi), (xj, yj) = poly[i], poly[i - 1]
        if (yi > y) != (yj > y) and x < (xj - xi) * (y - yi) / (yj - yi) + xi:
            hit = not hit
    return hit


def share(a, b):
    poly = [ground(a, u, v) for u, v in ((0, 0), (a["w"], 0), (a["w"], a["h"]), (0, a["h"]))]
    return sum(inside(poly, *ground(b, (i + 0.5) / 5 * b["w"], (j + 0.5) / 5 * b["h"])) for i in range(5) for j in range(5)) / 25


def overlaps(a, b):
    """Whether two footprints overlap at all (separating axes, as review/coverage.ts footprintsOverlap)."""
    pa = [ground(a, u, v) for u, v in ((0, 0), (a["w"], 0), (a["w"], a["h"]), (0, a["h"]))]
    pb = [ground(b, u, v) for u, v in ((0, 0), (b["w"], 0), (b["w"], b["h"]), (0, b["h"]))]
    for poly in (pa, pb):
        for i in range(4):
            (x1, y1), (x2, y2) = poly[i], poly[(i + 1) % 4]
            nx, ny = y2 - y1, x1 - x2
            da, db = [x * nx + y * ny for x, y in pa], [x * nx + y * ny for x, y in pb]
            if max(da) <= min(db) or max(db) <= min(da):
                return False
    return True


def cleanup():
    """This test's records and files (also those an interrupted run left)."""
    remove_inspection(db, PROJECT)
    for k in range(len(THERMAL)):
        for cam in ("T", "W"):
            s3_delete(f"images/projects/e2e-sc-{cam}{k:02d}-medium.jpg")
            db.delete("images", f"e2e-sc-{cam}{k:02d}")
    db.delete("findings", "e2e-sc-f1")
    db.delete("findings", "e2e-sc-f2")
    for path in (TH, VI, f"plant_layouts/{LAYOUT_ID}", f"assets/{ASSET}"):
        delete_at(db, path)
    s3_delete(LAYOUT_PATH)


THERMAL, TRUTH, _ = flight("e2e-sc-T", [27.0, 37.0, 47.0], (1.2, -0.6), 0, rgb=True, y_range=(14.0, 70.0))
POSE_T = {k: {**TRUTH[im["id"]], "w": W, "h": H} for k, im in enumerate(THERMAL)}
POSE_V = {k: {**p, "gsd": p["gsd"] * WIDER} for k, p in POSE_T.items()}
UNPLACED = len(THERMAL) - 1                          # the last capture: neither image placed
cleanup()
owner = PEOPLE["tester@example.com"]
turbine = doc("assets/demo-turbine-b07")
put(f"assets/{ASSET}", {"assetName": "Solar block (side by side e2e)", "assetClass": "solar-block", "assetType": "solar", "domain": ORG,
                        "companyId": turbine.get("companyId"), "siteId": turbine.get("siteId"), "createdBy": owner, "users": [owner], "deleted": False,
                        "createdTime": now()})
assert not [d for _, d in query("plant_layouts", "assetId", ASSET) if d.get("status") != "replaced"], \
    f"{ASSET} has a plant layout already: this test gives it its own"
upload(LAYOUT_PATH, json.dumps(LAYOUT).encode(), "application/octet-stream")
put(f"plant_layouts/{LAYOUT_ID}", {"assetId": ASSET, "domain": ORG, "fileName": "made-up plant (e2e).dxf", "status": "ready", "version": 1,
                                   "layoutPath": LAYOUT_PATH, "createdBy": owner, "createdAt": now(),
                                   "current": {"modules": len(LAYOUT["modules"]), "rows": 8, "stations": 0, "geo": LAYOUT["geo"]}})
put(f"projects/{PROJECT}", {"name": "Side by side (e2e)", "assetId": ASSET, "domain": ORG, "projectType": "thermal", "methods": ["thermal", "visual"],
                            "inspectionDate": "2026-07-02", "createdBy": owner, "deleted": False, "people": {owner: {"role": "owner", "readonly": False}}})
put(TH, {"name": "Flight (e2e) · Thermal", "kind": "dataset", "dataType": "thermal", "camera": "thermal", "pairedWith": VI, "createdAt": now()})
put(VI, {"name": "Flight (e2e) · Visual", "kind": "dataset", "dataType": "rgb", "camera": "visual", "pairedWith": TH, "createdAt": now()})
IDS = {}
for k, im in enumerate(THERMAL):
    for cam, folder, pose in (("T", TH, POSE_T[k]), ("W", VI, POSE_V[k])):
        iid = f"e2e-sc-{cam}{k:02d}"
        name = f"DJI_20260702100{k:03d}_{k:04d}_{cam}.JPG"
        url = upload_with_token(f"images/projects/{iid}-medium.jpg", cv2.imencode(".jpg", photo(pose), [cv2.IMWRITE_JPEG_QUALITY, 85])[1].tobytes(), "image/jpeg")
        placed = {**{x: float(pose[x]) for x in ("x", "y", "heading", "gsd")}, "w": W, "h": H, "layoutId": LAYOUT_ID, "version": 1, "method": "snapped"}
        put(f"images/{iid}", {"projectId": PROJECT, "folderPath": folder, "fileName": name, "camera": "thermal" if cam == "T" else "wide",
                              "capture": name[:-6], "fileUrl": url, "mediumFileUrl": url, "thumbFileUrl": url, "mediumFileSize": {"width": W, "height": H},
                              "deleted": False, "metaData": {**im["metaData"], "DateTimeOriginal": im["takenAt"]},
                              **({"layout": placed} if k != UNPLACED else {})})
        IDS[(cam, k)] = iid

MID = 3                                               # a visual image along the first line, away from its ends
expected = sorted([k for k in POSE_T if k != UNPLACED and (k == MID or share(POSE_V[MID], POSE_T[k]) >= 0.5)])
OTHER = next(k for k in expected if k != MID and POSE_T[k]["heading"] != POSE_T[MID]["heading"]) if any(
    POSE_T[k]["heading"] != POSE_T[MID]["heading"] for k in expected if k != MID) else next(k for k in expected if k != MID)
print(f"    {len(THERMAL)} captures; the visual image {MID} covers thermal {expected}")
over = [k for k in POSE_V if k != UNPLACED and overlaps(POSE_T[MID], POSE_V[k])]
partly = [k for k in over if k != MID and share(POSE_V[k], POSE_T[MID]) < 0.5]
print(f"    the thermal image {MID} is overlapped by visual {over} ({len(partly)} of them by less than half of it)")
THERMAL_STRIP = ".rw-cover[aria-label='Thermal images within the visual image']"
VISUAL_STRIP = ".rw-cover[aria-label='Visual images overlapping the thermal image']"
put(f"findings/e2e-sc-f1", {"projectId": PROJECT, "assetId": ASSET, "imageId": IDS[("T", OTHER)], "defectClass": "Hot spot", "status": "open",
                            "severity": 1, "origin": "manual", "geometry": {"shape": "rectangle", "points": [100.0, 100.0, 140.0, 100.0, 140.0, 130.0, 100.0, 130.0]}})
# a finding on the thermal image overlapping MID most, where MID sees it too (well inside MID): listed on MID as seen there
NB = max((k for k in POSE_T if k not in (MID, UNPLACED, OTHER)), key=lambda k: share(POSE_T[MID], POSE_T[k]))
_mid = [ground(POSE_T[MID], u, v) for u, v in ((0.15 * W, 0.15 * H), (0.85 * W, 0.15 * H), (0.85 * W, 0.85 * H), (0.15 * W, 0.85 * H))]
FU, FV = next((u, v) for v in range(10, H - 40, 6) for u in range(10, W - 50, 6) if inside(_mid, *ground(POSE_T[NB], u + 20, v + 15)))
put(f"findings/e2e-sc-f2", {"projectId": PROJECT, "assetId": ASSET, "imageId": IDS[("T", NB)], "defectClass": "Hot spot", "status": "open",
                            "severity": 1, "origin": "manual", "geometry": {"shape": "rectangle", "points": [FU, FV, FU + 40.0, FV, FU + 40.0, FV + 30.0, FU, FV + 30.0]}})


def evidence():
    return query("evidence", "projectId", PROJECT)


with sync_playwright() as p:
    b = p.chromium.launch()
    page = b.new_page(viewport={"width": 1600, "height": 950})
    errors = []; page.on("pageerror", lambda e: errors.append(str(e)[:200]))
    try:
        ok = wait_for(lambda: len(evidence()) == 2 * len(THERMAL), 120)
        check(f"every image in Review ({len(evidence())} of {2 * len(THERMAL)})", ok)
        browser_sign_in(page, "tester@example.com", settle=2000)
        page.evaluate("localStorage.setItem('review.captureView', 'side'); localStorage.setItem('review.alignToPlan', 'false')")

        print("The thermal images in a visual one")
        page.goto(f"{APP}/dashboard/projects/{PROJECT}/review?item=images_{IDS[('W', MID)]}", wait_until="load")
        page.wait_for_selector("app-review-navigator", timeout=60000)
        items = page.locator(f"{THERMAL_STRIP} .rw-cover__item")
        wait_for(lambda: items.count() == len(expected), 30)
        labels = [l.strip() for l in page.locator(".pane__label").all_inner_texts()]
        check(f"side by side: the visual image marked, its twin beside it ({labels})", len(labels) == 2 and labels[0].startswith("Visual · marking")
              and labels[1].startswith("Thermal · mark"))
        nums = [t.strip() for t in page.locator(f"{THERMAL_STRIP} .rw-cover__item .n").all_inner_texts()]
        check(f"the strip lists the thermal images at least half in it, its twin first ({nums}; expected {len(expected)})",
              items.count() == len(expected) and nums and nums[0] == "1 · twin")
        titles = [items.nth(i).get_attribute("title") or "" for i in range(items.count())]
        check(f"a neighbour's finding counted in the strip", any("1 findings" in t and f"_{OTHER:04d}_T" in t for t in titles))
        panes = page.locator(".pair .pane")
        check("each camera's strip under its own image: thermal under the thermal image, visual under the visual image",
              panes.nth(1).locator(THERMAL_STRIP).count() == 1 and wait_for(lambda: panes.nth(0).locator(VISUAL_STRIP).count() == 1, 20)
              and not panes.nth(1).locator(VISUAL_STRIP).count() and not panes.nth(0).locator(THERMAL_STRIP).count())
        tt = page.locator(f"{THERMAL_STRIP} .rw-cover__title")
        short = re.sub(r"thermostat|\s", "", tt.inner_text())
        check(f"titled shortly ({short!r}), the whole in a tooltip ({(tt.get_attribute('title') or '')[:60]}…)",
              short == str(len(expected)) and (tt.get_attribute("title") or "").startswith(f"{len(expected)} thermal images are at least half inside the visual image beside"))
        page.screenshot(path="/out/sidecover-1.png")

        print("Choosing one")
        pick = next(i for i, t in enumerate(titles) if f"_{OTHER:04d}_T" in t)
        items.nth(pick).evaluate("e => e.click()"); page.wait_for_timeout(2500)
        labels = [l.strip() for l in page.locator(".pane__label").all_inner_texts()]
        check(f"shown beside the same visual image, which stays open ({labels})", IDS[("W", MID)] in page.url
              and labels[0].startswith("Visual · marking") and labels[1].startswith("Thermal (not its twin)"))
        on = page.locator(f"{THERMAL_STRIP} .rw-cover__item.on")
        check("and the strip marks it", on.count() == 1 and f"_{OTHER:04d}_T" in (on.get_attribute("title") or ""))

        print("Align to the plan")
        btn = page.locator("button.align")
        check("offered for a placed image, off", btn.count() == 1 and btn.get_attribute("aria-pressed") == "false")
        btn.click(); page.wait_for_timeout(1500)
        turned = [page.locator(f"{THERMAL_STRIP} .rw-cover__item img").nth(i).evaluate("e => e.style.transform") for i in range(items.count())]
        ks = [next(k for k in expected if f"_{k:04d}_T" in t) for t in titles]
        deg = [float(m.group(1)) if (m := re.match(r"rotate\((-?[0-9.]+)deg\)", t or "")) else None for t in turned]
        check(f"on: the strip's thumbnails turned by their heading ({sorted(set(turned))})", btn.get_attribute("aria-pressed") == "true"
              and all(d is not None and abs(d - POSE_T[k]["heading"]) < 0.5 for d, k in zip(deg, ks)))
        check("remembered", page.evaluate("localStorage.getItem('review.alignToPlan')") == "true")
        page.screenshot(path="/out/sidecover-2-aligned.png")

        print("A visual image chosen under the visual one")
        over_other = [k for k in POSE_V if k != UNPLACED and overlaps(POSE_T[OTHER], POSE_V[k])]
        vstrip = page.locator(f".pair .pane >> nth=0 >> {VISUAL_STRIP}")
        wait_for(lambda: vstrip.locator(".rw-cover__item").count() == len(over_other), 20)
        vt = [vstrip.locator(".rw-cover__item").nth(i).get_attribute("title") or "" for i in range(vstrip.locator(".rw-cover__item").count())]
        pick_v = next(i for i, t in enumerate(vt) if f"_{MID:04d}_W" not in t)
        k_v = next(k for k in over_other if f"_{k:04d}_W" in vt[pick_v])
        vstrip.locator(".rw-cover__item").nth(pick_v).evaluate("e => e.click()"); page.wait_for_timeout(2500)
        labels = [l.strip() for l in page.locator(".pane__label").all_inner_texts()]
        vstrip = page.locator(f".pair .pane >> nth=0 >> {VISUAL_STRIP}")
        on = vstrip.locator(".rw-cover__item.on")
        check(f"the visual image above the strip changes, the thermal one beside it stays ({labels})", IDS[("W", k_v)] in page.url and labels[0].startswith("Visual · marking")
              and vstrip.locator(".rw-cover__item").count() == len(over_other) and on.count() == 1 and f"_{k_v:04d}_W" in (on.get_attribute("title") or ""))
        page.screenshot(path="/out/sidecover-2b-visual-changed.png")

        print("The visual images over a thermal one")
        page.evaluate("localStorage.setItem('review.captureView', 'thermal')")
        page.goto(f"{APP}/dashboard/projects/{PROJECT}/review?item=images_{IDS[('T', MID)]}", wait_until="load")
        page.wait_for_selector("app-review-navigator", timeout=60000)
        vitems = page.locator(f"{VISUAL_STRIP} .rw-cover__item")
        wait_for(lambda: vitems.count() == len(over), 30)
        vnums = [t.strip() for t in page.locator(f"{VISUAL_STRIP} .rw-cover__item .n").all_inner_texts()]
        vtitles = [vitems.nth(i).get_attribute("title") or "" for i in range(vitems.count())]
        title = page.locator(f"{VISUAL_STRIP} .rw-cover__title").get_attribute("title") or ""
        check(f"the thermal image on its own: every visual image overlapping it, even partly ({title[:45]}…; expected {len(over)}, "
              f"{len(partly)} by less than half)", vitems.count() == len(over) and len(over) > 1 and title.startswith(f"{len(over)} visual images overlap"))
        check(f"its twin first, then by how much of it each covers ({vnums})", vnums and vnums[0] == "V1 · twin" and f"_{MID:04d}_W" in vtitles[0])
        ks = [next((k for k in over if f"_{k:04d}_W" in t), None) for t in vtitles]
        shares = [share(POSE_V[k], POSE_T[MID]) for k in ks[1:] if k is not None]
        check("the others in order of how much they cover", all(a >= b - 0.05 for a, b in zip(shares, shares[1:])))
        drawn = page.evaluate("""() => {
            const K = window.Konva; if (!K || !K.stages) { return null; }
            return K.stages.flatMap(st => st.find('Text').map(t => t.text())).filter(t => /^V\\d+/.test(t));
        }""")
        # outlined: those partly over it (one covering all of it has no edge on it: the strip says "all")
        shares_by_num = {n: share(POSE_V[k], POSE_T[MID]) for n, k in zip(vnums, ks) if k is not None}
        partial = sorted(n for n, sh in shares_by_num.items() if sh < 0.995)
        check(f"those partly over it outlined and numbered on the thermal image ({len(drawn or [])} outlines; {len(partial)} partly over it)",
              drawn is None or (sorted(drawn) == partial and len(partial) > 0))
        page.screenshot(path="/out/sidecover-3-visual-over-thermal.png")
        pick = next(i for i, k in enumerate(ks) if k is not None and k != MID)
        picked = ks[pick]
        vitems.nth(pick).evaluate("e => e.click()"); page.wait_for_timeout(2500)
        labels = [l.strip() for l in page.locator(".pane__label").all_inner_texts()]
        on = page.locator(f"{VISUAL_STRIP} .rw-cover__item.on")
        check(f"one chosen: shown beside the thermal image, which stays open ({labels})", IDS[("T", MID)] in page.url and len(labels) == 2
              and labels[0].startswith("Thermal · marking") and "not its twin" in labels[1]
              and on.count() == 1 and f"_{picked:04d}_W" in (on.get_attribute("title") or ""))
        page.screenshot(path="/out/sidecover-4-chosen-beside.png")
        page.evaluate("localStorage.setItem('review.captureView', 'side')")

        print("A finding filed on another image, seen in this one")
        page.evaluate("localStorage.setItem('review.captureView', 'thermal')")
        page.goto(f"{APP}/dashboard/projects/{PROJECT}/review?item=images_{IDS[('T', MID)]}", wait_until="load")
        page.wait_for_selector("app-review-navigator", timeout=60000)
        seen = page.locator(".item .frow.seen")
        check(f"the neighbour's finding in view here listed under Seen here, the one out of view not ({seen.count()}: {seen.first.inner_text().strip() if seen.count() else ''!r})",
              wait_for(lambda: seen.count() == 1, 30) and seen.first.get_attribute("data-id") == "e2e-sc-f2" and "Seen here, filed on another image (1)" in page.locator(".item").inner_text())
        page.screenshot(path="/out/sidecover-5-seen-here.png")
        pct = page.locator(".iv__zoom .pct").first
        before = pct.inner_text().strip()
        seen.first.locator(".seen-at").click(); page.wait_for_timeout(1200)
        check(f"a click on its text zooms to it here, the image staying ({before} → {pct.inner_text().strip()})",
              IDS[("T", MID)] in page.url and pct.inner_text().strip() != before and "on" in (seen.first.get_attribute("class") or ""))
        seen.first.locator(".seen-go").click()
        check("a click opens the image it is filed on, the finding selected",
              wait_for(lambda: IDS[("T", NB)] in page.url and "finding=e2e-sc-f2" in page.url, 15))
        check("there it is the image's own, not listed as seen from elsewhere", wait_for(lambda: page.locator(".item .frow.seen").count() == 0, 10))
        page.evaluate("localStorage.setItem('review.captureView', 'side')")

        print("An unplaced capture")
        page.goto(f"{APP}/dashboard/projects/{PROJECT}/review?item=images_{IDS[('W', UNPLACED)]}", wait_until="load")
        page.wait_for_selector("app-review-navigator", timeout=60000); page.wait_for_timeout(5000)
        labels = [l.strip() for l in page.locator(".pane__label").all_inner_texts()]
        check(f"its twin only: no strip, nothing to align ({labels})", len(labels) == 2 and not page.locator(".rw-cover").count()
              and not page.locator("button.align").count())
        check("no page errors", not errors)
    except Exception:
        page.screenshot(path="/out/sidecover-failed.png", full_page=True)
        raise
    finally:
        b.close()
        time.sleep(3)     # (the jobs' last writes)
        cleanup()

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
sys.exit(0 if all(results) else 1)
