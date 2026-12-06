"""Forecast inspection windows (functions/src/environment/forecast.ts; models/forecast.ts; the inspection form;
docs/ENVIRONMENT.md), with a made-up asset in the North Sea, against Open-Meteo's free API:

  - Community: none; Professional: the next 7 days hourly at the asset (wind in m/s, irradiance, waves where there is
    sea), its local zone; kept and given again while fresh;
  - the new inspection form: without limits, the forecast by day and where to set them; with a limit, the daylight
    windows of 2 hours or more within it (as worked out here from the same forecast); a strict limit: none; a window
    chosen sets the date.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \\
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 requests 'psycopg[binary]==3.2.3' && python /smoke/forecast_windows_smoke.py"
"""
import json, sys, time
from datetime import datetime, timezone
from zoneinfo import ZoneInfo
sys.path.insert(0, "/smoke")
import psycopg
from stack import api, sign_in

DB = psycopg.connect("postgresql://deepdive:local-dev-password@localhost:5434/deepdive", autocommit=True)
ORG = "example.com"
RUN = f"fw{int(time.time()) % 100000}"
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


saved = {k: get("installation", k) for k in ("environment", "edition")}
owner = sign_in("tester@example.com")
uid = DB.execute("select id from records where kind = 'users' and data->>'email' = 'tester@example.com'").fetchone()[0]
A = f"{RUN}-a"
CELL = "555_75"
put("assets", A, {"domain": ORG, "users": [uid], "createdBy": uid, "deleted": False, "assetClass": "wind-turbine", "assetType": "wind-turbine",
                  "assetName": f"Made-up turbine {RUN}", "latitude": 55.512, "longitude": 7.488})


def windows(fc, max_wind, min_hours=2):
    """The windows as models/forecast.ts works them out: daylight (irradiance > 50) hours to come, wind within the limit."""
    now = time.time()
    t = [datetime.fromisoformat(x.replace("Z", "+00:00")).timestamp() for x in fc["time"]]
    ok = [t[i] + 3600 > now and (fc["values"]["solar"][i] or 0) > 50 and fc["values"]["wind"][i] is not None and fc["values"]["wind"][i] <= max_wind for i in range(len(t))]
    out, i = [], 0
    while i < len(ok):
        if not ok[i]:
            i += 1; continue
        j = i
        while j + 1 < len(ok) and ok[j + 1] and t[j + 1] - t[j] == 3600:
            j += 1
        if j - i + 1 >= min_hours:
            out.append(fc["time"][i])
        i = j + 1
    return out


try:
    api(owner, "PUT", "/operator/environment", {"mode": "public", "nonCommercial": True, "backfillDays": 3, "minHours": 1})
    DB.execute("delete from env_forecasts where cell = %s", (CELL,))
    print("The forecast")
    put("installation", "edition", {**(saved["edition"] or {}), "level": "community", "label": "Community"})
    s, fc = api(owner, "GET", f"/assets/{A}/forecast")
    check(f"Community: none ({fc.get('tier')}, {len(fc.get('time', []))} hours)", s == 200 and fc["tier"] == "community" and not fc["time"])
    put("installation", "edition", {**(saved["edition"] or {}), "level": "professional", "label": "Professional"})
    s, fc = api(owner, "GET", f"/assets/{A}/forecast", timeout=120)
    v = fc.get("values", {})
    check(f"the next 7 days hourly ({len(fc.get('time', []))} hours from {fc.get('time', [''])[0]}), wind {max(x or 0 for x in v.get('wind', [0])):.1f} m/s at most, irradiance, waves",
          s == 200 and len(fc["time"]) == 168 and fc["time"][0].endswith("T00:00Z") and {"wind", "gust", "precip", "cloud", "solar", "wave"} <= set(v)
          and max(x or 0 for x in v["wind"]) < 60)
    check(f"its local zone ({fc.get('zone')})", fc.get("zone") in ("Europe/Copenhagen", "Europe/Berlin", "Europe/Amsterdam"))
    s, fc2 = api(owner, "GET", f"/assets/{A}/forecast")
    check(f"kept while fresh (fetched {fc.get('fetchedAt')} and {fc2.get('fetchedAt')})", fc2["time"] == fc["time"] and str(fc2["fetchedAt"])[:19] == str(fc["fetchedAt"])[:19])

    print("The form")
    from playwright.sync_api import sync_playwright
    from stack import open_signed_in
    with sync_playwright() as pw:
        b = pw.chromium.launch()
        ctx, page, errors = open_signed_in(b, "tester@example.com", f"/dashboard/assets/{A}/inspections/new", viewport={"width": 1400, "height": 1200})
        fw = page.locator("[data-part=forecast-windows]")
        fw.locator("[data-fw-method=visual]").wait_for(timeout=60000)
        check(f"without limits: the forecast by day, where to set them ({fw.locator('[data-fw-method=visual] .fw__mh').inner_text()!r}, {fw.locator('[data-day]').count()} days)",
              "no capture limits set" in fw.inner_text() and fw.locator("[data-day]").count() >= 7 and fw.locator("[data-window]").count() == 0)
        page.locator(".kinds .kind.on").wait_for(timeout=30000)      # its kind chosen (its settings start from it)
        wind = page.locator("input[name='set-visual-maxWind']")
        wind.wait_for(timeout=20000)
        limit = 12
        wind.fill(str(limit)); page.wait_for_timeout(600)
        want = windows(fc, limit)
        shown = fw.locator("[data-window]").evaluate_all("els => els.map(e => e.dataset.window)")
        check(f"wind at most {limit} m/s: the daylight windows ({len(shown)} shown, {len(want)} worked out here; first {shown[:1]} = {want[:1]})",
              len(want) > 0 and shown == want[:6])
        wind.fill("0.01"); page.wait_for_timeout(600)
        check("a strict limit: none", fw.locator("[data-part=fw-none]").count() == 1 and fw.locator("[data-window]").count() == 0)
        wind.fill(str(limit)); page.wait_for_timeout(600)
        first = fw.locator("[data-window]").first
        day = datetime.fromisoformat(want[0].replace("Z", "+00:00")).astimezone(ZoneInfo(fc["zone"])).strftime("%Y-%m-%d")
        first.click(); page.wait_for_timeout(300)
        check(f"a window chosen sets the date ({page.locator('#inspection-date').input_value()} = {day})", page.locator("#inspection-date").input_value() == day)
        page.screenshot(path="/out/forecast-windows.png")
        check(f"no page errors ({errors})", not errors)
        b.close()
finally:
    for k, val in saved.items():
        if val is None:
            DB.execute("delete from records where kind = 'installation' and id = %s", (k,))
        else:
            put("installation", k, val)
    DB.execute("delete from records where kind = 'assets' and id = %s", (A,))
    for t in ("env_days", "env_events", "env_cells", "env_forecasts"):
        DB.execute(f"delete from {t} where cell = %s", (CELL,))

print(f"{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if results and all(results) else "FAIL")
sys.exit(0 if all(results) else 1)
