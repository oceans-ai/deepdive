"""Claiming a managed enterprise in the app (workspace/org-engagements.component.ts; identity C2), signed in through
Keycloak against the platform API on Postgres: the vendor's administrator, on their Organisation page, invites the
managed client's administrator; once they've accepted, the client's administrator sees "Managed by" and takes it over.

Needs the dev stack's Postgres profile (keycloak, api-pg, jobs, mail) and the frontend dev server. Made-up
organisations; removes them. Screenshots to /out (claim_*.png).

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 requests 'psycopg[binary]==3.2.3' && python /smoke/claim_ui_smoke.py"
"""
import json, re, time
import psycopg, requests
from playwright.sync_api import sync_playwright

APP, KC, API, MAIL = "http://localhost:4200", "http://localhost:8180", "http://localhost:5014", "http://localhost:8026"
PG = "postgresql://deepdive:local-dev-password@localhost:5434/deepdive"
VENA, CLI = ("engineer@example.com", "2f02x5zQy3TtF3FxBpgtQ77EfzIo"), ("client@client.example", "4XMUzLzExLLxpmra3pj0MmtjQOyD")
RUN = f"cu{int(time.time()) % 100000}"
VEN, ENT = f"{RUN}-inspect.example", f"{RUN}-client"
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}")


db = psycopg.connect(PG, autocommit=True)
put = lambda kind, id, data: db.execute("insert into records (kind, id, data) values (%s, %s, %s) on conflict (kind, id) do update set data = excluded.data",
                                        (kind, id, json.dumps(data)))
get = lambda kind, id: (db.execute("select data from records where kind = %s and id = %s", (kind, id)).fetchone() or [None])[0]
now = {"$time": time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime(time.time() - 60))}
saved = {u: get("users", u) for _, u in (VENA, CLI)}
old = requests.get(f"{MAIL}/api/v1/search", params={"query": f"to:{CLI[0]}"}, timeout=10).json().get("messages", [])
if old:
    requests.delete(f"{MAIL}/api/v1/messages", json={"IDs": [m["ID"] for m in old]}, timeout=10)
try:
    put("users", VENA[1], {**(saved[VENA[1]] or {}), "email": VENA[0], "displayName": "Made-up Vendor Admin", "domain": VEN})
    put("users", CLI[1], {**(saved[CLI[1]] or {}), "email": CLI[0], "displayName": "Made-up Client Admin", "domain": ENT})
    put("organisations", VEN, {"name": f"Inspection firm {RUN}", "accessModel": "grants", "kind": "vendor", "memberIds": [VENA[1]], "roles": {VENA[1]: "admin"}})
    put("organisations", ENT, {"name": f"Client {RUN}", "accessModel": "grants", "kind": "enterprise", "managedBy": VEN, "memberIds": [], "roles": {}})
    for org in (VEN, ENT):
        for k, p in (("org-admin", ["administer", "manage-access"]), ("inspector", ["view", "contribute", "review"])):
            put("functional_roles", f"{org}--{k}", {"orgId": org, "key": k, "name": k, "permissions": p, "version": 1})
    put("memberships", f"{VEN}--{VENA[1]}", {"uid": VENA[1], "orgId": VEN, "type": "employee", "status": "active", "start": now})
    put("role_grants", f"{RUN}-ven", {"uid": VENA[1], "orgId": VEN, "membershipId": f"{VEN}--{VENA[1]}", "roleId": f"{VEN}--org-admin", "scope": {"kind": "org", "id": VEN}, "start": now})
    put("engagements", f"{ENT}--{VEN}", {"enterprise": ENT, "vendor": VEN, "scopes": [{"kind": "org", "id": ENT}], "allStaff": True, "history": "approved_full",
                                          "ceiling": ["view", "contribute", "review"], "status": "active", "start": now})
    time.sleep(6)

    with sync_playwright() as p:
        b = p.chromium.launch()
        errors = []

        def signed_in(email, section="organisation"):
            ctx = b.new_context(viewport={"width": 1440, "height": 1100})
            page = ctx.new_page()
            page.on("pageerror", lambda e: errors.append(str(e)[:200]))
            page.goto(f"{APP}/?signin=keycloak", wait_until="load")
            page.wait_for_url(re.compile(rf"^{KC}/.*"), timeout=30000)
            page.fill("#username", email); (page.locator("#password").count() or (page.click("#kc-login"), page.wait_for_selector("#password"))); page.fill("#password", "local-dev-password"); page.click("#kc-login")
            page.wait_for_url(re.compile(rf"^{APP}/dashboard.*"), timeout=60000); page.wait_for_timeout(5000)
            page.goto(f"{APP}/dashboard/admin/{section}", wait_until="load"); page.wait_for_timeout(7000)
            return ctx, page

        print("The vendor's administrator invites the client's")
        ctx, page = signed_in(VENA[0], "people#engagements")   # (the client's enterprise: People and roles › Engagements)
        box = page.locator(f"[data-claim='{ENT}']")
        check("their client shows as managed by them, with an invitation form", box.count() == 1)
        if not box.count():
            page.screenshot(path="/out/claim_failed.png", full_page=True)
        box.locator("input").fill(CLI[0])
        page.screenshot(path="/out/claim_1_invite.png", full_page=True)
        box.get_by_role("button", name="Invite their administrator").click(); page.wait_for_timeout(3000)
        ctx.close()
        m = None
        for _ in range(30):
            found = [x for x in requests.get(f"{MAIL}/api/v1/search", params={"query": f"to:{CLI[0]}"}, timeout=10).json().get("messages", [])]
            if found:
                m = requests.get(f"{MAIL}/api/v1/message/{found[0]['ID']}", timeout=10).json(); break
            time.sleep(1)
        t = re.search(r"/join/([A-Za-z0-9_-]{20,})", (m or {}).get("HTML", ""))
        check("the invitation is emailed", t is not None)
        tok = requests.post(f"{KC}/realms/deepdive/protocol/openid-connect/token", data={"grant_type": "password", "client_id": "deepdive-app", "username": CLI[0],
                                                                                         "password": "local-dev-password"}, timeout=30).json()["access_token"]
        r = requests.post(f"{API}/v1/invitations/by-token/{t.group(1) if t else 'x'}/accept", headers={"Authorization": f"Bearer {tok}"}, timeout=30)
        check(f"they accept ({r.status_code})", r.status_code == 200)
        time.sleep(6)

        print("The client's administrator takes it over")
        ctx, page = signed_in(CLI[0])
        banner = page.locator("#managed-banner")
        check(f"sees who manages it ({banner.inner_text()[:60] if banner.count() else ''!r})", banner.count() == 1 and f"Managed by Inspection firm {RUN}" in banner.inner_text())
        page.screenshot(path="/out/claim_2_banner.png")
        page.on("dialog", lambda d: d.accept())
        page.click("#claim-org"); page.wait_for_timeout(4000)
        page.screenshot(path="/out/claim_3_done.png")
        org = get("organisations", ENT) or {}
        check("taken over: it runs itself", not org.get("managedBy") and org.get("claimedBy") == CLI[1])
        check("the banner is gone", page.locator("#managed-banner").count() == 0)
        ctx.close()
        check(f"no page errors ({errors[:2]})", not errors)
        b.close()
finally:
    db.execute("delete from records where id like %s", (f"{RUN}%",))
    db.execute("delete from records where kind in ('role_grants', 'memberships', 'functional_roles', 'engagements', 'invitations') and (data->>'orgId' in (%s, %s) or data->>'enterprise' = %s)",
               (VEN, ENT, ENT))
    for u, d in saved.items():
        if d is None:
            db.execute("delete from records where kind = 'users' and id = %s", (u,))
        else:
            put("users", u, d)

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
