"""Thickness readings: which tag a reading goes to, and what measured it (1.0.3 fixes: issues #1, #4, #5;
functions/src/api/thickness.ts, functions/src/packs.ts, frontend workspace/thickness.component.ts), on made-up records:

  - #1: a name typed for a reading that is another tag of the asset (a weld) goes to that tag, which becomes the CML:
    no second tag of the same name; a tag with parts under it is refused; in the browser, Add a reading's CML is the
    tag tree (the weld can be picked) and greys the parent;
  - #5: a reading says its method (UT, PAUT, PEC; UT when not given); PAUT readings join the CML's wall history and
    its rates; the method is shown beside the value; the weld indications' measurements are built into every pack;
  - the import detects the method (a Method / Technique column, the file's words, PEC's columns) and says why;
  - #4: PEC readings are kept apart: never in a rate, their own record beside a UT reading of the same CML and
    inspection, the wall from a % of the nominal, screened for UT under 90 %; removed by their method; in the
    browser, the PEC screening table with UT follow-up; a screened wall measured since (UT or PAUT, same or later
    visit) is followed up, in the report and Assess alike;
  - UT, PAUT and PEC are inspection methods: an inspection's classes for them (the others on asking), a new class
    applying to them, the library's thickness surveys by them, and a data set found to be PAUT scans taking its
    findings with it.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \\
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 requests 'psycopg[binary]==3.2.3' && python /smoke/ut_methods_smoke.py"
"""
import json, sys, time
sys.path.insert(0, "/smoke")
import psycopg, requests
from playwright.sync_api import sync_playwright
from stack import PEOPLE, open_signed_in, sign_in

API, APP = "http://localhost:5014", "http://localhost:4200"
PG = "postgresql://deepdive:local-dev-password@localhost:5434/deepdive"
AO = ("tester@example.com", PEOPLE["tester@example.com"])
RUN = f"um{int(time.time()) % 100000}"
VES = f"{RUN}-ves"
P1, P2 = f"{RUN}-p1", f"{RUN}-p2"
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}")


def wait(fn, seconds=20, step=0.5):
    end = time.time() + seconds
    while time.time() < end:
        v = fn()
        if v:
            return v
        time.sleep(step)
    return fn()


TOK = sign_in(AO[0])


def api(method, path, body=None):
    r = requests.request(method, f"{API}{path}", json=body, headers={"Authorization": f"Bearer {TOK}"}, timeout=120)
    try:
        return r.status_code, r.json()
    except Exception:
        return r.status_code, {"text": r.text[:200]}


db = psycopg.connect(PG, autocommit=True)
put = lambda kind, id, data: db.execute("insert into records (kind, id, data) values (%s, %s, %s) on conflict (kind, id) do update set data = excluded.data",
                                        (kind, id, json.dumps(data)))
get = lambda kind, id: (db.execute("select data from records where kind = %s and id = %s", (kind, id)).fetchone() or [None])[0]
tags_named = lambda name: db.execute("select id, data from records where kind = 'asset_tags' and data->>'assetId' = %s and data->>'name' = %s and coalesce(data->>'deleted', 'false') <> 'true'",
                                     (VES, name)).fetchall()
org = get("organisations", "example.com")
had_packs = org.get("packs")

try:
    if "process" not in (org.get("packs") or []):
        db.execute("update records set data = jsonb_set(data, '{packs}', data->'packs' || '[\"process\"]') where kind = 'organisations' and id = 'example.com'")
    base = {"domain": "example.com", "siteId": "demo-site-1", "users": [AO[1]], "createdBy": AO[1], "deleted": False}
    put("assets", VES, {**base, "assetName": f"Made-up drum {RUN}", "assetClass": "pressure-vessel", "dateOfComm": "2010-01-01"})
    for pid, d in ((P1, "2021-06-01"), (P2, "2024-06-01")):
        put("projects", pid, {"name": f"Made-up survey {d[:4]} {RUN}", "domain": "example.com", "assetId": VES, "inspectionDate": d, "people": {AO[1]: {"role": "owner"}}})
    tag = lambda id, name, kind, parent=None: put("asset_tags", f"{RUN}-{id}", {"assetId": VES, "domain": "example.com", "name": name, "nameKey": name.lower(), "kind": kind,
                                                                                  "parentId": parent, "source": "manual", "placements": [], "refIds": []})
    tag("welds", "Welds", "component")
    tag("w03", "W-03", "weld", f"{RUN}-welds")
    tag("w04", "W-04", "weld", f"{RUN}-welds")
    time.sleep(2)

    print("#1: a typed name that is another tag")
    s, r = api("POST", f"/v1/inspections/{P1}/thickness/readings", {"rows": [{"cml": "W-03", "readings": "9.6, 9.5", "nominal": 10, "tmin": 6}]})
    w03 = tags_named("W-03")
    check(f"saved to the weld itself: one W-03, now a CML, the reading on it ({s}, {len(w03)}, {w03[0][1].get('kind') if w03 else None})",
          s == 200 and len(w03) == 1 and w03[0][0] == f"{RUN}-w03" and w03[0][1].get("kind") == "cml" and (get("ut_readings", f"{P1}__{RUN}-w03") or {}).get("value") == 9.5)
    s, r = api("POST", f"/v1/inspections/{P1}/thickness/readings", {"rows": [{"cml": "Welds", "readings": "9.9"}]})
    check(f"a tag with parts under it refused, nothing made ({s}, {r.get('message', '')[:60]!r})", s == 400 and "parts under it" in r.get("message", "") and len(tags_named("Welds")) == 1)
    s, r = api("POST", f"/v1/inspections/{P1}/thickness/readings", {"rows": [{"cml": "W-04", "readings": "9.9"}], "dryRun": True})
    check(f"the import's preview says it goes to W-04 by name ({(r.get('rows') or [{}])[0]})", s == 200 and r["rows"][0].get("tagId") == f"{RUN}-w04" and r["rows"][0].get("by") == "name")

    print("#5: the method of each reading")
    s, _ = api("POST", f"/v1/inspections/{P2}/thickness/readings", {"rows": [{"cml": "W-03", "readings": "8.9", "method": "PAUT"}]})
    rd = get("ut_readings", f"{P2}__{RUN}-w03__paut") or {}
    check(f"PAUT kept as PAUT ({s}, {rd.get('method')})", s == 200 and rd.get("method") == "PAUT")
    check(f"UT when not said ({(get('ut_readings', f'{P1}__{RUN}-w03') or {}).get('method')})", (get("ut_readings", f"{P1}__{RUN}-w03") or {}).get("method") == "UT")
    s, r = api("POST", f"/v1/inspections/{P2}/thickness/readings", {"rows": [{"cml": "W-04", "readings": "9", "method": "MFL"}]})
    check(f"an unknown method refused ({s})", s == 400)
    t = api("GET", f"/v1/assets/{VES}/thickness")[1]
    x = {c["tagId"]: c for c in t["assessment"]["cmls"]}.get(f"{RUN}-w03", {})
    check(f"PAUT in the wall history and its rate: 9.5 → 8.9 over 3 years, 0.2 mm/y ({x.get('shortRate')})", x.get("shortRate") == 0.2)
    check("each reading says its method", sorted(r.get("method") for r in t["readings"] if r["tagId"] == f"{RUN}-w03") == ["PAUT", "UT"])
    packs = api("GET", "/v1/packs")[1]
    proc = next((p for p in (packs if isinstance(packs, list) else []) if p.get("key") == "process"), {})
    common = {m["key"] for m in proc.get("common", [])}
    ask = next((a for a in proc.get("asks", []) if "lack of fusion" in a.get("match", [])), {})
    check(f"the weld indications' measurements built in, asked for ({sorted(common & {'indicationLength', 'throughWallHeight', 'depthBelowSurface', 'amplitudeFsh'})})",
          {"indicationLength", "throughWallHeight", "depthBelowSurface", "amplitudeFsh"} <= common and "amplitudeFsh" in ask.get("keys", []))

    print("#4: PEC kept apart")
    s, r = api("POST", f"/v1/inspections/{P2}/thickness/readings",
               {"rows": [{"cml": "W-03", "method": "PEC", "wallPercent": 84, "footprint": 90, "insulation": 50}]})
    pec = get("ut_readings", f"{P2}__{RUN}-w03__pec") or {}
    check(f"its own record beside the PAUT one, the wall from 84 % of the nominal 10 ({s}, {pec.get('value')}, {pec.get('pec')})",
          s == 200 and pec.get("value") == 8.4 and pec.get("pec", {}).get("footprint") == 90 and get("ut_readings", f"{P2}__{RUN}-w03__paut"))
    t = api("GET", f"/v1/assets/{VES}/thickness")[1]
    x = {c["tagId"]: c for c in t["assessment"]["cmls"]}.get(f"{RUN}-w03", {})
    p = next((q for q in t.get("pec", []) if q["tagId"] == f"{RUN}-w03"), {})
    check(f"never in a rate: still 0.2 mm/y, latest 8.9 ({x.get('shortRate')}, {(x.get('latest') or {}).get('value')})", x.get("shortRate") == 0.2 and (x.get("latest") or {}).get("value") == 8.9)
    check(f"listed as PEC, 84 %, screened for UT ({p.get('wallPercent')}, {p.get('screen')})", p.get("wallPercent") == 84 and p.get("screen") is True)
    print("#4: PEC in every view")
    lim = api("GET", f"/v1/assets/{VES}/limits")[1]
    check("Trends: a series of its own, PEC wall (% of nominal)", any(m.get("key") == "pecWallPercent" and m.get("worse") == "down" for m in lim.get("measurements", [])))
    api("POST", f"/v1/inspections/{P2}/thickness/readings", {"rows": [{"cml": "CML-P1", "method": "PEC", "wallPercent": 80, "nominal": 10}]})
    s, a = api("GET", f"/v1/assets/{VES}/assess")
    cases = {c.get("id"): c for c in a.get("cases", [])} if s == 200 else {}
    p1 = (tags_named("CML-P1") or [[None]])[0][0]
    pc = cases.get(f"pec-{p1}")
    check(f"Assess: a PEC case where nothing measured the wall since, UT follow-up ({s}, {(pc or {}).get('severityLabel')})",
          pc is not None and pc.get("methods") == ["pec"] and "UT" in pc.get("severityLabel", "") and pc["history"][-1]["method"] == "pec")
    check("none where PAUT measured the wall at the same visit (W-03)", f"pec-{RUN}-w03" not in cases)
    import re
    cat = api("GET", "/v1/templates/catalogue")[1]
    recipe = next((r for r in cat.get("recipes", []) if r["key"] == "process-cml"), {})
    check("Reports: a PEC screening collection", any(c["key"] == "pec" for c in cat.get("collections", [])))
    s, r = api("POST", "/v1/templates/render", {"template": {"title": "x", "body": recipe.get("blocks", [])}, "inspectionId": P2, "format": "html"})
    txt = " ".join(re.sub(r"<[^>]+>", " ", r.get("html", "")).split())
    check(f"Reports: the CML table says PAUT, the PEC table 84 % with UT follow-up ({s})", s == 200 and "PEC screening" in txt and "84" in txt and "UT follow-up" in txt and "PAUT" in txt)
    check("Reports: W-03's PEC followed up by PAUT at the same visit says so", "Measured with PAUT: 8.9 mm" in txt)
    print("PEC followed up (one rule everywhere)")
    t = api("GET", f"/v1/assets/{VES}/thickness")[1]
    fu = {q["tagId"]: q for q in t.get("pec", [])}
    check(f"W-03: followed up by its PAUT reading; CML-P1 not yet ({fu.get(f'{RUN}-w03', {}).get('followedUp')}, {fu.get(p1, {}).get('followedUp')})",
          (fu.get(f"{RUN}-w03", {}).get("followedUp") or {}).get("method") == "PAUT" and fu.get(p1, {}).get("followedUp") is None)
    api("POST", f"/v1/inspections/{P2}/thickness/readings", {"rows": [{"cml": "CML-P1", "readings": "7.9", "nominal": 10}]})
    t = api("GET", f"/v1/assets/{VES}/thickness")[1]
    fu = {q["tagId"]: q for q in t.get("pec", [])}
    a2 = {c.get("id") for c in api("GET", f"/v1/assets/{VES}/assess")[1].get("cases", [])}
    check(f"a UT reading after it: followed up, the Assess case gone ({fu.get(p1, {}).get('followedUp')})",
          (fu.get(p1, {}).get("followedUp") or {}).get("value") == 7.9 and f"pec-{p1}" not in a2)

    print("UT, PAUT and PEC as inspection methods")
    s, r = api("POST", f"/v1/inspections/{P2}/classes", {"tag": "Lack of fusion", "methods": ["paut", "ut"], "description": "made-up"})
    cls = [c for c in (get("tags", (db.execute("select id from records where kind = 'tags' and data->>'projectId' = %s", (P2,)).fetchone() or [None])[0]) or {}).get("tags", []) if c.get("tag") == "Lack of fusion"]
    check(f"a class for PAUT and UT ({s}, {cls[0].get('methods') if cls else None})", s in (200, 201) and cls and sorted(cls[0].get("methods") or []) == ["paut", "ut"])
    api("POST", f"/v1/inspections/{P2}/classes", {"tag": "Coating damage", "methods": ["visual"], "description": "made-up"})
    lib = db.execute("select data from records where kind = 'profile_library' and data->>'key' = 'pressure-vessel' order by (data->>'version')::int desc limit 1").fetchone()[0]
    ts = next((t for t in lib.get("inspectionTypes", []) if t["key"] == "thickness-survey"), {})
    wl = next((c for c in lib.get("defectClasses", []) if c["name"].startswith("General corrosion")), {})
    check(f"the library: a thickness survey by UT, PAUT and PEC; wall loss found by them too ({ts.get('methods')}, {wl.get('methods')})",
          ts.get("methods") == ["ut", "paut", "pec"] and {"ut", "paut", "pec"} <= set(wl.get("methods") or []))
    s, r = api("PATCH", f"/v1/inspections/{P2}", {"methods": ["paut", "ut"]})
    check(f"an inspection by PAUT and UT ({s})", s == 200 and get("projects", P2).get("methods") == ["paut", "ut"])
    s, r = api("POST", "/v1/datasets", {"projectId": P2, "name": f"Scans {RUN}", "dataType": "rgb"})
    ds = r.get("path")
    put("images", f"{RUN}-img", {"projectId": P2, "folderPath": ds, "fileName": "W-03 scan.jpg", "deleted": False, "domain": "example.com", "assetId": VES})
    put("findings", f"{RUN}-f1", {"projectId": P2, "imageId": f"{RUN}-img", "assetId": VES, "domain": "example.com", "defectClass": "Lack of fusion", "kind": "visual", "status": "open"})
    s, r = api("PATCH", "/v1/datasets", {"path": ds, "dataType": "paut"})
    check(f"photos found to be PAUT scans: their findings become PAUT ({s}, {r.get('findingsMoved')}, {(get('findings', f'{RUN}-f1') or {}).get('method')})",
          s == 200 and r.get("findingsMoved") == 1 and (get("findings", f"{RUN}-f1") or {}).get("method") == "paut")
    s, r = api("PATCH", "/v1/datasets", {"path": ds, "dataType": "paut", "name": f"Scans {RUN} again"})
    check(f"the same type again moves nothing ({r.get('findingsMoved')})", s == 200 and not r.get("findingsMoved"))

    print("Reports: what sized a finding, and the readings a template leaves out")
    put("findings", f"{RUN}-f1", {**get("findings", f"{RUN}-f1"), "severity": 2, "values": {"indicationLength": 14, "throughWallHeight": 1.6}})
    body = [{"id": "d", "type": "repeat", "source": "findings", "blocks": [{"id": "df", "type": "fields", "columns": 1, "rows": [
        {"label": "Severity", "field": "finding.severity"}, {"label": "DT", "field": "finding.deltaT"}, {"label": "Measured", "field": "finding.measurements"}]}]}]
    s, r = api("POST", "/v1/templates/render", {"template": {"title": "x", "body": body}, "inspectionId": P2, "format": "html"})
    txt = " ".join(re.sub(r"<[^>]+>", " ", r.get("html", "")).split())
    check(f"its measurements with their units; no empty ΔT row ({s})", s == 200 and "Indication length 14 mm" in txt and "Through-wall height 1.6 mm" in txt and ">DT<" not in r.get("html", ""))
    adv = r.get("advice") or []
    check(f"a template without a thickness section says the inspection has readings ({adv[:1]})", any("Thickness at each CML" in a for a in adv))
    s, r = api("POST", "/v1/templates/render", {"template": {"title": "x", "body": recipe.get("blocks", [])}, "inspectionId": P2, "format": "check"})
    check(f"… and not when it has one ({r.get('advice')})", s == 200 and not r.get("advice"))
    s, r = api("POST", f"/v1/inspections/{P2}/thickness/readings", {"rows": [{"cml": "W-04", "method": "PEC"}]})
    check(f"a PEC reading needs a wall ({s})", s == 400)
    s, _ = api("DELETE", f"/v1/inspections/{P2}/thickness/readings/{RUN}-w03?method=PEC")
    check(f"removed by its method, the PAUT one kept ({s})", s == 200 and not get("ut_readings", f"{P2}__{RUN}-w03__pec") and get("ut_readings", f"{P2}__{RUN}-w03__paut"))

    with sync_playwright() as pw:
        br = pw.chromium.launch()
        ctx, page, errors = open_signed_in(br, AO[0], wait_ms=2500, viewport={"width": 1440, "height": 1100})
        try:
            print("In the browser")
            page.goto(f"{APP}/dashboard/projects/{P2}/classes", wait_until="load")
            note = page.locator("[data-part=class-methods]")
            check(f"Defect classes: those for PAUT and UT, the visual one on asking ({note.inner_text() if note.count() else None!r})",
                  wait(lambda: note.count() == 1 and "PAUT, UT" in note.inner_text(), 30) and page.get_by_text("Coating damage", exact=True).count() == 0
                  and page.get_by_text("Lack of fusion", exact=True).count() == 1)
            page.locator("[data-act=all-methods]").click()
            check("all of them when asked", wait(lambda: page.get_by_text("Coating damage", exact=True).count() == 1, 10))
            page.get_by_role("button", name="Add defect class").click()
            ut = page.get_by_label("Applies to UT"); vis = page.get_by_label("Applies to Visual")
            check("a new class applies to the inspection's methods; the others folded away",
                  wait(lambda: ut.count() == 1 and ut.is_checked(), 10) and page.get_by_label("Applies to PAUT").is_checked() and vis.count() == 0
                  and page.locator("[data-act=other-methods]").count() == 1)
            page.keyboard.press("Escape"); page.wait_for_timeout(600)
            page.goto(f"{APP}/dashboard/projects/{P2}/thickness", wait_until="load")
            check("the PAUT reading labelled", wait(lambda: page.locator("[data-cml='W-03'] [data-method=PAUT]").count() == 1, 40))
            page.locator("[data-act=ut-add]").click()
            form = page.locator("[data-part=ut-add-form]")
            form.locator("[data-part=tag-picker]").click()
            form.locator("[data-field=tag-search]").fill("W-0")
            parent = form.locator(".tp__name", has_text="Welds")
            check("the tag tree: the parent greyed", wait(lambda: parent.count() >= 1 and parent.first.is_disabled(), 10))
            form.locator(".tp__name", has_text="W-04").first.click()
            form.locator("[data-in=method]").select_option("PEC")
            form.locator("[data-in=wallPercent]").fill("95")
            form.locator("[data-in=nominal]").fill("10")
            form.locator("[data-act=ut-add-go]").click()
            check("the weld picked, PEC saved to it: no new tag", wait(lambda: (get("ut_readings", f"{P2}__{RUN}-w04__pec") or {}).get("pec", {}).get("wallPercent") == 95, 15) and len(tags_named("W-04")) == 1)
            row = page.locator("[data-part=pec-table] [data-pec='W-04']")
            check("the PEC screening table, 95 % not screened", wait(lambda: row.count() == 1, 15) and row.locator("[data-state=pec-screen]").count() == 0)
            page.screenshot(path="/out/ut-methods.png", full_page=True)

            print("Timeline: UT at this place and Trends")
            page.goto(f"{APP}/dashboard/assets/{VES}/timeline", wait_until="load")
            row = page.locator("[data-part=trends] .tt-row", has_text="W-04")
            wait(lambda: row.count() >= 1, 40)
            row.first.click()
            box = page.locator("[data-part=trends] [data-part=tt-pec]")
            check(f"UT at this place: its PEC, apart ({box.first.inner_text() if box.count() else None!r})", wait(lambda: box.count() == 1 and "PEC 95" in box.inner_text(), 20))
            check("Trends: the PEC wall series", wait(lambda: "PEC wall" in page.locator("[data-part=trends]").inner_text(), 20))
            page.screenshot(path="/out/ut-methods-timeline.png", full_page=True)
            page.goto(f"{APP}/dashboard/projects/{P2}/thickness", wait_until="load")
            wait(lambda: page.locator("[data-act=ut-import]").count() == 1, 40)

            print("Import: the method detected")
            csv = "CML,Wall (% of nominal),Footprint (mm),Insulation (mm)\nW-03,88,90,50\n"
            page.locator("[data-part=ut-file]").set_input_files({"name": "line-scan.csv", "mimeType": "text/csv", "buffer": csv.encode()})
            why = page.locator("[data-part=ut-method-why]")
            check(f"a PEC file without the word: PEC, and why ({why.inner_text() if why.count() else None!r})",
                  wait(lambda: why.count() == 1 and why.get_attribute("data-method") == "PEC" and "column" in why.inner_text(), 15))
            page.locator("[data-act=ut-import-go]").click()
            check("imported as PEC", wait(lambda: (get("ut_readings", f"{P2}__{RUN}-w03__pec") or {}).get("pec", {}).get("wallPercent") == 88, 15))
            csv = "CML,Technique,Reading\nW-03,Phased array,8.8\nW-04,UT,9.4\n"
            page.locator("[data-part=ut-file]").set_input_files({"name": "mixed.csv", "mimeType": "text/csv", "buffer": csv.encode()})
            check("a Technique column: each row its own method", wait(lambda: page.locator("[data-row-method=PAUT]").count() == 1 and page.locator("[data-row-method=UT]").count() == 1, 15))
            page.locator("[data-act=ut-import-go]").click()
            check("imported, each with its method", wait(lambda: (get("ut_readings", f"{P2}__{RUN}-w03__paut") or {}).get("value") == 8.8
                                                        and (get("ut_readings", f"{P2}__{RUN}-w04") or {}).get("method") == "UT", 15))
            check(f"no page errors ({errors[:2]})", not errors)
        except Exception:
            page.screenshot(path="/out/ut-methods-failed.png", full_page=True)
            raise
        finally:
            br.close()
finally:
    db.execute("delete from records where kind = 'ut_readings' and data->>'assetId' = %s", (VES,))
    db.execute("delete from records where kind in ('images', 'findings') and id in (%s, %s)", (f"{RUN}-img", f"{RUN}-f1"))
    db.execute("delete from records where kind in ('datasets', 'tags') and (id like %s or data->>'projectId' in (%s, %s))", (f"projects/{P2}/%", P1, P2))
    db.execute("delete from records where kind = 'asset_tags' and data->>'assetId' = %s", (VES,))
    db.execute("delete from records where kind = 'projects' and id in (%s, %s)", (P1, P2))
    db.execute("delete from records where kind = 'assets' and id = %s", (VES,))
    if had_packs is not None:
        db.execute("update records set data = jsonb_set(data, '{packs}', %s::jsonb) where kind = 'organisations' and id = 'example.com'", (json.dumps(had_packs),))

print(f"\nRESULT: {'PASS' if all(results) else 'FAIL'} ({sum(results)}/{len(results)})")
sys.exit(0 if all(results) else 1)
