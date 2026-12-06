"""The asset's life on one time axis (the timeline plan, B2: workspace/asset-lifeline.component.ts on the Timeline tab;
api/lifecycle.ts schedule with each item's history), on a made-up wind turbine with a known story:

  commissioned 2023-01-10; blade inspection 2023-03-01 (a severe finding), the next 2024-09-01 (six months late) and none
  since; the scheduled service done 2025-02-01; an untyped thermal flight 2025-05-01; a storm 2024-01-15.

  - lanes: condition, one per schedule item, other inspections, lifecycle events;
  - condition: severe after the first blade inspection, no findings after the second;
  - the blade lane: both inspections, overdue from 2024-03-01 to 2024-09-01, and overdue now (due 2025-09-01);
  - the tower lane: never done, overdue since 2024-01-10; the service lane: done once, overdue since 2026-02-01;
  - the thermal flight among the other inspections; the storm among the events;
  - tooltips; an inspection's mark opens it; 2 years shows months; light and dark;
  - the events in years (the newest open), one row per inspection with its findings counted, its worst on demand;
    findings per inspection folded at first; a folded panel remembered.

Made-up records; removes them.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 requests 'psycopg[binary]==3.2.3' && python /smoke/lifeline_smoke.py"
"""
import json, re, sys, time
sys.path.insert(0, "/smoke")
import psycopg
from playwright.sync_api import sync_playwright
from stack import PEOPLE, open_signed_in

PG = "postgresql://deepdive:local-dev-password@localhost:5434/deepdive"
RUN = f"ll{int(time.time()) % 100000}"
A = PEOPLE["tester@example.com"]
ASSET = f"{RUN}-tur"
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


def project(id, date, name, **more):
    put("projects", f"{RUN}-{id}", {"name": f"{name} {RUN}", "domain": "example.com", "assetId": ASSET, "inspectionDate": date, "deleted": False,
                                    "people": {A: {"role": "owner"}}, **more})


try:
    put("assets", ASSET, {"assetName": f"Made-up turbine {RUN}", "domain": "example.com", "siteId": "demo-site-1", "assetClass": "wind-turbine",
                          "users": [A], "createdBy": A})
    project("b1", "2023-03-01", "Blades 2023", inspectionTypeKey="drone-blade-inspection", methods=["visual"], projectType="visual")
    project("b2", "2024-09-01", "Blades 2024", inspectionTypeKey="drone-blade-inspection", methods=["visual"], projectType="visual")
    project("th", "2025-05-01", "Thermal flight", methods=["thermal"], projectType="thermal")
    put("findings", f"{RUN}-f1", {"projectId": f"{RUN}-b1", "assetId": ASSET, "domain": "example.com", "defectClass": "Made-up crack", "severity": 3,
                                   "condition": "severe", "status": "open", "assetTagIds": []})
    for i, (t, d, title, more) in enumerate([("commissioning", "2023-01-10", "Commissioned", {}), ("storm", "2024-01-15", "Made-up storm", {}),
                                             ("maintenance", "2025-02-01", "Yearly service", {"scheduleKey": "scheduled-service"})]):
        put("asset_events", f"{RUN}-e{i}", {"assetId": ASSET, "domain": "example.com", "type": t, "date": d, "title": title, "note": "", "tagIds": [],
                                            "endDate": None, "scheduleKey": None, "deleted": False, "createdBy": A, **more})
    time.sleep(2)
    with sync_playwright() as p:
        b = p.chromium.launch()
        ctx, page, errors = open_signed_in(b, "tester@example.com", wait_ms=2000, viewport={"width": 1400, "height": 1100})
        try:
            page.goto(f"http://localhost:4200/dashboard/assets/{ASSET}/timeline", wait_until="load")
            ll = page.locator("app-asset-lifeline")
            lane = lambda k: ll.locator(f"[data-lane='{k}']")
            want = ["condition", "item:drone-blade-inspection", "item:tower-foundation", "item:scheduled-service", "other", "events"]
            got = wait(lambda: (lambda ks: ks if all(k in ks for k in want) else None)(ll.locator("[data-lane]").evaluate_all("els => els.map(e => e.dataset.lane)")), 30) or []
            check(f"lanes: condition, the schedule's items, other inspections, events ({got})", all(k in got for k in want))
            tips = lambda k, sel: lane(k).locator(sel).evaluate_all("els => els.map(e => e.getAttribute('aria-label'))")
            cond = tips("condition", "rect.band")
            check(f"condition: severe after the first blade inspection, no findings after the second ({cond})",
                  any(t.startswith("Severe from 2023-03-01 to 2024-09-01") for t in cond) and any(t.startswith("No findings from 2024-09-01") for t in cond))
            blade_done = tips("item:drone-blade-inspection", "circle.done")
            blade_over = tips("item:drone-blade-inspection", "rect.band.overdue")
            check(f"blade: both inspections ({blade_done})", len(blade_done) == 2 and any("Blades 2023" in t and "Severe" in t for t in blade_done))
            check(f"blade: overdue 2024-03-01 to 2024-09-01, and overdue now ({blade_over})",
                  any("due 2024-03-01, done 2024-09-01" in t for t in blade_over) and any(t.startswith("Overdue: due 2025-09-01") for t in blade_over))
            tower = tips("item:tower-foundation", "rect.band.overdue")
            check(f"tower: never done, overdue since 2024-01-10 ({tower})", tips("item:tower-foundation", "circle.done") == [] and any("due 2024-01-10" in t for t in tower))
            serv = tips("item:scheduled-service", "rect.band.overdue")
            check(f"service: done once, overdue since 2026-02-01 ({serv})", len(tips("item:scheduled-service", "circle.done")) == 1 and any("due 2026-02-01" in t for t in serv))
            check("the thermal flight among the other inspections", any("Thermal flight" in t for t in tips("other", "circle.done")))
            check("the storm among the events", any("Made-up storm" in t for t in tips("events", "g.ev")))
            lane("item:drone-blade-inspection").locator("circle.done").first.hover()
            check("a tooltip on hover", wait(lambda: ll.locator(".ll__tip").count() == 1 and "Blades" in ll.locator(".ll__tip").inner_text(), 5))
            page.locator("[data-part=lifeline]").screenshot(path="/out/lifeline_light.png")
            ll.locator("[data-range='2y']").click()
            page.wait_for_timeout(300)
            ticks = ll.locator("text.tick").evaluate_all("els => els.map(e => e.textContent.trim())")
            check(f"2 years: months along the top ({ticks[:3]})", any(re.match(r"^[A-Z][a-z]{2} \d{4}$", t) for t in ticks))
            ll.locator("[data-range='life']").click()
            page.evaluate("document.documentElement.setAttribute('data-theme', 'dark')")
            page.wait_for_timeout(400)
            page.locator("[data-part=lifeline]").screenshot(path="/out/lifeline_dark.png")
            lane("item:drone-blade-inspection").locator("circle.done").first.click()
            check("an inspection's mark opens it", wait(lambda: f"/projects/{RUN}-b1" in page.url, 10))
            # the events: one row per inspection, report and event, in years, the newest open
            page.goto(f"http://localhost:4200/dashboard/assets/{ASSET}/timeline", wait_until="load")
            yrs = lambda: page.locator(".yr").evaluate_all("els => els.map(e => e.dataset.year)")
            check(f"events in years, newest first ({yrs()})", wait(lambda: yrs()[:3] == ["2025", "2024", "2023"], 30))
            yr = lambda y: page.locator(f".yr[data-year='{y}']")
            check("the newest year open, older ones folded", wait(lambda: yr("2025").locator(".events li").count() == 2, 20) and yr("2024").locator(".events li").count() == 0)
            check("no row per finding", page.locator(".events li.finding").count() == 0)
            yr("2023").locator(".yr__head").click()
            row = yr("2023").locator("li[data-type=inspection]", has_text="Blades 2023")
            check(f"an inspection's findings counted by severity ({row.locator('.counts').get_attribute('title') if row.count() else ''})",
                  wait(lambda: row.count() == 1 and row.locator("[data-sev=severe]").inner_text().strip() == "1", 5))
            row.locator("[data-act=worst]").click()
            check("its worst findings on demand, each opening in Review", wait(lambda: row.locator("[data-part=worst] a.wf", has_text="Made-up crack").count() == 1, 5)
                  and "/review" in (row.locator("a.wf").first.get_attribute("href") or ""))
            check("…and the inspection in Review", f"/projects/{RUN}-b1/review" in (row.locator("[data-act=open-review]").get_attribute("href") or ""))
            # findings per inspection: here now, folded at first
            pi = page.locator("[data-panel='timeline.per-inspection']")
            check("findings per inspection on the Timeline, folded at first", pi.count() == 1 and "closed" in (pi.get_attribute("class") or ""))
            pi.locator(".pn__toggle").click()
            check("…and opens", wait(lambda: page.locator("app-asset-timeline app-severity-chart").is_visible(), 5))
            # a panel folded stays folded
            page.locator("[data-panel='timeline.life'] .pn__toggle").click()
            page.reload(wait_until="load")
            check("a folded panel stays folded on the next visit",
                  wait(lambda: page.locator("[data-panel='timeline.life']").count() == 1, 30) and not page.locator("app-asset-lifeline").is_visible())
            wait(lambda: page.locator(".events li[data-type=inspection]").count() >= 1, 30)
            page.screenshot(path="/out/timeline_events.png", full_page=True)
            check(f"no page errors ({errors[:2]})", not errors)
        finally:
            ctx.close(); b.close()
finally:
    for k in ("asset_events", "findings", "projects"):
        db.execute("delete from records where kind = %s and id like %s", (k, f"{RUN}%"))
    db.execute("delete from records where kind = 'assets' and id = %s", (ASSET,))

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
