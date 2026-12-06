"""The same overview however a client or site is reached (workspace/home-overview.component.ts on Home, client-page and
site-page): Cards, Map and List with the same roll-ups from Home, from the breadcrumbs of an asset, from a site card on a
client's page and from Admin › Clients and sites; the view chosen carries over; a client's page opens its sites' pages.

Signs in as tester@example.com; the demo client (demo-client-1) and its site (demo-site-1). Changes nothing.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out mcr.microsoft.com/playwright/python:v1.49.0-noble \\
      bash -c "pip install -q playwright==1.49.0 requests 'psycopg[binary]==3.2.3' && python /smoke/views_everywhere_smoke.py"
"""
import re, sys
sys.path.insert(0, "/smoke")
import psycopg
from playwright.sync_api import sync_playwright
from stack import open_signed_in

DB = psycopg.connect("postgresql://deepdive:local-dev-password@localhost:5434/deepdive", autocommit=True)
APP, CLIENT, SITE = "http://localhost:4200", "demo-client-1", "demo-site-1"
ASSET = DB.execute("select id from records where kind = 'assets' and data->>'siteId' = %s and coalesce((data->>'deleted')::boolean, false) = false limit 1", (SITE,)).fetchone()[0]
SITE_NAME = DB.execute("select data->>'name' from records where kind = 'sites' and id = %s", (SITE,)).fetchone()[0]
CLIENT_NAME = DB.execute("select data->>'companyName' from records where kind = 'assets-company' and id = %s", (CLIENT,)).fetchone()[0]
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}", flush=True)


def overview(page, ms=1500):
    page.wait_for_selector("app-home-overview [data-part=scope-summary]", timeout=60000)
    page.wait_for_timeout(ms)
    return page.locator("app-home-overview").first


def summary(ho):
    return re.sub(r"\s+", " ", ho.locator("[data-part=scope-summary]").first.inner_text()).strip()


def views(ho):
    return ho.locator("[data-view]").evaluate_all("els => els.map(e => e.getAttribute('data-view'))")


with sync_playwright() as pw:
    br = pw.chromium.launch()
    ctx, page, errors = open_signed_in(br, "tester@example.com", "/dashboard", wait_ms=2000, viewport={"width": 1400, "height": 1000})
    page.evaluate("() => localStorage.setItem('deepdive.homeView', 'cards')")

    print("Home, inside the site and the client")
    page.goto(f"{APP}/dashboard?client={CLIENT}&site={SITE}")
    home_site = summary(overview(page))
    page.goto(f"{APP}/dashboard?client={CLIENT}")
    home_client = summary(overview(page))
    check(f"Home: Cards, Map, List ({views(page.locator('app-home-overview'))})", views(page.locator("app-home-overview")) == ["cards", "map", "list"])

    print("From an asset's breadcrumbs to its site")
    page.goto(f"{APP}/dashboard/assets/{ASSET}")
    page.wait_for_timeout(3000)
    page.locator("nav a", has_text=SITE_NAME).first.click()
    page.wait_for_url(re.compile(rf"/dashboard/sites/{SITE}"), timeout=30000)
    ho = overview(page)
    check(f"the site's page: the same Cards, Map, List ({views(ho)}), cards by kind ({ho.locator('[data-kind]').count()})",
          views(ho) == ["cards", "map", "list"] and ho.locator("[data-kind]").count() >= 1 and ho.locator("a.acard").count() >= 1)
    if summary(ho) != home_site:
        print("    Home:", home_site); print("    page:", summary(ho))
    check(f"the same roll-up as Home's inside the site ({summary(ho)[:70]!r})", summary(ho) == home_site)
    check("no second back button or levels: the page's breadcrumbs and header do that",
          ho.locator("[data-crumb=top]").count() == 0 and ho.locator("[data-part=levels]").count() == 0 and ho.locator(".ctx__head").count() == 0)
    page.screenshot(path="/out/site-page-cards.png", full_page=False)
    ho.locator("[data-view=map]").click(); page.wait_for_timeout(2000)
    check(f"Map on the site's page ({page.url.split('?')[-1]})", ho.locator("[data-part=map]").count() == 1 and "view=map" in page.url)
    ho.locator("[data-view=list]").click(); page.wait_for_timeout(1500)
    check("List on the site's page", ho.locator("app-portfolio").count() == 1)
    ho.locator("[data-view=map]").click(); page.wait_for_timeout(1000)

    print("Up to the client")
    page.locator("nav a", has_text=CLIENT_NAME).first.click()
    page.wait_for_url(re.compile(rf"/dashboard/clients/{CLIENT}"), timeout=30000)
    ho = overview(page)
    check(f"the client's page: the view chosen carries over (Map: {ho.locator('[data-view=map]').get_attribute('aria-selected')})", ho.locator("[data-view=map]").get_attribute("aria-selected") == "true")
    ho.locator("[data-view=cards]").click(); page.wait_for_timeout(1500)
    check(f"its sites as cards ({ho.locator('[data-group^=site]').count()}), the same roll-up as Home's inside the client",
          ho.locator("[data-group^='site:']").count() >= 1 and summary(ho) == home_client)
    page.screenshot(path="/out/client-page-cards.png", full_page=False)
    ho.locator(f"[data-group='site:{SITE}']").click()
    page.wait_for_url(re.compile(rf"/dashboard/sites/{SITE}"), timeout=30000)
    check("a site card opens the site's page", overview(page).locator("[data-kind]").count() >= 1)

    print("From Admin › Clients and sites")
    page.goto(f"{APP}/dashboard/admin/clients")
    page.locator(f"a[href*='/dashboard/clients/{CLIENT}']").first.click()
    page.wait_for_url(re.compile(rf"/dashboard/clients/{CLIENT}"), timeout=30000)
    ho = overview(page)
    check(f"the same overview ({views(ho)})", views(ho) == ["cards", "map", "list"] and summary(ho) == home_client)

    print("Home still drills in place")
    page.goto(f"{APP}/dashboard")
    ho = overview(page)
    ho.locator(f"[data-group='client:{CLIENT}']").first.click() if ho.locator(f"[data-group='client:{CLIENT}']").count() else None
    page.wait_for_timeout(1500)
    check(f"opening a client card on Home stays on Home ({page.url.split('localhost:4200')[-1]})", "/dashboard/home" in page.url and "/clients/" not in page.url)
    check(f"no page errors ({errors[:2]})", not errors)
    br.close()

print(f"{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if results and all(results) else "FAIL")
sys.exit(0 if all(results) else 1)
