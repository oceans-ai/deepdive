"""API rate limits and quotas (integrations plan I1; functions/src/rate-limits.ts, api/api-limits.ts; docs/API-LIMITS.md):

  - the operator reads and sets the limits; others are refused;
  - a service account with limits agreed for its organisation (5 a minute): 5 calls answered with RateLimit headers
    counting down, the 6th refused with 429 rate-limited and Retry-After;
  - a day's quota for the organisation's service accounts: refused with 429 quota-exceeded once used, X-Quota headers;
  - a person is not held by the service accounts' limits (their own, generous, in the headers);
  - the organisation's use, counted in Postgres, for those who manage its access (calls per account today);
  - back to the edition's limits once cleared;
  - in the app: Admin › Service accounts shows the limits and calls today; the Operator page has the API limits card.

Signs in as tester@example.com (an operator and the demo organisation's owner). Makes a made-up service account and
revokes it; puts the organisation's limits and today's count back.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \\
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 requests 'psycopg[binary]==3.2.3' && python /smoke/api_limits_smoke.py"
"""
import json, sys, time
sys.path.insert(0, "/smoke")
import psycopg, requests
from playwright.sync_api import sync_playwright
from stack import API, api, open_signed_in, sign_in

DB = psycopg.connect("postgresql://deepdive:local-dev-password@localhost:5434/deepdive", autocommit=True)
TOKEN_URL = "http://localhost:8180/realms/deepdive/protocol/openid-connect/token"
ORG = "example.com"
ASSET = "demo-turbine-b07"
RUN = f"al{int(time.time()) % 100000}"
DAY = time.strftime("%Y-%m-%d", time.gmtime())
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}", flush=True)


def raw(tok, method, path, body=None):
    return requests.request(method, f"{API}{path}", json=body, headers={"Authorization": f"Bearer {tok}"}, timeout=60)


owner = sign_in("tester@example.com")
engineer = sign_in("engineer@example.com")
org = DB.execute("select data from records where kind = 'organisations' and id = %s", (ORG,)).fetchone()[0]
saved_limits = org.get("apiLimits")
usage_before = DB.execute("select data from records where kind = 'api_usage' and id = %s", (f"{ORG}~{DAY}",)).fetchone()
account = None
try:
    print("The operator's limits")
    s, v = api(owner, "GET", "/operator/rate-limits")
    check(f"read ({s}; tier {v.get('tier')}; professional {v.get('limits', {}).get('service', {}).get('professional')})",
          s == 200 and v["limits"]["service"]["professional"]["perMinute"] >= 1 and v["defaults"]["service"]["community"]["perMinute"] == 60)
    s, _ = api(engineer, "GET", "/operator/rate-limits")
    check(f"not an operator: refused ({s})", s == 403)

    print("A service account held to 5 a minute")
    s, d = api(owner, "POST", f"/orgs/{ORG}/service-accounts", {"name": f"Limits test {RUN}", "roleId": f"{ORG}--inspector"})
    account = d.get("account", {}).get("id")
    tok = requests.post(TOKEN_URL, data={"grant_type": "client_credentials", "client_id": d["clientId"], "client_secret": d["secret"]}, timeout=30).json()["access_token"]
    s, _ = api(owner, "PUT", f"/operator/orgs/{ORG}/api-limits", {"perMinute": 5, "perDay": None})
    check(f"limits agreed with the organisation ({s})", s == 200)
    answers = [raw(tok, "GET", f"/assets/{ASSET}/sensors") for _ in range(6)]
    left = [a.headers.get("RateLimit-Remaining") for a in answers[:5]]
    check(f"5 answered, counting down ({[a.status_code for a in answers[:5]]}, remaining {left}, limit {answers[0].headers.get('RateLimit-Limit')})",
          all(a.status_code == 200 for a in answers[:5]) and answers[0].headers.get("RateLimit-Limit") == "5" and left[-1] == "0")
    last = answers[5]
    body = last.json() if last.headers.get("content-type", "").startswith("application/json") else {}
    check(f"the 6th refused ({last.status_code}, {body.get('code')}, Retry-After {last.headers.get('Retry-After')}: {body.get('message', '')[:70]})",
          last.status_code == 429 and body.get("code") == "rate-limited" and int(last.headers.get("Retry-After") or 0) >= 1)

    print("A day's quota")
    time.sleep(6)   # what was counted, stored
    used = (DB.execute("select data from records where kind = 'api_usage' and id = %s", (f"{ORG}~{DAY}",)).fetchone() or [{}])[0].get("calls", 0)
    s, _ = api(owner, "PUT", f"/operator/orgs/{ORG}/api-limits", {"perMinute": 1000, "perDay": used + 2})
    quota = [raw(tok, "GET", f"/assets/{ASSET}/sensors") for _ in range(3)]
    qb = quota[2].json() if quota[2].status_code == 429 else {}
    check(f"two more, then the quota ({[q.status_code for q in quota]}, {qb.get('code')}, X-Quota {quota[0].headers.get('X-Quota-Limit')}/{quota[2].headers.get('X-Quota-Remaining')})",
          [q.status_code for q in quota] == [200, 200, 429] and qb.get("code") == "quota-exceeded" and quota[0].headers.get("X-Quota-Limit") == str(used + 2)
          and quota[2].headers.get("X-Quota-Remaining") == "0" and int(quota[2].headers.get("Retry-After") or 0) > 0)

    print("People")
    r = raw(owner, "GET", f"/assets/{ASSET}/sensors")
    check(f"a person is held only by their own ({r.status_code}, limit {r.headers.get('RateLimit-Limit')})", r.status_code == 200 and int(r.headers.get("RateLimit-Limit") or 0) >= 1000)

    print("The organisation's use")
    time.sleep(6)
    s, u = api(owner, "GET", f"/orgs/{ORG}/api-usage")
    today = (u.get("days") or [{}])[0]
    mine = next((a for a in today.get("accounts", []) if a["id"] == account), {})
    check(f"today's calls by the account ({s}; {mine})", s == 200 and today.get("day") == DAY and mine.get("calls") == 7 and mine.get("name") == f"Limits test {RUN}")
    check(f"with its limits ({u.get('limits')})", u.get("limits", {}).get("from") == "organisation" and u["limits"]["perDay"] == used + 2)
    s, _ = api(engineer, "GET", f"/orgs/{ORG}/api-usage")
    check(f"not for those who don't manage its access ({s})", s == 403)

    print("Back to the edition")
    s, d = api(owner, "PUT", f"/operator/orgs/{ORG}/api-limits", {"clear": True})
    tier = api(owner, "GET", "/operator/rate-limits")[1]["tier"]
    r = raw(tok, "GET", f"/assets/{ASSET}/sensors")
    check(f"cleared: the {tier} edition's ({s}, {d.get('limits')}; {r.status_code}, limit {r.headers.get('RateLimit-Limit')})",
          s == 200 and d["limits"]["from"] == tier and r.status_code == 200 and r.headers.get("RateLimit-Limit") == str(d["limits"]["perMinute"]))

    print("In the app")
    with sync_playwright() as p:
        b = p.chromium.launch()
        ctx, page, errors = open_signed_in(b, "tester@example.com", "/dashboard/admin/security#service-accounts", wait_ms=2000, viewport={"width": 1400, "height": 1000})
        card = page.locator("#service-accounts")
        card.locator("[data-part=api-limits]").wait_for(timeout=60000)
        lim = card.locator("[data-part=api-limits]").inner_text()
        calls = card.locator(f"[data-calls='Limits test {RUN}']").inner_text().strip()
        check(f"Admin › Service accounts: the limits and calls today ({lim[:90]!r}; {calls})", "a minute" in lim and calls == "8")
        card.scroll_into_view_if_needed(); page.screenshot(path="/out/api-limits-admin.png", full_page=True)
        page.goto("http://localhost:4200/operator#api-limits", wait_until="load")
        opc = page.locator("[data-card=api-limits]"); opc.locator("[data-part=limits]").wait_for(timeout=60000)
        check(f"the Operator page's API limits card ({opc.locator('tr.on th').inner_text()!r} marked)",
              opc.locator("tr[data-tier]").count() == 3 and "this installation" in opc.locator("tr.on th").inner_text())
        opc.scroll_into_view_if_needed(); page.screenshot(path="/out/api-limits-operator.png", full_page=True)
        check(f"no page errors ({errors[:2]})", not errors)
        b.close()
finally:
    api(owner, "PUT", f"/operator/orgs/{ORG}/api-limits", {"perMinute": saved_limits["perMinute"], "perDay": saved_limits.get("perDay")} if saved_limits else {"clear": True})
    if account:
        api(owner, "DELETE", f"/service-accounts/{account}")
    time.sleep(6)
    if usage_before:
        DB.execute("update records set data = %s where kind = 'api_usage' and id = %s", (json.dumps(usage_before[0]), f"{ORG}~{DAY}"))
    else:
        DB.execute("delete from records where kind = 'api_usage' and id = %s", (f"{ORG}~{DAY}",))

print(f"{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if results and all(results) else "FAIL")
sys.exit(0 if all(results) else 1)
