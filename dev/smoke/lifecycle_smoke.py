"""An asset's schedule and lifecycle events (the timeline plan, B1: functions/src/schedule.ts, api/lifecycle.ts,
jobs/summaries.ts, jobs/reminders.ts; workspace/asset-schedule, asset-timeline, schedule-page), on a made-up wind
turbine in the demo organisation:

  - its schedule from the library's wind turbine profile: blade inspection, tower and foundation visual, scheduled
    service, each a year apart, drafts, not due yet (nothing done, no commissioning);
  - commissioning recorded: each item due a year after it;
  - a blade inspection: only the blade item moves on (not the tower's visual); an older inspection without a type
    counts by its method;
  - a maintenance event for the scheduled service: that item moves on; the asset's summary carries the schedule and its
    soonest date; the due list names what is due;
  - the asset's own interval (6 months), "not needed", and back to the organisation's; the organisation's own (24
    months) for its turbines; nonsense refused;
  - in the browser: the asset's Schedule panel, the Next due tile naming its item, the panel folded and remembered, a
    lifecycle event added on the timeline, Admin › Inspection schedule.

Made-up records; puts the organisation's schedule back.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 requests 'psycopg[binary]==3.2.3' && python /smoke/lifecycle_smoke.py"
"""
import json, sys, time
from datetime import date, timedelta
sys.path.insert(0, "/smoke")
import psycopg, requests
from playwright.sync_api import sync_playwright
from stack import PEOPLE, open_signed_in

KC, API = "http://localhost:8180/realms/deepdive", "http://localhost:5014/v1"
PG = "postgresql://deepdive:local-dev-password@localhost:5434/deepdive"
RUN = f"lc{int(time.time()) % 100000}"
A = PEOPLE["tester@example.com"]
ASSET = f"{RUN}-tur"
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}")


tok = requests.post(f"{KC}/protocol/openid-connect/token", data={"grant_type": "password", "client_id": "deepdive-app", "username": "tester@example.com",
                                                                "password": "local-dev-password"}, timeout=30).json()["access_token"]
call = lambda method, path, body=None: requests.request(method, f"{API}{path}", json=body, headers={"Authorization": f"Bearer {tok}"}, timeout=60)
db = psycopg.connect(PG, autocommit=True)
put = lambda kind, id, data: db.execute("insert into records (kind, id, data) values (%s, %s, %s) on conflict (kind, id) do update set data = excluded.data",
                                        (kind, id, json.dumps(data)))


def sched():
    return {i["key"]: i for i in call("GET", f"/assets/{ASSET}/schedule").json()["items"]}


def summary():
    r = db.execute("select data->'summary' from records where kind = 'assets' and id = %s", (ASSET,)).fetchone()
    return (r and r[0]) or {}


def wait(cond, secs):
    end = time.time() + secs
    while time.time() < end:
        v = cond()
        if v: return v
        time.sleep(0.5)
    return None


org_before = db.execute("select data->'schedules' from records where kind = 'organisations' and id = 'example.com'").fetchone()[0]
try:
    put("assets", ASSET, {"assetName": f"Made-up turbine {RUN}", "domain": "example.com", "siteId": "demo-site-1", "assetClass": "wind-turbine",
                          "users": [A], "createdBy": A})
    time.sleep(1)

    print("From the profile")
    s = sched()
    check(f"the wind turbine's items, a year apart, drafts ({ {k: (v['everyMonths'], v['from'], v['draft']) for k, v in s.items()} })",
          set(s) == {"drone-blade-inspection", "tower-foundation", "scheduled-service"} and all(v["everyMonths"] == 12 and v["from"] == "profile" and v["draft"] for v in s.values()))
    check("not due yet: nothing done, no commissioning", all(v["nextDue"] is None for v in s.values()))

    print("Commissioning")
    r = call("POST", f"/assets/{ASSET}/events", {"type": "commissioning", "date": "2025-03-10", "title": "Commissioned"})
    s = sched()
    check(f"each item due a year after it ({r.status_code}, {s['tower-foundation']['nextDue']})", r.status_code == 200 and all(v["nextDue"] == "2026-03-10" for v in s.values()))

    print("Inspections")
    put("projects", f"{RUN}-p1", {"name": f"Blades {RUN}", "domain": "example.com", "assetId": ASSET, "inspectionDate": "2026-02-01",
                                  "inspectionTypeKey": "drone-blade-inspection", "methods": ["visual"], "projectType": "visual", "deleted": False,
                                  "people": {A: {"role": "owner"}}})
    s = sched()
    check(f"a blade inspection: the blade item moves on, not the tower's visual ({s['drone-blade-inspection']['nextDue']}, {s['tower-foundation']['nextDue']})",
          s["drone-blade-inspection"]["nextDue"] == "2027-02-01" and s["drone-blade-inspection"]["lastId"] == f"{RUN}-p1" and s["tower-foundation"]["nextDue"] == "2026-03-10")

    print("Maintenance")
    r = call("POST", f"/assets/{ASSET}/events", {"type": "maintenance", "date": "2025-01-05", "title": "Yearly service", "scheduleKey": "scheduled-service"})
    s = sched()
    check(f"done for the scheduled service: it moves on ({s['scheduled-service']['nextDue']}: overdue)", r.status_code == 200 and s["scheduled-service"]["nextDue"] == "2026-01-05")
    bad = call("POST", f"/assets/{ASSET}/events", {"type": "maintenance", "date": "2025-01-05", "title": "x", "scheduleKey": "drone-blade-inspection"})
    check(f"for an item that isn't maintenance: refused ({bad.status_code})", bad.status_code == 400)
    bad = call("POST", f"/assets/{ASSET}/events", {"type": "party", "date": "2025-01-05", "title": "x"})
    check(f"an unknown kind of event: refused ({bad.status_code})", bad.status_code == 400)
    sm = wait(lambda: (lambda x: x if len(x.get("schedule") or []) == 3 and any(i["nextDue"] == "2026-01-05" for i in x["schedule"]) else None)(summary()), 20) or {}
    check(f"the asset's summary carries the schedule, its next due the soonest ({sm.get('nextDue')})", sm.get("nextDue") == "2026-01-05")
    r = call("POST", "/orgs/example.com/due-list/email")
    mail = wait(lambda: db.execute("select data from records where kind = 'mail' and data->'message'->>'html' like %s order by updated_at desc limit 1",
                                   (f"%Made-up turbine {RUN}%",)).fetchone(), 20)
    check(f"the due list names what is due ({r.status_code})", mail is not None and "Scheduled service" in mail[0]["message"]["html"])

    print("Intervals")
    s = {i["key"]: i for i in call("PUT", f"/assets/{ASSET}/schedule", {"drone-blade-inspection": 6}).json()["items"]}
    check(f"the asset's own: 6 months ({s['drone-blade-inspection']['nextDue']}, {s['drone-blade-inspection']['from']})",
          s["drone-blade-inspection"]["nextDue"] == "2026-08-01" and s["drone-blade-inspection"]["from"] == "asset")
    s = {i["key"]: i for i in call("PUT", f"/assets/{ASSET}/schedule", {"scheduled-service": 0}).json()["items"]}
    check("not needed: no due date", s["scheduled-service"]["off"] and s["scheduled-service"]["nextDue"] is None)
    s = {i["key"]: i for i in call("PUT", f"/assets/{ASSET}/schedule", {"scheduled-service": None, "drone-blade-inspection": None}).json()["items"]}
    check("back to the organisation's", s["scheduled-service"]["from"] == "profile" and s["drone-blade-inspection"]["everyMonths"] == 12)
    check(f"nonsense refused ({call('PUT', f'/assets/{ASSET}/schedule', {'drone-blade-inspection': 9999}).status_code}, "
          f"{call('PUT', f'/assets/{ASSET}/schedule', {'not-an-item': 3}).status_code})",
          call("PUT", f"/assets/{ASSET}/schedule", {"drone-blade-inspection": 9999}).status_code == 400
          and call("PUT", f"/assets/{ASSET}/schedule", {"not-an-item": 3}).status_code == 400)
    r = call("PUT", "/orgs/example.com/schedules", {"assetClass": "wind-turbine", "months": {"tower-foundation": 24}})
    s = sched()
    check(f"the organisation's own for its turbines: 24 months ({r.status_code}, {s['tower-foundation']['nextDue']}, {s['tower-foundation']['from']})",
          r.status_code == 200 and s["tower-foundation"]["from"] == "organisation" and s["tower-foundation"]["nextDue"] == "2027-03-10")
    o = call("GET", "/orgs/example.com/schedules").json()
    w = next((c for c in o["classes"] if c["assetClass"] == "wind-turbine"), {})
    check(f"the organisation's view: default and its own ({[(i['key'], i['defaultMonths'], i['orgMonths']) for i in w.get('items', [])]})",
          any(i["key"] == "tower-foundation" and i["defaultMonths"] == 12 and i["orgMonths"] == 24 for i in w.get("items", [])))

    print("In the browser")
    with sync_playwright() as p:
        b = p.chromium.launch()
        ctx, page, errors = open_signed_in(b, "tester@example.com", wait_ms=2000, viewport={"width": 1400, "height": 1000})
        try:
            page.goto(f"http://localhost:4200/dashboard/assets/{ASSET}/overview", wait_until="load")
            panel = page.locator("app-asset-schedule")
            check("the asset's Schedule panel lists its items", wait(lambda: panel.locator("[data-item]").count() == 3, 30))
            check("overdue shown", "overdue" in panel.locator("[data-item=scheduled-service]").inner_text())
            what = page.locator("app-asset-overview .due-what")
            check(f"the Next due tile names the schedule's item ({what.inner_text() if what.count() else ''})",
                  wait(lambda: what.count() == 1 and what.inner_text().strip() != "" and what.inner_text().strip() in panel.inner_text(), 10))
            check("findings per inspection are on the Timeline, not the Overview", page.locator("app-asset-overview app-severity-chart").count() == 0)
            # a large panel folds, and stays folded on the next visit
            page.locator("[data-panel='overview.schedule'] .pn__toggle").click()
            check("the Schedule panel folds", wait(lambda: not panel.is_visible(), 5))
            page.reload(wait_until="load")
            check("…and stays folded on the next visit, with a line saying what it holds",
                  wait(lambda: page.locator("[data-panel='overview.schedule']").count() == 1, 30) and not page.locator("app-asset-schedule").is_visible()
                  and page.locator("[data-panel='overview.schedule'] .pn__sum").inner_text().strip() != "")
            page.locator("[data-panel='overview.schedule'] .pn__toggle").click()
            check("…and opens again", wait(lambda: page.locator("app-asset-schedule").is_visible(), 5))
            page.screenshot(path="/out/lifecycle_schedule.png", full_page=True)
            page.goto(f"http://localhost:4200/dashboard/assets/{ASSET}/timeline", wait_until="load")
            page.locator("[data-act=add-event]").click()
            f = page.locator("[data-part=event-form]")
            f.locator("[data-field=type]").select_option("storm")
            f.locator("[data-field=date]").fill("2026-01-20")
            f.locator("[data-field=title]").fill(f"Made-up storm {RUN}")
            f.locator("[data-act=save-event]").click()
            check("a lifecycle event added on the timeline", wait(lambda: page.locator(".events li.event", has_text=f"Made-up storm {RUN}").count() == 1, 15))
            page.screenshot(path="/out/lifecycle_timeline.png", full_page=True)
            page.goto("http://localhost:4200/dashboard/admin/schedule", wait_until="load")
            cls = page.locator("[data-class=wind-turbine]")
            check("Admin › Inspection schedule: the turbines' items, the organisation's 24 months",
                  wait(lambda: cls.count() == 1 and cls.locator("[data-cell='tower-foundation.months']").input_value() == "24", 30))
            page.screenshot(path="/out/lifecycle_admin.png", full_page=True)
            check(f"no page errors ({errors[:2]})", not errors)
        finally:
            ctx.close(); b.close()
finally:
    db.execute("update records set data = jsonb_set(data, '{schedules}', %s::jsonb) where kind = 'organisations' and id = 'example.com'",
               (json.dumps(org_before or {}),))
    db.execute("delete from records where kind = 'asset_events' and data->>'assetId' = %s", (ASSET,))
    db.execute("delete from records where kind = 'projects' and id like %s", (f"{RUN}%",))
    db.execute("delete from records where kind = 'assets' and id = %s", (ASSET,))
    db.execute("delete from records where kind = 'mail' and data->'message'->>'html' like %s", (f"%Made-up turbine {RUN}%",))

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
