"""The app while deepdive updates its data after an update (functions/src/migrations/gate.ts;
frontend/src/app/services/updating-data.ts): the API answering 503 updating-data is simulated; the page says so, then
reloads by itself once the API answers normally."""
import re, json, time
from playwright.sync_api import sync_playwright
APP, KC = "http://localhost:4200", "http://localhost:8180"
ok = []
def check(w, p): ok.append(bool(p)); print(("  PASS  " if p else "  FAIL  ") + w, flush=True)
with sync_playwright() as pw:
    b = pw.chromium.launch(); page = b.new_context(viewport={"width": 1280, "height": 900}).new_page()
    page.goto(f"{APP}/?signin=keycloak"); page.wait_for_url(re.compile(rf"^{KC}/.*"), timeout=30000)
    page.fill("#username", "tester@example.com"); (page.locator("#password").count() or (page.click("#kc-login"), page.wait_for_selector("#password")))
    page.fill("#password", "local-dev-password"); page.click("#kc-login"); page.wait_for_url(re.compile(rf"^{APP}/dashboard.*"), timeout=60000); page.wait_for_timeout(4000)
    mode = {"m": "updating"}
    body = lambda: {"code": "updating-data", "message": "deepdive is updating its data (step 1 of 2: Converting the findings). This takes a few minutes; the page carries on by itself.", "step": 1, "of": 2, "phase": "running"}
    def handle(route):
        u = route.request.url
        if mode["m"] in ("updating", "newer"):
            b2 = body() if mode["m"] == "updating" else {"code": "data-newer", "message": "This installation's data was updated by deepdive 9.9.9, newer than this version (0.9.0). Run deepdive 9.9.9 again (./deepdive update), or restore the backup taken before that update (./deepdive restore).", "step": 0, "of": 0, "phase": "newer-data"}
            if u.endswith("/v1/version"): return route.fulfill(status=200, content_type="application/json", body=json.dumps({"updating": b2}))
            return route.fulfill(status=503, content_type="application/json", body=json.dumps(b2))
        return route.continue_()
    page.route(re.compile(r".*:5014/v1/.*"), handle)
    page.goto(f"{APP}/dashboard", wait_until="load"); page.wait_for_timeout(4000)
    o = page.locator("[data-part=updating-data]")
    check(f"the page says it's updating ({o.inner_text()[:80] if o.count() else ''})", o.count() == 1 and "step 1 of 2" in o.inner_text())
    page.screenshot(path="/out/updating_1.png")
    mode["m"] = "newer"; page.wait_for_timeout(7000)
    check(f"data a newer version converted: its own heading ({o.locator('h2').inner_text() if o.count() else ''})", o.count() == 1 and "older than its data" in o.locator("h2").inner_text() and "9.9.9" in o.inner_text())
    mode["m"] = "done"; page.wait_for_timeout(9000)
    check("once done it reloads by itself", page.locator("[data-part=updating-data]").count() == 0)
    b.close()
print(f"\n{sum(ok)}/{len(ok)} checks passed"); print("RESULT:", "PASS" if all(ok) else "FAIL")
