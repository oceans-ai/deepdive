"""The platform API's findings routes (functions/src/api/findings.ts) on the new stack (Postgres, Keycloak): sign-in
required; the inspection's owner marks, changes, reviews, tags, re-measures, rejects and removes findings, with
measurements, rev and who-changed-it set by the server; the annotation follows (the jobs' sync); someone outside the
inspection is refused. Uses the demo data and a made-up outsider; removes what it made.

    docker run --rm --network host -v "$PWD/dev/smoke:/smoke:ro" python:3.12-slim bash -c \
      "pip install -q 'psycopg[binary]==3.2.3' && python /smoke/findings_api_smoke.py"
"""
import time
from stack import PEOPLE, PROJECT, API as BASE, Records, api, ensure_person, http, sign_in

API = f"{BASE}/findings"
db = Records()
results = []


def check(what, ok):
    results.append(bool(ok)); print(f"  {'PASS' if ok else 'FAIL'}  {what}")


def doc(path):
    kind, id = path.split("/", 1)
    return db.get(kind, id)


def query(kind, field, value):
    return [dict(id=i, **d) for i, d in db.where(kind, field, value)]


def wait_for(fn, seconds=60):   # the jobs' sync runs a moment after
    end = time.time() + seconds
    while time.time() < end:
        v = fn()
        if v: return v
        time.sleep(1)
    return None


OUTSIDER = "api-outsider@made-up.example"
ensure_person(OUTSIDER)
owner, owner_uid = sign_in("tester@example.com"), PEOPLE["tester@example.com"]
outsider = sign_in(OUTSIDER, "made-up-pass-1")
ev = [e for e in query("evidence", "projectId", PROJECT) if e.get("kind") == "image"][0]
EV, IMAGE = ev["id"], ev["source"]["id"]
made = []

print("Sign-in")
check("no token: 401", http("GET", f"{API}?projectId={PROJECT}")[0] == 401)
check("a bad token: 401", http("GET", f"{API}?projectId={PROJECT}", token="not-a-token")[0] == 401)

print("The inspection's owner")
s, d = http("GET", f"{API}?projectId={PROJECT}", token=owner)
check(f"lists the inspection's findings ({s}, {len(d.get('findings', []))})", s == 200 and isinstance(d.get("findings"), list))
s, d = http("GET", f"{API}?projectId={PROJECT}&imageId={IMAGE}", token=owner)
check("lists one image's", s == 200 and all(f["imageId"] == IMAGE for f in d["findings"]))
rect = {"shape": "rectangle", "points": [10, 10, 110, 10, 110, 60, 10, 60]}
s, d = http("POST", API, {"evidenceId": EV, "geometry": rect, "defectClass": "Made-up class", "severity": 2}, owner)
check(f"marks a finding ({s})", s == 201 and d.get("id"))
fid = d.get("id"); made.append(fid)
f = doc(f"findings/{fid}") or {}
check("stored with the image's scope, rev 1, by the caller", f.get("projectId") == PROJECT and f.get("imageId") == IMAGE and f.get("rev") == 1
      and f.get("updatedBy") == owner_uid and f.get("createdBy") == owner_uid and f.get("updatedVia") == "workspace")
check(f"measured by the server ({f.get('measurements')})", (f.get("measurements") or {}).get("lengthPx") == 300 and f["measurements"].get("areaPx") == 5000)
check("the annotation gets its polygon (trigger)", wait_for(lambda: (doc(f"findings/{fid}") or {}).get("inAnnotation") is True))

s, d = http("PATCH", f"{API}/{fid}", {"severity": 3, "note": "made-up note"}, owner)
f = doc(f"findings/{fid}") or {}
check(f"changes severity and note: rev 2 ({s}, {d})", s == 200 and d.get("rev") == 2 and f.get("severity") == 3 and f.get("note") == "made-up note" and f.get("rev") == 2)
s, _ = http("PATCH", f"{API}/{fid}", {"reviewStatus": "reviewed"}, owner)
f = doc(f"findings/{fid}") or {}
check("reviews it: who and when set, rev unchanged", s == 200 and f.get("reviewStatus") == "reviewed" and f.get("reviewedBy") == owner_uid and f.get("reviewedAt") and f.get("rev") == 2)
moved = {"shape": "rectangle", "points": [10, 10, 210, 10, 210, 60, 10, 60]}
http("PATCH", f"{API}/{fid}", {"geometry": moved}, owner)
f = doc(f"findings/{fid}") or {}
check("moves it: measured again, rev 3", (f.get("measurements") or {}).get("areaPx") == 10000 and f.get("rev") == 3)
check("refuses fields it doesn't own (measurements, rev, projectId)", all(http("PATCH", f"{API}/{fid}", {k: v}, owner)[0] == 400
      for k, v in (("measurements", {"lengthPx": 1}), ("rev", 99), ("projectId", "other"))))
check("refuses a bad review status and a bad shape", http("PATCH", f"{API}/{fid}", {"reviewStatus": "done"}, owner)[0] == 400
      and http("PATCH", f"{API}/{fid}", {"geometry": {"shape": "blob", "points": []}}, owner)[0] == 400)
s1, _ = http("POST", f"{API}/{fid}/tags", {"tagId": "made-up-tag", "action": "link"}, owner)
linked = (doc(f"findings/{fid}") or {}).get("manualTagIds")
s2, _ = http("POST", f"{API}/{fid}/tags", {"tagId": "made-up-tag", "action": "unlink"}, owner)
f = doc(f"findings/{fid}") or {}
check(f"links and unlinks a tag ({linked}; then {f.get('manualTagIds')}, excluded {f.get('excludedTagIds')})",
      s1 == s2 == 200 and "made-up-tag" in linked and "made-up-tag" not in f.get("manualTagIds", []) and "made-up-tag" in f.get("excludedTagIds", []))
s, d = http("POST", f"{API}/remeasure", {"evidenceId": EV}, owner)
check(f"re-measures the image's findings ({s}, {d})", s == 200 and "changed" in d)
s, d = http("GET", f"{API}/{fid}", token=owner)
check("reads one finding, dates as text", s == 200 and d.get("id") == fid and isinstance(d.get("createdAt"), str))

print("Someone outside the inspection")
check("can't list it", http("GET", f"{API}?projectId={PROJECT}", token=outsider)[0] == 403)
check("can't read a finding (404)", http("GET", f"{API}/{fid}", token=outsider)[0] == 404)
check("can't mark one", http("POST", API, {"evidenceId": EV, "geometry": rect, "defectClass": "x"}, outsider)[0] == 403)
check("can't change, tag, reject or remove one", http("PATCH", f"{API}/{fid}", {"severity": 1}, outsider)[0] == 403
      and http("POST", f"{API}/{fid}/tags", {"tagId": "t", "action": "link"}, outsider)[0] == 403
      and http("POST", f"{API}/{fid}/reject", {}, outsider)[0] == 403 and http("DELETE", f"{API}/{fid}", token=outsider)[0] == 403)
check("the finding is as the owner left it", (doc(f"findings/{fid}") or {}).get("severity") == 3)

print("Reject and remove")
s, d = http("POST", API, {"evidenceId": EV, "geometry": rect, "defectClass": "Made-up class"}, owner)
rid = d.get("id"); made.append(rid)
s, _ = http("POST", f"{API}/{rid}/reject", {}, owner)
fb = [x for x in query("ai_feedback", "findingId", rid)]
check(f"rejecting keeps it as AI feedback and removes it ({s})", s == 200 and len(fb) == 1 and fb[0].get("by") == owner_uid and doc(f"findings/{rid}") is None)
ANN, POLY = f["annotationId"], f["polygonId"]
s, _ = http("DELETE", f"{API}/{fid}", token=owner)
check(f"removes a finding ({s})", s == 200 and doc(f"findings/{fid}") is None)
check("and its polygon leaves the annotation (trigger)", wait_for(lambda: not any(isinstance(x, dict) and x.get("id") == POLY
      for x in ((doc(f"annotations/{ANN}") or {}).get("polygons") or []))))
check("a removed finding: 404", http("PATCH", f"{API}/{fid}", {"severity": 1}, owner)[0] == 404)

for x in made:
    db.delete("findings", x)
    # and its polygon, should a slow sync have left it in the annotation (the sync would make the finding again)
    ann, poly = x.rsplit("_", 1)
    a = db.get("annotations", ann)
    if a and any(isinstance(p, dict) and p.get("id") == poly for p in a.get("polygons") or []):
        db.merge("annotations", ann, {"polygons": [p for p in a["polygons"] if not (isinstance(p, dict) and p.get("id") == poly)]})
for x in fb:
    db.delete("ai_feedback", x["id"])

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
raise SystemExit(0 if all(results) else 1)
