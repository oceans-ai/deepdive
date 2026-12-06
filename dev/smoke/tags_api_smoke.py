"""The platform API's routes for tags on a plant layout and merging tags (functions/src/api/layouts.ts, tags.ts) on the
new stack (Postgres, Keycloak): the owner places a tag by hand on a made-up plant layout (a label in layout metres, synced into the
tag's placement) and takes it off; someone outside, or without signing in, is refused. A tag made twice is merged:
its placements, findings, images and the tags under it go to the other, and it is removed; a tag from the layout's
structure can't be merged away, nor one into a tag inside it. An organisation's owner can't publish to the library. Made-up records on the demo asset, removed afterwards.

    docker run --rm --network host -v "$PWD/dev/smoke:/smoke:ro" python:3.12-slim bash -c \
      "pip install -q 'psycopg[binary]==3.2.3' && python /smoke/tags_api_smoke.py"
"""
import time
from stack import PEOPLE, API, Records, delete_at, doc_at, ensure_person, http, not_operator, put_at, sign_in

ASSET, ORG, LAYOUT = "demo-turbine-b07", "example.com", "e2e-tagsapi-layout"
db = Records()
results = []


def check(what, ok):
    results.append(bool(ok)); print(f"  {'PASS' if ok else 'FAIL'}  {what}")


def put(path, data):
    put_at(db, path, data)


def doc(path):
    return doc_at(db, path)


def wait_for(fn, seconds=30):
    end = time.time() + seconds
    while time.time() < end:
        r = fn()
        if r: return r
        time.sleep(1)
    return fn()


def tag_named(name):
    for i, t in db.where("asset_tags", "assetId", ASSET):
        if t.get("name") == name: return {**t, "id": i}
    return None


OUTSIDER = "api-outsider@made-up.example"
ensure_person(OUTSIDER)
owner, owner_uid = sign_in("tester@example.com"), PEOPLE["tester@example.com"]
outsider = sign_in(OUTSIDER, "made-up-pass-1")
TAGS = ["e2e-tagsapi-dup", "e2e-tagsapi-orig", "e2e-tagsapi-part", "e2e-tagsapi-plant"]
made_names = ["Made-up Inverter (e2e)"]


def cleanup():
    for path in [f"asset_tags/{t}" for t in TAGS] + ["findings/e2e-tagsapi-f", "evidence/e2e-tagsapi-ev", f"plant_layouts/{LAYOUT}/annotations/labels", f"plant_layouts/{LAYOUT}"]:
        delete_at(db, path)
    for n in made_names:
        t = tag_named(n)
        if t: db.delete("asset_tags", t["id"])


cleanup()
try:
    put(f"plant_layouts/{LAYOUT}", {"assetId": ASSET, "domain": ORG, "fileName": "made-up plant (e2e).dxf", "status": "confirmed", "version": 1,
                                    "layoutPath": f"plant-layouts/{LAYOUT}/v1.json"})
    print("A tag placed by hand on the plant layout")
    label = {"title": "Made-up Inverter (e2e)", "point": {"x": 700012.5, "y": 6600004.0}, "area": {"x": 700010.0, "y": 6600002.0, "w": 5.0, "h": 4.0}}
    s, d = http("POST", f"{API}/layouts/{LAYOUT}/labels", label, owner)
    check(f"placed ({s})", s == 201 and d.get("id"))
    t = wait_for(lambda: (lambda x: x if x and x.get("placements") else None)(tag_named("Made-up Inverter (e2e)")), 40) or {}
    p0 = (t.get("placements") or [{}])[0]
    check(f"its tag, placed on the layout in layout metres ({p0.get('refType')}, {p0.get('point')})",
          p0.get("refType") == "layout" and p0.get("refId") == LAYOUT and p0.get("point", {}).get("x") == 700012.5 and p0.get("area", {}).get("w") == 5.0)
    check("someone outside the asset, or not signed in, is refused",
          http("POST", f"{API}/layouts/{LAYOUT}/labels", label, outsider)[0] == 403 and http("POST", f"{API}/layouts/{LAYOUT}/labels", label)[0] == 401)
    check("a label needs a name and a place", http("POST", f"{API}/layouts/{LAYOUT}/labels", {"title": "x"}, owner)[0] == 400
          and http("POST", f"{API}/layouts/{LAYOUT}/labels", {"point": {"x": 1, "y": 2}}, owner)[0] == 400)
    s, d = http("DELETE", f"{API}/layouts/{LAYOUT}/labels/{p0.get('labelId')}", token=owner)
    check(f"taken off: the placement goes, the tag stays ({s} {d.get('message', '')})", s == 200 and wait_for(lambda: (lambda x: x is not None and not x.get("placements"))(tag_named("Made-up Inverter (e2e)")), 30))

    print("The library (Oceans AI's profiles and rule sets)")
    with not_operator(owner_uid):
        check("an organisation's owner can't publish a library profile or rule set", http("POST", f"{API}/library/profiles", {"profile": {"key": "x"}}, owner)[0] == 403
              and http("POST", f"{API}/library/rule-sets", {"ruleSet": {"key": "x"}}, owner)[0] == 403)

    print("Merging a tag made twice")
    lay = {"refType": "layout", "refId": LAYOUT, "labelId": "e2e-lbl", "point": {"x": 700020.0, "y": 6600004.0}}
    put("asset_tags/e2e-tagsapi-dup", {"assetId": ASSET, "domain": ORG, "name": "Made-up Duplicate (e2e)", "nameKey": "made-up duplicate (e2e)", "kind": "component",
                                       "source": "manual", "placements": [lay], "refIds": [LAYOUT]})
    put("asset_tags/e2e-tagsapi-orig", {"assetId": ASSET, "domain": ORG, "name": "Made-up Original (e2e)", "nameKey": "made-up original (e2e)", "kind": "component",
                                        "source": "manual", "placements": [], "refIds": []})
    put("asset_tags/e2e-tagsapi-part", {"assetId": ASSET, "domain": ORG, "name": "Made-up Part (e2e)", "nameKey": "made-up part (e2e)", "kind": "point",
                                        "source": "manual", "parentId": "e2e-tagsapi-dup", "placements": [], "refIds": []})
    put("asset_tags/e2e-tagsapi-plant", {"assetId": ASSET, "domain": ORG, "name": "Made-up Station (e2e)", "nameKey": "plant station made-up", "kind": "component",
                                         "source": "plant", "plant": {"layoutId": LAYOUT, "level": "station", "key": "MU"}})
    put("findings/e2e-tagsapi-f", {"assetId": ASSET, "projectId": "demo-demo-tur-2026", "defectClass": "Crack", "severity": 1, "status": "open",
                                   "manualTagIds": ["e2e-tagsapi-dup"], "excludedTagIds": [], "assetTagIds": ["e2e-tagsapi-dup"]})
    put("evidence/e2e-tagsapi-ev", {"assetId": ASSET, "projectId": "demo-demo-tur-2026", "kind": "image", "source": {"collection": "images", "id": "e2e-tagsapi-none"},
                                    "manualTagIds": ["e2e-tagsapi-dup"], "excludedTagIds": [], "tagIds": ["e2e-tagsapi-dup"]})
    time.sleep(2)
    check("not someone outside the asset", http("POST", f"{API}/tags/e2e-tagsapi-dup/merge", {"into": "e2e-tagsapi-orig"}, outsider)[0] == 403)
    s, d = http("POST", f"{API}/tags/e2e-tagsapi-plant/merge", {"into": "e2e-tagsapi-orig"}, owner)
    check(f"a tag from the layout's structure isn't merged away ({d.get('message', '')[:60]})", s == 400 and "plant layout" in d.get("message", ""))
    s, d = http("POST", f"{API}/tags/e2e-tagsapi-dup/merge", {"into": "e2e-tagsapi-part"}, owner)
    check(f"nor into a tag inside it ({d.get('message', '')[:50]})", s == 400 and "inside" in d.get("message", ""))
    s, d = http("POST", f"{API}/tags/e2e-tagsapi-dup/merge", {"into": "e2e-tagsapi-orig"}, owner)
    check(f"merged ({s}: {d.get('findings')} finding, {d.get('items')} image, {d.get('children')} tag under it)",
          s == 200 and d.get("findings") == 1 and d.get("items") == 1 and d.get("children") == 1)
    orig = doc("asset_tags/e2e-tagsapi-orig") or {}
    check("its placement joined the other's", any(p.get("labelId") == "e2e-lbl" and p.get("refType") == "layout" for p in orig.get("placements") or [])
          and LAYOUT in (orig.get("refIds") or []))
    check("it is removed", doc("asset_tags/e2e-tagsapi-dup") is None)
    check("the tag under it is under the other", (doc("asset_tags/e2e-tagsapi-part") or {}).get("parentId") == "e2e-tagsapi-orig")
    f = wait_for(lambda: (lambda x: x if x and "e2e-tagsapi-orig" in (x.get("assetTagIds") or []) and "e2e-tagsapi-dup" not in (x.get("assetTagIds") or []) else None)(doc("findings/e2e-tagsapi-f")), 30) or {}
    check(f"the finding at it is at the other ({f.get('manualTagIds')}, {f.get('assetTagIds')})", f.get("manualTagIds") == ["e2e-tagsapi-orig"])
    ev = doc("evidence/e2e-tagsapi-ev") or {}
    check(f"and the image ({ev.get('manualTagIds')})", ev.get("manualTagIds") == ["e2e-tagsapi-orig"] and "e2e-tagsapi-dup" not in (ev.get("tagIds") or []))
finally:
    cleanup()

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
raise SystemExit(0 if all(results) else 1)
