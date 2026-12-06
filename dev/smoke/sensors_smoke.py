"""An asset's own sensors (step E3: functions/src/api/sensors.ts, environment/sensors.ts, merge.ts; the asset's Overview;
docs/ENVIRONMENT.md), with a made-up asset in the North Sea, against Open-Meteo's free API:

  - a weather sensor (wind, its readings in km/h turned into m/s by its factor) and a condition sensor (vibration);
  - readings in a batch: kept, the hours summarised; sent again: replaced, not doubled; the future, no time and not a
    number refused, the rest kept; raw and hourly series;
  - the weather sensor first in the asset's conditions, hour by hour, said where it came from;
  - a CSV of readings: matched by column name, unknown columns said;
  - only those who may edit the asset send readings; those who can't see it, nothing;
  - Community's allowance: 5 sensors an organisation;
  - removed: with its readings;
  - the screens: the Overview's On-site sensors (latest, chart; read only, managed in Details), Details › Sensors:
    adding one, how to send its readings, a CSV file.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \\
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 requests 'psycopg[binary]==3.2.3' && python /smoke/sensors_smoke.py"
"""
import json, sys, time, tempfile, os
from datetime import datetime, timezone, timedelta
sys.path.insert(0, "/smoke")
import psycopg, requests
from stack import api, sign_in

DB = psycopg.connect("postgresql://deepdive:local-dev-password@localhost:5434/deepdive", autocommit=True)
ORG = "example.com"
RUN = f"sn{int(time.time()) % 100000}"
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
now = datetime.now(timezone.utc).replace(second=0, microsecond=0)
h0 = (now - timedelta(hours=3)).replace(minute=0)            # three whole hours ago
iso = lambda d: d.strftime("%Y-%m-%dT%H:%M:%SZ")
made = []
try:
    api(owner, "PUT", "/operator/environment", {"mode": "public", "nonCommercial": True, "backfillDays": 3, "minHours": 1})
    api(owner, "POST", "/operator/environment/run", {"all": True}, timeout=600)
    put("installation", "edition", {**(saved["edition"] or {}), "level": "professional", "label": "Professional"})

    print("Sensors")
    s, r = api(owner, "POST", f"/assets/{A}/sensors", {"name": f"Anemometer {RUN}", "measure": "wind", "factor": 1 / 3.6})
    wind = r.get("sensor", {}); made.append(wind.get("id"))
    check(f"a weather sensor: wind, its km/h turned into m/s ({s}, {wind.get('kind')}, {wind.get('unit')})", s == 201 and wind["kind"] == "weather" and wind["unit"] == "m/s")
    s, r = api(owner, "POST", f"/assets/{A}/sensors", {"name": f"Vibration {RUN}", "label": "Vibration (RMS)", "unit": "mm/s"})
    vib = r.get("sensor", {}); made.append(vib.get("id"))
    check(f"a condition sensor ({s}, {vib.get('label')}, {vib.get('unit')})", s == 201 and vib["kind"] == "condition" and vib["unit"] == "mm/s")
    s, r = api(owner, "POST", f"/assets/{A}/sensors", {"name": "Nothing", "measure": "nonsense"})
    check(f"an unknown measurement refused ({s})", s == 400)

    print("Readings")
    batch = [{"t": iso(h0 + timedelta(minutes=10 * i)), "v": 36 + i} for i in range(18)]          # 3 hours, 36..53 km/h
    s, r = api(owner, "POST", f"/sensors/{wind['id']}/readings", {"readings": batch + [{"t": iso(now + timedelta(days=1)), "v": 1}, {"t": "", "v": 2}, {"t": iso(now), "v": "x"}]})
    check(f"a batch kept, the hours summarised, the bad ones refused ({r.get('accepted')} kept, {r.get('hours')} hours, refused {[x['why'] for x in r.get('rejected', [])]})",
          s == 200 and r["accepted"] == 18 and r["hours"] == 3 and sorted(x["why"] for x in r["rejected"]) == ["in the future", "no time", "not a number"])
    s, r = api(owner, "POST", f"/sensors/{wind['id']}/readings", {"readings": [[x["t"], x["v"] + 3.6] for x in batch]})
    n = DB.execute("select count(*) from sensor_raw where sensor = %s", (wind["id"],)).fetchone()[0]
    check(f"sent again: replaced, not doubled ({n} kept)", s == 200 and n == 18)
    s, raw = api(owner, "GET", f"/sensors/{wind['id']}/readings?from={iso(h0)}&to={iso(now)}&resolution=raw")
    check(f"its raw readings, in m/s ({raw['points'][0] if raw.get('points') else None})", raw.get("resolution") == "raw" and len(raw["points"]) == 18 and abs(raw["points"][0][1] - 39.6 / 3.6) < 0.001)
    s, hrs = api(owner, "GET", f"/sensors/{wind['id']}/readings?from={iso(h0)}&to={iso(now)}&resolution=hour")
    first = hrs["points"][0] if hrs.get("points") else {}
    want = sum((36 + i + 3.6) / 3.6 for i in range(6)) / 6
    check(f"its hours (mean {first.get('mean'):.3f} m/s, the readings say {want:.3f}; n {first.get('n')})", len(hrs["points"]) == 3 and abs(first["mean"] - want) < 0.001 and first["n"] == 6)

    print("First in the conditions")
    day = h0.strftime("%Y-%m-%d")
    s, e = api(owner, "GET", f"/assets/{A}/environment?from={day}&to={day}")
    d = e["days"][0]
    check(f"the asset's wind at that hour from its sensor ({d['v']['wind'][h0.hour]} m/s, from {d['from'].get('wind')}), the rest from the grid ({d['from'].get('temp')})",
          abs(d["v"]["wind"][h0.hour] - round(want, 3)) < 0.002 and "sensors:" in d["from"]["wind"] and d["from"]["temp"] == "open-meteo" and e.get("sensors") is True)

    print("CSV")
    rows = "\n".join(f"{iso(h0 + timedelta(minutes=15 * i))},{1.2 + i / 10:.2f},{i}" for i in range(8))
    s, r = api(owner, "POST", f"/assets/{A}/sensors/csv", {"csv": f"time,Vibration {RUN},Not a sensor\n{rows}\n"})
    check(f"matched by column name, unknown columns said ({r.get('accepted')} readings, {r.get('unknown')})", s == 200 and r["accepted"] == 8 and r["unknown"] == ["Not a sensor"])
    s, r = api(owner, "POST", f"/assets/{A}/sensors/csv", {"csv": "time,Nothing here\n2026-01-01T00:00:00Z,1\n"})
    check(f"no column a sensor: refused, said why ({s})", s == 400 and "add the sensors first" in r.get("message", ""))

    print("Who")
    outsider = sign_in("outsider@other.example")
    s, _ = api(outsider, "POST", f"/sensors/{wind['id']}/readings", {"readings": batch[:1]})
    s2, _ = api(outsider, "GET", f"/sensors/{wind['id']}/readings")
    check(f"someone who can't see the asset: neither sends nor reads ({s}, {s2})", s in (403, 404) and s2 in (403, 404))

    print("Allowance")
    put("installation", "edition", {**(saved["edition"] or {}), "level": "community", "label": "Community"})
    used = DB.execute("select count(*) from records where kind = 'sensors' and data->>'domain' = %s and coalesce((data->>'deleted')::boolean, false) = false", (ORG,)).fetchone()[0]
    codes = []
    for i in range(max(0, 5 - used) + 1):
        s, r = api(owner, "POST", f"/assets/{A}/sensors", {"name": f"Extra {i} {RUN}", "label": "Strain", "unit": "µε"})
        codes.append(s)
        if s == 201: made.append(r["sensor"]["id"])
    check(f"Community: 5 sensors an organisation ({codes})", codes[-1] == 403 and all(c == 201 for c in codes[:-1]))
    put("installation", "edition", {**(saved["edition"] or {}), "level": "professional", "label": "Professional"})

    print("The screens")
    from playwright.sync_api import sync_playwright
    from stack import open_signed_in
    with sync_playwright() as pw:
        b = pw.chromium.launch()
        ctx, page, errors = open_signed_in(b, "tester@example.com", f"/dashboard/assets/{A}/overview", viewport={"width": 1400, "height": 1200})
        panel = page.locator("[data-part=sensors]")
        row = panel.locator(f"[data-sensor='{wind['id']}']")
        row.wait_for(timeout=60000)
        page.wait_for_timeout(1500)
        check(f"the Overview: its sensors, latest and chart, read only ({row.locator('[data-part=latest]').inner_text()!r})",
              "Latest" in row.locator("[data-part=latest]").inner_text() and row.locator("path").count() == 1 and panel.locator("[data-act=add-sensor]").count() == 0)
        panel.locator("[data-act=manage-sensors]").click()
        page.wait_for_url(lambda u: "/details" in u and u.endswith("#sensors"), timeout=20000)
        panel = page.locator("[data-part=sensors-setup] [data-part=sensors]")
        panel.locator("[data-act=add-sensor]").wait_for(timeout=60000)
        page.wait_for_timeout(1200)
        top = page.evaluate("() => document.getElementById('sensors').getBoundingClientRect().top")
        check(f"\"Manage sensors\" opens Details at its Sensors section (its top at {top:.0f} px)", -5 < top < 400)
        panel.locator("[data-act=add-sensor]").click()
        page.fill("[data-field=sensor-name]", f"Corrosion probe {RUN}")
        page.select_option("[data-field=sensor-kind]", "condition")
        page.fill("[data-field=sensor-label]", "Metal loss"); page.fill("[data-field=sensor-unit]", "µm")
        panel.locator("[data-act=save-sensor]").click()
        how = panel.locator("[data-part=how-to]")
        how.wait_for(timeout=20000)
        added = get_id = DB.execute("select id from records where kind = 'sensors' and data->>'name' = %s", (f"Corrosion probe {RUN}",)).fetchone()
        if added: made.append(added[0])
        check(f"added from the panel, how to send its readings shown ({how.inner_text()[:70]!r})", added and f"/v1/sensors/{added[0]}/readings" in how.inner_text())
        f = tempfile.NamedTemporaryFile("w", suffix=".csv", delete=False)
        f.write(f"time,Corrosion probe {RUN}\n" + "\n".join(f"{iso(h0 + timedelta(hours=i))},{0.5 + i}" for i in range(3)) + "\n"); f.close()
        panel.locator("[data-field=sensor-csv]").set_input_files(f.name)
        panel.locator("[data-part=csv-result]").wait_for(timeout=20000)
        check(f"readings from a CSV file ({panel.locator('[data-part=csv-result]').inner_text()!r})", "3 readings for 1 sensor" in panel.locator("[data-part=csv-result]").inner_text())
        page.screenshot(path="/out/sensors-panel.png", full_page=True)
        check(f"no page errors ({errors})", not errors)
        b.close()

    print("Removed")
    s, r = api(owner, "DELETE", f"/sensors/{wind['id']}")
    left = DB.execute("select count(*) from sensor_raw where sensor = %s", (wind["id"],)).fetchone()[0] + DB.execute("select count(*) from sensor_hours where sensor = %s", (wind["id"],)).fetchone()[0]
    s2, e = api(owner, "GET", f"/assets/{A}/environment?from={day}&to={day}")
    check(f"removed with its readings ({r.get('readings')} readings; {left} left), the grid's wind again", s == 200 and r["readings"] == 18 and left == 0 and e["days"][0].get("from", {}).get("wind", "open-meteo") == "open-meteo" and not e.get("sensors"))
finally:
    for k, val in saved.items():
        if val is None:
            DB.execute("delete from records where kind = 'installation' and id = %s", (k,))
        else:
            put("installation", k, val)
    ids = [m for m in made if m]
    DB.execute("delete from sensor_raw where sensor = any(%s)", (ids,))
    DB.execute("delete from sensor_hours where sensor = any(%s)", (ids,))
    DB.execute("delete from records where kind = 'sensors' and (id = any(%s) or data->>'assetId' = %s)", (ids, A))
    DB.execute("delete from records where kind = 'assets' and id = %s", (A,))
    for t in ("env_days", "env_events", "env_cells"):
        DB.execute(f"delete from {t} where cell = %s", (CELL,))

print(f"{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if results and all(results) else "FAIL")
sys.exit(0 if all(results) else 1)
