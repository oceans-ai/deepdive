"""Engagements in the app (workspace/org-engagements.component.ts, the blind first pass banner in
inspection-workspace.component.ts; platform plan, identity C1), signed in through Keycloak against the platform API on
Postgres, from both sides: the enterprise engages a vendor (signing allowed, so it approves who is named; the blind
first pass on); the vendor's administrator names one of their people as Inspector; the enterprise approves; that
person, on an inspection's team, sees the blind first pass and compares; the enterprise changes the history setting
and ends the engagement.

Needs the dev stack's Postgres profile (keycloak, api-pg) and the frontend dev server. Made-up organisations; removes
them. Screenshots to /out (engage_*.png).

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 requests 'psycopg[binary]==3.2.3' && python /smoke/engagements_ui_smoke.py"
"""
import datetime, json, re, time
import psycopg, requests
from playwright.sync_api import sync_playwright

APP, KC = "http://localhost:4200", "http://localhost:8180"
PG = "postgresql://deepdive:local-dev-password@localhost:5434/deepdive"
ENTA, VENA, STAFF = ("tester@example.com", "6xe9MyB81TGS9tHNhrka8941qKy2"), ("engineer@example.com", "2f02x5zQy3TtF3FxBpgtQ77EfzIo"), ("reviewer@example.com", "rW3FsZCMmoLBRURZF00RIwqBcxFJ")
RUN = f"eu{int(time.time()) % 100000}"
ENT, VEN, A1, OLD, NEW = f"{RUN}-plant.example", f"{RUN}-inspect.example", f"{RUN}-asset", f"{RUN}-2025", f"{RUN}-now"
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}")


db = psycopg.connect(PG, autocommit=True)
put = lambda kind, id, data: db.execute("insert into records (kind, id, data) values (%s, %s, %s) on conflict (kind, id) do update set data = excluded.data",
                                        (kind, id, json.dumps(data)))
get = lambda kind, id: (db.execute("select data from records where kind = %s and id = %s", (kind, id)).fetchone() or [None])[0]
now = {"$time": time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime(time.time() - 60))}
saved = {u: get("users", u) for _, u in (ENTA, VENA, STAFF)}
try:
    put("users", ENTA[1], {**(saved[ENTA[1]] or {}), "email": ENTA[0], "displayName": "Made-up Plant Admin", "domain": ENT})
    put("users", VENA[1], {**(saved[VENA[1]] or {}), "email": VENA[0], "displayName": "Made-up Vendor Admin", "domain": VEN})
    put("users", STAFF[1], {**(saved[STAFF[1]] or {}), "email": STAFF[0], "displayName": "Made-up Inspector", "domain": VEN})
    for org, kind, admin, name in ((ENT, "enterprise", ENTA, f"Plant owner {RUN}"), (VEN, "vendor", VENA, f"Inspection firm {RUN}")):
        put("organisations", org, {"name": name, "accessModel": "grants", "kind": kind, "deploymentMode": "asset-owner" if kind == "enterprise" else "service-provider",
                                   "memberIds": [admin[1]] + ([STAFF[1]] if org == VEN else []), "roles": {admin[1]: "admin", **({STAFF[1]: "viewer"} if org == VEN else {})}})
        put("memberships", f"{org}--{admin[1]}", {"uid": admin[1], "orgId": org, "type": "employee", "status": "active", "start": now})
        put("functional_roles", f"{org}--org-admin", {"orgId": org, "key": "org-admin", "name": "Organisation Admin", "permissions": ["administer", "manage-access"], "version": 1})
        put("role_grants", f"{RUN}-{kind}", {"uid": admin[1], "orgId": org, "membershipId": f"{org}--{admin[1]}", "roleId": f"{org}--org-admin",
                                             "scope": {"kind": "org", "id": org}, "start": now})
    put("memberships", f"{VEN}--{STAFF[1]}", {"uid": STAFF[1], "orgId": VEN, "type": "employee", "status": "active", "start": now})
    for key, name, perms in (("inspector", "Inspector", ["view", "contribute", "review"]), ("inspection-lead", "Inspection Lead", ["view", "contribute", "review"])):
        put("functional_roles", f"{ENT}--{key}", {"orgId": ENT, "key": key, "name": name, "permissions": perms, "version": 1})
    put("assets", A1, {"assetName": f"Turbine {RUN}", "domain": ENT, "ownerOrg": ENT})
    put("projects", OLD, {"name": f"Last year {RUN}", "domain": ENT, "ownerOrg": ENT, "assetId": A1, "inspectionDate": "2025-06-01",
                          "approvedAt": {"$time": "2025-07-01T00:00:00.000Z"}, "people": {}})
    put("projects", NEW, {"name": f"This year {RUN}", "domain": ENT, "ownerOrg": ENT, "assetId": A1, "inspectionDate": "2026-06-01", "people": {STAFF[1]: {"role": "owner"}}})
    time.sleep(6)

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
            page.goto(f"{APP}/dashboard/admin/people#engagements", wait_until="load"); page.wait_for_timeout(7000)
            return ctx, page

        def pick(page, sel, text):
            page.locator(sel).click(); page.wait_for_timeout(400)
            page.locator("mat-option", has_text=text).first.click(); page.wait_for_timeout(300)

        print("The enterprise engages the vendor")
        ctx, page = signed_in(ENTA[0])
        card = page.locator("app-org-engagements")
        card.locator("#engage-open").click(); page.wait_for_timeout(600)
        pick(page, "#engage-vendor", f"Inspection firm {RUN}")
        card.locator("mat-checkbox[data-perm=approve] input").check(force=True)
        card.locator("mat-checkbox", has_text="Blind first pass").locator("input").check(force=True)
        last = (datetime.date.today() + datetime.timedelta(days=90)).isoformat()
        card.locator("#engage-last-day").fill(last)
        page.screenshot(path="/out/engage_1_form.png", full_page=True)
        card.locator("#engage-save").click(); page.wait_for_timeout(1500)
        page.screenshot(path="/out/engage_1b_saved.png", full_page=True)
        page.wait_for_timeout(1500)
        eng = card.locator("[data-engagement]").first
        check("engaged: listed, signing allowed so they approve who is named, blind first pass",
              f"Inspection firm {RUN}" in eng.inner_text() and "you approve who they name" in eng.inner_text() and "blind first pass" in eng.inner_text())
        check("shows until when", "until" in eng.inner_text())
        ctx.close()
        eid, end0 = db.execute("select id, data->>'end' from records where kind = 'engagements' and data->>'enterprise' = %s", (ENT,)).fetchone()
        check(f"with its last day ({last}): the engagement ends then ({end0})", bool(end0) and last in str(end0))

        print("The vendor names one of its people")
        ctx, page = signed_in(VENA[0])
        card = page.locator("app-org-engagements")
        check("the vendor's administrator sees the client", f"Plant owner {RUN}" in card.inner_text())
        pick(page, f"[data-name-who='{eid}']", "Made-up Inspector")
        pick(page, f"[data-name-role='{eid}']", "Inspector")
        page.screenshot(path="/out/engage_2_vendor.png", full_page=True)
        card.get_by_role("button", name="Name", exact=True).click(); page.wait_for_timeout(3000)
        check("named: waiting for the client's approval", "Waiting for their approval" in card.inner_text())
        ctx.close()

        print("The enterprise approves")
        ctx, page = signed_in(ENTA[0])
        card = page.locator("app-org-engagements")
        row = card.locator(f"tr[data-staff='{STAFF[1]}']")
        check("sees who is waiting", "Waiting for approval" in row.inner_text())
        row.get_by_role("button", name=re.compile("^Approve")).click(); page.wait_for_timeout(3000)
        check("approves", "Waiting for approval" not in card.locator(f"tr[data-staff='{STAFF[1]}']").inner_text())
        day = card.locator("[data-field=engagement-last-day]").first
        check(f"the last day shown on the engagement ({day.input_value()})", day.input_value() == last)
        later = (datetime.date.today() + datetime.timedelta(days=120)).isoformat()
        day.fill(later); day.dispatch_event("change"); page.wait_for_timeout(2500)
        end1 = db.execute("select data->>'end' from records where kind = 'engagements' and id = %s", (eid,)).fetchone()[0]
        check(f"moved to {later} ({end1})", bool(end1) and end1 != end0)
        day.fill(""); day.dispatch_event("change"); page.wait_for_timeout(2500)
        end2 = db.execute("select data->'end' from records where kind = 'engagements' and id = %s", (eid,)).fetchone()[0]
        check(f"cleared: ended by hand only ({end2})", end2 is None)
        ctx.close()

        print("Blind first pass, for the vendor's inspector")
        put("role_grants", f"{RUN}-team", {"uid": STAFF[1], "orgId": ENT, "membershipId": f"{VEN}--{STAFF[1]}", "roleId": f"{ENT}--inspection-lead",
                                           "scope": {"kind": "inspection", "id": NEW}, "engagementId": eid, "start": now})
        time.sleep(6)
        ctx, page = signed_in(STAFF[0])
        page.goto(f"{APP}/dashboard/projects/{NEW}/team", wait_until="load"); page.wait_for_timeout(6000)
        page.screenshot(path="/out/engage_3_blind.png")
        banner = page.locator(".blind-pass")
        check("this year's inspection shows the blind first pass", banner.count() == 1 and "Blind first pass" in banner.inner_text())
        banner.get_by_role("button", name=re.compile("Compare")).click(); page.wait_for_timeout(3000)
        check("comparing lifts it", page.locator(".blind-pass").count() == 0)
        ctx.close()

        print("History and ending")
        ctx, page = signed_in(ENTA[0])
        card = page.locator("app-org-engagements")
        eng = card.locator(f"[data-engagement='{eid}']")
        eng.locator("mat-select").last.click(); page.wait_for_timeout(400)
        page.locator("mat-option", has_text="History: all approved").click(); page.wait_for_timeout(3000)
        check("the enterprise changes what they see of history", "all approved inspections" in card.locator(f"[data-engagement='{eid}']").inner_text())
        page.on("dialog", lambda d: d.accept())
        card.locator(f"[data-engagement='{eid}']").get_by_role("button", name="End engagement").click(); page.wait_for_timeout(3000)
        page.screenshot(path="/out/engage_4_ended.png", full_page=True)
        check("and ends it", "Ended" in card.locator(f"[data-engagement='{eid}']").inner_text())
        ctx.close()
        check(f"no page errors ({errors[:2]})", not errors)
        b.close()
finally:
    db.execute("delete from records where id like %s", (f"{RUN}%",))
    db.execute("delete from records where kind in ('role_grants', 'memberships', 'functional_roles', 'engagements', 'history_views', 'history_reveals') "
               "and (data->>'orgId' in (%s, %s) or data->>'enterprise' = %s or data->>'projectId' = %s)", (ENT, VEN, ENT, NEW))
    for u, d in saved.items():
        if d is None:
            db.execute("delete from records where kind = 'users' and id = %s", (u,))
        else:
            put("users", u, d)

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
