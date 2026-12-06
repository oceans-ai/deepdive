"""The new inspection page by kinds of inspection (frontend/src/app/workspace/inspection-form-page.component.ts):
the kinds an asset offers (repeat the last inspection, its profile's inspection types from the library, custom), a
name suggested from the kind and month, a date range; created as a drone blade inspection and shown so on the asset;
its Setup page (methods added, the thermal settings that come with them, saved where the scan reads them). On the new stack (Keycloak sign-in, the API on Postgres).

Needs the new stack and the demo data, with the library published. Signs in as
tester@example.com (owner). Only opens the solar block's page (nothing is made there); the inspection it makes on
the demo turbine is removed afterwards.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \\
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c \\
      "pip install -q playwright==1.49.0 requests boto3 'psycopg[binary]==3.2.3' && python /smoke/inspection_types_smoke.py"
"""
import re, sys, time

from playwright.sync_api import sync_playwright
from stack import APP, Records, doc_at, open_signed_in, remove_inspection

ASSET = "demo-turbine-b07"; SOLAR = "YRq4JAxD4UJEFHc6xMxV"
db = Records()
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}")


def doc(path):
    return doc_at(db, path) or {}


def wait_for(fn, seconds=25):
    end = time.time() + seconds
    while time.time() < end:
        v = fn()
        if v:
            return v
        time.sleep(1)
    return fn()




def kinds(page):
    return [k.locator(".kind__title").inner_text().strip().splitlines()[-1] for k in page.locator(".kind").all()]     # without the icon


def card(page, title):
    """A kind's card by its exact title (a repeat's card can carry the same words)."""
    return page.locator(".kind").nth(kinds(page).index(title))


def chosen(page):
    on = page.locator(".kind.on .kind__title")
    return on.inner_text().strip().splitlines()[-1] if on.count() else None


made = None
with sync_playwright() as p:
    b = p.chromium.launch()
    ctx, page, errors = open_signed_in(b, "tester@example.com", wait_ms=2000, accept_dialogs=False)
    try:

        print("The solar block's kinds")
        page.goto(f"{APP}/dashboard/assets/{SOLAR}/inspections/new", wait_until="load"); page.wait_for_timeout(5000)
        ks = kinds(page)
        check(f"repeat the last, the profile's two types, custom ({ks})", len(ks) == 4 and ks[0].startswith("Repeat") and ks[1:] == ["Aerial thermography", "Visual inspection", "Custom"])
        check(f"the last inspection again by default ({chosen(page)})", (chosen(page) or "").startswith("Repeat"))
        card(page, "Aerial thermography").click(); page.wait_for_timeout(300)
        name = page.locator("#inspection-name").input_value()
        check(f"a name from the kind and month ({name})", re.match(r"^Aerial thermography – \w{3} \d{4}", name))
        check("the methods it covers shown on the card", page.locator(".kind.on .kind__methods").inner_text().upper() == "VISUAL · THERMAL")
        check("no camera or imagery type asked for", page.locator("mat-select[name=cameraType], #inspection-type").count() == 0)
        page.screenshot(path="/out/types-1-solar.png", full_page=True)

        print("A drone blade inspection of the turbine")
        page.goto(f"{APP}/dashboard/assets/{ASSET}/inspections/new", wait_until="load"); page.wait_for_timeout(5000)
        ks = kinds(page)
        check(f"the turbine's kinds ({ks})", "Drone blade inspection" in ks and ks[-1] == "Custom" and ks[0].startswith("Repeat"))
        card(page, "Drone blade inspection").click(); page.wait_for_timeout(300)
        page.fill("#inspection-date", "2026-11-05"); page.fill("#inspection-end-date", "2026-11-03"); page.wait_for_timeout(300)
        check("an end before the start is refused", page.locator(".field-error", has_text="Ends before it starts").count() == 1 and page.get_by_role("button", name="Create").is_disabled())
        page.fill("#inspection-date", "2026-11-03"); page.fill("#inspection-end-date", "2026-11-05"); page.wait_for_timeout(300)
        name = page.locator("#inspection-name").input_value()
        check(f"named after the kind and month ({name})", name.startswith("Drone blade inspection – Nov 2026"))
        check(f"defect classes, team and folders in one line ({page.locator('.setup-line').inner_text()[:90]})", page.locator(".setup-line").count() == 1)
        page.get_by_role("button", name="Create").click()
        page.wait_for_url(re.compile(r".*/dashboard/projects/[^/]+"), timeout=30000)
        made = re.search(r"/dashboard/projects/([^/?]+)", page.url).group(1)
        pr = wait_for(lambda: (lambda d: d if d.get("inspectionTypeKey") else None)(doc(f"projects/{made}")), 15) or {}
        check(f"created as that kind ({pr.get('inspectionTypeKey')}, {pr.get('methods')}, {pr.get('inspectionDate')} to {pr.get('inspectionEndDate')}, {pr.get('projectType')})",
              pr.get("inspectionTypeKey") == "drone-blade-inspection" and pr.get("inspectionTypeTitle") == "Drone blade inspection" and pr.get("methods") == ["visual"]
              and pr.get("inspectionDate") == "2026-11-03" and pr.get("inspectionEndDate") == "2026-11-05" and pr.get("projectType") == "visual")
        page.goto(f"{APP}/dashboard/assets/{ASSET}/activities", wait_until="load"); page.wait_for_timeout(4000)
        body = page.inner_text("body").lower()
        check("shown on the asset by its kind and dates", "drone blade inspection" in body and "inspected 2026-11-03 to 2026-11-05" in body)

        print("Repeating it")
        page.goto(f"{APP}/dashboard/assets/{ASSET}/inspections/new", wait_until="load"); page.wait_for_timeout(5000)
        check(f"repeat offers it first ({kinds(page)[0]})", kinds(page)[0] == "Repeat: Drone blade inspection")
        card(page, "Custom").click(); page.wait_for_timeout(300)
        page.locator(".methods mat-checkbox", has_text="Thermal").locator("label").click(); page.wait_for_timeout(300)
        check(f"custom: methods chosen by hand, named after them ({page.locator('#inspection-name').input_value()})",
              page.locator("#inspection-name").input_value().startswith("Visual · Thermal inspection – "))
        page.screenshot(path="/out/types-2-custom.png", full_page=True)

        print("Its Setup page")
        page.goto(f"{APP}/dashboard/projects/{made}/details", wait_until="load"); page.wait_for_timeout(4000)
        check("the tab is called Setup", page.locator("a, button", has_text=re.compile(r"^\s*Setup\s*$")).count() >= 1)
        # a visual inspection's only settings: its capture limits (environment/capture.ts)
        check("its kind, and for a visual inspection only its capture limits", "Drone blade inspection" in page.inner_text("body")
              and page.locator("input[name='set-visual-maxWind']").count() == 1 and page.locator("input[name^='set-thermal-']").count() == 0)
        page.locator(".methods mat-checkbox", has_text="Thermal").locator("label").click(); page.wait_for_timeout(400)
        check("adding thermal brings its settings", wait_for(lambda: page.locator("input[name=set-thermal-maxTemp]").count() == 1 and page.locator("input[name=set-thermal-maxDeltaT]").count() == 1, 5))
        page.fill("input[name=set-thermal-maxTemp]", "55"); page.fill("input[name=set-thermal-maxDeltaT]", "12")
        page.screenshot(path="/out/types-3-setup.png", full_page=True)
        page.locator(".ws-form__actions").get_by_role("button", name="Save").click()
        ok = wait_for(lambda: (lambda d: d.get("methods") == ["visual", "thermal"] and (d.get("settings") or {}).get("thermal") == {"maxTemp": 55, "maxDeltaT": 12}
                                and d.get("maxTemperature") == 55)(doc(f"projects/{made}")), 15)
        d = doc(f"projects/{made}")
        check(f"saved where the scan reads them ({d.get('methods')}, {d.get('settings')}, {d.get('maxTemperature')})", ok)
        check("no page errors", not errors)
    except Exception:
        page.screenshot(path="/out/types-failed.png", full_page=True)
        raise
    finally:
        b.close()
        if made:
            time.sleep(3)     # (the jobs' last writes)
            remove_inspection(db, made)

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
sys.exit(0 if all(results) else 1)
