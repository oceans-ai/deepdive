"""The inspection page after the tidy-up: no asset panel, scope, daily report or invite buttons in the image screens;
the scope and documents in Details; daily reports as a tab.

On the new stack (Keycloak sign-in, the API on Postgres). Needs the demo data. Signs in as tester@example.com (owner) and uses the
demo turbine's 2026 inspection. Puts its scope, people and report number back afterwards and removes the report
and template it made. Screenshots go to /out.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \
      mcr.microsoft.com/playwright/python:v1.49.0-noble \
      bash -c "pip install -q playwright==1.49.0 requests boto3 'psycopg[binary]==3.2.3' && python /smoke/inspection_smoke.py"
"""
import re
from stack import APP, PROJECT, Records, browser_sign_in
from playwright.sync_api import sync_playwright

db = Records()
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}")


def sub(name):
    return [dict(id=i, **d) for i, d in db.where(f"project-{name}", "projectId", PROJECT)]


def restore(kind, id, was, keys):
    """Put the record's keys back as they were (removed when they weren't there)."""
    cur = db.get(kind, id) or {}
    for k in keys:
        if was.get(k) is None:
            cur.pop(k, None)
        else:
            cur[k] = was[k]
    db.put(kind, id, cur)


before = db.get("projects", PROJECT)
_eng = db.where("users", "email", "engineer@example.com")
ENG = (_eng[0][1].get("displayName") if _eng else "") or "engineer@example.com"   # the access test may reset it to the address
had_templates = {d["id"] for d in sub("daily-report-template")}
had_reports = {d["id"] for d in sub("daily-reports")}
reviewer = _eng[0][0]
# a second person on the inspection, to review and approve the report
db.merge("projects", PROJECT, {"people": {**before["people"], reviewer: {"role": "reviewer", "readonly": True}}})
images = db.ids("images", "projectId", PROJECT)
# one of the inspection's findings marked today, so the report lists it
import datetime
finding_id, finding = db.where("findings", "projectId", PROJECT)[0]
finding_was = finding.get("createdAt")
db.merge("findings", finding_id, {"createdAt": {"$time": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.000Z")}})
finding_class = finding["defectClass"]

with sync_playwright() as p:
    b = p.chromium.launch()
    page = b.new_page(viewport={"width": 1440, "height": 1000})
    errors = []; page.on("pageerror", lambda e: errors.append(str(e)[:200]))
    try:
        browser_sign_in(page, "tester@example.com")

        print("The inspection opens on Review")
        page.goto(f"{APP}/dashboard/projects/{PROJECT}", wait_until="load"); page.wait_for_timeout(5000)
        tabs = [t.strip() for t in page.locator(".ws-tabs a").all_inner_texts()]
        check(f"tabs: {tabs}", tabs[0] == "Review" and not any("classic" in t for t in tabs)
              and "Daily reports" in tabs and tabs.index("Daily reports") < tabs.index("Activity") == tabs.index("Setup") - 1)   # Details became Setup (06e8585)
        check("the inspection's address opens Review", "/review" in page.url)
        page.screenshot(path="/out/inspection-1-review.png")
        if images:
            iid = images[0]
            page.goto(f"{APP}/dashboard/projects/{PROJECT}/images/{iid}", wait_until="load"); page.wait_for_timeout(5000)
            check("an old image link opens that image in Review", f"item=images_{iid}" in page.url
                  and page.locator(".nav__item.active").get_attribute("data-id") == f"images_{iid}")

        print("Details: scope and documents")
        page.goto(f"{APP}/dashboard/projects/{PROJECT}/details", wait_until="load"); page.wait_for_timeout(4000)
        section = page.locator("section.scope-section")
        check("Scope and documents section", section.count() == 1 and "Scope and documents" in section.inner_text())
        check("certificates and other documents there too", "Certificate" in section.inner_text() and "Other Documents" in section.inner_text())
        page.locator(".scope-section .jodit-wysiwyg").click()
        page.keyboard.type("Blade inspection of B07, all three blades (e2e)")
        section.get_by_role("button", name="Save").click()
        page.wait_for_selector("text=Scope updated.", timeout=15000)
        scope = db.get("projects", PROJECT).get("projectScope") or ""
        check(f"scope saved from Details ({scope[:80]!r})", "all three blades (e2e)" in scope)
        check("no Cancel button when embedded", section.get_by_role("button", name="Cancel").count() == 0)
        page.screenshot(path="/out/inspection-2-details.png", full_page=True)

        print("Daily reports tab")
        page.locator(".ws-tabs a", has_text="Daily reports").click()
        page.wait_for_selector("[data-act=new-daily]", timeout=30000)
        check("the daily reports list, made with the report engine (daily_reports_smoke checks the reports themselves)",
              page.locator("[data-act=new-daily]").count() == 1 and "Daily reports" in page.inner_text("app-daily-tab"))
        page.screenshot(path="/out/inspection-3-daily.png")
    except Exception:
        page.screenshot(path="/out/inspection-failed.png", full_page=True)
        raise
    finally:
        print("errors:", errors[:5])
        b.close()
        for d in sub("daily-reports"):
            if d["id"] not in had_reports:
                db.delete("project-daily-reports", d["id"])
        for d in sub("daily-report-template"):
            if d["id"] not in had_templates:
                db.delete("project-daily-report-template", d["id"])
        restore("projects", PROJECT, before, ("people", "projectScope", "reportNumber", "dailyEngine"))
        restore("findings", finding_id, {"createdAt": finding_was}, ("createdAt",))

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if results and all(results) else "FAIL")
