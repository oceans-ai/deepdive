"""Comparing an asset at any two dates (the timeline plan, B5: compare/asset-compare.ts, asset-compare.component.ts on the
asset's Compare tab), on a made-up jacket with a known story:

  visual 2023-01-01 (Leg A1 seen, nothing found); visual 2024-03-01 (Leg A1 minor corrosion, wall 24.0 mm; Brace B1
  moderate dent; Node N1 moderate crack; Leg A2 seen); a brace repair 2024-10-01; visual 2025-03-01 (Leg A1 severe,
  wall 21.5 mm; Leg A2 moderate crack; Node N1 seen, nothing found; the brace not seen); thermal 2025-06-01 (Topside
  moderate hotspot).

  - the default dates: from the latest date a kind was re-inspected since (2024-03-01) to the latest (2025-06-01);
  - the data compared per kind: visual 2024 → 2025; thermal none → 2025;
  - per tag: Leg A1 worse, Leg A2 new, Node N1 cleared, Brace B1 not re-inspected, Topside not inspected before; the
    tiles count them and filter the table;
  - the wall thickness 24.0 → 21.5 mm, worse; the repair and the inspections between the dates;
  - a To date before the 2025 visit: visual not re-inspected; Latest two puts the dates back;
  - another inspection chosen for a side (2023: Leg A1 new); a tag opens both inspections side by side;
  - the Timeline links here and has no Progression; the classic viewer one link away.

Made-up records; removes them.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 requests 'psycopg[binary]==3.2.3' && python /smoke/compare_dates_smoke.py"
"""
import json, sys, time
sys.path.insert(0, "/smoke")
import psycopg
from playwright.sync_api import sync_playwright
from stack import PEOPLE, open_signed_in

PG = "postgresql://deepdive:local-dev-password@localhost:5434/deepdive"
RUN = f"cd{int(time.time()) % 100000}"
A = PEOPLE["tester@example.com"]
ASSET = f"{RUN}-jkt"
APP = "http://localhost:4200"
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}")


db = psycopg.connect(PG, autocommit=True)
put = lambda kind, id, data: db.execute("insert into records (kind, id, data) values (%s, %s, %s) on conflict (kind, id) do update set data = excluded.data",
                                        (kind, id, json.dumps(data)))


def wait(cond, secs):
    end = time.time() + secs
    while time.time() < end:
        v = cond()
        if v: return v
        time.sleep(0.5)
    return None


T = {k: f"{RUN}-t-{k}" for k in ("a1", "a2", "b1", "n1", "top")}
NAMES = {"a1": "Leg A1", "a2": "Leg A2", "b1": "Brace B1", "n1": "Node N1", "top": "Topside"}


def project(id, date, name, method):
    put("projects", f"{RUN}-{id}", {"name": f"{name} {RUN}", "domain": "example.com", "ownerOrg": "example.com", "assetId": ASSET, "inspectionDate": date,
                                    "deleted": False, "methods": [method], "projectType": method, "people": {A: {"role": "owner"}}})


def image(pid, tag):
    iid = f"{RUN}-{pid}-{tag}"
    put("evidence", f"images_{iid}", {"assetId": ASSET, "projectId": f"{RUN}-{pid}", "domain": "example.com", "ownerOrg": "example.com", "kind": "image",
                                      "title": f"{NAMES[tag]} image", "tagIds": [T[tag]], "manualTagIds": [T[tag]], "source": {"collection": "images", "id": iid}})
    return iid


def finding(pid, tag, cls, severity, method="visual", values=None):
    put("findings", f"{RUN}-f-{pid}-{tag}", {"projectId": f"{RUN}-{pid}", "assetId": ASSET, "domain": "example.com", "ownerOrg": "example.com",
                                             "imageId": f"{RUN}-{pid}-{tag}", "defectClass": cls, "severity": severity, "method": method, "status": "open",
                                             "assetTagIds": [T[tag]], "values": values or {}})


try:
    put("assets", ASSET, {"assetName": f"Made-up jacket {RUN}", "domain": "example.com", "ownerOrg": "example.com", "siteId": "demo-site-1",
                          "assetClass": "jacket", "users": [A], "createdBy": A})
    for k, n in NAMES.items():
        put("asset_tags", T[k], {"assetId": ASSET, "domain": "example.com", "ownerOrg": "example.com", "name": n, "nameKey": n.lower(), "kind": "component",
                                 "source": "manual", "placements": []})
    project("v0", "2023-01-01", "Visual 2023", "visual"); image("v0", "a1")
    project("v1", "2024-03-01", "Visual 2024", "visual")
    for t in ("a1", "a2", "b1", "n1"): image("v1", t)
    finding("v1", "a1", "Made-up corrosion", 1, values={"wallThickness": 24.0, "nominalThickness": 25.0})
    finding("v1", "b1", "Made-up dent", 2); finding("v1", "n1", "Made-up crack", 2)
    project("v2", "2025-03-01", "Visual 2025", "visual")
    for t in ("a1", "a2", "n1"): image("v2", t)
    finding("v2", "a1", "Made-up corrosion", 3, values={"wallThickness": 21.5, "nominalThickness": 25.0}); finding("v2", "a2", "Made-up crack", 2)
    project("th", "2025-06-01", "Thermal 2025", "thermal"); image("th", "top"); finding("th", "top", "Made-up hotspot", 2, method="thermal")
    put("asset_events", f"{RUN}-e1", {"assetId": ASSET, "domain": "example.com", "type": "repair", "date": "2024-10-01", "title": f"Made-up brace repair {RUN}",
                                      "note": "", "tagIds": [T["b1"]], "endDate": None, "scheduleKey": None, "deleted": False, "createdBy": A})
    time.sleep(2)
    with sync_playwright() as p:
        b = p.chromium.launch()
        ctx, page, errors = open_signed_in(b, "tester@example.com", wait_ms=2000, viewport={"width": 1400, "height": 1100})
        try:
            page.goto(f"{APP}/dashboard/assets/{ASSET}/compare", wait_until="load")
            dates = lambda: (page.locator("[data-field=from]").input_value(), page.locator("[data-field=to]").input_value())
            check(f"the default dates: the latest re-inspection to the latest ({dates() if page.locator('[data-field=from]').count() else ''})",
                  wait(lambda: page.locator("[data-field=from]").count() and dates() == ("2024-03-01", "2025-06-01"), 30))
            kind = lambda k, side: page.locator(f"[data-kind={k}] select[data-side={side}]").input_value()
            check("visual: 2024 → 2025", wait(lambda: kind("visual", "from") == f"{RUN}-v1" and kind("visual", "to") == f"{RUN}-v2", 15))
            check("thermal: nothing before → 2025", kind("thermal", "from") == "" and kind("thermal", "to") == f"{RUN}-th")
            row = lambda t: page.locator(f"[data-part=tag-table] tr[data-tag='{T[t]}']")
            want = {"a1": "worse", "a2": "new", "n1": "cleared", "b1": "not-now", "top": "not-before"}
            got = lambda: {t: (row(t).get_attribute("data-change") if row(t).count() else None) for t in want}
            check(f"each tag's change ({got()})", wait(lambda: got() == want, 30))
            check("said as people say it", "Not re-inspected" in row("b1").inner_text() and "Not inspected before" in row("top").inner_text())
            tile = lambda c: page.locator(f"[data-part=tiles] [data-change='{c}'] .n").inner_text().strip()
            check(f"the tiles count them ({[tile(c) for c in ('new', 'worse', 'cleared', 'not-now', 'not-before')]})",
                  all(tile(c) == "1" for c in ("new", "worse", "cleared", "not-now", "not-before")))
            page.locator("[data-part=tiles] [data-change='worse']").click()
            check("a tile filters the table", wait(lambda: page.locator("[data-part=tag-table] tbody tr[data-tag]").count() == 1 and row("a1").count() == 1, 5))
            page.locator("[data-part=tiles] [data-change='worse']").click()
            m = page.locator(f"[data-part=measures] tr[data-measure='{T['a1']}:Wall thickness']")
            check(f"the wall thickness 24.0 → 21.5 mm, worse ({m.inner_text().split() if m.count() else ''})",
                  wait(lambda: m.count() == 1, 15) and "24.0" in m.inner_text() and "21.5" in m.inner_text() and m.locator(".delta.worse").count() == 1)
            bt = page.locator("[data-part=between]")
            check("between the dates: the repair and the 2025 inspections",
                  f"Made-up brace repair {RUN}" in bt.inner_text() and f"Visual 2025 {RUN}" in bt.inner_text() and f"Thermal 2025 {RUN}" in bt.inner_text())
            page.screenshot(path="/out/compare_dates.png", full_page=True)

            page.locator("[data-field=to]").fill("2024-12-31"); page.locator("[data-field=to]").dispatch_event("change")
            check("a To date before the 2025 visit: visual not re-inspected",
                  wait(lambda: page.locator("[data-kind=visual] [data-part=not-reinspected]").count() == 1 and row("a1").get_attribute("data-change") == "not-now", 15))
            check("the address keeps the dates", "to=2024-12-31" in page.url)
            page.locator("[data-preset=latest]").click()
            check("Latest two puts them back", wait(lambda: dates() == ("2024-03-01", "2025-06-01"), 10))
            page.locator("[data-kind=visual] select[data-side=from]").select_option(f"{RUN}-v0")
            check("another inspection chosen for a side (2023: Leg A1 was seen clean, so now new)",
                  wait(lambda: row("a1").count() and row("a1").get_attribute("data-change") == "new", 15) and page.locator("[data-kind=visual] .chosen").count() == 1)
            page.locator("[data-preset=latest]").click()
            wait(lambda: row("a1").count() and row("a1").get_attribute("data-change") == "worse", 15)
            row("a1").click()
            check(f"a tag opens both inspections side by side ({page.url[-90:]})",
                  wait(lambda: f"/projects/{RUN}-v2/compare" in page.url and f"with={RUN}-v1" in page.url and f"tag={T['a1']}" in page.url, 10))

            page.goto(f"{APP}/dashboard/assets/{ASSET}/timeline", wait_until="load")
            check("the Timeline links to Compare, without Progression",
                  wait(lambda: page.locator("[data-act=compare-dates]").count() == 1, 30) and page.locator("[data-panel='timeline.progression']").count() == 0)
            page.locator("[data-act=compare-dates]").click()
            check("…which opens it", wait(lambda: page.url.split("?")[0].endswith(f"/assets/{ASSET}/compare"), 10))
            page.goto(f"{APP}/dashboard/assets/{ASSET}/compare-classic", wait_until="load")
            try:
                page.wait_for_url(lambda u: u.split("?")[0].endswith(f"/assets/{ASSET}/compare"), timeout=15000); landed = True
            except Exception:
                landed = False
            check(f"the retired classic viewer's address opens Compare ({page.url.split('/dashboard')[-1]})", landed)
            check(f"no page errors ({errors[:2]})", not errors)
        finally:
            ctx.close(); b.close()
finally:
    for k in ("asset_events", "findings", "projects", "evidence", "asset_tags"):
        db.execute("delete from records where kind = %s and (id like %s or id like %s)", (k, f"{RUN}%", f"images_{RUN}%"))
    db.execute("delete from records where kind = 'assets' and id = %s", (ASSET,))

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
