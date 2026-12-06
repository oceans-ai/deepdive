"""Formal reports from HTML templates (the reports plan, R4: functions/src/api/html-reports.ts, finalreports.ts sealing,
frontend reports/html-report-page, verify-page), on the dev stack, with a made-up organisation (as seal_api_smoke):

  - in the browser: the inspector makes a report from the inspection's Reports tab, changes its wording (the data's
    details are chips that stay), adds a recipient, locks it for review; the approver approves and signs: sealed,
    issued; anyone checks the issued PDF on its verification page, without signing in;
  - through the API: wording only (placeholders kept), drafts are the team's, review and approval only once locked and
    on the data as locked, the author doesn't approve, the final PDF is PDF/A with the verification code, its hash
    recorded, the sealed report doesn't change; a wording amendment issues revision 2, which supersedes revision 1
    (a copy marked SUPERSEDED; its verification says so).

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 requests 'psycopg[binary]==3.2.3' pypdf==5.1.0 && python /smoke/html_reports_smoke.py"
"""
import base64, hashlib, io, json, re, sys, time
sys.path.insert(0, "/smoke")
import psycopg, requests
from pypdf import PdfReader
from playwright.sync_api import sync_playwright
from stack import open_signed_in

KC, API, APP = "http://localhost:8180/realms/deepdive", "http://localhost:5014", "http://localhost:4200"
PG = "postgresql://deepdive:local-dev-password@localhost:5434/deepdive"
PEOPLE = {"ao": ("tester@example.com", "6xe9MyB81TGS9tHNhrka8941qKy2"), "insp": ("reviewer@example.com", "rW3FsZCMmoLBRURZF00RIwqBcxFJ"),  # gitleaks:allow (demo ids)
          "viewer": ("client@client.example", "4XMUzLzExLLxpmra3pj0MmtjQOyD")}  # gitleaks:allow (demo ids)
uid = {w: u for w, (_, u) in PEOPLE.items()}
RUN = f"hr{int(time.time()) % 100000}"
ORG, A1, P, IMG, EV = f"{RUN}.example", f"{RUN}-asset", f"{RUN}-insp", f"{RUN}-img", f"{RUN}-ev"
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}")


tok = {w: requests.post(f"{KC}/protocol/openid-connect/token", data={"grant_type": "password", "client_id": "deepdive-app", "username": e,
                                                                     "password": "local-dev-password"}, timeout=30).json()["access_token"] for w, (e, _) in PEOPLE.items()}
def api(who, method, path, body=None):
    r = requests.request(method, f"{API}{path}", json=body, headers={"Authorization": f"Bearer {tok[who]}"} if who else {}, timeout=300)
    try:
        return r.status_code, r.json()
    except Exception:
        return r.status_code, {}
db = psycopg.connect(PG, autocommit=True)
put = lambda kind, id, data: db.execute("insert into records (kind, id, data) values (%s, %s, %s) on conflict (kind, id) do update set data = excluded.data",
                                        (kind, id, json.dumps(data)))
get = lambda kind, id: (db.execute("select data from records where kind = %s and id = %s", (kind, id)).fetchone() or [None])[0]
now = {"$time": time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime(time.time() - 60))}
rect = {"shape": "rectangle", "points": [10, 10, 40, 10, 40, 40, 10, 40]}
text_of = lambda b64: "\n".join(p.extract_text() or "" for p in PdfReader(io.BytesIO(base64.b64decode(b64))).pages)
try:
    put("organisations", ORG, {"name": f"Report org {RUN}", "accessModel": "grants", "kind": "enterprise", "memberIds": [], "roles": {}})
    roles = {"inspector": ["view", "contribute", "review"], "asset-manager": ["view", "review", "approve", "manage-access"], "viewer": ["view"]}
    for k, perms in roles.items():
        put("functional_roles", f"{ORG}--{k}", {"orgId": ORG, "key": k, "name": k, "permissions": perms, "version": 1, **({"accountable": True} if k == "asset-manager" else {})})
    for who, keys in (("ao", ["inspector", "asset-manager"]), ("insp", ["inspector"]), ("viewer", ["viewer"])):
        put("memberships", f"{ORG}--{uid[who]}", {"uid": uid[who], "orgId": ORG, "type": "employee", "status": "active", "start": now})
        for k in keys:
            put("role_grants", f"{RUN}-{who}-{k}", {"uid": uid[who], "orgId": ORG, "membershipId": f"{ORG}--{uid[who]}", "roleId": f"{ORG}--{k}",
                                                    "scope": {"kind": "org", "id": ORG}, "start": now})
    put("assets", A1, {"assetName": f"Made-up turbine {RUN}", "assetId": "MU-T1", "domain": ORG, "ownerOrg": ORG, "industry": "Renewable energy"})
    put("projects", P, {"name": f"Inspection {RUN}", "domain": ORG, "ownerOrg": ORG, "assetId": A1, "inspectionDate": "2026-06-01",
                        "people": {uid["ao"]: {"role": "owner"}, uid["insp"]: {"role": "reviewer"}}})
    put("images", IMG, {"projectId": P, "assetId": A1, "domain": ORG, "name": "img.jpg", "width": 100, "height": 100})
    put("evidence", EV, {"source": {"collection": "images", "id": IMG}, "projectId": P, "assetId": A1, "domain": ORG})
    time.sleep(6)
    s, f1 = api("insp", "POST", "/v1/findings", {"evidenceId": EV, "geometry": rect, "defectClass": "Crack", "note": "Made-up crack"})
    check(f"a finding to report ({s})", s == 201)

    print("In the browser: made, worded, locked, approved, issued")
    with sync_playwright() as pw:
        b = pw.chromium.launch()
        ctx, page, errors = open_signed_in(b, PEOPLE["insp"][0], wait_ms=3000)
        try:
            page.goto(f"{APP}/dashboard/projects/{P}/reports", wait_until="load")
            page.wait_for_selector("[data-act=make-html-report]", timeout=60000)
            page.locator("[data-act=make-html-report]").click()
            page.wait_for_url("**/dashboard/reports/*", timeout=30000)
            rid = page.url.rstrip("/").split("/")[-1]
            page.wait_for_selector("[data-part=status]", timeout=30000)
            check(f"made from the Reports tab: a draft ({page.locator('[data-part=status]').inner_text()})", "draft" in page.locator("[data-part=status]").inner_text().lower())
            intro = page.locator("[data-wording] app-rich-text").first
            chips = intro.locator(".ph").count()
            check(f"the data's details shown as chips ({chips})", chips >= 3 and intro.locator(".ph[contenteditable=false]").count() == chips)
            box = intro.locator("[data-part=rich-text]")
            box.click(); page.keyboard.press("Control+Home"); page.keyboard.type(f"Prepared for the owner ({RUN}). ")
            page.locator("[data-act=save-wording]").click()
            page.wait_for_function("() => !document.querySelector('[data-act=save-wording]') || document.querySelector('[data-act=save-wording]').disabled", timeout=30000)
            page.wait_for_timeout(800)
            s, g = api("insp", "GET", f"/v1/html-reports/{rid}")
            w0 = next(w for w in g["wording"] if w["edited"]) if any(w["edited"] for w in g["wording"]) else None
            check("its wording changed, the details kept", w0 and f"Prepared for the owner ({RUN})." in w0["current"] and all(f"{{{{{p}}}}}" in w0["current"] for p in w0["placeholders"]))
            page.locator(".mat-mdc-tab", has_text="Details").click()
            page.locator("[data-act=add-recipient]").click()
            page.locator(".dist input[aria-label=Name]").fill("Made-up Recipient")
            page.locator(".dist input[aria-label=Organisation]").fill("Made-up Owner Ltd")
            page.locator("[data-act=save-details]").click(); page.wait_for_timeout(1200)
            check("a recipient on the distribution list", api("insp", "GET", f"/v1/html-reports/{rid}")[1]["distribution"][0]["name"] == "Made-up Recipient")
            page.locator("[data-act=lock]").click()
            page.wait_for_function("() => document.querySelector('[data-part=status]').textContent.toLowerCase().includes('locked')", timeout=60000)
            check("locked for review", True)
            page.locator("[data-act=review]").click()
            page.wait_for_function("() => document.querySelector('[data-part=status]').textContent.toLowerCase().includes('reviewed')", timeout=30000)
            check("marked reviewed", page.locator("[data-act=approve]").count() == 0)
            page.screenshot(path="/out/report_1_reviewed.png")
            ctx.close()

            # before it is approved: the data changes under it, and its author tries to approve it
            s, f2 = api("insp", "POST", "/v1/findings", {"evidenceId": EV, "geometry": rect, "defectClass": "Corrosion"})
            s3, x = api("ao", "GET", f"/v1/html-reports/{rid}")
            s, r = api("ao", "POST", f"/v1/reports/{rid}/reviewed", {"type": "approver"})
            check(f"data changed after locking: shown, and not approved ({x.get('dataChanged')}, {s})", x.get("dataChanged") is True and s == 409)
            db.execute("delete from records where kind = 'findings' and id = %s", ((f2 or {}).get("id", ""),))
            s, r = api("insp", "POST", f"/v1/reports/{rid}/reviewed", {"type": "approver"})
            check(f"the author doesn't approve ({s})", s == 403)
            check("the data back as locked: approvable again", api("ao", "GET", f"/v1/html-reports/{rid}")[1].get("dataChanged") is False)
            ctx, page, errors2 = open_signed_in(b, PEOPLE["ao"][0], wait_ms=3000)
            page.goto(f"{APP}/dashboard/reports/{rid}", wait_until="load")
            page.wait_for_selector("[data-act=approve]", timeout=60000)
            page.locator("[data-act=approve]").click()
            page.wait_for_function("() => document.querySelector('[data-part=status]').textContent.toLowerCase().includes('issued')", timeout=180000)
            check("approved and signed: sealed and issued", page.locator("[data-part=hash]").count() == 1 and page.locator("[data-act=download-final]").count() == 1)
            page.screenshot(path="/out/report_2_issued.png")
            check(f"no page errors ({(errors + errors2)[:2]})", not (errors + errors2))
            ctx.close()

            s, g = api("ao", "GET", f"/v1/html-reports/{rid}")
            s, fin = api("ao", "GET", f"/v1/html-reports/{rid}/pdf?which=final")
            raw = base64.b64decode(fin["pdf"])
            check("the final PDF's SHA-256 recorded", hashlib.sha256(raw).hexdigest() == g["final"]["hash"] == fin["hash"])
            xmp = PdfReader(io.BytesIO(raw)).trailer["/Root"].get("/Metadata")
            check("PDF/A (its metadata says PDF/A-3B)", xmp is not None and b"pdfaid" in xmp.get_object().get_data() and b'pdfaid:part="3"' in xmp.get_object().get_data() and b'pdfaid:conformance="B"' in xmp.get_object().get_data())
            t1 = text_of(fin["pdf"])
            check("no DRAFT; its wording, the verification code, the signatures", "DRAFT" not in t1 and f"Prepared for the owner ({RUN})" in t1
                  and g["final"]["verifyCode"] in t1 and "Approved" in t1 and "Made-up Recipient" in t1)
            seal = get("projects", P).get("sealed") or {}
            check(f"the inspection sealed as revision 1 ({seal.get('revision')})", seal.get("revision") == 1 and seal.get("reportId") == rid
                  and ((get("seals", seal.get("sealId", "")) or {}).get("issue") or {}).get("pdfHash") == g["final"]["hash"])

            ctx = b.new_context(viewport={"width": 1100, "height": 900})
            page = ctx.new_page()
            page.goto(f"{APP}/verify/{g['final']['verifyCode']}", wait_until="load")
            page.wait_for_selector("[data-part=verified]", timeout=30000)
            check("its verification page, without signing in: issued and current", "current revision" in page.locator("[data-part=state]").inner_text())
            rec = page.locator("[data-part=record]")
            check(f"and its sealed record still matches its seal ({rec.inner_text()[:80] if rec.count() else None!r})",
                  rec.count() == 1 and rec.get_attribute("data-intact") == "true" and "Still matches" in rec.inner_text())
            open("/tmp/final.pdf", "wb").write(raw)
            page.locator("[data-part=file]").set_input_files("/tmp/final.pdf")
            page.wait_for_selector("[data-part=result]", timeout=10000)
            check("the issued PDF checks out there", "unchanged" in page.locator("[data-part=result]").inner_text())
            open("/tmp/changed.pdf", "wb").write(raw + b"\n%changed")
            page.locator("[data-part=file]").set_input_files("/tmp/changed.pdf")
            page.wait_for_timeout(500)
            check("a changed copy doesn't", "not the PDF" in page.locator("[data-part=result]").inner_text())
            page.screenshot(path="/out/report_3_verify.png")
            ctx.close()
        except Exception:
            page.screenshot(path="/out/report_failed.png", full_page=True)
            raise
        finally:
            b.close()

    print("Through the API: the rules")
    s, r = api("insp", "PUT", f"/v1/html-reports/{rid}/texts", {"texts": {w0["id"]: "<p>Changed after sealing</p>"}})
    check(f"the sealed report doesn't change ({s})", s == 409)
    s, r = api("insp", "POST", f"/v1/html-reports/{rid}/lock", {"lock": False})
    check(f"nor unlocks ({s})", s == 409)
    s, r = api(None, "GET", f"/v1/verify/NOSUCHCODE1234")
    check(f"an unknown code ({s})", s == 404)

    print("Revision 2, superseding revision 1")
    s, cr = api("viewer", "POST", f"/v1/inspections/{P}/change-requests", {"reason": "The owner's name is misspelt", "wordingOnly": True})
    s2, d = api("ao", "POST", f"/v1/change-requests/{cr.get('id')}/decide", {"accept": True})
    check(f"a wording amendment opens ({s}, {s2}, {d.get('revision')})", s in (200, 201) and d.get("revision") == 2)
    s, r2 = api("insp", "POST", f"/v1/inspections/{P}/html-reports", {"name": f"Report {RUN} rev 2"})
    rid2 = r2.get("id")
    s, g2 = api("insp", "GET", f"/v1/html-reports/{rid2}")
    check(f"a new report for it, revision 2 ({g2.get('revision')})", s == 200 and str(g2.get("revision")) == "2")
    w = next(x for x in g2["wording"] if x["type"] == "text" and x["placeholders"])
    s, r = api("insp", "PUT", f"/v1/html-reports/{rid2}/texts", {"texts": {w["id"]: "<p>No details</p>"}})
    check(f"wording without the data's details refused ({s})", s == 400 and "Keep the details" in r.get("message", ""))
    s, r = api("viewer", "GET", f"/v1/html-reports/{rid2}/pdf?which=draft")
    check(f"the draft is the team's ({s})", s == 403)
    s, r = api("ao", "POST", f"/v1/reports/{rid2}/reviewed", {"type": "approver"})
    check(f"not approved before it is locked ({s})", s == 409)
    api("insp", "POST", f"/v1/html-reports/{rid2}/lock", {"lock": True})
    s, r = api("ao", "POST", f"/v1/reports/{rid2}/reviewed", {"type": "approver"})
    check(f"approved: revision 2 sealed and issued ({r.get('sealed')})", s == 200 and (r.get("sealed") or {}).get("revision") == 2)
    s, g2 = api("ao", "GET", f"/v1/html-reports/{rid2}")
    s, old = api("ao", "GET", f"/v1/html-reports/{rid}")
    check("revision 1 superseded by it", old.get("status") == "superseded" and (old.get("supersededBy") or {}).get("revision") == 2)
    s, oldpdf = api("ao", "GET", f"/v1/html-reports/{rid}/pdf?which=final")
    check("its copy marked SUPERSEDED (the issued file kept)", oldpdf.get("superseded") and "SUPERSEDED" in text_of(oldpdf["pdf"])
          and oldpdf["hash"] == g["final"]["hash"] and hashlib.sha256(base64.b64decode(oldpdf["pdf"])).hexdigest() != g["final"]["hash"])
    s, v1 = api(None, "GET", f"/v1/verify/{g['final']['verifyCode']}")
    check(f"its verification says so ({v1.get('status')})", v1.get("status") == "superseded" and v1["supersededBy"]["revision"] == 2
          and v1["supersededBy"]["verifyCode"] == g2["final"]["verifyCode"])
    s, f2pdf = api("ao", "GET", f"/v1/html-reports/{rid2}/pdf?which=final")
    t2 = text_of(f2pdf["pdf"])
    check("revision 2's revision table: the first issue and the amendment", "First issue" in t2 and "Amended" in t2)
    s, r = api("insp", "PUT", f"/v1/reports/{rid2}", {"reportData": {"name": "x"}})
    check(f"the retired Word report routes are gone ({s})", s == 404)
finally:
    db.execute("delete from records where id like %s", (f"{RUN}%",))
    db.execute("delete from records where kind in ('findings', 'reports', 'seals', 'change_requests', 'finding_versions', 'annotations', 'tags') "
               "and (data->>'projectId' = %s or data->'reportData'->>'projectId' = %s)", (P, P))
    db.execute("delete from records where kind in ('role_grants', 'memberships', 'functional_roles') and data->>'orgId' = %s", (ORG,))

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
