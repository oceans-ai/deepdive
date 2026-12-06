"""Findings on the 3D model (step C5: functions/src/api/model-findings.ts, services/photogrammetry/findings_place.py),
end to end on the dev stack with public data only: OpenDroneMap's Brighton beach photos (BSD-2-Clause) as a made-up
inspection's data set; our earlier build of them (~/bakeoff-data/photogrammetry/runs/odm-brighton) uploaded as a model
with its cameras as an OPF file (as in model_cameras_smoke.py); findings marked on the photos where points of the mesh
are seen (their true place known), drawn on the photos' 1280 px medium copies as Review does.

  - the camera import places the findings by itself: most land within 10 cm of their true place, in the viewer's
    frame (the Obj2Tiles tiling: x, -z, y);
  - a finding marked afterwards: the model says one is newer; placed again on request, it is there;
  - refused: placing for someone who can't see the asset;
  - Models & drawings: "N findings on the model", the markers in the viewer coloured by severity, a marker's finding
    with Open in Review (to that finding);
  - Review: a placed finding's panel says "On the 3D model"; the link opens Models & drawings on that model with the
    finding shown.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \\
      -v $HOME/bakeoff-data/photogrammetry/drone_dataset_brighton_beach/drone_dataset_brighton_beach-master/images:/samples:ro \\
      -v $HOME/bakeoff-data/photogrammetry/runs/odm-brighton:/odm:ro \\
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 requests boto3 'psycopg[binary]==3.2.3' && python /smoke/model_findings_smoke.py"
"""
import io, json, math, os, random, sys, time, zipfile
sys.path.insert(0, "/smoke")
import psycopg, requests
from playwright.sync_api import sync_playwright
from stack import PEOPLE, api, ensure_person, open_signed_in, remove_person, s3_delete_prefix, s3_put, sign_in
from model_cameras_smoke_lib import opf_zip, rodrigues

PG = "postgresql://deepdive:local-dev-password@localhost:5434/deepdive"
RUN = f"mf{int(time.time()) % 100000}"
A = PEOPLE["tester@example.com"]
ASSET, P = f"{RUN}-beach", f"{RUN}-p1"
SET = f"projects/{P}/folders/{RUN}-set"
OUTSIDER = f"mf-outsider-{RUN}@example.com"
APP = "http://localhost:4200"
MED_W = 1280
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}", flush=True)


db = psycopg.connect(PG, autocommit=True)
put = lambda kind, id, data: db.execute("insert into records (kind, id, data) values (%s, %s, %s) on conflict (kind, id) do update set data = excluded.data",
                                        (kind, id, json.dumps(data)))
get = lambda kind, id: (lambda r: r[0] if r else None)(db.execute("select data from records where kind = %s and id = %s", (kind, id)).fetchone())


def wait(cond, secs, step=2):
    end = time.time() + secs
    while time.time() < end:
        try:
            v = cond()
        except Exception:
            v = None
        if v: return v
        time.sleep(step)
    return None


def project(rec, name, X):
    """Where a point of the build's frame lands on a photo (OpenSfM's brown model), in its pixels; None off it."""
    s = rec["shots"][name]; cam = rec["cameras"][s["camera"]]
    R = rodrigues(s["rotation"]); t = s["translation"]
    p = [sum(R[i][k] * X[k] for k in range(3)) + t[i] for i in range(3)]
    if p[2] <= 0: return None
    x, y = p[0] / p[2], p[1] / p[2]
    r2 = x * x + y * y
    rad = 1 + cam["k1"] * r2 + cam["k2"] * r2 ** 2 + cam["k3"] * r2 ** 3
    xd = x * rad + 2 * cam["p1"] * x * y + cam["p2"] * (r2 + 2 * x * x)
    yd = y * rad + cam["p1"] * (r2 + 2 * y * y) + 2 * cam["p2"] * x * y
    S, w, h = max(cam["width"], cam["height"]), cam["width"], cam["height"]
    u, v = cam["focal_x"] * S * xd + w / 2 + cam["c_x"] * S, cam["focal_y"] * S * yd + h / 2 + cam["c_y"] * S
    return (u, v, w, h) if 100 < u < w - 100 and 100 < v < h - 100 else None


models = []
try:
    rec = max(json.load(open("/odm/opensfm/reconstruction.json")), key=lambda r: len(r["shots"]))
    put("assets", ASSET, {"assetName": f"Made-up beach park {RUN}", "domain": "example.com", "ownerOrg": "example.com", "siteId": "demo-site-1",
                          "assetClass": "wind-turbine", "users": [A], "createdBy": A, "deleted": False})
    put("projects", P, {"name": f"Made-up survey {RUN}", "domain": "example.com", "ownerOrg": "example.com", "assetId": ASSET, "inspectionDate": "2026-11-16",
                        "deleted": False, "methods": ["visual"], "projectType": "visual", "people": {A: {"role": "owner", "readonly": False}}})
    put("datasets", SET, {"projectId": P, "name": "Brighton flight", "dataType": "rgb"})
    photos = sorted(f for f in os.listdir("/samples") if f.lower().endswith(".jpg"))
    img_id = {}
    for i, f in enumerate(photos):
        key = f"images/projects/{RUN}/{f}"
        s3_put(key, open(f"/samples/{f}", "rb").read(), "image/jpeg")
        img_id[f] = f"{RUN}-i{i}"
        put("images", img_id[f], {"projectId": P, "assetId": ASSET, "domain": "example.com", "folderPath": SET, "fileUrl": key, "fileName": f,
                                  "type": "image/jpeg", "deleted": False, "mediumFileSize": {"width": MED_W, "height": 720}, "originalFileSize": {"width": 4000, "height": 2250}})
    # findings where mesh points are seen: on the medium copy, as Review draws them
    verts = []
    with open("/odm/odm_texturing/odm_textured_model_geo.obj") as fh:
        for line in fh:
            if line.startswith("v "):
                verts.append([float(v) for v in line.split()[1:4]])
    random.seed(5)
    truth, n = {}, 0
    for X in random.sample(verts, 400):
        for name in sorted(rec["shots"]):
            pr = project(rec, name, X)
            if pr:
                u, v, w, h = pr; k = MED_W / w
                fid = f"{RUN}-f{n}"
                put("findings", fid, {"projectId": P, "assetId": ASSET, "domain": "example.com", "imageId": img_id[name], "evidenceId": f"{RUN}-e{n}", "kind": "visual",
                                      "defectClass": "Made-up crack", "severity": 1 + n % 3, "status": "open",
                                      "geometry": {"shape": "rectangle", "points": [u * k - 6, v * k - 6, u * k + 6, v * k - 6, u * k + 6, v * k + 6, u * k - 6, v * k + 6]},
                                      "createdAt": {"$time": "2026-11-16T10:00:00Z"}})
                if n == 0:      # the first finding's image as Review lists it (its evidence), for the panel's link
                    put("evidence", f"{RUN}-e0", {"kind": "image", "title": name, "source": {"id": img_id[name], "collection": "images"}, "projectId": P,
                                                  "assetId": ASSET, "domain": "example.com", "fileUrl": f"images/projects/{RUN}/{name}", "folderPath": SET,
                                                  "origin": "upload", "tagIds": [], "parentId": None})
                truth[fid] = X; n += 1
                break
        if n >= 40: break
    print(f"Set up: {len(photos)} photos, {n} findings at known mesh points")
    # the model (mesh + offset.xyz) and its cameras (OPF), uploaded as in model_cameras_smoke.py
    mz = io.BytesIO()
    with zipfile.ZipFile(mz, "w", zipfile.ZIP_DEFLATED) as z:
        for f in sorted(os.listdir("/odm/odm_texturing")):
            if f.startswith("odm_textured_model_geo") and f.endswith((".obj", ".mtl", ".png")):
                z.write(f"/odm/odm_texturing/{f}", f"mesh/{f}")
        z.writestr("mesh/offset.xyz", "576705.000 5188170.000 0.000\n")
    M = f"{RUN}-model"
    src = f"models-source/{M}/mesh.zip"
    s3_put(src, mz.getvalue(), "application/zip")
    put("models", M, {"assetId": ASSET, "type": "3D", "pipeline": "v2", "title": f"Beach park (Pix4D) {RUN}", "projectId": P, "createdBy": A, "upAxis": "+z",
                      "source": {"path": src, "fileName": "mesh.zip", "sizeMB": round(len(mz.getvalue()) / 1048576, 1)}, "tiling": {"status": "uploaded"}})
    models.append(M)
    tok = sign_in("tester@example.com")
    api(tok, "POST", f"/models/{M}/tiling", {"engine": "obj2tiles"})
    data, _ = opf_zip(rec, [576705.0, 5188170.0, 0.0])
    s, d = api(tok, "POST", f"/models/{M}/cameras", {"fileName": "opf.zip", "size": len(data), "dataSet": SET, "software": "Pix4D"})
    requests.put(d["uploadUrl"], data=data, headers={"Content-Type": "application/octet-stream"}, timeout=120)
    api(tok, "POST", f"/models/{M}/cameras/stored", {})

    print("Placed by itself after the camera import")
    f3 = wait(lambda: (lambda x: x if x.get("status") in ("ready", "failed") else None)((get("models", M) or {}).get("findings3d") or {}), 300) or {}
    check(f"placed: {f3.get('status')} {f3.get('error') or ''}, {f3.get('placed')} placed, {f3.get('notPlaced')} not", f3.get("status") == "ready" and (f3.get("placed") or 0) >= n * 0.9)
    # F4a part 2e: where the model is in each photo, for AI to look only there (a mesh: the model as a whole)
    rg = wait(lambda: (lambda x: x if x.get("status") in ("ready", "failed") else None)((get("models", M) or {}).get("regions3d") or {}), 600) or {}
    check(f"the model seen from its photos ({rg.get('status')} {rg.get('error') or ''}: {rg.get('inView')} of {rg.get('images')} show it)",
          rg.get("status") == "ready" and (rg.get("images") or 0) >= 10 and (rg.get("inView") or 0) >= 0.9 * rg.get("images"))
    t = wait(lambda: (lambda x: x if x.get("status") in ("ready", "failed") else None)((get("models", M) or {}).get("tiling") or {}), 900, 5) or {}
    check(f"tiled ({t.get('status')}, {t.get('engine')})", t.get("status") == "ready" and t.get("engine") == "obj2tiles")
    s, r = api(tok, "GET", f"/models/{M}/findings")
    placed = r.get("placed") or []
    d = sorted(math.dist(p["point"], [truth[p["id"]][0], -truth[p["id"]][2], truth[p["id"]][1]]) for p in placed)
    within = sum(x < 0.10 for x in d) / max(1, len(d))
    check(f"in the viewer's frame: median {d[len(d) // 2] if d else None:.3f} m from the true place, {within:.0%} within 10 cm ({s})",
          s == 200 and r.get("supported") and len(placed) >= n * 0.9 and within >= 0.8)
    outlined = sum(len(p.get("polygon") or []) >= 3 for p in placed)
    check(f"each with its class and severity; {outlined} of {len(placed)} with their outline (corners off the mesh: a point)",
          all(p.get("defectClass") == "Made-up crack" and p.get("severity") in (1, 2, 3) for p in placed) and outlined >= len(placed) * 0.8)

    print("A finding marked afterwards")
    X = truth[f"{RUN}-f0"]; first = placed[0]
    fdoc = dict(get("findings", f"{RUN}-f0")); fdoc["createdAt"] = {"$time": "2026-11-16T23:00:00Z"}; fdoc["updatedAt"] = {"$time": "2099-01-01T00:00:00Z"}
    put("findings", f"{RUN}-late", fdoc)
    s, r = api(tok, "GET", f"/models/{M}/findings")
    check(f"the model says {r.get('newer')} newer", r.get("newer", 0) >= 1)
    s, d = api(tok, "POST", f"/models/{M}/findings/place")
    check(f"placed again on request ({s})", s == 200 and d.get("taskId"))
    wait(lambda: (get("models", M) or {}).get("findings3d", {}).get("status") == "ready" and (get("models", M) or {}).get("findings3d", {}).get("taskId") == d.get("taskId"), 180)
    s, r = api(tok, "GET", f"/models/{M}/findings")
    check(f"it is there ({len(r.get('placed') or [])} placed)", any(p["id"] == f"{RUN}-late" for p in r.get("placed") or []))
    ensure_person(OUTSIDER)
    s, _ = api(sign_in(OUTSIDER, "made-up-pass-1"), "POST", f"/models/{M}/findings/place")
    check(f"refused to someone who can't see the asset ({s})", s in (403, 404))
    s, _ = api(sign_in(OUTSIDER, "made-up-pass-1"), "GET", f"/models/{M}/findings")
    check(f"nor see them ({s})", s in (403, 404))

    print("In Models & drawings")
    with sync_playwright() as p:
        b = p.chromium.launch(args=["--use-gl=swiftshader", "--enable-unsafe-swiftshader"])
        ctx, page, errors = open_signed_in(b, "tester@example.com", wait_ms=2000, viewport={"width": 1440, "height": 1000})
        page.goto(f"{APP}/dashboard/assets/{ASSET}/models", wait_until="load")
        three = page.locator("button", has_text="3D model").first
        wait(lambda: three.count() == 1, 30, 1)
        three.click()
        tab = page.locator("button[role=tab]", has_text=f"Beach park (Pix4D) {RUN}")
        wait(lambda: tab.count() >= 1, 30, 1)
        tab.first.click()
        line = page.locator("[data-part=model-findings]")
        wait(lambda: line.count() == 1 and "findings on the model" in line.inner_text(), 40, 1)
        check(f"the line: {line.inner_text()[:80]!r}" if line.count() else "the line", line.count() == 1 and f"{len(r.get('placed'))} findings on the model" in line.inner_text())
        wait(lambda: page.evaluate("() => (document.querySelector('dd-model-viewer')?.markers || []).filter(m => m.id.startsWith('finding:')).length") > 0, 40, 1)
        page.wait_for_timeout(8000)
        mk = page.evaluate("() => (document.querySelector('dd-model-viewer')?.markers || []).filter(m => m.id.startsWith('finding:')).map(m => m.colour)")
        check(f"{len(mk)} markers in the viewer, coloured by severity ({sorted(set(mk))})", len(mk) == len(r.get("placed")) and len(set(mk)) == 3)
        page.screenshot(path="/out/model-findings.png")
        page.evaluate("() => { const v = document.querySelector('dd-model-viewer'); const i = v.markers.findIndex(m => m.id.startsWith('finding:')); v.markerEls[i].click(); }")
        pk = page.locator("[data-part=picked-finding]")
        check("a marker's finding shown", wait(lambda: pk.count() == 1 and "Made-up crack" in pk.inner_text(), 10, 0.5))
        pk.locator("[data-part=open-finding]").click()
        check(f"Open in Review goes to it ({page.url.split('/dashboard/')[-1][:80]})", wait(lambda: f"/projects/{P}/review" in page.url and "finding=" in page.url, 15, 0.5))
        print("From Review")
        s, om = api(tok, "GET", f"/inspections/{P}/findings-on-models")
        check(f"the inspection's findings on models ({s}): {len(om.get('onModels', {}))} findings", s == 200 and om.get("onModels", {}).get(f"{RUN}-f0") == [{"modelId": M, "title": f"Beach park (Pix4D) {RUN}"}])
        page.goto(f"{APP}/dashboard/projects/{P}/review?item={RUN}-e0&finding={RUN}-f0", wait_until="load")
        link = page.locator("[data-part=open-on-model]")
        check("the finding's panel: On the 3D model", wait(lambda: link.count() == 1, 40, 1))
        if link.count():
            link.click()
            pk = page.locator("[data-part=picked-finding]")
            check(f"Models & drawings on that model, the finding shown ({page.url.split('/dashboard/')[-1][:70]})",
                  wait(lambda: f"model={M}" in page.url and pk.count() == 1 and "Made-up crack" in pk.inner_text(), 60, 1))
            sel = page.evaluate("() => document.querySelector('dd-model-viewer')?.selectedId")
            check(f"its marker selected ({sel})", sel == f"finding:{RUN}-f0")
            page.wait_for_timeout(3000)
            page.screenshot(path="/out/finding-on-model.png")
        check(f"no page errors ({errors[:2]})", not errors)
        b.close()
finally:
    for m in models:
        s3_delete_prefix(f"models-source/{m}/")
        db.execute("delete from records where kind = 'models' and id = %s", (m,))
    s3_delete_prefix(f"images/projects/{RUN}/")
    for kind in ("images", "findings", "evidence"):
        db.execute("delete from records where kind = %s and id like %s", (kind, f"{RUN}-%"))
    db.execute("delete from records where kind = 'datasets' and id = %s", (SET,))
    db.execute("delete from records where kind in ('projects', 'assets') and id like %s", (f"{RUN}-%",))
    remove_person(OUTSIDER)

print(f"\n{sum(results)}/{len(results)} checks passed")
sys.exit(0 if all(results) else 1)
