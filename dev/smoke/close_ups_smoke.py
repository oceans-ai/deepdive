"""Close-ups of defects (a data set marked closeUps; functions/src/api/datasets.ts, ai-training.ts, ai-checkers.ts), on
made-up records:

  - a data set made as close-ups through the API, the mark changed, a mark that isn't true or false refused;
  - its images left out of the detector's training data (the whole picture is the defect), a normal data set's kept;
  - its reviewed findings drawn by hand counted as the checker's real examples, a normal data set's hand findings not;
  - a finding waiting for review on it not counted;
  - a finding drawn through the API is reviewed by its maker from the start;
  - a finding marked through the API gets its class key and severity label from the inspection's classes at once,
    and again when its class changes (the annotation's sync skips a finding changed since).

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" mcr.microsoft.com/playwright/python:v1.49.0-noble \\
      bash -c "pip install -q requests 'psycopg[binary]==3.2.3' && python /smoke/close_ups_smoke.py"
"""
import json, sys, time
sys.path.insert(0, "/smoke")
import psycopg
from stack import PEOPLE, api, sign_in

PG = "postgresql://deepdive:local-dev-password@localhost:5434/deepdive"
RUN = f"cu{int(time.time()) % 100000}"
A = PEOPLE["tester@example.com"]
ORG = "example.com"
ASSET, P = f"{RUN}-wtg", f"{RUN}-p1"
NORMAL = f"projects/{P}/folders/{RUN}-flight"
results = []
db = psycopg.connect(PG, autocommit=True)
put = lambda kind, id, data: db.execute("insert into records (kind, id, data) values (%s, %s, %s) on conflict (kind, id) do update set data = excluded.data",
                                        (kind, id, json.dumps(data)))
get = lambda kind, id: (lambda r: r[0] if r else None)(db.execute("select data from records where kind = %s and id = %s", (kind, id)).fetchone())


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}", flush=True)


def family(r, key):
    return next((f for f in r.get("families") or [] if f["family"] == key), {"images": 0, "labels": 0, "real": 0, "notReal": 0, "classes": {}})


BOX = lambda x, y, w=40, h=30: [x, y, x + w, y, x + w, y + h, x, y + h]
close = None
try:
    tok = sign_in("tester@example.com")
    s, tr0 = api(tok, "GET", f"/orgs/{ORG}/ai/training")
    s2, ch0 = api(tok, "GET", f"/orgs/{ORG}/ai/checkers")
    check(f"training data and checkers readable ({s}, {s2})", s == 200 and s2 == 200)
    put("assets", ASSET, {"assetName": f"Made-up turbine {RUN}", "domain": ORG, "ownerOrg": ORG, "siteId": "demo-site-1", "assetClass": "wind-turbine",
                          "users": [A], "createdBy": A, "deleted": False})
    put("projects", P, {"name": f"Made-up blade survey {RUN}", "domain": ORG, "ownerOrg": ORG, "assetId": ASSET, "inspectionDate": "2026-11-01", "deleted": False,
                        "methods": ["visual"], "projectType": "visual", "people": {A: {"role": "owner", "readonly": False}}})
    put("datasets", NORMAL, {"projectId": P, "name": "Flight", "dataType": "rgb"})

    print("A data set of close-ups")
    s, r = api(tok, "POST", "/datasets", {"projectId": P, "name": "Crops from a past report", "dataType": "rgb", "closeUps": True})
    close = r.get("path")
    check(f"made as close-ups ({s})", s == 201 and close and (get("datasets", close) or {}).get("closeUps") is True)
    s, e = api(tok, "PATCH", "/datasets", {"path": close, "closeUps": "yes"})
    check(f"a mark that isn't true or false refused ({s})", s == 400)
    s, _ = api(tok, "PATCH", "/datasets", {"path": close, "closeUps": False})
    off = (get("datasets", close) or {}).get("closeUps")
    s2, _ = api(tok, "PATCH", "/datasets", {"path": close, "closeUps": True})
    check(f"the mark taken off and put back ({s}, {s2})", s == 200 and s2 == 200 and off is False and get("datasets", close).get("closeUps") is True)

    def image(n, folder):
        iid = f"{RUN}-i{n}"
        put("images", iid, {"projectId": P, "assetId": ASSET, "domain": ORG, "folderPath": folder, "fileName": f"made-up-{n}.jpg", "deleted": False,
                            "mediumFileUrl": f"projects/{P}/medium/{iid}.jpg", "mediumFileSize": {"width": 300, "height": 200}})
        put("evidence", f"images_{iid}", {"projectId": P, "assetId": ASSET, "domain": ORG, "kind": "image", "title": iid, "source": {"collection": "images", "id": iid},
                                          "reviewStatus": "unreviewed", "tagIds": []})
        return iid

    def finding(iid, n, key, status):
        put("findings", f"{RUN}-f{n}", {"projectId": P, "assetId": ASSET, "domain": ORG, "imageId": iid, "evidenceId": f"images_{iid}", "kind": "visual",
                                        "defectClass": key, "classKey": key, "standardClassKey": key, "reviewStatus": status,
                                        "geometry": {"shape": "rectangle", "points": BOX(10, 10, 280, 180)}, "origin": "workspace", "severity": 2})

    c1, c2, c3, n1 = image(1, close), image(2, close), image(3, close), image(4, NORMAL)
    finding(c1, 1, "leading-edge-erosion", "reviewed")
    finding(c2, 2, "crack", "checked")
    finding(c3, 3, "crack", "unreviewed")                      # waiting: not an example
    finding(n1, 4, "crack", "reviewed")                        # a hand finding on a flight: a training label, not a checker example

    s, tr = api(tok, "GET", f"/orgs/{ORG}/ai/training")
    a, b = family(tr0, "wind-visual"), family(tr, "wind-visual")
    check(f"training data: only the flight's image added ({a['images']} → {b['images']} images, {a['labels']} → {b['labels']} labels)",
          s == 200 and b["images"] - a["images"] == 1 and b["labels"] - a["labels"] == 1)
    s, ch = api(tok, "GET", f"/orgs/{ORG}/ai/checkers")
    a, b = family(ch0, "wind-visual"), family(ch, "wind-visual")
    check(f"checker: the two reviewed close-ups are real examples ({a['real']} → {b['real']}; {b['classes']})",
          s == 200 and b["real"] - a["real"] == 2
          and b["classes"].get("leading-edge-erosion", 0) - a["classes"].get("leading-edge-erosion", 0) == 1
          and b["classes"].get("crack", 0) - a["classes"].get("crack", 0) == 1)

    print("The mark taken off: the close-ups are a normal data set again")
    api(tok, "PATCH", "/datasets", {"path": close, "closeUps": False})
    s, tr = api(tok, "GET", f"/orgs/{ORG}/ai/training")
    s2, ch = api(tok, "GET", f"/orgs/{ORG}/ai/checkers")
    check("training data has them, the checker not",
          family(tr, "wind-visual")["images"] - family(tr0, "wind-visual")["images"] == 3
          and family(ch, "wind-visual")["real"] == family(ch0, "wind-visual")["real"])

    print("A finding marked through the API: its class key at once")
    put("tags", f"{RUN}-tags", {"projectId": P, "tags": [
        {"tag": "Leading edge erosion", "profileClassKey": "leading-edge-erosion", "levels": [{"level": 1, "label": "Cat 1"}, {"level": 2, "label": "Cat 2"}]},
        {"tag": "Crack", "profileClassKey": "crack", "levels": [{"level": 2, "label": "Cat 2"}]}]})
    s, r = api(tok, "POST", "/findings", {"evidenceId": f"images_{n1}", "geometry": {"shape": "rectangle", "points": BOX(20, 20)},
                                          "defectClass": "Leading edge erosion", "severity": 2, "method": "visual"})
    fid = r.get("id")
    f = get("findings", fid) or {}
    check(f"drawn by a person: reviewed by them from the start ({f.get('reviewStatus')})", f.get("reviewStatus") == "reviewed" and f.get("reviewedBy") == A)
    api(tok, "PATCH", f"/findings/{fid}", {"note": "made up"})
    f = get("findings", fid) or {}
    check(f"marked ({s}): key {f.get('classKey')}, label {f.get('severityLabel')}", s == 201 and f.get("classKey") == "leading-edge-erosion" and f.get("severityLabel") == "Cat 2")
    api(tok, "PATCH", f"/findings/{fid}", {"defectClass": "Crack"})
    f = get("findings", fid) or {}
    check(f"its class changed: key {f.get('classKey')}", f.get("classKey") == "crack" and f.get("severityLabel") == "Cat 2")
finally:
    db.execute("delete from records where kind = 'tags' and id = %s", (f"{RUN}-tags",))
    db.execute("delete from records where kind = 'annotations' and data->>'projectId' = %s", (P,))
    db.execute("delete from records where kind in ('findings', 'images', 'evidence', 'projects', 'assets', 'datasets') and (id like %s or data->>'projectId' = %s)", (f"{RUN}%", P))
    db.execute("delete from records where kind = 'evidence' and id like %s", (f"images_{RUN}%",))

print(f"{sum(results)}/{len(results)} checks passed")
sys.exit(0 if all(results) else 1)
