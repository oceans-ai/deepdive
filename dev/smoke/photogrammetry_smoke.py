"""3D models built from an inspection's photos (the plan's step C: functions/src/api/reconstructions.ts, work kind
reconstruct, services/photogrammetry with OpenDroneMap), end to end on the dev stack, with a public sample data set
(OpenDroneMap's Brighton beach flight, BSD-2-Clause, 18 photos) as a made-up inspection's data set:

  - checked before a build: the sample flight suitable, made-up plain photos not (better pictures advised, Build anyway);
  - refused: a data set of fewer than 5 photos, an X-ray data set (thermal ones build: their twins place them), someone who can't change the inspection;
  - built (Fast, mapping flight): queued, the service's steps reported as it goes, ready with its quality (photos
    placed, reprojection error, ground sample distance, area), its cameras (cameras.json version 1: one per placed
    photo, in the mesh's frame, a UTM CRS, lenses in pixels) and files (quality report, orthophoto); then tiled like an uploaded model;
  - the asset's Models & drawings: the model in the viewer, with its quality line and its files;
  - Review: the data set's menu offers Build a 3D model, with the choices and a time estimate;
  - a second build taken back by the queue mid-build (a platform restart): run again, it waits on the same job;
  - then cancelled while running: the service stops and the model says so.

The sample photos are read from ~/bakeoff-data (mounted at /samples), never kept in the repository. Made-up records;
removes them and their files.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \
      -v $HOME/bakeoff-data/photogrammetry/drone_dataset_brighton_beach/drone_dataset_brighton_beach-master/images:/samples:ro \
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 requests boto3 pillow 'psycopg[binary]==3.2.3' && python /smoke/photogrammetry_smoke.py"
"""
import json, os, sys, time
sys.path.insert(0, "/smoke")
import psycopg, requests
from playwright.sync_api import sync_playwright
from stack import PEOPLE, api, ensure_person, open_signed_in, remove_person, s3_delete_prefix, s3_put, sign_in

PG = "postgresql://deepdive:local-dev-password@localhost:5434/deepdive"
RUN = f"pg{int(time.time()) % 100000}"
A = PEOPLE["tester@example.com"]
ASSET, P = f"{RUN}-tur", f"{RUN}-p1"
SET, FEW, HOT = f"projects/{P}/folders/{RUN}-set", f"projects/{P}/folders/{RUN}-few", f"projects/{P}/folders/{RUN}-hot"
PLAIN = f"projects/{P}/folders/{RUN}-plain"
OUTSIDER = f"pg-outsider-{RUN}@example.com"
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


models = []
try:
    put("assets", ASSET, {"assetName": f"Made-up turbine {RUN}", "domain": "example.com", "ownerOrg": "example.com", "siteId": "demo-site-1",
                          "assetClass": "wind-turbine", "users": [A], "createdBy": A, "deleted": False})
    put("projects", P, {"name": f"Made-up survey {RUN}", "domain": "example.com", "ownerOrg": "example.com", "assetId": ASSET, "inspectionDate": "2026-11-13",
                        "deleted": False, "methods": ["visual"], "projectType": "visual", "people": {A: {"role": "owner", "readonly": False}}})
    for path, name, typ in ((SET, "Brighton flight", "rgb"), (FEW, "Three photos", "rgb"), (HOT, "X-ray plates", "xray"), (PLAIN, "Plain photos", "rgb")):
        put("datasets", path, {"projectId": P, "name": name, "dataType": typ})
    photos = sorted(f for f in os.listdir("/samples") if f.lower().endswith(".jpg"))
    for i, f in enumerate(photos):
        key = f"images/projects/{RUN}/{f}"
        s3_put(key, open(f"/samples/{f}", "rb").read(), "image/jpeg")
        put("images", f"{RUN}-i{i}", {"projectId": P, "assetId": ASSET, "domain": "example.com", "folderPath": SET, "fileUrl": key, "fileName": f,
                                      "type": "image/jpeg", "deleted": False})
        if i < 3:
            put("images", f"{RUN}-few{i}", {"projectId": P, "assetId": ASSET, "domain": "example.com", "folderPath": FEW, "fileUrl": key, "fileName": f,
                                            "type": "image/jpeg", "deleted": False})
            put("images", f"{RUN}-hot{i}", {"projectId": P, "assetId": ASSET, "domain": "example.com", "folderPath": HOT, "fileUrl": key, "fileName": f,
                                            "type": "image/jpeg", "deleted": False})
    # made-up plain photos: smooth grey, like white paint against an overcast sky
    import io as _io
    from PIL import Image, ImageFilter
    for i in range(8):
        im = Image.linear_gradient("L").rotate(i * 20).resize((1280, 720)).filter(ImageFilter.GaussianBlur(8)).convert("RGB")
        buf = _io.BytesIO(); im.save(buf, "JPEG", quality=90)
        key = f"images/projects/{RUN}/plain_{i:02d}.jpg"
        s3_put(key, buf.getvalue(), "image/jpeg")
        put("images", f"{RUN}-plain{i}", {"projectId": P, "assetId": ASSET, "domain": "example.com", "folderPath": PLAIN, "fileUrl": key,
                                          "fileName": f"plain_{i:02d}.jpg", "type": "image/jpeg", "deleted": False})
    print(f"Set up: {len(photos)} sample photos")
    tok = sign_in("tester@example.com")

    print("Refused")
    s, d = api(tok, "POST", f"/inspections/{P}/reconstructions", {"dataSet": FEW})
    check(f"fewer than 5 photos ({s}: {d.get('message')})", s == 400 and "5 photos" in str(d.get("message")))
    s, d = api(tok, "POST", f"/inspections/{P}/reconstructions", {"dataSet": HOT})
    check(f"an X-ray data set ({s}: {d.get('message')})", s == 400 and "visual or thermal photos" in str(d.get("message")))
    ensure_person(OUTSIDER)
    s, d = api(sign_in(OUTSIDER, "made-up-pass-1"), "POST", f"/inspections/{P}/reconstructions", {"dataSet": SET})
    check(f"someone who can't change the inspection ({s})", s in (403, 404))

    print("Checked before a build")
    s, d = api(tok, "POST", f"/inspections/{P}/reconstructions/assess", {"dataSet": SET})
    check(f"the sample flight: suitable ({s}: {d.get('verdict')}, {d.get('photosLookedAt')} looked at, {d.get('features')} features, {d.get('shared')} shared)",
          s == 200 and d.get("verdict") == "good" and d.get("photos") == len(photos) and not d.get("reasons"))
    s, d = api(tok, "POST", f"/inspections/{P}/reconstructions/assess", {"dataSet": PLAIN})
    check(f"plain photos: a decent model unlikely ({s}: {d.get('verdict')}, {d.get('reasons')})", s == 200 and d.get("verdict") == "poor" and "plain" in (d.get("reasons") or []))
    s, d = api(tok, "POST", f"/inspections/{P}/reconstructions/assess", {"dataSet": FEW})
    check(f"…and refused like a build for too few photos ({s})", s == 400)

    print("Built")
    s, d = api(tok, "POST", f"/inspections/{P}/reconstructions", {"dataSet": SET, "preset": "fast", "capture": "nadir"})
    check(f"queued ({s}: {d})", s == 200 and d.get("modelId") and d.get("taskId"))
    M = d.get("modelId"); models.append(M)
    m = get("models", M) or {}
    check("the model's record: from the inspection, waiting to be built, 18 photos",
          m.get("projectId") == P and m.get("reconstruction", {}).get("status") in ("queued", "processing") and m["reconstruction"].get("imageCount") == len(photos))
    check(f"…shown upright: the mesh's z up, -y in its tiles ({m.get('upAxis')})", m.get("upAxis") == "-y")
    steps, started = set(), time.time()

    def built():
        r = (get("models", M) or {}).get("reconstruction") or {}
        if r.get("step"): steps.add(r["step"])
        return r if r.get("status") in ("ready", "failed") else None
    r = wait(built, 40 * 60, 5) or {}
    print(f"  (built in {round(time.time() - started)} s; steps seen: {sorted(steps)})")
    check(f"built ({r.get('status')}: {r.get('error')})", r.get("status") == "ready")
    check(f"its steps reported as it went ({len(steps)} seen)", len(steps) >= 3 and any("cameras" in x.lower() for x in steps))
    q = r.get("quality") or {}
    check(f"quality: {q.get('imagesUsed')} of {q.get('imagesGiven')} photos placed", q.get("imagesGiven") == len(photos) and (q.get("imagesUsed") or 0) >= len(photos) - 2)
    check(f"reprojection error {q.get('reprojectionErrorPx')} px, {q.get('gsdCm')} cm per pixel, {q.get('areaM2')} m²",
          q.get("reprojectionErrorPx") is not None and q["reprojectionErrorPx"] < 3 and (q.get("gsdCm") or 0) > 0 and (q.get("areaM2") or 0) > 1000)
    check(f"its files: {sorted((r.get('files') or {}).keys())}", {"report", "orthophoto"} <= set((r.get("files") or {}).keys()))
    s, link = api(tok, "GET", f"/models/{M}/reconstruction/files/cameras")
    cams = requests.get(link.get("url"), timeout=60).json() if s == 200 else {}
    c0 = (cams.get("cameras") or [{}])[0]
    ln = (cams.get("lenses") or {}).get(c0.get("lens")) or {}
    check(f"its cameras (version {cams.get('version')}): {len(cams.get('cameras') or [])} in the mesh's frame, {cams.get('frame', {}).get('crs')}, lens {ln.get('model')}",
          cams.get("version") == 1 and len(cams.get("cameras") or []) == q.get("imagesUsed") and str(cams.get("frame", {}).get("crs")).startswith("EPSG:326")
          and len(c0.get("rotation") or []) == 3 and len(c0.get("geo") or []) == 3 and ln.get("fx", 0) > 0)
    s, link = api(tok, "GET", f"/models/{M}/reconstruction/files/report")
    check(f"its quality report (PDF) opens ({s})", s == 200 and requests.get(link["url"], timeout=60).content[:4] == b"%PDF")
    t = wait(lambda: (lambda x: x if x.get("status") in ("ready", "failed") else None)((get("models", M) or {}).get("tiling") or {}), 15 * 60, 5) or {}
    check(f"then tiled like an uploaded model ({t.get('status')}, {t.get('engine')}, {t.get('error')})", t.get("status") == "ready")

    print("In the app")
    with sync_playwright() as p:
        b = p.chromium.launch(args=["--use-gl=swiftshader", "--enable-unsafe-swiftshader"])
        ctx, page, errors = open_signed_in(b, "tester@example.com", wait_ms=2000, viewport={"width": 1440, "height": 1000})
        try:
            page.goto(f"{APP}/dashboard/assets/{ASSET}/models", wait_until="load")
            three = page.locator("button", has_text="3D model").first
            wait(lambda: three.count() == 1, 30, 1)
            three.click()
            tab = page.locator("button[role=tab]", has_text=f"Brighton flight")
            wait(lambda: tab.count() >= 1, 30, 1)
            if tab.count():
                tab.first.click()
            qual = page.locator("[data-part=build-quality]")
            check("the model in Models & drawings, with its quality line",
                  wait(lambda: qual.count() == 1 and "photos placed" in qual.inner_text(), 30, 1) and page.locator("dd-model-viewer").count() == 1)
            check("its files offered", qual.locator("[data-file=report]").count() == 1 and qual.locator("[data-file=orthophoto]").count() == 1
                  and qual.locator("[data-file=cameras]").count() == 1)
            page.wait_for_timeout(8000)
            page.screenshot(path="/out/photogrammetry_model.png")
            page.goto(f"{APP}/dashboard/projects/{P}/review", wait_until="load")
            menu = page.locator(f"[aria-label='Data set Brighton flight']")
            wait(lambda: menu.count() == 1, 40, 1)
            menu.click()
            item = page.locator("[data-act=build-model]")
            check("Review: the data set's menu offers Build a 3D model", wait(lambda: item.count() == 1, 10, 0.5))
            item.click()
            form = page.locator("[data-part=build-form]")
            check(f"…with the choices and a time estimate ({form.inner_text()[:120] if form.count() else ''})",
                  wait(lambda: form.count() == 1, 10, 0.5) and "18 photos" in form.inner_text() and "minutes" in form.inner_text()
                  and form.locator("[data-field=capture] option").count() == 2 and form.locator("[data-field=preset] option").count() == 3)
            chk = form.locator("[data-part=build-check]")
            check(f"…the photos checked: suitable ({chk.get_attribute('data-verdict') if chk.count() else None})",
                  wait(lambda: chk.get_attribute("data-verdict") == "good", 60, 1) and "look suitable" in chk.inner_text())
            page.screenshot(path="/out/photogrammetry_build_form.png")
            form.locator("button", has_text="Cancel").click()
            menu2 = page.locator(f"[aria-label='Data set Plain photos']")
            wait(lambda: menu2.count() == 1, 20, 1)
            menu2.click()
            page.locator("[data-act=build-model]").click()
            chk = page.locator("[data-part=build-form] [data-part=build-check]")
            check("…plain photos: better pictures advised, and the button says Build anyway",
                  wait(lambda: chk.get_attribute("data-verdict") == "poor", 60, 1) and "needs better pictures" in chk.inner_text()
                  and "further back" in chk.inner_text() and page.locator("[data-act=build-start]").inner_text().strip() == "Build anyway")
            page.screenshot(path="/out/photogrammetry_build_poor.png")
            check(f"no page errors ({errors[:2]})", not errors)
        finally:
            ctx.close(); b.close()

    print("Cancelled")
    s, d = api(tok, "POST", f"/inspections/{P}/reconstructions", {"dataSet": SET, "preset": "fast", "capture": "structure"})
    M2 = d.get("modelId"); models.append(M2)
    running = wait(lambda: ((get("models", M2) or {}).get("reconstruction") or {}).get("status") == "processing", 5 * 60, 2)
    check("a second build running", running)
    # the platform restarted mid-build (as the queue does with work whose runner has gone): the run starts again
    # and waits on the service's job, rather than sending it a second build; the old run leaves it alone
    T2 = d.get("taskId")
    job1 = ((get("models", M2) or {}).get("reconstruction") or {}).get("jobId")
    db.execute("""update records set data = data || '{"status": "queued", "runner": null, "leaseMs": null}'::jsonb
                  where kind = 'work' and id = %s""", (T2,))
    work = lambda: (db.execute("select data from records where kind = 'work' and id = %s", (T2,)).fetchone() or [{}])[0]
    again = wait(lambda: work().get("status") == "running" and int(work().get("attempts") or 0) >= 2, 120, 2)
    time.sleep(20)                                   # the old run notices it was taken back (its beat) by now
    r1 = (get("models", M2) or {}).get("reconstruction") or {}
    check(f"restarted: run again ({work().get('status')}, try {work().get('attempts')}), the same job waited on "
          f"({r1.get('jobId') == job1}), still building ({r1.get('status')})",
          again and r1.get("jobId") == job1 and r1.get("status") == "processing" and work().get("status") == "running")
    s, _ = api(tok, "POST", f"/tasks/{T2}/cancel")
    r2 = wait(lambda: (lambda x: x if x.get("status") == "failed" else None)((get("models", M2) or {}).get("reconstruction") or {}), 120, 2) or {}
    check(f"cancelled: the model says so ({s}, {r2.get('error')})", s == 200 and "Cancel" in str(r2.get("error")))
finally:
    for m in models:
        if m:
            db.execute("delete from records where kind = 'models' and id = %s", (m,))
            s3_delete_prefix(f"models-source/{m}/"); s3_delete_prefix(f"tilesets/{m}/")
    db.execute("delete from records where kind in ('images', 'datasets', 'projects') and (id like %s or id like %s)", (f"{RUN}%", f"projects/{P}/%"))
    db.execute("delete from records where kind = 'assets' and id = %s", (ASSET,))
    s3_delete_prefix(f"images/projects/{RUN}/")
    remove_person(OUTSIDER)

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
