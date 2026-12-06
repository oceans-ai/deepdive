"""The Oil & gas and process pack, split out of Generic (functions/src/packs.ts 'process'; 2026-11-22), and what an asset
records about its design (Details › Specification: asset.spec, packs' specFields), on made-up records:

  - the packs: Generic without process plant; Oil & gas and process with vessels, tanks, piping, units (flares and
    pipelines too), its profiles, standards (API 571, 580…), role names, qualification types, measurements (CML,
    tmin, insulation) and asks (corrosion under insulation first asks how the insulation was), specification fields;
  - an asset's specification: checked against its class's fields (a number, a choice), numbers rounded, kept;
  - a finding's measurements on a pressure vessel: CML, wall, nominal, tmin, insulation; metal loss worked out;
  - reports: the asset's specification fields in the catalogue and filled in; the pack's sections and starter;
  - Details: "Design and service" under Specification, filled in and saved with the page's Save.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \\
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 requests 'psycopg[binary]==3.2.3' && python /smoke/process_pack_smoke.py"
"""
import json, re, sys, time
sys.path.insert(0, "/smoke")
import psycopg, requests
from playwright.sync_api import sync_playwright
from stack import as_operator, PEOPLE, open_signed_in, sign_in

API, APP = "http://localhost:5014", "http://localhost:4200"
PG = "postgresql://deepdive:local-dev-password@localhost:5434/deepdive"
AO = ("tester@example.com", PEOPLE["tester@example.com"])
RUN = f"pp{int(time.time()) % 100000}"
ORG_A, ORG_B, ORG_C = f"{RUN}a.example", f"{RUN}b.example", f"{RUN}c.example"
VES, PRJ, FND = f"{RUN}-ves", f"{RUN}-prj", f"{RUN}-f"
PROFILE = f"example.com__{RUN}-flare__v1"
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


TOK = {"ao": sign_in(AO[0]), "admin": sign_in("platform-admin@example.com"), "other": sign_in("reviewer@example.com")}
import atexit
atexit.register(as_operator())   # the platform administrator is an operator (security review T11)


def api(method, path, body=None, who="ao"):
    r = requests.request(method, f"{API}{path}", json=body, headers={"Authorization": f"Bearer {TOK[who]}"}, timeout=300)
    try:
        return r.status_code, r.json()
    except Exception:
        return r.status_code, {"text": r.text[:200]}


db = psycopg.connect(PG, autocommit=True)
put = lambda kind, id, data: db.execute("insert into records (kind, id, data) values (%s, %s, %s) on conflict (kind, id) do update set data = excluded.data",
                                        (kind, id, json.dumps(data)))
get = lambda kind, id: (db.execute("select data from records where kind = %s and id = %s", (kind, id)).fetchone() or [None])[0]

try:
    org = lambda n, **x: {"name": f"Made-up {n} {RUN}", "accessModel": "grants", "kind": "enterprise", "memberIds": [], "roles": {}, **x}
    put("organisations", ORG_A, org("refinery", packs=["generic"], industryPresets=["generic"]))
    put("organisations", ORG_B, org("bridges", packs=["generic"], industryPresets=["generic", "infrastructure"]))
    put("organisations", ORG_C, org("took it off", packs=["generic"], industryPresets=["generic"], processSplit=True))
    put("assets", f"{RUN}-a1", {"assetName": "Made-up drum", "domain": ORG_A, "assetClass": "pressure-vessel"})
    put("assets", f"{RUN}-b1", {"assetName": "Made-up bridge", "domain": ORG_B, "assetClass": "bridge"})
    put("assets", f"{RUN}-c1", {"assetName": "Made-up tank", "domain": ORG_C, "assetClass": "storage-tank"})
    base = {"domain": "example.com", "siteId": "demo-site-1", "users": [AO[1]], "createdBy": AO[1], "deleted": False}
    put("assets", VES, {**base, "assetName": f"Made-up separator {RUN}", "assetClass": "pressure-vessel", "eqSubClass": "Separator"})
    put("projects", PRJ, {"name": f"Made-up vessel survey {RUN}", "domain": "example.com", "assetId": VES, "inspectionDate": "2026-11-22",
                          "people": {AO[1]: {"role": "owner"}}})
    put("findings", FND, {"projectId": PRJ, "assetId": VES, "domain": "example.com", "defectClass": "Corrosion under insulation (CUI)", "severity": 2,
                          "createdAt": {"$time": "2026-11-22T10:00:00.000Z"}})
    time.sleep(2)

    print("The packs")
    s, packs = api("GET", "/v1/packs")
    by = {p["key"]: p for p in packs} if s == 200 else {}
    check(f"Generic, Solar, Offshore, Oil & gas and process, Wind ({list(by)})", list(by) == ["generic", "solar", "offshore", "process", "wind"])
    pr, ge = by.get("process", {}), by.get("generic", {})
    check(f"Generic without process plant ({ge.get('assetClasses')})", not {"pressure-vessel", "storage-tank", "piping-system", "process-unit"} & set(ge.get("assetClasses", []))
          and "process-plant" not in ge.get("wordSets", []) and ge.get("profiles") == ["general-asset"])
    check(f"{pr.get('name')}: vessels, tanks, piping, units, flares, pipelines", pr.get("name") == "Oil & gas and process"
          and set(pr.get("assetClasses", [])) == {"process-unit", "pressure-vessel", "storage-tank", "piping-system", "flare", "pipeline"}
          and pr.get("wordSets") == ["process-plant"])
    check("its profiles and standards", pr.get("profiles") == ["pressure-vessel", "process-piping", "atmospheric-storage-tank", "process-unit", "flare", "onshore-pipeline"]
          and {"API 510", "API 570", "API 653", "API 571", "API 580", "EEMUA 159"} <= {x["code"] for x in pr.get("standards", [])})
    check(f"its role names and qualification types ({pr.get('roleNames', [])[:2]})", "Integrity / Corrosion Engineer" in pr.get("roleNames", [])
          and "API 580 Risk Based Inspection" in pr.get("qualificationNames", []) and "API 510 Pressure Vessel Inspector" in pr.get("qualificationNames", []))
    mk = [m["key"] for m in pr.get("measurements", [])]
    check(f"its measurements ({mk})", {"cml", "wallThickness", "nominalThickness", "metalLoss", "minThickness", "insulationCondition"} <= set(mk))
    cui = next((a for a in pr.get("asks", []) if "under insulation" in a["match"]), {})
    check("corrosion under insulation asks how the insulation was first, before the corrosion rule", cui.get("keys", [None])[0] == "insulationCondition"
          and pr["asks"].index(cui) < next(i for i, a in enumerate(pr["asks"]) if "corrosion" in a["match"]))
    pv = [f["key"] for f in pr.get("specFields", {}).get("pressure-vessel", [])]
    check(f"a pressure vessel's specification ({len(pv)} fields)", {"designCode", "material", "service", "designPressure", "designTemperature",
                                                                     "nominalThickness", "corrosionAllowance", "insulation"} <= set(pv))
    check("a pipeline's from the Offshore pack", "outerDiameter" in [f["key"] for f in by.get("offshore", {}).get("specFields", {}).get("pipeline", [])])
    check("PEC gauge among its equipment kinds", "pec-gauge" in [k["key"] for k in pr.get("equipmentKinds", [])])

    print("Its library profiles: defect classes per kind of asset, each with what it is drawn from")
    lib = {}
    for k in pr.get("profiles", []):
        row = db.execute("select data from records where kind = 'profile_library' and data->>'key' = %s order by (data->>'version')::int desc limit 1", (k,)).fetchone()
        lib[k] = row[0] if row else {}
    check(f"each published ({ {k: v.get('version') for k, v in lib.items()} })", all(lib.values()))
    # (an add-on class is one no standard names, marked so: ae3b283)
    noref = {k: [c["key"] for c in v.get("defectClasses", []) if not c.get("reference") and not c.get("addOn")] for k, v in lib.items()}
    check(f"every defect class says what it is drawn from, or is marked an add-on ({ {k: v for k, v in noref.items() if v} })", not any(noref.values()))
    keys = lambda k: {c["key"] for c in lib[k].get("defectClasses", [])}
    check("a vessel's include the damage mechanisms (wet H2S, chloride SCC, HTHA, CUI)", {"wet-h2s", "scc-chloride", "htha", "cui"} <= keys("pressure-vessel"))
    check("piping's: injection points, dead legs, soil-to-air, sulfidation", {"injection-point-corrosion", "dead-leg-corrosion", "soil-air-corrosion", "sulfidation"} <= keys("process-piping"))
    check("a tank's: floating roof, shell distortion, MIC", {"floating-roof-defect", "shell-distortion", "mic"} <= keys("atmospheric-storage-tank"))
    check("a flare's: tip burn-back (thermal too), pilots, guy wires", {"tip-burnout", "pilot-defect", "guy-wire-defect"} <= keys("flare")
          and "thermal" in next(c for c in lib["flare"]["defectClasses"] if c["key"] == "tip-burnout")["methods"])
    check("each profile for its own kind of asset", lib["pressure-vessel"].get("assetClasses") == ["pressure-vessel"] and lib["process-piping"].get("assetClasses") == ["piping-system"]
          and lib["process-unit"].get("assetClasses") == ["process-unit"] and lib["onshore-pipeline"].get("assetClasses") == ["pipeline"])
    old_keys = {"general-corrosion", "pitting", "cui", "cracking", "weld-defect", "erosion", "deformation", "coating-breakdown", "insulation-damage", "leak", "support-degradation"}
    check("the vessel's earlier classes kept (findings keep their class)", old_keys <= keys("pressure-vessel"))

    # (the split itself, once, for organisations made before the pack: migration 0004, checked by migrations_check.js)

    print("An asset's specification")
    bad = [api("PATCH", f"/v1/assets/{VES}", {"spec": x})[0] for x in ({"designPressure": "high"}, {"insulation": "Warm"}, {"designPressure": 99999}, "text")]
    check(f"a number, a choice, its range, a list of fields ({bad})", bad == [400, 400, 400, 400])
    s, _ = api("PATCH", f"/v1/assets/{VES}", {"spec": {"designCode": " ASME VIII Div 1 ", "designPressure": "16.456", "insulation": "Hot", "material": "",
                                                        "tagNote": "made-up note"}})
    sp = (get("assets", VES) or {}).get("spec", {})
    check(f"kept: trimmed, rounded, empty dropped, others as text ({sp})", s == 200 and sp == {"designCode": "ASME VIII Div 1", "designPressure": 16.46,
                                                                                             "insulation": "Hot", "tagNote": "made-up note"})

    print("Its industry follows its type")
    # a flare: the industry of the first of the demo organisation's packs that lists it, else Offshore's
    demo_packs = (get("organisations", "example.com") or {}).get("packs") or []
    flare_pack = next((k for k in demo_packs if k in ("offshore", "process")), "offshore")
    FLARE = {"offshore": "Offshore oil and gas", "process": "Oil and gas and process"}[flare_pack]
    made = []
    for cls in ("flare", "pressure-vessel", "wind-turbine", "bridge"):
        st, d = api("POST", "/v1/assets", {"assetName": f"Made-up {cls} {RUN}", "assetClass": cls, "industry": "Renewable energy", "siteId": "demo-site-1"})
        made.append((cls, st, (get("assets", d.get("id", "")) or {}).get("industry")))
        if d.get("id"):
            db.execute("update records set id = %s where kind = 'assets' and id = %s", (f"{RUN}-new-{cls}", d["id"]))
    check(f"set from its type, not what was sent ({made})", [m[2] for m in made] == [FLARE, "Oil and gas and process", "Renewable energy", "Infrastructure"])
    api("PATCH", f"/v1/assets/{VES}", {"industry": "Maritime"})
    check(f"changed to another: put back ({get('assets', VES).get('industry')})", get("assets", VES).get("industry") == "Oil and gas and process")
    inds = (get("configuration", "company") or {}).get("industries", [])
    check(f"the industries people and templates choose from have it ({inds})", "Oil and gas and process" in inds and "Renewable energy" in inds)
    ci = by["process"].get("classIndustry", {})
    check(f"each pack says its kinds' industry ({ci.get('flare')})", ci.get("flare") == "Oil and gas and process" and by["offshore"]["classIndustry"]["flare"] == "Offshore oil and gas")

    print("A finding's measurements on a pressure vessel")
    s, _ = api("PATCH", f"/v1/findings/{FND}", {"values": {"cml": "CML-12", "wallThickness": 7.1, "nominalThickness": 10, "minThickness": 6,
                                                         "insulationCondition": "Wet insulation"}})
    v = (get("findings", FND) or {}).get("values", {})
    check(f"entered; metal loss worked out ({v})", s == 200 and v.get("cml") == "CML-12" and v.get("metalLoss") == 29.0 and v.get("insulationCondition") == "Wet insulation")
    s, _ = api("PATCH", f"/v1/findings/{FND}", {"values": {"insulationCondition": "Soggy"}})
    check(f"the insulation: one of its choices ({s})", s == 400)

    print("Reports")
    cat = api("GET", "/v1/templates/catalogue")[1]
    fields = {f["key"]: f for f in cat.get("fields", [])}
    check(f"the asset's specification in the catalogue ({fields.get('asset.spec.designPressure', {}).get('label')})",
          fields.get("asset.spec.designPressure", {}).get("label") == "Asset design pressure (barg)" and fields.get("asset.specification", {}).get("type") == "list")
    recipes = {r["key"]: r for r in cat.get("recipes", [])}
    check("the pack's sections", all(recipes.get(k, {}).get("pack") == "process" for k in ("process-spec", "process-thickness", "process-cui")))
    starters = {x["key"]: x for x in api("GET", "/v1/templates/starters")[1]}
    check(f"and its starter ({starters.get('process', {}).get('title')})", starters.get("process", {}).get("pack") == "process")
    tpl = {"title": "x", "body": [{"type": "fields", "columns": 1, "rows": [{"label": "Code", "field": "asset.spec.designCode"},
                                                                         {"label": "Spec", "field": "asset.specification"}]},
                                  *recipes["process-thickness"]["blocks"]]}
    s, r = api("POST", "/v1/templates/render", {"template": tpl, "inspectionId": PRJ, "format": "html"})
    txt = re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", r.get("html", "")))
    check(f"filled in ({s}): its code, its specification in its class's order, the thickness table",
          s == 200 and "ASME VIII Div 1" in txt and "Design code: ASME VIII Div 1, Design pressure: 16.46 barg, Insulation: Hot" in txt
          and "CML-12" in txt and "29" in txt and "tagNote" not in txt)

    with sync_playwright() as p:
        br = p.chromium.launch()
        ctx, page, errors = open_signed_in(br, AO[0], wait_ms=2500, viewport={"width": 1440, "height": 1300})
        try:
            print("Details › Specification")
            page.goto(f"{APP}/dashboard/assets/{VES}/details", wait_until="load")
            box = page.locator("[data-part=specification] [data-part=asset-spec]")
            check("Design and service under Specification", wait(lambda: box.count() == 1, 30) and page.get_by_text("Design and service").count() == 1)
            ind = page.locator("[data-part=asset-industry]")
            check(f"Industry from its type, read-only ({ind.input_value()!r})", ind.input_value() == "Oil and gas and process" and ind.get_attribute("readonly") is not None)
            dp = box.locator("[data-spec=designPressure]")
            check(f"filled from the asset ({dp.input_value()!r})", wait(lambda: dp.input_value() == "16.46", 10)
                  and box.locator("[data-spec=designCode]").input_value() == "ASME VIII Div 1")
            box.locator("[data-spec=material]").fill("SA-516 Gr 70")
            box.locator("[data-spec=designTemperature]").fill("120")
            box.locator("[data-spec=insulation]").click()
            page.get_by_role("option", name="Cold", exact=True).click()
            page.screenshot(path="/out/process-spec.png", full_page=True)
            page.locator("button.save-button[type=submit]").click()
            got = wait(lambda: (lambda x: x if x.get("material") else None)((get("assets", VES) or {}).get("spec") or {}), 15) or {}
            check(f"saved with the page's Save ({got})", got.get("material") == "SA-516 Gr 70" and got.get("designTemperature") == 120
                  and got.get("insulation") == "Cold" and got.get("designPressure") == 16.46)
            page.goto(f"{APP}/dashboard/assets/new?type=flare&siteId=demo-site-1", wait_until="load")
            ind = page.locator("[data-part=asset-industry]")
            check(f"a new flare: its industry filled in, as its {flare_pack} pack's ({ind.input_value() if ind.count() else None!r})",
                  wait(lambda: ind.count() == 1 and ind.input_value() == FLARE, 20))
            print("Standards & profiles")
            # (the library lists only profiles the organisation hasn't added: its own flare profile, if any, set aside for this)
            had = db.execute("select id, data from records where kind = 'asset_profiles' and data->>'domain' = 'example.com' and data->>'key' = 'flare'").fetchall()
            db.execute("delete from records where kind = 'asset_profiles' and data->>'domain' = 'example.com' and data->>'key' = 'flare'")
            try:
                page.goto(f"{APP}/dashboard/admin/profiles", wait_until="load")
                row = page.locator("[data-library=flare]")
                check(f"the flare profile under its pack ({row.inner_text()[:60] if row.count() else None!r})", wait(lambda: row.count() == 1, 30)
                      and "Oil & gas and process" in row.inner_text())
            finally:
                for i, d in had:
                    db.execute("insert into records (kind, id, data) values ('asset_profiles', %s, %s) on conflict (kind, id) do nothing", (i, json.dumps(d)))
            put("asset_profiles", PROFILE, {**lib["flare"], "domain": "example.com", "key": f"{RUN}-flare", "version": 1, "status": "active", "title": f"Made-up flare {RUN}"})
            time.sleep(2)
            page.goto(f"{APP}/dashboard/admin/profiles/{RUN}-flare", wait_until="load")
            refs = page.locator("[data-part=class-reference]")
            check(f"a class says what it is drawn from ({refs.first.inner_text() if refs.count() else None!r})", wait(lambda: refs.count() == len([c for c in lib["flare"]["defectClasses"] if not c.get("addOn")]), 30)
                  and "API 537" in refs.first.inner_text())
            check(f"no page errors ({errors[:2]})", not errors)
        except Exception:
            page.screenshot(path="/out/process-pack-failed.png", full_page=True)
            raise
        finally:
            br.close()
finally:
    db.execute("delete from records where kind in ('findings', 'projects', 'audit') and (id like %s or data->>'projectId' = %s)", (f"{RUN}-%", PRJ))
    db.execute("delete from records where kind = 'assets' and id like %s", (f"{RUN}-%",))
    db.execute("delete from records where kind = 'organisations' and id in (%s, %s, %s)", (ORG_A, ORG_B, ORG_C))
    db.execute("delete from records where kind = 'asset_profiles' and id = %s", (PROFILE,))

print(f"\n{sum(results)}/{len(results)} checks passed")
sys.exit(0 if all(results) else 1)
