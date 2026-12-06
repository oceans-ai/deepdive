"""Reference drawings and the images linked to labels through the platform API (functions/src/api/drawings.ts; live
kinds record/drawingLabels and asset/linkImages) on the new stack (Postgres, Keycloak, S3). Made-up accounts and
records; removed after.

    docker run --rm --network host -v "$PWD/dev/smoke:/smoke:ro" python:3.12-slim bash -c \
      "pip install -q requests websocket-client==1.8.0 'psycopg[binary]==3.2.3' && python /smoke/drawings_api_smoke.py"
"""
import json, time
import requests
import websocket
from stack import API, Records, ensure_person, remove_person, sign_in, off_grants, on_grants

RUN = f"drw{int(time.time()) % 100000}"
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

store = Postgres()
ORG, P, P2, ASSET, OTHER = f"{RUN}.example", f"{RUN}-proj", f"{RUN}-proj2", f"{RUN}-asset", f"{RUN}-other"
made = [f"organisations/{ORG}", f"users/{A}", f"users/{B}", f"projects/{P}", f"projects/{P2}", f"assets/{ASSET}", f"assets/{OTHER}"]
drawings = []
api = lambda method, path, token, body=None: requests.request(method, f"{store.base}{path}", json=body, headers={"Authorization": f"Bearer {token}"}, timeout=60)
links = lambda **w: [x for x in store.where("link-images", "assetId", ASSET) if all(x.get(k) == v for k, v in w.items())]
def labels(did):
    row = store.db.execute("select data from records where kind = 'labels' and id = %s", (f"technical-drawing/{did}/annotations/labels",)).fetchone()
    return row[0] if row else {}
try:
    store.put(f"organisations/{ORG}", {"name": "Drawings (e2e)", "roles": {A: "owner", B: "viewer"}, "memberIds": [A, B]})
    for u, m in ((A, A_MAIL), (B, B_MAIL)):
        store.put(f"users/{u}", {"email": m, "domain": ORG})
    store.put(f"assets/{ASSET}", {"assetName": "Asset (e2e)", "domain": ORG, "users": [A]})
    store.put(f"assets/{OTHER}", {"assetName": "Other (e2e)", "domain": ORG, "users": [A]})
    store.put(f"projects/{P}", {"name": "Inspection (e2e)", "domain": ORG, "assetId": ASSET, "people": {A: {"role": "owner"}}})
    store.put(f"projects/{P2}", {"name": "Other inspection (e2e)", "domain": ORG, "assetId": OTHER, "people": {A: {"role": "owner"}}})
    store.put(f"panel-annotations/{RUN}-panel", {"projectId": P, "handleId": "H1", "label": "Panel 1"})
    made.append(f"panel-annotations/{RUN}-panel")

    on_grants(ORG)                               # every organisation is on roles and grants (migration 0006)

    print(" drawings")
    d = api("POST", f"/assets/{ASSET}/drawings", A_TOKEN, {"fileName": "site.dxf", "fileUrl": "technical-drawing/abc.dxf", "isDXFFile": True})
    D = d.json().get("id"); drawings.append(D)
    rec = store.get(f"technical-drawing/{D}") or {}
    check(f"a drawing added ({d.status_code})", d.status_code == 201 and rec.get("assetId") == ASSET and rec.get("isDXFFile") is True and rec.get("createdBy") == A)
    check("not by the organisation's viewers", api("POST", f"/assets/{ASSET}/drawings", B_TOKEN, {"fileName": "x", "fileUrl": "technical-drawing/x"}).status_code == 403)
    check("only from where drawings are kept", api("POST", f"/assets/{ASSET}/drawings", A_TOKEN, {"fileName": "x", "fileUrl": "equipment/x"}).status_code == 400)
    api("POST", f"/drawings/{D}/screens", A_TOKEN, {"fileUrl": "baseFiles/screens/s1"}); api("POST", f"/drawings/{D}/screens", A_TOKEN, {"fileUrl": "baseFiles/screens/s1"})
    check("a screenshot added once", (store.get(f"technical-drawing/{D}") or {}).get("screens") == [{"fileUrl": "baseFiles/screens/s1", "title": ""}])
    api("PUT", f"/drawings/{D}/screens", A_TOKEN, {"screens": [{"fileUrl": "baseFiles/screens/s1", "title": "North"}]})
    check("screenshots renamed", (store.get(f"technical-drawing/{D}") or {}).get("screens", [{}])[0].get("title") == "North")
    api("POST", f"/drawings/{D}/manual-linking", A_TOKEN)
    api("PATCH", f"/drawings/{D}", A_TOKEN, {"panelLayers": ["PANELS"]})
    rec = store.get(f"technical-drawing/{D}") or {}
    check("linked by hand, its panel layers", rec.get("manualLinking") is True and rec.get("panelLayers") == ["PANELS"])
    put = api("PUT", f"/drawings/{D}/labels", A_TOKEN, {"labels": [{"title": "Pump", "point": {"x": 1, "y": 2}}, {"title": "Well", "latitude": 1.3, "longitude": 103.8}]})
    api("PUT", f"/drawings/{D}/labels", A_TOKEN, {"labels": [{"title": "pump", "point": {"x": 5, "y": 6}}]})
    ls = labels(D).get("label", [])
    check(f"labels added, one with the same name moved ({len(ls)})", put.status_code == 200 and len(ls) == 2 and any(l.get("point") == {"x": 5, "y": 6} for l in ls)
          and any(l.get("latitude") == 1.3 for l in ls))
    api("PUT", f"/drawings/{D}/labels", A_TOKEN, {"labels": [{"id": "dxf-1", "title": "Block 1"}], "replace": True})
    check("a DXF's replaced", [l.get("id") for l in labels(D).get("label", [])] == ["dxf-1"])
    check("not a point that isn't one", api("PUT", f"/drawings/{D}/labels", A_TOKEN, {"labels": [{"title": "x", "point": {"x": "a"}}]}).status_code == 400)
    got = live(store.base, A_TOKEN, {"type": "record", "kind": "drawingLabels", "id": D}, "drawingLabels", lambda g: len(g) == 1)
    check("its labels, live", isinstance(got, list) and len(got) == 1 and got[0].get("label", [{}])[0].get("id") == "dxf-1")
    got = live(store.base, A_TOKEN, {"type": "asset", "assetId": ASSET, "kind": "drawings"}, "drawings", lambda g: len(g) == 1)
    check("the asset's drawings, live" + " (file signed)", isinstance(got, list) and len(got) == 1 and str(got[0].get("fileUrl", "")).startswith("http"))

    print(" linked images")
    base = {"assetId": ASSET, "modelId": D, "projectId": P}
    check("not by the organisation's viewers", api("POST", "/link-images", B_TOKEN, dict(base, mode="ensure")).status_code == 403)
    check("not an inspection of another asset", api("POST", "/link-images", A_TOKEN, dict(base, projectId=P2, mode="ensure")).status_code == 400)
    api("POST", "/link-images", A_TOKEN, dict(base, mode="add", labelId="dxf-1", type="images", images=["i1", "i2"], modelType="2D"))
    api("POST", "/link-images", A_TOKEN, dict(base, mode="add", labelId="dxf-1", type="images", images=["i2", "i3"]))
    l = links(modelId=D, projectId=P)
    check(f"images linked to a label, once each ({l and l[0].get('dxf-1')})", len(l) == 1 and l[0].get("dxf-1", {}).get("images") == ["i1", "i2", "i3"] and l[0].get("modelType") == "2D")
    api("POST", "/link-images", A_TOKEN, dict(base, mode="set", labelId="dxf-1", type="images", images=["i3", "i1"]))
    api("POST", "/link-images", A_TOKEN, dict(base, mode="add", labelId="dxf-2", type="videos", images=["v1"]))
    l = links(modelId=D, projectId=P)
    check("reordered; another label beside it", l[0].get("dxf-1", {}).get("images") == ["i3", "i1"] and l[0].get("dxf-2") == {"videos": ["v1"]})
    api("POST", "/link-images", A_TOKEN, dict(base, mode="ensure"))
    check("ensuring keeps the one there", len(links(modelId=D, projectId=P)) == 1)
    got = live(store.base, A_TOKEN, {"type": "asset", "assetId": ASSET, "kind": "linkImages", "modelId": D, "projectId": P}, "linkImages", lambda g: len(g) == 1)
    check("linked images, live", isinstance(got, list) and len(got) == 1 and got[0].get("dxf-2") == {"videos": ["v1"]})
    r = api("POST", "/link-images/remove-labels", A_TOKEN, {"assetId": ASSET, "modelId": D, "labelIds": ["dxf-1"]})
    l = links(modelId=D, projectId=P)
    check(f"a label's links removed ({r.json()})", r.status_code == 200 and "dxf-1" not in l[0] and l[0].get("dxf-2") == {"videos": ["v1"]})
    f = api("PUT", "/link-images/file", A_TOKEN, dict(base, path=f"DXF_data/LinkedImage_json/{ASSET}-a.json"))
    check("a DXF's links kept as a file", f.status_code == 200 and links(modelId=D, projectId=P)[0].get("linkFile") == f"DXF_data/LinkedImage_json/{ASSET}-a.json")
    check("not a file from elsewhere", api("PUT", "/link-images/file", A_TOKEN, dict(base, path="equipment/x.json")).status_code == 400)
    p = api("GET", f"/inspections/{P}/panels/H1", A_TOKEN).json()
    check("a panel by its handle", (p.get("panel") or {}).get("label") == "Panel 1" and api("GET", f"/inspections/{P}/panels/H9", A_TOKEN).json().get("panel") is None)
    ups = {k: api("POST", "/files/upload", A_TOKEN, dict({"purpose": k, "name": n, "type": t, "size": 1000}, **x)) for k, n, t, x in
           (("technical-drawing", "site.dxf", "application/dxf", {}), ("screenshot", "s.jpg", "image/jpeg", {}), ("link-file", "l.json", "application/json", {"assetId": ASSET}))}
    check(f"where to upload them ({[u.json().get('path', u.json().get('signed')) for u in ups.values()]})", all(u.status_code == 200 for u in ups.values()))
    check("a viewer can't link files", api("POST", "/files/upload", B_TOKEN, {"purpose": "link-file", "assetId": ASSET, "name": "l.json", "type": "application/json", "size": 10}).status_code == 403)
    check("an asset's links cleared", api("DELETE", f"/assets/{ASSET}/link-images", A_TOKEN).json().get("removed") == 1 and not links())
finally:
    off_grants(ORG)
    for did in drawings:
        store.remove(f"technical-drawing/{did}")
        store.db.execute("delete from records where kind = 'labels' and id = %s", (f"technical-drawing/{did}/annotations/labels",))
    for x in store.where("link-images", "assetId", ASSET):
        store.remove(f"link-images/{x['id']}")
    for path in made:
        store.remove(path)
for e in people:
    remove_person(e)

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
