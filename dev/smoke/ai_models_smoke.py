"""Models trained on training sets, F4a part 2b (functions/src/api/ai-models.ts, services/ai-trainer), on made-up
thermal pictures (module grids with bright hot spots and bright diode stripes, every finding reviewed):

  - refused: an unknown set, wrong settings, someone outside the organisation, a retired set;
  - a model trained as work (train-model) by the built-in trainer on the GPU: its progress by epoch, its files in
    storage (safetensors, config, image processor, metrics), its scores on val and on the held-out test (AP50 by class,
    precision, recall and F1 at the confidence that did best on val); it learnt the made-up defects;
  - the next model of the family starts from it (same classes), but not when it trained on one of the new set's test
    images;
  - a set made by itself (enough corrections) is trained by itself; cancelled from its work, the model is failed;
  - retired.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \\
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 requests boto3 numpy pillow 'psycopg[binary]==3.2.3' && python /smoke/ai_models_smoke.py"
"""
import hashlib, io, json, random, sys, time
sys.path.insert(0, "/smoke")
import numpy as np
import psycopg
from PIL import Image
from stack import PEOPLE, api as _api, ensure_person, remove_person, s3_delete_prefix, s3_get, s3_keys, s3_put, sign_in

PG = "postgresql://deepdive:local-dev-password@localhost:5434/deepdive"
RUN = f"tm{int(time.time()) % 100000}"
A = PEOPLE["tester@example.com"]
ORG = "example.com"
ASSET, P = f"{RUN}-blk", f"{RUN}-p1"
TSET = f"projects/{P}/folders/{RUN}-ir"
OUTSIDER = f"tm-outsider-{RUN}@example.org"
W, H, N = 640, 512, 40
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


def side(iid):
    """The side of the split the platform gives a picture of its own (functions/src/ai-training-set.ts splitOf)."""
    v = int(hashlib.sha256(f"img:{iid}".encode()).hexdigest()[:8], 16) / 0xffffffff
    return "train" if v < 0.8 else "val" if v < 0.9 else "test"


def picture_id(n):
    """An id for picture n on a known side: every 8th the test side, the one before it val, the others train. The ids carry
    the run, so by chance alone a run's test side could get one picture with no defects and nothing to score (full run
    2026-12-05: train 35, val 7, test 1 with no labels)."""
    want = "test" if n % 8 == 7 else "val" if n % 8 == 6 else "train"
    return next(iid for k in range(10000) if side(iid := f"{RUN}-i{n}" + (f"-{k}" if k else "")) == want)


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


_signed = {}


def api(token, method, path, body=None, **kw):
    """The tester's calls signed in again every few minutes (training outlasts a sign-in)."""
    if token == "tester":
        if time.time() - _signed.get("at", 0) > 180:
            _signed.update(at=time.time(), tok=sign_in("tester@example.com"))
        token = _signed["tok"]
    return _api(token, method, path, body, **kw)


def models():
    return api(tok, "GET", f"/orgs/{ORG}/ai/models")[1]


made_sets, made_models = [], []
learning_before = ((get("organisations", ORG) or {}).get("ai") or {}).get("learning")
try:
    tok = "tester"
    put("assets", ASSET, {"assetName": f"Made-up block {RUN}", "domain": ORG, "ownerOrg": ORG, "siteId": "demo-site-1", "assetClass": "solar-block", "users": [A], "createdBy": A, "deleted": False})
    put("projects", P, {"name": f"Made-up survey {RUN}", "domain": ORG, "ownerOrg": ORG, "assetId": ASSET, "inspectionDate": "2026-11-01", "deleted": False,
                        "methods": ["thermal"], "projectType": "thermal", "people": {A: {"role": "owner", "readonly": False}}})
    rng = np.random.default_rng(7)
    labels, waiting = 0, []
    for n in range(N):
        iid = picture_id(n)
        data, defects = picture(rng)
        s3_put(f"projects/{P}/medium/{iid}.jpg", data, "image/jpeg")
        put("images", iid, {"projectId": P, "assetId": ASSET, "domain": ORG, "folderPath": TSET, "fileName": f"made-up-{n}.jpg", "deleted": False, "camera": "thermal",
                            "mediumFileUrl": f"projects/{P}/medium/{iid}.jpg", "mediumFileSize": {"width": W, "height": H}})
        put("evidence", f"images_{iid}", {"projectId": P, "assetId": ASSET, "domain": ORG, "kind": "image", "title": iid, "source": {"collection": "images", "id": iid},
                                          "reviewStatus": "reviewed" if n < N - 2 else "unreviewed", "tagIds": []})
        for k, (cls, pts) in enumerate(defects):
            # the last two pictures' findings wait for review (they become the corrections that start learning by itself)
            status = "reviewed" if n < N - 2 else "unreviewed"
            put("findings", f"{RUN}-f{n}-{k}", {"projectId": P, "assetId": ASSET, "domain": ORG, "imageId": iid, "evidenceId": f"images_{iid}", "kind": "thermal",
                                                "defectClass": cls, "classKey": cls, "standardClassKey": cls, "reviewStatus": status, "origin": "workspace",
                                                "geometry": {"shape": "rectangle", "points": pts}, "severity": 2})
            labels += status == "reviewed"
            if status != "reviewed": waiting.append(f"{RUN}-f{n}-{k}")
    print(f"  ({N} made-up pictures, {labels} reviewed defects, {len(waiting)} waiting)")

    print("A training set")
    s, r = api(tok, "POST", f"/orgs/{ORG}/ai/training-sets", {"family": "solar-thermal"})
    made_sets.append(r.get("id"))
    st = wait(lambda: (lambda x: x if x and x.get("status") in ("ready", "failed") else None)(get("ai_training_sets", r.get("id"))), 180) or {}
    sp = (st.get("counts") or {}).get("splits") or {}
    check(f"made ({st.get('status')}: train {sp.get('train')}, val {sp.get('val')}, test {sp.get('test')})", st.get("status") == "ready" and sp.get("train", {}).get("labels", 0) >= 10)
    SET = r.get("id")

    print("Refused")
    s, e = api(tok, "POST", f"/orgs/{ORG}/ai/models", {"trainingSetId": "no-such-set"})
    check(f"an unknown set ({s})", s == 404)
    s, e = api(tok, "POST", f"/orgs/{ORG}/ai/models", {"trainingSetId": SET, "params": {"imageSize": 333}})
    check(f"an image size that isn't offered ({s}: {e.get('message')})", s == 400)
    s, e = api(tok, "POST", f"/orgs/{ORG}/ai/models", {"trainingSetId": SET, "params": {"epochs": 0}})
    check(f"no epochs ({s})", s == 400)
    ensure_person(OUTSIDER)
    out_tok = sign_in(OUTSIDER, "made-up-pass-1")
    s, e = api(out_tok, "POST", f"/orgs/{ORG}/ai/models", {"trainingSetId": SET})
    check(f"someone outside the organisation ({s})", s == 403)
    s, e = api(out_tok, "GET", f"/orgs/{ORG}/ai/models")
    check(f"…can't see its models ({s})", s == 403)

    print("Trained")
    t0 = time.time()
    s, m = api(tok, "POST", f"/orgs/{ORG}/ai/models", {"trainingSetId": SET, "params": {"epochs": 15, "batch": 4, "imageSize": 576}})
    made_models.append(m.get("id"))
    check(f"queued ({s}): v{m.get('version')}", s == 200 and m.get("version") >= 1)
    s, e = api(tok, "POST", f"/orgs/{ORG}/ai/models", {"trainingSetId": SET})
    check(f"one at a time per family ({s})", s == 409)
    seen = wait(lambda: (lambda x: x if x and ((x.get("progress") or {}).get("stage") == "training" or x.get("status") == "failed") else None)(get("ai_models", m.get("id"))), 600, 1) or {}
    check(f"its progress by epoch ({seen.get('progress')})", (seen.get("progress") or {}).get("epoch", 0) >= 1 and (seen.get("progress") or {}).get("epochs") == 15)
    rec = wait(lambda: (lambda x: x if x and x.get("status") in ("ready", "failed") else None)(get("ai_models", m.get("id"))), 1800, 5) or {}
    mt = rec.get("metrics") or {}
    print(f"    {rec.get('status')} in {time.time() - t0:.0f} s ({mt.get('seconds')} s training, best epoch {mt.get('bestEpoch')} of {mt.get('epochs')}, on {mt.get('device')}) {rec.get('error') or ''}")
    check("ready, a candidate (not used until approved)", rec.get("status") == "ready" and rec.get("stage") == "candidate" and rec.get("trigger") == "person")
    keys = set(k.rsplit("/", 1)[-1] for k in s3_keys(rec.get("path", "x")))
    check(f"its files in storage ({sorted(keys)}, {round((rec.get('files') or {}).get('model.safetensors', 0) / 1e6)} MB)",
          {"model.safetensors", "config.json", "preprocessor_config.json", "metrics.json"} <= keys and (rec.get("files") or {}).get("model.safetensors", 0) > 1e6)
    val, test = mt.get("val") or {}, mt.get("test") or {}
    per = {k: v.get("ap50") for k, v in (test.get("perClass") or {}).items()}
    print(f"    val AP50 {val.get('map50')}, test AP50 {test.get('map50')} {per}; at confidence {(val.get('at') or {}).get('threshold')}: test {test.get('at')}")
    check("scored on val and the held-out test, by class, with its operating point",
          val.get("map50") is not None and test.get("map50") is not None and "hot-spot" in (test.get("perClass") or {}) and (test.get("at") or {}).get("threshold") == (val.get("at") or {}).get("threshold"))
    check(f"it learnt the made-up defects (test AP50 {test.get('map50')} ≥ 0.5)", (test.get("map50") or 0) >= 0.5)
    check("started from the COCO weights (the family's first)", mt.get("base") == "coco" and not rec.get("startedFrom"))
    check(f"its training set says so ({(get('ai_training_sets', SET) or {}).get('training')})", ((get("ai_training_sets", SET) or {}).get("training") or {}).get("status") == "ready")
    lst = models()
    one = next((x for x in lst.get("models", []) if x["id"] == m.get("id")), {})
    check(f"listed with its scores ({one.get('scores')})", test.get("map50") is not None and (one.get("scores") or {}).get("test") == test.get("map50") and "reportHash" not in one and lst.get("trainer") is True)

    print("The next one learns on from it")
    s, m2 = api(tok, "POST", f"/orgs/{ORG}/ai/models", {"trainingSetId": SET, "params": {"epochs": 2}})
    made_models.append(m2.get("id"))
    rec2 = wait(lambda: (lambda x: x if x and x.get("status") in ("ready", "failed") else None)(get("ai_models", m2.get("id"))), 900, 5) or {}
    check(f"v{rec2.get('version')} started from v{(rec2.get('startedFrom') or {}).get('version')} ({(rec2.get('metrics') or {}).get('base')}, test AP50 {((rec2.get('metrics') or {}).get('test') or {}).get('map50')})",
          rec2.get("status") == "ready" and (rec2.get("startedFrom") or {}).get("id") == m.get("id") and (rec2.get("metrics") or {}).get("base") == "previous")

    print("Not learnt on from a model that trained on the new test images")
    # a later set whose test side holds an image the earlier models trained on (a fixed test set made since): starts afresh
    src = get("ai_training_sets", SET)
    coco = json.loads(s3_get(src["path"]))
    moved = next(im["imageId"] for im in coco["images"] if im.get("split") == "train")
    for im in coco["images"]:
        if im["imageId"] == moved: im["split"] = "test"
    SET2 = f"{RUN}-set-moved"
    s3_put(f"ai/training/{ORG}/{SET2}/coco.json", json.dumps(coco).encode(), "application/json")
    db.execute("insert into records (kind, id, data) values ('ai_training_sets', %s, %s)",
               (SET2, json.dumps({**src, "path": f"ai/training/{ORG}/{SET2}/coco.json", "version": 999, "training": None})))
    made_sets.append(SET2)
    s, m4 = api(tok, "POST", f"/orgs/{ORG}/ai/models", {"trainingSetId": SET2, "params": {"epochs": 1}})
    made_models.append(m4.get("id"))
    rec4 = wait(lambda: (lambda x: x if x and x.get("status") in ("ready", "failed") else None)(get("ai_models", m4.get("id"))), 900, 5) or {}
    check(f"started afresh, not from v{(rec2.get('version'))} ({s}; {(rec4.get('metrics') or {}).get('base')}, from {rec4.get('startedFrom')})",
          rec4.get("status") == "ready" and not rec4.get("startedFrom") and (rec4.get("metrics") or {}).get("base") == "coco")

    print("Learning by itself")
    api(tok, "PUT", f"/orgs/{ORG}/ai/learning", {"auto": True, "minCorrections": len(waiting)})
    for fid in waiting:
        db.execute("update records set data = data || %s::jsonb where kind = 'findings' and id = %s", (json.dumps({"reviewStatus": "reviewed"}), fid))
    known = {x["id"] for x in api(tok, "GET", f"/orgs/{ORG}/ai/training")[1].get("sets") or []}
    db.execute("insert into pgboss.job (name) values ('ai-learning-check')")
    auto = wait(lambda: [x for x in api(tok, "GET", f"/orgs/{ORG}/ai/training")[1].get("sets") or [] if x["id"] not in known and x["family"] == "solar-thermal"], 60) or []
    made_sets.extend(x["id"] for x in auto)
    am = wait(lambda: [x for x in models().get("models", []) if x.get("trainingSetId") in {a["id"] for a in auto}], 120) or []
    made_models.extend(x["id"] for x in am)
    check(f"a set made by itself, and a model trained on it by itself ({am[0].get('trigger') if am else None}, v{am[0].get('version') if am else None})",
          len(auto) == 1 and len(am) == 1 and am[0].get("trigger") == "auto")
    # it trains for the default 50 epochs: seen training, then cancelled (its work, as from the jobs bar)
    rec3 = wait(lambda: (lambda x: x if x and ((x.get("progress") or {}).get("stage") == "training" or x.get("status") in ("ready", "failed")) else None)(get("ai_models", am[0]["id"])), 600, 2) or {} if am else {}
    check(f"…training (epoch {(rec3.get('progress') or {}).get('epoch')} of {(rec3.get('progress') or {}).get('epochs')}, from v{(rec3.get('startedFrom') or {}).get('version')})",
          (rec3.get("progress") or {}).get("epochs") == 50 and (rec3.get("startedFrom") or {}).get("id") == m4.get("id"))
    owner_tok = sign_in("tester@example.com")
    s, e = _api(owner_tok, "POST", f"/tasks/{rec3.get('taskId')}/cancel")
    gone = wait(lambda: (lambda x: x if x and x.get("status") == "failed" else None)(get("ai_models", am[0]["id"])), 120, 2) or {}
    # the model is marked failed first, its set a moment after
    set_failed = wait(lambda: ((get("ai_training_sets", am[0]["trainingSetId"]) or {}).get("training") or {}).get("status") == "failed", 30, 1) if am else False
    check(f"cancelled from its work ({s}): the model failed, its set says so ({gone.get('error')})",
          s == 200 and gone.get("status") == "failed" and set_failed)

    s, e = api(tok, "DELETE", f"/orgs/{ORG}/ai/models/{m.get('id')}")
    check(f"retired ({s})", s == 200 and get("ai_models", m.get("id")).get("status") == "retired")
    api(tok, "DELETE", f"/orgs/{ORG}/ai/training-sets/{SET}")
    s, e = api(tok, "POST", f"/orgs/{ORG}/ai/models", {"trainingSetId": SET})
    check(f"refused: a retired set ({s})", s == 409)
finally:
    db.execute("update records set data = jsonb_set(data, '{ai}', coalesce(data->'ai', '{}'::jsonb) - 'learning' || %s::jsonb) where kind = 'organisations' and id = %s",
               (json.dumps({"learning": learning_before} if learning_before else {}), ORG))
    db.execute("delete from records where kind in ('findings', 'images', 'evidence', 'annotations', 'projects', 'assets') and (id like %s or data->>'projectId' = %s)", (f"{RUN}%", P))
    db.execute("delete from records where kind = 'evidence' and id like %s", (f"images_{RUN}%",))
    s3_delete_prefix(f"projects/{P}/")
    for sid in filter(None, made_sets):
        db.execute("delete from records where kind = 'ai_training_sets' and id = %s", (sid,))
        s3_delete_prefix(f"ai/training/{ORG}/{sid}/")
    for mid in filter(None, made_models):
        db.execute("delete from records where kind = 'ai_models' and id = %s", (mid,))
        s3_delete_prefix(f"ai/models/{ORG}/{mid}/")
    try:
        remove_person(OUTSIDER)
    except Exception:
        pass

print(f"{sum(results)}/{len(results)} checks passed")
sys.exit(0 if all(results) else 1)
