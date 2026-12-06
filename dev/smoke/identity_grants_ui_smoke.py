"""The app on an organisation moved to grants (platform plan, identity A3b), signed in through Keycloak against the
platform API on Postgres: a made-up vendor and its client's enterprise as the move leaves them (owners, an engagement
of all the vendor's staff, team grants). The vendor's engineer sees the client's asset and inspection on the
dashboard and the inspection's team (written from its grants); the client's member (Viewer of their enterprise, as
the move makes them) sees only their own enterprise's asset and inspection.

Needs the dev stack's Postgres profile (keycloak, api-pg) and the frontend dev server. Removes what it makes.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 'psycopg[binary]==3.2.3' && python /smoke/identity_grants_ui_smoke.py"
"""
import json, re, time
import psycopg
from playwright.sync_api import sync_playwright

APP, KC = "http://localhost:4200", "http://localhost:8180"
PG = "postgresql://deepdive:local-dev-password@localhost:5434/deepdive"
ENG, CLI, REV = "2f02x5zQy3TtF3FxBpgtQ77EfzIo", "4XMUzLzExLLxpmra3pj0MmtjQOyD", "rW3FsZCMmoLBRURZF00RIwqBcxFJ"
RUN = f"gu{int(time.time()) % 100000}"
VEN, ENT, A1, A2, P1, P2 = f"{RUN}-vendor.example", f"{RUN}-ent", f"{RUN}-a1", f"{RUN}-a2", f"{RUN}-p1", f"{RUN}-p2"
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}")


db = psycopg.connect(PG, autocommit=True)
put = lambda kind, id, data: db.execute("insert into records (kind, id, data) values (%s, %s, %s) on conflict (kind, id) do update set data = excluded.data",
                                        (kind, id, json.dumps(data)))
get = lambda kind, id: (db.execute("select data from records where kind = %s and id = %s", (kind, id)).fetchone() or [None])[0]
now = {"$time": time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime(time.time() - 60))}
saved = {u: get("users", u) for u in (ENG, CLI, REV)}
ROLES = {"inspector": ["view", "contribute", "review"], "viewer": ["view"], "inspection-lead": ["view", "contribute", "review", "approve", "manage-access"],
         "org-admin": ["administer", "manage-access"]}
try:
    # as the move leaves a vendor with one client (identity/migrate.ts)
    put("users", ENG, {**(saved[ENG] or {}), "email": "engineer@example.com", "displayName": "Made-up Engineer", "domain": VEN})
    put("users", REV, {**(saved[REV] or {}), "email": "reviewer@example.com", "displayName": "Made-up Reviewer", "domain": VEN})
    put("users", CLI, {**(saved[CLI] or {}), "email": "client@client.example", "displayName": "Made-up Client", "domain": ENT})
    put("organisations", VEN, {"name": f"Grants vendor {RUN}", "accessModel": "grants", "kind": "vendor", "memberIds": [ENG, REV], "roles": {ENG: "engineer", REV: "engineer"}})
    put("organisations", ENT, {"name": f"Grants client {RUN}", "accessModel": "grants", "kind": "enterprise", "managedBy": VEN, "memberIds": [CLI], "roles": {CLI: "viewer"}})
    for org in (VEN, ENT):
        for key, perms in ROLES.items():
            put("functional_roles", f"{org}--{key}", {"orgId": org, "key": key, "name": key, "permissions": perms, "version": 1})
    put("memberships", f"{VEN}--{ENG}", {"uid": ENG, "orgId": VEN, "type": "employee", "status": "active", "start": now})
    put("memberships", f"{VEN}--{REV}", {"uid": REV, "orgId": VEN, "type": "employee", "status": "active", "start": now})
    put("memberships", f"{ENT}--{CLI}", {"uid": CLI, "orgId": ENT, "type": "employee", "status": "active", "start": now})
    put("role_grants", f"{RUN}-g1", {"uid": ENG, "orgId": VEN, "membershipId": f"{VEN}--{ENG}", "roleId": f"{VEN}--inspector", "scope": {"kind": "org", "id": VEN}, "start": now})
    put("role_grants", f"{RUN}-g2", {"uid": REV, "orgId": VEN, "membershipId": f"{VEN}--{REV}", "roleId": f"{VEN}--inspector", "scope": {"kind": "org", "id": VEN}, "start": now})
    put("role_grants", f"{RUN}-g3", {"uid": CLI, "orgId": ENT, "membershipId": f"{ENT}--{CLI}", "roleId": f"{ENT}--viewer", "scope": {"kind": "org", "id": ENT}, "start": now})   # as the move: Viewer of their enterprise
    put("engagements", f"{ENT}--{VEN}", {"enterprise": ENT, "vendor": VEN, "scopes": [{"kind": "org", "id": ENT}], "ceiling": ["view", "contribute", "review", "approve", "manage-access"],
                                         "allStaff": True, "status": "active", "start": now})
    put("assets", A1, {"assetName": f"Client asset {RUN}", "domain": VEN, "ownerOrg": ENT, "users": []})
    put("assets", A2, {"assetName": f"Vendor asset {RUN}", "domain": VEN, "ownerOrg": VEN, "users": []})
    put("projects", P1, {"name": f"Client inspection {RUN}", "domain": VEN, "ownerOrg": ENT, "assetId": A1, "inspectionDate": "2026-11-09",
                         "people": {ENG: {"role": "owner"}, REV: {"role": "reviewer"}, CLI: {"role": "viewer"}}})
    put("projects", P2, {"name": f"Vendor inspection {RUN}", "domain": VEN, "ownerOrg": VEN, "assetId": A2, "inspectionDate": "2026-11-09", "people": {}})
    put("role_grants", f"{RUN}-g4", {"uid": ENG, "orgId": ENT, "membershipId": f"{VEN}--{ENG}", "roleId": f"{ENT}--inspection-lead", "engagementId": f"{ENT}--{VEN}",
                                     "scope": {"kind": "inspection", "id": P1}, "start": now})
    put("role_grants", f"{RUN}-g5", {"uid": REV, "orgId": ENT, "membershipId": f"{VEN}--{REV}", "roleId": f"{ENT}--inspector", "engagementId": f"{ENT}--{VEN}",
                                     "scope": {"kind": "inspection", "id": P1}, "start": now})

    with sync_playwright() as p:
        b = p.chromium.launch()
        errors = []

        def signed_in(email):
            ctx = b.new_context(viewport={"width": 1440, "height": 1000})
            page = ctx.new_page()
            page.on("pageerror", lambda e: errors.append(str(e)[:200]))
            page.goto(f"{APP}/?signin=keycloak", wait_until="load")
            page.wait_for_url(re.compile(rf"^{KC}/realms/deepdive/protocol/openid-connect/auth.*"), timeout=30000)
            page.fill("#username", email); (page.locator("#password").count() or (page.click("#kc-login"), page.wait_for_selector("#password"))); page.fill("#password", "local-dev-password"); page.locator("#kc-login").click()
            page.wait_for_url(re.compile(rf"^{APP}/dashboard.*"), timeout=60000); page.wait_for_timeout(8000)
            return ctx, page

        print("The vendor's engineer")
        ctx, page = signed_in("engineer@example.com")
        try:
            page.screenshot(path="/out/grants_1_engineer_home.png", full_page=True)
            check("sees the client's asset (through the engagement) and the vendor's own",
                  page.get_by_text(f"Client asset {RUN}").count() > 0 and page.get_by_text(f"Vendor asset {RUN}").count() > 0)
            page.goto(f"{APP}/dashboard/projects/{P1}/team", wait_until="load"); page.wait_for_timeout(6000)
            page.screenshot(path="/out/grants_2_team.png", full_page=True)
            body = page.locator("body").inner_text().lower()
            check("opens the client's inspection and its team (from its grants)", "reviewer@example.com" in body or "made-up reviewer" in body)
        except Exception:
            page.screenshot(path="/out/grants_failed.png", full_page=True)
            raise
        finally:
            ctx.close()

        print("The client's member")
        ctx, page = signed_in("client@client.example")
        try:
            page.screenshot(path="/out/grants_3_client_home.png", full_page=True)
            body = page.locator("body").inner_text()
            check("sees their enterprise's asset on the home page, not the vendor's own", f"Client asset {RUN}" in body and f"Vendor asset {RUN}" not in body)
            page.goto(f"{APP}/dashboard/assets/{A1}/overview", wait_until="load"); page.wait_for_timeout(6000)
            page.screenshot(path="/out/grants_4_client_inspections.png", full_page=True)
            body = page.locator("body").inner_text().lower()   # the cards title-case names
            page.goto(f"{APP}/dashboard/assets/{A2}/overview", wait_until="load"); page.wait_for_timeout(5000)
            other = page.locator("body").inner_text().lower()
            check("and its inspection, not the vendor's own", f"client inspection {RUN}" in body and f"vendor inspection {RUN}" not in other)
        except Exception:
            page.screenshot(path="/out/grants_failed.png", full_page=True)
            raise
        finally:
            ctx.close()
        check(f"no page errors ({errors[:2]})", not errors)
        b.close()
finally:
    db.execute("delete from records where id like %s", (f"{RUN}%",))
    for u, d in saved.items():
        if d is None:
            db.execute("delete from records where kind = 'users' and id = %s", (u,))
        else:
            put("users", u, d)

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
