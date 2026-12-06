"""The platform API's deletion routes (functions/src/api/deletion.ts) on the new stack (Postgres, Keycloak), with a
made-up asset of the demo organisation: an asset item's usage (a tag with a finding and a tag inside it can't go; one
placed on a drawing can't take the drawing with it) and deleting a free tag, which takes its label off the drawing;
then the drawing. An inspection holding an image can't be deleted, nor its asset; once empty, the inspection is (the
organisation's allowance given back), then the asset with its last (empty) inspection. Someone outside is refused.
Everything made is removed.

    docker run --rm --network host -v "$PWD/dev/smoke:/smoke:ro" python:3.12-slim bash -c \
      "pip install -q 'psycopg[binary]==3.2.3' && python /smoke/deletion_api_smoke.py"
"""
import time
from stack import PEOPLE, API, Records, delete_at, doc_at, ensure_person, http, put_at, sign_in

ORG, RUN = "example.com", f"dapi{int(time.time()) % 100000}"
db = Records()
results = []


def check(what, ok):
    results.append(bool(ok)); print(f"  {'PASS' if ok else 'FAIL'}  {what}")


def doc(path):
    return doc_at(db, path)


def put(path, data):
    put_at(db, path, data)


OUTSIDER = "api-outsider@made-up.example"
ensure_person(OUTSIDER)
owner, uid = sign_in("tester@example.com"), PEOPLE["tester@example.com"]
outsider = sign_in(OUTSIDER, "made-up-pass-1")
A, PR, IMG, DR = f"{RUN}-asset", f"{RUN}-proj", f"{RUN}-img", f"{RUN}-drawing"
T1, T2, T3, F = f"{RUN}-t1", f"{RUN}-t2", f"{RUN}-t3", f"{RUN}-f"
made = [f"findings/{F}", f"images/{IMG}", f"asset_tags/{T3}", f"asset_tags/{T2}", f"asset_tags/{T1}", f"technical-drawing/{DR}/annotations/labels",
        f"technical-drawing/{DR}", f"projects/{PR}", f"assets/{A}", f"counted/assets_{A}", f"counted/projects_{PR}"]
counts0 = (doc(f"domain-users/{ORG}") or {}).copy()
try:
    put(f"assets/{A}", {"name": "Made-up asset", "domain": ORG, "createdBy": uid, "users": [uid], "deleted": False})
    put(f"projects/{PR}", {"name": "Made-up inspection", "assetId": A, "domain": ORG, "createdBy": uid, "deleted": False,
                           "people": {uid: {"role": "owner", "readonly": False}}})
    put(f"technical-drawing/{DR}", {"assetId": A, "fileName": "made-up drawing.png", "fileUrl": f"http://localhost:8333/deepdive/{RUN}/none.png"})
    put(f"technical-drawing/{DR}/annotations/labels", {"label": [{"id": "L1", "title": "Made-up valve", "point": {"x": 1, "y": 2}}]})
    put(f"asset_tags/{T1}", {"assetId": A, "domain": ORG, "name": "Made-up valve", "nameKey": "made-up valve", "kind": "point",
                             "placements": [{"refType": "drawing", "refId": DR, "labelId": "L1", "point": {"x": 1, "y": 2}}], "refIds": [DR]})
    put(f"asset_tags/{T2}", {"assetId": A, "domain": ORG, "name": "Made-up pump", "nameKey": "made-up pump", "kind": "component", "placements": [], "refIds": []})
    put(f"asset_tags/{T3}", {"assetId": A, "domain": ORG, "name": "Made-up seal", "nameKey": "made-up seal", "kind": "point", "parentId": T2, "placements": [], "refIds": []})
    put(f"images/{IMG}", {"projectId": PR, "assetId": A, "fileName": "made-up.jpg", "deleted": False})
    put(f"findings/{F}", {"assetId": A, "projectId": PR, "imageId": IMG, "defectClass": "Crack", "severity": 1, "status": "open", "assetTagIds": [T2]})
    time.sleep(2)

    print("An asset's tags and drawings")
    s, u = http("GET", f"{API}/asset-items/tag/{T2}/usage", token=owner)
    check(f"a tag with a finding and a tag inside it: can't go ({u.get('reasons')})", s == 200 and not u.get("canDelete") and u.get("findings") == 1 and u.get("childTags") == 1)
    check("… and isn't deleted", http("DELETE", f"{API}/asset-items/tag/{T2}", token=owner)[0] == 409 and doc(f"asset_tags/{T2}"))
    s, u = http("GET", f"{API}/asset-items/drawing/{DR}/usage", token=owner)
    check(f"a drawing with a tag placed on it: can't go ({u.get('reasons')})", s == 200 and not u.get("canDelete") and u.get("placedTags") == ["Made-up valve"])
    check("not for someone outside the asset", http("GET", f"{API}/asset-items/tag/{T1}/usage", token=outsider)[0] == 403
          and http("DELETE", f"{API}/asset-items/tag/{T1}", token=outsider)[0] == 403)
    s, _ = http("DELETE", f"{API}/asset-items/tag/{T1}", token=owner)
    labels = (doc(f"technical-drawing/{DR}/annotations/labels") or {}).get("label", [])
    check(f"a free tag deleted ({s}), its label taken off the drawing", s == 200 and doc(f"asset_tags/{T1}") is None and labels == [])
    time.sleep(2)
    s, _ = http("DELETE", f"{API}/asset-items/drawing/{DR}", token=owner)
    check(f"then the drawing ({s}), its labels with it", s == 200 and doc(f"technical-drawing/{DR}") is None and doc(f"technical-drawing/{DR}/annotations/labels") is None)

    print("Inspections and assets")
    s, c = http("GET", f"{API}/deletion/inspection/{PR}", token=owner)
    check(f"an inspection with an image: may, but can't ({[b.get('text') for b in c.get('blockers', [])]})",
          s == 200 and c.get("mayDelete") and c.get("isCreator") and not c.get("canDelete") and any("image" in b.get("text", "") for b in c.get("blockers", [])))
    check("… refused", http("DELETE", f"{API}/inspections/{PR}", token=owner)[0] == 409)
    s, c = http("GET", f"{API}/deletion/asset/{A}", token=owner)
    check("its asset can't go either", s == 200 and not c.get("canDelete") and any(b.get("projectId") == PR for b in c.get("blockers", [])))
    check("someone outside: not even asked", http("GET", f"{API}/deletion/asset/{A}", token=outsider)[0] == 403
          and http("DELETE", f"{API}/assets/{A}", token=outsider)[0] == 403)
    db.merge("images", IMG, {"deleted": True})
    time.sleep(3)
    before = (doc(f"domain-users/{ORG}") or {}).get("projects", 0)
    s, _ = http("DELETE", f"{API}/inspections/{PR}", token=owner)
    p = doc(f"projects/{PR}") or {}
    check(f"emptied (its image deleted, the finding left on it dropped): deleted ({s}), marked so", s == 200 and p.get("deleted") is True and p.get("deletedBy") == uid)
    check("the organisation's allowance given back", (doc(f"domain-users/{ORG}") or {}).get("projects", 0) == before - 1)
    check("deleting it again changes nothing", http("DELETE", f"{API}/inspections/{PR}", token=owner)[0] == 200
          and (doc(f"domain-users/{ORG}") or {}).get("projects", 0) == before - 1)
    db.delete("asset_tags", T3); db.delete("asset_tags", T2)
    put(f"projects/{PR}", {"name": "Made-up inspection", "assetId": A, "domain": ORG, "createdBy": uid, "deleted": False, "people": {uid: {"role": "owner", "readonly": False}}})
    a_before = (doc(f"domain-users/{ORG}") or {}).get("assets", 0)
    s, d = http("DELETE", f"{API}/assets/{A}", token=owner)
    check(f"an asset whose inspections are empty: deleted with them ({s}, {d.get('inspections')})", s == 200 and d.get("inspections") == 1
          and (doc(f"assets/{A}") or {}).get("deleted") is True and (doc(f"projects/{PR}") or {}).get("deleted") is True)
    check("its allowance given back", (doc(f"domain-users/{ORG}") or {}).get("assets", 0) == a_before - 1)
finally:
    for path in made:
        delete_at(db, path)
    # the made-up records' counts back as they were (they were made by hand, not counted when made)
    if counts0:
        db.merge("domain-users", ORG, {"projects": counts0.get("projects", 0), "assets": counts0.get("assets", 0)})

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
raise SystemExit(0 if all(results) else 1)
