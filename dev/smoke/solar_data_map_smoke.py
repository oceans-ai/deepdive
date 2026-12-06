"""A solar asset's Tags & data map and overview on its plant layout (frontend/src/app/models/plant-tags.ts,
workspace/asset-tags, asset-overview): a made-up plant of two stations, four tables each, a customer's spreadsheet
(made up) giving a tracker, a junction box and two strings; its structure and tags built by plantStructure. A finding
on a placed image gives its module its own tag. On the Tags & data map the plant layout is the asset's 2D drawing
(in the drawing menu as the plant layout), chosen first unless an image drawing is the baseline: the module with the finding coloured by its condition; a
station, tracker, table, string or module chosen in the list shows its modules (as many as the layout says); a
module picked on the plan selects its own tag, else its table's. Tags are placed on it by hand too: a point and an
area placed with the mouse become tags placed in layout metres (marked "On layout" in the list, the layout's own
"From layout"), shown on the plan and picked from it, and taken off it again. The asset's overview shows the same.

The plan is drawn on a canvas: the test reads what it shows from the page's component (Angular's dev mode ng
global), and picks modules through it.

On the new stack (Keycloak sign-in, the API on Postgres: POST /v1/layouts/:id/structure builds the structure; files in
S3; the jobs worker putting the finding on its module). Its own made-up solar asset, so other checks' plant layouts
don't get in the way. Signs in as tester@example.com (owner); removes everything it makes.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \\
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c \\
      "pip install -q playwright==1.49.0 requests boto3 'psycopg[binary]==3.2.3' && python /smoke/solar_data_map_smoke.py"
"""
import json, re, sys, time
from playwright.sync_api import sync_playwright
from stack import APP, PEOPLE, Records, api, delete_at, doc_at, now, open_signed_in, put_at, remove_inspection, s3_delete, s3_put, sign_in

db = Records()

ASSET = "e2e-solarmap-asset"; ORG = "example.com"; LAYOUT_ID = "e2e-solarmap-layout"; PROJECT = "e2e-solarmap"
LAYOUT_PATH = f"plant-layouts/{LAYOUT_ID}/v1.json"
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


def wait_for(fn, seconds=30):
    end = time.time() + seconds
    while time.time() < end:
        r = fn()
        if r: return r
        time.sleep(1)
    return fn()


def plant_tags():
    return {i: d for i, d in query("asset_tags", "assetId", ASSET) if d.get("source") == "plant"}


def plant_or_all():
    """The asset's tags (plain), whatever their source."""
    return [{**d, "id": i} for i, d in query("asset_tags", "assetId", ASSET)]


def cleanup():
    for path in ("findings/e2e-solarmap-f", "images/e2e-solarmap-img", f"plant_layouts/{LAYOUT_ID}", f"plant_layouts/{LAYOUT_ID}/annotations/labels"):
        delete_at(db, path)
    remove_inspection(db, PROJECT)
    for _ in range(2):
        time.sleep(3)
        for k, _t in query("asset_tags", "assetId", ASSET):
            db.delete("asset_tags", k)
    db.db.execute("delete from records where kind like 'plant%%' and data->>'assetId' = %s", (ASSET,))   # its structure, modules
    delete_at(db, f"assets/{ASSET}")
    for name in (LAYOUT_PATH, f"plant-layouts/{LAYOUT_ID}/import.json", f"plant-layouts/{LAYOUT_ID}/structure-v1.json"):
        s3_delete(name)


# the made-up plant: 2 stations, 4 tables each (one module wide, 10 modules north-south), as plant_structure_smoke.py
ORIGIN = [700000.0, 6600000.0]
rows, modules = [], []
for st in range(2):
    for t in range(4):
        x = 10.0 + 6.0 * t + 40.0 * st
        name = f"PDT{st + 1}-T{t + 1:03d}"
        rows.append([name, st, t + 1, x - 1.0, x + 1.0, 0.0, 10.5])
        for m in range(10):
            modules.append([f"{name}-M{m + 1:02d}", len(rows) - 1, m, x, 0.5 + 1.05 * m, -1])
LAYOUT = {"origin": ORIGIN, "angle": 0.0, "moduleSize": [2.0, 1.0], "stations": [{"key": "PDT1", "name": "PDT 1"}, {"key": "PDT2", "name": "PDT 2"}],
          "rows": rows, "modules": modules, "strings": [], "footprints": [], "geo": {"kind": "crs", "crs": "EPSG:2154"}}
SHEET = [{"table": f"PDT1-T00{t}", "tracker": "TR01", "side": "E" if t > 2 else "O", "number": 1 + (t + 1) % 2} for t in range(1, 5)] + [
         {"table": "PDT1-T003", "bj": "BJ04", "string": "S07", "moduleFrom": 1, "moduleTo": 5},
         {"table": "PDT1-T003", "bj": "BJ04", "string": "S08", "moduleFrom": 6, "moduleTo": 10}]
IDX = {m[0]: i for i, m in enumerate(modules)}

token = sign_in("tester@example.com")
owner = PEOPLE["tester@example.com"]
cleanup()                                                        # what an interrupted run left
turbine = doc("assets/demo-turbine-b07")
put(f"assets/{ASSET}", {"assetName": "Solar plant (data map e2e)", "assetClass": "solar-block", "assetType": "solar", "domain": ORG,
                        "companyId": turbine.get("companyId"), "siteId": turbine.get("siteId"), "createdBy": owner, "users": [owner], "deleted": False,
                        "createdTime": now()})
assert not [d for _, d in query("plant_layouts", "assetId", ASSET) if d.get("status") != "replaced"], \
    f"{ASSET} has a plant layout already: this test gives it its own"
asset = doc(f"assets/{ASSET}")
base_model = asset.get("baseModel")

COMPONENT = """sel => { const el = document.querySelector(sel); const c = el && window.ng && window.ng.getComponent(el);
  return c ? { surface: c.surface, marks: c.plantMarks ? Array.from(c.plantMarks.entries()) : null, selection: c.plantSelection || [],
               selected: c.selectedId || c.selectedTagId || null, hint: c.plantHint || '' } : null; }"""

try:
    s3_put(LAYOUT_PATH, json.dumps(LAYOUT).encode(), "application/octet-stream")
    put(f"plant_layouts/{LAYOUT_ID}", {"assetId": ASSET, "domain": ORG, "fileName": "made-up plant (e2e).dxf", "status": "ready", "version": 1,
                                       "layoutPath": LAYOUT_PATH, "createdBy": owner, "createdAt": now()})
    _, r = api(token, "POST", f"/layouts/{LAYOUT_ID}/structure", {"naming": {"preset": "exosun"}, "import": {"file": "strings (e2e).xlsx", "rows": SHEET}})
    check(f"the plant's structure and tags built ({(r.get('summary') or {}).get('tables')} tables)", (r.get("summary") or {}).get("tables") == 8)
    tags = plant_tags()
    tid = lambda level, name: next((k for k, t in tags.items() if t["plant"]["level"] == level and t["name"] == name), None)

    # a finding on a placed image: its module gets its own tag, and the module its colour
    put(f"projects/{PROJECT}", {"name": "Solar data map (e2e)", "assetId": ASSET, "domain": ORG, "createdBy": owner, "deleted": False, "projectType": "thermal",
                                "inspectionDate": "2099-01-01", "people": {owner: {"role": "owner", "readonly": False}}})
    W, H = 1000, 800
    mx, my = modules[IDX["PDT1-T003-M10"]][3], modules[IDX["PDT1-T003-M10"]][4]
    put("images/e2e-solarmap-img", {"projectId": PROJECT, "fileName": "e2e.jpg", "deleted": False, "mediumFileSize": {"width": W, "height": H},
                                    "layout": {"layoutId": LAYOUT_ID, "version": 1, "x": mx, "y": my, "heading": 0.0, "gsd": 0.02, "w": W, "h": H, "method": "snapped", "confidence": "high"}})
    c = [W / 2, H / 2]
    put("findings/e2e-solarmap-f", {"projectId": PROJECT, "assetId": ASSET, "imageId": "e2e-solarmap-img", "defectClass": "Hot spot (cell)", "status": "open",
                                    "kind": "thermal", "severity": 3, "condition": "severe",
                                    "geometry": {"shape": "rectangle", "points": [c[0] - 5, c[1] - 5, c[0] + 5, c[1] - 5, c[0] + 5, c[1] + 5, c[0] - 5, c[1] + 5]}})
    f = wait_for(lambda: (lambda d: d if (d.get("module") or {}).get("tag") and d.get("assetTagIds") else None)(doc("findings/e2e-solarmap-f")), 60) or {}
    module_tag = (f.get("module") or {}).get("tag")
    check(f"the finding on its module, which has its own tag ({(f.get('module') or {}).get('id')})",
          (f.get("module") or {}).get("id") == "PDT1-T003-M10" and wait_for(lambda: module_tag in plant_tags(), 20))
    tags = plant_tags()

    with sync_playwright() as p:
        b = p.chromium.launch()
        ctx, page, errors = open_signed_in(b, "tester@example.com", viewport={"width": 1600, "height": 1000}, wait_ms=2000, accept_dialogs=False)
        page.on("console", lambda m: ("LAYOUTS" in m.text or m.type == "error") and print("    [console]", m.text[:300]))
        try:

            print("The Tags & data map on the plant layout")
            page.goto(f"{APP}/dashboard/assets/{ASSET}/tags", wait_until="load")
            tab = page.get_by_role("tab", name="2D drawing")
            tab.wait_for(timeout=60000)
            state = lambda: page.evaluate(COMPONENT, "app-asset-tags")
            if base_model == "3d":
                print("    (the demo asset's primary reference is its 3D model: 2D chosen by hand)")
                tab.click()
            if not wait_for(lambda: page.locator("app-asset-tags app-plant-plan").count() == 1, 30):
                print("    (page:", page.evaluate("""() => { const c = window.ng.getComponent(document.querySelector('app-asset-tags'));
                    return JSON.stringify({ surface: c.surface, plant: !!c.plant, checked: c.plantChecked, twoD: c.twoD, chosen: c.surfaceChosen }); }"""), ")")
                page.evaluate("""() => new Promise(res => { const c = window.ng.getComponent(document.querySelector('app-asset-tags'));
                    c.backend.getPlantLayouts$(c.asset.id).subscribe(l => { console.log('LAYOUTS ' + JSON.stringify(l.map(x => [x.id, x.status, x.layoutPath]))); res(null); }); })""")
            menu = page.locator("app-asset-tags mat-select[aria-label=Drawing]").inner_text()
            check(f"the plant layout is the 2D drawing, named so in the drawing menu ({state()['surface']}; {menu.strip()})",
                  (state() or {}).get("surface") == "plant" and "(plant layout)" in menu and not page.get_by_role("tab", name="Plant layout").count())
            # the made-up inspection is the newest (2099): the map shows its condition
            marks = dict(wait_for(lambda: (state() or {}).get("marks"), 20) or [])
            sev = page.evaluate("() => { const c = window.ng && window.ng.getComponent(document.querySelector('app-asset-tags')); return c && c.legend ? c.legend.map(l => [l.label, l.colour]) : []; }")
            check(f"the module with the finding coloured by its condition ({len(marks)} module, {list(marks.values())}; legend {sev})",
                  list(marks.keys()) == [IDX["PDT1-T003-M10"]] and list(marks.values())[0] == dict(sev).get("Severe"))
            page.screenshot(path="/out/solarmap-1-tags.png")

            print("A tag chosen in the list")
            want = {("station", "PDT 2"): 40, ("tracker", "TR01"): 40, ("table", "PDT1-T003"): 10, ("string", "String S07"): 5}
            for (level, name), n in want.items():
                t = tid(level, name)
                page.evaluate("([sel, id]) => window.ng.getComponent(document.querySelector(sel)).selectTag(id)", ["app-asset-tags", t])
                page.wait_for_timeout(400)
                s = state()
                ok = len(s["selection"]) == n
                if level == "table": ok = ok and sorted(s["selection"]) == sorted(i for i, m in enumerate(modules) if m[1] == rows.index(next(r for r in rows if r[0] == name)))
                if level == "string": ok = ok and all(modules[i][0].startswith("PDT1-T003-") for i in s["selection"])
                check(f"{name}: its {n} modules shown ({len(s['selection'])}; {s['hint']})", ok and str(n) in s["hint"])
            # a plant's tags start folded: its stations are at the top of the list
            page.locator("app-asset-tags button.tag-row", has_text="PDT 1").first.click(); page.wait_for_timeout(800)
            check(f"chosen by clicking it in the list too: PDT 1 ({len(state()['selection'])} modules)",
                  (state() or {}).get("selected") == tid("station", "PDT 1") and len(state()["selection"]) == 40)
            page.screenshot(path="/out/solarmap-2-table.png")

            print("A module picked on the plan")
            pick = lambda i: page.evaluate("([sel, i]) => window.ng.getComponent(document.querySelector(sel)).pickModule(i)", ["app-asset-tags", i])
            pick(IDX["PDT1-T003-M10"]); page.wait_for_timeout(500)
            check(f"one with its own tag: that tag ({state()['selected']})", state()["selected"] == module_tag and len(state()["selection"]) == 1)
            pick(IDX["PDT2-T002-M04"]); page.wait_for_timeout(500)
            check(f"one without: its table's ({state()['selected']})", state()["selected"] == tid("table", "PDT2-T002"))

            print("Tags placed by hand on the plant layout")
            def screen(x, y):
                """A point of the plan (layout metres from its origin) on the page."""
                page.evaluate("() => document.querySelector('app-asset-tags app-plant-plan').scrollIntoView({ block: 'center' })")
                page.wait_for_timeout(200)
                v = page.evaluate("""() => { const el = document.querySelector('app-asset-tags app-plant-plan'); const c = window.ng.getComponent(el);
                                    const r = el.querySelector('canvas').getBoundingClientRect(); return { vx: c.vx, vy: c.vy, k: c.k, w: c.w, h: c.h, l: r.left, t: r.top }; }""")
                return v["l"] + (x - v["vx"]) * v["k"] + v["w"] / 2, v["t"] + v["h"] / 2 - (y - v["vy"]) * v["k"]
            page.evaluate("() => { const c = window.ng.getComponent(document.querySelector('app-asset-tags')); c.selectTag(null); c.pplan.fit(); c.pplan.draw(); }")
            page.wait_for_timeout(500)
            page.locator("app-asset-tags .place-bar button", has_text="Point").click()
            page.mouse.click(*screen(13.0, 5.0)); page.wait_for_timeout(500)
            page.fill("#tag-name", "Made-up Inverter (e2e)"); page.locator("app-asset-tags .save-button").click()
            inv = wait_for(lambda: next((t for t in plant_or_all() if t.get("name") == "Made-up Inverter (e2e)" and t.get("placements")), None), 30) or {}
            p0 = (inv.get("placements") or [{}])[0]
            check(f"a point placed with the mouse: a tag placed in layout metres ({p0.get('refType')}, {p0.get('point')})", p0.get("refType") == "layout"
                  and p0.get("refId") == LAYOUT_ID and abs(p0["point"]["x"] - (ORIGIN[0] + 13.0)) < 0.5 and abs(p0["point"]["y"] - (ORIGIN[1] + 5.0)) < 0.5)
            page.locator("app-asset-tags .place-bar button", has_text="Area").click()
            a0, a1 = screen(31.0, 12.5), screen(36.0, 8.0)
            page.mouse.move(*a0); page.mouse.down(); page.mouse.move((a0[0] + a1[0]) / 2, (a0[1] + a1[1]) / 2); page.mouse.move(*a1); page.mouse.up()
            page.wait_for_timeout(500)
            page.fill("#tag-name", "Made-up Block (e2e)"); page.locator("app-asset-tags .save-button").click()
            blk = wait_for(lambda: next((t for t in plant_or_all() if t.get("name") == "Made-up Block (e2e)" and t.get("placements")), None), 30) or {}
            ar = ((blk.get("placements") or [{}])[0]).get("area") or {}
            check(f"an area dragged with the mouse: placed with its extent ({ar})", abs(ar.get("w", 0) - 5.0) < 0.5 and abs(ar.get("h", 0) - 4.5) < 0.5
                  and abs(ar.get("x", 0) - (ORIGIN[0] + 31.0)) < 0.5)
            pins = page.evaluate("() => window.ng.getComponent(document.querySelector('app-asset-tags')).plantPins.map(p => p.label)")
            check(f"both on the plan ({pins})", "Made-up Inverter (e2e)" in pins and "Made-up Block (e2e)" in pins)
            page.evaluate("() => document.querySelector('app-asset-tags app-plant-plan').scrollIntoView({ block: 'center' })")
            page.wait_for_timeout(300); page.screenshot(path="/out/solarmap-2a-pins.png")
            placed_on = page.evaluate("() => window.ng.getComponent(document.querySelector('app-asset-tags')).placementText({ placements: [{ refType: 'layout', refId: 'x' }] })")
            check(f"its card says where it is placed ({placed_on})", placed_on == "Plant layout")
            rows_text = page.locator("app-asset-tags button.tag-row").all_inner_texts()
            check("marked in the list: placed by hand on the layout, and the layout's own tags",
                  any("Made-up Inverter (e2e)" in t and "On layout" in t for t in rows_text) and any("PDT 1" in t and "From layout" in t for t in rows_text))
            page.evaluate("() => { const c = window.ng.getComponent(document.querySelector('app-asset-tags')); c.selectTag(null); }")
            page.wait_for_timeout(300)
            page.wait_for_timeout(1500)          # (the list beside the plan settles after the save: the plan can move on the page)
            page.mouse.click(*screen(13.0, 5.0)); page.wait_for_timeout(600)
            check(f"picked on the plan: the tag ({state()['selected']})", state()["selected"] == inv.get("id") if inv else False)
            page.get_by_role("button", name=re.compile("Remove from this plant layout")).click()
            page.get_by_role("button", name="Remove", exact=True).click()
            check("taken off the plant layout: the tag stays, unplaced", wait_for(lambda: next((not t.get("placements") for t in plant_or_all()
                                                                                                if t.get("name") == "Made-up Inverter (e2e)"), False), 30))
            page.screenshot(path="/out/solarmap-2b-by-hand.png")

            print("Merging a tag made twice")
            page.locator("app-asset-tags button[aria-label='Merge into another tag']").click()
            from stack import pick_tag
            pick_tag(page.locator("app-asset-tags [data-part=merge-into]"), "Made-up Block (e2e)")
            page.locator("app-asset-tags .merge button", has_text="Merge").click()
            page.get_by_role("button", name="Merge", exact=True).last.click()
            check("the inverter merged into the block from its card: gone, the block chosen",
                  wait_for(lambda: not any(t.get("name") == "Made-up Inverter (e2e)" for t in plant_or_all()), 30)
                  and wait_for(lambda: (state() or {}).get("selected") == blk.get("id"), 10))

            print("The asset's overview")
            page.goto(f"{APP}/dashboard/assets/{ASSET}/overview", wait_until="load")
            ostate = lambda: page.evaluate(COMPONENT, "app-asset-overview")
            wait_for(lambda: ostate() is not None, 30)
            if base_model == "3d" and page.get_by_role("tab", name="2D drawing").count():
                page.get_by_role("tab", name="2D drawing").click()
            check("its data map on the plant layout too, as its 2D drawing", wait_for(lambda: (ostate() or {}).get("surface") == "plant", 30)
                  and page.locator("app-asset-overview app-plant-plan").count() == 1)
            opins = page.evaluate("() => window.ng.getComponent(document.querySelector('app-asset-overview')).plantPins.map(p => p.label)")
            check(f"with the tags placed by hand ({opins})", opins == ["Made-up Block (e2e)"])
            page.evaluate("([sel, id]) => window.ng.getComponent(document.querySelector(sel)).selectTag(id)", ["app-asset-overview", tid("tracker", "TR01")])
            page.wait_for_timeout(500)
            check(f"a tag chosen: its modules shown ({len(ostate()['selection'])})", len(ostate()["selection"]) == 40)
            page.screenshot(path="/out/solarmap-3-overview.png")
            check("no page errors", not errors)
            if errors: print("    ", errors[:3])
        except Exception:
            page.screenshot(path="/out/solarmap-failed.png", full_page=True)
            raise
        finally:
            b.close()
finally:
    time.sleep(3)     # (the jobs' last writes)
    cleanup()

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
sys.exit(0 if all(results) else 1)
