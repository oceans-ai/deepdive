"""An inspection's defect classes and the organisation's asset class profiles through the platform API
(functions/src/api/classes.ts and profiles.ts, live kind inspection/classes)
on the new stack (Postgres, Keycloak). Made-up accounts and records; removed after.

    docker run --rm --network host -v "$PWD/dev/smoke:/smoke:ro" python:3.12-slim bash -c \
      "pip install -q requests websocket-client==1.8.0 'psycopg[binary]==3.2.3' && python /smoke/classes_api_smoke.py"
"""
import json, time
import requests
import websocket
from stack import API, Records, ensure_person, remove_person, sign_in, off_grants, on_grants

RUN = f"cls{int(time.time()) % 100000}"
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
D_TOKEN, D, D_MAIL = account("engineer")
E_TOKEN, E, E_MAIL = account("reviewer")

store = Postgres()
ORG, OTHER = f"{RUN}.example", f"{RUN}-other.example"
K, K2 = f"{RUN}-turbine", f"{RUN}-blade"
P, P2, TAGS, TAGS2 = f"{RUN}-proj", f"{RUN}-proj2", f"{RUN}-tags", f"{RUN}-tags2"
V1, PR, PR2 = f"{ORG}__{K}__v1", f"{RUN}-prop", f"{RUN}-prop2"
made = [f"organisations/{ORG}", f"organisations/{OTHER}", f"users/{A}", f"users/{B}", f"users/{D}", f"users/{E}", f"projects/{P}", f"projects/{P2}",
        f"tags/{TAGS}", f"tags/{TAGS2}", f"asset_profiles/{V1}", f"asset_profiles/{ORG}__{K}__v2", f"asset_profiles/{ORG}__{K2}__v1",
        f"profile_proposals/{PR}", f"profile_proposals/{PR2}"]
api = lambda method, path, token, body=None: requests.request(method, f"{store.base}{path}", json=body, headers={"Authorization": f"Bearer {token}"})
classes = lambda pid=P: {c["id"]: c for r in store.where("tags", "projectId", pid) for c in r.get("tags", [])}
try:
    store.put(f"organisations/{ORG}", {"name": "Classes (e2e)", "roles": {A: "owner", B: "viewer", D: "engineer", E: "engineer"},
                                       "memberIds": [A, B, D, E], "standardsReviewers": [E]})
    store.put(f"organisations/{OTHER}", {"name": "Other (e2e)", "roles": {A: "owner"}, "memberIds": [A]})
    for u, m in ((A, A_MAIL), (B, B_MAIL), (D, D_MAIL), (E, E_MAIL)):
        store.put(f"users/{u}", {"email": m, "domain": ORG})
    store.put(f"projects/{P}", {"name": "Inspection (e2e)", "domain": ORG, "people": {A: {"role": "owner"}}, "profile": {"key": K, "version": 1}})
    store.put(f"projects/{P2}", {"name": "Elsewhere (e2e)", "domain": OTHER, "people": {A: {"role": "owner"}}})
    store.put(f"tags/{TAGS}", {"projectId": P, "tags": [{"id": "c1", "tag": "Crack", "color": "#111111", "profileClassKey": "crack", "status": "active"}]})
    store.put(f"tags/{TAGS2}", {"projectId": P2, "tags": [{"id": "c9", "tag": "Kept", "local": True}]})
    store.put(f"asset_profiles/{V1}", {"domain": ORG, "key": K, "title": "Turbine (e2e)", "version": 1, "subVersion": 0, "status": "active",
                                       "changePolicy": "open", "basedOn": {"key": K, "version": 3}, "defectClasses": [{"key": "crack", "name": "Crack"}]})
    # made-up proposals from an inspection this check leaves alone: the proposals job (the jobs worker) withdraws
    # open proposals of an inspection whose classes change that no class of it makes
    store.put(f"profile_proposals/{PR}", {"domain": ORG, "profileKey": K, "projectId": f"{RUN}-untouched", "status": "open", "kind": "add"})
    store.put(f"profile_proposals/{PR2}", {"domain": ORG, "profileKey": K, "projectId": f"{RUN}-untouched", "status": "open", "kind": "add"})

    on_grants(ORG)                               # every organisation is on roles and grants (migration 0006)

    on_grants(OTHER)                               # every organisation is on roles and grants (migration 0006)

    print(" an inspection's classes")
    a = api("POST", f"/inspections/{P}/classes", A_TOKEN, {"tag": "Leak", "methods": ["visual"], "levels": [{"level": 1, "title": "Minor"}]})
    new = classes().get(a.json().get("id"), {})
    check(f"a class added ({a.status_code})", a.status_code == 201 and new.get("tag") == "Leak" and new.get("uuid") == A
          and new.get("color", "").startswith("#") and new.get("levels", [{}])[0].get("label") == "Minor" and "c1" in classes())
    check("not by the organisation's viewers", api("POST", f"/inspections/{P}/classes", B_TOKEN, {"tag": "No"}).status_code == 403)
    check("not without a name", api("POST", f"/inspections/{P}/classes", A_TOKEN, {"tag": " "}).status_code == 400)
    api("PATCH", f"/inspections/{P}/classes/c1", A_TOKEN, {"status": "de-active", "sensitivity": True})
    c1 = classes()["c1"]
    check(f"a status changed, the rest kept ({c1})", c1.get("status") == "de-active" and c1.get("color") == "#111111"
          and c1.get("profileClassKey") == "crack" and c1.get("tag") == "Crack")
    check("not a colour that isn't one", api("PATCH", f"/inspections/{P}/classes/c1", A_TOKEN, {"color": "red"}).status_code == 400)
    check("not a class it hasn't got", api("PATCH", f"/inspections/{P}/classes/nope", A_TOKEN, {"status": "active"}).status_code == 404)
    loc = api("POST", f"/inspections/{P}/classes", A_TOKEN, {"tag": "Bird strike", "scope": {"local": True, "localReason": "only here", "rollsUpTo": "crack"}})
    LOCAL = loc.json().get("id")
    check("kept to the inspection (open profile)", loc.status_code == 201 and classes().get(LOCAL, {}).get("local") is True
          and classes()[LOCAL].get("rollsUpTo") == "crack")
    got = live(store.base, A_TOKEN, {"type": "inspection", "projectId": P, "kinds": ["classes"]}, "classes", lambda g: len(g) == 1 and len(g[0].get("tags", [])) == 3)
    check("its classes, live", isinstance(got, list) and len(got) == 1)

    print(" profiles")
    check("the change policy is set by standards reviewers only", api("POST", f"/profiles/{V1}/policy", D_TOKEN, {"policy": "proposals"}).status_code == 403)
    check("proposals only", api("POST", f"/profiles/{V1}/policy", E_TOKEN, {"policy": "proposals"}).status_code == 200
          and (store.get(f"asset_profiles/{V1}") or {}).get("changePolicy") == "proposals")
    check("then a class isn't kept to the inspection", api("POST", f"/inspections/{P}/classes", A_TOKEN, {"tag": "Local", "scope": {"local": True}}).status_code == 409
          and api("POST", f"/inspections/{P}/classes", A_TOKEN, {"tag": "Proposed"}).status_code == 201)
    api("POST", f"/profiles/{V1}/policy", A_TOKEN, {"policy": "locked"})
    check("locked: none added or changed", api("POST", f"/inspections/{P}/classes", A_TOKEN, {"tag": "Locked"}).status_code == 409
          and api("PATCH", f"/inspections/{P}/classes/c1", A_TOKEN, {"description": "x"}).status_code == 409)
    check("a status still changes", api("PATCH", f"/inspections/{P}/classes/c1", A_TOKEN, {"status": "active"}).status_code == 200)
    check("not an unknown policy", api("POST", f"/profiles/{V1}/policy", A_TOKEN, {"policy": "maybe"}).status_code == 400)

    prof = {"key": K, "title": "Turbine (e2e)", "defectClasses": [{"key": "crack", "name": "Crack"}, {"key": "leak", "name": "Leak"}]}
    check("a version saved by standards reviewers only", api("POST", f"/orgs/{ORG}/profiles", D_TOKEN, {"profile": prof, "previousVersion": 1}).status_code == 403)
    s = api("POST", f"/orgs/{ORG}/profiles", E_TOKEN, {"profile": prof, "previousVersion": 1, "changeNote": "Added Leak", "basedOn": {"key": K, "version": 3},
                                                       "proposal": {"id": PR, "classKey": "leak", "note": "fine"}})
    v2 = store.get(f"asset_profiles/{ORG}__{K}__v2") or {}
    pr = store.get(f"profile_proposals/{PR}") or {}
    check(f"a new version ({s.status_code}: {s.json()})", s.status_code == 201 and s.json().get("version") == 2 and v2.get("status") == "active"
          and v2.get("subVersion") == 1 and v2.get("changePolicy") == "locked" and v2.get("createdBy") == E and len(v2.get("defectClasses", [])) == 2)
    check("the one it replaces superseded", (store.get(f"asset_profiles/{V1}") or {}).get("status") == "superseded")
    check("the proposal it settles accepted", pr.get("status") == "accepted" and pr.get("resultVersion") == 2 and pr.get("resultClassKey") == "leak" and pr.get("decidedBy") == E)
    check("not over a version saved meanwhile", api("POST", f"/orgs/{ORG}/profiles", E_TOKEN, {"profile": prof, "previousVersion": 1}).status_code == 409)
    check("not a profile without a proper key", api("POST", f"/orgs/{ORG}/profiles", E_TOKEN, {"profile": dict(prof, key="Bad Key"), "previousVersion": None}).status_code == 400)
    check("a superseded version's policy stays", api("POST", f"/profiles/{V1}/policy", E_TOKEN, {"policy": "open"}).status_code == 409)
    lib = api("POST", f"/orgs/{ORG}/profiles", A_TOKEN, {"profile": dict(prof, key=K2, title="Blade (e2e)"), "previousVersion": None, "basedOn": {"key": K2, "version": 1}})
    b1 = store.get(f"asset_profiles/{ORG}__{K2}__v1") or {}
    check("one added from the library", lib.status_code == 201 and b1.get("version") == 1 and b1.get("changePolicy") == "open" and b1.get("basedOn") == {"key": K2, "version": 1})

    print(" proposals")
    check("a decided one isn't decided again", api("POST", f"/proposals/{PR}/decide", E_TOKEN, {"status": "rejected"}).status_code == 409)
    check("merged needs the class", api("POST", f"/proposals/{PR2}/decide", E_TOKEN, {"status": "merged"}).status_code == 400)
    check("not by others", api("POST", f"/proposals/{PR2}/decide", B_TOKEN, {"status": "merged", "classKey": "crack"}).status_code == 403)
    check("merged", api("POST", f"/proposals/{PR2}/decide", E_TOKEN, {"status": "merged", "classKey": "crack", "note": "same"}).status_code == 200
          and (store.get(f"profile_proposals/{PR2}") or {}).get("mergedInto") == "crack")
    ad = api("POST", f"/orgs/{ORG}/adopt-classes", E_TOKEN, {"items": [{"projectId": P, "tagId": LOCAL}, {"projectId": P2, "tagId": "c9"}], "classKey": "bird"})
    check(f"kept classes adopted, only the organisation's own ({ad.json()})", ad.status_code == 200 and ad.json().get("changed") == 1
          and classes()[LOCAL].get("profileClassKey") == "bird" and classes()[LOCAL].get("local") is False and classes(P2)["c9"].get("local") is True)
    # (the AI's model versions, live, went with the old AI engine: 4784512)

    api("POST", f"/profiles/{ORG}__{K}__v2/policy", E_TOKEN, {"policy": "open"})
    check("a class removed", api("DELETE", f"/inspections/{P}/classes/c1", A_TOKEN).status_code == 200 and "c1" not in classes())
finally:
    off_grants(ORG)
    off_grants(OTHER)
    for path in made:
        store.remove(path)
    for r in store.where("tags", "projectId", P):
        store.remove(f"tags/{r['id']}")
    # what the jobs worker writes a moment after (the activity log, proposals from the classes' changes)
    time.sleep(8)
    store.db.execute("delete from records where kind in ('audit', 'profile_proposals') and data->>'projectId' = any(%s)", ([P, P2],))
for e in people:
    remove_person(e)

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
