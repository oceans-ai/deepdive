"""Profiles and standards per industry pack (the industry packs plan, P4: profiles/library/general-asset.json, packs.ts
profiles and standards, the Standards and profiles page, the profile editor's references, the Library page retired),
on the dev stack with the demo organisation (Wind and Solar packs):

  - the library: a Generic profile among the others; each pack lists its profiles;
  - Standards and profiles: the library's profiles for the organisation's packs first, others under "Other
    industries", each named by its pack; the standards its packs refer to;
  - the profile editor: a reference picked from the packs' standards;
  - the Library page gone: not in Admin, its address opens Standards and profiles.

Changes nothing (the profile edit is cancelled).

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 requests 'psycopg[binary]==3.2.3' && python /smoke/profiles_packs_smoke.py"
"""
import sys
sys.path.insert(0, "/smoke")
import requests
from playwright.sync_api import sync_playwright
from stack import open_signed_in, demo_packs
import atexit
atexit.register(demo_packs())   # the demo organisation as Wind and Solar, the packs' own modules, for the run; put back after

KC, API, APP = "http://localhost:8180/realms/deepdive", "http://localhost:5014", "http://localhost:4200"
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}")


tok = requests.post(f"{KC}/protocol/openid-connect/token", data={"grant_type": "password", "client_id": "deepdive-app", "username": "tester@example.com",
                                                                "password": "local-dev-password"}, timeout=30).json()["access_token"]
packs = {p["key"]: p for p in requests.get(f"{API}/v1/packs", headers={"Authorization": f"Bearer {tok}"}, timeout=30).json()}
check("the Generic pack lists the General asset profile", packs["generic"]["profiles"][0] == "general-asset")
check("each pack lists its profiles", packs["wind"]["profiles"] == ["wind-turbine", "floating-wind-turbine", "subsea-cable"] and packs["solar"]["profiles"] == ["solar-pv-block"]
      and "offshore-jacket" in packs["offshore"]["profiles"])

with sync_playwright() as p:
    b = p.chromium.launch()
    ctx, page, errors = open_signed_in(b, "tester@example.com", wait_ms=2500, viewport={"width": 1400, "height": 1200})
    try:
        page.goto(f"{APP}/dashboard/admin/profiles", wait_until="load")
        page.wait_for_selector("[data-part=standards-library]", timeout=40000)
        page.wait_for_timeout(1500)
        groups = page.locator("h3.lib-group[data-group]").all_inner_texts()
        rows = page.locator("[data-library]").evaluate_all("els => els.map(e => e.dataset.library)")
        print("   ", groups, rows)
        mine_end = rows.index("wind-turbine") if "wind-turbine" in rows else 99
        check(f"the library: for its packs first ({groups})", groups and groups[0].lower().startswith("for your industry packs")
              and "wind-turbine" in rows and all(rows.index(k) > mine_end for k in ("offshore-jacket", "general-asset") if k in rows))
        # a profile the organisation has (at any level) leaves the library list: the demo data adopts the general asset
        # for some clients, so the second pack is whichever of these is still listed
        other = next(((k, n) for k, n in (("general-asset", "Generic"), ("offshore-jacket", "Offshore"), ("subsea-pipeline", "Offshore")) if k in rows), None)
        check(f"each named by its pack ({other})", "Wind" in page.locator("[data-library=wind-turbine]").inner_text()
              and other and other[1] in page.locator(f"[data-library={other[0]}]").inner_text())
        std = page.locator("[data-part=standards-library]").inner_text()
        check("the standards its packs refer to (Wind's and Solar's, not Offshore's)", "IEC 61400-1" in std and "IEC TS 62446-3" in std and "ISO 19902" not in std)
        page.screenshot(path="/out/profiles_packs.png", full_page=True)
        page.goto(f"{APP}/dashboard/profiles/solar-pv-block", wait_until="load")
        page.wait_for_selector("button:has-text('Edit')", timeout=30000)
        page.locator("button:has-text('Edit')").first.click()
        page.wait_for_selector("[data-part=pick-standard]", timeout=10000)
        opts = page.locator("[data-part=pick-standard] option").all_inner_texts()
        before = page.locator("input[ng-reflect-model], .ws-form input").count()
        page.locator("[data-part=pick-standard]").select_option(index=1)
        page.wait_for_timeout(300)
        after = page.locator("[data-part=pick-standard] option").all_inner_texts()
        values = page.locator("input").evaluate_all("els => els.map(e => e.value)")
        code = opts[1].split(" · ")[0]
        check(f"the editor: a reference picked from the packs' standards ({len(opts) - 1} offered; {code})", len(opts) > 1
              and code in values and len(after) == len(opts) - 1)
        page.locator("button:has-text('Cancel')").first.click()
        nav = page.locator("app-admin-shell").inner_text() if page.locator("app-admin-shell").count() else page.inner_text("body")
        check("Admin has no Library page", "Library" not in [x.strip() for x in page.locator("app-admin-shell a, nav a").all_inner_texts()])
        page.goto(f"{APP}/dashboard/admin/library", wait_until="load"); page.wait_for_timeout(2500)
        check(f"its address opens Standards and profiles ({page.url})", page.url.endswith("/dashboard/admin/profiles"))
        check(f"no page errors ({errors[:2]})", not errors)
    finally:
        ctx.close(); b.close()

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
