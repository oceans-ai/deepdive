"""deepdive Edge gateways (integrations plan I4; functions/src/api/gateways.ts, edge/; docs/EDGE.md), end to end with a
real gateway container and made-up outside systems (stubs.py): the link between the site and the platform (FlakyLink,
which can be cut). Run by dev/smoke/edge_run.sh, which starts the gateway.

  - Enterprise; added in Admin: its own service account, a one-time enrolment code; the gateway enrols with it (the
    code can't be used again), comes online, reports its state;
  - what it reads set on the platform (a simulated connector, three points): pulled, readings arriving on the sensors
    by their source tags; passwords refused in its settings (they stay on the gateway);
  - its token sends readings and reads its settings, nothing else;
  - the link cut for 25 seconds: the readings kept on the gateway's disk, then sent, none missing;
  - its batches numbered: an older one or one without a number refused (replayed), the latest again kept;
  - removed: its service account revoked, it can send no more;
  - in the app: Admin › Sensors and data feeds › Gateways.

Signs in as tester@example.com; puts the edition back and removes what it made.
"""
import json, os, sys, time
from datetime import datetime, timedelta, timezone
sys.path.insert(0, "/smoke")
import psycopg, requests
from playwright.sync_api import sync_playwright
from stack import PEOPLE, api, open_signed_in, sign_in
from stubs import FlakyLink, wait_for

DB = psycopg.connect("postgresql://deepdive:local-dev-password@localhost:5434/deepdive", autocommit=True)
ORG, A = "example.com", PEOPLE["tester@example.com"]
RUN = f"eg{int(time.time()) % 100000}"
ASSET = f"{RUN}-asset"
results, made = [], {"gateway": None, "sensors": []}
put = lambda kind, id, data: DB.execute("insert into records (kind, id, data) values (%s, %s, %s) on conflict (kind, id) do update set data = excluded.data", (kind, id, json.dumps(data)))
TOKEN_URL = "http://localhost:8180/realms/deepdive/protocol/openid-connect/token"


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}", flush=True)


def gateway():
    return next((g for g in api(owner, "GET", f"/orgs/{ORG}/gateways")[1].get("gateways", []) if g["id"] == made["gateway"]), {})


def times(sensor, since):
    r = api(owner, "GET", f"/sensors/{sensor}/readings?from={since}&to={datetime.now(timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')}&resolution=raw")[1]
    return [datetime.fromisoformat(p[0].replace("Z", "+00:00")) for p in r.get("points", [])]


owner = sign_in("tester@example.com")
oapi = lambda m, p, b=None: api(owner, m, p, b)
tier_before = oapi("GET", "/operator/rate-limits")[1].get("tier", "professional")
oapi("PUT", "/operator/edition", {"level": "professional"})   # the dev stack runs Enterprise: start below it (put back at the end)
link = FlakyLink(8795)
try:
    put("assets", ASSET, {"assetName": f"Edge turbine {RUN}", "domain": ORG, "siteId": "demo-site-1", "assetClass": "wind-turbine", "users": [A], "createdBy": A, "deleted": False})
    src = {k: f"{RUN.upper()}.{k}" for k in ("VIB", "TEMP", "COUNT")}
    ids = {}
    for k, label, unit in [("VIB", "Vibration", "mm/s"), ("TEMP", "Temperature", "°C"), ("COUNT", "Counter", "n")]:
        ids[k] = oapi("POST", f"/assets/{ASSET}/sensors", {"name": label, "label": label, "unit": unit, "source": src[k]})[1]["sensor"]["id"]
    made["sensors"] = list(ids.values())

    print("Added and enrolled")
    s, b = oapi("POST", f"/orgs/{ORG}/gateways", {"name": f"Test DMZ {RUN}"})
    check(f"Enterprise only ({s}, {b.get('code')})", s == 403 and b.get("code") == "edition")
    oapi("PUT", "/operator/edition", {"level": "enterprise"})
    s, b = oapi("POST", f"/orgs/{ORG}/gateways", {"name": f"Test DMZ {RUN}"})
    made["gateway"] = b.get("gateway", {}).get("id")
    code = b.get("enrolment", {}).get("code", "")
    sa = DB.execute("select data from records where kind = 'service_accounts' and id = %s", (b.get("gateway", {}).get("serviceAccountId"),)).fetchone()
    check(f"added: a one-time code and its own service account ({s}; {code[:4]}-…; scopes {sa and sa[0].get('scopes')})",
          s == 201 and len(code) == 19 and sa and sorted(sa[0].get("scopes") or []) == ["read:sensors", "write:sensors"])
    with open("/edge/enrol-code", "w") as f:
        f.write(code)
    g = wait_for(lambda: gateway().get("online") and gateway(), 60, 2)
    check(f"the gateway enrolled itself and came online ({g and g.get('status', {}).get('version')}, host {g and g.get('status', {}).get('host')})", g and g["enrolled"])
    st = json.load(open("/edge/state.json"))
    check(f"its credentials on its own disk only ({sorted(k for k in st if k != 'secret')})", st.get("gatewayId") == made["gateway"] and st.get("secret") and not os.path.exists("/edge/enrol-code"))
    r = requests.post("http://localhost:5014/v1/gateways/enrol", json={"code": code}, timeout=30)
    check(f"the code can't be used again ({r.status_code} {r.json().get('code')})", r.status_code == 403 and r.json().get("code") == "enrolment-invalid")

    print("What it reads")
    s, bad = oapi("PUT", f"/gateways/{made['gateway']}", {"connectors": [{"id": "pi", "kind": "pi-web-api", "settings": {"url": "https://pi.example", "password": "x"}, "points": []}]})
    check(f"a password in its settings refused ({s}: {bad.get('message', '')[:70]})", s == 400 and "stays on the gateway" in bad.get("message", ""))
    conn = [{"id": "sim", "kind": "simulated", "points": [{"source": src["VIB"], "address": "sine:2:60:4", "every": 2},
                                                            {"source": src["TEMP"], "address": "random:55:60", "every": 5},
                                                            {"source": src["COUNT"], "address": "counter", "every": 1}]}]
    s, b = oapi("PUT", f"/gateways/{made['gateway']}", {"connectors": conn})
    version = b.get("gateway", {}).get("configVersion")
    t0 = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    got = wait_for(lambda: len(times(ids["COUNT"], t0)) >= 10 and len(times(ids["VIB"], t0)) >= 3, 120, 3)
    g = gateway()
    check(f"pulled within a minute; readings on the sensors by source tag (counter {len(times(ids['COUNT'], t0))}, vibration {len(times(ids['VIB'], t0))}, temperature {len(times(ids['TEMP'], t0))})", got)
    wait_for(lambda: gateway().get("status", {}).get("configVersion") == version, 40, 2)
    g = gateway()
    check(f"its state reported: settings, connector, sent ({g.get('status', {}).get('configVersion') == version}; {[(c['id'], c['ok'], c['points']) for c in g.get('status', {}).get('connectors', [])]}; sent {g.get('status', {}).get('sent', {}).get('readings')})",
          g.get("status", {}).get("configVersion") == version and any(c["id"] == "sim" and c["ok"] and c["points"] == 3 for c in g["status"]["connectors"]))

    print("Its token")
    tok = requests.post(TOKEN_URL, data={"grant_type": "client_credentials", "client_id": st["clientId"], "client_secret": st["secret"]}, timeout=30).json()["access_token"]
    h = {"Authorization": f"Bearer {tok}"}
    plain = requests.get(f"http://localhost:5014/v1/gateways/{made['gateway']}/config", headers=h, timeout=30)
    tls = {"cert": ("/edge/tls/cert.pem", "/edge/tls/key.pem"), "verify": "/edge/tls/ca.pem", "timeout": 30}
    G = "https://localhost:5443/v1"
    r0 = requests.get(f"{G}/gateways/{made['gateway']}/config", headers=h, **tls)
    r1 = requests.get(f"{G}/orgs/{ORG}/assets", headers=h, **tls)
    r2 = requests.get(f"{G}/orgs/{ORG}/gateways", headers=h, **tls)
    r3 = requests.put(f"{G}/gateways/{made['gateway']}", json={"connectors": []}, headers=h, **tls)
    check(f"its token alone refused ({plain.status_code} {plain.json().get('code')}); with its certificate it reads its settings ({r0.status_code}) and nothing else "
          f"(assets {r1.status_code} {r1.json().get('code')}, gateways list {r2.status_code}, change its settings {r3.status_code})",
          plain.status_code == 403 and plain.json().get("code") == "mtls-required" and r0.status_code == 200
          and r1.status_code == 403 and r1.json().get("code") == "insufficient-scope" and r2.status_code == 403 and r3.status_code == 403)

    print("The link cut")
    time.sleep(3)
    cut_at = datetime.now(timezone.utc)
    link.down = True
    time.sleep(25)
    on_disk = json.load(open("/edge/status.json")).get("buffer", {})
    up_at = datetime.now(timezone.utc)
    link.down = False
    check(f"while cut: readings kept on the gateway's disk ({on_disk})", on_disk.get("readings", 0) >= 10 or on_disk.get("files", 0) >= 1)
    def whole():
        ts = [t for t in times(ids["COUNT"], (cut_at - timedelta(seconds=2)).strftime("%Y-%m-%dT%H:%M:%SZ")) if cut_at <= t <= up_at]
        return len(ts) >= 23 and ts
    ts = wait_for(whole, 120, 3)
    gaps = max((b - a).total_seconds() for a, b in zip(ts, ts[1:])) if ts and len(ts) > 1 else None
    check(f"back: sent, none missing ({len(ts or [])} counter readings for the 25 s cut; widest gap {gaps} s)", ts and gaps is not None and gaps <= 2.5)
    vals = [p[1] for p in api(owner, "GET", f"/sensors/{ids['COUNT']}/readings?from={t0}&to={datetime.now(timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')}&resolution=raw")[1]["points"]]
    check(f"the counter has no hole ({vals[0] if vals else None} to {vals[-1] if vals else None}, {len(vals)} readings)", vals and vals[-1] - vals[0] + 1 == len(vals))

    print("Its batches in order (security review I9)")
    last = DB.execute("select data->>'lastSeq' from records where kind = 'gateways' and id = %s", (made["gateway"],)).fetchone()[0]
    one = {"readings": [{"source": src["COUNT"], "t": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%fZ"), "v": 1}]}
    old = requests.post(f"{G}/orgs/{ORG}/readings", json={**one, "seq": "00000000000001-000000"}, headers=h, **tls)
    none = requests.post(f"{G}/orgs/{ORG}/readings", json=one, headers=h, **tls)
    again = requests.post(f"{G}/orgs/{ORG}/readings", json={**one, "seq": DB.execute("select data->>'lastSeq' from records where kind = 'gateways' and id = %s", (made["gateway"],)).fetchone()[0]}, headers=h, **tls)
    check(f"each batch numbered ({last}); an older one refused as replayed ({old.status_code} {old.json().get('code')}), one without a number too ({none.status_code}); "
          f"the latest sent again kept ({again.status_code})",
          bool(last) and old.status_code == 409 and old.json().get("code") == "replayed" and none.status_code == 409 and again.status_code == 200)

    print("In the app")
    with sync_playwright() as pw:
        br = pw.chromium.launch()
        ctx, page, errors = open_signed_in(br, "tester@example.com", "/dashboard/admin/sensor-feeds#gateways", wait_ms=3000, viewport={"width": 1400, "height": 1100})
        row = page.locator(f"[data-gateway='{made['gateway']}']")
        row.wait_for(timeout=30000)
        row.scroll_into_view_if_needed()
        page.screenshot(path="/out/edge-gateways.png", full_page=False)
        check(f"Gateways: online, its connector ({row.locator('[data-part=gw-state]').inner_text()[:80]!r})",
              row.get_attribute("data-online") == "true" and row.locator("[data-connector=sim]").count() == 1)
        check(f"no page errors ({errors[:2]})", not errors)
        br.close()

    print("Removed")
    s, _ = oapi("DELETE", f"/gateways/{made['gateway']}")
    r = requests.post(TOKEN_URL, data={"grant_type": "client_credentials", "client_id": st["clientId"], "client_secret": st["secret"]}, timeout=30)
    check(f"its service account revoked: no token ({s}; token {r.status_code})", s == 200 and r.status_code in (400, 401))
    audit = DB.execute("select count(*) from audit_log where action = 'integration.gateway' and at > now() - interval '15 minutes'").fetchone()[0]
    check(f"added, enrolled, changed and removed in the audit log ({audit})", audit >= 4)
    made["gateway"] = None
finally:
    link.stop()
    if made["gateway"]:
        api(owner, "DELETE", f"/gateways/{made['gateway']}")
    api(owner, "PUT", "/operator/edition", {"level": tier_before})
    for sid in made["sensors"]:
        DB.execute("delete from sensor_raw where sensor = %s", (sid,)); DB.execute("delete from sensor_hours where sensor = %s", (sid,))
    DB.execute("delete from records where kind in ('sensors', 'sensor_alarms') and data->>'assetId' = %s", (ASSET,))
    DB.execute("delete from records where id = %s", (ASSET,)); DB.execute("delete from record_changes where id = %s", (ASSET,))

print(f"{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if results and all(results) else "FAIL")
sys.exit(0 if all(results) else 1)
