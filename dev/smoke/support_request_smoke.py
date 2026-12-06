"""Support requests to Oceans.ai from the Operator page (functions/src/api/support-requests.ts; registry/src/index.js
POST /support), on the dev stack with the download service's local stand-in (registry/dev-server.mjs) as
deepdive-gatekeeper on the dev network (dev/api.env.local DEEPDIVE_GET_URL), published on localhost:8099.

  - Community: "Buy support", its services; Professional: "Request additional support", its own; Enterprise: no form
  - what is sent: the installation, version, edition, licence; the operator's contact; refused without a need or a name
  - sent: emailed to support@oceansai.tech with the operator's email as Reply-To; kept here; a copy to the operator
  - the service down: kept as not sent, with the text and a ready email; only operators
  - the form on Operator › Installation sends one

Puts the edition switch back as it was.

    registry/test/support_run.sh     (starts the stand-in, runs this, stops it)
"""
import base64, json, re, time
import psycopg, requests
from playwright.sync_api import sync_playwright
from stack import sign_in, PG

API, GK, APP, KC = "http://localhost:5014/v1", "http://localhost:8099", "http://localhost:4200", "http://localhost:8180"
db = psycopg.connect(PG, autocommit=True)
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}", flush=True)


tok = {"op": sign_in("tester@example.com"), "member": sign_in("reviewer@example.com")}
api = lambda who, m, p, b=None: requests.request(m, f"{API}{p}", json=b, headers={"Authorization": f"Bearer {tok[who]}"}, timeout=60)
saved = db.execute("select data from records where kind = 'installation' and id = 'edition'").fetchone()
sent = lambda: requests.get(f"{GK}/__sent", timeout=10).json()
body_of = lambda raw: base64.b64decode(re.sub(r"\s", "", raw.split("\r\n\r\n", 1)[1])).decode()
start = db.execute("select count(*) from records where kind = 'support_requests'").fetchone()[0]

try:
    print("By edition")
    api("op", "PUT", "/operator/edition", {"level": "community"})
    c = api("op", "GET", "/operator/support").json()
    keys = [x["key"] for x in (c.get("offer") or {}).get("services", [])]
    check(f"Community: '{(c.get('offer') or {}).get('title')}', {keys}", (c.get("offer") or {}).get("title") == "Buy support from Oceans.ai" and "support-plan" in keys and "out-of-hours" not in keys)
    check(f"what is sent besides the form: the installation, version, edition ({c['draft'].get('installation', '')[:12]}…, {c['draft'].get('version')}, {c['draft'].get('edition')}); to {c.get('to')}",
          str(c["draft"].get("installation", "")).startswith("inst-") and c["draft"].get("edition") == "community" and c.get("to") == "support@oceansai.tech")
    api("op", "PUT", "/operator/edition", {"level": "professional"})
    p = api("op", "GET", "/operator/support").json()
    keys = [x["key"] for x in (p.get("offer") or {}).get("services", [])]
    check(f"Professional: '{(p.get('offer') or {}).get('title')}', {keys}", (p.get("offer") or {}).get("title") == "Request additional support from Oceans.ai" and "out-of-hours" in keys and "support-plan" not in keys)
    api("op", "PUT", "/operator/edition", {"level": "enterprise"})
    e = api("op", "GET", "/operator/support").json()
    r = api("op", "POST", "/operator/support", {"services": ["other"], "note": "x"})
    check(f"Enterprise: no form, its agreement instead (offer {e.get('offer')}; a request {r.status_code})", e.get("offer") is None and r.status_code == 409)

    print("Sending")
    api("op", "PUT", "/operator/edition", {"level": "professional"})
    r = api("op", "POST", "/operator/support", {"services": [], "note": " "})
    check(f"refused without a need ({r.status_code})", r.status_code == 400)
    r = api("op", "POST", "/operator/support", {"services": ["on-site"], "name": "", "email": "not-an-email"})
    check(f"refused without a name and an email to answer ({r.status_code})", r.status_code == 400)
    check(f"only operators ({api('member', 'GET', '/operator/support').status_code}, {api('member', 'POST', '/operator/support', {'services': ['on-site']}).status_code})",
          api("member", "GET", "/operator/support").status_code == 403 and api("member", "POST", "/operator/support", {"services": ["on-site"]}).status_code == 403)
    before = len(sent())
    r = api("op", "POST", "/operator/support", {"services": ["on-site", "support-plan", "extra-hours"], "note": "Two days on site in March, Nordwind farm.",
                                                "name": "Made-up Operator", "email": "operator@example.com", "phone": "+00 000", "organisation": "Made-up Ltd"})
    j = r.json()
    check(f"sent ({r.status_code}: {j.get('state')}, {j.get('ref')})", r.status_code == 200 and j.get("state") == "sent" and str(j.get("ref", "")).startswith("sr-"))
    m = sent()[before:] if len(sent()) > before else []
    raw = m[-1]["raw"] if m else ""
    text = body_of(raw) if raw else ""
    check(f"emailed to {m[-1]['to'] if m else '?'}, answered to the operator (Reply-To)", bool(m) and m[-1]["to"] == "support@oceansai.tech" and "Reply-To: Made-up Operator <operator@example.com>" in raw)
    check("the email says what is asked, by whom, for which installation and edition, with the note",
          "On-site help" in text and "Extra support hours" in text and "A support plan" not in text and c["draft"]["installation"] in text and "Edition: professional" in text
          and "Nordwind farm" in text and "+00 000" in text)
    rec = db.execute("select data from records where kind = 'support_requests' order by data->>'at' desc limit 1").fetchone()[0]
    check(f"kept here ({rec.get('state')}, by {rec.get('byName')})", rec.get("state") == "sent" and rec.get("byName") == "Made-up Operator")
    time.sleep(2)
    copy = db.execute("select data from records where kind = 'mail' and data->'to' ? 'operator@example.com' order by updated_at desc limit 1").fetchone()
    check("a copy to the operator, through this installation's mail", bool(copy) and copy[0]["message"]["subject"] == "Your request to Oceans.ai")

    print("When it can't be sent")
    requests.post(f"{GK}/__mail/fail", timeout=10)
    r = api("op", "POST", "/operator/support", {"services": ["on-site"], "note": "Again", "name": "Made-up Operator", "email": "operator@example.com"})
    j = r.json()
    check(f"kept as not sent, with why ({j.get('state')}: {j.get('why')})", j.get("state") == "not-sent" and bool(j.get("why")))
    check("with the request to copy and a ready email to Oceans.ai", "On-site help" in j.get("text", "") and j.get("mailto", "").startswith("mailto:support@oceansai.tech?subject="))
    requests.post(f"{GK}/__mail/ok", timeout=10)
    l = api("op", "GET", "/operator/support").json()["requests"]
    check(f"both listed, newest first ({[x['state'] for x in l[:2]]})", [x["state"] for x in l[:2]] == ["not-sent", "sent"])

    print("The form")
    with sync_playwright() as pw:
        b = pw.chromium.launch(); errors = []
        ctx = b.new_context(viewport={"width": 1440, "height": 1100}); page = ctx.new_page()
        page.on("pageerror", lambda e: errors.append(str(e)[:200]))
        page.goto(f"{APP}/?signin=keycloak", wait_until="load")
        page.wait_for_url(re.compile(rf"^{KC}/.*"), timeout=30000)
        page.fill("#username", "tester@example.com"); (page.locator("#password").count() or (page.click("#kc-login"), page.wait_for_selector("#password")))
        page.fill("#password", "local-dev-password"); page.click("#kc-login")
        page.wait_for_url(re.compile(rf"^{APP}/dashboard.*"), timeout=60000); page.wait_for_timeout(4000)
        page.goto(f"{APP}/operator#installation", wait_until="load"); page.wait_for_timeout(7000)
        card = page.locator("app-support-card")
        check(f"on Operator › Installation: '{card.locator('h2').inner_text() if card.locator('h2').count() else ''}'", "Request additional support" in (card.inner_text() if card.count() else ""))
        card.locator("[data-action=support-open]").click(); page.wait_for_timeout(500)
        card.locator("mat-checkbox[data-service=out-of-hours] input").check(force=True)
        card.locator("[data-field=support-note]").fill("Cover for the night shift in April.")
        card.locator("[data-part=support-preview] summary").click(); page.wait_for_timeout(300)
        check("shows what is sent", c["draft"]["installation"] in card.locator("[data-part=support-preview]").inner_text())
        page.screenshot(path="/out/support_1_form.png", full_page=True)
        n = len(sent())
        card.locator("[data-action=support-send]").click(); page.wait_for_timeout(3000)
        page.screenshot(path="/out/support_2_sent.png", full_page=True)
        check("sent from the form: emailed, listed", len(sent()) == n + 1 and "Support beyond business hours" in card.locator("[data-part=support-requests]").inner_text())
        check(f"no page errors ({errors[:2]})", not errors)
        b.close()
finally:
    db.execute("delete from records where kind = 'installation' and id = 'edition'")
    if saved:
        db.execute("insert into records (kind, id, data) values ('installation', 'edition', %s)", (json.dumps(saved[0]),))
    db.execute("delete from records where kind = 'support_requests' and data->>'byName' in ('Made-up Operator') or (kind = 'support_requests' and data->'contact'->>'email' = 'tester@example.com')")

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
