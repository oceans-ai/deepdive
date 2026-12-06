"""The platform API's data set, item and inspection-method routes (functions/src/api/datasets.ts) on the new
stack (Postgres, Keycloak): the inspection's owner makes a data set, names, describes and types it, gives it capture conditions and
equipment from the register, pairs two, moves an image into one and back, removes an item and a data set with its
items (kept as deleted), and records methods; someone outside the inspection is refused. Uses the demo data,
made-up equipment and a made-up outsider account; puts back what it changes and removes what it makes.

    docker run --rm --network host -v "$PWD/dev/smoke:/smoke:ro" python:3.12-slim bash -c \
      "pip install -q 'psycopg[binary]==3.2.3' && python /smoke/datasets_api_smoke.py"
"""
import json
from stack import PEOPLE, PROJECT, API as BASE, Records, delete_at, doc_at, ensure_person, http, put_at, sign_in

API = BASE
ORG = "example.com"
db = Records()
results = []


def check(what, ok):
    results.append(bool(ok)); print(f"  {'PASS' if ok else 'FAIL'}  {what}")


def doc(path):
    return doc_at(db, path)


raw = doc


def put(path, data):
    put_at(db, path, data)


def query(kind, field, value):
    return [dict(id=i, **d) for i, d in db.where(kind, field, value)]


OUTSIDER = "api-outsider@made-up.example"
ensure_person(OUTSIDER)
owner, owner_uid = sign_in("tester@example.com"), PEOPLE["tester@example.com"]
outsider = sign_in(OUTSIDER, "made-up-pass-1")
put("equipment/e2e-api-camera", {"domain": ORG, "kind": "camera", "make": "Made-up", "model": "Cam 1", "serial": "MU-1", "specs": {}, "sensors": []})
put("equipment/e2e-api-other", {"domain": "made-up-other.example", "kind": "camera", "make": "Other", "model": "Cam", "specs": {}, "sensors": []})
project_before = raw(f"projects/{PROJECT}")
images = [e for e in query("evidence", "projectId", PROJECT) if e.get("kind") == "image"]
EV = images[0]; IMG = EV["source"]["id"]; HOME = doc(f"images/{IMG}").get("folderPath")
image_before = raw(f"images/{IMG}")

print("The inspection's owner")
s, d = http("POST", f"{API}/datasets", {"projectId": PROJECT, "name": "Made-up flight (e2e api)", "dataType": "rgb"}, owner)
A = d.get("path", "")
a = doc(A) or {}
check(f"makes a data set: a path in the inspection, typed, by them ({s}, {A})", s == 201 and A.startswith(f"projects/{PROJECT}/folders/")
      and a.get("name") == "Made-up flight (e2e api)" and a.get("kind") == "dataset" and a.get("dataType") == "rgb" and a.get("createdBy") == owner_uid)
s, d = http("POST", f"{API}/datasets", {"projectId": PROJECT, "name": "Made-up thermal (e2e api)", "dataType": "thermal"}, owner)
B = d.get("path", "")
s, _ = http("PATCH", f"{API}/datasets", {"path": B, "name": "Made-up thermal, renamed (e2e api)", "note": "Made-up note",
                                         "conditions": {"emissivity": 0.95, "distance": 5}, "equipment": ["e2e-api-camera"]}, owner)
b = doc(B) or {}
check(f"names, describes, gives conditions and equipment ({s})", s == 200 and b.get("name") == "Made-up thermal, renamed (e2e api)" and b.get("note") == "Made-up note"
      and b.get("conditions") == {"emissivity": 0.95, "distance": 5} and [e.get("id") for e in b.get("equipment", [])] == ["e2e-api-camera"]
      and b["equipment"][0].get("name") == "Made-up Cam 1 (MU-1)" and b["equipment"][0].get("linkedBy") == "hand")
check("refuses equipment from another organisation's register", http("PATCH", f"{API}/datasets", {"path": B, "equipment": ["e2e-api-other"]}, owner)[0] == 400)
check("refuses an unknown type, condition or field", http("PATCH", f"{API}/datasets", {"path": B, "dataType": "lidar"}, owner)[0] == 400
      and http("PATCH", f"{API}/datasets", {"path": B, "conditions": {"colour": 3}}, owner)[0] == 400
      and http("PATCH", f"{API}/datasets", {"path": B, "pairedWith": A}, owner)[0] == 400)
check("refuses a path outside an inspection", http("PATCH", f"{API}/datasets", {"path": "users/x", "name": "x"}, owner)[0] == 400)
s, _ = http("POST", f"{API}/datasets/pair", {"thermal": B, "visual": A}, owner)
check(f"pairs them ({s})", s == 200 and doc(B).get("pairedWith") == A and doc(A).get("pairedWith") == B and doc(B).get("camera") == "thermal")
s, d = http("POST", f"{API}/items/move", {"ids": [EV["id"]], "to": A}, owner)
check(f"moves an image into one ({s}, {d})", s == 200 and doc(f"images/{IMG}").get("folderPath") == A and doc(f"images/{IMG}").get("movedBy") == owner_uid)
check("refuses a move outside its inspection", http("POST", f"{API}/items/move", {"ids": [EV["id"]], "to": "projects/demo-demo-tur-2025/folders/x"}, owner)[0] in (403, 404))
http("POST", f"{API}/items/move", {"ids": [EV["id"]], "to": HOME}, owner)
check("and back", doc(f"images/{IMG}").get("folderPath") == HOME)
s, _ = http("POST", f"{API}/inspections/{PROJECT}/methods", {"methods": ["visual", "thermal"]}, owner)
check(f"records the inspection's methods ({s})", s == 200 and {"visual", "thermal"} <= set(doc(f"projects/{PROJECT}").get("methods", [])))

print("Someone outside the inspection")
check("can't make, change, pair or remove data sets", http("POST", f"{API}/datasets", {"projectId": PROJECT, "name": "x"}, outsider)[0] == 403
      and http("PATCH", f"{API}/datasets", {"path": A, "name": "x"}, outsider)[0] == 403
      and http("POST", f"{API}/datasets/pair", {"thermal": B, "visual": A}, outsider)[0] == 403
      and http("POST", f"{API}/datasets/delete", {"path": A}, outsider)[0] == 403)
check("can't move or remove items, or record methods", http("POST", f"{API}/items/move", {"ids": [EV["id"]], "to": A}, outsider)[0] == 403
      and http("POST", f"{API}/items/delete", {"ids": [EV["id"]]}, outsider)[0] == 403
      and http("POST", f"{API}/inspections/{PROJECT}/methods", {"methods": ["xray"]}, outsider)[0] == 403)
check("nothing changed", doc(A).get("name") == "Made-up flight (e2e api)" and doc(f"images/{IMG}").get("folderPath") == HOME and not doc(f"images/{IMG}").get("deleted"))

print("Removing")
# made-up items in data set A (admin access), as an upload would leave them
for n in (1, 2):
    put(f"images/e2e-api-img-{n}", {"projectId": PROJECT, "assetId": EV["assetId"], "folderPath": A, "fileName": f"e2e-{n}.jpg", "deleted": False})
s, d = http("POST", f"{API}/datasets/delete", {"path": A}, owner)
check(f"removes a data set with its items, found by the server ({s}, {d})", s == 200 and d.get("items") == 2 and doc(A).get("deletedDate")
      and all(doc(f"images/e2e-api-img-{n}").get("deleted") is True for n in (1, 2)))
put("images/e2e-api-img-3", {"projectId": PROJECT, "assetId": EV["assetId"], "folderPath": B, "fileName": "e2e-3.jpg", "deleted": False})
put("evidence/images_e2e-api-img-3", {"projectId": PROJECT, "assetId": EV["assetId"], "kind": "image", "source": {"collection": "images", "id": "e2e-api-img-3"}})
s, _ = http("POST", f"{API}/items/delete", {"ids": ["images_e2e-api-img-3"]}, owner)
check(f"removes an item (kept as deleted) ({s})", s == 200 and doc("images/e2e-api-img-3").get("deleted") is True and doc("images/e2e-api-img-3").get("deletedBy") == owner_uid)

for path in (A, B, "images/e2e-api-img-1", "images/e2e-api-img-2", "images/e2e-api-img-3", "evidence/images_e2e-api-img-3",
             "equipment/e2e-api-camera", "equipment/e2e-api-other"):
    delete_at(db, path)
for x in db.ids("evidence", "source.id", "e2e-api-img-1") + db.ids("evidence", "source.id", "e2e-api-img-2"):   # the jobs' evidence for them
    db.delete("evidence", x)
# as they were (absent fields removed), in one statement each: others use the demo inspection too


def restore(kind, id, before, keys):
    keep = {k: before[k] for k in keys if k in before}
    db.db.execute("update records set data = (data - %s::text[]) || %s::jsonb where kind = %s and id = %s", (list(keys), json.dumps(keep), kind, id))


restore("projects", PROJECT, project_before, ["methods"])
restore("images", IMG, image_before, ["movedBy", "folderPath"])

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
raise SystemExit(0 if all(results) else 1)
