"""Fixed candidates on visual images (functions/src/api/ai-checkers.ts zonesOf; relearning, docs/AI.md): every module
wholly in view of an image placed on the plant layout (solar, where the zero-shot AI can't find the defects), else patches
along the parts a 3D model places in it (a blade along its length). Made-up data of a made-up kind of asset (the generic
pack: the organisation's real families are untouched):

  14 reviewed photos of 63 modules, two of them soiled on each (marked by hand, small boxes): learnt as real, each as its
  whole module; the clean modules of those photos as not a defect (6 a photo)
  a reviewed photo a turbine model places a blade in, nothing marked: its clean patches along the blade, not a defect
  a checker learnt from those; then 3 new photos (not reviewed) checked: every module with no finding on it checked,
  the soiled ones filed as proposals (origin checker), the clean ones not

Run (the stack up):

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" mcr.microsoft.com/playwright/python:v1.49.0-noble \\
      bash -c "pip install -q requests boto3 numpy pillow 'psycopg[binary]==3.2.3' && python /smoke/ai_zones_smoke.py"
"""
import io, json, sys, time
sys.path.insert(0, "/smoke")
import numpy as np
import psycopg
from PIL import Image, ImageDraw, ImageFilter
from stack import PEOPLE, api as _api, s3_put, sign_in

PG = "postgresql://deepdive:local-dev-password@localhost:5434/deepdive"
RUN = f"zn{int(time.time()) % 100000}"
A = PEOPLE["tester@example.com"]
ORG = "example.com"
KIND = "made-up-kind"
FAMILY = "generic-visual"
ASSET, P, LAYOUT = f"{RUN}-asset", f"{RUN}-p", f"{RUN}-layout"
SET = f"projects/{P}/folders/{RUN}-v"
W, H, GSD = 640, 512, 0.025
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}", flush=True)


db = psycopg.connect(PG, autocommit=True)
put = lambda kind, id, data: db.execute("insert into records (kind, id, data) values (%s, %s, %s) on conflict (kind, id) do update set data = excluded.data",
                                        (kind, id, json.dumps(data)))
get = lambda kind, id: (lambda r: r[0] if r else None)(db.execute("select data from records where kind = %s and id = %s", (kind, id)).fetchone())
now = lambda: {"$time": time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime())}
_signed = {}


def api(method, path, body=None):
    if time.time() - _signed.get("at", 0) > 180:
        _signed.update(at=time.time(), tok=sign_in("tester@example.com"))
    return _api(_signed["tok"], method, path, body)


def wait(cond, secs, step=3):
    end = time.time() + secs
    while time.time() < end:
        v = cond()
        if v:
            return v
        time.sleep(step)
    return None


MODS = [(f"M{r}-{c}", r, c, round(-6.3 + 2.1 * c, 2), round(-4.8 + 1.2 * r, 2), -1) for r in range(9) for c in range(7)]
px = lambda x, y: (W / 2 + x / GSD, H / 2 - y / GSD)
rng = np.random.default_rng(3)


def photo(soiled):
    """The 63 modules (blue, cells drawn) on grass; the soiled ones with pale blotches: (jpeg bytes, {module: box})."""
    a = (np.array([70, 120, 60]) + rng.normal(0, 12, (H, W, 3))).clip(0, 255).astype(np.uint8)
    im = Image.fromarray(a)
    d = ImageDraw.Draw(im)
    boxes = {}
    for m in MODS:
        (u0, v0), (u1, v1) = px(m[3] - 1, m[4] + 0.5), px(m[3] + 1, m[4] - 0.5)
        d.rectangle([u0, v0, u1, v1], fill=(35, 55, 130))
        for k in range(1, 6):
            d.line([u0 + k * (u1 - u0) / 6, v0, u0 + k * (u1 - u0) / 6, v1], fill=(60, 80, 150))
        if m[0] in soiled:
            cx, cy = u0 + rng.uniform(0.3, 0.7) * (u1 - u0), v0 + rng.uniform(0.3, 0.7) * (v1 - v0)
            for _ in range(5):
                ox, oy, r = rng.uniform(-14, 14), rng.uniform(-6, 6), rng.uniform(5, 10)
                d.ellipse([cx + ox - r, cy + oy - r, cx + ox + r, cy + oy + r], fill=(190, 180, 150))
            boxes[m[0]] = [cx - 24, cy - 14, cx + 24, cy + 14]
    b = io.BytesIO(); im.filter(ImageFilter.GaussianBlur(0.6)).save(b, "JPEG", quality=92)
    return b.getvalue(), boxes


def image(iid, data, layout=True, reviewed=False):
    s3_put(f"projects/{P}/medium/{iid}.jpg", data, "image/jpeg")
    pose = {"layoutId": LAYOUT, "version": 1, "x": 0, "y": 0, "heading": 0, "gsd": GSD, "w": W, "h": H, "method": "snapped", "confidence": "high"}
    put("images", iid, {"projectId": P, "assetId": ASSET, "domain": ORG, "folderPath": SET, "fileName": f"{iid}.jpg", "deleted": False, "camera": "wide",
                        "mediumFileUrl": f"projects/{P}/medium/{iid}.jpg", "fileUrl": f"projects/{P}/medium/{iid}.jpg",
                        "mediumFileSize": {"width": W, "height": H}, "originalFileSize": {"width": W, "height": H}, **({"layout": pose} if layout else {})})
    put("evidence", f"images_{iid}", {"projectId": P, "assetId": ASSET, "domain": ORG, "kind": "image", "title": iid, "source": {"collection": "images", "id": iid},
                                      "reviewStatus": "reviewed" if reviewed else "unreviewed", "tagIds": []})


def cleanup():
    for kind in ("findings", "images", "evidence", "projects", "assets", "tags", "plant_layouts", "models", "annotations"):
        db.execute("delete from records where kind = %s and id like %s", (kind, f"{RUN}%"))
    db.execute("delete from records where kind in ('findings', 'annotations', 'evidence') and data->>'projectId' = %s", (P,))
    db.execute("delete from records where kind = 'ai_checkers' and data->>'family' = %s and data->>'orgId' = %s", (FAMILY, ORG))


try:
    s, ck0 = api("GET", f"/orgs/{ORG}/ai/checkers")
    fam0 = next((f for f in ck0.get("families", []) if f["family"] == FAMILY), {"real": 0, "notReal": 0})
    put("assets", ASSET, {"assetName": f"Made-up {RUN}", "domain": ORG, "ownerOrg": ORG, "siteId": "demo-site-1", "assetClass": KIND, "users": [A], "createdBy": A, "deleted": False})
    put("projects", P, {"name": f"Made-up survey {RUN}", "domain": ORG, "ownerOrg": ORG, "assetId": ASSET, "inspectionDate": "2026-11-19", "deleted": False,
                        "methods": ["visual"], "projectType": "visual", "people": {A: {"role": "owner", "readonly": False}}})
    put("tags", f"{RUN}-classes", {"projectId": P, "tags": [{"id": "c1", "tag": "Soiling", "profileClassKey": "soiling", "status": "active",
                                                            "levels": [{"level": 1, "label": "Monitor", "condition": "minor"}]}]})
    lf = {"origin": [0, 0], "angle": 0, "moduleSize": [2.0, 1.0], "stations": [], "rows": [], "modules": [list(m) for m in MODS], "strings": [], "footprints": [], "geo": None}
    s3_put(f"plant-layouts/{LAYOUT}/v1.json", json.dumps(lf).encode(), "application/json")
    put("plant_layouts", LAYOUT, {"assetId": ASSET, "domain": ORG, "layoutPath": f"plant-layouts/{LAYOUT}/v1.json", "version": 1, "status": "confirmed"})

    print("Learning from modules")
    for n in range(14):
        soiled = [MODS[i][0] for i in rng.choice(len(MODS), 2, replace=False)]
        data, boxes = photo(soiled)
        iid = f"{RUN}-tr{n:02d}"
        image(iid, data, reviewed=True)
        for k, (mid, b) in enumerate(boxes.items()):
            put("findings", f"{RUN}-f{n:02d}{k}", {"projectId": P, "assetId": ASSET, "domain": ORG, "imageId": iid, "evidenceId": f"images_{iid}", "kind": "visual",
                                                  "origin": "ai", "defectClass": "Soiling", "classKey": "soiling", "standardClassKey": "soiling", "severity": 1,
                                                  "reviewStatus": "reviewed", "status": "open", "createdAt": now(),
                                                  "geometry": {"shape": "rectangle", "points": [b[0], b[1], b[2], b[1], b[2], b[3], b[0], b[3]]}})
    # a reviewed photo a turbine model places a blade in (a long diagonal strip), nothing marked on it
    blade = [60, 470, 100, 500, 600, 60, 570, 30]
    s3_put(f"models-source/{RUN}-turbine/regions.json", json.dumps({"version": 1, "images": {f"{RUN}-blade": {"parts": {"blade-a": [blade]}}}}).encode(), "application/json")
    put("models", f"{RUN}-turbine", {"assetId": ASSET, "domain": ORG, "title": "made-up turbine", "deleted": False, "kind": "turbine", "turbine": {"spec": {"made": True}},
                                     "regions3d": {"status": "ready", "path": f"models-source/{RUN}-turbine/regions.json", "finishedAt": {"$time": "2026-11-19T00:00:00Z"}}})
    b = io.BytesIO(); Image.new("RGB", (W, H), (120, 160, 210)).save(b, "JPEG"); image(f"{RUN}-blade", b.getvalue(), layout=False, reviewed=True)
    # the jobs worker files each image's evidence too: once it has, the reviewed ones marked so (again)
    want = [f"{RUN}-tr{n:02d}" for n in range(14)] + [f"{RUN}-blade"]
    wait(lambda: db.execute("select count(*) from records where kind = 'evidence' and data->>'projectId' = %s", (P,)).fetchone()[0] >= len(want), 60, 2)
    time.sleep(3)
    for iid in want:
        db.execute("update records set data = jsonb_set(data, '{reviewStatus}', '\"reviewed\"') where kind = 'evidence' and id = %s", (f"images_{iid}",))
    s, ck = api("GET", f"/orgs/{ORG}/ai/checkers")
    fam = next((f for f in ck.get("families", []) if f["family"] == FAMILY), {})
    dr, dn = fam.get("real", 0) - fam0.get("real", 0), fam.get("notReal", 0) - fam0.get("notReal", 0)
    check(f"the soiled modules real, the clean modules and blade patches not a defect ({s}; {dr} more real, {dn} more not)", dr == 28 and dn == 14 * 6 + 6)
    s, made = api("POST", f"/orgs/{ORG}/ai/checkers", {"family": FAMILY})
    rec = wait(lambda: (lambda c: c if c and c.get("status") in ("ready", "failed") else None)(get("ai_checkers", made.get("id", ""))), 900, 5) or {}
    m = rec.get("metrics") or {}
    check(f"a checker learnt ({s}; {rec.get('status')} {rec.get('error') or ''}; {m.get('accuracy')} right, real found {m.get('realRecall')})",
          rec.get("status") == "ready" and (m.get("realRecall") or 0) >= 0.7 and rec.get("inUse") is True)

    print("Every module checked")
    truth = {}
    for n in range(3):
        soiled = [MODS[i][0] for i in rng.choice(len(MODS), 2, replace=False)]
        data, _ = photo(soiled)
        iid = f"{RUN}-new{n}"
        image(iid, data)
        truth[iid] = set(soiled)
    s, q = api("POST", f"/inspections/{P}/check", {"imageIds": list(truth)})
    task = wait(lambda: (lambda w: w if w and w.get("status") in ("done", "failed", "error") else None)(get("work", q.get("taskId", ""))), 600, 3) or {}
    rows = db.execute("select data from records where kind = 'findings' and data->>'projectId' = %s and data->>'origin' = 'checker'", (P,)).fetchall()
    filed = {}
    for (f,) in rows:
        filed.setdefault(f["imageId"], set()).add(f.get("zone", "").replace("module:", ""))
    hits = sum(len(filed.get(i, set()) & t) for i, t in truth.items())
    false = sum(len(filed.get(i, set()) - t) for i, t in truth.items())
    check(f"checked ({s}; {task.get('status')}; {(task.get('result') or {})})", s == 200 and task.get("status") == "done")
    check(f"the soiled modules filed as proposals ({hits} of 6 found, {false} clean ones filed of {6 * 61})", hits >= 5 and false <= 3)
    one = rows[0][0] if rows else {}
    check(f"…each a proposal to review: on its module, the checker's verdict with it ({one.get('defectClass')}, {one.get('zone')}, {one.get('check', {}).get('real')})",
          one.get("reviewStatus") == "unreviewed" and one.get("classKey") == "soiling" and one.get("geometry", {}).get("shape") == "polygon"
          and one.get("check", {}).get("checkerId") == made.get("id"))
    s, again = api("POST", f"/inspections/{P}/check", {"imageIds": list(truth)})
    wait(lambda: (lambda w: w if w and w.get("status") in ("done", "failed", "error") else None)(get("work", again.get("taskId", ""))), 600, 3)
    n2 = db.execute("select count(*) from records where kind = 'findings' and data->>'projectId' = %s and data->>'origin' = 'checker'", (P,)).fetchone()[0]
    check(f"checked again: no second proposal on a module that has one ({len(rows)} → {n2})", n2 == len(rows))
finally:
    cleanup()

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
sys.exit(0 if all(results) else 1)
