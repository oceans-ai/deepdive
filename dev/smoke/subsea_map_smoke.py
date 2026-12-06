"""An offshore wind turbine's subsea map (step D7: functions/src/subsea.ts, functions/src/subsea-map.ts,
functions/src/api/subsea-map.ts), on made-up records: turbines on a monopile, on a jacket, onshore, not said, floating.

  - offshore only: a turbine's foundation (its details) says offshore, a floating turbine is; one onshore or not said
    has no subsea map (refused) and no Subsea map view; a foundation not on the list is refused; the substructure and
    jacket fields can't be set through the asset's own change;
  - the substructure: refused when it doesn't hold together, for someone who can't edit, on a jacket foundation (it is
    described as a jacket) or a floating one; described;
  - where each finding is: its elevation and clock position (3 o'clock east), its elevation alone ("clock?" column);
    findings without an elevation left off;
  - reports: the subsea-map block and its caption; on an onshore turbine it says it isn't offshore; the Wind recipe
    "Support structure and subsea"; the editor's preview;
  - the screen: the Foundation field on a wind turbine's details; Details' sections by foundation (Turbine, and
    Substructure or Jacket, or neither); no Turbine maps tab; the subsea map on the Tags & data map; the substructure
    changed in Details.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \\
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 requests boto3 pillow 'psycopg[binary]==3.2.3' && python /smoke/subsea_map_smoke.py"
"""
import io, json, re, sys, time
sys.path.insert(0, "/smoke")
import psycopg
from PIL import Image, ImageDraw
from playwright.sync_api import sync_playwright
from stack import PEOPLE, api, ensure_person, open_schematic, open_signed_in, remove_person, s3_delete_prefix, s3_put, sign_in

PG = "postgresql://deepdive:local-dev-password@localhost:5434/deepdive"
RUN = f"ss{int(time.time()) % 100000}"
A = PEOPLE["tester@example.com"]
ASSET, P, OTHER, P2 = f"{RUN}-wtg", f"{RUN}-p1", f"{RUN}-solar", f"{RUN}-p2"
SET = f"projects/{P}/folders/{RUN}-set"
M = f"{RUN}-model"
OUTSIDER = f"ss-outsider-{RUN}@example.com"
APP = "http://localhost:4200"
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}", flush=True)


db = psycopg.connect(PG, autocommit=True)
put = lambda kind, id, data: db.execute("insert into records (kind, id, data) values (%s, %s, %s) on conflict (kind, id) do update set data = excluded.data",
                                        (kind, id, json.dumps(data)))
get = lambda kind, id: (lambda r: r[0] if r else None)(db.execute("select data from records where kind = %s and id = %s", (kind, id)).fetchone())
n = 0


def finding(p, a, cls, sev, **extra):
    global n
    n += 1
    put("findings", f"{RUN}-f{n}", {"projectId": p, "assetId": a, "domain": "example.com", "defectClass": cls, "severity": sev, "status": "open",
                                    "evidenceId": f"{RUN}-e{n}", "createdAt": {"$time": f"2026-11-17T10:{n:02d}:00.000Z"}, **extra})
    return f"{RUN}-f{n}"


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


ON, JK, FL, NS = f"{RUN}-on", f"{RUN}-jk", f"{RUN}-fl", f"{RUN}-ns"
try:
    base = {"domain": "example.com", "ownerOrg": "example.com", "siteId": "demo-site-1", "users": [A], "createdBy": A, "deleted": False}
    put("assets", ASSET, {**base, "assetName": f"Made-up offshore WTG {RUN}", "assetClass": "wind-turbine", "foundation": "monopile"})
    put("assets", ON, {**base, "assetName": f"Made-up onshore WTG {RUN}", "assetClass": "wind-turbine", "foundation": "onshore"})
    put("assets", JK, {**base, "assetName": f"Made-up jacket WTG {RUN}", "assetClass": "wind-turbine", "foundation": "jacket"})
    put("assets", FL, {**base, "assetName": f"Made-up floating WTG {RUN}", "assetClass": "floating-wind-turbine"})
    put("assets", NS, {**base, "assetName": f"Made-up WTG {RUN}", "assetClass": "wind-turbine"})
    for pid, aid in ((P, ASSET), (P2, ON), (f"{RUN}-pj", JK)):
        put("projects", pid, {"name": f"Made-up survey {RUN} {aid[-2:]}", "domain": "example.com", "ownerOrg": "example.com", "assetId": aid,
                              "inspectionDate": "2026-11-17", "deleted": False, "methods": ["visual"], "projectType": "visual",
                              "people": {A: {"role": "owner", "readonly": False}}})
    f_bl = finding(P, ASSET, "Made-up boat landing damage", 2, values={"elevation": 2.5, "clockPosition": 6})     # F-001
    f_sc = finding(P, ASSET, "Made-up scour", 3, values={"elevation": -26, "clockPosition": 3})                  # F-002
    f_mg = finding(P, ASSET, "Made-up marine growth", 1, values={"elevation": -8})                               # F-003
    f_tw = finding(P, ASSET, "Made-up tower rust", 1, values={"towerHeight": 20})                                # F-004: the tower's
    f_bd = finding(P, ASSET, "Made-up erosion", 2, values={"blade": "A", "distanceFromRoot": 40})                # F-005: a blade's
    finding(P2, ON, "Made-up scour", 2, values={"elevation": -5})
    tok = sign_in("tester@example.com")
    S = {"interface": 18, "tpBottom": -6, "seabed": -28, "diameter": 7, "datum": "LAT", "boatLanding": 180,
         "jTubes": [{"name": "J1", "bearing": 60}, {"name": "J2", "bearing": 300}], "anodes": [-12, -20]}

    print("Offshore only")
    got = {a: api(tok, "GET", f"/assets/{a}/substructure")[1] for a in (ASSET, ON, JK, FL, NS)}
    check(f"offshore: monopile {got[ASSET].get('offshore')}, jacket {got[JK].get('offshore')}, floating {got[FL].get('offshore')} ({got[FL].get('foundation')}); "
          f"onshore {got[ON].get('offshore')}, not said {got[NS].get('offshore')}",
          got[ASSET]["offshore"] and got[JK]["offshore"] and got[FL]["offshore"] and got[FL]["foundation"] == "floating" and not got[ON]["offshore"] and not got[NS]["offshore"])
    s, e = api(tok, "PATCH", f"/assets/{NS}", {"foundation": "on stilts"})
    check(f"refused: a foundation not on the list ({s}: {e.get('message')})", s == 400)
    s, _ = api(tok, "PATCH", f"/assets/{NS}", {"assetName": f"Made-up WTG {RUN}", "substructure": S, "jacket": {"legs": 9}})
    rec = get("assets", NS) or {}
    check(f"the substructure and jacket can't be set through the asset's own change ({s})", s == 200 and "substructure" not in rec and "jacket" not in rec)
    s, _ = api(tok, "GET", f"/assets/{ON}/subsea-map?inspection={P2}")
    check(f"refused: an onshore turbine's subsea map ({s})", s == 400)

    print("The substructure")
    for body, why in (({**S, "seabed": 20}, "the seabed above the interface"), ({**S, "tpBottom": -40}, "the transition piece below the seabed"),
                      ({**S, "diameter": 0}, "no diameter"), ({**S, "anodes": [-50]}, "an anode below the seabed"),
                      ({**S, "jTubes": [{"name": "J1", "bearing": 400}]}, "a J-tube at 400°")):
        s, e = api(tok, "PUT", f"/assets/{ASSET}/substructure", body)
        check(f"refused: {why} ({s}: {e.get('message')})", s == 400)
    for a, why in ((JK, "a jacket foundation"), (FL, "a floating turbine"), (ON, "an onshore turbine")):
        s, e = api(tok, "PUT", f"/assets/{a}/substructure", S)
        check(f"refused: {why} ({s}: {e.get('message')})", s == 400)
    ensure_person(OUTSIDER)
    s, _ = api(sign_in(OUTSIDER, "made-up-pass-1"), "PUT", f"/assets/{ASSET}/substructure", S)
    check(f"refused: someone who can't edit ({s})", s in (403, 404))
    s, r = api(tok, "GET", f"/assets/{ASSET}/subsea-map?inspection={P}")
    check(f"not described yet: no map ({s}, {r.get('svg')})", s == 200 and r.get("svg") is None)
    s, r = api(tok, "PUT", f"/assets/{ASSET}/substructure", S)
    check(f"described ({s}): anodes top first {r.get('substructure', {}).get('anodes')}", s == 200 and r["substructure"]["anodes"] == [-12, -20])

    print("Where each finding is")
    s, r = api(tok, "GET", f"/assets/{ASSET}/subsea-map?inspection={P}")
    items = {i["ref"]: i for i in r.get("items") or []}
    check(f"F-001 at +2.5 m, 6 o'clock = 180° ({items.get('F-001', {}).get('bearing')}); F-002 at -26 m, 3 o'clock = 90° ({items.get('F-002', {}).get('bearing')})",
          items.get("F-001", {}).get("bearing") == 180 and items.get("F-002", {}).get("bearing") == 90 and items["F-002"]["elevation"] == -26)
    check(f"F-003 its elevation only: the 'clock?' column ({items.get('F-003', {}).get('bearing')})", "F-003" in items and items["F-003"]["bearing"] is None)
    check(f"the tower's and the blade's left off ({sorted(items)})", sorted(items) == ["F-001", "F-002", "F-003"])
    svg = r.get("svg") or ""
    check(f"the SVG: {len(re.findall('data-finding=', svg))} dots, the boat landing, J-tubes, anodes, waterline, seabed, interface",
          len(re.findall("data-finding=", svg)) == 3 and "boat landing" in svg and ">J1<" in svg and ">J2<" in svg and "Anode, −12.0 m" in svg
          and "LAT 0.0" in svg and "seabed −28.0 m" in svg and "interface +18.0 m" in svg and "transition piece / pile −6.0 m" in svg and "Monopile, Ø 7.0 m" in svg)

    print("Reports")
    R = lambda body, P_: api(tok, "POST", "/templates/render", {"template": {"title": "x", "body": body}, "inspectionId": P_, "format": "html"})
    s, h = R([{"id": "b1", "type": "subsea-map", "caption": True}], P)
    html = h.get("html") or ""
    check(f"the block ({s}): {len(re.findall('data-finding=', html))} dots, its caption", s == 200 and len(re.findall("data-finding=", html)) == 3 and "1 finding without a clock position" in html)
    s, h = R([{"id": "b1", "type": "subsea-map", "caption": True}], P2)
    check(f"an onshore turbine: nothing drawn, said ({h.get('warnings')})", "<svg" not in (h.get("html") or "") and any("offshore" in w for w in h.get("warnings") or []))
    s, cat = api(tok, "GET", "/templates/catalogue")
    rec = {x["key"]: x for x in cat.get("recipes") or []}
    check("the Wind recipe \"Support structure and subsea\" has the map", any(b.get("type") == "subsea-map" for b in rec.get("wind-subsea", {}).get("blocks", [])))
    s, h = R([{"id": "b1", "type": "table", "source": "findings", "filter": [{"field": "elevation", "op": "present"}], "sort": [{"field": "elevation", "dir": "desc"}],
               "columns": [{"label": "Ref", "field": "ref"}, {"label": "El", "field": "elevation"}]}], P)
    refs = re.findall(r">(F-\d+)<", h.get("html") or "")
    check(f"its table: the findings with an elevation, top down ({refs})", refs == ["F-001", "F-003", "F-002"])
    s, h = api(tok, "POST", "/templates/render", {"template": {"title": "x", "body": [{"id": "b1", "type": "subsea-map", "caption": True}]}, "format": "html"})
    check("the editor's preview (sample data) draws a made-up monopile", len(re.findall("data-finding=", h.get("html") or "")) == 3)

    print("On the screen")
    with sync_playwright() as p:
        b = p.chromium.launch()
        ctx, page, errors = open_signed_in(b, "tester@example.com", wait_ms=2000, viewport={"width": 1440, "height": 1300})
        page.goto(f"{APP}/dashboard/assets/{NS}/details", wait_until="load")
        fd = page.locator("[data-part=asset-foundation]")
        check("a wind turbine's details ask for its foundation", wait(lambda: fd.count() == 1, 30))
        live = ["sensors", "channels"]   # every asset's sensors and data channels (integrations step I3) follow
        for aid, want in ((ASSET, ["turbine", "substructure"] + live), (JK, ["turbine", "jacket"] + live), (ON, ["turbine"] + live), (NS, ["turbine"] + live)):
            page.goto(f"{APP}/dashboard/assets/{aid}/details", wait_until="load")
            wait(lambda: page.locator("[data-part=turbine-setup]").count() == 1, 30)
            page.wait_for_timeout(1000)
            parts = page.locator("[data-part$='-setup']").evaluate_all("els => els.map(e => e.dataset.part.replace('-setup', ''))")
            check(f"Details of the {aid[-2:]} turbine: {parts}", parts == want)
        page.goto(f"{APP}/dashboard/assets/{ASSET}/models", wait_until="load")
        page.wait_for_timeout(2500)
        check("no Turbine maps tab in Models & drawings", page.locator("[data-view=blades]").count() == 0)
        m = open_schematic(page, ASSET, "subsea")
        dots = m.locator("[data-finding]")
        check(f"the subsea map on the Tags & data map: {dots.count()} dots", wait(lambda: dots.count() == 3, 20))
        page.wait_for_timeout(500)
        page.screenshot(path="/out/subsea-map.png", full_page=True)
        page.goto(f"{APP}/dashboard/assets/{ASSET}/details", wait_until="load")
        jt = page.locator("[data-part=substructure-setup] [data-part=subsea-jtubes]")
        wait(lambda: jt.count() == 1 and jt.input_value() != "", 30)
        jt.fill("J1@60, J2@300, J3@200")
        page.locator("button.save-button[type=submit]").click()
        check("a J-tube added in Details › Substructure", wait(lambda: len(((get("assets", ASSET) or {}).get("substructure") or {}).get("jTubes") or []) == 3, 10))
        check(f"no page errors ({errors[:2]})", not errors)
        b.close()
finally:
    db.execute("delete from records where kind = 'findings' and id like %s", (f"{RUN}-%",))
    db.execute("delete from records where kind in ('projects', 'assets') and id like %s", (f"{RUN}-%",))
    remove_person(OUTSIDER)

print(f"\n{sum(results)}/{len(results)} checks passed")
sys.exit(0 if all(results) else 1)
