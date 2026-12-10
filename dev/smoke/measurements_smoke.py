"""Finding measurements from the industry packs, and measurements saved on images (the industry packs plan, P2:
functions/src/packs.ts measurements / asks / checkedValues, api/findings.ts values, api/evidence.ts measurements,
reports and the findings export; Review's finding panel and measuring tool), on the dev stack:

  - the packs' measurements: Wind (distance from root, blade side…), Offshore (wall thickness, metal loss worked out…),
    Solar, and the common ones; what a defect class asks for;
  - a finding's measurements: checked against its asset's pack (a number in range, one of the choices, yes / no; not
    another pack's; not a worked-out one), rounded, removed with null; metal loss from wall and nominal thickness;
  - in the findings export (labelled with units, under Measurements) and in reports (each a finding field);
  - measurements saved on an image: their length by the image's scale; drawn on report pictures with their names;
    listed with the finding (imageMeasurements); removed;
  - in the browser (the demo turbine): the finding panel asks for Wind's measurements for a crack; one entered and
    kept; a measurement saved on the image shown in Review.

Made-up records, and the demo finding and image put back as they were.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 requests boto3 'psycopg[binary]==3.2.3' && python /smoke/measurements_smoke.py"
"""
import base64, json, re, struct, sys, time, zlib
sys.path.insert(0, "/smoke")
import psycopg, requests
from playwright.sync_api import sync_playwright
from stack import PEOPLE, open_signed_in, s3_put, s3_delete_prefix

KC, API, APP = "http://localhost:8180/realms/deepdive", "http://localhost:5014", "http://localhost:4200"
PG = "postgresql://deepdive:local-dev-password@localhost:5434/deepdive"
AO = ("tester@example.com", PEOPLE["tester@example.com"])
RUN = f"ms{int(time.time()) % 100000}"
ORG = f"{RUN}.example"
DEMO_P = "demo-demo-tur-2026"
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}")


def png(w, h, rgb):
    raw = b"".join(b"\x00" + bytes(rgb) * w for _ in range(h))
    chunk = lambda t, d: struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d) & 0xffffffff)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0)) + chunk(b"IDAT", zlib.compress(raw)) + chunk(b"IEND", b"")


tok = requests.post(f"{KC}/protocol/openid-connect/token", data={"grant_type": "password", "client_id": "deepdive-app", "username": AO[0],
                                                                "password": "local-dev-password"}, timeout=30).json()["access_token"]


def api(method, path, body=None):
    r = requests.request(method, f"{API}{path}", json=body, headers={"Authorization": f"Bearer {tok}"}, timeout=120)
    try:
        return r.status_code, r.json()
    except Exception:
        return r.status_code, {}


db = psycopg.connect(PG, autocommit=True)
put = lambda kind, id, data: db.execute("insert into records (kind, id, data) values (%s, %s, %s) on conflict (kind, id) do update set data = excluded.data",
                                        (kind, id, json.dumps(data)))
get = lambda kind, id: (db.execute("select data from records where kind = %s and id = %s", (kind, id)).fetchone() or [None])[0]
now = {"$time": time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime(time.time() - 60))}
demo_f = db.execute("select id, data from records where kind = 'findings' and data->>'projectId' = %s and data->>'defectClass' = 'Crack' and data->>'imageId' is not null limit 1",
                    (DEMO_P,)).fetchone()
demo_ev_id = f"images_{demo_f[1]['imageId']}"
demo_ev = get("evidence", demo_ev_id)
try:
    put("organisations", ORG, {"name": f"Measure org {RUN}", "accessModel": "grants", "kind": "enterprise", "memberIds": [], "roles": {}})
    put("functional_roles", f"{ORG}--mgr", {"orgId": ORG, "key": "mgr", "name": "mgr", "permissions": ["view", "contribute", "review", "approve"], "version": 1})
    put("memberships", f"{ORG}--{AO[1]}", {"uid": AO[1], "orgId": ORG, "type": "employee", "status": "active", "start": now})
    put("role_grants", f"{RUN}-g", {"uid": AO[1], "orgId": ORG, "membershipId": f"{ORG}--{AO[1]}", "roleId": f"{ORG}--mgr", "scope": {"kind": "org", "id": ORG}, "start": now})
    assets = {"wind": ("wind-turbine", "Leading edge erosion"), "off": ("jacket", "General corrosion"), "sol": ("solar-block", "Hot spot (cell)")}
    for k, (cls, defect) in assets.items():
        put("assets", f"{RUN}-{k}", {"assetName": f"Made-up {k}", "domain": ORG, "ownerOrg": ORG, "assetClass": cls})
        put("projects", f"{RUN}-p{k}", {"name": f"Made-up {k}", "domain": ORG, "ownerOrg": ORG, "assetId": f"{RUN}-{k}", "inspectionDate": "2026-06-16",
                                        "people": {AO[1]: {"role": "owner"}}})
        put("findings", f"{RUN}-f{k}", {"projectId": f"{RUN}-p{k}", "assetId": f"{RUN}-{k}", "domain": ORG, "defectClass": defect, "severity": 2,
                                        "imageId": f"{RUN}-i{k}", "geometry": {"shape": "rectangle", "points": [10, 10, 40, 10, 40, 30, 10, 30]},
                                        "createdAt": {"$time": "2026-06-16T10:00:00.000Z"}})
    s3_put(f"images/{RUN}/w.png", png(128, 96, (90, 110, 130)), "image/png")
    put("images", f"{RUN}-iwind", {"projectId": f"{RUN}-pwind", "assetId": f"{RUN}-wind", "domain": ORG, "fileName": "w.jpg", "mediumFileUrl": f"images/{RUN}/w.png",
                                    "mediumFileSize": {"width": 128, "height": 96}})
    put("evidence", f"images_{RUN}-iwind", {"projectId": f"{RUN}-pwind", "assetId": f"{RUN}-wind", "domain": ORG, "kind": "image",
                                            "source": {"collection": "images", "id": f"{RUN}-iwind"}, "scale": {"mmPerPx": 2}})
    time.sleep(4)

    print("The packs' measurements")
    by = {p["key"]: p for p in api("GET", "/v1/packs")[1]}
    keys = lambda k: [m["key"] for m in by[k]["measurements"]]
    check("Wind, Offshore, Solar, and the common ones", {"distanceFromRoot", "bladeSide", "chordPosition", "receptorOk"} <= set(keys("wind"))
          and {"wallThickness", "metalLoss", "pitDepth", "cpPotential", "elevation"} <= set(keys("offshore")) and {"deltaT", "irradiance"} <= set(keys("solar"))
          and [m["key"] for m in by["wind"]["common"]] == ["width", "depth", "indicationLength", "throughWallHeight", "depthBelowSurface", "amplitudeFsh"])
    erosion = next(a for a in by["wind"]["asks"] if "erosion" in a["match"] and not a.get("parts"))
    check("what a class asks for (wind erosion: blade, distance, side, area)", erosion["keys"] == ["blade", "distanceFromRoot", "bladeSide", "areaCm2"])

    print("A finding's measurements")
    F = lambda k: f"/v1/findings/{RUN}-f{k}"
    s, _ = api("PATCH", F("wind"), {"values": {"distanceFromRoot": 23.46, "bladeSide": "Leading edge", "areaCm2": 120, "receptorOk": True, "width": 4}})
    v = get("findings", f"{RUN}-fwind").get("values", {})
    check(f"kept, rounded ({s}, {v})", s == 200 and v == {"distanceFromRoot": 23.5, "bladeSide": "Leading edge", "areaCm2": 120, "receptorOk": "Yes", "width": 4})
    bad = [{"bladeSide": "Top"}, {"distanceFromRoot": 500}, {"distanceFromRoot": "far"}, {"irradiance": 800}, {"receptorOk": "maybe"}]
    codes = [api("PATCH", F("wind"), {"values": b})[0] for b in bad]
    check(f"refused: not a choice, out of range, not a number, another pack's, not yes/no ({codes})", codes == [400] * 5)
    api("PATCH", F("wind"), {"values": {"width": None}})
    check("removed with null", "width" not in get("findings", f"{RUN}-fwind")["values"])
    api("PATCH", F("off"), {"values": {"wallThickness": 8.2, "nominalThickness": 10}})
    check(f"metal loss worked out ({get('findings', f'{RUN}-foff').get('values')})", get("findings", f"{RUN}-foff")["values"].get("metalLoss") == 18.0)
    s1 = api("PATCH", F("off"), {"values": {"metalLoss": 5}})[0]
    api("PATCH", F("off"), {"values": {"nominalThickness": None}})
    check(f"not entered ({s1}); gone without the nominal thickness", s1 == 400 and "metalLoss" not in get("findings", f"{RUN}-foff")["values"])
    s2 = api("PATCH", F("sol"), {"values": {"irradiance": 820, "deltaT": 12}})[0]
    check(f"ΔT comes from the thermal data, not entered ({s2})", s2 == 400)

    print("In the export and in reports")
    s, cols = api("GET", f"/v1/inspections/{RUN}-pwind/findings-export/columns")
    c = {x["key"]: x for x in cols.get("columns", [])}
    check(f"the export: labelled with units, under Measurements ({c.get('values.distanceFromRoot')})",
          c.get("values.distanceFromRoot", {}).get("label") == "Distance from root (m)" and c["values.distanceFromRoot"]["group"] == "Measurements")
    cat = api("GET", "/v1/templates/catalogue")[1]
    ff = {x["key"]: x for x in next(x for x in cat["collections"] if x["key"] == "findings")["fields"]}
    check("reports: each a finding field with its unit", ff.get("wallThickness", {}).get("label") == "Wall thickness (mm)" and ff.get("bladeSide", {}).get("type") == "text")

    print("Measurements saved on an image")
    E = f"/v1/evidence/images_{RUN}-iwind"
    s, m = api("POST", f"{E}/measurements", {"points": [10, 20, 110, 20], "label": "Crack span"})
    check(f"saved: its length by the image's scale (100 px × 2 mm = {m.get('measurement', {}).get('lengthMm')} mm)", s == 200 and m["measurement"]["lengthMm"] == 200)
    sb = api("POST", f"{E}/measurements", {"points": [1, 2, 3]})[0]
    check(f"a line only ({sb})", sb == 400)
    tpl = {"title": "x", "body": [{"type": "repeat", "source": "findings", "blocks": [
        {"type": "finding-image", "mode": "whole", "with": "none", "heightMm": 40, "caption": False},
        {"type": "fields", "columns": 1, "rows": [{"label": "From root", "field": "finding.distanceFromRoot"}, {"label": "Side", "field": "finding.bladeSide"},
                                                  {"label": "Saved", "field": "finding.imageMeasurements"}]}]}]}
    h = api("POST", "/v1/templates/render", {"template": tpl, "inspectionId": f"{RUN}-pwind", "format": "html"})[1].get("html", "")
    svgs = [base64.b64decode(x).decode("utf-8", "ignore") for x in re.findall(r'data:image/svg\+xml;base64,([A-Za-z0-9+/=]+)', h)]
    txt = re.sub(r"<[^>]+>", " ", h)
    check("drawn on the report's picture with its name and length", any("Crack span: 200 mm" in x and "#ffb300" in x for x in svgs))
    check("the finding's measurements and the saved one in the report", "23.5" in txt and "Leading edge" in txt and "Crack span: 200 mm" in txt)
    api("DELETE", f"{E}/measurements/{m['measurement']['id']}")
    check("removed", not get("evidence", f"images_{RUN}-iwind").get("savedMeasurements"))

    print("In Review (the demo turbine)")
    with sync_playwright() as p:
        b = p.chromium.launch()
        ctx, page, errors = open_signed_in(b, AO[0], wait_ms=2500, viewport={"width": 1600, "height": 1000})
        try:
            mid = api("POST", f"/v1/evidence/{demo_ev_id}/measurements", {"points": [100, 100, 300, 100], "label": "Made-up span"})[1]["measurement"]["id"]
            page.goto(f"{APP}/dashboard/projects/{DEMO_P}/review?item={demo_ev_id}&finding={demo_f[0]}", wait_until="load")
            page.wait_for_selector("[data-part=measurements]", timeout=60000)
            asked = page.locator("[data-part=measurements] [data-measure]").evaluate_all("els => els.map(e => e.dataset.measure)")
            check(f"the panel asks for Wind's measurements for a crack ({asked})", asked[:4] == ["blade", "distanceFromRoot", "bladeSide", "chordPosition"])
            page.locator("[data-measure=distanceFromRoot] input").fill("31.2"); page.locator("[data-measure=distanceFromRoot] input").press("Tab")
            page.wait_for_timeout(1500)
            check("entered and kept", (get("findings", demo_f[0]).get("values") or {}).get("distanceFromRoot") == 31.2)
            page.locator("[data-act=more-measurements]").click(); page.wait_for_timeout(200)
            check("more: the rest of the pack's and the common ones", page.locator("[data-measure=receptorOk]").count() == 1 and page.locator("[data-measure=width]").count() == 1)
            page.screenshot(path="/out/measurements_panel.png")
            check("the image's saved measurement shown", "Made-up span" in page.locator("[data-part=saved-measurements]").inner_text())
            api("DELETE", f"/v1/evidence/{demo_ev_id}/measurements/{mid}")
            check(f"no page errors ({errors[:2]})", not errors)
        finally:
            ctx.close(); b.close()
finally:
    put("findings", demo_f[0], demo_f[1])
    if demo_ev is not None:
        put("evidence", demo_ev_id, demo_ev)
    db.execute("delete from records where id like %s or id like %s", (f"{RUN}%", f"images_{RUN}%"))
    db.execute("delete from records where kind in ('role_grants', 'memberships', 'functional_roles') and data->>'orgId' = %s", (ORG,))
    s3_delete_prefix(f"images/{RUN}/")

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
