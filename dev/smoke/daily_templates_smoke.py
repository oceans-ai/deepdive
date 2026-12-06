"""Daily report templates on the report engine (the reports plan, R6a: reports/fields.ts day.* and the daily collections,
starters.ts DAILY, template.ts extraFields, api/daily-context.ts), on the dev stack, with a made-up organisation,
inspection, findings and daily report:

  - the catalogue: the day's fields and lists, for daily templates only;
  - the Daily starter, from the daily template used so far; an inspection without daily templates of its own uses it;
  - made-up previews: the day, time log, crew and hours, safety, the day's findings counted with a link and QR code,
    those marked for immediate attention;
  - an inspection's daily report filled in: the findings made that day only, counted by class and severity, the
    link to them, the marked ones with their notes and links, who wrote, reviewed and approved it;
  - extra fields defined on a daily template: kept, checked (keys, choices), shown with their kinds; a site's version
    has its own;
  - in Admin › Report templates: the daily kind, the starter, the editor's Form fields tab and the day's placeholders.

Made-up records; removes them.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 requests boto3 'psycopg[binary]==3.2.3' pypdf==5.1.0 && python /smoke/daily_templates_smoke.py"
"""
import json, re, sys, time
sys.path.insert(0, "/smoke")
import psycopg, requests
from playwright.sync_api import sync_playwright
from stack import open_signed_in

KC, API, APP = "http://localhost:8180/realms/deepdive", "http://localhost:5014", "http://localhost:4200"
PG = "postgresql://deepdive:local-dev-password@localhost:5434/deepdive"
AO = ("tester@example.com", "6xe9MyB81TGS9tHNhrka8941qKy2")  # gitleaks:allow (demo id)
RUN = f"dt{int(time.time()) % 100000}"
ORG, A1, P = f"{RUN}.example", f"{RUN}-asset", f"{RUN}-insp"
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}")


tok = requests.post(f"{KC}/protocol/openid-connect/token", data={"grant_type": "password", "client_id": "deepdive-app", "username": AO[0],
                                                                "password": "local-dev-password"}, timeout=30).json()["access_token"]
api = lambda method, path, body=None: requests.request(method, f"{API}{path}", json=body, headers={"Authorization": f"Bearer {tok}"}, timeout=300)
db = psycopg.connect(PG, autocommit=True)
put = lambda kind, id, data: db.execute("insert into records (kind, id, data) values (%s, %s, %s) on conflict (kind, id) do update set data = excluded.data",
                                        (kind, id, json.dumps(data)))
now = {"$time": time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime(time.time() - 60))}
text_of = lambda h: re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", h))
try:
    put("organisations", ORG, {"name": f"Daily org {RUN}", "accessModel": "grants", "kind": "enterprise", "memberIds": [], "roles": {}})
    put("functional_roles", f"{ORG}--mgr", {"orgId": ORG, "key": "mgr", "name": "mgr", "permissions": ["view", "contribute", "review", "approve"], "version": 1})
    put("memberships", f"{ORG}--{AO[1]}", {"uid": AO[1], "orgId": ORG, "type": "employee", "status": "active", "start": now})
    put("role_grants", f"{RUN}-g", {"uid": AO[1], "orgId": ORG, "membershipId": f"{ORG}--{AO[1]}", "roleId": f"{ORG}--mgr", "scope": {"kind": "org", "id": ORG}, "start": now})
    put("assets", A1, {"assetName": f"Made-up PV block {RUN}", "domain": ORG, "ownerOrg": ORG, "industry": "Renewable energy", "assetType": "solar"})
    put("projects", P, {"name": "Made-up survey", "domain": ORG, "ownerOrg": ORG, "assetId": A1, "inspectionDate": "2026-06-16", "people": {AO[1]: {"role": "owner"}}})
    F = [("hot", "Hotspot", 3, "Severe", "2026-06-17T09:00:00.000Z"), ("hot2", "Hotspot", 3, "Severe", "2026-06-17T11:00:00.000Z"),
         ("soil", "Soiling", 1, "Minor", "2026-06-17T15:00:00.000Z"), ("old", "Crack", 2, "Moderate", "2026-06-16T10:00:00.000Z")]
    for fid, cls, sev, lab, at in F:
        put("findings", f"{RUN}-{fid}", {"projectId": P, "assetId": A1, "domain": ORG, "imageId": f"{RUN}-img-{fid}", "defectClass": cls, "severity": sev,
                                         "severityLabel": lab, "status": "open", "createdAt": {"$time": at}})
    put("project-daily-reports", f"{RUN}-d1", {
        "projectId": P, "reportNumber": 3, "reportDate": "17-Jun-2026", "projectDescription": "Made-up drone survey", "workPermitNo": "PTW-77",
        "workSite": "North field", "location": "Strings 1-12", "personnelName": "Made-up Lead", "personnelCompany": "Made-up Co", "position": "Lead",
        "weatherConditions": "Dry\n\nLight wind", "dailyProgressAchieved": "Flew strings 1-12", "next24HourPlanning": "Strings 13-24",
        "safetyIncidents": "None", "nearMisses": "One: a dropped battery", "safetyNotes": "", "comments": "",
        "timeLogs": [{"time": "08:00", "description": "Toolbox talk", "comment": ""}],
        "crew": [{"name": "Made-up Pilot", "company": "Made-up Co", "role": "Pilot", "hours": 8}, {"name": "Made-up Escort", "company": "Client", "role": "Escort", "hours": 5.5}],
        "attention": [{"findingId": f"{RUN}-hot", "note": "Isolate the string first"}],
        "createdBy": AO[1], "reviewer": AO[1], "approver": AO[1], "sendForReview": True, "extra": {"permitHolder": "Made-up Holder", "gasTest": True}})
    time.sleep(5)

    print("The catalogue")
    cat = api("GET", "/v1/templates/catalogue").json()
    day = [f for f in cat["fields"] if f["level"] == "day"]
    cols = {c["key"]: c for c in cat["collections"]}
    check(f"the day's fields, for daily templates ({len(day)})", len(day) > 25 and all(f.get("kinds") == ["daily"] for f in day))
    check("the day's lists, for daily templates", all(cols.get(k, {}).get("kinds") == ["daily"] for k in ("timeLog", "crew", "dayFindings", "attention"))
          and "kinds" not in cols["findings"])

    print("The Daily starter")
    st = {s["key"]: s for s in api("GET", "/v1/templates/starters").json()}
    check("a Daily report starter, of the daily kind", st.get("daily", {}).get("template", {}).get("kind") == "daily")
    g = api("GET", f"/v1/inspections/{P}/template?kind=daily").json()
    check(f"an inspection without daily templates uses it ({g.get('starter')}, {g.get('because')})", g.get("starter") == "daily" and g.get("because") == "starter")
    r = api("POST", "/v1/templates/render", {"starter": "daily", "format": "html"})
    t = text_of(r.json().get("html", ""))
    check(f"made-up preview: the day ({r.status_code})", r.status_code == 200 and "DAILY REPORT No 7" in t and "Strings 13–24" in t and "PTW-0412" in t)
    check("time log, crew, total hours", "Toolbox talk, permit signed" in t and "Robin Ellis" in t and "Total hours: 24" in t)
    check("the day's findings counted, with where they are", "Hot spot (cell)" in t and "They are on deepdive" in t and "review/sample?day=2026-06-17" in t)
    check("marked for immediate attention: listed with a link", "Needing immediate attention" in t and "isolate the string" in t and ">Open<" in r.json()["html"])
    check("no unknown placeholders", not api("POST", "/v1/templates/render", {"starter": "daily", "format": "check"}).json().get("unknown"))

    print("An inspection's daily report")
    r = api("POST", "/v1/templates/render", {"inspectionId": P, "kind": "daily", "format": "html", "dailyReportId": f"{RUN}-d1"})
    h = r.json().get("html", ""); t = text_of(h)
    check(f"its form ({r.status_code})", r.status_code == 200 and "DAILY REPORT No 3" in t and "PTW-77" in t and "Flew strings 1-12" in t and "Made-up Lead" in t)
    check("paragraphs kept", "<p>Dry</p><p>Light wind</p>" in h)
    check("crew hours summed (13.5)", "Total hours: 13.5" in t)
    check(f"only the findings made that day, by class and severity", re.search(r"Hotspot Severe 2", t) and re.search(r"Soiling Minor 1", t) and "Crack" not in t.split("Findings recorded this day")[1])
    check("3 findings recorded, with the link to them for that day", "3 findings recorded this day" in t and f"/dashboard/projects/{P}/review?day=2026-06-17" in h)
    check("the one marked, its note and link", "Isolate the string first" in t and f"finding={RUN}-hot" in h)
    wb = re.search(r"Written by (.{0,40}?) Status", t)
    check(f"who wrote it ({wb.group(1) if wb else None}); sent for review", "Sent for review" in t and wb and wb.group(1).strip())

    print("Extra fields")
    r = api("POST", "/v1/orgs/example.com/templates", {"starter": "daily", "title": f"{RUN} daily"})
    tid = r.json().get("id")
    full = api("GET", f"/v1/templates/{tid}").json()["draft"]
    full["extraFields"] = [{"key": "permitHolder", "label": "Permit holder", "type": "text"}, {"key": "gasTest", "label": "Gas test done", "type": "yesno"},
                           {"key": "windSpeed", "label": "Wind speed (m/s)", "type": "number"}, {"key": "shift", "label": "Shift", "type": "choice", "options": ["Day", "Night"]}]
    full["body"].append({"id": "x1", "type": "fields", "columns": 2, "rows": [{"label": "Permit holder", "field": "day.extra.permitHolder"},
                         {"label": "Gas test", "field": "day.extra.gasTest"}, {"label": "Wind", "field": "day.extra.windSpeed"}, {"label": "Shift", "field": "day.extra.shift"}]})
    r = api("PUT", f"/v1/templates/{tid}", {"template": full})
    saved = api("GET", f"/v1/templates/{tid}").json()["draft"]
    check(f"kept ({r.status_code})", r.status_code == 200 and [x["key"] for x in saved.get("extraFields", [])] == ["permitHolder", "gasTest", "windSpeed", "shift"])
    bad = json.loads(json.dumps(full)); bad["extraFields"].append({"key": "2bad key", "label": "x"})
    s1 = api("PUT", f"/v1/templates/{tid}", {"template": bad}).status_code
    bad = json.loads(json.dumps(full)); bad["extraFields"].append({"key": "pick", "label": "Pick", "type": "choice"})
    s2 = api("PUT", f"/v1/templates/{tid}", {"template": bad}).status_code
    bad = json.loads(json.dumps(full)); bad["extraFields"].append({"key": "shift", "label": "Again"})
    s3 = api("PUT", f"/v1/templates/{tid}", {"template": bad}).status_code
    check(f"checked: a bad key, a choice without choices, a key twice ({s1}, {s2}, {s3})", (s1, s2, s3) == (400, 400, 400))
    r = api("POST", "/v1/templates/render", {"templateId": tid, "which": "draft", "format": "html"})
    t = text_of(r.json().get("html", ""))
    check("made-up values in previews", "(Permit holder)" in t and "Yes" in t and "Day" in t)
    r = api("POST", "/v1/templates/render", {"templateId": tid, "which": "draft", "inspectionId": P, "format": "html", "dailyReportId": f"{RUN}-d1"})
    t = text_of(r.json().get("html", ""))
    check("filled from the daily report, by kind (text, yes/no; a number not given left out)",
          "Made-up Holder" in t and re.search(r"Gas test Yes", t) and "(Permit holder)" not in t and not re.search(r"Wind \d", t))
    insp_kind = api("POST", "/v1/orgs/example.com/templates", {"starter": "standard", "title": f"{RUN} insp"}).json()["id"]
    ii = api("GET", f"/v1/templates/{insp_kind}").json()["draft"]; ii["extraFields"] = [{"key": "a", "label": "A"}]
    api("PUT", f"/v1/templates/{insp_kind}", {"template": ii})
    check("an inspection template has no extra fields", "extraFields" not in api("GET", f"/v1/templates/{insp_kind}").json()["draft"])

    print("In Admin › Report templates")
    with sync_playwright() as p:
        b = p.chromium.launch()
        ctx, page, errors = open_signed_in(b, AO[0], wait_ms=2500, viewport={"width": 1500, "height": 1000})
        try:
            mine = api("POST", "/v1/orgs/example.com/templates", {"starter": "daily", "title": f"{RUN} daily ex"}).json()["id"]
            page.goto(f"{APP}/dashboard/admin/templates", wait_until="load")
            page.wait_for_selector("[data-part=kind]", timeout=30000)
            page.locator("[data-kind=daily]").click(); page.wait_for_timeout(800)
            check("Daily reports: the Daily starter and the organisation's daily templates only",
                  page.locator("[data-starter=daily]").count() == 1 and page.locator("[data-starter=standard]").count() == 0
                  and page.locator(f"[data-template='{RUN} daily ex']").count() == 1)
            page.screenshot(path="/out/daily_templates_admin.png")
            page.locator("[data-kind=inspection]").click(); page.wait_for_timeout(500)
            check("Inspection reports: not the daily ones", page.locator("[data-starter=daily]").count() == 0 and page.locator(f"[data-template='{RUN} daily ex']").count() == 0)
            page.goto(f"{APP}/dashboard/templates/{mine}/edit", wait_until="load")
            page.wait_for_selector("[role=tab]:has-text('Fields')", timeout=30000)
            page.locator("[role=tab]:has-text('Placeholders')").click(); page.wait_for_timeout(300)
            check("the day's placeholders first", page.locator(".te__pane h4").first.inner_text().strip().lower().startswith("the day"))
            page.locator("[role=tab]:has-text('Fields')").click(); page.wait_for_timeout(300)
            page.locator("[data-act=add-extra]").click()
            page.locator("[data-prop=extra-label]").last.fill("Permit holder name")
            page.locator("[data-prop=extra-type]").last.select_option("long")
            page.wait_for_timeout(300)
            check("a field added: its key from its label", page.locator("[data-extra=permitHolderName]").count() == 1)
            page.screenshot(path="/out/daily_form_fields.png")
            page.locator("[role=tab]:has-text('Placeholders')").click(); page.wait_for_timeout(300)
            check("offered as a placeholder", page.locator("[data-placeholder='day.extra.permitHolderName']").count() == 1)
            page.locator("[data-act=save]").click(); page.wait_for_timeout(1500)
            x = api("GET", f"/v1/templates/{mine}").json()["draft"].get("extraFields", [])
            check(f"saved ({x})", x == [{"key": "permitHolderName", "label": "Permit holder name", "type": "long"}])
            check(f"no page errors ({errors[:2]})", not errors)
        finally:
            ctx.close(); b.close()
finally:
    ids = [r[0] for r in db.execute("select id from records where kind = 'html_templates' and (data->>'title' like %s or data->>'orgId' = %s)", (f"{RUN}%", ORG)).fetchall()]
    db.execute("delete from records where kind = 'html_template_versions' and data->>'templateId' = any(%s)", (ids,))
    db.execute("delete from records where kind = 'html_templates' and id = any(%s)", (ids,))
    db.execute("delete from records where id like %s", (f"{RUN}%",))
    db.execute("delete from records where kind in ('role_grants', 'memberships', 'functional_roles') and data->>'orgId' = %s", (ORG,))

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
