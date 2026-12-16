"""Thermal in the review workspace (phase 4): a thermal inspection's image with a temperature map (made up here:
background about 25 °C, one spot at 70 °C, one at 40 °C), scanned against the limits (the inspection's normal range,
then a tag's own limit), hotspots confirmed or marked wrong, the palette and scale, the temperature under the
pointer, a hotspot drawn by hand with its temperatures, capture conditions on the data set, the camera list and the
profile's thermal limits.

Reading real camera files (DJI R-JPEG, FLIR, radiometric TIFF) is the thermal service's part: it needs the service
running and a sample image (dev/smoke/thermal_smoke.py). Here the map is written directly in the stored format.

On the new stack (Keycloak sign-in, the API on Postgres, the jobs worker scanning the map with the thermal service,
which reads it from the S3 store). Needs the demo data. Signs in as tester@example.com (owner); removes everything it makes.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \
      mcr.microsoft.com/playwright/python:v1.49.0-noble \
      bash -c "pip install -q playwright==1.49.0 requests boto3 'psycopg[binary]==3.2.3' && python /smoke/thermal_review_smoke.py"
"""
import json, re, struct, time, random
from datetime import datetime, timezone
from playwright.sync_api import sync_playwright
from stack import PEOPLE, Records, browser_sign_in, delete_at, doc_at, put_at, record_of, s3_client, s3_put

APP = "http://localhost:4200"; ASSET = "demo-turbine-b07"; ORG = "example.com"; PROJECT = "e2e-thermal"; IMAGE = "e2e-ir1"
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


def put(path, data, mask=None):
    """A record written whole at its record path (stack.record_of), or only the masked fields."""
    if mask:
        db.merge(*record_of(path), j({k: data[k] for k in mask}))
    else:
        put_at(db, path, j(data))


def scan_findings():
    return query("findings", "imageId", IMAGE)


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


def open_details(group):
    """A data set's details (note, cameras, conditions) are folded behind its summary line (a85ea37): unfold them."""
    b = group.locator("xpath=..").locator("button.info")   # beside the group header, in the same item
    if b.count() and b.first.get_attribute("aria-expanded") != "true":
        b.first.click(); time.sleep(0.4)


def wait_for(fn, seconds=30):
    end = time.time() + seconds
    while time.time() < end:
        v = fn()
        if v: return v
        time.sleep(1)
    return fn()


# a made-up temperature map: 160 x 107, about 25 °C, a 70 °C spot and a 40 °C spot
W, H = 160, 107
random.seed(1)
temps = [25.0 + random.uniform(-0.6, 0.6) for _ in range(W * H)]
for y in range(40, 49):
    for x in range(100, 111): temps[y * W + x] = 70.0
for y in range(70, 76):
    for x in range(30, 37): temps[y * W + x] = 40.0
raw = struct.pack(f"<{W * H}h", *[round(t * 100) for t in temps])
owner_uid = PEOPLE["tester@example.com"]
demo = query("images", "projectId", "demo-demo-tur-2026")[0]
FOLDER = f"projects/{PROJECT}/folders/e2e-flight"

put(f"projects/{PROJECT}", {"name": "Thermal check (e2e)", "assetId": ASSET, "domain": ORG, "projectType": "thermal", "cameraType": "Radiometric TIFF",
                            "cameraModel": "Radiometric TIFF (any camera)", "maxTemperature": 60, "inspectionDate": "2026-07-01",
                            "people": {owner_uid: {"role": "owner", "readonly": False}}, "createdBy": owner_uid, "deleted": False})
db.put("tags", "e2e-thermal-classes", {"projectId": PROJECT, "tags": [
    {"id": "e2e-c1", "tag": "Corrosion", "status": "active", "sensitivity": True, "levels": [{"level": 1, "title": "Minor"}, {"level": 2, "title": "Moderate"}, {"level": 3, "title": "Severe"}]}]})
put(FOLDER, {"name": "Flight 1 (e2e)", "kind": "dataset", "createdAt": datetime.now(timezone.utc)})
s3_put(f"thermal/{IMAGE}.i16", raw)
put(f"images/{IMAGE}", {"projectId": PROJECT, "folderPath": FOLDER, "fileName": "IR_0001 (e2e).jpg", "fileUrl": demo["fileUrl"], "mediumFileUrl": demo["mediumFileUrl"],
                        "thumbFileUrl": demo["thumbFileUrl"], "mediumFileSize": {"width": 1280, "height": 856}, "createdAt": "2026-07-01T10:00:00Z", "deleted": False})
time.sleep(4)
put(f"images/{IMAGE}", {"thermal": {"mapPath": f"thermal/{IMAGE}.i16", "width": W, "height": H, "min": 24.4, "max": 70.0, "mean": 26.0, "median": 25.0,
                                    "reader": "tiff", "conditions": {}, "at": datetime.now(timezone.utc)}}, mask=["thermal"])

print("The scan")
first = wait_for(lambda: [f for f in scan_findings() if f.get("origin") == "thermal-scan"], 40)
check("one hotspot found against the inspection's normal range (60 °C)", len(first) == 1 and first[0].get("thermal", {}).get("limit", {}).get("source") == "inspection normal range")
f0 = first[0] if first else {}
check(f"its temperatures recorded (hottest {f0.get('thermal', {}).get('max')} °C, +{f0.get('thermal', {}).get('deltaT')} K)",
      f0.get("thermal", {}).get("max") == 70.0 and abs(f0.get("thermal", {}).get("deltaT", 0) - 45) < 1)
check("filed as Hotspot (added to the inspection) with severity from the difference", f0.get("defectClass") == "Hotspot" and f0.get("severity") == 3
      and any(c.get("tag") == "Hotspot" for c in doc("tags/e2e-thermal-classes").get("tags", [])))
g = f0.get("geometry", {}).get("points", [])
check("placed where the spot is (in the medium copy's pixels)", g and abs(float(g[0]) - 800) < 2 and abs(float(g[1]) - 40 * 856 / 107) < 3)
check("written into the annotation for the classic screens", wait_for(lambda: any(p.get("id") == f0.get("polygonId")
      for a in query("annotations", "imageId", IMAGE) for p in (a.get("thermalPolygons") or []))))

with sync_playwright() as p:
    b = p.chromium.launch()
    page = b.new_page(viewport={"width": 1440, "height": 1000})
    errors = []; page.on("pageerror", lambda e: errors.append(str(e)[:200]))
    try:
        browser_sign_in(page, "tester@example.com", settle=3000)

        print("Temperatures in the workspace")
        page.goto(f"{APP}/dashboard/projects/{PROJECT}/review?item=images_{IMAGE}", wait_until="load")
        page.wait_for_selector(".thermal-bar .legend", timeout=40000); page.wait_for_timeout(2500)
        bar = page.locator(".thermal-bar")
        check("palette with its scale (the image's coldest to hottest)", "70" in bar.locator(".legend").inner_text() and "24" in bar.locator(".legend").inner_text())
        check("the scan's result shown", "Scan found 1 hotspot (inspection normal range)" in bar.inner_text())
        box = page.locator("app-image-viewer .iv").bounding_box()
        seen = set()
        for i in range(12):
            page.mouse.move(box["x"] + box["width"] * (0.2 + 0.05 * i), box["y"] + box["height"] * 0.45); page.wait_for_timeout(60)
            el = page.locator(".iv__readout")
            if el.is_visible(): seen.add(el.inner_text())
        check(f"the temperature under the pointer ({sorted(seen)[:3]})", any("°C" in s for s in seen))
        labels_ok = page.locator(".item .frow", has_text="Hotspot").count() == 1
        check("the hotspot listed on the image", labels_ok)
        page.screenshot(path="/out/thermal-1-image.png")

        print("Confirm or reject")
        page.locator(".item .frow", has_text="Hotspot").click(); page.wait_for_timeout(1500)
        panel = page.locator("app-finding-panel")
        check("panel: found by the scan, with the limit", "Found by the thermal scan" in panel.inner_text() and "hotter than 60 °C" in panel.inner_text())
        check("panel: its temperatures against the median (only the spot's pixels)", "70 °C · mean 70 °C" in panel.inner_text()
              and "+45 K against the image's median" in panel.inner_text())
        page.screenshot(path="/out/thermal-2-hotspot.png")

        print("A tag's own limit")
        db.put("asset_tags", "e2e-string-4", {"assetId": ASSET, "domain": ORG, "name": "String 4 (e2e)", "nameKey": "string 4 (e2e)", "kind": "component",
                                              "source": "manual", "placements": [], "thermal": {"maxTemp": 35.0, "maxDeltaT": None}})
        put(f"evidence/images_{IMAGE}", {"manualTagIds": ["e2e-string-4"]}, mask=["manualTagIds"])
        wait_for(lambda: "e2e-string-4" in doc(f"evidence/images_{IMAGE}").get("tagIds", []), 20)   # the image is at the tag
        page.keyboard.press("Escape"); page.wait_for_timeout(500)
        page.locator(".thermal-bar").get_by_role("button", name="Scan again").click()
        both = wait_for(lambda: (lambda l: l if len(l) == 2 else None)([f for f in scan_findings() if f.get("origin") == "thermal-scan"]), 30)
        check("scanned again: the tag's 35 °C limit also finds the 40 °C spot", both and all(f["thermal"]["limit"]["source"] == "tag String 4 (e2e)" for f in both))
        page.wait_for_timeout(2000)
        page.locator(".item .frow", has_text="Hotspot").first.click(); page.wait_for_timeout(1200)
        page.locator("app-finding-panel").get_by_role("button", name="Correct").click(); page.wait_for_timeout(1500)
        page.keyboard.press("Escape"); page.wait_for_timeout(400)
        page.locator(".item .frow", has_text="Hotspot").nth(1).click(); page.wait_for_timeout(1200)
        page.locator("app-finding-panel").get_by_role("button", name="Wrong").click(); page.wait_for_timeout(500)
        page.locator("app-finding-panel .fp__reason", has_text="Reflection or glare").click(); page.wait_for_timeout(2500)   # it asks why (relearning: reject reasons)
        left = [f for f in scan_findings() if f.get("origin") == "thermal-scan"]
        fb = query("ai_feedback", "projectId", PROJECT)
        check(f"one confirmed, one marked wrong (kept as feedback, removed) ({[f.get('aiStatus') for f in left]}, feedback {[x.get('origin') for x in fb]})", len(left) == 1 and left[0].get("aiStatus") == "accepted"
              and len(fb) == 1 and fb[0].get("origin") == "thermal-scan" and fb[0].get("reason") == "reflection")
        page.locator(".thermal-bar").get_by_role("button", name="Scan again").click(); page.wait_for_timeout(5000)
        check("scanning again keeps the confirmed one and doesn't add it twice",
              len([f for f in scan_findings() if f.get("origin") == "thermal-scan" and f.get("aiStatus") == "accepted"]) == 1)

        print("A hotspot drawn by hand")
        page.keyboard.press("Escape"); page.keyboard.press("r")
        cx, cy = box["x"] + box["width"] / 2, box["y"] + box["height"] / 2
        page.mouse.move(cx - 40, cy - 30); page.mouse.down(); page.mouse.move(cx + 40, cy + 30, steps=5); page.mouse.up(); page.wait_for_timeout(3000)
        hand = [f for f in scan_findings() if f.get("origin") == "workspace"]
        check("filed as a thermal Hotspot with its temperature range", hand and hand[0].get("kind") == "thermal" and hand[0].get("defectClass") == "Hotspot"
              and hand[0].get("thermal", {}).get("min") is not None and hand[0]["thermal"]["max"] >= hand[0]["thermal"]["min"])
        check("its label shows the range", "°C" in page.locator(".item .frow, app-finding-panel").first.inner_text() or page.locator("app-finding-panel .fp__temps").count() == 1)
        opts = [o.strip() for o in page.locator("app-finding-panel #fp-class option").all_inner_texts()]
        check(f"marked as thermal, and only thermal classes offered on a thermal image ({opts})", hand and hand[0].get("method") == "thermal"
              and "Hotspot" in opts and "Corrosion" not in opts)

        print("Palette and scale")
        page.keyboard.press("Escape"); page.keyboard.press("Escape")
        bar.get_by_role("button", name="Grey").click(); page.wait_for_timeout(500)
        bar.locator(".fixed input").check(); page.wait_for_timeout(300)
        nums = bar.locator("input[type=number]")
        nums.nth(0).fill("20"); nums.nth(0).press("Tab"); nums.nth(1).fill("80"); nums.nth(1).press("Tab"); page.wait_for_timeout(600)
        leg = bar.locator(".legend").inner_text()
        check(f"a fixed scale for every image ({leg.strip()})", "20" in leg and "80" in leg)
        page.screenshot(path="/out/thermal-3-grey.png")

        print("Capture conditions")
        nav = page.locator("app-review-navigator")
        icon = nav.locator(".nav__group", has_text="Flight 1 (e2e)").locator(".dtype-icon").get_attribute("aria-label")
        check(f"a thermal inspection's data sets are marked Thermal ({icon})", icon == "Thermal")
        nav.locator(".nav__group", has_text="Flight 1 (e2e)").get_by_role("button", name=re.compile("^Data set")).click()
        page.get_by_role("menuitem", name="Name, source, type and note").click()
        nav.locator(".cond input[aria-label='Emissivity']").fill("0.95"); nav.locator(".cond input[aria-label='Distance m']").fill("5")
        nav.locator(".cond input[aria-label='Irradiance W/m²']").fill("850")
        nav.locator(".nav__edit").get_by_role("button", name="Save").click(); page.wait_for_timeout(1500)
        c = doc(FOLDER).get("conditions", {})
        check("kept on the data set", c.get("emissivity") == 0.95 and c.get("distance") == 5 and c.get("irradiance") == 850)
        open_details(nav.locator(".nav__group", has_text="Flight 1 (e2e)"))
        check("shown with it", "850 W/m² · ε 0.95 · 5 m away" in nav.inner_text())
        nav.locator(".nav__group", has_text="Flight 1 (e2e)").get_by_role("button", name=re.compile("^Data set")).click()
        before = {w["id"] for w in query("work", "projectId", PROJECT)}
        page.get_by_role("menuitem", name="Read temperatures again").click()
        # queued on the server (work/kinds.ts read-temperatures) and followed as a task in the top bar: it checked only
        # that the page said "read" somewhere, so it passed or failed by whatever else the page showed (full run 2026-12-05)
        queued = wait_for(lambda: [w for w in query("work", "projectId", PROJECT) if w["id"] not in before and w.get("type") == "read-temperatures" and w.get("subject") == FOLDER], 15)
        # the task's title is in the top bar's panel (shared/background-tasks), not on the page: open it and look there
        page.locator("app-background-tasks button.bt").wait_for(timeout=10000)
        page.locator("app-background-tasks button.bt").click()
        shown = wait_for(lambda: "Reading temperatures" in page.locator(".bt-panel").inner_text(), 10)
        page.keyboard.press("Escape"); page.wait_for_timeout(500)
        check(f"reading again: queued for the data set and followed as a task ({len(queued or [])} queued, {[w.get('status') for w in queued or []]}; task shown {bool(shown)})", queued and shown)

        print("Classes and the kind of data")
        put("findings/e2e-wrong-class", {"projectId": PROJECT, "assetId": ASSET, "domain": ORG, "imageId": IMAGE, "evidenceId": f"images_{IMAGE}",
                                         "defectClass": "Corrosion", "severity": 1, "kind": "thermal", "method": "thermal", "origin": "workspace", "status": "open",
                                         "geometry": {"shape": "rectangle", "points": [100, 100, 200, 100, 200, 160, 100, 160]}, "assetTagIds": [], "reviewStatus": "unreviewed"})
        chip = nav.locator(".nav__quick .warn")
        check("a visual class on a thermal image is flagged in the list", wait_for(lambda: chip.count() == 1 and "(1)" in chip.inner_text(), 15))
        chip.click(); page.wait_for_timeout(500)
        check("which shows only the items concerned", nav.locator(".nav__item").count() == 1 and nav.locator(f".nav__item[data-id='images_{IMAGE}']").count() == 1)
        chip.click()
        page.goto(f"{APP}/dashboard/projects/{PROJECT}/review?item=images_{IMAGE}&finding=e2e-wrong-class", wait_until="load")
        page.wait_for_selector("app-finding-panel", timeout=30000); page.wait_for_timeout(1500)
        warn = page.locator("app-finding-panel .mismatch")
        check("and its details say why", warn.count() == 1 and "Corrosion applies to visual" in warn.inner_text())
        RGB_FOLDER = f"projects/{PROJECT}/folders/e2e-rgb"
        put(RGB_FOLDER, {"name": "Wide camera (e2e)", "kind": "dataset", "dataType": "rgb", "createdAt": datetime.now(timezone.utc)})
        put("images/e2e-rgb1", {"projectId": PROJECT, "folderPath": RGB_FOLDER, "fileName": "W_0001 (e2e).jpg", "fileUrl": demo["fileUrl"], "mediumFileUrl": demo["mediumFileUrl"],
                                "thumbFileUrl": demo["thumbFileUrl"], "mediumFileSize": {"width": 1280, "height": 856}, "createdAt": "2026-07-01T10:01:00Z", "deleted": False})
        check("an RGB data set in the same inspection", wait_for(lambda: doc("evidence/images_e2e-rgb1").get("folderPath") == RGB_FOLDER, 20))
        page.goto(f"{APP}/dashboard/projects/{PROJECT}/review?item=images_e2e-rgb1", wait_until="load")
        page.wait_for_selector("app-image-viewer canvas", timeout=30000); page.wait_for_timeout(2500)
        vbox = page.locator("app-image-viewer").bounding_box()
        page.keyboard.press("r")
        vx, vy = vbox["x"] + vbox["width"] / 2, vbox["y"] + vbox["height"] / 2
        page.mouse.move(vx - 40, vy - 30); page.mouse.down(); page.mouse.move(vx + 40, vy + 30, steps=5); page.mouse.up(); page.wait_for_timeout(3000)
        rgb = [f for f in query("findings", "imageId", "e2e-rgb1")]
        rf = rgb[0] if rgb else {}
        opts = [o.strip() for o in page.locator("app-finding-panel #fp-class option").all_inner_texts()]
        check(f"drawing on an RGB image files a visual class, and only visual classes are offered ({opts})",
              rf.get("defectClass") == "Corrosion" and rf.get("method") == "visual" and "Corrosion" in opts and "Hotspot" not in opts)
        # since 1.0.3 the tab lists the inspection's methods' classes and any class with findings here (the visual
        # Corrosion just filed, once the inspection's summary counts it), the others on asking
        listed = []
        for _ in range(8):
            page.goto(f"{APP}/dashboard/projects/{PROJECT}/classes", wait_until="load"); page.wait_for_timeout(4000)
            listed = [r.locator("td").first.inner_text().split("\n")[0].strip() for r in page.locator("app-tags tbody tr").all()]
            if "Corrosion" in listed:
                break
        check(f"a class of another method is listed once it has findings here ({listed})", "Corrosion" in listed and "Hotspot" in listed)
        rows = {r.locator("td").first.inner_text().split("\n")[0].strip(): r.inner_text() for r in page.locator("app-tags tbody tr").all()}
        check(f"the classes say what they apply to ({ {k: v.split(chr(9))[1] if chr(9) in v else v for k, v in rows.items()} })",
              "Thermal" in rows.get("Hotspot", "") and "Visual" in rows.get("Corrosion", "") and "Thermal" not in rows.get("Corrosion", ""))

        print("Methods instead of a camera")
        page.goto(f"{APP}/dashboard/projects/{PROJECT}/details", wait_until="load"); page.wait_for_timeout(3000)
        boxes = page.locator(".methods mat-checkbox")
        on = [boxes.nth(i).inner_text().strip() for i in range(boxes.count()) if re.search(r"mat-(mdc-)?checkbox-checked", boxes.nth(i).get_attribute("class") or "")]
        check(f"an older thermal inspection shows the thermal method, and no camera is asked for ({on})",
              on == ["Thermal"] and page.locator("mat-select[name=cameraType]").count() == 0)
        check("the normal range in the thermal settings", page.locator("input[name=set-thermal-maxTemp]").input_value() == "60")
    except Exception:
        page.screenshot(path="/out/thermal-failed.png", full_page=True)
        raise
    finally:
        print("errors:", errors[:5])
        b.close()
        for f in query("findings", "projectId", PROJECT): remove("findings", f["id"])
        time.sleep(3)
        for coll in ("annotations", "ai_feedback", "evidence", "audit"):
            for d in query(coll, "projectId", PROJECT): remove(coll, d["id"])
        for w in query("work", "projectId", PROJECT):   # its finished jobs (one still queued goes with the next run)
            if w.get("status") in ("done", "failed", "cancelled"): remove("work", w["id"])
        for path in [f"images/{IMAGE}", "images/e2e-rgb1", f"projects/{PROJECT}/folders/e2e-rgb", FOLDER, "tags/e2e-thermal-classes", "asset_tags/e2e-string-4", f"projects/{PROJECT}"]:
            delete_at(db, path)
        s3_client().delete_object(Bucket="deepdive", Key=f"thermal/{IMAGE}.i16")

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if results and all(results) else "FAIL")
