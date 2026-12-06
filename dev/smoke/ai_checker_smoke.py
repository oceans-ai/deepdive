"""The checker (relearning step 3; functions/src/api/ai-checkers.ts, services/ai-trainer/checker.py) on made-up thermal
maps of a made-up kind of asset (the generic pack, so the organisation's real families are untouched): on each image's
modules, a real hot spot (a round hot blob on a module) and an artefact (a thin warm line along a module's frame),
both candidates of a scan, with the same measurements (ΔT, size, pattern: only their crops tell them apart). On 20 images the reviewers decided (the hot spots reviewed: real; the lines marked wrong as
a frame: not a defect); a checker is learnt from those 40 decisions, scored on decisions it did not learn from, and then
checks 6 new images' candidates: the hot spots likely real, the lines likely not. Run (the stack up):

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" mcr.microsoft.com/playwright/python:v1.49.0-noble \\
      bash -c "pip install -q requests boto3 numpy 'psycopg[binary]==3.2.3' && python /smoke/ai_checker_smoke.py"
"""
import json, sys, time
sys.path.insert(0, "/smoke")
import numpy as np
import psycopg
from stack import PEOPLE, api as _api, s3_put, sign_in

PG = "postgresql://deepdive:local-dev-password@localhost:5434/deepdive"
RUN = f"ck{int(time.time()) % 100000}"
A = PEOPLE["tester@example.com"]
ORG = "example.com"
KIND = "made-up-kind"
FAMILY = "generic-thermal"
ASSET, P = f"{RUN}-asset", f"{RUN}-p"
SET = f"projects/{P}/folders/{RUN}-ir"
MW, MH = 320, 256                     # the temperature map
W, H = 640, 512                       # the medium copy (findings' pixels)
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


rng = np.random.default_rng(7)


def make_image(n):
    """A map of 3 rows of modules on speckled ground, a hot blob on one module and a warm frame line on another:
    the candidates' boxes in the medium copy's pixels."""
    t = 30 + rng.normal(0, 1.5, (MH, MW))
    mods = [(20 + c * 75, 30 + r * 75) for r in range(3) for c in range(4)]
    for (x, y) in mods:
        t[y:y + 55, x:x + 60] = 40 + rng.normal(0, 0.2, (55, 60))
    a, b = rng.choice(len(mods), 2, replace=False)
    (xa, ya), (xb, yb) = mods[a], mods[b]
    cx, cy = xa + int(rng.integers(20, 40)), ya + int(rng.integers(18, 36))
    yy, xx = np.ogrid[:MH, :MW]
    t[(yy - cy) ** 2 + (xx - cx) ** 2 <= 9] += 14 + rng.normal(0, 1)          # a round hot spot
    side = int(rng.integers(0, 2))
    if side:
        t[yb:yb + 55, xb + 58:xb + 60] += 9                                    # a warm line along the frame
        art = (xb + 57, yb, xb + 61, yb + 55)
    else:
        t[yb + 53:yb + 55, xb:xb + 60] += 9
        art = (xb, yb + 52, xb + 60, yb + 56)
    real = (cx - 4, cy - 4, cx + 5, cy + 5)
    raw = np.round(t * 100).astype("<i2").tobytes()
    iid = f"{RUN}-im{n:02d}"
    s3_put(f"thermal/{iid}.i16", raw, "application/octet-stream")
    put("images", iid, {"projectId": P, "assetId": ASSET, "domain": ORG, "folderPath": SET, "fileName": f"made-up-{n:02d}_T.JPG", "deleted": False, "camera": "thermal",
                        "mediumFileUrl": f"projects/{P}/medium/{iid}.jpg", "mediumFileSize": {"width": W, "height": H},
                        "thermal": {"mapPath": f"thermal/{iid}.i16", "width": MW, "height": MH, "scan": {"reference": 40}}})
    k = W / MW
    box = lambda b: [b[0] * k, b[1] * k, b[2] * k, b[1] * k, b[2] * k, b[3] * k, b[0] * k, b[3] * k]
    return iid, box(real), box(art)


def scan_finding(fid, iid, pts, dt, status="unreviewed"):
    put("findings", fid, {"projectId": P, "assetId": ASSET, "domain": ORG, "imageId": iid, "evidenceId": f"images_{iid}", "kind": "thermal", "method": "thermal",
                          "origin": "thermal-scan", "defectClass": "Hot spot (cell)", "classKey": "hot-spot", "standardClassKey": "hot-spot", "severity": 1,
                          "reviewStatus": status, "status": "open", "geometry": {"shape": "rectangle", "points": pts}, "createdAt": now(),
                          "thermal": {"deltaT": dt, "areaPx": 30, "reference": 40, "pv": {"pattern": "cell", "views": {"seen": 2, "confirmed": 1}}}})


def cleanup():
    for kind in ("findings", "images", "ai_feedback", "projects", "assets", "evidence"):
        db.execute("delete from records where kind = %s and id like %s", (kind, f"{RUN}%"))
    db.execute("delete from records where kind = 'ai_feedback' and data->>'projectId' = %s", (P,))
    db.execute("delete from records where kind = 'ai_checkers' and data->>'family' = %s and data->>'orgId' = %s", (FAMILY, ORG))
    db.execute("delete from records where kind = 'ai_benchmarks' and id = %s", (f"{ORG}~{FAMILY}",))
    db.execute("delete from records where kind = 'ai_training_sets' and data->>'family' = %s and data->>'orgId' = %s", (FAMILY, ORG))


try:
    cleanup()
    put("assets", ASSET, {"assetName": f"Made-up {RUN}", "domain": ORG, "ownerOrg": ORG, "siteId": "demo-site-1", "assetClass": KIND, "users": [A], "createdBy": A, "deleted": False})
    put("projects", P, {"name": f"Made-up survey {RUN}", "domain": ORG, "ownerOrg": ORG, "assetId": ASSET, "inspectionDate": "2026-11-19", "deleted": False,
                        "methods": ["thermal"], "projectType": "thermal", "people": {A: {"role": "owner", "readonly": False}}})
    print("Decisions on candidates")
    for n in range(20):
        iid, real, art = make_image(n)
        scan_finding(f"{RUN}-r{n:02d}", iid, real, 14.0, "reviewed")                      # a hot spot, reviewed: real
        put("ai_feedback", f"{RUN}-fb{n:02d}", {"orgId": ORG, "domain": ORG, "assetId": ASSET, "assetClass": KIND, "projectId": P, "imageId": iid,
                                               "findingId": f"{RUN}-a{n:02d}", "modality": "thermal", "origin": "thermal-scan", "event": "rejected", "reason": "structure",
                                               "geometry": {"shape": "rectangle", "points": art}, "at": now(),
                                               "thermal": {"deltaT": 14.0, "areaPx": 30, "reference": 40, "pv": {"pattern": "cell", "views": {"seen": 2, "confirmed": 1}}}})
    print("A fixed test set")
    # a second person checks 6 of the decided images: the family's test set (never learnt from, the yardstick)
    TEST = [f"{RUN}-im{n:02d}" for n in range(14, 20)]
    for iid in TEST:
        put("evidence", f"images_{iid}", {"projectId": P, "assetId": ASSET, "domain": ORG, "kind": "image", "title": iid,
                                          "source": {"collection": "images", "id": iid}, "reviewStatus": "checked"})
    s, tsr = api("POST", f"/orgs/{ORG}/ai/test-sets", {"family": FAMILY})
    check(f"made from the images checked by a second person ({s}; v{tsr.get('version')}, {tsr.get('images')} images)", s == 200 and tsr.get("version") == 1 and tsr.get("images") == 6)
    s, ck = api("GET", f"/orgs/{ORG}/ai/checkers")
    fam = next((f for f in ck.get("families", []) if f["family"] == FAMILY), {})
    check(f"the family's decisions counted ({s}; {fam})", s == 200 and fam.get("real") == 20 and fam.get("notReal") == 20)

    print("Learning a checker")
    s, made = api("POST", f"/orgs/{ORG}/ai/checkers", {"family": FAMILY})
    rec = wait(lambda: (lambda c: c if c and c.get("status") in ("ready", "failed") else None)(get("ai_checkers", made.get("id", ""))), 600, 5) or {}
    m = rec.get("metrics") or {}
    check(f"learnt ({s}; {rec.get('status')} {rec.get('error') or ''}; v{rec.get('version')})", s == 200 and rec.get("status") == "ready" and rec.get("path"))
    check(f"scored on decisions it did not learn from: {m.get('accuracy')} right, real found {m.get('realRecall')}, not-defects told apart {m.get('notRecall')}",
          (m.get("accuracy") or 0) >= 0.8 and m.get("examples") == 28)
    bn = rec.get("bench") or {}
    check(f"never learnt from the test set's candidates, scored on them ({m.get('examples')} learnt from; test set v{bn.get('version')}: {bn.get('n')} candidates, {bn.get('accuracy')} right)",
          m.get("examples") == 28 and bn.get("version") == 1 and bn.get("n") == 12 and (bn.get("accuracy") or 0) >= 0.8)
    check(f"in use ({rec.get('inUse')}; {rec.get('why')})", rec.get("inUse") is True and "test set" in (rec.get("why") or ""))

    print("Checking new candidates")
    news = []
    for n in range(20, 26):
        iid, real, art = make_image(n)
        scan_finding(f"{RUN}-r{n:02d}", iid, real, 13.0)
        scan_finding(f"{RUN}-a{n:02d}", iid, art, 13.0)
        news += [(f"{RUN}-r{n:02d}", True), (f"{RUN}-a{n:02d}", False)]
    s, q = api("POST", f"/inspections/{P}/check", {"imageIds": [f"{RUN}-im{n:02d}" for n in range(20, 26)]})
    got = wait(lambda: (lambda xs: xs if all(x and x.get("check") for x in xs) else None)([get("findings", f) for f, _ in news]), 300, 4) or []
    verdict = [(f[len(RUN) + 1:], ok, (x or {}).get("check", {}).get("real")) for (f, ok), x in zip(news, got or [None] * len(news))]
    right = sum(1 for _, ok, r in verdict if r is not None and (r >= 0.5) == ok)
    check(f"queued ({s})", s == 200 and q.get("taskId"))
    check(f"each candidate has its verdict, the hot spots likely real and the frame lines not ({right} of {len(news)} right: {verdict})", got and right >= len(news) - 1)
    check("…saying which checker", got and all(x["check"].get("checkerId") == made.get("id") and x["check"].get("version") == rec.get("version") for x in got))

    print("Only a better one is put in use")
    s, made2 = api("POST", f"/orgs/{ORG}/ai/checkers", {"family": FAMILY})
    rec2 = wait(lambda: (lambda c: c if c and c.get("status") in ("ready", "failed") else None)(get("ai_checkers", made2.get("id", ""))), 600, 5) or {}
    check(f"learnt from the same decisions, no better on the test set: kept, not in use ({rec2.get('inUse')}; {rec2.get('why')})",
          rec2.get("status") == "ready" and rec2.get("inUse") is False and "kept" in (rec2.get("why") or "") and get("ai_checkers", made["id"]).get("inUse") is True)
    s, e = api("PUT", f"/orgs/{ORG}/ai/checkers/{made2.get('id')}/use", {})
    s2, _ = api("PUT", f"/orgs/{ORG}/ai/checkers/{made2.get('id')}/use", {"confirm": True})
    check(f"used by hand only when confirmed ({s}, then {s2})", s == 409 and s2 == 200 and get("ai_checkers", made2["id"]).get("inUse") is True
          and get("ai_checkers", made["id"]).get("inUse") is False)
    s, _ = api("PUT", f"/orgs/{ORG}/ai/checkers/{made.get('id')}/use", {})

    print("Training sets keep the test set on the test side")
    s, ts = api("POST", f"/orgs/{ORG}/ai/training-sets", {"family": FAMILY})
    tsrec = wait(lambda: (lambda x: x if x and x.get("status") in ("ready", "failed") else None)(get("ai_training_sets", ts.get("id", ""))), 300, 3) or {}
    s2, one = api("GET", f"/orgs/{ORG}/ai/training-sets/{ts.get('id')}")
    import requests
    coco = requests.get(one.get("link"), timeout=60).json() if one.get("link") else {}
    sides = {im["imageId"]: im["split"] for im in coco.get("images", []) if im["imageId"].startswith(RUN)}
    on_test = sorted(k for k, v in sides.items() if v == "test")
    check(f"the test set's images on the test side, and nothing else ({len(on_test)} on it; set says v{(tsrec.get('testSet') or {}).get('version')})",
          tsrec.get("status") == "ready" and on_test == sorted(TEST) and (tsrec.get("testSet") or {}).get("version") == 1)

    print("Refused")
    s, e = api("POST", f"/orgs/{ORG}/ai/checkers", {"family": "generic-visual"})
    check(f"a family without enough decisions ({s}: {str(e.get('message'))[:70]})", s == 422)
    s, _ = api("DELETE", f"/orgs/{ORG}/ai/checkers/{made.get('id')}")
    check(f"retired ({s})", s == 200 and get("ai_checkers", made["id"]).get("retired") is True)
finally:
    cleanup()

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
sys.exit(0 if all(results) else 1)
