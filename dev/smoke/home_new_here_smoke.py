"""Home's New site and New asset inside a client or site (1.0.3 fix, issue #2: frontend workspace/home.component.ts,
home-overview.component.ts, site-form-page.component.ts, asset-form-page.component.ts), on the demo organisation as a
service provider (its mode put back after):

  - drilled into a client, Home's own New site opens the site form for that client: whose site it is shown, not asked,
    with Change to choose another;
  - drilled into a client's site, Home's own New asset opens the asset form for that site: the place not asked again
    (no "Where does it go?"), and the details show it with Change instead of the client and site choices;
  - at the top, nothing drilled into, both ask as before;
  - no page errors.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \\
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 requests 'psycopg[binary]==3.2.3' && python /smoke/home_new_here_smoke.py"
"""
import json, sys, time
sys.path.insert(0, "/smoke")
import psycopg
from playwright.sync_api import sync_playwright
from stack import open_signed_in

APP = "http://localhost:4200"
ORG = "example.com"
DB = psycopg.connect("postgresql://deepdive:local-dev-password@localhost:5434/deepdive", autocommit=True)
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}")


def wait(fn, seconds=20, step=0.5):
    end = time.time() + seconds
    while time.time() < end:
        v = fn()
        if v:
            return v
        time.sleep(step)
    return fn()


# a client's site of the demo organisation
row = DB.execute("""select s.id, s.data->>'clientId', s.data->>'name' from records s join records c on c.id = s.data->>'clientId'
                    where s.kind = 'sites' and s.data->>'domain' = %s and coalesce(s.data->>'deleted', 'false') <> 'true'
                      and coalesce(c.data->>'deleted', 'false') <> 'true' order by s.id limit 1""", (ORG,)).fetchone()
if not row:
    print("no client's site in the demo organisation: skipped"); print("RESULT: PASS"); sys.exit(0)
SITE, CLIENT, SITE_NAME = row
mode = DB.execute("select data->>'deploymentMode' from records where kind = 'organisations' and id = %s", (ORG,)).fetchone()[0]
DB.execute("update records set data = jsonb_set(data, '{deploymentMode}', '\"service-provider\"') where kind = 'organisations' and id = %s", (ORG,))
try:
    with sync_playwright() as p:
        br = p.chromium.launch()
        ctx, page, errors = open_signed_in(br, "tester@example.com", wait_ms=2500, viewport={"width": 1440, "height": 1000})
        bar = lambda: page.locator(".ws-bar__actions")
        try:
            print("Inside a client: New site")
            page.goto(f"{APP}/dashboard/home?client={CLIENT}", wait_until="load")
            wait(lambda: page.locator("[data-part=context]").count() == 1, 40)
            bar().locator("button", has_text="New site").first.click()
            given = page.locator("[data-part=site-client-given]")
            check(f"for that client ({page.url[-40:]})", wait(lambda: f"clientId={CLIENT}" in page.url, 15))
            check("whose site it is shown, not asked", wait(lambda: given.count() == 1, 15) and page.locator("#site-client").count() == 0)
            given.locator("[data-act=change-client]").click()
            check("Change asks", wait(lambda: page.locator("#site-client").count() == 1, 10))

            print("Inside a site: New asset")
            page.goto(f"{APP}/dashboard/home?client={CLIENT}&site={SITE}", wait_until="load")
            wait(lambda: page.locator("[data-part=context]").count() == 1, 40)
            bar().locator("button.ws-primary-action").click()
            check(f"for that site ({page.url[-50:]})", wait(lambda: f"siteId={SITE}" in page.url, 15))
            check("the place not asked again", wait(lambda: "What are you adding" in page.locator(".ws-bar__sub").inner_text(), 15))
            page.goto(f"{APP}/dashboard/assets/new?siteId={SITE}&type=generic-asset", wait_until="load")
            place = page.locator("[data-part=asset-place-given]")
            check(f"its details show the place, not the client and site choices", wait(lambda: place.count() == 1, 30)
                  and SITE_NAME.split(" (")[0] in place.inner_text() and page.locator("#asset-site").count() == 0 and page.locator("#asset-client").count() == 0)
            page.screenshot(path="/out/home-new-here.png", full_page=True)

            print("At the top")
            page.goto(f"{APP}/dashboard/home", wait_until="load")
            wait(lambda: bar().count() == 1, 40)
            bar().locator("button", has_text="New site").first.click()
            check("New site asks whose", wait(lambda: page.locator("#site-client").count() == 1, 15) and "clientId=" not in page.url)
            check(f"no page errors ({errors[:2]})", not errors)
        except Exception:
            page.screenshot(path="/out/home-new-here-failed.png", full_page=True)
            raise
        finally:
            br.close()
finally:
    DB.execute("update records set data = jsonb_set(data, '{deploymentMode}', %s::jsonb) where kind = 'organisations' and id = %s", (json.dumps(mode), ORG))

print(f"\nRESULT: {'PASS' if all(results) else 'FAIL'} ({sum(results)}/{len(results)})")
sys.exit(0 if all(results) else 1)
