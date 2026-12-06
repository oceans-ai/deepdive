"""Uploads (the work queue plan, step A slice 4): big files in parts that carry on, and one upload at a time
(functions/src/api/multipart.ts, signed-uploads.ts, filelinks.ts; frontend services/signed-put.ts putParts,
services/tasks.service.ts uploadTurn), on the dev stack with made-up files:

  - a data set's 70 MB file: sent in parts (5 of 16 MB); two sent, then the page "closes"; the same file sent again:
    the same upload, the store already has two parts; the rest sent, put together, stored, its size right;
  - the upload's token: someone else's sign-in refused (403); parts outside the file refused (400); putting together
    before all parts are there refused (409);
  - a small file whose bytes arrived but which wasn't marked stored (the page closed in between): sent again, it is
    taken as done and marked stored, nothing sent twice;
  - a 3D model's 70 MB source: two parts sent, then the same file again with `resume`: the same model, its two parts
    kept; finished and recorded (tiling queued);
  - one upload at a time: two tabs of one person: the second's turn waits until the first's ends;
  - a part sent from the browser itself (the file store takes the app's cross-origin PUT to a part link).

Made-up records and files; removes them.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 requests boto3 'psycopg[binary]==3.2.3' && python /smoke/upload_parts_smoke.py"
"""
import hashlib, json, os, sys, time
sys.path.insert(0, "/smoke")
import psycopg, requests
from playwright.sync_api import sync_playwright
from stack import PEOPLE, open_signed_in, s3_client, s3_delete_prefix

KC, API = "http://localhost:8180/realms/deepdive", "http://localhost:5014/v1"
PG = "postgresql://deepdive:local-dev-password@localhost:5434/deepdive"
RUN = f"up{int(time.time()) % 100000}"
P = f"{RUN}-p"
SET = f"projects/{P}/folders/s1"
ASSET = "demo-turbine-b07"
owner = PEOPLE["tester@example.com"]
MB = 1024 ** 2
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}")


def token(email):
    return requests.post(f"{KC}/protocol/openid-connect/token", data={"grant_type": "password", "client_id": "deepdive-app", "username": email,
                                                                    "password": "local-dev-password"}, timeout=30).json()["access_token"]


TA, TB = token("tester@example.com"), token("reviewer@example.com")
call = lambda method, path, body=None, tok=TA: requests.request(method, f"{API}{path}", json=body, headers={"Authorization": f"Bearer {tok}"}, timeout=120)
db = psycopg.connect(PG, autocommit=True)
put = lambda kind, id, data: db.execute("insert into records (kind, id, data) values (%s, %s, %s) on conflict (kind, id) do update set data = excluded.data",
                                        (kind, id, json.dumps(data)))
BIG = os.urandom(70 * MB)
FP = hashlib.sha256(BIG).hexdigest()[:40]


def send(m, data, parts):
    links = call("POST", "/uploads/multipart/links", {"token": m["token"], "parts": parts}).json()["links"]
    for n in parts:
        body = data[(n - 1) * m["partSize"]: n * m["partSize"]]
        r = requests.put(links[str(n)], data=body, headers={"Content-Type": "application/octet-stream"}, timeout=300)
        assert r.status_code < 300, (n, r.status_code, r.text[:200])


def status(m):
    return call("POST", "/uploads/multipart/status", {"token": m["token"]}).json()


s3 = s3_client()
BUCKET = os.environ.get("S3_BUCKET", "deepdive")
size_of = lambda path: s3.head_object(Bucket=BUCKET, Key=path)["ContentLength"]
model_id = None
extra = []
try:
    put("projects", P, {"name": f"Uploads {RUN}", "domain": "example.com", "assetId": ASSET, "inspectionDate": "2026-06-16",
                        "createdBy": owner, "people": {owner: {"role": "owner"}}, "deleted": False})
    put("datasets", SET, {"projectId": P, "name": "Parts (e2e)", "kind": "dataset", "dataType": "video"})
    time.sleep(1)
    files = [{"name": f"{RUN}.mp4", "type": "video/mp4", "size": len(BIG), "fingerprint": FP, "kind": "video"}]

    print("A big file in parts, carried on")
    f1 = call("POST", f"/inspections/{P}/uploads", {"dataSetPath": SET, "files": files}).json()["files"][0]
    m1 = f1.get("multipart") or {}
    check(f"sent in parts ({m1.get('parts')} of {round((m1.get('partSize') or 0) / MB)} MB, no single link)", m1.get("parts") == 5 and not f1.get("uploadUrl"))
    send(m1, BIG, [1, 2])
    f2 = call("POST", f"/inspections/{P}/uploads", {"dataSetPath": SET, "files": files}).json()["files"][0]
    m2 = f2.get("multipart") or {}
    st = status(m2)
    check(f"the same file again: the same record, the store has its two parts ({[p['n'] for p in st['parts']]})",
          f2.get("id") == f1.get("id") and [p["n"] for p in st["parts"]] == [1, 2])

    print("The upload's token")
    r = call("POST", "/uploads/multipart/status", {"token": m2["token"]}, TB)
    check(f"someone else: refused ({r.status_code})", r.status_code == 403)
    r = call("POST", "/uploads/multipart/links", {"token": m2["token"], "parts": [9]})
    check(f"a part outside the file: refused ({r.status_code})", r.status_code == 400)
    r = call("POST", "/uploads/multipart/complete", {"token": m2["token"]})
    check(f"put together before all parts are there: refused ({r.status_code}, {r.json().get('message', '')})", r.status_code == 409)

    send(m2, BIG, [3, 4, 5])
    r = call("POST", "/uploads/multipart/complete", {"token": m2["token"]})
    s = call("POST", f"/inspections/{P}/uploads/stored", {"ids": [f2["id"]], "kind": "videos"}).json()
    check(f"the rest sent, put together and stored ({r.status_code}, {s['files'].get(f2['id'])}, {size_of(f1['path'])} bytes)",
          r.status_code == 200 and s["files"].get(f2["id"]) == "stored" and size_of(f1["path"]) == len(BIG))

    print("Arrived, but not marked stored")
    small = os.urandom(200_000)
    sf = [{"name": f"{RUN}.jpg", "type": "image/jpeg", "size": len(small), "fingerprint": hashlib.sha256(small).hexdigest()[:40]}]
    a = call("POST", f"/inspections/{P}/uploads", {"dataSetPath": SET, "files": sf}).json()["files"][0]
    requests.put(a["uploadUrl"], data=small, headers={"Content-Type": "image/jpeg"}, timeout=60)
    b = call("POST", f"/inspections/{P}/uploads", {"dataSetPath": SET, "files": sf}).json()["files"][0]
    rec = db.execute("select data from records where kind = 'images' and id = %s", (a["id"],)).fetchone()[0]
    check(f"sent again: done, marked stored, nothing to send ({b.get('state')}, {rec.get('upload', {}).get('state')})",
          b.get("state") == "done" and not b.get("uploadUrl") and rec.get("upload", {}).get("state") == "stored")

    print("A 3D model carried on")
    body = {"title": f"Parts {RUN}", "fileName": f"{RUN}.glb", "size": len(BIG)}
    mm = call("POST", f"/assets/{ASSET}/models", body).json()
    model_id = mm.get("modelId")
    send(mm["multipart"], BIG, [1, 2])
    mm2 = call("POST", f"/assets/{ASSET}/models", {**body, "resume": model_id}).json()
    st = status(mm2["multipart"])
    check(f"the same file with resume: the same model, its two parts kept ({mm2.get('resumed')}, {[p['n'] for p in st['parts']]})",
          mm2.get("modelId") == model_id and mm2.get("resumed") is True and [p["n"] for p in st["parts"]] == [1, 2])
    other = call("POST", f"/assets/{ASSET}/models", {**body, "size": len(BIG) - 1, "resume": model_id}).json()
    check("another file with the same resume: a new model", other.get("modelId") not in (None, model_id) and other.get("resumed") is False)
    db.execute("delete from records where kind = 'models' and id = %s", (other.get("modelId"),))
    send(mm2["multipart"], BIG, [3, 4, 5])
    call("POST", "/uploads/multipart/complete", {"token": mm2["multipart"]["token"]})
    r = call("POST", f"/models/{model_id}/source", {"engine": "auto"})
    rec = db.execute("select data from records where kind = 'models' and id = %s", (model_id,)).fetchone()[0]
    check(f"finished and recorded, tiling queued ({r.status_code}, {rec.get('tiling', {}).get('status')}, {rec.get('source', {}).get('sizeMB')} MB)",
          r.status_code == 200 and rec.get("tiling", {}).get("status") == "queued" and round(rec.get("source", {}).get("sizeMB", 0)) == 70)
    del BIG

    print("One upload at a time")
    with sync_playwright() as p:
        br = p.chromium.launch()
        ctx, a_page, errors = open_signed_in(br, "tester@example.com", wait_ms=2500, viewport={"width": 1280, "height": 800})
        try:
            b_page = ctx.new_page()
            b_page.goto("http://localhost:4200/dashboard/home", wait_until="load")
            TASKS = "window.ng.getComponent(document.querySelector('app-background-tasks')).tasks"
            for pg in (a_page, b_page):
                pg.wait_for_selector("app-background-tasks", state="attached", timeout=30000); pg.wait_for_timeout(1500)
            a_page.evaluate(f"() => {{ window.__endA = null; {TASKS}.uploadTurn().then(end => window.__endA = end); }}")
            a_page.wait_for_function("() => !!window.__endA", timeout=10000)
            b_page.evaluate(f"() => {{ window.__gotB = false; {TASKS}.uploadTurn().then(end => {{ window.__gotB = true; end(); }}); }}")
            b_page.wait_for_timeout(2500)
            waited = b_page.evaluate("() => window.__gotB") is False
            a_page.evaluate("() => window.__endA()")
            b_page.wait_for_function("() => window.__gotB === true", timeout=10000)
            check("two tabs: the second's turn waits until the first's ends", waited)
            # a part sent by the browser, as the app does (services/signed-put.ts putParts)
            bm = call("POST", f"/assets/{ASSET}/models", {"title": f"Browser parts {RUN}", "fileName": f"{RUN}-b.glb", "size": 70 * MB}).json()
            extra.append(bm.get("modelId"))
            link = call("POST", "/uploads/multipart/links", {"token": bm["multipart"]["token"], "parts": [1]}).json()["links"]["1"]
            got = a_page.evaluate("async (url) => { const r = await fetch(url, { method: 'PUT', body: new Blob([new Uint8Array(16 * 1024 * 1024)]), headers: { 'Content-Type': 'application/octet-stream' } }); return r.status; }", link)
            st = status(bm["multipart"])
            check(f"a part sent from the browser arrives ({got}, {[p['n'] for p in st['parts']]})", got < 300 and [p["n"] for p in st["parts"]] == [1])
            check(f"no page errors ({errors[:2]})", not errors)
        finally:
            ctx.close(); br.close()
finally:
    for kind in ("images", "videos"):
        for (i, d) in db.execute("select id, data from records where kind = %s and data->>'projectId' = %s", (kind, P)).fetchall():
            path = (d.get("upload") or {}).get("path")
            if path:
                try: s3.delete_object(Bucket=BUCKET, Key=path)
                except Exception: pass
            db.execute("delete from records where kind = %s and id = %s", (kind, i))
    if model_id:
        s3_delete_prefix(f"models-source/{model_id}/")
        db.execute("delete from records where kind = 'work' and data->>'subject' = %s", (f"models/{model_id}",))
        db.execute("delete from records where kind = 'models' and id = %s", (model_id,))
    for mid in extra:
        if mid:
            s3_delete_prefix(f"models-source/{mid}/")
            db.execute("delete from records where kind = 'models' and id = %s", (mid,))
    db.execute("delete from records where id like %s", (f"{RUN}%",))
    db.execute("delete from records where kind = 'datasets' and id = %s", (SET,))
    for k in ("tags", "audit", "evidence"):
        db.execute("delete from records where kind = %s and data->>'projectId' = %s", (k, P))

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
