"""Operating states and alarm logs (integrations plan I4; functions/src/environment/operations.ts, api/operations.ts;
edge connectors' state and alarm modes; docs/OPERATIONS.md), end to end with made-up outside systems (stubs.py):

  Through the API, a made-up SCADA system (a service account) sends two months of a turbine's states, the later half
  first, and its alarm log:
    - the periods closed in time order; hours per category and availability as the schedule says; alarms raised and
      cleared by their ids, sent twice and kept once; an unknown source listed;
    - a finding on blade A: the alarms on blade A's pitch system (below it), not the generator's, since the inspection
      before, and the time in fault
  Through a real gateway: PI digital states as operating states, PI Event Frames as an alarm log (one open, then
  closed), and an Ignition Alarm Journal
  In the app: the asset's Operations panel; the channels in Details.

Run by:  dev/smoke/edge_run.sh edge_operations_smoke
"""
import json, sys, time
from datetime import datetime, timedelta, timezone
sys.path.insert(0, "/smoke")
import psycopg
from playwright.sync_api import sync_playwright
from stack import PEOPLE, api, open_signed_in, sign_in
from stubs import FlakyLink, IgnitionHistorianStub, PiWebApiStub, ServiceAccount, wait_for

PG = "postgresql://deepdive:local-dev-password@localhost:5434/deepdive"
DB = psycopg.connect(PG, autocommit=True)
ORG, A = "example.com", PEOPLE["tester@example.com"]
RUN = f"op{int(time.time()) % 100000}"
T1, T2 = f"{RUN}-wtg1", f"{RUN}-wtg2"
results, made = [], {"gateway": None, "accounts": []}
put = lambda kind, id, data: DB.execute("insert into records (kind, id, data) values (%s, %s, %s) on conflict (kind, id) do update set data = excluded.data", (kind, id, json.dumps(data)))
NOW = datetime.now(timezone.utc).replace(minute=0, second=0, microsecond=0)


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}", flush=True)


def call(method, path, body=None):
    global owner
    for _ in range(10):
        st, b = api(owner, method, path, body)
        if st == 401:
            owner = sign_in("tester@example.com"); continue
        if st != 429:
            return st, b
        time.sleep(6)
    return st, b


def iso(d):
    return d.strftime("%Y-%m-%dT%H:%M:%SZ")


owner = sign_in("tester@example.com")
tier_before = call("GET", "/operator/rate-limits")[1].get("tier", "professional")
link = FlakyLink(8795)
pi = ign = None
try:
    for t in (T1, T2):
        put("assets", t, {"assetName": f"Ops turbine {t[-4:]} {RUN}", "domain": ORG, "siteId": "demo-site-1", "assetClass": "wind-turbine", "users": [A], "createdBy": A, "deleted": False})
    tag = lambda i, name, parent=None: put("asset_tags", f"{T1}-{i}", {"assetId": T1, "name": name, "parentId": f"{T1}-{parent}" if parent else None, "domain": ORG, "deleted": False})
    tag("rotor", "Rotor"); tag("bladeA", "Blade A", "rotor"); tag("pitchA", "Pitch system A", "bladeA"); tag("bladeB", "Blade B", "rotor"); tag("pitchB", "Pitch system B", "bladeB")
    tag("nacelle", "Nacelle"); tag("gen", "Generator", "nacelle")

    print("Channels")
    s, st = call("POST", f"/assets/{T1}/channels", {"name": "Turbine state", "kind": "state", "source": f"{RUN}.STATE",
                 "codesCsv": "code,label,category\n1,Production,running\n2,Standby,stopped\n5,Fault,fault\n7,Curtailed,curtailed\n9,Service,maintenance"})
    s2, al = call("POST", f"/assets/{T1}/channels", {"name": "Controller alarms", "kind": "alarms", "source": f"{RUN}.ALARMS",
                  "codesCsv": "code,label,severity,tag\nPITCH_A_03,Pitch A converter fault,fault,Pitch system A\nPITCH_B_03,Pitch B converter fault,fault,Pitch system B\nGEN_T,Generator over temperature,warning,Generator"})
    check(f"a state channel and an alarm log with their codes ({s}, {s2}; PITCH_A_03 at {al.get('channel', {}).get('codes', {}).get('PITCH_A_03', {}).get('tagId')})",
          s == 201 and s2 == 201 and al["channel"]["codes"]["PITCH_A_03"]["tagId"] == f"{T1}-pitchA")
    s, b = call("POST", f"/assets/{T1}/channels", {"name": "x", "kind": "state", "source": f"{RUN}.STATE"})
    check(f"a source used twice refused ({s})", s == 409)

    print("A SCADA system sends two months")
    sa = ServiceAccount(lambda m, p, b=None: call(m, p, b), ORG, f"SCADA {RUN}", f"{ORG}--inspector", scopes=["write:sensors", "read:sensors"])
    made["accounts"].append(sa)
    start = NOW - timedelta(days=60)
    schedule = []                                                # every day: 20 h production, 2 h standby, 1 h fault, 1 h curtailed
    for d in range(60):
        day = start + timedelta(days=d)
        for h, code in ((0, "1"), (20, "2"), (22, "5"), (23, "7")):
            schedule.append((day + timedelta(hours=h), code))
    events = [{"source": f"{RUN}.STATE", "t": iso(t), "code": c} for t, c in schedule]
    later, earlier = events[len(events) // 2:], events[:len(events) // 2]
    r1 = sa.client.request("POST", f"/orgs/{ORG}/ot-events", json={"events": later})
    r2 = sa.client.request("POST", f"/orgs/{ORG}/ot-events", json={"events": earlier + [{"source": "NOT.A.CHANNEL", "t": iso(NOW), "code": "x"}]})
    alarms = []
    for d in range(0, 60, 3):                                    # PITCH_A_03 every 3 days, 30 min; GEN_T every 5 days
        t = start + timedelta(days=d, hours=22)
        alarms += [{"source": f"{RUN}.ALARMS", "t": iso(t), "code": "PITCH_A_03", "id": f"a{d}"}, {"source": f"{RUN}.ALARMS", "t": iso(t + timedelta(minutes=30)), "id": f"a{d}", "cleared": True}]
        if d % 5 == 0:
            alarms.append({"source": f"{RUN}.ALARMS", "t": iso(t + timedelta(hours=1)), "code": "GEN_T", "id": f"g{d}", "end": iso(t + timedelta(hours=2))})
    r3 = sa.client.request("POST", f"/orgs/{ORG}/ot-events", json={"events": alarms})
    r4 = sa.client.request("POST", f"/orgs/{ORG}/ot-events", json={"events": alarms})
    check(f"states, the later half first; alarms raised and cleared; sent twice kept once ({r1['states'] + r2['states']} states; alarms {r3['raised']} raised {r3['cleared']} cleared, again {r4['raised']} raised; unknown {r2['unknown']})",
          r1["states"] + r2["states"] == len(events) and r3["raised"] == 24 and r3["cleared"] == 24 and r4["raised"] == 0 and r2["unknown"] == [{"source": "NOT.A.CHANNEL", "events": 1}])

    frm = NOW - timedelta(days=30)
    s, ops = call("GET", f"/assets/{T1}/operations?from={iso(frm)}&to={iso(NOW)}")
    want = {"running": 600.0, "stopped": 60.0, "fault": 30.0, "curtailed": 30.0}
    check(f"hours per category over 30 days, the periods closed in time order ({ops.get('hours')}), availability {ops.get('availability')} %",
          s == 200 and ops["hours"] == want and ops["availability"] == round((1 - 90 / 720) * 100, 1))
    top = {a["code"]: a["count"] for a in ops.get("topAlarms", [])}
    check(f"its alarms ({top})", top.get("PITCH_A_03") == 10 and top.get("GEN_T") == 2)

    print("Beside a finding")
    before, found = (NOW - timedelta(days=40)).strftime("%Y-%m-%d"), (NOW - timedelta(days=1)).strftime("%Y-%m-%d")
    put("projects", f"{RUN}-insp1", {"name": f"Spring {RUN}", "assetId": T1, "domain": ORG, "inspectionDate": before, "people": {A: {"role": "owner"}}, "deleted": False})
    put("projects", f"{RUN}-insp2", {"name": f"Autumn {RUN}", "assetId": T1, "domain": ORG, "inspectionDate": found, "people": {A: {"role": "owner"}}, "deleted": False})
    put("findings", f"{RUN}-f1", {"projectId": f"{RUN}-insp2", "assetId": T1, "domain": ORG, "defectClass": "Leading edge erosion", "severity": 3, "assetTagIds": [f"{T1}-bladeA"],
                                  "reviewStatus": "checked", "deleted": False})
    s, fo = call("GET", f"/findings/{RUN}-f1/operations")
    codes = {a["code"]: a["count"] for a in fo.get("topAlarms", [])}
    check(f"a blade A finding: its pitch system's alarms since the inspection before, not the generator's ({s}; since {fo.get('since', {}).get('date')}; {codes}; fault {fo.get('hours', {}).get('fault')} h)",
          s == 200 and fo["since"]["date"] == before and set(codes) == {"PITCH_A_03"} and codes["PITCH_A_03"] in (13, 14) and 38 <= fo["hours"]["fault"] <= 40)

    print("Through a gateway")
    pi = PiWebApiStub(8796, {r"\\PISRV\WTG02.STATE": lambda i: [1, 1, 1, 5, 2][i % 5]}, digital={r"\\PISRV\WTG02.STATE": ["", "Production", "Standby", "", "", "Fault"]},
                      databases=[r"\\AFSRV\Wind"], hours=1, step=30)
    pi.frames += [{"id": "EF-1", "name": "Pitch fault WTG02", "template": "PitchFault", "element": "WTG02", "start": datetime.now(timezone.utc) - timedelta(minutes=50), "end": datetime.now(timezone.utc) - timedelta(minutes=45), "severity": "Major"},
                  {"id": "EF-2", "name": "Yaw misalignment WTG02", "template": "YawMisalign", "element": "WTG02", "start": datetime.now(timezone.utc) - timedelta(minutes=5), "end": None, "severity": "Warning"},
                  {"id": "EF-3", "name": "Pitch fault WTG09", "template": "PitchFault", "element": "WTG09", "start": datetime.now(timezone.utc) - timedelta(minutes=40), "end": None, "severity": "Major"}]
    ign = IgnitionHistorianStub(PG, {"wtg02/dummy": lambda i: i}, hours=1, step=60)
    now = datetime.now(timezone.utc)
    ign.alarm("ev-1", "prov:default:/tag:wtg02/gearbox/oil:/alm:High", "Gearbox oil temperature high", 3, 0, now - timedelta(minutes=30))
    ign.alarm("ev-1", "prov:default:/tag:wtg02/gearbox/oil:/alm:High", "Gearbox oil temperature high", 3, 2, now - timedelta(minutes=29))
    ign.alarm("ev-1", "prov:default:/tag:wtg02/gearbox/oil:/alm:High", "Gearbox oil temperature high", 3, 1, now - timedelta(minutes=20))
    ign.alarm("ev-2", "prov:default:/tag:wtg05/gen:/alm:Hi", "Another turbine's", 4, 0, now - timedelta(minutes=10))
    for name, kind, src in (("PI state", "state", f"{RUN}.PI.STATE"), ("PI events", "alarms", f"{RUN}.PI.EF"), ("Ignition alarms", "alarms", f"{RUN}.IGN.ALM")):
        call("POST", f"/assets/{T2}/channels", {"name": name, "kind": kind, "source": src})
    call("PUT", "/operator/edition", {"level": "enterprise"})
    s, b = call("POST", f"/orgs/{ORG}/gateways", {"name": f"Ops {RUN}"})
    made["gateway"] = b["gateway"]["id"]
    with open("/edge/secrets.json", "w") as f:
        json.dump({"pi": {"username": "pi-reader", "password": "made-up-pi-pass"}, "ignition": {"password": IgnitionHistorianStub.PASSWORD}}, f)
    with open("/edge/enrol-code", "w") as f:
        f.write(b["enrolment"]["code"])
    call("PUT", f"/gateways/{made['gateway']}", {"connectors": [
        {"id": "pi", "kind": "pi-web-api", "settings": {"url": "http://localhost:8796/piwebapi", "backfillHours": 1}, "points": [
            {"source": f"{RUN}.PI.STATE", "address": r"\\PISRV\WTG02.STATE", "every": 5, "options": {"as": "state"}},
            {"source": f"{RUN}.PI.EF", "address": r"\\AFSRV\Wind", "every": 5, "options": {"as": "alarms", "element": "WTG02*"}}]},
        {"id": "ignition", "kind": "ignition", "settings": {"database": "postgres", "host": "localhost", "port": 5434, "name": IgnitionHistorianStub.DB, "user": IgnitionHistorianStub.USER, "backfillHours": 1},
         "points": [{"source": f"{RUN}.IGN.ALM", "address": "prov:default:/tag:wtg02/", "every": 5, "options": {"as": "alarms"}}]}]})
    got = wait_for(lambda: (lambda o: o if o.get("states") and len(o.get("alarms", [])) >= 3 else None)(call("GET", f"/assets/{T2}/operations?from={iso(NOW - timedelta(hours=2))}")[1]), 150, 5)
    o = call("GET", f"/assets/{T2}/operations?from={iso(NOW - timedelta(hours=2))}")[1]
    print("    stored:", DB.execute("select kind, count(*), min(started_at), max(started_at) from ot_events where asset = %s group by kind", (T2,)).fetchall(),
          "| answer:", len(o.get("states", [])), "states,", [a["code"] for a in o.get("alarms", [])], o.get("from"), o.get("to"))
    cats = sorted({p["category"] for p in (got or {}).get("states", [])})
    check(f"PI digital states as operating states (categories {cats}, guessed from their names)", got and set(cats) >= {"running", "fault", "stopped"})
    al2 = {a["code"]: a for a in (got or {}).get("alarms", [])}
    check(f"PI Event Frames as alarms, this turbine's only ({sorted(al2)}; PitchFault ended {al2.get('PitchFault', {}).get('to') is not None}, YawMisalign open {al2.get('YawMisalign', {}).get('to') is None})",
          set(al2) >= {"PitchFault", "YawMisalign"} and al2["PitchFault"]["to"] and al2["YawMisalign"]["to"] is None and al2["PitchFault"]["severity"] == "fault")
    ig = al2.get("Gearbox oil temperature high", {})
    check(f"the Ignition Alarm Journal: raised and cleared, acknowledgements and other turbines left out ({ig.get('from')} – {ig.get('to')}; {ig.get('severity')})",
          ig and ig["to"] and ig["severity"] == "fault" and "Another turbine's" not in al2)
    pi.frames[1]["end"] = datetime.now(timezone.utc)
    closed = wait_for(lambda: next((a for a in call("GET", f"/assets/{T2}/operations?from={iso(NOW - timedelta(hours=2))}")[1].get("alarms", []) if a["code"] == "YawMisalign" and a["to"]), None), 60, 5)
    check(f"an open Event Frame read again until it closes ({closed and closed['to']})", closed)

    print("In the app")
    with sync_playwright() as pw:
        br = pw.chromium.launch()
        ctx, page, errors = open_signed_in(br, "tester@example.com", f"/dashboard/assets/{T1}", wait_ms=4000, viewport={"width": 1400, "height": 1100})
        panel = page.locator("[data-part=operations]").first
        panel.wait_for(timeout=30000)
        panel.locator("[data-part=availability]").wait_for(timeout=20000)
        panel.scroll_into_view_if_needed()
        page.screenshot(path="/out/operations-overview.png", full_page=False)
        check(f"Overview › Operations: the state band, availability, alarms ({panel.locator('[data-part=availability]').inner_text()}; {panel.locator('[data-part=alarms] tr').count() - 1} alarm codes)",
              panel.locator("svg[data-band] rect").count() > 20 and panel.locator("[data-part=alarms] [data-code=PITCH_A_03]").count() == 1)
        page.goto(f"http://localhost:4200/dashboard/assets/{T1}/details#operations")
        page.locator("[data-part=channels] [data-channel]").first.wait_for(timeout=30000)
        check(f"Details: its channels ({page.locator('[data-part=channels] [data-channel]').count()})", page.locator("[data-part=channels] [data-channel]").count() == 2)
        check(f"no page errors ({errors[:2]})", not errors)
        br.close()
finally:
    for x in (pi, ign, link):
        try:
            x and x.stop()
        except Exception:
            pass
    if made["gateway"]:
        call("DELETE", f"/gateways/{made['gateway']}")
    for a in made["accounts"]:
        a.remove()
    call("PUT", "/operator/edition", {"level": tier_before})
    DB.execute("delete from ot_events where asset in (%s, %s)", (T1, T2))
    DB.execute("delete from records where kind in ('ot_channels', 'asset_tags') and data->>'assetId' in (%s, %s)", (T1, T2))
    for i in (T1, T2, f"{RUN}-insp1", f"{RUN}-insp2", f"{RUN}-f1"):
        DB.execute("delete from records where id = %s", (i,)); DB.execute("delete from record_changes where id = %s", (i,))
    DB.execute("delete from sensor_unknown_sources where source = 'NOT.A.CHANNEL'")

print(f"{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if results and all(results) else "FAIL")
sys.exit(0 if all(results) else 1)
