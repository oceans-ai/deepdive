"""The blade map (step D2: functions/src/blade-map.ts, functions/src/api/blade-map.ts), on made-up records: a wind
turbine, an inspection, its turbine model with findings placed on it (the placement file written as the service writes
it), and findings placed by hand.

  - where each finding is: from the model (blade, distance, side, chord, how far it runs), given on the finding (Blade,
    Distance from root, side), its blade from a tag ("Blade C"); on the tower (listed apart); without a place (counted);
    numbered as the reports number them (F-001, oldest first);
  - the SVG: a dot per finding with its number, the three blades or one;
  - refused: someone who can't see the asset; an inspection of another asset; no inspection;
  - Tags & data map › Schematic › Blade map: its dots, a dot opening its finding in Review, downloadable; the old
    Turbine maps tab gone (its link opens the data map);
  - reports: the blade-map block (all blades, one blade) and its caption; the Wind "A section per blade" recipe has it;
    on a solar inspection it says it isn't a turbine's.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \\
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 requests boto3 'psycopg[binary]==3.2.3' && python /smoke/blade_map_smoke.py"
"""
import json, re, sys, time
sys.path.insert(0, "/smoke")
import psycopg
from playwright.sync_api import sync_playwright
from stack import PEOPLE, api, ensure_person, open_schematic, open_signed_in, remove_person, s3_delete_prefix, s3_put, sign_in

PG = "postgresql://deepdive:local-dev-password@localhost:5434/deepdive"
RUN = f"bm{int(time.time()) % 100000}"
A = PEOPLE["tester@example.com"]
ASSET, P, OTHER, P2 = f"{RUN}-wtg", f"{RUN}-p1", f"{RUN}-solar", f"{RUN}-p2"
SET = f"projects/{P}/folders/{RUN}-set"
M = f"{RUN}-model"
OUTSIDER = f"bm-outsider-{RUN}@example.com"
APP = "http://localhost:4200"
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}", flush=True)


db = psycopg.connect(PG, autocommit=True)
put = lambda kind, id, data: db.execute("insert into records (kind, id, data) values (%s, %s, %s) on conflict (kind, id) do update set data = excluded.data",
                                        (kind, id, json.dumps(data)))
n = 0


def finding(p, a, cls, sev, **extra):
    global n
    n += 1
    put("findings", f"{RUN}-f{n}", {"projectId": p, "assetId": a, "domain": "example.com", "defectClass": cls, "severity": sev, "status": "open",
                                    "evidenceId": f"{RUN}-e{n}", "createdAt": {"$time": f"2026-11-16T10:{n:02d}:00.000Z"}, **extra})
    return f"{RUN}-f{n}"



def landed(page, pattern, secs):
    """Wait for the page to reach an address (a redirect): page.url alone doesn't change while a check sleeps."""
    try:
        page.wait_for_url(pattern, timeout=secs * 1000)
    except Exception:
        pass

def wait(cond, secs, step=0.5):
    end = time.time() + secs
    while time.time() < end:
        try:
            if cond(): return True
        except Exception:
            pass
        time.sleep(step)
    return False


try:
    put("assets", ASSET, {"assetName": f"Made-up WTG {RUN}", "domain": "example.com", "ownerOrg": "example.com", "siteId": "demo-site-1",
                          "assetClass": "wind-turbine", "users": [A], "createdBy": A, "deleted": False})
    put("assets", OTHER, {"assetName": f"Made-up block {RUN}", "domain": "example.com", "ownerOrg": "example.com", "siteId": "demo-site-1",
                          "assetClass": "solar-block", "users": [A], "createdBy": A, "deleted": False})
    for pid, aid in ((P, ASSET), (P2, OTHER)):
        put("projects", pid, {"name": f"Made-up survey {RUN}{'' if pid == P else ' (solar)'}", "domain": "example.com", "ownerOrg": "example.com", "assetId": aid,
                              "inspectionDate": "2026-11-16", "deleted": False, "methods": ["visual"], "projectType": "visual",
                              "people": {A: {"role": "owner", "readonly": False}}})
    put("asset_tags", f"{RUN}-tc", {"name": "Blade C", "domain": "example.com", "kind": "point", "assetId": ASSET})
    f_model = finding(P, ASSET, "Made-up crack", 3)                                                       # F-001: on the model, blade A
    f_given = finding(P, ASSET, "Made-up erosion", 2, values={"blade": "B", "distanceFromRoot": 41.5, "bladeSide": "Leading edge"})   # F-002
    f_tag = finding(P, ASSET, "Made-up chip", 1, assetTagIds=[f"{RUN}-tc"], values={"distanceFromRoot": 50.2, "bladeSide": "Trailing edge"})  # F-003
    f_tower = finding(P, ASSET, "Made-up paint damage", 1)                                                 # F-004: on the tower
    f_none = finding(P, ASSET, "Made-up note", 1)                                                          # F-005: no place
    f_model2 = finding(P, ASSET, "Made-up split", 2)                                                       # F-006: on the model, blade A suction
    finding(P, ASSET, "Made-up rejected", 3, status="rejected", values={"blade": "A", "distanceFromRoot": 5})   # not live: not on the map
    finding(P2, OTHER, "Made-up hot spot", 2)
    # the turbine's model and the placement file, as turbine-models.ts and the service write them
    spec = {"rotorDiameter": 110, "hubHeight": 95, "bladeLength": 53.6905, "maxChord": 4.0613, "rootDiameter": 3.0921, "hubRadius": 1.3095,
            "yaw": 230, "azimuth": 17, "pitch": 0}
    path = f"models-source/{M}/findings3d.json"
    placed = [
        {"id": f_model, "image": "MU_0001.JPG", "point": [1, 2, 3], "distanceM": 14, "missed": 0,
         "where": {"part": "blade", "blade": "A", "distanceFromRoot": 12.4, "spanPercent": 23.1, "bladeSide": "Pressure side", "chordPosition": 35, "offM": 0.01, "spanM": [11.6, 13.5]}},
        {"id": f_model2, "image": "MU_0002.JPG", "point": [1, 2, 3], "distanceM": 14, "missed": 0,
         "where": {"part": "blade", "blade": "A", "distanceFromRoot": 30.0, "spanPercent": 55.9, "bladeSide": "Suction side", "chordPosition": 70, "offM": 0.01}},
        {"id": f_tower, "image": "MU_0003.JPG", "point": [1, 2, 3], "distanceM": 14, "missed": 0, "where": {"part": "tower", "heightM": 40.2}},
    ]
    s3_put(path, json.dumps({"version": 1, "frame": "mesh", "placed": placed, "notPlaced": []}).encode(), "application/json")
    put("models", M, {"assetId": ASSET, "type": "3D", "pipeline": "v2", "kind": "turbine", "title": f"Made-up V110 {RUN}", "createdBy": A, "upAxis": "+z",
                      "createdTime": {"$time": "2026-11-16T09:00:00Z"}, "tiling": {"status": "failed", "error": "not tiled in this test"},
                      "turbine": {"given": {"rotorDiameter": 110, "hubHeight": 95}, "spec": spec, "site": {"lat": 47.2, "lon": -1.5}},
                      "cameras": {"status": "ready", "kind": "drone", "path": f"models-source/{M}/cameras/cameras.json", "dataSet": SET, "count": 3},
                      "findings3d": {"status": "ready", "path": path, "placed": 3, "notPlaced": 0, "finishedAt": {"$time": "2026-11-16T11:00:00Z"}}})
    tok = sign_in("tester@example.com")

    print("Where each finding is")
    s, r = api(tok, "GET", f"/assets/{ASSET}/blade-map?inspection={P}")
    items = {i["ref"]: i for i in r.get("items") or []}
    check(f"answered ({s}), drawn from the model ({r.get('specFrom')}, {r.get('spec', {}).get('bladeLength')} m)", s == 200 and r.get("specFrom") == "model")
    a = items.get("F-001", {})
    check(f"F-001 from the model: blade A, 12.4 m, pressure side, 35 %, running 11.6–13.5 m ({a})",
          a.get("blade") == "A" and a.get("distanceFromRoot") == 12.4 and a.get("bladeSide") == "Pressure side" and a.get("chordPosition") == 35
          and a.get("spanM") == [11.6, 13.5] and a.get("source") == "model")
    b = items.get("F-002", {})
    check(f"F-002 given: blade B, 41.5 m, leading edge ({b.get('blade')}, {b.get('distanceFromRoot')}, {b.get('bladeSide')}, {b.get('source')})",
          b.get("blade") == "B" and b.get("distanceFromRoot") == 41.5 and b.get("bladeSide") == "Leading edge" and b.get("source") == "given")
    c = items.get("F-003", {})
    check(f"F-003 its blade from its tag: C, 50.2 m ({c.get('blade')}, {c.get('source')})", c.get("blade") == "C" and c.get("source") == "tag")
    check(f"F-004 on the tower, listed apart ({r.get('others')})", [o["ref"] for o in r.get("others") or []] == ["F-004"] and r["others"][0]["part"] == "tower")
    check(f"F-005 without a place: counted ({r.get('unplaced')}); the rejected one left out", r.get("unplaced") == 1 and "F-007" not in items and len(items) == 4)
    svg = r.get("svg") or ""
    dots = re.findall(r'data-finding="([^"]+)"', svg)
    nums = re.findall(r'text-anchor="middle">(\d+)</text></g>', svg)
    check(f"the SVG: a dot each ({len(dots)}), numbered as the reports ({sorted(nums)})",
          sorted(dots) == sorted([f_model, f_given, f_tag, f_model2]) and sorted(nums) == ["1", "2", "3", "6"] and "Not on the blades: F-004 (tower, 40 m up)" in svg)
    s, r1 = api(tok, "GET", f"/assets/{ASSET}/blade-map?inspection={P}&blades=A")
    check(f"blade A alone: its two dots ({len(re.findall('data-finding=', r1.get('svg') or ''))}), no other blade drawn",
          s == 200 and len(re.findall("data-finding=", r1["svg"])) == 2 and 'data-blade="B"' not in r1["svg"])
    # without the model: the reference blade at the furthest finding
    db.execute("update records set data = jsonb_set(data, '{deleted}', 'true') where kind = 'models' and id = %s", (M,))
    s, r2 = api(tok, "GET", f"/assets/{ASSET}/blade-map?inspection={P}")
    check(f"no model: the reference blade to the furthest finding ({r2.get('specFrom')}, {r2.get('spec', {}).get('bladeLength')} m), the given ones only ({len(r2.get('items') or [])})",
          r2.get("specFrom") == "reference" and r2["spec"]["bladeLength"] == 60 and len(r2["items"]) == 2)
    db.execute("update records set data = jsonb_set(data, '{deleted}', 'false') where kind = 'models' and id = %s", (M,))

    print("Refused")
    ensure_person(OUTSIDER)
    s, _ = api(sign_in(OUTSIDER, "made-up-pass-1"), "GET", f"/assets/{ASSET}/blade-map?inspection={P}")
    check(f"someone who can't see the asset ({s})", s in (403, 404))
    s, _ = api(tok, "GET", f"/assets/{ASSET}/blade-map?inspection={P2}")
    check(f"an inspection of another asset ({s})", s == 400)
    s, _ = api(tok, "GET", f"/assets/{ASSET}/blade-map")
    check(f"no inspection ({s})", s == 400)

    print("Reports")
    R = lambda body, P_: api(tok, "POST", "/templates/render", {"template": {"title": "x", "body": body}, "inspectionId": P_, "format": "html"})
    s, h = R([{"id": "b1", "type": "blade-map", "blades": "all", "caption": True}], P)
    html = h.get("html") or ""
    check(f"the block ({s}): the map with its {len(re.findall('data-finding=', html))} dots, fitted to the page, its caption",
          s == 200 and len(re.findall("data-finding=", html)) == 4 and 'style="width:100%;height:auto"' in html and "Not on the blades: F-004" in html)
    s, h = R([{"id": "b1", "type": "blade-map", "blades": "B", "caption": False}], P)
    check("one blade, no caption", len(re.findall("data-finding=", h.get("html") or "")) == 1 and "Not on the blades" not in (h.get("html") or ""))
    s, h = R([{"id": "b1", "type": "blade-map", "blades": "all", "caption": True}], P2)
    check(f"a solar inspection: nothing drawn, said ({h.get('warnings')})", "<svg" not in (h.get("html") or "") and any("not of a wind turbine" in w for w in h.get("warnings") or []))
    s, cat = api(tok, "GET", "/templates/catalogue")
    rec = {x["key"]: x for x in cat.get("recipes") or []}
    check("the Wind recipe \"A section per blade\" opens with the map", any(b.get("type") == "blade-map" for b in rec.get("wind-per-blade", {}).get("blocks", [])))
    s, h = api(tok, "POST", "/templates/render", {"template": {"title": "x", "body": [{"id": "b1", "type": "blade-map", "blades": "all", "caption": True}]}, "format": "html"})
    check("the editor's preview (sample data) draws a made-up map", len(re.findall("data-finding=", h.get("html") or "")) == 4)

    print("Tags & data map › Schematic › Blade map")
    with sync_playwright() as p:
        b = p.chromium.launch()
        ctx, page, errors = open_signed_in(b, "tester@example.com", wait_ms=2000, viewport={"width": 1440, "height": 1100})
        page.goto(f"{APP}/dashboard/assets/{ASSET}/models?view=blades", wait_until="load")
        landed(page, f"**/assets/{ASSET}/tags", 20)
        check(f"the old Turbine maps link opens the Tags & data map ({page.url.split('/dashboard/')[-1]})", wait(lambda: page.url.endswith(f"/assets/{ASSET}/tags"), 20))
        page.goto(f"{APP}/dashboard/assets/{ASSET}/models", wait_until="load")
        page.wait_for_timeout(3000)
        check("no Turbine maps tab in Models & drawings", page.locator("[data-view=blades]").count() == 0)
        m = open_schematic(page, ASSET, "blades")
        dots = m.locator("[data-finding]")
        check(f"the blade map on the data map: {dots.count()} dots", wait(lambda: dots.count() == 4, 20))
        check("it can be downloaded", page.locator("[data-act=schematic-download]").count() == 1)
        page.wait_for_timeout(600)
        page.screenshot(path="/out/blade-map.png", full_page=True)
        m.locator(f"[data-finding='{f_given}']").first.click()
        check(f"a dot opens its finding in Review ({page.url.split('/dashboard/')[-1][:90]})",
              wait(lambda: f"/projects/{P}/review" in page.url and f"finding={f_given}" in page.url, 15))
        check(f"no page errors ({errors[:2]})", not errors)
        b.close()
finally:
    s3_delete_prefix(f"models-source/{M}/")
    db.execute("delete from records where kind in ('findings', 'asset_tags', 'models') and id like %s", (f"{RUN}-%",))
    db.execute("delete from records where kind in ('projects', 'assets') and id like %s", (f"{RUN}-%",))
    remove_person(OUTSIDER)

print(f"\n{sum(results)}/{len(results)} checks passed")
sys.exit(0 if all(results) else 1)
