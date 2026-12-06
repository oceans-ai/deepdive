"""Schematics as a surface of the Tags & data map (functions/src/api/schematics.ts, frontend schematic-surface), on
made-up records: an offshore wind turbine on a monopile (its turbine model, flanges, substructure), an onshore one, a
jacket; their tags named as profiles name components.

  - which schematics: the turbine's blade, tower, nacelle and subsea maps (no subsea map onshore); the jacket's map;
  - tags tied to regions by their names: a blade, a tower section, the whole tower, a nacelle part, several parts
    ("Hub and pitch system", "Drivetrain (main bearing, gearbox)"), the transition piece, the J-tubes, a jacket member,
    "Legs", a node typed loosely; a tag naming nothing tied to nothing;
  - refused: someone who can't see the asset;
  - the screen: Tags & data map › Schematic: a region filled in its tag's condition in the chosen inspection; a region
    picks its tag; a tag picked in the list has its regions outlined; another schematic chosen.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \\
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 requests boto3 'psycopg[binary]==3.2.3' && python /smoke/schematic_smoke.py"
"""
import json, sys, time
sys.path.insert(0, "/smoke")
import psycopg
from playwright.sync_api import sync_playwright
from stack import PEOPLE, api, ensure_person, open_signed_in, remove_person, sign_in

PG = "postgresql://deepdive:local-dev-password@localhost:5434/deepdive"
RUN = f"sc{int(time.time()) % 100000}"
A = PEOPLE["tester@example.com"]
WTG, ON, JK, P, PJ, OLD = f"{RUN}-wtg", f"{RUN}-on", f"{RUN}-jk", f"{RUN}-p1", f"{RUN}-pj", f"{RUN}-old"
M = f"{RUN}-model"
OUTSIDER = f"sc-outsider-{RUN}@example.com"
APP = "http://localhost:4200"
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}", flush=True)


db = psycopg.connect(PG, autocommit=True)
put = lambda kind, id, data: db.execute("insert into records (kind, id, data) values (%s, %s, %s) on conflict (kind, id) do update set data = excluded.data",
                                        (kind, id, json.dumps(data)))


def wait(cond, secs, step=0.5):
    end = time.time() + secs
    while time.time() < end:
        try:
            v = cond()
            if v: return v
        except Exception:
            pass
        time.sleep(step)
    return None


TURBINE_TAGS = ["Blade A", "Blade B", "Tower section 2", "Tower", "Gearbox", "Hub and pitch system", "Drivetrain (main bearing, gearbox)",
                "Transition piece", "J-tubes and cable entry", "Something else"]
tag = {}
try:
    base = {"domain": "example.com", "ownerOrg": "example.com", "siteId": "demo-site-1", "users": [A], "createdBy": A, "deleted": False}
    sub = {"interface": 18, "tpBottom": -6, "seabed": -28, "diameter": 7, "datum": "LAT", "boatLanding": 180,
           "jTubes": [{"name": "J1", "bearing": 60}, {"name": "J2", "bearing": 300}], "anodes": [-12]}
    put("assets", WTG, {**base, "assetName": f"Made-up offshore WTG {RUN}", "assetClass": "wind-turbine", "foundation": "monopile", "substructure": sub})
    # a turbine as the older screens made it: its kind in assetType only (the demo turbine is one)
    put("assets", OLD, {**base, "assetName": f"Made-up older WTG {RUN}", "assetType": "wind-turbine", "foundation": "monopile", "substructure": sub})
    put("assets", ON, {**base, "assetName": f"Made-up onshore WTG {RUN}", "assetClass": "wind-turbine", "foundation": "onshore"})
    J = {"legs": 4, "levels": [{"name": "L1", "elevation": 12}, {"name": "L2", "elevation": -10}, {"name": "L3", "elevation": -30}, {"name": "L4", "elevation": -52}],
         "seabed": -54, "datum": "LAT", "topSpacing": 12, "bottomSpacing": 20, "bracing": "X"}
    put("assets", JK, {**base, "assetName": f"Made-up jacket {RUN}", "assetClass": "jacket", "jacket": J})
    for pid, aid in ((P, WTG), (PJ, JK)):
        put("projects", pid, {"name": f"Made-up survey {RUN} {aid[-3:]}", "domain": "example.com", "ownerOrg": "example.com", "assetId": aid,
                              "inspectionDate": "2026-11-17", "deleted": False, "methods": ["visual"], "projectType": "visual", "people": {A: {"role": "owner", "readonly": False}}})
    for i, name in enumerate(TURBINE_TAGS):
        tag[name] = f"{RUN}-t{i}"
        put("asset_tags", tag[name], {"name": name, "nameKey": name.lower(), "domain": "example.com", "kind": "component", "assetId": WTG})
    for i, name in enumerate(["D2a Row A", "Legs", "node b1  l3"]):
        tag[name] = f"{RUN}-j{i}"
        put("asset_tags", tag[name], {"name": name, "nameKey": name.lower(), "domain": "example.com", "kind": "component", "assetId": JK})
    put("models", M, {"assetId": WTG, "type": "3D", "pipeline": "v2", "kind": "turbine", "title": "Made-up V110", "createdBy": A, "upAxis": "+z",
                      "createdTime": {"$time": "2026-11-17T09:00:00Z"}, "tiling": {"status": "failed", "error": "not tiled in this test"},
                      "turbine": {"given": {"rotorDiameter": 110, "hubHeight": 95}, "site": {"lat": 47.2, "lon": -1.5}, "tower": {"flanges": [22.4, 47.1, 71.0]},
                                  "spec": {"rotorDiameter": 110, "hubHeight": 95, "bladeLength": 53.69, "maxChord": 4.06, "rootDiameter": 3.09, "nacelleLength": 12.2,
                                           "nacelleWidth": 3.3, "nacelleHeight": 3.3, "towerBaseDiameter": 4.2, "towerTopDiameter": 2.9}}})
    # findings at tags: Blade A severe, the gearbox minor
    for i, (t, sev) in enumerate((("Blade A", 3), ("Gearbox", 1))):
        put("findings", f"{RUN}-f{i}", {"projectId": P, "assetId": WTG, "domain": "example.com", "defectClass": "Made-up", "severity": sev, "status": "open",
                                        "assetTagIds": [tag[t]], "values": {"blade": "A", "distanceFromRoot": 20} if t == "Blade A" else {"nacelleLocation": "Gearbox"},
                                        "createdAt": {"$time": f"2026-11-17T10:0{i}:00.000Z"}})
    tok = sign_in("tester@example.com")

    print("Which schematics, and the tags on them")
    s, r = api(tok, "GET", f"/assets/{WTG}/schematics?inspection={P}")
    sc = {x["key"]: x for x in r.get("schematics") or []}
    check(f"an offshore turbine ({s}): {list(sc)}", s == 200 and list(sc) == ["blades", "tower", "nacelle", "subsea"])
    L = lambda key, name: sorted(sc.get(key, {}).get("links", {}).get(tag[name], []))
    check(f"Blade A → {L('blades', 'Blade A')}", L("blades", "Blade A") == ["blade:A"])
    check(f"Tower section 2 → {L('tower', 'Tower section 2')}; Tower → {len(L('tower', 'Tower'))} sections",
          L("tower", "Tower section 2") == ["tower:section:2"] and L("tower", "Tower") == [f"tower:section:{i}" for i in range(1, 5)])
    check(f"Gearbox → {L('nacelle', 'Gearbox')}; Hub and pitch system → {L('nacelle', 'Hub and pitch system')}",
          L("nacelle", "Gearbox") == ["nacelle:Gearbox"] and L("nacelle", "Hub and pitch system") == ["nacelle:Pitch system", "nacelle:Spinner"])
    dt = L("nacelle", "Drivetrain (main bearing, gearbox)")
    check(f"Drivetrain (main bearing, gearbox) → {dt}", {"nacelle:Main bearing", "nacelle:Gearbox", "nacelle:Main shaft"} <= set(dt))
    check(f"Transition piece → {L('subsea', 'Transition piece')}; J-tubes → {L('subsea', 'J-tubes and cable entry')}",
          L("subsea", "Transition piece") == ["subsea:tp"] and L("subsea", "J-tubes and cable entry") == ["subsea:jtube:J1", "subsea:jtube:J2"])
    check("a tag naming nothing is on none", all(tag["Something else"] not in x["links"] for x in sc.values()))
    check("the inspection's findings drawn (Blade A's dot on the blade map)", 'data-finding="' + f"{RUN}-f0" + '"' in sc.get("blades", {}).get("svg", ""))
    s, r = api(tok, "GET", f"/assets/{OLD}/schematics")
    check(f"a turbine whose kind is only in its older type field: its schematics too ({[x['key'] for x in r.get('schematics') or []]})",
          [x["key"] for x in r.get("schematics") or []] == ["blades", "tower", "nacelle", "subsea"])
    s, r = api(tok, "GET", f"/assets/{ON}/schematics")
    check(f"an onshore turbine: no subsea map ({[x['key'] for x in r.get('schematics') or []]})", [x["key"] for x in r.get("schematics") or []] == ["blades", "tower", "nacelle"])
    s, r = api(tok, "GET", f"/assets/{JK}/schematics?inspection={PJ}")
    jk = (r.get("schematics") or [{}])[0]
    jl = jk.get("links") or {}
    check(f"a jacket: its map ({jk.get('key')}); D2a Row A → {jl.get(tag['D2a Row A'])}; 'node b1  l3' → {jl.get(tag['node b1  l3'])}; Legs → {len(jl.get(tag['Legs']) or [])} legs",
          jk.get("key") == "jacket" and jl.get(tag["D2a Row A"]) == ["jacket:D2a Row A"] and jl.get(tag["node b1  l3"]) == ["jacket:Node B1 L3"]
          and len(jl.get(tag["Legs"]) or []) == 4)
    ensure_person(OUTSIDER)
    s, _ = api(sign_in(OUTSIDER, "made-up-pass-1"), "GET", f"/assets/{WTG}/schematics")
    check(f"refused: someone who can't see the asset ({s})", s in (403, 404))

    print("Tags & data map › Schematic")
    with sync_playwright() as p:
        b = p.chromium.launch()
        ctx, page, errors = open_signed_in(b, "tester@example.com", wait_ms=2000, viewport={"width": 1440, "height": 1200})
        page.goto(f"{APP}/dashboard/assets/{WTG}/tags", wait_until="load")
        btn = page.locator("[data-surface=schematic]")
        check("a wind turbine's data map offers its schematic", wait(lambda: btn.count() == 1, 30))
        btn.click()
        a = page.locator("[data-part=schematic] [data-region='blade:A']").first
        wait(lambda: a.count() == 1, 20)
        fill = wait(lambda: a.evaluate("e => e.style.fill") or None, 10)
        check(f"Blade A filled in its tag's condition, severe ({fill})", fill in ("rgb(208, 59, 59)", "#d03b3b"))
        info = page.locator("[data-part=schematic-tags]")
        check(f"how many tags are on it and on any: {info.inner_text()!r}, naming the one on none ({info.get_attribute('title')!r})",
          "2 on this map" in info.inner_text() and "9 of 10 tags on the schematics" in info.inner_text() and info.get_attribute("title") == "Something else")
        page.locator("[data-part=schematic] [data-region='blade:B']").first.click()
        check("a region picks its tag (Blade B)", wait(lambda: page.locator(".tag-card__head h2").inner_text() == "Blade B", 10))
        page.locator("[data-schematic=nacelle]").click()
        gb = page.locator("[data-part=schematic] [data-region='nacelle:Gearbox']").first
        wait(lambda: gb.count() == 1, 10)
        page.locator(".tag-row").filter(has=page.get_by_text("Gearbox", exact=True)).first.click()
        check("a tag picked in the list (Gearbox): its region outlined", wait(lambda: page.locator(".tag-card__head h2").inner_text() == "Gearbox"
                                                                           and "chosen" in (gb.get_attribute("class") or ""), 10))
        mb = page.locator("[data-part=schematic] [data-region='nacelle:Main bearing']").first
        check("only its own (the main bearing is not outlined)", "chosen" not in (mb.get_attribute("class") or ""))
        gfill = gb.evaluate("e => e.style.fill")
        check(f"the gearbox in its condition, minor ({gfill})", gfill in ("rgb(250, 178, 25)", "#fab219"))
        page.wait_for_timeout(500)
        page.screenshot(path="/out/schematic-surface.png", full_page=True)
        # a new tag on the schematic: named after a part clicked, so tied to it
        page.locator("[data-schematic=blades]").click()
        page.get_by_role("button", name="New tag").click()
        check("New tag on a schematic: pick a part", wait(lambda: page.locator("[data-part=schematic-picking]").count() == 1, 5))
        page.locator("[data-part=schematic] [data-region='blade:A']").first.click()
        check("a part with a tag already: its tag picked, none made", wait(lambda: page.locator(".tag-card__head h2").inner_text() == "Blade A", 5))
        page.get_by_role("button", name="New tag").click()
        page.locator("[data-part=schematic] [data-region='blade:C']").first.click()
        nm = page.locator("#tag-name")
        check(f"another part: the form named after it ({nm.input_value() if nm.count() else None!r})", wait(lambda: nm.count() == 1 and nm.input_value() == "Blade C", 5))
        page.locator("form.tag-form button[type=submit]").first.click()
        made = wait(lambda: db.execute("select id from records where kind = 'asset_tags' and data->>'assetId' = %s and data->>'name' = 'Blade C'", (WTG,)).fetchone(), 10)
        c = page.locator("[data-part=schematic] [data-region='blade:C']").first
        check(f"saved ({bool(made)}) and tied to its part at once", bool(made) and wait(lambda: "linked" in (c.get_attribute("class") or ""), 15))
        check(f"no page errors ({errors[:2]})", not errors)
        b.close()
finally:
    db.execute("delete from records where kind in ('findings', 'asset_tags', 'models', 'projects', 'assets') and id like %s", (f"{RUN}-%",))
    remove_person(OUTSIDER)

print(f"\n{sum(results)}/{len(results)} checks passed")
sys.exit(0 if all(results) else 1)
