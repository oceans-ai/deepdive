"""The security review of 2026-11-30, fix plan phase 4 (GDPR), on the dev stack:

  G1   the installation's own terms of use and privacy notice: read without signing in (the template until
       published), the controller's details filled in, publishing asks people to accept again; operators only;
       the installation check; the pages in the app
  G11  Report a problem says where it goes before it is sent
  G7   one's own data as a file; an operator's for a person
  G2   a person erased: their account and sign-in gone, their name on others' work "Former user #n" (comments,
       findings, history, the audit log), a sealed report's signature kept with their name, the register saying which,
       operators only, confirmed with their email; the audit chain still intact
  G3   an email's content and recipients cleared after its time
  G6   a deleted inspection purged after its time (its records and files), never a sealed one
  G4   maps: off, and the privacy notice says where maps come from
  G8   an organisation asking uploaders to declare; a photo marked as showing people; blurred (its EXIF kept)

Puts the installation's legal settings back as they were.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \\
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 requests boto3 pillow 'psycopg[binary]==3.2.3' && python /smoke/gdpr_smoke.py"
"""
import json, sys, time
sys.path.insert(0, "/smoke")
import psycopg, requests
from playwright.sync_api import sync_playwright
from stack import ensure_person, open_signed_in, remove_person, s3_get, s3_put, sign_in, off_grants, on_grants

API, APP = "http://localhost:5014", "http://localhost:4200"
PG = "postgresql://deepdive:local-dev-password@localhost:5434/deepdive"
RUN = f"gd{int(time.time()) % 100000}"
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}", flush=True)


db = psycopg.connect(PG, autocommit=True)
tok = {"op": sign_in("tester@example.com"), "member": sign_in("reviewer@example.com")}
api = lambda who, method, path, body=None: requests.request(method, f"{API}{path}", json=body, headers={"Authorization": f"Bearer {tok[who]}"} if who else {}, timeout=60)
saved = db.execute("select data from records where kind = 'installation' and id = 'legal'").fetchone()
saved_ot = db.execute("select data from records where kind = 'installation' and id = 'oceans-terms'").fetchone()
saved_user = db.execute("select data->'termsAccepted' from records where kind = 'users' and id = 'rW3FsZCMmoLBRURZF00RIwqBcxFJ'").fetchone()

try:
    print("G1: terms and privacy")
    db.execute("delete from records where kind = 'installation' and id = 'legal'")
    l = requests.get(f"{API}/v1/legal", timeout=30).json()
    check(f"read without signing in: nothing published, no texts of deepdive's own (v{l['terms']['version']}, {l['privacy']['text']!r})",
          "mode" not in l and l["terms"]["version"] == 0 and l["terms"]["text"] == "" and l["privacy"]["text"] == "" and l.get("acceptBy") is None)
    c = next((x for x in api("op", "GET", "/v1/operator/checks").json().get("checks", []) if x["key"] == "legal"), {})
    check(f"the installation check says what is missing ({c.get('state')}: {c.get('detail', '')[:70]})", c.get("state") == "warn" and "controller" in c.get("detail", ""))
    check(f"only operators set them ({api('member', 'GET', '/v1/operator/legal').status_code}, {api('member', 'PUT', '/v1/operator/legal', {'controller': {'name': 'x'}}).status_code})",
          api("member", "GET", "/v1/operator/legal").status_code == 403 and api("member", "PUT", "/v1/operator/legal", {"controller": {"name": "x"}}).status_code == 403)
    check(f"no installation run by Oceans.ai: that mode refused ({api('op', 'PUT', '/v1/operator/legal', {'mode': 'oceans'}).status_code})",
          api("op", "PUT", "/v1/operator/legal", {"mode": "oceans"}).status_code == 400)
    early = api("op", "POST", "/v1/operator/legal/publish", {"which": "both"})
    check(f"not published before the controller is named ({early.status_code})", early.status_code == 400)
    r = api("op", "PUT", "/v1/operator/legal", {"controller": {"name": f"Made-up Inspection Ltd {RUN}", "email": "privacy@made-up.example",
                                                                 "address": "1 Made-up Street", "authority": "the made-up authority"}})
    empty = api("op", "POST", "/v1/operator/legal/publish", {"which": "both"})
    check(f"not published before the operator writes them: no texts of deepdive's own ({empty.status_code}: {(empty.json() if empty.content else {}).get('message')})", empty.status_code == 400)
    api("op", "PUT", "/v1/operator/legal", {"terms": "## About these terms\nThese terms are between you and {{controller.name}}. No one is given a licence to your organisation's data.",
                                            "privacy": "## Who we are\n{{controller.name}}, {{controller.email}}.\n## How long\nEmails are kept {{retention.mailDays}} days after sending.\n## Maps\n{{maps.line}}\n## Your rights\nWrite to us."})
    p = api("op", "POST", "/v1/operator/legal/publish", {"which": "both"})
    l = requests.get(f"{API}/v1/legal", timeout=30).json()

    print("G1: accepting, enforced by the API (legal review 2026-12-02)")
    db.execute("update records set data = data - 'termsAccepted' - 'termsAcceptance' where kind = 'users' and id = 'rW3FsZCMmoLBRURZF00RIwqBcxFJ'")
    time.sleep(1)
    r = api("member", "GET", "/v1/operator/me")
    code = (r.json() if r.content else {}).get("code")
    check(f"not accepted yet: the API refuses ({r.status_code} {code})", r.status_code == 451 and code == "terms-required")
    check(f"but the legal pages and the person's own /v1/me are open ({api('member', 'GET', '/v1/legal').status_code}, {api('member', 'GET', '/v1/me/security').status_code})",
          api("member", "GET", "/v1/legal").status_code == 200 and api("member", "GET", "/v1/me/security").status_code in (200, 404))
    r = api("member", "PATCH", "/v1/me", {"termsAccepted": {"$time": "2099-01-01T00:00:00Z"}})
    check(f"no one marks it accepted themselves ({r.status_code})", r.status_code == 403)
    r = api("member", "POST", "/v1/legal/accept", {"acceptBy": "2020-01-01T00:00:00.000Z"})
    check(f"accepting what they didn't see: refused as changed ({r.status_code} {(r.json() if r.content else {}).get('code')})", r.status_code == 409)
    r = api("member", "POST", "/v1/legal/accept", {"acceptBy": l["acceptBy"]})
    acc = db.execute("select data->'termsAcceptance' from records where kind = 'users' and id = 'rW3FsZCMmoLBRURZF00RIwqBcxFJ'").fetchone()[0] or {}
    check(f"accepted ({r.status_code}): the server's record of the versions, when and from where ({acc.get('termsVersion')}, {acc.get('privacyVersion')}, {acc.get('ip')})",
          r.status_code == 200 and acc.get("termsVersion") == 1 and acc.get("privacyVersion") == 1 and acc.get("at") and acc.get("ip"))
    check(f"then the API answers ({api('member', 'GET', '/v1/operator/me').status_code})", api("member", "GET", "/v1/operator/me").status_code == 200)
    aud = db.execute("select count(*) from audit_log where action = 'legal.accept' and actor = 'rW3FsZCMmoLBRURZF00RIwqBcxFJ' and at > now() - interval '2 minutes'").fetchone()[0]
    check(f"in the audit log ({aud})", aud >= 1)
    api("op", "POST", "/v1/legal/accept", {"acceptBy": l["acceptBy"]})          # (the operator accepts too, for what follows)
    pv = l["privacy"]["text"]
    check(f"published ({r.status_code}, {p.status_code}): version 1 of each, the controller filled in, the retention lines too",
          p.status_code == 200 and l["terms"]["version"] == 1 and l["privacy"]["version"] == 1 and f"Made-up Inspection Ltd {RUN}" in pv
          and "privacy@made-up.example" in pv and "{{" not in pv and " days after sending" in pv and l.get("acceptBy"))
    check("the operator's own words, as written", "No one is given a licence" in l["terms"]["text"] and f"Made-up Inspection Ltd {RUN}" in l["terms"]["text"])
    c = next((x for x in api("op", "GET", "/v1/operator/checks").json().get("checks", []) if x["key"] == "legal"), {})
    check(f"the installation check: done ({c.get('state')})", c.get("state") == "ok")

    print("Oceans.ai's own terms for operators")
    ct = requests.get(f"{API}/v1/legal/oceans/community", timeout=30).json(); pn = requests.get(f"{API}/v1/legal/oceans/privacy", timeout=30).json()
    check(f"the Community terms and Oceans.ai's privacy notice, readable before signing in ({ct.get('title')}; {pn.get('title')})",
          ct.get("version") == 1 and "AGPL" in ct.get("text", "") and "Nothing in these terms takes away" in ct.get("text", "") and pn.get("version", 0) >= 2 and "privacy@oceansai.tech" in pn.get("text", "") and "data protection officer" in pn.get("text", "") and "[" not in pn.get("text", ""))
    s0 = api("member", "POST", "/v1/operator/oceans-terms", {"which": "community", "acceptTerms": 1}).status_code
    s1 = api("op", "POST", "/v1/operator/oceans-terms", {"which": "community", "acceptTerms": 99}).status_code
    r = api("op", "POST", "/v1/operator/oceans-terms", {"which": "community", "acceptTerms": 1})
    got = api("op", "GET", "/v1/operator/oceans-terms").json()
    check(f"an operator accepts them on the Operator page ({s0}, {s1}, {r.status_code}): recorded ({(got.get('community') or {}).get('version')}, current {got.get('current')})",
          s0 == 403 and s1 == 400 and r.status_code == 200 and (got.get("community") or {}).get("version") == 1 and got["current"]["community"] == 1)

    print("G1: in the app")
    db.execute("update records set data = data - 'termsAccepted' where kind = 'users' and id = 'rW3FsZCMmoLBRURZF00RIwqBcxFJ'")
    with sync_playwright() as pw:
        b = pw.chromium.launch()
        pg = b.new_page()
        pg.goto(f"{APP}/privacy", wait_until="load")
        pg.wait_for_selector("[data-part=legal][data-which=privacy]", timeout=30000)
        txt = pg.locator("[data-part=legal]").inner_text()
        check(f"/privacy without signing in: the published notice ({txt[:60]!r})", f"Made-up Inspection Ltd {RUN}" in txt and "Your rights" in txt and not pg.locator("[data-part=legal-draft]").count())
        ctx, page, errors = open_signed_in(b, "reviewer@example.com", "/dashboard/home", wait_ms=6000)
        dlg = page.locator("[data-part=accept-terms]")
        try:
            dlg.wait_for(timeout=20000); shown = True
        except Exception:
            shown = False
        if shown:
            page.screenshot(path="/out/gdpr_accept_terms.png")
            page.get_by_role("button", name="Accept").click()
            page.wait_for_timeout(2000)
        acc = db.execute("select data->'termsAccepted' from records where kind = 'users' and id = 'rW3FsZCMmoLBRURZF00RIwqBcxFJ'").fetchone()[0]
        check(f"someone who hasn't accepted this version is asked, with both links, and accepting is kept ({shown}, {acc})", shown and acc)

        print("G11: Report a problem says where it goes")
        page.goto(f"{APP}/dashboard/home", wait_until="load"); page.wait_for_timeout(4000)
        if page.locator(".cdk-overlay-backdrop").count():
            page.screenshot(path="/out/gdpr_overlay.png")
            print("    (an overlay:", page.locator("mat-dialog-container, .cdk-overlay-pane").first.inner_text()[:160].replace("\n", " "), ")")
        page.locator(".support__icon-wrap").first.click()
        page.locator("[data-act=report-problem]").first.click()
        page.wait_for_selector("[data-part=problem-where]", timeout=15000)
        page.wait_for_timeout(1500)
        where = page.locator("[data-part=problem-where]").inner_text()
        check(f"before sending ({where[:110]!r})", ("It goes by email to" in where or "kept for this installation" in where) and "Your name and email go with it" in where)
        ctx.close(); b.close()
    print("G7: one's own data")
    mine = api("member", "GET", "/v1/me/export")
    me = mine.json() if mine.status_code == 200 else {}
    kinds = sorted({r["kind"] for r in me.get("records", [])})
    check(f"downloaded ({mine.status_code}; {kinds}; audit entries {len(me.get('auditLog', []))})",
          mine.status_code == 200 and "users" in kinds and me["about"]["email"] == "reviewer@example.com" and "attachment" in mine.headers.get("Content-Disposition", ""))
    check("no sign-in token in it", "idToken" not in json.dumps(me.get("records", [])))

    print("G2: erasing a person")
    EMAIL = f"{RUN}-leaver@made-up.example"
    remove_person(EMAIL)
    U = ensure_person(EMAIL, first="Ada", last=f"Leaver{RUN}")
    NAME = f"Ada Leaver{RUN}"
    T = {"$time": time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime(time.time() - 60))}
    put = lambda kind, id, data: db.execute("insert into records (kind, id, data) values (%s, %s, %s) on conflict (kind, id) do update set data = excluded.data", (kind, id, json.dumps(data)))
    ORG, P, PS = f"{RUN}.example", f"{RUN}-insp", f"{RUN}-sealed"
    put("users", U, {"email": EMAIL, "displayName": NAME, "phoneNumber": "+44 0000 000000", "termsAccepted": {"$time": l["acceptBy"]}})   # (accepted the terms published)
    put("organisations", ORG, {"name": f"Made-up {RUN}", "roles": {U: "engineer"}, "people": {U: {"name": NAME, "email": EMAIL}}, "memberIds": [U]})
    put("memberships", f"{ORG}--{U}", {"uid": U, "orgId": ORG, "type": "employee", "status": "active"})
    put("projects", P, {"name": "Made-up inspection", "domain": ORG, "people": {U: {"role": "editor"}}})
    put("comments", f"{RUN}-c1", {"projectId": P, "authorId": U, "authorName": NAME, "text": f"Checked by {NAME} on site", "createdAt": T})
    put("findings", f"{RUN}-f1", {"projectId": P, "updatedBy": U, "updatedByName": NAME, "className": "Corrosion"})
    put("audit", f"{RUN}-a1", {"projectId": P, "byUid": U, "byName": NAME, "summary": f"{NAME} changed the class"})
    put("notifications", f"{RUN}-n1", {"userId": U, "title": "x", "body": "y"})
    put("reports", f"{RUN}-rs", {"projectId": PS, "reportData": {"projectId": PS, "name": "Sealed report"}, "sealed": {"revision": 1},
                                  "approver": [{"id": U, "name": NAME, "time": T}]})
    put("seals", f"{RUN}-seal", {"projectId": PS, "reportId": f"{RUN}-rs", "orgId": ORG, "revision": 1, "reportTitle": "Sealed report",
                                  "approvers": [{"id": U, "name": NAME}], "reviewers": []})
    lt = sign_in(EMAIL, "made-up-pass-1")
    requests.get(f"{API}/v1/operator/legal", headers={"Authorization": f"Bearer {lt}"}, timeout=30)     # refused: an audit entry naming them
    s1 = api("member", "POST", f"/v1/operator/people/{U}/erase", {"confirm": EMAIL}).status_code
    s2 = api("op", "POST", f"/v1/operator/people/{U}/erase", {"confirm": "someone@else.example"}).status_code
    check(f"operators only ({s1}), confirmed with their email ({s2})", s1 == 403 and s2 == 400)
    found = api("op", "GET", f"/v1/operator/people?email={EMAIL}").json().get("person") or {}
    check(f"found by email: the sealed report they signed counted ({found.get('signedSealed')})", found.get("uid") == U and found.get("signedSealed") == 1)
    ex = api("op", "GET", f"/v1/operator/people/{U}/export")
    check(f"their data for a subject access request ({ex.status_code}; comments {len(ex.json().get('comments', []))})", ex.status_code == 200 and len(ex.json().get("comments", [])) == 1)
    r = api("op", "POST", f"/v1/operator/people/{U}/erase", {"confirm": EMAIL})
    e = r.json() if r.status_code == 200 else {}
    label = e.get("label", "")
    getd = lambda kind, id: (db.execute("select data from records where kind = %s and id = %s", (kind, id)).fetchone() or [None])[0]
    kc = requests.post("http://localhost:8180/realms/deepdive/protocol/openid-connect/token", data={"grant_type": "password", "client_id": "deepdive-app", "username": EMAIL, "password": "made-up-pass-1"}, timeout=30)
    check(f"erased ({r.status_code}: {label}); their sign-in gone ({kc.status_code}), their profile, membership and notifications gone",
          r.status_code == 200 and label.startswith("Former user #") and kc.status_code in (400, 401) and not getd("users", U)
          and not getd("memberships", f"{ORG}--{U}") and not getd("notifications", f"{RUN}-n1"))
    c1, f1, a1, o1 = getd("comments", f"{RUN}-c1"), getd("findings", f"{RUN}-f1"), getd("audit", f"{RUN}-a1"), getd("organisations", ORG)
    check(f"their name on others' work: {label} ({c1.get('authorName')!r}, {c1.get('text')!r}, {f1.get('updatedByName')!r}, {a1.get('summary')!r}, people {o1['people'][U]})",
          c1["authorName"] == label and NAME not in c1["text"] and f1["updatedByName"] == label and NAME not in a1["summary"] and o1["people"][U] == {"name": label, "email": None})
    rs, sl = getd("reports", f"{RUN}-rs"), getd("seals", f"{RUN}-seal")
    check(f"the sealed report and its seal keep their signature with their name ({rs['approver'][0]['name']!r}, {sl['approvers'][0]['name']!r})",
          rs["approver"][0]["name"] == NAME and sl["approvers"][0]["name"] == NAME)
    from_audit = db.execute("select count(*) filter (where actor_name = %s), count(*) filter (where actor_name = %s) from audit_log where actor = %s and pii_digest is not null", (label, NAME, U)).fetchone()
    check(f"the audit log names them {label} ({from_audit[0]} entries; {from_audit[1]} still with their name)", from_audit[0] >= 1 and from_audit[1] == 0)
    ch = next((x for x in api("op", "GET", "/v1/operator/checks").json().get("checks", []) if x["key"] == "audit-chain"), {})
    check(f"the audit chain still intact ({ch.get('state')}: {ch.get('detail', '')[:60]})", ch.get("state") == "ok")
    reg = api("op", "GET", "/v1/operator/erasures").json().get("erasures", [])
    mine_e = next((x for x in reg if x.get("label") == label), {})
    check(f"the register: {label}, the sealed report they signed, no name or email ({[x.get('title') for x in mine_e.get('sealedReports', [])]})",
          mine_e.get("sealedReports") and mine_e["sealedReports"][0]["reportId"] == f"{RUN}-rs" and NAME not in json.dumps(mine_e) and EMAIL not in json.dumps(mine_e))
    time.sleep(2)      # (the audit log is written as the answer goes)
    seen = db.execute("select count(*) from audit_log where action = 'privacy.erasure-register' and at > now() - interval '5 minutes'").fetchone()[0]
    check(f"reading the register is in the audit log ({seen})", seen >= 1)
    check(f"only operators read it ({api('member', 'GET', '/v1/operator/erasures').status_code})", api("member", "GET", "/v1/operator/erasures").status_code == 403)

    print("G3: emails cleared after their time")
    db.execute("insert into records (kind, id, data, updated_at) values ('mail', %s, %s, now() - interval '40 days')",
               (f"{RUN}-mail", json.dumps({"to": ["someone@made-up.example"], "message": {"subject": "Made-up", "html": "<p>Dear Someone, secret</p>"}, "delivery": {"state": "SUCCESS"}})))
    rr = api("op", "POST", "/v1/operator/retention/run", {"only": [f"{RUN}-none"]}).json()
    m = getd("mail", f"{RUN}-mail")
    check(f"content and recipients gone, the subject kept ({rr.get('mail')} cleared; {m})", m["message"].get("cleared") and "html" not in m["message"] and m["to"] == [] and m["message"]["subject"] == "Made-up")

    print("G6: deleted inspections purged after their time")
    old = {"$time": time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime(time.time() - 40 * 86400))}
    DP, DS = f"{RUN}-gone", f"{RUN}-gone-sealed"
    put("projects", DP, {"name": "Deleted", "deleted": True, "deletedDate": old})
    s3_put(f"images/projects/{RUN}-img.jpg", b"made-up", "image/jpeg")
    put("images", f"{RUN}-img", {"projectId": DP, "fileUrl": f"images/projects/{RUN}-img.jpg"})
    put("projects", DS, {"name": "Deleted but sealed", "deleted": True, "deletedDate": old, "sealed": {"revision": 1}})
    rr = api("op", "POST", "/v1/operator/retention/run", {"only": [DP, DS]}).json()
    try:
        s3_get(f"images/projects/{RUN}-img.jpg"); file_gone = False
    except Exception:
        file_gone = True
    check(f"its records and files removed ({rr.get('purged')}; file gone {file_gone}); a sealed one kept",
          not getd("projects", DP) and not getd("images", f"{RUN}-img") and file_gone and getd("projects", DS))

    print("G4: maps")
    api("op", "PUT", "/v1/operator/maps", {"mode": "off"})
    m_off = requests.get(f"{API}/v1/maps", timeout=30).json()
    pv_off = requests.get(f"{API}/v1/legal", timeout=30).json()["privacy"]["text"]
    api("op", "PUT", "/v1/operator/maps", {"mode": "public"})
    pv_on = requests.get(f"{API}/v1/legal", timeout=30).json()["privacy"]["text"]
    bad = api("op", "PUT", "/v1/operator/maps", {"mode": "own", "tiles": "http://10.0.0.1/tiles"}).status_code
    check(f"off: no tiles, no search ({m_off}); the privacy notice says OpenStreetMap only when it is used; an own server https with {{z}}/{{x}}/{{y}} ({bad})",
          m_off["mode"] == "off" and not m_off["tiles"] and not m_off["geocoder"] and "OpenStreetMap" not in pv_off and "OpenStreetMap" in pv_on and bad == 400)

    print("G8: photos that show people")
    PO, PP, SET = f"{RUN}-photos.example", f"{RUN}-pp", f"projects/{RUN}-pp/folders/{RUN}-set"
    put("organisations", PO, {"name": "Made-up photos", "roles": {"6xe9MyB81TGS9tHNhrka8941qKy2": "owner"}, "photos": {"declare": True}})
    put("assets", f"{RUN}-pa", {"assetName": "Made-up", "domain": PO, "ownerOrg": PO})
    put("projects", PP, {"name": "Photos", "domain": PO, "assetId": f"{RUN}-pa", "people": {"6xe9MyB81TGS9tHNhrka8941qKy2": {"role": "owner"}}})
    db.execute("insert into records (kind, id, data) values ('datasets', %s, %s) on conflict do nothing", (SET, json.dumps({"projectId": PP, "name": "Set"})))
    on_grants(PO)                                # every organisation is on roles and grants (migration 0006)
    f = [{"name": "a.jpg", "type": "image/jpeg", "size": 1000}]
    no = api("op", "POST", f"/v1/inspections/{PP}/uploads", {"dataSetPath": SET, "files": f})
    yes = api("op", "POST", f"/v1/inspections/{PP}/uploads", {"dataSetPath": SET, "files": f, "peopleDeclared": True})
    check(f"the organisation asks: an upload without the declaration refused ({no.status_code} {no.json().get('code')}), with it taken ({yes.status_code})",
          no.status_code == 400 and no.json().get("code") == "declare-people" and yes.status_code == 200)
    from PIL import Image
    import io
    im = Image.new("RGB", (400, 300), (255, 255, 255))
    for x in range(100, 200):
        for y in range(100, 200):
            im.putpixel((x, y), (0, 0, 0) if (x // 10 + y // 10) % 2 else (255, 255, 255))
    ex_ = im.getexif(); ex_[0x010F] = "MadeUpCam"; ex_[0x0132] = "2026:11:30 10:00:00"
    buf = io.BytesIO(); im.save(buf, "JPEG", exif=ex_.tobytes(), quality=95)
    path = f"images/projects/{RUN}-photo.jpg"
    s3_put(path, buf.getvalue(), "image/jpeg")
    put("images", f"{RUN}-photo", {"projectId": PP, "assetId": f"{RUN}-pa", "folderPath": SET, "fileUrl": path, "mediumFileUrl": path})
    mk = api("op", "POST", f"/v1/images/{RUN}-photo/people", {"showsPeople": True}).json()
    bl = api("op", "POST", f"/v1/images/{RUN}-photo/blur", {"regions": [{"x": 0.25, "y": 0.33, "w": 0.25, "h": 0.34}]})
    end = time.time() + 40
    while time.time() < end and not (getd("images", f"{RUN}-photo") or {}).get("blurred"):
        time.sleep(1)
    after = Image.open(io.BytesIO(s3_get(path)))
    px = [(lambda v: v[0] if isinstance(v, tuple) else v)(after.getpixel((x, 150))) for x in range(100, 200)]
    exif_kept = after.getexif().get(0x010F) == "MadeUpCam"
    rec = getd("images", f"{RUN}-photo") or {}
    check(f"marked: held back ({mk.get('heldBack')}); blurred by the jobs worker ({bl.status_code}, {bool(rec.get('blurred'))}): the box smooth (range {max(px) - min(px)}), its EXIF kept ({exif_kept})",
          mk.get("heldBack") is True and bl.status_code == 202 and rec.get("blurred") and max(px) - min(px) < 140 and exif_kept)
finally:
    off_grants(f"{RUN}-photos.example")
    for k, i in (("projects", f"{RUN}-gone-sealed"),):
        db.execute("delete from records where kind = %s and id = %s", (k, i))
    db.execute("delete from records where id like %s or (kind = 'datasets' and id like %s)", (f"{RUN}%", f"projects/{RUN}%"))
    db.execute("delete from records where kind = 'installation' and id = 'maps'")
    try:
        remove_person(f"{RUN}-leaver@made-up.example")
    except Exception:
        pass
    db.execute("delete from records where kind = 'installation' and id in ('legal', 'oceans-terms')")
    if saved_ot:
        db.execute("insert into records (kind, id, data) values ('installation', 'oceans-terms', %s)", (json.dumps(saved_ot[0]),))
    if saved:
        db.execute("insert into records (kind, id, data) values ('installation', 'legal', %s)", (json.dumps(saved[0]),))
    if saved_user and saved_user[0] is not None:
        db.execute("update records set data = jsonb_set(data, '{termsAccepted}', %s::jsonb) where kind = 'users' and id = 'rW3FsZCMmoLBRURZF00RIwqBcxFJ'", (json.dumps(saved_user[0]),))
    time.sleep(31)          # the API keeps what is published for 30 seconds (legal.ts): the next check starts as it was

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
