"""The first run and the installation's operators (functions/src/api/operator.ts; platform plan, identity B1), on the
dev stack's Postgres profile:

  - in the browser: /setup with the setup code (made up: docker-compose.yml) for a single-company installation, in three
    steps: the code, the installation check (functions/src/api/install-checks.ts: database, sign-in, storage, the app's
    address, the services, a test email through Mailpit), then the installer and their organisation; the installer goes straight on through Keycloak (terms, password, name) into the app, as the operator and their
    organisation's administrator; the operator page lists the organisation;
  - through the API: the setup works once and only with the code; an operator sets up an organisation and invites its
    first administrator, who accepts; an operator sees no organisation's data, invites an administrator only while it
    has none; nobody else creates organisations once the installation has operators; the check only with the code and
    before setup, then for operators only, with the installation's edition (Community).

Operators already in the dev database are put aside for the run and put back. Made-up people; removes what it makes.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 requests 'psycopg[binary]==3.2.3' && python /smoke/setup_operator_smoke.py"
"""
import json, re, time
import psycopg, requests
from playwright.sync_api import sync_playwright

APP, KC, API, MAIL = "http://localhost:4200", "http://localhost:8180", "http://localhost:5014", "http://localhost:8026"
PG = "postgresql://deepdive:local-dev-password@localhost:5434/deepdive"
CODE = "local-dev-setup-code"
RUN = f"su{int(time.time()) % 100000}"
INSTALLER, PW = f"{RUN}-installer@example.com", "made-up installer pw 1"
OUT = ("outsider@other.example", "vPCdsyIw3Akg1Q2aDggI2XXbOUcU")
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}")


def kc_admin():
    return {"Authorization": "Bearer " + requests.post(f"{KC}/realms/master/protocol/openid-connect/token", data={
        "grant_type": "password", "client_id": "admin-cli", "username": "admin", "password": "local-dev-admin"}, timeout=30).json()["access_token"]}


def token(email, pw="local-dev-password"):
    r = requests.post(f"{KC}/realms/deepdive/protocol/openid-connect/token", data={"grant_type": "password", "client_id": "deepdive-app",
                                                                                   "username": email, "password": pw}, timeout=30)
    return r.json().get("access_token")


db = psycopg.connect(PG, autocommit=True)
put = lambda kind, id, data: db.execute("insert into records (kind, id, data) values (%s, %s, %s) on conflict (kind, id) do update set data = excluded.data",
                                        (kind, id, json.dumps(data)))
aside = db.execute("select id, data from records where kind = 'operators'").fetchall()
db.execute("delete from records where kind = 'operators'")
saved_out = (db.execute("select data from records where kind = 'users' and id = %s", (OUT[1],)).fetchone() or [None])[0]
made_orgs, installer_uid = [], None
edition_aside = (db.execute("select data from records where kind = 'installation' and id = 'edition'").fetchone() or [None])[0]
support_aside = (db.execute("select data from records where kind = 'installation' and id = 'support'").fetchone() or [None])[0]
db.execute("delete from records where kind = 'installation' and id = 'edition'")
r = requests.post(f"{API}/v1/setup/check", json={"code": "not the code"}, timeout=30)
check(f"before setup, the check needs the setup code ({r.status_code})", r.status_code == 403)
try:
    print("The first run, in the browser")
    with sync_playwright() as p:
        b = p.chromium.launch()
        page = b.new_page(viewport={"width": 1280, "height": 900})
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)[:200]))
        try:
            page.goto(f"{APP}/setup", wait_until="networkidle"); page.wait_for_timeout(2000)
            check("the installation asks to be set up", page.get_by_text("Set up deepdive").count() == 1)
            page.fill("input[name=code]", "not the code"); page.fill("input[name=email]", INSTALLER)
            page.get_by_role("button", name="Next").click(); page.wait_for_timeout(3000)
            check("not with a wrong setup code", "setup code" in page.locator("app-install-checks").inner_text().lower())
            check("and it can't go on", page.get_by_role("button", name="Next").is_disabled())
            page.get_by_role("button", name="Back").click()
            page.fill("input[name=code]", CODE)
            page.get_by_role("button", name="Next").click()
            page.wait_for_selector("[data-check=database]", timeout=30000); page.wait_for_timeout(1000)
            state = {e.get_attribute("data-check"): e.get_attribute("data-state") for e in page.locator("[data-check]").all()}
            check(f"the installation check: database, sign-in and storage work ({state})",
                  all(state.get(k) == "ok" for k in ("database", "sign-in", "storage")))
            check("each service checked", sum(1 for k in state if k.startswith("service:")) == 5)
            check("the test email goes to the installer's address", page.locator(".ic__to").input_value() == INSTALLER)
            page.get_by_role("button", name="Send test email").click()
            page.wait_for_selector("[data-check=mail][data-state=ok]", timeout=60000)
            found = []
            for _ in range(20):
                found = requests.get(f"{MAIL}/api/v1/search", params={"query": f"to:{INSTALLER} subject:\"deepdive: test email\""}, timeout=10).json().get("messages", [])
                if found:
                    break
                time.sleep(1)
            check("the test email is sent, and arrives", len(found) == 1)
            page.screenshot(path="/out/setup_1_check.png", full_page=True)
            page.get_by_role("button", name="Next").click(); page.wait_for_timeout(500)
            page.locator("[data-part=mail-now]").wait_for(timeout=30000)
            check("then the Email step: the mail server in use", "mail:1025" in page.locator("[data-part=mail-now]").inner_text())
            page.click("[data-act=setup-email-next]"); page.wait_for_timeout(500)
            # This installation: the support contact (the installer's email to start with), the edition, the optional parts
            page.locator("[data-field=setup-support-email]").wait_for(timeout=20000)
            check(f"then This installation: the support contact starts as the installer's ({page.input_value('[data-field=setup-support-email]')}), "
                  f"the optional parts listed ({page.locator('[data-part=setup-parts] li').count()})",
                  page.input_value("[data-field=setup-support-email]") == INSTALLER and page.locator("[data-part=setup-parts] li").count() == 4)
            page.fill("[data-field=setup-support-email]", f"{RUN}-desk@example.com"); page.fill("[data-field=setup-support-name]", "Made-up desk")
            page.locator("[data-field=setup-community-accept] input[type=checkbox]").check()   # Oceans.ai's Community terms (since 2026-12-02)
            page.click("[data-act=setup-installation-next]"); page.wait_for_timeout(500)
            page.fill("input[name=name]", "Made-up Installer"); page.fill("input[name=orgName]", f"Installer's company {RUN}")
            check("Set up waits for an industry pack", page.get_by_role("button", name="Set up").is_disabled())
            page.locator("[data-pack=process]").check(); page.locator("[data-pack=solar]").check()
            page.screenshot(path="/out/setup_1_form.png")
            page.get_by_role("button", name="Set up").click()
            page.wait_for_url(re.compile(rf"^{KC}/.*"), timeout=30000); page.wait_for_load_state("networkidle")
            seen = []
            for _ in range(8):
                if page.url.startswith(APP):
                    break
                if page.locator("#password-new").count():
                    seen.append("password"); page.fill("#password-new", PW); page.fill("#password-confirm", PW)
                    page.locator("input[type=submit], button[type=submit]").first.click()
                elif page.locator("#kc-accept").count():
                    seen.append("terms"); page.click("#kc-accept")
                elif page.locator("#firstName").count():
                    seen.append("profile"); page.fill("#firstName", "Made-up"); page.fill("#lastName", "Installer")
                    page.locator("input[type=submit]").first.click()
                elif page.locator("#username").count():
                    seen.append("sign in"); break
                else:
                    seen.append("?"); page.screenshot(path="/out/setup_x.png")
                page.wait_for_load_state("networkidle")
            check(f"then straight through Keycloak to set up their account ({' > '.join(seen)})", "password" in seen and "sign in" not in seen and "terms" not in seen)   # (the terms: accepted in the app since 2026-12-02)
            page.wait_for_url(re.compile(rf"^{APP}/dashboard.*"), timeout=60000); page.wait_for_timeout(8000)
            page.screenshot(path="/out/setup_2_home.png")
            check("into the app, at their organisation", f"Installer's company {RUN}" in page.locator("body").inner_text())
            page.goto(f"{APP}/dashboard/home", wait_until="load"); page.wait_for_selector("[data-nav=operator]", timeout=20000)
            page.locator("[data-nav=operator]").click(); page.wait_for_url(re.compile(rf"^{APP}/operator"), timeout=20000)
            check("an operator has an Operator link in the top bar, to the operator page", page.url.startswith(f"{APP}/operator"))
            page.goto(f"{APP}/operator", wait_until="load"); page.wait_for_timeout(5000)
            page.wait_for_selector("[data-card=installation] [data-check=database]", timeout=30000)
            page.screenshot(path="/out/setup_3_operator.png", full_page=True)
            check("the operator page shows the installation check and the edition",
                  page.locator("[data-card=installation] [data-part=edition]").inner_text().strip().lower() == "community")
            page.locator("[data-tab=organisations]").click(); page.wait_for_timeout(1500)        # the page's tabs
            body = page.locator("body").inner_text()
            check("the operator page lists their organisation, with its one administrator", f"Installer's company {RUN}" in body and "Organisations (" in body)
            page.goto(f"{APP}/setup", wait_until="networkidle"); page.wait_for_timeout(2000)
            check("and /setup now says it is set up", page.get_by_text("deepdive is set up").count() == 1)
            check(f"no page errors ({errors[:2]})", not errors)
        except Exception:
            page.screenshot(path="/out/setup_failed.png", full_page=True)
            raise
        finally:
            b.close()

    print("The setup, through the API")
    ops = db.execute("select id, data from records where kind = 'operators'").fetchall()
    installer_uid = ops[0][0] if ops else None
    made_orgs += [r[0] for r in db.execute("select id from records where kind = 'organisations' and data->>'createdBy' = %s", (installer_uid,)).fetchall()]
    check("one operator: the installer", len(ops) == 1 and ops[0][1]["email"] == INSTALLER)
    r = requests.post(f"{API}/v1/setup", json={"code": CODE, "email": "another@example.com"}, timeout=30)
    check(f"the setup works once ({r.status_code})", r.status_code == 409)
    r = requests.post(f"{API}/v1/setup/check", json={"code": CODE}, timeout=30)
    check(f"and its check is closed too ({r.status_code})", r.status_code == 409)
    org_rec = db.execute("select data from records where kind = 'organisations' and data->>'createdBy' = %s", (installer_uid,)).fetchone()
    check(f"their organisation with the packs chosen, the first its main one ({org_rec and org_rec[0].get('packs')})", org_rec and org_rec[0].get("packs") == ["process", "solar"])
    sup = (db.execute("select data from records where kind = 'installation' and id = 'support'").fetchone() or [{}])[0]
    check(f"the installation's support contact as given ({sup.get('email')}, {sup.get('name')})", sup.get("email") == f"{RUN}-desk@example.com" and sup.get("name") == "Made-up desk")
    check("the installation starts on the Community edition",
          ((db.execute("select data from records where kind = 'installation' and id = 'edition'").fetchone() or [{}])[0] or {}).get("level") == "community")
    op = token(INSTALLER, PW)
    H = {"Authorization": f"Bearer {op}"}
    r = requests.get(f"{API}/v1/operator/checks", headers=H, timeout=60)
    check(f"operators run the check afterwards ({r.status_code}, {r.json().get('edition', {}).get('label')})", r.status_code == 200
          and len(r.json().get("checks", [])) >= 8)

    print("An operator's work")
    r = requests.post(f"{API}/v1/operator/orgs", json={"name": f"Second {RUN}", "kind": "vendor", "adminEmail": OUT[0]}, headers=H, timeout=60)
    check(f"on Community a second organisation is refused ({r.status_code} {r.json().get('feature')})", r.status_code == 403 and r.json().get("feature") == "several-organisations")
    db.execute("insert into records (kind, id, data) values ('installation', 'edition', '{\"level\": \"enterprise\"}') on conflict (kind, id) do update set data = excluded.data")
    r = requests.post(f"{API}/v1/operator/orgs", json={"name": f"Hosted client {RUN}", "kind": "vendor", "adminEmail": OUT[0]}, headers=H, timeout=60)
    org = r.json().get("orgId")
    made_orgs.append(org)
    check(f"on Enterprise: sets up an organisation, on grants, its first administrator invited ({r.status_code})", r.status_code == 201
          and (db.execute("select data->>'accessModel' from records where kind = 'organisations' and id = %s", (org,)).fetchone() or [None])[0] == "grants")
    check(f"and sees none of its data ({requests.get(f'{API}/v1/me/permissions', params={'org': org}, headers=H, timeout=30).json()})",
          requests.get(f"{API}/v1/me/permissions", params={"org": org}, headers=H, timeout=30).json().get("permissions") == [])
    msg = None
    for _ in range(30):
        found = requests.get(f"{MAIL}/api/v1/search", params={"query": f"to:{OUT[0]} subject:\"Hosted client {RUN}\""}, timeout=10).json().get("messages", [])
        if found:
            msg = requests.get(f"{MAIL}/api/v1/message/{found[0]['ID']}", timeout=10).json(); break
        time.sleep(1)
    t = re.search(r"/join/([A-Za-z0-9_-]{20,})", (msg or {}).get("HTML", ""))
    out = token(OUT[0])
    r = requests.post(f"{API}/v1/invitations/by-token/{t.group(1) if t else 'x'}/accept", headers={"Authorization": f"Bearer {out}"}, timeout=30)
    time.sleep(1)
    perms = requests.get(f"{API}/v1/me/permissions", params={"org": org}, headers={"Authorization": f"Bearer {out}"}, timeout=30).json().get("permissions", [])
    check(f"its administrator accepts: administers it and works in it ({r.status_code}; {perms})", r.status_code == 200
          and {"administer", "manage-access", "view", "contribute"} <= set(perms))
    r = requests.post(f"{API}/v1/operator/orgs/{org}/admin", json={"email": "someone@example.com"}, headers=H, timeout=30)
    check(f"once it has an administrator, the operator invites nobody into it ({r.status_code})", r.status_code == 409)
    r = requests.get(f"{API}/v1/operator/orgs", headers={"Authorization": f"Bearer {out}"}, timeout=30)
    check(f"nobody else sees the operators' list ({r.status_code})", r.status_code == 403)
    r = requests.get(f"{API}/v1/operator/checks", headers={"Authorization": f"Bearer {out}"}, timeout=30)
    check(f"nor the installation check ({r.status_code})", r.status_code == 403)
    r = requests.post(f"{API}/v1/orgs", json={"name": f"Self-made {RUN}"}, headers={"Authorization": f"Bearer {out}"}, timeout=30)
    check(f"nor creates organisations, now the installation has operators ({r.status_code})", r.status_code == 403)
finally:
    for o in [x for x in made_orgs if x]:
        db.execute("delete from records where id = %s and kind in ('organisations', 'domain_control', 'domain-users')", (o,))
        db.execute("delete from records where kind in ('role_grants', 'memberships', 'functional_roles', 'invitations') and data->>'orgId' = %s", (o,))
    db.execute("delete from records where kind = 'operators'")
    db.execute("delete from records where kind = 'mail' and id like 'install-check-%%'")
    db.execute("delete from records where kind = 'installation' and id = 'edition'")
    if edition_aside:
        put("installation", "edition", edition_aside)
    db.execute("delete from records where kind = 'installation' and id = 'support'")
    if support_aside:
        put("installation", "support", support_aside)
    for id, data in aside:
        put("operators", id, data)
    if saved_out is None:
        db.execute("delete from records where kind = 'users' and id = %s", (OUT[1],))
    else:
        put("users", OUT[1], saved_out)
    KA = kc_admin()
    for u in requests.get(f"{KC}/admin/realms/deepdive/users", params={"email": INSTALLER, "exact": "true"}, headers=KA, timeout=30).json():
        db.execute("delete from records where kind = 'users' and id = %s", (u["id"],))
        requests.delete(f"{KC}/admin/realms/deepdive/users/{u['id']}", headers=KA, timeout=30)

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
