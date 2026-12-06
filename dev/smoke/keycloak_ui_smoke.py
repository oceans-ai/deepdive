"""Signing in to the app with Keycloak (services/sign-in.service.ts; platform plan, step 3): the app opened with
?signin=keycloak sends people to Keycloak's sign-in page, comes back signed in, and then talks only to the platform API
on Postgres (:5014) with Keycloak's token; the token goes to our servers only; the profile page links to Keycloak's
account page; signing out ends the Keycloak session.

Needs the dev stack's Postgres profile (keycloak, api-pg) and the frontend dev server. Signs in as the realm's made-up
tester@example.com (dev/keycloak). Puts a made-up organisation, asset and inspection for them in Postgres and removes
them afterwards. Screenshots to /out.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 'psycopg[binary]==3.2.3' && python /smoke/keycloak_ui_smoke.py"
"""
import base64, json, re, time
import psycopg
from playwright.sync_api import sync_playwright

APP = "http://localhost:4200"; KC = "http://localhost:8180"
PG = "postgresql://deepdive:local-dev-password@localhost:5434/deepdive"
TESTER = "6xe9MyB81TGS9tHNhrka8941qKy2"        # the realm's tester (its id kept from the older sign-in)
RUN = f"kc{int(time.time()) % 100000}"
ORG, ASSET, PROJ = f"{RUN}.example", f"{RUN}-asset", f"{RUN}-proj"
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}")


def claims(token):
    part = token.split(".")[1]
    return json.loads(base64.urlsafe_b64decode(part + "=" * (-len(part) % 4)))


db = psycopg.connect(PG, autocommit=True)
had_user = db.execute("select data from records where kind = 'users' and id = %s", (TESTER,)).fetchone()
put = lambda kind, id, data: db.execute("insert into records (kind, id, data) values (%s, %s, %s) on conflict (kind, id) do update set data = excluded.data",
                                        (kind, id, json.dumps(data)))
# only the person's organisation is changed for the check (and put back): never their whole record, which a run cut
# short would leave replaced
if had_user:
    db.execute("update records set data = data || %s::jsonb where kind = 'users' and id = %s", (json.dumps({"domain": ORG}), TESTER))
else:
    put("users", TESTER, {"email": "tester@example.com", "displayName": "Test Engineer", "domain": ORG})
put("organisations", ORG, {"name": f"Keycloak org {RUN}", "roles": {TESTER: "owner"}, "memberIds": [TESTER], "people": {TESTER: {"email": "tester@example.com"}}})
put("assets", ASSET, {"assetName": f"Keycloak asset {RUN}", "domain": ORG, "users": [TESTER], "createdBy": TESTER})
put("projects", PROJ, {"name": f"Keycloak inspection {RUN}", "domain": ORG, "assetId": ASSET, "people": {TESTER: {"role": "owner"}}, "inspectionDate": "2026-11-07"})

with sync_playwright() as p:
    b = p.chromium.launch()
    page = b.new_page(viewport={"width": 1440, "height": 1000})
    errors, calls = [], []
    page.on("pageerror", lambda e: errors.append(str(e)[:200]))
    page.on("request", lambda r: calls.append((r.url, r.headers.get("authorization", ""))))
    try:
        print("Sign in")
        page.goto(f"{APP}/?signin=keycloak", wait_until="load")
        page.wait_for_url(re.compile(rf"^{KC}/realms/deepdive/protocol/openid-connect/auth.*"), timeout=30000)
        check("the app sends people to Keycloak's sign-in page (with PKCE)", "code_challenge=" in page.url and "code_challenge_method=S256" in page.url)
        page.fill("#username", "tester@example.com"); (page.locator("#password").count() or (page.click("#kc-login"), page.wait_for_selector("#password"))); page.fill("#password", "local-dev-password")
        page.screenshot(path="/out/keycloak_1_signin.png")
        page.locator("#kc-login").click()
        page.wait_for_url(re.compile(rf"^{APP}/dashboard.*"), timeout=60000); page.wait_for_timeout(8000)
        check(f"and back, signed in ({page.url})", "/dashboard" in page.url)
        page.screenshot(path="/out/keycloak_2_home.png")
        check("the person's own assets, from the API on Postgres", page.get_by_text(f"Keycloak asset {RUN}").count() > 0)

        api = [(u, a) for u, a in calls if u.startswith("http://localhost:5014/v1")]
        tok = next((a.split(" ", 1)[1] for u, a in api if a.startswith("Bearer ")), "")
        c = claims(tok) if tok else {}
        check(f"API calls carry Keycloak's token ({len(api)} calls; iss {c.get('iss')}, sub {c.get('sub')})",
              api and c.get("iss") == f"{KC}/realms/deepdive" and c.get("sub") == TESTER)
        check("nothing goes to the retired API server (:5013)", not [u for u, _ in calls if u.startswith("http://localhost:5013/v1")])
        check("the token goes to our servers only", not [u for u, a in calls if a and not re.match(r"^http://localhost:(5014|5013|50\d\d|5100)/", u)])

        print("The profile page")
        page.goto(f"{APP}/dashboard/user-profile", wait_until="load"); page.wait_for_timeout(5000)
        # Keycloak's own account pages are off (onboarding O4): the password is changed in the app's Security section
        check("no link to Keycloak's account page (the app keeps the account)", page.locator(f'a[href^="{KC}/realms/deepdive/account"]').count() == 0)

        print("Sign out")
        page.goto(f"{APP}/dashboard/home", wait_until="load"); page.wait_for_timeout(4000)
        page.locator("mat-icon", has_text=re.compile(r"^logout$")).first.click()
        page.wait_for_url(re.compile(rf"^{KC}/realms/deepdive/protocol/openid-connect/(auth|logout).*"), timeout=30000)
        page.wait_for_timeout(2000)
        if "/logout" in page.url and page.locator("#kc-logout").count():
            page.locator("#kc-logout").click(); page.wait_for_timeout(2000)
        page.goto(f"{APP}/dashboard/home", wait_until="load")
        page.wait_for_url(re.compile(rf"^{KC}/.*"), timeout=30000)
        check("signed out: the app asks Keycloak again, which asks for the password", page.locator("#password").count() == 1)
        check(f"no page errors ({errors[:2]})", not errors)
    except Exception:
        page.screenshot(path="/out/keycloak_failed.png", full_page=True)
        raise
    finally:
        b.close()
        db.execute("delete from records where (kind, id) in (('organisations', %s), ('assets', %s), ('projects', %s))", (ORG, ASSET, PROJ))
        if had_user:
            db.execute("update records set data = data || %s::jsonb where kind = 'users' and id = %s",
                       (json.dumps({"domain": had_user[0].get("domain")}), TESTER))
        else:
            db.execute("delete from records where kind = 'users' and id = %s", (TESTER,))

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
