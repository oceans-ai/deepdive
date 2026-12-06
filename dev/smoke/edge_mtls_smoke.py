"""Mutual TLS for deepdive Edge gateways (integrations plan I4; functions/src/gateway-pki.ts, api/gateway-tls.ts,
api/gateways.ts; edge/src/tls.js; docs/EDGE.md, docs/EDGE-SECURITY.md), with a real gateway container and made-up
callers trying their luck:

  - enrolled: the gateway's own key stays on it; the installation's CA signs it a 90-day certificate (CN = its id);
  - the gateway address: no certificate, or one from another CA, refused at the handshake; a person on it refused;
    another gateway's certificate with this one's token refused; this gateway's token alone refused on the API;
  - Rotate now: the gateway makes a new key and certificate at its next report; the old one retired once the new one
    is used; readings carry on;
  - enrolled again: every certificate before revoked; removed: its certificate refused;
  - in the app: the certificate on the Gateways card, Rotate now.

Run by:  EDGE_PIP="cryptography" dev/smoke/edge_run.sh edge_mtls_smoke
"""
import json, os, shutil, ssl, sys, time
from datetime import datetime, timedelta, timezone
sys.path.insert(0, "/smoke")
import psycopg, requests
from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.x509.oid import NameOID
from playwright.sync_api import sync_playwright
from stack import PEOPLE, api, open_signed_in, sign_in
from stubs import FlakyLink, wait_for

DB = psycopg.connect("postgresql://deepdive:local-dev-password@localhost:5434/deepdive", autocommit=True)
ORG, A = "example.com", PEOPLE["tester@example.com"]
RUN = f"mt{int(time.time()) % 100000}"
ASSET = f"{RUN}-asset"
G, TOKEN_URL = "https://localhost:5443/v1", "http://localhost:8180/realms/deepdive/protocol/openid-connect/token"
results, made = [], {"gateways": [], "sensor": None}
put = lambda kind, id, data: DB.execute("insert into records (kind, id, data) values (%s, %s, %s) on conflict (kind, id) do update set data = excluded.data", (kind, id, json.dumps(data)))
SAVE = "/tmp/mtls"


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


def gateway(gid):
    return next((g for g in call("GET", f"/orgs/{ORG}/gateways")[1].get("gateways", []) if g["id"] == gid), {})


def record(gid):
    return DB.execute("select data from records where kind = 'gateways' and id = %s", (gid,)).fetchone()[0]


def fingerprint(pem):
    c = x509.load_pem_x509_certificate(pem.encode() if isinstance(pem, str) else pem)
    return c.fingerprint(hashes.SHA256()).hex().upper(), c


def csr_and_key(cn="made-up"):
    k = ec.generate_private_key(ec.SECP256R1())
    req = x509.CertificateSigningRequestBuilder().subject_name(x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, cn)])).sign(k, hashes.SHA256())
    return req.public_bytes(serialization.Encoding.PEM).decode(), k.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()).decode()


def token(client_id, secret):
    return requests.post(TOKEN_URL, data={"grant_type": "client_credentials", "client_id": client_id, "client_secret": secret}, timeout=30).json().get("access_token")


def handshake(cert=None):
    """A TLS handshake with the gateway address: True if it completes."""
    import socket
    ctx = ssl.create_default_context(cafile="/edge/tls/ca.pem")
    if cert:
        ctx.load_cert_chain(*cert)
    try:
        with socket.create_connection(("localhost", 5443), timeout=10) as s, ctx.wrap_socket(s, server_hostname="localhost") as t:
            t.sendall(b"GET /health HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n")
            return b"HTTP/1.1" in t.recv(100)
    except (ssl.SSLError, ConnectionError, OSError):
        return False


owner = sign_in("tester@example.com")
link = FlakyLink(8795)
os.makedirs(SAVE, exist_ok=True)
try:
    put("assets", ASSET, {"assetName": f"mTLS turbine {RUN}", "domain": ORG, "siteId": "demo-site-1", "assetClass": "wind-turbine", "users": [A], "createdBy": A, "deleted": False})
    made["sensor"] = call("POST", f"/assets/{ASSET}/sensors", {"name": "Counter", "label": "Counter", "unit": "n", "source": f"{RUN}.COUNT"})[1]["sensor"]["id"]
    call("PUT", "/operator/edition", {"level": "enterprise"})

    print("Enrolled")
    s, b = call("POST", f"/orgs/{ORG}/gateways", {"name": f"mTLS {RUN}"})
    gid = b["gateway"]["id"]; made["gateways"].append(gid)
    with open("/edge/enrol-code", "w") as f:
        f.write(b["enrolment"]["code"])
    wait_for(lambda: gateway(gid).get("online"), 60, 2)
    call("PUT", f"/gateways/{gid}", {"connectors": [{"id": "sim", "kind": "simulated", "points": [{"source": f"{RUN}.COUNT", "address": "counter", "every": 1}]}]})
    cert_pem = open("/edge/tls/cert.pem").read()
    fp, c = fingerprint(cert_pem)
    fp = ":".join(fp[i:i + 2] for i in range(0, len(fp), 2))
    rec = record(gid)
    days = (c.not_valid_after_utc - datetime.now(timezone.utc)).days
    check(f"its own key stays on it; the CA signs it {days} days, CN = its id ({c.subject.rfc4514_string()}; issuer {c.issuer.rfc4514_string()})",
          c.subject.get_attributes_for_oid(NameOID.COMMON_NAME)[0].value == gid and 88 <= days <= 90 and "gateway CA" in c.issuer.rfc4514_string()
          and [x["fingerprint"] for x in rec["certs"] if x["status"] == "active"] == [fp] and "BEGIN PRIVATE KEY" not in json.dumps(rec) and os.path.exists("/edge/tls/key.pem"))
    shutil.copy("/edge/tls/cert.pem", f"{SAVE}/old-cert.pem"); shutil.copy("/edge/tls/key.pem", f"{SAVE}/old-key.pem")
    st = json.load(open("/edge/state.json"))
    tok = token(st["clientId"], st["secret"])
    H = {"Authorization": f"Bearer {tok}"}
    mine = (f"{SAVE}/old-cert.pem", f"{SAVE}/old-key.pem")

    print("The gateway address")
    check(f"no certificate: refused at the handshake ({handshake()})", handshake() is False)
    other_key = ec.generate_private_key(ec.SECP256R1())
    name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, gid)])
    selfmade = x509.CertificateBuilder().subject_name(name).issuer_name(name).public_key(other_key.public_key()).serial_number(7).not_valid_before(datetime.now(timezone.utc) - timedelta(minutes=1)) \
        .not_valid_after(datetime.now(timezone.utc) + timedelta(days=1)).sign(other_key, hashes.SHA256())
    open(f"{SAVE}/fake-cert.pem", "wb").write(selfmade.public_bytes(serialization.Encoding.PEM))
    open(f"{SAVE}/fake-key.pem", "wb").write(other_key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()))
    check(f"a certificate it made itself, with its id: refused at the handshake ({handshake((f'{SAVE}/fake-cert.pem', f'{SAVE}/fake-key.pem'))})",
          handshake((f"{SAVE}/fake-cert.pem", f"{SAVE}/fake-key.pem")) is False and handshake(mine) is True)
    r = requests.get(f"{G}/orgs/{ORG}/gateways", headers={"Authorization": f"Bearer {owner}"}, cert=mine, verify="/edge/tls/ca.pem", timeout=30)
    check(f"a person on the gateway address refused ({r.status_code} {r.json().get('code')})", r.status_code == 403 and r.json().get("code") == "gateways-only")
    r = requests.get(f"http://localhost:5014/v1/gateways/{gid}/config", headers=H, timeout=30)
    check(f"its token alone on the API refused ({r.status_code} {r.json().get('code')})", r.status_code == 403 and r.json().get("code") == "mtls-required")
    s, b2 = call("POST", f"/orgs/{ORG}/gateways", {"name": f"mTLS other {RUN}"})
    gid2 = b2["gateway"]["id"]; made["gateways"].append(gid2)
    csr2, key2 = csr_and_key()
    e2 = requests.post("http://localhost:5014/v1/gateways/enrol", json={"code": b2["enrolment"]["code"], "csr": csr2}, timeout=30).json()
    open(f"{SAVE}/b-cert.pem", "w").write(e2["certificate"]); open(f"{SAVE}/b-key.pem", "w").write(key2)
    r = requests.get(f"{G}/gateways/{gid}/config", headers=H, cert=(f"{SAVE}/b-cert.pem", f"{SAVE}/b-key.pem"), verify="/edge/tls/ca.pem", timeout=30)
    check(f"another gateway's certificate with this one's token refused ({r.status_code} {r.json().get('code')})", r.status_code == 403 and r.json().get("code") == "certificate-not-this-gateway")
    r = requests.get(f"{G}/gateways/{gid}/config", headers=H, cert=mine, verify="/edge/tls/ca.pem", timeout=30)
    check(f"its token with its certificate: in ({r.status_code})", r.status_code == 200)
    s, b4 = call("POST", f"/orgs/{ORG}/gateways", {"name": f"mTLS no request {RUN}"})
    made["gateways"].append(b4["gateway"]["id"])
    nocsr = requests.post("http://localhost:5014/v1/gateways/enrol", json={"code": b4["enrolment"]["code"]}, timeout=30)
    still = requests.post("http://localhost:5014/v1/gateways/enrol", json={"code": b4["enrolment"]["code"], "csr": csr_and_key()[0]}, timeout=30)
    check(f"enrolling needs a certificate request on this installation ({nocsr.status_code} {nocsr.json().get('code')}; the code still good after: {still.status_code})",
          nocsr.status_code == 400 and nocsr.json().get("code") == "csr-required" and still.status_code == 200)

    print("Rotate now")
    before = time.time()
    s, _ = call("POST", f"/gateways/{gid}/certificate/rotate")
    renewed = wait_for(lambda: (lambda r: r if len([x for x in r["certs"] if x["status"] == "active"]) == 1 and [x for x in r["certs"] if x["status"] == "active"][0]["fingerprint"] != fp
                                            and [x for x in r["certs"] if x["status"] == "active"][0].get("firstUsedAt") else None)(record(gid)), 120, 3)
    new_fp = renewed and [x for x in renewed["certs"] if x["status"] == "active"][0]["fingerprint"]
    old = renewed and next(x for x in renewed["certs"] if x["fingerprint"] == fp)
    check(f"the gateway made a new key and certificate at its next report ({round(time.time() - before)} s; old one {old and old['status']})",
          renewed and old["status"] == "retired" and open("/edge/tls/key.pem").read() != open(f"{SAVE}/old-key.pem").read())
    r = requests.get(f"{G}/gateways/{gid}/config", headers=H, cert=mine, verify="/edge/tls/ca.pem", timeout=30)
    check(f"the old certificate refused now ({r.status_code} {r.json().get('code')})", r.status_code == 403 and r.json().get("code") == "certificate-revoked")
    t0 = datetime.now(timezone.utc)
    time.sleep(12)
    pts = call("GET", f"/sensors/{made['sensor']}/readings?from={t0.strftime('%Y-%m-%dT%H:%M:%SZ')}&resolution=raw")[1].get("points", [])
    check(f"readings carry on with the new certificate ({len(pts)} in 12 s)", len(pts) >= 8)

    print("Enrolled again, removed")
    s, b3 = call("POST", f"/gateways/{gid2}/enrolment")
    csr3, key3 = csr_and_key()
    e3 = requests.post("http://localhost:5014/v1/gateways/enrol", json={"code": b3["enrolment"]["code"], "csr": csr3}, timeout=30).json()
    tok2 = token(e3["clientId"], e3["secret"])
    r = requests.get(f"{G}/gateways/{gid2}/config", headers={"Authorization": f"Bearer {tok2}"}, cert=(f"{SAVE}/b-cert.pem", f"{SAVE}/b-key.pem"), verify="/edge/tls/ca.pem", timeout=30)
    check(f"enrolled again: its certificate before revoked ({r.status_code} {r.json().get('code')})", r.status_code == 403 and r.json().get("code") == "certificate-revoked")
    open(f"{SAVE}/b3-cert.pem", "w").write(e3["certificate"]); open(f"{SAVE}/b3-key.pem", "w").write(key3)
    ok_new = requests.get(f"{G}/gateways/{gid2}/config", headers={"Authorization": f"Bearer {tok2}"}, cert=(f"{SAVE}/b3-cert.pem", f"{SAVE}/b3-key.pem"), verify="/edge/tls/ca.pem", timeout=30).status_code
    call("DELETE", f"/gateways/{gid2}")
    time.sleep(1)
    r = requests.get(f"{G}/gateways/{gid2}/config", headers={"Authorization": f"Bearer {tok2}"}, cert=(f"{SAVE}/b3-cert.pem", f"{SAVE}/b3-key.pem"), verify="/edge/tls/ca.pem", timeout=30)
    check(f"removed: refused, its new certificate with it ({ok_new} before; {r.status_code} {r.json().get('code')} after)", ok_new == 200 and r.status_code in (401, 403))
    made["gateways"].remove(gid2)

    print("In the app")
    with sync_playwright() as pw:
        br = pw.chromium.launch()
        ctx, page, errors = open_signed_in(br, "tester@example.com", "/dashboard/admin/sensor-feeds#gateways", wait_ms=3000, viewport={"width": 1400, "height": 900})
        row = page.locator(f"[data-gateway='{gid}']")
        row.locator("[data-part=gw-cert]").wait_for(timeout=30000)
        row.scroll_into_view_if_needed()
        page.screenshot(path="/out/edge-mtls.png", full_page=False)
        text = row.locator("[data-part=gw-cert]").inner_text()
        row.locator("[data-act=gw-rotate]").click()
        asked = wait_for(lambda: record(gid).get("rotateRequested") or [x for x in record(gid)["certs"] if x["status"] == "active"][0]["fingerprint"] != new_fp, 15, 1)
        check(f"the certificate on the Gateways card ({text[:70]!r}); Rotate now asks it ({bool(asked)})", "Mutual TLS" in text and asked)
        check(f"no page errors ({errors[:2]})", not errors)
        br.close()
    audit = DB.execute("select count(*) from audit_log where action = 'integration.gateway' and path like %s and at > now() - interval '15 minutes'", ("%certificate%",)).fetchone()[0]
    check(f"certificate renewals and rotations in the audit log ({audit})", audit >= 2)
finally:
    link.stop()
    for g in made["gateways"]:
        call("DELETE", f"/gateways/{g}")
    if made["sensor"]:
        DB.execute("delete from sensor_raw where sensor = %s", (made["sensor"],)); DB.execute("delete from sensor_hours where sensor = %s", (made["sensor"],))
    DB.execute("delete from records where kind = 'sensors' and data->>'assetId' = %s", (ASSET,))
    DB.execute("delete from records where id = %s", (ASSET,)); DB.execute("delete from record_changes where id = %s", (ASSET,))

print(f"{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if results and all(results) else "FAIL")
sys.exit(0 if all(results) else 1)
