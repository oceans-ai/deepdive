"""One's own account in the app (onboarding O4: functions/src/api/my-account.ts, user-profile/account-security.component.ts)
and the installation's support contact, on the dev stack:

  - through the API: the account (email, password, second steps, sessions); signed out everywhere else; this session
    not ended from here; only one's own second steps; the password changed only with the current one;
  - Keycloak's own account pages are off;
  - in the browser: Sign-in and security on the profile (email, password changed, sessions, adding an authenticator
    app goes to Keycloak's set-up step), and the help menu's support contact, which operators set.

Made-up people; removes them and puts the support contact back as it was.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 requests 'psycopg[binary]==3.2.3' && python /smoke/account_security_smoke.py"
"""
import base64, json, re, sys, time
sys.path.insert(0, "/smoke")
import psycopg, requests
from playwright.sync_api import sync_playwright
from stack import ensure_person, remove_person, sign_in, open_signed_in

API, KC, APP = "http://localhost:5014", "http://localhost:8180", "http://localhost:4200"
PG = "postgresql://deepdive:local-dev-password@localhost:5434/deepdive"
RUN = f"ac{int(time.time()) % 100000}"
ME, OP = f"{RUN}-me@example.com", f"{RUN}-operator@example.com"
PW, PW2, PW3 = "made-up-pass-1", "made-up-pass-2", "made-up-pass-3"
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}")


def signs_in(email, pw):
    try:
        return bool(sign_in(email, pw))
    except AssertionError:
        return False


def sid_of(tok):
    body = tok.split(".")[1]
    return json.loads(base64.urlsafe_b64decode(body + "=" * (-len(body) % 4))).get("sid")


db = psycopg.connect(PG, autocommit=True)
uids = {e: ensure_person(e) for e in (ME, OP)}
support_aside = (db.execute("select data from records where kind = 'installation' and id = 'support'").fetchone() or [None])[0]
db.execute("insert into records (kind, id, data) values ('operators', %s, %s) on conflict (kind, id) do nothing",
           (uids[OP], json.dumps({"uid": uids[OP], "email": OP, "createdBy": "smoke", "createdAt": {"$time": "2099-01-01T00:00:00.000Z"}})))
try:
    print("The account, through the API")
    t1, t2 = sign_in(ME, PW), sign_in(ME, PW)
    H = {"Authorization": f"Bearer {t1}"}
    a = requests.get(f"{API}/v1/me/account", headers=H, timeout=30).json()
    check(f"email, password and both sessions ({a.get('email')}, {len(a.get('sessions', []))} sessions)",
          a.get("email") == ME and a["password"]["set"] and len(a["sessions"]) == 2 and sum(s["current"] for s in a["sessions"]) == 1)
    r = requests.delete(f"{API}/v1/me/sessions/{sid_of(t1)}", headers=H, timeout=30)
    check(f"this session isn't ended from here ({r.status_code})", r.status_code == 400)
    r = requests.post(f"{API}/v1/me/sessions/others", headers=H, timeout=30)
    left = requests.get(f"{API}/v1/me/account", headers=H, timeout=30).json()["sessions"]
    check(f"signed out everywhere else ({r.json()}, {len(left)} left)", r.json().get("ended") == 1 and len(left) == 1 and left[0]["current"])
    pid = next(c for c in requests.get(f"{KC}/admin/realms/deepdive/users/{uids[ME]}/credentials", headers={"Authorization": "Bearer " + requests.post(
        f"{KC}/realms/master/protocol/openid-connect/token", data={"grant_type": "password", "client_id": "admin-cli", "username": "admin",
                                                                    "password": "local-dev-admin"}, timeout=30).json()["access_token"]}, timeout=30).json() if c["type"] == "password")["id"]
    r = requests.delete(f"{API}/v1/me/second-steps/{pid}", headers=H, timeout=30)
    check(f"the password isn't removed as a 'second step' ({r.status_code})", r.status_code == 404)
    r = requests.post(f"{API}/v1/me/password", json={"current": "not it", "next": PW2}, headers=H, timeout=30)
    check(f"not without the current password ({r.status_code})", r.status_code == 403)
    r = requests.post(f"{API}/v1/me/password", json={"current": PW, "next": PW2}, headers=H, timeout=30)
    check(f"changed with it ({r.status_code})", r.status_code == 200)
    check("the new password signs in, the old one doesn't", signs_in(ME, PW2) and not signs_in(ME, PW))
    r = requests.get(f"{KC}/realms/deepdive/account", timeout=30, allow_redirects=True)
    check(f"Keycloak's own account pages are off ({r.status_code})", r.status_code != 200 or "disabled" in r.text.lower() or "not found" in r.text.lower())

    print("The support contact")
    s = requests.get(f"{API}/v1/support", headers=H, timeout=30).json()
    check(f"someone to ask, before it's set ({s})", bool(s.get("email")) if not support_aside else s.get("set"))
    r = requests.put(f"{API}/v1/operator/support", json={"email": "help@made-up.example"}, headers=H, timeout=30)
    check(f"only operators set it ({r.status_code})", r.status_code == 403)
    OH = {"Authorization": f"Bearer {sign_in(OP, PW)}"}
    r = requests.put(f"{API}/v1/operator/support", json={"email": f"desk-{RUN}@made-up.example", "name": "Made-up service desk", "url": "https://help.made-up.example"},
                     headers=OH, timeout=30)
    check(f"an operator sets it ({r.status_code})", r.status_code == 200 and requests.get(f"{API}/v1/support", headers=H, timeout=30).json()["email"] == f"desk-{RUN}@made-up.example")

    print("In the browser")
    with sync_playwright() as p:
        b = p.chromium.launch()
        ctx, page, errors = open_signed_in(b, ME, password=PW2, wait_ms=3000)
        try:
            page.goto(f"{APP}/dashboard/user-profile?section=security", wait_until="load")
            page.wait_for_selector("app-account-security [data-part=email]", timeout=30000)
            check("someone who isn't an operator has no Operator link", page.locator("[data-nav=operator]").count() == 0)
            sec = page.locator("app-account-security").inner_text()
            check("Sign-in and security in the app: the email, the password, the sessions", ME in sec and "Change password" in sec and "This browser" in sec)
            page.locator("[data-act=change-password]").click()
            page.fill("#pw-current", PW2); page.fill("#pw-next", PW3); page.fill("#pw-again", PW3)
            page.screenshot(path="/out/account_1_password.png", full_page=True)
            page.locator("#pw-save").click(); page.wait_for_timeout(2500)
            check("the password changed from the profile", signs_in(ME, PW3))
            page.locator("[data-tour=help] .support__icon-wrap").click(); page.wait_for_timeout(500)
            sup = page.locator("[data-support]").first.inner_text()
            check(f"the help menu shows the support contact ({sup})", f"desk-{RUN}@made-up.example" in sup and "Made-up service desk" in sup)
            page.keyboard.press("Escape")
            page.goto(f"{APP}/dashboard/user-profile?section=security", wait_until="load")
            page.wait_for_selector("[data-act=add-otp]", timeout=30000)
            page.screenshot(path="/out/account_2_security.png", full_page=True)
            page.locator("[data-act=add-otp]").click()
            page.wait_for_url(re.compile(rf"^{KC}/.*"), timeout=30000); page.wait_for_load_state("networkidle")
            if page.locator("#password").count():      # asked to sign in again first (kc_action asks for a recent sign-in)
                page.fill("#password", PW3); page.click("#kc-login"); page.wait_for_load_state("networkidle")
            body = page.locator("body").inner_text().lower()
            page.screenshot(path="/out/account_3_totp.png", full_page=True)
            check("adding an authenticator app opens Keycloak's set-up step", "authenticator" in body and page.locator("#totp").count() == 1)
            check(f"no page errors ({errors[:2]})", not errors)
        except Exception:
            page.screenshot(path="/out/account_failed.png", full_page=True)
            raise
        finally:
            b.close()
finally:
    db.execute("delete from records where kind = 'installation' and id = 'support'")
    if support_aside:
        db.execute("insert into records (kind, id, data) values ('installation', 'support', %s)", (json.dumps(support_aside),))
    db.execute("delete from records where kind = 'operators' and id = %s", (uids[OP],))
    for e in (ME, OP):
        db.execute("delete from records where kind = 'users' and data->>'email' = %s", (e,))
        remove_person(e)

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
