"""Daily reports on the report engine (the reports plan, R6b: functions/src/api/daily-html.ts, daily-context.ts; the
frontend's daily-tab and daily-report-page; Review's ?day= filter), on the dev stack, with a made-up organisation,
inspection, findings and three people (author, reviewer, approver):

  - which way an inspection's daily reports are made: the engine (an inspection with the retired HTML templates too,
    numbered after the reports it had before);
  - made: numbered in turn, today, the last one's details and crew carried over;
  - the form checked: a day that hasn't begun, a reviewer not on the team, hours over 24, a finding not of this
    inspection, extra fields by their kinds;
  - the flow: sent for review (the reviewer told), unchangeable while in review, reviewed only by its reviewer (the
    approver told), sent back by the approver with why (the author told), changed and sent again, approved only by
    its approver: fixed (later changes don't show), issued as a PDF with a verification code (the verify page knows
    it), emailed;
  - the old routes don't change it (only who it is sent to);
  - in the browser: the tab's list, the page's form saved as typed, a finding marked for attention, sent for review;
    Review filtered to the findings of a day from the report's link.

Made-up records; removes them.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 requests boto3 'psycopg[binary]==3.2.3' pypdf==5.1.0 && python /smoke/daily_reports_smoke.py"
"""
import base64, io, json, re, sys, time
sys.path.insert(0, "/smoke")
import psycopg, requests
from pypdf import PdfReader
from playwright.sync_api import sync_playwright
from stack import PEOPLE, open_signed_in, s3_get, s3_delete

KC, API, APP = "http://localhost:8180/realms/deepdive", "http://localhost:5014", "http://localhost:4200"
PG = "postgresql://deepdive:local-dev-password@localhost:5434/deepdive"
AUTHOR, REVIEWER, APPROVER = "tester@example.com", "reviewer@example.com", "engineer@example.com"
UID = {e: PEOPLE[e] for e in (AUTHOR, REVIEWER, APPROVER)}
RUN = f"dr{int(time.time()) % 100000}"
ORG, A1, P, PC = f"{RUN}.example", f"{RUN}-asset", f"{RUN}-insp", f"{RUN}-classic"
TODAY = time.strftime("%Y-%m-%d", time.gmtime())
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}")


def token(email):
    return requests.post(f"{KC}/protocol/openid-connect/token", data={"grant_type": "password", "client_id": "deepdive-app", "username": email,
                                                                      "password": "local-dev-password"}, timeout=30).json()["access_token"]


TOK = {e: token(e) for e in UID}


def api(who, method, path, body=None):
    r = requests.request(method, f"{API}{path}", json=body, headers={"Authorization": f"Bearer {TOK[who]}"}, timeout=300)
    try:
        return r.status_code, r.json()
    except Exception:
        return r.status_code, {}


db = psycopg.connect(PG, autocommit=True)
put = lambda kind, id, data: db.execute("insert into records (kind, id, data) values (%s, %s, %s) on conflict (kind, id) do update set data = excluded.data",
                                        (kind, id, json.dumps(data)))
now = {"$time": time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime(time.time() - 60))}
mails = lambda to: [r[0] for r in db.execute("select data->'message'->>'subject' from records where kind = 'mail' and data->'to' ? %s and data::text like %s",
                                              (to, f"%{RUN}%")).fetchall()]
pdf_text = lambda b: "\n".join(p.extract_text() or "" for p in PdfReader(io.BytesIO(b)).pages)
D = lambda rid: f"/v1/inspections/{P}/daily/{rid}"
made_pdfs = []
try:
    put("organisations", ORG, {"name": f"Daily org {RUN}", "accessModel": "grants", "kind": "enterprise", "memberIds": [], "roles": {}})
    put("functional_roles", f"{ORG}--mgr", {"orgId": ORG, "key": "mgr", "name": "mgr", "permissions": ["view", "contribute", "review", "approve"], "version": 1})
    put("memberships", f"{ORG}--{UID[AUTHOR]}", {"uid": UID[AUTHOR], "orgId": ORG, "type": "employee", "status": "active", "start": now})
    put("role_grants", f"{RUN}-g", {"uid": UID[AUTHOR], "orgId": ORG, "membershipId": f"{ORG}--{UID[AUTHOR]}", "roleId": f"{ORG}--mgr", "scope": {"kind": "org", "id": ORG}, "start": now})
    put("functional_roles", f"{ORG}--rev", {"orgId": ORG, "key": "rev", "name": "rev", "permissions": ["view", "review", "approve"], "version": 1})
    for e in (REVIEWER, APPROVER):
        put("memberships", f"{ORG}--{UID[e]}", {"uid": UID[e], "orgId": ORG, "type": "employee", "status": "active", "start": now})
        put("role_grants", f"{RUN}-g-{UID[e][:6]}", {"uid": UID[e], "orgId": ORG, "membershipId": f"{ORG}--{UID[e]}", "roleId": f"{ORG}--rev",
                                                     "scope": {"kind": "org", "id": ORG}, "start": now})
    put("assets", A1, {"assetName": f"Made-up PV block {RUN}", "domain": ORG, "ownerOrg": ORG, "industry": "Renewable energy", "assetType": "solar"})
    people = {UID[AUTHOR]: {"role": "owner"}, UID[REVIEWER]: {"role": "viewer", "readonly": True}, UID[APPROVER]: {"role": "viewer", "readonly": True}}
    put("projects", P, {"name": f"Made-up survey {RUN}", "domain": ORG, "ownerOrg": ORG, "assetId": A1, "inspectionDate": "2026-06-16", "people": people})
    put("projects", PC, {"name": f"Made-up classic {RUN}", "domain": ORG, "ownerOrg": ORG, "assetId": A1, "inspectionDate": "2026-06-16", "people": people})
    put("project-daily-report-template", f"{RUN}-ct", {"projectId": PC, "title": "Old HTML", "htmlContent": "<p>{{ report_number }}</p>"})
    put("project-daily-reports", f"{RUN}-old4", {"projectId": PC, "reportNumber": 4, "reportDate": "15-Jun-2026", "isApproved": True,
                                                 "reportLocation": {"pdf": "reports/daily-reports/made-up.pdf"}})
    for fid, cls, sev, lab, at in [("hot", "Hotspot", 3, "Severe", f"{TODAY}T00:05:00.000Z"), ("soil", "Soiling", 1, "Minor", f"{TODAY}T00:10:00.000Z")]:
        put("findings", f"{RUN}-{fid}", {"projectId": P, "assetId": A1, "domain": ORG, "imageId": f"{RUN}-img-{fid}", "defectClass": cls, "severity": sev,
                                         "severityLabel": lab, "status": "open", "createdAt": {"$time": at}})
    put("findings", f"{RUN}-other", {"projectId": PC, "assetId": A1, "domain": ORG, "defectClass": "Crack", "severity": 2, "createdAt": now})
    time.sleep(5)

    print("Which way")
    s, v = api(AUTHOR, "GET", f"/v1/inspections/{P}/daily")
    check(f"a new inspection: the report engine, the Daily starter ({s} {v.get('engine')} {v.get('template', {}).get('title')})",
          s == 200 and v["engine"] == "html" and v["template"]["because"] == "starter" and v["mayWrite"])
    s, c = api(AUTHOR, "GET", f"/v1/inspections/{PC}/daily")
    s, n5 = api(AUTHOR, "POST", f"/v1/inspections/{PC}/daily", {})
    check(f"one with reports from before: numbered after them ({n5.get('number')})", s == 200 and n5.get("number") == 5)

    print("Made")
    s, r1 = api(AUTHOR, "POST", f"/v1/inspections/{P}/daily", {})
    rid = r1.get("id")
    s, g = api(AUTHOR, "GET", D(rid))
    check(f"No 1, today, a draft ({s} {g.get('report', {}).get('number')} {g.get('report', {}).get('date')})",
          s == 200 and g["report"]["number"] == 1 and g["report"]["date"] == TODAY and g["report"]["stage"] == "draft" and g["may"]["edit"])
    check(f"the findings made today, to mark ({[x['ref'] for x in g['findingsOfDay']]})", len(g["findingsOfDay"]) == 2 and g["findingsLink"].endswith(f"review?day={TODAY}"))
    check("the team to choose the reviewer and approver from", {m["uid"] for m in g["team"]} >= set(UID.values()))

    print("The form, checked")
    bad = [("date", {"date": "2999-01-01"}), ("reviewer", {"reviewer": "not-on-team"}), ("hours", {"crew": [{"name": "X", "hours": 30}]}),
           ("finding", {"attention": [{"findingId": f"{RUN}-other", "note": "x"}]})]
    codes = {k: api(AUTHOR, "PUT", D(rid), b)[0] for k, b in bad}
    check(f"refused: a day not begun, a reviewer not on the team, hours over 24, another inspection's finding ({codes})", set(codes.values()) == {400})
    form = {"workPermitNo": f"PTW-{RUN}", "dailyProgressAchieved": "Flew strings 1-12", "weatherConditions": "Dry",
            "crew": [{"name": "Made-up Pilot", "company": "Made-up Co", "role": "Pilot", "hours": 8}], "timeLogs": [{"time": "08:00", "description": "Toolbox talk"}],
            "attention": [{"findingId": f"{RUN}-hot", "note": "Isolate the string first"}], "extra": {"nothing": "dropped"}}
    s, _ = api(AUTHOR, "PUT", D(rid), form)
    check(f"saved ({s})", s == 200)
    s, pv = api(AUTHOR, "POST", f"{D(rid)}/preview", {"format": "html"})
    h = pv.get("html", "")
    check("drawn by the daily template, marked DRAFT", "DAILY REPORT No 1" in h and f"PTW-{RUN}" in h and "Isolate the string first" in h and "DRAFT" in h)
    s, _ = api(AUTHOR, "POST", f"{D(rid)}/submit")
    check(f"not sent for review without a reviewer and an approver ({s})", s == 400)
    api(AUTHOR, "PUT", D(rid), {"reviewer": UID[REVIEWER], "approver": UID[APPROVER]})

    print("The flow")
    s, _ = api(AUTHOR, "POST", f"{D(rid)}/submit")
    check(f"sent for review; the reviewer told ({s}, {mails(REVIEWER)[:1]})", s == 200 and any("review" in m.lower() for m in mails(REVIEWER)) or (s == 200 and mails(REVIEWER)))
    check(f"unchangeable in review ({api(AUTHOR, 'PUT', D(rid), {'weatherConditions': 'Wet'})[0]})", api(AUTHOR, "PUT", D(rid), {"weatherConditions": "Wet"})[0] == 409)
    s1 = api(AUTHOR, "PATCH", f"/v1/inspections/{P}/daily-reports/{rid}", {"weatherConditions": "Wet", "isApproved": True})[0]
    s2 = api(AUTHOR, "PATCH", f"/v1/inspections/{P}/daily-reports/{rid}", {"non_member_emails": ["someone@example.org"]})[0]
    check(f"the old route: not its content ({s1}), only who it is sent to ({s2})", s1 == 409 and s2 == 200)
    s3 = api(APPROVER, "POST", f"{D(rid)}/review")[0]
    s4 = api(APPROVER, "POST", f"{D(rid)}/approve")[0]
    check(f"only its reviewer reviews ({s3}); not approved before it is reviewed ({s4})", s3 == 403 and s4 == 403)
    s, _ = api(REVIEWER, "POST", f"{D(rid)}/review")
    check(f"reviewed; the approver told ({s}, {len(mails(APPROVER))})", s == 200 and len(mails(APPROVER)) >= 1)
    s, _ = api(APPROVER, "POST", f"{D(rid)}/send-back", {"comment": ""})
    check(f"sent back only with why ({s})", s == 400)
    s, _ = api(APPROVER, "POST", f"{D(rid)}/send-back", {"comment": "Add the near miss at 14:00"})
    s5, g = api(AUTHOR, "GET", D(rid))
    check(f"sent back by the approver: a draft again, with why; the author told ({s})",
          s == 200 and g["report"]["stage"] == "draft" and g["report"]["status"] == "Sent back" and g["report"]["returned"]["comment"] == "Add the near miss at 14:00"
          and g["report"]["returned"]["as"] == "approver" and len(mails(AUTHOR)) >= 1)
    api(AUTHOR, "PUT", D(rid), {"nearMisses": "14:00 a dropped battery"})
    api(AUTHOR, "POST", f"{D(rid)}/submit"); api(REVIEWER, "POST", f"{D(rid)}/review")
    s, ap = api(APPROVER, "POST", f"{D(rid)}/approve")
    check(f"approved by its approver: issued with a code ({s} {ap.get('verifyCode')})", s == 200 and ap.get("verifyCode") and ap.get("pdf"))
    made_pdfs.append(ap.get("pdf"))
    pdf = s3_get(ap["pdf"]) if ap.get("pdf") else b""
    tx = pdf_text(pdf) if pdf else ""
    check("the PDF: the report as approved, its code, no DRAFT", "DAILY REPORT No 1" in tx and "14:00 a dropped battery" in tx and ap["verifyCode"] in tx.replace("\n", "") and "DRAFT" not in tx)
    s, vf = api(AUTHOR, "GET", f"/v1/verify/{ap['verifyCode']}")
    check(f"the verify page knows it ({s} {vf.get('title')})", s == 200 and vf.get("title", "").startswith("Daily report No 1") and vf.get("sha256"))
    check(f"emailed with the PDF ({len(mails(AUTHOR))})", any("Daily progress report" in (m or "") for m in mails(AUTHOR)))
    s6 = api(AUTHOR, "PUT", D(rid), {"weatherConditions": "Changed"})[0]
    s7 = api(APPROVER, "POST", f"{D(rid)}/send-back", {"comment": "late"})[0]
    s8 = api(AUTHOR, "DELETE", f"/v1/inspections/{P}/daily-reports/{rid}")[0]
    check(f"approved: no changes ({s6}), not sent back ({s7}), not deleted ({s8})", s6 == 409 and s7 == 403 and s8 == 409)
    put("findings", f"{RUN}-late", {"projectId": P, "assetId": A1, "domain": ORG, "defectClass": "Crack", "severity": 2, "severityLabel": "Moderate",
                                    "createdAt": {"$time": f"{TODAY}T00:30:00.000Z"}})
    db.execute("update records set data = jsonb_set(data, '{name}', '\"Renamed later\"') where kind = 'projects' and id = %s", (P,))
    time.sleep(2)
    s, pv = api(AUTHOR, "POST", f"{D(rid)}/preview", {"format": "html"})
    h = pv.get("html", "")
    check("fixed: later findings and changes don't show", "Crack" not in h and "Renamed later" not in h and "2 findings recorded this day" in re.sub(r"<[^>]+>", "", h))

    print("The next one")
    s, r2 = api(AUTHOR, "POST", f"/v1/inspections/{P}/daily", {"copyCrew": True})
    s, g2 = api(AUTHOR, "GET", D(r2["id"]))
    check(f"No 2: the last one's details and crew carried over ({g2['report'].get('workPermitNo')})",
          g2["report"]["number"] == 2 and g2["report"]["workPermitNo"] == f"PTW-{RUN}" and g2["report"]["crew"][0]["name"] == "Made-up Pilot"
          and g2["report"]["reviewer"] == UID[REVIEWER] and not g2["report"].get("nearMisses"))
    s, ov = api(REVIEWER, "GET", f"/v1/inspections/{P}/daily")
    check(f"a reviewer sees the reports named to them ({[x['number'] for x in ov.get('reports', [])]})", [x["number"] for x in ov["reports"]] == [2, 1] and not ov["mayWrite"])

    print("In the browser")
    with sync_playwright() as p:
        b = p.chromium.launch()
        ctx, page, errors = open_signed_in(b, AUTHOR, wait_ms=2500, viewport={"width": 1500, "height": 1000})
        try:
            page.goto(f"{APP}/dashboard/projects/{P}/daily-reports", wait_until="load")
            page.wait_for_selector("[data-part=daily-list] [data-daily]", timeout=40000)
            rows = page.locator("[data-part=daily-list] [data-daily]")
            check(f"the tab's list: newest first, statuses ({rows.count()})", rows.count() == 2 and "approved" in rows.nth(1).inner_text().lower() and "draft" in rows.nth(0).inner_text().lower())
            check("the daily template shown", "Daily report" in page.locator("[data-part=inspection-template]").inner_text())
            page.screenshot(path="/out/daily_tab.png")
            rows.nth(0).locator("[data-act=open-daily]").click()
            page.wait_for_selector("[data-field=weatherConditions]", timeout=30000)
            page.fill("[data-field=weatherConditions]", "Windy in the afternoon")
            page.wait_for_timeout(2500)
            check("typed: saved", api(AUTHOR, "GET", D(r2["id"]))[1]["report"].get("weatherConditions") == "Windy in the afternoon")
            page.locator("[role=tab]:has-text('Findings')").click(); page.wait_for_timeout(400)
            page.locator(f"[data-finding] input[type=checkbox]").first.check()
            page.locator("[data-field=attention-note]").fill("Check before tomorrow")
            page.wait_for_timeout(2500)
            att = api(AUTHOR, "GET", D(r2["id"]))[1]["report"].get("attention")
            check(f"a finding marked, with a note ({att})", att and att[0]["note"] == "Check before tomorrow")
            page.wait_for_selector("[data-part=daily-pdf]", timeout=60000)
            page.screenshot(path="/out/daily_page.png")
            page.locator("[data-act=submit]").click(); page.wait_for_timeout(2500)
            check("sent for review from the page", "sent for review" in page.locator("[data-part=daily-status]").inner_text().lower())
            page.goto(f"{APP}/dashboard/projects/{P}/review?day={TODAY}", wait_until="load")
            page.wait_for_timeout(6000)
            check("Review: filtered to the findings of the day", page.locator(f"text=Findings of {TODAY}").count() >= 1)
            page.screenshot(path="/out/daily_review_day.png")
            check(f"no page errors ({errors[:2]})", not errors)
        finally:
            ctx.close(); b.close()
    s, _ = api(AUTHOR, "DELETE", f"/v1/inspections/{P}/daily-reports/{r2['id']}")
    check(f"a draft sent for review isn't deleted ({s})", s == 409)
finally:
    for path in made_pdfs:
        try:
            s3_delete(path)
        except Exception:
            pass
    db.execute("delete from records where kind = 'mail' and data::text like %s", (f"%{RUN}%",))
    db.execute("delete from records where kind like 'project-%%' and data->>'projectId' in (%s, %s)", (P, PC))
    db.execute("delete from records where id like %s", (f"{RUN}%",))
    db.execute("delete from records where kind in ('role_grants', 'memberships', 'functional_roles') and data->>'orgId' = %s", (ORG,))

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
