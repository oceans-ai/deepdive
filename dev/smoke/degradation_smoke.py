"""Degradation against exposure, forecast warnings and storm-triggered recommendations (step E6;
functions/src/commercial/weather-degradation.ts, weather-forecast-warnings.ts, weather-event-alerts.ts; docs/ENVIRONMENT.md), with five
made-up turbines in the Barents Sea, made-up weather (no fetching) and made-up findings:

  - each period between two inspections is windier or calmer; the windier, the more new leading-edge erosion, and the
    faster the tracked erosion grows: Enterprise finds both (gales, clear and strong); Professional is told it is
    Enterprise; an asset's own view keeps its classes only;
  - a storm in the forecast at a turbine with defects open: a warning (Professional), naming the erosion linked with
    gales (Enterprise); gales alone forecast, a warning only where its history links them (Enterprise); cleared when the
    forecast calms;
  - a severe storm since the last inspection: an alert and an inspection of the open defects proposed, its reason
    naming the link; none when the organisation turned it off;
  - an outside system following the event feed (a service account) gets the weather alerts, the forecast one marked,
    the storm's with its proposed inspection;
  - the screens: the organisation's Weather and wear page, the asset's Conditions, Home's warnings.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v "$PWD/sdk:/sdk:ro" -v $HOME/bakeoff-data/shots/api:/out mcr.microsoft.com/playwright/python:v1.49.0-noble \\
      bash -c "pip install -q playwright==1.49.0 requests 'psycopg[binary]==3.2.3' && python /smoke/degradation_smoke.py"
"""
import json, os, sys, time
from datetime import datetime, timedelta, timezone
sys.path.insert(0, "/smoke")
import psycopg
from stack import PEOPLE, api, sign_in
from stubs import FeedPoller, ServiceAccount

DB = psycopg.connect("postgresql://deepdive:local-dev-password@localhost:5434/deepdive", autocommit=True)
ORG, A = "example.com", PEOPLE["tester@example.com"]
RUN = f"dg{int(time.time()) % 100000}"
UI = os.environ.get("UI", "1") == "1"
results = []
put = lambda kind, id, data: DB.execute("insert into records (kind, id, data) values (%s, %s, %s) on conflict (kind, id) do update set data = excluded.data", (kind, id, json.dumps(data)))
get = lambda kind, id: (DB.execute("select data from records where kind = %s and id = %s", (kind, id)).fetchone() or [None])[0]
TODAY = datetime.now(timezone.utc).date()
day = lambda n: (TODAY + timedelta(days=n)).isoformat()
LATS = [71.0, 71.5, 72.0, 72.5, 73.0]
CELLS = [f"{int(round(la * 10))}_300" for la in LATS]
T = [f"{RUN}-t{i}" for i in range(5)]
VISITS = [-260, -180, -100, -20]
# how windy each period is (gale hours a day), every period different
WINDY = [[3, 11, 6], [14, 1, 9], [7, 12, 0], [10, 4, 13], [2, 8, 5]]


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}", flush=True)


def call(method, path, body=None, **kw):
    global owner
    for _ in range(10):
        s, b = api(owner, method, path, body, **kw)
        if s == 401:
            owner = sign_in("tester@example.com"); continue
        if s != 429:
            return s, b
        time.sleep(6)
    return s, b


def summary(v):
    out = {}
    for k, xs in v.items():
        xs = [x for x in xs if x is not None]
        out[k] = {"min": min(xs), "max": max(xs), "mean": round(sum(xs) / len(xs), 3), "n": len(xs), **({"sum": round(sum(xs), 3)} if k == "precip" else {})}
    return out


def weather(cell, windy):
    rows = []
    for n in range(VISITS[0] - 10, 0):
        g = 0
        for j in range(3):
            if VISITS[j] < n <= VISITS[j + 1]:
                g = windy[j]
        v = {"gust": [20.0] * g + [8.0] * (24 - g), "wind": [12.0] * g + [5.0] * (24 - g), "temp": [5.0] * 24, "precip": [0.0] * 24, "rh": [60.0] * 24}
        rows.append((cell, day(n), json.dumps({"v": v, "s": summary(v)})))
    with DB.cursor() as c:
        c.executemany("""insert into env_days (cell, day, source, quality, data) values (%s, %s, 'open-meteo', 'final', %s)
                         on conflict (cell, day, source) do update set data = excluded.data""", rows)


def forecast(cell, hours_storm=0, hours_gale=0):
    time_, gust = [], []
    for d in range(7):
        for h in range(24):
            time_.append(f"{day(d)}T{h:02d}:00Z")
            gust.append(28.0 if d == 1 and h < hours_storm else 20.0 if d == 2 and h < hours_gale else 7.0)
    n = len(time_)
    data = {"time": time_, "values": {"gust": gust, "wind": [x * 0.6 for x in gust], "temp": [5.0] * n, "precip": [0.0] * n, "rh": [60.0] * n}}
    DB.execute("""insert into env_forecasts (cell, fetched_at, data) values (%s, now(), %s::jsonb)
                  on conflict (cell) do update set fetched_at = now(), data = excluded.data""", (cell, json.dumps(data)))


def edition(level):
    put("installation", "edition", {**(saved["edition"] or {}), "level": level, "label": level.title()})


owner = sign_in("tester@example.com")
saved = {k: get("installation", k) for k in ("environment", "edition")}
org_env = (get("organisations", ORG) or {}).get("environment")
feed_sa = poller = None
try:
    put("installation", "environment", {**(saved["environment"] or {}), "mode": "public", "nonCommercial": True})
    for i, t in enumerate(T):
        put("assets", t, {"assetName": f"Made-up turbine {i + 1} {RUN}", "domain": ORG, "ownerOrg": ORG, "siteId": "demo-site-1", "assetClass": "wind-turbine",
                          "users": [A], "createdBy": A, "latitude": LATS[i], "longitude": 30.0, "deleted": False})
        weather(CELLS[i], WINDY[i])
        for j, v in enumerate(VISITS):
            pid = f"{t}-p{j}"
            put("projects", pid, {"name": f"Made-up survey {j + 1}", "domain": ORG, "ownerOrg": ORG, "assetId": t, "inspectionDate": day(v), "deleted": False,
                                  "methods": ["visual"], "projectType": "visual", "people": {A: {"role": "owner", "readonly": False}}})
            # one erosion tracked along the visits, growing with the wind; new ones at each visit, more after windier periods
            grown = 50 + sum(5 * WINDY[i][k] for k in range(j))
            put("findings", f"{t}-track-{j}", {"projectId": pid, "assetId": t, "domain": ORG, "defectClass": "Leading edge erosion", "severity": 1, "status": "open",
                                                 "values": {"blade": "A", "distanceFromRoot": 30}, "measurements": {"lengthMm": grown}, "defectId": f"{t}-track-0"})
            for k in range(WINDY[i][j - 1] // 3 if j else 1):
                put("findings", f"{t}-new-{j}-{k}", {"projectId": pid, "assetId": t, "domain": ORG, "defectClass": "Leading edge erosion", "severity": 1, "status": "open",
                                                       "values": {"blade": "B", "distanceFromRoot": 5 + 3 * k + j}})

    print("Set up: an outside system following the event feed")
    oapi = lambda m, p, b=None: call(m, p, b)
    edition("enterprise")
    feed_sa = ServiceAccount(oapi, ORG, f"Ops poller {RUN}", f"{ORG}--inspector", scopes=["read:events", "read:weather"])
    poller = FeedPoller(feed_sa.client, ORG, types=["weather.alert"])

    print("Degradation against exposure")
    edition("professional")
    s, d = call("GET", f"/orgs/{ORG}/degradation")
    check(f"Professional: Enterprise's ({s}, {d.get('needs')})", s == 200 and d.get("needs") == "enterprise" and d["groups"] == [])
    edition("enterprise")
    s, d = call("GET", f"/orgs/{ORG}/degradation?refresh=1", timeout=600)
    mine = [g for g in d.get("groups", []) if g["classKey"] == "leading edge erosion" and g["assetClass"] in ("wind-turbine", None)]
    app = next((g for g in mine if g["kind"] == "appearance" and g["assetClass"] == "wind-turbine"), None)
    grow = next((g for g in mine if g["kind"] == "growth" and g.get("measure") == "lengthMm"), None)
    gale = lambda g: next((x for x in (g or {}).get("drivers", []) if x["key"] == "gale"), {})
    ours = lambda g: [p for p in (g or {}).get("points", []) if (p.get("assetId") or "").startswith(RUN)]
    check(f"periods counted ({d.get('periods')}; ours in new erosion {len(ours(app))})", s == 200 and len(ours(app)) == 15)
    check(f"new erosion comes with gales ({gale(app)})", gale(app).get("rho", 0) >= 0.5 and gale(app).get("clear") and gale(app).get("strength") == "strong"
          and gale(app)["high"] > gale(app)["low"])
    check(f"tracked erosion grows faster with gales ({gale(grow)}; {len(ours(grow))} steps of ours)", len(ours(grow)) == 15 and gale(grow).get("rho", 0) >= 0.9 and gale(grow).get("clear"))
    check(f"drivers that didn't vary left out ({[x['key'] for x in (app or {}).get('drivers', [])]})", not any(x["key"] in ("rain", "freezeThaw", "heat") for x in (app or {}).get("drivers", [])))
    s, ad = call("GET", f"/assets/{T[0]}/degradation")
    check(f"an asset's own: its classes only ({s}; {sorted({g['defectClass'] for g in ad.get('groups', [])})})",
          s == 200 and ad["groups"] and all(g["classKey"] == "leading edge erosion" or g["defectClass"].lower() == "leading edge erosion" for g in ad["groups"]))
    r = feed_sa.client.request("GET", f"/orgs/{ORG}/degradation")
    check(f"read by the outside system with its weather scope ({len(r.get('groups', []))} groups)", any(g["classKey"] == "leading edge erosion" for g in r.get("groups", [])))

    print("Forecast warnings")
    forecast(CELLS[0], hours_storm=4)
    forecast(CELLS[1], hours_gale=5)
    edition("professional")
    s, c = call("POST", f"/orgs/{ORG}/event-alerts/check?forecast=1", {"assetIds": T[:2]})
    w0 = get("event_alerts", f"{T[0]}__f{day(1)}")
    w1 = [x for x in DB.execute("select data from records where kind = 'event_alerts' and data->>'assetId' = %s", (T[1],)).fetchall()]
    check(f"Professional: a storm coming to a turbine with defects open ({s}, {c.get('forecast')}; {w0 and w0['headline']}, {w0 and w0['openDefects']} open)",
          w0 and w0["forecast"] and w0["severity"] == "high" and "Storm, gusts 28" in w0["headline"] and w0["openDefects"] >= 2 and w0["related"] == [])
    check(f"gales alone: nothing on Professional ({len(w1)})", not w1)
    edition("enterprise")
    call("POST", f"/orgs/{ORG}/event-alerts/check?forecast=1", {"assetIds": T[:2]})
    w0 = get("event_alerts", f"{T[0]}__f{day(1)}")
    w1 = get("event_alerts", f"{T[1]}__f{day(2)}")
    rel = (w0 or {}).get("related", [])
    check(f"Enterprise: the storm warning names the erosion its history links with gales ({[(r['defectClass'], r['driver'], r['rho']) for r in rel]})",
          any(r["defectClass"] == "Leading edge erosion" and r["driver"] == "gale" for r in rel))
    check(f"and gales alone, where its history links them ({w1 and (w1['headline'], w1['severity'])})", w1 and w1["forecast"] and "Gales" in w1["headline"] and w1["severity"] == "high")
    s, al = call("GET", f"/orgs/{ORG}/event-alerts")
    check(f"on the organisation's list ({sum(1 for a in al.get('alerts', []) if a['assetId'] in T)} of ours)", {a["assetId"] for a in al.get("alerts", []) if a.get("forecast")} >= {T[0], T[1]})
    forecast(CELLS[1])
    call("POST", f"/orgs/{ORG}/event-alerts/check?forecast=1", {"assetIds": [T[1]]})
    check(f"cleared when the forecast calms ({(get('event_alerts', f'{T[1]}__f{day(2)}') or {}).get('status')})", (get("event_alerts", f"{T[1]}__f{day(2)}") or {}).get("status") == "cleared")
    fw = poller.wait("weather.alert", lambda e: e["data"]["alert"]["id"] == f"{T[0]}__f{day(1)}")
    check(f"the outside system got the forecast warning, marked ({fw and fw[0]['data']['alert'].get('forecast')})", fw and fw[0]["data"]["alert"]["forecast"] is True)

    print("Storm-triggered recommendations")
    s, b = call("PUT", f"/orgs/{ORG}/environment", {"recommendAfter": "sometimes"})
    check(f"a wrong level refused ({s})", s == 400)
    s, b = call("PUT", f"/orgs/{ORG}/environment", {"recommendAfter": "severe"})
    for i in (2, 3):
        DB.execute("""insert into env_events (cell, day, kind, source, ref, severity, peak, unit, hours, details) values (%s, %s, 'storm', 'weather', '', 'severe', 34, 'm/s', 5, %s)
                      on conflict (cell, day, kind, source, ref) do update set severity = excluded.severity""", (CELLS[i], day(-3), json.dumps({"label": "Storm"})))
    call("POST", f"/orgs/{ORG}/event-alerts/check", {})
    a2 = get("event_alerts", f"{T[2]}__{day(-3)}")
    rec = get("recommendations", (a2 or {}).get("recommendation", {}).get("id", "-"))
    check(f"a severe storm since the last inspection: an alert with an inspection proposed ({a2 and a2.get('recommendation')})", a2 and a2.get("recommendation", {}).get("cases", 0) >= 1)
    check(f"the proposal: inspect its open defects by 30 days after, for someone to decide ({rec and (rec['action'], rec['status'], rec['urgency'], rec['proposedByName'])})",
          rec and rec["action"] == "inspect" and rec["status"] == "proposed" and rec["urgency"] == {"kind": "by", "date": day(27)} and rec["proposedBy"] == "deepdive"
          and len(rec["caseIds"]) == a2["recommendation"]["cases"])
    check(f"its reason names the link ({rec and rec['reason'][-170:]!r})", rec and "Leading edge erosion came or grew more where gale hours were more" in rec["reason"] and "ρ" in rec["reason"])
    s, lst = call("GET", f"/assets/{T[2]}/recommendations")
    check(f"listed with the asset's recommendations ({s}, {[sorted(x)[:6] for x in lst.get('recommendations', [])][:2]})", any(x.get("id") == (a2 or {}).get("recommendation", {}).get("id") for x in lst.get("recommendations", [])))
    s, b = call("PUT", f"/orgs/{ORG}/environment", {"recommendAfter": "off"})
    DB.execute("delete from records where kind = 'event_alerts' and data->>'assetId' = %s", (T[3],))
    call("POST", f"/orgs/{ORG}/event-alerts/check", {})
    a3 = get("event_alerts", f"{T[3]}__{day(-3)}")
    check(f"turned off: the alert alone ({s}; {a3 and a3.get('recommendation')})", s == 200 and a3 and not a3.get("recommendation"))
    st = poller.wait("weather.alert", lambda e: e["data"]["alert"]["id"] == f"{T[2]}__{day(-3)}")
    check(f"the outside system got the storm's alert with its proposed inspection ({st and st[0]['data']['alert'].get('recommendation')})",
          st and st[0]["data"]["alert"]["recommendation"] and st[0]["data"]["alert"]["recommendation"]["id"] == a2["recommendation"]["id"] and st[0]["data"]["alert"]["forecast"] is False)
    check(f"the poller had no errors ({poller.errors[:2]})", not poller.errors)

    if UI:
        print("In the app")
        from playwright.sync_api import sync_playwright
        from stack import open_signed_in
        with sync_playwright() as pw:
            br = pw.chromium.launch()
            ctx, page, errors = open_signed_in(br, "tester@example.com", "/dashboard/weather-and-wear", wait_ms=3000, viewport={"width": 1400, "height": 1100})
            g = page.locator("[data-group='appearance|wind-turbine|leading edge erosion']")
            g.wait_for(timeout=120000)
            check(f"Weather and wear: new erosion with gales ({g.locator('[data-driver=gale]').first.inner_text()[:80]!r})",
                  "strong" in g.locator("[data-driver=gale]").first.inner_text().lower())
            g.locator("[data-driver=gale]").first.click()
            page.locator("[data-part=dw-scatter] circle").first.wait_for(timeout=20000)
            check(f"a driver chosen: its periods drawn ({page.locator('[data-part=dw-scatter] circle').count()})", page.locator("[data-part=dw-scatter] circle").count() >= 15)
            page.screenshot(path="/out/weather-and-wear.png", full_page=False)
            page.goto(f"http://localhost:4200/dashboard/assets/{T[0]}/overview")
            wv = page.locator("app-asset-conditions [data-part=asset-wear]")
            wv.wait_for(timeout=60000)
            check(f"the asset's Conditions: what its defects go with ({wv.inner_text()[:100]!r})", "Leading edge erosion" in wv.inner_text() and "Gale" in wv.inner_text())
            fa = page.locator(f"app-asset-conditions [data-alert='{T[0]}__f{day(1)}']")
            check(f"and the warning of the storm to come ({fa.count() and fa.inner_text()[:100]!r})", fa.count() == 1 and "Forecast" in fa.inner_text())
            wv.scroll_into_view_if_needed(); page.screenshot(path="/out/asset-wear.png", full_page=False)
            page.goto("http://localhost:4200/dashboard/home")
            page.locator("[data-attention=weather]").wait_for(timeout=60000)
            check(f"Home: a card for the storm to come too ({page.locator('[data-attention=weather-coming]').inner_text()[:60]!r})", page.locator("[data-attention=weather-coming]").count() == 1)
            page.locator("[data-attention=weather]").click()
            hw = page.locator(f"[data-alert='{T[2]}__{day(-3)}']")
            hw.wait_for(timeout=60000)
            check(f"Home: the storm's alert says an inspection is proposed ({hw.inner_text()[:140]!r})", hw.locator("[data-part=ea-proposed]").count() == 1)
            check(f"no page errors ({errors[:2]})", not errors)
            br.close()
finally:
    if poller:
        poller.stop()
    if feed_sa:
        feed_sa.remove()
    for k, v in saved.items():
        if v is None:
            DB.execute("delete from records where kind = 'installation' and id = %s", (k,))
        else:
            put("installation", k, v)
    DB.execute("update records set data = case when %s::jsonb is null then data - 'environment' else jsonb_set(data, '{environment}', %s::jsonb) end where kind = 'organisations' and id = %s",
               (json.dumps(org_env) if org_env is not None else None, json.dumps(org_env) if org_env is not None else None, ORG))
    for t in T:
        for kind in ("event_alerts", "recommendations", "findings", "projects", "exposure"):
            DB.execute("delete from records where kind = %s and data->>'assetId' = %s", (kind, t))
        DB.execute("delete from records where kind = 'assets' and id = %s", (t,))
    DB.execute("delete from records where kind = 'notifications' and data->>'title' like %s", (f"%{RUN}%",))
    DB.execute("delete from record_changes where id like %s", (f"{RUN}%",))
    for tb in ("env_days", "env_events", "env_cells", "env_forecasts"):
        DB.execute(f"delete from {tb} where cell = any(%s)", (CELLS,))

print(f"{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if results and all(results) else "FAIL")
sys.exit(0 if all(results) else 1)
