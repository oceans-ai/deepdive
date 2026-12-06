"""How good each family's AI is (functions/src/api/ai-levels.ts; the user's decisions 2026-11-24), on made-up records:

  - the bar: shares and a number of images, anything else refused, only by administrators;
  - scoring a measurement on whole images: a defect found when a proposal of its class covers any of it, a proposal
    right when it covers one; a proposal of another class neither;
  - the level: not measured with fewer checked images than the bar asks, assisting at the bar, learning below it;
  - an AI proposal no one accepted is not in the findings export (reports number the same findings); once accepted it is;
  - running on upload: set by administrators; a photo uploaded to an inspection of that family is looked at by itself.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" mcr.microsoft.com/playwright/python:v1.49.0-noble \\
      bash -c "pip install -q requests boto3 pillow 'psycopg[binary]==3.2.3' && python /smoke/ai_levels_smoke.py"
"""
import hashlib, io, json, sys, time
sys.path.insert(0, "/smoke")
import psycopg, requests
from PIL import Image
from stack import PEOPLE, api, s3_delete_prefix, s3_put, sign_in

PG = "postgresql://deepdive:local-dev-password@localhost:5434/deepdive"
RUN = f"lv{int(time.time()) % 100000}"
ORG, FAMILY = "example.com", "wind-visual"
A = PEOPLE["tester@example.com"]
ASSET, P = f"{RUN}-wtg", f"{RUN}-p1"
results = []
db = psycopg.connect(PG, autocommit=True)
put = lambda kind, id, data: db.execute("insert into records (kind, id, data) values (%s, %s, %s) on conflict (kind, id) do update set data = excluded.data",
                                        (kind, id, json.dumps(data)))
get = lambda kind, id: (lambda r: r[0] if r else None)(db.execute("select data from records where kind = %s and id = %s", (kind, id)).fetchone())


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}", flush=True)


def box(x0, y0, x1, y1):
    return [x0, y0, x1, y0, x1, y1, x0, y1]


def family(r):
    return next((f for f in r.get("families", []) if f["family"] == FAMILY), {})


saved = {k: get(k, f"{ORG}~{FAMILY}") for k in ("ai_benchmarks", "ai_levels")}
org_ai = (get("organisations", ORG) or {}).get("ai") or {}
made_project = None
try:
    tok, client = sign_in("tester@example.com"), sign_in("client@client.example")

    print("The bar")
    s, _ = api(client, "PUT", f"/orgs/{ORG}/ai/levels/bar", {"found": 0.5, "right": 0.5, "images": 2})
    check(f"not by a client ({s})", s == 403)
    s, _ = api(tok, "PUT", f"/orgs/{ORG}/ai/levels/bar", {"found": 1.5, "right": 0.5, "images": 2})
    s2, _ = api(tok, "PUT", f"/orgs/{ORG}/ai/levels/bar", {"found": 0.5, "right": 0.5, "images": 0})
    check(f"a share above 1 and no images refused ({s}, {s2})", s == 400 and s2 == 400)
    s, r = api(tok, "PUT", f"/orgs/{ORG}/ai/levels/bar", {"found": 0.5, "right": 0.5, "images": 3})
    check(f"set ({s}: {r})", s == 200 and r["bar"]["images"] == 3)

    print("A measurement scored on whole images")
    put("assets", ASSET, {"assetName": f"Made-up turbine {RUN}", "domain": ORG, "ownerOrg": ORG, "siteId": "demo-site-1", "assetClass": "wind-turbine",
                          "users": [A], "createdBy": A, "deleted": False})
    put("projects", P, {"name": f"Made-up survey {RUN}", "domain": ORG, "ownerOrg": ORG, "assetId": ASSET, "inspectionDate": "2026-11-01", "deleted": False,
                        "methods": ["visual"], "projectType": "visual", "people": {A: {"role": "owner", "readonly": False}}})
    I1, I2 = f"{RUN}-i1", f"{RUN}-i2"
    for iid in (I1, I2):
        put("images", iid, {"projectId": P, "assetId": ASSET, "domain": ORG, "fileName": f"{iid}.jpg", "deleted": False,
                            "mediumFileUrl": f"projects/{P}/medium/{iid}.jpg", "mediumFileSize": {"width": 1000, "height": 800}})
        put("evidence", f"images_{iid}", {"projectId": P, "assetId": ASSET, "domain": ORG, "kind": "image", "source": {"collection": "images", "id": iid},
                                          "reviewStatus": "checked", "tagIds": []})
    truths = [(I1, "crack", box(100, 100, 200, 200)), (I1, "crack", box(600, 600, 650, 650)), (I2, "leading-edge-erosion", box(300, 300, 500, 400))]
    for n, (iid, key, pts) in enumerate(truths):
        put("findings", f"{RUN}-f{n}", {"projectId": P, "assetId": ASSET, "domain": ORG, "imageId": iid, "evidenceId": f"images_{iid}", "kind": "visual",
                                        "defectClass": key, "classKey": key, "standardClassKey": key, "reviewStatus": "checked", "origin": "workspace",
                                        "geometry": {"shape": "rectangle", "points": pts}, "severity": 2})
    put("ai_benchmarks", f"{ORG}~{FAMILY}", {"orgId": ORG, "family": FAMILY, "version": 1, "imageIds": [I1, I2]})
    det = lambda key, pts: {"class": key, "confidence": 0.8, "shape": "rectangle", "points": pts}
    preds = {"results": [
        {"imageId": I1, "detections": [det("crack", box(120, 120, 220, 220)), det("crack", box(800, 100, 900, 200))]},     # one found, one wrong
        {"imageId": I2, "detections": [det("leading-edge-erosion", box(350, 320, 420, 380)), det("crack", box(300, 300, 500, 400))]}]}   # inside it; another class
    path = f"ai/measures/{ORG}/{RUN}/{RUN}-run.json"
    s3_put(path, json.dumps(preds).encode(), "application/json")
    put("ai_runs", f"{RUN}-run", {"projectId": P, "domain": ORG, "engineId": "builtin-open-vocab", "status": "ready", "shadow": True, "measureId": RUN,
                                  "family": FAMILY, "resultsPath": path})
    put("ai_levels", f"{ORG}~{FAMILY}", {"orgId": ORG, "family": FAMILY, "status": "measuring", "measureId": RUN, "runIds": [f"{RUN}-run"],
                                         "engine": {"engineId": "builtin-open-vocab", "model": None}, "testSetVersion": 1})
    s, r = api(tok, "GET", f"/orgs/{ORG}/ai/levels")
    f = family(r)
    sc = f.get("score") or {}
    check(f"scored ({s}): found {sc.get('found')}, right {sc.get('right')} ({sc.get('defects')} defects, {sc.get('proposals')} proposals)",
          s == 200 and sc.get("defects") == 3 and sc.get("proposals") == 4 and abs((sc.get("found") or 0) - 2 / 3) < 1e-6 and sc.get("right") == 0.5)
    check(f"two checked images, the bar asks for three: not measured ({f.get('level')}: {f.get('why')})", f.get("level") == "not-measured")
    api(tok, "PUT", f"/orgs/{ORG}/ai/levels/bar", {"found": 0.5, "right": 0.5, "images": 2})
    f = family(api(tok, "GET", f"/orgs/{ORG}/ai/levels")[1])
    check(f"at the bar: assisting ({f.get('level')})", f.get("level") == "assisting")
    api(tok, "PUT", f"/orgs/{ORG}/ai/levels/bar", {"found": 0.5, "right": 0.6, "images": 2})
    f = family(api(tok, "GET", f"/orgs/{ORG}/ai/levels")[1])
    check(f"below it: learning ({f.get('level')})", f.get("level") == "learning")
    s, r = api(tok, "GET", f"/inspections/{P}/ai-levels")
    il = next((x for x in r.get("levels", []) if x["family"] == FAMILY), {})
    check(f"the inspection's levels say so too ({s}: {il.get('level')})", s == 200 and il.get("level") == "learning")
    s, _ = api(client, "GET", f"/orgs/{ORG}/ai/levels")
    check(f"a client doesn't see them ({s})", s == 403)

    print("An AI proposal no one accepted is not in the export")
    put("findings", f"{RUN}-prop", {"projectId": P, "assetId": ASSET, "domain": ORG, "imageId": I1, "evidenceId": f"images_{I1}", "kind": "visual",
                                    "defectClass": "crack", "classKey": "crack", "reviewStatus": "unreviewed", "origin": "ai", "confidence": 0.6,
                                    "geometry": {"shape": "rectangle", "points": box(10, 10, 40, 40)}, "severity": 4})
    s, r = api(tok, "GET", f"/inspections/{P}/findings-export/columns")
    check(f"three findings, not the proposal ({s}: {r.get('count')})", s == 200 and r.get("count") == 3)
    db.execute("update records set data = data || '{\"aiStatus\": \"accepted\"}'::jsonb where kind = 'findings' and id = %s", (f"{RUN}-prop",))
    s, r = api(tok, "GET", f"/inspections/{P}/findings-export/columns")
    check(f"accepted: four ({r.get('count')})", r.get("count") == 4)

    print("Running on upload")
    s, _ = api(client, "PUT", f"/orgs/{ORG}/ai/levels/{FAMILY}/run-on-upload", {"on": True})
    s2, _ = api(tok, "PUT", f"/orgs/{ORG}/ai/levels/{FAMILY}/run-on-upload", {"on": "yes"})
    check(f"not by a client, not without true or false ({s}, {s2})", s == 403 and s2 == 400)
    s, _ = api(tok, "PUT", f"/orgs/{ORG}/ai/levels/{FAMILY}/run-on-upload", {"on": True})
    f = family(api(tok, "GET", f"/orgs/{ORG}/ai/levels")[1])
    check(f"set ({s}; shown {f.get('runOnUpload')})", s == 200 and f.get("runOnUpload") is True)
    s, r = api(tok, "POST", f"/assets/{ASSET}/inspections", {"name": f"Made-up upload {RUN}", "inspectionDate": "2026-11-02", "projectType": "visual",
                                                             "methods": ["visual"], "profile": {"key": "wind-turbine", "version": 8, "title": "Wind turbine"},
                                                             "classes": [{"tag": "Crack", "profileClassKey": "crack"}]})
    made_project = r.get("id") or r.get("projectId")
    s2, ds = api(tok, "POST", "/datasets", {"projectId": made_project, "name": "Flight", "dataType": "rgb"})
    buf = io.BytesIO(); Image.new("RGB", (640, 480), (200, 200, 205)).save(buf, "JPEG"); data = buf.getvalue()
    meta = [{"name": "made-up.jpg", "type": "image/jpeg", "size": len(data), "fingerprint": hashlib.sha256(data).hexdigest()[:32]}]
    s3_, up = api(tok, "POST", f"/inspections/{made_project}/uploads", {"dataSetPath": ds.get("path"), "files": meta})
    x = (up.get("files") or [{}])[0]
    requests.put(x["uploadUrl"], data=data, headers={"content-type": "image/jpeg"}, timeout=120).raise_for_status()
    api(tok, "POST", f"/inspections/{made_project}/uploads/stored", {"ids": [x["id"]]})
    run = None
    for _ in range(60):
        rows = db.execute("select data from records where kind = 'ai_runs' and data->>'projectId' = %s", (made_project,)).fetchall()
        run = rows[0][0] if rows else None
        if run:
            break
        time.sleep(3)
    img = get("images", x["id"]) or {}
    check(f"the new photo looked at by itself ({run and run.get('engineId')}, {run and run.get('total')} image; marked {img.get('aiOnUpload')})",
          bool(run) and run.get("total") == 1 and img.get("aiOnUpload") is True and not run.get("shadow"))
finally:
    db.execute("update records set data = data - 'ai' || %s::jsonb where kind = 'organisations' and id = %s", (json.dumps({"ai": org_ai} if org_ai else {}), ORG))
    for k, v in saved.items():
        if v is None:
            db.execute("delete from records where kind = %s and id = %s", (k, f"{ORG}~{FAMILY}"))
        else:
            put(k, f"{ORG}~{FAMILY}", v)
    for pid in filter(None, [P, made_project]):
        db.execute("delete from records where kind in ('findings', 'images', 'evidence', 'annotations', 'datasets', 'tags', 'ai_runs') and data->>'projectId' = %s", (pid,))
        db.execute("delete from records where kind = 'projects' and id = %s", (pid,))
        s3_delete_prefix(f"projects/{pid}/")
    db.execute("delete from records where kind = 'evidence' and id like %s", (f"images_{RUN}%",))
    db.execute("delete from records where kind in ('findings', 'ai_runs') and id like %s", (f"{RUN}%",))
    db.execute("delete from records where kind = 'assets' and id = %s", (ASSET,))
    s3_delete_prefix(f"ai/measures/{ORG}/{RUN}/")

print(f"{sum(results)}/{len(results)} checks passed")
sys.exit(0 if all(results) else 1)
