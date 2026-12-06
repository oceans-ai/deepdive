"""An organisation on grants set up in the app (workspace/org-access.component.ts; platform plan, identity B3), signed
in through Keycloak against the platform API on Postgres: its administrator switches its role names to the solar pack,
makes a role of its own, gives a member a role for the whole organisation and ends it, invites someone as Inspector on
one asset and withdraws the invitation.

Needs the dev stack's Postgres profile (keycloak, api-pg) and the frontend dev server. Made-up organisation and people;
removes them. Screenshots to /out (orgsetup_*.png).

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 requests 'psycopg[binary]==3.2.3' && python /smoke/org_setup_ui_smoke.py"
"""
import json, re, time
import psycopg, requests
from playwright.sync_api import sync_playwright

APP, KC, API = "http://localhost:4200", "http://localhost:8180", "http://localhost:5014"
PG = "postgresql://deepdive:local-dev-password@localhost:5434/deepdive"
ADMIN, ENG = ("tester@example.com", "6xe9MyB81TGS9tHNhrka8941qKy2"), ("engineer@example.com", "2f02x5zQy3TtF3FxBpgtQ77EfzIo")
RUN = f"os{int(time.time()) % 100000}"
ORG, SITE, A1 = f"{RUN}.example", f"{RUN}-site", f"{RUN}-asset"
NEW = f"{RUN}-invitee@example.com"
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}")


db = psycopg.connect(PG, autocommit=True)
put = lambda kind, id, data: db.execute("insert into records (kind, id, data) values (%s, %s, %s) on conflict (kind, id) do update set data = excluded.data",
                                        (kind, id, json.dumps(data)))
get = lambda kind, id: (db.execute("select data from records where kind = %s and id = %s", (kind, id)).fetchone() or [None])[0]
now = {"$time": time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime(time.time() - 60))}
saved = {u: get("users", u) for _, u in (ADMIN, ENG)}
try:
    put("users", ADMIN[1], {**(saved[ADMIN[1]] or {}), "email": ADMIN[0], "displayName": "Made-up Admin", "domain": ORG})
    put("users", ENG[1], {**(saved[ENG[1]] or {}), "email": ENG[0], "displayName": "Made-up Engineer"})
    put("organisations", ORG, {"name": f"Setup org {RUN}", "accessModel": "grants", "kind": "enterprise", "deploymentMode": "asset-owner",
                               "memberIds": [ADMIN[1], ENG[1]], "roles": {ADMIN[1]: "admin", ENG[1]: "engineer"}})
    put("sites", SITE, {"name": f"Site {RUN}", "domain": ORG, "ownerOrg": ORG})
    put("assets", A1, {"assetName": f"Asset {RUN}", "domain": ORG, "ownerOrg": ORG, "siteId": SITE})
    for e, u in (ADMIN, ENG):
        put("memberships", f"{ORG}--{u}", {"uid": u, "orgId": ORG, "type": "employee", "status": "active", "start": now})
    put("functional_roles", f"{ORG}--org-admin", {"orgId": ORG, "key": "org-admin", "name": "Organisation Admin", "permissions": ["administer", "manage-access"], "version": 1})
    put("role_grants", f"{RUN}-g1", {"uid": ADMIN[1], "orgId": ORG, "membershipId": f"{ORG}--{ADMIN[1]}", "roleId": f"{ORG}--org-admin", "scope": {"kind": "org", "id": ORG}, "start": now})
    time.sleep(6)
    tok = requests.post(f"{KC}/realms/deepdive/protocol/openid-connect/token", data={"grant_type": "password", "client_id": "deepdive-app", "username": ADMIN[0],
                                                                                     "password": "local-dev-password"}, timeout=30).json()["access_token"]
    H = {"Authorization": f"Bearer {tok}"}
    requests.post(f"{API}/v1/orgs/{ORG}/roles/pack", json={"pack": "generic"}, headers=H, timeout=30)
    roles = {r["key"]: r["id"] for r in requests.get(f"{API}/v1/orgs/{ORG}/roles", headers=H, timeout=30).json()["roles"]}
    # the administrator works in it too (granted by the setup: an administrator never grants themselves), the engineer
    # an Inspector on the asset
    put("role_grants", f"{RUN}-g2", {"uid": ADMIN[1], "orgId": ORG, "membershipId": f"{ORG}--{ADMIN[1]}", "roleId": roles["inspector"], "scope": {"kind": "org", "id": ORG}, "start": now})
    r = requests.post(f"{API}/v1/orgs/{ORG}/grants", json={"uid": ENG[1], "roleId": roles["inspector"], "scope": {"kind": "asset", "id": A1}}, headers=H, timeout=30)
    assert r.status_code == 201, r.text
    time.sleep(6)

    def pick(page, select_id, text):
        page.locator(f"#{select_id}").click(); page.wait_for_timeout(400)
        page.locator("mat-option", has_text=text).first.click(); page.wait_for_timeout(300)

    with sync_playwright() as p:
        b = p.chromium.launch()
        page = b.new_page(viewport={"width": 1440, "height": 1000})
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)[:200]))
        console = []
        page.on("console", lambda m: console.append(m.text[:300]) if m.type == "error" else None)
        try:
            page.goto(f"{APP}/?signin=keycloak", wait_until="load")
            page.wait_for_url(re.compile(rf"^{KC}/.*"), timeout=30000)
            page.fill("#username", ADMIN[0]); (page.locator("#password").count() or (page.click("#kc-login"), page.wait_for_selector("#password"))); page.fill("#password", "local-dev-password"); page.click("#kc-login")
            page.wait_for_url(re.compile(rf"^{APP}/dashboard.*"), timeout=60000); page.wait_for_timeout(6000)
            page.goto(f"{APP}/dashboard/admin/people", wait_until="load"); page.wait_for_timeout(7000)
            page.locator("app-org-access").scroll_into_view_if_needed()
            page.screenshot(path="/out/orgsetup_1_page.png", full_page=True)
            card = page.locator("app-org-access")
            check("on grants, the page shows roles and people (not today's member roles)", card.count() == 1 and page.get_by_text("Standards reviewer").count() == 0)
            check("the default roles, each with what it can do in plain words",
                  card.locator("tr[data-role]").count() == 8 and "Add and edit data" in card.locator("tr[data-role=inspector]").inner_text())
            check("its members, with their roles and where they apply", "Inspector" in card.locator(f"tr[data-uid='{ENG[1]}']").inner_text()
                  and f"Asset: Asset {RUN}" in card.locator(f"tr[data-uid='{ENG[1]}']").inner_text())

            print("The readiness check")
            rd = card.locator("#readiness")
            check(f"before going live: things to look at ({rd.locator('.ready__head').inner_text().strip()!r})",
                  rd.count() == 1 and "Before going live" in rd.inner_text())
            check("the site has no Accountable Owner, and the organisation one administrator",
                  "None" in rd.locator(f"tr[data-site='{SITE}']").inner_text() and rd.locator("[data-check=admins] .st-warning").count() == 1)
            page.screenshot(path="/out/orgsetup_0_readiness.png", full_page=True)

            print("Role names from the solar pack")
            pick(page, "role-pack", "Solar")
            card.get_by_role("button", name="Use these names").click(); page.wait_for_timeout(3000)
            check("the roles take the solar names", "Asset Manager" in card.locator("tr[data-role=accountable-owner]").inner_text()
                  and "Performance Engineer" in card.locator("tr[data-role=integrity-engineer]").inner_text())

            print("A role of its own")
            card.get_by_role("button", name=re.compile("New role")).click(); page.wait_for_timeout(500)
            page.fill("#role-name", f"Drone Data Uploader {RUN}")
            card.locator("mat-checkbox[data-perm=contribute] input").check(force=True)
            page.screenshot(path="/out/orgsetup_2_role.png", full_page=True)
            page.click("#role-save"); page.wait_for_timeout(3000)
            row = card.locator("tr[data-role]", has_text=f"Drone Data Uploader {RUN}")
            check("made: seeing and adding data", row.count() == 1 and "See the data" in row.inner_text() and "Add and edit data" in row.inner_text())

            print("Giving a role and ending it")
            card.locator(f"tr[data-uid='{ENG[1]}'] button[mattooltip='Give a role'], tr[data-uid='{ENG[1]}'] button[aria-label^='Give a role']").first.click()
            page.wait_for_timeout(500)
            erow = card.locator(f"tr[data-uid='{ENG[1]}']")
            erow.locator("mat-select[name=addRole]").click(); page.wait_for_timeout(400)
            page.locator("mat-option", has_text="Quality Checker").first.click(); page.wait_for_timeout(300)
            erow.get_by_role("button", name="Give", exact=True).click(); page.wait_for_timeout(3000)
            check("the engineer is a Quality Checker for the whole organisation too",
                  "Quality Checker" in card.locator(f"tr[data-uid='{ENG[1]}']").inner_text())
            card.locator(f"tr[data-uid='{ENG[1]}'] button[aria-label='End Quality Checker']").click(); page.wait_for_timeout(3000)
            check("and no longer, once ended", "Quality Checker" not in card.locator(f"tr[data-uid='{ENG[1]}']").inner_text())

            print("Inviting")
            card.get_by_role("button", name=re.compile("Invite someone")).click(); page.wait_for_timeout(500)
            page.fill("#invite-email", NEW)
            pick(page, "invite-role-0", "Inspector")
            pick(page, "invite-scope-0", f"Asset: Asset {RUN}")
            page.screenshot(path="/out/orgsetup_3_invite.png", full_page=True)
            page.click("#invite-send"); page.wait_for_timeout(4000)
            check("invited: waiting for an answer, as Inspector on the asset",
                  NEW in card.inner_text() and f"Asset {RUN}" in card.locator("tr", has_text=NEW).inner_text())
            page.screenshot(path="/out/orgsetup_4_waiting.png", full_page=True)
            card.locator("tr", has_text=NEW).locator("button[aria-label='Withdraw invitation']").click(); page.wait_for_timeout(3000)
            check("and withdrawn", NEW not in card.inner_text())
            check(f"no page errors ({errors[:2]})", not errors)
        except Exception:
            print("console errors:", console[-5:])
            page.screenshot(path="/out/orgsetup_failed.png", full_page=True)
            raise
        finally:
            b.close()
finally:
    db.execute("delete from records where id like %s", (f"{RUN}%",))
    db.execute("delete from records where kind in ('role_grants', 'memberships', 'functional_roles', 'role_versions', 'invitations') and data->>'orgId' = %s", (ORG,))
    for u, d in saved.items():
        if d is None:
            db.execute("delete from records where kind = 'users' and id = %s", (u,))
        else:
            put("users", u, d)
    KA = {"Authorization": "Bearer " + requests.post(f"{KC}/realms/master/protocol/openid-connect/token", data={
        "grant_type": "password", "client_id": "admin-cli", "username": "admin", "password": "local-dev-admin"}, timeout=30).json()["access_token"]}
    for u in requests.get(f"{KC}/admin/realms/deepdive/users", params={"email": NEW, "exact": "true"}, headers=KA, timeout=30).json():
        requests.delete(f"{KC}/admin/realms/deepdive/users/{u['id']}", headers=KA, timeout=30)

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
