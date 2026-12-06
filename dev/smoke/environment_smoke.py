"""Environmental data, steps E1 and E2 (functions/src/environment, api/environment.ts; docs/ENVIRONMENT.md), against Open-Meteo's
free API (fine for this: a non-commercial test installation, a few calls) with made-up assets:

  - only operators choose the source; choosing the free API asks to say the installation is non-commercial;
  - a test fetch at a place gives a day's hourly values;
  - two made-up assets a few km apart share one weather cell; a third, placed only through its site, has its own;
  - fetching now: each cell's days from the backfill to today, a row per day with 24 hourly values of the core set
    (wind in m/s, dust, sulphur dioxide…), each day's summary (rain's total), the last 7 days preliminary, older final;
    the sea only where there is sea;
  - an asset's data: hourly for a short range, daily summaries for a long one, the credit to Open-Meteo; someone who
    can't see the asset can't see its data; an asset with no place has none, said so;
  - how often: Community daily only (more often refused); Professional may choose every 3 hours, and its cells follow;
    never more often than the operator's ceiling;
  - after the retention, hourly values go and the daily summary stays;
  - events (E2): weather events only for days gone by; an asset's range lists its events, disasters reported near it with
    their distance and GDACS's credit (a made-up storm and flood; GDACS itself is too slow for a smoke);
  - exposure (E2): two made-up inspections give three periods (before the first, between, since the last); between
    them, rain in all and time of wetness agree with the stored days, the storm counted; the period kept; refused to
    someone who can't see the asset;
  - the screens: the Operator card, the asset's Conditions (key figures, charts, events, what it went through, credits),
    an unplaced asset's hint,
    Admin › Organisation's frequency (fixed daily in Community).

The source, edition and organisation settings are put back; the made-up assets, sites and their cells removed.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \\
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 requests 'psycopg[binary]==3.2.3' && python /smoke/environment_smoke.py"
"""
import json, sys, time
sys.path.insert(0, "/smoke")
import psycopg
from stack import api, sign_in

DB = psycopg.connect("postgresql://deepdive:local-dev-password@localhost:5434/deepdive", autocommit=True)
ORG = "example.com"
RUN = f"env{int(time.time()) % 100000}"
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
org_env = (get("organisations", ORG) or {}).get("environment")
owner = sign_in("tester@example.com")
uid = DB.execute("select id from records where kind = 'users' and data->>'email' = 'tester@example.com'").fetchone()[0]
# made-up places in the North Sea and the Sahara: A and B 3 km apart (one cell), C placed through its site only, D nowhere
A, B, C, D, SITE = (f"{RUN}-{x}" for x in ("a", "b", "c", "d", "site"))
base = {"domain": ORG, "users": [uid], "createdBy": uid, "deleted": False, "assetClass": "wind-turbine", "assetType": "wind-turbine"}
put("assets", A, {**base, "assetName": f"Made-up turbine A {RUN}", "latitude": 55.512, "longitude": 7.488})
put("assets", B, {**base, "assetName": f"Made-up turbine B {RUN}", "latitude": 55.530, "longitude": 7.512})
put("sites", SITE, {"name": f"Made-up desert plant {RUN}", "domain": ORG, "latitude": 23.0, "longitude": 12.0, "users": [uid]})
put("assets", C, {**base, "assetName": f"Made-up solar block C {RUN}", "siteId": SITE, "assetClass": "solar-block"})
put("assets", D, {**base, "assetName": f"Made-up unplaced D {RUN}"})
CELLS = ["555_75", "230_120"]
# other smokes use the same made-up places and leave their cells' days behind: start from empty cells
DB.execute("delete from env_days where cell = any(%s)", (CELLS,))
DB.execute("delete from env_cells where cell = any(%s)", (CELLS,))
P1, P2 = f"{RUN}-p1", f"{RUN}-p2"
ago = lambda n: time.strftime("%Y-%m-%d", time.gmtime(time.time() - n * 86400))
try:
    print("The source")
    s, _ = api(sign_in("engineer@example.com"), "PUT", "/operator/environment", {"mode": "public", "nonCommercial": True})
    check(f"only operators choose it ({s})", s == 403)
    DB.execute("delete from records where kind = 'installation' and id = 'environment'")
    s, v = api(owner, "PUT", "/operator/environment", {"mode": "public"})
    check(f"the free API needs the non-commercial statement ({s}: {v.get('message', '')[:60]})", s == 400 and "non-commercial" in v.get("message", ""))
    s, v = api(owner, "PUT", "/operator/environment", {"mode": "public", "nonCommercial": True, "backfillDays": 12, "minHours": 1})
    check(f"chosen, the statement recorded ({v.get('mode')}, {v.get('declaration', {}).get('by') == uid})", s == 200 and v["mode"] == "public" and v["declaration"]["by"] == uid)
    s, v = api(owner, "POST", "/operator/environment/test", {"lat": 55.5, "lon": 7.5})
    check(f"a test fetch: a day's hourly values ({v.get('values')} measurements, grid {v.get('grid')})", v.get("ok") and v.get("values", 0) >= 10 and len(v["sample"]["temp"]) == 24)

    print("Fetching")
    s, run = api(owner, "POST", "/operator/environment/run", {"all": True}, timeout=600)
    check(f"fetched now ({run})", s == 200 and run.get("cells", 0) >= 2 and not [e for e in run.get("errors", []) if e.split(':')[0] in CELLS])
    cells = {r[0]: r for r in DB.execute("select cell, from_day, to_day, pull_hours from env_cells where cell = any(%s)", (CELLS,)).fetchall()}
    check(f"A and B share one cell, C (through its site) has its own ({sorted(cells)})", sorted(cells) == sorted(CELLS))
    rows = DB.execute("select to_char(day, 'YYYY-MM-DD'), quality, data from env_days where cell = '555_75' order by day").fetchall()
    days = [r[0] for r in rows]
    check(f"a row per day from the backfill to today ({len(rows)}: {days[0] if days else ''} … {days[-1] if days else ''})", 12 <= len(rows) <= 14)
    old, new = rows[0], rows[-2]
    v = old[2]["v"]
    check(f"24 hourly values of the core set ({len(v)} measurements: wind {v['wind'][12]} m/s, dust {v.get('dust', [None])[12]}, SO2 {v.get('so2', [None])[12]})",
          all(len(x) == 24 for x in v.values()) and {"temp", "rh", "dew", "precip", "wind", "gust", "solar", "dust", "pm10", "so2", "no2", "uv"} <= set(v)
          and 0 <= (v["wind"][12] or 0) < 60)
    check(f"the sea where there is sea (North Sea: waves {v.get('wave', [None])[12]} m)", "wave" in v and "sst" in v)
    sahara = DB.execute("select data from env_days where cell = '230_120' order by day limit 1").fetchone()[0]["v"]
    check(f"none inland (the Sahara: {'wave' in sahara}), dust there ({max(x or 0 for x in sahara['dust']):.0f} µg/m³ at most)", "wave" not in sahara and "dust" in sahara)
    s0 = old[2]["s"]
    check(f"each day's summary (rain total {s0['precip'].get('sum')}, temp {s0['temp']['min']}–{s0['temp']['max']} °C)",
          "sum" in s0["precip"] and s0["temp"]["min"] <= s0["temp"]["mean"] <= s0["temp"]["max"] and "sum" not in s0["temp"])
    check(f"older days final, the last 7 preliminary ({old[1]}, {new[1]})", old[1] == "final" and new[1] == "preliminary")
    today_v = rows[-1][2]["v"]["temp"]
    hour = time.gmtime().tm_hour
    check(f"today: only the hours gone by ({sum(x is not None for x in today_v)} of 24 at {hour}:00 UTC)", all(x is None for x in today_v[hour + 1:]))

    print("An asset's data")
    s, e = api(owner, "GET", f"/assets/{A}/environment")
    check(f"hourly for the last week ({e.get('resolution')}, {len(e.get('days', []))} days, its place from the {e.get('place', {}).get('from')})",
          s == 200 and e["resolution"] == "hourly" and len(e["days"]) == 7 and e["place"]["from"] == "asset" and "Open-Meteo" in e["attribution"])
    frm = time.strftime("%Y-%m-%d", time.gmtime(time.time() - 200 * 86400))
    s, e = api(owner, "GET", f"/assets/{B}/environment?from={frm}&vars=temp,gust,dust")
    check(f"daily summaries for a long range, chosen measurements ({e.get('resolution')}, {sorted(e['days'][0]['s']) if e.get('days') else []})",
          e.get("resolution") == "daily" and e["days"] and "v" not in e["days"][0] and sorted(e["days"][0]["s"]) == ["dust", "gust", "temp"])
    s, e = api(owner, "GET", f"/assets/{C}/environment")
    check(f"placed through its site ({e.get('place', {}).get('from')})", e.get("place", {}).get("from") == "site" and e["days"])
    s, e = api(owner, "GET", f"/assets/{D}/environment")
    check(f"no place: none, said so ({e.get('place')})", s == 200 and e.get("place") is None and e["days"] == [])
    s, _ = api(sign_in("outsider@other.example"), "GET", f"/assets/{A}/environment")
    check(f"someone who can't see the asset: refused ({s})", s in (403, 404))

    print("How often")
    put("installation", "edition", {**(saved["edition"] or {}), "level": "community", "label": "Community"})
    s, o = api(owner, "GET", f"/orgs/{ORG}/environment")
    check(f"Community: daily ({o.get('tier')}, every {o.get('pullHours')} h, allowed {o.get('allowed')})", o.get("tier") == "community" and o["allowed"] == [24])
    s, r = api(owner, "PUT", f"/orgs/{ORG}/environment", {"pullHours": 3})
    check(f"more often refused in Community ({s})", s == 403)
    put("installation", "edition", {**(saved["edition"] or {}), "level": "professional", "label": "Professional"})
    s, r = api(owner, "PUT", f"/orgs/{ORG}/environment", {"pullHours": 3})
    api(owner, "POST", "/operator/environment/run", {})
    ph = DB.execute("select pull_hours from env_cells where cell = '555_75'").fetchone()[0]
    check(f"Professional: every 3 hours, its cells follow ({s}, {ph} h)", s == 200 and ph == 3)
    api(owner, "PUT", "/operator/environment", {"minHours": 6})
    s, r = api(owner, "PUT", f"/orgs/{ORG}/environment", {"pullHours": 3})
    check(f"never more often than the operator's ceiling ({s})", s == 400)

    print("Retention")
    DB.execute("update env_days set day = day - interval '3 years' where cell = '230_120' and day = (select min(day) from env_days where cell = '230_120')")
    api(owner, "POST", "/operator/environment/run", {})
    oldest = DB.execute("select data from env_days where cell = '230_120' order by day limit 1").fetchone()[0]
    check(f"past the retention: hourly values gone, the summary kept ({sorted(oldest)})", "v" not in oldest and "s" in oldest)
    s, v = api(owner, "GET", "/operator/environment")
    check(f"the operator sees what is held ({v.get('held')})", v.get("held", {}).get("cells", 0) >= 2 and v["held"]["days"] > 0)

    print("Events and exposure")
    wx_today = DB.execute("select count(*) from env_events where cell = any(%s) and source = 'weather' and day >= current_date", (CELLS,)).fetchone()[0]
    check(f"weather events worked out for days gone by only ({wx_today} today)", wx_today == 0)
    put("projects", P1, {"name": f"Visit one {RUN}", "assetId": A, "domain": ORG, "users": [uid], "inspectionDate": ago(9), "deleted": False})
    put("projects", P2, {"name": f"Visit two {RUN}", "assetId": A, "domain": ORG, "users": [uid], "inspectionDate": ago(4), "deleted": False})
    DB.execute("""insert into env_events (cell, day, kind, source, ref, severity, peak, unit, hours, details) values ('555_75', %s, 'storm', 'weather', '', 'severe', 34.0, 'm/s', 3, '{"label": "Storm"}')
                  on conflict (cell, day, kind, source, ref) do update set severity = 'severe', peak = 34.0""", (ago(6),))
    DB.execute("""insert into env_events (cell, day, kind, source, ref, severity, details) values ('555_75', %s, 'disaster-FL', 'gdacs', 'smoke', 'high', %s)
                  on conflict do nothing""", (ago(2), json.dumps({"label": "Flood", "name": f"Made-up flood {RUN}", "alertLevel": "Orange", "distanceKm": 40, "report": "https://www.gdacs.org/", "credit": "GDACS"})))
    s, e = api(owner, "GET", f"/assets/{A}/environment")
    kinds = {x["kind"]: x for x in e.get("events", [])}
    check(f"the asset's events in its range ({sorted(kinds)}), the flood 40 km away, credited to GDACS",
          "storm" in kinds and kinds.get("disaster-FL", {}).get("distanceKm") == 40 and "GDACS" in e.get("disasterCredit", ""))
    s, x = api(owner, "GET", f"/assets/{A}/exposure")
    gaps = x.get("gaps", [])
    check(f"three periods: before the first, between, since the last ({[g['name'] for g in gaps]})",
          s == 200 and len(gaps) == 3 and gaps[1]["projectId"] == P2 and gaps[1]["previousId"] == P1 and gaps[2].get("open"))
    between = gaps[1]["profile"] if len(gaps) == 3 else {}
    rows = [r[0] for r in DB.execute("select data from env_days where cell = '555_75' and day > %s and day <= %s", (ago(9), ago(4))).fetchall()]
    rain = sum(r["s"].get("precip", {}).get("sum", 0) for r in rows)
    wet = sum(1 for r in rows for rh, t in zip(r["v"].get("rh", []), r["v"].get("temp", [None] * 24)) if rh is not None and rh >= 80 and t is not None and t > 0)
    check(f"between them: rain {between.get('rain', {}).get('totalMm')} mm (days say {rain:.1f}), wetness {between.get('wetness', {}).get('hours')} h (days say {wet}), "
          f"{between.get('coverage')}", abs(between["rain"]["totalMm"] - rain) < 0.11 and between["wetness"]["hours"] == wet and between["coverage"]["days"] == 5 and between["coverage"]["withData"] == 5)
    check(f"the storm counted, the worst listed first ({between.get('events', {}).get('counts')})",
          between["events"]["counts"].get("storm") == 1 and between["events"]["worst"][0]["kind"] == "storm")
    since = gaps[2]["profile"]
    check(f"since the last: the flood ({since['events']['counts']})", since["events"]["counts"].get("disaster-FL") == 1 and any(w.get("name") for w in since["events"]["worst"]))
    kept = get("exposure", P2)
    check(f"the period kept ({kept and kept.get('from')} to {kept and kept.get('to')}, final {kept and kept.get('final')})", kept and kept["to"] == ago(4) and kept["from"] == ago(9) and kept["final"] is False)
    s, _ = api(sign_in("outsider@other.example"), "GET", f"/assets/{A}/exposure")
    check(f"someone who can't see the asset: refused ({s})", s in (403, 404))

    print("The screens")
    from playwright.sync_api import sync_playwright
    from stack import open_signed_in
    api(owner, "PUT", "/operator/environment", {"minHours": 1})
    put("installation", "edition", {**(saved["edition"] or {}), "level": "community", "label": "Community"})
    with sync_playwright() as pw:
        b = pw.chromium.launch()
        ctx, page, errors = open_signed_in(b, "tester@example.com", "/operator#environment", viewport={"width": 1400, "height": 1000})
        card = page.locator("[data-card=environment]")
        card.locator("[data-mode]").first.wait_for(timeout=60000)
        check(f"the Operator card: the source chosen and what is held ({card.locator('[data-part=held]').inner_text()[:70]!r})",
              "on" in (card.locator("[data-mode=public]").get_attribute("class") or "") and card.locator("[data-part=held]").count() == 1)
        page.goto(f"http://localhost:4200/dashboard/assets/{A}/overview", wait_until="load")
        cond = page.locator("[data-part=conditions]")
        cond.locator("[data-part=facts]").wait_for(timeout=60000)
        facts = cond.locator("[data-fact]").evaluate_all("els => els.map(e => e.getAttribute('data-fact'))")
        charts = cond.locator("[data-chart]").evaluate_all("els => els.map(e => e.getAttribute('data-chart'))")
        check(f"the asset's Conditions: key figures {facts} and charts {charts}, credited", {"gust", "rain", "temp", "wave"} <= set(facts)
              and {"temp", "precip", "gust", "wave"} <= set(charts) and "Open-Meteo" in cond.inner_text())
        cond.locator("[data-period='30']").click(); page.wait_for_timeout(2500)
        check("30 days shown hourly", "hourly" in cond.locator("[data-chart=temp]").inner_text())
        cond.locator("[data-period='7']").click(); page.wait_for_timeout(2500)
        ev = cond.locator("[data-part=events]")
        check(f"its events listed ({ev.inner_text()[:90]!r})", ev.locator("[data-event=storm]").count() == 1 and "40 km away" in ev.locator("[data-event=disaster-FL]").inner_text())
        exp = cond.locator("[data-part=exposure]")
        exp.wait_for(timeout=30000)
        exps = exp.locator("[data-exp]").evaluate_all("els => els.map(e => e.getAttribute('data-exp'))")
        check(f"what it went through since the last visit ({exps}), the flood counted", {"rain", "wind", "temp", "wet", "sea"} <= set(exps)
              and exp.locator("[data-count=disaster-FL]").count() == 1 and "GDACS" in cond.inner_text())
        exp.locator("select").select_option("1"); page.wait_for_timeout(300)
        check("between the two visits: the storm", exp.locator("[data-count=storm]").count() == 1)
        page.screenshot(path="/out/environment-asset.png", full_page=True)
        page.goto(f"http://localhost:4200/dashboard/assets/{D}/overview", wait_until="load")
        page.locator("[data-part=conditions] [data-part=no-place]").wait_for(timeout=60000)
        check("an asset with no place says how to get its data", True)
        page.goto("http://localhost:4200/dashboard/admin/organisation#environment", wait_until="load")
        fixed = page.locator("[data-card=org-environment] [data-part=pull-hours-fixed]")
        fixed.wait_for(timeout=60000)
        check("Admin › Organisation: daily, fixed in Community (said, not a dead control), said why", "day" in fixed.inner_text()
              and page.locator("[data-card=org-environment] [data-field=pull-hours]").count() == 0 and page.locator("[data-part=env-tier]").count() == 1)
        check(f"no page errors ({errors})", not errors)
        b.close()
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
    for kind, id in (("assets", A), ("assets", B), ("assets", C), ("assets", D), ("sites", SITE), ("projects", P1), ("projects", P2), ("exposure", P1), ("exposure", P2)):
        DB.execute("delete from records where kind = %s and id = %s", (kind, id))
    DB.execute("delete from env_days where cell = any(%s)", (CELLS,))
    DB.execute("delete from env_events where cell = any(%s)", (CELLS,))
    DB.execute("delete from env_cells where cell = any(%s)", (CELLS,))

print(f"{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if results and all(results) else "FAIL")
sys.exit(0 if all(results) else 1)
