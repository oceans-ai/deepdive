"""Detection runs on the detector contract, F4a (functions/src/api/ai-detect.ts, services/ai-detector), on made-up
records and a made-up picture:

  - refused: an inspection without classes that match the catalogue; an engine that isn't the organisation's; someone
    who can't edit; no images;
  - a run end to end with the built-in open-vocabulary detector: queued (work kind detect), sent, its progress and its
    readiness reported back (what it finds in a made-up picture is not checked: that is the models' quality);
  - what an engine reports is written exactly: proposals on the image (a thermal image's as thermal) with where they came
    from (engine, model, version, confidence, its class key), their findings following with origin ai; a class the
    inspection doesn't have left out; run again: its unconfirmed proposals replaced, a confirmed one kept; a wrong token
    refused;
  - Review's Run AI menu offers the first look (on a thermal inspection too), and starts it.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \\
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 requests boto3 pillow 'psycopg[binary]==3.2.3' && python /smoke/ai_detect_smoke.py"
"""
import hashlib, io, json, sys, time
sys.path.insert(0, "/smoke")
import psycopg, requests
from PIL import Image, ImageDraw
from playwright.sync_api import sync_playwright
from stack import API, PEOPLE, api, ensure_person, open_signed_in, remove_person, s3_delete_prefix, s3_put, sign_in

PG = "postgresql://deepdive:local-dev-password@localhost:5434/deepdive"
RUN = f"dt{int(time.time()) % 100000}"
A = PEOPLE["tester@example.com"]
ORG = "example.com"
ASSET, P, PN = f"{RUN}-blk", f"{RUN}-p1", f"{RUN}-pn"
SET, TSET = f"projects/{P}/folders/{RUN}-rgb", f"projects/{P}/folders/{RUN}-ir"
OUTSIDER = f"dt-outsider-{RUN}@example.com"
APP = "http://localhost:4200"
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}", flush=True)


db = psycopg.connect(PG, autocommit=True)
put = lambda kind, id, data: db.execute("insert into records (kind, id, data) values (%s, %s, %s) on conflict (kind, id) do update set data = excluded.data",
                                        (kind, id, json.dumps(data)))
get = lambda kind, id: (lambda r: r[0] if r else None)(db.execute("select data from records where kind = %s and id = %s", (kind, id)).fetchone())


def wait(cond, secs, step=1):
    end = time.time() + secs
    while time.time() < end:
        try:
            v = cond()
            if v: return v
        except Exception:
            pass
        time.sleep(step)
    return None


def picture(thermal=False):
    """A made-up rooftop of solar panels, one with a brown smudge (visual), or a heat map with one bright cell (thermal)."""
    im = Image.new("RGB", (1280, 960), (40, 40, 60) if thermal else (120, 120, 120))
    d = ImageDraw.Draw(im)
    for r in range(4):
        for c in range(6):
            x, y = 80 + c * 190, 80 + r * 210
            d.rectangle([x, y, x + 170, y + 190], fill=(60, 50, 90) if thermal else (30, 45, 90), outline=(200, 200, 200))
    if thermal:
        d.ellipse([500, 300, 530, 330], fill=(255, 240, 200))
    else:
        d.ellipse([480, 290, 600, 380], fill=(110, 85, 50))
    b = io.BytesIO(); im.save(b, "JPEG", quality=85)
    return b.getvalue()


try:
    put("assets", ASSET, {"assetName": f"Made-up block {RUN}", "domain": ORG, "ownerOrg": ORG, "siteId": "demo-site-1", "assetClass": "solar-block",
                          "users": [A], "createdBy": A, "deleted": False})
    for pid in (P, PN):
        put("projects", pid, {"name": f"Made-up survey {RUN}{'' if pid == P else ' (no classes)'}", "domain": ORG, "ownerOrg": ORG, "assetId": ASSET,
                              "inspectionDate": "2026-11-17", "deleted": False, "methods": ["thermal"], "projectType": "thermal",
                              "people": {A: {"role": "owner", "readonly": False}}})
    put("datasets", SET, {"projectId": P, "name": "Visual", "dataType": "rgb"})
    put("datasets", TSET, {"projectId": P, "name": "Thermal", "dataType": "thermal"})
    lv = [{"level": 1, "label": "Monitor", "condition": "minor"}]
    put("tags", f"{RUN}-classes", {"projectId": P, "tags": [
        {"id": "c1", "tag": "Soiling", "profileClassKey": "soiling", "levels": lv, "status": "active"},
        {"id": "c2", "tag": "Hot spot (cell)", "profileClassKey": "hot-spot", "levels": lv, "status": "active"},
        {"id": "c3", "tag": "Made-up local note", "levels": lv, "status": "active"}]})
    img = {}
    for key, folder, thermal in (("rgb", SET, False), ("ir", TSET, True)):
        iid = f"{RUN}-{key}"
        path = f"images/projects/{RUN}/{key}.jpg"
        s3_put(path, picture(thermal), "image/jpeg")
        put("images", iid, {"projectId": P, "assetId": ASSET, "domain": ORG, "folderPath": folder, "fileUrl": path, "mediumFileUrl": path, "thumbFileUrl": path,
                            "fileName": f"{key}.jpg", "type": "image/jpeg", "deleted": False, "mediumFileSize": {"width": 1280, "height": 960},
                            "originalFileSize": {"width": 1280, "height": 960}, **({"camera": "thermal"} if thermal else {})})
        put("evidence", f"images_{iid}", {"projectId": P, "assetId": ASSET, "domain": ORG, "kind": "image", "title": f"{key}.jpg", "folderPath": folder,
                                          "source": {"collection": "images", "id": iid}, "fileUrl": path, "thumbUrl": path, "tagIds": []})
        img[key] = iid
    tok = sign_in("tester@example.com")

    print("Refused")
    s, e = api(tok, "POST", f"/inspections/{PN}/detect", {"scope": "all"})
    check(f"no images or classes to look for ({s}: {e.get('message')})", s == 400)
    s, e = api(tok, "POST", f"/inspections/{P}/detect", {"scope": "all", "engineId": "not-an-engine"})
    check(f"an engine that isn't the organisation's ({s}: {e.get('message')})", s == 400)
    s, e = api(tok, "POST", f"/inspections/{P}/detect", {"scope": "dataSet", "dataSet": f"projects/{P}/folders/none"})
    check(f"a data set with no images ({s})", s == 400)
    ensure_person(OUTSIDER)
    s, _ = api(sign_in(OUTSIDER, "made-up-pass-1"), "POST", f"/inspections/{P}/detect", {"scope": "all"})
    check(f"someone who can't edit ({s})", s in (403, 404))

    print("A run end to end with the built-in detector")
    s, r = api(tok, "POST", f"/inspections/{P}/detect", {"scope": "all"})
    run_id = r.get("runId")
    check(f"queued ({s}): {r.get('images')} images, classes {r.get('classes')} (the local one without a catalogue class left out)",
          s == 200 and r.get("images") == 2 and sorted(r.get("classes") or []) == ["Hot spot (cell)", "Soiling"])
    run = wait(lambda: (lambda x: x if x and x.get("status") in ("ready", "failed") else None)(get("ai_runs", run_id)), 600, 2) or {}
    check(f"reported back ({run.get('status')}, {run.get('error') or ''}): {run.get('done')} of {run.get('total')} images, {run.get('found')} proposals, {run.get('unread')} unread, model {run.get('model')!r}",
          run.get("status") == "ready" and run.get("done") == 2 and run.get("unread") == 0 and "OWLv2" in str(run.get("model")))
    s, rr = api(tok, "GET", f"/inspections/{P}/detect-runs")
    check(f"listed ({s}), without its token", s == 200 and any(x["id"] == run_id for x in rr.get("runs") or []) and "reportHash" not in json.dumps(rr))

    print("What an engine reports, written exactly")
    token = f"made-up-token-{RUN}"
    RID = f"{RUN}-run"
    put("ai_runs", RID, {"projectId": P, "assetId": ASSET, "domain": ORG, "engineId": "builtin-open-vocab", "status": "processing", "total": 2, "done": 0,
                         "classes": ["soiling", "hot-spot"], "jobId": f"{RUN}-job", "reportHash": hashlib.sha256(token.encode()).hexdigest()})
    rep = lambda body: requests.post(f"{API}/ai/detect/report", json=body, timeout=30)
    bad = rep({"jobId": f"{RUN}-job", "token": "wrong", "status": "ready", "results": []})
    check(f"a wrong token refused ({bad.status_code})", bad.status_code == 403)
    res = [{"imageId": img["rgb"], "detections": [
              {"class": "soiling", "confidence": 0.61, "shape": "polygon", "points": [480, 290, 600, 290, 600, 380, 480, 380]},
              {"class": "glass-breakage", "confidence": 0.9, "shape": "rectangle", "points": [10, 10, 50, 10, 50, 50, 10, 50]}]},
           {"imageId": img["ir"], "detections": [{"class": "hot-spot", "confidence": 0.44, "shape": "polygon", "points": [500, 300, 530, 300, 530, 330, 500, 330]}]}]
    ok = rep({"jobId": f"{RUN}-job", "token": token, "status": "ready", "results": res, "model": "made-up-model", "version": "7"})
    rr = get("ai_runs", RID) or {}
    check(f"accepted ({ok.status_code}): run ready, {rr.get('found')} proposals (the class the inspection lacks left out)", ok.status_code == 200 and rr.get("status") == "ready" and rr.get("found") == 2)
    ann = lambda key: (lambda r: r[0] | {"id": r[1]} if r else {})(db.execute("select data, id from records where kind = 'annotations' and data->>'imageId' = %s", (img[key],)).fetchone())
    vis = [p for p in ann("rgb").get("polygons") or [] if p.get("ai", {}).get("runId") == RID]
    th = [p for p in ann("ir").get("thermalPolygons") or [] if p.get("ai", {}).get("runId") == RID]
    check(f"proposals on the images: visual {[(p['tag'], p['ai']['proposed']['classKey']) for p in vis]}, thermal {[p['tag'] for p in th]}",
          [p["tag"] for p in vis] == ["Soiling"] and [p["tag"] for p in th] == ["Hot spot (cell)"] and vis[0]["ai"]["model"] == "made-up-model" and vis[0]["ai"]["version"] == "7")
    fid = f"{ann('rgb')['id']}_{vis[0]['id']}" if vis else None
    f = wait(lambda: get("findings", fid), 30) or {}
    check(f"its finding followed: origin {f.get('origin')}, {f.get('defectClass')}, {f.get('ai', {}).get('confidence')} sure", f.get("origin") == "ai" and f.get("defectClass") == "Soiling"
          and f.get("ai", {}).get("confidence") == 0.61)
    # a reviewer confirms the soiling; a new run replaces only unconfirmed proposals
    db.execute("update records set data = jsonb_set(data, '{polygons}', (select jsonb_agg(case when p->>'id' = %s then p || '{\"verifiedAnnotations\": true}' else p end) "
               "from jsonb_array_elements(data->'polygons') p)) where kind = 'annotations' and data->>'imageId' = %s", (vis[0]["id"], img["rgb"]))
    db.execute("update records set data = data || %s where kind = 'ai_runs' and id = %s", (json.dumps({"status": "processing", "reportHash": hashlib.sha256(token.encode()).hexdigest()}), RID))
    ok = rep({"jobId": f"{RUN}-job", "token": token, "status": "ready", "model": "made-up-model", "version": "8",
              "results": [{"imageId": img["rgb"], "detections": [{"class": "soiling", "confidence": 0.7, "shape": "polygon", "points": [100, 100, 200, 100, 200, 200, 100, 200]}]},
                          {"imageId": img["ir"], "detections": []}]})
    vis2 = [p for p in ann("rgb").get("polygons") or [] if p.get("aiEngineGenerated")]
    th2 = [p for p in ann("ir").get("thermalPolygons") or [] if p.get("aiEngineGenerated")]
    check(f"run again ({ok.status_code}): the confirmed proposal kept, the new one added ({[(p['ai']['version'], p.get('verifiedAnnotations')) for p in vis2]}); "
          f"the thermal one not confirmed replaced by nothing ({len(th2)})",
          sorted((p["ai"]["version"], bool(p.get("verifiedAnnotations"))) for p in vis2) == [("7", True), ("8", False)] and not th2)

    print("Review")
    with sync_playwright() as p:
        b = p.chromium.launch()
        ctx, page, errors = open_signed_in(b, "tester@example.com", wait_ms=2000, viewport={"width": 1440, "height": 1000})
        page.goto(f"{APP}/dashboard/projects/{P}/review?item=images_{img['ir']}", wait_until="load")
        ai = page.locator("button.ai")
        check("Run AI shown on a thermal inspection", wait(lambda: ai.count() == 1, 60))
        ai.click()
        check("its menu offers the first look", wait(lambda: page.locator("[data-act=detect-image]").count() == 1, 10))
        page.screenshot(path="/out/ai-first-look-menu.png")
        n0 = db.execute("select count(*) from records where kind = 'ai_runs' and data->>'projectId' = %s", (P,)).fetchone()[0]
        page.locator("[data-act=detect-image]").click()
        check("started from Review (a run queued)", wait(lambda: db.execute("select count(*) from records where kind = 'ai_runs' and data->>'projectId' = %s", (P,)).fetchone()[0] > n0, 15))
        check(f"no page errors ({errors[:2]})", not errors)
        b.close()
    wait(lambda: all(x[0] in ("ready", "failed") for x in db.execute("select data->>'status' from records where kind = 'ai_runs' and data->>'projectId' = %s", (P,)).fetchall()), 300, 2)
finally:
    s3_delete_prefix(f"images/projects/{RUN}/")
    db.execute("delete from records where kind in ('findings', 'images', 'evidence', 'annotations', 'tags', 'ai_runs') and (id like %s or data->>'projectId' like %s or id like %s)",
               (f"{RUN}-%", f"{RUN}-%", f"images_{RUN}-%"))
    db.execute("delete from records where kind = 'datasets' and id like %s", (f"projects/{P}/%",))
    db.execute("delete from records where kind in ('projects', 'assets') and id like %s", (f"{RUN}-%",))
    db.execute("delete from records where kind = 'work' and data->>'projectId' like %s", (f"{RUN}-%",))
    remove_person(OUTSIDER)

print(f"\n{sum(results)}/{len(results)} checks passed")
sys.exit(0 if all(results) else 1)
