"""Weather in the Timeline, Compare and a defect's history (the weather plan, view 2; functions/src/environment/exposure.ts;
models/exposure.ts; docs/ENVIRONMENT.md), with a made-up asset in the North Sea, two made-up inspections, a defect
linked across them and made-up events, against Open-Meteo's free API:

  - a span's exposure (GET …/exposure?from&to): its events counted, its rain as the stored days say; the asset's
    events alone (…/environment/events);
  - the Timeline: the later inspection says what the asset went through since the one before; severe weather as rows
    of its own (high and severe only), filtered on their own;
  - Compare: what it went through between the two dates;
  - Review: the defect's history says what it went through since it was first seen.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \\
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 requests 'psycopg[binary]==3.2.3' && python /smoke/weather_timeline_smoke.py"
"""
import json, sys, time
sys.path.insert(0, "/smoke")
import psycopg
from stack import api, sign_in

DB = psycopg.connect("postgresql://deepdive:local-dev-password@localhost:5434/deepdive", autocommit=True)
ORG = "example.com"
RUN = f"wt{int(time.time()) % 100000}"
APP = "http://localhost:4200"
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}", flush=True)


def put(kind, id, data):
    DB.execute("insert into records (kind, id, data) values (%s, %s, %s) on conflict (kind, id) do update set data = excluded.data", (kind, id, json.dumps(data)))


def get(kind, id):
    r = DB.execute("select data from records where kind = %s and id = %s", (kind, id)).fetchone()
    return r[0] if r else None


ago = lambda n: time.strftime("%Y-%m-%d", time.gmtime(time.time() - n * 86400))
saved = get("installation", "environment")
owner = sign_in("tester@example.com")
uid = DB.execute("select id from records where kind = 'users' and data->>'email' = 'tester@example.com'").fetchone()[0]
A, P1, P2, IMG1, IMG2, F1, F2, DEF = (f"{RUN}{x}" for x in ("-a", "p1", "p2", "-i1", "-i2", "-f1", "-f2", "-d"))
CELL = "555_75"
put("assets", A, {"domain": ORG, "users": [uid], "createdBy": uid, "deleted": False, "assetClass": "wind-turbine", "assetType": "wind-turbine",
                  "assetName": f"Made-up turbine {RUN}", "latitude": 55.512, "longitude": 7.488})
proj = {"domain": ORG, "users": [uid], "deleted": False, "people": {uid: {"role": "owner"}}, "createdBy": uid, "assetId": A, "methods": ["visual"]}
put("projects", P1, {**proj, "name": f"First visit {RUN}", "inspectionDate": ago(9)})
put("projects", P2, {**proj, "name": f"Second visit {RUN}", "inspectionDate": ago(3)})
for img, p in ((IMG1, P1), (IMG2, P2)):
    put("images", img, {"projectId": p, "assetId": A, "fileName": f"{img}.jpg", "deleted": False, "domain": ORG, "metaData": {}})
for f, p, img, sev in ((F1, P1, IMG1, 1), (F2, P2, IMG2, 2)):
    put("findings", f, {"assetId": A, "projectId": p, "imageId": img, "evidenceId": f"images_{img}", "domain": ORG, "defectClass": "Leading edge erosion",
                        "severity": sev, "severityLabel": "Minor" if sev == 1 else "Moderate", "defectId": DEF, "deleted": False, "createdBy": uid,
                        "geometry": {"type": "rect", "points": [[10, 10], [60, 60]]}})
try:
    api(owner, "PUT", "/operator/environment", {"mode": "public", "nonCommercial": True, "backfillDays": 12, "minHours": 1})
    api(owner, "POST", "/operator/environment/run", {"all": True}, timeout=600)
    for day, kind, sev, peak, unit, label in ((ago(6), "storm", "severe", 33.0, "m/s", "Storm"), (ago(5), "heavy-rain", "moderate", 12.0, "mm/h", "Heavy rain")):
        DB.execute("""insert into env_events (cell, day, kind, source, ref, severity, peak, unit, hours, details) values (%s, %s, %s, 'weather', '', %s, %s, %s, 2, %s)
                      on conflict (cell, day, kind, source, ref) do update set severity = excluded.severity, peak = excluded.peak""", (CELL, day, kind, sev, peak, unit, json.dumps({"label": label})))
    DB.execute("delete from records where kind = 'exposure' and data->>'assetId' = %s", (A,))

    print("The span")
    s, x = api(owner, "GET", f"/assets/{A}/exposure?from={ago(9)}&to={ago(3)}")
    p = x.get("profile") or {}
    rows = [r[0] for r in DB.execute("select data from env_days where cell = %s and source = 'open-meteo' and day > %s and day <= %s", (CELL, ago(9), ago(3))).fetchall()]
    rain = sum(r["s"].get("precip", {}).get("sum", 0) for r in rows)
    check(f"a span's exposure: its events ({p.get('events', {}).get('counts')}), rain {p.get('rain', {}).get('totalMm')} mm (the days say {rain:.1f})",
          s == 200 and p["events"]["counts"].get("storm") == 1 and p["events"]["counts"].get("heavy-rain", 0) >= 1 and abs(p["rain"]["totalMm"] - rain) < 0.11 and p["coverage"]["days"] == 6)
    s, e = api(owner, "GET", f"/assets/{A}/environment/events?from={ago(12)}&to={ago(0)}")
    check(f"its events alone ({[x['kind'] for x in e.get('events', [])]})", s == 200 and {"storm", "heavy-rain"} <= {x["kind"] for x in e["events"]})
    s, _ = api(owner, "GET", f"/assets/{A}/exposure?from={ago(3)}&to={ago(9)}")
    check(f"from after to refused ({s})", s == 400)

    print("The screens")
    from playwright.sync_api import sync_playwright
    from stack import open_signed_in
    with sync_playwright() as pw:
        b = pw.chromium.launch()
        ctx, page, errors = open_signed_in(b, "tester@example.com", f"/dashboard/assets/{A}/timeline", viewport={"width": 1400, "height": 1100})
        page.locator("[data-part=events] [data-type=inspection]").first.wait_for(timeout=60000)
        since = page.locator("[data-part=events] [data-part=since-before]")
        try:
            since.first.wait_for(timeout=60000)
        except Exception:
            # missed once in ten full runs (2026-12-05), not again alone: what the page would have been given, and how it looked
            s, x = api(owner, "GET", f"/assets/{A}/exposure")
            print(f"  (no since-before line: exposure {s}, gaps {[(g.get('projectId'), bool(g.get('profile'))) for g in (x or {}).get('gaps', [])]}; errors {errors[:3]})")
            page.screenshot(path="/out/weather-timeline-missed.png", full_page=True)
        txt = " | ".join(since.all_inner_texts())
        check(f"Timeline: since the one before ({txt[:160]!r})", "Since the previous inspection: 1 storm · 1 heavy rain" in txt and "mm rain" in txt)
        wx = page.locator("[data-part=events] li[data-type=weather]")
        check(f"severe weather as rows, high and severe only ({wx.count()}: {wx.first.inner_text()[:60] if wx.count() else ''!r})", wx.count() == 1 and "Storm" in wx.first.inner_text())
        page.screenshot(path="/out/weather-timeline.png", full_page=True)
        page.goto(f"{APP}/dashboard/assets/{A}/compare?from={ago(9)}&to={ago(3)}", wait_until="load")
        panel = page.locator("[data-part=exposure-between]")
        panel.locator("[data-exp=rain]").wait_for(timeout=60000)
        check(f"Compare: what it went through between the dates ({panel.inner_text()[:120]!r})",
              panel.locator("[data-count=storm]").count() == 1 and panel.locator("[data-count=heavy-rain]").count() == 1 and "Data for 6 of 6 days" in panel.inner_text())
        page.goto(f"{APP}/dashboard/projects/{P2}/review?item=images_{IMG2}&finding={F2}", wait_until="load")
        sf = page.locator("[data-part=since-first-seen]")
        sf.wait_for(timeout=60000)
        check(f"Review: the defect since first seen ({sf.inner_text()[:140]!r})", f"Since first seen ({ago(9)})" in sf.inner_text() and "1 storm" in sf.inner_text())
        check(f"no page errors ({errors})", not errors)
        b.close()
finally:
    if saved is None:
        DB.execute("delete from records where kind = 'installation' and id = 'environment'")
    else:
        put("installation", "environment", saved)
    for kind, id in (("assets", A), ("projects", P1), ("projects", P2), ("images", IMG1), ("images", IMG2), ("findings", F1), ("findings", F2)):
        DB.execute("delete from records where kind = %s and id = %s", (kind, id))
    DB.execute("delete from records where kind in ('exposure', 'event_alerts', 'evidence') and data->>'assetId' = %s", (A,))
    for t in ("env_days", "env_events", "env_cells"):
        DB.execute(f"delete from {t} where cell = %s", (CELL,))

print(f"{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if results and all(results) else "FAIL")
sys.exit(0 if all(results) else 1)
