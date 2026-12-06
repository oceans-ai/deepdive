"""Findings go with their images (functions/src/jobs/findings.ts, api/deletion.ts) on the new stack (Postgres,
Keycloak): a deleted image's findings are deleted with it (the jobs); findings left on images deleted before that don't
stop an emptied inspection being deleted, and are swept with POST /v1/inspections/:id/orphan-findings. Made-up
records; no browser. Signs in as tester@example.com; removes everything it makes.

    docker run --rm --network host -v "$PWD/dev/smoke:/smoke:ro" python:3.12-slim bash -c \
      "pip install -q 'psycopg[binary]==3.2.3' && python /smoke/orphan_findings_smoke.py"
"""
import sys, time
from stack import API, PEOPLE, Records, http, sign_in

PROJECT, ASSET, ORG = "e2e-orphans", "demo-turbine-b07", "example.com"
db = Records()
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}")


def exists(kind, id):
    return db.get(kind, id) is not None


def wait_for(fn, seconds=30):
    end = time.time() + seconds
    while time.time() < end:
        if fn(): return True
        time.sleep(1)
    return fn()


token, uid = sign_in("tester@example.com"), PEOPLE["tester@example.com"]
try:
    db.put("projects", PROJECT, {"name": "Orphan findings (e2e)", "assetId": ASSET, "domain": ORG, "projectType": "visual", "createdBy": uid,
                                 "people": {uid: {"role": "owner"}}, "deleted": False})
    for k in (1, 2):
        db.put("images", f"e2e-orphan-img{k}", {"projectId": PROJECT, "assetId": ASSET, "fileName": f"E2E_{k}.jpg", "deleted": False})
        db.put("findings", f"e2e-orphan-f{k}", {"projectId": PROJECT, "assetId": ASSET, "imageId": f"e2e-orphan-img{k}", "defectClass": "Corrosion", "status": "open"})
    print("An image deleted")
    db.merge("images", "e2e-orphan-img1", {"deleted": True})
    check("its finding goes with it", wait_for(lambda: not exists("findings", "e2e-orphan-f1")))
    check("the other image's finding stays", exists("findings", "e2e-orphan-f2"))

    print("A finding left on an image deleted before")
    db.delete("images", "e2e-orphan-img2")             # gone without its finding, as older data can be
    s, c = http("GET", f"{API}/deletion/inspection/{PROJECT}", token=token)
    check(f"it doesn't stop the emptied inspection being deleted ({c.get('blockers')})", s == 200 and c.get("canDelete") is True and not c.get("blockers"))
    s, r = http("POST", f"{API}/inspections/{PROJECT}/orphan-findings", {}, token)
    check(f"swept ({r})", s == 200 and r.get("findings") == 1 and not exists("findings", "e2e-orphan-f2"))
    s, _ = http("POST", f"{API}/inspections/{PROJECT}/orphan-findings", {}, "not-a-token")
    check("only for those who may change the inspection", s in (401, 403))
finally:
    for kind, id in (("findings", "e2e-orphan-f1"), ("findings", "e2e-orphan-f2"), ("images", "e2e-orphan-img1"), ("images", "e2e-orphan-img2"), ("projects", PROJECT)):
        db.delete(kind, id)
    time.sleep(3)   # what the jobs keep about them (evidence, counters, summaries) once they settle
    for kind in ("evidence", "counted", "findings"):
        for x in db.ids(kind, "projectId", PROJECT):
            db.delete(kind, x)
    db.delete_like("%e2e-orphan%")

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
sys.exit(0 if all(results) else 1)
