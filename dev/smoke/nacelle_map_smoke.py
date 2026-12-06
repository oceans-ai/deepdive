"""The nacelle map (step D5: functions/src/nacelle-map.ts, functions/src/api/nacelle-map.ts), on made-up records: a
wind turbine, an inspection, its turbine model with findings placed on its nacelle and spinner (the placement file
written as the service writes it), findings given by hand.

  - where each finding is: from the model (its face and place on it; the spinner by its nearest blade), its Where on
    the nacelle given (a face, an inside part, a roof fitting); a person's given part beats the model's; blade and tower
    findings left off; refused: someone outside, another asset's inspection;
  - the blade map lists them as not on the blades;
  - a finding on a nacelle part's tag asks for Where on the nacelle first;
  - reports: the nacelle-map block, its caption; on a solar inspection it says it isn't a turbine's; the Wind recipe;
  - Tags & data map › Schematic › Nacelle map: its dots, a dot opening its finding in Review.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \\
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 requests boto3 pillow 'psycopg[binary]==3.2.3' && python /smoke/nacelle_map_smoke.py"
"""
import io, json, re, sys, time
sys.path.insert(0, "/smoke")
import psycopg
from PIL import Image, ImageDraw
from playwright.sync_api import sync_playwright
from stack import PEOPLE, api, ensure_person, open_schematic, open_signed_in, remove_person, s3_delete_prefix, s3_put, sign_in

PG = "postgresql://deepdive:local-dev-password@localhost:5434/deepdive"
RUN = f"nm{int(time.time()) % 100000}"
A = PEOPLE["tester@example.com"]
ASSET, P, OTHER, P2 = f"{RUN}-wtg", f"{RUN}-p1", f"{RUN}-solar", f"{RUN}-p2"
SET = f"projects/{P}/folders/{RUN}-set"
M = f"{RUN}-model"
OUTSIDER = f"nm-outsider-{RUN}@example.com"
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
        put("projects", pid, {"name": f"Made-up nacelle survey {RUN}{'' if pid == P else ' (solar)'}", "domain": "example.com", "ownerOrg": "example.com", "assetId": aid,
                              "inspectionDate": "2026-11-17", "deleted": False, "methods": ["visual"], "projectType": "visual",
                              "people": {A: {"role": "owner", "readonly": False}}})
    put("datasets", SET, {"projectId": P, "name": "Nacelle photos", "dataType": "rgb"})
    put("asset_tags", f"{RUN}-tg", {"name": "Gearbox", "domain": "example.com", "kind": "point", "assetId": ASSET})
    im = Image.new("RGB", (1280, 960), (90, 95, 105)); ImageDraw.Draw(im).rectangle([300, 300, 980, 700], fill=(150, 150, 140))
    b = io.BytesIO(); im.save(b, "JPEG", quality=70)
    key = f"images/projects/{RUN}/gearbox.jpg"
    s3_put(key, b.getvalue(), "image/jpeg")
    IMG = f"{RUN}-img"
    put("images", IMG, {"projectId": P, "assetId": ASSET, "domain": "example.com", "folderPath": SET, "fileUrl": key, "mediumFileUrl": key, "thumbFileUrl": key,
                        "fileName": "IMG_GEARBOX.jpg", "type": "image/jpeg", "deleted": False, "mediumFileSize": {"width": 1280, "height": 960}})
    put("evidence", f"images_{IMG}", {"projectId": P, "assetId": ASSET, "domain": "example.com", "kind": "image", "title": "IMG_GEARBOX.jpg", "folderPath": SET,
                                      "source": {"collection": "images", "id": IMG}, "fileUrl": key, "thumbUrl": key, "tagIds": []})
    f_roof = finding(P, ASSET, "Made-up cover crack", 2)                                                     # F-001: the model's roof
    f_spin = finding(P, ASSET, "Made-up spinner erosion", 1)                                                 # F-002: the model's spinner
    f_gear = finding(P, ASSET, "Made-up oil leak", 3, values={"nacelleLocation": "Gearbox"}, imageId=IMG, evidenceId=f"images_{IMG}",
                     kind="visual", assetTagIds=[f"{RUN}-tg"], geometry={"shape": "rectangle", "points": [500, 400, 600, 400, 600, 480, 500, 480]})   # F-003
    f_light = finding(P, ASSET, "Made-up light out", 2, values={"nacelleLocation": "Aviation light"})           # F-004
    f_over = finding(P, ASSET, "Made-up dent", 1, values={"nacelleLocation": "Nacelle rear"})                # F-005: given, the model says left side
    f_blade = finding(P, ASSET, "Made-up crack", 3, values={"blade": "A", "distanceFromRoot": 12})           # F-006
    f_tower = finding(P, ASSET, "Made-up rust", 1, values={"towerHeight": 20})                              # F-007
    finding(P2, OTHER, "Made-up hot spot", 2)
    spec = {"rotorDiameter": 110, "hubHeight": 95, "nacelleLength": 12.2, "nacelleWidth": 3.3, "nacelleHeight": 3.3, "towerBaseDiameter": 4.2, "towerTopDiameter": 2.9,
            "bladeLength": 53.69, "maxChord": 4.06, "rootDiameter": 3.09, "hubRadius": 1.31, "yaw": 230, "azimuth": 17, "pitch": 0}
    path = f"models-source/{M}/findings3d.json"
    placed = [
        {"id": f_roof, "image": "MU_0001.JPG", "point": [1, 2, 3], "where": {"part": "nacelle", "zone": "Nacelle roof", "alongM": 9.1, "acrossM": 0.6, "upM": 1.65}},
        {"id": f_spin, "image": "MU_0002.JPG", "point": [1, 2, 3], "where": {"part": "hub", "zone": "Spinner", "nearBlade": "B"}},
        {"id": f_over, "image": "MU_0003.JPG", "point": [1, 2, 3], "where": {"part": "nacelle", "zone": "Nacelle left side", "alongM": 4, "acrossM": 1.65, "upM": 0}},
    ]
    s3_put(path, json.dumps({"version": 1, "frame": "mesh", "placed": placed, "notPlaced": []}).encode(), "application/json")
    put("models", M, {"assetId": ASSET, "type": "3D", "pipeline": "v2", "kind": "turbine", "title": f"Made-up V110 {RUN}", "createdBy": A, "upAxis": "+z",
                      "createdTime": {"$time": "2026-11-17T09:00:00Z"}, "tiling": {"status": "failed", "error": "not tiled in this test"},
                      "turbine": {"given": {"rotorDiameter": 110, "hubHeight": 95}, "spec": spec, "site": {"lat": 47.2, "lon": -1.5}},
                      "cameras": {"status": "ready", "kind": "drone", "path": f"models-source/{M}/cameras/cameras.json", "dataSet": SET, "count": 3},
                      "findings3d": {"status": "ready", "path": path, "placed": 3, "notPlaced": 0, "finishedAt": {"$time": "2026-11-17T11:00:00Z"}}})
    tok = sign_in("tester@example.com")

    print("Where each finding is on the nacelle")
    s, r = api(tok, "GET", f"/assets/{ASSET}/nacelle-map?inspection={P}")
    items = {i["ref"]: i for i in r.get("items") or []}
    check(f"answered ({s}): the nacelle from the model {r.get('nacelle')}", s == 200 and r.get("nacelleFrom") == "model" and r.get("nacelle") == {"length": 12.2, "width": 3.3, "height": 3.3})
    a = items.get("F-001", {})
    check(f"F-001 from the model: the roof, 9.1 m from the front ({a.get('location')}, {a.get('alongM')}, {a.get('source')})",
          a.get("location") == "Nacelle roof" and a.get("alongM") == 9.1 and a.get("source") == "model")
    sp = items.get("F-002", {})
    check(f"F-002 the spinner by blade B ({sp.get('location')}, {sp.get('nearBlade')})", sp.get("location") == "Spinner" and sp.get("nearBlade") == "B")
    check(f"F-003 given: the gearbox; F-004 the aviation light ({items.get('F-003', {}).get('location')}, {items.get('F-004', {}).get('location')})",
          items.get("F-003", {}).get("location") == "Gearbox" and items.get("F-004", {}).get("location") == "Aviation light" and items["F-003"]["source"] == "given")
    o = items.get("F-005", {})
    check(f"F-005: the person's rear beats the model's left side ({o.get('location')}, {o.get('source')})", o.get("location") == "Nacelle rear" and o.get("source") == "given")
    check(f"blade and tower findings left off ({sorted(items)})", sorted(items) == ["F-001", "F-002", "F-003", "F-004", "F-005"])
    svg = r.get("svg") or ""
    check(f"the SVG: a dot each ({len(re.findall('data-finding=', svg))}), the faces and the inside drawn",
          len(re.findall("data-finding=", svg)) == 5 and "Roof (front at the left)" in svg and "Gearbox" in svg and "Left side" in svg and "12.2 × 3.3 × 3.3 m" in svg)
    s, bm = api(tok, "GET", f"/assets/{ASSET}/blade-map?inspection={P}")
    others = sorted((o["ref"], o["part"]) for o in bm.get("others") or [])
    check(f"the blade map lists them as not on the blades ({others})", ("F-003", "nacelle") in others and ("F-004", "nacelle") in others and ("F-007", "tower") in others)
    ensure_person(OUTSIDER)
    s, _ = api(sign_in(OUTSIDER, "made-up-pass-1"), "GET", f"/assets/{ASSET}/nacelle-map?inspection={P}")
    check(f"refused: someone outside ({s})", s in (403, 404))
    s, _ = api(tok, "GET", f"/assets/{ASSET}/nacelle-map?inspection={P2}")
    check(f"refused: another asset's inspection ({s})", s == 400)

    print("Reports")
    R = lambda body, P_: api(tok, "POST", "/templates/render", {"template": {"title": "x", "body": body}, "inspectionId": P_, "format": "html"})
    s, h = R([{"id": "b1", "type": "nacelle-map", "caption": True}], P)
    html = h.get("html") or ""
    check(f"the block ({s}): {len(re.findall('data-finding=', html))} dots, fitted to the page, its caption",
          s == 200 and len(re.findall("data-finding=", html)) == 5 and 'style="width:100%;height:auto"' in html and "looking towards the hub" in html)
    s, h = R([{"id": "b1", "type": "nacelle-map", "caption": True}], P2)
    check(f"a solar inspection: nothing drawn, said ({h.get('warnings')})", "<svg" not in (h.get("html") or "") and any("not of a wind turbine" in w for w in h.get("warnings") or []))
    s, cat = api(tok, "GET", "/templates/catalogue")
    rec = {x["key"]: x for x in cat.get("recipes") or []}
    check("the Wind recipe has the nacelle map", any(b.get("type") == "nacelle-map" for b in rec.get("wind-per-blade", {}).get("blocks", [])))
    s, h = api(tok, "POST", "/templates/render", {"template": {"title": "x", "body": [{"id": "b1", "type": "nacelle-map", "caption": True}]}, "format": "html"})
    check("the editor's preview (sample data) draws a made-up nacelle", len(re.findall("data-finding=", h.get("html") or "")) == 3)

    print("On the screen")
    with sync_playwright() as p:
        b = p.chromium.launch()
        ctx, page, errors = open_signed_in(b, "tester@example.com", wait_ms=2000, viewport={"width": 1440, "height": 1300})
        m = open_schematic(page, ASSET, "nacelle")
        dots = m.locator("[data-finding]")
        check(f"the nacelle map on the Tags & data map: {dots.count()} dots", wait(lambda: dots.count() == 5, 20))
        page.wait_for_timeout(500)
        page.screenshot(path="/out/nacelle-map.png", full_page=True)
        m.locator(f"[data-finding='{f_light}']").first.click()
        check("a dot opens its finding in Review", wait(lambda: f"/projects/{P}/review" in page.url and f"finding={f_light}" in page.url, 15))
        page.goto(f"{APP}/dashboard/projects/{P}/review?item=images_{IMG}&finding={f_gear}", wait_until="load")
        page.wait_for_selector("[data-part=measurements]", timeout=60000); page.wait_for_timeout(1000)
        asked = page.locator("[data-part=measurements] [data-measure]").evaluate_all("els => els.map(e => e.dataset.measure)")
        check(f"on the gearbox's tag: {asked[:2]} asked first", asked[:1] == ["nacelleLocation"])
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
