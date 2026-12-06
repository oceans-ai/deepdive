"""Headless smoke test: sign in to the local app through Keycloak with the made-up test user.

Checks that sign-in reaches the dashboard, collects browser console errors, and fails if any request goes to a
Google or Firebase backend (the app has none since step 4d: Keycloak, the platform API and the S3 store only).
Screenshots go to /out.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v /tmp:/out \
      mcr.microsoft.com/playwright/python:v1.49.0-noble \
      bash -c "pip install -q playwright==1.49.0 && python /smoke/signin_smoke.py"
"""
import re
import sys
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright
from stack import browser_sign_in

BACKENDS = re.compile(r"(^|\.)(googleapis\.com|run\.app|cloudfunctions\.net|firebaseio\.com|firebaseapp\.com|firebasestorage\.app)$")
CDN_HOSTS = {"fonts.googleapis.com", "fonts.gstatic.com"}  # public assets, no app data
errors, calls = [], []
with sync_playwright() as p:
    browser = p.chromium.launch()
    page = browser.new_page(viewport={"width": 1400, "height": 900})
    page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
    page.on("pageerror", lambda e: errors.append(f"pageerror: {e}"))
    page.on("request", lambda r: calls.append(r.url) if (urlparse(r.url).hostname or "") not in CDN_HOSTS and BACKENDS.search(urlparse(r.url).hostname or "") else None)
    browser_sign_in(page, "tester@example.com", settle=5000)
    page.screenshot(path="/out/after-signin.png")
    page.goto("http://localhost:4200/dashboard/library", wait_until="load"); page.wait_for_timeout(4000)
    url = page.url
    browser.close()

print("final url:", url)
print("console errors:", len(errors))
for e in errors[:15]:
    print("  -", e[:220])
print("requests to Google/Firebase backends:", len(calls))
for u in sorted(set(calls))[:10]:
    print("  -", u[:160])
ok = "/dashboard" in url and not calls
print(f"{int('/dashboard' in url) + int(not calls)}/2 checks passed")
print("RESULT:", "PASS" if ok else "FAIL")
sys.exit(0 if ok else 1)
