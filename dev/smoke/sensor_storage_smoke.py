"""How sensors' readings are kept over the years (integrations plan I3; functions/src/environment/sensor-store.ts;
docs/SENSOR-STORAGE.md), with made-up outside systems (stubs.py): a condition monitor sends readings as a service
account; a data-lake job reads the archive files straight from the file store.

  - each complete day archived as one gzip CSV per organisation and day; today's not yet;
  - a late reading for an archived day: the day written again with it;
  - past retention: the raw rows gone from the database, read back through the API from the archive; the hours stay;
  - a removed sensor: its archived days written again without it;
  - in the app: Operator › Environmental data › Sensor readings, Archive now.

Signs in as tester@example.com (an operator); removes what it made.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v "$PWD/sdk:/sdk:ro" -v $HOME/bakeoff-data/shots/api:/out mcr.microsoft.com/playwright/python:v1.49.0-noble \\
      bash -c "pip install -q playwright==1.49.0 requests boto3 'psycopg[binary]==3.2.3' && python /smoke/sensor_storage_smoke.py"
"""
import json, sys, time
from datetime import datetime, timedelta, timezone
sys.path.insert(0, "/smoke")
import psycopg
from playwright.sync_api import sync_playwright
from stack import PEOPLE, api, open_signed_in, s3_client, sign_in
from stubs import ArchiveReader, ConditionMonitor, ServiceAccount

DB = psycopg.connect("postgresql://deepdive:local-dev-password@localhost:5434/deepdive", autocommit=True)
ORG, A = "example.com", PEOPLE["tester@example.com"]
RUN = f"ss{int(time.time()) % 100000}"
ASSET = f"{RUN}-asset"
results, made = [], {"accounts": [], "sensors": []}
put = lambda kind, id, data: DB.execute("insert into records (kind, id, data) values (%s, %s, %s) on conflict (kind, id) do update set data = excluded.data", (kind, id, json.dumps(data)))
NOW = datetime.now(timezone.utc).replace(minute=0, second=0, microsecond=0)


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}", flush=True)


def iso(d):
    return d.strftime("%Y-%m-%dT%H:%M:%S.000Z")


def day(n):
    return (NOW - timedelta(days=n)).strftime("%Y-%m-%d")


owner = sign_in("tester@example.com")
oapi = lambda m, p, b=None: api(owner, m, p, b)
reader = ArchiveReader(s3_client())
try:
    put("assets", ASSET, {"assetName": f"Archive turbine {RUN}", "domain": ORG, "siteId": "demo-site-1", "assetClass": "wind-turbine", "users": [A], "createdBy": A, "deleted": False})
    vib = oapi("POST", f"/assets/{ASSET}/sensors", {"name": "Vibration", "label": "Vibration", "unit": "mm/s"})[1]["sensor"]["id"]
    tmp = oapi("POST", f"/assets/{ASSET}/sensors", {"name": "Temperature", "label": "Temperature", "unit": "°C"})[1]["sensor"]["id"]
    made["sensors"] += [vib, tmp]
    sa = ServiceAccount(oapi, ORG, f"CMS {RUN}", f"{ORG}--inspector", scope={"kind": "asset", "id": ASSET}, scopes=["write:sensors"])
    made["accounts"].append(sa)
    cms = ConditionMonitor(sa.client)

    print("The archive")
    d2 = NOW - timedelta(days=2)
    sent = [(iso(d2.replace(hour=0) + timedelta(minutes=10 * k)), round(2 + k * 0.01, 3)) for k in range(144)]       # a whole day, every 10 min
    cms.send(vib, sent)
    cms.send(tmp, [(iso(d2.replace(hour=12)), 40.0)])
    cms.send(vib, [(iso(NOW - timedelta(minutes=5)), 9.9)])                                                         # today
    s, r = oapi("POST", "/operator/sensor-storage/archive", {})
    head, rows = reader.day(ORG, day(2))
    mine = {(t, v) for s_, t, v in rows if s_ == vib}
    check(f"a complete day archived ({s}; {r}); the data-lake job reads it ({head!r}, {len(mine)} of {len(sent)} vibration readings, same values {mine == set(sent)})",
          s == 200 and head == "sensor,t,v" and mine == set(sent) and any(s_ == tmp for s_, _, _ in rows))
    today = DB.execute("select dirty, key from sensor_archive_days where org = %s and day = %s::date", (ORG, NOW.strftime("%Y-%m-%d"))).fetchone()
    check(f"today's not yet (dirty {today and today[0]}, file {today and today[1]})", today and today[0] and not today[1])

    cms.send(vib, [(iso(d2.replace(hour=23, minute=59)), 7.7)])
    state = DB.execute("select dirty from sensor_archive_days where org = %s and day = %s::date", (ORG, day(2))).fetchone()[0]
    oapi("POST", "/operator/sensor-storage/archive", {})
    _, rows = reader.day(ORG, day(2))
    check(f"a late reading: the day marked ({state}) and written again with it", state and (vib, iso(d2.replace(hour=23, minute=59)), 7.7) in rows)

    print("Past retention")
    old = NOW - timedelta(days=120)
    DB.execute("""insert into sensor_raw (sensor, t, v) select %s, %s::timestamptz + make_interval(mins => k * 30), 5 + k from generate_series(0, 9) as k""", (vib, old.replace(hour=1)))
    DB.execute("""insert into sensor_hours (sensor, hour, min, max, mean, sum, n) select sensor, date_trunc('hour', t), min(v), max(v), avg(v), sum(v), count(*) from sensor_raw
                  where sensor = %s and t < now() - interval '100 days' group by sensor, date_trunc('hour', t) on conflict do nothing""", (vib,))
    DB.execute("insert into sensor_archive_days (org, day, dirty) values (%s, %s::date, true) on conflict (org, day) do update set dirty = true", (ORG, old.strftime("%Y-%m-%d")))
    s, r = oapi("POST", "/operator/sensor-storage/archive", {})
    left = DB.execute("select count(*) from sensor_raw where sensor = %s and t < now() - interval '100 days'", (vib,)).fetchone()[0]
    check(f"archived, then removed from the database ({r}; {left} left)", r.get("pruned", 0) >= 10 and left == 0)
    s, back = oapi("GET", f"/sensors/{vib}/readings?from={iso(old.replace(hour=0))}&to={iso(old.replace(hour=23))}&resolution=raw")
    check(f"read back from the archive through the API ({len(back.get('points', []))} points, {back.get('archived')} archived; first {back.get('points', [[None]])[0]})",
          len(back.get("points", [])) == 10 and back.get("archived") == 10 and back["points"][0][1] == 5)
    s, hours = oapi("GET", f"/sensors/{vib}/readings?from={iso(old.replace(hour=0))}&to={iso(old.replace(hour=23))}&resolution=hour")
    check(f"its hours stay in the database ({len(hours.get('points', []))} hours)", len(hours.get("points", [])) == 5)

    print("A removed sensor")
    oapi("DELETE", f"/sensors/{tmp}")
    oapi("POST", "/operator/sensor-storage/archive", {})
    _, rows = reader.day(ORG, day(2))
    check(f"its archived days written again without it ({sum(1 for s_, _, _ in rows if s_ == tmp)} of its readings left; vibration's {sum(1 for s_, _, _ in rows if s_ == vib)})",
          not any(s_ == tmp for s_, _, _ in rows) and sum(1 for s_, _, _ in rows if s_ == vib) == 145)

    print("In the app")
    info = oapi("GET", "/operator/sensor-storage")[1]
    check(f"the operator's view ({info.get('engine')}, {info.get('rawDays')} days, archive {info.get('archive')})", info.get("engine") in ("postgres", "timescaledb") and info["archive"]["days"] >= 2)
    adv = info.get("advice") or {}
    check(f"whether TimescaleDB would pay off ({adv.get('level')}: {adv.get('perDay')} a day, {adv.get('share')} of the level)",
          adv.get("level") in ("not-needed", "in-use") and adv.get("perDay", -1) >= 0 and adv.get("rowsLevel") == 500_000_000)
    with sync_playwright() as pw:
        br = pw.chromium.launch()
        ctx, page, errors = open_signed_in(br, "tester@example.com", "/operator#environment", wait_ms=3000, viewport={"width": 1400, "height": 1100})
        box = page.locator("[data-part=sensor-storage]")
        box.wait_for(timeout=30000)
        box.scroll_into_view_if_needed()
        box.locator("[data-act=archive-now]").click()
        page.wait_for_timeout(2500)
        page.screenshot(path="/out/sensor-storage-operator.png", full_page=False)
        check(f"Operator › Sensor readings ({box.inner_text()[:90]!r}; advice {box.locator('[data-part=timeseries-advice]').inner_text()[:60]!r})",
              "archive:" in box.inner_text() and "Raw readings kept" in box.inner_text() and box.locator("[data-part=timeseries-advice][data-advice=not-needed]").count() == 1)
        check(f"no page errors ({errors[:2]})", not errors)
        br.close()
finally:
    for a in made["accounts"]:
        a.remove()
    days = [d for (d,) in DB.execute("select distinct (hour at time zone 'UTC')::date::text from sensor_hours where sensor = any(%s)", (made["sensors"],)).fetchall()]
    for s in made["sensors"]:
        DB.execute("delete from sensor_raw where sensor = %s", (s,)); DB.execute("delete from sensor_hours where sensor = %s", (s,))
    DB.execute("delete from records where kind in ('sensors', 'sensor_alarms') and data->>'assetId' = %s", (ASSET,))
    DB.execute("delete from records where id = %s", (ASSET,)); DB.execute("delete from record_changes where id = %s", (ASSET,))
    # the days it touched archived again without its sensors
    DB.execute("update sensor_archive_days set dirty = true where org = %s and day = any(%s::date[])", (ORG, days + [NOW.strftime("%Y-%m-%d")]))
    api(owner, "POST", "/operator/sensor-storage/archive", {})

print(f"{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if results and all(results) else "FAIL")
sys.exit(0 if all(results) else 1)
