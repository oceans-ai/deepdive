"""The Word report path retired from the app (the reports plan, R8), on the dev stack, with made-up inspections of the
demo organisation:

  - an inspection's Reports page: reports from report templates only (the template panel, New report from template);
    no "Make report", no Templates, Standard Report Blocks or Daily Report Template tabs, no Upload template, no
    "Create CSV" (Export findings instead);
  - no Earlier reports (Word) list, even for an inspection with a record left from the Word reports (retired before 1.0);
  - the report cover details: a panel on the Reports tab, saved for the inspection, summed up while closed;
  - the Standards page: no daily template library (Admin › Report templates › Daily reports instead);
  - daily reports: made with the engine only (no earlier list).

Made-up records; removes them.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 requests boto3 'psycopg[binary]==3.2.3' && python /smoke/word_retired_smoke.py"
"""
import json, sys, time
sys.path.insert(0, "/smoke")
import psycopg
from playwright.sync_api import sync_playwright
from stack import PEOPLE, open_signed_in

APP = "http://localhost:4200"
PG = "postgresql://deepdive:local-dev-password@localhost:5434/deepdive"
TESTER = PEOPLE["tester@example.com"]
RUN = f"wr{int(time.time()) % 100000}"
ORG, A1, P_NEW, P_OLD = "example.com", f"{RUN}-asset", f"{RUN}-new", f"{RUN}-old"
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}")


db = psycopg.connect(PG, autocommit=True)
put = lambda kind, id, data: db.execute("insert into records (kind, id, data) values (%s, %s, %s) on conflict (kind, id) do update set data = excluded.data",
                                        (kind, id, json.dumps(data)))
try:
    put("assets", A1, {"assetName": f"Made-up turbine {RUN}", "domain": ORG, "ownerOrg": ORG, "industry": "Renewable energy", "assetType": "wind"})
    for pid in (P_NEW, P_OLD):
        put("projects", pid, {"name": f"Made-up {pid}", "domain": ORG, "assetId": A1, "inspectionDate": "2026-06-16", "people": {TESTER: {"role": "owner"}}})
    put("reports", f"{RUN}-word", {"uid": TESTER, "createdDate": {"$time": "2026-06-20T10:00:00.000Z"}, "freeze": False,
                                    "reportData": {"projectId": P_OLD, "name": f"Word report {RUN}"},
                                    "reportLocation": {"status": "success", "pdf": "reports/made-up/word.pdf", "docx": "reports/made-up/word.docx"}})
    put("project-daily-reports", f"{RUN}-dd", {"projectId": P_OLD, "reportNumber": 2, "reportDate": "17-Jun-2026", "isApproved": True,
                                              "reportLocation": {"pdf": "reports/daily-reports/made-up.pdf"}})
    time.sleep(3)
    with sync_playwright() as p:
        b = p.chromium.launch()
        ctx, page, errors = open_signed_in(b, "tester@example.com", wait_ms=2500, viewport={"width": 1500, "height": 1000})
        try:
            print("An inspection without Word reports")
            page.goto(f"{APP}/dashboard/projects/{P_NEW}/reports", wait_until="load")
            page.wait_for_selector("[data-part=inspection-template]", timeout=40000)
            page.wait_for_timeout(2500)
            txt = page.inner_text("body")
            check("reports from report templates: the template panel, New report from template", page.locator("[data-act=make-html-report]").count() == 1)
            check("no Make report, no Upload template, no Create CSV (Export findings instead)", "MAKE REPORT" not in txt.upper() and "UPLOAD TEMPLATE" not in txt.upper()
                  and "CREATE CSV" not in txt.upper() and page.locator("[data-act=export-findings]").count() == 1)
            tabs = page.locator("[role=tab]").all_inner_texts()
            check(f"no Templates, Standard Report Blocks or Daily Report Template tabs ({tabs})", not any(t.strip() in ("Templates", "Standard Report Blocks", "Daily Report Template") for t in tabs))
            check("no earlier reports list when there are none", page.locator("[role=tab]:has-text('Earlier reports')").count() == 0)

            print("The report cover details")
            panel = page.locator("[data-panel=report-cover]")
            check("a Cover details panel, its summary while closed", panel.count() == 1 and "Not filled in" in panel.inner_text())
            if panel.locator(".pn__body[hidden]").count():
                panel.locator(".pn__toggle").click(); page.wait_for_timeout(500)
            panel.locator("[data-field=documentNumber]").fill(f"DOC-{RUN}")
            panel.locator("[data-field=revision]").fill("B")
            panel.locator("[data-field=reportTitle]").fill("<b>Made-up</b> cover")
            panel.locator("[data-act=save-cover]").click(); page.wait_for_timeout(2500)
            rows = db.execute("select data from records where kind = 'project-initials' and data->>'projectId' = %s", (P_NEW,)).fetchall()
            c = rows[0][0] if rows else {}
            check(f"saved for the inspection ({c.get('documentNumber')}, {c.get('revision')})", len(rows) == 1 and c.get("documentNumber") == f"DOC-{RUN}"
                  and c.get("revision") == "B" and c.get("reportTitle") == "<b>Made-up</b> cover")
            page.reload(wait_until="load"); page.wait_for_selector("[data-panel=report-cover]", timeout=40000); page.wait_for_timeout(1500)
            shown = page.locator("[data-panel=report-cover] [data-field=documentNumber]").input_value()
            check(f"shown again ({shown})", shown == f"DOC-{RUN}")
            page.screenshot(path="/out/r8_cover.png")
            page.screenshot(path="/out/r8_reports_new.png")

            print("An inspection with a record left from the Word reports")
            page.goto(f"{APP}/dashboard/projects/{P_OLD}/reports", wait_until="load")
            page.wait_for_selector("[data-part=inspection-template]", timeout=40000)
            page.wait_for_timeout(1500)
            check("no Earlier reports list (the Word reports retired)", page.locator("[role=tab]:has-text('Earlier reports')").count() == 0
                  and page.locator("tr", has_text=f"Word report {RUN}").count() == 0)
            page.screenshot(path="/out/r8_reports_old.png")

            print("The Standards page")
            page.goto(f"{APP}/dashboard/organisation/profiles", wait_until="load")
            page.wait_for_timeout(4000)
            check("no daily template library there", page.locator("app-report-templates-section").count() == 0)

            print("Daily reports")
            page.goto(f"{APP}/dashboard/projects/{P_OLD}/daily-reports", wait_until="load")
            page.wait_for_selector("[data-act=new-daily]", timeout=40000)
            check("made with the engine, no earlier list", page.locator("[data-part=daily-earlier]").count() == 0 and page.locator("[data-act=new-daily]").count() == 1)
            page.screenshot(path="/out/r8_daily.png")
            check(f"no page errors ({errors[:2]})", not errors)
        finally:
            ctx.close(); b.close()
finally:
    db.execute("delete from records where kind = 'html_templates' and data->>'projectId' in (%s, %s)", (P_NEW, P_OLD))
    db.execute("delete from records where kind like 'project-%%' and data->>'projectId' in (%s, %s)", (P_NEW, P_OLD))
    db.execute("delete from records where id like %s", (f"{RUN}%",))

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
