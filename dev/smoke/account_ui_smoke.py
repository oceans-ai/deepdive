"""The app's own-profile, client and site forms going through the platform API (functions/src/api/account.ts): change
the job title on the profile page and see it kept after a reload; add a client and a site and land on their pages.
On the new stack (Keycloak sign-in, the API on Postgres). Signs in as tester@example.com. Removes the client and site and puts the job title back afterwards. Screenshots to /out.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c \
      "pip install -q playwright==1.49.0 requests boto3 'psycopg[binary]==3.2.3' && python /smoke/account_ui_smoke.py"
"""
import re, time
from playwright.sync_api import sync_playwright
from stack import APP, Records, delete_at, doc_at, open_signed_in

db = Records()
RUN = f"ui{int(time.time()) % 100000}"
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}")


def admin(method, path):
    return doc_at(db, path) or {}


made = []
with sync_playwright() as p:
    b = p.chromium.launch()
    ctx, page, errors = open_signed_in(b, "tester@example.com", wait_ms=3000)
    old_title = None
    try:

        print("Own profile")
        page.goto(f"{APP}/dashboard/user-profile", wait_until="load"); page.wait_for_timeout(4000)
        title = page.locator("input[autocomplete=organization-title]")
        old_title = title.input_value()
        title.fill(f"Inspector {RUN}")
        page.locator(".save-button").first.click()
        saved = page.get_by_text("Profile saved").first
        saved.wait_for(timeout=15000)
        page.reload(wait_until="load"); page.wait_for_timeout(4000)
        check(f"a change to the profile is kept ({page.locator('input[autocomplete=organization-title]').input_value()})",
              page.locator("input[autocomplete=organization-title]").input_value() == f"Inspector {RUN}")
        page.screenshot(path="/out/account_profile.png")

        print("A client")
        page.goto(f"{APP}/dashboard/clients/new", wait_until="load"); page.wait_for_timeout(3000)
        page.fill("#client-name", f"Client {RUN}")
        page.fill("input[name=city]", "Made-up City")
        page.get_by_role("button", name="Create").click()
        page.wait_for_url(re.compile(r".*/dashboard/clients/[^/]+$"), timeout=20000); page.wait_for_timeout(3000)
        cid = page.url.rsplit("/", 1)[1]
        made.append(f"assets-company/{cid}")
        stored = admin("GET", f"assets-company/{cid}")
        check(f"added, with its page ({cid})", stored.get("companyName") == f"Client {RUN}"
              and page.get_by_text(f"Client {RUN}").count() > 0)
        page.screenshot(path="/out/account_client.png")

        print("A site")
        page.goto(f"{APP}/dashboard/sites/new", wait_until="load"); page.wait_for_timeout(3000)
        page.fill("#site-name", f"Site {RUN}")
        if page.locator("#site-client").count():   # whose site it is: asked first when there are clients
            page.locator("#site-client").click(); page.locator("mat-option", has_text="Our own organisation").click()
        page.fill("input[name=latitude]", "1.3")
        page.fill("input[name=longitude]", "103.8")
        page.get_by_role("button", name="Create").click()
        page.wait_for_url(re.compile(r".*/dashboard/sites/[^/]+$"), timeout=20000); page.wait_for_timeout(3000)
        sid = page.url.rsplit("/", 1)[1]
        made.append(f"sites/{sid}")
        stored = admin("GET", f"sites/{sid}")
        check(f"added, with its page ({sid})", stored.get("name") == f"Site {RUN}"
              and stored.get("latitude") == 1.3)
        page.goto(f"{APP}/dashboard/sites/{sid}/edit", wait_until="load"); page.wait_for_timeout(3000)
        page.fill("#site-name", f"Site {RUN} renamed")
        page.get_by_role("button", name="Save").click()
        page.wait_for_url(re.compile(r".*/dashboard/sites/[^/]+$"), timeout=20000); page.wait_for_timeout(2000)
        check("and changed", admin("GET", f"sites/{sid}").get("name") == f"Site {RUN} renamed")
        check(f"no page errors ({errors[:2]})", not errors)
    finally:
        try:
            if old_title is not None:
                page.goto(f"{APP}/dashboard/user-profile", wait_until="load"); page.wait_for_timeout(4000)
                page.locator("input[autocomplete=organization-title]").fill(old_title or " ")
                page.locator(".save-button").first.click(); page.wait_for_timeout(3000)
        except Exception as e:
            print("could not put the job title back:", e)
        for path in made:
            delete_at(db, path)
        b.close()

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
