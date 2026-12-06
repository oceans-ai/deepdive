"""Accountable Owners in the app (workspace/org-accountability.component.ts; identity C3), signed in through Keycloak
against the platform API on Postgres: the administrator sees the organisation and its site, names an Accountable
Owner for each, adds a deputy, and after the site's one stops (through the API) sees it vacant with a deadline.

Needs the dev stack's Postgres profile (keycloak, api-pg, jobs) and the frontend dev server. Made-up organisation;
removes it. Screenshots to /out (accountability_*.png).

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 requests 'psycopg[binary]==3.2.3' && python /smoke/accountability_ui_smoke.py"
"""
import json, re, time
import psycopg, requests
from playwright.sync_api import sync_playwright

APP, KC, API = "http://localhost:4200", "http://localhost:8180", "http://localhost:5014"
PG = "postgresql://deepdive:local-dev-password@localhost:5434/deepdive"
ADM, EMP, OTHER = ("tester@example.com", "6xe9MyB81TGS9tHNhrka8941qKy2"), ("reviewer@example.com", "rW3FsZCMmoLBRURZF00RIwqBcxFJ"), ("client@client.example", "4XMUzLzExLLxpmra3pj0MmtjQOyD")
RUN = f"au{int(time.time()) % 100000}"
ORG, S1 = f"{RUN}.example", f"{RUN}-site"
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}")


db = psycopg.connect(PG, autocommit=True)
put = lambda kind, id, data: db.execute("insert into records (kind, id, data) values (%s, %s, %s) on conflict (kind, id) do update set data = excluded.data",
                                        (kind, id, json.dumps(data)))
get = lambda kind, id: (db.execute("select data from records where kind = %s and id = %s", (kind, id)).fetchone() or [None])[0]
now = {"$time": time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime(time.time() - 60))}
people = {ADM: "Made-up Admin", EMP: "Made-up Engineer", OTHER: "Made-up Planner"}
saved = {u: get("users", u) for _, u in people}
try:
    for (email, u), name in people.items():
        put("users", u, {**(saved[u] or {}), "email": email, "displayName": name, "domain": ORG})
    put("organisations", ORG, {"name": f"Plant owner {RUN}", "accessModel": "grants", "kind": "enterprise", "memberIds": [u for _, u in people], "roles": {}})
    for k, p in {"org-admin": ["administer", "manage-access"], "accountable-owner": ["view", "review", "approve", "manage-access"], "viewer": ["view"]}.items():
        put("functional_roles", f"{ORG}--{k}", {"orgId": ORG, "key": k, "name": "Asset Manager" if k == "accountable-owner" else k, "permissions": p, "version": 1,
                                                **({"accountable": True} if k == "accountable-owner" else {})})
    for (email, u), keys in ((ADM, ["org-admin", "viewer"]), (EMP, ["viewer"]), (OTHER, ["viewer"])):
        put("memberships", f"{ORG}--{u}", {"uid": u, "orgId": ORG, "type": "employee", "status": "active", "start": now})
        for k in keys:
            put("role_grants", f"{RUN}-{u[:6]}-{k}", {"uid": u, "orgId": ORG, "membershipId": f"{ORG}--{u}", "roleId": f"{ORG}--{k}", "scope": {"kind": "org", "id": ORG}, "start": now})
    put("sites", S1, {"name": f"Solar plant {RUN}", "domain": ORG, "ownerOrg": ORG})
    time.sleep(6)

    with sync_playwright() as p:
        b = p.chromium.launch()
        errors = []
        ctx = b.new_context(viewport={"width": 1440, "height": 1100})
        page = ctx.new_page()
        page.on("pageerror", lambda e: errors.append(str(e)[:200]))
        page.goto(f"{APP}/?signin=keycloak", wait_until="load")
        page.wait_for_url(re.compile(rf"^{KC}/.*"), timeout=30000)
        page.fill("#username", ADM[0]); (page.locator("#password").count() or (page.click("#kc-login"), page.wait_for_selector("#password"))); page.fill("#password", "local-dev-password"); page.click("#kc-login")
        page.wait_for_url(re.compile(rf"^{APP}/dashboard.*"), timeout=60000); page.wait_for_timeout(5000)
        page.goto(f"{APP}/dashboard/admin/people#accountability", wait_until="load"); page.wait_for_timeout(7000)

        def name_for(scope, who):
            row = page.locator(f"#accountability tr[data-scope='{scope}']")
            row.get_by_role("button", name=re.compile("^(Name|Change)")).click(); page.wait_for_timeout(500)
            row.locator("mat-select").last.click(); page.wait_for_timeout(400)
            page.locator("mat-option", has_text=who).click(); page.wait_for_timeout(300)
            row.get_by_role("button", name="Save").click(); page.wait_for_timeout(3000)
            return page.locator(f"#accountability tr[data-scope='{scope}']")

        print("Naming them")
        card = page.locator("#accountability")
        site = card.locator(f"tr[data-scope='site:{S1}']")
        check("the card lists the organisation and its site", card.count() == 1 and card.locator(f"tr[data-scope='org:{ORG}']").count() == 1 and site.count() == 1)
        row = name_for(f"org:{ORG}", "Made-up Engineer")
        check(f"the organisation's named ({row.inner_text()[:60]!r})", "Made-up Engineer" in row.inner_text())
        check("the site takes it for now", "the organisation's, Made-up Engineer" in card.locator(f"tr[data-scope='site:{S1}']").inner_text())
        row = name_for(f"site:{S1}", "Made-up Planner")
        check("the site's own named", "Made-up Planner" in row.inner_text())
        row.get_by_role("button", name=re.compile("Add a deputy")).click(); page.wait_for_timeout(400)
        row.locator("mat-select").first.click(); page.wait_for_timeout(400)
        page.locator("mat-option", has_text="Made-up Engineer").click(); page.wait_for_timeout(300)
        row.get_by_role("button", name="Add", exact=True).click(); page.wait_for_timeout(3000)
        check("a deputy added", card.locator(f"tr[data-scope='site:{S1}'] [data-deputy='{EMP[1]}']").count() == 1)
        page.locator("#accountability").screenshot(path="/out/accountability_1_named.png")

        print("A vacancy")
        g = db.execute("select id from records where kind = 'role_grants' and data->>'orgId' = %s and data->>'uid' = %s and data->'scope'->>'id' = %s and data->>'end' is null",
                       (ORG, OTHER[1], S1)).fetchone()
        tok = requests.post(f"{KC}/realms/deepdive/protocol/openid-connect/token", data={"grant_type": "password", "client_id": "deepdive-app", "username": ADM[0],
                                                                                         "password": "local-dev-password"}, timeout=30).json()["access_token"]
        requests.delete(f"{API}/v1/grants/{g[0]}", headers={"Authorization": f"Bearer {tok}"}, timeout=30)
        page.reload(wait_until="load"); page.wait_for_timeout(8000)
        txt = page.locator(f"#accountability tr[data-scope='site:{S1}']").inner_text()
        check(f"the site shows vacant with a deadline, falling to the organisation's ({txt[:90]!r})", "Vacant: name one by" in txt and "Made-up Engineer" in txt)
        check("the history says how it ended", "Role ended" in page.locator("#accountability").inner_text())
        page.locator("#accountability").screenshot(path="/out/accountability_2_vacant.png")
        ctx.close()
        check(f"no page errors ({errors[:2]})", not errors)
        b.close()
finally:
    db.execute("delete from records where kind = 'accountability' and data->>'orgId' = %s", (ORG,))
    db.execute("delete from records where id like %s", (f"{RUN}%",))
    db.execute("delete from records where kind in ('role_grants', 'memberships', 'functional_roles') and data->>'orgId' = %s", (ORG,))
    for u, d in saved.items():
        if d is None:
            db.execute("delete from records where kind = 'users' and id = %s", (u,))
        else:
            put("users", u, d)

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
