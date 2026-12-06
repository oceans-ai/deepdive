"""The older image screens' records through the platform API (functions/src/api/imagework.ts; live kinds
record/imageAnnotations and inspection/videos, annotations, imageGroups, relations, timelines, unprocessed,
summary) on the new stack (Postgres, Keycloak). Made-up accounts and records; removed after.

    docker run --rm --network host -v "$PWD/dev/smoke:/smoke:ro" python:3.12-slim bash -c \
      "pip install -q requests websocket-client==1.8.0 'psycopg[binary]==3.2.3' && python /smoke/imagework_api_smoke.py"
"""
import json, time
import requests
import websocket
from stack import API, Records, ensure_person, remove_person, sign_in, off_grants, on_grants

RUN = f"img{int(time.time()) % 100000}"
results = []
people = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}")


def account(name):
    """A made-up Keycloak sign-in: its token, id and email."""
    email = f"{RUN}-{name}@made-up.example"
    uid = ensure_person(email)
    people.append(email)
    return sign_in(email, "made-up-pass-1"), uid, email


class Postgres:
    """The records in Postgres by their old paths (kind/id)."""
    base = API

    def __init__(self):
        self.db = Records().db

    def put(self, path, data):
        kind, id = path.split("/")
        self.db.execute("insert into records (kind, id, data) values (%s, %s, %s) on conflict (kind, id) do update set data = excluded.data", (kind, id, json.dumps(data)))

    def get(self, path):
        row = self.db.execute("select data from records where kind = %s and id = %s", tuple(path.split("/"))).fetchone()
        return row[0] if row else None

    def remove(self, path):
        self.db.execute("delete from records where kind = %s and id = %s", tuple(path.split("/")))

    def where(self, kind, field, value):
        return [dict(r[1], id=r[0]) for r in self.db.execute("select id, data from records where kind = %s and data->>%s = %s", (kind, field, value)).fetchall()]

    def children(self, project, kind):
        return self.where(f"project-{kind}", "projectId", project)

    def standard(self, definition, classes):
        for i, c in enumerate(classes):
            self.put(f"standard_classes/{definition}-c{i}", dict(c, definition=definition))

    def clean(self, projects, emails, definition):
        for p in projects:
            self.db.execute("delete from records where data->>'projectId' = %s or (kind = 'projects' and id = %s)", (p, p))
        for e in emails:
            self.db.execute("delete from records where kind = 'mail' and data->'to' ? %s", (e,))
        self.db.execute("delete from records where kind = 'standard_classes' and data->>'definition' = %s", (definition,))


def live(base, token, topic, kind, want, wait=15):
    ws = websocket.create_connection(base.replace("http", "ws") + "/live", timeout=wait)
    ws.send(json.dumps({"op": "auth", "token": token}))
    got, end = None, time.time() + wait
    try:
        while time.time() < end:
            m = json.loads(ws.recv())
            if m.get("op") == "ready":
                ws.send(json.dumps({"op": "sub", "id": "t", "topic": topic}))
            elif m.get("op") == "change" and m.get("kind") == kind:
                got = m.get("upsert") or []
                if want(got):
                    return got
            elif m.get("op") in ("denied", "error"):
                return m
    except Exception:
        pass
    finally:
        ws.close()
    return got


A_TOKEN, A, A_MAIL = account("owner")
B_TOKEN, B, B_MAIL = account("viewer")


def child(store, project, kind, id, data):
    store.db.execute("insert into records (kind, id, data) values (%s, %s, %s) on conflict (kind, id) do update set data = excluded.data",
                     (f"project-{kind}", id, json.dumps(dict(data, projectId=project))))


store = Postgres()
ORG, P, ASSET = f"{RUN}.example", f"{RUN}-proj", f"{RUN}-asset"
I1, I2, AN = f"{RUN}-i1", f"{RUN}-i2", f"{RUN}-an1"
made = [f"organisations/{ORG}", f"users/{A}", f"users/{B}", f"projects/{P}", f"assets/{ASSET}", f"images/{I1}", f"images/{I2}",
        f"annotations/{AN}", f"videos/{RUN}-v1", f"project-summary/{P}"]
api = lambda method, path, token, body=None: requests.request(method, f"{store.base}{path}", json=body, headers={"Authorization": f"Bearer {token}"}, timeout=60)
try:
    store.put(f"organisations/{ORG}", {"name": "Images (e2e)", "roles": {A: "owner", B: "viewer"}, "memberIds": [A, B]})
    for u, m in ((A, A_MAIL), (B, B_MAIL)):
        store.put(f"users/{u}", {"email": m, "domain": ORG, "displayName": f"Person {u[:4]}"})
    store.put(f"assets/{ASSET}", {"assetName": "Asset (e2e)", "domain": ORG, "users": [A]})
    store.put(f"projects/{P}", {"name": "Inspection (e2e)", "domain": ORG, "assetId": ASSET, "people": {A: {"role": "owner"}}})
    store.put(f"images/{I1}", {"projectId": P, "fileName": "b.jpg", "folderPath": "set1", "deleted": False})
    store.put(f"images/{I2}", {"projectId": P, "fileName": "a.jpg", "folderPath": "set1", "deleted": False})
    store.put(f"videos/{RUN}-v1", {"projectId": P, "fileName": "dive.mp4", "folderPath": "set1", "deleted": False})
    store.put(f"annotations/{AN}", {"imageId": I1, "projectId": P, "polygons": [{"id": "s1", "tag": "Crack"}, {"id": "s2", "tag": "Dent"}]})
    store.put(f"project-summary/{P}", {"features": {"Crack": 1}})
    child(store, P, "image_groups", f"{RUN}-g1", {"groupName": "Blades", "images": [I1]})
    child(store, P, "relations", f"{RUN}-r1", {"parentImagePath": "p/1", "childImagePath": "c/1"})
    child(store, P, "relations", f"{RUN}-r2", {"parentImagePath": "p/1", "childImagePath": "c/2"})

    on_grants(ORG)                               # every organisation is on roles and grants (migration 0006)

    print(" an image's records")
    n = api("POST", f"/images/{I1}/narration", A_TOKEN, {"narration": "Crack near the root", "isGroupNarration": False})
    a = store.get(f"annotations/{AN}") or {}
    check(f"narrated ({n.status_code})", n.status_code == 200 and a.get("narration") == "Crack near the root" and a.get("narrationModifiedBy", {}).get("uid") == A
          and len(a.get("polygons", [])) == 2)
    api("POST", f"/images/{I2}/narration", A_TOKEN, {"narration": "Clean"})
    check("an image without a record gets one", any(x.get("narration") == "Clean" for x in store.where("annotations", "imageId", I2)))
    check("not by the organisation's viewers", api("POST", f"/images/{I1}/narration", B_TOKEN, {"narration": "x"}).status_code == 403)
    r = api("POST", f"/images/{I1}/annotations/remove", A_TOKEN, {"polygonId": "s1"})
    check(f"a shape removed ({r.json()})", r.json().get("removed") is True and [p["id"] for p in (store.get(f"annotations/{AN}") or {}).get("polygons", [])] == ["s2"])
    got = live(store.base, A_TOKEN, {"type": "record", "kind": "imageAnnotations", "id": I1}, "imageAnnotations", lambda g: len(g) == 1)
    check("its record, live", isinstance(got, list) and len(got) == 1 and got[0].get("narration") == "Crack near the root")
    v = api("POST", "/images/video-frames", A_TOKEN, {"images": [{"imageId": I2, "videoId": f"{RUN}-v1", "frame": 12, "logFrame": "00:01"}]})
    check("an image recorded as a video's frame", v.status_code == 200 and (store.get(f"images/{I2}") or {}).get("frame") == 12)
    check("not by others", api("POST", "/images/video-frames", B_TOKEN, {"images": [{"imageId": I2, "videoId": "v", "frame": 1, "logFrame": 1}]}).status_code == 403)
    h = api("POST", f"/inspections/{P}/history", A_TOKEN, {"imageIds": [I1, "elsewhere"], "action": "grouped", "type": "group", "reference": {"group": "Blades"}})
    hist = store.where("history", "projectId", P)
    check(f"history, only for its own images ({len(hist)})", h.status_code == 200 and len(hist) == 1 and hist[0].get("imageId") == I1 and hist[0].get("userId") == A)

    print(" the inspection's groups, relations and timelines")
    api("PATCH", f"/inspections/{P}/image-groups/{RUN}-g1", A_TOKEN, {"add": [I2, I1]})
    g = next((x for x in store.children(P, "image_groups") if x["id"] == f"{RUN}-g1"), {})
    check("images added to a group, once each", g.get("images") == [I1, I2])
    api("PATCH", f"/inspections/{P}/image-groups/{RUN}-g1", A_TOKEN, {"remove": [I1], "groupName": "Blade A"})
    g = next((x for x in store.children(P, "image_groups") if x["id"] == f"{RUN}-g1"), {})
    check("and taken out, renamed", g.get("images") == [I2] and g.get("groupName") == "Blade A")
    check("not a group it hasn't got", api("PATCH", f"/inspections/{P}/image-groups/nope", A_TOKEN, {"add": [I1]}).status_code == 404)
    rr = api("POST", f"/inspections/{P}/relations/remove", A_TOKEN, {"parentImagePath": "p/1", "childImagePath": "c/1"})
    check(f"a relation removed ({rr.json()})", rr.json().get("removed") == 1 and [x["id"] for x in store.children(P, "relations")] == [f"{RUN}-r2"])
    t1 = api("PUT", f"/inspections/{P}/timelines", A_TOKEN, {"keyImageId": I1, "valueImageId": I2, "title": "Then", "keyProjectInspectionDate": "2025-06-01", "valueProjectInspectionDate": "2026-06-01"})
    t2 = api("PUT", f"/inspections/{P}/timelines", A_TOKEN, {"keyImageId": I1, "valueImageId": I2, "title": "Now", "keyProjectInspectionDate": "2025-06-01", "valueProjectInspectionDate": "2026-06-01"})
    tl = store.children(P, "timelines")
    check("one timeline per pair of images", t1.json().get("id") == t2.json().get("id") and len(tl) == 1 and tl[0].get("title") == "Now")
    check("its groups removed", api("DELETE", f"/inspections/{P}/image-groups/{RUN}-g1", A_TOKEN).status_code == 200 and not store.children(P, "image_groups"))
    api("PATCH", f"/inspections/{P}", A_TOKEN, {"trainedForNewImages": True})
    check("trained for new images", (store.get(f"projects/{P}") or {}).get("trainedForNewImages") is True)

    print(" live sets")
    kinds = ["videos", "annotations", "relations", "timelines", "summary", "imageGroups", "unprocessed"]
    got = {}
    ws = websocket.create_connection(store.base.replace("http", "ws") + "/live", timeout=15)
    ws.send(json.dumps({"op": "auth", "token": A_TOKEN}))
    end = time.time() + 15
    while time.time() < end and len(got) < len(kinds):
        m = json.loads(ws.recv())
        if m.get("op") == "ready":
            ws.send(json.dumps({"op": "sub", "id": "t", "topic": {"type": "inspection", "projectId": P, "kinds": kinds}}))
        elif m.get("op") == "change":
            got[m["kind"]] = m.get("upsert") or []
    ws.close()
    check(f"videos, annotations, relations, timelines, the summary ({ {k: len(v) for k, v in got.items()} })",
          len(got.get("videos", [])) == 1 and len(got.get("annotations", [])) == 2 and len(got.get("relations", [])) == 1
          and len(got.get("timelines", [])) == 1 and (got.get("summary") or [{}])[0].get("features") == {"Crack": 1})
    got = live(store.base, B_TOKEN, {"type": "record", "kind": "imageAnnotations", "id": I1}, "imageAnnotations", lambda g: True)
    check("an image's record for the organisation's staff", isinstance(got, list))
finally:
    off_grants(ORG)
    for x in store.where("annotations", "projectId", P) + store.where("history", "projectId", P):
        store.remove(f"{'annotations' if 'polygons' in x or 'narration' in x else 'history'}/{x['id']}")
    for x in store.where("history", "projectId", P):
        store.remove(f"history/{x['id']}")
    store.clean([P], [], "-")
    for path in made:
        store.remove(path)
for e in people:
    remove_person(e)

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
