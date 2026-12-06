"""PV plant layouts (phase C1): a made-up solar asset with nadir drone images over a made-up plant; its layout DXF
(services/plant-layout/tests/make_plant.py) uploaded from References → 2D → Plant layout, read (modules, rows,
stations, units, labels, where it is from the images' GPS), checked and changed (row labels as names), confirmed and
shown as a plan that names modules on hover; then replaced by the same plant in local coordinates, placed with two
control points; and a DWG renamed .dxf refused with a clear reason.

On the new stack (Keycloak sign-in, the API on Postgres, the drawing uploaded through the API's signed link to the
S3 store and read by the plant-layout service). Signs in as tester@example.com (owner); removes everything it
makes. Screenshots go to /out.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v "$PWD/services/plant-layout/tests:/plant:ro" -v $HOME/bakeoff-data/shots/api:/out \\
      mcr.microsoft.com/playwright/python:v1.49.0-noble \\
      bash -c "pip install -q playwright==1.49.0 requests boto3 'psycopg[binary]==3.2.3' ezdxf==1.3.4 pyproj==3.7.1 && python /smoke/plant_layout_smoke.py"
"""
import json, re, sys, time
from datetime import datetime, timezone

sys.path.insert(0, "/plant")
from make_plant import ORIGIN_L93, make, make_kmz  # noqa: E402
from playwright.sync_api import sync_playwright  # noqa: E402
from pyproj import Transformer  # noqa: E402
sys.path.insert(0, "/smoke")
from stack import PEOPLE, Records, browser_sign_in, delete_at, put_at, s3_delete_prefix  # noqa: E402

APP = "http://localhost:4200"; ORG = "example.com"; ASSET = "e2e-plant"; PROJECT = "e2e-plant-flight"
db = Records()
results = []
to_ll = Transformer.from_crs(2154, 4326, always_xy=True)


def check(what, ok):
    results.append(bool(ok))
    print(("  PASS  " if ok else "  FAIL  ") + what)


def j(v):
    """Datetimes as the records keep them ({"$time": ISO})."""
    if isinstance(v, datetime): return {"$time": v.strftime("%Y-%m-%dT%H:%M:%S.000Z")}
    if isinstance(v, list): return [j(x) for x in v]
    if isinstance(v, dict): return {k: j(x) for k, x in v.items()}
    return v


def put(path, data):
    put_at(db, path, j(data))


def query(kind, field, value):
    return [{"id": i, **d} for i, d in db.where(kind, field, value)]


def layouts():
    return query("plant_layouts", "assetId", ASSET)


def wait_for(fn, seconds=30):
    end = time.time() + seconds
    while time.time() < end:
        try:
            if fn():
                return True
        except Exception:
            pass
        time.sleep(0.5)
    return False


owner = PEOPLE["tester@example.com"]
demo_asset = db.get("assets", "demo-turbine-b07") or {}
put(f"assets/{ASSET}", {"assetName": "Solar block E2E", "assetClass": "solar-block", "assetType": "solar", "domain": ORG,
                        "companyId": demo_asset.get("companyId"), "siteId": demo_asset.get("siteId"), "createdBy": owner, "users": [owner],
                        "deleted": False, "createdTime": datetime.now(timezone.utc)})
put(f"projects/{PROJECT}", {"name": "Block flight (e2e)", "assetId": ASSET, "domain": ORG, "projectType": "thermal", "inspectionDate": "2026-06-01",
                            "createdBy": owner, "deleted": False, "people": {owner: {"role": "owner", "readonly": False}}})
# nadir images over the plant (made-up positions along the middle of station 1, 40 m up)
for i in range(6):
    lon, lat = to_ll.transform(ORIGIN_L93[0] + 10 + i * 4, ORIGIN_L93[1] + 30 + i * 8)
    put(f"images/e2e-plant-img{i}", {"projectId": PROJECT, "fileName": f"DJI_E2E_{i:04d}_T.JPG", "deleted": False,
                                     "metaData": {"GPSLatitude": f"{lat:.7f}", "GPSLongitude": f"{lon:.7f}", "GimbalPitchDegree": "-90",
                                                  "GimbalYawDegree": "+0.0", "RelativeAltitude": "+40.0", "FocalLength": "13.5 mm",
                                                  "FocalLengthIn35mmFormat": "58 mm", "ExifImageWidth": "640", "ExifImageHeight": "512"}})
make("/tmp/plant.dxf", labels="text")
make("/tmp/plant-local.dxf", local=True, hint="")
make("/tmp/plant-plain.dxf", plain=True, labels="text")
make_kmz("/tmp/plant-plain.dxf", "/tmp/plant.kmz")
with open("/tmp/fake.dxf", "wb") as f:
    f.write(b"AC1024" + bytes(2000))

with sync_playwright() as p:
    b = p.chromium.launch()
    page = b.new_page(viewport={"width": 1500, "height": 1000})
    errors = []; page.on("pageerror", lambda e: errors.append(str(e)[:200]))
    try:
        browser_sign_in(page, "tester@example.com")

        print("Uploading")
        page.goto(f"{APP}/dashboard/assets/{ASSET}/models", wait_until="load")
        pl = page.locator("app-plant-layout")
        check("a solar block opens on its plant layout", wait_for(lambda: pl.count() == 1 and page.get_by_role("tab", name="Plant layout").get_attribute("aria-selected") == "true", 30))
        card = pl.locator(".upload")
        check("the upload card explains DXF, naming, labels and location", "DXF" in card.inner_text() and "labels" in card.inner_text() and "control points" in card.inner_text())
        page.screenshot(path="/out/layout-1-upload.png")
        pl.locator("input[type=file]").set_input_files("/tmp/plant.dxf")
        totals = pl.locator(".totals")
        check("read: modules, rows and stations", wait_for(lambda: "864 modules · 36 rows · 3 stations" in totals.inner_text(), 90))
        side = pl.locator(".side")
        txt = side.inner_text()
        check("units from the drawing and the module size first", "metres (from the drawing)" in txt and "2.00 × 1.00 m" in txt)
        check("placed by Lambert-93, worked out, over the images", "Placed by RGF93 v1 / Lambert-93 (worked out)" in txt and "6 of 6 image positions are over it" in txt)
        check("stations from the layers", "Stations from the module layers: ST 1, ST 2, ST 3" in txt)
        check("row labels in the drawing offered", "Name rows from the drawing's labels: 36 of 36 rows" in txt.replace("’", "'"))
        check("named by position", "ST1-T001-M01" in txt)
        check("image footprints on the plan", wait_for(lambda: pl.locator(".legend").count() == 1 and "Image footprints (6)" in pl.locator(".legend").inner_text(), 10))
        page.screenshot(path="/out/layout-2-review.png")

        print("Changing and confirming")
        side.locator("label.opt", has_text="Name rows from the drawing").locator("input").check()
        confirm = pl.get_by_role("button", name="Confirm layout")
        check("confirming waits for changes to be applied", confirm.is_disabled())
        pl.get_by_role("button", name="Apply changes").click()
        check("rows named from the drawing's labels", wait_for(lambda: "ST1.R01N-M01" in side.inner_text(), 60))
        check("confirm available again", wait_for(lambda: confirm.is_enabled(), 10))
        confirm.click()
        head = pl.locator(".head")
        check("confirmed: the plan with its summary", wait_for(lambda: "864 modules · 36 rows · 3 stations · EPSG:2154 · version 1" in head.inner_text(), 30))
        lay = [l for l in layouts() if l["status"] == "ready"]
        check("the layout record: ready, version file, geo", lay and lay[0]["layoutPath"].endswith("/v1.json") and lay[0]["current"]["geo"]["crs"] == "EPSG:2154")

        print("Names for reports and tags")
        pn = page.locator("app-plant-naming")
        check("built on confirming: the stations and tables, the EXOSUN rule", wait_for(lambda: pn.count() == 1 and "3 stations" in pn.inner_text()
              and "36 tables" in pn.inner_text() and "E and O" in pn.inner_text(), 60))
        sheet = "/tmp/e2e-strings.csv"
        open(sheet, "w").write("Table plan,Suiveur,Côté,N° table\nST1.R01N,TR01,E,1\nNOPE.R99,TR99,O,1\n")
        pn.locator("input[type=file]").set_input_files(sheet); page.wait_for_timeout(1000)
        guessed = pn.locator("select[aria-label='D · Tracker']").evaluate("s => s.options[s.selectedIndex].text")
        check(f"a customer's spreadsheet read, its columns guessed from French headings (tracker: {guessed})", guessed == "Suiveur"
              and pn.locator("select[aria-label='Table (as named on the drawing)']").evaluate("s => s.options[s.selectedIndex].text") == "Table plan")
        pn.get_by_role("button", name=re.compile("Import 2 lines")).click()
        check("imported: matched by the drawing's table names, one not found", wait_for(lambda: "1 of 2 lines matched" in pn.inner_text()
              and "NOPE.R99" in pn.inner_text() and "1 tracker" in pn.inner_text(), 60))
        tags = [d.get("plant") for d in query("asset_tags", "assetId", ASSET)]
        check(f"the asset's tags: stations, the tracker, tables ({len(tags)})", sum(1 for t in tags if t and t.get("level") == "tracker") == 1
              and sum(1 for t in tags if t and t.get("level") == "table") == 36)

        print("The asset's tag tree")
        page.goto(f"{APP}/dashboard/assets/{ASSET}/tags", wait_until="load"); page.wait_for_selector(".tags-list .tag-row", timeout=60000); page.wait_for_timeout(2000)
        trows = page.locator(".tags-list .tag-row")
        names = [t.split("\n")[-1] for t in trows.all_inner_texts()]
        check(f"the plant's tags folded: its stations first ({trows.count()} rows)", trows.count() == 3 and all("▸" in t for t in trows.all_inner_texts()))
        trows.first.locator(".caret").click(); page.wait_for_timeout(800)
        check(f"a station opens on its tables, the tracker among them ({trows.count()} rows)", trows.count() > 3
              and page.locator(".tags-list .tag-row", has_text="TR01").count() == 1)
        table = page.locator(".tags-list .tag-row:not(.virtual)", has_text="ST1.R02N").first
        table.locator(".caret").click()
        virtual = page.locator(".tags-list .tag-row.virtual")
        check(f"a table opens on its modules, from the layout ({virtual.count()})", wait_for(lambda: virtual.count() >= 2, 30)
              and virtual.first.locator(".name").inner_text().strip().startswith("ST1.R02N"))
        mod = virtual.first.locator(".name").inner_text().strip()
        page.fill(".tag-search", mod); page.wait_for_timeout(800)
        check(f"a module found by its name, under its table ({mod})", virtual.count() == 1 and mod == virtual.first.locator(".name").inner_text().strip())
        page.screenshot(path="/out/layout-tags-tree.png")
        virtual.first.click()
        check("and opens on the plant map, its card", wait_for(lambda: "/plant-map" in page.url and page.locator("app-module-card h3").count() == 1
                                                               and mod in page.locator("app-module-card h3").inner_text(), 60))
        page.goto(f"{APP}/dashboard/assets/{ASSET}/models", wait_until="load"); page.wait_for_selector("app-plant-layout", timeout=60000)
        page.wait_for_timeout(2000)
        canvas = pl.locator("app-plant-plan canvas")
        box = canvas.bounding_box()
        tip = pl.locator(".tip")
        found = False
        for gy in range(10, int(box["height"]) - 10, 6):
            for gx in range(10, int(box["width"]) - 10, 6):
                page.mouse.move(box["x"] + gx, box["y"] + gy)
                if tip.count():
                    found = True
                    break
            if found:
                break
        check(f"hovering a module names it ({tip.inner_text().splitlines()[0] if found else '-'})", found and re.match(r"ST\d\.R\d\d[NS]-M\d\d", tip.inner_text()))
        page.mouse.click(box["x"] + gx, box["y"] + gy)
        check("clicking selects it", wait_for(lambda: pl.locator(".sel").count() == 1, 5))
        page.screenshot(path="/out/layout-3-plan.png")

        print("Changing names (C2)")
        draft = lambda: page.evaluate("() => ng.getComponent(document.querySelector('app-plant-layout')).draft.modules.map(m => m[0])")
        pl.get_by_role("button", name="Change names").click()
        check("a draft to review, the confirmed version still in use", wait_for(lambda: "version 1 stays in use until you confirm" in pl.inner_text(), 60))
        side = pl.locator(".side")
        side.locator("select[aria-label='Rows east-west']").select_option("e-w")
        side.locator("label.field", has_text="Strings of").locator("input").fill("12")
        side.locator("input[name=pattern]").fill("{station}-T{row:03}-S{string}-M{smodule:02}")
        side.locator("label.opt", has_text="Name rows from the drawing").locator("input").uncheck()
        pl.get_by_role("button", name="Apply changes").click()
        check("numbering, strings and a string pattern applied", wait_for(lambda: "72 strings" in side.inner_text() and "-S1-M01" in side.inner_text(), 60))
        east = lambda: page.evaluate("""() => { const f = ng.getComponent(document.querySelector('app-plant-layout')).draft;
          const st1 = f.modules.filter(m => f.rows[m[1]][1] === 0); const first = f.modules.find(m => m[0] === 'ST1-T001-S1-M01');
          return !!first && Math.abs(first[3] - Math.max(...st1.map(m => m[3]))) < 0.01; }""")
        check("east to west: row 1 is now in the eastern column", wait_for(east, 20) and "ST1-T001-S2-M12" in draft() and "ST1-T001-S2-M13" not in draft())
        pl.get_by_role("button", name="Select").click()
        cv = pl.locator("app-plant-plan canvas"); cb = cv.bounding_box()
        mod0 = page.evaluate("""() => { const c = ng.getComponent(document.querySelector('app-plant-plan'));
          const i = c.file.modules.findIndex(m => m[0] === 'ST2-T005-S1-M03'); const m = c.file.modules[i];
          return [c.sx(m[3]), c.sy(m[4])]; }""")
        page.mouse.click(cb["x"] + mod0[0], cb["y"] + mod0[1])
        sel = pl.locator(".selpanel")
        check("clicking a module in Select mode selects it", wait_for(lambda: sel.count() == 1 and "1 module in 1 row selected" in sel.inner_text(), 10))
        sel.locator("input[aria-label='Module name']").fill("INV-07-100")
        sel.get_by_role("button", name="Name", exact=True).last.click()
        ends = page.evaluate("""() => { const c = ng.getComponent(document.querySelector('app-plant-plan'));
          return ['ST1-T003-S1-M01', 'ST1-T003-S1-M06'].map(id => { const m = c.file.modules.find(x => x[0] === id); return [c.sx(m[3]), c.sy(m[4])]; }); }""")
        x0, x1 = min(e[0] for e in ends) - 3, max(e[0] for e in ends) + 3
        y0, y1 = min(e[1] for e in ends) - 2, max(e[1] for e in ends) + 2
        page.mouse.move(cb["x"] + x0, cb["y"] + y0)
        page.mouse.down(); page.mouse.move(cb["x"] + x1, cb["y"] + y1, steps=6); page.mouse.up()
        check("a box selects several modules", wait_for(lambda: sel.count() == 1 and "modules in" in sel.inner_text(), 10))
        sel.get_by_role("button", name="Make a string").click()
        with open("/tmp/ids.csv", "w") as f:
            f.write("current_id,new_id\nST3-T012-S2-M12,LAST-ONE\nST3-T012-S2-M11,LAST-TWO\nNOT-A-MODULE,X\n")
        side.locator(".import input[type=file]").set_input_files("/tmp/ids.csv")
        check("a CSV of IDs read, one not found", wait_for(lambda: "2 IDs to apply; 1 current IDs not found (NOT-A-MODULE)" in side.inner_text(), 10))
        edits = side.locator(".edit")
        check("the changes by hand listed", edits.count() == 3 and "Module named INV-07-100, its row carrying on from it" in edits.nth(0).inner_text()
              and "String of" in edits.nth(1).inner_text() and "IDs from a list (2)" in edits.nth(2).inner_text())
        pl.get_by_role("button", name="Apply changes").click()
        check("applied: the module named, its row carrying on", wait_for(lambda: "INV-07-100" in draft() and "INV-07-110" in draft(), 60))
        check("and the listed IDs", "LAST-ONE" in draft() and "LAST-TWO" in draft())
        edits.nth(1).get_by_role("button", name="Remove").click()
        pl.get_by_role("button", name="Apply changes").click()
        check("removing a change", wait_for(lambda: side.locator(".edit").count() == 2, 60))
        page.screenshot(path="/out/layout-3b-names.png")
        pl.get_by_role("button", name="Confirm as version 2").click()
        check("confirmed as version 2", wait_for(lambda: "version 2" in pl.locator(".head").inner_text() and "EPSG:2154" in pl.locator(".head").inner_text(), 30))
        rec = [l for l in layouts() if l["status"] == "ready"][0]
        check("the record: version 2, its file, its settings", rec["version"] == 2 and rec["layoutPath"].endswith("/v2.json") and rec["current"]["settings"]["strings"]["size"] == 12)
        pl.get_by_role("button", name="Change names").click()
        wait_for(lambda: "Discard changes" in pl.inner_text(), 60)
        pl.get_by_role("button", name="Discard changes").click()
        check("discarding goes back to version 2", wait_for(lambda: "version 2" in pl.locator(".head").inner_text() and pl.locator(".side").count() == 0, 30))

        print("Replacing with a local drawing, placed by control points")
        pl.get_by_role("button", name="Replace").click()
        pl.locator("input[type=file]").set_input_files("/tmp/plant-local.dxf")
        check("read again", wait_for(lambda: "864 modules · 36 rows" in totals.inner_text() and "Check the layout" in pl.inner_text(), 90))
        txt = side.inner_text()
        check("not placed: local coordinates", "Not placed yet" in txt and not pl.locator("input[name=geo][value^='EPSG']").count())
        check("can't confirm before it is placed", confirm.is_disabled())
        side.locator("label.opt", has_text="Local coordinates").locator("input").check()
        cv = pl.locator("app-plant-plan canvas"); cbox = cv.bounding_box()
        for i, (fx, fy) in enumerate(((0.2, 0.3), (0.8, 0.7))):
            side.get_by_role("button", name=f"Pick point {i + 1}").click()
            page.mouse.click(cbox["x"] + cbox["width"] * fx, cbox["y"] + cbox["height"] * fy)
        pts = page.evaluate("() => ng.getComponent(document.querySelector('app-plant-layout')).points.map(p => [p.x, p.y])")
        for i, (x, y) in enumerate(pts):
            lon, lat = to_ll.transform(x + ORIGIN_L93[0], y + ORIGIN_L93[1])
            side.locator(".pt").nth(i).locator("input[placeholder=Latitude]").fill(f"{lat:.8f}")
            side.locator(".pt").nth(i).locator("input[placeholder=Longitude]").fill(f"{lon:.8f}")
        pl.get_by_role("button", name="Apply changes").click()
        check("placed by control points, over the images", wait_for(lambda: "Placed by control points" in side.inner_text() and "6 of 6 image positions are over it" in side.inner_text(), 60))
        check("the fit reported (scale about 1)", re.search(r"Fitted: scale 1\.00", side.inner_text()) is not None)
        page.screenshot(path="/out/layout-4-points.png")
        confirm.click()
        check("confirmed, replacing the first", wait_for(lambda: "placed by control points · version 1" in pl.locator(".head").inner_text(), 30)
              and wait_for(lambda: sorted(l["status"] for l in layouts()) == ["ready", "replaced"], 15))

        print("A DWG renamed .dxf")
        pl.get_by_role("button", name="Replace").click()
        pl.locator("input[type=file]").set_input_files("/tmp/fake.dxf")
        err = pl.locator(".error")
        check("refused with the reason", wait_for(lambda: err.count() == 1 and "This is a DWG file: export it from your CAD tool as DXF" in err.inner_text(), 60))
        check("and the confirmed layout is still the current one", [l["status"] for l in layouts()].count("ready") == 1)
        page.screenshot(path="/out/layout-5-dwg.png")

        print("A map file (KMZ)")
        pl.get_by_role("button", name="Upload another file").click()      # after the refused DWG
        check("the upload takes map files too", "KMZ" in pl.locator(".upload").inner_text() and ".kmz" in (pl.locator("input[type=file]").get_attribute("accept") or ""))
        pl.locator("input[type=file]").set_input_files("/tmp/plant.kmz")
        totals = pl.locator(".totals")
        check("read from the KMZ: the same modules, rows and stations", wait_for(lambda: "864 modules · 36 rows · 3 stations" in totals.inner_text(), 90))
        txt = pl.locator(".side").inner_text()
        check(f"placed in its own UTM zone, over the images", "UTM zone 31N" in txt and "6 of 6 image positions are over it" in txt)
        page.screenshot(path="/out/layout-6-kmz.png")
        check("no errors", not errors)
    except Exception:
        page.screenshot(path="/out/layout-failed.png", full_page=True)
        raise
    finally:
        print("errors:", errors[:5])
        b.close()
        for l in layouts():
            s3_delete_prefix(f"plant-layouts/{l['id']}/")
            db.delete("plant_layouts", l["id"])
        for i in range(6):
            db.delete("images", f"e2e-plant-img{i}")
        for kind in ("evidence", "annotations", "datasets", "audit"):
            for d in query(kind, "projectId", PROJECT): db.delete(kind, d["id"])
        for d in query("asset_tags", "assetId", ASSET): db.delete("asset_tags", d["id"])
        for path in (f"projects/{PROJECT}", f"assets/{ASSET}"):
            delete_at(db, path)

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if results and all(results) else "FAIL")
