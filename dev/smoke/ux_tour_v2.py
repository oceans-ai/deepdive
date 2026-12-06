"""Screenshot tour of the new structure (Home, Site, Asset, Inspection, Library, Organisation, Profile).
Args: SITE_ID ASSET_ID PROJECT_ID [IMAGE_ID]"""
import os, re, sys
from playwright.sync_api import sync_playwright
from stack import browser_sign_in
site, asset, project = sys.argv[1:4]
PAGES = [("v2-01-home", "/dashboard/home"), ("v2-02-site", f"/dashboard/sites/{site}"),
         ("v2-03-asset-overview", f"/dashboard/assets/{asset}/overview"), ("v2-04-asset-activities", f"/dashboard/assets/{asset}/activities"),
         ("v2-05-inspection", f"/dashboard/projects/{project}"), ("v2-06-classes", f"/dashboard/projects/{project}/classes"),
         ("v2-07-reports", f"/dashboard/projects/{project}/reports"), ("v2-08-team", f"/dashboard/projects/{project}/team")]
if len(sys.argv) > 4:
    PAGES.append(("v2-09-image", f"/dashboard/projects/{project}/images/{sys.argv[4]}"))
PAGES += [("v2-16-welcome", "/dashboard/welcome")] if os.environ.get("TOUR_EMAIL") else []
PAGES += [("v2-17-asset-tags", f"/dashboard/assets/{asset}/tags"), ("v2-18-asset-timeline", f"/dashboard/assets/{asset}/timeline")]
PAGES += [("v2-10-asset-models", f"/dashboard/assets/{asset}/models"), ("v2-11-asset-compare", f"/dashboard/assets/{asset}/compare"),
          ("v2-12-asset-details", f"/dashboard/assets/{asset}/details"), ("v2-13-library", "/dashboard/library"),
          ("v2-14-organisation", "/dashboard/admin/organisation"), ("v2-15-profile", "/dashboard/user-profile")]
with sync_playwright() as p:
    page = p.chromium.launch().new_page(viewport={"width": 1440, "height": 900})
    errors = []; page.on("pageerror", lambda e: errors.append(str(e)[:200]))
    page.goto("http://localhost:4200", wait_until="load")
    browser_sign_in(page, os.environ.get("TOUR_EMAIL", "tester@example.com"), settle=4000)
    print("landed on:", page.url)
    for name, path in PAGES:
        page.goto("http://localhost:4200" + path, wait_until="load"); page.wait_for_timeout(5000)
        page.screenshot(path=f"/out/{os.environ.get('TOUR_PREFIX', '')}{name}.png"); print(name, page.url.replace("http://localhost:4200", ""))
    print("page errors:", len(errors)); [print(" -", e) for e in errors[:6]]
