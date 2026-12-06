"""The tower map (step D4: functions/src/tower-map.ts, functions/src/api/tower-map.ts), on made-up records: a wind
turbine, an inspection, its turbine model with findings placed on it (the placement file written as the service writes
it), findings given by hand, and a made-up photo of the tower placed by hand.

  - where each finding is: from the model (height, bearing, how far it runs), its Height on tower and Faces given, its
    height only (drawn in the "faces?" column); blade findings left off; numbered as the reports number them;
  - the tower's flanges and door set on the model, drawn; refused: a flange above the tower, a door bearing of 400°,
    someone who can't edit;
  - a photo of the tower placed by hand (two heights, the way it faces): its finding's Height on tower and Faces;
  - a finding on the tower's tag asks for Height on tower and Faces first;
  - reports: the tower-map block, its caption; on a solar inspection it says it isn't a turbine's; the Wind recipe has it;
  - Details › Turbine: the sizes its model was made with, a flange added (the model not made again); Tags & data map
    › Schematic › Tower map: its dots, drawn with the flange, a dot opening its finding in Review.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \\
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 requests boto3 pillow 'psycopg[binary]==3.2.3' && python /smoke/tower_map_smoke.py"
"""
import io, json, re, sys, time
sys.path.insert(0, "/smoke")
import psycopg
from PIL import Image, ImageDraw
from playwright.sync_api import sync_playwright
from stack import PEOPLE, api, ensure_person, open_schematic, open_signed_in, remove_person, s3_delete_prefix, s3_put, sign_in

PG = "postgresql://deepdive:local-dev-password@localhost:5434/deepdive"
RUN = f"tw{int(time.time()) % 100000}"
A = PEOPLE["tester@example.com"]
ASSET, P, OTHER, P2 = f"{RUN}-wtg", f"{RUN}-p1", f"{RUN}-solar", f"{RUN}-p2"
SET = f"projects/{P}/folders/{RUN}-set"
M = f"{RUN}-model"
OUTSIDER = f"tw-outsider-{RUN}@example.com"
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


try:
    put("assets", ASSET, {"assetName": f"Made-up WTG {RUN}", "domain": "example.com", "ownerOrg": "example.com", "siteId": "demo-site-1",
                          "assetClass": "wind-turbine", "users": [A], "createdBy": A, "deleted": False})
    put("assets", OTHER, {"assetName": f"Made-up block {RUN}", "domain": "example.com", "ownerOrg": "example.com", "siteId": "demo-site-1",
                          "assetClass": "solar-block", "users": [A], "createdBy": A, "deleted": False})
    for pid, aid in ((P, ASSET), (P2, OTHER)):
        put("projects", pid, {"name": f"Made-up tower survey {RUN}{'' if pid == P else ' (solar)'}", "domain": "example.com", "ownerOrg": "example.com", "assetId": aid,
                              "inspectionDate": "2026-11-17", "deleted": False, "methods": ["visual"], "projectType": "visual",
                              "people": {A: {"role": "owner", "readonly": False}}})
    put("datasets", SET, {"projectId": P, "name": "Tower photos", "dataType": "rgb"})
    put("asset_tags", f"{RUN}-tt", {"name": "Tower section 2", "domain": "example.com", "kind": "point", "assetId": ASSET})
    # a made-up photo of the tower (a grey column), for placing by hand and for Review
    im = Image.new("RGB", (1280, 960), (150, 180, 210)); ImageDraw.Draw(im).rectangle([560, 0, 720, 960], fill=(225, 228, 232))
    b = io.BytesIO(); im.save(b, "JPEG", quality=70)
    key = f"images/projects/{RUN}/tower.jpg"
    s3_put(key, b.getvalue(), "image/jpeg")
    IMG = f"{RUN}-img"
    put("images", IMG, {"projectId": P, "assetId": ASSET, "domain": "example.com", "folderPath": SET, "fileUrl": key, "mediumFileUrl": key, "thumbFileUrl": key,
                        "fileName": "IMG_TOWER.jpg", "type": "image/jpeg", "deleted": False, "mediumFileSize": {"width": 1280, "height": 960}})
    put("evidence", f"images_{IMG}", {"projectId": P, "assetId": ASSET, "domain": "example.com", "kind": "image", "title": "IMG_TOWER.jpg", "folderPath": SET,
                                      "source": {"collection": "images", "id": IMG}, "fileUrl": key, "thumbUrl": key, "tagIds": []})

    f_model = finding(P, ASSET, "Made-up coating damage", 2)                                               # F-001: on the model's tower
    f_given = finding(P, ASSET, "Made-up flange corrosion", 3, values={"towerHeight": 47.1, "towerFacing": 30})   # F-002
    f_nobear = finding(P, ASSET, "Made-up dirt", 1, values={"towerHeight": 66})                         # F-003: no bearing
    f_blade = finding(P, ASSET, "Made-up crack", 3, values={"blade": "A", "distanceFromRoot": 12})       # F-004: a blade's
    f_photo = finding(P, ASSET, "Made-up paint flaking", 2, imageId=IMG, evidenceId=f"images_{IMG}", kind="visual",
                      assetTagIds=[f"{RUN}-tt"], geometry={"shape": "rectangle", "points": [620, 230, 660, 230, 660, 250, 620, 250]})   # F-005
    finding(P2, OTHER, "Made-up hot spot", 2)
    spec = {"rotorDiameter": 110, "hubHeight": 95, "nacelleHeight": 4.2, "towerBaseDiameter": 4.2, "towerTopDiameter": 2.9, "bladeLength": 53.69,
            "maxChord": 4.06, "rootDiameter": 3.09, "hubRadius": 1.31, "yaw": 230, "azimuth": 17, "pitch": 0}
    path = f"models-source/{M}/findings3d.json"
    placed = [{"id": f_model, "image": "MU_0001.JPG", "point": [1, 2, 3], "distanceM": 14, "missed": 0,
               "where": {"part": "tower", "heightM": 8.3, "bearing": 215.0, "spanM": [7.6, 9.1]}}]
    s3_put(path, json.dumps({"version": 1, "frame": "mesh", "placed": placed, "notPlaced": []}).encode(), "application/json")
    put("models", M, {"assetId": ASSET, "type": "3D", "pipeline": "v2", "kind": "turbine", "title": f"Made-up V110 {RUN}", "createdBy": A, "upAxis": "+z",
                      "createdTime": {"$time": "2026-11-17T09:00:00Z"}, "tiling": {"status": "failed", "error": "not tiled in this test"},
                      "turbine": {"given": {"rotorDiameter": 110, "hubHeight": 95}, "spec": spec, "site": {"lat": 47.2, "lon": -1.5}},
                      "cameras": {"status": "ready", "kind": "drone", "path": f"models-source/{M}/cameras/cameras.json", "dataSet": SET, "count": 1},
                      "findings3d": {"status": "ready", "path": path, "placed": 1, "notPlaced": 0, "finishedAt": {"$time": "2026-11-17T11:00:00Z"}}})
    tok = sign_in("tester@example.com")

    print("Where each finding is on the tower")
    s, r = api(tok, "GET", f"/assets/{ASSET}/tower-map?inspection={P}")
    items = {i["ref"]: i for i in r.get("items") or []}
    t = r.get("tower") or {}
    check(f"answered ({s}): the tower from the model, {t.get('height')} m (hub 95 less half the nacelle), Ø {t.get('baseDiameter')} → {t.get('topDiameter')}",
          s == 200 and r.get("towerFrom") == "model" and abs(t.get("height", 0) - 92.9) < 0.01)
    a = items.get("F-001", {})
    check(f"F-001 from the model: 8.3 m, facing 215°, running 7.6–9.1 m ({a.get('heightM')}, {a.get('bearing')}, {a.get('spanM')}, {a.get('source')})",
          a.get("heightM") == 8.3 and a.get("bearing") == 215 and a.get("spanM") == [7.6, 9.1] and a.get("source") == "model")
    g = items.get("F-002", {})
    check(f"F-002 given: 47.1 m, facing 30° ({g.get('source')})", g.get("heightM") == 47.1 and g.get("bearing") == 30 and g.get("source") == "given")
    nb = items.get("F-003", {})
    check(f"F-003 its height only: in the 'faces?' column ({nb.get('bearing')})", nb.get("heightM") == 66 and nb.get("bearing") is None)
    check(f"the blade's and the unplaced left off ({sorted(items)})", sorted(items) == ["F-001", "F-002", "F-003"])
    svg = r.get("svg") or ""
    check(f"the SVG: a dot each ({len(re.findall('data-finding=', svg))}), the note ({re.findall('without the way it faces', svg)[:1]})",
          len(re.findall("data-finding=", svg)) == 3 and "1 finding without the way it faces" in svg and "Its flanges are not given" in svg)
    s, bm = api(tok, "GET", f"/assets/{ASSET}/blade-map?inspection={P}")
    check(f"the blade map lists them as not on the blades ({[o['ref'] for o in bm.get('others') or []]})",
          s == 200 and [o["ref"] for o in bm.get("others") or []] == ["F-001", "F-002", "F-003"])

    print("Flanges and door")
    ensure_person(OUTSIDER)
    tok_out = sign_in(OUTSIDER, "made-up-pass-1")
    for body, why in (({"flanges": [22.4, 120]}, "a flange above the tower"), ({"doorBearing": 400}, "a door at 400°"), ({"flanges": "high"}, "flanges not a list")):
        s, e = api(tok, "PATCH", f"/models/{M}/turbine/tower", body)
        check(f"refused: {why} ({s}: {e.get('message')})", s == 400)
    s, _ = api(tok_out, "PATCH", f"/models/{M}/turbine/tower", {"flanges": [20]})
    check(f"refused: someone who can't edit ({s})", s in (403, 404))
    s, r = api(tok, "PATCH", f"/models/{M}/turbine/tower", {"flanges": [71.0, 22.4, 47.1], "doorBearing": 200})
    check(f"set ({s}): {r.get('tower')}", s == 200 and r.get("tower") == {"flanges": [22.4, 47.1, 71.0], "doorBearing": 200})
    s, r = api(tok, "GET", f"/assets/{ASSET}/tower-map?inspection={P}")
    svg = r.get("svg") or ""
    check(f"drawn: {len(re.findall('flange [0-9.]+ m', svg))} flanges, {len(re.findall('>S[0-9]<', svg))} sections, the door",
          len(re.findall("flange [0-9.]+ m", svg)) == 3 and len(re.findall(">S[0-9]<", svg)) == 4 and "The door (faces 200°)" in svg
          and "(section 3)" in svg and "Its flanges are not given" not in svg)

    print("A photo of the tower placed by hand")
    s, e = api(tok, "PUT", f"/images/{IMG}/blade-place", {"part": "tower", "facing": 500, "marks": [{"x": 0.5, "y": 0.9, "d": 10}, {"x": 0.5, "y": 0.1, "d": 30}]})
    check(f"refused: facing 500° ({s})", s == 400)
    s, e = api(tok, "PUT", f"/images/{IMG}/blade-place", {"part": "tower", "marks": [{"x": 0.5, "y": 0.9, "d": 10}, {"x": 0.5, "y": 0.1, "d": 300}]})
    check(f"refused: a height of 300 m ({s}: {e.get('message')})", s == 400)
    s, r = api(tok, "PUT", f"/images/{IMG}/blade-place", {"part": "tower", "facing": 120, "marks": [{"x": 0.5, "y": 0.9, "d": 10}, {"x": 0.5, "y": 0.1, "d": 30}]})
    fv = get("findings", f_photo) or {}
    v = fv.get("values") or {}
    want = 10 + (0.9 - 240 / 960) / 0.8 * 20
    check(f"placed ({s}, {r.get('written')} written): Height on tower {v.get('towerHeight')} (worked out {want:.1f}), Faces {v.get('towerFacing')}, from {fv.get('valuesFrom')}",
          s == 200 and r.get("written") == 1 and abs(v.get("towerHeight", -9) - want) < 0.15 and v.get("towerFacing") == 120
          and fv.get("valuesFrom") == {"towerHeight": "photo", "towerFacing": "photo"} and "blade" not in v)
    s, r = api(tok, "GET", f"/assets/{ASSET}/tower-map?inspection={P}")
    ph = {i["ref"]: i for i in r.get("items") or []}.get("F-005", {})
    check(f"on the tower map from its photo ({ph.get('heightM')}, {ph.get('bearing')}, {ph.get('source')})", ph.get("source") == "photo" and ph.get("bearing") == 120)

    print("Reports")
    R = lambda body, P_: api(tok, "POST", "/templates/render", {"template": {"title": "x", "body": body}, "inspectionId": P_, "format": "html"})
    s, h = R([{"id": "b1", "type": "tower-map", "caption": True}], P)
    html = h.get("html") or ""
    check(f"the block ({s}): {len(re.findall('data-finding=', html))} dots, fitted to the page, its caption",
          s == 200 and len(re.findall("data-finding=", html)) == 4 and 'style="width:100%;height:auto"' in html and "from the turbine&#39;s model" in html.replace("'", "&#39;"))
    s, h = R([{"id": "b1", "type": "tower-map", "caption": True}], P2)
    check(f"a solar inspection: nothing drawn, said ({h.get('warnings')})", "<svg" not in (h.get("html") or "") and any("not of a wind turbine" in w for w in h.get("warnings") or []))
    s, cat = api(tok, "GET", "/templates/catalogue")
    rec = {x["key"]: x for x in cat.get("recipes") or []}
    check("the Wind recipe \"A section per blade\" has the tower map", any(b.get("type") == "tower-map" for b in rec.get("wind-per-blade", {}).get("blocks", [])))
    s, h = api(tok, "POST", "/templates/render", {"template": {"title": "x", "body": [{"id": "b1", "type": "tower-map", "caption": True}]}, "format": "html"})
    check("the editor's preview (sample data) draws a made-up tower", len(re.findall("data-finding=", h.get("html") or "")) == 3)

    print("Details › Turbine (its tower); Tags & data map › Tower map")
    with sync_playwright() as p:
        b = p.chromium.launch()
        ctx, page, errors = open_signed_in(b, "tester@example.com", wait_ms=2000, viewport={"width": 1440, "height": 1300})
        page.goto(f"{APP}/dashboard/assets/{ASSET}/details", wait_until="load")
        setup = page.locator("[data-part=turbine-setup]")
        rotor = setup.locator("[data-part=rotor]")
        check(f"Details › Turbine shows the sizes its model was made with ({rotor.input_value() if rotor.count() else None})",
              wait(lambda: rotor.count() == 1 and rotor.input_value() == "110", 30) and setup.locator("[data-part=hub]").input_value() == "95")
        setup.locator("[data-part=tower-flanges]").fill("22.4, 47.1, 71, 85")
        page.locator("button.save-button[type=submit]").click()
        check("a flange added in Details: on the turbine's model, the model not made again",
              wait(lambda: ((get("models", M) or {}).get("turbine", {}).get("tower") or {}).get("flanges") == [22.4, 47.1, 71.0, 85.0], 15)
              and ((get("models", M) or {}).get("tiling") or {}).get("status") != "uploaded")
        m = open_schematic(page, ASSET, "tower")
        dots = m.locator("[data-finding]")
        check(f"the tower map on the data map: {dots.count()} dots", wait(lambda: dots.count() == 4, 20))
        check("drawn with the new flange", wait(lambda: m.locator("text", has_text="flange 85.0 m").count() == 1, 10))
        page.wait_for_timeout(500)
        page.screenshot(path="/out/tower-map.png", full_page=True)
        m.locator(f"[data-finding='{f_given}']").first.click()
        check(f"a dot opens its finding in Review", wait(lambda: f"/projects/{P}/review" in page.url and f"finding={f_given}" in page.url, 15))
        # the tower's tag: Height on tower and Faces asked first
        page.goto(f"{APP}/dashboard/projects/{P}/review?item=images_{IMG}&finding={f_photo}", wait_until="load")
        page.wait_for_selector("[data-part=measurements]", timeout=60000); page.wait_for_timeout(1000)
        asked = page.locator("[data-part=measurements] [data-measure]").evaluate_all("els => els.map(e => e.dataset.measure)")
        src = page.locator("[data-part=measurements] [data-measure=towerHeight] .fp__src")
        check(f"on the tower's tag: {asked[:3]} asked first, marked from its photo ({src.inner_text() if src.count() else None})",
              asked[:2] == ["towerHeight", "towerFacing"] and src.count() == 1 and src.inner_text() == "photo")
        check(f"no page errors ({errors[:2]})", not errors)
        b.close()
finally:
    s3_delete_prefix(f"models-source/{M}/")
    s3_delete_prefix(f"images/projects/{RUN}/")
    db.execute("delete from records where kind in ('findings', 'asset_tags', 'models', 'images', 'evidence') and (id like %s or id like %s)", (f"{RUN}-%", f"images_{RUN}-%"))
    db.execute("delete from records where kind = 'datasets' and id like %s", (f"projects/{P}/%",))
    db.execute("delete from records where kind in ('projects', 'assets') and id like %s", (f"{RUN}-%",))
    remove_person(OUTSIDER)

print(f"\n{sum(results)}/{len(results)} checks passed")
sys.exit(0 if all(results) else 1)
