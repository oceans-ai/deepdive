"""Using trained models, F4a part 2c (functions/src/api/ai-models.ts, ai-detect.ts, ai-trials.ts; services/ai-detector
trained.py, services/ai-trainer evaluate), on made-up thermal pictures (module grids with bright hot spots and diode
stripes):

  - a first model: a candidate, not compared (none in use), on trial for a new inspection; Run AI with "your model"
    refused while none is in use;
  - used (Use): in use for the inspection's kind of asset; can't be retired while in use; Run AI › Your model finds the
    made-up defects as proposals named by its family and version;
  - a second model: compared by itself with the one in use on its own held-out test images; on trial: a first look run
    on a new inspection also runs it quietly (a shadow run, its results in storage, no proposals); its trial scored once
    the images are reviewed, beside the engine in use's proposals;
  - used in its place (confirmed when it scores lower); the one before kept; gone back to it; stopped;
  - Admin › AI shows which is in use, the comparison and the trial; Review's Run AI offers Your model.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \\
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 requests boto3 numpy pillow 'psycopg[binary]==3.2.3' && python /smoke/ai_promote_smoke.py"
"""
import hashlib, io, json, sys, time
sys.path.insert(0, "/smoke")
import numpy as np
import psycopg
from PIL import Image
from playwright.sync_api import sync_playwright
from stack import APP, PEOPLE, api as _api, open_signed_in, s3_delete_prefix, s3_keys, s3_put, sign_in

PG = "postgresql://deepdive:local-dev-password@localhost:5434/deepdive"
A = PEOPLE["tester@example.com"]
ORG = "example.com"
W, H, N, N2 = 640, 512, 40, 8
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


def picture(rng):
    """A made-up thermal picture of module rows: some modules with a bright hot spot, some with a bright stripe (a diode)."""
    a = rng.normal(55, 4, (H, W))
    defects = []
    for row in range(4):
        y0 = 30 + row * 120
        for col in range(9):
            x0 = 20 + col * 68
            a[y0:y0 + 100, x0:x0 + 60] = rng.normal(95, 3, (100, 60))
            r = rng.random()
            if r < 0.08:
                s = int(rng.integers(8, 15)); x, y = x0 + int(rng.integers(5, 60 - s - 5)), y0 + int(rng.integers(5, 100 - s - 5))
                a[y:y + s, x:x + s] = rng.normal(235, 6, (s, s))
                defects.append(("hot-spot", [x, y, x + s, y, x + s, y + s, x, y + s]))
            elif r < 0.13:
                x = x0 + 20 * int(rng.integers(0, 3))
                a[y0:y0 + 100, x:x + 20] = rng.normal(165, 4, (100, 20))
                defects.append(("bypass-diode", [x, y0, x + 20, y0, x + 20, y0 + 100, x, y0 + 100]))
    img = Image.fromarray(np.clip(a, 0, 255).astype(np.uint8)).convert("RGB")
    b = io.BytesIO(); img.save(b, "JPEG", quality=92)
    return b.getvalue(), defects


def split_of(key):
    """The side of the training set a picture goes to (functions/src/ai-training-set.ts splitOf: a fixed hash)."""
    v = int(hashlib.sha256(key.encode()).hexdigest()[:8], 16) / 0xffffffff
    return "train" if v < 0.8 else "val" if v < 0.9 else "test"


# the pictures are the same every run (seed 11), their ids aren't: pick the run's name so the held-out test side gets
# pictures with defects, else the second model has nothing to be compared on (and rightly says so)
_counts = (lambda rng: [len(picture(rng)[1]) for _ in range(N)])(np.random.default_rng(11))
_t = int(time.time()) % 100000
while sum(c for n, c in enumerate(_counts) if split_of(f"img:tp{_t}-i{n}") == "test") < 3:
    _t += 1
RUN = f"tp{_t}"
ASSET, P, P2 = f"{RUN}-blk", f"{RUN}-p1", f"{RUN}-p2"
TSET, TSET2 = f"projects/{P}/folders/{RUN}-ir", f"projects/{P2}/folders/{RUN}-ir"


_signed = {}


def api(method, path, body=None, **kw):
    """The tester's calls, signed in again every few minutes (training outlasts a sign-in)."""
    if time.time() - _signed.get("at", 0) > 180:
        _signed.update(at=time.time(), tok=sign_in("tester@example.com"))
    return _api(_signed["tok"], method, path, body, **kw)


def model(mid):
    return get("ai_models", mid) or {}


def train(set_id, epochs):
    s, m = api("POST", f"/orgs/{ORG}/ai/models", {"trainingSetId": set_id, "params": {"epochs": epochs}})
    if m.get("id"): made_models.append(m["id"])
    rec = wait(lambda: (lambda x: x if x.get("status") in ("ready", "failed") else None)(model(m.get("id"))), 1500, 5) or {}
    return s, {**rec, "id": m.get("id")}


def runs_of(pid):
    return [r[0] for r in db.execute("select data || jsonb_build_object('id', id) from records where kind = 'ai_runs' and data->>'projectId' = %s", (pid,)).fetchall()]


def settled(pid, secs=600):
    return wait(lambda: (lambda rs: rs if rs and all(r.get("status") in ("ready", "failed") for r in rs) else None)(runs_of(pid)), secs, 3) or runs_of(pid)


def proposals(pid):
    out = []
    for (d,) in db.execute("select data from records where kind = 'annotations' and data->>'projectId' = %s", (pid,)).fetchall():
        out += [p for p in (d.get("polygons") or []) + (d.get("thermalPolygons") or []) if p.get("ai")]
    return out


made_sets, made_models = [], []
parked = []
try:
    # the organisation's own solar thermal models in use, set aside for the test (put back after)
    for (mid, d) in db.execute("select id, data from records where kind = 'ai_models' and data->>'orgId' = %s and data->>'family' = 'solar-thermal' and data->>'stage' = 'active'", (ORG,)).fetchall():
        parked.append(mid)
        db.execute("update records set data = jsonb_set(data, '{stage}', '\"previous\"') where kind = 'ai_models' and id = %s", (mid,))
    put("assets", ASSET, {"assetName": f"Made-up block {RUN}", "domain": ORG, "ownerOrg": ORG, "siteId": "demo-site-1", "assetClass": "solar-block", "users": [A], "createdBy": A, "deleted": False})
    lv = [{"level": 1, "label": "Monitor", "condition": "minor"}]
    for pid, ts in ((P, TSET), (P2, TSET2)):
        put("projects", pid, {"name": f"Made-up survey {RUN} {pid[-2:]}", "domain": ORG, "ownerOrg": ORG, "assetId": ASSET, "inspectionDate": "2026-11-01", "deleted": False,
                              "methods": ["thermal"], "projectType": "thermal", "people": {A: {"role": "owner", "readonly": False}}})
        put("datasets", ts, {"projectId": pid, "name": "Thermal", "dataType": "thermal"})
        put("tags", f"{RUN}-classes-{pid[-2:]}", {"projectId": pid, "tags": [
            {"id": "c1", "tag": "Hot spot (cell)", "profileClassKey": "hot-spot", "levels": lv, "status": "active"},
            {"id": "c2", "tag": "Bypass diode", "profileClassKey": "bypass-diode", "levels": lv, "status": "active"}]})
    rng = np.random.default_rng(11)
    for n in range(N):
        iid = f"{RUN}-i{n}"
        data, defects = picture(rng)
        s3_put(f"projects/{P}/medium/{iid}.jpg", data, "image/jpeg")
        put("images", iid, {"projectId": P, "assetId": ASSET, "domain": ORG, "folderPath": TSET, "fileName": f"made-up-{n}.jpg", "deleted": False, "camera": "thermal",
                            "mediumFileUrl": f"projects/{P}/medium/{iid}.jpg", "mediumFileSize": {"width": W, "height": H}})
        put("evidence", f"images_{iid}", {"projectId": P, "assetId": ASSET, "domain": ORG, "kind": "image", "title": iid, "source": {"collection": "images", "id": iid},
                                          "reviewStatus": "reviewed", "tagIds": []})
        for k, (cls, pts) in enumerate(defects):
            put("findings", f"{RUN}-f{n}-{k}", {"projectId": P, "assetId": ASSET, "domain": ORG, "imageId": iid, "evidenceId": f"images_{iid}", "kind": "thermal",
                                                "defectClass": cls, "classKey": cls, "standardClassKey": cls, "reviewStatus": "reviewed", "origin": "workspace",
                                                "geometry": {"shape": "rectangle", "points": pts}, "severity": 2})
    # the new inspection: pictures no one has looked at yet (their defects known to the test)
    truth = {}
    for n in range(N2):
        iid = f"{RUN}-n{n}"
        data, defects = picture(rng)
        truth[iid] = defects
        s3_put(f"projects/{P2}/medium/{iid}.jpg", data, "image/jpeg")
        put("images", iid, {"projectId": P2, "assetId": ASSET, "domain": ORG, "folderPath": TSET2, "fileName": f"new-{n}.jpg", "deleted": False, "camera": "thermal",
                            "mediumFileUrl": f"projects/{P2}/medium/{iid}.jpg", "mediumFileSize": {"width": W, "height": H}})
        put("evidence", f"images_{iid}", {"projectId": P2, "assetId": ASSET, "domain": ORG, "kind": "image", "title": iid, "source": {"collection": "images", "id": iid},
                                          "reviewStatus": "unreviewed", "tagIds": []})
    print(f"  ({N} reviewed made-up pictures; a new inspection of {N2}, {sum(len(v) for v in truth.values())} defects)")

    s, r = api("POST", f"/orgs/{ORG}/ai/training-sets", {"family": "solar-thermal"})
    made_sets.append(r.get("id"))
    SET = r.get("id")
    st = wait(lambda: (lambda x: x if x and x.get("status") in ("ready", "failed") else None)(get("ai_training_sets", SET)), 180) or {}
    print(f"  (training set {st.get('status')}: {(st.get('counts') or {}).get('splits')})")

    print("A first model")
    s, m1 = train(SET, 8)
    V1 = m1.get("id")
    check(f"trained ({m1.get('status')}, v{m1.get('version')}, test AP50 {((m1.get('metrics') or {}).get('test') or {}).get('map50')}): a candidate",
          m1.get("status") == "ready" and m1.get("stage") == "candidate")
    c1 = wait(lambda: (model(V1).get("comparison") or {}).get("status"), 30, 1)
    check(f"not compared: none in use ({(model(V1).get('comparison') or {}).get('reason')})", c1 == "none")
    s, om = api("GET", f"/inspections/{P2}/ai-models")
    check(f"on trial for the new inspection, none in use ({s}: in use {[x['name'] for x in om.get('inUse', [])]}, trials {[x['name'] for x in om.get('trials', [])]})",
          s == 200 and not om.get("inUse") and [x["id"] for x in om.get("trials", [])] == [V1])
    s, e = api("POST", f"/inspections/{P2}/detect", {"scope": "all", "engineId": "builtin-trained"})
    check(f"Run AI with your model refused while none is in use ({s}: {e.get('message')})", s == 400)

    print("Used")
    s, u = api("POST", f"/orgs/{ORG}/ai/models/{V1}/use", {})
    check(f"used ({s}): in use, nothing replaced", s == 200 and model(V1).get("stage") == "active" and u.get("replaced") is None)
    s, e = api("POST", f"/orgs/{ORG}/ai/models/{V1}/use", {})
    check(f"…not twice ({s})", s == 409)
    s, e = api("DELETE", f"/orgs/{ORG}/ai/models/{V1}")
    check(f"can't be retired while in use ({s}: {e.get('message')})", s == 409)
    s, om = api("GET", f"/inspections/{P2}/ai-models")
    check(f"in use for the inspection's kind of asset ({[x['name'] for x in om.get('inUse', [])]}, at confidence {[x['threshold'] for x in om.get('inUse', [])]})",
          [x["id"] for x in om.get("inUse", [])] == [V1] and not om.get("trials"))
    s, d = api("POST", f"/inspections/{P2}/detect", {"scope": "all", "engineId": "builtin-trained"})
    check(f"Run AI › Your model ({s}): {d.get('images')} images, with {d.get('models')}, {d.get('trials')} trials", s == 200 and d.get("models") == [f"solar-thermal v{m1.get('version')}"] and d.get("trials") == 0)
    runs = settled(P2)
    r1 = next((r for r in runs if r["id"] == d.get("runId")), {})
    props = [p for p in proposals(P2) if p["ai"].get("runId") == d.get("runId")]
    n_true = sum(len(v) for v in truth.values())
    check(f"…its proposals: {r1.get('status')}, {len(props)} found of {n_true} made-up defects, named {sorted({(p['ai']['model'], p['ai']['version']) for p in props})}",
          r1.get("status") == "ready" and len(props) >= n_true // 2 and all(p["ai"].get("modelId") == V1 and p["ai"]["model"] == "solar-thermal" for p in props))

    print("A second model")
    s, m2 = train(SET, 8)
    V2 = m2.get("id")
    check(f"trained ({m2.get('status')}, v{m2.get('version')}, from v{(m2.get('startedFrom') or {}).get('version')})", m2.get("status") == "ready" and m2.get("stage") == "candidate")
    cmp = wait(lambda: (lambda c: c if c.get("status") in ("ready", "failed", "none") else None)(model(V2).get("comparison") or {}), 900, 3) or {}
    check(f"compared by itself with v{cmp.get('againstVersion')} on its test images ({cmp.get('status')}: v{m2.get('version')} {(cmp.get('candidate') or {}).get('map50')} vs {(cmp.get('against') or {}).get('map50')}) {cmp.get('error') or ''}",
          cmp.get("status") == "ready" and cmp.get("againstId") == V1 and (cmp.get("against") or {}).get("map50") is not None)
    s, om = api("GET", f"/inspections/{P2}/ai-models")
    check(f"on trial beside the one in use ({[x['name'] for x in om.get('trials', [])]})", [x["id"] for x in om.get("trials", [])] == [V2])

    print("On trial")
    before = {r["id"] for r in runs_of(P2)}
    s, d = api("POST", f"/inspections/{P2}/detect", {"scope": "all"})
    check(f"a first look run also starts its trial ({s}: {d.get('trials')} trial)", s == 200 and d.get("trials") == 1)
    runs = settled(P2)
    shadow = next((r for r in runs if r["id"] not in before and r.get("shadow")), {})
    check(f"…a shadow run beside it ({shadow.get('status')}, {shadow.get('found')} found, paired with the first look)",
          shadow.get("status") == "ready" and shadow.get("trialOf") == V2 and shadow.get("pairedRunId") == d.get("runId") and (shadow.get("found") or 0) > 0)
    check(f"…its results kept in storage ({shadow.get('resultsPath')})", bool(shadow.get("resultsPath")) and shadow["resultsPath"] in s3_keys(f"ai/trials/{ORG}/{V2}/"))
    check("…and never shown as proposals", not [p for p in proposals(P2) if p["ai"].get("runId") == shadow.get("id") or p["ai"].get("modelId") == V2])
    s, t = api("GET", f"/orgs/{ORG}/ai/models/{V2}/trial")
    check(f"its trial before review: nothing to score yet ({s}: {t.get('reason')})", s == 200 and t.get("images") == 0 and t.get("runs") == 1)
    # the images reviewed: the made-up defects confirmed as findings; the AI's own findings on them dealt with
    db.execute("update records set data = jsonb_set(data, '{deleted}', 'true') where kind = 'findings' and data->>'projectId' = %s and data->>'origin' = 'ai'", (P2,))
    for iid, defects in truth.items():
        for k, (cls, pts) in enumerate(defects):
            put("findings", f"{RUN}-g-{iid}-{k}", {"projectId": P2, "assetId": ASSET, "domain": ORG, "imageId": iid, "evidenceId": f"images_{iid}", "kind": "thermal",
                                                   "defectClass": cls, "classKey": cls, "standardClassKey": cls, "reviewStatus": "reviewed", "origin": "workspace",
                                                   "geometry": {"shape": "rectangle", "points": pts}, "severity": 2})
        db.execute("update records set data = jsonb_set(data, '{reviewStatus}', '\"reviewed\"') where kind = 'evidence' and id = %s", (f"images_{iid}",))
    s, t = api("GET", f"/orgs/{ORG}/ai/models/{V2}/trial")
    cand, cur = t.get("candidate") or {}, t.get("current") or {}
    check(f"its trial scored ({s}): {t.get('images')} images, {t.get('truths')} defects; v{m2.get('version')} recall {cand.get('recall')} precision {cand.get('precision')}; "
          f"the engine in use ({t.get('engines')}) recall {cur.get('recall')} precision {cur.get('precision')}",
          s == 200 and t.get("images") == N2 and t.get("truths") == n_true and cand.get("hits", 0) + cand.get("missed", 0) == n_true and (cand.get("recall") or 0) >= 0.5)

    print("Used in its place")
    s, e = api("POST", f"/orgs/{ORG}/ai/models/{V2}/use", {})
    worse = model(V2).get("comparison", {}) and (model(V2)["comparison"].get("candidate") or {}).get("map50", 0) < (model(V2)["comparison"].get("against") or {}).get("map50", 0)
    if worse:
        check(f"scores lower: confirm asked for ({s}: {e.get('message')})", s == 409 and "confirm" in (e.get("message") or ""))
        s, e = api("POST", f"/orgs/{ORG}/ai/models/{V2}/use", {"confirm": True})
    check(f"used ({s}, {'confirmed, lower' if worse else 'as good or better'}): v{m2.get('version')} in use, v{m1.get('version')} kept to go back to ({e.get('replaced')})",
          s == 200 and model(V2).get("stage") == "active" and model(V1).get("stage") == "previous" and (e.get("replaced") or {}).get("id") == V1)

    with sync_playwright() as p:
        b = p.chromium.launch()
        ctx, page, errors = open_signed_in(b, "tester@example.com", wait_ms=2000, viewport={"width": 1600, "height": 1100})
        page.goto(f"{APP}/dashboard/admin/ai?tab=models", wait_until="load")
        row2 = page.locator(f"[data-part=ai-models] [data-model='{V2}']")
        check("Admin › AI: v2 in use", wait(lambda: row2.locator("[data-part=ai-model-in-use]").count() == 1, 30))
        row1 = page.locator(f"[data-part=ai-models] [data-model='{V1}']")
        check(f"…its comparison shown ({row2.locator('[data-part=ai-comparison]').inner_text()!r}); v1 can be gone back to",
              " vs " in row2.locator("[data-part=ai-comparison]").inner_text() and row1.locator("[data-act=ai-model-use]").inner_text().strip() == "Go back to this")
        row1.locator("[data-act=ai-model-trial]").click()
        check("…a model's trial shown on asking", wait(lambda: page.locator(f"[data-trial='{V1}']").count() == 1 and "Scoring" not in page.locator(f"[data-trial='{V1}']").inner_text(), 30))
        page.screenshot(path="/out/ai-models-in-use.png", full_page=True)
        page.goto(f"{APP}/dashboard/projects/{P2}/review?item=images_{RUN}-n0", wait_until="load")
        ai = page.locator("button.ai")
        wait(lambda: ai.count() == 1, 60)
        ai.click()
        check("Review: Run AI offers Your model", wait(lambda: page.locator("[data-act=own-all]").count() == 1 and page.locator("[data-act=own-image]").count() == 1, 15))
        page.screenshot(path="/out/ai-your-model-menu.png")
        page.keyboard.press("Escape")
        check(f"no page errors ({errors[:2]})", not errors)
        b.close()

    print("Gone back, stopped")
    s, e = api("POST", f"/orgs/{ORG}/ai/models/{V1}/use", {})
    check(f"gone back to v{m1.get('version')} ({s}): in use again, v{m2.get('version')} kept", s == 200 and model(V1).get("stage") == "active" and model(V2).get("stage") == "previous"
          and [h["event"] for h in model(V1).get("history") or []] == ["used", "replaced", "used again"])
    s, e = api("POST", f"/orgs/{ORG}/ai/models/{V1}/stop", {})
    s2, om = api("GET", f"/inspections/{P2}/ai-models")
    check(f"stopped ({s}): none in use, Run AI back to the first look", s == 200 and model(V1).get("stage") == "previous" and not om.get("inUse"))
    s, e = api("POST", f"/orgs/{ORG}/ai/models/{V1}/stop", {})
    check(f"…not twice ({s})", s == 409)
finally:
    db.execute("delete from records where kind in ('findings', 'images', 'evidence', 'annotations', 'projects', 'assets', 'datasets', 'tags', 'ai_runs') and (id like %s or data->>'projectId' in (%s, %s))", (f"{RUN}%", P, P2))
    db.execute("delete from records where kind = 'evidence' and id like %s", (f"images_{RUN}%",))
    db.execute("delete from records where kind = 'ai_feedback' and data->>'projectId' in (%s, %s)", (P, P2))
    for pid in (P, P2):
        s3_delete_prefix(f"projects/{pid}/")
    for sid in filter(None, made_sets):
        db.execute("delete from records where kind = 'ai_training_sets' and id = %s", (sid,))
        s3_delete_prefix(f"ai/training/{ORG}/{sid}/")
    for mid in filter(None, made_models):
        db.execute("delete from records where kind = 'ai_models' and id = %s", (mid,))
        s3_delete_prefix(f"ai/models/{ORG}/{mid}/")
        s3_delete_prefix(f"ai/trials/{ORG}/{mid}/")
    for mid in parked:
        db.execute("update records set data = jsonb_set(data, '{stage}', '\"active\"') where kind = 'ai_models' and id = %s", (mid,))

print(f"\n{sum(results)}/{len(results)} checks passed")
sys.exit(0 if all(results) else 1)
