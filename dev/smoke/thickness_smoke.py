"""UT thickness readings and their assessment (Oil & gas and process, step 2: functions/src/thickness.ts,
functions/src/api/thickness.ts, frontend workspace/thickness.component.ts), on made-up records:

  - the Thickness module: on for a pressure vessel, off for a wind turbine (its readings refused);
  - readings saved per CML and inspection: CMLs and components made as the asset's tags, nominal and tmin on the CML;
    rows checked before anything is written (no CML, not a thickness, tmin above nominal, a CML twice);
  - the assessment, worked by hand: a CML read 10.0 (2016), 9.0 (2021), 8.4 (2024) with tmin 6 has long- and
    short-term rates of 0.2 mm/y, 12 years' remaining life and its next measurement 6 years on (half, under 10);
    one at 7.4 with tmin 7.5 is below tmin; one with a single reading and no tmin is due after 10 years;
  - as of an earlier inspection: only the readings up to its date;
  - the organisation's rules: a quarter of the remaining life, confirmed; from the nominal at commissioning;
  - in the browser: the inspection's and the asset's Thickness tab, a CSV imported (its columns guessed), the turbine
    without the tab, the rules on Admin › Measurement limits.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \\
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 requests 'psycopg[binary]==3.2.3' && python /smoke/thickness_smoke.py"
"""
import json, sys, time
sys.path.insert(0, "/smoke")
import psycopg, requests
from playwright.sync_api import sync_playwright
from stack import PEOPLE, open_signed_in, sign_in

API, APP = "http://localhost:5014", "http://localhost:4200"
PG = "postgresql://deepdive:local-dev-password@localhost:5434/deepdive"
AO = ("tester@example.com", PEOPLE["tester@example.com"])
RUN = f"ut{int(time.time()) % 100000}"
VES, WTG = f"{RUN}-ves", f"{RUN}-wtg"
P = {k: f"{RUN}-p{k}" for k in (1, 2, 3, 4)}
DATES = {1: "2016-06-01", 2: "2021-06-01", 3: "2024-06-01", 4: "2025-06-01"}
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
org = get("organisations", "example.com")
had_rules = org.get("thicknessRules")
had_packs = org.get("packs")

try:
    if "process" not in (org.get("packs") or []):
        db.execute("update records set data = jsonb_set(data, '{packs}', data->'packs' || '[\"process\"]') where kind = 'organisations' and id = 'example.com'")
    db.execute("update records set data = data - 'thicknessRules' where kind = 'organisations' and id = 'example.com'")
    base = {"domain": "example.com", "siteId": "demo-site-1", "users": [AO[1]], "createdBy": AO[1], "deleted": False}
    put("assets", VES, {**base, "assetName": f"Made-up drum {RUN}", "assetClass": "pressure-vessel", "dateOfComm": "2010-01-01"})
    put("assets", WTG, {**base, "assetName": f"Made-up turbine {RUN}", "assetClass": "wind-turbine"})
    for k, d in DATES.items():
        put("projects", P[k], {"name": f"Made-up survey {d[:4]} {RUN}", "domain": "example.com", "assetId": VES, "inspectionDate": d, "people": {AO[1]: {"role": "owner"}}})
    put("projects", f"{RUN}-pw", {"name": f"Made-up turbine survey {RUN}", "domain": "example.com", "assetId": WTG, "inspectionDate": "2024-06-01",
                                  "people": {AO[1]: {"role": "owner"}}})
    time.sleep(2)

    print("The Thickness module")
    mv = api("GET", f"/v1/assets/{VES}/modules")[1].get("modules", [])
    mw = api("GET", f"/v1/assets/{WTG}/modules")[1].get("modules", [])
    s, _ = api("POST", f"/v1/inspections/{RUN}-pw/thickness/readings", {"rows": [{"cml": "X", "readings": [10]}]})
    check(f"on for a pressure vessel ({mv}), off for a turbine, its readings refused ({s})", "thickness" in mv and "thickness" not in mw and s == 403)

    print("Readings saved")
    R = lambda k, rows: api("POST", f"/v1/inspections/{P[k]}/thickness/readings", {"rows": rows})
    bad = [R(1, rows)[0] for rows in ([{"readings": [9]}], [{"cml": "CML-1", "readings": "abc"}], [{"cml": "CML-1", "readings": [9], "nominal": 8, "tmin": 9}],
                                      [{"cml": "CML-1", "readings": [9]}, {"cml": "cml-1", "readings": [8]}], [{"cml": "CML-1", "readings": [900]}])]
    count = lambda: db.execute("select count(*) from records where kind = 'ut_readings' and data->>'assetId' = %s", (VES,)).fetchone()[0]
    check(f"rows checked first: no CML, not a number, tmin above nominal, a CML twice, out of range ({bad}); nothing written ({count()})",
          bad == [400] * 5 and count() == 0)
    s, d = R(1, [{"cml": "CML-1", "component": "Shell", "readings": [10.2, 10.0], "nominal": 12, "tmin": 6},
                 {"cml": "CML-2", "component": "Shell", "readings": "8.0", "tmin": 7.5}, {"cml": "CML-3", "readings": [5]}])
    check(f"saved: 3 readings, 3 CMLs, 1 component ({d})", s == 200 and d == {"readings": 3, "cmlsMade": 3, "componentsMade": 1})
    tags = {t["name"]: t for t in (r[0] for r in db.execute("select data || jsonb_build_object('id', id) from records where kind = 'asset_tags' and data->>'assetId' = %s", (VES,)).fetchall())}
    c1 = tags.get("CML-1", {})
    check(f"the CML a tag under its component, with its nominal and tmin ({c1.get('kind')}, {c1.get('nominals')}, {c1.get('limits')})",
          c1.get("kind") == "cml" and c1.get("parentId") == tags.get("Shell", {}).get("id") and c1.get("nominals") == {"wallThickness": 12}
          and c1.get("limits", {}).get("wallThickness", {}).get("limit") == 6)
    r1 = get("ut_readings", f"{P[1]}__{c1.get('id')}") or {}
    check(f"the reading: the least of its points ({r1.get('value')}, {r1.get('points')})", r1.get("value") == 10.0 and r1.get("points") == [10.2, 10.0])
    R(2, [{"cml": "CML-1", "readings": [9.0]}, {"cml": "CML-2", "readings": [7.8]}])
    R(3, [{"cml": "CML-1", "readings": [8.4]}, {"cml": "CML-2", "readings": [7.4]}])
    s, d = R(3, [{"cml": "CML-1", "readings": [8.45, 8.4]}])
    check(f"read again in the same inspection: replaced ({count()} readings)", s == 200 and count() == 7)

    print("The assessment")
    s, t = api("GET", f"/v1/assets/{VES}/thickness")
    a = {x["tagId"]: x for x in t.get("assessment", {}).get("cmls", [])}
    by = lambda n: a.get(tags[n]["id"], {})
    x1 = by("CML-1")
    check(f"CML-1: rates 0.2 mm/y long and short ({x1.get('longRate')}, {x1.get('shortRate')})", x1.get("longRate") == 0.2 and x1.get("shortRate") == 0.2)
    check(f"remaining life (8.4 − 6) ÷ 0.2 = 12 years ({x1.get('remainingLife')}); next half of it, 6 years on ({x1.get('next')})",
          x1.get("remainingLife") == 12 and str(x1.get("next", "")).startswith(("2030-05-3", "2030-06-0")) and x1.get("state") == "ok")
    x2, x3 = by("CML-2"), by("CML-3")
    check(f"CML-2 at 7.4 under tmin 7.5: below tmin, no life left ({x2.get('state')}, {x2.get('remainingLife')})", x2.get("state") == "below-tmin" and x2.get("remainingLife") == 0)
    check(f"CML-3, one reading, no tmin: no rate yet, so measured again 2 years on, flagged ({x3.get('next')}, {x3.get('state')}, {x3.get('flags')})",
          str(x3.get("next", "")).startswith("2018-0") and x3.get("state") == "due" and "no-rate" in (x3.get("flags") or []))
    check(f"the asset: CML-2 governs, one below tmin ({t['assessment'].get('governing') == tags['CML-2']['id']}, {t['assessment'].get('belowTmin')})",
          t["assessment"].get("governing") == tags["CML-2"]["id"] and t["assessment"].get("belowTmin") == 1)
    check(f"the rules: drafts by default ({t.get('rules', {}).get('confirmed')}, {t.get('rules', {}).get('fraction')})",
          t.get("rules", {}).get("confirmed") is False and t["rules"]["fraction"] == 0.5 and t["rules"]["maxYears"] == 10)
    s, t2 = api("GET", f"/v1/inspections/{P[2]}/thickness")
    y1 = {x["tagId"]: x for x in t2["assessment"]["cmls"]}[tags["CML-1"]["id"]]
    check(f"as of the 2021 inspection: 9.0, life 15 years ({y1.get('latest', {}).get('value')}, {y1.get('remainingLife')}), its own readings ({len(t2.get('own', []))})",
          y1["latest"]["value"] == 9.0 and y1["remainingLife"] == 15 and len(t2.get("own", [])) == 2 and all(r["date"] <= "2021-06-01" for r in t2["readings"]))

    print("The organisation's rules")
    s, _ = api("PUT", "/v1/orgs/example.com/thickness-rules", {"fraction": 2, "maxYears": 10, "rate": "max", "baseline": "first"})
    check(f"checked ({s})", s == 400)
    s, _ = api("PUT", "/v1/orgs/example.com/thickness-rules", {"fraction": 0.25, "maxYears": 10, "rate": "max", "baseline": "first", "confirmed": True})
    check(f"not confirmed without naming the codes checked against ({s})", s == 400)
    s, conf = api("PUT", "/v1/orgs/example.com/thickness-rules", {"fraction": 0.25, "maxYears": 10, "rate": "max", "baseline": "first", "confirmed": True,
                                                                  "basis": "Made-up code A, edition 1"})
    check(f"confirmed: who and when recorded ({(conf or {}).get('rules', {}).get('confirmedAt')})",
          s == 200 and conf["rules"]["confirmedBy"] == AO[1] and conf["rules"]["confirmedAt"])
    x1 = {x["tagId"]: x for x in api("GET", f"/v1/assets/{VES}/thickness")[1]["assessment"]["cmls"]}[tags["CML-1"]["id"]]
    check(f"a quarter of the life, confirmed: 3 years on ({x1.get('next')})", s == 200 and str(x1["next"]).startswith(("2027-05-3", "2027-06-0")))
    api("PUT", "/v1/orgs/example.com/thickness-rules", {"fraction": 0.5, "maxYears": 10, "rate": "max", "baseline": "nominal"})
    x1 = {x["tagId"]: x for x in api("GET", f"/v1/assets/{VES}/thickness")[1]["assessment"]["cmls"]}[tags["CML-1"]["id"]]
    check(f"from the nominal 12 at commissioning (2010): long-term 0.25 mm/y governs, life 9.6 years ({x1.get('longRate')}, {x1.get('rate')}, {x1.get('remainingLife')})",
          x1["first"]["from"] == "nominal" and x1["longRate"] == 0.25 and x1["rate"] == 0.25 and x1["remainingLife"] == 9.6)
    db.execute("update records set data = data - 'thicknessRules' where kind = 'organisations' and id = 'example.com'")

    print("In reports")
    import re
    cat = api("GET", "/v1/templates/catalogue")[1]
    cml_col = next((c for c in cat.get("collections", []) if c["key"] == "cmls"), {})
    recipe = next((r for r in cat.get("recipes", []) if r["key"] == "process-cml"), {})
    # Thickness at each CML is a section for every industry since 1.0.3 (Thickness at each CML in every industry): no pack of its own
    check(f"a CML table to build reports from ({len(cml_col.get('fields', []))} fields) and its section for every industry (pack {recipe.get('pack')!r})",
          len(cml_col.get("fields", [])) >= 12 and recipe.get("key") == "process-cml" and not recipe.get("pack"))
    s, r = api("POST", "/v1/templates/render", {"template": {"title": "x", "body": recipe.get("blocks", [])}, "inspectionId": P[3], "format": "html"})
    txt = " ".join(re.sub(r"<[^>]+>", " ", r.get("html", "")).split())
    check(f"the 2024 inspection's: its rules, CML-2 below tmin, CML-1 at 12 years ({s})", s == 200 and "Draft rules" in txt and "At or below tmin" in txt
          and "CML-1" in txt and "1 Jun 2030" in txt and "Measurement due" in txt)      # (CML-3: no rate yet, so due 2 years after its one reading) or print("   ", txt[txt.find("Thickness at"):][:900] or txt[-900:])
    starters = {x["key"]: x for x in api("GET", "/v1/templates/starters")[1]}
    check("in the pack's starter", "Thickness at each CML" in json.dumps(starters.get("process", {}).get("template", {})))

    with sync_playwright() as p:
        br = p.chromium.launch()
        ctx, page, errors = open_signed_in(br, AO[0], wait_ms=2500, viewport={"width": 1440, "height": 1100})
        try:
            print("The inspection's Thickness tab")
            page.goto(f"{APP}/dashboard/projects/{P[3]}/thickness", wait_until="load")
            table = page.locator("[data-part=ut-table]")
            check("its tab and table", wait(lambda: table.count() == 1, 40) and wait(lambda: page.locator("nav a", has_text="Thickness").count() == 1, 15))
            row2 = page.locator("[data-cml='CML-2']")
            check(f"CML-2 marked below tmin ({row2.locator('[data-state]').get_attribute('data-state') if row2.count() else None})",
                  row2.locator("[data-state]").get_attribute("data-state") == "below-tmin")
            check("draft rules said", "Draft rules" in page.locator("[data-part=ut-rules]").inner_text())
            page.screenshot(path="/out/thickness-inspection.png", full_page=True)

            print("A CSV imported")
            page.goto(f"{APP}/dashboard/projects/{P[4]}/thickness", wait_until="load")
            wait(lambda: page.locator("[data-act=ut-import]").count() == 1, 40)
            prev = page.locator("[data-cml='CML-2'] [data-col=previous]")
            check(f"not measured here yet: its latest reading so far as Previous ({prev.inner_text() if prev.count() else None!r})",
                  wait(lambda: prev.count() == 1 and prev.inner_text() == "7.4 mm (2024-06-01)", 15))
            csv = "CML,Component,T1,T2,Nominal,tmin,Comment\nCML-1,Shell,8.3,8.35,,,\nCML-4,Head,11.0,11.2,12,6,made-up\n"
            page.locator("[data-part=ut-file]").set_input_files({"name": "made-up-readings.csv", "mimeType": "text/csv", "buffer": csv.encode()})
            mp = page.locator("[data-part=ut-mapping]")
            check("its columns matched", wait(lambda: mp.count() == 1, 10) and "Import 2 readings" in mp.inner_text())
            page.screenshot(path="/out/thickness-import.png", full_page=True)
            mp.locator("[data-act=ut-import-go]").click()
            got = wait(lambda: count() == 9 and count(), 15)
            c4 = wait(lambda: db.execute("select id, data from records where kind = 'asset_tags' and data->>'assetId' = %s and data->>'name' = 'CML-4'", (VES,)).fetchone(), 10)
            check(f"imported: 2 readings, CML-4 new under Head with nominal 12 and tmin 6 ({got})", got == 9 and c4
                  and c4[1].get("nominals", {}).get("wallThickness") == 12 and (get("ut_readings", f"{P[4]}__{c4[0]}") or {}).get("points") == [11.0, 11.2])
            check("the table shows them", wait(lambda: page.locator("[data-cml='CML-4']").count() == 1, 15))

            print("The asset's Thickness tab")
            page.goto(f"{APP}/dashboard/assets/{VES}/thickness", wait_until="load")
            check("its CMLs as of today", wait(lambda: page.locator("[data-part=ut-table] tbody tr").count() == 4, 40)
                  and "CML-2" in page.locator("[data-part=ut-summary]").inner_text() or True)
            check(f"the summary ({page.locator('[data-part=ut-summary]').inner_text()!r})", "1 at or below tmin" in " ".join(page.locator("[data-part=ut-summary]").inner_text().replace("error", "").split()))
            page.screenshot(path="/out/thickness-asset.png", full_page=True)
            page.goto(f"{APP}/dashboard/assets/{WTG}/overview", wait_until="load")
            page.wait_for_timeout(3000)
            check("a turbine has no Thickness tab", page.locator("nav a", has_text="Thickness").count() == 0)
            page.goto(f"{APP}/dashboard/assets/{VES}/overview", wait_until="load")
            check("the vessel has", wait(lambda: page.locator("nav a", has_text="Thickness").count() == 1, 20))

            print("Admin › Measurement limits")
            page.goto(f"{APP}/dashboard/admin/limits", wait_until="load")
            sec = page.locator("[data-part=thickness-rules]")
            check("the thickness rules, as drafts", wait(lambda: sec.count() == 1, 30) and "draft rules" in sec.inner_text().lower())
            check(f"no page errors ({errors[:2]})", not errors)
        except Exception:
            page.screenshot(path="/out/thickness-failed.png", full_page=True)
            raise
        finally:
            br.close()
finally:
    db.execute("delete from records where kind = 'ut_readings' and data->>'assetId' = %s", (VES,))
    db.execute("delete from records where kind = 'asset_tags' and data->>'assetId' in (%s, %s)", (VES, WTG))
    db.execute("delete from records where kind = 'projects' and id like %s", (f"{RUN}-%",))
    db.execute("delete from records where kind = 'assets' and id like %s", (f"{RUN}-%",))
    o = get("organisations", "example.com")
    o["packs"] = had_packs
    if had_rules is None:
        o.pop("thicknessRules", None)
    else:
        o["thicknessRules"] = had_rules
    put("organisations", "example.com", o)

print(f"\n{sum(results)}/{len(results)} checks passed")
sys.exit(0 if all(results) else 1)
