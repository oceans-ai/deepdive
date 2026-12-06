"""Findings named by their PV module, and the plant map: a solar inspection (its profile has thermal.pv) over an asset
with a made-up plant layout (services/thermal/tests/made_up_flight.py), its data set a made-up flight with a hot cell
on one module. Scanned from Review before it is placed: the scan places the data set first, and the hotspot is filed
on its module. A scan finding on bare ground is off the panels; the plant map shows the plant with the flight's
images under it, the module with its finding (opening it in Review), and removes the unconfirmed scan findings that
are off the panels.

On the new stack (Keycloak sign-in, the API on Postgres, files in S3, the thermal service on the S3 store, the jobs
worker doing modules, views and summaries). Its own made-up solar asset, so other checks' plant layouts don't get in
the way. Signs in as tester@example.com (owner); removes everything it makes. Screenshots go to /out.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v "$PWD/services/thermal:/thermal:ro" \\
      -v $HOME/bakeoff-data/shots/api:/out mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q \\
      playwright==1.49.0 numpy pyproj==3.7.1 opencv-python-headless==4.10.0.84 openpyxl requests boto3 'psycopg[binary]==3.2.3' \\
      && python /smoke/plant_map_smoke.py"
"""
import json, math, re, sys, time

import numpy as np
from playwright.sync_api import sync_playwright

sys.path.insert(0, "/thermal/tests"); sys.path.insert(0, "/thermal")
from made_up_flight import LAYOUT, H, W, flight  # noqa: E402
from utils import layout_place as lp  # noqa: E402
from stack import APP, PEOPLE, Records, delete_at, doc_at, now, open_signed_in, put_at, remove_inspection, s3_delete, s3_put  # noqa: E402

ASSET = "e2e-plantmap-asset"; ORG = "example.com"; PROJECT = "e2e-plantmap"; LAYOUT_ID = "e2e-plantmap-layout"
PROFILE = f"{ORG}__e2e-plantmap-solar__v1"
FOLDER = f"projects/{PROJECT}/folders/e2e-plantmap-flight"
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


# the made-up flight, a hot cell (25 K) on row 5 (x = 40 m) under the centre of one image, and seen by the images
# overlapping it too: one defect, several views
IMAGES, TRUTH, MAPS = flight("e2e-pm-", [17.0, 40.0], (1.2, -0.6), 0, lever=0.3, y_range=(16.0, 70.0))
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
demo = doc(f"images/{sorted(i for i, d in query('images', 'projectId', 'demo-demo-tur-2026') if not d.get('deleted'))[0]}")
# what an interrupted run of this test left (its own records only)
remove_inspection(db, PROJECT)
delete_at(db, f"plant_layouts/{LAYOUT_ID}")
turbine = doc("assets/demo-turbine-b07")
put(f"assets/{ASSET}", {"assetName": "Solar block (plant map e2e)", "assetClass": "solar-block", "assetType": "solar", "domain": ORG,
                        "companyId": turbine.get("companyId"), "siteId": turbine.get("siteId"), "createdBy": owner, "users": [owner], "deleted": False,
                        "createdTime": now()})
assert not [d for _, d in query("plant_layouts", "assetId", ASSET) if d.get("status") != "replaced"], \
    f"{ASSET} has a plant layout already: this test gives it its own"
upload(LAYOUT_PATH, json.dumps(LAYOUT).encode(), "application/octet-stream")
put(f"plant_layouts/{LAYOUT_ID}", {"assetId": ASSET, "domain": ORG, "fileName": "made-up plant (e2e).dxf", "status": "ready", "version": 1,
                                   "layoutPath": LAYOUT_PATH, "createdBy": owner, "createdAt": now(),
                                   "current": {"modules": len(LAYOUT["modules"]), "rows": 8, "stations": 0, "geo": LAYOUT["geo"]}})
levels = [{"level": 1, "label": "Monitor", "condition": "minor"}, {"level": 2, "label": "Thermal abnormality", "condition": "moderate"},
          {"level": 3, "label": "Safety-relevant abnormality", "condition": "severe"}]
iea = doc("thermal_rule_sets/pv-iea-t13__v1")
pv = {**iea["settings"], "method": "pv-iea-t13", "source": iea["source"],
      "ruleSet": {"key": "pv-iea-t13", "version": 1, "title": iea["title"], "source": iea["source"], "licence": iea.get("licence") or "", "custom": False}}
put(f"asset_profiles/{PROFILE}", {"domain": ORG, "key": "e2e-plantmap-solar", "version": 1, "status": "active", "title": "Solar (e2e plant map)",
                                  "severityScale": {"name": "Abnormality class", "levels": levels}, "defectClasses": [], "components": [], "thermal": {"pv": pv}})
put(f"projects/{PROJECT}", {"name": "Plant map (e2e)", "assetId": ASSET, "domain": ORG, "projectType": "thermal", "cameraType": "Radiometric TIFF",
                            "cameraModel": "Radiometric TIFF (any camera)", "inspectionDate": "2026-07-02", "createdBy": owner, "deleted": False,
                            "profile": {"key": "e2e-plantmap-solar", "version": 1, "title": "Solar (e2e plant map)"},
                            "people": {owner: {"role": "owner", "readonly": False}}})
put(FOLDER, {"name": "Block A flight (e2e)", "kind": "dataset", "dataType": "thermal", "createdAt": now(),
             "conditions": {"irradiance": 900, "wind": 2}})
for im in IMAGES:
    iid = im["id"]
    upload(f"thermal/{iid}.i16", np.round(MAPS[iid] * 100).astype("<i2").tobytes(), "application/octet-stream")
    put(f"images/{iid}", {"projectId": PROJECT, "folderPath": FOLDER, "fileName": f"{iid}_T.jpg", "fileUrl": demo["fileUrl"],
                          "mediumFileUrl": demo["mediumFileUrl"], "thumbFileUrl": demo["thumbFileUrl"], "mediumFileSize": {"width": W * 4, "height": H * 4},
                          "deleted": False, "metaData": {**im["metaData"], "DateTimeOriginal": im["takenAt"]},
                          "thermal": {"mapPath": f"thermal/{iid}.i16", "width": W, "height": H, "min": 20.0, "max": 70.0,
                                      "mean": 33.0, "median": 32.0, "reader": "tiff", "at": now()}})


def findings_of(image_id):
    return [{"id": i, **d} for i, d in query("findings", "imageId", image_id)]


# Review lists the images once the jobs have filed their evidence (the jobs worker, a moment after)
print(f"  (evidence filed: {wait_for(lambda: len(db.ids('evidence', 'projectId', PROJECT)) >= len(IMAGES), 300) and len(db.ids('evidence', 'projectId', PROJECT))})")


with sync_playwright() as p:
    b = p.chromium.launch()
    ctx, page, errors = open_signed_in(b, "tester@example.com", viewport={"width": 1440, "height": 1000}, wait_ms=3000, accept_dialogs=False)
    page.on("dialog", lambda d: d.accept())
    try:

        print("Scanning a data set not yet placed")
        page.goto(f"{APP}/dashboard/projects/{PROJECT}/review", wait_until="load")
        nav = page.locator("app-review-navigator")
        prompt = nav.locator(".gnote.scan", has_text="Not scanned yet")
        check("the data set asks to be scanned", wait_for(lambda: prompt.count() == 1, 30))
        prompt.locator("a").click()
        check("scanned", wait_for(lambda: nav.locator(".gnote.scan a", has_text="Scanned").count() == 1, 180))
        check("the scan placed the data set on the layout first", (doc(FOLDER).get("placement") or {}).get("layoutId") == LAYOUT_ID)
        hot = wait_for(lambda: [f for f in findings_of(HOT) if f.get("origin") == "thermal-scan" and f.get("module") is not None], 30) or []
        mod = (hot[0].get("module") or {}) if hot else {}
        check(f"the hot cell is filed ({len(hot)})", len(hot) >= 1)
        check(f"on its module ({mod.get('id')}, {mod.get('row')})", bool(re.fullmatch(r"B[12]-R05-M\d\d", str(mod.get("id"))))
              and mod.get("placement") == "high")
        cx, cy = mod.get("x", 0) - LAYOUT["origin"][0], mod.get("y", 0) - LAYOUT["origin"][1]
        # the module scan judges each module once, from its best view; the other images that see it confirm it
        filed = [f for i in SEEN for f in findings_of(i) if f.get("origin") == "thermal-scan"]
        pv = (hot[0].get("thermal") or {}).get("pv", {}) if hot else {}
        check(f"seen in {len(SEEN)} overlapping images: filed once ({len(filed)}), on the image where the module is nearest the centre, the others confirming ({pv.get('views')})",
              len(filed) == 1 and filed[0]["imageId"] == HOT and (pv.get("views") or {}).get("confirmed", 0) >= 2)
        # someone marks the same hot cell on another image: one defect, their mark its main view
        other = next(i for i in SEEN if i != HOT)
        u, v = lp.to_pixels(TRUTH[other], W, H, SPOT)[0] * 4
        put(f"findings/e2e-pm-mark_1", {"assetId": ASSET, "domain": ORG, "projectId": PROJECT, "inspectionDate": "2026-07-02", "imageId": other,
                                        "annotationId": "e2e-pm-mark", "polygonId": "1", "kind": "thermal", "method": "thermal", "evidenceId": f"images_{other}",
                                        "defectClass": hot[0]["defectClass"], "severity": 3, "origin": "upload", "reviewStatus": "unreviewed", "status": "open", "rev": 1,
                                        "inAnnotation": False, "geometry": {"shape": "rectangle", "points": [u - 6, v - 6, u + 6, v - 6, u + 6, v + 6, u - 6, v + 6]},
                                        "createdAt": now()})
        views = wait_for(lambda: (lambda fs: fs if len(fs) == 2 and all(f.get("views") == 2 for f in fs) else None)(
            [f for i in SEEN for f in findings_of(i) if (f.get("module") or {}).get("id") == mod.get("id")]), 60) or []
        mains = [f for f in views if not f.get("duplicateOf")]
        check(f"marked by someone on another image too: one defect ({len(views)} views, {len(mains)} main)", len(views) == 2 and len(mains) == 1)
        check("the person's mark is its main view", bool(mains) and mains[0]["id"] == "e2e-pm-mark_1")
        trend = lambda: next((t for t in (doc(f"assets/{ASSET}").get("summary") or {}).get("trend") or [] if t.get("projectId") == PROJECT), {})
        check(f"the asset summary counts it once ({trend().get('severe')})", wait_for(lambda: trend().get("severe") == 1, 30))
        check(f"the module is where the hotspot really is ({math.hypot(cx - TRUTH[HOT]['x'], cy - TRUTH[HOT]['y']):.2f} m from the image centre)",
              abs(cx - 40.0) < 0.01 and abs(cy - TRUTH[HOT]["y"]) <= 0.6)

        print("A scan finding on bare ground")
        mw, mh = W * 4, H * 4
        box = [mw / 2 - 8, mh / 2 - 8, mw / 2 + 8, mh / 2 + 8]
        put(f"findings/e2e-pm-ground_1", {"assetId": ASSET, "domain": ORG, "projectId": PROJECT, "inspectionDate": "2026-07-02", "imageId": GROUND,
                                          "annotationId": "e2e-pm-ground", "polygonId": "1", "kind": "thermal", "method": "thermal", "evidenceId": f"images_{GROUND}",
                                          "defectClass": "Hot spot", "severity": 2, "origin": "thermal-scan", "reviewStatus": "unreviewed", "status": "open", "rev": 1,
                                          "inAnnotation": False, "geometry": {"shape": "rectangle", "points": [box[0], box[1], box[2], box[1], box[2], box[3], box[0], box[3]]},
                                          "createdAt": now()})
        check("marked off the panels", wait_for(lambda: (doc("findings/e2e-pm-ground_1").get("module") or {}).get("outside") is True, 30))

        print("The plant map")
        page.locator("a.mat-mdc-tab-link", has_text="Plant map").click()
        page.wait_for_selector("app-plant-plan canvas", timeout=30000)
        side = page.locator(".pm__side")
        check(f"the module with the finding is listed ({mod.get('id')})", wait_for(lambda: mod.get("id", "?") in side.inner_text(), 30))
        check("the finding off the panels is counted, not shown", "1 finding off the panels" in side.inner_text())
        check("the flight's images under the plan", wait_for(lambda: page.locator(".pm__bar select").input_value() == FOLDER
                                                            and "Loading images" not in page.locator(".pm__bar").inner_text(), 120))
        check("severity legend", "Severe (1)" in page.locator(".pm__bar").inner_text())
        page.screenshot(path="/out/plantmap-1-whole.png")
        seg = page.locator(".pm__bar .seg[aria-label^='Colour the modules']")
        counts = dict(re.findall(r"(All|Thermal|Visual|Both)\s+(\d+)", seg.inner_text()))
        check(f"colour by method: a thermal flight's modules under All and Thermal, none under Visual or Both ({counts})",
              counts.get("All") == counts.get("Thermal") and int(counts.get("All", 0)) >= 1 and counts.get("Visual") == "0" and counts.get("Both") == "0")
        seg.get_by_role("radio", name=re.compile("^Visual")).click(); page.wait_for_timeout(500)
        check("Visual: none, saying so, with a way back", "no module has visual findings" in side.inner_text() and side.locator("button.f").count() == 0
              and "Severe" not in page.locator(".pm__bar").inner_text())
        side.locator("a", has_text="Show all").click(); page.wait_for_timeout(500)
        check("back to all, remembered", seg.locator("button.on").inner_text().startswith("All") and side.locator("button.f").count() >= 1
              and page.evaluate("localStorage.getItem('plantMap.colourBy')") == "all")
        side.locator("button.f", has_text=mod.get("id", "?")).click()
        page.wait_for_timeout(800)
        card = side.locator("app-module-card")
        check("the module card: its findings by method and its history", card.count() == 1 and "Thermal findings (1)" in card.inner_text()
              and "Visual findings (0)" in card.inner_text() and "Nothing found on this module before" in card.inner_text())
        cut = card.locator("canvas[data-cam=thermal]")
        check(f"the module cut out of its best thermal view ({card.locator('figure').first.inner_text().splitlines()[:2]})",
              wait_for(lambda: cut.count() == 1 and bool(cut.get_attribute("data-drawn")), 30) and re.search(r"best of \d+ views", card.inner_text()))
        check("no visual view (a thermal flight)", "Not in any placed visual image" in card.inner_text())
        check(f"one defect, seen in several images ({side.locator('a.f').count()} listed)", side.locator("a.f").count() == 1 and "seen in" in side.inner_text())
        page.screenshot(path="/out/plantmap-2-module.png")
        side.locator("a.f").first.click()
        check("opens the finding in Review", wait_for(lambda: "/review" in page.url and f"finding=" in page.url, 15))
        fp = page.locator("app-finding-panel .fp__module")
        check("the finding panel names the module", wait_for(lambda: fp.count() == 1 and mod.get("id", "?") in fp.inner_text(), 20))
        others = page.locator("app-finding-panel .fp__views")
        check("and lists its other view", wait_for(lambda: others.count() == 1 and others.locator("a").count() == 1, 10))
        others.locator("a").first.click()
        check("the other view opens, saying it is counted under the main view", wait_for(lambda: "counted once, under its main view" in page.locator("app-finding-panel").inner_text(), 15))

        print("A hot spot and a visual anomaly as one defect")
        put("findings/e2e-pm-visual_1", {"projectId": PROJECT, "assetId": ASSET, "imageId": hot[0]["imageId"], "defectClass": "Visual anomaly",
                                         "kind": "visual", "method": "visual", "severity": 1, "origin": "visual-scan", "status": "open",
                                         "reviewStatus": "unreviewed", "geometry": hot[0]["geometry"]})
        check("a visual finding on the same module", wait_for(lambda: (doc("findings/e2e-pm-visual_1").get("module") or {}).get("id") == mod.get("id"), 40))
        page.locator("a.mat-mdc-tab-link", has_text="Plant map").click(); page.wait_for_selector("app-plant-plan canvas", timeout=30000); page.wait_for_timeout(3000)
        side = page.locator(".pm__side")
        side.locator("button.f", has_text=mod.get("id", "?")).click(); page.wait_for_timeout(1000)
        card = side.locator("app-module-card")
        pair = card.locator("button.pair")
        check(f"the card offers them as one defect ({pair.first.inner_text().strip() if pair.count() else ''})", wait_for(lambda: pair.count() >= 1, 20)
              and "Visual anomaly" in pair.first.inner_text())
        # a real click at its middle (Playwright's own check of what is under the point disagrees with the page's here)
        pair.first.scroll_into_view_if_needed(); page.wait_for_timeout(300)
        bb = pair.first.bounding_box(); page.mouse.click(bb["x"] + bb["width"] / 2, bb["y"] + bb["height"] / 2)
        # the defect's main view is linked (the person's mark: the scan's finding is another view of it)
        linked = lambda: (lambda a, b: a.get("together") and b.get("together") and a["together"]["id"] == b["together"]["id"])(
            doc("findings/e2e-pm-mark_1"), doc("findings/e2e-pm-visual_1"))
        check("linked: the defect and the visual finding in one group", wait_for(linked, 30))
        check("shown as one defect on the card", wait_for(lambda: card.locator(".together").count() == 1 and card.locator("button.pair").count() == 0, 20))
        side.locator("button", has_text="All modules").click(); page.wait_for_timeout(500)
        mrow = side.locator("button.f", has_text=mod.get("id", "?")).first.inner_text()
        check(f"the module counts one defect ({mrow.split(chr(10))[0]})", re.search(r"\b1 · ", mrow))
        page.goto(page.url.replace("/plant-map", "/review").split("?")[0] + f"?item=images_{hot[0]['imageId']}&finding={hot[0]['id']}", wait_until="load")
        tog = page.locator("app-finding-panel .fp__together")
        ok = wait_for(lambda: tog.count() == 1 and "Visual anomaly" in tog.inner_text(), 40)
        check(f"Review: another view of the hot spot says what it is one defect with, through its main view ({tog.inner_text().strip()[:90] if tog.count() else ''})", ok)

        print("The findings in Excel")
        page.goto(page.url.replace("/review", "/plant-map").split("?")[0], wait_until="load")
        page.wait_for_selector("app-plant-plan canvas", timeout=60000); page.wait_for_timeout(4000)
        with page.expect_download() as dl:
            page.locator(".pm__bar button", has_text="Excel").click()
        xl = "/tmp/e2e-findings.xlsx"; dl.value.save_as(xl)
        import openpyxl
        wb = openpyxl.load_workbook(xl)
        rows = list(wb.worksheets[0].iter_rows(values_only=True))
        head = next((i for i, r in enumerate(rows) if r and r[0] == "A · PDT/PT"), -1)
        body = rows[head + 1:] if head >= 0 else []
        check(f"a sheet with the numbering rule on top, the customer's columns A–G first ({rows[head][:8] if head >= 0 else None})",
              head >= 0 and str(rows[2][0]).startswith("Numbering:") and list(rows[head][:7]) == ["A · PDT/PT", "B · BJ", "C · String", "D · Tracker", "E · Table", "F · Module", "G · Row"])
        mine = [r for r in body if r[7] == mod.get("id")]
        check(f"the module's defect on one line, saying what it is one defect with ({[(r[8], r[-1]) for r in mine]})",
              len(mine) == 1 and mine[0][8] and "Visual anomaly" in str(mine[0][-1]))
        check(f"findings not on a module on a sheet of their own ({wb.sheetnames})", "Not on a module" in wb.sheetnames
              and any(r[0] == "Off the panels" for r in wb["Not on a module"].iter_rows(values_only=True)))
        side = page.locator(".pm__side")
        side.locator("button.f", has_text=mod.get("id", "?")).click(); page.wait_for_timeout(1000)
        side.locator("app-module-card .together .link", has_text="Unlink").click()
        check("unlinked: neither in a group", wait_for(lambda: not doc("findings/e2e-pm-mark_1").get("together") and not doc("findings/e2e-pm-visual_1").get("together"), 30))
        db.delete("findings", "e2e-pm-visual_1")
        page.goto(page.url.replace("/plant-map", "/review").split("?")[0] + f"?item=images_{hot[0]['imageId']}&finding={hot[0]['id']}", wait_until="load")
        page.wait_for_selector("app-finding-panel .fp__module a.mlink", timeout=60000)

        print("The module card from Review")
        page.locator("app-finding-panel .fp__module a.mlink").click()
        check("the finding's module card opens on the plant map", wait_for(lambda: "/plant-map" in page.url and page.locator("app-module-card").count() == 1
                                                                          and mod.get("id", "?") in page.locator("app-module-card h3").inner_text(), 30))
        page.screenshot(path="/out/plantmap-3-card.png")
        page.locator(".pm__side button", has_text="All modules").click(); page.wait_for_timeout(500)

        print("Removing scan findings off the panels")
        page.locator("a.mat-mdc-tab-link", has_text="Plant map").click()
        off = page.locator(".pm__side .off")
        check("offered", wait_for(lambda: off.count() == 1 and "1 unconfirmed scan finding is off the panels" in off.inner_text(), 30))
        off.get_by_role("button", name="Remove them").click()
        check("removed", wait_for(lambda: not doc("findings/e2e-pm-ground_1"), 20))
        check("the finding on the module stays", len([f for f in findings_of(HOT) if f.get("origin") == "thermal-scan"]) >= 1)
        print("Moving the data set's images on the plan")
        bar = page.locator(".pm__bar")
        bar.get_by_role("button", name="Move these images").click()
        canvas = page.locator("app-plant-plan canvas").bounding_box()
        cx, cy = canvas["x"] + canvas["width"] / 2, canvas["y"] + canvas["height"] / 2
        page.mouse.move(cx, cy); page.mouse.down(); page.mouse.move(cx + 6, cy, steps=3); page.mouse.move(cx + 12, cy, steps=3); page.mouse.up()
        page.screenshot(path="/out/plantmap-3-moving.png")
        bar.get_by_role("button", name="Place again from here").click()
        adj = wait_for(lambda: (doc(FOLDER).get("placement") or {}).get("adjust"), 60) or {}
        check(f"the move is kept ({adj.get('dx', 0):+.2f}, {adj.get('dy', 0):+.2f} m)", adj.get("dx", 0) > 0.05 and abs(adj.get("dy", 0)) < 0.2)
        placed_again = lambda: all((doc(f"images/{i}").get("layout") or {}).get("at") for i in SEEN)
        wait_for(lambda: "Moved by hand" in bar.inner_text(), 120)     # placing again can take a while on a busy stack
        P = {im["id"]: doc(f"images/{im['id']}").get("layout") or {} for im in IMAGES}
        worst = max(math.hypot(P[i]["x"] - TRUTH[i]["x"], P[i]["y"] - TRUTH[i]["y"]) for i in P if P[i].get("method") == "snapped")
        check(f"placed again from there: the fit still lands on the modules (worst {worst:.2f} m)", worst < 0.3)
        check("the plan says it was moved by hand", "Moved by hand" in bar.inner_text())
        bar.locator("a", has_text="Undo").click()
        check("undone", wait_for(lambda: (doc(FOLDER).get("placement") or {}).get("adjust", 1) is None, 60))
        check("no page errors", not errors)
        if errors: print("    ", errors[:3])
    finally:
        b.close()
        time.sleep(3)     # (the jobs' last writes)
        remove_inspection(db, PROJECT)
        for im in IMAGES:
            iid = im["id"]
            db.delete("images", iid)
            s3_delete(f"thermal/{iid}.i16")
        for path in (FOLDER, f"plant_layouts/{LAYOUT_ID}", f"asset_profiles/{PROFILE}", f"assets/{ASSET}"):
            delete_at(db, path)
        s3_delete(LAYOUT_PATH)

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
sys.exit(0 if all(results) else 1)
