"""The conditions an inspection's data was captured in (functions/src/environment/capture.ts; api/environment.ts; Review;
the report's "Conditions during the inspection"; docs/ENVIRONMENT.md), with a made-up asset in the North Sea, a made-up
inspection and three made-up data sets, against Open-Meteo's free API (a test installation, a few calls):

  - times: cameras' local times turned into UTC by the place's zone (at sea, the nearest coast's: CET, summer time
    included); an image's own offset used when it has one;
  - the weather in the capture hours, from the stored days; days before the backfill fetched when asked, and kept past
    the retention;
  - checks against the inspection's limits by method: wind, gusts, irradiance (on site before the weather data);
    within, outside, or no limits; events of the days before;
  - someone who can't see the inspection can't see its conditions;
  - the report's table; Review's strip with its tooltip; Setup's capture limits.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \\
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 requests 'psycopg[binary]==3.2.3' && python /smoke/capture_conditions_smoke.py"
"""
import json, sys, time, copy
sys.path.insert(0, "/smoke")
import psycopg
from stack import api, sign_in

DB = psycopg.connect("postgresql://deepdive:local-dev-password@localhost:5434/deepdive", autocommit=True)
ORG = "example.com"
RUN = f"cc{int(time.time()) % 100000}"
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}", flush=True)


def put(kind, id, data):
    DB.execute("insert into records (kind, id, data) values (%s, %s, %s) on conflict (kind, id) do update set data = excluded.data", (kind, id, json.dumps(data)))


def get(kind, id):
    r = DB.execute("select data from records where kind = %s and id = %s", (kind, id)).fetchone()
    return r[0] if r else None


saved = get("installation", "environment")
owner = sign_in("tester@example.com")
uid = DB.execute("select id from records where kind = 'users' and data->>'email' = 'tester@example.com'").fetchone()[0]
A, P = f"{RUN}-a", f"{RUN}p"
CELL = "555_75"
day = time.strftime("%Y-%m-%d", time.gmtime(time.time() - 5 * 86400))
exif_day = day.replace("-", ":")
F1, F2, F3 = (f"projects/{P}/folders/{x}" for x in ("thermal1", "visual2023", "thermal3"))
put("assets", A, {"domain": ORG, "users": [uid], "createdBy": uid, "deleted": False, "assetClass": "wind-turbine", "assetType": "wind-turbine",
                  "assetName": f"Made-up turbine {RUN}", "latitude": 55.512, "longitude": 7.488})
put("projects", P, {"name": f"Made-up inspection {RUN}", "assetId": A, "domain": ORG, "users": [uid], "inspectionDate": day, "deleted": False,
                    "people": {uid: {"role": "owner"}}, "createdBy": uid, "methods": ["visual", "thermal"],
                    "settings": {"thermal": {"maxWind": 50, "minIrradiance": 800}, "visual": {"maxGust": 0.1}}})
put("datasets", F1, {"kind": "dataset", "projectId": P, "name": "Thermal, on-site irradiance", "dataType": "thermal", "conditions": {"irradiance": 900}})
put("datasets", F2, {"kind": "dataset", "projectId": P, "name": "Visual, 2023", "dataType": "rgb"})
put("datasets", F3, {"kind": "dataset", "projectId": P, "name": "Thermal, own offset", "dataType": "thermal"})
gps = {"GPSLatitude": "55 deg 30' 43.20\" N", "GPSLongitude": "7 deg 29' 16.80\" E"}
imgs = [(F1, f"{exif_day} 12:30:00", None), (F1, f"{exif_day} 13:10:00", None), (F2, "2023:07:13 15:12:49", None), (F3, f"{exif_day} 16:30:00", "+05:00")]
IMG = [f"{RUN}-i{i}" for i in range(len(imgs))]
for i, (f, t, off) in enumerate(imgs):
    put("images", IMG[i], {"projectId": P, "folderPath": f, "fileName": f"img{i}.jpg", "deleted": False, "domain": ORG,
                           "metaData": {"DateTimeOriginal": t, **gps, **({"OffsetTimeOriginal": off} if off else {})}})
try:
    print("Times and weather")
    api(owner, "PUT", "/operator/environment", {"mode": "public", "nonCommercial": True, "backfillDays": 10, "minHours": 1})
    api(owner, "POST", "/operator/environment/run", {"all": True}, timeout=600)
    DB.execute("insert into env_events (cell, day, kind, source, ref, severity, peak, unit, hours, details) values (%s, %s, 'storm', 'weather', '', 'high', 29.0, 'm/s', 2, '{\"label\": \"Storm\"}') on conflict do nothing",
               (CELL, time.strftime("%Y-%m-%d", time.gmtime(time.time() - 6 * 86400)),))
    s, c = api(owner, "GET", f"/inspections/{P}/conditions", timeout=300)
    sets = {x["path"]: x for x in c.get("sets", [])}
    s1, s2, s3 = sets.get(F1, {}), sets.get(F2, {}), sets.get(F3, {})
    check(f"at sea, the nearest coast's zone ({s1.get('zone')}), camera times as CET: 12:30 local is {s1.get('start')}",
          s1.get("zone") in ("Europe/Berlin", "Europe/Copenhagen", "Europe/Amsterdam") and s1.get("start") == f"{day}T11:30:00.000Z" and s1.get("end") == f"{day}T12:10:00.000Z")
    check(f"summer time in 2023 (15:12 local is {s2.get('start')})", s2.get("start") == "2023-07-13T13:12:49.000Z")
    check(f"an image's own offset used (16:30 at +05:00 is {s3.get('start')}, exact {s3.get('exactTimes')})", s3.get("start") == f"{day}T11:30:00.000Z" and s3.get("exactTimes") is True)
    row = DB.execute("select data from env_days where cell = %s and day = %s and source = 'open-meteo'", (CELL, day)).fetchone()[0]
    want_wind = max(row["v"]["wind"][11:13])
    check(f"the weather in the capture hours (wind {s1.get('weather', {}).get('wind')} m/s; the stored hours 11–12 UTC say {want_wind})",
          s1.get("weather") and abs(s1["weather"]["wind"] - round(want_wind, 1)) < 0.06)
    kept = DB.execute("select data ? 'keep', data ? 'v' from env_days where cell = %s and day = '2023-07-13' and source = 'open-meteo'", (CELL,)).fetchone()
    check(f"a day before the backfill fetched when asked, kept with its hours ({kept})", kept == (True, True) and s2.get("weather"))
    check(f"the days before: the storm ({[e['label'] for e in s1.get('events', [])]})", any(e["kind"] == "storm" for e in s1.get("events", [])))

    print("Checks")
    k1 = {k["key"]: k for k in s1.get("checks", [])}
    check(f"thermal: irradiance measured on site first ({k1.get('minIrradiance', {}).get('value')} {k1.get('minIrradiance', {}).get('measured')}), wind within: within ({s1.get('state')})",
          k1.get("minIrradiance", {}).get("value") == 900 and k1["minIrradiance"]["measured"] == "on site" and k1["minIrradiance"]["ok"] is True and k1["maxWind"]["ok"] is True and s1["state"] == "within")
    k3 = {k["key"]: k for k in s3.get("checks", [])}
    check(f"thermal without on-site values: the weather data's irradiance ({k3.get('minIrradiance', {}).get('value')} W/m²) below 800: outside ({s3.get('state')})",
          k3.get("minIrradiance", {}).get("measured") == "weather data" and k3["minIrradiance"]["ok"] is False and s3["state"] == "outside")
    k2 = {k["key"]: k for k in s2.get("checks", [])}
    check(f"visual: its own limits (gusts {k2.get('maxGust', {}).get('value')} > 0.1: {s2.get('state')}), no irradiance check", "maxGust" in k2 and "minIrradiance" not in k2 and s2["state"] == "outside")
    s, _ = api(sign_in("outsider@other.example"), "GET", f"/inspections/{P}/conditions")
    check(f"someone who can't see the inspection: refused ({s})", s in (403, 404))

    print("The report")
    s, st = api(owner, "GET", "/templates/starters")
    tpl = copy.deepcopy(next(x for x in (st if isinstance(st, list) else st.get("starters", [])) if x.get("key") == "standard")["template"])
    tpl["body"] = [{"id": "c1", "type": "table", "source": "conditions", "columns": [{"label": "Data set", "field": "name"}, {"label": "Captured", "field": "captured"},
                                                                                       {"label": "Irradiance", "field": "irradiance"}, {"label": "Limits", "field": "state"}]},
                   {"id": "c2", "type": "text", "html": "<p>{{inspection.conditionsCredit}}</p>"}]
    s, r = api(owner, "POST", "/templates/render", {"inspectionId": P, "template": tpl, "format": "html"}, timeout=300)
    html = r.get("html", "") if isinstance(r, dict) else ""
    check(f"its table: local times, on-site irradiance, within and outside ({s})", s == 200 and "Thermal, on-site irradiance" in html and "900 W/m² (on site)" in html
          and "Within the limits" in html and "Outside the limits: solar irradiance" in html and "13 Jul 2023, 15:12" in html and "Open-Meteo" in html)

    print("The screens")
    from playwright.sync_api import sync_playwright
    from stack import open_signed_in
    with sync_playwright() as pw:
        b = pw.chromium.launch()
        ctx, page, errors = open_signed_in(b, "tester@example.com", f"/dashboard/projects/{P}/review", viewport={"width": 1500, "height": 1000})
        strip = page.locator(f"[data-cond-set='{F3}']")
        strip.wait_for(timeout=90000)
        check(f"Review: each data set's conditions ({strip.inner_text()!r}), what is outside marked",
              page.locator("[data-cond-set]").count() == 3 and strip.get_attribute("data-cond") == "outside" and strip.locator("[data-out=minIrradiance]").count() == 1)
        label = strip.get_attribute("aria-label") or ""
        check(f"in full on hover ({label[:120]!r}…)", "Captured" in label and "at least 800" in label and "Open-Meteo" in label)
        page.screenshot(path="/out/capture-conditions-review.png")
        page.goto(f"http://localhost:4200/dashboard/projects/{P}/details", wait_until="load")
        page.locator("input[name='set-thermal-minIrradiance']").wait_for(timeout=60000)
        check(f"Setup: capture limits by method ({page.locator('input[name=set-thermal-minIrradiance]').input_value()} W/m², visual gusts {page.locator('input[name=set-visual-maxGust]').input_value()})",
              page.locator("input[name='set-thermal-minIrradiance']").input_value() == "800" and page.locator("input[name='set-visual-maxGust']").input_value() == "0.1")
        check(f"no page errors ({errors})", not errors)
        b.close()
finally:
    if saved is None:
        DB.execute("delete from records where kind = 'installation' and id = 'environment'")
    else:
        put("installation", "environment", saved)
    for kind, id in [("assets", A), ("projects", P), ("datasets", F1), ("datasets", F2), ("datasets", F3)] + [("images", i) for i in IMG]:
        DB.execute("delete from records where kind = %s and id = %s", (kind, id))
    for t in ("env_days", "env_events", "env_cells"):
        DB.execute(f"delete from {t} where cell = %s", (CELL,))

print(f"{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if results and all(results) else "FAIL")
sys.exit(0 if all(results) else 1)
