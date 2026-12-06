"""Assess (functions/src/api/assess.ts, frontend/src/app/workspace/assess.component.ts; the assess-and-decide plan,
step 1), on a made-up wind turbine with two made-up visits:

  - one case per defect: a chain over visits (defectId), with the thermal finding linked to it (together), and an
    other view counted once (duplicateOf);
  - its place in words (blade, distance from root, side), its flags: worse, new, seen by two methods, AI only, not
    seen at the last visit, not placed; most urgent first;
  - its evidence by source: the findings with their pictures, what the class says (the level's action), events since;
  - other pictures of its place: a photo whose place on its blade reaches its distance (the spot between the marks,
    cropped from the original), not one of another blade nor one farther out; photos placed on the turbine's 3D model
    (a made-up visit model and cameras, the spot from the service's own geometry.py): those its spot lands in, its side
    first, not one of another blade nor one too far off;
  - another kind of asset (a made-up platform): defects by place (a jacket member, a tag, not placed);
  - the Assess tab in the browser: the cases, the turbine map with its pins, a case's evidence; the platform's by place.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v "$PWD/services/photogrammetry:/services:ro" \\
      -v $HOME/bakeoff-data/shots/api:/out mcr.microsoft.com/playwright/python:v1.49.0-noble \\
      bash -c "pip install -q playwright==1.49.0 requests boto3 pillow numpy 'psycopg[binary]==3.2.3' && python /smoke/assess_smoke.py"
"""
import json, sys, time
sys.path.insert(0, "/smoke")
import psycopg
from stack import PEOPLE, api, open_signed_in, s3_delete_prefix, s3_put, sign_in

PG = "postgresql://deepdive:local-dev-password@localhost:5434/deepdive"
RUN = f"as{int(time.time()) % 100000}"
ORG, A = "example.com", PEOPLE["tester@example.com"]
ASSET, P1, P2 = f"{RUN}-wtg", f"{RUN}-v1", f"{RUN}-v2"
OTHER, PO = f"{RUN}-plt", f"{RUN}-po"
results = []
db = psycopg.connect(PG, autocommit=True)
put = lambda kind, id, data: db.execute("insert into records (kind, id, data) values (%s, %s, %s) on conflict (kind, id) do update set data = excluded.data",
                                        (kind, id, json.dumps(data)))


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}", flush=True)


BOX = [10, 10, 60, 10, 60, 40, 10, 40]
LEVELS = [{"level": 1, "label": "Minor", "condition": "minor"}, {"level": 2, "label": "Moderate", "condition": "moderate"},
          {"level": 3, "label": "Severe", "condition": "severe", "action": "Repair at the next planned maintenance (made up)."}]


def finding(fid, project, cls, sev, **kw):
    base = {"projectId": project, "assetId": ASSET, "domain": ORG, "ownerOrg": ORG, "imageId": f"{RUN}-img", "evidenceId": f"images_{RUN}-img", "kind": "visual",
            "defectClass": cls, "severity": sev, "reviewStatus": "checked", "origin": "workspace", "status": "open", "geometry": {"shape": "rectangle", "points": BOX}}
    put("findings", fid, {**base, **kw})


try:
    tok = sign_in("tester@example.com")
    put("assets", ASSET, {"assetName": f"Made-up turbine {RUN}", "domain": ORG, "ownerOrg": ORG, "siteId": "demo-site-1", "assetClass": "wind-turbine",
                          "users": [A], "createdBy": A, "deleted": False})
    for pid, date in ((P1, "2025-05-01"), (P2, "2026-05-01")):
        put("projects", pid, {"name": f"Made-up visit {date[:4]}", "domain": ORG, "ownerOrg": ORG, "assetId": ASSET, "inspectionDate": date, "deleted": False,
                              "methods": ["visual", "thermal"], "projectType": "visual", "people": {A: {"role": "owner", "readonly": False}}})
        put("tags", f"{pid}-tags", {"projectId": pid, "tags": [{"tag": "Crack", "profileClassKey": "crack", "description": "A made-up crack class", "levels": LEVELS},
                                                               {"tag": "Leading edge erosion", "profileClassKey": "leading-edge-erosion", "levels": LEVELS}]})
    put("images", f"{RUN}-img", {"projectId": P2, "assetId": ASSET, "domain": ORG, "fileName": "made-up.jpg", "deleted": False,
                                 "mediumFileUrl": f"projects/{P2}/medium/{RUN}.jpg", "mediumFileSize": {"width": 100, "height": 60}})
    place = {"blade": "A", "distanceFromRoot": 18.5, "bladeSide": "Pressure side"}
    # a crack, moderate in 2025, severe in 2026 (the same defect), a thermal finding of it in 2026, and another view
    finding(f"{RUN}-c1", P1, "Crack", 2, values=place)
    finding(f"{RUN}-c2", P2, "Crack", 3, values=place, defectId=f"{RUN}-c1", sameAsId=f"{RUN}-c1", together={"id": f"{RUN}-t", "ids": [f"{RUN}-c2", f"{RUN}-c3"]})
    finding(f"{RUN}-c3", P2, "Crack", 3, kind="thermal", together={"id": f"{RUN}-t", "ids": [f"{RUN}-c2", f"{RUN}-c3"]})
    finding(f"{RUN}-c4", P2, "Crack", 3, duplicateOf=f"{RUN}-c2", values=place)
    # erosion seen only in 2025 (not at the last visit), and an AI proposal no one accepted in 2026, not placed
    finding(f"{RUN}-e1", P1, "Leading edge erosion", 1, values={"blade": "B", "distanceFromRoot": 50, "bladeSide": "Leading edge"})
    finding(f"{RUN}-a1", P2, "Leading edge erosion", 2, origin="ai", reviewStatus="unreviewed", confidence=0.5)
    put("asset_events", f"{RUN}-ev", {"assetId": ASSET, "domain": ORG, "type": "repair", "date": "2025-09-01", "title": "Made-up blade repair", "deleted": False})

    print("Cases")
    s, r = api(tok, "GET", f"/assets/{ASSET}/assess")
    cases = r.get("cases", [])
    check(f"three cases ({s}: {[c['defectClass'] + ' ' + c['condition'] for c in cases]})", s == 200 and len(cases) == 3)
    crack = next((c for c in cases if c["id"] == f"{RUN}-c1"), {})
    check(f"the crack: one case over two visits, with its thermal finding, the other view counted once ({[h['findingId'][-2:] for h in crack.get('history', [])]})",
          sorted(h["findingId"] for h in crack.get("history", [])) == sorted([f"{RUN}-c1", f"{RUN}-c2", f"{RUN}-c3"]))
    check(f"…its place in words ({crack.get('placeText')}) and part ({crack.get('component')})",
          crack.get("placeText") == "Blade A · 18.5 m from root · Pressure side" and crack.get("component") == "blade-a")
    fl = crack.get("flags", {})
    check(f"…worse, seen by two methods, not new ({fl})", fl.get("worse") and fl.get("multiMethod") and not fl.get("new"))
    check(f"…most urgent first ({cases[0]['id'] if cases else None})", cases and cases[0]["id"] == f"{RUN}-c1")
    gone = next((c for c in cases if c["id"] == f"{RUN}-e1"), {})
    ai = next((c for c in cases if c["id"] == f"{RUN}-a1"), {})
    check(f"the erosion not seen at the last visit ({gone.get('flags', {}).get('notSeenLast')}), the AI's only an AI's and not placed ({ai.get('flags')})",
          gone.get("flags", {}).get("notSeenLast") and ai.get("flags", {}).get("aiOnly") and ai.get("flags", {}).get("notPlaced") and ai.get("flags", {}).get("new"))
    check(f"sizes for the map ({r.get('sizes')})", r.get("sizes", {}).get("bladeLength") == 55)

    print("A case's evidence")
    s, e = api(tok, "GET", f"/assets/{ASSET}/assess/cases/{RUN}-c1")
    src = {x["key"]: x["items"] for x in e.get("sources", [])}
    check(f"by source ({s}: {sorted(src)})", s == 200 and {"findings", "standard", "events", "alerts"} <= set(src))
    check(f"its findings with their pictures ({len(src.get('findings', []))})", len(src.get("findings", [])) == 3 and all(f["imageId"] for f in src["findings"]))
    std = (src.get("standard") or [{}])[0]
    check(f"what the class says: the level's action ({(std.get('level') or {}).get('action')})", (std.get("level") or {}).get("action", "").startswith("Repair at the next"))
    check(f"the repair since it was first seen ({[x['title'] for x in src.get('events', [])]})", [x["title"] for x in src.get("events", [])] == ["Made-up blade repair"])
    print("Other pictures of its place on the blade")
    import io
    from PIL import Image
    for n, bp in enumerate(({"blade": "A", "bladeSide": "Pressure side", "marks": [{"x": 0.1, "y": 0.5, "d": 10}, {"x": 0.9, "y": 0.5, "d": 30}]},
                            {"blade": "B", "bladeSide": "Pressure side", "marks": [{"x": 0.1, "y": 0.5, "d": 10}, {"x": 0.9, "y": 0.5, "d": 30}]},
                            {"blade": "A", "bladeSide": "Pressure side", "marks": [{"x": 0.1, "y": 0.5, "d": 40}, {"x": 0.9, "y": 0.5, "d": 55}]})):
        iid = f"{RUN}-ph{n}"
        big = io.BytesIO(); Image.new("RGB", (1280, 960), (230, 232, 235)).save(big, "JPEG")
        s3_put(f"projects/{P2}/{iid}.jpg", big.getvalue(), "image/jpeg")
        put("images", iid, {"projectId": P2, "assetId": ASSET, "domain": ORG, "fileName": f"blade-{n}.jpg", "deleted": False, "fileUrl": f"projects/{P2}/{iid}.jpg",
                            "mediumFileUrl": f"projects/{P2}/medium/{iid}.jpg", "originalFileSize": {"width": 1280, "height": 960},
                            "mediumFileSize": {"width": 640, "height": 480}, "bladePlace": bp})
    s, e = api(tok, "GET", f"/assets/{ASSET}/assess/cases/{RUN}-c1")
    pics = next((x["items"] for x in e.get("sources", []) if x["key"] == "pictures"), [])
    mine = [p for p in pics if p["imageId"].startswith(f"{RUN}-ph")]
    box = mine[0]["outline"] if mine else []
    centre = (box[0] + box[2]) / 2 if box else None
    check(f"the photo of blade A at 10–30 m, not blade B's nor the one past 40 m ({[p['imageId'][-3:] for p in mine]}); the spot at 18.5 m ({centre})",
          [p["imageId"] for p in mine] == [f"{RUN}-ph0"] and centre is not None and abs(centre - (0.1 + 0.425 * 0.8) * 640) < 1)
    crop = None
    for _ in range(30):
        time.sleep(2)
        s, e = api(tok, "GET", f"/assets/{ASSET}/assess/cases/{RUN}-c1")
        crop = next((p.get("cropUrl") for x in e.get("sources", []) if x["key"] == "pictures" for p in x["items"] if p["imageId"] == f"{RUN}-ph0"), None)
        if crop:
            break
    check(f"…cropped from its original ({bool(crop)})", bool(crop))

    print("Photos placed on the turbine's 3D model")
    # a made-up visit model of the turbine (its full specification as the service makes it: services/photogrammetry/
    # turbine/geometry.py, read here as the check of the platform's own copy of its axes) with made-up cameras
    sys.path.insert(0, "/services")
    import numpy as np
    from turbine.geometry import _blade_axes, distributions, frame, resolve
    spec = resolve({"rotorDiameter": 110, "hubHeight": 95, "yaw": 30, "azimuth": 10, "pitch": 2})
    fr = frame(spec)
    s_ = 18.5 / spec["bladeLength"]
    xs, ys = _blade_axes(spec, fr, "A", distributions(spec, [s_])[1])
    spotA = fr["hub"] + fr["blades"]["A"]["b"] * (spec["hubRadius"] + 18.5)
    spotB = fr["hub"] + fr["blades"]["B"]["b"] * (spec["hubRadius"] + 18.5)
    pressure = -ys[0]

    def look(C, at):
        f = (at - C) / np.linalg.norm(at - C)
        x = np.cross(f, [0, 0, 1.0]); x /= np.linalg.norm(x)
        return {"position": C.tolist(), "rotation": [x.tolist(), np.cross(f, x).tolist(), f.tolist()]}
    ds = f"projects/{P2}/folders/{RUN}-flight"
    cams = [("near", look(spotA + 12 * pressure, spotA)),           # its side, close: offered first
            ("behind", look(spotA - 12 * pressure, spotA)),         # the other side: offered after
            ("bladeB", look(spotB + 12 * pressure, spotB)),         # blade B: A's spot out of its frame
            ("far", look(spotA + 600 * pressure, spotA))]           # the whole turbine, far off: too little of it
    doc = {"version": 1, "software": "Drone", "frame": {"crs": None, "offset": [0, 0, 0]},
           "lenses": {"l": {"model": "brown", "width": 4000, "height": 3000, "fx": 3000.0, "fy": 3000.0, "cx": 2000.0, "cy": 1500.0,
                            "skew": 0, "k1": 0, "k2": 0, "k3": 0, "k4": 0, "p1": 0, "p2": 0}},
           "cameras": [{"image": f"MD_{n}.JPG", "lens": "l", **c} for n, (_, c) in enumerate(cams)]}
    M = f"{RUN}-visit"
    s3_put(f"models-source/{M}/cameras/cameras.json", json.dumps(doc).encode(), "application/json")
    for n in range(len(cams)):
        iid = f"{RUN}-md{n}"
        big = io.BytesIO(); Image.new("RGB", (4000, 3000), (220, 224, 230)).save(big, "JPEG")
        s3_put(f"projects/{P2}/{iid}.jpg", big.getvalue(), "image/jpeg")
        put("images", iid, {"projectId": P2, "domain": ORG, "fileName": f"MD_{n}.JPG", "deleted": False, "folderPath": ds, "fileUrl": f"projects/{P2}/{iid}.jpg",
                            "mediumFileUrl": f"projects/{P2}/medium/{iid}.jpg", "originalFileSize": {"width": 4000, "height": 3000},
                            "mediumFileSize": {"width": 640, "height": 480}})
    put("models", M, {"assetId": ASSET, "domain": ORG, "type": "3D", "kind": "turbine", "title": f"Made-up turbine {RUN}", "deleted": False,
                      "visitProject": P2, "turbine": {"spec": spec, "fit": {"pose": {"yaw": 30, "azimuth": 10}}},
                      "cameras": {"status": "ready", "path": f"models-source/{M}/cameras/cameras.json", "dataSet": ds, "count": len(cams)}})
    s, e = api(tok, "GET", f"/assets/{ASSET}/assess/cases/{RUN}-c1")
    pics = next((x["items"] for x in e.get("sources", []) if x["key"] == "pictures"), [])
    md = [p for p in pics if p["imageId"].startswith(f"{RUN}-md")]
    got = [p["imageId"][-3:] for p in md]
    check(f"the photos that see blade A at 18.5 m, its side first; not blade B's nor the far one ({got}, {[p['how'] for p in md]})",
          got == ["md0", "md1"] and all(p["how"] == "model" for p in md))
    o = md[0]["outline"] if md else []
    cx, cy = ((o[0] + o[2]) / 2, (o[1] + o[5]) / 2) if o else (None, None)
    wide = float(distributions(spec, [s_])[0][0]) * 3000 / 12 * 640 / 4000          # the chord there, 12 m off, in the medium copy
    check(f"…the spot where the model puts it: the middle of the photo ({cx}, {cy}), as wide as the blade there ({o and round(o[2] - o[0])} of {round(wide)} px)",
          o and abs(cx - 320) < 1.5 and abs(cy - 240) < 1.5 and abs((o[2] - o[0]) - wide) < 3)
    check(f"…the hand-placed photo still offered with them ({[p['imageId'][-3:] for p in pics if p['imageId'].startswith(RUN)]})",
          any(p["imageId"] == f"{RUN}-ph0" and p["how"] == "placed" for p in pics))

    s, _ = api(tok, "GET", f"/assets/{ASSET}/assess/cases/nothing-here")
    check(f"no such case: not found ({s})", s == 404)

    print("Another kind of asset: a made-up platform")
    put("assets", OTHER, {"assetName": f"Made-up platform {RUN}", "domain": ORG, "ownerOrg": ORG, "siteId": "demo-site-1", "assetClass": "platform",
                          "users": [A], "createdBy": A, "deleted": False})
    put("asset_tags", f"{RUN}-deck", {"assetId": OTHER, "domain": ORG, "name": "Cellar deck (made up)", "nameKey": "cellar deck (made up)", "kind": "area", "source": "manual"})
    put("projects", PO, {"name": "Made-up platform survey", "domain": ORG, "ownerOrg": ORG, "assetId": OTHER, "inspectionDate": "2026-04-01", "deleted": False,
                         "methods": ["visual"], "projectType": "visual", "people": {A: {"role": "owner", "readonly": False}}})
    put("tags", f"{PO}-tags", {"projectId": PO, "tags": [{"tag": "Corrosion", "profileClassKey": "corrosion", "levels": LEVELS}]})
    for fid, extra in ((f"{RUN}-o1", {"values": {"jacketMember": "A1-B1", "jacketFace": "Row A", "elevation": -12}}),
                       (f"{RUN}-o2", {"assetTagIds": [f"{RUN}-deck"]}), (f"{RUN}-o3", {})):
        put("findings", fid, {"projectId": PO, "assetId": OTHER, "domain": ORG, "kind": "visual", "defectClass": "Corrosion", "severity": 2,
                              "reviewStatus": "checked", "origin": "workspace", "status": "open", **extra})
    s, o = api(tok, "GET", f"/assets/{OTHER}/assess")
    places = {p["label"]: p["count"] for p in o.get("places", [])}
    texts = sorted(c["placeText"] for c in o.get("cases", []))
    check(f"not a turbine: by place ({s}: {o.get('kind')}, {places})", s == 200 and o.get("kind") == "other"
          and places == {"Member A1-B1": 1, "Cellar deck (made up)": 1, "Not placed": 1})
    check(f"…its places in words ({texts})", texts == ["", "Cellar deck (made up)", "Member A1-B1 · face Row A · -12 m"])

    print("The Assess tab")
    from playwright.sync_api import sync_playwright
    with sync_playwright() as pw:
        b = pw.chromium.launch()
        ctx, page, errors = open_signed_in(b, "tester@example.com", f"/dashboard/assets/{ASSET}/assess", viewport={"width": 1600, "height": 1000})
        page.wait_for_selector('[data-part="turbine-map"]', timeout=40000); page.wait_for_timeout(2500)
        check(f"its cases listed ({page.locator('[data-case]').count()}), the crack pinned on the map ({page.locator(f'[data-pin={chr(34)}{RUN}-c1{chr(34)}]').count()})",
              page.locator("[data-case]").count() == 3 and page.locator(f'[data-pin="{RUN}-c1"]').count() == 1)
        page.click('[data-filter="worse"]'); page.wait_for_timeout(300)
        check(f"Getting worse: the crack only ({page.locator('[data-case]').count()})", page.locator("[data-case]").count() == 1)
        page.click('[data-filter="all"]'); page.click(f'[data-case="{RUN}-e1"]'); page.wait_for_timeout(2500)
        check("a case's evidence shown: its history and what happened since", page.locator('[data-part="history"] li').count() == 2 and page.locator('[data-part="events"]').count() == 1)
        page.screenshot(path="/out/assess_smoke.png")
        page.goto(f"http://localhost:4200/dashboard/assets/{OTHER}/assess", wait_until="load")
        page.wait_for_selector('[data-part="places"]', timeout=40000); page.wait_for_timeout(1500)
        check(f"the platform's Assess: by place ({page.locator('[data-place]').count()} places, {page.locator('[data-part=places] [data-pin]').count()} pins)",
              page.locator("[data-place]").count() == 3 and page.locator("[data-part=places] [data-pin]").count() == 3)
        page.click(f'[data-part-filter="tag:{RUN}-deck"]'); page.wait_for_timeout(400)
        check(f"…one place chosen ({page.locator('[data-case]').count()} defect)", page.locator("[data-case]").count() == 1)
        page.screenshot(path="/out/assess_other.png")
        check(f"no page errors ({errors})", not errors)
        b.close()
finally:
    db.execute("delete from records where kind in ('findings', 'tags', 'images') and data->>'projectId' in (%s, %s, %s)", (P1, P2, PO))
    s3_delete_prefix(f"projects/{P2}/")
    for n in range(4):
        s3_delete_prefix(f"assess-crops/{RUN}-ph{n}/"); s3_delete_prefix(f"assess-crops/{RUN}-md{n}/")
    s3_delete_prefix(f"models-source/{RUN}-visit/")
    db.execute("delete from records where kind = 'asset_tags' and id like %s", (f"{RUN}%",))
    db.execute("delete from records where kind in ('findings', 'asset_events', 'projects', 'assets', 'images', 'models') and id like %s", (f"{RUN}%",))

print(f"{sum(results)}/{len(results)} checks passed")
sys.exit(0 if all(results) else 1)
