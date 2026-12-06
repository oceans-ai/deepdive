"""Support contacts (functions/src/api/my-account.ts support; account.ts updateOrg support; asked 2026-11-30: operators set
the installation's, and where the operator and the organisation are separate, each organisation its own for its users):

  - the installation's for everyone until an organisation sets its own;
  - an organisation's administrator sets its own (Admin › Organisation › Support contact): its people see it in the help
    menu, named as their organisation's; someone of another organisation still sees the installation's;
  - refused: a bad address, a web page that isn't https, someone not its administrator; emptied: the installation's again.

Puts example.com back as it was.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \\
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 requests 'psycopg[binary]==3.2.3' && python /smoke/support_contacts_smoke.py"
"""
import json, sys, time
sys.path.insert(0, "/smoke")
import psycopg
from playwright.sync_api import sync_playwright
from stack import api, open_signed_in, sign_in

DB = psycopg.connect("postgresql://deepdive:local-dev-password@localhost:5434/deepdive", autocommit=True)
ORG = "example.com"
RUN = f"sc{int(time.time()) % 100000}"
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}", flush=True)


org_before = DB.execute("select data from records where kind = 'organisations' and id = %s", (ORG,)).fetchone()[0]
T = sign_in("tester@example.com")          # example.com's administrator
OUT = sign_in("outsider@other.example")    # of another organisation
try:
    DB.execute("update records set data = data - 'support' where kind = 'organisations' and id = %s", (ORG,))
    s, inst = api(T, "GET", "/support")
    s2, mine = api(T, "GET", f"/support?org={ORG}")
    check(f"before: the installation's for everyone ({inst.get('email')}, {mine.get('from')})", s == 200 and mine["from"] == "installation" and mine["email"] == inst["email"])

    print("The organisation's own")
    desk = {"email": f"{RUN}-helpdesk@example.com", "name": "Made-up service desk", "url": "https://help.example.com"}
    bad = {k: api(T, "PATCH", f"/orgs/{ORG}", {"support": v})[0] for k, v in
           (("address", {**desk, "email": "not-an-address"}), ("web page", {**desk, "url": "http://help.example.com"}))}
    check(f"refused: a bad address, a web page not https ({bad})", set(bad.values()) == {400})
    s = api(OUT, "PATCH", f"/orgs/{ORG}", {"support": desk})[0]
    check(f"refused: someone not its administrator ({s})", s == 403)
    s = api(T, "PATCH", f"/orgs/{ORG}", {"support": desk})[0]
    s2, mine = api(T, "GET", f"/support?org={ORG}")
    check(f"set: its people see it, as their organisation's ({s}; {mine})", s == 200 and mine["from"] == "organisation" and mine["email"] == desk["email"]
          and mine["name"] == desk["name"] and mine["orgName"])
    s, other = api(OUT, "GET", f"/support?org={ORG}")
    check(f"someone of another organisation: the installation's ({other.get('email')})", other["from"] == "installation" and other["email"] == inst["email"])

    print("In the app")
    with sync_playwright() as p:
        b = p.chromium.launch()
        ctx, page, errors = open_signed_in(b, "tester@example.com", "/dashboard/admin/organisation", wait_ms=6000, viewport={"width": 1400, "height": 1000})
        page.locator("[data-field=org-support-email]").wait_for(timeout=60000); page.wait_for_timeout(1500)
        check(f"Admin › Organisation: its contact ({page.input_value('[data-field=org-support-email]')})", page.input_value("[data-field=org-support-email]") == desk["email"])
        page.fill("[data-field=org-support-name]", "Made-up IT desk")
        page.locator("button.save-button").click(); page.wait_for_timeout(2500)
        saved = DB.execute("select data->'support' from records where kind = 'organisations' and id = %s", (ORG,)).fetchone()[0]
        check(f"changed and saved there ({saved})", saved and saved.get("name") == "Made-up IT desk" and saved.get("email") == desk["email"])
        page.locator(".support__icon-wrap").click()
        page.locator("[data-support=email]").wait_for(timeout=20000); page.wait_for_timeout(1000)
        check(f"the help menu: its own, named as theirs ({page.locator('[data-support=email]').inner_text()!r}, {page.locator('[data-support=from-org]').count()})",
              desk["email"] in page.locator("[data-support=email]").inner_text() and page.locator("[data-support=from-org]").count() == 1)
        page.screenshot(path="/out/support-contact-org.png")
        check(f"no page errors ({errors[:2]})", not errors)
        b.close()

    print("Emptied")
    s = api(T, "PATCH", f"/orgs/{ORG}", {"support": None})[0]
    s2, mine = api(T, "GET", f"/support?org={ORG}")
    check(f"the installation's again ({s}, {mine.get('from')})", s == 200 and mine["from"] == "installation")
finally:
    DB.execute("update records set data = %s where kind = 'organisations' and id = %s", (json.dumps(org_before), ORG))

print(f"{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if results and all(results) else "FAIL")
sys.exit(0 if all(results) else 1)
