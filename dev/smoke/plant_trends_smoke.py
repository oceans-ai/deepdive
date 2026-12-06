"""A solar block's plant trends, on its Timeline tab (the timeline plan, B3b: frontend models/plant-trends.ts,
workspace/asset-plant-trends inside asset-timeline, plant-plan groups, plant-trend-card), on a made-up solar block: 2 PDTs × 2 BJs × 2 strings × 12 modules, its layout and naming
structure written straight to the file store, and made-up thermal findings over four inspections (2023–2026):

  - PDT-02/BJ-1/S-01 modules 3 to 8 heating up (ΔT 6, 10, 14, 19 K; one reaching 24 K, severe): getting worse,
    recurring 4×, one past its limit (no ΔT limit set: severe);
  - PDT-01/BJ-1/S-01 modules 2 to 4 abnormal (15, 16 K) then clean in 2025 and 2026 while their row was looked at
    again (module 10 stays at about 7 K): improving;
  - the asset's Timeline (its kind has plant layouts; the old Plant trends address opens it): the PDTs as boxes (PDT-02 with "6↑ !"), the card's
    counts and its parts worst first; a PDT opened by a click on its box, then its BJ and string from the card, the
    string's modules worst first; a module's trend (getting worse, recurring), its ΔT as a measurement trend in the
    side panel, and its findings inspection by inspection, each opening that inspection's plant map at the module; the breadcrumb back to the whole plant; light
    and dark;
  - an inspection's plant map: its condition only (no trend view there);
  - the asset's Compare tab on the plant (B5): 2023 → 2026 6 modules worse, 3 cleared, 1 the same, PDT-02 first;
    a To date before the second visit: all not re-inspected.

Made-up records and files; removes them.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 requests boto3 'psycopg[binary]==3.2.3' && python /smoke/plant_trends_smoke.py"
"""
import json, sys, time
sys.path.insert(0, "/smoke")
import psycopg
from playwright.sync_api import sync_playwright
from stack import PEOPLE, open_signed_in, s3_delete_prefix, s3_put

PG = "postgresql://deepdive:local-dev-password@localhost:5434/deepdive"
RUN = f"pt{int(time.time()) % 100000}"
A = PEOPLE["tester@example.com"]
ASSET, LAYOUT = f"{RUN}-solar", f"{RUN}-layout"
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}")


db = psycopg.connect(PG, autocommit=True)
put = lambda kind, id, data: db.execute("insert into records (kind, id, data) values (%s, %s, %s) on conflict (kind, id) do update set data = excluded.data",
                                        (kind, id, json.dumps(data)))



def landed(page, pattern, secs):
    """Wait for the page to reach an address (a redirect): page.url alone doesn't change while a check sleeps."""
    try:
        page.wait_for_url(pattern, timeout=secs * 1000)
    except Exception:
        pass

def wait(cond, secs):
    end = time.time() + secs
    while time.time() < end:
        try:
            v = cond()
        except Exception:
            v = None
        if v: return v
        time.sleep(0.5)
    return None


# the layout: rows of 12 modules (2.0 × 1.0 m), a string a row
rows, modules, strings, tables, smods, pdts, bjs, trackers = [], [], [], [], [], ["PDT-01", "PDT-02"], [], []
for p in range(2):
    for b in range(2):
        bjs.append(f"PDT-0{p + 1}/BJ-{b + 1}")
        for s in range(2):
            r = len(rows)
            y = b * 12 + s * 4
            x0 = p * 40
            rows.append([f"R{r + 1:02d}", 0, r + 1, x0 - 1, x0 + 12 * 2.1, y - 0.5, y + 0.5])
            strings.append(f"PDT-0{p + 1}/BJ-{b + 1}/S-0{s + 1}")
            trackers.append(f"PDT-0{p + 1}/T-{b + 1}{s + 1}")
            tables.append([p, r, "T", 1])
            for m in range(12):
                modules.append([f"{RUN}-{p + 1}{b + 1}{s + 1}-M{m + 1:02d}", r, m + 1, round(x0 + m * 2.1, 3), float(y), r])
                smods.append([m + 1, 1, r, len(bjs) - 1])
FILE = {"origin": [0, 0], "angle": 0, "moduleSize": [2.0, 1.0], "stations": [{"key": "s", "name": "Block"}], "rows": rows, "modules": modules,
        "strings": [x.split("/")[-1] for x in strings], "footprints": [], "geo": None}
STRUCT = {"layoutId": LAYOUT, "version": 1, "rule": "made up", "naming": {"preset": "made-up", "sides": ["", ""], "moduleFrom": "M", "rowFrom": "R"},
          "pdts": pdts, "trackers": trackers, "bjs": bjs, "strings": strings, "tables": tables, "modules": smods, "rowsAcross": [1] * len(rows)}
DATES = ["2023-07-01", "2024-07-01", "2025-07-01", "2026-07-01"]
mod = lambda p, b, s, m: modules[((p - 1) * 2 + (b - 1)) * 24 + (s - 1) * 12 + (m - 1)]
n = 0


def finding(pi, m, dt):
    global n
    n += 1
    sev = 3 if dt >= 20 else 2 if dt >= 10 else 1
    put("findings", f"{RUN}-f{n}", {"projectId": f"{RUN}-p{pi}", "assetId": ASSET, "domain": "example.com", "inspectionDate": DATES[pi],
                                    "defectClass": "Hotspot", "severity": sev, "condition": {1: "minor", 2: "moderate", 3: "severe"}[sev], "status": "open",
                                    "method": "thermal", "origin": "thermal-scan", "thermal": {"deltaT": dt}, "assetTagIds": [], "deleted": False})
    MODULES[f"{RUN}-f{n}"] = {"layoutId": LAYOUT, "version": 1, "id": m[0], "x": m[3], "y": m[4]}


MODULES = {}


try:
    s3_put(f"plant-layouts/{LAYOUT}/v1.json", json.dumps(FILE).encode(), "application/json")
    s3_put(f"plant-layouts/{LAYOUT}/structure-v1.json", json.dumps(STRUCT).encode(), "application/json")
    put("assets", ASSET, {"assetName": f"Made-up solar block {RUN}", "assetClass": "solar-block", "assetType": "solar", "domain": "example.com",
                          "siteId": "demo-site-1", "users": [A], "createdBy": A, "deleted": False})
    put("plant_layouts", LAYOUT, {"assetId": ASSET, "domain": "example.com", "fileName": "made-up.dxf", "status": "ready", "version": 1,
                                  "layoutPath": f"plant-layouts/{LAYOUT}/v1.json", "createdBy": A,
                                  "structure": {"path": f"plant-layouts/{LAYOUT}/structure-v1.json", "at": {"seconds": 1}},
                                  "current": {"modules": len(modules), "rows": len(rows), "stations": 1}})
    for i, d in enumerate(DATES):
        put("projects", f"{RUN}-p{i}", {"name": f"Thermal {d[:4]} {RUN}", "assetId": ASSET, "domain": "example.com", "projectType": "thermal",
                                        "inspectionDate": d, "deleted": False, "methods": ["thermal"], "people": {A: {"role": "owner", "readonly": False}}})
    for m in range(3, 9):                       # heating up, one to severe
        for i, dt in enumerate([6, 10, 14, 24 if m == 5 else 19]):
            finding(i, mod(2, 1, 1, m), dt)
    for m in range(2, 5):                       # repaired: abnormal, then clean while the row is looked at
        finding(0, mod(1, 1, 1, m), 15); finding(1, mod(1, 1, 1, m), 16)
    for i in range(4):
        finding(i, mod(1, 1, 1, 10), 7)          # the row looked at every time
    # the jobs worker gives a new finding its module from its image's placement (none here: null); then each gets the
    # module it is on, as placing its image would (an update that doesn't move the shape keeps it)
    wait(lambda: db.execute("select count(*) from records where kind = 'findings' and id like %s and data ? 'module'", (f"{RUN}%",)).fetchone()[0] == len(MODULES), 60)
    for fid, mo in MODULES.items():
        db.execute("update records set data = jsonb_set(data, '{module}', %s::jsonb) where kind = 'findings' and id = %s", (json.dumps(mo), fid))
    time.sleep(3)

    with sync_playwright() as p:
        b = p.chromium.launch()
        ctx, page, errors = open_signed_in(b, "tester@example.com", wait_ms=2000, viewport={"width": 1440, "height": 1000})
        try:
            page.goto(f"http://localhost:4200/dashboard/assets/{ASSET}/plant-trends", wait_until="load")
            landed(page, "**/timeline**", 30)
            check("the old Plant trends address opens the Timeline, with the plant's trends", wait(lambda: "/timeline" in page.url
                  and page.locator("app-asset-timeline app-asset-plant-trends").count() == 1, 30))
            check("no Plant trends tab of its own", page.locator("nav.ws-tabs a", has_text="Plant trends").count() == 0)
            card = page.locator("app-plant-trend-card [data-part=group-trend]")
            stat = lambda k: int(card.locator(f"[data-stat={k}]").inner_text())
            ok = wait(lambda: card.count() == 1 and stat("worse") >= 6, 20)
            check(f"the plant: {stat('worse') if ok else '?'} getting worse, {stat('better') if ok else '?'} improving, "
                  f"{stat('recurring') if ok else '?'} recurring, {stat('past') if ok else '?'} past",
                  ok and stat("worse") == 6 and stat("better") == 3 and stat("recurring") >= 9 and stat("past") == 1)
            kids = card.locator("[data-child]").evaluate_all("els => els.map(e => e.dataset.child)")
            check(f"its PDTs worst first ({kids})", kids[:1] == ["PDT-02"])
            check("the legend for trends", page.locator("[data-part=trend-legend]").count() == 1)
            gp = card.locator("[data-part=projection]")
            check(f"the plant's projection (no ΔT limit: to severe) ({gp.inner_text() if gp.count() else ''})", gp.count() == 1 and "severe" in gp.inner_text())
            page.locator("app-asset-plant-trends").screenshot(path="/out/plant_trends_plant.png")

            # a click on PDT-02's box on the map (its centre, as the plan draws it)
            xy = page.evaluate("""() => { const c = window.ng.getComponent(document.querySelector('app-plant-plan'));
                const b = c.groupBoxes().find(x => x.g.key === 'PDT-02'); const r = c.cv.nativeElement.getBoundingClientRect();
                return [r.left + (c.sx(b.x0) + c.sx(b.x1)) / 2, r.top + (c.sy(b.y0) + c.sy(b.y1)) / 2]; }""")
            page.mouse.click(xy[0], xy[1])
            crumbs = lambda: page.locator("[data-part=crumbs]").inner_text()
            check(f"PDT-02 opened by a click on its box ({crumbs().strip()})", wait(lambda: "PDT-02" in crumbs(), 10))
            # on the map: the BJ's box, then the string's (beside its modules: its outline, the modules showing)
            def click_box(key, corner=False):
                page.wait_for_timeout(600)
                xy = page.evaluate("""([key, corner]) => { const c = window.ng.getComponent(document.querySelector('app-plant-plan'));
                    const b = c.groupBoxes().find(x => x.g.key === key); const r = c.cv.nativeElement.getBoundingClientRect();
                    const x = corner ? b.x0 + 0.25 : (b.x0 + b.x1) / 2, y = corner ? b.y1 - 0.25 : (b.y0 + b.y1) / 2;
                    return [r.left + c.sx(x), r.top + c.sy(y)]; }""", [key, corner])
                page.mouse.click(xy[0], xy[1])
            click_box("PDT-02/BJ-1")
            check(f"its BJ opened on the map ({crumbs().strip()})", wait(lambda: "BJ-1" in crumbs(), 10))
            click_box("PDT-02/BJ-1/S-01", corner=True)
            check(f"its string opened on the map, beside its modules ({crumbs().strip()})", wait(lambda: "S-01" in crumbs(), 10))
            mods = card.locator("[data-module]").evaluate_all("els => els.map(e => e.dataset.module)")
            check(f"the string's modules worst first ({mods[:2]})",
                  len(mods) == 6 and mods[0].endswith("-211-M05"))
            first = card.locator("[data-module]").first.inner_text()
            check(f"the worst: recurring and past its limit ({first.replace(chr(10), ' ')})", "↻" in first and "!" in first)
            page.locator("app-asset-plant-trends").screenshot(path="/out/plant_trends_string.png")
            # the worst module, clicked on the map
            page.wait_for_timeout(600)
            xy = page.evaluate("""(name) => { const c = window.ng.getComponent(document.querySelector('app-plant-plan'));
                const m = c.file.modules.find(x => x[0] === name); const r = c.cv.nativeElement.getBoundingClientRect();
                return [r.left + c.sx(m[3]), r.top + c.sy(m[4])]; }""", mods[0])
            page.mouse.click(xy[0], xy[1])
            mt = page.locator("app-plant-trend-card [data-part=module-trend]")
            check(f"a module's trend: getting worse, recurring ({mt.inner_text().replace(chr(10), ' ')[:90] if mt.count() else ''})",
                  wait(lambda: mt.count() == 1 and "getting worse" in mt.locator("[data-part=trend]").inner_text()
                       and "4×" in mt.locator("[data-part=recurring]").inner_text(), 10))
            mp = page.locator("app-plant-trend-card [data-part=module-trend] [data-part=projection]")
            check(f"the module's projection ({mp.inner_text() if mp.count() else ''})", mp.count() == 1 and "Already at the highest level" in mp.inner_text())
            dtc = page.locator("app-asset-plant-trends [data-trend='__subject:deltaT']")
            check(f"its ΔT as a measurement trend in the side panel ({dtc.get_attribute('data-state') if dtc.count() else None})",
                  wait(lambda: dtc.count() == 1 and "getting worse" in dtc.inner_text(), 10))
            page.locator("app-asset-plant-trends").screenshot(path="/out/plant_trends_module.png")
            rows = page.locator("[data-part=module-findings] a")
            check(f"its findings inspection by inspection ({rows.count()})", rows.count() == 4)
            href = rows.first.get_attribute("href") or ""
            check(f"each opening that inspection's plant map at the module ({href})", f"/projects/{RUN}-p3/plant-map?module=" in href)
            page.locator("app-asset-plant-trends button", has_text="Back to").first.click()
            page.locator("[data-part=crumbs] button", has_text="Whole plant").click()
            check("the breadcrumb back to the whole plant", wait(lambda: crumbs().strip() == "Whole plant", 10))
            better = page.evaluate("""() => { const c = window.ng.getComponent(document.querySelector('app-asset-plant-trends'));
                return Array.from(c.trends.values()).filter(t => t.trend === 'better').map(t => c.file.modules[t.index][0]); }""")
            check(f"the repaired modules improving ({len(better)})", len(better) == 3 and all("-111-M0" in x for x in better))
            page.evaluate("document.documentElement.setAttribute('data-theme', 'dark')")
            page.wait_for_timeout(400)
            page.wait_for_timeout(500)
            page.locator("app-asset-plant-trends").screenshot(path="/out/plant_trends_dark.png")
            page.goto(f"http://localhost:4200/dashboard/projects/{RUN}-p3/plant-map", wait_until="load")
            check("an inspection's plant map: its condition only", wait(lambda: page.locator("[role=radiogroup][aria-label^='Colour the modules']").count() == 1, 30)
                  and page.locator("app-plant-trend-card").count() == 0 and page.locator("[data-part=view]").count() == 0)
            # comparing two dates on the plant (B5): 2023 → 2026
            page.goto(f"http://localhost:4200/dashboard/assets/{ASSET}/compare?from=2023-07-01&to=2026-07-01", wait_until="load")
            tile = lambda c: page.locator(f"[data-part=tiles] [data-change='{c}'] .n").inner_text().strip()
            got = lambda: {c: tile(c) for c in ("worse", "cleared", "same", "new")}
            check(f"compare 2023 → 2026 on the plant: 6 modules worse, 3 cleared, 1 the same ({wait(got, 5)})",
                  wait(lambda: page.locator("[data-part=plant] app-plant-plan").count() == 1 and got() == {"worse": "6", "cleared": "3", "same": "1", "new": "0"}, 40))
            check("counted in modules", "modules" in page.locator("[data-part=tiles]").inner_text())
            g = page.locator("[data-part=groups] .grow")
            check(f"the parts, the one with modules getting worse first ({g.first.inner_text().split() if g.count() else ''})",
                  wait(lambda: g.count() == 2 and "PDT-02" in g.first.inner_text(), 10))
            page.locator("[data-part=plant]").screenshot(path="/out/compare_plant.png")
            page.locator("[data-field=to]").fill("2023-12-31"); page.locator("[data-field=to]").dispatch_event("change")
            check("a To date before the second visit: all 10 not re-inspected", wait(lambda: tile("not-now") == "10" and tile("worse") == "0", 15))
            check(f"no page errors ({errors[:2]})", not errors)
        finally:
            ctx.close(); b.close()
finally:
    for k in ("findings", "projects"):
        db.execute("delete from records where kind = %s and id like %s", (k, f"{RUN}%"))
    db.execute("delete from records where kind = 'plant_layouts' and id = %s", (LAYOUT,))
    db.execute("delete from records where kind = 'assets' and id = %s", (ASSET,))
    s3_delete_prefix(f"plant-layouts/{LAYOUT}/")

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
