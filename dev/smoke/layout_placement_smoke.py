"""Images placed on a PV plant layout in the review workspace: an asset with a made-up layout (two blocks of
north-south rows, services/thermal/tests/made_up_flight.py) and a thermal inspection whose data set is a made-up
flight over it, its GPS 1.2 m out. Placed from the data set's menu (placeDataSet, the thermal service's
/place_on_layout/, followed as background work); each image where it really is; the layout drawn over an image with
the module under the pointer; adjusted by hand (dragged, saved, back to automatic, kept when the data set is placed
again); hidden and shown.

On the new stack (Keycloak sign-in, the API on Postgres, files in S3, the thermal service on the S3 store). Its own
made-up asset, so other checks' plant layouts don't get in the way. Needs the demo data. Signs in as
tester@example.com (owner); removes everything it makes. Screenshots go to /out.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v "$PWD/services/thermal:/thermal:ro" \\
      -v $HOME/bakeoff-data/shots/api:/out mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q \\
      playwright==1.49.0 numpy pyproj==3.7.1 opencv-python-headless==4.10.0.84 requests boto3 'psycopg[binary]==3.2.3' \\
      && python /smoke/layout_placement_smoke.py"
"""
import json, math, re, sys, time

import numpy as np
from playwright.sync_api import sync_playwright

sys.path.insert(0, "/thermal/tests"); sys.path.insert(0, "/thermal")
from made_up_flight import LAYOUT, H, W, flight  # noqa: E402
from stack import APP, PEOPLE, Records, delete_at, doc_at, now, open_signed_in, put_at, remove_inspection, s3_delete, s3_put  # noqa: E402

ASSET = "e2e-place-asset"; ORG = "example.com"; PROJECT = "e2e-place"; LAYOUT_ID = "e2e-place-layout"
FOLDER = f"projects/{PROJECT}/folders/e2e-place-flight"
VFOLDER = f"projects/{PROJECT}/folders/e2e-place-visual"; VIS = "e2e-place-visual-1"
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


# the made-up flight: one line over the plant's west edge going north, one over the middle coming back
IMAGES, TRUTH, MAPS = flight("e2e-place-", [17.0, 40.0], (1.2, -0.6), 0, lever=0.3, y_range=(16.0, 70.0))
owner = PEOPLE["tester@example.com"]
demo = doc(f"images/{sorted(i for i, d in query('images', 'projectId', 'demo-demo-tur-2026') if not d.get('deleted'))[0]}")
turbine = doc("assets/demo-turbine-b07")
put(f"assets/{ASSET}", {"assetName": "Solar block (placing e2e)", "assetClass": "solar-block", "assetType": "solar", "domain": ORG,
                        "companyId": turbine.get("companyId"), "siteId": turbine.get("siteId"), "createdBy": owner, "users": [owner], "deleted": False,
                        "createdTime": now()})
assert not [d for _, d in query("plant_layouts", "assetId", ASSET) if d.get("status") != "replaced"], \
    f"{ASSET} has a plant layout already: this test gives it its own"
upload(LAYOUT_PATH, json.dumps(LAYOUT).encode(), "application/octet-stream")
put(f"plant_layouts/{LAYOUT_ID}", {"assetId": ASSET, "domain": ORG, "fileName": "made-up plant (e2e).dxf", "status": "ready", "version": 1,
                                   "layoutPath": LAYOUT_PATH, "createdBy": owner, "createdAt": now(),
                                   "current": {"modules": len(LAYOUT["modules"]), "rows": 8, "stations": 0, "geo": LAYOUT["geo"]}})
put(f"projects/{PROJECT}", {"name": "Placing on the layout (e2e)", "assetId": ASSET, "domain": ORG, "projectType": "thermal", "cameraType": "Radiometric TIFF",
                            "cameraModel": "Radiometric TIFF (any camera)", "inspectionDate": "2026-07-02", "createdBy": owner, "deleted": False,
                            "people": {owner: {"role": "owner", "readonly": False}}})
put(FOLDER, {"name": "Block A flight (e2e)", "kind": "dataset", "dataType": "thermal", "createdAt": now()})
for im in IMAGES:
    iid = im["id"]
    upload(f"thermal/{iid}.i16", np.round(MAPS[iid] * 100).astype("<i2").tobytes(), "application/octet-stream")
    put(f"images/{iid}", {"projectId": PROJECT, "folderPath": FOLDER, "fileName": f"{iid}_T.jpg", "fileUrl": demo["fileUrl"],
                          "mediumFileUrl": demo["mediumFileUrl"], "thumbFileUrl": demo["thumbFileUrl"], "mediumFileSize": {"width": W * 4, "height": H * 4},
                          "deleted": False, "metaData": {**im["metaData"], "DateTimeOriginal": im["takenAt"]},
                          "thermal": {"mapPath": f"thermal/{iid}.i16", "width": W, "height": H, "min": 20.0, "max": 45.0,
                                      "mean": 33.0, "median": 32.0, "reader": "tiff", "at": now()}})


def err(p, t):
    return math.hypot(p["x"] - t["x"], p["y"] - t["y"])


def placements():
    return {im["id"]: doc(f"images/{im['id']}").get("layout") or {} for im in IMAGES}


# Review lists the images once the jobs have filed their evidence (the jobs worker, a moment after)
print(f"  (evidence filed: {wait_for(lambda: len(db.ids('evidence', 'projectId', PROJECT)) >= len(IMAGES), 300) and len(db.ids('evidence', 'projectId', PROJECT))})")


with sync_playwright() as p:
    b = p.chromium.launch()
    ctx, page, errors = open_signed_in(b, "tester@example.com", viewport={"width": 1440, "height": 1000}, wait_ms=3000, accept_dialogs=False)
    try:

        print("Placing the data set")
        page.goto(f"{APP}/dashboard/projects/{PROJECT}/review", wait_until="load")
        nav = page.locator("app-review-navigator")
        nav.locator(".gmenu:not(.gbuild)").first.wait_for(timeout=30000)
        nav.locator(".gmenu:not(.gbuild)").first.click()
        item = page.get_by_role("menuitem", name="Place on the plant layout")
        check("the data set's menu offers placing it on the asset's layout", wait_for(lambda: item.count() == 1, 5))
        item.click()
        check("a background task follows it", wait_for(lambda: page.locator("app-background-tasks").inner_text().strip() != "", 10))
        note = nav.locator(".gnote.place")

        def placed_text():
            """The placement summary, in the data set's details (opened if folded)."""
            more = nav.locator(".gnote.more .info")
            if not nav.locator(".gnote.place", has_text="On the layout").count() and more.count() and more.first.get_attribute("aria-expanded") != "true":
                more.first.click(); page.wait_for_timeout(300)
            done = nav.locator(".gnote.place", has_text="On the layout")
            return done.first.inner_text() if done.count() else (note.first.inner_text() if note.count() else "")
        check("placed: the summary under the data set", wait_for(lambda: "fitted to the layout" in placed_text(), 120))
        print("    ", placed_text())
        P = placements()
        snapped = [i for i in P if P[i].get("method") == "snapped"]
        check(f"most images fitted to the modules ({len(snapped)} of {len(IMAGES)})", len(snapped) >= len(IMAGES) - 3)
        worst = max(err(P[i], TRUTH[i]) for i in snapped) if snapped else 99
        check(f"each where it really is (worst {worst:.2f} m; GPS alone was 1.2 m and more out)", worst < 0.3)
        check("every image records the layout and version it was placed on", all(P[i].get("layoutId") == LAYOUT_ID and P[i].get("version") == 1 for i in P))
        pl = doc(FOLDER).get("placement", {})
        m = (pl.get("flights") or [{}])[0].get("model") or {}
        check(f"the data set keeps the flight's correction ({m.get('x', 0):+.2f}, {m.get('y', 0):+.2f} m)",
              abs(m.get("x", 0) + 1.2) < 0.3 and abs(m.get("y", 0) - 0.6) < 0.3 and pl.get("byName"))
        page.screenshot(path="/out/place-1-placed.png")

        print("The layout over an image")
        # the line over row 5, its centre over modules (not the road between the two blocks, y 41 to 48 m)
        middle = [i for i in snapped if abs(TRUTH[i]["x"] - 40.0) < 0.01 and (12 < TRUTH[i]["y"] < 39 or 50 < TRUTH[i]["y"] < 76)]
        target = sorted(middle, key=lambda i: P[i].get("confidence") != "high")[0]
        nav.locator(".nav__item", has_text=f"{target}_T").locator(".nav__open").click()
        bar = page.locator("app-layout-bar .lb")
        check("the image opens", wait_for(lambda: target in page.locator(".rw__side").inner_text(), 15))
        check("the layout bar says how the image was placed", wait_for(lambda: bar.count() == 1 and "Fitted to the modules" in bar.inner_text(), 30))
        print("    ", bar.inner_text().replace("\n", " | "))
        stage = page.locator(".iv__stage")
        page.wait_for_timeout(2500)
        box = stage.bounding_box()
        cx, cy = box["x"] + box["width"] / 2, box["y"] + box["height"] / 2
        ro = page.locator(".iv__readout")
        # the image centre is over row 5 (x = 40 m): the module there is B1-R05-M.. or B2-R05-M.. (the centre itself
        # can be on the frame between two modules: points along the row around it too)
        said = []
        for dy in (0, -12, 12):
            page.mouse.move(cx, cy + dy); page.mouse.move(cx + 1, cy + dy + 1); page.wait_for_timeout(400)
            said.append(ro.inner_text() if ro.is_visible() else "none")
        check(f"the module under the pointer ({said})", any(re.search(r"B[12]-R05-M\d\d", t) for t in said))
        for _ in range(4):
            page.mouse.wheel(0, -300); page.wait_for_timeout(150)
        page.wait_for_timeout(500)
        page.screenshot(path="/out/place-2-overlay.png")
        page.locator(".iv__zoom button[aria-label='Fit image to view']").click(); page.wait_for_timeout(500)

        print("Adjusting by hand, with a visual image over the thermal one")
        # a visual image placed just where the thermal one is: Review draws its outline over the thermal image (above the
        # layout), which once took the drag and opened the side-by-side view instead of moving the layout
        put(VFOLDER, {"name": "Block A visual (e2e)", "kind": "dataset", "dataType": "rgb", "pairedWith": FOLDER, "createdAt": now()})
        # partly over it (a visual image fully over the thermal one has no outline drawn): its edge crosses the thermal image
        tl = doc(f"images/{target}").get("layout") or {}
        vis_pose = {**tl, "x": tl.get("x", 0) + 0.4 * tl.get("w", 0) * tl.get("gsd", 0)}
        put(f"images/{VIS}", {"projectId": PROJECT, "folderPath": VFOLDER, "fileName": f"{target}_V.jpg", "fileUrl": demo["fileUrl"], "mediumFileUrl": demo["mediumFileUrl"],
                              "thumbFileUrl": demo["thumbFileUrl"], "mediumFileSize": {"width": W * 4, "height": H * 4}, "deleted": False,
                              "layout": vis_pose, "metaData": {"DateTimeOriginal": "2026:07:02 10:00:00"}})
        put(f"evidence/images_{VIS}", {"projectId": PROJECT, "assetId": ASSET, "domain": ORG, "kind": "image", "title": f"{target}_V.jpg", "folderPath": VFOLDER,
                                       "source": {"collection": "images", "id": VIS}, "fileUrl": demo["fileUrl"], "thumbUrl": demo["thumbFileUrl"], "tagIds": []})
        page.reload(wait_until="load")
        page.wait_for_selector(".nav__item", timeout=60000)
        nav.locator(".nav__item", has_text=f"{target}_T").locator(".nav__open").click()
        check("the visual image is seen over the thermal one", wait_for(lambda: page.locator(".rw-cover__item").count() >= 1, 30))
        page.wait_for_timeout(2500)
        page.locator(".iv__zoom button[aria-label='Fit image to view']").first.click(); page.wait_for_timeout(500)
        # a drag that starts on the visual image's outline pans the thermal image (the outline once took the press: the
        # image could not be moved where outlines cross it); a click on the outline still opens the side-by-side view
        on_edge = page.evaluate("""() => { const st = window.Konva.stages[0], r = st.container().getBoundingClientRect();
            const l = st.find(n => (n.id() || '').startsWith('vov:'))[0]; if (!l) return null;
            const p = l.points(), t = l.getAbsoluteTransform();
            const a = t.point({x: p[0], y: p[1]}), b = t.point({x: p[2], y: p[3]});
            return [r.left + (a.x + b.x) / 2, r.top + (a.y + b.y) / 2]; }""")
        layer_x = lambda: page.evaluate("() => window.Konva.stages[0].getLayers()[0].x()")
        if on_edge:
            x0 = layer_x()
            page.mouse.move(*on_edge); page.mouse.down(); page.mouse.move(on_edge[0] + 30, on_edge[1], steps=4); page.mouse.move(on_edge[0] + 60, on_edge[1], steps=4); page.mouse.up()
            page.wait_for_timeout(300)
            # the pan starts once the pointer has moved a few pixels from the press
            check(f"a drag from the visual image's outline pans the thermal image ({layer_x() - x0:.0f} px of 60), opens nothing",
                  50 <= layer_x() - x0 <= 61 and page.locator(".pair.side").count() == 0 and target in page.locator(".rw__side").inner_text())
            page.locator(".iv__zoom button[aria-label='Fit image to view']").first.click(); page.wait_for_timeout(500)
            # a click on it still opens that visual image (it isn't the thermal one's twin: no side-by-side)
            page.mouse.click(*on_edge); page.wait_for_timeout(500)
            check("a click on the outline still opens that visual image", wait_for(lambda: f"{target}_V" in page.locator(".rw__side").inner_text(), 10))
            nav.locator(".nav__item", has_text=f"{target}_T").locator(".nav__open").click()
            wait_for(lambda: f"{target}_T" in page.locator(".rw__side").inner_text(), 15)
            page.wait_for_timeout(1500)
            page.locator(".iv__zoom button[aria-label='Fit image to view']").first.click(); page.wait_for_timeout(500)
        else:
            check("the visual image's outline is drawn over the thermal one", False)
        bar.get_by_role("button", name="Adjust").click()
        check("adjusting: drag and turn controls", bar.get_by_role("button", name="Save position").count() == 1 and bar.locator("button[aria-label^='Turn']").count() == 2)
        page.screenshot(path="/out/place-2b-visual-over.png")
        page.mouse.move(cx, cy); page.mouse.down(); page.mouse.move(cx + 20, cy, steps=4); page.mouse.move(cx + 40, cy, steps=4); page.mouse.up()
        page.wait_for_timeout(300)
        check("the drag moved the layout, not opened the side-by-side view", page.locator(".pair.side").count() == 0)
        # presses across the image while lining the layout up (the visual image's edge among them) open nothing
        for x in range(int(box["x"] + 10), int(box["x"] + box["width"] - 10), 8):
            page.mouse.click(x, cy + 30)
            if page.locator(".pair.side").count() or not bar.get_by_role("button", name="Save position").count():
                break
        check("pressing anywhere while lining it up opens nothing (the visual image's edge too)",
              page.locator(".pair.side").count() == 0 and bar.get_by_role("button", name="Save position").count() == 1)
        bar.locator("button[aria-label='Turn the outlines clockwise']").click()
        before = P[target]
        bar.get_by_role("button", name="Save position").click()
        moved = wait_for(lambda: (lambda l: l if l.get("method") == "manual" else None)(doc(f"images/{target}").get("layout") or {}), 15) or {}
        shift = math.hypot(moved.get("x", 0) - before["x"], moved.get("y", 0) - before["y"]) if moved else 0
        check(f"saved as placed by hand ({shift:.2f} m moved, turned {moved.get('heading', 0) - before['heading']:+.1f}°)",
              moved.get("method") == "manual" and 0.2 < shift < 5 and abs(moved.get("heading", 0) - before["heading"] + 0.5) < 0.01 and moved.get("byName"))
        check("the automatic position is kept with it", (moved.get("auto") or {}).get("method") == before["method"])
        check("the bar says so", wait_for(lambda: "Placed by hand" in bar.inner_text(), 10))
        page.screenshot(path="/out/place-3-by-hand.png")

        print("Placing the data set again")
        nav.locator("[aria-label='Data set Block A flight (e2e)']").first.click()
        page.get_by_role("menuitem", name="Place on the plant layout").click()
        check("placed again", wait_for(lambda: "1 placed by hand" in placed_text(), 120))
        check("the image placed by hand keeps its position", (doc(f"images/{target}").get("layout") or {}).get("method") == "manual")

        print("Back to automatic")
        bar.get_by_role("button", name="Back to automatic").click()
        back = wait_for(lambda: (lambda l: l if l.get("method") != "manual" else None)(doc(f"images/{target}").get("layout") or {}), 15) or {}
        check("the automatic position is back", back.get("method") == before["method"] and abs(back.get("x", 0) - before["x"]) < 1e-6)

        print("Hiding the layout")
        bar.locator("label.show input").uncheck(); page.wait_for_timeout(400)
        page.mouse.move(cx, cy); page.mouse.move(cx + 1, cy + 1); page.wait_for_timeout(300)
        check("hidden: no module under the pointer", not ro.is_visible() or "R05" not in ro.inner_text())
        bar.locator("label.show input").check()
        check("no page errors", not errors)
        if errors: print("    ", errors[:3])
    except Exception:
        page.screenshot(path="/out/place-failed.png", full_page=True)
        print("    list:", nav.locator(".nav__item").all_inner_texts()[:6] if nav.count() else None)
        raise
    finally:
        b.close()
        time.sleep(3)     # (the jobs' last writes)
        for im in IMAGES:
            iid = im["id"]
            db.delete("images", iid)
            s3_delete(f"thermal/{iid}.i16")
        db.delete("images", VIS)
        db.delete("evidence", f"images_{VIS}")
        for path in (FOLDER, VFOLDER, f"plant_layouts/{LAYOUT_ID}", f"assets/{ASSET}"):
            delete_at(db, path)
        remove_inspection(db, PROJECT)
        s3_delete(LAYOUT_PATH)

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
sys.exit(0 if all(results) else 1)
