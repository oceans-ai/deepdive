"""Sensor alarms (integrations plan I3; functions/src/environment/sensor-alarms.ts; docs/SENSOR-ALARMS.md), end to end
with made-up outside systems (stubs.py):

  - a condition-monitoring system (a service account, through the Python client) sends a sensor's readings;
  - a customer's webhook endpoint (signatures checked) and a poller on the event feed (another service account, read:events)
    receive sensor.alarm: raised (a warning), escalated (an alarm), cleared (back inside by the deadband);
  - limits checked; old readings raise nothing; a sensor measuring a condition measurement takes its tag's limit;
  - the asset's editors told when it reaches alarm; acknowledging closes it; a client can't;
  - in the app: Home's attention strip and alarms (acknowledge there), the limits in Details › Sensors.

Signs in as tester@example.com; removes what it made. The job worker reaches the receiver at RECEIVER_HOST:

    docker run --rm --network host --ipc=host -e RECEIVER_HOST=$(docker inspect deepdive-dev-jobs-1 -f '{{range .NetworkSettings.Networks}}{{.Gateway}}{{end}}') \\
      -v "$PWD/dev/smoke:/smoke:ro" -v "$PWD/sdk:/sdk:ro" -v $HOME/bakeoff-data/shots/api:/out mcr.microsoft.com/playwright/python:v1.49.0-noble \\
      bash -c "pip install -q playwright==1.49.0 requests 'psycopg[binary]==3.2.3' && python /smoke/sensor_alarms_smoke.py"
"""
import json, sys, time
from datetime import datetime, timedelta, timezone
sys.path.insert(0, "/smoke")
import psycopg
from playwright.sync_api import sync_playwright
from stack import PEOPLE, api, open_signed_in, sign_in
from stubs import ConditionMonitor, FeedPoller, ServiceAccount, WebhookReceiver, wait_for

DB = psycopg.connect("postgresql://deepdive:local-dev-password@localhost:5434/deepdive", autocommit=True)
ORG, A = "example.com", PEOPLE["tester@example.com"]
RUN = f"sa{int(time.time()) % 100000}"
ASSET, TAG = f"{RUN}-asset", f"{RUN}-tag"
results, made = [], {"hook": None, "accounts": [], "sensors": []}
put = lambda kind, id, data: DB.execute("insert into records (kind, id, data) values (%s, %s, %s) on conflict (kind, id) do update set data = excluded.data", (kind, id, json.dumps(data)))


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}", flush=True)


def at(seconds_ago):
    return (datetime.now(timezone.utc) - timedelta(seconds=seconds_ago)).strftime("%Y-%m-%dT%H:%M:%SZ")


def alarms(sensor):
    return [a for a in api(owner, "GET", f"/assets/{ASSET}/sensor-alarms?status=all")[1].get("alarms", []) if a["sensorId"] == sensor]


owner = sign_in("tester@example.com")
oapi = lambda m, p, b=None: api(owner, m, p, b)
receiver = WebhookReceiver(8791)
poller = None
started = datetime.now(timezone.utc).isoformat()
try:
    put("assets", ASSET, {"assetName": f"Alarm test turbine {RUN}", "domain": ORG, "siteId": "demo-site-1", "assetClass": "wind-turbine", "users": [A], "createdBy": A, "deleted": False})
    put("asset_tags", TAG, {"assetId": ASSET, "name": f"Main bearing {RUN}", "code": "MB", "domain": ORG, "deleted": False})

    print("Set up: the outside systems")
    s, hook = oapi("POST", f"/orgs/{ORG}/webhooks", {"url": receiver.url, "events": ["sensor.alarm"]})
    made["hook"] = hook.get("id"); receiver.secret = hook.get("secret")
    monitor_sa = ServiceAccount(oapi, ORG, f"CMS {RUN}", f"{ORG}--inspector", scope={"kind": "asset", "id": ASSET}, scopes=["write:sensors", "read:sensors"])
    feed_sa = ServiceAccount(oapi, ORG, f"OT poller {RUN}", f"{ORG}--inspector", scopes=["read:events"])
    made["accounts"] += [monitor_sa, feed_sa]
    poller = FeedPoller(feed_sa.client, ORG, types=["sensor.alarm"])
    monitor = ConditionMonitor(monitor_sa.client)
    check(f"webhook, condition monitor and feed poller ready ({s}, cursor {poller.cursor})", s == 201 and receiver.secret and poller.cursor is not None)

    print("Limits")
    s, d = oapi("POST", f"/assets/{ASSET}/sensors", {"name": f"Gearbox vibration {RUN}", "label": "Vibration (RMS)", "unit": "mm/s", "tagId": TAG})
    vib = d["sensor"]["id"]; made["sensors"].append(vib)
    s, bad = oapi("PATCH", f"/sensors/{vib}", {"limits": {"high": 10, "highWarn": 12}})
    check(f"a warning past the alarm refused ({s}: {bad.get('message')})", s == 400 and "highWarn" in bad.get("message", ""))
    s, d = oapi("PATCH", f"/sensors/{vib}", {"limits": {"high": 10, "highWarn": 7, "deadband": 0.5}, "source": f"WTG-{RUN}.GBX.VIB"})
    sensors = oapi("GET", f"/assets/{ASSET}/sensors")[1]["sensors"]
    eff = next(x for x in sensors if x["id"] == vib).get("effectiveLimits") or {}
    check(f"its own limits ({s}; effective {eff.get('highWarn')}/{eff.get('high')} from {eff.get('from')})", s == 200 and eff.get("high") == 10 and eff.get("from") == "sensor")

    print("Readings from the condition-monitoring system")
    out = monitor.send(vib, [(at(600), 3.1), (at(590), 4.0), (at(580), 5.2)])
    check(f"inside the limits: nothing raised ({out.get('accepted')} accepted, {len(alarms(vib))} alarms)", out.get("accepted") == 3 and not alarms(vib))
    out = monitor.send(vib, [(at(570), 7.4), (at(560), 7.9)])
    al = alarms(vib)
    check(f"past the warning: a warning raised ({out.get('alarms')}; {[(a['level'], a['status']) for a in al]})", len(al) == 1 and al[0]["level"] == "warning" and al[0]["status"] == "active")
    hook_raised = receiver.wait("sensor.alarm", lambda e: e["data"]["state"] == "raised")
    feed_raised = poller.wait("sensor.alarm", lambda e: e["data"]["state"] == "raised")
    check(f"the webhook got it, signed ({len(hook_raised or [])} raised, {len(receiver.bad)} bad; level {hook_raised and hook_raised[0]['data']['alarm']['level']}, source {hook_raised and hook_raised[0]['data']['sensor']['source']})",
          hook_raised and not receiver.bad and hook_raised[0]["data"]["alarm"]["level"] == "warning" and hook_raised[0]["data"]["sensor"]["source"] == f"WTG-{RUN}.GBX.VIB")
    check(f"the feed poller got it too ({feed_raised and feed_raised[0]['id']}, peak {feed_raised and feed_raised[0]['data']['alarm']['peak']})",
          feed_raised and feed_raised[0]["data"]["alarm"]["peak"] == 7.9 and feed_raised[0]["assetId"] == ASSET)

    monitor.send(vib, [(at(550), 12.4), (at(540), 11.0)])
    al = alarms(vib)
    esc_h = receiver.wait("sensor.alarm", lambda e: e["data"]["state"] == "escalated")
    esc_f = poller.wait("sensor.alarm", lambda e: e["data"]["state"] == "escalated")
    check(f"past the limit: escalated, one alarm still ({[(a['level'], a['peak']) for a in al]}; webhook {bool(esc_h)}, feed {bool(esc_f)})",
          len(al) == 1 and al[0]["level"] == "alarm" and al[0]["peak"] == 12.4 and esc_h and esc_f)
    told = wait_for(lambda: DB.execute("select count(*) from records where kind = 'notifications' and data->>'userId' = %s and data->>'type' = 'sensor' and data->'link'->>'assetId' = %s",
                                       (A, ASSET)).fetchone()[0], 20)
    check(f"its editors told ({told} notification)", told)

    monitor.send(vib, [(at(530), 9.0), (at(520), 6.8)])
    check(f"within the deadband: still active ({alarms(vib)[0]['status']}, now {alarms(vib)[0]['current']})", alarms(vib)[0]["active"])
    monitor.send(vib, [(at(510), 5.0)])
    al = alarms(vib)
    clr_h = receiver.wait("sensor.alarm", lambda e: e["data"]["state"] == "cleared")
    clr_f = poller.wait("sensor.alarm", lambda e: e["data"]["state"] == "cleared")
    check(f"back inside: cleared ({al[0]['status']}, back {al[0]['clearedAt']}; webhook {bool(clr_h)}, feed {bool(clr_f)})", al[0]["status"] == "cleared" and clr_h and clr_f)

    out = monitor.send(vib, [(at(3 * 86400), 50.0)])
    check(f"readings from days ago raise nothing ({out.get('accepted')} accepted, {len(alarms(vib))} alarms)", out.get("accepted") == 1 and len(alarms(vib)) == 1)

    print("A sensor taking its measurement's limit")
    ms = oapi("GET", f"/assets/{ASSET}/sensors")[1].get("measurements", [])
    up = next((m for m in ms if m["worse"] == "up"), None)
    if up:
        s, d = oapi("POST", f"/assets/{ASSET}/sensors", {"name": f"{up['label']} probe {RUN}", "label": up["label"], "unit": up["unit"], "tagId": TAG, "measurement": up["key"]})
        probe = d["sensor"]["id"]; made["sensors"].append(probe)
        oapi("PUT", f"/tags/{TAG}/limits", {"limits": {up["key"]: {"limit": 5, "warn": 4}}})
        eff = next(x for x in oapi("GET", f"/assets/{ASSET}/sensors")[1]["sensors"] if x["id"] == probe).get("effectiveLimits") or {}
        monitor.send(probe, [(at(300), 5.5)])
        pa = alarms(probe)
        check(f"{up['key']}: the tag's limit ({eff.get('high')} from {eff.get('from')}); an alarm ({[(a['level'], a['limitsFrom']) for a in pa]})",
              eff.get("high") == 5 and eff.get("from") == "tag" and pa and pa[0]["level"] == "alarm" and pa[0]["limitsFrom"] == "tag")
    else:
        check(f"no condition measurement with a worse direction for wind turbines ({[m['key'] for m in ms]})", False)
    s, bad = oapi("POST", f"/assets/{ASSET}/sensors", {"name": f"Bad {RUN}", "label": "x", "unit": "x", "measurement": "notAMeasurement"})
    check(f"an unknown measurement refused ({s})", s == 400)
    s, bad = oapi("POST", f"/assets/{ASSET}/sensors", {"name": f"Twin {RUN}", "label": "x", "unit": "x", "source": f"WTG-{RUN}.GBX.VIB"})
    check(f"a source tag used twice refused ({s}: {bad.get('message', '')[:60]})", s == 409)

    print("Acknowledging")
    vib_alarm = alarms(vib)[0]["id"]
    s = api(sign_in("client@client.example"), "POST", f"/sensor-alarms/{vib_alarm}/acknowledge", {})[0]
    check(f"a client can't ({s})", s in (403, 404))
    acked = monitor_sa.client.acknowledge_alarm(vib_alarm, "Bearing greased")
    check(f"acknowledged by the system, through the client: closed ({acked['status']}, {acked['note']})", acked["status"] == "closed" and acked["note"] == "Bearing greased")
    open_now = monitor_sa.client.sensor_alarms(ORG)
    check(f"the open list ({[(a['sensorName'][:12], a['status']) for a in open_now if a['assetId'] == ASSET]})",
          all(a["id"] != vib_alarm for a in open_now) and any(a["assetId"] == ASSET for a in open_now) if up else all(a["id"] != vib_alarm for a in open_now))

    print("In the app")
    with sync_playwright() as pw:
        br = pw.chromium.launch()
        ctx, page, errors = open_signed_in(br, "tester@example.com", "/dashboard", wait_ms=3000, viewport={"width": 1400, "height": 1000})
        card = page.locator("[data-attention=sensors]")
        card.wait_for(timeout=30000)
        check(f"Home: the attention card ({card.inner_text().strip()!r})", "sensor alarm" in card.inner_text())
        card.click()
        row = page.locator(f"[data-part=sensor-alarms] [data-alarm^='{probe if up else vib}']")
        row.wait_for(timeout=10000)
        page.screenshot(path="/out/sensor-alarms-home.png", full_page=False)
        row.locator("[data-act=sa-ack]").click()
        ok = wait_for(lambda: alarms(probe)[0]["acknowledged"] if up else True, 15)
        check(f"acknowledged on Home ({ok})", ok)
        page.goto(f"http://localhost:4200/dashboard/assets/{ASSET}/details#sensors")
        lim = page.locator(f"[data-sensor='{vib}'] [data-part=limits]")
        lim.wait_for(timeout=30000)
        check(f"Details › Sensors: its limits and source ({lim.inner_text()!r})", "alarm ≥ 10" in lim.inner_text())
        page.locator(f"[data-sensor='{vib}'] [data-act=sensor-limits]").click()
        page.locator("[data-field=lim-high]").fill("11")
        page.locator("[data-act=save-limits]").click()
        ok = wait_for(lambda: (DB.execute("select data->'limits'->>'high' from records where kind = 'sensors' and id = %s", (vib,)).fetchone()[0] == "11"), 15)
        page.locator(f"[data-sensor='{vib}']").scroll_into_view_if_needed(); page.screenshot(path="/out/sensor-limits.png", full_page=False)
        check(f"limits changed from the page ({ok})", ok)
        check(f"no page errors ({errors[:2]})", not errors)
        br.close()
finally:
    if poller:
        poller.stop()
    receiver.stop()
    if made["hook"]:
        api(owner, "DELETE", f"/webhooks/{made['hook']}")
    for sa in made["accounts"]:
        sa.remove()
    for s in made["sensors"]:
        DB.execute("delete from sensor_raw where sensor = %s", (s,)); DB.execute("delete from sensor_hours where sensor = %s", (s,))
    DB.execute("delete from records where kind = 'sensor_alarms' and data->>'assetId' = %s", (ASSET,))
    DB.execute("delete from records where kind = 'sensors' and data->>'assetId' = %s", (ASSET,))
    DB.execute("delete from records where kind = 'notifications' and data->'link'->>'assetId' = %s", (ASSET,))
    for i in (ASSET, TAG):
        DB.execute("delete from records where id = %s", (i,)); DB.execute("delete from record_changes where id = %s", (i,))

print(f"{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if results and all(results) else "FAIL")
sys.exit(0 if all(results) else 1)
