"""The installation's mail server (functions/src/mail-settings.ts; setup/mail-settings.component.ts; decided 2026-11-30),
on the dev stack, with Mailpit as the "provider":

  - the one in use: the installer's (SMTP_*), no password shown; the providers offered;
  - a test sent now through settings not yet saved: refused by the server with its reply and a plain hint (no server
    there, a wrong port), delivered through the right one (and it arrives);
  - saved: the password sealed in the database, never sent back (its last characters only); kept when the form leaves
    it empty for the same account, dropped for another server; sign-in's (Keycloak's) set to the same; the platform's
    emails go through it, from its sender;
  - refused: someone not an operator; the setup's routes once the installation has operators; a provider that isn't one;
  - the Operator page's Email tab: what is in use, a provider's server filled in (SendGrid's fixed user), a failed
    test's hint, a test delivered;
  - back to the installer's: removed, sign-in's set back.

Made-up operator; puts everything back.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \\
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 requests 'psycopg[binary]==3.2.3' && python /smoke/mail_settings_smoke.py"
"""
import json, sys, time
sys.path.insert(0, "/smoke")
import psycopg, requests
from playwright.sync_api import sync_playwright
from stack import api, ensure_person, open_signed_in, sign_in

DB = psycopg.connect("postgresql://deepdive:local-dev-password@localhost:5434/deepdive", autocommit=True)
MAIL, KC = "http://localhost:8026", "http://localhost:8180"
RUN = f"ml{int(time.time()) % 100000}"
OP = f"{RUN}-operator@example.com"
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}", flush=True)


def arrived(to, subject="deepdive: test email", seconds=20):
    for _ in range(seconds):
        found = requests.get(f"{MAIL}/api/v1/search", params={"query": f"to:{to} subject:\"{subject}\""}, timeout=10).json().get("messages", [])
        if found:
            return found
        time.sleep(1)
    return []


def realm_smtp():
    t = requests.post(f"{KC}/realms/master/protocol/openid-connect/token", data={"grant_type": "password", "client_id": "admin-cli", "username": "admin",
                                                                                 "password": "local-dev-admin"}, timeout=30).json()["access_token"]
    return requests.get(f"{KC}/admin/realms/deepdive", headers={"Authorization": f"Bearer {t}"}, timeout=30).json().get("smtpServer") or {}


GOOD = {"provider": "own", "host": "mail", "port": 1025, "security": "none", "fromAddress": f"{RUN}@deepdive.local", "fromName": "Made-up Integrity"}
saved_before = (DB.execute("select data from records where kind = 'installation' and id = 'mail'").fetchone() or [None])[0]
smtp_before = realm_smtp()
op_uid = ensure_person(OP)
DB.execute("insert into records (kind, id, data) values ('operators', %s, %s) on conflict (kind, id) do update set data = excluded.data",
           (op_uid, json.dumps({"uid": op_uid, "email": OP, "name": "Made-up operator", "createdBy": "smoke"})))
try:
    T = sign_in(OP, "made-up-pass-1")
    print("In use")
    s, v = api(T, "GET", "/operator/mail")
    m = v.get("mail", {})
    check(f"the installer's: Mailpit, no password shown ({s} {m.get('host')}:{m.get('port')} {m.get('source')})",
          s == 200 and m["host"] == "mail" and m["source"] == "installer" and "password" not in m)
    check(f"the providers offered ({[p['key'] for p in v.get('providers', [])]})",
          [p["key"] for p in v["providers"]] == ["microsoft-365", "google", "amazon-ses", "sendgrid", "mailgun", "brevo", "own"])

    print("A test, before saving")
    s, r = api(T, "POST", "/operator/mail/test", {**GOOD, "host": "no-such-host.invalid", "to": f"{RUN}-a@example.com"})
    check(f"no server there: its reply and a hint ({r.get('code')}: {r.get('hint', '')[:70]})", s == 200 and r["ok"] is False and "couldn't reach" in r["hint"])
    s, r = api(T, "POST", "/operator/mail/test", {**GOOD, "port": 1026, "to": f"{RUN}-a@example.com"})
    check(f"a wrong port ({r.get('code')})", r.get("ok") is False and "port 1026" in r.get("hint", ""))
    s, r = api(T, "POST", "/operator/mail/test", {**GOOD, "to": f"{RUN}-a@example.com"})
    got = arrived(f"{RUN}-a@example.com")
    check(f"the right one: delivered, from its sender ({r.get('response', '')[:40]}; {got and got[0]['From']})",
          r.get("ok") is True and got and got[0]["From"]["Address"] == GOOD["fromAddress"] and got[0]["From"]["Name"] == "Made-up Integrity")

    print("Saved")
    s, sv = api(T, "PUT", "/operator/mail", {**GOOD, "user": "made-up-user", "password": "made-up-secret-9876"})
    rec = DB.execute("select data from records where kind = 'installation' and id = 'mail'").fetchone()[0]
    check(f"saved, the password sealed ({s}; {rec['password'][:3]}…, hint {rec['passwordHint']})",
          s == 200 and rec["password"].startswith("v1.") and "made-up-secret" not in json.dumps(rec) and rec["passwordHint"] == "…9876")
    s, v = api(T, "GET", "/operator/mail")
    check(f"never sent back: that one is set, its last characters ({v['mail'].get('hasPassword')}, {v['mail'].get('passwordHint')})",
          "password" not in v["mail"] and v["mail"]["hasPassword"] and v["mail"]["passwordHint"] == "…9876" and v["mail"]["source"] == "platform")
    sm = realm_smtp()
    check(f"sign-in's set the same ({sv.get('signIn')}; {sm.get('host')}:{sm.get('port')} {sm.get('from')} auth {sm.get('auth')})",
          sv["signIn"]["ok"] and sm.get("host") == "mail" and sm.get("from") == GOOD["fromAddress"] and sm.get("user") == "made-up-user")
    s, sv2 = api(T, "PUT", "/operator/mail", {**GOOD, "user": "made-up-user"})
    rec2 = DB.execute("select data from records where kind = 'installation' and id = 'mail'").fetchone()[0]
    check(f"left empty for the same account: kept ({s}, {rec2.get('passwordHint')})", s == 200 and rec2["passwordHint"] == "…9876")
    s, e = api(T, "PUT", "/operator/mail", {**GOOD, "host": "other.example.com", "user": "made-up-user"})
    check(f"for another server: asked for again, not sent elsewhere ({s} {e.get('error')!r})", s == 400 and "password" in str(e).lower())
    # the platform's emails through it now (Mailpit takes no sign-in: saved without one)
    api(T, "PUT", "/operator/mail", GOOD)
    time.sleep(16)   # the worker reads the mail server at most 15 s ago
    s, q = api(T, "POST", "/operator/test-mail", {"to": f"{RUN}-b@example.com"})
    got = arrived(f"{RUN}-b@example.com", seconds=40)
    check(f"the platform's emails go through it, from its sender (the jobs worker; {got and got[0]['From']})",
          got and got[0]["From"]["Address"] == GOOD["fromAddress"])

    print("Refused")
    NOT = sign_in("reviewer@example.com")   # tester@example.com is one of the dev stack's operators
    s, _ = api(NOT, "GET", "/operator/mail")
    s2, _ = api(NOT, "PUT", "/operator/mail", GOOD)
    check(f"someone not an operator ({s}, {s2})", s == 403 and s2 == 403)
    s, _ = api(None, "POST", "/setup/mail/read", {"code": "local-dev-setup-code"})
    s2, _ = api(None, "PUT", "/setup/mail", {**GOOD, "code": "local-dev-setup-code"})
    check(f"the setup's, once the installation has operators ({s}, {s2})", s == 409 and s2 == 409)
    s, _ = api(T, "PUT", "/operator/mail", {**GOOD, "provider": "carrier-pigeon"})
    check(f"a provider that isn't one ({s})", s == 400)

    print("The Operator page")
    with sync_playwright() as p:
        b = p.chromium.launch()
        ctx, page, errors = open_signed_in(b, OP, "/operator#email", password="made-up-pass-1", wait_ms=6000, viewport={"width": 1300, "height": 1000})
        page.locator("[data-card=email] [data-part=mail-now]").wait_for(timeout=60000)
        now = page.locator("[data-part=mail-now]").inner_text()
        check(f"what is in use ({now[:90]!r})", "mail:1025" in now and "set here" in now)
        page.select_option("[data-field=mail-provider]", "sendgrid")
        check(f"a provider's server filled in, SendGrid's fixed user ({page.input_value('[data-field=mail-host]')}, {page.input_value('[data-field=mail-user]')})",
              page.input_value("[data-field=mail-host]") == "smtp.sendgrid.net" and page.input_value("[data-field=mail-user]") == "apikey"
              and page.locator("[data-field=mail-user][readonly]").count() == 1 and "verified sender" in page.locator("[data-part=mail-note]").inner_text())
        page.select_option("[data-field=mail-provider]", "own")
        page.fill("[data-field=mail-host]", "no-such-host.invalid"); page.fill("[data-field=mail-port]", "1025"); page.select_option("[data-field=mail-security]", "none")
        page.fill("[data-field=mail-user]", "")
        page.fill("[data-field=mail-test-to]", f"{RUN}-c@example.com")
        page.click("[data-act=mail-test]")
        page.locator("[data-part=mail-result]").wait_for(timeout=40000)
        check(f"a failed test: the hint and the server's reply ({page.locator('[data-part=mail-result]').inner_text()[:80]!r})",
              page.locator("[data-part=mail-result][data-ok=false]").count() == 1 and "couldn't reach" in page.locator("[data-part=mail-result]").inner_text())
        page.screenshot(path="/out/mail-settings-failed.png", full_page=True)
        page.fill("[data-field=mail-host]", "mail")
        page.click("[data-act=mail-test]")
        page.locator("[data-part=mail-result][data-ok=true]").wait_for(timeout=40000)
        check("a test delivered from the page", bool(arrived(f"{RUN}-c@example.com")))
        page.screenshot(path="/out/mail-settings-ok.png", full_page=True)
        check(f"no page errors ({errors[:2]})", not errors)
        b.close()

    print("Back to the installer's")
    s, r = api(T, "DELETE", "/operator/mail")
    sm = realm_smtp()
    check(f"removed, sign-in's set back ({s} {r['mail']['source']}; {sm.get('from')})",
          s == 200 and r["mail"]["source"] == "installer" and not DB.execute("select 1 from records where kind = 'installation' and id = 'mail'").fetchone()
          and sm.get("host") == "mail" and sm.get("from") != GOOD["fromAddress"])
finally:
    DB.execute("delete from records where kind = 'installation' and id = 'mail'")
    if saved_before:
        DB.execute("insert into records (kind, id, data) values ('installation', 'mail', %s)", (json.dumps(saved_before),))
    DB.execute("delete from records where kind = 'operators' and id = %s", (op_uid,))
    DB.execute("delete from records where kind = 'users' and id = %s", (op_uid,))

print(f"{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if results and all(results) else "FAIL")
sys.exit(0 if all(results) else 1)
