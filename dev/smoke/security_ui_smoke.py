"""Sign-in security in the app (workspace/org-security.component.ts, auth.interceptor.ts, sign-in.service.ts,
session-policy.service.ts; identity D4) end to end: the administrator asks signers and administrators for MFA on the
Organisation page; their own next request is refused, the app sends them to Keycloak, which asks them to set up an
authenticator app; with it they are back on the page, their second step listed. A signer signing in afterwards is
asked to set one up straight away. With a 15-minute idle limit, an idle app signs itself out, and says why after the
next sign-in. The account page links to setting one up.

Needs the dev stack's Postgres profile (keycloak with update_realm.py run, api-pg, jobs, mail) and the frontend dev
server. Made-up organisation; removes it and the second steps set up here. Screenshots to /out.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 requests 'psycopg[binary]==3.2.3' && python /smoke/security_ui_smoke.py"
"""
import base64, hmac, json, re, struct, time
import psycopg, requests
from playwright.sync_api import sync_playwright

APP, KC, API = "http://localhost:4200", "http://localhost:8180", "http://localhost:5014"
PG = "postgresql://deepdive:local-dev-password@localhost:5434/deepdive"
ADM = ("tester@example.com", "6xe9MyB81TGS9tHNhrka8941qKy2")
SIG = ("client@client.example", "4XMUzLzExLLxpmra3pj0MmtjQOyD")
RUN = f"su{int(time.time()) % 100000}"
ORG = f"{RUN}.example"
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}")


db = psycopg.connect(PG, autocommit=True)
put = lambda kind, id, data: db.execute("insert into records (kind, id, data) values (%s, %s, %s) on conflict (kind, id) do update set data = excluded.data",
                                        (kind, id, json.dumps(data)))
get = lambda kind, id: (db.execute("select data from records where kind = %s and id = %s", (kind, id)).fetchone() or [None])[0]
now = {"$time": time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime(time.time() - 60))}
KA = f"{KC}/admin/realms/deepdive"
kc = lambda: {"Authorization": "Bearer " + requests.post(f"{KC}/realms/master/protocol/openid-connect/token", data={
    "grant_type": "password", "client_id": "admin-cli", "username": "admin", "password": "local-dev-admin"}, timeout=30).json()["access_token"]}


def second_steps(uid):
    return [c for c in requests.get(f"{KA}/users/{uid}/credentials", headers=kc(), timeout=30).json() if c["type"] in ("otp", "webauthn", "webauthn-passwordless")]


def clear_second_steps(uid):
    h = kc()
    for c in second_steps(uid):
        requests.delete(f"{KA}/users/{uid}/credentials/{c['id']}", headers=h, timeout=30)


def totp(key):
    k = base64.b32decode(key + "=" * (-len(key) % 8))
    h = hmac.new(k, struct.pack(">Q", int(time.time()) // 30), "sha1").digest()
    o = h[-1] & 15
    return "%06d" % ((struct.unpack(">I", h[o:o + 4])[0] & 0x7fffffff) % 1000000)


saved = {u: get("users", u) for u in (ADM[1], SIG[1])}
for u in (ADM[1], SIG[1]):
    clear_second_steps(u)
try:
    put("users", ADM[1], {**(saved[ADM[1]] or {}), "email": ADM[0], "displayName": "Made-up Admin", "domain": ORG})
    put("users", SIG[1], {**(saved[SIG[1]] or {}), "email": SIG[0], "displayName": "Made-up Signer", "domain": ORG})
    put("organisations", ORG, {"name": f"Plant owner {RUN}", "accessModel": "grants", "kind": "enterprise", "memberIds": [ADM[1], SIG[1]],
                               "roles": {ADM[1]: "admin", SIG[1]: "engineer"}})
    for k, p in {"org-admin": ["administer", "manage-access", "view"], "approver": ["view", "review", "approve"]}.items():
        put("functional_roles", f"{ORG}--{k}", {"orgId": ORG, "key": k, "name": k, "permissions": p, "version": 1})
    for (email, uid), k in ((ADM, "org-admin"), (SIG, "approver")):
        put("memberships", f"{ORG}--{uid}", {"uid": uid, "orgId": ORG, "type": "employee", "status": "active", "start": now})
        put("role_grants", f"{RUN}-{k}", {"uid": uid, "orgId": ORG, "membershipId": f"{ORG}--{uid}", "roleId": f"{ORG}--{k}", "scope": {"kind": "org", "id": ORG}, "start": now})
    time.sleep(6)

    with sync_playwright() as p:
        b = p.chromium.launch()
        errors = []

        def new_page():
            ctx = b.new_context(viewport={"width": 1440, "height": 1100})
            page = ctx.new_page()
            page.on("pageerror", lambda e: errors.append(str(e)[:200]))
            page.on("dialog", lambda d: d.accept())
            return ctx, page

        def password(page, email):
            page.wait_for_url(re.compile(rf"^{KC}/.*"), timeout=30000)
            page.fill("#username", email); (page.locator("#password").count() or (page.click("#kc-login"), page.wait_for_selector("#password")))
            page.fill("#password", "local-dev-password"); page.click("#kc-login")

        print("The administrator asks signers and administrators for MFA")
        ctx, page = new_page()
        page.goto(f"{APP}/?signin=keycloak", wait_until="load")
        password(page, ADM[0])
        page.wait_for_url(re.compile(rf"^{APP}/dashboard.*"), timeout=60000); page.wait_for_timeout(4000)
        page.goto(f"{APP}/dashboard/admin/security#security", wait_until="load"); page.wait_for_timeout(7000)
        card = page.locator("#security")
        check("the Sign-in security card is there, MFA off", card.count() == 1 and "MFA off" in card.inner_text())
        check("both people are listed, neither with a second step", card.locator("tr[data-person]").count() == 2 and "Set up" not in card.inner_text())
        card.screenshot(path="/out/security_1_off.png")
        card.locator("input[data-mfa='signers-admins']").check()
        page.select_option("#security-idle", label="15 minutes")
        page.click("#security-save")
        page.wait_for_timeout(2500)
        s = (get("organisations", ORG) or {}).get("security", {})
        check(f"saved ({s.get('mfa')}, idle {s.get('idleMinutes')} min)", s.get("mfa") == "signers-admins" and s.get("idleMinutes") == 15)
        # their next request is refused (the policy is read at most 30 s ago), and the app steps up
        try:
            page.wait_for_url(re.compile(rf"^{KC}/.*"), timeout=35000)
        except Exception:
            page.reload(wait_until="load")
            page.wait_for_url(re.compile(rf"^{KC}/.*"), timeout=60000)
        page.wait_for_selector("#kc-totp-secret-key, #mode-manual", timeout=30000)
        page.screenshot(path="/out/security_2_set_up.png")
        check("refused without a second step, the app sent them to set up an authenticator app", "authenticator" in page.locator("body").inner_text().lower())
        page.click("#mode-manual")
        key = page.locator("#kc-totp-secret-key").inner_text().replace(" ", "")
        page.fill("#totp", totp(key)); page.fill("#userLabel", "Made-up phone")
        page.click("#saveTOTPBtn" if page.locator("#saveTOTPBtn").count() else "input[type=submit]")
        page.wait_for_url(re.compile(rf"^{APP}/dashboard/admin/security.*"), timeout=60000); page.wait_for_timeout(7000)
        if page.locator("[data-tab=security]").count():                                        # the page's tabs: the address loses #security on the way back
            page.locator("[data-tab=security]").click(); page.wait_for_timeout(2000)
        card = page.locator("#security")
        check("back on the Organisation page, the card works", card.count() == 1 and "MFA: signers and admins" in card.inner_text())
        row = card.locator(f"tr[data-person='{ADM[1]}']")
        check(f"their second step is listed ({row.inner_text()[:80]!r})", "Set up" in row.inner_text())
        sig_row = card.locator(f"tr[data-person='{SIG[1]}']")
        check(f"the signer needs one and hasn't one ({sig_row.inner_text()[:80]!r})", "Not yet" in sig_row.inner_text())
        card.screenshot(path="/out/security_3_signers.png")
        acr = page.evaluate("() => { const t = JSON.parse(sessionStorage.getItem('deepdive.oidc.tokens')); const p = t.access.split('.')[1]; return JSON.parse(atob(p.replace(/-/g,'+').replace(/_/g,'/'))).acr; }")
        check(f"the sign-in now has the second step (acr {acr})", acr == "mfa")
        ctx.close()

        print("A signer signs in")
        ctx, page = new_page()
        page.goto(f"{APP}/?signin=keycloak", wait_until="load")
        password(page, SIG[0])
        page.wait_for_selector("#kc-totp-secret-key, #mode-manual", timeout=60000)
        check("asked to set up an authenticator app right after the password", "authenticator" in page.locator("body").inner_text().lower())
        ctx.close()

        print("Idle")
        ctx, page = new_page()
        page.clock.install()
        page.goto(f"{APP}/?signin=keycloak", wait_until="load")
        password(page, ADM[0])
        page.wait_for_selector("#otp", timeout=30000)
        time.sleep(max(0, 31 - time.time() % 30))           # a fresh code (the one used above can't be used again)
        page.fill("#otp", totp(key)); page.click("#kc-login")
        page.wait_for_url(re.compile(rf"^{APP}/dashboard.*"), timeout=60000); page.wait_for_timeout(6000)
        check("a sign-in asking for the second step goes straight through it", "/dashboard" in page.url)
        page.clock.fast_forward("16:00")
        page.wait_for_url(re.compile(rf"^{KC}/.*"), timeout=60000)
        check("after 16 idle minutes the app signed itself out (back at the sign-in page)", page.locator("#username").count() == 1)
        password(page, ADM[0])
        page.wait_for_selector("#otp", timeout=30000)
        time.sleep(max(0, 31 - time.time() % 30))
        page.fill("#otp", totp(key)); page.click("#kc-login")
        page.wait_for_url(re.compile(rf"^{APP}/dashboard.*"), timeout=60000); page.wait_for_timeout(5000)
        toast = page.locator(".toast-container").inner_text() if page.locator(".toast-container").count() else ""
        page.screenshot(path="/out/security_4_signed_out_why.png")
        check(f"signed in again, they are told why ({toast[:90]!r})", "You were signed out" in toast and "15 minutes" in toast)
        page.goto(f"{APP}/dashboard/user-profile", wait_until="load"); page.wait_for_timeout(5000)
        # the account page in the app (onboarding O4: Keycloak's own account pages are off): adding a second step there
        add = page.locator("[data-part='second-steps'] [data-act='add-otp']")
        check("the account page offers to add a second step", add.count() == 1)
        ctx.close()

        check("the administrator's second step is kept in Keycloak", len(second_steps(ADM[1])) == 1)
        b.close()
    check(f"no page errors ({errors[:2]})", not errors)
except Exception:
    import traceback
    traceback.print_exc()
    results.append(False)
finally:
    db.execute("delete from records where id like %s or id like %s or (kind in ('memberships', 'role_grants', 'functional_roles') and data->>'orgId' = %s)",
               (f"{RUN}%", f"{ORG}%", ORG))
    for u, d in saved.items():
        if d is not None:
            put("users", u, d)
    for u in (ADM[1], SIG[1]):
        clear_second_steps(u)
    # the API keeps each person's sign-in policy for 30 s (security.ts cachedPolicy): wait it out, so the next check
    # isn't refused for the second step this one's organisation asked for
    time.sleep(31)
    print(f"\n{sum(results)}/{len(results)} passed")
    raise SystemExit(0 if all(results) else 1)
