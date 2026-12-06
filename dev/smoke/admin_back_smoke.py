"""The way back from pages one level below an admin page (shared/crumbs.component.ts; profiles inside the admin area at
/dashboard/admin/profiles/:key), on the dev stack with the demo organisation:

  - a profile opened from Standards and profiles: inside the admin area (its side menu, the section marked), the trail
    Admin › Standards and profiles › the profile, back by the trail; its old address opens it there;
  - a profile opened from an inspection: "Back to the inspection", back there;
  - the template editor: a labelled "Report templates" back button, back to the list;
  - a client opened from Admin › Clients and sites: "Back to Clients and sites"; opened from elsewhere, no admin trail.

Changes nothing.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 requests 'psycopg[binary]==3.2.3' && python /smoke/admin_back_smoke.py"
"""
import sys
sys.path.insert(0, "/smoke")
import psycopg
from playwright.sync_api import sync_playwright
from stack import open_signed_in

APP = "http://localhost:4200"
PG = "postgresql://deepdive:local-dev-password@localhost:5434/deepdive"
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}")


db = psycopg.connect(PG, autocommit=True)
insp = db.execute("select id from records where kind = 'projects' and data->>'domain' = 'example.com' and data->'profile'->>'key' = 'solar-pv-block' "
                  "and coalesce(data->>'deleted', 'false') <> 'true' limit 1").fetchone()[0]
client = db.execute("select id from records where kind = 'assets-company' and data->>'companyName' = 'North Sea Wind Ltd (demo)'").fetchone()

with sync_playwright() as p:
    b = p.chromium.launch()
    ctx, page, errors = open_signed_in(b, "tester@example.com", wait_ms=2500, viewport={"width": 1400, "height": 1000})
    try:
        print("A profile from Standards and profiles")
        page.goto(f"{APP}/dashboard/admin/profiles", wait_until="load")
        page.wait_for_selector("a.profile-row", timeout=40000); page.wait_for_timeout(800)
        page.locator("a.profile-row").first.click()
        page.wait_for_selector("[data-part=crumbs]", timeout=30000); page.wait_for_timeout(800)
        check(f"inside the admin area ({page.url})", "/dashboard/admin/profiles/" in page.url and page.locator("app-admin-shell nav.admin__nav").count() == 1
              and "Standards and profiles" in page.locator(".admin__link.is-active").inner_text())
        crumbs = page.locator("[data-part=crumbs]").inner_text()
        check(f"the trail ({' '.join(crumbs.split())})", crumbs.startswith("Admin") and "Standards and profiles" in crumbs)
        page.screenshot(path="/out/admin_back_profile.png")
        page.locator("[data-part=crumbs] a", has_text="Standards and profiles").click(); page.wait_for_timeout(1200)
        check("back by the trail", page.url.endswith("/dashboard/admin/profiles"))
        page.goto(f"{APP}/dashboard/profiles/solar-pv-block", wait_until="load"); page.wait_for_timeout(2500)
        check(f"its old address opens it there ({page.url})", "/dashboard/admin/profiles/solar-pv-block" in page.url)

        print("A profile from an inspection")
        page.goto(f"{APP}/dashboard/projects/{insp}/details", wait_until="load")
        page.wait_for_selector(".profile-used a", timeout=40000); page.wait_for_timeout(800)
        page.locator(".profile-used a").click()
        page.wait_for_selector("[data-act=crumb-back]", timeout=30000)
        check("“Back to the inspection”", "Back to the inspection" in page.locator("[data-act=crumb-back]").inner_text())
        page.locator("[data-act=crumb-back]").click(); page.wait_for_timeout(1500)
        check(f"back there ({page.url})", f"/dashboard/projects/{insp}/details" in page.url)

        print("The template editor")
        tid = db.execute("select id from records where kind = 'html_templates' and data->>'orgId' = 'example.com' and coalesce(data->>'isBlock', 'false') <> 'true' "
                         "limit 1").fetchone()[0]
        page.goto(f"{APP}/dashboard/templates/{tid}/edit", wait_until="load")
        page.wait_for_selector("[data-act=back]", timeout=40000)
        check(f"a labelled back button ({page.locator('[data-act=back]').inner_text().strip()})", "Report templates" in page.locator("[data-act=back]").inner_text())
        page.locator("[data-act=back]").click(); page.wait_for_timeout(1500)
        if page.locator("button:has-text('Leave')").count(): page.locator("button:has-text('Leave')").click(); page.wait_for_timeout(800)
        check(f"back to the list ({page.url})", page.url.endswith("/dashboard/admin/templates"))

        if client:
            print("A client from Admin › Clients and sites")
            page.goto(f"{APP}/dashboard/admin/clients", wait_until="load")
            page.wait_for_selector("a:has-text('North Sea Wind Ltd (demo)')", timeout=40000)
            page.locator("a:has-text('North Sea Wind Ltd (demo)')").first.click()
            page.wait_for_selector("[data-act=crumb-back]", timeout=30000)
            check("“Back to Clients and sites”", "Back to Clients and sites" in page.locator("[data-act=crumb-back]").inner_text())
            page.locator("[data-act=crumb-back]").click(); page.wait_for_timeout(1200)
            check("back there", page.url.endswith("/dashboard/admin/clients"))
            page.goto(f"{APP}/dashboard/clients/{client[0]}", wait_until="load"); page.wait_for_timeout(2500)
            check("opened from elsewhere: no admin trail", page.locator("[data-part=crumbs]").count() == 0)
        check(f"no page errors ({errors[:2]})", not errors)
    finally:
        ctx.close(); b.close()

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
