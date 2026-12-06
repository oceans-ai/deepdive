"""After-event alerts (functions/src/commercial/weather-event-alerts.ts; api/environment.ts; Home, the asset's Conditions, Admin ›
Organisation; docs/ENVIRONMENT.md), with made-up assets in the North Sea and made-up events, against Open-Meteo's free API:

  - Community: none; Professional: an asset hit by severe weather since its last inspection gets an alert, one per
    episode (events within 3 days), its worst event as headline, its last inspection named; gales alone never;
    events older than 10 days never (a backfill raises nothing);
  - an asset inspected since the event gets none; checking again adds nothing; a new event in the episode extends it;
  - the organisation's level: severe only, then high and severe;
  - an inspection set up after the event: planned; once it is dated: inspected (closed);
  - a new alert is told to the asset's people (a notification: the bell, the daily summary or an email at once), once;
  - acknowledge and dismiss: its editors only;
  - the screens: Home's attention card and list, the asset's Conditions, Admin › Organisation's level.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \\
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 requests 'psycopg[binary]==3.2.3' && python /smoke/event_alerts_smoke.py"
"""
import json, sys, time
sys.path.insert(0, "/smoke")
import psycopg
from stack import api, sign_in

DB = psycopg.connect("postgresql://deepdive:local-dev-password@localhost:5434/deepdive", autocommit=True)
ORG = "example.com"
RUN = f"ea{int(time.time()) % 100000}"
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
saved = {k: get("installation", k) for k in ("environment", "edition")}
org_env = (get("organisations", ORG) or {}).get("environment")
owner = sign_in("tester@example.com")
uid = DB.execute("select id from records where kind = 'users' and data->>'email' = 'tester@example.com'").fetchone()[0]
A, B = f"{RUN}-a", f"{RUN}-b"
PA, PB, PNEW = f"{RUN}pa", f"{RUN}pb", f"{RUN}pn"
CELL = "555_75"
base = {"domain": ORG, "users": [uid], "createdBy": uid, "deleted": False, "assetClass": "wind-turbine", "assetType": "wind-turbine"}
put("assets", A, {**base, "assetName": f"Made-up turbine A {RUN}", "latitude": 55.512, "longitude": 7.488})
put("assets", B, {**base, "assetName": f"Made-up turbine B {RUN}", "latitude": 55.53, "longitude": 7.51})
proj = {"domain": ORG, "users": [uid], "deleted": False, "people": {uid: {"role": "owner"}}, "createdBy": uid}
put("projects", PA, {**proj, "name": f"Spring visit {RUN}", "assetId": A, "inspectionDate": ago(200)})
put("projects", PB, {**proj, "name": f"Visit after the storm {RUN}", "assetId": B, "inspectionDate": ago(1)})


def event(day, kind, sev, peak, unit, label, source="weather", ref="", details=None):
    DB.execute("""insert into env_events (cell, day, kind, source, ref, severity, peak, unit, hours, details) values (%s, %s, %s, %s, %s, %s, %s, %s, 2, %s)
                  on conflict (cell, day, kind, source, ref) do update set severity = excluded.severity, peak = excluded.peak""",
               (CELL, day, kind, source, ref, sev, peak, unit, json.dumps(details or {"label": label})))


def alerts_of(asset):
    s, v = api(owner, "GET", f"/assets/{asset}/event-alerts")
    return v.get("alerts", []) if s == 200 else None


CHECK = f"/orgs/{ORG}/event-alerts/check"
try:
    api(owner, "PUT", "/operator/environment", {"mode": "public", "nonCommercial": True, "backfillDays": 6, "minHours": 1})
    api(owner, "POST", "/operator/environment/run", {"all": True}, timeout=600)
    DB.execute("delete from records where kind = 'event_alerts' and data->>'assetId' = any(%s)", ([A, B],))
    event(ago(4), "storm", "severe", 34.0, "m/s", "Storm")
    event(ago(3), "heavy-rain", "high", 22.0, "mm/h", "Heavy rain")
    event(ago(2), "gale", "minor", 18.0, "m/s", "Gale")
    event(ago(30), "disaster-FL", "severe", None, None, "Flood", "gdacs", "old", {"label": "Flood", "name": "Made-up old flood", "distanceKm": 20})

    print("Who and when")
    put("installation", "edition", {**(saved["edition"] or {}), "level": "community", "label": "Community"})
    s, r = api(owner, "POST", CHECK, {})
    check(f"Community: none ({r})", s == 200 and r.get("raised") == 0 and alerts_of(A) == [])
    put("installation", "edition", {**(saved["edition"] or {}), "level": "professional", "label": "Professional"})
    s, _ = api(owner, "PUT", f"/orgs/{ORG}/environment", {"alertLevel": "severe"})
    s, r = api(owner, "POST", CHECK, {})
    al = alerts_of(A)
    check(f"severe only: the storm ({len(al)} alert, {[e['kind'] for e in al[0]['events']] if al else []}, '{al[0]['headline'] if al else ''}')",
          len(al) == 1 and [e["kind"] for e in al[0]["events"]] == ["storm"] and al[0]["headline"] == "Storm, gusts 34 m/s" and al[0]["status"] == "open")
    check(f"its last inspection named ({al[0].get('lastInspection')})", al and al[0]["lastInspection"]["projectId"] == PA and al[0]["lastInspection"]["date"] == ago(200))
    check(f"inspected since the event: none ({alerts_of(B)})", alerts_of(B) == [])
    notes = [r[0] for r in DB.execute("select data from records where kind = 'notifications' and data->>'title' like %s", (f"%{RUN}%",)).fetchall()]
    check(f"told to the asset's people: a notification for the daily summary or the bell ({[(n['title'], n['link'], n['emailed']) for n in notes]})",
          len(notes) == 1 and notes[0]["userId"] == uid and notes[0]["type"] == "weather" and notes[0]["link"] == {"assetId": A} and "Storm, gusts 34 m/s" in notes[0]["title"])
    api(owner, "PUT", f"/orgs/{ORG}/environment", {"alertLevel": "high"})
    s, r = api(owner, "POST", CHECK, {})
    al = alerts_of(A)
    check(f"high and severe: the heavy rain joins the episode, the gale never ({[e['kind'] for e in al[0]['events']]}), the old flood never",
          len(al) == 1 and [e["kind"] for e in al[0]["events"]] == ["storm", "heavy-rain"])
    s, r = api(owner, "POST", CHECK, {})
    n2 = DB.execute("select count(*) from records where kind = 'notifications' and data->>'title' like %s", (f"%{RUN}%",)).fetchone()[0]
    check(f"an alert extended is not told again ({n2})", n2 == 1)
    check(f"checking again adds nothing ({r})", r.get("raised") == 0 and r.get("updated") == 0 and len(alerts_of(A)) == 1)
    event(ago(1), "high-waves", "high", 7.5, "m", "High waves")
    api(owner, "POST", CHECK, {})
    al = alerts_of(A)
    check(f"a new event in the episode extends it ({len(al)} alert, {len(al[0]['events'])} events, {al[0]['firstDay']} to {al[0]['lastDay']})",
          len(al) == 1 and len(al[0]["events"]) == 3 and al[0]["firstDay"] == ago(4) and al[0]["lastDay"] == ago(1))
    s, o = api(owner, "GET", f"/orgs/{ORG}/event-alerts")
    mine = [a for a in o.get("alerts", []) if a["assetId"] == A]
    check(f"the organisation's list, with the asset's name ({mine[0]['assetName'] if mine else None})", mine and mine[0]["assetName"] == f"Made-up turbine A {RUN}")

    print("The screens")
    from playwright.sync_api import sync_playwright
    from stack import open_signed_in
    with sync_playwright() as pw:
        b = pw.chromium.launch()
        ctx, page, errors = open_signed_in(b, "tester@example.com", "/dashboard", viewport={"width": 1400, "height": 1000})
        card = page.locator("[data-attention=weather]")
        card.wait_for(timeout=60000)
        check(f"Home: the attention card ({card.inner_text()!r})", "hit by severe weather" in card.inner_text())
        card.click()
        row = page.locator(f"[data-part=event-alerts] [data-alert='{A}__{ago(4)}']")
        row.wait_for(timeout=20000)
        check(f"its list: what, when, last inspected ({row.inner_text()[:120]!r})", "Storm, gusts 34 m/s" in row.inner_text() and "Last inspected" in row.inner_text()
              and row.locator("[data-act=ea-plan]").count() == 1)
        page.screenshot(path="/out/event-alerts-home.png")
        page.goto(f"http://localhost:4200/dashboard/assets/{A}/overview", wait_until="load")
        page.locator("[data-part=conditions] [data-part=event-alerts] [data-alert]").wait_for(timeout=60000)
        check("the asset's Conditions: its alert", page.locator("[data-part=conditions] [data-part=event-alerts] [data-alert]").count() == 1)
        page.goto("http://localhost:4200/dashboard/admin/organisation#environment", wait_until="load")
        sel = page.locator("[data-field=alert-level]")
        sel.wait_for(timeout=60000)
        check(f"Admin › Organisation: the level ({sel.input_value()})", sel.input_value() == "high" and not sel.is_disabled())
        check(f"no page errors ({errors})", not errors)
        b.close()

    print("Planned, inspected, decided")
    put("projects", PNEW, {**proj, "name": f"Post-storm check {RUN}", "assetId": A, "inspectionDate": time.strftime("%Y-%m-%d", time.gmtime(time.time() + 5 * 86400))})
    api(owner, "POST", CHECK, {})
    al = alerts_of(A)
    check(f"an inspection set up after it: planned ({al[0]['status']}, {al[0].get('closedBy', {}).get('name')})", al[0]["status"] == "planned" and al[0]["closedBy"]["projectId"] == PNEW)
    put("projects", PNEW, {**proj, "name": f"Post-storm check {RUN}", "assetId": A, "inspectionDate": ago(0)})
    api(owner, "POST", CHECK, {})
    al = alerts_of(A)
    s, o = api(owner, "GET", f"/orgs/{ORG}/event-alerts")
    check(f"once dated: inspected, off the list ({al[0]['status']}; listed {any(a['assetId'] == A for a in o.get('alerts', []))})",
          al[0]["status"] == "inspected" and not any(a["assetId"] == A for a in o.get("alerts", [])))
    s, _ = api(sign_in("outsider@other.example"), "PATCH", f"/event-alerts/{al[0]['id']}", {"status": "dismissed"})
    check(f"only its editors decide ({s})", s in (403, 404))
    s, v = api(owner, "PATCH", f"/event-alerts/{al[0]['id']}", {"status": "dismissed", "note": "Checked on the visit"})
    check(f"dismissed by its editor ({v})", s == 200 and (get("event_alerts", al[0]["id"]) or {}).get("status") == "dismissed")
finally:
    for k, val in saved.items():
        if val is None:
            DB.execute("delete from records where kind = 'installation' and id = %s", (k,))
        else:
            put("installation", k, val)
    o = get("organisations", ORG) or {}
    if org_env is None:
        o.pop("environment", None)
    else:
        o["environment"] = org_env
    put("organisations", ORG, o)
    DB.execute("delete from records where kind = 'event_alerts' and data->>'assetId' = any(%s)", ([A, B],))
    DB.execute("delete from records where kind = 'notifications' and data->>'title' like %s", (f"%{RUN}%",))
    for kind, id in (("assets", A), ("assets", B), ("projects", PA), ("projects", PB), ("projects", PNEW)):
        DB.execute("delete from records where kind = %s and id = %s", (kind, id))
    for t in ("env_days", "env_events", "env_cells"):
        DB.execute(f"delete from {t} where cell = %s", (CELL,))

print(f"{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if results and all(results) else "FAIL")
sys.exit(0 if all(results) else 1)
