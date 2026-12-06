"""Training sets from reviewed findings, F4a part 2 (functions/src/ai-training-set.ts, functions/src/api/ai-training.ts),
on made-up records:

  - only findings reviewed, checked (weight 1) or accepted (0.8) are labels: one waiting (drawn by hand, a scan's, an AI
    proposal corrected but not reviewed, on a reviewed image too) leaves its image out; an image marked reviewed with no
    findings is a clean example; a defect marked as a line leaves its image out; a finding waiting is not a label, an
    own class too (own classes reviewed are: decisions_smoke.py);
  - families by pack and capture (solar-thermal, solar-visual);
  - a set made as work: its COCO file in storage (catalogue keys as categories, outlines, boxes, weights, a circle as a
    polygon), its counts; made again: each image on the same side (train, val, test);
  - a finding added on an image an engine looked at is kept as a defect it missed (ai_feedback added);
  - corrections since the latest set (added, changed, rejected); at the organisation's threshold a set is made by
    itself (the hourly check), and not again without new corrections;
  - refused: a family that isn't one; someone outside the organisation; retired;
  - Admin › AI › Training data: the families by class with their corrections, the threshold set, the sets, one made from the
    screen; Your models with their scores.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" mcr.microsoft.com/playwright/python:v1.49.0-noble \\
      -v $HOME/bakeoff-data/shots/api:/out bash -c "pip install -q playwright==1.49.0 requests boto3 'psycopg[binary]==3.2.3' && python /smoke/ai_training_smoke.py"
"""
import json, sys, time
sys.path.insert(0, "/smoke")
import psycopg, requests
from playwright.sync_api import sync_playwright
from stack import PEOPLE, api, ensure_person, open_signed_in, remove_person, s3_delete_prefix, sign_in

PG = "postgresql://deepdive:local-dev-password@localhost:5434/deepdive"
RUN = f"tr{int(time.time()) % 100000}"
A = PEOPLE["tester@example.com"]
ORG = "example.com"
ASSET, P = f"{RUN}-blk", f"{RUN}-p1"
TSET, VSET = f"projects/{P}/folders/{RUN}-ir", f"projects/{P}/folders/{RUN}-rgb"
OUTSIDER = f"tr-outsider-{RUN}@example.org"
APP = "http://localhost:4200"
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}", flush=True)


db = psycopg.connect(PG, autocommit=True)
put = lambda kind, id, data: db.execute("insert into records (kind, id, data) values (%s, %s, %s) on conflict (kind, id) do update set data = excluded.data",
                                        (kind, id, json.dumps(data)))
get = lambda kind, id: (lambda r: r[0] if r else None)(db.execute("select data from records where kind = %s and id = %s", (kind, id)).fetchone())


def wait(cond, secs, step=1):
    end = time.time() + secs
    while time.time() < end:
        try:
            v = cond()
            if v: return v
        except Exception:
            pass
        time.sleep(step)
    return None


def family(r, key):
    return next((f for f in r.get("families") or [] if f["family"] == key), {"images": 0, "labels": 0, "classes": []})


BOX = lambda x, y, w=40, h=30: [x, y, x + w, y, x + w, y + h, x, y + h]
made_sets = []
now_t = lambda: {"$time": time.strftime("%Y-%m-%dT%H:%M:%S", time.gmtime()) + f".{int(time.time() * 1000) % 1000:03d}Z"}
learning_before = ((get("organisations", ORG) or {}).get("ai") or {}).get("learning")
started = now_t()
try:
    tok = sign_in("tester@example.com")
    s, before = api(tok, "GET", f"/orgs/{ORG}/ai/training")
    check(f"the organisation's training data ({s})", s == 200 and "families" in before)
    th0, vi0 = family(before, "solar-thermal"), family(before, "solar-visual")

    put("assets", ASSET, {"assetName": f"Made-up block {RUN}", "domain": ORG, "ownerOrg": ORG, "siteId": "demo-site-1", "assetClass": "solar-block", "users": [A], "createdBy": A, "deleted": False})
    put("projects", P, {"name": f"Made-up survey {RUN}", "domain": ORG, "ownerOrg": ORG, "assetId": ASSET, "inspectionDate": "2026-11-01", "deleted": False,
                        "methods": ["thermal"], "projectType": "thermal", "people": {A: {"role": "owner", "readonly": False}}})

    def image(n, folder, thermal):
        iid = f"{RUN}-i{n}"
        put("images", iid, {"projectId": P, "assetId": ASSET, "domain": ORG, "folderPath": folder, "fileName": f"made-up-{n}.jpg", "deleted": False,
                            "mediumFileUrl": f"projects/{P}/medium/{iid}.jpg", "mediumFileSize": {"width": 640, "height": 512}, **({"camera": "thermal"} if thermal else {})})
        return iid

    def evidence(iid, status):
        put("evidence", f"images_{iid}", {"projectId": P, "assetId": ASSET, "domain": ORG, "kind": "image", "title": iid, "source": {"collection": "images", "id": iid},
                                          "reviewStatus": status, "tagIds": []})

    def finding(iid, n, key, status, geometry, kind="thermal", **extra):
        fid = f"{RUN}-f{n}"
        put("findings", fid, {"projectId": P, "assetId": ASSET, "domain": ORG, "imageId": iid, "evidenceId": f"images_{iid}", "kind": kind, "defectClass": key,
                              "classKey": key, "standardClassKey": key, "reviewStatus": status, "geometry": geometry, "origin": "workspace", "severity": 2, **extra})
        return fid

    I = {n: image(n, TSET, True) for n in range(1, 7)}
    I[7] = image(7, VSET, False)
    evidence(I[1], "reviewed")
    finding(I[1], 1, "hot-spot", "unreviewed", {"shape": "rectangle", "points": BOX(100, 100)}, origin="thermal-scan")   # a scan's, on a reviewed image: waits, I1 left out
    finding(I[1], 2, "made-up-local-class", "unreviewed", {"shape": "rectangle", "points": BOX(300, 300)})
    evidence(I[2], "checked")                                                     # nothing on it: a clean example
    finding(I[3], 3, "hot-spot", "reviewed", {"shape": "polygon", "points": [10, 10, 60, 12, 55, 50, 12, 48]})
    finding(I[3], 4, "bypass-diode", "checked", {"shape": "rectangle", "points": BOX(200, 50, 30, 120)})
    finding(I[4], 5, "hot-spot", "reviewed", {"shape": "rectangle", "points": BOX(100, 100)})
    finding(I[4], 6, "module-offline", "unreviewed", {"shape": "rectangle", "points": BOX(300, 100)}, origin="thermal-scan")   # a scan's, waiting: I4 left out
    finding(I[5], 7, "hot-spot", "unreviewed", {"shape": "circle", "points": [320, 256], "circle": {"cx": 320, "cy": 256, "r": 12}}, aiStatus="accepted", origin="ai")
    evidence(I[6], "reviewed")
    finding(I[6], 8, "hot-spot", "reviewed", {"shape": "line", "points": [10, 10, 100, 100]})          # a line: I6 left out
    finding(I[7], 9, "soiling", "reviewed", {"shape": "rectangle", "points": BOX(50, 60, 80, 40)}, kind="visual")
    I[8], I[9], I[10] = image(8, TSET, True), image(9, TSET, True), image(10, TSET, True)
    finding(I[8], 10, "hot-spot", "unreviewed", {"shape": "rectangle", "points": BOX(400, 300)})          # drawn by hand: waits for review
    ai = {"engineId": "builtin-open-vocab", "model": "made-up", "version": "1", "confidence": 0.5, "proposed": {"classKey": "hot-spot"}}
    finding(I[9], 11, "bypass-diode", "unreviewed", {"shape": "rectangle", "points": BOX(20, 20, 30, 100)}, origin="ai", ai=ai)
    put("ai_feedback", f"{RUN}-fb11", {"orgId": ORG, "domain": ORG, "findingId": f"{RUN}-f11", "event": "reclassified", "from": "Hot spot (cell)",
                                       "to": "Bypass diode fault", "assetClass": "solar-block", "modality": "thermal", "at": {"$time": "2026-11-17T10:00:00.000Z"}})

    print("A defect the engine missed, added by hand")
    evidence(I[10], "unreviewed")
    put("annotations", f"{RUN}-ann10", {"imageId": I[10], "projectId": P, "isAIDetection": True, "thermalPolygons": [
        {"id": "q1", "tag": "Hot spot (cell)", "sensitive": "1", "aiEngineGenerated": True, "ai": ai, "polygon": {"points": ["5", "5", "25", "5", "25", "25", "5", "25"], "closedType": "rectangle"}}]})
    s, made = api(tok, "POST", "/findings", {"evidenceId": f"images_{I[10]}", "geometry": {"shape": "rectangle", "points": BOX(200, 200)}, "defectClass": "Hot spot (cell)", "severity": 1, "method": "thermal"})
    fb = wait(lambda: db.execute("select data from records where kind = 'ai_feedback' and data->>'findingId' = %s", (made.get("id"),)).fetchone(), 10, 0.5)
    check(f"kept to learn from as added ({s}; {fb and fb[0].get('event')}, engine {fb and fb[0].get('engineId')})",
          s == 201 and fb and fb[0].get("event") == "added" and fb[0].get("engineId") == "builtin-open-vocab")

    print("What could be trained")
    s, after = api(tok, "GET", f"/orgs/{ORG}/ai/training")
    th, vi = family(after, "solar-thermal"), family(after, "solar-visual")
    check(f"solar-thermal: 3 more images (a clean reviewed one; two whose findings are reviewed, checked or accepted), 3 more labels ({th0['images']}→{th['images']}, {th0['labels']}→{th['labels']})",
          th["images"] - th0["images"] == 3 and th["labels"] - th0["labels"] == 3)
    check(f"skipped: images waiting (a scan's, drawn by hand, corrected but not reviewed), one with a line ({th.get('skipped')})", (th.get("skipped") or {}).get("waiting", 0) >= 4 and (th.get("skipped") or {}).get("shape", 0) >= 1)
    hs = next((c for c in th["classes"] if c["key"] == "hot-spot"), {})
    check(f"by catalogue class, with its name ({hs})", hs.get("labels", 0) >= 2 and hs.get("name"))
    check("a finding waiting is not a label, an own class too", not any(c["key"] == "made-up-local-class" for c in th["classes"]))
    check(f"the visual image in its own family (solar-visual {vi0['labels']}→{vi['labels']})", vi["labels"] - vi0["labels"] == 1)

    print("Refused")
    s, e = api(tok, "POST", f"/orgs/{ORG}/ai/training-sets", {"family": "solar-sonar"})
    check(f"a family that isn't one ({s})", s == 400)
    ensure_person(OUTSIDER)
    out_tok = sign_in(OUTSIDER, "made-up-pass-1")
    s, e = api(out_tok, "GET", f"/orgs/{ORG}/ai/training")
    check(f"someone outside the organisation ({s})", s == 403)
    s, e = api(out_tok, "POST", f"/orgs/{ORG}/ai/training-sets", {"family": "solar-thermal"})
    check(f"…can't make one ({s})", s == 403)

    print("Making a set")
    def build():
        s, r = api(tok, "POST", f"/orgs/{ORG}/ai/training-sets", {"family": "solar-thermal"})
        if s != 200:
            return s, r, None
        made_sets.append(r["id"])
        rec = wait(lambda: (lambda x: x if x and x.get("status") in ("ready", "failed") else None)(get("ai_training_sets", r["id"])), 180, 2) or {}
        return s, r, rec
    s, r, rec = build()
    check(f"queued ({s}) and made: version {r.get('version')}, {rec.get('status')}, {(rec.get('counts') or {}).get('images')} images, {(rec.get('counts') or {}).get('labels')} labels",
          s == 200 and rec.get("status") == "ready" and rec.get("path", "").endswith("/coco.json") and rec.get("consent") is not None)
    s, one = api(tok, "GET", f"/orgs/{ORG}/ai/training-sets/{r['id']}")
    coco = requests.get(one.get("link"), timeout=60).json() if one.get("link") else {}
    cats = {c["id"]: c["name"] for c in coco.get("categories", [])}
    mine = {im["imageId"]: im for im in coco.get("images", []) if im["imageId"].startswith(RUN)}
    anns = {}
    for a in coco.get("annotations", []):
        im = next((x for x in coco["images"] if x["id"] == a["image_id"]), None)
        if im and im["imageId"].startswith(RUN):
            anns.setdefault(im["imageId"], []).append(a)
    check(f"the file: its images ({sorted(k[len(RUN) + 1:] for k in mine)}), each with its storage path and side",
          set(mine) == {I[2], I[3], I[5]} and all(m["file_name"].startswith(f"projects/{P}/medium/") and m["split"] in ("train", "val", "test") for m in mine.values()))
    check("the clean example has no outlines", I[2] not in anns and mine.get(I[2], {}).get("reviewed") is True)
    w = {a["findingId"][len(RUN) + 1:]: a["weight"] for k in anns for a in anns[k]}
    check(f"only reviewed or accepted, weighted: checked 1, reviewed or accepted 0.8 ({w})", w == {"f3": 0.8, "f4": 1, "f7": 0.8})
    a4 = next(a for a in anns.get(I[3], []) if a["findingId"].endswith("-f4"))
    check(f"catalogue keys as categories, boxes from outlines ({cats.get(a4['category_id'])}, {a4['bbox']})", cats.get(a4["category_id"]) == "bypass-diode" and a4["bbox"] == [200, 50, 30, 120])
    a7 = anns.get(I[5], [{}])[0]
    check(f"a circle as a polygon ({len(a7.get('segmentation', [[]])[0])} numbers)", len(a7.get("segmentation", [[]])[0]) == 32 and a7.get("source") == "ai")
    check("no visual image in a thermal set", I[7] not in mine)

    s, r2, rec2 = build()
    s2, one2 = api(tok, "GET", f"/orgs/{ORG}/ai/training-sets/{r2['id']}")
    coco2 = requests.get(one2.get("link"), timeout=60).json() if one2.get("link") else {}
    sides = {im["imageId"]: im["split"] for im in coco2.get("images", []) if im["imageId"].startswith(RUN)}
    check(f"made again: version {r2.get('version')}, each image on the same side ({sorted(set(sides.values()))})",
          r2.get("version") == r.get("version") + 1 and sides == {k: v["split"] for k, v in mine.items()})
    s, e = api(tok, "DELETE", f"/orgs/{ORG}/ai/training-sets/{r['id']}")
    check(f"retired ({s})", s == 200 and get("ai_training_sets", r["id"]).get("status") == "retired")
    s, l = api(tok, "GET", f"/orgs/{ORG}/ai/training")
    check("listed with its versions", {r["id"], r2["id"]} <= {x["id"] for x in l.get("sets", [])})

    print("Corrections since the latest set, and learning by itself")
    c0 = family(l, "solar-thermal").get("corrections") or {}
    check(f"none since v{r2.get('version')} ({c0})", (c0.get("since") or {}).get("id") == r2["id"] and c0.get("total") == 0)
    finding(I[2], 12, "hot-spot", "reviewed", {"shape": "rectangle", "points": BOX(500, 400)})         # a new one, reviewed
    db.execute("update records set data = data || %s::jsonb where kind = 'findings' and id = %s", (json.dumps({"classKey": "module-offline", "standardClassKey": "module-offline"}), f"{RUN}-f3"))
    put("ai_feedback", f"{RUN}-fbrej", {"orgId": ORG, "domain": ORG, "findingId": f"{RUN}-gone", "event": "rejected", "assetClass": "solar-block", "modality": "thermal", "at": now_t()})
    s, l = api(tok, "GET", f"/orgs/{ORG}/ai/training")
    c1 = family(l, "solar-thermal").get("corrections") or {}
    check(f"one added, one changed, one rejected ({c1})", c1.get("added") == 1 and c1.get("changed") == 1 and c1.get("rejected") == 1 and c1.get("total") == 3)
    check(f"learning by itself after 25 corrections unless set ({l.get('learning')})", l.get("learning", {}).get("auto") is True and l.get("learning", {}).get("minCorrections") == 25)
    s, e = api(tok, "PUT", f"/orgs/{ORG}/ai/learning", {"auto": True, "minCorrections": 0})
    check(f"refused: a threshold below 1 ({s})", s == 400)
    s, e = api(out_tok, "PUT", f"/orgs/{ORG}/ai/learning", {"auto": False})
    check(f"refused: someone outside the organisation ({s})", s == 403)
    s, e = api(tok, "PUT", f"/orgs/{ORG}/ai/learning", {"auto": True, "minCorrections": 4})
    check(f"set: after 4 ({s})", s == 200 and e.get("minCorrections") == 4)
    known = {x["id"] for x in l.get("sets", [])}
    auto_sets = lambda: [x for x in (api(tok, "GET", f"/orgs/{ORG}/ai/training")[1].get("sets") or []) if x["id"] not in known and x["family"] == "solar-thermal"]
    db.execute("insert into pgboss.job (name) values ('ai-learning-check')")
    time.sleep(8)
    check("3 corrections: not yet", not auto_sets())
    made_sets.extend(x["id"] for x in auto_sets())
    finding(I[8], 13, "hot-spot", "unreviewed", {"shape": "rectangle", "points": BOX(100, 300)})       # drawn by hand: not counted until reviewed
    s, l = api(tok, "GET", f"/orgs/{ORG}/ai/training")
    check(f"a finding drawn by hand isn't counted until reviewed ({(family(l, 'solar-thermal').get('corrections') or {}).get('total')})",
          (family(l, "solar-thermal").get("corrections") or {}).get("total") == 3)
    for n in (10, 13):                                                                                 # both reviewed: two new labels, five corrections in all
        db.execute("update records set data = data || %s::jsonb where kind = 'findings' and id = %s", (json.dumps({"reviewStatus": "reviewed"}), f"{RUN}-f{n}"))
    db.execute("insert into pgboss.job (name) values ('ai-learning-check')")
    new = wait(auto_sets, 60, 2) or []
    made_sets.extend(x["id"] for x in new)
    check(f"reviewed, they count (3 + 2): a set made by itself (v{new[0]['version'] if new else None}, {new[0].get('trigger') if new else None}, after {new[0].get('corrections') if new else None})",
          len(new) == 1 and new[0].get("trigger") == "auto" and new[0].get("corrections") == 5 and new[0]["version"] == r2["version"] + 1)
    done = wait(lambda: (lambda x: x if x.get("status") in ("ready", "failed") else None)(get("ai_training_sets", new[0]["id"])), 120, 2) if new else {}
    s, l = api(tok, "GET", f"/orgs/{ORG}/ai/training")
    c2 = family(l, "solar-thermal").get("corrections") or {}
    check(f"counted again from it ({c2})", (done or {}).get("status") == "ready" and (c2.get("since") or {}).get("id") == (new[0]["id"] if new else None) and c2.get("total") == 0)
    db.execute("insert into pgboss.job (name) values ('ai-learning-check')")
    time.sleep(8)
    check("…and not made again without new corrections", len(auto_sets()) == 1)
    api(tok, "PUT", f"/orgs/{ORG}/ai/learning", {"auto": True, "minCorrections": 25})

    print("One defect seen in three images")
    # a reviewed scan finding on I11 whose module is abnormal in I12 and I14 too (its other views, scans.ts viewsOf); on
    # I12 also an AI proposal grouped with it (duplicateOf): its own outline the one label there; on I14 the view's; all
    # three images on the same side
    I[11], I[12], I[14] = image(11, TSET, True), image(12, TSET, True), image(14, TSET, True)
    f12 = finding(I[11], 12, "module-offline", "reviewed", {"shape": "rectangle", "points": BOX(100, 100, 60, 120)}, origin="thermal-scan",
                  otherViews=[{"imageId": I[12], "geometry": {"shape": "rectangle", "points": BOX(300, 140, 60, 120)}},
                              {"imageId": I[14], "geometry": {"shape": "rectangle", "points": BOX(420, 40, 60, 120)}}])
    f13 = finding(I[12], 13, "module-offline", "reviewed", {"shape": "rectangle", "points": BOX(302, 141, 58, 118)}, origin="ai", duplicateOf=f12)
    s, r3, rec3 = build()
    s3, one3 = api(tok, "GET", f"/orgs/{ORG}/ai/training-sets/{r3['id']}")
    coco3 = requests.get(one3.get("link"), timeout=60).json() if one3.get("link") else {}
    by_img = {im["id"]: im for im in coco3.get("images", [])}
    on = lambda iid: [a for a in coco3.get("annotations", []) if by_img.get(a["image_id"], {}).get("imageId") == iid]
    side = {by_img[k]["imageId"]: by_img[k]["split"] for k in by_img if by_img[k]["imageId"] in (I[11], I[12], I[14])}
    check(f"its other view a label on an image without a finding of it ({[(a['findingId'][len(RUN) + 1:], a['bbox']) for a in on(I[14])]})",
          len(on(I[14])) == 1 and on(I[14])[0]["findingId"] == f12 and on(I[14])[0]["bbox"] == [420, 40, 60, 120])
    check(f"…and once on one with its own finding of it, that one's outline ({[(a['findingId'][len(RUN) + 1:], a['bbox']) for a in on(I[12])]})",
          len(on(I[12])) == 1 and on(I[12])[0]["findingId"] == f13)
    check(f"all three images on the same side ({side})", len(side) == 3 and len(set(side.values())) == 1)

    print("Why a proposal is wrong")
    # AI proposals on I15 (not reviewed) and I16 (reviewed: everything on it marked): one marked wrong as a shadow (a hard
    # negative), one as real but too minor (left out), one with a reason that isn't one (refused); a reviewed finding on
    # I15 so it is in the set; the images say whether everything on them is marked
    I[15], I[16] = image(15, TSET, True), image(16, TSET, True)
    evidence(I[16], "reviewed")
    finding(I[15], 14, "hot-spot", "reviewed", {"shape": "rectangle", "points": BOX(30, 30)})
    p1 = finding(I[15], 15, "hot-spot", "unreviewed", {"shape": "rectangle", "points": BOX(400, 300, 50, 40)}, origin="ai", ai=ai, confidence=0.4)
    p2 = finding(I[16], 16, "hot-spot", "unreviewed", {"shape": "rectangle", "points": BOX(100, 380, 30, 30)}, origin="ai", ai=ai, confidence=0.4)
    s, e = api(tok, "POST", f"/findings/{p1}/reject", {"reason": "made-up-reason"})
    check(f"a reason that isn't one refused ({s})", s == 400)
    s1, _ = api(tok, "POST", f"/findings/{p1}/reject", {"reason": "shadow", "note": "the row's shadow on the ground"})
    s2, _ = api(tok, "POST", f"/findings/{p2}/reject", {"reason": "minor"})
    fb1 = wait(lambda: db.execute("select data from records where kind = 'ai_feedback' and data->>'findingId' = %s", (p1,)).fetchone(), 10, 0.5)
    check(f"kept with its reason and note ({s1}, {s2}; {fb1 and (fb1[0].get('reason'), fb1[0].get('note'))})",
          s1 == 200 and s2 == 200 and fb1 and fb1[0].get("reason") == "shadow" and fb1[0].get("note") == "the row's shadow on the ground")
    s, r4, rec4 = build()
    s4, one4 = api(tok, "GET", f"/orgs/{ORG}/ai/training-sets/{r4['id']}")
    coco4 = requests.get(one4.get("link"), timeout=60).json() if one4.get("link") else {}
    im4 = {im["imageId"]: im for im in coco4.get("images", [])}
    a15, a16 = im4.get(I[15], {}), im4.get(I[16], {})
    check(f"the shadow a hard negative on its image ({a15.get('hardNegatives')})", a15.get("hardNegatives") == [[400, 300, 50, 40]])
    check(f"the minor defect an area left out, not a negative ({a16.get('ignore')}, {a16.get('hardNegatives')})", a16.get("ignore") == [[100, 380, 30, 30]] and not a16.get("hardNegatives"))
    check(f"whether everything on each is marked (I15 {a15.get('complete')}, I16 {a16.get('complete')})", a15.get("complete") is False and a16.get("complete") is True)

    print("On the screen (Admin › AI › Training data)")
    with sync_playwright() as p:
        b = p.chromium.launch()
        ctx, page, errors = open_signed_in(b, "tester@example.com", wait_ms=2000, viewport={"width": 1440, "height": 1100})
        MID = f"{RUN}-model"
        put("ai_models", MID, {"orgId": ORG, "family": "solar-thermal", "pack": "solar", "modality": "thermal", "version": 99, "status": "ready", "stage": "candidate",
                               "trainingSetId": r["id"], "trainingSetVersion": r.get("version"), "trigger": "auto", "startedFrom": {"id": "x", "version": 98},
                               "metrics": {"val": {"map50": 0.7153, "at": {"threshold": 0.15, "precision": 0.8, "recall": 0.73}},
                                           "test": {"map50": 0.5714, "at": {"threshold": 0.15, "precision": 0.5, "recall": 0.5}}, "seconds": 181, "bestEpoch": 10, "epochs": 15},
                               "createdAt": now_t(), "trainedAt": now_t()})
        page.goto(f"{APP}/dashboard/admin/ai?tab=models", wait_until="load")
        mrow = page.locator(f"[data-part=ai-models] [data-model='{MID}']")
        check(f"Your models: a model with its scores ({mrow.inner_text().strip()[:110] if wait(lambda: mrow.count() == 1, 30) else None!r})",
              mrow.count() == 1 and "57 %" in mrow.inner_text() and "72 %" in mrow.inner_text() and "candidate" in mrow.inner_text()
              and "by itself" in mrow.inner_text() and "on from v98" in mrow.inner_text())
        row = page.locator("[data-part=ai-training] [data-family=solar-thermal]")
        check(f"the family with its labels by class ({row.inner_text().strip()[:90] if wait(lambda: row.count() == 1, 30) else None!r})",
              row.count() == 1 and "Solar, thermal" in row.inner_text() and "Hot spot" in row.inner_text())
        cor = row.locator("[data-part=ai-corrections]")
        check(f"its corrections since the last set, against the threshold ({cor.inner_text().strip() if cor.count() else None!r})",
              cor.count() == 1 and "of 25" in cor.inner_text() and "since v" in cor.inner_text())
        page.locator("[data-field=learn-min]").fill("30")
        page.locator("[data-act=learn-save]").click()
        check("the threshold set from the screen", wait(lambda: ((get("organisations", ORG) or {}).get("ai") or {}).get("learning", {}).get("minCorrections") == 30, 10))
        check("a set made by itself says so", page.locator("[data-part=ai-training-sets] .chip", has_text="by itself").count() >= 1)
        sets = page.locator("[data-part=ai-training-sets] [data-set]")
        check(f"the sets with their sides ({sets.count()})", sets.count() >= 2 and page.locator(f"[data-set='{r['id']}']").inner_text().count("retired") == 1)
        n = len([x for x in (api(tok, "GET", f"/orgs/{ORG}/ai/training")[1].get("sets") or []) if x["family"] == "solar-thermal"])
        row.locator("[data-act=ai-training-make]").click()
        new = wait(lambda: [x for x in (api(tok, "GET", f"/orgs/{ORG}/ai/training")[1].get("sets") or []) if x["family"] == "solar-thermal" and x["id"] not in made_sets], 15) or []
        made_sets.extend(x["id"] for x in new)
        check(f"made from the screen (v{new[0]['version'] if new else None})", len(new) == 1 and new[0]["version"] == n + 1)
        wait(lambda: get("ai_training_sets", new[0]["id"]).get("status") in ("ready", "failed"), 120, 2) if new else None
        page.screenshot(path="/out/ai-training.png", full_page=True)
        check(f"no page errors ({errors[:2]})", not errors)
        b.close()
finally:
    # the organisation's learning setting as it was; sets made by themselves for it while this ran removed
    db.execute("update records set data = jsonb_set(data, '{ai}', coalesce(data->'ai', '{}'::jsonb) - 'learning' || %s::jsonb) where kind = 'organisations' and id = %s",
               (json.dumps({"learning": learning_before} if learning_before else {}), ORG))
    for (sid,) in db.execute("select id from records where kind = 'ai_training_sets' and data->>'orgId' = %s and data->>'trigger' = 'auto' and data->'createdAt'->>'$time' >= %s",
                             (ORG, started["$time"])).fetchall():
        made_sets.append(sid)
    db.execute("delete from records where kind in ('ai_feedback', 'ai_models') and id like %s", (f"{RUN}%",))
    db.execute("delete from records where kind = 'ai_feedback' and data->>'findingId' like %s", (f"{RUN}%",))
    db.execute("delete from records where kind in ('findings', 'images', 'evidence', 'annotations', 'projects', 'assets') and (id like %s or data->>'projectId' = %s)", (f"{RUN}%", P))
    db.execute("delete from records where kind = 'evidence' and id like %s", (f"images_{RUN}%",))
    for sid in made_sets:
        db.execute("delete from records where kind = 'ai_training_sets' and id = %s", (sid,))
        s3_delete_prefix(f"ai/training/{ORG}/{sid}/")
    try:
        remove_person(OUTSIDER)
    except Exception:
        pass

print(f"{sum(results)}/{len(results)} checks passed")
sys.exit(0 if all(results) else 1)
