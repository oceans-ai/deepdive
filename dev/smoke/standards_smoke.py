"""Standards review in the app: add the wind turbine profile, make an inspection from it, add and change defect
classes in the inspection, accept both proposals (one after editing it), check the origin badges, lock the profile,
then take a newer library version and check the organisation's changes survive it.

On the new stack (Keycloak sign-in, the API on Postgres). Signs in as tester@example.com (owner) on the demo asset. Removes what it made afterwards: the
inspection, its classes and proposals, the organisation's wind turbine profile and the test library version.
Screenshots go to /out.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \
      mcr.microsoft.com/playwright/python:v1.49.0-noble \
      bash -c "pip install -q playwright==1.49.0 requests boto3 'psycopg[binary]==3.2.3' && python /smoke/standards_smoke.py"
"""
import re
from stack import APP, Records, browser_sign_in
from playwright.sync_api import sync_playwright

ASSET = "demo-turbine-b07"; ORG = "example.com"
db = Records()
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}")


def library_latest():
    """The library's latest wind turbine version (the test adds the one after it, and removes only that)."""
    vs = [int(r[0].rsplit("__v", 1)[1]) for r in db.db.execute("select id from records where kind = 'profile_library' and id like 'wind-turbine__v%'").fetchall()]
    return max(vs or [1])


B = None


def cleanup(project_id=None):
    for id in db.ids("asset_profiles", "domain", ORG):
        if "__wind-turbine__" in id:
            db.delete("asset_profiles", id)
    if project_id:
        db.delete("projects", project_id)
        for kind in ("tags", "profile_proposals"):
            for id in db.ids(kind, "projectId", project_id):
                db.delete(kind, id)
    if B:
        db.delete("profile_library", f"wind-turbine__v{B + 1}")


def library_v2():
    """A newer library version: one class reworded (one the organisation also changed), one added."""
    f = db.get("profile_library", f"wind-turbine__v{B}")
    for c in f["defectClasses"]:
        if c.get("name") == "Delamination":
            c["description"] = "Separation of laminate plies (library v2 wording)"
        if c.get("name") == "Crack":
            c["description"] = "Library v2 wording for cracks"
    f["defectClasses"].append({"key": "drainage-hole-blocked", "name": "Drainage hole blocked", "description": "Added in library v2"})
    f["version"] = B + 1
    db.put("profile_library", f"wind-turbine__v{B + 1}", f)


B = library_latest()
cleanup()
# other active profiles for turbines (a demo's own) set aside for the run, so the inspection takes the one added here
# (an organisation with two for one kind of asset gets the first it finds); put back at the end
others = [(r[0], r[1]) for r in db.db.execute("""select id, data->>'status' from records where kind = 'asset_profiles' and data->>'domain' = %s
                                                 and data->>'key' <> 'wind-turbine' and data->'assetClasses' ? 'wind-turbine' and data->>'status' = 'active'""", (ORG,)).fetchall()]
for pid, _ in others:
    db.db.execute("update records set data = jsonb_set(data, '{status}', '\"set-aside-by-standards-smoke\"') where kind = 'asset_profiles' and id = %s", (pid,))
project_id = None
with sync_playwright() as p:
    b = p.chromium.launch()
    page = b.new_page(viewport={"width": 1440, "height": 1000})
    errors = []; page.on("pageerror", lambda e: errors.append(str(e)[:200]))
    try:
        browser_sign_in(page, "tester@example.com")

        print("Add the library profile")
        page.goto(f"{APP}/dashboard/admin/profiles", wait_until="load"); page.wait_for_timeout(3000)
        page.locator("[data-library=wind-turbine]").get_by_role("button", name="Add").click()
        page.wait_for_selector("a.profile-row:has-text('Wind turbine (onshore')", timeout=15000)
        check(f"added, shown as v{B}.0", f"v{B}.0" in page.locator("a.profile-row", has_text="Wind turbine (onshore").inner_text())

        print("Inspection from the profile")
        page.goto(f"{APP}/dashboard/assets/{ASSET}/inspections/new", wait_until="load"); page.wait_for_timeout(3000)
        page.fill("#inspection-name", "Standards E2E inspection")
        page.fill("#inspection-date", "2026-10-28")
        page.get_by_role("button", name="Create").click()
        page.wait_for_url(re.compile(r".*/dashboard/projects/[^/]+"), timeout=30000)
        project_id = re.search(r"/dashboard/projects/([^/?]+)", page.url).group(1)
        page.goto(f"{APP}/dashboard/projects/{project_id}/classes", wait_until="load"); page.wait_for_timeout(4000)
        check("the classes tab names the profile and version", f"v{B}.0" in page.inner_text(".profile-banner"))
        check("profile classes are marked Standard", page.locator(".standing--standard").count() >= 10)

        print("Add a class and change one in the inspection")
        page.get_by_role("button", name=re.compile("Add defect class", re.I)).click(); page.wait_for_timeout(1500)
        check("the dialog offers proposing it or keeping it to the inspection", "Propose it for" in page.inner_text(".scope") and "Keep it to this inspection" in page.inner_text(".scope"))
        page.fill("#input-tag", "Trailing edge split")
        page.fill("textarea[name=description]", "Split along the trailing edge bond line")
        page.locator("mat-checkbox[name=sensitivity]").click(); page.wait_for_timeout(300)
        page.locator(".container-box > span").nth(2).click(); page.wait_for_timeout(300)
        page.get_by_role("button", name=re.compile("^add$", re.I)).click(); page.wait_for_timeout(1500)
        # a second class, kept to the inspection
        page.fill("#input-tag", "Bird strike")
        page.fill("textarea[name=description]", "Impact marks from birds")
        page.locator("label.scope-option", has_text="Keep it to this inspection").click()
        page.fill("input[name=localReason]", "The client tracks it separately")
        page.select_option("select[name=rollsUpTo]", label="Falls under: Lightning damage")
        page.get_by_role("button", name=re.compile("^add$", re.I)).click(); page.wait_for_timeout(1500)
        page.locator(".close-btn").first.click(); page.wait_for_timeout(1000)
        page.locator("tr:has(td:text-is('Crack'))").get_by_role("button").first.click(); page.wait_for_timeout(1500)
        page.fill("textarea[name=description]", "Crack in laminate or gelcoat; measure length and orientation")
        check("with no findings yet, levels can be reordered or removed", page.locator("mat-dialog-container .level-tools").count() == 5)
        check("a more severe level can be added", page.get_by_role("button", name=re.compile("Add a more severe level")).count() == 1)
        page.locator("mat-dialog-container tbody tr").first.locator("input").first.fill("Cat 1: Hairline")
        page.get_by_role("button", name=re.compile("save", re.I)).click(); page.wait_for_timeout(1500)
        page.wait_for_selector(".standing--open", timeout=30000); page.wait_for_timeout(3000)
        check("both show as proposed", page.locator("tr", has_text="Trailing edge split").locator(".standing--open").count() == 1
              and page.locator("tr", has_text="Crack").locator(".standing--open").count() == 1)
        check("the kept class shows as only in this inspection, under its standard class",
              "Only in this inspection · under Lightning damage" in page.locator("tr", has_text="Bird strike").inner_text())
        page.screenshot(path="/out/standards-1-inspection.png", full_page=True)

        print("Review")
        page.goto(f"{APP}/dashboard/admin/profiles", wait_until="load"); page.wait_for_timeout(5000)
        page.screenshot(path="/out/standards-0-organisation.png", full_page=True)
        badge = page.locator(".admin__nav [data-badge=profiles]")
        check("the admin menu counts the waiting proposals", badge.count() == 1 and badge.inner_text().strip() == "2"
              and "2 changes proposed" in (badge.get_attribute("title") or ""))
        page.goto(f"{APP}/dashboard/admin/profiles/wind-turbine", wait_until="load"); page.wait_for_timeout(3000)
        check("the profile lists 2 waiting (the kept class isn't proposed)", "Proposed changes (2 waiting)" in page.inner_text(".proposals"))
        check("the kept class is listed for reviewers", "Bird strike" in page.inner_text("body") and "Kept to inspections (1)" in page.inner_text("body"))
        page.screenshot(path="/out/standards-2-proposals.png", full_page=True)
        page.locator(".proposal", has_text="Trailing edge split").get_by_role("button", name="Edit, then accept").click(); page.wait_for_timeout(800)
        check("its own levels are flagged", "differ from the profile's scale" in page.inner_text(".review"))
        sel = page.locator(".review mat-select").nth(2)            # level 3: counts as severe
        sel.click(); page.wait_for_timeout(300); page.locator("mat-option", has_text="Severe").click(); page.wait_for_timeout(300)
        page.locator(".review").get_by_role("button", name=re.compile(f"Accept as v{B}.1")).click()
        page.wait_for_timeout(3000)
        page.locator(".proposal", has_text="Crack").get_by_role("button", name="Accept").first.click(); page.wait_for_timeout(3000)
        check(f"now v{B}.2 with no proposals waiting", f"version v{B}.2" in page.inner_text(".ws-bar__sub") and page.locator(".proposal").count() == 0)
        page.locator(".class-item", has_text="Bird strike").get_by_role("button", name="Add to the standard").click(); page.wait_for_timeout(3000)
        check(f"adding a kept class makes v{B}.3", f"version v{B}.3" in page.inner_text(".ws-bar__sub")
              and page.locator(".class-item:has(b:text-is('Bird strike')) .origin--added").count() == 1)
        added = page.locator(".class-item", has_text="Trailing edge split")
        check("the added class is marked Added, with where it came from",
              added.locator(".origin--added").count() == 1 and "Added from Standards E2E inspection" in added.inner_text())
        crack = page.locator(".class-item:has(b:text-is('Crack'))")
        check("the changed class is marked Modified", crack.locator(".origin--modified").count() == 1)
        crack.get_by_role("button", name="Compare with original").click(); page.wait_for_timeout(500)
        check("compare shows the library and our wording", f"oceans ai v{B}" in crack.inner_text().lower() and "measure length" in crack.inner_text())
        check("other classes stay Original", page.locator(".origin--original").count() >= 10)
        page.screenshot(path="/out/standards-3-origins.png", full_page=True)

        print("Inspection sees the decisions; locking")
        page.goto(f"{APP}/dashboard/projects/{project_id}/classes", wait_until="load"); page.wait_for_timeout(4000)
        check(f"accepted classes show as In the standard ({page.locator('.standing--accepted').count()}; {[x.strip()[:40] for x in page.locator('.standing--accepted').all_inner_texts()]})",
              page.locator(".standing--accepted").count() == 2)
        check("the kept class added to the standard now shows as Standard", page.locator("tr", has_text="Bird strike").locator(".standing--standard").count() == 1)
        page.goto(f"{APP}/dashboard/admin/profiles/wind-turbine", wait_until="load"); page.wait_for_timeout(3000)
        page.get_by_role("button", name="Changes from inspections").click(); page.wait_for_timeout(500)
        page.get_by_role("menuitem", name=re.compile("Locked")).click(); page.wait_for_timeout(2000)
        page.goto(f"{APP}/dashboard/projects/{project_id}/classes", wait_until="load"); page.wait_for_timeout(4000)
        check("locked: Add is disabled and the banner says so",
              page.get_by_role("button", name=re.compile("Add defect class", re.I)).is_disabled() and "locked" in page.inner_text(".profile-banner"))
        page.screenshot(path="/out/standards-4-locked.png", full_page=True)
        page.goto(f"{APP}/dashboard/admin/profiles/wind-turbine", wait_until="load"); page.wait_for_timeout(3000)
        page.get_by_role("button", name="Changes from inspections").click(); page.wait_for_timeout(500)
        page.get_by_role("menuitem", name=re.compile("Open")).click(); page.wait_for_timeout(1500)

        print("Library update, merged")
        library_v2(); page.wait_for_timeout(2000)
        page.get_by_role("button", name=re.compile(f"Update to library v{B + 1}")).click(); page.wait_for_timeout(1500)
        text = page.inner_text(".ws-body")
        check("the plan shows the library change, the new class, our kept classes and the conflict",
              "Library change taken" in text and "New in the library" in text and "Yours, kept" in text and "Both changed: choose" in text)
        page.screenshot(path="/out/standards-5-merge.png", full_page=True)
        page.get_by_role("button", name=re.compile(f"Save version v{B + 1}.0")).click(); page.wait_for_timeout(3000)
        body = page.inner_text(".ws-body")
        check(f"v{B + 1}.0 keeps our additions and changes and takes the library's",
              f"version v{B + 1}.0" in page.inner_text(".ws-bar__sub") and "Trailing edge split" in body and "measure length" in body
              and "library v2 wording" in body and "Drainage hole blocked" in body)
        page.screenshot(path="/out/standards-6-merged.png", full_page=True)
        print("Reviewer reorders the scale")
        page.locator(".ws-bar__actions").get_by_role("button", name=re.compile(r"Edit$")).click(); page.wait_for_timeout(1500)
        page.locator(".edit-row.level").nth(1).get_by_role("button", name="More severe").click(); page.wait_for_timeout(500)
        check("moving a level asks where the old levels go", page.locator(".mapping").count() == 1)
        # thermal limits with the same version: the whole type, and one component's own
        page.locator("input[aria-label='More than this above the median (K)']").fill("15")
        page.locator("input[aria-label='Rotor hotter than (°C)']").fill("80")
        page.fill("input[name=changeNote]", "Swapped categories 2 and 3, thermal limits (e2e)")
        page.get_by_role("button", name=re.compile(f"Save version v{B + 1}.1")).click(); page.wait_for_timeout(3000)
        check("the version keeps the mapping", "Levels: 2 → 3, 3 → 2" in page.inner_text("body"))
        tv = page.locator(".thermal-view").inner_text()
        check("thermal limits shown with the version (type and component)", "More than 15 K above the image's median" in tv and "Hotter than 80 °C" in tv)
        page.goto(f"{APP}/dashboard/admin/profiles/wind-turbine?v=2", wait_until="load"); page.wait_for_timeout(2500)
        check("older versions are still there", f"version v{B}.1" in page.inner_text(".ws-bar__sub"))
    except Exception:
        page.screenshot(path="/out/standards-failed.png", full_page=True)
        raise
    finally:
        print("errors:", errors[:5])
        b.close()
        cleanup(project_id)
        for pid, status in others:
            db.db.execute("update records set data = jsonb_set(data, '{status}', to_jsonb(%s::text)) where kind = 'asset_profiles' and id = %s", (status, pid))

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if results and all(results) else "FAIL")
