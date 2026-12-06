"""The platform API's evidence, comment and saved-view routes (functions/src/api/evidence.ts, comments.ts, views.ts)
on the new stack (Postgres, Keycloak): the inspection's owner marks images reviewed (one and many), sets and clears a scale (its
findings measured again), tags images, comments, edits, resolves and removes comments, saves and removes views;
someone outside is refused. Uses the demo data and a made-up outsider account; puts back what it changed.

    docker run --rm --network host -v "$PWD/dev/smoke:/smoke:ro" python:3.12-slim bash -c \
      "pip install -q 'psycopg[binary]==3.2.3' && python /smoke/records_api_smoke.py"
"""
import json
from stack import PEOPLE, PROJECT, API, Records, ensure_person, http, sign_in

ORG = "example.com"
db = Records()
results = []


def check(what, ok):
    results.append(bool(ok)); print(f"  {'PASS' if ok else 'FAIL'}  {what}")


def doc(path):
    kind, id = path.split("/", 1)
    return db.get(kind, id)


raw = doc


def query(kind, field, value):
    return [dict(id=i, **d) for i, d in db.where(kind, field, value)]


def restore(path, fields, keys):
    """Put these fields back as they were (absent ones removed), in one statement: others use the demo inspection too."""
    kind, id = path.split("/", 1)
    keep = {k: fields[k] for k in keys if k in fields}
    db.db.execute("update records set data = (data - %s::text[]) || %s::jsonb where kind = %s and id = %s", (list(keys), json.dumps(keep), kind, id))


OUTSIDER = "api-outsider@made-up.example"
ensure_person(OUTSIDER)
owner, owner_uid = sign_in("tester@example.com"), PEOPLE["tester@example.com"]
outsider = sign_in(OUTSIDER, "made-up-pass-1")
evs = [e for e in query("evidence", "projectId", PROJECT) if e.get("kind") == "image"][:2]
videos = [e for e in query("evidence", "projectId", PROJECT) if e.get("kind") == "video"][:1]
EV, EV2 = evs[0]["id"], evs[1]["id"]
KEYS = ["reviewStatus", "reviewedBy", "reviewedAt", "scale", "manualTagIds", "excludedTagIds", "updatedBy", "narration"]
saved = {e: raw(f"evidence/{e}") for e in [EV, EV2] + [v["id"] for v in videos]}

print("Evidence: the owner")
s, _ = http("PATCH", f"{API}/evidence/{EV}", {"reviewStatus": "checked"}, owner)
e = doc(f"evidence/{EV}")
check(f"marks an image checked, who and when set ({s})", s == 200 and e.get("reviewStatus") == "checked" and e.get("reviewedBy") == owner_uid and e.get("reviewedAt"))
s, d = http("PATCH", f"{API}/evidence/{EV}", {"scale": 25}, owner)
e = doc(f"evidence/{EV}")
check(f"sets a scale, its findings measured again ({s}, {d})", s == 200 and (e.get("scale") or {}).get("mmPerPx") == 25 and "remeasured" in d)
fs = [f for f in query("findings", "imageId", e["source"]["id"]) if f.get("geometry")]
check(f"the image's findings in mm at that scale ({len(fs)})", all((f.get("measurements") or {}).get("scaleSource") == "manual" for f in fs))
s, _ = http("PATCH", f"{API}/evidence/{EV}", {"scale": None}, owner)
check("clears it", s == 200 and doc(f"evidence/{EV}").get("scale") is None
      and all((f.get("measurements") or {}).get("scaleSource") != "manual" for f in query("findings", "imageId", e["source"]["id"]) if f.get("geometry")))
check("refuses a bad scale, a narration on an image, other fields", http("PATCH", f"{API}/evidence/{EV}", {"scale": -1}, owner)[0] == 400
      and http("PATCH", f"{API}/evidence/{EV}", {"narration": "x"}, owner)[0] == 400 and http("PATCH", f"{API}/evidence/{EV}", {"assetId": "x"}, owner)[0] == 400)
if videos:
    s, _ = http("PATCH", f"{API}/evidence/{videos[0]['id']}", {"narration": "Made-up narration"}, owner)
    check(f"narrates a video ({s})", s == 200 and (doc(f"evidence/{videos[0]['id']}").get("narration") or {}).get("text") == "Made-up narration")
s1, _ = http("POST", f"{API}/evidence/{EV}/tags", {"tagId": "made-up-tag", "action": "link"}, owner)
s2, _ = http("POST", f"{API}/evidence/{EV}/tags", {"tagId": "made-up-tag", "action": "unlink"}, owner)
e = doc(f"evidence/{EV}")
check("links and unlinks a tag", s1 == s2 == 200 and "made-up-tag" not in e.get("manualTagIds", []) and "made-up-tag" in e.get("excludedTagIds", []))
s, d = http("POST", f"{API}/evidence/review", {"ids": [EV, EV2], "status": "reviewed"}, owner)
check(f"marks several reviewed ({s}, {d})", s == 200 and all(doc(f"evidence/{x}").get("reviewStatus") == "reviewed" for x in (EV, EV2)))
s, _ = http("POST", f"{API}/evidence/tags", {"ids": [EV, EV2], "tagId": "made-up-tag-2"}, owner)
check("puts several at a tag", s == 200 and all("made-up-tag-2" in doc(f"evidence/{x}").get("manualTagIds", []) for x in (EV, EV2)))

print("Evidence: someone outside")
check("can't change one, tag one, or many", http("PATCH", f"{API}/evidence/{EV}", {"reviewStatus": "unreviewed"}, outsider)[0] == 403
      and http("POST", f"{API}/evidence/{EV}/tags", {"tagId": "t", "action": "link"}, outsider)[0] == 403
      and http("POST", f"{API}/evidence/review", {"ids": [EV, EV2], "status": "unreviewed"}, outsider)[0] == 403
      and http("POST", f"{API}/evidence/tags", {"ids": [EV], "tagId": "t"}, outsider)[0] == 403)
check("nothing changed", doc(f"evidence/{EV}").get("reviewStatus") == "reviewed")
for x, f in saved.items():
    restore(f"evidence/{x}", f, KEYS)

print("Comments")
target = {"type": "image", "id": EV, "label": "Made-up image", "item": EV}
s, d = http("POST", f"{API}/comments", {"projectId": PROJECT, "target": target, "text": "  Made-up comment  ", "mentions": []}, owner)
cid = d.get("id")
c = doc(f"comments/{cid}") or {}
check(f"the owner comments: as themselves, unresolved, the inspection's org ({s})", s == 201 and c.get("authorId") == owner_uid
      and c.get("text") == "Made-up comment" and c.get("resolved") is False and c.get("domain") == ORG and c.get("projectId") == PROJECT)
s, d = http("POST", f"{API}/comments", {"projectId": PROJECT, "target": target, "text": "A made-up reply", "parentId": cid}, owner)
rid = d.get("id")
check("replies to it", s == 201 and (doc(f"comments/{rid}") or {}).get("parentId") == cid)
check("edits the text", http("PATCH", f"{API}/comments/{cid}", {"text": "Made-up comment, edited", "mentions": []}, owner)[0] == 200
      and doc(f"comments/{cid}").get("text") == "Made-up comment, edited" and doc(f"comments/{cid}").get("editedAt"))
check("resolves it", http("PATCH", f"{API}/comments/{cid}", {"resolved": True}, owner)[0] == 200 and doc(f"comments/{cid}").get("resolvedBy") == owner_uid)
check("reopens it", http("PATCH", f"{API}/comments/{cid}", {"resolved": False}, owner)[0] == 200 and doc(f"comments/{cid}").get("resolvedBy") is None)
check("refuses an empty comment or an unknown target", http("POST", f"{API}/comments", {"projectId": PROJECT, "target": target, "text": " "}, owner)[0] == 400
      and http("POST", f"{API}/comments", {"projectId": PROJECT, "target": {"type": "x", "id": "y"}, "text": "x"}, owner)[0] == 400)
check("someone outside can't comment, edit, resolve or remove", http("POST", f"{API}/comments", {"projectId": PROJECT, "target": target, "text": "x"}, outsider)[0] == 403
      and http("PATCH", f"{API}/comments/{cid}", {"text": "x"}, outsider)[0] == 403 and http("PATCH", f"{API}/comments/{cid}", {"resolved": True}, outsider)[0] == 403
      and http("DELETE", f"{API}/comments/{cid}", token=outsider)[0] == 403)
check("removes them", http("DELETE", f"{API}/comments/{rid}", token=owner)[0] == 200 and http("DELETE", f"{API}/comments/{cid}", token=owner)[0] == 200
      and doc(f"comments/{cid}") is None)

print("Saved views")
s, d = http("POST", f"{API}/views", {"domain": ORG, "projectId": PROJECT, "name": "Made-up view", "filter": {"conditions": ["severe"]}}, owner)
vid = d.get("id")
v = doc(f"saved_views/{vid}") or {}
check(f"the owner saves a view for the inspection ({s})", s == 201 and v.get("createdBy") == owner_uid and v.get("projectId") == PROJECT)
s, d = http("POST", f"{API}/views", {"domain": ORG, "projectId": None, "name": "Made-up view, all", "filter": {}}, owner)
vall = d.get("id")
check(f"and one for all the organisation's inspections ({s})", s == 201)
check("can't file a view under another organisation", http("POST", f"{API}/views", {"domain": "made-up-other.example", "projectId": PROJECT, "name": "x", "filter": {}}, owner)[0] == 403
      and http("POST", f"{API}/views", {"domain": "made-up-other.example", "projectId": None, "name": "x", "filter": {}}, owner)[0] == 403)
check("someone outside can't save or remove one", http("POST", f"{API}/views", {"domain": ORG, "projectId": PROJECT, "name": "x", "filter": {}}, outsider)[0] == 403
      and http("DELETE", f"{API}/views/{vid}", token=outsider)[0] == 403)
check("removes them", http("DELETE", f"{API}/views/{vid}", token=owner)[0] == 200 and http("DELETE", f"{API}/views/{vall}", token=owner)[0] == 200
      and doc(f"saved_views/{vid}") is None)

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
raise SystemExit(0 if all(results) else 1)
