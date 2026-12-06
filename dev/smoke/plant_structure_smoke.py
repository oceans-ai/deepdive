"""A PV plant's structure and naming as tags (functions/src/plantstructure.ts, plantmodules.ts) on the new
stack (Postgres, Keycloak, S3; POST /v1/layouts/:id/structure and /v1/defects/together, the jobs naming findings): a made-up plant of two
stations (PDT 1, PDT 2), its tables one module wide running north-south, given a customer's spreadsheet (made up):
trackers and each table's side and number from the drive, junction boxes and strings by module ranges. Built with
the EXOSUN rule: every module named in the customer's columns (A PDT, B BJ, C string, D tracker, E table from the
drive, F module from the north end, G row), the tags of the physical tree (stations, trackers, tables) and the
electrical one (junction boxes, strings), lines naming no table of the drawing reported; the AMPEX rule; the
spreadsheet removed; a table gone in a new version of the layout, a tag made by hand under it moving up to its station. A finding on a placed image takes its module's names and tags, and the module gets its own tag.

Needs the dev stack and the demo data. Signs in as tester@example.com (owner); removes everything it makes. No browser:

    docker run --rm --network host -v "$PWD/dev/smoke:/smoke:ro" python:3.12-slim bash -c \
      "pip install -q boto3 'psycopg[binary]==3.2.3' && python /smoke/plant_structure_smoke.py"
"""
import json, sys, time
from stack import PEOPLE, API, Records, http, now, s3_delete_prefix, s3_get, s3_put, sign_in

ASSET = "demo-turbine-b07"; ORG = "example.com"; LAYOUT_ID = "e2e-structure-layout"; PROJECT = "e2e-structure"
LAYOUT_PATH = f"plant-layouts/{LAYOUT_ID}/v1.json"; LAYOUT_PATH_V2 = f"plant-layouts/{LAYOUT_ID}/v2.json"
db = Records()
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}")


def req(method, path, body=None, token=None):
    """The platform API; an error as {"error": status, "message": ...} as the older calls answered."""
    s, d = http(method, f"{API}{path}", body, token, timeout=300)
    d = d if isinstance(d, dict) else {}
    return d if s < 300 else {"error": s, "message": d.get("message", "")}


def put(path, data):
    kind, id = path.split("/", 1)
    db.put(kind, id, data)


def doc(path):
    kind, id = path.split("/", 1)
    return db.get(kind, id) or {}


def wait_for(fn, seconds=30):
    end = time.time() + seconds
    while time.time() < end:
        v = fn()
        if v:
            return v
        time.sleep(1)
    return fn()


def plant_tags():
    return {i: d for i, d in db.where("asset_tags", "assetId", ASSET) if d.get("source") == "plant"}


# a made-up plant: 2 stations, 4 tables each (one module wide, 10 modules north-south), 2 m east-west, 1 m apart along
ORIGIN = [700000.0, 6600000.0]
rows, modules = [], []
for st in range(2):
    for t in range(4):
        x = 10.0 + 6.0 * t + 40.0 * st
        name = f"PDT{st + 1}-T{t + 1:03d}"
        rows.append([name, st, t + 1, x - 1.0, x + 1.0, 0.0, 10.5])
        for m in range(10):
            modules.append([f"{name}-M{m + 1:02d}", len(rows) - 1, m, x, 0.5 + 1.05 * m, -1])        # M01 is the southernmost
LAYOUT = {"origin": ORIGIN, "angle": 0.0, "moduleSize": [2.0, 1.0], "stations": [{"key": "PDT1", "name": "PDT 1"}, {"key": "PDT2", "name": "PDT 2"}],
          "rows": rows, "modules": modules, "strings": [], "footprints": [], "geo": {"kind": "crs", "crs": "EPSG:2154"}}
# the customer's spreadsheet: a line per table (tracker, side, number), a line per string (BJ, string, module range)
SHEET = [{"table": "PDT1-T001", "tracker": "TR01", "side": "O", "number": 2}, {"table": "PDT1-T002", "tracker": "TR01", "side": "O", "number": 1},
         {"table": "PDT1-T003", "tracker": "TR01", "side": "E", "number": 1}, {"table": "PDT1-T004", "tracker": "TR01", "side": "E", "number": 2},
         {"table": "PDT1-T003", "bj": "BJ04", "string": "S07", "moduleFrom": 1, "moduleTo": 5},
         {"table": "PDT1-T003", "bj": "BJ04", "string": "S08", "moduleFrom": 6, "moduleTo": 10},
         {"table": "PDT9-T999", "tracker": "TR99"}]

token = sign_in("tester@example.com")
owner = PEOPLE["tester@example.com"]
assert not [d for _, d in db.where("plant_layouts", "assetId", ASSET) if d.get("status") != "replaced"], \
    f"{ASSET} has a plant layout already: this test gives it its own"
try:
    s3_put(LAYOUT_PATH, json.dumps(LAYOUT).encode())
    put(f"plant_layouts/{LAYOUT_ID}", {"assetId": ASSET, "domain": ORG, "fileName": "made-up plant (e2e).dxf", "status": "ready", "version": 1,
                                       "layoutPath": LAYOUT_PATH, "createdBy": owner, "createdAt": now()})

    print("EXOSUN, with the customer's spreadsheet")
    r = req("POST", f"/layouts/{LAYOUT_ID}/structure", {"naming": {"preset": "exosun"}, "import": {"file": "strings (e2e).xlsx", "rows": SHEET}}, token)
    sm = r.get("summary") or {}
    check(f"built ({sm.get('stations')} stations, {sm.get('trackers')} tracker, {sm.get('tables')} tables, {sm.get('junctionBoxes')} junction box, {sm.get('strings')} strings)",
          sm.get("stations") == 2 and sm.get("trackers") == 1 and sm.get("tables") == 8 and sm.get("junctionBoxes") == 1 and sm.get("strings") == 2)
    imp = sm.get("import") or {}
    check(f"the line naming no table of the drawing reported ({imp.get('matched')} of {imp.get('lines')} matched, {imp.get('unmatched')})",
          imp.get("lines") == 7 and imp.get("matched") == 6 and imp.get("unmatched") == ["PDT9-T999"])
    check(f"the rule in words ({sm.get('rule', '')[:70]}…)", "E and O" in sm.get("rule", "") and "from its north end (N1 is the northernmost)" in sm.get("rule", ""))
    s = json.loads(s3_get(sm.get("path", "x")))
    idx = {m[0]: i for i, m in enumerate(modules)}

    def names(mid):
        i = idx[mid]; m = modules[i]; t = s["tables"][m[1]]; mod = s["modules"][i]
        last = lambda k: k.split("/")[-1]
        return {"A": s["pdts"][t[0]], "B": last(s["bjs"][mod[3]]) if mod[3] >= 0 else "", "C": last(s["strings"][mod[2]]) if mod[2] >= 0 else "",
                "D": last(s["trackers"][t[1]]) if t[1] >= 0 else "", "E": f"{t[2]}{t[3] or ''}", "F": f"N{mod[0]}"}
    n1, n10 = names("PDT1-T003-M10"), names("PDT1-T003-M01")
    check(f"the northernmost module of a table is N1, its southernmost N10 ({n1['F']}, {n10['F']})", n1["F"] == "N1" and n10["F"] == "N10")
    check(f"every column from the drawing and the spreadsheet ({n1})", n1 == {"A": "PDT 1", "B": "BJ04", "C": "S07", "D": "TR01", "E": "E1", "F": "N1"})
    check(f"strings by module range, counted from the north ({n10['C']})", n10["C"] == "S08")
    check(f"a table the spreadsheet doesn't cover: its PDT and module only ({names('PDT2-T001-M05')})",
          names("PDT2-T001-M05") == {"A": "PDT 2", "B": "", "C": "", "D": "", "E": "", "F": "N6"})

    tags = plant_tags()
    by_level = {}
    for k, t in tags.items(): by_level.setdefault(t["plant"]["level"], []).append((k, t))
    check(f"the tags ({ {k: len(v) for k, v in by_level.items()} })", {k: len(v) for k, v in by_level.items()} == {"station": 2, "tracker": 1, "table": 8, "bj": 1, "string": 2})
    tid = lambda level, name: next((k for k, t in by_level.get(level, []) if t["name"] == name), None)
    check("the physical tree: table under its tracker, tracker under its station, other tables under their station",
          tags[tid("table", "PDT1-T003")]["parentId"] == tid("tracker", "TR01") and tags[tid("tracker", "TR01")]["parentId"] == tid("station", "PDT 1")
          and tags[tid("table", "PDT2-T001")]["parentId"] == tid("station", "PDT 2"))
    check("the electrical one: string under its junction box, junction box under its station",
          tags[tid("string", "String S07")]["parentId"] == tid("bj", "BJ BJ04") and tags[tid("bj", "BJ BJ04")]["parentId"] == tid("station", "PDT 1"))
    check("a table says its place from the drive", tags[tid("table", "PDT1-T004")]["plant"].get("label") == "E2")

    print("A finding on a placed image")
    gsd, W, H = 0.02, 1000, 800
    mx, my = modules[idx["PDT1-T003-M10"]][3], modules[idx["PDT1-T003-M10"]][4]
    pose = {"layoutId": LAYOUT_ID, "version": 1, "x": mx, "y": my, "heading": 0.0, "gsd": gsd, "w": W, "h": H, "method": "snapped", "confidence": "high"}
    put(f"projects/{PROJECT}", {"name": "Structure (e2e)", "assetId": ASSET, "domain": ORG, "createdBy": owner, "deleted": False,
                                "people": {owner: {"role": "owner", "readonly": False}}})
    put("images/e2e-structure-img", {"projectId": PROJECT, "fileName": "e2e.jpg", "deleted": False, "layout": pose, "mediumFileSize": {"width": W, "height": H}})
    c = [W / 2, H / 2]
    put("findings/e2e-structure-f", {"projectId": PROJECT, "assetId": ASSET, "imageId": "e2e-structure-img", "defectClass": "Hot spot (cell)", "status": "open",
                                     "kind": "thermal", "severity": 1, "geometry": {"shape": "rectangle", "points": [c[0] - 5, c[1] - 5, c[0] + 5, c[1] - 5, c[0] + 5, c[1] + 5, c[0] - 5, c[1] + 5]}})
    f = wait_for(lambda: (lambda d: d if (d.get("module") or {}).get("names") else None)(doc("findings/e2e-structure-f")), 40) or {}
    mod = f.get("module") or {}
    check(f"named in the customer's columns ({mod.get('id')}: {mod.get('names')})", mod.get("id") == "PDT1-T003-M10" and (mod.get("names") or {}).get("E") == "E1"
          and (mod.get("names") or {}).get("C") == "S07")
    want = {tid("station", "PDT 1"), tid("tracker", "TR01"), tid("table", "PDT1-T003"), tid("bj", "BJ BJ04"), tid("string", "String S07"), mod.get("tag")}
    check(f"tagged with its places and its module ({len(set(f.get('assetTagIds') or []))} tags)", want <= set(f.get("assetTagIds") or []))
    mt = wait_for(lambda: plant_tags().get(mod.get("tag") or "~"), 20) or {}
    check(f"the module's own tag made, under its table ({mt.get('name')})", mt.get("name") == "PDT1-T003-M10" and mt.get("parentId") == tid("table", "PDT1-T003"))

    print("One defect by two methods (defects/together)")
    other = [c[0], c[1] + 60]                                   # 1.2 m south: the next module along the table
    for fid, kind, at in (("e2e-structure-f2", "thermal", c), ("e2e-structure-v", "visual", c), ("e2e-structure-v2", "visual", other)):
        put(f"findings/{fid}", {"projectId": PROJECT, "assetId": ASSET, "imageId": "e2e-structure-img", "defectClass": "Visual anomaly" if kind == "visual" else "Hot spot (cell)",
                                "status": "open", "kind": kind, "method": kind, "severity": 1,
                                "geometry": {"shape": "rectangle", "points": [at[0] - 5, at[1] - 5, at[0] + 5, at[1] - 5, at[0] + 5, at[1] + 5, at[0] - 5, at[1] + 5]}})
    mods = wait_for(lambda: (lambda m: m if all(m.values()) else None)({x: (doc(f"findings/{x}").get("module") or {}).get("id")
                                                                      for x in ("e2e-structure-f", "e2e-structure-f2", "e2e-structure-v", "e2e-structure-v2")}), 40) or {}
    check(f"the findings on their modules ({sorted(set(mods.values()))})", mods.get("e2e-structure-v2") and mods.get("e2e-structure-v2") != mods.get("e2e-structure-f"))
    r = req("POST", "/defects/together", {"findingIds": ["e2e-structure-f", "e2e-structure-f2"]}, token)
    check(f"two thermal findings refused ({r.get('message', '')[:60]})", r.get("error") == 400 and "different methods" in r.get("message", ""))
    r = req("POST", "/defects/together", {"findingIds": ["e2e-structure-f", "e2e-structure-v2"]}, token)
    check(f"findings on different modules refused ({r.get('message', '')[:60]})", r.get("error") == 400 and "same module" in r.get("message", ""))
    r = req("POST", "/defects/together", {"findingIds": ["e2e-structure-f", "e2e-structure-v"]}, token)
    a_, b_ = doc("findings/e2e-structure-f").get("together") or {}, doc("findings/e2e-structure-v").get("together") or {}
    check(f"a hot spot and the visual finding on its module linked ({a_.get('ids')})", r.get("ok") and a_.get("id") and a_.get("id") == b_.get("id")
          and sorted(a_.get("ids") or []) == ["e2e-structure-f", "e2e-structure-v"])
    r = req("POST", "/defects/together", {"findingIds": ["e2e-structure-v"], "unlink": True}, token)
    check("unlinked: the group gone from both", r.get("ok") and not doc("findings/e2e-structure-f").get("together") and not doc("findings/e2e-structure-v").get("together"))
    r = req("POST", "/defects/together", {"findingIds": ["e2e-structure-f", "e2e-structure-v"]}, "not-a-token")
    check("linking only for those who may change the inspection", r.get("error") in (401, 403))

    print("AMPEX, and the spreadsheet removed")
    r = req("POST", f"/layouts/{LAYOUT_ID}/structure", {"naming": {"preset": "ampex"}, "import": None}, token)
    sm = r.get("summary") or {}
    check(f"tables N and S of the drive ({sm.get('naming', {}).get('sides')})", sm.get("naming", {}).get("sides") == ["N", "S"] and "N and S" in sm.get("rule", ""))
    levels = {}
    for t in plant_tags().values(): levels[t["plant"]["level"]] = levels.get(t["plant"]["level"], 0) + 1
    check(f"no spreadsheet: trackers, junction boxes and strings gone, the modules' own tags kept ({levels})",
          levels == {"station": 2, "table": 8, "module": 2})
    r = req("POST", f"/layouts/{LAYOUT_ID}/structure", {}, "not-a-token")
    check("only for those who may change the asset", r.get("error") in (401, 403))

    print("A table no longer in a new version of the layout")
    table = next(k for k, t in plant_tags().items() if t["plant"]["level"] == "table" and t["name"] == "PDT2-T004")
    station = next(k for k, t in plant_tags().items() if t["plant"]["level"] == "station" and t["name"] == "PDT 2")
    put("asset_tags/e2e-structure-hand", {"assetId": ASSET, "domain": ORG, "name": "Made-up Combiner (e2e)", "nameKey": "made-up combiner (e2e)", "kind": "point",
                                          "source": "manual", "parentId": table, "placements": [], "refIds": []})
    gone = next(i for i, r_ in enumerate(rows) if r_[0] == "PDT2-T004")
    LAYOUT2 = {**LAYOUT, "rows": [r_ for i, r_ in enumerate(rows) if i != gone],
               "modules": [[m[0], m[1] - (1 if m[1] > gone else 0), *m[2:]] for m in modules if m[1] != gone]}
    s3_put(LAYOUT_PATH_V2, json.dumps(LAYOUT2).encode())
    db.merge("plant_layouts", LAYOUT_ID, {"layoutPath": LAYOUT_PATH_V2, "version": 2})
    r = req("POST", f"/layouts/{LAYOUT_ID}/structure", {"naming": {"preset": "ampex"}, "import": None}, token)
    moved = (r.get("summary") or {}).get("movedUp") or []
    check(f"the table's tag goes, and a tag made by hand under it moves up to its station ({moved})",
          table not in plant_tags() and (doc("asset_tags/e2e-structure-hand") or {}).get("parentId") == station
          and moved == [{"name": "Made-up Combiner (e2e)", "from": "PDT2-T004", "to": "PDT 2"}])
finally:
    # the finding first: the jobs can still make its module's tag; then the tags (again, for one made meanwhile)
    for path in ("asset_tags/e2e-structure-hand", "findings/e2e-structure-f", "findings/e2e-structure-f2", "findings/e2e-structure-v", "findings/e2e-structure-v2", "images/e2e-structure-img", f"projects/{PROJECT}", f"plant_layouts/{LAYOUT_ID}"):
        db.delete(*path.split("/", 1))
    for _ in range(2):
        time.sleep(5)
        for k in plant_tags():
            if k.startswith(f"plant_{ASSET}_"): db.delete("asset_tags", k)
    s3_delete_prefix(f"plant-layouts/{LAYOUT_ID}/")

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
sys.exit(0 if all(results) else 1)
