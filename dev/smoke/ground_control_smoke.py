"""Ground control for a 3D model built here (step C4c: functions/src/ground-control.ts, api/reconstructions.ts,
services/photogrammetry), end to end on the dev stack with public data only: OpenDroneMap's Sheffield cross flight
(Unlicense, 172 photos, 5 surveyed points marked on 25 photos: its gcp_file.txt) as a made-up inspection's data set.

  - refused before queuing, with why: a gcp_list.txt without its coordinate system line, a table with no coordinate
    system, fewer than 3 points on 2 photos each, marks on no photo of the data set;
  - a table (CSV, EPSG code given) read: 5 points, 25 marks; queued, then cancelled;
  - built with the gcp_file.txt (Fast): ready, the ground control's error on the model (ODM's), the model in UTM 17N
    as the points are, the model's line in Models & drawings says the points.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \\
      -v $HOME/bakeoff-data/photogrammetry/drone_dataset_sheffield_cross/drone_dataset_sheffield_cross-master:/samples:ro \\
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 requests boto3 'psycopg[binary]==3.2.3' && python /smoke/ground_control_smoke.py"
"""
import json, os, sys, time
sys.path.insert(0, "/smoke")
import psycopg
from playwright.sync_api import sync_playwright
from stack import PEOPLE, api, open_signed_in, s3_delete_prefix, s3_put, sign_in

PG = "postgresql://deepdive:local-dev-password@localhost:5434/deepdive"
RUN = f"gc{int(time.time()) % 100000}"
A = PEOPLE["tester@example.com"]
ASSET, P = f"{RUN}-cross", f"{RUN}-p1"
SET = f"projects/{P}/folders/{RUN}-set"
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
    gcp = open("/samples/gcp_file.txt").read()
    lines = [l for l in gcp.splitlines() if l.strip()]
    put("assets", ASSET, {"assetName": f"Made-up park cross {RUN}", "domain": "example.com", "ownerOrg": "example.com", "siteId": "demo-site-1",
                          "assetClass": "wind-turbine", "users": [A], "createdBy": A, "deleted": False})
    put("projects", P, {"name": f"Made-up survey {RUN}", "domain": "example.com", "ownerOrg": "example.com", "assetId": ASSET, "inspectionDate": "2026-11-16",
                        "deleted": False, "methods": ["visual"], "projectType": "visual", "people": {A: {"role": "owner", "readonly": False}}})
    put("datasets", SET, {"projectId": P, "name": "Cross flight", "dataType": "rgb"})
    photos = sorted(f for f in os.listdir("/samples") if f.lower().endswith(".jpg"))
    for i, f in enumerate(photos):
        key = f"images/projects/{RUN}/{f}"
        s3_put(key, open(f"/samples/{f}", "rb").read(), "image/jpeg")
        put("images", f"{RUN}-i{i}", {"projectId": P, "assetId": ASSET, "domain": "example.com", "folderPath": SET, "fileUrl": key, "fileName": f,
                                      "type": "image/jpeg", "deleted": False})
    print(f"Set up: {len(photos)} photos, {len(lines) - 1} ground control marks")
    tok = sign_in("tester@example.com")
    build = lambda g, **kw: api(tok, "POST", f"/inspections/{P}/reconstructions", {"dataSet": SET, "preset": "fast", "capture": "nadir", "groundControl": g, **kw})

    print("Refused before queuing")
    s, d = build({"fileName": "gcp_list.txt", "text": "\n".join(lines[1:])})
    check(f"no coordinate system line ({s}: {d.get('message')})", s == 400 and "coordinate system" in str(d.get("message")))
    csv = "name,easting,northing,elevation,image,px,py\n" + "\n".join(
        f"P{sorted(set(tuple(l.split()[:3]) for l in lines[1:])).index(tuple(l.split()[:3])) + 1},{','.join(l.split()[:3])},{l.split()[5]},{l.split()[3]},{l.split()[4]}" for l in lines[1:])
    s, d = build({"fileName": "points.csv", "text": csv})
    check(f"a table with no coordinate system ({s}: {d.get('message')})", s == 400 and "coordinate system" in str(d.get("message")))
    two = [l for l in lines[1:] if l.split()[0] in sorted(set(x.split()[0] for x in lines[1:]))[:2]]
    s, d = build({"fileName": "gcp_list.txt", "text": "\n".join([lines[0]] + two)})
    check(f"2 points only ({s}: {d.get('message')})", s == 400 and "At least 3" in str(d.get("message")))
    s, d = build({"fileName": "gcp_list.txt", "text": lines[0] + "\n" + "\n".join(l.replace("DJI_", "IMG_") for l in lines[1:])})
    check(f"marks on no photo of the data set ({s}: {d.get('message')})", s == 400 and "None of the" in str(d.get("message")))
    check("nothing queued by those", not db.execute("select 1 from records where kind = 'models' and data->>'projectId' = %s", (P,)).fetchone())

    print("A table with its coordinate system: read, queued, cancelled")
    s, d = build({"fileName": "points.csv", "text": csv, "crs": "32617"})
    g = d.get("groundControl") or {}
    check(f"read: {g.get('points')} points, {g.get('marks')} marks on {g.get('photos')} photos, {g.get('crs')} ({s})",
          s == 200 and g.get("points") == 5 and g.get("marks") == 25 and g.get("crs") == "EPSG:32617" and g.get("format") == "csv")
    if d.get("modelId"):
        models.append(d["modelId"])
        s2, _ = api(tok, "POST", f"/tasks/{d['taskId']}/cancel")
        check(f"cancelled ({s2})", s2 == 200)
        stored = (get("models", d["modelId"]) or {}).get("reconstruction", {}).get("groundControl", {})
        check(f"stored with the model: {stored.get('path')}", str(stored.get("path", "")).endswith("/ground-control/gcp_list.txt"))

    print("Built with the gcp_file.txt")
    s, d = build({"fileName": "gcp_file.txt", "text": gcp}, title="Cross flight with ground control")
    check(f"queued with {d.get('groundControl', {}).get('points')} points ({s})", s == 200 and d.get("groundControl", {}).get("points") == 5)
    M = d.get("modelId"); models.append(M)
    r = wait(lambda: (lambda x: x if x.get("status") in ("ready", "failed") else None)((get("models", M) or {}).get("reconstruction") or {}), 45 * 60, 10) or {}
    q = r.get("quality") or {}
    check(f"built: {r.get('status')} {r.get('error') or ''} ({q.get('imagesUsed')} of {q.get('imagesGiven')} photos)", r.get("status") == "ready")
    check(f"the ground control's error on the model: {q.get('gcpErrorM')} m", q.get("gcpErrorM") is not None and q["gcpErrorM"] < 1.0)
    check(f"the model in the points' coordinate system: {r.get('cameras', {}).get('frame')}", str((r.get("cameras") or {}).get("frame", {}).get("crs")) == "EPSG:32617")
    t = wait(lambda: (lambda x: x if x.get("status") in ("ready", "failed") else None)((get("models", M) or {}).get("tiling") or {}), 15 * 60, 5) or {}
    check(f"tiled ({t.get('status')})", t.get("status") == "ready")
    with sync_playwright() as p:
        b = p.chromium.launch(args=["--use-gl=swiftshader", "--enable-unsafe-swiftshader"])
        ctx, page, errors = open_signed_in(b, "tester@example.com", wait_ms=2000, viewport={"width": 1440, "height": 1000})
        page.goto(f"{APP}/dashboard/assets/{ASSET}/models", wait_until="load")
        three = page.locator("button", has_text="3D model").first
        wait(lambda: three.count() == 1, 30, 1)
        three.click()
        tab = page.locator("button[role=tab]", has_text="Cross flight with ground control")
        wait(lambda: tab.count() >= 1, 30, 1)
        tab.first.click()
        gc = page.locator("[data-part=ground-control]")
        wait(lambda: gc.count() == 1, 30, 1)
        txt = gc.inner_text() if gc.count() else ""
        check(f"the model's line: {txt!r}", "5 ground control points on" in txt and "m off on average" in txt)
        page.wait_for_timeout(6000)
        page.screenshot(path="/out/ground-control.png")
        b.close()
finally:
    for m in models:
        s3_delete_prefix(f"models-source/{m}/")
        db.execute("delete from records where kind = 'models' and id = %s", (m,))
    s3_delete_prefix(f"images/projects/{RUN}/")
    db.execute("delete from records where kind = 'images' and id like %s", (f"{RUN}-%",))
    db.execute("delete from records where kind = 'datasets' and id = %s", (SET,))
    db.execute("delete from records where kind in ('projects', 'assets') and id like %s", (f"{RUN}-%",))

print(f"\n{sum(results)}/{len(results)} checks passed")
sys.exit(0 if all(results) else 1)
