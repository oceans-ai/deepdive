"""Assets, their tags, and tags placed on drawings and models through the platform API (functions/src/api/assets.ts and
the live topics asset/drawings and record/assets) on the new stack (Postgres, Keycloak).
Made-up accounts and records; removed after.

    docker run --rm --network host -v "$PWD/dev/smoke:/smoke:ro" python:3.12-slim bash -c \
      "pip install -q requests websocket-client==1.8.0 'psycopg[binary]==3.2.3' && python /smoke/assets_api_smoke.py"
"""
import json, time
import psycopg
from stack import PG, ensure_person, remove_person, sign_in, off_grants, on_grants
import requests
import websocket

RUN = f"asst{int(time.time()) % 100000}"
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

    @staticmethod
    def key(path):
        parts = path.split("/")
        return ("labels", path) if len(parts) > 2 else (parts[0], parts[1])

    def put(self, path, data):
        self.db.execute("insert into records (kind, id, data) values (%s, %s, %s) on conflict (kind, id) do update set data = excluded.data", (*self.key(path), json.dumps(data)))

    def get(self, path):
        row = self.db.execute("select data from records where kind = %s and id = %s", self.key(path)).fetchone()
        return row[0] if row else None

    def remove(self, path):
        self.db.execute("delete from records where kind = %s and id = %s", self.key(path))

    def where(self, kind, field, value):
        return [dict(r[1], id=r[0]) for r in self.db.execute("select id, data from records where kind = %s and data->>%s = %s", (kind, field, value)).fetchall()]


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
C_TOKEN, C, C_MAIL = account("outsider")

for store in (Postgres(),):
    print(store.name)
    ORG = f"{RUN}.example"
    ASSET, OTHER, DRAWING, MODEL, PROJ = f"{RUN}-asset", f"{RUN}-other", f"{RUN}-drawing", f"{RUN}-model", f"{RUN}-proj"
    made = [f"organisations/{ORG}", f"users/{A}", f"users/{B}", f"users/{C}", f"assets/{ASSET}", f"assets/{OTHER}",
            f"technical-drawing/{DRAWING}", f"models/{MODEL}", f"projects/{PROJ}",
            f"technical-drawing/{DRAWING}/annotations/labels", f"models/{MODEL}/annotations/labels"]
    api = lambda method, path, token, body=None: requests.request(method, f"{store.base}{path}", json=body, headers={"Authorization": f"Bearer {token}"})
    try:
        store.put(f"organisations/{ORG}", {"name": "Assets (e2e)", "roles": {A: "owner", B: "viewer"}, "memberIds": [A, B]})
        store.put(f"users/{A}", {"email": A_MAIL, "domain": ORG})
        store.put(f"users/{B}", {"email": B_MAIL, "domain": ORG})
        store.put(f"users/{C}", {"email": C_MAIL})
        store.put(f"assets/{ASSET}", {"assetName": "Asset (e2e)", "domain": ORG, "users": [A]})
        store.put(f"assets/{OTHER}", {"assetName": "Other (e2e)", "domain": ORG, "users": [A]})
        store.put(f"technical-drawing/{DRAWING}", {"assetId": ASSET, "title": "Drawing (e2e)"})
        store.put(f"models/{MODEL}", {"assetId": ASSET, "title": "Model (e2e)"})
        store.put(f"projects/{PROJ}", {"name": "Inspection (e2e)", "assetId": OTHER, "domain": ORG})

        on_grants(ORG)                               # every organisation is on roles and grants (migration 0006)

        print(" assets")
        r = api("POST", "/assets", A_TOKEN, {"assetName": "New (e2e)", "domain": "elsewhere.example", "users": [C], "city": "Made-up City",
                                              "commissioned": {"$time": "2020-05-01T00:00:00.000Z"}})
        nid = r.json().get("id")
        if nid: made.append(f"assets/{nid}")
        rec = store.get(f"assets/{nid}") if nid else {}
        check(f"an editor adds an asset to their organisation, listed in it ({r.status_code})", r.status_code == 201 and rec.get("domain") == ORG
              and rec.get("users") == [A] and rec.get("createdBy") == A and rec.get("city") == "Made-up City"
              and str((rec.get("commissioned") or {}).get("$time", "")).startswith("2020-05-01"))
        check(f"a viewer can't ({api('POST', '/assets', B_TOKEN, {'assetName': 'X'}).status_code})", api("POST", "/assets", B_TOKEN, {"assetName": "X"}).status_code == 403)
        own = api("POST", "/assets", C_TOKEN, {"assetName": "Own (e2e)"})
        if own.json().get("id"): made.append(f"assets/{own.json()['id']}")
        check(f"someone in no organisation makes none: work is kept in an organisation ({own.status_code})", own.status_code == 409)
        api("PATCH", f"/assets/{ASSET}", A_TOKEN, {"inspectionIntervalMonths": 6, "baselineDrawingId": DRAWING, "users": [C], "domain": "elsewhere.example"})
        rec = store.get(f"assets/{ASSET}") or {}
        check("its editors change it, not its people or organisation", rec.get("inspectionIntervalMonths") == 6 and rec.get("baselineDrawingId") == DRAWING
              and rec.get("users") == [A] and rec.get("domain") == ORG)
        check("a viewer can't", api("PATCH", f"/assets/{ASSET}", B_TOKEN, {"assetName": "Z"}).status_code == 403)
        a = live(store.base, A_TOKEN, {"type": "record", "kind": "assets", "id": ASSET}, "assets", lambda s: bool(s))
        c = live(store.base, C_TOKEN, {"type": "record", "kind": "assets", "id": ASSET}, "assets", lambda s: False, wait=6)
        check(f"an asset comes live to its people, not to others ({c})", isinstance(a, list) and a and a[0].get("inspectionIntervalMonths") == 6 and not c)

        print(" tags")
        t = api("POST", f"/assets/{ASSET}/tags", A_TOKEN, {"name": " Blade  A ", "kind": "component", "thermalMax": "80", "thermalDelta": ""})
        tid = t.json().get("id")
        if tid: made.append(f"asset_tags/{tid}")
        tag = store.get(f"asset_tags/{tid}") if tid else {}
        check(f"a tag added ({t.status_code}; {(tag or {}).get('thermal')})", t.status_code == 201 and tag.get("nameKey") == "blade a" and tag.get("domain") == ORG
              and tag.get("thermal") == {"maxTemp": 80, "maxDeltaT": None} and tag.get("source") == "manual")
        api("PATCH", f"/tags/{tid}", A_TOKEN, {"name": "Blade A1", "thermalMax": None, "thermalDelta": None})
        tag = store.get(f"asset_tags/{tid}") or {}
        check("and changed", tag.get("name") == "Blade A1" and tag.get("nameKey") == "blade a1" and tag.get("thermal") is None and tag.get("assetId") == ASSET)
        check("a viewer can't add or change one", api("POST", f"/assets/{ASSET}/tags", B_TOKEN, {"name": "X"}).status_code == 403
              and api("PATCH", f"/tags/{tid}", B_TOKEN, {"name": "X"}).status_code == 403)
        ot = api("POST", f"/assets/{OTHER}/tags", A_TOKEN, {"name": "Elsewhere"})
        if ot.json().get("id"): made.append(f"asset_tags/{ot.json()['id']}")
        check("a tag can't be under another asset's", api("PATCH", f"/tags/{tid}", A_TOKEN, {"parentId": ot.json().get("id")}).status_code == 400)
        prof = {"key": "made-up", "version": 2, "components": [{"key": "rotor", "name": "Rotor"}, {"key": "blade", "name": "blade a1", "parent": "rotor"},
                                                               {"key": "hub", "name": "Hub", "parent": "rotor"}]}
        f = api("POST", f"/assets/{ASSET}/tags/from-profile", A_TOKEN, {"profile": prof})
        tags = store.where("asset_tags", "assetId", ASSET)
        made += [f"asset_tags/{x['id']}" for x in tags if x["id"] != tid]
        by = {x["nameKey"]: x for x in tags}
        check(f"a profile's components the asset hasn't got are added under their parents ({f.json()})", f.json().get("added") == 2
              and by.get("hub", {}).get("parentId") == by.get("rotor", {}).get("id") and by.get("rotor", {}).get("source") == "profile")
        check("and not again", api("POST", f"/assets/{ASSET}/tags/from-profile", A_TOKEN, {"profile": prof}).json().get("added") == 0)

        print(" drawings and models")
        lp = f"technical-drawing/{DRAWING}/annotations/labels"
        l1 = api("POST", f"/drawings/{DRAWING}/labels", A_TOKEN, {"title": "Hub", "point": {"x": 10, "y": 20}})
        api("POST", f"/drawings/{DRAWING}/labels", A_TOKEN, {"title": "hub", "point": {"x": 30, "y": 40}, "area": {"x": 25, "y": 35, "w": 10, "h": 10}})
        labels = (store.get(lp) or {}).get("label", [])
        check(f"a tag placed on a drawing, moved by name ({l1.status_code}, {len(labels)})", l1.status_code == 201 and len(labels) == 1
              and labels[0]["point"] == {"x": 30, "y": 40} and labels[0]["id"] == l1.json()["id"])
        d = live(store.base, A_TOKEN, {"type": "asset", "assetId": ASSET, "kind": "drawings"}, "drawings", lambda s: any(x.get("labels") for x in s))
        check(f"the asset's drawings come live with their labels ({[len(x.get('labels', [])) for x in d] if isinstance(d, list) else d})",
              isinstance(d, list) and len(d) == 1 and d[0]["labels"][0]["title"] == "hub")
        check("a viewer can't place one", api("POST", f"/drawings/{DRAWING}/labels", B_TOKEN, {"title": "X", "point": {"x": 1, "y": 1}}).status_code == 403)
        api("DELETE", f"/drawings/{DRAWING}/labels/{l1.json().get('id')}", A_TOKEN)
        check("and taken off", (store.get(lp) or {}).get("label") == [])
        api("PATCH", f"/drawings/{DRAWING}", A_TOKEN, {"levels": [{"name": "L1"}], "labelsFile": {"link": "labels/x.json"}})
        check("a drawing's labels file and levels", (store.get(f"technical-drawing/{DRAWING}") or {}).get("levels") == [{"name": "L1"}])

        mp = f"models/{MODEL}/annotations/labels"
        m1 = api("POST", f"/models/{MODEL}/labels", A_TOKEN, {"title": "Hub", "point3d": [1, 2, 3], "polygon3d": [[0, 0, 0], [1, 0, 0], [1, 1, 0]]})
        ml = (store.get(mp) or {}).get("label", [])
        check(f"a tag placed on a model, its area kept as points ({m1.status_code})", m1.status_code == 201 and len(ml) == 1 and ml[0]["polygon3d"][1] == {"xyz": [1, 0, 0]})
        check("not at a point that isn't one", api("POST", f"/models/{MODEL}/labels", A_TOKEN, {"title": "Hub", "point3d": [1, 2]}).status_code == 400)
        api("DELETE", f"/models/{MODEL}/labels/{m1.json().get('id')}", A_TOKEN)
        check("and taken off", (store.get(mp) or {}).get("label") == [])
        check("a model's up axis", api("PATCH", f"/models/{MODEL}", A_TOKEN, {"upAxis": "+y"}).status_code == 200 and (store.get(f"models/{MODEL}") or {}).get("upAxis") == "+y"
              and api("PATCH", f"/models/{MODEL}", A_TOKEN, {"upAxis": "sideways"}).status_code == 400)
        check("not from another asset's inspection", api("PATCH", f"/models/{MODEL}", A_TOKEN, {"projectId": PROJ}).status_code == 400)
    finally:
        off_grants(ORG)
        for path in made:
            store.remove(path)

for e in PEOPLE_MADE:
    remove_person(e)

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
