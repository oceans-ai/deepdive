"""Licensed weather providers, steps E2b (an organisation's own) and E2c (the installation's, and the edition switch) (functions/src/commercial/weather-providers.ts, org-pull.ts, merge.ts;
api/environment.ts; docs/ENVIRONMENT.md). The "provider" is the custom connector pointed at Open-Meteo's free API (a
test installation, a few calls), its temperature mapped from the apparent temperature and its gusts asked in km/h, so its
values differ from the installation's and the factor shows:

  - Community: not offered, refused; Professional: only the organisation's administrators, only with the licence
    statement, never a private address;
  - a test says which measurements came; saved, the key never comes back, the statement is recorded;
  - fetched: the organisation's own rows; on its asset its values first (temperature from its provider, humidity from the
    installation's), each measurement saying where it came from, its credit shown; another organisation's asset in the
    same weather cell sees only the installation's data;
  - switched off: back to the installation's; removed: its data gone;
  - the screens: Admin › Organisation's card, the asset's charts marked with the provider;
  - the edition: only operators change it, from the Operator page;
  - the installation's provider (E2c): only operators; used for every organisation's assets, after an organisation's own
    and before Open-Meteo (another organisation's asset now sees it), its credit; removed with its data; the Operator
    page's card.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \\
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 requests 'psycopg[binary]==3.2.3' && python /smoke/weather_provider_smoke.py"
"""
import json, sys, time
sys.path.insert(0, "/smoke")
import psycopg
from stack import api, off_grants, on_grants, sign_in

DB = psycopg.connect("postgresql://deepdive:local-dev-password@localhost:5434/deepdive", autocommit=True)
ORG, OTHER = "example.com", "other.example"
RUN = f"wp{int(time.time()) % 100000}"
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}", flush=True)


def put(kind, id, data):
    DB.execute("insert into records (kind, id, data) values (%s, %s, %s) on conflict (kind, id) do update set data = excluded.data", (kind, id, json.dumps(data)))


def get(kind, id):
    r = DB.execute("select data from records where kind = %s and id = %s", (kind, id)).fetchone()
    return r[0] if r else None


saved = {k: get("installation", k) for k in ("environment", "edition")}
org_saved = get("organisations", ORG) or {}
owner = sign_in("tester@example.com")
outsider = sign_in("outsider@other.example")
uid = DB.execute("select id from records where kind = 'users' and data->>'email' = 'tester@example.com'").fetchone()[0]
out_uid = DB.execute("select id from records where kind = 'users' and data->>'email' = 'outsider@other.example'").fetchone()[0]
A, E = f"{RUN}-a", f"{RUN}-e"
CELL = "555_75"
put("assets", A, {"domain": ORG, "ownerOrg": ORG, "users": [uid], "createdBy": uid, "deleted": False, "assetClass": "wind-turbine", "assetType": "wind-turbine",
                  "assetName": f"Made-up turbine {RUN}", "latitude": 55.512, "longitude": 7.488})
other_saved = get("organisations", OTHER)
put("organisations", OTHER, {"name": "Other organisation (made-up)", "roles": {out_uid: "owner"}, "memberIds": [out_uid]})
put("assets", E, {"domain": OTHER, "ownerOrg": OTHER, "users": [out_uid], "createdBy": out_uid, "deleted": False, "assetClass": "wind-turbine", "assetType": "wind-turbine",
                  "assetName": f"Another organisation's turbine {RUN}", "latitude": 55.53, "longitude": 7.51})
URL = ("https://api.open-meteo.com/v1/forecast?latitude={lat}&longitude={lon}&start_date={start}&end_date={end}"
       "&hourly=apparent_temperature,wind_gusts_10m&wind_speed_unit=kmh&timezone=UTC")
PROVIDER = {"connector": "custom", "label": f"Made-up Met {RUN}", "attribution": f"Weather data © Made-up Met {RUN}", "historyDays": 5, "apiKey": "made-up-key-1234",
            "custom": {"url": URL, "auth": "query", "keyName": "unused", "shape": "columns", "time": "hourly.time",
                       "fields": {"temp": {"path": "hourly.apparent_temperature"}, "gust": {"path": "hourly.wind_gusts_10m", "factor": 0.27778}}}}
P = f"/orgs/{ORG}/weather-provider"
try:
    on_grants(OTHER)                                 # every organisation is on roles and grants (migration 0006)
    print("Who and when")
    api(owner, "PUT", "/operator/environment", {"mode": "public", "nonCommercial": True, "backfillDays": 5, "minHours": 1})
    put("installation", "edition", {**(saved["edition"] or {}), "level": "community", "label": "Community"})
    s, v = api(owner, "GET", P)
    check(f"Community: not offered ({v.get('allowed')})", s == 200 and v["allowed"] is False)
    s, _ = api(owner, "PUT", P, {**PROVIDER, "licensed": True})
    check(f"Community: refused ({s})", s == 403)
    put("installation", "edition", {**(saved["edition"] or {}), "level": "professional", "label": "Professional"})
    s, _ = api(sign_in("engineer@example.com"), "PUT", P, {**PROVIDER, "licensed": True})
    check(f"only its administrators ({s})", s == 403)
    s, v = api(owner, "PUT", P, PROVIDER)
    check(f"only with the licence statement ({s}: {v.get('message', '')[:70]})", s == 400 and "licence" in v.get("message", ""))
    s, v = api(owner, "PUT", P, {**PROVIDER, "custom": {**PROVIDER["custom"], "url": "https://127.0.0.1/x?lat={lat}&lon={lon}"}, "licensed": True})
    check(f"never a private address ({s}: {v.get('message', '')[:60]})", s == 400 and "private" in v.get("message", ""))

    print("Test and save")
    s, t = api(owner, "POST", f"{P}/test", PROVIDER, timeout=120)
    if not t.get("ok"):                              # the real Open-Meteo, once in a full run (2026-12-06): once more
        print(f"  (first test: {s} {str(t)[:160]})"); time.sleep(10)
        s, t = api(owner, "POST", f"{P}/test", PROVIDER, timeout=120)
    check(f"a test: which measurements came ({s}: {t.get('measurements')}, {t.get('hours')} hours; gust {t.get('sample', {}).get('gust', [None])[:2]} m/s; {str(t.get('message', ''))[:80]})",
          t.get("ok") and sorted(t["measurements"]) == ["gust", "temp"] and t["hours"] == 24)
    s, v = api(owner, "PUT", P, {**PROVIDER, "licensed": True})
    raw = json.dumps(v)
    check(f"saved; the key never comes back ({v.get('provider', {}).get('keyHint')})", s == 200 and "made-up-key-1234" not in raw and "sealed" not in raw and v["provider"]["keyHint"])
    stored = (get("organisations", ORG) or {}).get("weatherProvider", {})
    check(f"the statement recorded ({stored.get('declaration', {}).get('words', '')[:80]}…)", stored.get("declaration", {}).get("by") == uid and f"Made-up Met {RUN}" in stored["declaration"]["words"])

    print("Fetched")
    s, r = api(owner, "POST", "/operator/environment/run", {"all": True}, timeout=600)
    public = [e for e in r.get("errors", []) if e.split(":")[0] == CELL]
    check(f"the installation's own source fetched too ({s}, {public or 'no errors for its cell'})", s == 200 and not public)
    s, r = api(owner, "POST", f"{P}/run", {}, timeout=300)
    check(f"fetched from its provider ({r})", s == 200 and r.get("cells", 0) >= 1 and r.get("days", 0) >= 5 and not r.get("errors"))
    rows = DB.execute("select to_char(day, 'YYYY-MM-DD'), data from env_days where cell = %s and source = %s order by day", (CELL, f"org:{ORG}")).fetchall()
    check(f"kept as its own rows ({len(rows)} days, {sorted(rows[0][1]['v']) if rows else []})", len(rows) >= 5 and sorted(rows[0][1]["v"]) == ["gust", "temp"])
    day, own = rows[-3]
    pub = (DB.execute("select data from env_days where cell = %s and source = 'open-meteo' and day = %s", (CELL, day)).fetchone() or [None])[0]
    check(f"the installation's row for {day} there", pub is not None)
    pub = pub or {"v": {"temp": [None] * 24, "rh": [None] * 24}}
    s, e = api(owner, "GET", f"/assets/{A}/environment?from={day}&to={day}")
    d0 = e["days"][0]
    check(f"its asset: its provider's temperature first ({d0['v']['temp'][12]} vs the installation's {pub['v']['temp'][12]}), humidity from the installation's",
          d0["v"]["temp"][12] == own["v"]["temp"][12] and d0["v"]["rh"][12] == pub["v"]["rh"][12])
    check(f"each measurement says where it came from (temp {d0['from'].get('temp')}, rh {d0['from'].get('rh')}), its credit ({e.get('own', {}).get('attribution')})",
          d0["from"]["temp"] == f"org:{ORG}" and d0["from"]["rh"] == "open-meteo" and e["own"]["attribution"] == PROVIDER["attribution"])
    s, e2 = api(outsider, "GET", f"/assets/{E}/environment?from={day}&to={day}")
    check(f"another organisation's asset in the same cell: the installation's only ({e2['days'][0]['v']['temp'][12] if s == 200 and e2.get('days') else s}, own {e2.get('own')})",
          s == 200 and e2["days"][0]["v"]["temp"][12] == pub["v"]["temp"][12] and not e2.get("own") and "from" not in e2["days"][0])
    s, x = api(owner, "GET", f"/assets/{A}/exposure")
    check(f"what it went through, from its provider too ({x.get('source')})", s == 200 and x.get("source", {}).get("label") == PROVIDER["label"])
    s, v = api(owner, "GET", P)
    check(f"its card: what it has given ({v.get('status')})", v["status"]["days"] >= 5 and v["status"]["cells"] >= 1 and v["status"]["errors"] == 0)

    print("The screens")
    from playwright.sync_api import sync_playwright
    from stack import open_signed_in
    with sync_playwright() as pw:
        b = pw.chromium.launch()
        ctx, page, errors = open_signed_in(b, "tester@example.com", "/dashboard/admin/organisation#environment", viewport={"width": 1400, "height": 1100})
        card = page.locator("[data-card=weather-provider]")
        card.locator("[data-part=wp-summary]").wait_for(timeout=60000)
        check(f"Admin › Organisation: its provider and what it gave ({card.locator('[data-part=wp-summary]').inner_text()[:90]!r})",
              PROVIDER["label"] in card.inner_text() and "…1234" in card.inner_text())
        now = card.locator("[data-part=wp-now]").inner_text()
        check(f"where its data comes from now ({now!r}), no raw template text", PROVIDER["label"] in now and "Open-Meteo" in now and "{{" not in page.locator("body").inner_text())
        card.locator("[data-act=wp-test]").click()
        card.locator("[data-part=wp-tested]").wait_for(timeout=120000)
        check(f"tested from the card ({card.locator('[data-part=wp-tested]').inner_text()[:80]!r})", "It works" in card.locator("[data-part=wp-tested]").inner_text())
        card.locator("[data-act=wp-edit]").click()
        check("changing it asks for the statement again", card.locator("[data-act=wp-save]").is_disabled())
        card.locator("[data-act=wp-cancel]").click()
        page.screenshot(path="/out/weather-provider-admin.png", full_page=True)
        page.goto(f"http://localhost:4200/dashboard/assets/{A}/overview", wait_until="load")
        cond = page.locator("[data-part=conditions]")
        cond.locator("[data-part=facts]").wait_for(timeout=60000)
        check(f"its charts marked with the provider ({cond.locator('[data-own]').evaluate_all('els => els.map(e => e.dataset.own)')}), credited",
              cond.locator("[data-own=temp]").count() == 1 and cond.locator("[data-own=precip]").count() == 0 and PROVIDER["attribution"] in cond.locator("[data-part=own-credit]").inner_text())
        check(f"no page errors ({errors})", not errors)
        b.close()

    print("The edition")
    s, _ = api(sign_in("engineer@example.com"), "PUT", "/operator/edition", {"level": "enterprise"})
    check(f"only operators change it ({s})", s == 403)
    s, v = api(owner, "PUT", "/operator/edition", {"level": "enterprise"})
    check(f"an operator does ({v.get('edition', {}).get('label')})", s == 200 and v["edition"]["level"] == "enterprise")
    api(owner, "PUT", "/operator/edition", {"level": "professional"})

    s, v = api(sign_in("tester@example.com"), "GET", P)
    check(f"its sources underneath its own ({v.get('underneath')})", v.get("underneath") == ["Open-Meteo (free API, evaluation only)"])
    print("The installation's provider")
    IP = "/operator/environment/provider"
    INST = {**PROVIDER, "label": f"Installation Met {RUN}", "attribution": f"Weather data © Installation Met {RUN}", "holder": f"Operator Co {RUN}",
            "custom": {**PROVIDER["custom"], "fields": {"temp": {"path": "hourly.apparent_temperature", "factor": 0.5}, "gust": {"path": "hourly.wind_gusts_10m", "factor": 0.27778}}}}
    s, _ = api(sign_in("engineer@example.com"), "PUT", IP, {**INST, "licensed": True})
    check(f"only operators ({s})", s == 403)
    s, v = api(owner, "PUT", IP, {**INST, "licensed": True})
    words = (get("installation", "environment") or {}).get("provider", {}).get("declaration", {}).get("words", "")
    check(f"saved, its statement for every organisation's assets ({words[:90]}…)", s == 200 and f"Operator Co {RUN}" in words and "every organisation" in words)
    s, r = api(owner, "POST", f"{IP}/run", {}, timeout=300)
    check(f"fetched for every placed asset ({r})", s == 200 and r.get("days", 0) >= 5 and not r.get("errors"))
    inst = DB.execute("select data from env_days where cell = %s and source = 'provider' and day = %s", (CELL, day)).fetchone()[0]
    s, e = api(owner, "GET", f"/assets/{A}/environment?from={day}&to={day}")
    d0 = e["days"][0]
    check(f"its organisation's own still first ({d0['v']['temp'][12]} = own {own['v']['temp'][12]}, not the installation's {inst['v']['temp'][12]})",
          d0["v"]["temp"][12] == own["v"]["temp"][12] and d0["from"]["temp"] == f"org:{ORG}" and e["installationProvider"]["label"] == INST["label"])
    s, e2 = api(outsider, "GET", f"/assets/{E}/environment?from={day}&to={day}")
    d1 = e2["days"][0]
    check(f"another organisation's asset: the installation's provider first ({d1['v']['temp'][12]} = {inst['v']['temp'][12]}; temp {d1['from'].get('temp')}, rh {d1['from'].get('rh')})",
          d1["v"]["temp"][12] == inst["v"]["temp"][12] and d1["from"]["temp"] == "provider" and d1["from"]["rh"] == "open-meteo" and not e2.get("own")
          and e2["installationProvider"]["attribution"] == INST["attribution"])
    from playwright.sync_api import sync_playwright
    from stack import open_signed_in
    with sync_playwright() as pw:
        b = pw.chromium.launch()
        ctx, page, errors = open_signed_in(b, "tester@example.com", "/operator#installation", viewport={"width": 1400, "height": 1100})
        page.locator("[data-field=edition]").wait_for(timeout=60000)
        check(f"the Operator page: the edition ({page.locator('[data-field=edition]').input_value()})", page.locator("[data-field=edition]").input_value() == "professional")
        page.locator("[data-tab=environment]").click(); page.wait_for_timeout(1500)             # the page's tabs
        card = page.locator("[data-card=environment] [data-card=weather-provider]")
        card.locator("[data-part=wp-summary]").wait_for(timeout=60000)
        check(f"and its provider card ({card.locator('[data-part=wp-summary]').inner_text()[:80]!r})", INST["label"] in card.inner_text())
        card.locator("[data-act=wp-edit]").click()
        check(f"who holds the licence asked ({card.locator('[data-field=wp-holder]').input_value()})", card.locator("[data-field=wp-holder]").input_value() == f"Operator Co {RUN}")
        card.locator("[data-act=wp-cancel]").click()
        page.screenshot(path="/out/weather-provider-operator.png", full_page=True)
        check(f"no page errors ({errors})", not errors)
        b.close()
    s, r = api(owner, "DELETE", IP)
    left = DB.execute("select count(*) from env_days where source = 'provider'").fetchone()[0]
    check(f"removed, with its data ({r.get('days')} days, {left} left)", s == 200 and left == 0)

    print("Off, and removed")
    s, _ = api(owner, "PUT", P, {"connector": "custom", "enabled": False})
    s, e = api(owner, "GET", f"/assets/{A}/environment?from={day}&to={day}")
    check(f"switched off: the installation's again ({s}, temp {e['days'][0]['v']['temp'][12]})", s == 200 and e["days"][0]["v"]["temp"][12] == pub["v"]["temp"][12] and not e.get("own"))
    s, r = api(owner, "DELETE", P)
    left = DB.execute("select count(*) from env_days where source = %s", (f"org:{ORG}",)).fetchone()[0]
    check(f"removed, with its data ({r.get('days')} days removed, {left} left)", s == 200 and r["days"] >= 5 and left == 0)
    s, v = api(owner, "GET", P)
    check("none any more", v.get("provider") is None)
finally:
    for k, val in saved.items():
        if val is None:
            DB.execute("delete from records where kind = 'installation' and id = %s", (k,))
        else:
            put("installation", k, val)
    put("organisations", ORG, org_saved)
    off_grants(OTHER)
    if other_saved is None:
        DB.execute("delete from records where kind = 'organisations' and id = %s", (OTHER,))
    else:
        put("organisations", OTHER, other_saved)
    for id in (A, E):
        DB.execute("delete from records where kind = 'assets' and id = %s", (id,))
        DB.execute("delete from records where kind = 'exposure' and data->>'assetId' = %s", (id,))
    DB.execute("delete from env_days where cell = %s", (CELL,))
    DB.execute("delete from env_events where cell = %s", (CELL,))
    DB.execute("delete from env_cells where cell = %s", (CELL,))
    DB.execute("delete from env_org_cells where org = %s or org = '*'", (ORG,))
    DB.execute("delete from env_days where source = 'provider'")
    DB.execute("delete from env_events where source = 'provider'")
    DB.execute("delete from env_days where source = %s", (f"org:{ORG}",))

print(f"{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if results and all(results) else "FAIL")
sys.exit(0 if all(results) else 1)
