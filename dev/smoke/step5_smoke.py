"""Help and setup step 5 (decided 2026-11-30), on the dev stack:

  - the sample organisation (functions/src/sample/sample-org.ts): only operators add it; made as queued work with its
    profiles, a site, three assets, inspections with openly licensed photos (their credit in their names) and reviewed
    findings on their components, UT campaigns two years apart; the operator who added it joins it; Operator ›
    Installation says it is ready and opens it: Home there with the sample's banner and its assets; Switch
    organisation back; removed with everything (records, files), its people sent home;
  - switching organisations (PUT /v1/me/home): only to one's own;
  - errors link to help: the API names the article (an Enterprise feature: editions); an error's message in the app
    has Help (the screen's help, or the article the API named) and Report a problem (the dialog with the error and the
    last errors the app saw);
  - Report a problem (functions/src/api/problems.ts): from the help menu, emailed to the support contact, kept for
    operators (Operator › Problems: marked done); at most ten an hour.

A made-up operator; puts example.com and the installation back.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \\
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 requests boto3 'psycopg[binary]==3.2.3' && python /smoke/step5_smoke.py"
"""
import json, sys, time
sys.path.insert(0, "/smoke")
import psycopg, requests
from playwright.sync_api import sync_playwright
from stack import api, ensure_person, open_signed_in, s3_keys, sign_in

DB = psycopg.connect("postgresql://deepdive:local-dev-password@localhost:5434/deepdive", autocommit=True)
ORG, MAIL, APP = "example.com", "http://localhost:8026", "http://localhost:4200"
RUN = f"s5{int(time.time()) % 100000}"
OP = f"{RUN}-operator@example.com"
results = []
put = lambda kind, id, data: DB.execute("insert into records (kind, id, data) values (%s, %s, %s) on conflict (kind, id) do update set data = excluded.data", (kind, id, json.dumps(data)))
get = lambda kind, id: (DB.execute("select data from records where kind = %s and id = %s", (kind, id)).fetchone() or [None])[0]


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}", flush=True)


sample_before = get("installation", "sample") or get("installation", "sample-renewables")
support_before = get("installation", "support")
op_uid = ensure_person(OP)
now = {"$time": "2026-11-01T00:00:00Z"}
try:
    # a made-up operator who works for example.com (a member, viewing)
    put("operators", op_uid, {"uid": op_uid, "email": OP, "name": "Made-up operator", "createdBy": "smoke"})
    put("users", op_uid, {"email": OP, "displayName": "Made-up Operator", "domain": ORG})
    put("memberships", f"{ORG}--{op_uid}", {"uid": op_uid, "orgId": ORG, "type": "employee", "status": "active", "start": now})
    put("role_grants", f"{RUN}-g-op", {"uid": op_uid, "orgId": ORG, "membershipId": f"{ORG}--{op_uid}", "roleId": f"{ORG}--viewer", "scope": {"kind": "org", "id": ORG}, "start": now})
    T = sign_in(OP, "made-up-pass-1")
    NOT = sign_in("reviewer@example.com")
    if sample_before:
        for k in ("oil-gas", "renewables"):
            api(sign_in("tester@example.com"), "DELETE", f"/operator/samples/{k}?anyway=true")

    print("The sample organisation")
    s, _ = api(NOT, "POST", "/operator/samples/oil-gas")
    check(f"only operators add it ({s})", s == 403)
    s, r = api(T, "POST", "/operator/samples/oil-gas")
    check(f"queued ({s} {r.get('state')})", s == 201 and r.get("state") == "building")
    org = r.get("orgId")
    end = time.time() + 300
    while time.time() < end and (r.get("state") == "building"):
        time.sleep(3); _, all_ = api(T, "GET", "/operator/samples"); r = next(x for x in all_["samples"] if x["key"] == "oil-gas")
    check(f"made ({r.get('state')} {r.get('error') or ''})", r.get("state") == "ready")
    q = lambda sql, *a: DB.execute(sql, a).fetchall()
    assets = [x[0] for x in q("select data->>'assetName' from records where kind = 'assets' and data->>'domain' = %s order by 1", org)]
    pids = [x[0] for x in q("select id from records where kind = 'projects' and data->>'domain' = %s", org)]
    fs = q("select data from records where kind = 'findings' and data->>'projectId' = any(%s)", pids)
    imgs = q("select data from records where kind = 'images' and data->>'projectId' = any(%s)", pids)
    ut = q("select count(*) from records where kind = 'ut_readings' and data->>'projectId' = any(%s)", pids)[0][0]
    check(f"its assets, inspections, profiles ({assets}, {len(pids)} inspections, {q('select count(*) from records where kind = %s and data->>%s = %s', 'asset_profiles', 'domain', org)[0][0]} profiles)",
          assets == ["P-2101 crude overhead piping", "T-301 crude storage tank", "V-101 HP separator"] and len(pids) == 7)
    check(f"photos prepared, each crediting its author and licence ({len(imgs)})",
          len(imgs) == 6 and all(i[0].get("mediumFileUrl") and "CC" in i[0]["fileName"] for i in imgs))
    check(f"findings reviewed, on their components ({len(fs)})", len(fs) == 6 and all(f[0].get("reviewStatus") == "reviewed" and f[0].get("manualTagIds") for f in fs))
    check(f"UT readings over two campaigns ({ut})", ut == 16)
    s, mine = api(T, "GET", "/me/organisations")
    check(f"the operator joined it ({[(o['name'], o['home']) for o in mine.get('organisations', [])]})",
          any(o["id"] == org and o["sample"] for o in mine["organisations"]) and any(o["id"] == ORG and o["home"] for o in mine["organisations"]))
    s, _ = api(NOT, "PUT", "/me/home", {"orgId": org})
    check(f"someone not in it can't switch to it ({s})", s == 403)

    print("In the app")
    with sync_playwright() as p:
        b = p.chromium.launch()
        ctx, page, errors = open_signed_in(b, OP, "/operator#installation", password="made-up-pass-1", wait_ms=6000, viewport={"width": 1400, "height": 1000})
        page.locator("[data-sample=oil-gas] [data-part=sample-state][data-state=ready]").wait_for(timeout=60000)
        page.screenshot(path="/out/step5-sample-card.png")
        page.click("[data-sample=oil-gas] [data-act=sample-open]")
        page.locator("[data-part=sample-banner]").wait_for(timeout=60000); page.wait_for_timeout(4000)
        body = page.locator("body").inner_text()
        check("Open it: Home in the sample, its banner and its assets", "V-101 HP separator" in body and "made up" in page.locator("[data-part=sample-banner]").inner_text())
        page.screenshot(path="/out/step5-sample-home.png")
        page.click("[data-act=switch-org]"); page.click(f"[data-org='{ORG}']")
        page.wait_for_load_state("load"); page.wait_for_timeout(5000)
        check(f"Switch organisation back ({(get('users', op_uid) or {}).get('domain')})", (get("users", op_uid) or {}).get("domain") == ORG and page.locator("[data-part=sample-banner]").count() == 0)

        print("Errors link to help; Report a problem")
        tier = (get("installation", "edition") or {}).get("level") or "community"
        api(T, "PUT", "/operator/edition", {"level": "professional"})   # the audit log is Enterprise: refused below it
        s, e = api(T, "GET", f"/orgs/{ORG}/audit")
        api(T, "PUT", "/operator/edition", {"level": tier})
        check(f"the API names the article ({s} {e.get('help')})", s == 403 and e.get("help") == "editions")
        # a refusal in the app: Operator › Installation's support contact with a web page that isn't https
        page.goto(f"{APP}/operator#installation", wait_until="load")
        page.locator("#support-email").wait_for(timeout=60000); page.wait_for_timeout(1000)
        page.fill("#support-email", f"{RUN}-desk@example.com"); page.fill("#support-url", "http://not-https.example.com")
        page.click("#support-save")
        toast_help = page.locator("[data-act=error-help]")
        try:
            toast_help.first.wait_for(timeout=15000)
        except Exception:
            pass
        check(f"an error's message: Help and Report a problem ({toast_help.count()}, {page.locator('[data-act=error-report]').count()})",
              toast_help.count() >= 1 and page.locator("[data-act=error-report]").count() >= 1)
        page.screenshot(path="/out/step5-error-toast.png")
        page.locator("[data-act=error-report]").first.click()
        page.locator("[data-field=problem-what]").wait_for(timeout=10000)
        what = page.input_value("[data-field=problem-what]")
        details = page.locator("[data-part=problem-details]").inner_text()
        check(f"Report a problem from it: the error in it, the last errors the app saw ({what[:60]!r}; {details[:80]!r})",
              "https" in what and "PUT" in details and "/operator/support" in details)
        page.fill("[data-field=problem-what]", what + f"saving the support contact ({RUN})")
        page.click("[data-act=problem-send]")
        page.locator("[data-part=problem-sent]").wait_for(timeout=20000)
        sent = page.locator("[data-part=problem-sent]").inner_text()
        page.screenshot(path="/out/step5-problem-sent.png")
        page.click("[data-act=problem-close]")
        sup = requests.get(f"{APP.replace('4200', '5014')}/v1/support?org={ORG}", headers={"Authorization": f"Bearer {T}"}, timeout=10).json()
        check(f"sent to the support contact ({sent[:60]!r}, {sup.get('email')})", sup.get("email") and sup["email"] in sent)
        found = []
        for _ in range(30):
            found = requests.get(f"{MAIL}/api/v1/search", params={"query": f"to:{sup['email']} subject:\"a problem reported\""}, timeout=10).json().get("messages", [])
            found = [m for m in found if RUN in requests.get(f"{MAIL}/api/v1/message/{m['ID']}", timeout=10).json().get("Text", "")]
            if found: break
            time.sleep(1)
        check(f"the email arrived, with what they wrote ({len(found)})", len(found) == 1)
        # the help menu has it too; the error's Help opens the screen's help
        page.goto(f"{APP}/dashboard/home", wait_until="load"); page.locator(".support__icon-wrap").wait_for(timeout=60000)
        page.locator(".support__icon-wrap").click(); page.wait_for_timeout(500)
        check("the help menu: Report a problem", page.locator("[data-act=report-problem]").count() == 1)
        page.locator("[data-act=report-problem]").click()
        page.locator("[data-field=problem-what]").wait_for(timeout=10000)
        check("…which opens it empty", page.input_value("[data-field=problem-what]") == "")
        page.keyboard.press("Escape")

        print("Operator › Problems")
        s, pr = api(T, "GET", "/operator/problems")
        mine_p = next((x for x in pr.get("problems", []) if RUN in x.get("what", "")), None)
        check(f"kept for operators ({mine_p and mine_p.get('status')}, {mine_p and len(mine_p.get('errors') or [])} errors)", mine_p and mine_p["status"] == "open" and mine_p["errors"])
        page.goto(f"{APP}/operator#problems", wait_until="load")
        page.locator(f"[data-problem='{mine_p['id']}']").wait_for(timeout=30000)
        page.locator(f"[data-problem='{mine_p['id']}'] [data-act=problem-done]").click(); page.wait_for_timeout(1500)
        check(f"marked done there ({(get('problem_reports', mine_p['id']) or {}).get('status')})", (get("problem_reports", mine_p["id"]) or {}).get("status") == "done")
        s, _ = api(NOT, "GET", "/operator/problems")
        check(f"only operators read them ({s})", s == 403)
        check(f"no page errors ({errors[:2]})", not errors)
        b.close()

    print("The Renewables sample")
    s, r = api(T, "POST", "/operator/samples/renewables")
    end = time.time() + 300
    while time.time() < end and r.get("state") == "building":
        time.sleep(3); _, all_ = api(T, "GET", "/operator/samples"); r = next(x for x in all_["samples"] if x["key"] == "renewables")
    check(f"made ({s}, {r.get('state')} {r.get('error') or ''})", s == 201 and r.get("state") == "ready")
    rorg = r.get("orgId")
    rassets = [x[0] for x in q("select data->>'assetName' from records where kind = 'assets' and data->>'domain' = %s order by 1", rorg)]
    rp = [x[0] for x in q("select id from records where kind = 'projects' and data->>'domain' = %s", rorg)]
    rimgs = q("select data->>'fileName' from records where kind = 'images' and data->>'projectId' = any(%s)", rp)
    rfs = q("select data->>'defectClass', data->>'reviewStatus' from records where kind = 'findings' and data->>'projectId' = any(%s) order by 1", rp)
    packs = (get("organisations", rorg) or {}).get("packs")
    check(f"a solar block and a wind turbine, Solar and Wind ({rassets}, {packs})", rassets == ["Block A", "WTG-07"] and packs == ["solar", "wind"])
    check(f"its pictures named as generated illustrations ({len(rimgs)})", len(rimgs) == 5 and all("illustration, generated" in i[0] for i in rimgs))
    check(f"its findings reviewed ({rfs})", [f[0] for f in rfs] == ["Bypass diode fault", "Crack", "Hot spot (cell)", "Leading edge erosion", "Soiling"] and all(f[1] == "reviewed" for f in rfs))
    s, mine = api(T, "GET", "/me/organisations")
    check(f"the operator works for both samples ({len(mine.get('organisations', []))})", {o["id"] for o in mine["organisations"]} >= {ORG, org, rorg})
    s, r = api(T, "DELETE", "/operator/samples/renewables")
    check(f"removed on its own ({s}, the other stays: {(get('organisations', org) or {}).get('name')})", s == 200 and not get("organisations", rorg) and get("organisations", org))

    print("About deepdive")
    v = requests.get(f"{APP.replace('4200', '5014')}/v1/version", timeout=10).json()
    check(f"its version, no sign-in needed ({v})", v.get("version") and v["version"] != "development" and v.get("by") == "Oceans AI Pte Ltd")
    with sync_playwright() as p:
        b = p.chromium.launch()
        ctx, page, errors = open_signed_in(b, OP, "/dashboard/home", password="made-up-pass-1", wait_ms=6000, viewport={"width": 1400, "height": 1000})
        page.locator("[data-part=brand-by]").wait_for(timeout=60000)
        check(f"by oceans.ai beside the logo ({page.locator('[data-part=brand-by]').inner_text()!r})", page.locator("[data-part=brand-by]").inner_text().strip() == "by oceans.ai")
        page.locator(".support__icon-wrap").click(); page.wait_for_timeout(500)
        menu = page.locator(".support__info-block").inner_text()
        check("the help menu: About deepdive, no About section", page.locator("[data-act=about]").count() == 1 and "A product of" not in menu)
        page.locator("[data-act=about]").click()
        page.locator("[data-part=about-version]").wait_for(timeout=20000); page.wait_for_timeout(1500)
        av = page.locator("[data-part=about-version]").inner_text()
        check(f"the About page: version and edition, who makes it ({av!r})", v["version"] in av and (get("installation", "edition") or {}).get("level", "community").capitalize() in av and "Oceans AI Pte Ltd" in page.locator("[data-part=about-by]").inner_text())
        page.screenshot(path="/out/step5-about.png")
        check(f"no page errors ({errors[:2]})", not errors)
        b.close()

    print("Removed")
    keys_before = len(s3_keys("images/projects/"))
    s0, r0 = api(T, "DELETE", "/operator/samples/oil-gas")
    # someone's own work in it (made in this run): asked about first, then removed when the operator says so (review I14)
    if s0 == 409:
        check(f"people's own work in it: asked first ({r0.get('code')}: {str(r0.get('message', ''))[:80]})", r0.get("code") == "sample-has-work")
        s, r = api(T, "DELETE", "/operator/samples/oil-gas?anyway=true")
    else:
        s, r = s0, r0
    left = q("select count(*) from records where data->>'domain' = %s or data->>'projectId' = any(%s) or (kind = 'organisations' and id = %s)", org, pids, org)[0][0]
    files_left = [k for k in s3_keys("images/projects/") if any(k.startswith(f"images/projects/{p}_sample") for p in pids)]
    check(f"with everything: records ({left}), files ({len(files_left)})", s == 200 and left == 0 and not files_left)
    s, mine = api(T, "GET", "/me/organisations")
    check(f"its people keep their own ({[o['name'] for o in mine.get('organisations', [])]})", [o["id"] for o in mine["organisations"]] == [ORG])
finally:
    DB.execute("delete from records where kind = 'problem_reports' and data->>'uid' = %s", (op_uid,))
    DB.execute("delete from records where kind = 'mail' and id like 'problem-%%' and data::text like %s", (f"%{RUN}%",))
    try:
        for k in ("oil-gas", "renewables"):
            api(sign_in(OP, "made-up-pass-1"), "DELETE", f"/operator/samples/{k}?anyway=true")
    except Exception:
        pass
    DB.execute("delete from records where (kind = 'role_grants' and id = %s) or (kind = 'memberships' and id = %s) or (kind in ('users', 'operators') and id = %s)",
               (f"{RUN}-g-op", f"{ORG}--{op_uid}", op_uid))
    DB.execute("delete from records where kind = 'installation' and id = 'support'")
    if support_before:
        put("installation", "support", support_before)

print(f"{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if results and all(results) else "FAIL")
sys.exit(0 if all(results) else 1)
