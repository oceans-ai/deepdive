"""Report import in the browser (frontend workspace/report-import.component.ts), run from report_import_smoke.py with
REPORT_UI=--ui: the asset's Activities › Import a report; the findings report uploaded; its findings beside its pages
(a finding chosen shows its page and its photograph); the photo captions without a finding and the report's
recommendations and notes, kept or left out; classes and levels chosen; saved into a new inspection dated
from the report; the inspection opened. Screenshots in /out (report-import-*.png)."""
import os, re, sys
sys.path.insert(0, "/smoke")
from playwright.sync_api import sync_playwright
from stack import open_signed_in

APP = "http://localhost:4200"


def pick(page, within, part, text):
    page.locator(f"{within} [data-map={part}]").click()
    page.locator("mat-option", has_text=text).first.click()
    page.wait_for_timeout(200)


def run(check, asset_id, findings_pdf):
    with sync_playwright() as p:
        b = p.chromium.launch()
        ctx, page, errors = open_signed_in(b, "tester@example.com", f"/dashboard/assets/{asset_id}/activities")
        try:
            page.wait_for_selector("[data-act=import-report]", timeout=30000)
            page.click("[data-act=import-report]")
            page.wait_for_selector("[data-part=ri-start]", timeout=15000)
            check("Activities › Import a report opens the import", "/import-report" in page.url)
            page.click("[data-kind=findings]")
            page.set_input_files("[data-part=ri-file]", findings_pdf)
            page.wait_for_url(re.compile(r".*import-report\?id=.*"), timeout=30000)
            page.wait_for_selector("[data-part=ri-review]", timeout=180000)
            n = page.locator("[data-finding]").count()
            check(f"its findings to review ({n}) beside its pages", n == 3 and page.locator("[data-part=ri-page-image]").count() == 1)
            page.locator("[data-finding='1'] .ri__pg").first.click()
            page.wait_for_timeout(400)
            check("a finding chosen shows its page and its photograph", "Page 3 of 4" in page.inner_text("[data-part=ri-page]") and page.locator(".ri__photo.on").count() == 1)
            page.screenshot(path="/out/report-import-review.png", full_page=True)
            caps = page.locator("[data-part=ri-captions] [data-caption]")
            check(f"the photo caption without a finding listed to keep ({caps.count()}: {caps.first.locator('input.ri__ttext').input_value() if caps.count() else ''})",
                  caps.count() == 1 and "General view" in caps.first.locator("input.ri__ttext").input_value())
            rems = page.locator("[data-part=ri-remarks] [data-remark]")
            check(f"the report's recommendations and notes listed with their kinds ({rems.count()}: {page.inner_text('[data-part=ri-remarks] h3')})",
                  rems.count() == 3 and "Recommendation" in rems.nth(1).inner_text() and "Note" in rems.nth(2).inner_text()
                  and "Re-inspect the bottom head coating" in rems.nth(1).locator("textarea").input_value())
            rems.nth(2).locator("[data-field=keep]").uncheck()
            check("one left out", "2 of 3" in page.inner_text("[data-part=ri-remarks] h3"))
            check("a new inspection named and dated from the report", "imported" in page.input_value("[data-part=ri-new-name]")
                  and page.input_value("[data-part=ri-new-date]") == "2019-03-14")
            check(f"classes suggested where one fits; Save waits for a class and level for each ({page.inner_text('[data-part=ri-waiting]')})",
                  page.locator("[data-act=ri-save]").is_disabled() and "for 3 findings" in page.inner_text("[data-part=ri-waiting]")
                  and "Coating breakdown" in page.inner_text("[data-finding='0']"))
            check("each finding can be deleted and placed at a part", page.locator("[data-finding] [data-act=ri-delete]").count() == 3
                  and page.locator("[data-finding] [data-part=ri-part]").count() == 3)
            page.locator("[data-finding='2'] [data-act=ri-delete]").click()
            page.wait_for_timeout(600)
            check("a finding deleted before saving", page.locator("[data-finding]").count() == 2)
            check("its photograph's caption now listed to keep too", page.locator("[data-part=ri-captions] [data-caption]").count() == 2)
            page.click("[data-act=ri-next-gap]")
            page.wait_for_timeout(400)
            check(f"next with nothing found: page 4, its photograph without a finding ({page.inner_text('[data-part=ri-coverage]')})",
                  "Page 4 of 4" in page.inner_text("[data-part=ri-page]") and "1 photo without one" in page.inner_text("[data-part=ri-coverage]"))
            page.click("[data-act=ri-add-photo]")
            page.wait_for_timeout(1200)
            check("+ on the photograph adds a finding on it", page.locator("[data-finding]").count() == 3 and "added" in page.inner_text("[data-finding='2']"))
            page.fill("[data-part=ri-hint]", "paint flaking")
            page.click("[data-act=ri-look-again]")
            page.wait_for_selector("[data-part=ri-tool-note]", timeout=60000)
            check(f"look again with a hint: one more found ({page.inner_text('[data-part=ri-tool-note]')[:60]})", page.locator("[data-finding]").count() == 4
                  and "second look" in page.inner_text("[data-finding='3']") and "photo" not in page.inner_text("[data-finding='3'] .ri__pg"))
            page.screenshot(path="/out/report-import-missed.png", full_page=True)
            page.locator("[data-finding='3'] [data-act=ri-delete]").click()
            page.wait_for_timeout(500)
            pick(page, "[data-finding='2']", "class", "Support degradation")
            pick(page, "[data-finding='2']", "level", "1 · Acceptable")
            pick(page, "[data-finding='0']", "level", "2 · Monitor")
            pick(page, "[data-finding='1']", "level", "3 · Assess or repair")
            page.click("[data-act=ri-save]")
            page.wait_for_selector("[data-part=ri-saved]", timeout=180000)
            page.screenshot(path="/out/report-import-saved.png", full_page=True)
            check("saved: 3 findings to review", "3 findings to review" in page.inner_text("[data-part=ri-saved]"))
            kept = page.locator("[data-part=ri-kept] [data-kept]")
            check(f"what was kept from the report listed ({page.inner_text('[data-part=ri-kept]')[:120]!r})",
                  kept.count() == 2 and "6 captions" in page.inner_text("[data-part=ri-kept]"))
            page.click("[data-act=ri-reviewed]")
            page.wait_for_selector("[data-part=ri-reviewed]", timeout=15000)
            check(f"marked as reviewed ({page.inner_text('[data-part=ri-reviewed]')})", "3 of 3" in page.inner_text("[data-part=ri-reviewed]"))
            page.click("[data-act=ri-open-inspection]")
            page.wait_for_url(re.compile(r".*/dashboard/projects/[^/]+/review.*"), timeout=30000)
            check("the inspection opens on Review", True)
            page.wait_for_timeout(4000)
            page.screenshot(path="/out/report-import-review-open.png", full_page=True)
            page.goto(f"{APP}/dashboard/assets/{asset_id}/activities")
            page.wait_for_selector("app-entity-cards", timeout=20000)
            page.wait_for_timeout(1500)
            check("Activities says it came from a report", "From a report" in page.inner_text("app-entity-cards"))
            page.screenshot(path="/out/report-import-activities.png", full_page=True)
            check(f"no page errors ({errors[:2]})", not errors)
        except Exception as e:
            page.screenshot(path="/out/report-import-failed.png", full_page=True)
            check(f"the browser part ran ({str(e)[:160]})", False)
        finally:
            b.close()
