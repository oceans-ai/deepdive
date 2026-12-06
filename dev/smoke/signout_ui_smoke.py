"""Signing out of the app signed in through Keycloak (services/sign-in.service.ts signOut): the app's tokens go and
Keycloak's session ends, so coming back asks for the password again (not signed straight back in).

Needs the dev stack's Postgres profile (keycloak, api-pg) and the frontend dev server. Screenshot to /out.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 && python /smoke/signout_ui_smoke.py"
"""
import re
from playwright.sync_api import sync_playwright

APP, KC = "http://localhost:4200", "http://localhost:8180"
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}")


with sync_playwright() as p:
    b = p.chromium.launch()
    ctx = b.new_context(viewport={"width": 1440, "height": 1000})
    page = ctx.new_page()
    page.goto(f"{APP}/?signin=keycloak", wait_until="load")
    page.wait_for_url(re.compile(rf"^{KC}/.*"), timeout=30000)
    page.fill("#username", "engineer@example.com"); (page.locator("#password").count() or (page.click("#kc-login"), page.wait_for_selector("#password"))); page.fill("#password", "local-dev-password"); page.click("#kc-login")
    page.wait_for_url(re.compile(rf"^{APP}/dashboard.*"), timeout=60000); page.wait_for_timeout(5000)
    check("signed in", page.url.startswith(f"{APP}/dashboard"))
    page.locator("button:has(mat-icon:text-is('logout'))").first.click()
    page.wait_for_timeout(8000)
    page.screenshot(path="/out/signout_1.png")
    check(f"signed out: the sign-in page asks again ({page.url[:60]})", page.url.startswith(KC) and page.locator("#username").is_visible())
    page.goto(f"{APP}/dashboard", wait_until="load"); page.wait_for_timeout(6000)
    asks = page.locator("#password").is_visible() or page.locator("#username").is_visible()       # one page, or email first (company sign-in on)
    check(f"coming back asks to sign in, not signed straight back in ({page.url[:60]})", page.url.startswith(KC) and asks)
    b.close()

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
