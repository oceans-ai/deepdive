"""Scopes on service accounts' tokens (integrations plan I1; functions/src/scopes.ts, api/service-accounts.ts;
docs/API-SCOPES.md):

  - a service account made with scopes (read:findings): the findings export answered (a POST that only reads); the
    sensors refused 403 insufficient-scope with the scopes needed and WWW-Authenticate; "who am I" (permissions, account) always answered;
  - an unknown scope refused (400);
  - scopes changed (read:sensors added): answered at once; writing a reading still refused (read only);
  - read and write: writing allowed past the scope check; no scopes again: everything its role allows;
  - live updates refused to a scoped account (it reads the event feed instead); a person is not limited by scopes;
  - in the app: Admin › Service accounts › May do, set by hand.

Signs in as tester@example.com (the demo organisation's owner); makes a made-up service account and revokes it.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \\
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 requests websocket-client 'psycopg[binary]==3.2.3' && python /smoke/api_scopes_smoke.py"
"""
import json, sys, time
sys.path.insert(0, "/smoke")
import psycopg, requests
from playwright.sync_api import sync_playwright
from websocket import create_connection
from stack import API, WS, api, open_signed_in, sign_in

DB = psycopg.connect("postgresql://deepdive:local-dev-password@localhost:5434/deepdive", autocommit=True)
TOKEN_URL = "http://localhost:8180/realms/deepdive/protocol/openid-connect/token"
ORG = "example.com"
RUN = f"sc{int(time.time()) % 100000}"
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}", flush=True)


def raw(tok, method, path, body=None):
    r = requests.request(method, f"{API}{path}", json=body, headers={"Authorization": f"Bearer {tok}"}, timeout=60)
    b = r.json() if r.headers.get("content-type", "").startswith("application/json") else {}
    return r, b


def token(d):
    return requests.post(TOKEN_URL, data={"grant_type": "client_credentials", "client_id": d["clientId"], "client_secret": d["secret"]}, timeout=30).json()["access_token"]


scoped = lambda r, b: r.status_code == 403 and b.get("code") == "insufficient-scope"
owner = sign_in("tester@example.com")
asset, project = DB.execute("""select a.id, p.id from records a join records p on p.kind = 'projects' and p.data->>'assetId' = a.id
                               where a.kind = 'assets' and a.data->>'domain' = %s and coalesce(a.data->>'deleted', 'false') <> 'true'
                               and coalesce(p.data->>'deleted', 'false') <> 'true' limit 1""", (ORG,)).fetchone()
account = None
try:
    print("Made with scopes")
    s, bad = api(owner, "POST", f"/orgs/{ORG}/service-accounts", {"name": f"Scopes nonsense {RUN}", "roleId": f"{ORG}--inspector", "scopes": ["read:everything"]})
    check(f"an unknown scope refused ({s}: {bad.get('message')})", s == 400)
    s, d = api(owner, "POST", f"/orgs/{ORG}/service-accounts", {"name": f"Scopes test {RUN}", "roleId": f"{ORG}--inspector", "scopes": ["read:findings"]})
    account = d.get("account", {}).get("id")
    check(f"made with read:findings ({s}; {d.get('account', {}).get('scopes')})", s == 200 and d["account"]["scopes"] == ["read:findings"])
    tok = token(d)
    r, b = raw(tok, "POST", f"/inspections/{project}/findings-export", {"columns": ["defectClass", "severity"]})
    check(f"the findings export (a POST that only reads) answered ({r.status_code} {b.get('code') or ''})", r.status_code == 200)
    r, b = raw(tok, "GET", f"/assets/{asset}/sensors")
    check(f"the sensors refused ({r.status_code}, {b.get('code')}, needs {b.get('needed')}; {r.headers.get('WWW-Authenticate')})",
          scoped(r, b) and b.get("needed") == ["read:sensors", "write:sensors"] and 'insufficient_scope' in (r.headers.get("WWW-Authenticate") or ""))
    r, b = raw(tok, "GET", f"/me/permissions?org={ORG}")
    check(f"who am I and what may I do: answered, with its scopes ({r.status_code}; {b.get('scopes')}, {b.get('permissions')})", r.status_code == 200 and b.get("scopes") == ["read:findings"])
    r, b = raw(tok, "GET", f"/orgs/{ORG}/service-accounts")
    check(f"organisation settings refused ({r.status_code}, needs {b.get('needed')})", scoped(r, b) and "read:organisation" in b.get("needed", []))

    print("Changed")
    s, v = api(owner, "PUT", f"/service-accounts/{account}/scopes", {"scopes": ["read:findings", "read:sensors"]})
    r, b = raw(tok, "GET", f"/assets/{asset}/sensors")
    check(f"read:sensors added, answered at once ({s}, {v.get('scopes')}; {r.status_code})", s == 200 and r.status_code == 200)
    r, b = raw(tok, "POST", f"/sensors/no-such-sensor-{RUN}/readings", {"readings": [[int(time.time() * 1000), 1.0]]})
    check(f"writing a reading refused with read only ({r.status_code}, needs {b.get('needed')})", scoped(r, b) and b.get("needed") == ["write:sensors"])
    api(owner, "PUT", f"/service-accounts/{account}/scopes", {"scopes": ["read:findings", "write:sensors"]})
    r, b = raw(tok, "POST", f"/sensors/no-such-sensor-{RUN}/readings", {"readings": [[int(time.time() * 1000), 1.0]]})
    r2, _ = raw(tok, "GET", f"/assets/{asset}/sensors")
    check(f"write:sensors: past the scope check, reading too ({r.status_code} {b.get('message', '')[:40]!r}; {r2.status_code})", not scoped(r, b) and r2.status_code == 200)

    print("Live updates and people")
    ws = create_connection(WS, timeout=20)
    ws.send(json.dumps({"op": "auth", "token": tok}))
    m = json.loads(ws.recv())
    check(f"live updates refused to a scoped account ({m.get('op')}, {m.get('code')})", m.get("op") == "error" and m.get("code") == "insufficient-scope")
    ws.close()
    r, b = raw(owner, "GET", f"/orgs/{ORG}/service-accounts")
    check(f"a person is not limited by scopes ({r.status_code})", r.status_code == 200)

    print("No scopes again")
    s, v = api(owner, "PUT", f"/service-accounts/{account}/scopes", {"scopes": None})
    r, b = raw(tok, "GET", f"/orgs/{ORG}/events?cursor=now")
    r2, _ = raw(tok, "GET", f"/assets/{asset}/recommendations")
    check(f"everything its role allows ({s}, {v.get('scopes')}; events {r.status_code}, asset {r2.status_code})", s == 200 and v.get("scopes") is None and not scoped(r, b) and r2.status_code == 200)
    ws = create_connection(WS, timeout=20)
    ws.send(json.dumps({"op": "auth", "token": tok}))
    m = json.loads(ws.recv())
    check(f"live updates again ({m.get('op')})", m.get("op") == "ready")
    ws.close()

    print("In the app")
    with sync_playwright() as p:
        b = p.chromium.launch()
        ctx, page, errors = open_signed_in(b, "tester@example.com", "/dashboard/admin/security#service-accounts", wait_ms=2000, viewport={"width": 1400, "height": 1100})
        card = page.locator("#service-accounts")
        may = card.locator(f"[data-may='Scopes test {RUN}']")
        may.wait_for(timeout=60000)
        check(f"May do: everything ({may.inner_text().strip()!r})", "Everything its role allows" in may.inner_text())
        card.locator(f"tr[data-account='Scopes test {RUN}'] [data-act=may-edit]").click()
        ed = card.locator("[data-part=may-edit]")
        ed.locator("[data-field=may-limited]").check()
        ed.locator("select[data-area=findings]").select_option("read")
        ed.locator("select[data-area=models]").select_option("write")
        ed.locator("[data-act=may-save]").click()
        page.wait_for_function(f"""() => (document.querySelector("[data-may='Scopes test {RUN}']")?.innerText || '').includes('3D models')""", timeout=30000)
        txt = may.inner_text()
        stored = DB.execute("select data->'scopes' from records where kind = 'service_accounts' and id = %s", (account,)).fetchone()[0]
        check(f"set by hand: shown and stored ({txt.strip()!r}; {stored})", "Findings: read" in txt and "3D models: read and write" in txt
              and stored == ["read:findings", "write:models"])
        card.scroll_into_view_if_needed(); page.screenshot(path="/out/api-scopes-admin.png", full_page=True)
        check(f"no page errors ({errors[:2]})", not errors)
        b.close()
finally:
    if account:
        api(owner, "DELETE", f"/service-accounts/{account}")

print(f"{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if results and all(results) else "FAIL")
sys.exit(0 if all(results) else 1)
