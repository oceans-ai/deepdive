"""Learning between training runs (functions/src/ai-calibration.ts; docs/AI.md "Relearning"): the built-in detector
adjusted from reviewers' decisions on its proposals, with no model trained. Made-up decisions on made-up classes of a
made-up kind of asset (the generic pack, so the organisation's real families are untouched):

  k1  mostly marked wrong, but some confirmed           floor raised, to where at least half were right
  k2  nearly all confirmed, down to its starting floor   floor lowered a step under the lowest seen
  k3  only marked wrong (reviewers left the right ones) unchanged until images are marked reviewed
  k4  only marked wrong, on images marked reviewed where proposals still stand: those count as right
  shadows and reflections given as the reason often      learnt as background ("dark shadow", "sun reflection", ...)

then a detection run of an inspection with these classes sends them (ai_runs.calibration), and the organisation can turn
it off (then nothing is adjusted). Run (the stack up):

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" mcr.microsoft.com/playwright/python:v1.49.0-noble \\
      bash -c "pip install -q requests boto3 pillow 'psycopg[binary]==3.2.3' && python /smoke/ai_calibration_smoke.py"
"""
import io, json, sys, time
sys.path.insert(0, "/smoke")
import psycopg
from PIL import Image
from stack import PEOPLE, api as _api, s3_put, sign_in

PG = "postgresql://deepdive:local-dev-password@localhost:5434/deepdive"
RUN = f"cal{int(time.time()) % 100000}"
A = PEOPLE["tester@example.com"]
ORG = "example.com"
KIND = "made-up-kind"                                   # not a pack's: the generic pack
ASSET, P = f"{RUN}-asset", f"{RUN}-p"
K = {n: f"{RUN}-k{n}" for n in (1, 2, 3, 4)}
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


def wait(cond, secs, step=2):
    end = time.time() + secs
    while time.time() < end:
        v = cond()
        if v:
            return v
        time.sleep(step)
    return None


def decision(n, key, conf, event, reason=None, image=None):
    fid = f"{RUN}-f{key[-2:]}-{n}"
    put("ai_feedback", f"{RUN}-fb{key[-2:]}-{n}", {"orgId": ORG, "domain": ORG, "assetId": ASSET, "assetClass": KIND, "projectId": P, "imageId": image or f"{RUN}-img",
                                                 "findingId": fid, "modality": "visual", "engineId": "builtin-open-vocab", "runId": f"{RUN}-r0",
                                                 "confidence": conf, "proposed": {"classKey": key}, "event": event, "decision": event,
                                                 **({"reason": reason} if reason else {}), "at": now()})
    return fid


def cleanup():
    for kind in ("ai_feedback", "findings", "ai_runs", "evidence", "images", "tags", "projects", "assets", "work"):
        db.execute("delete from records where kind = %s and id like %s", (kind, f"{RUN}%"))
    db.execute("delete from records where kind = 'ai_runs' and data->>'projectId' = %s", (P,))
    db.execute("delete from records where kind = 'ai_feedback' and data->>'projectId' = %s", (P,))


try:
    put("assets", ASSET, {"assetName": f"Made-up {RUN}", "domain": ORG, "ownerOrg": ORG, "siteId": "demo-site-1", "assetClass": KIND, "users": [A], "createdBy": A, "deleted": False})
    put("ai_runs", f"{RUN}-r0", {"projectId": P, "assetId": ASSET, "domain": ORG, "engineId": "builtin-open-vocab", "status": "ready", "createdAt": now()})
    # k1: 7 marked wrong low down, 3 confirmed higher up
    for i, c in enumerate([0.26, 0.27, 0.28, 0.29, 0.30, 0.31, 0.32]):
        decision(i, K[1], c, "rejected", "not-defect")
    for i, c in enumerate([0.50, 0.52, 0.55]):
        decision(10 + i, K[1], c, "accepted")
    # k2: 12 confirmed, from 0.26 up
    for i in range(12):
        decision(i, K[2], round(0.26 + i * 0.01, 2), "accepted" if i % 2 else "reviewed")
    # k3: 12 marked wrong, 6 as shadows and 6 as reflections; nothing confirmed, no image reviewed
    for i in range(12):
        decision(i, K[3], 0.3 + i * 0.01, "rejected", "shadow" if i < 6 else "reflection")
    # k4: 8 marked wrong on an image marked reviewed, where 4 of its proposals still stand (right, as they were left)
    put("evidence", f"images_{RUN}-img4", {"projectId": P, "assetId": ASSET, "domain": ORG, "kind": "image", "source": {"collection": "images", "id": f"{RUN}-img4"}, "reviewStatus": "reviewed"})
    for i in range(8):
        decision(i, K[4], 0.3 + i * 0.01, "rejected", "background", image=f"{RUN}-img4")
    for i in range(4):
        put("findings", f"{RUN}-k4s{i}", {"projectId": P, "assetId": ASSET, "domain": ORG, "imageId": f"{RUN}-img4", "evidenceId": f"images_{RUN}-img4", "kind": "visual",
                                         "defectClass": K[4], "origin": "ai", "confidence": 0.5 + i * 0.01, "reviewStatus": "unreviewed", "createdAt": now(),
                                         "ai": {"engineId": "builtin-open-vocab", "runId": f"{RUN}-r0", "confidence": 0.5 + i * 0.01, "proposed": {"classKey": K[4]}}})

    print("What it learnt")
    s, cal = api("GET", f"/orgs/{ORG}/ai/calibration")
    fam = (cal.get("families") or {}).get("generic-visual") or {}
    c = {n: (fam.get("classes") or {}).get(K[n]) or {} for n in K}
    check(f"read ({s}; on {cal.get('on')})", s == 200 and cal.get("on") is True and all(c.values()))
    check(f"mostly wrong, some confirmed: raised to where at least half were right ({c[1].get('base')} → {c[1].get('floor')}; {c[1].get('why')})",
          c[1].get("floor", 0) > c[1].get("base", 1) and c[1].get("floor") <= 0.5 and c[1].get("right") == 3 and c[1].get("decisions") == 10)
    check(f"nearly all right down to the floor: lowered a step under the lowest seen ({c[2].get('base')} → {c[2].get('floor')}; {c[2].get('why')})",
          c[2].get("floor") == 0.24 and c[2].get("floor") < c[2].get("base"))
    check(f"only marked wrong: unchanged until images are marked reviewed ({c[3].get('floor')}; {c[3].get('why')})",
          c[3].get("floor") == c[3].get("base") and "marked reviewed" in (c[3].get("why") or ""))
    check(f"proposals still standing on a reviewed image count as right ({c[4].get('right')} of {c[4].get('decisions')}; {c[4].get('base')} → {c[4].get('floor')})",
          c[4].get("right") == 4 and c[4].get("decisions") == 12 and c[4].get("floor", 0) > c[4].get("base", 1))
    bg = fam.get("background") or []
    check(f"what reviewers keep saying it boxed, learnt as background ({bg}; reasons {fam.get('reasons')})",
          "dark shadow" in bg and "sun reflection" in bg and "shadow" not in bg)   # (the generic pack sends "shadow" already)

    print("A detection run sends it")
    put("projects", P, {"name": f"Made-up survey {RUN}", "domain": ORG, "ownerOrg": ORG, "assetId": ASSET, "inspectionDate": "2026-11-19", "deleted": False,
                        "methods": ["visual"], "projectType": "visual", "people": {A: {"role": "owner", "readonly": False}}})
    lv = [{"level": 1, "label": "Monitor", "condition": "minor"}]
    put("tags", f"{RUN}-classes", {"projectId": P, "tags": [{"id": f"c{n}", "tag": f"Made-up {n}", "profileClassKey": K[n], "levels": lv, "status": "active"} for n in K]})
    b = io.BytesIO(); Image.new("RGB", (320, 240), (90, 110, 90)).save(b, "JPEG")
    s3_put(f"projects/{P}/medium/{RUN}-im.jpg", b.getvalue(), "image/jpeg")
    put("images", f"{RUN}-im", {"projectId": P, "assetId": ASSET, "domain": ORG, "folderPath": f"projects/{P}/folders/{RUN}-v", "fileName": "made-up.jpg", "deleted": False,
                                "mediumFileUrl": f"projects/{P}/medium/{RUN}-im.jpg", "mediumFileSize": {"width": 320, "height": 240}})
    s, d = api("POST", f"/inspections/{P}/detect", {"scope": "all"})
    run = wait(lambda: (lambda r: r if r and r.get("calibration") else None)(get("ai_runs", d.get("runId", ""))), 120, 2) or {}
    cl = run.get("calibration") or {}
    fl = cl.get("floors") or {}
    check(f"its floors, by capture, for the classes adjusted ({s}; {fl})",
          s == 200 and fl.get(K[1], {}).get("visual") == c[1].get("floor") and fl.get(K[2], {}).get("visual") == 0.24 and K[3] not in fl)
    check(f"…and the background learnt ({(cl.get('learnt') or {}).get('visual')})", "dark shadow" in ((cl.get("learnt") or {}).get("visual") or []))
    wait(lambda: (get("ai_runs", d.get("runId", "")) or {}).get("status") in ("ready", "failed"), 120, 2)

    print("Turned off")
    s, _ = api("PUT", f"/orgs/{ORG}/ai/calibration", {"calibrate": False})
    s2, off = api("GET", f"/orgs/{ORG}/ai/calibration")
    check(f"nothing adjusted ({s}, {s2}; on {off.get('on')}, {len(off.get('families') or {})} families)", s == 200 and off.get("on") is False and not off.get("families"))
    s, _ = api("PUT", f"/orgs/{ORG}/ai/calibration", {"calibrate": True})
    check(f"on again ({s})", s == 200 and api("GET", f"/orgs/{ORG}/ai/calibration")[1].get("on") is True)
finally:
    org = get("organisations", ORG) or {}
    if (org.get("ai") or {}).get("calibrate") is False:
        api("PUT", f"/orgs/{ORG}/ai/calibration", {"calibrate": True})
    cleanup()

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
sys.exit(0 if all(results) else 1)
