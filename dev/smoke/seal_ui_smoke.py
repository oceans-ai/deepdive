"""A sealed inspection in the app (workspace/inspection-seal.component.ts; blueprint 14.8), signed in through Keycloak
against the platform API on Postgres: the inspection sealed (through the API); someone who can see it opens it, sees
it is sealed and asks for a change to one finding; its Accountable Owner sees the request waiting, accepts it, and the
inspection shows the amendment open and what it reopens.

Needs the dev stack's Postgres profile (keycloak, api-pg) and the frontend dev server. Made-up organisation; removes
it. Screenshots to /out (seal_*.png).

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 requests 'psycopg[binary]==3.2.3' && python /smoke/seal_ui_smoke.py"
"""
import json, re, time
import psycopg, requests
from playwright.sync_api import sync_playwright

APP, KC, API = "http://localhost:4200", "http://localhost:8180", "http://localhost:5014"
PG = "postgresql://deepdive:local-dev-password@localhost:5434/deepdive"
AO, VIEWER = ("tester@example.com", "6xe9MyB81TGS9tHNhrka8941qKy2"), ("client@client.example", "4XMUzLzExLLxpmra3pj0MmtjQOyD")
AUTHOR = ("engineer@example.com", "2f02x5zQy3TtF3FxBpgtQ77EfzIo")      # writes the report (its author never approves it: C4)
RUN = f"su{int(time.time()) % 100000}x"
ORG, A1, P, IMG, EV = f"{RUN}.example", f"{RUN}-asset", f"{RUN}-insp", f"{RUN}-img", f"{RUN}-ev"
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}")


db = psycopg.connect(PG, autocommit=True)
put = lambda kind, id, data: db.execute("insert into records (kind, id, data) values (%s, %s, %s) on conflict (kind, id) do update set data = excluded.data",
                                        (kind, id, json.dumps(data)))
get = lambda kind, id: (db.execute("select data from records where kind = %s and id = %s", (kind, id)).fetchone() or [None])[0]
now = {"$time": time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime(time.time() - 60))}
saved = {u: get("users", u) for _, u in (AO, VIEWER, AUTHOR)}
try:
    put("users", AO[1], {**(saved[AO[1]] or {}), "email": AO[0], "displayName": "Made-up Asset Manager", "domain": ORG})
    put("users", VIEWER[1], {**(saved[VIEWER[1]] or {}), "email": VIEWER[0], "displayName": "Made-up Client Reviewer", "domain": ORG})
    put("users", AUTHOR[1], {**(saved[AUTHOR[1]] or {}), "email": AUTHOR[0], "displayName": "Made-up Inspector", "domain": ORG})
    put("organisations", ORG, {"name": f"Seal org {RUN}", "accessModel": "grants", "kind": "enterprise", "memberIds": [AO[1], VIEWER[1]],
                               "roles": {AO[1]: "admin", VIEWER[1]: "viewer"}})
    for k, perms in {"inspector": ["view", "contribute", "review"], "asset-manager": ["view", "review", "approve", "manage-access"], "viewer": ["view"]}.items():
        put("functional_roles", f"{ORG}--{k}", {"orgId": ORG, "key": k, "name": k, "permissions": perms, "version": 1, **({"accountable": True} if k == "asset-manager" else {})})
    for (email, u), keys in ((AO, ["inspector", "asset-manager"]), (VIEWER, ["viewer"]), (AUTHOR, ["inspector"])):
        put("memberships", f"{ORG}--{u}", {"uid": u, "orgId": ORG, "type": "employee", "status": "active", "start": now})
        for k in keys:
            put("role_grants", f"{RUN}-{u[:6]}-{k}", {"uid": u, "orgId": ORG, "membershipId": f"{ORG}--{u}", "roleId": f"{ORG}--{k}", "scope": {"kind": "org", "id": ORG}, "start": now})
    put("assets", A1, {"assetName": f"Turbine {RUN}", "domain": ORG, "ownerOrg": ORG})
    put("projects", P, {"name": f"Inspection {RUN}", "domain": ORG, "ownerOrg": ORG, "assetId": A1, "inspectionDate": "2026-06-01", "people": {AO[1]: {"role": "owner"}}})
    put("images", IMG, {"projectId": P, "assetId": A1, "domain": ORG, "name": "img.jpg", "width": 100, "height": 100})
    put("evidence", EV, {"source": {"collection": "images", "id": IMG}, "projectId": P, "assetId": A1, "domain": ORG})
    time.sleep(6)
    tok = requests.post(f"{KC}/realms/deepdive/protocol/openid-connect/token", data={"grant_type": "password", "client_id": "deepdive-app", "username": AO[0],
                                                                                     "password": "local-dev-password"}, timeout=30).json()["access_token"]
    H = {"Authorization": f"Bearer {tok}"}
    f1 = requests.post(f"{API}/v1/findings", json={"evidenceId": EV, "geometry": {"shape": "rectangle", "points": [10, 10, 40, 10, 40, 40, 10, 40]}, "defectClass": "Crack"},
                       headers=H, timeout=30).json()["id"]
    atok = requests.post(f"{KC}/realms/deepdive/protocol/openid-connect/token", data={"grant_type": "password", "client_id": "deepdive-app", "username": AUTHOR[0],
                                                                                      "password": "local-dev-password"}, timeout=30).json()["access_token"]
    rid = requests.post(f"{API}/v1/inspections/{P}/html-reports", json={"name": "Report"}, headers={"Authorization": f"Bearer {atok}"}, timeout=30).json()["id"]
    requests.post(f"{API}/v1/html-reports/{rid}/lock", json={"lock": True}, headers={"Authorization": f"Bearer {atok}"}, timeout=30)      # locked, then signed (I3)
    r = requests.post(f"{API}/v1/reports/{rid}/reviewed", json={"type": "approver"}, headers=H, timeout=30)
    assert r.json().get("sealed"), r.text

    with sync_playwright() as p:
        b = p.chromium.launch()
        errors = []

        def signed_in(email):
            ctx = b.new_context(viewport={"width": 1440, "height": 1000})
            page = ctx.new_page()
            page.on("pageerror", lambda e: errors.append(str(e)[:200]))
            page.goto(f"{APP}/?signin=keycloak", wait_until="load")
            page.wait_for_url(re.compile(rf"^{KC}/.*"), timeout=30000)
            page.fill("#username", email); (page.locator("#password").count() or (page.click("#kc-login"), page.wait_for_selector("#password"))); page.fill("#password", "local-dev-password"); page.click("#kc-login")
            page.wait_for_url(re.compile(rf"^{APP}/dashboard.*"), timeout=60000); page.wait_for_timeout(5000)
            page.goto(f"{APP}/dashboard/projects/{P}/team", wait_until="load"); page.wait_for_timeout(6000)
            return ctx, page

        print("Someone who sees it asks for a change")
        ctx, page = signed_in(VIEWER[0])
        banner = page.locator("#seal-banner")
        check("the inspection shows it is sealed", banner.count() == 1 and "Sealed: revision 1" in banner.inner_text())
        page.click("#seal-open"); page.wait_for_timeout(800)
        page.fill("#cr-reason", "The crack is longer than drawn")
        page.locator(f"mat-checkbox[data-finding='{f1}'] input").check(force=True)
        page.screenshot(path="/out/seal_1_request.png")
        page.click("#cr-send"); page.wait_for_timeout(3000)
        check("the request is listed, open", "The crack is longer than drawn" in page.locator("app-inspection-seal").inner_text())
        ctx.close()

        print("Its Accountable Owner decides")
        ctx, page = signed_in(AO[0])
        banner = page.locator("#seal-banner")
        check(f"sees one waiting for their decision ({banner.inner_text()[:80]!r})", "1 waiting for your decision" in banner.inner_text())
        page.click("#seal-open"); page.wait_for_timeout(800)
        page.screenshot(path="/out/seal_2_decide.png")
        page.locator("[data-request]").first.get_by_role("button", name=re.compile("^Accept")).click(); page.wait_for_timeout(3000)
        page.screenshot(path="/out/seal_3_amending.png")
        banner = page.locator("#seal-banner")
        check(f"accepted: the amendment is open, and what it reopens ({banner.inner_text()[:120]!r})",
              "Amendment open: revision 2" in banner.inner_text() and "Crack" in banner.inner_text())
        ctx.close()
        check(f"no page errors ({errors[:2]})", not errors)
        b.close()
finally:
    db.execute("delete from records where id like %s", (f"{RUN}%",))
    db.execute("delete from records where kind in ('findings', 'reports', 'seals', 'change_requests', 'finding_versions', 'annotations', 'tags') "
               "and (data->>'projectId' = %s or data->'reportData'->>'projectId' = %s)", (P, P))
    db.execute("delete from records where kind in ('role_grants', 'memberships', 'functional_roles') and data->>'orgId' = %s", (ORG,))
    for u, d in saved.items():
        if d is None:
            db.execute("delete from records where kind = 'users' and id = %s", (u,))
        else:
            put("users", u, d)

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
