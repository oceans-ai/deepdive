"""deepdive Edge historian connectors (integrations plan I4; edge/src/connectors: pi-web-api, canary, ignition;
docs/EDGE.md), with a real gateway container and made-up historians (stubs.py): a PI Web API, a Canary Views Web API and
an Ignition Tag Historian database, each with two hours of made-up history and a reading added as time passes.

  - the last hour read back (backfillHours), exactly the historian's good readings: bad quality left out, digital
    states as numbers, PI points and AF attributes, Canary's continuation pages, Ignition's monthly tables;
  - PI addresses looked up once, a group's points read in one call;
  - a wrong Canary password reported in the gateway's state; put right on the gateway (its secrets file), read;
  - new readings arrive as they are written;
  - the connectors paused for 40 s: the gap read back from the historians on resuming (cursors), nothing missing;
  - in the app: the gateway's connectors and their state.

Run by `dev/smoke/edge_run.sh edge_historians_smoke` (the gateway reaches the stubs on localhost). Removes what it made.
"""
import json, sys, time
from datetime import datetime, timedelta, timezone
sys.path.insert(0, "/smoke")
import psycopg
from playwright.sync_api import sync_playwright
from stack import PEOPLE, api, open_signed_in, sign_in
from stubs import CanaryStub, FlakyLink, IgnitionHistorianStub, PiWebApiStub, wait_for

PG = "postgresql://deepdive:local-dev-password@localhost:5434/deepdive"
DB = psycopg.connect(PG, autocommit=True)
ORG, A = "example.com", PEOPLE["tester@example.com"]
RUN = f"eh{int(time.time()) % 100000}"
ASSET = f"{RUN}-asset"
results, made = [], {"gateway": None, "sensors": []}
put = lambda kind, id, data: DB.execute("insert into records (kind, id, data) values (%s, %s, %s) on conflict (kind, id) do update set data = excluded.data", (kind, id, json.dumps(data)))

PI = {r"\\PISRV\WTG01.GBX.VIB": lambda i: round(3 + (i % 20) * 0.1, 3), r"\\AFSRV\Wind\Site1\WTG01|Gearbox|Temperature": lambda i: 60 + i % 5,
      r"\\PISRV\WTG01.STATE": lambda i: i % 2}
CANARY = {"Plant.Site1.WTG01.Power": lambda i: 1500 + i % 300, "Plant.Site1.WTG01.Wind": lambda i: round(8 + (i % 10) * 0.2, 2)}
IGN = {"wtg01/pitch/angle": lambda i: round(2 + (i % 9) * 0.5, 2), "wtg01/yaw/position": lambda i: 180 + i % 30}
SRC = {**{k: f"{RUN}.pi.{n}" for n, k in zip(("vib", "temp", "state"), PI)}, **{k: f"{RUN}.canary.{n}" for n, k in zip(("power", "wind"), CANARY)},
       **{k: f"{RUN}.ign.{n}" for n, k in zip(("pitch", "yaw"), IGN)}}


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}", flush=True)


def iso(d):
    return d.strftime("%Y-%m-%dT%H:%M:%SZ")


def platform(tag, start, end):
    global owner
    for _ in range(10):
        st, r = api(owner, "GET", f"/sensors/{ids[tag]}/readings?from={iso(start)}&to={iso(end)}&resolution=raw")
        if st == 401:
            owner = sign_in("tester@example.com"); continue            # a long check outlives a sign-in
        if st != 429:
            break
        time.sleep(6)                                                   # the person's rate limit: wait, as a client should
    if st != 200:
        raise RuntimeError(f"readings: {st} {r}")
    return [(datetime.fromisoformat(p[0].replace("Z", "+00:00")).replace(microsecond=0), p[1]) for p in r.get("points", [])]


def same(stub, tag, start, end):
    """The platform's readings of a tag between two moments are exactly the historian's good ones."""
    want = [(t, float(v)) for t, v, g in stub.h.between(tag, start, end) if g]
    got = [(t, float(v)) for t, v in platform(tag, start, end)]
    return want == got, len(want), len(got)


def gateway():
    return next((g for g in oapi("GET", f"/orgs/{ORG}/gateways")[1].get("gateways", []) if g["id"] == made["gateway"]), {})


def connectors(enabled=True, canary_note=""):
    pts = lambda tags, every: [{"source": SRC[t], "address": t, "every": every} for t in tags]
    return [{"id": "pi", "kind": "pi-web-api", "enabled": enabled, "settings": {"url": "http://localhost:8796/piwebapi", "backfillHours": 1},
             "points": pts(PI, 5) + [{"source": f"{RUN}.pi.missing", "address": r"\\PISRV\NO.SUCH.POINT", "every": 5}]},
            {"id": "canary", "kind": "canary", "enabled": enabled, "settings": {"url": "http://localhost:8797", "backfillHours": 1, "note": canary_note}, "points": pts(CANARY, 10)},
            {"id": "ignition", "kind": "ignition", "enabled": enabled, "settings": {"database": "postgres", "host": "localhost", "port": 5434, "name": IgnitionHistorianStub.DB,
                                                                                       "user": IgnitionHistorianStub.USER, "backfillHours": 1}, "points": pts(IGN, 10)}]


def secrets(canary_password):
    with open("/edge/secrets.json", "w") as f:
        json.dump({"pi": {"username": "pi-reader", "password": "made-up-pi-pass"}, "canary": {"username": "canary-reader", "password": canary_password},
                   "ignition": {"password": IgnitionHistorianStub.PASSWORD}}, f)


owner = sign_in("tester@example.com")
def oapi(m, p, b=None):
    global owner
    st, r = api(owner, m, p, b)
    if st == 401:
        owner = sign_in("tester@example.com")
        st, r = api(owner, m, p, b)
    return st, r
tier_before = oapi("GET", "/operator/rate-limits")[1].get("tier", "professional")
link = FlakyLink(8795)
pi = PiWebApiStub(8796, PI, digital=[r"\\PISRV\WTG01.STATE"], hours=2, step=5, bad_every=10)
canary = CanaryStub(8797, CANARY, hours=2, step=2)
ign = IgnitionHistorianStub(PG, IGN, hours=2, step=10, bad_every=7)
try:
    put("assets", ASSET, {"assetName": f"Historian turbine {RUN}", "domain": ORG, "siteId": "demo-site-1", "assetClass": "wind-turbine", "users": [A], "createdBy": A, "deleted": False})
    ids = {}
    for tag, src in SRC.items():
        ids[tag] = oapi("POST", f"/assets/{ASSET}/sensors", {"name": src.split(".", 1)[1], "label": tag[-30:], "unit": "x", "source": src})[1]["sensor"]["id"]
    made["sensors"] = list(ids.values())
    oapi("PUT", "/operator/edition", {"level": "enterprise"})
    s, b = oapi("POST", f"/orgs/{ORG}/gateways", {"name": f"Historians {RUN}"})
    made["gateway"] = b["gateway"]["id"]
    secrets("not-the-password")
    with open("/edge/enrol-code", "w") as f:
        f.write(b["enrolment"]["code"])
    check("the gateway enrolled", wait_for(lambda: gateway().get("online"), 60, 2))
    oapi("PUT", f"/gateways/{made['gateway']}", {"connectors": connectors()})
    began = datetime.now(timezone.utc).replace(microsecond=0)

    print("PI Web API")
    vib = r"\\PISRV\WTG01.GBX.VIB"
    wait_for(lambda: len(platform(vib, began - timedelta(hours=3), began)) > 500, 120, 3)
    first = (platform(vib, began - timedelta(hours=3), began) or [(None,)])[0][0]
    check(f"the last hour read back (backfillHours 1): first reading {first and round((began - first).total_seconds() / 60)} min before",
          first and 3500 <= (began - first).total_seconds() <= 3700)
    ok, want, got = same(pi, vib, first, began - timedelta(seconds=10))
    check(f"a point: exactly the historian's good readings ({got} of {want}; every 10th marked bad, left out)", ok and want > 600)
    temp = r"\\AFSRV\Wind\Site1\WTG01|Gearbox|Temperature"
    ok, want, got = same(pi, temp, first, began - timedelta(seconds=10))
    check(f"an AF attribute: the same ({got} of {want})", ok)
    state = [v for _, v in platform(r"\\PISRV\WTG01.STATE", first, began)]
    check(f"a digital state as its number ({sorted(set(state))})", state and set(state) <= {0, 1} and len(set(state)) == 2)
    looked = sum(1 for c in pi.calls if c == "/piwebapi/attributes")
    reads = sum(1 for c in pi.calls if c == "/piwebapi/streamsets/recorded")
    check(f"addresses looked up once, a group read in one call ({looked} attribute lookup; {reads} reads for 4 points)", looked == 1 and reads >= 1)

    print("Canary")
    g = wait_for(lambda: next((c for c in gateway().get("status", {}).get("connectors", []) if c["id"] == "canary" and c.get("error")), None), 90, 3)
    check(f"a wrong password reported in the gateway's state ({g and g['error'][:70]})", g and not g["ok"] and "sign-in" in g["error"])
    secrets("made-up-canary-pass")
    oapi("PUT", f"/gateways/{made['gateway']}", {"connectors": connectors(canary_note="password put right")})
    power = "Plant.Site1.WTG01.Power"
    wait_for(lambda: len(platform(power, began - timedelta(hours=3), began)) > 1500, 150, 3)
    cfirst = (platform(power, began - timedelta(hours=3), began) or [(None,)])[0][0]
    ok, want, got = same(canary, power, cfirst, began - timedelta(seconds=10)) if cfirst else (False, 0, 0)
    pages = sum(1 for c in canary.calls if c == "/api/v2/getTagData")
    check(f"put right on the gateway: read, all of it across continuation pages ({got} of {want}; {pages} pages)", ok and want > 1700 and pages >= 4)

    print("Ignition")
    pitch = "wtg01/pitch/angle"
    wait_for(lambda: len(platform(pitch, began - timedelta(hours=3), began)) > 250, 90, 3)
    ifirst = (platform(pitch, began - timedelta(hours=3), began) or [(None,)])[0][0]
    ok, want, got = same(ign, pitch, ifirst, began - timedelta(seconds=10)) if ifirst else (False, 0, 0)
    check(f"from its historian tables: exactly the good readings ({got} of {want}; every 7th bad)", ok and want > 250)

    print("As they are written")
    time.sleep(25)
    now = datetime.now(timezone.utc)
    fresh = {t: (platform(t, now - timedelta(minutes=2), now) or [(None,)])[-1][0] for t in (vib, power, pitch)}
    check(f"new readings arrive (latest {[(t.split('.')[-1].split('/')[-1], round((now - v).total_seconds())) if v else None for t, v in fresh.items()]} s old)",
          all(v and (now - v).total_seconds() < 40 for v in fresh.values()))
    st = gateway().get("status", {})
    pic = next((c for c in st.get("connectors", []) if c["id"] == "pi"), {})
    check(f"a missing PI point reported, the others read ({pic.get('error', '')[:70]})", "NO.SUCH.POINT" in (pic.get("error") or "") and pic.get("readings", 0) > 0)

    print("Paused, then caught up")
    oapi("PUT", f"/gateways/{made['gateway']}", {"connectors": connectors(enabled=False)})
    wait_for(lambda: not gateway().get("status", {}).get("connectors"), 60, 2)
    paused = datetime.now(timezone.utc).replace(microsecond=0)           # whole seconds, as the API's window
    time.sleep(40)
    oapi("PUT", f"/gateways/{made['gateway']}", {"connectors": connectors(canary_note="password put right")})
    resumed = datetime.now(timezone.utc)
    end = (resumed - timedelta(seconds=5)).replace(microsecond=0)
    def caught_up():
        for stub, tag in ((pi, vib), (canary, power), (ign, pitch)):
            ok, want, _ = same(stub, tag, paused, end)
            if not (ok and want > 0):
                return False
        return True
    ok_all = wait_for(caught_up, 150, 10)
    counts = {tag.split(".")[-1].split("/")[-1]: same(stub, tag, paused, end)[1:] for stub, tag in ((pi, vib), (canary, power), (ign, pitch))}
    around = [t.strftime('%H:%M:%S') for t, _ in platform(vib, paused - timedelta(minutes=2), datetime.now(timezone.utc))]
    print(f"    paused {paused:%H:%M:%S}, resumed {resumed:%H:%M:%S}; the platform's VIB readings around: {around[:3]} … {len(around)} … {around[-3:]}; stub: {[t.strftime('%H:%M:%S') for t, _, _ in pi.h.between(vib, paused, end)][:4]}")
    if not ok_all:
        for stub, tag in ((pi, vib), (canary, power), (ign, pitch)):
            want = {t for t, v, g in stub.h.between(tag, paused, end) if g}
            have = {t for t, _ in platform(tag, paused - timedelta(minutes=1), end + timedelta(minutes=1))}
            print(f"    {tag}: missing {sorted(x.strftime('%H:%M:%S') for x in want - have)}; paused {paused:%H:%M:%S}, resumed {resumed:%H:%M:%S}, end {end:%H:%M:%S}")
    check(f"the 40 s gap read back from each historian, nothing missing ({counts})", ok_all)

    print("In the app")
    with sync_playwright() as pw:
        br = pw.chromium.launch()
        ctx, page, errors = open_signed_in(br, "tester@example.com", "/dashboard/admin/sensor-feeds#gateways", wait_ms=3000, viewport={"width": 1400, "height": 1000})
        row = page.locator(f"[data-gateway='{made['gateway']}']")
        row.wait_for(timeout=30000)
        row.locator("[data-connector=ignition]").wait_for(timeout=75000)          # the card refreshes every 30 s
        row.scroll_into_view_if_needed()
        page.screenshot(path="/out/edge-historians.png", full_page=False)
        check(f"the gateway's connectors and their state ({row.locator('[data-connector]').count()} shown)", row.locator("[data-connector]").count() == 3)
        check(f"no page errors ({errors[:2]})", not errors)
        br.close()
finally:
    for x in (pi, canary, ign, link):
        try:
            x.stop()
        except Exception:
            pass
    def patient(method, path, body=None):                           # cleanup waits out the rate limit too
        for _ in range(10):
            st, _b = oapi(method, path, body)
            if st != 429:
                return st
            time.sleep(6)
    if made["gateway"]:
        patient("DELETE", f"/gateways/{made['gateway']}")
    patient("PUT", "/operator/edition", {"level": tier_before})
    for sid in made["sensors"]:
        DB.execute("delete from sensor_raw where sensor = %s", (sid,)); DB.execute("delete from sensor_hours where sensor = %s", (sid,))
    DB.execute("delete from records where kind in ('sensors', 'sensor_alarms') and data->>'assetId' = %s", (ASSET,))
    DB.execute("delete from records where id = %s", (ASSET,)); DB.execute("delete from record_changes where id = %s", (ASSET,))
    DB.execute("delete from sensor_unknown_sources where source like %s", (f"{RUN}.%",))

print(f"{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if results and all(results) else "FAIL")
sys.exit(0 if all(results) else 1)
