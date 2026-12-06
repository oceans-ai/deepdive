"""Admin organised (the user's ask, 2026-11-18): its menu in groups, its pages by industry, the AI page in tabs.

  - the side menu in groups: Organisation, Industry setup, Reports, AI;
  - Inspection schedule and Measurement limits: a tab for each industry the organisation's kinds of asset belong to
    (All first); a tab shows that industry's kinds only; the choice is kept from one Admin page to the next;
  - Standards and profiles: the same tabs over its profiles and the library;
  - Report templates: the starting templates by industry (general ones under each);
  - AI: Engines, Your models, Rules and alerts, Sharing; ?tab= opens one.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \\
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 requests boto3 && python /smoke/admin_layout_smoke.py"
"""
import sys, time
sys.path.insert(0, "/smoke")
from playwright.sync_api import sync_playwright
from stack import APP, open_signed_in

results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}", flush=True)


def wait(cond, secs, step=0.5):
    end = time.time() + secs
    while time.time() < end:
        try:
            v = cond()
            if v: return v
        except Exception:
            pass
        time.sleep(step)
    return None


with sync_playwright() as p:
    b = p.chromium.launch()
    ctx, page, errors = open_signed_in(b, "tester@example.com", wait_ms=2000, viewport={"width": 1440, "height": 1000})
    page.goto(f"{APP}/dashboard/admin/schedule", wait_until="load")
    groups = page.locator(".admin__nav [data-group]")
    check(f"the menu in groups ({groups.all_inner_texts() if wait(lambda: groups.count() == 4, 20) else groups.count()})",
          [g.strip().lower() for g in groups.all_inner_texts()] == ["organisation", "industry setup", "reports", "ai"])

    print("Inspection schedule")
    tabs = page.locator("[data-part=industry-tabs] [data-industry]")
    wait(lambda: tabs.count() >= 3, 30)
    keys = [t.get_attribute("data-industry") for t in tabs.all()]
    check(f"a tab per industry, All first ({tabs.all_inner_texts()})", keys[:1] == ["all"] and "solar" in keys and "wind" in keys)
    all_classes = page.locator(".sp__class").count()
    page.locator("[data-part=industry-tabs] [data-industry=wind]").click()
    shown = [c.get_attribute("data-class") for c in page.locator(".sp__class").all()]
    check(f"Wind: its kinds of asset only ({shown} of {all_classes})", shown and all("wind" in c or "turbine" in c for c in shown) and len(shown) < all_classes)
    page.screenshot(path="/out/admin-schedule-wind.png", full_page=True)

    print("Measurement limits")
    page.locator(".admin__nav a[href$='/admin/limits']").click()
    wait(lambda: page.locator("[data-part=industry-tabs]").count() == 1, 30)
    on = page.locator("[data-part=industry-tabs] [aria-selected=true]")
    check(f"the industry chosen is kept from page to page ({on.inner_text().strip() if on.count() else None})", on.count() == 1 and on.get_attribute("data-industry") == "wind")
    page.locator("[data-part=industry-tabs] [data-industry=all]").click()

    print("Standards and profiles")
    page.locator(".admin__nav a[href$='/admin/profiles']").click()
    wait(lambda: page.locator("[data-library]").count() > 0, 30)
    n_all = page.locator("[data-library]").count()
    ptabs = page.locator("[data-part=industry-tabs] [data-industry]")
    check(f"by industry too ({ptabs.all_inner_texts()})", ptabs.count() >= 3)
    page.locator("[data-part=industry-tabs] [data-industry=offshore]").click() if page.locator("[data-part=industry-tabs] [data-industry=offshore]").count() else None
    n_off = page.locator("[data-library]").count()
    check(f"…an industry's profiles only ({n_off} of {n_all} in the library)", 0 < n_off < n_all)
    page.locator("[data-part=industry-tabs] [data-industry=all]").click()

    print("Report templates")
    page.locator(".admin__nav a[href$='/admin/templates']").click()
    wait(lambda: page.locator("[data-starter]").count() > 0, 30)
    s_all = page.locator("[data-starter]").count()
    st = page.locator("[data-part=industry-tabs] [data-industry]")
    if st.count() > 2:
        st.nth(1).click()
        check(f"starting templates by industry ({page.locator('[data-starter]').count()} of {s_all}, general ones under each)", 0 < page.locator("[data-starter]").count() < s_all)
        page.locator("[data-part=industry-tabs] [data-industry=all]").click()
    else:
        check(f"starting templates: one industry, no tabs ({s_all})", s_all > 0)

    print("AI")
    page.locator(".admin__nav a[href$='/admin/ai']").click()
    t = page.locator("[data-part=ai-tabs] [data-tab]")
    check(f"in tabs ({t.all_inner_texts() if wait(lambda: t.count() == 4, 20) else None})", [x.strip() for x in t.all_inner_texts()] == ["Engines", "Your models", "Rules and alerts", "Sharing"])
    check("Engines first: the engines and where the models come from, nothing else",
          wait(lambda: page.locator("[data-part=ai-engines]").count() == 1, 20) and page.locator("[data-part=ai-origins]").count() == 1
          and page.locator("[data-part=ai-models]").count() == 0 and page.locator("[data-part=ai-consent]").count() == 0)
    page.locator("[data-part=ai-tabs] [data-tab=models]").click()
    check("Your models: training data and models", wait(lambda: page.locator("[data-part=ai-models]").count() == 1 and page.locator("[data-part=ai-training]").count() == 1, 10)
          and page.locator("[data-part=ai-engines]").count() == 0 and "tab=models" in page.url)
    page.screenshot(path="/out/admin-ai-models.png", full_page=True)
    page.goto(f"{APP}/dashboard/admin/ai?tab=rules", wait_until="load")
    check("?tab= opens one (rules: methods and progression alerts)", wait(lambda: page.locator("[data-field=prog-sigma]").count() == 1, 30)
          and page.locator("[data-part=ai-tabs] [data-tab=rules][aria-selected=true]").count() == 1)
    check(f"no page errors ({errors[:2]})", not errors)
    b.close()

print(f"\n{sum(results)}/{len(results)} checks passed")
sys.exit(0 if all(results) else 1)
