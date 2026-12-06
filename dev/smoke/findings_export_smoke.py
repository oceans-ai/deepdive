"""Findings to Excel or CSV, with the columns one chooses (functions/src/api/findings-export.ts,
reports/findings-export-dialog.component.ts), on the dev stack, with a made-up organisation, asset and two inspections:

  - the columns offered: the finding's own, where it is (asset tags, module names), its defect class and standards,
    the change since the previous sealed inspection, and the results the findings hold, found in them (thermal values,
    and a made-up kind of test result no column was written for);
  - the rows in the order chosen, numbered as the reports number them, narrowed by severity and method; a removed
    finding left out; no columns refused; someone without access to the inspection refused;
  - in the browser: Export findings on the Reports page, columns chosen and dragged into order, an Excel file (its
    headers in that order, links as links, an About sheet) and a CSV (UTF-8 with a BOM, a note that looks like a
    formula kept as text); the choice remembered.

Made-up records; removes them.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 requests boto3 'psycopg[binary]==3.2.3' openpyxl==3.1.5 && python /smoke/findings_export_smoke.py"
"""
import csv, io, json, sys, time
sys.path.insert(0, "/smoke")
import openpyxl, psycopg, requests
from playwright.sync_api import sync_playwright
from stack import open_signed_in

KC, API, APP = "http://localhost:8180/realms/deepdive", "http://localhost:5014", "http://localhost:4200"
PG = "postgresql://deepdive:local-dev-password@localhost:5434/deepdive"
PEOPLE = {"ao": ("tester@example.com", "6xe9MyB81TGS9tHNhrka8941qKy2"), "out": ("client@client.example", "4XMUzLzExLLxpmra3pj0MmtjQOyD")}  # gitleaks:allow (demo ids)
RUN = f"fx{int(time.time()) % 100000}"
ORG, A1, P1, P2 = f"{RUN}.example", f"{RUN}-asset", f"{RUN}-2025", f"{RUN}-2026"
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}")


tok = {w: requests.post(f"{KC}/protocol/openid-connect/token", data={"grant_type": "password", "client_id": "deepdive-app", "username": e,
                                                                     "password": "local-dev-password"}, timeout=30).json()["access_token"] for w, (e, _) in PEOPLE.items()}
def api(who, method, path, body=None):
    r = requests.request(method, f"{API}{path}", json=body, headers={"Authorization": f"Bearer {tok[who]}"}, timeout=300)
    try:
        return r.status_code, r.json()
    except Exception:
        return r.status_code, {}
db = psycopg.connect(PG, autocommit=True)
put = lambda kind, id, data: db.execute("insert into records (kind, id, data) values (%s, %s, %s) on conflict (kind, id) do update set data = excluded.data",
                                        (kind, id, json.dumps(data)))
now = {"$time": time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime(time.time() - 60))}
uid = PEOPLE["ao"][1]
try:
    put("organisations", ORG, {"name": f"Export org {RUN}", "accessModel": "grants", "kind": "enterprise", "memberIds": [], "roles": {}})
    put("functional_roles", f"{ORG}--mgr", {"orgId": ORG, "key": "mgr", "name": "mgr", "permissions": ["view", "contribute", "review", "approve"], "version": 1})
    put("memberships", f"{ORG}--{uid}", {"uid": uid, "orgId": ORG, "type": "employee", "status": "active", "start": now})
    put("role_grants", f"{RUN}-g", {"uid": uid, "orgId": ORG, "membershipId": f"{ORG}--{uid}", "roleId": f"{ORG}--mgr", "scope": {"kind": "org", "id": ORG}, "start": now})
    put("sites", f"{RUN}-site", {"name": f"Made-up site {RUN}", "domain": ORG})
    put("assets", A1, {"assetName": f"Made-up PV block {RUN}", "domain": ORG, "ownerOrg": ORG, "siteId": f"{RUN}-site", "assetType": "solar"})
    put("asset_profiles", f"{RUN}-prof", {"domain": ORG, "key": "pv", "title": "Made-up PV", "status": "active", "version": 1,
                                          "references": [{"code": "IEC TS 62446-3"}], "defectClasses": [{"key": "hot-spot", "name": "Hot spot (cell)"}]})
    put("projects", P1, {"name": "Survey 2025", "domain": ORG, "ownerOrg": ORG, "assetId": A1, "inspectionDate": "2025-06-20",
                         "people": {uid: {"role": "owner"}}, "sealed": {"revision": 1, "at": {"$time": "2025-07-01T00:00:00.000Z"}}})
    put("projects", P2, {"name": "Survey 2026", "domain": ORG, "ownerOrg": ORG, "assetId": A1, "inspectionDate": "2026-06-16",
                         "people": {uid: {"role": "owner"}}, "profile": {"id": f"{RUN}-prof", "key": "pv", "title": "Made-up PV"}})
    put("tags", f"{RUN}-classes", {"projectId": P2, "tags": [{"tag": "Hotspot", "profileClassKey": "hot-spot", "description": "A made-up hot cell description."}]})
    put("asset_tags", f"{RUN}-tag-a", {"name": "Table 7", "code": "T7", "assetId": A1, "domain": ORG})
    put("images", f"{RUN}-img", {"projectId": P2, "assetId": A1, "domain": ORG, "fileName": "MADEUP_0001_T.JPG",
                                 "metaData": {"GPSLatitude": "10 deg 30' 0.00\" S", "GPSLongitude": "20 deg 15' 0.00\" E", "DateTimeOriginal": "2026:06:16 10:10:10"}})
    names = {"A": "PDT 1", "B": "", "C": "", "D": "", "E": "T7", "F": "M12", "G": ""}
    F = [  # id, project, class, severity, label, created, extra
        ("old-hot", P1, "Hotspot", 1, "Minor", "2025-06-20", {}),
        ("hot", P2, "Hotspot", 3, "Severe", "2026-06-10", {"method": "thermal", "standardClassKey": "hot-spot", "thermal": {"max": 61.5, "deltaT": 18.2},
                                                          "module": {"id": "T7-M12", "names": names}, "note": "=HYPERLINK(\"http://example.com\")"}),
        ("crack", P2, "Crack", 2, "Moderate", "2026-06-11", {"method": "visual", "pullTest": {"forceKn": 4.2, "result": "pass"}}),
        ("minor", P2, "Soiling", 1, "Minor", "2026-06-12", {"method": "visual"}),
        ("gone", P2, "Crack", 2, "Moderate", "2026-06-13", {"status": "rejected"}),
    ]
    for fid, pid, cls, sev, lab, day, extra in F:
        put("findings", f"{RUN}-{fid}", {"projectId": pid, "assetId": A1, "domain": ORG, "imageId": f"{RUN}-img", "defectClass": cls, "severity": sev,
                                         "severityLabel": lab, "status": "open", "assetTagIds": [f"{RUN}-tag-a"], "reviewStatus": "reviewed",
                                         "createdAt": {"$time": f"{day}T00:00:00.000Z"}, **extra})
    time.sleep(6)
    # the module as the plant-module job would set it from a plant layout (there is none here: it clears it on creation)
    db.execute("update records set data = jsonb_set(data, '{module}', %s::jsonb) where kind = 'findings' and id = %s",
               (json.dumps({"id": "T7-M12", "names": names}), f"{RUN}-hot"))
    time.sleep(2)

    print("The columns offered")
    s, c = api("ao", "GET", f"/v1/inspections/{P2}/findings-export/columns")
    cols = {x["key"]: x for x in c.get("columns", [])}
    check(f"listed for the inspection ({s}, {c.get('count')} findings, the rejected one left out)", s == 200 and c["count"] == 3)
    check("the finding's own, where it is, its class and standards, the comparison",
          all(k in cols for k in ["ref", "severityLabel", "location", "tagCodes", "names.A", "names.F", "image", "latitude", "classDescription",
                                  "standardClass", "standards", "change", "previousSeverity"]))
    check("thermal values offered, labelled", cols.get("thermal.deltaT", {}).get("label") == "ΔT (K)" and cols["thermal.deltaT"]["group"] == "Thermal")
    check(f"a kind of result no column was written for, found in the findings ({cols.get('pullTest.forceKn')})",
          cols.get("pullTest.forceKn", {}).get("group") == "Pull Test" and cols["pullTest.forceKn"]["type"] == "number" and "pullTest.result" in cols)

    print("The rows, in the order chosen")
    want = ["severityLabel", "ref", "class", "names.F", "thermal.deltaT", "pullTest.forceKn", "change", "previousSeverity", "standards",
            "classDescription", "standardClass", "latitude", "longitude", "imageTaken", "found", "note", "link", "gone.column"]
    s, t = api("ao", "POST", f"/v1/inspections/{P2}/findings-export", {"columns": want})
    keys = [x["key"] for x in t.get("columns", [])]
    rows = {r[1]: dict(zip(keys, r)) for r in t.get("rows", [])}
    check(f"columns in the order chosen ({s})", s == 200 and keys == want)
    check(f"numbered as the reports number them, oldest first ({sorted(rows)})", sorted(rows) == ["F-001", "F-002", "F-003"]
          and rows["F-001"]["class"] == "Hotspot" and rows["F-002"]["class"] == "Crack")
    h = rows.get("F-001", {})
    check(f"the hot spot: module, ΔT, worse than before ({h.get('names.F')}, {h.get('thermal.deltaT')}, {h.get('change')}, {h.get('previousSeverity')})",
          h.get("names.F") == "M12" and h.get("thermal.deltaT") == 18.2 and h.get("change", "").lower().startswith("worse")
          and h.get("previousSeverity") == "Minor")
    check(f"its class and standards ({h.get('classDescription')!r}, {h.get('standardClass')!r}, {h.get('standards')!r})",
          h.get("classDescription") == "A made-up hot cell description." and h.get("standardClass") == "Hot spot (cell)"
          and h.get("standards") == "informed by IEC TS 62446-3")
    check(f"the image's position in decimal degrees, its time ({h.get('latitude')}, {h.get('longitude')}, {h.get('imageTaken')})",
          h.get("latitude") == -10.5 and h.get("longitude") == 20.25 and h.get("imageTaken") == "2026-06-16 10:10:10")
    check(f"dates and links ({h.get('found')}, {str(h.get('link'))[:60]}…)", h.get("found") == "2026-06-10"
          and f"/dashboard/projects/{P2}/review?item={RUN}-img&finding={RUN}-hot" in (h.get("link") or ""))
    check("the test result in its column", rows.get("F-002", {}).get("pullTest.forceKn") == 4.2)
    check("a remembered column these findings don't have: kept, empty", all(r.get("gone.column") is None for r in rows.values()))
    s, t = api("ao", "POST", f"/v1/inspections/{P2}/findings-export", {"columns": ["ref"], "filter": {"minSeverity": 2}})
    check(f"moderate and above ({[r[0] for r in t.get('rows', [])]})", s == 200 and [r[0] for r in t["rows"]] == ["F-001", "F-002"])
    s, t = api("ao", "POST", f"/v1/inspections/{P2}/findings-export", {"columns": ["ref"], "filter": {"methods": ["visual"]}})
    check(f"visual only ({[r[0] for r in t.get('rows', [])]})", s == 200 and [r[0] for r in t["rows"]] == ["F-002", "F-003"])
    s, t = api("ao", "POST", f"/v1/inspections/{P2}/findings-export", {"columns": []})
    check(f"no columns refused ({s})", s == 400)
    s, t = api("out", "GET", f"/v1/inspections/{P2}/findings-export/columns")
    s2, t = api("out", "POST", f"/v1/inspections/{P2}/findings-export", {"columns": ["ref"]})
    check(f"someone without access to the inspection refused ({s}, {s2})", s == 404 and s2 == 404)

    print("In the browser")
    with sync_playwright() as pw:
        b = pw.chromium.launch()
        ctx, page, errors = open_signed_in(b, PEOPLE["ao"][0], wait_ms=3000, viewport={"width": 1440, "height": 1100})
        try:
            page.evaluate("localStorage.removeItem('dd.findingsExport.v1')")
            page.goto(f"{APP}/dashboard/projects/{P2}/reports", wait_until="load")
            page.wait_for_selector("[data-act=export-findings]", timeout=60000)
            page.locator("[data-act=export-findings]").click()
            page.wait_for_selector("[data-part=chosen] [data-chosen]", timeout=30000)
            chosen = lambda: page.locator("[data-part=chosen] [data-chosen]").evaluate_all("els => els.map(e => e.dataset.chosen)")
            check(f"the dialog starts with the basic columns ({chosen()[:4]}…)", chosen()[:3] == ["ref", "class", "severityLabel"])
            check("its groups listed", all(page.locator(f"[data-group='{g}']").count() for g in ["Finding", "Where", "Defect class", "Thermal", "Pull Test"]))
            page.locator("[data-act=preset-none]").click()
            for k in ["ref", "class", "thermal.deltaT", "note", "link"]:
                page.locator(f"[data-col='{k}']").check()
            check(f"columns chosen ({chosen()})", chosen() == ["ref", "class", "thermal.deltaT", "note", "link"])
            # drag ΔT to the top
            src = page.locator("[data-chosen='thermal.deltaT'] .fx__grip").bounding_box()
            dst = page.locator("[data-chosen='ref']").bounding_box()
            page.mouse.move(src["x"] + 8, src["y"] + 8); page.mouse.down()
            page.mouse.move(src["x"] + 8, src["y"] - 4, steps=4)
            page.mouse.move(dst["x"] + 20, dst["y"] + 2, steps=12); page.mouse.up()
            page.wait_for_timeout(400)
            check(f"a column dragged to the top ({chosen()})", chosen() == ["thermal.deltaT", "ref", "class", "note", "link"])
            page.screenshot(path="/out/findings-export-dialog.png")
            with page.expect_download(timeout=60000) as dl:
                page.locator("[data-act=download]").click()
            d = dl.value
            check(f"an Excel file ({d.suggested_filename})", d.suggested_filename == "Survey-2026-2026-06-16-findings.xlsx")
            d.save_as(f"/tmp/{RUN}.xlsx")
            wb = openpyxl.load_workbook(f"/tmp/{RUN}.xlsx")
            ws = wb["Findings"]
            head = [c.value for c in ws[1]]
            check(f"its headers in the order chosen ({head})", head == ["ΔT (K)", "Reference", "Defect class", "Note", "Link to the finding"])
            check(f"numbers as numbers, the note as text ({ws['A2'].value!r}, {ws['D2'].value!r})", ws["A2"].value == 18.2 and ws["D2"].data_type == "s"
                  and str(ws["D2"].value).startswith("=HYPERLINK"))
            check(f"links as links ({ws['E2'].hyperlink.target if ws['E2'].hyperlink else None})", ws["E2"].hyperlink is not None and f"finding={RUN}-hot" in ws["E2"].hyperlink.target)
            check("an About sheet", "About this export" in wb.sheetnames and wb["About this export"]["B3"].value == 3)

            page.locator("[data-act=export-findings]").click()
            page.wait_for_selector("[data-part=chosen] [data-chosen]", timeout=30000)
            check(f"the choice remembered ({chosen()})", chosen() == ["thermal.deltaT", "ref", "class", "note", "link"])
            page.locator("[data-part=format] mat-radio-button", has_text="CSV").click()
            page.locator("[data-part=severity]").click(); page.locator("mat-option", has_text="Moderate and above").click()
            with page.expect_download(timeout=60000) as dl:
                page.locator("[data-act=download]").click()
            d = dl.value
            raw = open(d.path(), "rb").read()
            rows = list(csv.reader(io.StringIO(raw.decode("utf-8-sig"))))
            check(f"a CSV, UTF-8 with a byte-order mark ({d.suggested_filename})", d.suggested_filename.endswith(".csv") and raw.startswith(b"\xef\xbb\xbf"))
            check(f"narrowed to moderate and above ({len(rows) - 1} rows)", rows[0][0] == "ΔT (K)" and [r[1] for r in rows[1:]] == ["F-001", "F-002"])
            check(f"a note that looks like a formula kept as text ({rows[1][3][:12]}…)", rows[1][3].startswith("'=HYPERLINK"))
            check(f"no page errors ({errors[:2]})", not errors)
        finally:
            ctx.close(); b.close()
finally:
    db.execute("delete from records where id like %s", (f"{RUN}%",))
    db.execute("delete from records where kind in ('role_grants', 'memberships', 'functional_roles') and data->>'orgId' = %s", (ORG,))

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
