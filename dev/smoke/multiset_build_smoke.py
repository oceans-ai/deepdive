"""A 3D model built from several data sets of one inspection (functions/src/api/reconstructions.ts: dataSets, all), end to
end on the dev stack with the public sample data set (OpenDroneMap's Brighton beach flight, BSD-2-Clause, 18 photos)
split into two made-up uploads whose files share their names (as two uploads of one camera can), and a made-up thermal
data set:

  - refused: visual and thermal data sets in one model, a data set of another inspection, one that isn't there, too many;
  - "all": the inspection's data sets of the first one's kind (the thermal one left out);
  - Review: the Build form of one data set offers the other visual one; ticking it counts both;
  - built from both (Fast): 18 photos, its record keeps both data sets; the names made unique across them;
  - a finding marked on a photo of the second upload placed on the model (its camera found through those names).

The sample photos are read from ~/bakeoff-data (mounted at /samples), never kept in the repository. Made-up records;
removes them and their files.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \\
      -v $HOME/bakeoff-data/photogrammetry/drone_dataset_brighton_beach/drone_dataset_brighton_beach-master/images:/samples:ro \\
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 requests boto3 pillow 'psycopg[binary]==3.2.3' && python /smoke/multiset_build_smoke.py"
"""
import io, json, os, sys, time
sys.path.insert(0, "/smoke")
import psycopg
from PIL import Image
from playwright.sync_api import sync_playwright
from stack import PEOPLE, api, open_signed_in, s3_delete_prefix, s3_put, sign_in

PG = "postgresql://deepdive:local-dev-password@localhost:5434/deepdive"
RUN = f"ms{int(time.time()) % 100000}"
A = PEOPLE["tester@example.com"]
ASSET, P, P2 = f"{RUN}-tur", f"{RUN}-p1", f"{RUN}-p2"
SA, SB, ST, SO = (f"projects/{P}/folders/{RUN}-a", f"projects/{P}/folders/{RUN}-b", f"projects/{P}/folders/{RUN}-t", f"projects/{P2}/folders/{RUN}-o")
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
    put("assets", ASSET, {"assetName": f"Made-up site {RUN}", "domain": "example.com", "ownerOrg": "example.com", "siteId": "demo-site-1",
                          "assetClass": "wind-turbine", "users": [A], "createdBy": A, "deleted": False})
    for pid in (P, P2):
        put("projects", pid, {"name": f"Made-up survey {RUN}{'' if pid == P else ' (other)'}", "domain": "example.com", "ownerOrg": "example.com", "assetId": ASSET,
                              "inspectionDate": "2026-11-17", "deleted": False, "methods": ["visual"], "projectType": "visual", "people": {A: {"role": "owner", "readonly": False}}})
    for path, name, typ, pid in ((SA, "Upload 1", "rgb", P), (SB, "Upload 2", "rgb", P), (ST, "Thermal", "thermal", P), (SO, "Other inspection's", "rgb", P2)):
        put("datasets", path, {"projectId": pid, "name": name, "dataType": typ})
    photos = sorted(f for f in os.listdir("/samples") if f.lower().endswith(".jpg"))
    half = len(photos) // 2
    img = {}
    for i, f in enumerate(photos):
        raw = open(f"/samples/{f}", "rb").read()
        im = Image.open(io.BytesIO(raw)); w, h = im.size
        med = im.copy(); med.thumbnail((1280, 1280)); mb = io.BytesIO(); med.save(mb, "JPEG", quality=80)
        key, mkey = f"images/projects/{RUN}/{i}-{f}", f"images/projects/{RUN}/medium/{i}-{f}"
        s3_put(key, raw, "image/jpeg"); s3_put(mkey, mb.getvalue(), "image/jpeg")
        # the second upload's files named as the first's (a camera's counter starting again)
        name = f if i < half else photos[i - half]
        folder = SA if i < half else SB
        img[i] = f"{RUN}-i{i}"
        put("images", img[i], {"projectId": P, "assetId": ASSET, "domain": "example.com", "folderPath": folder, "fileUrl": key, "fileName": name,
                               "mediumFileUrl": mkey, "mediumFileSize": {"width": med.size[0], "height": med.size[1]}, "originalFileSize": {"width": w, "height": h},
                               "type": "image/jpeg", "deleted": False})
        put("evidence", f"images_{img[i]}", {"projectId": P, "assetId": ASSET, "domain": "example.com", "kind": "image", "title": name, "folderPath": folder,
                                            "source": {"collection": "images", "id": img[i]}, "fileUrl": key, "thumbUrl": mkey, "tagIds": []})
        if i < 6:
            put("images", f"{RUN}-t{i}", {"projectId": P, "assetId": ASSET, "domain": "example.com", "folderPath": ST, "fileUrl": key, "fileName": f"T_{f}",
                                          "type": "image/jpeg", "deleted": False})
            put("images", f"{RUN}-o{i}", {"projectId": P2, "assetId": ASSET, "domain": "example.com", "folderPath": SO, "fileUrl": key, "fileName": f,
                                          "type": "image/jpeg", "deleted": False})
    # a finding in the middle of a photo of the second upload
    k = half + 2
    mw, mh = get("images", img[k])["mediumFileSize"]["width"], get("images", img[k])["mediumFileSize"]["height"]
    put("findings", f"{RUN}-f1", {"projectId": P, "assetId": ASSET, "domain": "example.com", "imageId": img[k], "evidenceId": f"images_{img[k]}", "kind": "visual",
                                  "defectClass": "Made-up mark", "severity": 2, "status": "open", "createdAt": {"$time": "2026-11-17T10:00:00Z"},
                                  "geometry": {"shape": "rectangle", "points": [mw / 2 - 10, mh / 2 - 10, mw / 2 + 10, mh / 2 - 10, mw / 2 + 10, mh / 2 + 10, mw / 2 - 10, mh / 2 + 10]}})
    print(f"Set up: {len(photos)} sample photos in two uploads of {half} and {len(photos) - half}, the second named as the first")
    tok = sign_in("tester@example.com")

    print("Refused")
    s, d = api(tok, "POST", f"/inspections/{P}/reconstructions", {"dataSets": [SA, ST]})
    check(f"visual and thermal in one model ({s}: {d.get('message')})", s == 400 and "one kind" in str(d.get("message")))
    s, d = api(tok, "POST", f"/inspections/{P}/reconstructions", {"dataSets": [SA, SO]})
    check(f"another inspection's data set ({s})", s == 400)
    s, d = api(tok, "POST", f"/inspections/{P}/reconstructions", {"dataSets": [SA, f"projects/{P}/folders/none"]})
    check(f"one that isn't there ({s})", s == 404)
    s, d = api(tok, "POST", f"/inspections/{P}/reconstructions", {"dataSets": [f"projects/{P}/folders/x{i}" for i in range(51)]})
    check(f"more than 50 ({s}: {d.get('message')})", s == 400)

    print("Review's Build form")
    with sync_playwright() as p:
        b = p.chromium.launch()
        ctx, page, errors = open_signed_in(b, "tester@example.com", wait_ms=2000, viewport={"width": 1440, "height": 1100})
        page.goto(f"{APP}/dashboard/projects/{P}/review?build={SA}", wait_until="load")
        form = page.locator("[data-part=build-form]")
        wait(lambda: form.count() == 1, 60, 1)
        sets = page.locator("[data-part=build-sets] [data-set]")
        check(f"one upload's form offers the other visual one ({sets.count()}), not the thermal one",
              sets.count() == 1 and sets.first.get_attribute("data-set") == SB and f"{half} photos" in form.inner_text())
        sets.first.check()
        page.wait_for_timeout(300)
        check(f"ticking it counts both ({form.inner_text().splitlines()[0]!r})", f"{len(photos)} photos" in form.inner_text())
        page.screenshot(path="/out/multiset-build-form.png")
        page.locator("[data-act=build-start]").click()
        M = wait(lambda: (lambda r: r[0] if r else None)(db.execute("select id from records where kind = 'models' and data->>'projectId' = %s", (P,)).fetchone()), 30, 1)
        models.append(M)
        check(f"errors on the page: none ({errors[:2]})", not errors)
        b.close()

    print("Built from both")
    m = get("models", M) or {}
    r = m.get("reconstruction") or {}
    check(f"queued from the screen: {r.get('imageCount')} photos from {r.get('dataSets')}, '{m.get('title')}'",
          r.get("dataSets") == [SA, SB] and r.get("dataSet") == SA and r.get("imageCount") == len(photos) and m.get("title") == "2 data sets (3D model)")
    built = wait(lambda: (lambda x: x if x.get("status") in ("ready", "failed") else None)((get("models", M) or {}).get("reconstruction") or {}), 40 * 60, 10) or {}
    q = built.get("quality") or {}
    check(f"built ({built.get('status')}, {built.get('error') or ''}): {q.get('imagesUsed')} of {len(photos)} photos placed", built.get("status") == "ready" and (q.get("imagesUsed") or 0) >= len(photos) - 2)
    f3 = wait(lambda: (lambda x: x if x.get("status") in ("ready", "failed") else None)((get("models", M) or {}).get("findings3d") or {}), 15 * 60, 5) or {}
    check(f"the second upload's finding placed on it ({f3.get('status')}: {f3.get('placed')} placed, {f3.get('notPlaced')} not)",
          f3.get("status") == "ready" and f3.get("placed") == 1)

    print("All of a kind")
    s, d = api(tok, "POST", f"/inspections/{P}/reconstructions", {"dataSet": SA, "all": True, "preset": "fast", "capture": "nadir"})
    if d.get("modelId"): models.append(d["modelId"])
    r = ((get("models", d.get("modelId")) or {}).get("reconstruction") or {}) if d.get("modelId") else {}
    check(f"all: the inspection's visual data sets ({r.get('dataSets')}), the thermal one left out", s == 200 and sorted(r.get("dataSets") or []) == sorted([SA, SB]))
    if d.get("taskId"):
        api(tok, "POST", f"/tasks/{d['taskId']}/cancel")
finally:
    for m in models:
        if m:
            db.execute("delete from records where kind = 'models' and id = %s", (m,))
            s3_delete_prefix(f"models-source/{m}/"); s3_delete_prefix(f"tilesets/{m}/")
    db.execute("delete from records where kind in ('images', 'findings', 'datasets', 'projects', 'evidence') and (id like %s or id like %s or id like %s or id like %s)",
               (f"{RUN}%", f"projects/{P}/%", f"projects/{P2}/%", f"images_{RUN}%"))
    db.execute("delete from records where kind = 'assets' and id = %s", (ASSET,))
    s3_delete_prefix(f"images/projects/{RUN}/")

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
sys.exit(0 if all(results) else 1)
