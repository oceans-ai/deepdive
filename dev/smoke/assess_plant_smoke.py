"""Assess on a solar plant's layout (frontend/src/app/workspace/assess.component.ts, the plant map; functions/src/api/
assess.ts moduleAt), on a made-up plant of two rows of ten modules with made-up findings on two modules and one off them:

  - each case on a module carries where the module is on the layout;
  - other pictures of its place: a picture placed over its module (outlined, cropped from its original in the
    background), not one placed elsewhere;
  - the Assess tab opens on the plant map (the layout's modules), says how many are on modules and how many not;
  - the place buttons group the modules by their first name (a station), not one button per module;
  - By place shows the station and the defect off the modules.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \\
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 requests boto3 pillow 'psycopg[binary]==3.2.3' && python /smoke/assess_plant_smoke.py"
"""
import json, sys, time
sys.path.insert(0, "/smoke")
import psycopg
from stack import PEOPLE, api, open_signed_in, s3_delete, s3_delete_prefix, s3_put, sign_in

PG = "postgresql://deepdive:local-dev-password@localhost:5434/deepdive"
RUN = f"ap{int(time.time()) % 100000}"
ORG, A = "example.com", PEOPLE["tester@example.com"]
ASSET, P, LAYOUT = f"{RUN}-blk", f"{RUN}-p", f"{RUN}-layout"
PATH = f"plant-layouts/{LAYOUT}/v1.json"
ORIGIN = [655000, 6745000]
MODULES = [[f"PDT 1 · R{r + 1}M{i + 1:02d}", r, i, 20.0 + 5.0 * r, 10.0 + 1.02 * i, -1] for r in range(2) for i in range(10)]
results = []
db = psycopg.connect(PG, autocommit=True)
put = lambda kind, id, data: db.execute("insert into records (kind, id, data) values (%s, %s, %s) on conflict (kind, id) do update set data = excluded.data",
                                        (kind, id, json.dumps(data)))


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}", flush=True)


def on(i):
    m = MODULES[i]
    return {"id": f"m{i}", "label": m[0], "x": m[3] + ORIGIN[0], "y": m[4] + ORIGIN[1], "layoutId": LAYOUT}


try:
    tok = sign_in("tester@example.com")
    put("assets", ASSET, {"assetName": f"Made-up solar block {RUN}", "assetClass": "solar-block", "assetType": "solar", "domain": ORG, "ownerOrg": ORG,
                          "siteId": "demo-site-1", "users": [A], "createdBy": A, "deleted": False})
    s3_put(PATH, json.dumps({"origin": ORIGIN, "angle": 0.0, "moduleSize": [2.0, 1.0], "stations": [], "rows": [], "modules": MODULES, "footprints": [],
                             "geo": {"kind": "crs", "crs": "EPSG:2154"}}).encode(), "application/octet-stream")
    put("plant_layouts", LAYOUT, {"assetId": ASSET, "domain": ORG, "fileName": "made-up plant.dxf", "status": "ready", "version": 1, "layoutPath": PATH,
                                  "createdBy": A, "current": {"modules": len(MODULES), "rows": 2, "stations": 0}})
    put("projects", P, {"name": "Made-up thermal survey", "domain": ORG, "ownerOrg": ORG, "assetId": ASSET, "inspectionDate": "2026-07-01", "deleted": False,
                        "methods": ["thermal"], "projectType": "thermal", "people": {A: {"role": "owner", "readonly": False}}})
    for fid, sev in ((f"{RUN}-f1", 3), (f"{RUN}-f2", 2), (f"{RUN}-f3", 1)):
        put("findings", fid, {"projectId": P, "assetId": ASSET, "domain": ORG, "kind": "thermal", "defectClass": "Hot spot (cell)", "severity": sev,
                              "reviewStatus": "checked", "origin": "workspace", "status": "open"})
    # their modules once the module job has looked at them (made up: no pictures to place them from; on a later change
    # with the same outline it keeps the module it has)
    time.sleep(6)
    for fid, i in ((f"{RUN}-f1", 3), (f"{RUN}-f2", 14)):
        db.execute("update records set data = data || %s::jsonb where kind = 'findings' and id = %s", (json.dumps({"module": on(i)}), fid))
    time.sleep(3)

    # two made-up pictures placed on the layout: one over the first defect's module, one far from it
    import io
    from PIL import Image
    for n, (x, y) in enumerate(((MODULES[3][3], MODULES[3][4]), (MODULES[9][3] + 30, MODULES[9][4] + 30))):
        iid = f"{RUN}-img{n}"
        big = io.BytesIO(); Image.new("RGB", (1280, 960), (40 + 60 * n, 90, 140)).save(big, "JPEG")
        med = io.BytesIO(); Image.new("RGB", (640, 480), (40 + 60 * n, 90, 140)).save(med, "JPEG")
        s3_put(f"projects/{P}/{iid}.jpg", big.getvalue(), "image/jpeg"); s3_put(f"projects/{P}/medium/{iid}.jpg", med.getvalue(), "image/jpeg")
        put("images", iid, {"projectId": P, "domain": ORG, "fileName": f"DJI_20260701120{n}00_000{n}_V.JPG", "deleted": False, "camera": "visual",
                            "fileUrl": f"projects/{P}/{iid}.jpg", "mediumFileUrl": f"projects/{P}/medium/{iid}.jpg",
                            "originalFileSize": {"width": 1280, "height": 960}, "mediumFileSize": {"width": 640, "height": 480},
                            "layout": {"layoutId": LAYOUT, "method": "gps", "x": x, "y": y, "heading": 0, "gsd": 0.02, "w": 640, "h": 480}})

    s, v = api(tok, "GET", f"/assets/{ASSET}/assess")
    at = {c["id"]: (c.get("place") or {}).get("moduleAt") for c in v.get("cases", [])}
    check(f"cases on modules say where the module is ({s}: {sum(1 for x in at.values() if x)} of {len(at)})",
          s == 200 and at.get(f"{RUN}-f1", {}).get("x") == MODULES[3][3] + ORIGIN[0] and at.get(f"{RUN}-f3") is None)

    print("Other pictures of this place")
    s, e = api(tok, "GET", f"/assets/{ASSET}/assess/cases/{RUN}-f1")
    pics = next((x["items"] for x in e.get("sources", []) if x["key"] == "pictures"), [])
    check(f"the picture over its module, not the one far away ({[p['imageId'][-4:] for p in pics]}), outlined ({bool(pics and pics[0]['outline'])}) and cropped ({pics and pics[0]['crop']})",
          [p["imageId"] for p in pics] == [f"{RUN}-img0"] and pics[0]["outline"] and pics[0]["crop"] and pics[0]["camera"] == "visual")
    crop = None
    for _ in range(30):
        time.sleep(2)
        s, e = api(tok, "GET", f"/assets/{ASSET}/assess/cases/{RUN}-f1")
        crop = next((x["items"] for x in e.get("sources", []) if x["key"] == "pictures"), [{}])[0].get("cropUrl")
        if crop:
            break
    check(f"…its crop cut from the original in the background ({bool(crop)})", bool(crop))

    from playwright.sync_api import sync_playwright
    with sync_playwright() as pw:
        b = pw.chromium.launch()
        ctx, page, errors = open_signed_in(b, "tester@example.com", f"/dashboard/assets/{ASSET}/assess", viewport={"width": 1600, "height": 1000})
        page.wait_for_selector('[data-part="plant-map"]', timeout=40000); page.wait_for_timeout(3000)
        note = page.locator(".as__unplaced").inner_text()
        check(f"opens on the plant map ({page.locator('[data-lens=plant][aria-selected=true]').count()}): {note}",
              page.locator("[data-lens=plant][aria-selected=true]").count() == 1 and note.startswith("2 on the plant's modules; 1 not on a module"))
        buttons = page.locator("[data-part-filter]").all_inner_texts()
        check(f"the place buttons group the modules by station ({buttons})", buttons == ["Everywhere", "PDT 1", "Not placed"])
        page.click('[data-part-filter="mgroup:PDT 1"]'); page.wait_for_timeout(300)
        check(f"…one station chosen: its two defects ({page.locator('[data-case]').count()})", page.locator("[data-case]").count() == 2)
        page.screenshot(path="/out/assess_plant_smoke.png")
        page.click('[data-part-filter="all"]'); page.click('[data-lens="places"]'); page.wait_for_timeout(500)
        check(f"By place: the station and the one off the modules ({page.locator('[data-place]').all_inner_texts()})",
              page.locator("[data-place]").count() == 2)
        check(f"no page errors ({errors})", not errors)
        b.close()
finally:
    db.execute("delete from records where kind in ('findings', 'images') and data->>'projectId' = %s", (P,))
    db.execute("delete from records where (kind = 'projects' and id = %s) or (kind = 'plant_layouts' and id = %s) or (kind = 'assets' and id = %s)", (P, LAYOUT, ASSET))
    try:
        s3_delete(PATH); s3_delete_prefix(f"projects/{P}/")
        for n in range(2):
            s3_delete_prefix(f"assess-crops/{RUN}-img{n}/")
    except Exception:
        pass

print(f"{sum(results)}/{len(results)} checks passed")
sys.exit(0 if all(results) else 1)
