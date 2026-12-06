"""The security audit log (integrations plan I2; functions/src/audit.ts, api/audit.ts; docs/AUDIT-LOG.md):

  - Enterprise to read; recorded on any edition;
  - a service account made, its scopes changed, a webhook added, a findings export, the account revoked: each an entry
    with who, from where and the action; never a request's body (the account's secret appears nowhere);
  - refusals: a scope refusal with its code; a bad token twice (not signed in) counted once with a repeat, seen by the
    operator's installation-wide log;
  - filters (refused, by action), pages after a cursor, ndjson with the next cursor; those who don't administer refused;
  - in the app: Admin › Sign-in and security › Audit log.

Signs in as tester@example.com (an operator and the demo organisation's owner); puts the edition back.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \\
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 requests 'psycopg[binary]==3.2.3' && python /smoke/audit_log_smoke.py"
"""
import json, sys, time
sys.path.insert(0, "/smoke")
import psycopg, requests
from playwright.sync_api import sync_playwright
from stack import API, api, open_signed_in, sign_in

DB = psycopg.connect("postgresql://deepdive:local-dev-password@localhost:5434/deepdive", autocommit=True)
TOKEN_URL = "http://localhost:8180/realms/deepdive/protocol/openid-connect/token"
ORG = "example.com"
RUN = f"au{int(time.time()) % 100000}"
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}", flush=True)


def get(tok, path, **q):
    r = requests.get(f"{API}{path}", params=q, headers={"Authorization": f"Bearer {tok}"}, timeout=60)
    return r


owner = sign_in("tester@example.com")
tier_before = api(owner, "GET", "/operator/rate-limits")[1].get("tier", "professional")
api(owner, "PUT", "/operator/edition", {"level": "professional"})   # the dev stack runs Enterprise: start below it (put back at the end)
project = DB.execute("select p.id from records p where p.kind = 'projects' and p.data->>'domain' = %s and coalesce(p.data->>'deleted', 'false') <> 'true' "
                     "and exists (select 1 from records f where f.kind = 'findings' and f.data->>'projectId' = p.id) limit 1", (ORG,)).fetchone()[0]
account = hook = None
try:
    print("Enterprise to read")
    r = get(owner, f"/orgs/{ORG}/audit", latest=5)
    check(f"not on {tier_before} ({r.status_code}, {r.json().get('code')})", r.status_code == 403 and r.json().get("code") == "edition")
    api(owner, "PUT", "/operator/edition", {"level": "enterprise"})
    time.sleep(2.5)
    start = get(owner, f"/orgs/{ORG}/audit", cursor="now").json()["cursor"]
    op_start = get(owner, "/operator/audit", cursor="now").json()["cursor"]

    print("Things done")
    s, d = api(owner, "POST", f"/orgs/{ORG}/service-accounts", {"name": f"Audit test {RUN}", "roleId": f"{ORG}--inspector"})
    account, secret = d["account"]["id"], d["secret"]
    api(owner, "PUT", f"/service-accounts/{account}/scopes", {"scopes": ["read:assets"]})
    s, h = api(owner, "POST", f"/orgs/{ORG}/webhooks", {"url": "https://example.org/made-up-hook"})
    hook = h.get("id")
    requests.post(f"{API}/inspections/{project}/findings-export", json={"columns": ["defectClass"]}, headers={"Authorization": f"Bearer {owner}"}, timeout=60)
    tok = requests.post(TOKEN_URL, data={"grant_type": "client_credentials", "client_id": d["clientId"], "client_secret": secret}, timeout=30).json()["access_token"]
    get(tok, f"/inspections/{project}/findings")                                   # refused: its scopes
    for _ in range(2):
        get("not-a-token", f"/orgs/{ORG}/assets")                                  # refused: not signed in
    api(owner, "DELETE", f"/service-accounts/{account}")
    time.sleep(3)
    page = get(owner, f"/orgs/{ORG}/audit", cursor=start, limit=500).json()
    es = page.get("entries", [])
    acts = [(e["action"], e["method"], e["outcome"]) for e in es]
    want = [("access.service-account", "POST", "done"), ("access.service-account", "PUT", "done"), ("integration.webhook", "POST", "done"),
            ("data.export", "POST", "done"), ("access.service-account", "DELETE", "done")]
    check(f"each change an entry ({acts})", all(w in acts for w in want))
    mine = next((e for e in es if e["action"] == "access.service-account" and e["method"] == "POST"), {})
    check(f"with who and from where ({mine.get('actor')}, {mine.get('ip')}, {mine.get('path')})",
          mine.get("actor", {}).get("kind") == "person" and mine.get("ip") and mine["path"] == f"/v1/orgs/{ORG}/service-accounts")
    check("never a request's body: the secret appears nowhere", secret not in json.dumps(page))
    ref = next((e for e in es if e["outcome"] == "denied" and e.get("code") == "insufficient-scope"), {})
    check(f"a scope refusal, with its code ({ref.get('actor')}, {ref.get('path')})", ref and ref["actor"]["kind"] == "service-account" and ref["status"] == 403)
    ops = get(owner, "/operator/audit", cursor=op_start, limit=500, outcome="denied").json().get("entries", [])
    bad = [e for e in ops if e["actor"] is None and e["status"] == 401 and e["path"] == f"/v1/orgs/{ORG}/assets"]
    check(f"a bad token twice: one entry, a repeat, in the installation's log ({[(e['code'], e['repeats']) for e in bad]})", len(bad) == 1 and bad[0]["repeats"] == 1)

    print("Reading")
    den = get(owner, f"/orgs/{ORG}/audit", cursor=start, outcome="denied").json()["entries"]
    acc = get(owner, f"/orgs/{ORG}/audit", cursor=start, action="access.").json()["entries"]
    check(f"filters: refused {len(den)}, access {len(acc)}", den and all(e["outcome"] == "denied" for e in den) and acc and all(e["action"].startswith("access.") for e in acc))
    one = get(owner, f"/orgs/{ORG}/audit", cursor=start, limit=1).json()
    two = get(owner, f"/orgs/{ORG}/audit", cursor=one["cursor"], limit=1).json()
    check(f"pages after a cursor ({one['entries'][0]['seq']} then {two['entries'][0]['seq']})", one["more"] and two["entries"][0]["seq"] > one["entries"][0]["seq"])
    nd = get(owner, f"/orgs/{ORG}/audit", cursor=start, format="ndjson")
    lines = [json.loads(x) for x in nd.text.strip().split("\n") if x]
    check(f"ndjson for monitoring ({nd.headers.get('content-type')}; {len(lines)} lines; next {nd.headers.get('X-Next-Cursor')})",
          nd.headers.get("content-type", "").startswith("application/x-ndjson") and len(lines) == len(es) and nd.headers.get("X-Next-Cursor") == page["cursor"])
    r = get(sign_in("engineer@example.com"), f"/orgs/{ORG}/audit", latest=5)
    check(f"not for those who don't administer ({r.status_code})", r.status_code == 403)

    print("In the app")
    with sync_playwright() as pw:
        br = pw.chromium.launch()
        ctx, page_, errors = open_signed_in(br, "tester@example.com", "/dashboard/admin/security#audit", wait_ms=2000, viewport={"width": 1400, "height": 1100})
        card = page_.locator("#audit")
        card.locator("[data-part=audit-entries]").wait_for(timeout=60000)
        check(f"Audit log: the latest ({card.locator('tbody tr').count()} rows; {card.locator('tbody tr').first.inner_text()[:90]!r})", card.locator("tbody tr").count() >= 5)
        card.locator("[data-field=audit-outcome]").select_option("denied")
        page_.wait_for_timeout(1500)
        rows = card.locator("tbody tr")
        check(f"refused only ({rows.count()} rows, all refused: {rows.count() == card.locator('tbody tr.denied').count()})", rows.count() >= 1 and rows.count() == card.locator("tbody tr.denied").count())
        card.scroll_into_view_if_needed(); page_.screenshot(path="/out/audit-admin.png", full_page=True)
        check(f"no page errors ({errors[:2]})", not errors)
        br.close()
finally:
    if hook:
        DB.execute("delete from records where kind in ('webhooks', 'webhook_deliveries') and (id = %s or data->>'hookId' = %s)", (hook, hook))
    api(owner, "PUT", "/operator/edition", {"level": tier_before})

print(f"{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if results and all(results) else "FAIL")
sys.exit(0 if all(results) else 1)
