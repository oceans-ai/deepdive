"""Editions, step 2 (the edition plan, 2026-12-01; functions/src/features.ts, frontend shared/upsell.component.ts;
docs/EDITIONS.md), on the dev stack (its edition switch: no licence needed):

  - one list of what each feature needs: GET /v1/features says, per feature, the edition it needs and whether this
    installation has it; whether the caller is an operator, and a client of the organisation (no teasers for them);
    features not moved yet (step 3) aren't listed
  - the checks use it: a call for a feature the edition lacks is refused with code 'edition', the feature and the
    edition it needs; a higher edition lets it through
  - in the app: where a feature the edition lacks sits, the teaser (its edition, what it does; an operator reads
    "Contact Oceans.ai to upgrade", everyone else is pointed to their organisation's support contact, else the
    installation's); dismissed, a plain line stays, and stays dismissed after a reload

Puts the edition back as it was.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \\
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 requests 'psycopg[binary]==3.2.3' && python /smoke/editions_smoke.py"
"""
import json, sys
sys.path.insert(0, "/smoke")
import psycopg, requests
from playwright.sync_api import sync_playwright
from stack import open_signed_in, sign_in

API, APP = "http://localhost:5014", "http://localhost:4200"
db = psycopg.connect("postgresql://deepdive:local-dev-password@localhost:5434/deepdive", autocommit=True)
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}", flush=True)


tok = {"op": sign_in("tester@example.com"), "staff": sign_in("engineer@example.com"), "client": sign_in("client@client.example")}
api = lambda who, m, p, b=None: requests.request(m, f"{API}{p}", json=b, headers={"Authorization": f"Bearer {tok[who]}"}, timeout=30)
saved = db.execute("select data from records where kind = 'installation' and id = 'edition'").fetchone()
saved_lic = db.execute("select data from records where kind = 'installation' and id = 'licence'").fetchone()

ENG = "2f02x5zQy3TtF3FxBpgtQ77EfzIo"   # engineer@example.com: staff of example.com for this run
MEM = f"example.com--{ENG}"
had_mem = db.execute("select 1 from records where kind = 'memberships' and id = %s", (MEM,)).fetchone()
had_grants = db.execute("select 1 from records where kind = 'role_grants' and data->>'uid' = %s and data->>'orgId' = 'example.com'", (ENG,)).fetchone()
org_support, org_members = db.execute("select data->'support', data->'memberIds' from records where kind = 'organisations' and id = 'example.com'").fetchone()

try:
    if not had_mem:
        db.execute("insert into records (kind, id, data) values ('memberships', %s, %s)", (MEM, json.dumps(
            {"uid": ENG, "type": "employee", "orgId": "example.com", "status": "active", "end": None})))
    db.execute("""update records set data = jsonb_set(data, '{support}', '{"email": "it-desk@example.com", "name": "Example Energy IT desk", "url": null}')
                  where kind = 'organisations' and id = 'example.com'""")
    db.execute("update records set data = jsonb_set(data, '{memberIds}', %s) where kind = 'organisations' and id = 'example.com'",
               (json.dumps(sorted(set((org_members or []) + [ENG]))),))
    if not had_grants:   # an administrator there (not an operator), for the teaser
        api("op", "PUT", f"/v1/orgs/example.com/members/{ENG}", {"role": "admin"})
    db.execute("delete from records where kind = 'installation' and id = 'licence'")
    api("op", "PUT", "/v1/operator/edition", {"level": "community"})
    print("The list")
    f = api("op", "GET", "/v1/features?org=example.com").json()
    wa = f["features"].get("weather-alerts", {})
    check(f"Community: what each feature needs ({len(f['features'])} listed; weather-alerts {wa.get('needs')}, allowed {wa.get('allowed')}); an operator, not a client",
          f["tier"] == "community" and wa.get("needs") == "professional" and wa.get("allowed") is False and f["operator"] and not f["client"]
          and f["features"]["audit-log"]["needs"] == "enterprise" and wa.get("teaser") and wa.get("help"))
    check(f"step 3: the moved features listed (ai-training {f['features'].get('ai-training', {}).get('needs')}, engagements {f['features'].get('engagements', {}).get('needs')}); white label (not built) not",
          f["features"].get("ai-training", {}).get("needs") == "professional" and f["features"].get("engagements", {}).get("needs") == "enterprise" and "white-label" not in f["features"])
    ol = api("op", "GET", "/v1/operator/orgs").json().get("organisations", [])
    managed_n = db.execute("select count(*) from records where kind = 'organisations' and data->>'managedBy' is not null and coalesce(data->>'deleted', 'false') <> 'true'").fetchone()[0]
    check(f"Operator › Organisations: the ones that run here and the samples; a provider's clients a count on its row ({len(ol)} listed, {sum(o.get('clients', 0) for o in ol)} clients of {managed_n} managed)",
          all(not o.get("managedBy") for o in ol) and sum(o.get("clients", 0) for o in ol) == managed_n)
    check(f"an operator is told whether one more organisation fits (Community, several here: {f.get('roomForOrganisation')})", f.get("roomForOrganisation") is False)
    s, c = api("staff", "GET", "/v1/features?org=example.com").json(), api("client", "GET", "/v1/features?org=example.com").json()
    check(f"its staff: not an operator ({s.get('operator')}); a client of it: a client ({c.get('client')})", s.get("operator") is False and not s.get("client") and c.get("client") is True)

    print("The checks")
    r = api("op", "PUT", "/v1/orgs/example.com/ip-allow", {"mode": "everyone", "ranges": [{"cidr": "10.0.0.0/8", "label": "test"}]})
    b = r.json()
    check(f"refused for the edition: code, feature, the edition it needs ({r.status_code} {b.get('code')} {b.get('feature')} {b.get('needs')}: {b.get('message')})",
          r.status_code == 403 and b.get("code") == "edition" and b.get("feature") == "allowed-networks" and b.get("needs") == "enterprise")
    r = api("op", "PUT", "/v1/orgs/example.com/environment", {"pullHours": 3})
    check(f"weather every 3 hours: refused on Community ({r.status_code} {r.json().get('feature')})", r.status_code == 403 and r.json().get("feature") == "weather-hourly")

    print("Step 3: each moved feature refused on Community (before anything else is looked at)")
    A, P = "77CGjwZ0VjtLwbQTIus7", "3vNpAfTCKBvjd9JY5e80"
    calls = [("recommendations", "POST", f"/v1/assets/{A}/recommendations", {}), ("change-requests", "POST", f"/v1/inspections/{P}/change-requests", {}),
             ("progression-alerts", "PUT", "/v1/orgs/example.com/ai/progression", {}), ("standards-assistant", "POST", "/v1/orgs/example.com/standard-documents", {}),
             ("brand-kits", "PUT", "/v1/orgs/example.com/brand-kits/own", {}), ("sso", "PUT", "/v1/orgs/example.com/sso/provider", {}),
             ("ai-training", "POST", "/v1/orgs/example.com/ai/training-sets", {}), ("ai-relearning", "POST", "/v1/orgs/example.com/ai/test-sets", {}),
             # the checker: one kind of data in every edition (example.com's first is wind-visual): another needs Professional
             ("ai-checker-all", "POST", "/v1/orgs/example.com/ai/checkers", {"family": "solar-thermal"}),
             ("scim", "POST", "/v1/orgs/example.com/scim/token", {}), ("engagements", "POST", "/v1/orgs/example.com/engagements", {}),
             ("handovers", "POST", "/v1/orgs/example.com/handovers", {}), ("qualifications", "PATCH", "/v1/orgs/example.com/signing-settings", {"qualifications": True}),
             ("several-organisations", "POST", "/v1/operator/orgs", {"name": "Editions smoke org", "kind": "enterprise", "adminEmail": "nobody@example.com"})]
    wrong = []
    for key, m, path, body in calls:
        r = api("op", m, path, body)
        j = r.json() if r.headers.get("content-type", "").startswith("application/json") else {}
        if not (r.status_code == 403 and j.get("code") == "edition" and j.get("feature") == key):
            wrong.append((key, r.status_code, j.get("feature"), (j.get("message") or "")[:60]))
    check(f"{len(calls)} calls refused with their feature ({wrong or 'all'})", not wrong)
    rd = api("op", "GET", "/v1/orgs/example.com/ai/readiness")
    off = next((f for f in rd.json().get("families", []) if f["family"] == "offshore-visual"), {}) if rd.status_code == 200 else {}
    check(f"training readiness on Community too ({rd.status_code}): offshore ready for a model ({off.get('ready')}, {off.get('have', {}).get('labels')} outlines), not yet a checker ({off.get('readyChecker')}: {off.get('missingChecker')})",
          rd.status_code == 200 and off.get("ready") is True and off.get("readyChecker") is False and off.get("missingChecker"))
    r = api("op", "POST", f"/v1/inspections/{P}/check", {})
    check(f"Community: calibration and the checker for one kind of data are free: checking an inspection isn't refused for the edition ({r.status_code} {r.json().get('code')})",
          not (r.status_code == 403 and r.json().get("code") == "edition"))
    q = api("op", "GET", "/v1/orgs/example.com/qualification-types").json()
    rec = api("op", "GET", f"/v1/assets/{A}/recommendations").json()
    check(f"what was there stays readable, nothing to act on: recommendations locked ({rec.get('locked')}, may propose {rec.get('mayPropose')}); "
          f"qualifications not enforced ({q.get('signingNeedsQualification')}, locked {q.get('enforcementLocked')})",
          rec.get("locked") is True and rec.get("mayPropose") is False and q.get("signingNeedsQualification") is False and q.get("enforcementLocked") is True)

    api("op", "PUT", "/v1/operator/edition", {"level": "professional"})
    rec = api("op", "GET", f"/v1/assets/{A}/recommendations").json()
    r = api("op", "POST", "/v1/orgs/example.com/engagements", {})
    check(f"Professional: recommendations open ({rec.get('locked')}), engagements still refused ({r.status_code} {r.json().get('feature')})",
          not rec.get("locked") and r.status_code == 403 and r.json().get("feature") == "engagements")
    f2 = api("op", "GET", "/v1/features?org=example.com").json()
    r = api("op", "PUT", "/v1/orgs/example.com/environment", {"pullHours": 24})
    check(f"Professional: weather alerts allowed ({f2['features']['weather-alerts']['allowed']}), the audit log not ({f2['features']['audit-log']['allowed']}); the call goes through ({r.status_code})",
          f2["features"]["weather-alerts"]["allowed"] and not f2["features"]["audit-log"]["allowed"] and r.status_code == 200)
    api("op", "PUT", "/v1/operator/edition", {"level": "community"})

    print("In the app")
    with sync_playwright() as p:
        br = p.chromium.launch()
        ctx, page, errors = open_signed_in(br, "tester@example.com", "/dashboard/admin/organisation#environment", wait_ms=6000, viewport={"width": 1400, "height": 1000})
        page.evaluate("() => Object.keys(localStorage).filter(k => k.startsWith('dd.upsell.')).forEach(k => localStorage.removeItem(k))")
        page.reload(wait_until="load")
        up = page.locator("[data-part=upsell][data-feature=weather-hourly]")
        up.wait_for(timeout=60000)
        text = up.inner_text()
        page.screenshot(path="/out/editions-upsell.png")
        check(f"the teaser where the feature sits: its edition, what it does, for an operator ({text[:120]!r})",
              "PROFESSIONAL" in text.upper() and "every hour" in text and "Contact Oceans.ai to upgrade" in text)
        up.locator("[data-act=upsell-dismiss]").click(); page.wait_for_timeout(500)
        plain = page.locator("[data-part=upsell-plain][data-feature=weather-hourly]")
        check(f"dismissed: a plain line stays ({plain.inner_text() if plain.count() else None!r})", plain.count() == 1 and up.count() == 0)
        page.reload(wait_until="load"); page.wait_for_timeout(5000)
        check("still dismissed after a reload", page.locator("[data-part=upsell][data-feature=weather-hourly]").count() == 0
              and page.locator("[data-part=upsell-plain][data-feature=weather-hourly]").count() == 1)
        check(f"no page errors ({errors[:2]})", not errors)
        page.evaluate("() => Object.keys(localStorage).filter(k => k.startsWith('dd.upsell.')).forEach(k => localStorage.removeItem(k))")
        # step 3 screens on Community: the teaser, never a control that does nothing
        screens = [("/dashboard/admin/brand-kits", "brand-kits", None), ("/dashboard/admin/ai?tab=models", "ai-training", "[data-part=ai-models]"),
                   ("/dashboard/admin/ai?tab=rules", "progression-alerts", "[data-field=prog-sigma]"), ("/dashboard/admin/standard-documents", "standards-assistant", "[data-part=upload]"),
                   ("/dashboard/admin/security#sso", "sso", "#sso-save"), ("/dashboard/admin/people#engagements", "engagements", "#engage-open"),
                   ("/dashboard/admin/people#handovers", "handovers", "#ho-start"), ("/dashboard/admin/people#qualifications", "qualifications", "#q-needed"),
                   ("/operator#organisations", "several-organisations", "[data-card=new-organisation] form")]
        bad = []
        for path, feat, control in screens:
            page.goto("http://localhost:4200" + path, wait_until="load")
            try:
                page.locator(f"[data-part=upsell][data-feature={feat}]").first.wait_for(timeout=30000)
            except Exception:
                bad.append((path, "no teaser")); page.screenshot(path=f"/out/editions-missing-{feat}.png"); continue
            if control and page.locator(control).count():
                bad.append((path, f"{control} still there"))
        page.screenshot(path="/out/editions-operator-orgs.png")
        check(f"{len(screens)} screens: the teaser, and the control gone ({bad or 'all'})", not bad)
        page.goto("http://localhost:4200/dashboard/admin/ai?tab=models", wait_until="load")
        page.locator("[data-part=ai-checkers]").wait_for(timeout=60000)
        page.locator("[data-part=upsell][data-feature=ai-checker-all]").wait_for(timeout=30000)   # teasers come with /v1/features
        check("Admin › AI on Community: calibration and checkers shown (one kind of data), test sets teased",
              page.locator("[data-part=ai-calibration]").count() == 1 and page.locator("[data-part=ai-checker-one]").count() == 1
              and page.locator("[data-part=upsell][data-feature=ai-checker-all]").count() == 1 and page.locator("[data-part=upsell][data-feature=ai-relearning]").count() == 1
              and page.locator("[data-part=ai-test-sets]").count() == 0)
        nxt = page.locator("[data-part=ai-readiness] [data-family=offshore-visual] [data-part=ai-readiness-next]")
        nxt.wait_for(timeout=60000)
        check(f"Admin › AI: the readiness view, pointing a ready family to a pilot through the operator ({nxt.inner_text()[:90]!r})",
              "training pilot" in nxt.inner_text() and "operator" in nxt.inner_text())
        check(f"no page errors ({errors[:2]})", not errors)
        ctx.close()
        # staff (an administrator, not an operator): asked to go to whoever runs their deepdive, never to Oceans.ai
        ctx, page, errors = open_signed_in(br, "engineer@example.com", "/dashboard/admin/organisation#environment", wait_ms=6000, viewport={"width": 1400, "height": 1000})
        up = page.locator("[data-part=upsell][data-feature=weather-hourly]")
        try:
            up.wait_for(timeout=60000)
        except Exception:
            page.screenshot(path="/out/editions-upsell-staff.png"); print("   at", page.url, page.locator("body").inner_text()[:400]); raise
        text, href = up.inner_text(), up.locator("[data-act=upsell-contact]").get_attribute("href")
        page.screenshot(path="/out/editions-upsell-staff.png")
        check(f"staff: asked to go to their support contact, not Oceans.ai ({text[:110]!r}, {href})",
              "Ask Example Energy IT desk about upgrading" in text and "Oceans.ai" not in text and href.startswith("mailto:it-desk@example.com"))
        check(f"no page errors ({errors[:2]})", not errors)
        br.close()
finally:
    if not had_mem:   # out again through the API (what it keeps in step goes too), then whatever is left
        api("op", "DELETE", f"/v1/orgs/example.com/members/{ENG}")
        import time; time.sleep(3)
    db.execute("update records set data = jsonb_set(data, '{memberIds}', %s) where kind = 'organisations' and id = 'example.com'", (json.dumps(org_members or []),))
    if org_support is None:
        db.execute("update records set data = data - 'support' where kind = 'organisations' and id = 'example.com'")
    else:
        db.execute("update records set data = jsonb_set(data, '{support}', %s) where kind = 'organisations' and id = 'example.com'", (json.dumps(org_support),))
    if not had_grants:
        db.execute("delete from records where kind = 'role_grants' and data->>'uid' = %s and data->>'orgId' = 'example.com'", (ENG,))
    if not had_mem:
        db.execute("delete from records where kind = 'memberships' and id = %s", (MEM,))
    db.execute("delete from records where kind = 'installation' and id in ('edition', 'licence')")
    if saved:
        db.execute("insert into records (kind, id, data) values ('installation', 'edition', %s)", (json.dumps(saved[0]),))
    if saved_lic:
        db.execute("insert into records (kind, id, data) values ('installation', 'licence', %s)", (json.dumps(saved_lic[0]),))

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
