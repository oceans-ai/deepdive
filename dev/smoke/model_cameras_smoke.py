"""The cameras of a 3D model built elsewhere (step C4b: functions/src/api/model-cameras.ts, work kind import-cameras,
services/photogrammetry/camera_import.py), end to end on the dev stack, with public data only: OpenDroneMap's
Brighton beach flight (BSD-2-Clause, 18 photos) as a made-up inspection's data set, and a model built from it earlier
by our own photogrammetry (dev/bakeoff, ~/bakeoff-data/photogrammetry/runs/odm-brighton) uploaded as if it came from
another program: its mesh zipped with a Pix4D-style offset.xyz, and its cameras written as a Pix4D OPF project.

  - refused: a model built here (it has its cameras), someone who can't change the asset, photos of another asset;
  - read: the OPF uploaded with the data set chosen: 18 of 18 photos matched, put in the model's frame with its
    offset.xyz, the cameras where the build had them; cameras.json opens;
  - the same OPF with its shift moved 3 km (a camera file of another place): read, but said not to be over the model;
  - a zip with no camera file: failed, with what to upload instead;
  - the asset's Models & drawings: the cameras line (software, photos matched, lined up) and Add its camera file.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \\
      -v $HOME/bakeoff-data/photogrammetry/drone_dataset_brighton_beach/drone_dataset_brighton_beach-master/images:/samples:ro \\
      -v $HOME/bakeoff-data/photogrammetry/runs/odm-brighton:/odm:ro \\
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 requests boto3 'psycopg[binary]==3.2.3' && python /smoke/model_cameras_smoke.py"
"""
import io, json, math, os, sys, time, zipfile
sys.path.insert(0, "/smoke")
import psycopg, requests
from playwright.sync_api import sync_playwright
from stack import PEOPLE, api, ensure_person, open_signed_in, remove_person, s3_delete_prefix, s3_put, sign_in
from model_cameras_smoke_lib import opf_zip, rodrigues

PG = "postgresql://deepdive:local-dev-password@localhost:5434/deepdive"
RUN = f"mc{int(time.time()) % 100000}"
A = PEOPLE["tester@example.com"]
ASSET, OTHER, P, Q = f"{RUN}-beach", f"{RUN}-other", f"{RUN}-p1", f"{RUN}-q1"
SET, ELSEWHERE = f"projects/{P}/folders/{RUN}-set", f"projects/{Q}/folders/{RUN}-set"
OUTSIDER = f"mc-outsider-{RUN}@example.com"
APP = "http://localhost:4200"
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


def upload_cameras(tok, model_id, data, name, **body):
    s, d = api(tok, "POST", f"/models/{model_id}/cameras", {"fileName": name, "size": len(data), **body})
    if s != 200: return s, d
    r = requests.put(d["uploadUrl"], data=data, headers={"Content-Type": "application/octet-stream"}, timeout=120)
    if r.status_code >= 300: return r.status_code, {"message": r.text[:200]}
    return api(tok, "POST", f"/models/{model_id}/cameras/stored", {})


def cameras_done(model_id, secs=180):
    return wait(lambda: (lambda c: c if c.get("status") in ("ready", "failed") else None)((get("models", model_id) or {}).get("cameras") or {}), secs, 2) or {}


models = []
try:
    rec = max(json.load(open("/odm/opensfm/reconstruction.json")), key=lambda r: len(r["shots"]))
    for aid, name in ((ASSET, "Made-up beach park"), (OTHER, "Made-up other site")):
        put("assets", aid, {"assetName": f"{name} {RUN}", "domain": "example.com", "ownerOrg": "example.com", "siteId": "demo-site-1",
                            "assetClass": "wind-turbine", "users": [A], "createdBy": A, "deleted": False})
    for pid, aid in ((P, ASSET), (Q, OTHER)):
        put("projects", pid, {"name": f"Made-up survey {RUN}", "domain": "example.com", "ownerOrg": "example.com", "assetId": aid, "inspectionDate": "2026-11-16",
                              "deleted": False, "methods": ["visual"], "projectType": "visual", "people": {A: {"role": "owner", "readonly": False}}})
    put("datasets", SET, {"projectId": P, "name": "Brighton flight", "dataType": "rgb"})
    put("datasets", ELSEWHERE, {"projectId": Q, "name": "Other flight", "dataType": "rgb"})
    photos = sorted(f for f in os.listdir("/samples") if f.lower().endswith(".jpg"))
    for i, f in enumerate(photos):
        key = f"images/projects/{RUN}/{f}"
        s3_put(key, open(f"/samples/{f}", "rb").read(), "image/jpeg")
        put("images", f"{RUN}-i{i}", {"projectId": P, "assetId": ASSET, "domain": "example.com", "folderPath": SET, "fileUrl": key, "fileName": f,
                                      "type": "image/jpeg", "deleted": False})
    # the mesh "from elsewhere": the build's textured mesh, zipped with Pix4D's offset.xyz
    mz = io.BytesIO()
    with zipfile.ZipFile(mz, "w", zipfile.ZIP_DEFLATED) as z:
        for f in sorted(os.listdir("/odm/odm_texturing")):
            if f.startswith("odm_textured_model_geo") and f.endswith((".obj", ".mtl", ".png")):
                z.write(f"/odm/odm_texturing/{f}", f"mesh/{f}")
        z.writestr("mesh/offset.xyz", "576705.000 5188170.000 0.000\n")
    M = f"{RUN}-model"
    src = f"models-source/{M}/mesh.zip"
    s3_put(src, mz.getvalue(), "application/zip")
    put("models", M, {"assetId": ASSET, "type": "3D", "pipeline": "v2", "title": f"Beach park (Pix4D) {RUN}", "projectId": P, "createdBy": A,
                      "source": {"path": src, "fileName": "mesh.zip", "sizeMB": round(len(mz.getvalue()) / 1048576, 1)}, "tiling": {"status": "uploaded"}})
    models.append(M)
    B = f"{RUN}-built"
    put("models", B, {"assetId": ASSET, "type": "3D", "pipeline": "v2", "title": "Built here", "projectId": P, "createdBy": A,
                      "reconstruction": {"status": "ready"}, "tiling": {"status": "failed"}})
    models.append(B)
    print(f"Set up: {len(photos)} photos, a model of {round(len(mz.getvalue()) / 1048576)} MB with its offset.xyz")
    tok = sign_in("tester@example.com")
    s, d = api(tok, "POST", f"/models/{M}/tiling", {"engine": "auto"})
    check(f"the model's tiling started ({s})", s == 200)

    print("Refused")
    s, d = api(tok, "POST", f"/models/{B}/cameras", {"fileName": "x.zip", "size": 10})
    check(f"a model built here ({s}: {d.get('message')})", s == 400 and "built here" in str(d.get("message")))
    s, d = api(tok, "POST", f"/models/{M}/cameras", {"fileName": "x.zip", "size": 10, "dataSet": ELSEWHERE})
    check(f"photos of another asset ({s}: {d.get('message')})", s == 400 and "this asset" in str(d.get("message")))
    ensure_person(OUTSIDER)
    s, d = api(sign_in(OUTSIDER, "made-up-pass-1"), "POST", f"/models/{M}/cameras", {"fileName": "x.zip", "size": 10})
    check(f"someone who can't change the asset ({s})", s in (403, 404))
    s, d = api(tok, "POST", f"/models/{M}/cameras/stored", {})
    check(f"stored before any upload ({s})", s == 400)

    print("A Pix4D OPF of the same flight")
    data, raw = opf_zip(rec, [576705.0, 5188170.0, 0.0])
    s, d = upload_cameras(tok, M, data, "opf.zip", dataSet=SET, software="Pix4D")
    check(f"uploaded and queued ({s}: {d})", s == 200 and d.get("taskId"))
    c = cameras_done(M)
    sm = c.get("summary") or {}
    al = sm.get("alignment") or {}
    check(f"read: {c.get('status')} {c.get('error') or ''}, {sm.get('software')} {sm.get('format')}", c.get("status") == "ready" and sm.get("software") == "Pix4D" and sm.get("format") == "opf")
    check(f"{sm.get('matched')} of {sm.get('photos')} photos in {c.get('dataSetName')} matched", sm.get("matched") == len(photos) == sm.get("photos") and c.get("count") == len(photos))
    check(f"lined up with the model: {al.get('how')}", al.get("lined") is True and "offset.xyz" in str(al.get("how")) and not al.get("assumed"))
    check(f"frame {c.get('frame')}", c.get("frame", {}).get("crs") == "EPSG:32615" and c["frame"].get("offset") == [576705.0, 5188170.0, 0.0])
    s, link = api(tok, "GET", f"/models/{M}/cameras/file")
    cams = requests.get(link.get("url"), timeout=60).json() if s == 200 else {}
    by = {x["image"]: x for x in cams.get("cameras") or []}
    name0 = sorted(rec["shots"])[0]
    R = rodrigues(rec["shots"][name0]["rotation"]); t = rec["shots"][name0]["translation"]
    C = [-(R[0][k] * t[0] + R[1][k] * t[1] + R[2][k] * t[2]) for k in range(3)]
    got = (by.get(name0) or {}).get("position") or [1e9] * 3
    rot = (by.get(name0) or {}).get("rotation") or [[0] * 3] * 3
    dp = math.dist(got, C)
    dr = max(abs(rot[i][j] - R[i][j]) for i in range(3) for j in range(3))
    check(f"cameras.json opens: {name0} where the build had it ({dp * 1000:.1f} mm, rotation within {dr:.1e})", s == 200 and cams.get("version") == 1 and dp < 0.01 and dr < 1e-6)

    print("The same cameras with their shift moved 3 km (another place)")
    data2, _ = opf_zip(rec, [579705.0, 5188170.0, 0.0])
    # the positions stay as written: the shift says they are 3 km east of the model
    z = zipfile.ZipFile(io.BytesIO(data2)); files = {n: z.read(n) for n in z.namelist()}
    cal = json.loads(files["opf/calibrated_cameras.json"])
    for cam, r0 in zip(cal["cameras"], raw):
        cam["position"] = r0["position"]
    files["opf/calibrated_cameras.json"] = json.dumps(cal).encode()
    b = io.BytesIO()
    with zipfile.ZipFile(b, "w") as z2:
        for n, v in files.items(): z2.writestr(n, v)
    s, d = upload_cameras(tok, M, b.getvalue(), "elsewhere.zip", dataSet=SET)
    check(f"a replacement queued straight after the last one ({s}: {d})", s == 200 and d.get("taskId"))
    c = cameras_done(M)
    al = (c.get("summary") or {}).get("alignment") or {}
    check(f"read ({c.get('status')}) but not over the model: {al.get('how')}", c.get("status") == "ready" and al.get("lined") is False and "not over the model" in str(al.get("how")))

    print("A zip with no camera file")
    nz = io.BytesIO()
    with zipfile.ZipFile(nz, "w") as z:
        z.writestr("readme.txt", "made-up")
    s, d = upload_cameras(tok, M, nz.getvalue(), "nothing.zip")
    c = cameras_done(M)
    check(f"failed with what to upload ({c.get('status')}: {c.get('error')})", c.get("status") == "failed" and "OPF" in str(c.get("error")))

    print("Back to the right file, then in the app")
    s, d = upload_cameras(tok, M, data, "opf.zip", dataSet=SET, software="Pix4D")
    c = cameras_done(M)
    check(f"read again ({c.get('status')})", c.get("status") == "ready")
    with sync_playwright() as p:
        br = p.chromium.launch()
        ctx, page, errors = open_signed_in(br, "tester@example.com", wait_ms=2000, viewport={"width": 1400, "height": 900})
        page.goto(f"{APP}/dashboard/assets/{ASSET}/models", wait_until="load")
        three = page.locator("button", has_text="3D model").first
        wait(lambda: three.count() == 1, 30, 1)
        three.click()
        tab = page.locator("button[role=tab]", has_text=f"Beach park (Pix4D) {RUN}")
        wait(lambda: tab.count() >= 1, 30, 1)
        tab.first.click()
        wait(lambda: page.locator("[data-part=model-cameras]").count() == 1, 30, 1)
        line = page.locator("[data-part=model-cameras]")
        txt = line.inner_text() if line.count() else ""
        check(f"the cameras line: {txt.strip()[:160]!r}", "Cameras from Pix4D" in txt and f"{len(photos)} of {len(photos)} photos" in txt and "lined up with the model" in txt)
        check("Cameras (JSON) and Replace the camera file offered", line.locator("[data-file=cameras]").count() == 1 and "Replace the camera file" in txt)
        page.locator("[data-part=add-cameras]").click()
        page.wait_for_timeout(1500)
        check("the camera form: file, built in, photos of the inspection", page.locator("[data-part=camera-file]").count() == 1 and page.locator("[data-part=camera-photos] option", has_text="Brighton flight").count() == 1)
        page.screenshot(path="/out/model-cameras.png", full_page=True)
        check(f"no page errors ({errors[:2]})", not errors)
        br.close()
finally:
    for m in models:
        s3_delete_prefix(f"models-source/{m}/")
        db.execute("delete from records where kind = 'models' and id = %s", (m,))
    s3_delete_prefix(f"images/projects/{RUN}/")
    db.execute("delete from records where kind = 'images' and id like %s", (f"{RUN}-%",))
    db.execute("delete from records where kind = 'datasets' and id in (%s, %s)", (SET, ELSEWHERE))
    db.execute("delete from records where kind in ('projects', 'assets') and id like %s", (f"{RUN}-%",))
    db.execute("delete from records where kind = 'work' and data->>'subject' like %s", (f"models/{RUN}-%",))
    remove_person(OUTSIDER)

print(f"\n{sum(results)}/{len(results)} checks passed")
sys.exit(0 if all(results) else 1)
