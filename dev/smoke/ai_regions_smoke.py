"""AI looks only at the asset, F4a part 2e (functions/src/ai-regions.ts; services/ai-detector and ai-trainer regions.py),
on a made-up plant layout and made-up thermal pictures (rows of panels, bright hot spots on both sides of the picture):

  - a picture placed on the layout with the plan's modules in its left half only: the regions sent with it are the
    modules in view; what is proposed on it is on them only (the right half's hot spots are not);
  - the same picture placed where no module is in view: not sent at all (nothing of the asset to look at);
  - the same picture not placed: looked at whole (and says so: run.regions);
  - a turbine whose photos a photogrammetry mesh (ground and all) and a turbine model both place: looked at on the
    turbine's parts only; a photo with none of them in view not at all;
  - a training set: each placed image carries its regions; a reviewed defect off the modules is left out (offAsset), an
    image with none of the asset in view too (noAsset).

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \\
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 requests boto3 numpy pillow 'psycopg[binary]==3.2.3' && python /smoke/ai_regions_smoke.py"
"""
import io, json, sys, time
sys.path.insert(0, "/smoke")
import numpy as np
import psycopg
from PIL import Image
from stack import PEOPLE, api as _api, s3_delete_prefix, s3_get, s3_put, sign_in

PG = "postgresql://deepdive:local-dev-password@localhost:5434/deepdive"
RUN = f"tr{int(time.time()) % 100000}"
A = PEOPLE["tester@example.com"]
ORG = "example.com"
ASSET, P, LAYOUT = f"{RUN}-blk", f"{RUN}-p1", f"{RUN}-layout"
TSET = f"projects/{P}/folders/{RUN}-ir"
ASSET2, P2 = f"{RUN}-wtg", f"{RUN}-p2"
TSET2 = f"projects/{P2}/folders/{RUN}-ir"
W, H, GSD = 640, 512, 0.05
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
            if v: return v
        except Exception:
            pass
        time.sleep(step)
    return None


def picture():
    """Rows of panels across the whole picture; round, bright hot spots on two rows, one on each side (the open-vocabulary
    first look finds these made-up ones)."""
    from PIL import ImageDraw, ImageFilter
    im = Image.new("L", (W, H), 40)
    d = ImageDraw.Draw(im)
    spots = []
    for row in range(4):
        y0 = 20 + row * 120
        for col in range(6):
            x0 = 20 + col * 100
            d.rectangle([x0, y0, x0 + 80, y0 + 100], fill=90)
        if row % 2:
            continue
        for x in (60, 450):                                 # one on the left half, one on the right
            y = y0 + 40
            d.ellipse([x, y, x + 12, y + 12], fill=250)
            spots.append((x, y))
    img = im.filter(ImageFilter.GaussianBlur(2)).convert("RGB")
    b = io.BytesIO(); img.save(b, "JPEG", quality=92)
    return b.getvalue(), spots


_signed = {}


def api(method, path, body=None):
    if time.time() - _signed.get("at", 0) > 180:
        _signed.update(at=time.time(), tok=sign_in("tester@example.com"))
    return _api(_signed["tok"], method, path, body)


def proposals(image_id):
    d = (db.execute("select data from records where kind = 'annotations' and data->>'imageId' = %s", (image_id,)).fetchone() or [{}])[0]
    return [p for p in (d.get("polygons") or []) + (d.get("thermalPolygons") or []) if p.get("ai")]


def centre_x(p):
    xs = [float(v) for v in p["polygon"]["points"][0::2]]
    return (min(xs) + max(xs)) / 2


made_sets = []
try:
    put("assets", ASSET, {"assetName": f"Made-up block {RUN}", "domain": ORG, "ownerOrg": ORG, "siteId": "demo-site-1", "assetClass": "solar-block", "users": [A], "createdBy": A, "deleted": False})
    put("projects", P, {"name": f"Made-up survey {RUN}", "domain": ORG, "ownerOrg": ORG, "assetId": ASSET, "inspectionDate": "2026-11-18", "deleted": False,
                        "methods": ["thermal"], "projectType": "thermal", "people": {A: {"role": "owner", "readonly": False}}})
    put("datasets", TSET, {"projectId": P, "name": "Thermal", "dataType": "thermal"})
    lv = [{"level": 1, "label": "Monitor", "condition": "minor"}]
    put("tags", f"{RUN}-classes", {"projectId": P, "tags": [{"id": "c1", "tag": "Hot spot (cell)", "profileClassKey": "hot-spot", "levels": lv, "status": "active"}]})
    # the layout: modules only where the picture's left half will be (x -15 to -1 m; the picture spans -16 to 16 m)
    mods = []
    for r, y in enumerate(np.arange(-10, 10.01, 1.2)):
        for i, x in enumerate(np.arange(-15, -0.99, 2.1)):
            mods.append([f"M{r}-{i}", r, i, round(float(x), 2), round(float(y), 2), -1])
    lf = {"origin": [0, 0], "angle": 0, "moduleSize": [2.0, 1.0], "stations": [], "rows": [], "modules": mods, "strings": [], "footprints": [], "geo": None}
    s3_put(f"plant-layouts/{LAYOUT}/v1.json", json.dumps(lf).encode(), "application/json")
    put("plant_layouts", LAYOUT, {"assetId": ASSET, "domain": ORG, "layoutPath": f"plant-layouts/{LAYOUT}/v1.json", "version": 1, "status": "confirmed"})
    data, spots = picture()
    pose = {"layoutId": LAYOUT, "version": 1, "x": 0, "y": 0, "heading": 0, "gsd": GSD, "w": W, "h": H, "method": "manual"}
    imgs = {"placed": pose, "away": {**pose, "x": 5000, "y": 5000}, "whole": None}
    for key, lay in imgs.items():
        iid = f"{RUN}-{key}"
        s3_put(f"projects/{P}/medium/{iid}.jpg", data, "image/jpeg")
        put("images", iid, {"projectId": P, "assetId": ASSET, "domain": ORG, "folderPath": TSET, "fileName": f"{key}.jpg", "deleted": False, "camera": "thermal",
                            "mediumFileUrl": f"projects/{P}/medium/{iid}.jpg", "mediumFileSize": {"width": W, "height": H}, **({"layout": lay} if lay else {})})
        put("evidence", f"images_{iid}", {"projectId": P, "assetId": ASSET, "domain": ORG, "kind": "image", "title": iid, "source": {"collection": "images", "id": iid},
                                          "reviewStatus": "reviewed", "tagIds": []})
    print(f"  (a made-up layout of {len(mods)} modules; one picture, {len(spots)} hot spots, half of them off the modules)")

    print("Detection")
    s, d = api("POST", f"/inspections/{P}/detect", {"scope": "all"})
    run = wait(lambda: (lambda r: r if r and r.get("status") in ("ready", "failed") else None)(get("ai_runs", d.get("runId"))), 600, 3) or {}
    check(f"run ({s}, {run.get('status')} {run.get('error') or ''}): looked at {run.get('total')} images; regions {run.get('regions')}",
          run.get("status") == "ready" and run.get("regions") == {"plan": 1, "model": 0, "whole": 1, "none": 1} and run.get("total") == 2)
    placed, whole = proposals(f"{RUN}-placed"), proposals(f"{RUN}-whole")
    margin = 0.015 * (W ** 2 + H ** 2) ** 0.5
    check(f"the placed picture: {len(placed)} proposals, all on the modules (centres x {sorted(round(centre_x(p)) for p in placed)}; the modules end at x ≈ {W / 2 - 1 / GSD + 20:.0f})",
          len(placed) >= 1 and all(centre_x(p) <= W / 2 - 1 / GSD + 2 / GSD * 0.5 + margin for p in placed))
    check(f"the same picture not placed: looked at whole ({len(whole)} proposals, {sum(centre_x(p) > W / 2 for p in whole)} on the right half)",
          len(whole) > len(placed) and any(centre_x(p) > W / 2 for p in whole))
    check("the picture with no module in view: not looked at (no proposals)", not proposals(f"{RUN}-away"))

    print("Training set")
    # reviewed hot spots on the placed picture: those on the left (on modules) and on the right (off them); and on the one out of view
    for n, (x, y) in enumerate(spots):
        for key in ("placed", "away"):
            put("findings", f"{RUN}-f-{key}-{n}", {"projectId": P, "assetId": ASSET, "domain": ORG, "imageId": f"{RUN}-{key}", "evidenceId": f"images_{RUN}-{key}", "kind": "thermal",
                                                   "defectClass": "Hot spot (cell)", "classKey": "hot-spot", "standardClassKey": "hot-spot", "reviewStatus": "reviewed", "origin": "workspace",
                                                   "geometry": {"shape": "rectangle", "points": [x, y, x + 12, y, x + 12, y + 12, x, y + 12]}, "severity": 2})
    # the run's proposals become findings in the findings job: all of them there before they are put aside
    n_ai = len(placed) + len(whole)
    wait(lambda: db.execute("select count(*) from records where kind = 'findings' and data->>'projectId' = %s and data->>'origin' = 'ai'", (P,)).fetchone()[0] >= n_ai or None, 60, 1)
    db.execute("update records set data = jsonb_set(data, '{deleted}', 'true') where kind = 'findings' and data->>'projectId' = %s and data->>'origin' = 'ai'", (P,))
    s, r = api("POST", f"/orgs/{ORG}/ai/training-sets", {"family": "solar-thermal"})
    made_sets.append(r.get("id"))
    st = wait(lambda: (lambda x: x if x and x.get("status") in ("ready", "failed") else None)(get("ai_training_sets", r.get("id"))), 300) or {}
    coco = json.loads(s3_get(st["path"])) if st.get("path") else {}
    mine = [im for im in coco.get("images", []) if im.get("imageId", "").startswith(RUN)]
    ids = {im["id"] for im in mine}
    anns = [a for a in coco.get("annotations", []) if a["image_id"] in ids]
    sk = st.get("skipped") or {}
    check(f"made ({st.get('status')}): our images {sorted(im['imageId'][len(RUN) + 1:] for im in mine)}, the placed one with {len(next((im for im in mine if im['imageId'].endswith('placed')), {}).get('regions') or [])} regions",
          st.get("status") == "ready" and any(im["imageId"].endswith("placed") and im.get("regions") for im in mine) and not any(im["imageId"].endswith("away") for im in mine))
    on_left = sum(1 for (x, _) in spots if x < W / 2)
    check(f"…its labels on the modules only ({len(anns)} kept of {len(spots)} reviewed on it; skipped {sk})",
          len(anns) == on_left and (sk.get("offAsset") or 0) >= len(spots) - on_left and (sk.get("noAsset") or 0) >= 1)

    print("3D models: a turbine's parts over a photogrammetry mesh")
    # a made-up turbine asset with two models: a photogrammetry mesh that sees every picture whole (ground and all), and a
    # turbine model whose tower is in the left half of one picture and out of view of another; a third picture only the mesh places
    put("assets", ASSET2, {"assetName": f"Made-up turbine {RUN}", "domain": ORG, "ownerOrg": ORG, "siteId": "demo-site-1", "assetClass": "wind-turbine", "users": [A], "createdBy": A, "deleted": False})
    put("projects", P2, {"name": f"Made-up turbine survey {RUN}", "domain": ORG, "ownerOrg": ORG, "assetId": ASSET2, "inspectionDate": "2026-11-19", "deleted": False,
                         "methods": ["thermal"], "projectType": "thermal", "people": {A: {"role": "owner", "readonly": False}}})
    put("datasets", TSET2, {"projectId": P2, "name": "Thermal", "dataType": "thermal"})
    put("tags", f"{RUN}-classes2", {"projectId": P2, "tags": [{"id": "c1", "tag": "Hot spot (cell)", "profileClassKey": "hot-spot", "levels": lv, "status": "active"}]})
    whole_rect, left_rect = [0, 0, W, 0, W, H, 0, H], [0, 0, W / 2 - 10, 0, W / 2 - 10, H, 0, H]
    pics = {"tower": {"tower": [left_rect]}, "sky": {}, "meshonly": None}
    for key in pics:
        iid = f"{RUN}-t-{key}"
        s3_put(f"projects/{P2}/medium/{iid}.jpg", data, "image/jpeg")
        put("images", iid, {"projectId": P2, "assetId": ASSET2, "domain": ORG, "folderPath": TSET2, "fileName": f"{key}.jpg", "deleted": False, "camera": "thermal",
                            "mediumFileUrl": f"projects/{P2}/medium/{iid}.jpg", "mediumFileSize": {"width": W, "height": H}})
    for mid, kind, images in ((f"{RUN}-mesh", None, {f"{RUN}-t-{k}": {"parts": {"model": [whole_rect]}} for k in pics}),
                              (f"{RUN}-turbine", "turbine", {f"{RUN}-t-{k}": {"parts": v} for k, v in pics.items() if v is not None})):
        path = f"models-source/{mid}/regions.json"
        s3_put(path, json.dumps({"version": 1, "images": images}).encode(), "application/json")
        put("models", mid, {"assetId": ASSET2, "domain": ORG, "title": mid, "deleted": False, **({"kind": kind, "turbine": {"spec": {"made": True}}} if kind else {}),
                            "regions3d": {"status": "ready", "path": path, "finishedAt": {"$time": "2026-11-19T00:00:00Z"}}})
    s, d = api("POST", f"/inspections/{P2}/detect", {"scope": "all"})
    run = wait(lambda: (lambda r: r if r and r.get("status") in ("ready", "failed") else None)(get("ai_runs", d.get("runId"))), 600, 3) or {}
    check(f"run ({s}, {run.get('status')} {run.get('error') or ''}): regions {run.get('regions')} (the tower picture and the mesh-only one by their models, "
          f"the one with no part in view not looked at)", run.get("status") == "ready" and run.get("regions") == {"plan": 0, "model": 2, "whole": 0, "none": 1})
    tower = proposals(f"{RUN}-t-tower")
    check(f"the tower picture: looked at on the tower only, not the mesh's whole picture ({len(tower)} proposals, centres x {sorted(round(centre_x(p)) for p in tower)})",
          all(centre_x(p) <= W / 2 + margin for p in tower))
    check("the picture with no turbine part in view: no proposals", not proposals(f"{RUN}-t-sky"))
finally:
    db.execute("delete from records where kind in ('findings', 'images', 'evidence', 'annotations', 'projects', 'assets', 'datasets', 'tags', 'ai_runs', 'plant_layouts') and (id like %s or data->>'projectId' = %s)", (f"{RUN}%", P))
    db.execute("delete from records where kind = 'evidence' and id like %s", (f"images_{RUN}%",))
    for p in (P, P2):
        db.execute("delete from records where kind in ('findings', 'images', 'annotations', 'datasets', 'ai_runs', 'ai_feedback') and data->>'projectId' = %s", (p,))
        s3_delete_prefix(f"projects/{p}/")
    db.execute("delete from records where kind in ('models', 'assets', 'projects', 'tags') and id like %s", (f"{RUN}%",))
    for mid in (f"{RUN}-mesh", f"{RUN}-turbine"):
        s3_delete_prefix(f"models-source/{mid}/")
    s3_delete_prefix(f"plant-layouts/{LAYOUT}/")
    for sid in filter(None, made_sets):
        db.execute("delete from records where kind = 'ai_training_sets' and id = %s", (sid,))
        s3_delete_prefix(f"ai/training/{ORG}/{sid}/")

print(f"\n{sum(results)}/{len(results)} checks passed")
sys.exit(0 if all(results) else 1)
