"""3D models' views, labels and screenshots, an inspection's model settings and measurements, and making an inspection's
model the asset's through the platform API (functions/src/api/models3d.ts; live kinds record/modelLabels and
inspection/measurements) on the new stack (Postgres, Keycloak). Made-up records; removed after.

    docker run --rm --network host -v "$PWD/dev/smoke:/smoke:ro" python:3.12-slim bash -c \
      "pip install -q requests websocket-client==1.8.0 'psycopg[binary]==3.2.3' && python /smoke/models3d_api_smoke.py"
"""
import json, time
import psycopg
from stack import PG, ensure_person, remove_person, sign_in, off_grants, on_grants
import requests
import websocket

RUN = f"m3d{int(time.time()) % 100000}"
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}")


PEOPLE_MADE = []


def account(name):
    email = f"{RUN}-{name}@made-up.example"
    PEOPLE_MADE.append(email)
    uid = ensure_person(email)
    return sign_in(email, "made-up-pass-1"), uid, email


class Postgres:
    name = "on Postgres"
    base = "http://localhost:5014/v1"

    def __init__(self):
        self.db = psycopg.connect(PG, autocommit=True)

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

for store in (Postgres(),):
    print(store.name)
    ORG, P, P2, ASSET, OTHER, M = f"{RUN}.example", f"{RUN}-proj", f"{RUN}-proj2", f"{RUN}-asset", f"{RUN}-other", f"{RUN}-model"
    made = [f"organisations/{ORG}", f"users/{A}", f"users/{B}", f"projects/{P}", f"projects/{P2}", f"assets/{ASSET}", f"assets/{OTHER}", f"models/{M}"]
    models = []
    api = lambda method, path, token, body=None: requests.request(method, f"{store.base}{path}", json=body, headers={"Authorization": f"Bearer {token}"}, timeout=60)
    def labels():
        row = store.db.execute("select data from records where kind = 'labels' and id = %s", (f"models/{M}/annotations/labels",)).fetchone()
        return row[0] if row else {}
    try:
        store.put(f"organisations/{ORG}", {"name": "Models (e2e)", "roles": {A: "owner", B: "viewer"}, "memberIds": [A, B]})
        for u, m in ((A, A_MAIL), (B, B_MAIL)):
            store.put(f"users/{u}", {"email": m, "domain": ORG})
        store.put(f"assets/{ASSET}", {"assetName": "Asset (e2e)", "domain": ORG, "users": [A]})
        store.put(f"assets/{OTHER}", {"assetName": "Other (e2e)", "domain": ORG, "users": [A]})
        store.put(f"models/{M}", {"assetId": ASSET, "title": "Model (e2e)", "modelOptions": {"camera": {"x": 1}}})
        store.put(f"projects/{P}", {"name": "Inspection (e2e)", "domain": ORG, "assetId": ASSET, "people": {A: {"role": "owner"}},
                                    "tilesUrl": "tilesets/made-up/tileset.json", "size": 12, "modelOptions": {"scale": 2}})
        store.put(f"projects/{P2}", {"name": "Other (e2e)", "domain": ORG, "assetId": OTHER, "people": {A: {"role": "owner"}}, "tilesUrl": "x"})

        on_grants(ORG)                               # every organisation is on roles and grants (migration 0006)

        print(" a model")
        put = api("PUT", f"/models/{M}/labels", A_TOKEN, {"labels": [{"title": "Hub", "point3d": {"x": 1, "y": 2, "z": 3}}, {"title": "Tip", "point3d": {"x": 0, "y": 0, "z": 9}}]})
        api("PUT", f"/models/{M}/labels", A_TOKEN, {"labels": [{"title": "hub", "point3d": {"x": 5, "y": 5, "z": 5}}]})
        ls = labels().get("label", [])
        check(f"labels added, one with the same name moved ({len(ls)})", put.status_code == 200 and len(ls) == 2 and any(l.get("point3d") == {"x": 5, "y": 5, "z": 5} for l in ls))
        check("not lists in lists", api("PUT", f"/models/{M}/labels", A_TOKEN, {"labels": [{"title": "x", "polygon3d": [[0, 0, 0]]}]}).status_code == 400)
        check("not by the organisation's viewers", api("PUT", f"/models/{M}/labels", B_TOKEN, {"labels": [{"title": "x"}]}).status_code == 403)
        got = live(store.base, A_TOKEN, {"type": "record", "kind": "modelLabels", "id": M}, "modelLabels", lambda g: len(g) == 1)
        check("its labels, live", isinstance(got, list) and len(got) == 1 and len(got[0].get("label", [])) == 2)
        api("POST", f"/models/{M}/screens", A_TOKEN, {"fileUrl": "baseFiles/screens/a"}); api("PUT", f"/models/{M}/screens", A_TOKEN, {"screens": [{"fileUrl": "baseFiles/screens/a", "title": "Front"}]})
        check("screenshots", (store.get(f"models/{M}") or {}).get("screens") == [{"fileUrl": "baseFiles/screens/a", "title": "Front"}])
        api("PATCH", f"/models/{M}/view", A_TOKEN, {"orientation": {"rx": 90}}); api("PATCH", f"/models/{M}/view", A_TOKEN, {"rcFile": "baseFiles/rc_files/a_rc.csv", "orientationLocked": True})
        m = store.get(f"models/{M}") or {}
        check(f"its orientation kept with its camera, RC file, locked ({m.get('modelOptions')})", m.get("modelOptions") == {"camera": {"x": 1}, "orientation": {"rx": 90}}
              and m.get("rcFile") == "baseFiles/rc_files/a_rc.csv" and m.get("orientationLocked") is True)
        check("not an RC file from elsewhere", api("PATCH", f"/models/{M}/view", A_TOKEN, {"rcFile": "equipment/x"}).status_code == 400)
        check("nothing it doesn't know", api("PATCH", f"/models/{M}/view", A_TOKEN, {"colour": "red"}).status_code == 400)

        print(" an inspection's model")
        api("PATCH", f"/inspections/{P}/model-view", A_TOKEN, {"modelOptions": {"scale": 3, "offset": {"x": 1}}, "aligned": True})
        api("PATCH", f"/inspections/{P}/model-view", A_TOKEN, {"orientation": {"ry": 45}})
        p = store.get(f"projects/{P}") or {}
        check(f"aligned, its orientation kept with the rest ({p.get('modelOptions')})", p.get("isAligned") is True
              and p.get("modelOptions") == {"scale": 3, "offset": {"x": 1}, "orientation": {"ry": 45}})
        check("not by the organisation's viewers", api("PATCH", f"/inspections/{P}/model-view", B_TOKEN, {"aligned": True}).status_code == 403)
        a = api("POST", f"/inspections/{P}/measurements", A_TOKEN, {"key": "distances", "points": [{"x": 0}, {"x": 3}]})
        MID = a.json().get("id")
        api("PATCH", f"/inspections/{P}/measurements/{MID}", A_TOKEN, {"key": "angles", "points": [{"a": 30}]})
        ms = store.children(P, "measurements")
        check(f"measurements ({a.status_code})", a.status_code == 201 and len(ms) == 1 and ms[0].get("distances") == [{"x": 0}, {"x": 3}] and ms[0].get("angles") == [{"a": 30}])
        check("not a measurement it hasn't got", api("PATCH", f"/inspections/{P}/measurements/nope", A_TOKEN, {"key": "angles", "points": []}).status_code == 404)
        got = live(store.base, A_TOKEN, {"type": "inspection", "projectId": P, "kinds": ["measurements"]}, "measurements", lambda g: len(g) == 1)
        check("measurements, live", isinstance(got, list) and len(got) == 1)
        bl = api("POST", f"/assets/{ASSET}/models/baseline", A_TOKEN, {"projectId": P})
        BID = bl.json().get("id"); models.append(BID)
        bm = store.get(f"models/{BID}") or {}
        check(f"the inspection's model made the asset's ({bl.status_code})", bl.status_code == 201 and bm.get("assetId") == ASSET and bm.get("tilesUrl") == "tilesets/made-up/tileset.json"
              and bm.get("size") == 12 and bm.get("fromProjectId") == P)
        check("not another asset's inspection", api("POST", f"/assets/{ASSET}/models/baseline", A_TOKEN, {"projectId": P2}).status_code == 400)
        check("where to upload an RC file", api("POST", "/files/upload", A_TOKEN, {"purpose": "rc-file", "name": "rc.csv", "type": "text/csv", "size": 100}).status_code == 200)
    finally:
        off_grants(ORG)
        for mid in models:
            store.remove(f"models/{mid}")
        store.db.execute("delete from records where kind = 'labels' and id = %s", (f"models/{M}/annotations/labels",))
        store.clean([P], [], "-") if hasattr(store, "clean") else None
        for path in made:
            store.remove(path)

for e in PEOPLE_MADE:
    remove_person(e)

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
