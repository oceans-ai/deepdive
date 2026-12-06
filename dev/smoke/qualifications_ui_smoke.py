"""Qualifications and signing in the app (workspace/org-qualifications.component.ts, the report dialog's signing panel;
identity C4), signed in through Keycloak against the platform API on Postgres: an engineer adds a qualification with
its certificate; the administrator verifies it and switches "signing needs a qualification" on; on the report, the
engineer marks the inspection safety / regulatory (their T2 certificate can't sign it then), takes it back to T2 and
signs: the report is sealed, the signature showing the qualification it relied on.

Needs the dev stack's Postgres profile (keycloak, api-pg, jobs, files) and the frontend dev server. Made-up
organisation; removes it. Screenshots to /out (qualifications_*.png).

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 requests 'psycopg[binary]==3.2.3' && python /smoke/qualifications_ui_smoke.py"
"""
import json, re, sys, time
sys.path.insert(0, "/smoke")
import psycopg, requests
from stack import API, sign_in
from playwright.sync_api import sync_playwright

APP, KC = "http://localhost:4200", "http://localhost:8180"
PG = "postgresql://deepdive:local-dev-password@localhost:5434/deepdive"
ADM, ENG, INSP = ("tester@example.com", "6xe9MyB81TGS9tHNhrka8941qKy2"), ("reviewer@example.com", "rW3FsZCMmoLBRURZF00RIwqBcxFJ"), ("engineer@example.com", "2f02x5zQy3TtF3FxBpgtQ77EfzIo")
RUN = f"qx{int(time.time()) % 100000}"
ORG, S1, A1, P, R = f"{RUN}.example", f"{RUN}-site", f"{RUN}-asset", f"{RUN}-insp", f"{RUN}-report"
PDF = b"%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n"
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}")


db = psycopg.connect(PG, autocommit=True)
put = lambda kind, id, data: db.execute("insert into records (kind, id, data) values (%s, %s, %s) on conflict (kind, id) do update set data = excluded.data",
                                        (kind, id, json.dumps(data)))
get = lambda kind, id: (db.execute("select data from records where kind = %s and id = %s", (kind, id)).fetchone() or [None])[0]
now = {"$time": time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime(time.time() - 60))}
people = {ADM: "Made-up Admin", ENG: "Made-up Engineer", INSP: "Made-up Inspector"}
saved = {u: get("users", u) for _, u in people}
try:
    for (email, u), name in people.items():
        put("users", u, {**(saved[u] or {}), "email": email, "displayName": name, "domain": ORG})
    put("organisations", ORG, {"name": f"Solar owner {RUN}", "accessModel": "grants", "kind": "enterprise", "rolePack": "solar", "memberIds": [u for _, u in people], "roles": {}})
    roles = {"org-admin": (["administer", "manage-access"], []), "viewer": (["view"], []),
             "integrity-engineer": (["view", "contribute", "review", "approve", "approve-critical"], ["approve", "approve-critical"]), "inspector": (["view", "contribute", "review"], [])}
    for k, (p, q) in roles.items():
        put("functional_roles", f"{ORG}--{k}", {"orgId": ORG, "key": k, "name": "Performance Engineer" if k == "integrity-engineer" else k, "permissions": p, "qualificationsFor": q, "version": 1})
    for (email, u), keys in ((ADM, ["org-admin", "viewer"]), (ENG, ["integrity-engineer"]), (INSP, ["inspector"])):
        put("memberships", f"{ORG}--{u}", {"uid": u, "orgId": ORG, "type": "employee", "status": "active", "start": now})
        for k in keys:
            put("role_grants", f"{RUN}-{u[:6]}-{k}", {"uid": u, "orgId": ORG, "membershipId": f"{ORG}--{u}", "roleId": f"{ORG}--{k}", "scope": {"kind": "org", "id": ORG}, "start": now})
    put("sites", S1, {"name": f"Plant {RUN}", "domain": ORG, "ownerOrg": ORG})
    put("assets", A1, {"assetName": f"Block {RUN}", "domain": ORG, "ownerOrg": ORG, "siteId": S1, "assetClass": "solar-block"})
    put("projects", P, {"name": f"Inspection {RUN}", "domain": ORG, "ownerOrg": ORG, "assetId": A1, "inspectionDate": "2026-06-01"})
    time.sleep(6)
    # the inspector makes the report from a template and locks it for review (html-reports.ts)
    H = {"Authorization": f"Bearer {sign_in(INSP[0])}"}
    R = requests.post(f"{API}/inspections/{P}/html-reports", json={"name": "Report"}, headers=H, timeout=120).json()["id"]
    requests.post(f"{API}/html-reports/{R}/lock", json={"lock": True}, headers=H, timeout=120)

    with sync_playwright() as p:
        b = p.chromium.launch()
        errors = []

        def signed_in(email, path):
            ctx = b.new_context(viewport={"width": 1440, "height": 1100})
            page = ctx.new_page()
            page.on("pageerror", lambda e: errors.append(str(e)[:200]))
            page.on("dialog", lambda d: d.accept())
            page.goto(f"{APP}/?signin=keycloak", wait_until="load")
            page.wait_for_url(re.compile(rf"^{KC}/.*"), timeout=30000)
            page.fill("#username", email); (page.locator("#password").count() or (page.click("#kc-login"), page.wait_for_selector("#password"))); page.fill("#password", "local-dev-password"); page.click("#kc-login")
            page.wait_for_url(re.compile(rf"^{APP}/dashboard.*"), timeout=60000); page.wait_for_timeout(5000)
            page.goto(f"{APP}{path}", wait_until="load"); page.wait_for_timeout(7000)
            return ctx, page

        print("The engineer adds their qualification")
        ctx, page = signed_in(ENG[0], "/dashboard/admin/people#qualifications")
        card = page.locator("#qualifications")
        check("the Qualifications card is there", card.count() == 1)
        page.click("#q-add-open"); page.wait_for_timeout(500)
        page.click("#q-type"); page.wait_for_timeout(400); page.locator("mat-option", has_text="Thermography Level 2").click(); page.wait_for_timeout(300)
        page.fill("#q-issuer", "Made-up Thermography Board"); page.fill("#q-number", "TH-2-042")
        page.fill("#q-expires", time.strftime("%Y-%m-%d", time.gmtime(time.time() + 400 * 86400)))
        page.set_input_files("#q-file", files=[{"name": "certificate.pdf", "mimeType": "application/pdf", "buffer": PDF}])
        page.screenshot(path="/out/qualifications_1_add.png")
        page.click("#q-save"); page.wait_for_timeout(4000)
        q = db.execute("select data from records where kind = 'qualifications' and data->>'orgId' = %s", (ORG,)).fetchone()
        check(f"it waits for verification, its certificate stored ({(q[0] if q else {}).get('status')}, {(q[0] if q else {}).get('file', '')[:40]})",
              q and q[0]["status"] == "pending" and q[0].get("file", "").startswith(f"qualifications/{ORG}/{ENG[1]}/") and "Waiting for verification" in card.inner_text())
        ctx.close()

        print("The administrator verifies it and switches the rule on")
        ctx, page = signed_in(ADM[0], "/dashboard/admin/people#qualifications")
        card = page.locator("#qualifications")
        check("it is waiting for them", "Waiting for verification" in card.inner_text() and "Thermography Level 2" in card.inner_text())
        card.get_by_role("button", name="Verify").click(); page.wait_for_timeout(3000)
        check("verified", "Verified" in page.locator("#qualifications").inner_text())
        page.locator("#q-needed").click(); page.wait_for_timeout(2500)
        check("signing now needs a qualification", (get("organisations", ORG) or {}).get("signingNeedsQualification") is True)
        page.locator("#qualifications").screenshot(path="/out/qualifications_2_verified.png")
        ctx.close()
        time.sleep(6)

        print("Signing the report")
        ctx, page = signed_in(ENG[0], f"/dashboard/reports/{R}")
        page.wait_for_selector("[data-part=status]", timeout=40000)
        page.get_by_role("tab", name="Signatures").click(); page.wait_for_timeout(3000)
        page.screenshot(path="/out/qualifications_r_page.png")
        panel = page.locator("#report-signing")
        check(f"T2, and they may sign on their qualification ({panel.inner_text()[:120] if panel.count() else ''!r})",
              panel.count() == 1 and "T2" in panel.inner_text() and "relying on Thermography Level 2" in panel.inner_text())
        page.click("#mark-t3"); page.fill("#t3-reason", "Regulator submission"); page.click("#t3-save"); page.wait_for_timeout(3000)
        check(f"marked safety / regulatory, their T2 certificate can't sign it ({panel.inner_text()[:140]!r})",
              "T3" in panel.inner_text() and "can't sign" in panel.inner_text())
        page.screenshot(path="/out/qualifications_3_t3.png")
        panel.get_by_role("button", name="Back to T2").click(); page.wait_for_timeout(3000)
        page.click("[data-act=approve]"); page.wait_for_timeout(5000)
        page.screenshot(path="/out/qualifications_4_signed.png")
        pr = get("projects", P) or {}
        check(f"signed: the report is sealed (revision {pr.get('sealed', {}).get('revision')})", pr.get("sealed", {}).get("revision") == 1)
        sig = page.locator("[data-part=signature]").first.inner_text() if page.locator("[data-part=signature]").count() else ""
        check(f"the signature shows what it relied on ({sig!r})", "Made-up Engineer" in sig and "Thermography Level 2" in sig)
        ctx.close()
        check(f"no page errors ({errors[:2]})", not errors)
        b.close()
finally:
    db.execute("delete from records where kind in ('findings', 'reports', 'seals', 'tags') and (data->>'projectId' = %s or data->'reportData'->>'projectId' = %s)", (P, P))
    db.execute("delete from records where kind in ('qualifications', 'accountability') and data->>'orgId' = %s", (ORG,))
    db.execute("delete from records where id like %s", (f"{RUN}%",))
    db.execute("delete from records where kind in ('role_grants', 'memberships', 'functional_roles') and data->>'orgId' = %s", (ORG,))
    for u, d in saved.items():
        if d is None:
            db.execute("delete from records where kind = 'users' and id = %s", (u,))
        else:
            put("users", u, d)

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
