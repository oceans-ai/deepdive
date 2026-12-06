"""The standards an inspection applies, chosen per inspection (functions/src/standards-applied.ts; api/inspections.ts
standards; reports' standards and classes; the history; the profile editor's flags, the inspection form, Review's
classes), on the dev stack:

  - a new inspection applies its profile's always standards and those ticked by default, unless it chooses; a client's
    specification can be added; a standard that isn't the profile's (and isn't marked as the client's) is refused; the
    always ones can't be left out;
  - changed later (recorded in its history); not once sealed; "Repeat" (copy-from) brings the last one's;
  - a client's default standards: set on the client (checked); a new inspection of its asset starts from them (the
    profile's among them as such, the others as the client's specifications, the always ones added);
  - reports list only those applied (the client's marked), and leave out classes of standards not applied unless a
    finding uses them;
  - in the browser: the inspection form's "Standards applied" (the profile's, ticked as applied; changed and saved);
    Review offers only the classes of the standards applied; the profile editor's flags; the library's wind turbine.

Made-up records; removes them. The demo inspections and their classes are put back as they were.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 requests 'psycopg[binary]==3.2.3' && python /smoke/standards_applied_smoke.py"
"""
import json, re, sys, time
sys.path.insert(0, "/smoke")
import psycopg, requests
from playwright.sync_api import sync_playwright
from stack import PEOPLE, open_signed_in

KC, API, APP = "http://localhost:8180/realms/deepdive", "http://localhost:5014", "http://localhost:4200"
PG = "postgresql://deepdive:local-dev-password@localhost:5434/deepdive"
AO = ("tester@example.com", PEOPLE["tester@example.com"])
RUN = f"sa{int(time.time()) % 100000}"
ORG = f"{RUN}.example"
PROFILE = f"example.com__{RUN}-p__v1"
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}")


tok = requests.post(f"{KC}/protocol/openid-connect/token", data={"grant_type": "password", "client_id": "deepdive-app", "username": AO[0],
                                                                "password": "local-dev-password"}, timeout=30).json()["access_token"]


def api(method, path, body=None):
    r = requests.request(method, f"{API}{path}", json=body, headers={"Authorization": f"Bearer {tok}"}, timeout=120)
    try:
        return r.status_code, r.json()
    except Exception:
        return r.status_code, {"text": r.text[:200]}


db = psycopg.connect(PG, autocommit=True)
put = lambda kind, id, data: db.execute("insert into records (kind, id, data) values (%s, %s, %s) on conflict (kind, id) do update set data = excluded.data",
                                        (kind, id, json.dumps(data)))
get = lambda kind, id: (db.execute("select data from records where kind = %s and id = %s", (kind, id)).fetchone() or [None])[0]
now = {"$time": time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime(time.time() - 60))}
codes = lambda p: [s["code"] for s in (get("projects", p) or {}).get("standards") or []]
made = []
client_was = []

DEMO_W, DEMO_S = "demo-demo-tur-2026", None
demo_tags = db.execute("select id, data from records where kind = 'tags' and data->>'projectId' = %s", (DEMO_W,)).fetchone()
demo_w = get("projects", DEMO_W)
solar_insp = db.execute("select id, data from records where kind = 'projects' and data->>'domain' = 'example.com' and data->'profile'->>'key' = 'solar-pv-block' "
                        "and coalesce(data->>'deleted', 'false') <> 'true' limit 1").fetchone()
demo_f = db.execute("select id, data from records where kind = 'findings' and data->>'projectId' = %s and data->>'imageId' is not null "
                    "and data->>'defectClass' = 'Crack' limit 1", (DEMO_W,)).fetchone()

try:
    put("organisations", ORG, {"name": f"Standards {RUN}", "accessModel": "grants", "kind": "enterprise", "memberIds": [], "roles": {}, "packs": ["wind"]})
    put("functional_roles", f"{ORG}--mgr", {"orgId": ORG, "key": "mgr", "name": "mgr", "permissions": ["view", "contribute", "review", "approve"], "version": 1})
    put("memberships", f"{ORG}--{AO[1]}", {"uid": AO[1], "orgId": ORG, "type": "employee", "status": "active", "start": now})
    put("role_grants", f"{RUN}-g", {"uid": AO[1], "orgId": ORG, "membershipId": f"{ORG}--{AO[1]}", "roleId": f"{ORG}--mgr", "scope": {"kind": "org", "id": ORG}, "start": now})
    # in the demo organisation (its team roles), removed afterwards
    put("assets", f"{RUN}-tur", {"assetName": f"Made-up turbine {RUN}", "domain": "example.com", "siteId": "demo-site-1", "assetClass": "wind-turbine",
                                 "users": [AO[1]], "createdBy": AO[1]})
    put("asset_profiles", PROFILE, {"domain": "example.com", "key": f"{RUN}-p", "version": 1, "status": "active", "title": "Made-up turbine profile",
                                    "severityScale": {"name": "Made-up", "levels": [{"level": 1, "label": "Minor", "condition": "minor"}]},
                                    "references": [{"code": "MU-OWN", "title": "Made-up own procedure", "always": True},
                                                   {"code": "MU-BLADE", "title": "Made-up blade standard"},
                                                   {"code": "MU-COAT", "title": "Made-up coating standard", "byDefault": False}],
                                    "defectClasses": [{"key": "le", "name": "Made-up erosion", "standards": ["MU-BLADE"]},
                                                      {"key": "co", "name": "Made-up coating", "standards": ["MU-COAT"]},
                                                      {"key": "cr", "name": "Made-up crack"}], "components": []})
    time.sleep(3)
    prof = {"id": PROFILE, "key": f"{RUN}-p", "version": 1, "title": "Made-up turbine profile"}
    classes = [{"tag": "Made-up erosion", "standards": ["MU-BLADE"], "profileClassKey": "le"}, {"tag": "Made-up coating", "standards": ["MU-COAT"], "profileClassKey": "co"},
               {"tag": "Made-up crack", "profileClassKey": "cr"}]
    new = lambda name, **b: api("POST", f"/v1/assets/{RUN}-tur/inspections", {"name": f"{name} {RUN}", "inspectionDate": "2026-06-16", "profile": prof, "classes": classes, **b})

    print("A new inspection")
    s, b = new("Defaults"); p1 = b.get("id"); made.append(p1)
    check(f"applies the always one and those ticked by default ({s}, {codes(p1)})", s == 201 and codes(p1) == ["MU-OWN", "MU-BLADE"])
    s, b = new("Chosen", standards=["MU-COAT", {"code": "CS-BLD-002", "title": "Made-up client blade spec", "custom": True}]); p2 = b.get("id"); made.append(p2)
    st = (get("projects", p2) or {}).get("standards") or []
    check(f"chosen, with the client's specification; the always one put in ({codes(p2)})", codes(p2) == ["MU-OWN", "MU-COAT", "CS-BLD-002"]
          and st[2].get("custom") is True)
    s, b = new("Unknown", standards=["MU-NOPE"])
    check(f"a standard that isn't the profile's refused ({s}: {str(b)[:80]})", s == 400 and "client" in str(b))

    print("A client's defaults")
    put("assets-company", f"{RUN}-client", {"companyName": f"Made-up client {RUN}", "domain": "example.com", "users": [AO[1]], "createdBy": AO[1]})
    time.sleep(1)
    s, _ = api("PATCH", f"/v1/clients/{RUN}-client", {"defaultStandards": ["MU-BLADE", {"code": "CS-K-7", "title": "Made-up client spec", "custom": True}]})
    sb = api("PATCH", f"/v1/clients/{RUN}-client", {"defaultStandards": [{"code": ""}]})[0]
    check(f"set on the client, checked ({s}, {sb})", s == 200 and [d["code"] for d in (get("assets-company", f"{RUN}-client") or {}).get("defaultStandards", [])] == ["MU-BLADE", "CS-K-7"] and sb == 400)
    db.execute("update records set data = data || %s::jsonb where kind = 'assets' and id = %s", (json.dumps({"companyId": f"{RUN}-client"}), f"{RUN}-tur"))
    time.sleep(1)
    s, b = new("Client"); p3 = b.get("id"); made.append(p3)
    st3 = (get("projects", p3) or {}).get("standards") or []
    check(f"a new inspection of its asset starts from them ({codes(p3)})", codes(p3) == ["MU-OWN", "MU-BLADE", "CS-K-7"] and st3[2].get("custom") is True and not st3[1].get("custom"))
    db.execute("update records set data = data - 'companyId' where kind = 'assets' and id = %s", (f"{RUN}-tur",))

    print("Changed later")
    s, _ = api("PATCH", f"/v1/inspections/{p1}", {"standards": ["MU-COAT"]})
    check(f"changed; the always one kept ({s}, {codes(p1)})", s == 200 and codes(p1) == ["MU-OWN", "MU-COAT"])
    time.sleep(4)
    audit = [a for a in db.execute("select data from records where kind = 'audit' and data->>'projectId' = %s", (p1,)).fetchall()]
    check("in its history", any("Standards applied" in (a[0].get("summary") or "") for a in audit))
    s, b = api("POST", f"/v1/inspections/{p2}/copy-from", {"from": p1, "standards": True})
    check(f"“Repeat” brings the last one's ({b.get('standards')}, {codes(p2)})", s == 200 and codes(p2) == ["MU-OWN", "MU-COAT"])
    db.execute("update records set data = data || %s::jsonb where kind = 'projects' and id = %s", (json.dumps({"sealed": {"revision": 1}}), p2))
    s, b = api("PATCH", f"/v1/inspections/{p2}", {"standards": ["MU-BLADE"]})
    check(f"not once sealed ({s})", s == 409 and "change request" in str(b))

    print("Reports")
    api("PATCH", f"/v1/inspections/{p1}", {"standards": ["MU-COAT", {"code": "CS-BLD-002", "title": "Made-up client blade spec", "custom": True}]})
    put("findings", f"{RUN}-f1", {"projectId": p1, "assetId": f"{RUN}-tur", "domain": "example.com", "defectClass": "Made-up erosion", "severity": 1, "status": "open", "createdAt": now})
    time.sleep(2)
    tpl = {"title": "x", "body": [
        {"type": "table", "source": "standards", "columns": [{"label": "Code", "field": "code"}, {"label": "Spec", "field": "custom"}]},
        {"type": "table", "source": "classes", "columns": [{"label": "Class", "field": "name"}]},
        {"type": "text", "html": "<p>STD: {{inspection.standard}}</p>"}]}
    h = re.sub(r"<[^>]+>", " ", api("POST", "/v1/templates/render", {"template": tpl, "inspectionId": p1, "format": "html"})[1].get("html", ""))
    check("only those applied, the client's marked", "MU-COAT" in h and "CS-BLD-002" in h and "Client specification" in h and "MU-BLADE" not in h
          and "informed by MU-OWN, MU-COAT, CS-BLD-002" in h)
    check("classes of standards not applied left out, unless a finding uses them", "Made-up coating" in h and "Made-up crack" in h and "Made-up erosion" in h)
    db.execute("delete from records where kind = 'findings' and id = %s", (f"{RUN}-f1",))
    h = re.sub(r"<[^>]+>", " ", api("POST", "/v1/templates/render", {"template": tpl, "inspectionId": p1, "format": "html"})[1].get("html", ""))
    check("and without the finding, not listed", "Made-up erosion" not in h)

    print("In the browser")
    lib = db.execute("select data from records where kind = 'profile_library' and data->>'key' = 'wind-turbine' order by (data->>'version')::int desc limit 1").fetchone()[0]
    by = {c["name"]: c.get("standards") for c in lib["defectClasses"]}
    check("the library's wind turbine: classes by standard", by.get("Leading edge erosion") == ["DNV-ST-0376"] and by.get("Scour") == ["DNV-ST-0126"]
          and not by.get("Crack") and any(r["code"] == "EN 13306" and r.get("byDefault") is False for r in lib["references"]))
    with sync_playwright() as p:
        b = p.chromium.launch()
        ctx, page, errors = open_signed_in(b, AO[0], wait_ms=2500, viewport={"width": 1500, "height": 1100})
        try:
            if solar_insp:
                sid = solar_insp[0]
                page.goto(f"{APP}/dashboard/projects/{sid}/details", wait_until="load")
                page.wait_for_selector("[data-part=standards-applied] [data-standard]", timeout=40000); page.wait_for_timeout(800)
                boxes = page.locator("[data-part=standards-applied] [data-standard]")
                listed = boxes.evaluate_all("els => els.map(e => e.dataset.standard)")
                ticked = page.locator("[data-part=standards-applied] [data-standard] input:checked").count()
                check(f"the form: the profile's standards, all applied (an older inspection) ({listed})", len(listed) >= 2 and ticked == len(listed))
                first = page.locator("[data-part=standards-applied] [data-standard] input:not([disabled])").first
                first.uncheck(); page.wait_for_timeout(200)
                page.locator("[data-act=client-spec]").click()
                page.locator("[data-part=spec-code]").fill("CS-PV-01"); page.locator("[data-part=spec-title]").fill("Made-up client PV spec")
                page.locator("[data-act=add-spec]").click(); page.wait_for_timeout(200)
                page.screenshot(path="/out/standards_applied_form.png")
                page.locator("button[type=submit]:has-text('Save'), button:has-text('Save')").first.click(); page.wait_for_timeout(2000)
                c = codes(sid)
                check(f"changed and saved ({c})", "CS-PV-01" in c and len(c) == len(listed))
            # a client's defaults: on its page, and a new inspection of its asset starts from them
            sol_asset = db.execute("select id, data->>'companyId' from records where kind = 'assets' and data->>'domain' = 'example.com' "
                                   "and (data->>'assetClass' = 'solar-block' or data->>'assetType' = 'solar') and data->>'companyId' is not null limit 1").fetchone()
            if sol_asset:
                client_was.append((sol_asset[1], get("assets-company", sol_asset[1])))
                page.goto(f"{APP}/dashboard/clients/{sol_asset[1]}", wait_until="load")
                page.wait_for_selector("[data-part=client-standards]", timeout=40000); page.wait_for_timeout(800)
                page.locator("[data-part=client-standard-pick]").select_option("IEC 62446-1")
                page.locator("[data-part=client-spec-code]").fill("CS-PV-9"); page.locator("[data-part=client-standards] button:has-text('Add')").click()
                page.locator("[data-act=save-client-standards]").click(); page.wait_for_timeout(1500)
                ds = [d["code"] for d in (get("assets-company", sol_asset[1]) or {}).get("defaultStandards", [])]
                check(f"the client page sets them ({ds})", ds == ["IEC 62446-1", "CS-PV-9"])
                page.screenshot(path="/out/standards_client.png")
                page.goto(f"{APP}/dashboard/assets/{sol_asset[0]}/inspections/new", wait_until="load")
                page.wait_for_selector("[data-part=standards-applied] [data-standard]", timeout=40000); page.wait_for_timeout(1200)
                # not "Repeat" (that starts from the last inspection's): a kind of its own
                page.locator(".kinds button.kind:not(:has(mat-icon))").first.click(); page.wait_for_timeout(400)
                on = page.locator("[data-part=standards-applied] [data-standard]:has(input:checked)").evaluate_all("els => els.map(e => e.dataset.standard)")
                print("    hint:", page.locator("[data-part=standards-from]").inner_text()[:120])
                check(f"a new inspection of its asset starts from them ({on})", "IEC 62446-1" in on and "CS-PV-9" in on and "IEC TS 62446-3" not in on
                      and "defaults" in page.locator("[data-part=standards-from]").inner_text())
            # Review: a class of a standard not applied isn't offered
            tags = json.loads(json.dumps(demo_tags[1]))
            other = next(t for t in tags["tags"] if t.get("tag") != "Crack" and t.get("status") == "active")
            other["standards"] = ["MU-NOT-APPLIED"]
            put("tags", demo_tags[0], tags)
            put("projects", DEMO_W, {**demo_w, "standards": [{"code": "MU-APPLIED", "title": "Made-up"}]})
            time.sleep(1.5)
            page.goto(f"{APP}/dashboard/projects/{DEMO_W}/review?item=images_{demo_f[1]['imageId']}&finding={demo_f[0]}", wait_until="load")
            page.wait_for_selector("#fp-class", timeout=60000); page.wait_for_timeout(1000)
            opts = page.locator("#fp-class option").all_inner_texts()
            check(f"Review offers only the classes of the standards applied ({other['tag']} not in {opts})", other["tag"] not in " ".join(opts) and any("Crack" in o for o in opts))
            put("tags", demo_tags[0], demo_tags[1]); put("projects", DEMO_W, demo_w)
            time.sleep(1.5)
            page.goto(f"{APP}/dashboard/projects/{DEMO_W}/review?item=images_{demo_f[1]['imageId']}&finding={demo_f[0]}", wait_until="load")
            page.wait_for_selector("#fp-class", timeout=60000); page.wait_for_timeout(1000)
            check("and back as it was", other["tag"] in " ".join(page.locator("#fp-class option").all_inner_texts()))
            if solar_insp:
                page.goto(f"{APP}/dashboard/admin/profiles/solar-pv-block", wait_until="load")
                page.wait_for_selector("[data-reference]", timeout=40000)
                check("the profile shows how each standard is used", "Ticked for new inspections" in page.locator("[data-reference]").first.inner_text())
                page.locator("button:has-text('Edit')").first.click()
                page.wait_for_selector("[data-part=ref-always]", timeout=10000)
                check("the editor: always applied, ticked for new inspections, classes by standard",
                      page.locator("[data-part=ref-always]").count() >= 1 and page.locator("[data-part=ref-default]").count() >= 1
                      and page.locator("[data-class-standards]").count() >= 1)
                page.screenshot(path="/out/standards_applied_editor.png")
                page.locator("button:has-text('Cancel')").first.click()
            check(f"no page errors ({errors[:2]})", not errors)
        finally:
            ctx.close(); b.close()
finally:
    for cid, rec in client_was:
        if rec: put("assets-company", cid, rec)
    if solar_insp: put("projects", solar_insp[0], solar_insp[1])
    if demo_tags: put("tags", demo_tags[0], demo_tags[1])
    put("projects", DEMO_W, demo_w)
    for pid in [m for m in made if m]:
        for k in ("tags", "reports", "audit", "findings"):
            db.execute("delete from records where kind = %s and data->>'projectId' = %s", (k, pid))
        db.execute("delete from records where kind = 'projects' and id = %s", (pid,))
        db.execute("delete from records where kind like 'project-%%' and data->>'projectId' = %s", (pid,))
    db.execute("delete from records where id like %s", (f"{RUN}%",))
    db.execute("delete from records where id like %s", (f"{ORG}%",))
    db.execute("delete from records where kind = 'asset_profiles' and id = %s", (PROFILE,))
    db.execute("delete from records where kind in ('role_grants', 'memberships', 'functional_roles') and data->>'orgId' = %s", (ORG,))

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
