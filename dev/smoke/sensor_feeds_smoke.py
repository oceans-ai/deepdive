"""Many sensors at once and mapping templates (integrations plan I3; functions/src/environment/sensor-feeds.ts,
api/sensor-feeds.ts; docs/SENSOR-FEEDS.md), end to end with made-up outside systems (stubs.py):

  - a template for a made-up turbine model (a CSV), applied to three made-up turbines: all checked first (a missing tag
    stops it all), then made; again: nothing to do; changed: the fleet follows;
  - a historian bridge (a service account, through the Python client) sends three turbines' tags in one call, with one
    tag no sensor has: kept, the unknown tag counted and listed; a reporting system reads the values back the same;
  - the template's limits raise an alarm, which a customer's webhook endpoint receives with its source tag;
  - a service account on one turbine only is refused the others'; Community refused the call (edition);
  - in the app: Admin › Sensors and data feeds: the unknown tag, the template, applying it to a fourth turbine.

Signs in as tester@example.com; puts the edition back and removes what it made:

    docker run --rm --network host --ipc=host -e RECEIVER_HOST=$(docker inspect deepdive-dev-jobs-1 -f '{{range .NetworkSettings.Networks}}{{.Gateway}}{{end}}') \\
      -v "$PWD/dev/smoke:/smoke:ro" -v "$PWD/sdk:/sdk:ro" -v $HOME/bakeoff-data/shots/api:/out mcr.microsoft.com/playwright/python:v1.49.0-noble \\
      bash -c "pip install -q playwright==1.49.0 requests 'psycopg[binary]==3.2.3' && python /smoke/sensor_feeds_smoke.py"
"""
import json, sys, time
from datetime import datetime, timedelta, timezone
sys.path.insert(0, "/smoke")
import psycopg
from playwright.sync_api import sync_playwright
from stack import PEOPLE, api, open_signed_in, sign_in
from stubs import HistorianBridge, ScadaReader, ServiceAccount, WebhookReceiver, wait_for

DB = psycopg.connect("postgresql://deepdive:local-dev-password@localhost:5434/deepdive", autocommit=True)
ORG, A = "example.com", PEOPLE["tester@example.com"]
RUN = f"sf{int(time.time()) % 100000}"
TURBINES = [f"{RUN}-wtg{i}" for i in range(1, 5)]
CODE = {t: f"{RUN.upper()}-WTG0{i}" for i, t in enumerate(TURBINES, 1)}
results, made = [], {"hook": None, "accounts": [], "templates": []}
put = lambda kind, id, data: DB.execute("insert into records (kind, id, data) values (%s, %s, %s) on conflict (kind, id) do update set data = excluded.data", (kind, id, json.dumps(data)))
TEMPLATE = """name,source,measure,label,unit,factor,tag,high,highWarn
Gearbox vibration,{asset}.GBX.VIB_RMS,,Vibration (RMS),mm/s,,Gearbox,10,7
Main bearing temperature,{asset}.MB.TEMP,,Bearing temperature,°C,,Main bearing,90,80
Hub anemometer,{asset}.MET.WS,wind,,,0.27778,,,"""


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}", flush=True)


def at(seconds_ago):
    return (datetime.now(timezone.utc) - timedelta(seconds=seconds_ago)).strftime("%Y-%m-%dT%H:%M:%SZ")


def sensors_of(asset):
    return {s["name"]: s for s in api(owner, "GET", f"/assets/{asset}/sensors")[1].get("sensors", [])}


owner = sign_in("tester@example.com")
oapi = lambda m, p, b=None: api(owner, m, p, b)
tier_before = oapi("GET", "/operator/rate-limits")[1].get("tier", "professional")
receiver = WebhookReceiver(8792)
try:
    for i, t in enumerate(TURBINES, 1):
        put("assets", t, {"assetName": f"Feed turbine {RUN} {i}", "domain": ORG, "siteId": "demo-site-1", "assetClass": "wind-turbine", "users": [A], "createdBy": A, "deleted": False})
        for part in (["Gearbox", "Main bearing"] if i != 3 else ["Gearbox"]):
            put("asset_tags", f"{t}-{part[:2].lower()}", {"assetId": t, "name": part, "domain": ORG, "deleted": False})

    print("A template for the fleet")
    s, d = oapi("POST", f"/orgs/{ORG}/sensor-templates", {"name": f"Made-up 3 MW turbine {RUN}", "assetClass": "wind-turbine", "model": "MU-3000", "csv": TEMPLATE})
    tpl = d.get("template", {}); made["templates"].append(tpl.get("id"))
    rows = {r["name"]: r for r in tpl.get("sensors", [])}
    check(f"made from a CSV ({s}; {len(rows)} sensors; vibration limits {rows.get('Gearbox vibration', {}).get('limits')}, anemometer factor {rows.get('Hub anemometer', {}).get('factor')})",
          s == 201 and len(rows) == 3 and rows["Gearbox vibration"]["limits"] == {"high": 10, "highWarn": 7} and rows["Hub anemometer"]["factor"] == 0.27778)
    s, bad = oapi("POST", f"/orgs/{ORG}/sensor-templates", {"name": "x", "csv": "name,source,label,unit\nA,{asset}.X,a,b\nA,{asset}.Y,a,b"})
    check(f"a name twice refused ({s}: {bad.get('message', '')[:50]})", s == 400 and "twice" in bad.get("message", ""))
    three = [{"assetId": t, "code": CODE[t]} for t in TURBINES[:3]]
    s, dry = oapi("POST", f"/sensor-templates/{tpl['id']}/apply", {"assets": three, "dryRun": True})
    check(f"preview: what it would make, and the missing tag ({dry.get('would')}; {dry.get('errors', [])[:1]})",
          s == 200 and dry["would"]["make"] == 8 and any("Main bearing" in e for e in dry.get("errors", [])))
    s, refused = oapi("POST", f"/sensor-templates/{tpl['id']}/apply", {"assets": three})
    check(f"applied with a problem: nothing made ({s}; {refused.get('message')}; sensors {len(sensors_of(TURBINES[0]))})", s == 400 and not sensors_of(TURBINES[0]))
    put("asset_tags", f"{TURBINES[2]}-ma", {"assetId": TURBINES[2], "name": "Main bearing", "domain": ORG, "deleted": False})
    s, done = oapi("POST", f"/sensor-templates/{tpl['id']}/apply", {"assets": three})
    sv = sensors_of(TURBINES[1])
    check(f"applied: 9 made ({s}, {done.get('made')}; turbine 2: {sorted(x['source'] for x in sv.values())})",
          s == 200 and done["made"] == 9 and sv["Gearbox vibration"]["source"] == f"{CODE[TURBINES[1]]}.GBX.VIB_RMS" and sv["Gearbox vibration"]["tagId"] == f"{TURBINES[1]}-ge")
    s, again = oapi("POST", f"/sensor-templates/{tpl['id']}/apply", {"assets": three})
    check(f"again: nothing to do ({again.get('made')} made, {again.get('changed')} changed)", again.get("made") == 0 and again.get("changed") == 0)
    oapi("PUT", f"/sensor-templates/{tpl['id']}", {"csv": TEMPLATE.replace("mm/s,,Gearbox,10,7", "mm/s,,Gearbox,12,8")})
    s, follow = oapi("POST", f"/sensor-templates/{tpl['id']}/apply", {"assets": three})
    check(f"changed: the fleet follows ({follow.get('changed')} changed; turbine 3 limits {sensors_of(TURBINES[2])['Gearbox vibration']['limits']})",
          follow.get("changed") == 3 and sensors_of(TURBINES[2])["Gearbox vibration"]["limits"] == {"high": 12, "highWarn": 8})

    print("The historian bridge")
    s, hook = oapi("POST", f"/orgs/{ORG}/webhooks", {"url": receiver.url, "events": ["sensor.alarm"]})
    made["hook"] = hook.get("id"); receiver.secret = hook.get("secret")
    bridge_sa = ServiceAccount(oapi, ORG, f"Historian bridge {RUN}", f"{ORG}--inspector", scopes=["write:sensors", "read:sensors"])
    made["accounts"].append(bridge_sa)
    bridge, reader = HistorianBridge(bridge_sa.client, ORG), ScadaReader(bridge_sa.client)
    export = {}
    for i, t in enumerate(TURBINES[:3], 1):
        c = CODE[t]
        export[f"{c}.GBX.VIB_RMS"] = [(at(3600 - k * 60), round(3 + (k % 7) * 0.3, 2)) for k in range(60)]
        export[f"{c}.MB.TEMP"] = [(at(3600 - k * 60), round(55 + k * 0.1, 2)) for k in range(60)]
        export[f"{c}.MET.WS"] = [(at(3600 - k * 60), 36.0) for k in range(60)]                 # km/h: 10 m/s
    export[f"{RUN.upper()}-WTG09.GBX.VIB_RMS"] = [(at(120), 2.0), (at(60), 2.1)]           # a turbine not set up yet
    out = bridge.push(export)
    check(f"one push, three turbines: {out.get('accepted')} kept, {out.get('sensors')} sensors, unknown {out.get('unknown')}",
          out.get("accepted") == 540 and out.get("sensors") == 9 and out.get("unknown") == {f"{RUN.upper()}-WTG09.GBX.VIB_RMS": 2})
    vib2 = sensors_of(TURBINES[1])["Gearbox vibration"]["id"]
    back = reader.values(vib2, at(3700), at(0))
    sent = {t: v for t, v in export[f"{CODE[TURBINES[1]]}.GBX.VIB_RMS"]}
    same = all(abs(back.get(datetime.strptime(t, "%Y-%m-%dT%H:%M:%SZ").strftime("%Y-%m-%dT%H:%M:%S.000Z"), -1) - v) < 1e-9 for t, v in sent.items())
    check(f"the reporting system reads them back the same ({len(back)} of {len(sent)})", len(back) == len(sent) and same)
    ws = sensors_of(TURBINES[0])["Hub anemometer"]
    check(f"the template's factor applied (km/h in, {ws.get('last', {}).get('v')} m/s kept)", abs(ws["last"]["v"] - 10.0) < 0.01)
    unknown = oapi("GET", f"/orgs/{ORG}/sensor-sources/unknown")[1].get("sources", [])
    check(f"the unknown tag listed for the administrator ({[(u['source'], u['readings']) for u in unknown if RUN.upper() in u['source']]})",
          any(u["source"] == f"{RUN.upper()}-WTG09.GBX.VIB_RMS" and u["readings"] == 2 for u in unknown))

    print("The template's limits")
    out = bridge.push({f"{CODE[TURBINES[1]]}.GBX.VIB_RMS": [(at(30), 13.1)]})
    got = receiver.wait("sensor.alarm", lambda e: e["data"]["sensor"]["source"] == f"{CODE[TURBINES[1]]}.GBX.VIB_RMS")
    check(f"past 12: an alarm, received by the webhook with its source tag ({out.get('accepted')}; {got and got[0]['data']['alarm']['level']}, limit {got and got[0]['data']['alarm']['limit']})",
          got and got[0]["data"]["alarm"]["level"] == "alarm" and got[0]["data"]["alarm"]["limit"] == 12 and not receiver.bad)

    print("Who may send")
    one_sa = ServiceAccount(oapi, ORG, f"One turbine {RUN}", f"{ORG}--inspector", scope={"kind": "asset", "id": TURBINES[0]}, scopes=["write:sensors"])
    made["accounts"].append(one_sa)
    out = HistorianBridge(one_sa.client, ORG).push({f"{CODE[TURBINES[0]]}.MB.TEMP": [(at(20), 60.0)], f"{CODE[TURBINES[1]]}.MB.TEMP": [(at(20), 60.0)]})
    check(f"a service account on one turbine: the other's refused ({out.get('accepted')} kept; refused {[r['source'] for r in out.get('refused', [])]})",
          out.get("accepted") == 1 and [r["source"] for r in out.get("refused", [])] == [f"{CODE[TURBINES[1]]}.MB.TEMP"])
    oapi("PUT", "/operator/edition", {"level": "community"})
    time.sleep(1)
    out = bridge.push({f"{CODE[TURBINES[0]]}.MB.TEMP": [(at(10), 60.0)]})
    oapi("PUT", "/operator/edition", {"level": tier_before})
    check(f"Community: not this call ({out})", out.get("status") == 403 and out.get("code") == "edition")

    print("In the app")
    for part in ("Gearbox", "Main bearing"):
        put("asset_tags", f"{TURBINES[3]}-{part[:2].lower()}", {"assetId": TURBINES[3], "name": part, "domain": ORG, "deleted": False})
    with sync_playwright() as pw:
        br = pw.chromium.launch()
        ctx, page, errors = open_signed_in(br, "tester@example.com", "/dashboard/admin/sensor-feeds", wait_ms=3000, viewport={"width": 1400, "height": 1100})
        page.locator(f"[data-part=unknown] [data-source='{RUN.upper()}-WTG09.GBX.VIB_RMS']").wait_for(timeout=30000)
        check("the unknown tag shown", True)
        page.locator("[data-tab=templates]").click(); page.wait_for_timeout(800)          # the page's tabs (shared/section-tabs)
        card = page.locator(f"[data-template='{tpl['id']}']")
        check(f"the template ({card.inner_text()[:80]!r})", "3 sensors" in card.inner_text() and "on 3 assets" in card.inner_text())
        card.locator("[data-act=tpl-apply]").click()
        row = card.locator(f"[data-asset='{TURBINES[3]}']")
        row.wait_for(timeout=10000)
        row.locator("input[type=checkbox]").check()
        row.locator("[data-field=asset-code]").fill(CODE[TURBINES[3]])
        for t in TURBINES[:3]:
            card.locator(f"[data-asset='{t}'] input[type=checkbox]").uncheck()
        card.locator("[data-act=tpl-preview]").click()
        card.locator(f"[data-plan-asset='{TURBINES[3]}']").wait_for(timeout=15000)
        page.screenshot(path="/out/sensor-feeds-admin.png", full_page=True)
        card.locator("[data-act=tpl-do]").click()
        ok = wait_for(lambda: len(sensors_of(TURBINES[3])) == 3, 15)
        check(f"applied to a fourth turbine from the page ({sorted(x['source'] for x in sensors_of(TURBINES[3]).values())})",
              ok and sensors_of(TURBINES[3])["Gearbox vibration"]["source"] == f"{CODE[TURBINES[3]]}.GBX.VIB_RMS")
        check(f"no page errors ({errors[:2]})", not errors)
        br.close()
finally:
    receiver.stop()
    api(owner, "PUT", "/operator/edition", {"level": tier_before})
    if made["hook"]:
        api(owner, "DELETE", f"/webhooks/{made['hook']}")
    for sa in made["accounts"]:
        sa.remove()
    for t in TURBINES:
        for (sid,) in DB.execute("select id from records where kind = 'sensors' and data->>'assetId' = %s", (t,)).fetchall():
            DB.execute("delete from sensor_raw where sensor = %s", (sid,)); DB.execute("delete from sensor_hours where sensor = %s", (sid,))
        DB.execute("delete from records where kind in ('sensors', 'sensor_alarms', 'asset_tags') and data->>'assetId' = %s", (t,))
        DB.execute("delete from records where kind = 'notifications' and data->'link'->>'assetId' = %s", (t,))
        DB.execute("delete from records where id = %s", (t,))
        DB.execute("delete from record_changes where id = %s or id like %s", (t, f"{t}-%"))
    for i in made["templates"]:
        if i:
            DB.execute("delete from records where kind = 'sensor_templates' and id = %s", (i,))
    DB.execute("delete from sensor_unknown_sources where source like %s", (f"{RUN.upper()}%",))

print(f"{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if results and all(results) else "FAIL")
sys.exit(0 if all(results) else 1)
