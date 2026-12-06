"""Company sign-in (functions/src/api/sso.ts, workspace/org-sso.component.ts, auth-callback; identity D1) end to end:
an enterprise's administrator adds its email domain (public ones refused), proves it (here confirmed by an operator:
made-up domains have no DNS), and connects its company's identity provider (the made-up Acme Energy realm acme-idp,
dev/keycloak/update_realm.py). Alice from Acme, never invited, signs in from the app: she is sent to Acme's sign-in,
comes back signed in, has joined the organisation as an employee with no role (waiting for one), and its
administrator is told.

Needs the dev stack's Postgres profile (keycloak with update_realm.py run, api-pg, jobs, mail) and the frontend dev
server. Made-up organisation and people; removes them (and Alice's account in the deepdive realm). Screenshots to /out.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 requests 'psycopg[binary]==3.2.3' && python /smoke/sso_smoke.py"
"""
import json, re, time
import psycopg, requests
from playwright.sync_api import sync_playwright

APP, KC, API, MAIL = "http://localhost:4200", "http://localhost:8180", "http://localhost:5014", "http://localhost:8026"
PG = "postgresql://deepdive:local-dev-password@localhost:5434/deepdive"
ADM = ("tester@example.com", "6xe9MyB81TGS9tHNhrka8941qKy2")
ALICE, BOB = "alice@acme.example", "bob@acme.example"
RUN = f"ss{int(time.time()) % 100000}"
ORG = f"{RUN}-acme"
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}")


db = psycopg.connect(PG, autocommit=True)
put = lambda kind, id, data: db.execute("insert into records (kind, id, data) values (%s, %s, %s) on conflict (kind, id) do update set data = excluded.data",
                                        (kind, id, json.dumps(data)))
get = lambda kind, id: (db.execute("select data from records where kind = %s and id = %s", (kind, id)).fetchone() or [None])[0]
now = {"$time": time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime(time.time() - 60))}
kc_admin = lambda: requests.post(f"{KC}/realms/master/protocol/openid-connect/token", data={"grant_type": "password", "client_id": "admin-cli", "username": "admin",
                                                                                          "password": "local-dev-admin"}, timeout=30).json()["access_token"]
KA = f"{KC}/admin/realms/deepdive"


def alice_gone():
    t = {"Authorization": f"Bearer {kc_admin()}"}
    for u in [u for e in (ALICE, BOB) for u in requests.get(f"{KA}/users", params={"email": e, "exact": "true"}, headers=t, timeout=30).json()]:
        db.execute("delete from records where kind in ('users', 'memberships') and (id = %s or data->>'uid' = %s)", (u["id"], u["id"]))
        requests.delete(f"{KA}/users/{u['id']}", headers=t, timeout=30)


saved = get("users", ADM[1])
op_before = get("operators", ADM[1])
for addr in (ADM[0],):
    old = requests.get(f"{MAIL}/api/v1/search", params={"query": f"to:{addr}"}, timeout=10).json().get("messages", [])
    if old:
        requests.delete(f"{MAIL}/api/v1/messages", json={"IDs": [m["ID"] for m in old]}, timeout=10)
alice_gone()
try:
    put("users", ADM[1], {**(saved or {}), "email": ADM[0], "displayName": "Made-up Acme Admin", "domain": ORG})
    put("organisations", ORG, {"name": f"Acme Energy {RUN}", "accessModel": "grants", "kind": "enterprise", "memberIds": [ADM[1]], "roles": {ADM[1]: "admin"}})
    for k, p in {"org-admin": ["administer", "manage-access"], "viewer": ["view"]}.items():
        put("functional_roles", f"{ORG}--{k}", {"orgId": ORG, "key": k, "name": k, "permissions": p, "version": 1})
    put("memberships", f"{ORG}--{ADM[1]}", {"uid": ADM[1], "orgId": ORG, "type": "employee", "status": "active", "start": now})
    put("role_grants", f"{RUN}-adm", {"uid": ADM[1], "orgId": ORG, "membershipId": f"{ORG}--{ADM[1]}", "roleId": f"{ORG}--org-admin", "scope": {"kind": "org", "id": ORG}, "start": now})
    time.sleep(6)
    tok = requests.post(f"{KC}/realms/deepdive/protocol/openid-connect/token", data={"grant_type": "password", "client_id": "deepdive-app", "username": ADM[0],
                                                                                     "password": "local-dev-password"}, timeout=30).json()["access_token"]
    api = lambda m, path, body=None: requests.request(m, f"{API}{path}", json=body, headers={"Authorization": f"Bearer {tok}"}, timeout=90)

    print("Domains")
    r = api("POST", f"/v1/orgs/{ORG}/sso/domains", {"domain": "gmail.com"})
    check(f"a public email domain is refused ({r.status_code})", r.status_code == 409)
    r = api("POST", f"/v1/orgs/{ORG}/sso/domains", {"domain": "acme.example"})
    rec = (r.json().get("domains") or [{}])[0].get("record") or {}
    check(f"its own: the TXT record to add ({r.status_code}; {rec.get('name')})", r.status_code == 201 and rec.get("name") == "_deepdive.acme.example" and rec.get("value", "").startswith("deepdive-verify="))
    r = api("POST", f"/v1/orgs/{ORG}/sso/domains/acme.example/verify")
    check(f"not proved while the record isn't there ({r.status_code})", r.status_code == 409)
    db.execute("delete from records where kind = 'operators' and id = %s", (ADM[1],))      # not an operator for this check (put back after)
    r = api("POST", f"/v1/orgs/{ORG}/sso/domains/acme.example/verify", {"operator": True})
    check(f"only an operator confirms by hand ({r.status_code})", r.status_code == 403)
    put("operators", ADM[1], {"uid": ADM[1], "email": ADM[0], "since": now})
    r = api("POST", f"/v1/orgs/{ORG}/sso/domains/acme.example/verify", {"operator": True})
    check(f"confirmed by an operator ({r.status_code}; {r.text[:80] if r.status_code != 200 else ''})", r.status_code == 200 and r.json()["domains"][0]["verified"])

    print("The company's identity provider")
    r = api("PUT", f"/v1/orgs/{ORG}/sso/provider", {"displayName": "Acme sign-in", "discoveryUrl": "http://keycloak:8080/realms/acme-idp/.well-known/openid-configuration",
                                                    "clientId": "deepdive-broker", "clientSecret": "local-dev-broker-secret"})  # gitleaks:allow
    j = r.json() if r.ok else {}
    check(f"connected, on ({r.status_code}; active {j.get('active')}; {r.text[:120] if not r.ok else ''})", r.status_code == 200 and j.get("active") is True)
    check(f"the address to give the provider ({j.get('redirectUri')})", str(j.get("redirectUri", "")).endswith("/realms/deepdive/broker/company-" + ORG.replace('.', '-') + "/endpoint"))
    check("the secret isn't kept by the API", "local-dev-broker-secret" not in json.dumps(get("organisations", ORG)))

    print("Alice signs in through Acme")
    with sync_playwright() as p:
        b = p.chromium.launch()
        errors = []
        ctx = b.new_context(viewport={"width": 1280, "height": 900})
        page = ctx.new_page()
        page.on("pageerror", lambda e: errors.append(str(e)[:200]))
        page.goto(f"{APP}/?signin=keycloak", wait_until="load")
        page.wait_for_url(re.compile(rf"^{KC}/realms/deepdive/.*"), timeout=30000)
        page.fill("#username", ALICE)
        page.screenshot(path="/out/sso_1_email.png")
        page.click("#kc-login")
        page.wait_for_url(re.compile(rf"^{KC}/realms/acme-idp/.*"), timeout=30000)
        check("she is sent to her company's sign-in", "/realms/acme-idp/" in page.url)
        page.screenshot(path="/out/sso_2_company.png")
        if not page.input_value("#username"):
            page.fill("#username", ALICE)
        page.fill("#password", "local-dev-password"); page.click("#kc-login")
        # the first time: Keycloak may ask her to confirm her details (first broker login)
        for _ in range(3):
            page.wait_for_timeout(3000)
            if page.url.startswith(APP):
                break
            if page.locator("input[type=submit], #kc-login, button[type=submit]").count():
                page.screenshot(path="/out/sso_3_kc_step.png")
                page.locator("input[type=submit], #kc-login, button[type=submit]").first.click()
        page.wait_for_url(re.compile(rf"^{APP}/dashboard.*"), timeout=60000); page.wait_for_timeout(6000)
        page.screenshot(path="/out/sso_4_home.png")
        t = {"Authorization": f"Bearer {kc_admin()}"}
        alice = (requests.get(f"{KA}/users", params={"email": ALICE, "exact": "true"}, headers=t, timeout=30).json() or [{}])[0]
        m = get("memberships", f"{ORG}--{alice.get('id')}") or {}
        check(f"back in the app, she has joined as an employee ({m.get('type')}, {m.get('source')})", m.get("type") == "employee" and m.get("source") == "company-sign-in")
        grants = db.execute("select count(*) from records where kind = 'role_grants' and data->>'uid' = %s", (alice.get("id"),)).fetchone()[0]
        check(f"with no role ({grants})", grants == 0)
        w = page.locator(f"[data-waiting='{ORG}']")
        check(f"her home says she is waiting for a role ({w.inner_text()[:80] if w.count() else ''!r})", w.count() == 1 and "company sign-in" in w.inner_text())
        # her company's sign-in counts as the second step (identity D4: the token names the provider)
        put("organisations", ORG, {**get("organisations", ORG), "security": {"mfa": "everyone"}})
        time.sleep(31)
        r = page.evaluate("""async () => { const t = JSON.parse(sessionStorage.getItem('deepdive.oidc.tokens'));
            const h = { Authorization: 'Bearer ' + t.access };
            const w = await fetch('http://localhost:5014/v1/me/waiting', { headers: h }), s = await (await fetch('http://localhost:5014/v1/me/session', { headers: h })).json();
            return [w.status, s.mfa]; }""")
        check(f"with MFA for everyone, her company sign-in counts as the second step ({r})", r[0] == 200 and r[1]["required"] and r[1]["done"] and r[1]["viaCompanySignIn"])
        put("organisations", ORG, {**get("organisations", ORG), "security": {}})       # off again: the administrator cleans up below with a password-only sign-in
        time.sleep(31)
        ctx.close()

        print("Provisioning on (identity D2): only provisioned people join")
        r = api("POST", f"/v1/orgs/{ORG}/scim/token")
        token = r.json().get("token", "")
        check(f"the administrator turns provisioning on ({r.status_code})", r.status_code == 200 and token)
        ctx = b.new_context(viewport={"width": 1280, "height": 900})
        page = ctx.new_page()
        page.on("pageerror", lambda e: errors.append(str(e)[:200]))
        page.goto(f"{APP}/?signin=keycloak", wait_until="load")
        page.wait_for_url(re.compile(rf"^{KC}/realms/deepdive/.*"), timeout=30000)
        page.fill("#username", BOB); page.click("#kc-login")
        page.wait_for_url(re.compile(rf"^{KC}/realms/acme-idp/.*"), timeout=30000)
        if not page.input_value("#username"):
            page.fill("#username", BOB)
        page.fill("#password", "local-dev-password"); page.click("#kc-login")
        for _ in range(3):
            page.wait_for_timeout(3000)
            if page.url.startswith(APP):
                break
            if page.locator("input[type=submit], #kc-login, button[type=submit]").count():
                page.locator("input[type=submit], #kc-login, button[type=submit]").first.click()
        page.wait_for_url(re.compile(rf"^{APP}/dashboard.*"), timeout=60000); page.wait_for_timeout(6000)
        t = {"Authorization": f"Bearer {kc_admin()}"}
        bob = (requests.get(f"{KA}/users", params={"email": BOB, "exact": "true"}, headers=t, timeout=30).json() or [{}])[0]
        check("Bob, not provisioned, signed in through Acme but didn't join", bob.get("id") and not get("memberships", f"{ORG}--{bob.get('id')}"))
        ctx.close()
        r = requests.post(f"{API}/scim/v2/{ORG}/Users", headers={"Authorization": f"Bearer {token}", "Content-Type": "application/scim+json"}, timeout=60,
                          data=json.dumps({"schemas": ["urn:ietf:params:scim:schemas:core:2.0:User"], "userName": BOB, "emails": [{"value": BOB, "primary": True}], "active": True}))
        m = {}
        for _ in range(20):          # (read until it is there, up to 10 s)
            m = get("memberships", f"{ORG}--{bob.get('id')}") or {}
            if m.get("source") == "scim":
                break
            time.sleep(0.5)
        check(f"provisioned by Acme's identity system, he is a member ({r.status_code}, {m.get('source')}; {r.json().get('id') if r.status_code == 201 else r.text[:80]})",
              r.status_code == 201 and m.get("source") == "scim")
        ctx = b.new_context(viewport={"width": 1280, "height": 1000})
        page = ctx.new_page()
        page.on("pageerror", lambda e: errors.append(str(e)[:200]))
        page.goto(f"{APP}/?signin=keycloak", wait_until="load")
        page.wait_for_url(re.compile(rf"^{KC}/.*"), timeout=30000)
        page.fill("#username", ADM[0]); (page.locator("#password").count() or (page.click("#kc-login"), page.wait_for_selector("#password")))
        page.fill("#password", "local-dev-password"); page.click("#kc-login")
        page.wait_for_url(re.compile(rf"^{APP}/dashboard.*"), timeout=60000); page.wait_for_timeout(4000)
        page.goto(f"{APP}/dashboard/admin/security#sso", wait_until="load"); page.wait_for_timeout(7000)
        check(f"the Company sign-in card shows provisioning on, with its tenant URL ({page.locator('#scim-url').inner_text() if page.locator('#scim-url').count() else ''})",
              page.locator("#scim-state").inner_text().strip() == "On" and page.locator("#scim-url").inner_text().endswith(f"/scim/v2/{ORG}"))
        page.locator("#sso").screenshot(path="/out/sso_5_provisioning.png")
        ctx.close()
        check(f"no page errors ({errors[:2]})", not errors)
        b.close()
    end = time.time() + 20
    told = False
    while time.time() < end and not told:
        told = any("joined" in (x.get("Subject") or "") for x in requests.get(f"{MAIL}/api/v1/search", params={"query": f"to:{ADM[0]}"}, timeout=10).json().get("messages", []))
        time.sleep(1)
    check("the administrator is told", told)
finally:
    try:
        if (get("organisations", ORG) or {}).get("security", {}).get("mfa"):
            put("organisations", ORG, {**get("organisations", ORG), "security": {}})
            time.sleep(31)
        api("DELETE", f"/v1/orgs/{ORG}/sso/provider")
        api("DELETE", f"/v1/orgs/{ORG}/sso/domains/acme.example")
    except Exception as e:
        print("cleanup:", e)
    alice_gone()
    # their profiles too (the sign-in accounts go above): none left behind for the next run
    db.execute("delete from records where kind = 'users' and data->>'email' in (%s, %s)", (ALICE, BOB))
    db.execute("delete from records where id like %s", (f"{RUN}%",))
    db.execute("delete from records where kind in ('role_grants', 'memberships', 'functional_roles', 'scim_users') and data->>'orgId' = %s", (ORG,))
    if op_before is None:
        db.execute("delete from records where kind = 'operators' and id = %s", (ADM[1],))
    else:
        put("operators", ADM[1], op_before)
    if saved is None:
        db.execute("delete from records where kind = 'users' and id = %s", (ADM[1],))
    else:
        put("users", ADM[1], saved)

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
