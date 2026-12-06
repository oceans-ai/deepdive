"""MQTT intake (integrations plan I3; functions/src/environment/mqtt-intake.ts, api/mqtt.ts; docs/MQTT.md), end to end
with made-up outside systems (stubs.py): a plant's gateway publishes to its own broker (the stand-in customer-mqtt,
dev/mqtt), the platform's jobs worker subscribes to it, and a customer's webhook endpoint receives the alarms.

  - set up: Professional+, the broker's address checked, the password never shown again; Test: a wrong password said,
    the topics seen (a retained message) and how they read;
  - the intake: connected within half a minute; a number, { v, t }, a list and an object of several values each kept
    on the sensor whose source is the topic (or topic/field); an unknown topic counted, rubbish ignored;
  - a reading past a limit: sensor.alarm to the webhook, with the topic as its source;
  - a wrong password: the status says so; removed: disconnected, forgotten;
  - in the app: Admin › Sensors and data feeds › MQTT: connected, the topics arriving, Test.

Signs in as tester@example.com; puts the organisation's intake and the edition back; removes what it made.

    docker run --rm --network host --ipc=host -e RECEIVER_HOST=$(docker inspect deepdive-dev-jobs-1 -f '{{range .NetworkSettings.Networks}}{{.Gateway}}{{end}}') \\
      -v "$PWD/dev/smoke:/smoke:ro" -v "$PWD/sdk:/sdk:ro" -v $HOME/bakeoff-data/shots/api:/out mcr.microsoft.com/playwright/python:v1.49.0-noble \\
      bash -c "pip install -q playwright==1.49.0 requests paho-mqtt 'psycopg[binary]==3.2.3' && python /smoke/mqtt_intake_smoke.py"
"""
import json, sys, time
from datetime import datetime, timedelta, timezone
sys.path.insert(0, "/smoke")
import psycopg
from playwright.sync_api import sync_playwright
from stack import PEOPLE, api, open_signed_in, sign_in
from stubs import PlantPublisher, WebhookReceiver, wait_for

DB = psycopg.connect("postgresql://deepdive:local-dev-password@localhost:5434/deepdive", autocommit=True)
ORG, A = "example.com", PEOPLE["tester@example.com"]
RUN = f"mq{int(time.time()) % 100000}"
ASSET = f"{RUN}-asset"
BROKER = {"url": "mqtt://customer-mqtt:1883", "username": "plant", "password": "made-up-mqtt-pass", "topics": [f"{RUN}/#"], "stripPrefix": ""}
results, made = [], {"hook": None, "sensors": {}}
put = lambda kind, id, data: DB.execute("insert into records (kind, id, data) values (%s, %s, %s) on conflict (kind, id) do update set data = excluded.data", (kind, id, json.dumps(data)))


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}", flush=True)


def at(seconds_ago):
    return (datetime.now(timezone.utc) - timedelta(seconds=seconds_ago)).strftime("%Y-%m-%dT%H:%M:%SZ")


def last(name):
    s = next((x for x in api(owner, "GET", f"/assets/{ASSET}/sensors")[1].get("sensors", []) if x["name"] == name), {})
    return s.get("last"), s.get("count", 0)


def status():
    return api(owner, "GET", f"/orgs/{ORG}/mqtt")[1].get("status") or {}


owner = sign_in("tester@example.com")
oapi = lambda m, p, b=None: api(owner, m, p, b)
tier_before = oapi("GET", "/operator/rate-limits")[1].get("tier", "professional")
saved = DB.execute("select data->'mqttIntake' from records where kind = 'organisations' and id = %s", (ORG,)).fetchone()[0]
receiver = WebhookReceiver(8793)
plant = PlantPublisher()
try:
    put("assets", ASSET, {"assetName": f"MQTT turbine {RUN}", "domain": ORG, "siteId": "demo-site-1", "assetClass": "wind-turbine", "users": [A], "createdBy": A, "deleted": False})
    for name, label, unit, source, limits in [("Vibration", "Vibration (RMS)", "mm/s", f"{RUN}/wtg01/gbx/vib", {"high": 10}),
                                              ("Bearing temperature", "Bearing temperature", "°C", f"{RUN}/wtg01/mb/temp", None),
                                              ("Rotor speed", "Rotor speed", "rpm", f"{RUN}/wtg01/mb/rpm", None),
                                              ("Oil pressure", "Oil pressure", "bar", f"{RUN}/wtg01/gbx/oil", None)]:
        s, d = oapi("POST", f"/assets/{ASSET}/sensors", {"name": name, "label": label, "unit": unit, "source": source, "limits": limits})
        made["sensors"][name] = d["sensor"]["id"]

    print("Set up")
    oapi("PUT", "/operator/edition", {"level": "community"})
    s, b = oapi("PUT", f"/orgs/{ORG}/mqtt", BROKER)
    oapi("PUT", "/operator/edition", {"level": tier_before})
    check(f"Professional and Enterprise ({s}, {b.get('code')})", s == 403 and b.get("code") == "edition")
    s, b = oapi("PUT", f"/orgs/{ORG}/mqtt", {**BROKER, "url": "http://customer-mqtt:1883"})
    check(f"not an MQTT address refused ({s}: {b.get('message', '')[:60]})", s == 400 and "mqtts://" in b.get("message", ""))
    s, b = oapi("PUT", f"/orgs/{ORG}/mqtt", {**BROKER, "topics": ["plant/#/x"]})
    check(f"a malformed topic refused ({s}: {b.get('message', '')[:60]})", s == 400)
    plant.publish(f"{RUN}/wtg01/gbx/oil", "2.4", retain=True)
    s, tested = oapi("POST", f"/orgs/{ORG}/mqtt/test", {**BROKER, "password": "not-it"})
    check(f"Test: a wrong password said ({tested.get('ok')}, {tested.get('error', '')[:60]})", tested.get("ok") is False and tested.get("error"))
    s, tested = oapi("POST", f"/orgs/{ORG}/mqtt/test", BROKER)
    check(f"Test: the topics seen and how they read ({[(t['topic'], t['readings']) for t in tested.get('topics', [])]})",
          tested.get("ok") and any(t["topic"] == f"{RUN}/wtg01/gbx/oil" and t["readings"] == 1 for t in tested.get("topics", [])))
    s, b = oapi("PUT", f"/orgs/{ORG}/mqtt", BROKER)
    v = oapi("GET", f"/orgs/{ORG}/mqtt")[1]
    check(f"saved; the password never shown again ({s}; set {v['mqtt'].get('passwordSet')}, last 4 {v['mqtt'].get('passwordLast4')})",
          s == 200 and v["mqtt"]["passwordSet"] and v["mqtt"]["passwordLast4"] == "pass" and "made-up-mqtt-pass" not in json.dumps(v))

    print("The intake")
    st = wait_for(lambda: status().get("connected") and status(), 75, 2)
    check(f"connected within half a minute or so ({st and st.get('since')})", st)
    s, hook = oapi("POST", f"/orgs/{ORG}/webhooks", {"url": receiver.url, "events": ["sensor.alarm"]})
    made["hook"] = hook.get("id"); receiver.secret = hook.get("secret")
    plant.publish(f"{RUN}/wtg01/gbx/vib", "4.2")
    plant.publish(f"{RUN}/wtg01/gbx/vib", {"v": 4.6, "t": at(50)})
    plant.publish(f"{RUN}/wtg01/gbx/vib", [{"t": at(40), "v": 4.8}, [at(30), 5.1]])
    plant.publish(f"{RUN}/wtg01/mb", {"ts": at(20), "temp": 61.5, "rpm": "14.2", "state": "running"})
    plant.publish(f"{RUN}/wtg02/gbx/vib", "3.3")
    plant.publish(f"{RUN}/wtg01/gbx/vib", "not a number")
    vib = wait_for(lambda: last("Vibration")[1] >= 4 and last("Vibration"), 20)
    check(f"a number, {{v, t}} and a list: kept on the topic's sensor ({vib})", vib and vib[1] == 4)
    temp, rpm = wait_for(lambda: last("Bearing temperature")[0], 10), last("Rotor speed")[0]
    check(f"an object of several values: one reading per field (temp {temp and temp['v']}, rpm {rpm and rpm['v']})", temp and temp["v"] == 61.5 and rpm and rpm["v"] == 14.2)
    unknown = wait_for(lambda: [u for u in oapi("GET", f"/orgs/{ORG}/sensor-sources/unknown")[1].get("sources", []) if u["source"].startswith(RUN)], 10)
    check(f"an unknown topic counted, as from MQTT ({[(u['source'], u['via']) for u in unknown or []]})",
          unknown and unknown[0]["source"] == f"{RUN}/wtg02/gbx/vib" and unknown[0]["via"] == "mqtt" and not any(u["source"] == f"{RUN}/wtg01/mb/state" for u in unknown))

    print("An alarm from MQTT")
    plant.publish(f"{RUN}/wtg01/gbx/vib", {"v": 14.8})
    got = receiver.wait("sensor.alarm", lambda e: e["data"]["sensor"]["source"] == f"{RUN}/wtg01/gbx/vib")
    check(f"past its limit: the webhook endpoint gets sensor.alarm with the topic ({got and got[0]['data']['alarm']['peak']})",
          got and got[0]["data"]["alarm"]["level"] == "alarm" and got[0]["data"]["alarm"]["peak"] == 14.8 and not receiver.bad)
    st = wait_for(lambda: (status().get("messages") or 0) >= 6 and status(), 40, 2)
    check(f"its status: messages, readings, topics ({st and st.get('messages')} messages, {st and st.get('readings')} readings, {st and len(st.get('topics', []))} topics)",
          st and st["readings"] >= 7 and any(t["topic"] == f"{RUN}/wtg01/mb" for t in st.get("topics", [])))

    print("In the app")
    with sync_playwright() as pw:
        br = pw.chromium.launch()
        ctx, page, errors = open_signed_in(br, "tester@example.com", "/dashboard/admin/sensor-feeds#mqtt", wait_ms=3000, viewport={"width": 1400, "height": 1100})
        card = page.locator("#mqtt")
        card.locator("[data-part=mqtt-status][data-connected=true]").wait_for(timeout=30000)
        check(f"MQTT: connected, the topics arriving ({card.locator('[data-part=mqtt-status]').inner_text()[:70]!r})",
              card.locator("[data-part=mqtt-topics] tr").count() >= 3 and card.locator("[data-field=mqtt-url]").input_value() == BROKER["url"])
        card.locator("[data-act=mqtt-test]").click()
        card.locator("[data-part=mqtt-tested]").wait_for(timeout=30000)
        check(f"Test from the page ({card.locator('[data-part=mqtt-tested]').inner_text()[:80]!r})", f"{RUN}/wtg01/gbx/oil" in card.locator("[data-part=mqtt-tested]").inner_text())
        card.scroll_into_view_if_needed(); page.screenshot(path="/out/mqtt-admin.png", full_page=False)
        check(f"no page errors ({errors[:2]})", not errors)
        br.close()

    print("A wrong password, then removed")
    oapi("PUT", f"/orgs/{ORG}/mqtt", {"password": "wrong-now"})
    st = wait_for(lambda: (not status().get("connected")) and status().get("lastError") and status(), 75, 2)
    check(f"the status says why ({st and st.get('lastError')})", st and "authori" in st["lastError"].lower())
    s, b = oapi("DELETE", f"/orgs/{ORG}/mqtt")
    v = oapi("GET", f"/orgs/{ORG}/mqtt")[1]
    check(f"removed: forgotten ({s}; {v.get('mqtt')}, status {v.get('status')})", s == 200 and v.get("mqtt") is None and v.get("status") is None)
    audit = DB.execute("select count(*) from audit_log where action = 'integration.mqtt' and at > now() - interval '10 minutes'").fetchone()[0]
    check(f"its changes in the audit log ({audit})", audit >= 3)
finally:
    plant.clear(f"{RUN}/wtg01/gbx/oil")
    plant.stop(); receiver.stop()
    DB.execute("update records set data = jsonb_set(data, '{mqttIntake}', %s::jsonb) where kind = 'organisations' and id = %s", (json.dumps(saved), ORG))
    DB.execute("delete from mqtt_status where org = %s", (ORG,)) if not saved else None
    api(owner, "PUT", "/operator/edition", {"level": tier_before})
    if made["hook"]:
        api(owner, "DELETE", f"/webhooks/{made['hook']}")
    for sid in made["sensors"].values():
        DB.execute("delete from sensor_raw where sensor = %s", (sid,)); DB.execute("delete from sensor_hours where sensor = %s", (sid,))
    DB.execute("delete from records where kind in ('sensors', 'sensor_alarms') and data->>'assetId' = %s", (ASSET,))
    DB.execute("delete from records where kind = 'notifications' and data->'link'->>'assetId' = %s", (ASSET,))
    DB.execute("delete from records where id = %s", (ASSET,)); DB.execute("delete from record_changes where id = %s", (ASSET,))
    DB.execute("delete from sensor_unknown_sources where source like %s", (f"{RUN}/%",))

print(f"{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if results and all(results) else "FAIL")
sys.exit(0 if all(results) else 1)
