"""Comparing inspections on drawings and 3D models (phase 6): the Compare tab's "Drawings & models" (a drawing on each
side with the tags placed on it coloured by that inspection's condition; choosing a tag shows both) and
"Photogrammetry" (each side shows the 3D models made from its inspection, models.projectId, and the asset's turbine
models posed with its photos, moving together).

On the new stack (Keycloak sign-in, the API on Postgres, models uploaded through the API's signed links to the S3
store and tiled by the local tiler, the jobs worker working out tags). Needs the demo data. Signs in as tester@example.com
(owner) on the demo turbine's 2025 and 2026 inspections. Makes a made-up drawing (a demo image), two small made-up 3D
models (a cube, tiled by the local tiler) and two tags, and removes them afterwards. Screenshots go to /out.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \\
      mcr.microsoft.com/playwright/python:v1.49.0-noble \\
      bash -c "pip install -q playwright==1.49.0 requests boto3 'psycopg[binary]==3.2.3' && python /smoke/compare_models_smoke.py"
"""
import json, re, struct, time
from stack import APP, PEOPLE, Records, api, browser_sign_in, doc_at, http, now, put_at, record_of, s3_delete_prefix, s3_get, s3_put, sign_in
from playwright.sync_api import sync_playwright

LATER = "demo-demo-tur-2026"; EARLIER = "demo-demo-tur-2025"; ASSET = "demo-turbine-b07"; ORG = "example.com"
db = Records()
TAG1, TAG2, DRAWING = "e2e-cmpm-root", "e2e-cmpm-hatch", "e2e-cmpm-drawing"
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}")


def doc(path):
    return doc_at(db, path) or {}


def put(path, fields):
    put_at(db, path, fields)


def masked(path, fields):
    db.merge(*record_of(path), fields)


def query(kind, field, value):
    return db.where(kind, field, value)


def wait_for(fn, seconds=25):
    end = time.time() + seconds
    while time.time() < end:
        v = fn()
        if v:
            return v
        time.sleep(1)
    return fn()


def cube_glb():
    """A 2 m cube as a binary glTF (positions and indices only)."""
    pos = [(-1, -1, -1), (1, -1, -1), (1, 1, -1), (-1, 1, -1), (-1, -1, 1), (1, -1, 1), (1, 1, 1), (-1, 1, 1)]
    idx = [0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 2, 3, 7, 2, 7, 6, 1, 2, 6, 1, 6, 5, 0, 4, 7, 0, 7, 3]
    vb = b"".join(struct.pack("<3f", *p) for p in pos)
    ib = b"".join(struct.pack("<H", i) for i in idx)
    ib += b"\0" * (-len(ib) % 4)
    gltf = {"asset": {"version": "2.0"}, "scene": 0, "scenes": [{"nodes": [0]}], "nodes": [{"mesh": 0}],
            "meshes": [{"primitives": [{"attributes": {"POSITION": 0}, "indices": 1}]}],
            "buffers": [{"byteLength": len(vb) + len(ib)}],
            "bufferViews": [{"buffer": 0, "byteOffset": 0, "byteLength": len(vb), "target": 34962},
                            {"buffer": 0, "byteOffset": len(vb), "byteLength": len(idx) * 2, "target": 34963}],
            "accessors": [{"bufferView": 0, "componentType": 5126, "count": 8, "type": "VEC3", "min": [-1, -1, -1], "max": [1, 1, 1]},
                          {"bufferView": 1, "componentType": 5123, "count": len(idx), "type": "SCALAR"}]}
    js = json.dumps(gltf).encode(); js += b" " * (-len(js) % 4)
    binc = vb + ib
    total = 12 + 8 + len(js) + 8 + len(binc)
    return struct.pack("<4sII", b"glTF", 2, total) + struct.pack("<I4s", len(js), b"JSON") + js + struct.pack("<I4s", len(binc), b"BIN\0") + binc


def finding(project, cls, severity):
    for id, f in query("findings", "projectId", project):
        if f.get("defectClass") == cls and f.get("severity") == severity and f.get("origin") != "workspace" and not f.get("deleted"):
            return id, f
    raise SystemExit(f"demo finding {cls} {severity} not found in {project}")


ID_TOKEN, UID = sign_in("tester@example.com"), PEOPLE["tester@example.com"]
models = {}


def add_model(title, project):
    """As the app's Add 3D model does: the record and an upload link, the source file, then tiling (the API starts it)."""
    body = cube_glb()
    s, made = api(ID_TOKEN, "POST", f"/assets/{ASSET}/models", {"title": title, "projectId": project, "fileName": "cube.glb", "size": len(body)})
    assert s == 200 and made.get("uploadUrl"), (s, made)
    mid = made["modelId"]
    s, _ = http("PUT", made["uploadUrl"], raw=body, headers={"Content-Type": "application/octet-stream"})
    assert s == 200, s
    s, d = api(ID_TOKEN, "POST", f"/models/{mid}/source", {"engine": "auto"})
    assert s == 200, (s, d)
    models[mid] = title
    return mid


# set-up: a drawing, tags on it and at demo findings
img = [d for _, d in query("images", "projectId", LATER) if d.get("mediumFileUrl") and not d.get("videoId")][0]
# drawings are listed in createdTime order, so it needs one
# a drawing's file is under technical-drawing/ (only those folders are linked for drawings: api/links.ts)
DRAWING_FILE = f"technical-drawing/{DRAWING}.jpg"
s3_put(DRAWING_FILE, s3_get(img["mediumFileUrl"]), "image/jpeg")
put(f"technical-drawing/{DRAWING}", {"assetId": ASSET, "fileUrl": DRAWING_FILE, "fileName": "Turbine layout (e2e).jpg", "title": "Turbine layout (e2e)",
                                     "createdTime": now()})
OLD_ID, OLD = finding(EARLIER, "Corrosion", 3)
NEW_ID, NEW = finding(LATER, "Corrosion", 1)
saved = {fid: doc(f"findings/{fid}").get("manualTagIds", []) for fid in (OLD_ID, NEW_ID)}
m25 = add_model("Survey 2025 (e2e)", EARLIER)
for tid, name, pt, p3 in ((TAG1, "Blade A root (e2e)", {"x": 300, "y": 200}, [1, 0, 0]), (TAG2, "Nacelle hatch (e2e)", {"x": 800, "y": 500}, [0, 1, 0])):
    put(f"asset_tags/{tid}", {"assetId": ASSET, "domain": ORG, "name": name, "nameKey": name.lower(), "kind": "component", "source": "manual",
                              "placements": [{"refType": "drawing", "refId": DRAWING, "labelId": f"{tid}-d", "point": pt},
                                             {"refType": "model", "refId": m25, "labelId": f"{tid}-m", "point3d": p3}]})
for fid in (OLD_ID, NEW_ID):
    masked(f"findings/{fid}", {"manualTagIds": [TAG1]})
ready = wait_for(lambda: all(TAG1 in doc(f"findings/{f}").get("assetTagIds", []) for f in (OLD_ID, NEW_ID))
                 and doc(f"models/{m25}").get("tiling", {}).get("status") == "ready", 90)

with sync_playwright() as p:
    b = p.chromium.launch(args=["--use-gl=swiftshader", "--enable-webgl", "--ignore-gpu-blocklist"])
    page = b.new_page(viewport={"width": 1440, "height": 1100})
    errors = []; page.on("pageerror", lambda e: errors.append(str(e)[:200]))
    console = []; page.on("console", lambda m: console.append(f"{m.type}: {m.text[:200]}") if m.type in ("error", "warning") else None)
    page.on("requestfailed", lambda r: console.append(f"failed: {r.url[:120]} {r.failure}"))
    page.on("response", lambda r: console.append(f"{r.status}: {r.url[:160]} auth={'Authorization' in r.request.headers or 'authorization' in r.request.headers}") if r.status in (401, 403) else None)
    try:
        check(f"set-up: drawing, tags, findings at them, a model from 2025 tiled ({doc(f'models/{m25}').get('tiling', {}).get('status')})", ready)
        browser_sign_in(page, "tester@example.com")

        print("Drawings side by side")
        page.goto(f"{APP}/dashboard/projects/{LATER}/compare?with={EARLIER}&mode=surfaces", wait_until="load")
        try:
            page.wait_for_selector("app-compare-page app-data-map .marker", timeout=30000); page.wait_for_timeout(1500)
        except Exception:
            page.screenshot(path="/out/compare-models-fail.png", full_page=True); print("   console:", console[:8], "errors:", errors[:3]); raise
        cmp = page.locator("app-compare-page")
        sides = cmp.locator(".side")
        colours = [sides.nth(i).locator(".marker[aria-label^='Blade A root (e2e)']").evaluate("e => getComputedStyle(e).backgroundColor") for i in (0, 1)]
        labels = [sides.nth(i).locator(".marker[aria-label^='Blade A root (e2e)']").get_attribute("aria-label") for i in (0, 1)]
        check(f"the drawing on both sides, the tag coloured by each inspection ({labels})", cmp.locator("app-data-map").count() == 2
              and "Severe" in labels[0] and "Minor" in labels[1] and colours[0] != colours[1])
        check("a tag with nothing at it shows as not inspected", "Not inspected" in (sides.nth(0).locator(".marker[aria-label^='Nacelle hatch (e2e)']").get_attribute("aria-label") or ""))
        sides.nth(1).locator(".marker[aria-label^='Blade A root (e2e)']").click(); page.wait_for_timeout(500)
        info = cmp.locator(".taginfo")
        check("choosing it shows both inspections and the change", info.count() == 1 and "Severe" in info.inner_text() and "Minor" in info.inner_text()
              and "Better" in info.inner_text())
        page.screenshot(path="/out/compare-4-drawings.png", full_page=True)
        info.get_by_role("button", name="Compare tag by tag").click(); page.wait_for_timeout(2000)
        check("and opens it tag by tag", "mode=tag" in page.url and f"tag={TAG1}" in page.url)

        print("Photogrammetry")
        page.goto(f"{APP}/dashboard/projects/{LATER}/compare?with={EARLIER}&mode=photo", wait_until="load")
        page.wait_for_selector("app-compare-page .side", timeout=30000); page.wait_for_timeout(2000)
        check("an inspection without a model of its own says how to add one", sides.nth(1).locator(".nophoto").count() == 1
              and sides.nth(0).locator("app-model-3d").count() == 1)
        m26 = add_model("Survey 2026 (e2e)", LATER)
        check("the 2026 model is tiled", wait_for(lambda: doc(f"models/{m26}").get("tiling", {}).get("status") == "ready", 90))
        page.wait_for_function("() => document.querySelectorAll('app-compare-page dd-model-viewer').length === 2", timeout=30000)
        # each model's name (its first line: the asset's baseline also says "Baseline")
        tabs = [[t.split("\n")[0].strip() for t in sides.nth(i).locator(".models button").all_inner_texts()] for i in (0, 1)]
        # the asset's turbine models posed with an inspection's photos are that inspection's too (turbine visits, f037c38)
        visits = {pid: [] for pid in (EARLIER, LATER)}
        for _, m in db.where("models", "assetId", ASSET):
            pid = str((m.get("cameras") or {}).get("dataSet") or "").split("/")[1:2]
            if m.get("kind") == "turbine" and not m.get("deleted") and pid and pid[0] in visits:
                visits[pid[0]].append(m.get("title"))
        own = lambda tab, title, pid: sorted(tab) == sorted([t for t in tab if title in t] + visits[pid]) and sum(title in t for t in tab) == 1
        check(f"each side shows only its inspection's models ({tabs}; turbine models posed with its photos: {visits})",
              own(tabs[0], "Survey 2025", EARLIER) and own(tabs[1], "Survey 2026", LATER))
        page.wait_for_function("() => Array.from(document.querySelectorAll('app-compare-page dd-model-viewer')).every(v => v.getView && v.getView())", timeout=30000)
        page.wait_for_timeout(1500)
        canvas = sides.nth(0).locator("dd-model-viewer canvas")
        box = canvas.bounding_box()
        page.mouse.move(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2); page.mouse.down()
        page.mouse.move(box["x"] + box["width"] / 2 + 120, box["y"] + box["height"] / 2 + 30, steps=8); page.mouse.up()
        page.wait_for_timeout(1500)
        views = page.evaluate("() => Array.from(document.querySelectorAll('app-compare-page dd-model-viewer')).map(v => v.getView())")
        same = all(abs(a - b) < 1e-3 for a, b in zip(views[0]["position"] + views[0]["target"], views[1]["position"] + views[1]["target"]))
        check("turning one turns the other", same)
        page.screenshot(path="/out/compare-5-photogrammetry.png", full_page=True)
        cmp.locator("label", has_text="Move together").locator("input").uncheck(); page.wait_for_timeout(1500)   # the camera glides on a little after a drag
        before = page.evaluate("() => document.querySelectorAll('app-compare-page dd-model-viewer')[1].getView()")
        page.mouse.move(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2); page.mouse.down()
        page.mouse.move(box["x"] + box["width"] / 2 - 150, box["y"] + box["height"] / 2, steps=8); page.mouse.up(); page.wait_for_timeout(1200)
        after = page.evaluate("() => document.querySelectorAll('app-compare-page dd-model-viewer')[1].getView()")
        check("not when unlocked", all(abs(a - b) < 1e-6 for a, b in zip(before["position"], after["position"])))
        check("no errors", not errors)
    except Exception:
        page.screenshot(path="/out/compare-models-failed.png", full_page=True)
        print("console:", "\n  ".join(console[-15:]))
        raise
    finally:
        print("errors:", errors[:5])
        b.close()
        for fid, tags in saved.items():
            masked(f"findings/{fid}", {"manualTagIds": tags})
        for tid in (TAG1, TAG2):
            db.delete("asset_tags", tid)
        time.sleep(2)
        for mid in models:
            st = api(ID_TOKEN, "DELETE", f"/asset-items/model/{mid}")
            if st[0] >= 300:
                print("could not delete model", mid, st)
        db.delete("technical-drawing", DRAWING)
        s3_delete_prefix(DRAWING_FILE)
        time.sleep(3)
        for p_ in (LATER, EARLIER):
            for id, d in query("audit", "projectId", p_):
                if "e2e" in json.dumps(d) or any(f in json.dumps(d) for f in (OLD_ID, NEW_ID)) and "Tags" in json.dumps(d):
                    db.delete("audit", id)

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if results and all(results) else "FAIL")
