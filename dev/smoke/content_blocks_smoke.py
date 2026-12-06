"""Standard blocks of content (functions/src/api/content-blocks.ts; workspace/content-blocks-page.component.ts, the
template editor's Standard block, the report page's Sections), on the dev stack, with a made-up organisation, two
sites, two assets and inspections:

  - who keeps them: the organisation's administrators its blocks, a site's or an asset's team theirs; a viewer
    neither; a block can't hold a contents list or another standard block;
  - in a template by key: the nearest for the inspection (the site's own, else the organisation's), with its
    placeholders filled in; by id: that one; drafts and retired blocks not used; the inspection's defect classes and
    standards as content;
  - in a report: its sections arranged (moved, removed, a standard block added), nothing else changed, a finding's
    parts kept inside "for each finding"; locked, the versions used are fixed (a newer one waits until it is unlocked);
  - in the browser: the Standard blocks page, a new block made and opened in the editor (no brand, no contents),
    the editor's Standard block, a table's columns dragged into order, the report page's Sections dragged and saved.

Made-up records; removes them.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 requests boto3 'psycopg[binary]==3.2.3' pypdf==5.1.0 && python /smoke/content_blocks_smoke.py"
"""
import base64, io, json, re, sys, time
sys.path.insert(0, "/smoke")
import psycopg, requests
from pypdf import PdfReader
from playwright.sync_api import sync_playwright
from stack import open_signed_in

KC, API, APP = "http://localhost:8180/realms/deepdive", "http://localhost:5014", "http://localhost:4200"
PG = "postgresql://deepdive:local-dev-password@localhost:5434/deepdive"
PEOPLE = {"admin": ("tester@example.com", "6xe9MyB81TGS9tHNhrka8941qKy2"), "team": ("reviewer@example.com", "rW3FsZCMmoLBRURZF00RIwqBcxFJ"),  # gitleaks:allow (demo ids)
          "viewer": ("client@client.example", "4XMUzLzExLLxpmra3pj0MmtjQOyD")}  # gitleaks:allow (demo ids)
uid = {w: u for w, (_, u) in PEOPLE.items()}
RUN = f"cb{int(time.time()) % 100000}"
ORG = f"{RUN}.example"
S1, S2, A1, A2, P1, P2 = (f"{RUN}-{x}" for x in ("s1", "s2", "a1", "a2", "p1", "p2"))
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
get = lambda kind, id: (db.execute("select data from records where kind = %s and id = %s", (kind, id)).fetchone() or [None])[0]
now = {"$time": time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime(time.time() - 60))}
pdf_text = lambda b64: "\n".join(p.extract_text() or "" for p in PdfReader(io.BytesIO(base64.b64decode(b64))).pages)
html_of = lambda pid: api("admin", "POST", "/v1/templates/render", {"inspectionId": pid, "format": "html"})[1].get("html", "")
made = []


def block(who, level, title, key, body, org=None, **kw):
    s, r = api(who, "POST", f"/v1/orgs/{org or ORG}/content-blocks", {"level": level, "title": title, "key": key, **kw})
    if s != 200:
        return s, r
    made.append(r["id"])
    s2, _ = api(who, "PUT", f"/v1/templates/{r['id']}", {"template": {"title": title, "body": body}})
    return s2, r


def publish(who, bid):
    return api(who, "POST", f"/v1/templates/{bid}/publish", {})


try:
    put("organisations", ORG, {"name": f"Blocks org {RUN}", "accessModel": "grants", "kind": "enterprise", "memberIds": [], "roles": {}})
    roles = {"admin": ["view", "contribute", "review", "approve", "administer", "manage-access"], "inspector": ["view", "contribute", "review"], "viewer": ["view"]}
    for k, perms in roles.items():
        put("functional_roles", f"{ORG}--{k}", {"orgId": ORG, "key": k, "name": k, "permissions": perms, "version": 1})
    for who, k in (("admin", "admin"), ("team", "inspector"), ("viewer", "viewer")):
        put("memberships", f"{ORG}--{uid[who]}", {"uid": uid[who], "orgId": ORG, "type": "employee", "status": "active", "start": now})
        put("role_grants", f"{RUN}-{who}", {"uid": uid[who], "orgId": ORG, "membershipId": f"{ORG}--{uid[who]}", "roleId": f"{ORG}--{k}",
                                            "scope": {"kind": "org", "id": ORG}, "start": now})
    for sid, name in ((S1, "Made-up North Field"), (S2, "Made-up South Field")):
        put("sites", sid, {"name": name, "domain": ORG, "ownerOrg": ORG})
    put("assets", A1, {"assetName": f"Made-up array one {RUN}", "domain": ORG, "ownerOrg": ORG, "siteId": S1})
    put("assets", A2, {"assetName": f"Made-up array two {RUN}", "domain": ORG, "ownerOrg": ORG, "siteId": S2})
    put("asset_profiles", f"{RUN}-prof", {"domain": ORG, "key": "pv", "title": "Made-up PV", "status": "active", "version": 1,
                                          "references": [{"code": "MADE-UP 100-3", "title": "Made-up thermography standard"}],
                                          "defectClasses": [{"key": "hot-spot", "name": "Hot spot (cell)", "description": "Made-up standard description."}]})
    people = {uid["admin"]: {"role": "owner"}, uid["team"]: {"role": "editor"}}
    put("projects", P1, {"name": "Survey one", "domain": ORG, "ownerOrg": ORG, "assetId": A1, "inspectionDate": "2026-06-16", "people": people,
                         "profile": {"id": f"{RUN}-prof", "key": "pv", "title": "Made-up PV"}})
    put("projects", P2, {"name": "Survey two", "domain": ORG, "ownerOrg": ORG, "assetId": A2, "inspectionDate": "2026-06-17", "people": people})
    put("tags", f"{RUN}-classes", {"projectId": P1, "tags": [{"tag": "Hotspot", "profileClassKey": "hot-spot", "description": "A made-up hot cell.",
                                                              "levels": [{"level": 1, "label": "Minor"}, {"level": 3, "label": "Severe"}]}]})
    for i, pid in enumerate((P1, P1, P2)):
        put("findings", f"{RUN}-f{i}", {"projectId": pid, "assetId": A1 if pid == P1 else A2, "domain": ORG, "defectClass": "Hotspot", "severity": 3,
                                        "severityLabel": "Severe", "status": "open", "note": f"made-up note {i}", "createdAt": {"$time": f"2026-06-1{i}T00:00:00.000Z"}})
    time.sleep(5)

    print("Who keeps standard blocks")
    org_body = [{"id": "sh", "type": "heading", "text": "Safety rules", "level": 1}, {"id": "st", "type": "text", "html": "<p>ORG-SAFETY at {{site.name}}</p>"}]
    s, org_b = block("admin", "organisation", "Safety rules", "safety-rules", org_body, category="Safety", references="Made-up rule 4.1")
    check(f"an administrator makes an organisation block ({s})", s == 200)
    s, r = api("team", "POST", f"/v1/orgs/{ORG}/content-blocks", {"level": "organisation", "title": "x"})
    check(f"a team member doesn't ({s})", s == 403)
    s, site_b = block("team", "site", "Safety rules, North Field", "safety-rules", [{"id": "ss", "type": "text", "html": "<p>SITE-SAFETY v1 at {{site.name}}</p>"}], siteId=S1)
    check(f"the site's team makes the site's own, with the same key ({s})", s == 200)
    s, r = api("viewer", "POST", f"/v1/orgs/{ORG}/content-blocks", {"level": "site", "siteId": S1, "title": "x"})
    check(f"a viewer doesn't ({s})", s == 403)
    s, r = api("team", "POST", f"/v1/orgs/{ORG}/content-blocks", {"level": "site", "siteId": S1, "title": "Again", "key": "safety-rules"})
    check(f"one block per key at a place ({s})", s == 409)
    s, asset_b = block("team", "asset", "Array one history", "asset-history", [{"id": "ah", "type": "text", "html": "<p>ASSET-HISTORY of {{asset.name}}</p>"}], assetId=A1)
    check(f"the asset's team makes the asset's ({s})", s == 200)
    s, r = api("team", "PUT", f"/v1/templates/{site_b['id']}", {"template": {"title": "x", "body": [{"type": "toc"}]}})
    check(f"a block can't hold a contents list ({s}: {r.get('message', '')[:60]})", s == 400)
    s, r = api("team", "PUT", f"/v1/templates/{site_b['id']}", {"template": {"title": "x", "body": [{"type": "content", "key": "safety-rules"}]}})
    check(f"nor another standard block ({s})", s == 400)
    classes_body = [{"id": "ct", "type": "table", "source": "classes", "columns": [{"label": "Class", "field": "name"}, {"label": "What", "field": "description"},
                                                                                  {"label": "Standard", "field": "standardClass"}, {"label": "Levels", "field": "levels"}]},
                    {"id": "cs", "type": "table", "source": "standards", "columns": [{"label": "Code", "field": "code"}, {"label": "Title", "field": "title"}]}]
    s, cls_b = block("admin", "organisation", "Defect classes and standards", "defect-classes", classes_body, category="Defect classes and standards")
    s, draft_b = block("admin", "organisation", "Only a draft", "only-draft", [{"id": "d", "type": "text", "html": "<p>DRAFT-ONLY</p>"}])
    for b in (org_b, site_b, asset_b, cls_b):
        publish("admin", b["id"])
    s, lst = api("team", "GET", f"/v1/orgs/{ORG}/content-blocks")
    check(f"listed for the organisation's people ({len(lst.get('blocks', []))}; who may change each)",
          s == 200 and {b["key"] for b in lst["blocks"]} >= {"safety-rules", "asset-history", "defect-classes"}
          and next(b for b in lst["blocks"] if b["id"] == org_b["id"])["mayChange"] is False
          and next(b for b in lst["blocks"] if b["id"] == site_b["id"])["mayChange"] is True)

    print("In a template, by key: the nearest")
    tpl = {"title": f"Blocks report {RUN}", "body": [
        {"id": "h1", "type": "heading", "text": "Introduction", "level": 1},
        {"id": "t1", "type": "text", "html": "<p>INTRO for {{asset.name}}</p>"},
        {"id": "c1", "type": "content", "key": "safety-rules", "title": "Safety rules"},
        {"id": "c2", "type": "content", "key": "defect-classes", "title": "Classes"},
        {"id": "c3", "type": "content", "key": "only-draft", "title": "Draft"},
        {"id": "h2", "type": "heading", "text": "Findings", "level": 1},
        {"id": "rp", "type": "repeat", "source": "findings", "blocks": [
            {"id": "rf", "type": "fields", "columns": 1, "rows": [{"label": "Class", "field": "finding.class"}]},
            {"id": "rt", "type": "text", "html": "<p>NOTE {{finding.note}}</p>"}]},
        {"id": "t2", "type": "text", "html": "<p>CLOSING</p>"}]}
    s, t = api("admin", "POST", f"/v1/orgs/{ORG}/templates", {"template": tpl})
    tid = t.get("id")
    api("admin", "PUT", f"/v1/templates/{tid}/applies", {"default": True, "industries": [], "assetTypes": [], "standards": [], "siteIds": [], "assetIds": []})
    publish("admin", tid)
    h1, h2 = html_of(P1), html_of(P2)
    check("the North Field's inspection: the site's own block, its placeholders filled in", "SITE-SAFETY v1 at Made-up North Field" in h1 and "ORG-SAFETY" not in h1)
    check("the South Field's: the organisation's", "ORG-SAFETY at Made-up South Field" in h2 and "SITE-SAFETY" not in h2)
    check("a draft-only block isn't used", "DRAFT-ONLY" not in h1)
    check("the inspection's defect classes and standards as content",
          "A made-up hot cell." in h1 and "Hot spot (cell)" in h1 and "1 Minor · 3 Severe" in h1 and "MADE-UP 100-3" in h1 and "Made-up thermography standard" in h1)
    s, r = api("admin", "POST", "/v1/templates/render", {"inspectionId": P1, "format": "check"})
    check(f"the missing one is noted ({[w for w in r.get('warnings', []) if 'Standard block' in w]})", any('Standard block "Draft"' in w for w in r.get("warnings", [])))
    s, r = api("admin", "POST", "/v1/templates/render", {"template": {"title": "x", "body": [{"type": "content", "blockId": org_b["id"]}]}, "inspectionId": P1, "format": "html"})
    check("by id: that block, whatever the site has", "ORG-SAFETY at Made-up North Field" in r.get("html", ""))
    s, r = api("team", "GET", f"/v1/inspections/{P1}/content-blocks")
    near = {b["id"]: b["nearest"] for b in r.get("blocks", [])}
    check(f"what an inspection's reports can use, nearest marked ({s})", near.get(site_b["id"]) is True and near.get(org_b["id"]) is False
          and near.get(asset_b["id"]) is True and draft_b["id"] not in near)

    print("In a report: sections arranged, versions fixed when locked")
    s, rep = api("team", "POST", f"/v1/inspections/{P1}/html-reports", {"name": f"Report {RUN}"})
    rid = rep.get("id")
    s, g = api("team", "GET", f"/v1/html-reports/{rid}")
    body = g.get("body", [])
    check(f"the report's sections and the standard blocks it uses ({list(g.get('standardBlocks', {}))})",
          [b["id"] for b in body][:3] == ["h1", "t1", "c1"] and g["standardBlocks"].get("c1", {}).get("blockId") == site_b["id"])
    api("team", "PUT", f"/v1/html-reports/{rid}/texts", {"texts": {"t2": "<p>CLOSING edited</p>"}})
    by = {b["id"]: b for b in body}
    rp = json.loads(json.dumps(by["rp"])); rp["blocks"] = list(reversed(rp["blocks"]))
    new_body = [by["h2"], rp, by["h1"], by["c1"], by["t2"], {"id": "add1", "type": "content", "key": "asset-history", "title": "History"}]
    s, r = api("team", "PUT", f"/v1/html-reports/{rid}/arrangement", {"body": new_body})
    check(f"moved, removed (the intro text, two blocks), a standard block added, a finding's parts reordered ({s} {r.get('message', '')})", s == 200)
    s, g = api("team", "GET", f"/v1/html-reports/{rid}")
    check("kept so", [b["id"] for b in g["body"]] == ["h2", "rp", "h1", "c1", "t2", "add1"] and [b["id"] for b in g["body"][1]["blocks"]] == ["rt", "rf"])
    check("the wording edits of the blocks still there kept", any(w["id"] == "t2" and w["edited"] for w in g["wording"]))
    bad_set = json.loads(json.dumps(new_body)); bad_set[2]["text"] = "Renamed"
    s1, _ = api("team", "PUT", f"/v1/html-reports/{rid}/arrangement", {"body": bad_set})
    s2, _ = api("team", "PUT", f"/v1/html-reports/{rid}/arrangement", {"body": new_body + [{"id": "x1", "type": "text", "html": "<p>new</p>"}]})
    out = json.loads(json.dumps(new_body)); moved = out[1]["blocks"].pop(); out.append(moved)
    s3, r3 = api("team", "PUT", f"/v1/html-reports/{rid}/arrangement", {"body": out})
    s4, _ = api("team", "PUT", f"/v1/html-reports/{rid}/arrangement", {"body": new_body + [{"id": "x2", "type": "content", "key": "no-such-block"}]})
    s5, _ = api("team", "PUT", f"/v1/html-reports/{rid}/arrangement", {"body": new_body + [{"id": "x3", "type": "content", "key": "only-draft"}]})
    check(f"not a block's settings ({s1}), nor a new block other than a standard one ({s2})", s1 == 400 and s2 == 400)
    check(f"a finding's part stays inside 'for each finding' ({s3}: {r3.get('message', '')[:50]})", s3 == 400)
    check(f"only standard blocks it may use, published ({s4}, {s5})", s4 == 400 and s5 == 400)
    s, r = api("viewer", "PUT", f"/v1/html-reports/{rid}/arrangement", {"body": new_body})
    check(f"only the inspection's team arranges ({s})", s in (403, 404))
    s, pdf = api("team", "GET", f"/v1/html-reports/{rid}/pdf?which=draft")
    tx = pdf_text(pdf.get("pdf", ""))
    check("the draft: arranged, with its standard blocks", tx.find("Findings") < tx.find("Introduction") and "SITE-SAFETY v1" in tx
          and "ASSET-HISTORY of Made-up array one" in tx and "INTRO for" not in tx and "CLOSING edited" in tx)
    s, r = api("team", "POST", f"/v1/html-reports/{rid}/lock", {"lock": True})
    check(f"locked ({s})", s == 200 and r.get("locked"))
    s, _ = api("team", "PUT", f"/v1/templates/{site_b['id']}", {"template": {"title": "Safety rules, North Field", "body": [{"id": "ss", "type": "text", "html": "<p>SITE-SAFETY v2 at {{site.name}}</p>"}]}})
    publish("team", site_b["id"])
    s, r = api("team", "PUT", f"/v1/html-reports/{rid}/arrangement", {"body": new_body})
    check(f"not arranged while locked ({s})", s == 409)
    s, pdf = api("team", "GET", f"/v1/html-reports/{rid}/pdf?which=draft")
    tx = pdf_text(pdf.get("pdf", ""))
    check("locked: the version it was locked with (v1), not the newer one", "SITE-SAFETY v1" in tx and "SITE-SAFETY v2" not in tx)
    api("team", "POST", f"/v1/html-reports/{rid}/lock", {"lock": False})
    s, pdf = api("team", "GET", f"/v1/html-reports/{rid}/pdf?which=draft")
    check("unlocked: the latest (v2)", "SITE-SAFETY v2" in pdf_text(pdf.get("pdf", "")))
    api("team", "POST", f"/v1/templates/{site_b['id']}/retire", {"retired": True})
    check("the site's retired: the organisation's again", "ORG-SAFETY at Made-up North Field" in html_of(P1))
    api("team", "POST", f"/v1/templates/{site_b['id']}/retire", {"retired": False})
    s, l = api("admin", "GET", f"/v1/orgs/{ORG}/templates")
    check("blocks aren't listed as templates", all(t.get("kind") != "block" for t in l))

    print("In the browser")
    with sync_playwright() as pw:
        b = pw.chromium.launch()
        ctx, page, errors = open_signed_in(b, PEOPLE["admin"][0], wait_ms=3000, viewport={"width": 1440, "height": 1300})
        try:
            # the page shows the tester's own organisation (example.com): a made-up block there, removed after
            s, own = block("admin", "organisation", "Safety rules", f"{RUN}-safety", org_body, org="example.com", category="Safety")
            page.goto(f"{APP}/dashboard/admin/blocks", wait_until="load")
            try:
                page.wait_for_selector(f"[data-block='Safety rules'] >> text={RUN}-safety", timeout=20000)
            except Exception:
                pass
            on_page = page.locator(f"[data-block='Safety rules']:has-text('{RUN}-safety')").count() > 0
            if on_page:
                check("the Standard blocks page lists them, with their level", page.locator(f"[data-block='Safety rules']:has-text('{RUN}-safety') [data-level=organisation]").count() == 1)
                page.locator("[data-act=new-block]").click()
                page.fill("[data-field=title]", f"Made-up scope {RUN}")
                check(f"the key follows the title ({page.input_value('[data-field=key]')})", page.input_value("[data-field=key]") == f"made-up-scope-{RUN}")
                page.locator("[data-act=create-block]").click()
                page.wait_for_url("**/dashboard/templates/*/edit**", timeout=30000)
                bid = page.url.split("/templates/")[1].split("/")[0]; made.append(bid)
                page.wait_for_selector("[data-part=level]", timeout=30000)
                check(f"made and opened in the editor ({page.locator('[data-part=level]').inner_text()})", "organisation standard block" in page.locator("[data-part=level]").inner_text().lower())
                tabs = page.locator("[role=tab]").all_inner_texts()
                check(f"no brand, no contents list, no standard block inside ({tabs})", not any("Brand" in x for x in tabs)
                      and page.locator("[data-palette=toc]").count() == 0 and page.locator("[data-palette=content]").count() == 0)
                page.screenshot(path="/out/content-block-editor.png")
            else:
                check("the Standard blocks page (opened for the made-up organisation)", False)

            # the template editor: a Standard block, its choice, a table's columns dragged
            page.goto(f"{APP}/dashboard/templates/{tid}/edit", wait_until="load")
            page.wait_for_selector("[data-palette=content]", timeout=30000)
            page.locator("[data-id=c1] .bl__row").click()
            page.wait_for_selector("[data-prop=content-block]", timeout=10000)
            page.locator("[data-prop=content-block]").click()
            opts = page.locator("mat-option").all_inner_texts()
            check(f"the editor's Standard block offers the nearest by key and each one ({len(opts)} choices)",
                  any("Safety rules" in o and "version" in o for o in opts) and any("North Field" in o for o in opts))
            page.keyboard.press("Escape")
            # a table block with columns: from the classes block? the template has none: add one
            page.locator("[data-palette=table]").click()
            page.wait_for_selector("[data-part=table-columns] [data-column]", timeout=10000)
            cols = lambda: page.locator("[data-part=table-columns] [data-column]").evaluate_all("els => els.map(e => e.dataset.column)")
            before = cols()
            src = page.locator(f"[data-part=table-columns] [data-column='{before[-1]}'] .grip").bounding_box()
            dst = page.locator(f"[data-part=table-columns] [data-column='{before[0]}']").bounding_box()
            page.mouse.move(src["x"] + 6, src["y"] + 6); page.mouse.down(); page.mouse.move(src["x"] + 6, src["y"] - 4, steps=4)
            page.mouse.move(dst["x"] + 20, dst["y"] + 2, steps=12); page.mouse.up(); page.wait_for_timeout(400)
            check(f"a table's columns dragged into order ({before} → {cols()})", cols()[0] == before[-1] and len(cols()) == len(before))

            # the report page: Sections
            page.goto(f"{APP}/dashboard/reports/{rid}", wait_until="load")
            page.wait_for_selector("[role=tab]:has-text('Sections')", timeout=60000)
            page.locator("[role=tab]:has-text('Sections')").click()
            page.wait_for_selector("[data-part=arrange] [data-id=h2]", timeout=20000)
            top = lambda: page.locator("[data-part=arrange] [data-list=body] > [data-id]").evaluate_all("els => els.map(e => e.dataset.id)")
            before = top()
            src = page.locator("[data-part=arrange] [data-id=t2] > .bl__row .bl__grip").bounding_box()
            dst = page.locator(f"[data-part=arrange] [data-id={before[0]}] > .bl__row").bounding_box()
            page.mouse.move(src["x"] + 6, src["y"] + 6); page.mouse.down(); page.mouse.move(src["x"] + 6, src["y"] - 4, steps=4)
            page.mouse.move(dst["x"] + 30, dst["y"] + 2, steps=14); page.mouse.up(); page.wait_for_timeout(400)
            after = top()
            check(f"a section dragged to the top ({before} → {after})", after[0] == "t2" and sorted(after) == sorted(before))
            page.locator("[data-act=add-standard]").click()
            page.locator("[data-standard='defect-classes']").click()
            check("a standard block added from the menu", len(top()) == len(before) + 1 or page.locator("[data-part=arrange] [data-block=content]").count() >= 4)
            page.screenshot(path="/out/report-sections.png")
            page.locator("[data-act=save-arrangement]").click()
            page.wait_for_timeout(2500)
            s, g = api("team", "GET", f"/v1/html-reports/{rid}")
            ids = [x["id"] for x in g["body"]]
            check(f"saved ({ids})", ids[0] == "t2" and sum(1 for x in g["body"] if x["type"] == "content") == 3)
            check(f"no page errors ({errors[:2]})", not errors)
        finally:
            ctx.close(); b.close()
finally:
    db.execute("delete from records where id like %s", (f"{RUN}%",))
    for i in made:
        db.execute("delete from records where kind = 'html_templates' and id = %s", (i,))
        db.execute("delete from records where kind = 'html_template_versions' and data->>'templateId' = %s", (i,))
    db.execute("delete from records where kind in ('html_templates', 'html_template_versions', 'role_grants', 'memberships', 'functional_roles') and "
               "(data->>'orgId' = %s)", (ORG,))
    db.execute("delete from records where kind in ('reports', 'seals', 'findings', 'tags') and (data->>'projectId' like %s or data->'reportData'->>'projectId' like %s)",
               (f"{RUN}%", f"{RUN}%"))

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
