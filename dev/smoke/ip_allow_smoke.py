"""Allowed networks (integrations plan I1; functions/src/ip-allow.ts, api/networks.ts; docs/IP-ALLOW-LIST.md):

  - the address the platform sees; on Professional an organisation's list is refused (Enterprise);
  - a service account's own networks (every edition): refused 403 ip-not-allowed from elsewhere, answered from them;
  - Enterprise: the organisation's list for its service accounts: one refused from outside it while people are not; let
    in once this network is added;
  - for everyone: refused when it would lock you out; a person outside it refused (the list as stored); operator pages
    still reached, and the operator clears it;
  - live updates refused from a network not allowed;
  - in the app: Admin › Sign-in and security › Allowed networks (Add my address, Save) and a service account's networks.

Signs in as tester@example.com (an operator and the demo organisation's owner). Puts the edition, the organisation's
list and a made-up service account back.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \\
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 requests websocket-client 'psycopg[binary]==3.2.3' && python /smoke/ip_allow_smoke.py"
"""
import json, sys, time
sys.path.insert(0, "/smoke")
import psycopg, requests
from playwright.sync_api import sync_playwright
from websocket import create_connection
from stack import API, WS, api, open_signed_in, sign_in

DB = psycopg.connect("postgresql://deepdive:local-dev-password@localhost:5434/deepdive", autocommit=True)
TOKEN_URL = "http://localhost:8180/realms/deepdive/protocol/openid-connect/token"
ORG, ELSEWHERE = "example.com", [{"cidr": "192.0.2.0/24", "label": "Documentation network (not here)"}]
RUN = f"ip{int(time.time()) % 100000}"
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}", flush=True)


def raw(tok, method, path, body=None):
    r = requests.request(method, f"{API}{path}", json=body, headers={"Authorization": f"Bearer {tok}"}, timeout=60)
    return r, (r.json() if r.headers.get("content-type", "").startswith("application/json") else {})


owner = sign_in("tester@example.com")
tier_before = api(owner, "GET", "/operator/rate-limits")[1].get("tier", "professional")
api(owner, "PUT", "/operator/edition", {"level": "professional"})   # the dev stack runs Enterprise: start below it (put back at the end)
saved = DB.execute("select data->'ipAllow' from records where kind = 'organisations' and id = %s", (ORG,)).fetchone()[0]
account = None
try:
    print("Where you are")
    s, v = api(owner, "GET", f"/orgs/{ORG}/ip-allow")
    me = v.get("yourIp", "")
    HERE = [{"cidr": me, "label": "This network"}]
    check(f"the address seen ({s}; {me}, tier {v.get('tier')}, applied {v.get('applied')})", s == 200 and me and v.get("applied") is False)
    s, b = api(owner, "PUT", f"/orgs/{ORG}/ip-allow", {"mode": "service-accounts", "ranges": HERE})
    check(f"on Professional an organisation's list is refused ({s}, {b.get('code')})", s == 403 and b.get("code") == "edition")

    print("A service account's own networks")
    s, d = api(owner, "POST", f"/orgs/{ORG}/service-accounts", {"name": f"Networks test {RUN}", "roleId": f"{ORG}--inspector"})
    account = d["account"]["id"]
    tok = requests.post(TOKEN_URL, data={"grant_type": "client_credentials", "client_id": d["clientId"], "client_secret": d["secret"]}, timeout=30).json()["access_token"]
    s, b = api(owner, "PUT", f"/service-accounts/{account}/networks", {"ranges": [{"cidr": "10.0.0.0/4"}]})
    check(f"a wrong network refused ({s}: {b.get('message', '')[:70]})", s == 400)
    api(owner, "PUT", f"/service-accounts/{account}/networks", {"ranges": ELSEWHERE})
    r, b = raw(tok, "GET", f"/orgs/{ORG}/assets")
    check(f"from elsewhere: refused ({r.status_code}, {b.get('code')}, {b.get('message', '')[:80]})", r.status_code == 403 and b.get("code") == "ip-not-allowed" and me in b.get("message", ""))
    ws = create_connection(WS, timeout=20); ws.send(json.dumps({"op": "auth", "token": tok})); m = json.loads(ws.recv()); ws.close()
    check(f"live updates refused too ({m.get('op')}, {m.get('code')})", m.get("op") == "error" and m.get("code") == "ip-not-allowed")
    api(owner, "PUT", f"/service-accounts/{account}/networks", {"ranges": ELSEWHERE + HERE})
    r, _ = raw(tok, "GET", f"/orgs/{ORG}/assets")
    listed = next((a for a in api(owner, "GET", f"/orgs/{ORG}/service-accounts")[1]["accounts"] if a["id"] == account), {})
    check(f"from its networks: answered at once ({r.status_code}; listed with {len(listed.get('allowedIps') or [])} networks)", r.status_code == 200 and len(listed.get("allowedIps") or []) == 2)
    api(owner, "PUT", f"/service-accounts/{account}/networks", {"ranges": []})

    print("Enterprise: the organisation's list")
    api(owner, "PUT", "/operator/edition", {"level": "enterprise"})
    s, b = api(owner, "PUT", f"/orgs/{ORG}/ip-allow", {"mode": "service-accounts", "ranges": ELSEWHERE})
    r, b2 = raw(tok, "GET", f"/orgs/{ORG}/assets")
    p, _ = raw(owner, "GET", f"/orgs/{ORG}/assets")
    check(f"service accounts only: the account refused, people not ({s}; {r.status_code} {b2.get('code')}; person {p.status_code})",
          s == 200 and r.status_code == 403 and b2.get("code") == "ip-not-allowed" and p.status_code == 200)
    api(owner, "PUT", f"/orgs/{ORG}/ip-allow", {"mode": "service-accounts", "ranges": ELSEWHERE + HERE})
    r, _ = raw(tok, "GET", f"/orgs/{ORG}/assets")
    check(f"this network added: the account answered ({r.status_code})", r.status_code == 200)

    print("For everyone")
    s, b = api(owner, "PUT", f"/orgs/{ORG}/ip-allow", {"mode": "everyone", "ranges": ELSEWHERE})
    check(f"refused when it would lock you out ({s}, {b.get('code')}: {b.get('message', '')[:70]})", s == 409 and b.get("code") == "would-lock-out")
    s, _ = api(owner, "PUT", f"/orgs/{ORG}/ip-allow", {"mode": "everyone", "ranges": ELSEWHERE + HERE})
    p, _ = raw(owner, "GET", f"/orgs/{ORG}/assets")
    check(f"saved with this network: still answered ({s}; {p.status_code})", s == 200 and p.status_code == 200)
    # as if from outside: the list as stored without this network (read again within 30 s)
    DB.execute("update records set data = jsonb_set(data, '{ipAllow,ranges}', %s::jsonb) where kind = 'organisations' and id = %s", (json.dumps(ELSEWHERE), ORG))
    time.sleep(31)
    p, b = raw(owner, "GET", f"/orgs/{ORG}/assets")
    o, _ = raw(owner, "GET", "/operator/rate-limits")
    check(f"a person outside it refused ({p.status_code}, {b.get('code')}); operator pages still reached ({o.status_code})",
          p.status_code == 403 and b.get("code") == "ip-not-allowed" and o.status_code == 200)
    s, _ = api(owner, "PUT", f"/operator/orgs/{ORG}/ip-allow", {"clear": True})
    p, _ = raw(owner, "GET", f"/orgs/{ORG}/assets")
    check(f"the operator clears it: answered again ({s}; {p.status_code})", s == 200 and p.status_code == 200)

    print("In the app")
    with sync_playwright() as pw:
        br = pw.chromium.launch()
        ctx, page, errors = open_signed_in(br, "tester@example.com", "/dashboard/admin/security#networks", wait_ms=2000, viewport={"width": 1400, "height": 1100})
        card = page.locator("#networks")
        card.locator("[data-part=your-ip]").wait_for(timeout=60000)
        check(f"Allowed networks: your address shown ({card.locator('[data-part=your-ip]').inner_text()[:70]!r})", me in card.locator("[data-part=your-ip]").inner_text())
        card.get_by_role("button", name="Add my address").click()
        card.locator("[data-act=net-save]").click()
        page.wait_for_timeout(2000)
        stored = DB.execute("select data->'ipAllow' from records where kind = 'organisations' and id = %s", (ORG,)).fetchone()[0] or {}
        check(f"saved from the page ({stored.get('mode')}, {[r['cidr'] for r in stored.get('ranges', [])]})",
              stored.get("mode") == "service-accounts" and any(r["cidr"].startswith(me) for r in stored.get("ranges", [])))
        page.locator("[data-tab=service-accounts]").click(); page.wait_for_timeout(1500)     # the page's tabs
        sa = page.locator("#service-accounts")
        sa.locator(f"tr[data-account='Networks test {RUN}'] [data-act=may-edit]").click()
        sa.locator("[data-part=may-edit] [data-field=sa-networks]").fill(f"{me} Here\n198.51.100.7 Gateway")
        sa.locator("[data-act=may-save]").click()
        sa.locator(f"[data-may='Networks test {RUN}'] [data-part=sa-networks]").wait_for(timeout=30000)
        chip = sa.locator(f"[data-may='Networks test {RUN}'] [data-part=sa-networks]").inner_text()
        check(f"a service account's networks set on the page ({chip!r})", "2 networks" in chip)
        sa.scroll_into_view_if_needed(); page.screenshot(path="/out/ip-allow-admin.png", full_page=True)
        check(f"no page errors ({errors[:2]})", not errors)
        br.close()
finally:
    DB.execute("update records set data = jsonb_set(data, '{ipAllow}', %s::jsonb) where kind = 'organisations' and id = %s", (json.dumps(saved), ORG))
    api(owner, "PUT", "/operator/edition", {"level": tier_before})
    if account:
        api(owner, "DELETE", f"/service-accounts/{account}")

print(f"{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if results and all(results) else "FAIL")
sys.exit(0 if all(results) else 1)
