"""deepdive Edge: OPC UA and Sparkplug B (integrations plan I4; edge/src/connectors/opcua.js, mqtt.js, edge/src/sparkplug.js;
docs/EDGE.md), with a real gateway container and made-up plant systems (stubs.py):

  OPC UA   a made-up server (asyncua, keeping history) behind a cable that can be cut (TcpCut):
           - values through a subscription, exactly as written, Bad status left out; an unknown node reported;
           - the cable cut for 30 s: the gateway reconnects and reads the gap from the server's history: no hole
  Sparkplug a made-up edge node and device publishing to the stand-in plant broker (customer-mqtt), encoded with
           pysparkplug (Apache-2.0), read by the gateway's own decoder:
           - births name the metrics, data by alias decoded (Double, Int32, a negative Int16, a large Int64, a device's Float);
           - a metric with no point sent anyway (everyMetric) and listed on the platform as an unmapped source tag;
           - data from a node never born: waiting; a death: offline, both in the gateway's state

Run by:  EDGE_PIP="paho-mqtt asyncua pysparkplug" dev/smoke/edge_run.sh edge_opcua_sparkplug_smoke
"""
import json, sys, threading, time
from datetime import datetime, timedelta, timezone
sys.path.insert(0, "/smoke")
import psycopg
from playwright.sync_api import sync_playwright
from stack import PEOPLE, api, open_signed_in, sign_in
from stubs import FlakyLink, OpcUaServerStub, SparkplugNode, TcpCut, wait_for

DB = psycopg.connect("postgresql://deepdive:local-dev-password@localhost:5434/deepdive", autocommit=True)
ORG, A = "example.com", PEOPLE["tester@example.com"]
RUN = f"eo{int(time.time()) % 100000}"
ASSET, GROUP = f"{RUN}-asset", f"Plant-{RUN}"
results, made = [], {"gateway": None, "sensors": []}
put = lambda kind, id, data: DB.execute("insert into records (kind, id, data) values (%s, %s, %s) on conflict (kind, id) do update set data = excluded.data", (kind, id, json.dumps(data)))
OPC = {"Vibration": ("double", lambda i: round(3 + (i % 10) * 0.1, 3)), "Counter": ("int", lambda i: i)}
SPB = [("Gearbox/Vibration", 1, "DOUBLE", 4.25), ("Counter", 2, "INT32", 1), ("Pitch/Offset", 3, "INT16", -5), ("Energy", 4, "INT64", 2 ** 40 + 7), ("Running", 5, "BOOLEAN", True)]


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}", flush=True)


def call(method, path, body=None):
    global owner
    for _ in range(10):
        st, b = api(owner, method, path, body)
        if st == 401:
            owner = sign_in("tester@example.com"); continue            # a long check outlives a sign-in
        if st != 429:
            return st, b
        time.sleep(6)
    return st, b


def iso(d):
    return d.strftime("%Y-%m-%dT%H:%M:%SZ")


def points(key, start, end):
    st, r = call("GET", f"/sensors/{ids[key]}/readings?from={iso(start)}&to={iso(end)}&resolution=raw")
    return [(datetime.fromisoformat(p[0].replace("Z", "+00:00")), p[1]) for p in r.get("points", [])]


def connector(cid):
    g = next((g for g in call("GET", f"/orgs/{ORG}/gateways")[1].get("gateways", []) if g["id"] == made["gateway"]), {})
    return next((c for c in (g.get("status") or {}).get("connectors", []) if c["id"] == cid), None), g


owner = sign_in("tester@example.com")
tier_before = call("GET", "/operator/rate-limits")[1].get("tier", "professional")
link = FlakyLink(8795)
server = OpcUaServerStub(4841, OPC, step=1.0, bad_every=6)
cable = TcpCut(4842, 4841)
node = SparkplugNode(GROUP, "WTG01-RTU")
stray = SparkplugNode(GROUP, "WTG02-RTU")
running = {"on": True}
try:
    put("assets", ASSET, {"assetName": f"OT turbine {RUN}", "domain": ORG, "siteId": "demo-site-1", "assetClass": "wind-turbine", "users": [A], "createdBy": A, "deleted": False})
    srcs = {"opc.vib": "ns=2;s=Vibration", "opc.count": "ns=2;s=Counter", "spb.vib": f"{GROUP}/WTG01-RTU:Gearbox/Vibration", "spb.count": f"{GROUP}/WTG01-RTU:Counter",
            "spb.pitch": f"{GROUP}/WTG01-RTU:Pitch/Offset", "spb.energy": f"{GROUP}/WTG01-RTU:Energy", "spb.power": f"{GROUP}/WTG01-RTU/Inverter1:Power"}
    ids = {k: call("POST", f"/assets/{ASSET}/sensors", {"name": k, "label": k, "unit": "x", "source": f"{RUN}.{k}"})[1]["sensor"]["id"] for k in srcs}
    made["sensors"] = list(ids.values())
    call("PUT", "/operator/edition", {"level": "enterprise"})
    s, b = call("POST", f"/orgs/{ORG}/gateways", {"name": f"OT {RUN}"})
    made["gateway"] = b["gateway"]["id"]
    with open("/edge/secrets.json", "w") as f:
        json.dump({"plant-mqtt": {"username": "plant", "password": "made-up-mqtt-pass"}}, f)
    with open("/edge/enrol-code", "w") as f:
        f.write(b["enrolment"]["code"])
    check("the gateway enrolled", wait_for(lambda: connector("x")[1].get("online"), 60, 2))
    call("PUT", f"/gateways/{made['gateway']}", {"connectors": [
        {"id": "plc", "kind": "opcua", "settings": {"endpoint": "opc.tcp://localhost:4842", "securityMode": "None", "securityPolicy": "None"},
         "points": [{"source": f"{RUN}.{k}", "address": a, "every": 1} for k, a in srcs.items() if k.startswith("opc")] + [{"source": f"{RUN}.nope", "address": "ns=2;s=NoSuchNode", "every": 1}]},
        {"id": "plant-mqtt", "kind": "mqtt", "settings": {"url": "mqtt://localhost:1884", "format": "sparkplugb", "groups": [GROUP], "everyMetric": True},
         "points": [{"source": f"{RUN}.{k}", "address": a, "every": 1} for k, a in srcs.items() if k.startswith("spb")]}]})
    started = datetime.now(timezone.utc)

    print("OPC UA")
    wait_for(lambda: len(points("opc.count", started - timedelta(minutes=1), datetime.now(timezone.utc))) >= 10, 120, 3)
    got = points("opc.vib", started - timedelta(minutes=1), datetime.now(timezone.utc))
    first = got[0][0] if got else None
    end = datetime.now(timezone.utc) - timedelta(seconds=4)
    want = [(t.replace(microsecond=t.microsecond // 1000 * 1000), float(v)) for t, v, g in list(server.written["Vibration"]) if g and first and first <= t <= end]
    have = [(t, float(v)) for t, v in got if t <= end]
    check(f"values through a subscription, exactly as written, Bad left out ({len(have)} of {len(want)} good; {sum(1 for _, _, g in server.written['Vibration'] if not g)} bad written)",
          first and want == have and len(want) >= 8)
    c = wait_for(lambda: (lambda c: c if c and "NoSuchNode" in (c.get("error") or "") else None)(connector("plc")[0]), 45, 3)
    check(f"an unknown node reported, the others read ({c and (c.get('error') or '')[:80]})", c and "NoSuchNode" in (c.get("error") or "") and c.get("readings", 0) > 0)

    print("Sparkplug B")
    stray.data([("Counter", 2, "INT32", 9)])                                  # never born: names unknown
    node.birth(SPB)
    node.birth([("Power", 10, "FLOAT", 1234.5)], device="Inverter1")
    born_at = datetime.now(timezone.utc)

    def publish():
        i = 1
        time.sleep(1)                       # data a moment after the birth (one reading per sensor and moment)
        while running["on"]:
            i += 1
            node.data([("Gearbox/Vibration", 1, "DOUBLE", 4.0 + i / 100), ("Counter", 2, "INT32", i), ("Pitch/Offset", 3, "INT16", -5 - (i % 3)),
                       ("Energy", 4, "INT64", 2 ** 40 + 7 + i), ("Running", 5, "BOOLEAN", i % 2 == 0)])
            node.data([("Power", 10, "FLOAT", 1234.5 + i)], device="Inverter1")
            time.sleep(1)
    threading.Thread(target=publish, daemon=True).start()
    time.sleep(1)
    stray.data([("Counter", 2, "INT32", 10)])
    now = lambda: datetime.now(timezone.utc)
    wait_for(lambda: len(points("spb.count", started, now())) >= 8, 90, 3)
    vals = {k: [v for _, v in points(k, started, now())] for k in srcs if k.startswith("spb")}
    check(f"births name the metrics; data by alias decoded (vibration {vals['spb.vib'][:2]}, counter {vals['spb.count'][:3]}, pitch {sorted(set(vals['spb.pitch']))}, "
          f"energy {vals['spb.energy'][:1]}, device power {vals['spb.power'][:2]})",
          vals["spb.vib"][0] == 4.25 and vals["spb.count"][:2] == [1, 2] and set(vals["spb.pitch"]) <= {-5, -6, -7} and -5 in vals["spb.pitch"]
          and vals["spb.energy"][0] == 2 ** 40 + 7 and vals["spb.power"][0] == 1234.5)
    print(f"    born {born_at:%H:%M:%S.%f}; power {[(t.strftime('%H:%M:%S.%f'), v) for t, v in points('spb.power', started, now())][:3]}; vib {[(t.strftime('%H:%M:%S.%f'), v) for t, v in points('spb.vib', started, now())][:2]}")
    counts = vals["spb.count"]
    check(f"every message kept (counter {counts[0]} to {counts[-1]}, {len(counts)} readings)", counts == list(range(counts[0], counts[0] + len(counts))))
    unknown = wait_for(lambda: [u for u in call("GET", f"/orgs/{ORG}/sensor-sources/unknown")[1].get("sources", []) if u["source"].startswith(GROUP)], 30, 3)
    check(f"a metric with no point sent anyway, listed as an unmapped source tag ({[u['source'] for u in unknown or []]})",
          unknown and any(u["source"] == f"{GROUP}/WTG01-RTU:Running" for u in unknown))
    c = wait_for(lambda: (lambda c: c if c and "waiting" in (c.get("error") or "") else None)(connector("plant-mqtt")[0]), 40, 3)
    check(f"data from a node never born: waiting ({c and c.get('error')})", c)

    print("The cable to the OPC UA server cut")
    time.sleep(2)
    cut_at = datetime.now(timezone.utc)
    cable.cut()
    c = wait_for(lambda: (lambda c: c if c and not c.get("ok") else None)(connector("plc")[0]), 60, 3)
    check(f"the gateway says so ({c and (c.get('error') or '')[:60]})", c)
    time.sleep(max(0, 30 - (datetime.now(timezone.utc) - cut_at).total_seconds()))
    cable.mend()
    mended = datetime.now(timezone.utc)

    def whole():
        got = [v for t, v in points("opc.count", cut_at - timedelta(seconds=5), datetime.now(timezone.utc))]
        written = [v for t, v, g in server.written["Counter"] if g and cut_at <= t <= mended]
        return got and all(v in got for v in written) and got == sorted(got) and got
    got = wait_for(whole, 150, 5)
    holes = [b - a for a, b in zip(got, got[1:]) if b - a > 1] if got else None
    check(f"reconnected; the gap read from the server's history ({len(got or [])} counter readings around the 30 s cut; steps over 1: {holes})",
          got and not [h for h in holes if h > 1 and h != 2])  # Counter is good except every 6th write: a step of 2 there

    print("A death")
    running["on"] = False
    time.sleep(1.5)
    node.death()
    c = wait_for(lambda: (lambda c: c if c and "offline" in (c.get("error") or "") else None)(connector("plant-mqtt")[0]), 45, 3)
    check(f"the edge node offline in the gateway's state ({(c or connector('plant-mqtt')[0] or {}).get('error')})", c and f"{GROUP}/WTG01-RTU" in c["error"])

    print("In the app")
    with sync_playwright() as pw:
        br = pw.chromium.launch()
        ctx, page, errors = open_signed_in(br, "tester@example.com", "/dashboard/admin/sensor-feeds#gateways", wait_ms=3000, viewport={"width": 1400, "height": 900})
        row = page.locator(f"[data-gateway='{made['gateway']}']")
        row.wait_for(timeout=30000)
        row.scroll_into_view_if_needed()
        page.screenshot(path="/out/edge-opcua-sparkplug.png", full_page=False)
        check(f"the OPC UA and MQTT connectors shown ({row.locator('[data-connector]').count()})", row.locator("[data-connector=plc]").count() == 1 and row.locator("[data-connector=plant-mqtt]").count() == 1)
        check(f"no page errors ({errors[:2]})", not errors)
        br.close()
finally:
    running["on"] = False
    for x in (server, cable, node, stray, link):
        try:
            x.stop()
        except Exception:
            pass
    if made["gateway"]:
        call("DELETE", f"/gateways/{made['gateway']}")
    call("PUT", "/operator/edition", {"level": tier_before})
    for sid in made["sensors"]:
        DB.execute("delete from sensor_raw where sensor = %s", (sid,)); DB.execute("delete from sensor_hours where sensor = %s", (sid,))
    DB.execute("delete from records where kind in ('sensors', 'sensor_alarms') and data->>'assetId' = %s", (ASSET,))
    DB.execute("delete from records where id = %s", (ASSET,)); DB.execute("delete from record_changes where id = %s", (ASSET,))
    DB.execute("delete from sensor_unknown_sources where source like %s", (f"{GROUP}/%",))

print(f"{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if results and all(results) else "FAIL")
sys.exit(0 if all(results) else 1)
