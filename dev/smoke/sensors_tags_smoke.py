"""Sensors at tagged parts (step E3a: functions/src/api/sensors.ts bulk; frontend asset-sensors (Details), tag-sensors
(Tags & data map, Timeline › Trends, Review), tag-picker; docs/ENVIRONMENT.md), with a made-up turbine in the North Sea,
its tags (Rotor › Blade A, coded BL-A; "Drivetrain (main bearing, gearbox)"), an inspection with an image at Blade A:

  - many sensors from a mapping file: every row checked first (a tag by its code, by a quoted name with a comma, by its
    id; an unknown tag, an unknown measurement and a name twice said by line), nothing made while one is wrong, then made
    at their tags;
  - Details › Sensors: grouped by where they are, in the tree's order, with the way to each; a mapping file with a wrong
    row previewed (Add held back), then a right one added;
  - Tags & data map: a tag's sensors and those of the parts under it;
  - Timeline › Trends: a tag with sensors listed (marked), its sensors shown;
  - Review: a finding's tag and the parts it is in, read at the image's capture (the camera's local time, CET).

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \\
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 requests 'psycopg[binary]==3.2.3' && python /smoke/sensors_tags_smoke.py"
"""
import json, sys, time, tempfile
from datetime import datetime, timezone, timedelta
sys.path.insert(0, "/smoke")
import psycopg
from stack import api, sign_in

DB = psycopg.connect("postgresql://deepdive:local-dev-password@localhost:5434/deepdive", autocommit=True)
ORG = "example.com"
RUN = f"st{int(time.time()) % 100000}"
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


saved = get("installation", "edition")
owner = sign_in("tester@example.com")
uid = DB.execute("select id from records where kind = 'users' and data->>'email' = 'tester@example.com'").fetchone()[0]
A, P, IMG, F = f"{RUN}-a", f"{RUN}p", f"{RUN}-img", f"{RUN}-f"
T_ROTOR, T_BLADE, T_DRIVE = f"{RUN}-rotor", f"{RUN}-blade", f"{RUN}-drive"
put("assets", A, {"domain": ORG, "users": [uid], "createdBy": uid, "deleted": False, "assetClass": "wind-turbine", "assetType": "wind-turbine",
                  "assetName": f"Made-up turbine {RUN}", "latitude": 55.512, "longitude": 7.488})
for tid, name, parent, code in ((T_ROTOR, "Rotor", None, ""), (T_BLADE, "Blade A", T_ROTOR, "BL-A"), (T_DRIVE, "Drivetrain (main bearing, gearbox)", None, "")):
    put("asset_tags", tid, {"assetId": A, "name": name, "parentId": parent, "code": code, "kind": "component", "deleted": False, "domain": ORG, "createdBy": uid})
day = datetime.now(timezone.utc) - timedelta(days=3)
put("projects", P, {"name": f"Visit {RUN}", "assetId": A, "domain": ORG, "users": [uid], "inspectionDate": day.strftime("%Y-%m-%d"), "deleted": False,
                    "people": {uid: {"role": "owner"}}, "createdBy": uid, "methods": ["visual"]})
put("images", IMG, {"projectId": P, "assetId": A, "fileName": "blade.jpg", "deleted": False, "domain": ORG,
                    "metaData": {"DateTimeOriginal": day.strftime("%Y:%m:%d") + " 12:30:00", "GPSLatitude": 55.512, "GPSLongitude": 7.488}})
put("findings", F, {"assetId": A, "projectId": P, "imageId": IMG, "evidenceId": f"images_{IMG}", "domain": ORG, "defectClass": "Leading edge erosion", "severity": 2,
                    "severityLabel": "Moderate", "assetTagIds": [T_BLADE], "deleted": False, "createdBy": uid, "geometry": {"type": "rect", "points": [[10, 10], [60, 60]]}})
try:
    put("installation", "edition", {**(saved or {}), "level": "professional", "label": "Professional"})
    print("A mapping file")
    good = f"""name,measure,label,unit,factor,tag
Blade A strain {RUN},,Strain,µε,,BL-A
Bearing vibration {RUN},,Vibration (RMS),mm/s,,"Drivetrain (main bearing, gearbox)"
Rotor anemometer {RUN},wind,,,0.27778,{T_ROTOR}
"""
    bad = good + f"""Nowhere {RUN},,Strain,µε,,No such tag
Bad measure {RUN},nonsense,,,,
Blade A strain {RUN},,Strain,µε,,Blade A
"""
    s, r = api(owner, "POST", f"/assets/{A}/sensors/bulk", {"csv": bad, "dryRun": True})
    errs = {e["line"]: e["why"] for e in r.get("errors", [])}
    check(f"every row checked first: 3 to add, the wrong ones said by line ({r.get('would')}; {errs})",
          s == 200 and r["would"] == 3 and sorted(errs) == [5, 6, 7] and "No such tag" in errs[5] and "measure" in errs[6] and "already in the file" in errs[7])
    tags = {x["name"].split(" ")[0]: x["tag"] for x in r.get("preview", [])}
    check(f"tags by code, quoted name with a comma, id ({tags})", tags == {"Blade": "Blade A", "Bearing": "Drivetrain (main bearing, gearbox)", "Rotor": "Rotor"})
    s, r = api(owner, "POST", f"/assets/{A}/sensors/bulk", {"csv": bad})
    n = DB.execute("select count(*) from records where kind = 'sensors' and data->>'assetId' = %s", (A,)).fetchone()[0]
    check(f"nothing made while one is wrong ({s}: {r.get('message')}; {n} sensors)", s == 400 and n == 0)
    s, r = api(owner, "POST", f"/assets/{A}/sensors/bulk", {"csv": good})
    made = {d["name"].split(" ")[0]: d.get("tagId") for d in (x[0] for x in DB.execute("select data from records where kind = 'sensors' and data->>'assetId' = %s", (A,)).fetchall())}
    check(f"then made, at their tags ({s}, {made})", s == 201 and made == {"Blade": T_BLADE, "Bearing": T_DRIVE, "Rotor": T_ROTOR})
    blade = DB.execute("select id from records where kind = 'sensors' and data->>'name' = %s", (f"Blade A strain {RUN}",)).fetchone()[0]
    # readings: 100 + the UTC hour, the morning of the visit
    base = day.replace(hour=0, minute=0, second=0, microsecond=0)
    api(owner, "POST", f"/sensors/{blade}/readings", {"readings": [{"t": (base + timedelta(hours=h, minutes=m)).strftime("%Y-%m-%dT%H:%M:%SZ"), "v": 100 + h}
                                                                    for h in range(8, 16) for m in (0, 30)]})

    print("The screens")
    from playwright.sync_api import sync_playwright
    from stack import open_signed_in
    with sync_playwright() as pw:
        b = pw.chromium.launch()
        ctx, page, errors = open_signed_in(b, "tester@example.com", f"/dashboard/assets/{A}/details#sensors", viewport={"width": 1400, "height": 1200})
        setup = page.locator("[data-part=sensors-setup]")
        setup.locator("[data-sensor-group]").first.wait_for(timeout=60000)
        page.wait_for_timeout(1000)
        order = setup.locator("[data-sensor-group]").evaluate_all("els => els.map(e => e.dataset.sensorGroup)")
        check(f"Details: grouped by where they are, in the tree's order ({[o.replace(RUN + '-', '') for o in order]}), the way to each",
              order == [T_DRIVE, T_ROTOR, T_BLADE] and "Rotor" in setup.locator(f"[data-sensor-group='{T_BLADE}']").inner_text())
        setup.locator("[data-act=sensor-bulk]").click()
        f1 = tempfile.NamedTemporaryFile("w", suffix=".csv", delete=False); f1.write(f"name,label,unit,tag\nTower strain {RUN},Strain,µε,Nowhere\n"); f1.close()
        setup.locator("[data-field=sensor-mapping]").set_input_files(f1.name)
        setup.locator("[data-part=bulk-preview]").wait_for(timeout=20000)
        check(f"a wrong mapping file previewed, Add held back ({setup.locator('[data-part=bulk-preview]').inner_text()[:90]!r})",
              setup.locator("[data-bulk-error='2']").count() == 1 and setup.locator("[data-act=bulk-add]").is_disabled())
        f2 = tempfile.NamedTemporaryFile("w", suffix=".csv", delete=False); f2.write(f"name,label,unit,tag\nHub strain {RUN},Strain,µε,Rotor\n"); f2.close()
        setup.locator("[data-field=sensor-mapping]").set_input_files(f2.name)
        page.wait_for_timeout(1200)
        setup.locator("[data-act=bulk-add]").click()
        page.wait_for_timeout(2000)
        check("a right one added", setup.locator(f"[data-sensor-group='{T_ROTOR}'] ~ [data-sensor]").count() >= 1 and "Hub strain" in setup.inner_text())
        page.screenshot(path="/out/sensors-details.png", full_page=True)

        page.goto(f"{APP}/dashboard/assets/{A}/tags", wait_until="load")
        page.locator(".tag-row", has_text="Rotor").first.wait_for(timeout=60000)
        page.locator(".tag-row", has_text="Rotor").first.click()
        ts = page.locator("[data-part=tag-sensors]")
        ts.wait_for(timeout=20000); page.wait_for_timeout(1500)
        names = ts.locator("[data-tag-sensor]").all_inner_texts()
        check(f"Tags & data map: the rotor's sensors and its blade's ({len(names)})", len(names) == 3 and any("Blade A strain" in x and "at Blade A" in x for x in names))

        page.goto(f"{APP}/dashboard/assets/{A}/timeline", wait_until="load")
        row = page.locator(f"[data-part=tag-trends] [data-tag='{T_BLADE}']")
        row.wait_for(timeout=60000)
        check("Timeline › Trends: a tag with sensors listed, marked", row.locator(".sic").count() == 1)
        row.click(); page.wait_for_timeout(1500)
        check("its sensors shown", page.locator(f"[data-part=tag-trends] [data-tag-sensor='{blade}']").count() == 1)

        page.goto(f"{APP}/dashboard/projects/{P}/review?item=images_{IMG}&finding={F}", wait_until="load")
        rs = page.locator("[data-part=tag-sensors]")
        rs.wait_for(timeout=60000); page.wait_for_timeout(2500)
        val = rs.locator(f"[data-tag-sensor='{blade}'] [data-value]").get_attribute("data-value")
        check(f"Review: at capture (12:30 CET = 11:30 UTC: the 11:00 hour, 111; shown {val}), the parts it is in too ({rs.locator('[data-tag-sensor]').count()} sensors)",
              "at capture" in rs.inner_text() and val and abs(float(val) - 111) < 0.001 and rs.locator("[data-tag-sensor]").count() == 3)
        check(f"no page errors ({errors})", not errors)
        b.close()
finally:
    if saved is None:
        DB.execute("delete from records where kind = 'installation' and id = 'edition'")
    else:
        put("installation", "edition", saved)
    ids = [r[0] for r in DB.execute("select id from records where kind = 'sensors' and data->>'assetId' = %s", (A,)).fetchall()]
    DB.execute("delete from sensor_raw where sensor = any(%s)", (ids,))
    DB.execute("delete from sensor_hours where sensor = any(%s)", (ids,))
    DB.execute("delete from records where kind = 'sensors' and data->>'assetId' = %s", (A,))
    for kind, id in (("assets", A), ("projects", P), ("images", IMG), ("findings", F), ("asset_tags", T_ROTOR), ("asset_tags", T_BLADE), ("asset_tags", T_DRIVE)):
        DB.execute("delete from records where kind = %s and id = %s", (kind, id))
    DB.execute("delete from records where kind in ('evidence', 'exposure', 'event_alerts') and data->>'assetId' = %s", (A,))

print(f"{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if results and all(results) else "FAIL")
sys.exit(0 if all(results) else 1)
