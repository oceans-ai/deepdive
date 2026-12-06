"""Joining by invitation, end to end in the browser (platform plan, identity B2): an organisation on grants invites a
made-up newcomer as Inspector on one asset; the invitation email (deepdive's look, saying who invited them to what)
reaches the local Mailpit; its link signs them in through Keycloak's invitation step to set up their account (accept
the terms, set a password, give a name) in one go, back to the invitation in the app without signing in again; they
accept, and the asset is on their home page.

Needs the dev stack's Postgres profile (keycloak with the theme, api-pg, jobs, mail) and the frontend dev server.
Removes what it makes. Screenshots to /out (invite_*.png).

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 requests 'psycopg[binary]==3.2.3' && python /smoke/invitations_ui_smoke.py"
"""
import json, re, time
import psycopg, requests
from playwright.sync_api import sync_playwright

APP, KC, API, MAIL = "http://localhost:4200", "http://localhost:8180", "http://localhost:5014", "http://localhost:8026"
PG = "postgresql://deepdive:local-dev-password@localhost:5434/deepdive"
ADMIN, ADMIN_EMAIL = "6xe9MyB81TGS9tHNhrka8941qKy2", "tester@example.com"
RUN = f"ij{int(time.time()) % 100000}"
ORG, A1, A2 = f"{RUN}.example", f"{RUN}-asset", f"{RUN}-other"
NEW, PW = f"{RUN}-newcomer@example.com", "made-up newcomer pw 1"
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}")


db = psycopg.connect(PG, autocommit=True)
put = lambda kind, id, data: db.execute("insert into records (kind, id, data) values (%s, %s, %s) on conflict (kind, id) do update set data = excluded.data",
                                        (kind, id, json.dumps(data)))
get = lambda kind, id: (db.execute("select data from records where kind = %s and id = %s", (kind, id)).fetchone() or [None])[0]
now = {"$time": time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime(time.time() - 60))}
saved_admin = get("users", ADMIN)
kc_admin = requests.post(f"{KC}/realms/master/protocol/openid-connect/token", data={"grant_type": "password", "client_id": "admin-cli",
                                                                                     "username": "admin", "password": "local-dev-admin"}, timeout=30).json()["access_token"]
KA = {"Authorization": f"Bearer {kc_admin}"}
new_uid = None
try:
    put("users", ADMIN, {**(saved_admin or {}), "email": ADMIN_EMAIL, "displayName": "Made-up Admin"})
    put("organisations", ORG, {"name": f"Joining org {RUN}", "accessModel": "grants", "kind": "enterprise", "memberIds": [ADMIN], "roles": {ADMIN: "admin"}})
    put("assets", A1, {"assetName": f"Invited asset {RUN}", "domain": ORG, "ownerOrg": ORG})
    put("assets", A2, {"assetName": f"Other asset {RUN}", "domain": ORG, "ownerOrg": ORG})
    put("memberships", f"{ORG}--{ADMIN}", {"uid": ADMIN, "orgId": ORG, "type": "employee", "status": "active", "start": now})
    put("functional_roles", f"{ORG}--org-admin", {"orgId": ORG, "key": "org-admin", "name": "Organisation Admin", "permissions": ["administer", "manage-access"], "version": 1})
    put("role_grants", f"{RUN}-g", {"uid": ADMIN, "orgId": ORG, "membershipId": f"{ORG}--{ADMIN}", "roleId": f"{ORG}--org-admin", "scope": {"kind": "org", "id": ORG}, "start": now})
    time.sleep(6)
    tok = requests.post(f"{KC}/realms/deepdive/protocol/openid-connect/token", data={"grant_type": "password", "client_id": "deepdive-app",
                                                                                     "username": ADMIN_EMAIL, "password": "local-dev-password"}, timeout=30).json()["access_token"]
    H = {"Authorization": f"Bearer {tok}"}
    requests.post(f"{API}/v1/orgs/{ORG}/roles/pack", json={"pack": "generic"}, headers=H, timeout=30)
    roles = {x["key"]: x["id"] for x in requests.get(f"{API}/v1/orgs/{ORG}/roles", headers=H, timeout=30).json()["roles"]}

    print("The invitation")
    r = requests.post(f"{API}/v1/orgs/{ORG}/invitations", json={"email": NEW, "grants": [{"roleId": roles["inspector"], "scope": {"kind": "asset", "id": A1}}]},
                      headers=H, timeout=60)
    check(f"the administrator invites a newcomer as Inspector on one asset ({r.status_code} {r.json()})", r.status_code == 201 and r.json().get("newAccount"))
    msg = None
    for _ in range(30):
        found = requests.get(f"{MAIL}/api/v1/search", params={"query": f"to:{NEW}"}, timeout=10).json().get("messages", [])
        if found:
            msg = requests.get(f"{MAIL}/api/v1/message/{found[0]['ID']}", timeout=10).json()
            break
        time.sleep(1)
    html = (msg or {}).get("HTML", "")
    check(f"the invitation email: '{(msg or {}).get('Subject')}'", msg and msg["Subject"] == f"Made-up Admin invited you to Joining org {RUN} on deepdive")
    check("saying who invited them, to what, as what", f"Join Joining org {RUN} on deepdive" in html and "Inspector" in html and "Set up your account" in html)
    link = re.search(r'href="(http://localhost:4200/join/[^"]+)"', html)
    link = link.group(1).replace("&amp;", "&") if link else None
    check("with its link, carrying the ticket", bool(link) and "?t=" in link)

    with sync_playwright() as p:
        b = p.chromium.launch()
        page = b.new_page(viewport={"width": 1280, "height": 860})
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)[:200]))
        try:
            page.goto(f"{MAIL}/view/{msg['ID']}.html", wait_until="load")
            page.screenshot(path="/out/invite_1_email.png", full_page=True)

            print("Keycloak's pages")
            page.goto(link, wait_until="load")       # the app first, which sends them to Keycloak with the ticket
            page.wait_for_url(re.compile(rf"^{KC}/.*"), timeout=30000)
            page.wait_for_load_state("networkidle")
            seen = []
            for step in range(8):
                if page.url.startswith(APP):
                    break
                if page.locator("#password-new").count():
                    seen.append("password"); page.screenshot(path="/out/invite_2_password.png")
                    page.fill("#password-new", PW); page.fill("#password-confirm", PW)
                    page.locator("input[type=submit], button[type=submit]").first.click()
                elif page.locator("#kc-accept").count():
                    seen.append("terms"); page.screenshot(path="/out/invite_3_terms.png")
                    page.click("#kc-accept")
                elif page.locator("#firstName").count():
                    seen.append("profile"); page.screenshot(path="/out/invite_4_profile.png")
                    page.fill("#firstName", "Made-up"); page.fill("#lastName", "Newcomer")
                    page.locator("input[type=submit]").first.click()
                elif page.locator("#username").count():
                    seen.append("sign in"); page.fill("#username", NEW); (page.locator("#password").count() or (page.click("#kc-login"), page.wait_for_selector("#password"))); page.fill("#password", PW); page.click("#kc-login")
                elif page.locator("#dd-continue").count():
                    first = "continue" not in seen
                    seen.append("continue" if first else "done")
                    page.screenshot(path="/out/invite_2a_start.png" if first else "/out/invite_5_done.png")
                    page.click("#dd-continue")
                else:
                    page.screenshot(path=f"/out/invite_x_{step}.png"); seen.append("?")
                page.wait_for_load_state("networkidle")
            # (no terms in Keycloak: an installation's own terms are accepted in the app, once its operator publishes them: legal.ts)
            check(f"set a password, give a name ({' > '.join(seen)})", {"password", "profile"} <= set(seen) and "terms" not in seen)
            check("without signing in again (no sign-in form on the way)", "sign in" not in seen)
            page.wait_for_url(re.compile(rf"^{APP}/join/.*"), timeout=60000)
            page.wait_for_timeout(5000)
            page.screenshot(path="/out/invite_6_join.png")
            body = page.locator("body").inner_text()
            check(f"the ticket isn't left in the address ({page.url})", "?t=" not in page.url)
            check(f"back in the app, the invitation: the organisation, who, as what", f"Join Joining org {RUN}" in body and "Inspector" in body
                  and f"Invited asset {RUN}" in body and "Made-up Admin" in body)
            KA = {"Authorization": "Bearer " + requests.post(f"{KC}/realms/master/protocol/openid-connect/token", data={
                "grant_type": "password", "client_id": "admin-cli", "username": "admin", "password": "local-dev-admin"}, timeout=30).json()["access_token"]}
            u = requests.get(f"{KC}/admin/realms/deepdive/users", params={"email": NEW, "exact": "true"}, headers=KA, timeout=30).json()
            new_uid = u[0]["id"] if u else None
            check("Keycloak has their email verified, nothing left to do there",
                  u and u[0]["emailVerified"] and not u[0].get("requiredActions"))

            print("Accepting")
            page.locator("button.accept").click(); page.wait_for_timeout(3000)
            page.screenshot(path="/out/invite_7_joined.png")
            check("they accept", f"You joined Joining org {RUN}" in page.locator("body").inner_text())
            page.get_by_role("button", name=re.compile("open deepdive", re.I)).click()
            page.wait_for_url(re.compile(rf"^{APP}/dashboard.*"), timeout=30000); page.wait_for_timeout(8000)
            page.screenshot(path="/out/invite_8_home.png", full_page=True)
            body = page.locator("body").inner_text()
            check("and their home page has the asset they were invited to, not the other", f"Invited asset {RUN}" in body and f"Other asset {RUN}" not in body)
            attrs = requests.get(f"{KC}/admin/realms/deepdive/users/{new_uid}", headers=KA, timeout=30).json().get("attributes") or {}
            check("the invitation's note is off their account", "invitedTo" not in attrs)
            print("The link again")
            again = b.new_context().new_page()
            again.goto(link, wait_until="load")
            again.wait_for_url(re.compile(rf"^{KC}/.*"), timeout=30000); again.wait_for_load_state("networkidle")
            check("used once: with a password set, the ticket signs nobody in (the usual sign-in form)",
                  again.locator("#password").count() == 1 and again.locator("#password-new").count() == 0)
            check(f"no page errors ({errors[:2]})", not errors)
        except Exception:
            page.screenshot(path="/out/invite_failed.png", full_page=True)
            raise
        finally:
            b.close()
finally:
    KA = {"Authorization": "Bearer " + requests.post(f"{KC}/realms/master/protocol/openid-connect/token", data={   # (a minute's token: anew)
        "grant_type": "password", "client_id": "admin-cli", "username": "admin", "password": "local-dev-admin"}, timeout=30).json()["access_token"]}
    db.execute("delete from records where id like %s", (f"{RUN}%",))
    db.execute("delete from records where kind in ('role_grants', 'memberships', 'functional_roles', 'invitations') and data->>'orgId' = %s", (ORG,))
    if saved_admin is None:
        db.execute("delete from records where kind = 'users' and id = %s", (ADMIN,))
    else:
        put("users", ADMIN, saved_admin)
    for u in requests.get(f"{KC}/admin/realms/deepdive/users", params={"email": NEW, "exact": "true"}, headers=KA, timeout=30).json():
        db.execute("delete from records where kind = 'users' and id = %s", (u["id"],))
        requests.delete(f"{KC}/admin/realms/deepdive/users/{u['id']}", headers=KA, timeout=30)

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
