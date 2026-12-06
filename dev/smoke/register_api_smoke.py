"""The equipment register, an asset's owner and inspections, activity notifications, history, following a long job's
record by its path and the standard class lists through the platform API (functions/src/api/equipment.ts, account.ts;
live kinds org/equipment, mine/activityNotifications, inspection/audit, record/path) on the new stack
(Postgres, Keycloak). Made-up records; removed after.

    docker run --rm --network host -v "$PWD/dev/smoke:/smoke:ro" python:3.12-slim bash -c \
      "pip install -q requests websocket-client==1.8.0 'psycopg[binary]==3.2.3' && python /smoke/register_api_smoke.py"
"""
import json, time
import psycopg
from stack import PG, ensure_person, remove_person, sign_in, off_grants, on_grants
import requests
import websocket

RUN = f"reg{int(time.time()) % 100000}"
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
C_TOKEN, C, C_MAIL = account("other")

for store in (Postgres(),):
    print(store.name)
    ORG, OTHER, P, P2, ASSET, CLIENT, M, L = f"{RUN}.example", f"{RUN}-other.example", f"{RUN}-proj", f"{RUN}-proj2", f"{RUN}-asset", f"{RUN}-client", f"{RUN}-model", f"{RUN}-layout"
    made = [f"organisations/{ORG}", f"organisations/{OTHER}", f"users/{A}", f"users/{B}", f"users/{C}", f"projects/{P}", f"projects/{P2}", f"assets/{ASSET}",
            f"assets-company/{CLIENT}", f"models/{M}", f"plant_layouts/{L}", f"notifications/{RUN}-n1", f"notifications/{RUN}-n2", f"audit/{RUN}-a1"]
    eqs = []
    api = lambda method, path, token, body=None: requests.request(method, f"{store.base}{path}", json=body, headers={"Authorization": f"Bearer {token}"}, timeout=60)
    try:
        store.put(f"organisations/{ORG}", {"name": "Register (e2e)", "roles": {A: "owner", B: "viewer"}, "memberIds": [A, B]})
        store.put(f"organisations/{OTHER}", {"name": "Other (e2e)", "roles": {C: "owner"}, "memberIds": [C]})
        store.put(f"users/{A}", {"email": A_MAIL, "domain": ORG}); store.put(f"users/{B}", {"email": B_MAIL, "domain": ORG}); store.put(f"users/{C}", {"email": C_MAIL, "domain": OTHER})
        store.put(f"assets-company/{CLIENT}", {"companyName": "Client (e2e)", "domain": ORG, "users": [A]})
        store.put(f"assets/{ASSET}", {"assetName": "Asset (e2e)", "domain": ORG, "companyId": CLIENT, "users": [A], "createdBy": A})
        store.put(f"projects/{P}", {"name": "Inspection (e2e)", "domain": ORG, "assetId": ASSET, "people": {A: {"role": "owner"}, C: {"role": "editor"}}})
        store.put(f"projects/{P2}", {"name": "Loose (e2e)", "domain": ORG, "people": {A: {"role": "owner"}, B: {"role": "viewer"}}})
        store.put(f"models/{M}", {"assetId": ASSET, "tiling": {"status": "running"}})
        store.put(f"plant_layouts/{L}", {"assetId": ASSET, "status": "reading"})
        store.put(f"notifications/{RUN}-n1", {"userId": A, "read": False, "text": "x"}); store.put(f"notifications/{RUN}-n2", {"userId": A, "read": False, "text": "y"})
        store.put(f"audit/{RUN}-a1", {"projectId": P, "action": "made", "target": {"id": "t1"}})

        on_grants(ORG)                               # every organisation is on roles and grants (migration 0006)

        on_grants(OTHER)                               # every organisation is on roles and grants (migration 0006)

        print(" equipment")
        e = api("POST", f"/orgs/{ORG}/equipment", A_TOKEN, {"kind": "camera", "make": "Made-up", "model": "Cam 1", "domain": "x"})
        E = e.json().get("id"); eqs.append(E)
        rec = store.get(f"equipment/{E}") or {}
        check(f"an item added ({e.status_code})", e.status_code == 201 and rec.get("domain") == ORG and rec.get("createdBy") == A and rec.get("model") == "Cam 1")
        check("not by the organisation's viewers", api("POST", f"/orgs/{ORG}/equipment", B_TOKEN, {"kind": "camera"}).status_code == 403)
        api("PATCH", f"/equipment/{E}", A_TOKEN, {"serial": "SN-1", "domain": OTHER})
        api("POST", f"/equipment/{E}/retired", A_TOKEN, {"retired": True})
        rec = store.get(f"equipment/{E}") or {}
        check("changed and retired, its organisation kept", rec.get("serial") == "SN-1" and rec.get("retired") is True and rec.get("domain") == ORG)
        got = live(store.base, B_TOKEN, {"type": "org", "orgId": ORG, "kind": "equipment"}, "equipment", lambda g: len(g) == 1)
        check("the register, live for its staff", isinstance(got, list) and len(got) == 1)

        print(" the asset")
        check("not handed to someone off its inspections", api("POST", f"/assets/{ASSET}/owner", A_TOKEN, {"uid": B}).status_code == 409)
        check("only by its owner", api("POST", f"/assets/{ASSET}/owner", B_TOKEN, {"uid": C}).status_code == 403)
        h = api("POST", f"/assets/{ASSET}/owner", A_TOKEN, {"uid": C})
        a = store.get(f"assets/{ASSET}") or {}
        check(f"handed over, into their organisation ({h.status_code})", h.status_code == 200 and a.get("createdBy") == C and a.get("domain") == OTHER and a.get("transferBy") == A)
        store.put(f"assets/{ASSET}", {"assetName": "Asset (e2e)", "domain": ORG, "companyId": CLIENT, "users": [A], "createdBy": A})
        l = api("POST", f"/assets/{ASSET}/inspections/link", A_TOKEN, {"projectId": P2})
        check(f"an inspection linked, its team joining ({l.status_code})", l.status_code == 200 and (store.get(f"projects/{P2}") or {}).get("assetId") == ASSET
              and set((store.get(f"assets/{ASSET}") or {}).get("users", [])) == {A, B} and B in (store.get(f"assets-company/{CLIENT}") or {}).get("users", []))
        check("not by those who can't change it", api("POST", f"/assets/{ASSET}/inspections/link", B_TOKEN, {"projectId": P}).status_code == 403)

        print(" activity and the rest")
        check("a notification read, only one's own", api("POST", f"/activity-notifications/{RUN}-n1/read", A_TOKEN).status_code == 200
              and (store.get(f"notifications/{RUN}-n1") or {}).get("read") is True and api("POST", f"/activity-notifications/{RUN}-n2/read", B_TOKEN).status_code == 404)
        r = api("POST", "/activity-notifications/read-all", A_TOKEN)
        check(f"all read ({r.json()})", r.json().get("changed") == 1 and (store.get(f"notifications/{RUN}-n2") or {}).get("read") is True)
        got = live(store.base, A_TOKEN, {"type": "mine", "kind": "activityNotifications"}, "activityNotifications", lambda g: len(g) == 2)
        check("one's notifications, live", isinstance(got, list) and len(got) == 2)
        got = live(store.base, A_TOKEN, {"type": "inspection", "projectId": P, "kinds": ["audit"]}, "audit", lambda g: len(g) == 1)
        check("an inspection's history, live", isinstance(got, list) and len(got) == 1)
        got = live(store.base, A_TOKEN, {"type": "record", "kind": "path", "id": f"models/{M}"}, "path", lambda g: len(g) == 1)
        g2 = live(store.base, A_TOKEN, {"type": "record", "kind": "path", "id": f"plant_layouts/{L}"}, "path", lambda g: len(g) == 1)
        check("a long job's record followed by its path", isinstance(got, list) and got and got[0].get("tiling") == {"status": "running"} and isinstance(g2, list) and g2[0].get("status") == "reading")
        bad = live(store.base, A_TOKEN, {"type": "record", "kind": "path", "id": "users/x"}, "path", lambda g: True)
        check("not any path", isinstance(bad, dict) and bad.get("op") in ("error", "denied"))
        sc = api("GET", "/standards/Integrity inspection/classes", B_TOKEN)
        check(f"a standard's classes ({len(sc.json().get('classes', []))})", sc.status_code == 200 and isinstance(sc.json().get("classes"), list))
    finally:
        off_grants(ORG)
        off_grants(OTHER)
        for e_ in eqs:
            store.remove(f"equipment/{e_}")
        for path in made:
            store.remove(path)

for e in PEOPLE_MADE:
    remove_person(e)

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
