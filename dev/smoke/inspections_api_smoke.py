"""Inspections, their team and their documents through the platform API (functions/src/api/inspections.ts and the live
topic kinds prospective and documents), on the new stack (Postgres, Keycloak, S3). Made-up
accounts and records; removed after.

    docker run --rm --network host -v "$PWD/dev/smoke:/smoke:ro" python:3.12-slim bash -c \
      "pip install -q requests websocket-client==1.8.0 'psycopg[binary]==3.2.3' && python /smoke/inspections_api_smoke.py"
"""
import json, time
import requests
import websocket
from stack import API, Records, ensure_person, remove_person, sign_in, off_grants, on_grants

RUN = f"insp{int(time.time()) % 100000}"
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
C_TOKEN, C, C_MAIL = account("outsider")
D_TOKEN, D, D_MAIL = account("engineer")
NEW_MAIL = f"{RUN}-new@made-up.example"

store = Postgres()
ORG = f"{RUN}.example"
ASSET, DEF = f"{RUN}-asset", f"{RUN} definition"
made = [f"organisations/{ORG}", f"users/{A}", f"users/{B}", f"users/{C}", f"users/{D}", f"assets/{ASSET}"]
projects = []
api = lambda method, path, token, body=None: requests.request(method, f"{store.base}{path}", json=body, headers={"Authorization": f"Bearer {token}"})
try:
    store.put(f"organisations/{ORG}", {"name": "Inspections (e2e)", "roles": {A: "owner", B: "viewer", D: "engineer"}, "memberIds": [A, B, D]})
    store.put(f"users/{A}", {"email": A_MAIL, "domain": ORG, "displayName": "Owner E2E"})
    store.put(f"users/{B}", {"email": B_MAIL, "domain": ORG})
    store.put(f"users/{C}", {"email": C_MAIL})
    store.put(f"users/{D}", {"email": D_MAIL, "domain": ORG})
    store.put(f"assets/{ASSET}", {"assetName": "Asset (e2e)", "domain": ORG, "companyId": f"{RUN}-client", "users": [A]})
    store.standard(DEF, [{"title": "Corrosion", "description": "made up", "levels": [{"level": 1}]}, {"title": "Crack", "description": "made up"}])

    on_grants(ORG)                               # every organisation is on roles and grants (migration 0006)

    print(" a new inspection")
    body = {"name": "Inspection (e2e)", "inspectionDate": "2026-11-07", "inspectionEndDate": "2026-11-08", "projectType": "visual",
            "members": [{"id": D, "role": "editor"}, {"id": A, "role": "viewer"}], "methods": ["visual"], "settings": {"visual": {}},
            "profile": {"id": "p1", "key": "made-up-profile", "version": 2, "title": "Made-up profile", "scale": "4 levels"},
            "classes": [{"tag": "Coating loss", "profileClassKey": "coating", "levels": [{"level": 1, "label": "Minor"}]}],
            "domain": "elsewhere.example", "people": {C: {"role": "owner"}}}
    check("not by the organisation's viewers", api("POST", f"/assets/{ASSET}/inspections", B_TOKEN, body).status_code == 403)
    check("nor outsiders", api("POST", f"/assets/{ASSET}/inspections", C_TOKEN, body).status_code in (403, 404))
    check("a member can't be made its owner", api("POST", f"/assets/{ASSET}/inspections", A_TOKEN, dict(body, members=[{"id": D, "role": "owner"}])).status_code == 400)
    r = api("POST", f"/assets/{ASSET}/inspections", A_TOKEN, body)
    pid = r.json().get("id") if r.status_code == 201 else None
    if pid: projects.append(pid)
    p = store.get(f"projects/{pid}") or {}
    check(f"made, owned by the caller with the team given ({r.status_code}; {p.get('people')})", r.status_code == 201
          and p.get("people", {}).get(A, {}).get("role") == "owner" and p.get("people", {}).get(D, {}).get("role") == "editor" and C not in p.get("people", {}))
    check("in its asset's organisation and client, with its details", p.get("domain") == ORG and p.get("companyId") == f"{RUN}-client"
          and p.get("assetId") == ASSET and p.get("inspectionEndDate") == "2026-11-08" and p.get("methods") == ["visual"])
    check("with the profile it used", (p.get("profile") or {}).get("key") == "made-up-profile" and (p.get("profile") or {}).get("version") == 2)
    tags = store.where("tags", "projectId", pid)
    check(f"and its classes ({len(tags)})", len(tags) == 1 and tags[0]["tags"][0]["tag"] == "Coating loss" and tags[0]["tags"][0]["uuid"] == A
          and tags[0]["tags"][0]["profileClassKey"] == "coating")
    check("no Word report template made (Word reports retired before 1.0)", not store.where("reports", "projectId", pid))
    daily = store.children(pid, "daily-report-template")
    check(f"no classic daily report template: daily reports on the report engine ({len(daily)})", len(daily) == 0)

    r2 = api("POST", f"/assets/{ASSET}/inspections", D_TOKEN, {"name": "Standard (e2e)", "inspectionDate": "2026-11-07", "projectType": "thermal",
                                                                "cameraModel": "Made-up cam", "classDefinition": DEF})
    p2 = r2.json().get("id") if r2.status_code == 201 else None
    if p2: projects.append(p2)
    t2 = store.where("tags", "projectId", p2)
    check(f"a standard definition's classes, by an engineer ({r2.status_code})", r2.status_code == 201 and len(t2) == 1
          and sorted(c["tag"] for c in t2[0]["tags"]) == ["Corrosion", "Crack"] and (store.get(f"projects/{p2}") or {}).get("cameraModel") == "Made-up cam")

    print(" its details")
    u = api("PATCH", f"/inspections/{pid}", D_TOKEN, {"name": "Renamed (e2e)", "projectScope": "<p>Scope</p>", "certificates": True, "domain": "x"})
    p = store.get(f"projects/{pid}") or {}
    check(f"changed by its team ({u.status_code})", u.status_code == 200 and p.get("name") == "Renamed (e2e)" and p.get("projectScope") == "<p>Scope</p>"
          and p.get("certificates") is True and p.get("domain") == ORG and p.get("lastUpdatedBy") == D)
    check("not by the organisation's viewers", api("PATCH", f"/inspections/{pid}", B_TOKEN, {"name": "No"}).status_code == 403)
    check("nothing it doesn't know", api("PATCH", f"/inspections/{pid}", A_TOKEN, {"domain": "x", "people": {}}).status_code == 400)
    check("a name isn't emptied", api("PATCH", f"/inspections/{pid}", A_TOKEN, {"name": "  "}).status_code == 400)

    print(" its team")
    i1 = api("POST", f"/inspections/{pid}/invites", A_TOKEN, {"email": C_MAIL, "role": "editor"})
    acc = api("POST", f"/invitations/{i1.json().get('inviteId')}/accept", C_TOKEN, {})
    time.sleep(6)                                # the API reads people's grants again after a few seconds
    check(f"someone with an account is invited, and joins the team when they accept ({i1.json().get('status')}, {acc.status_code})",
          i1.status_code == 201 and i1.json().get("status") == "invited" and acc.status_code == 200
          and (store.get(f"projects/{pid}") or {}).get("people", {}).get(C, {}).get("role") == "editor")
    i2 = api("POST", f"/inspections/{pid}/invites", A_TOKEN, {"email": NEW_MAIL, "role": "viewer", "readonly": True})
    inv = i2.json().get("inviteId")
    again = api("POST", f"/inspections/{pid}/invites", A_TOKEN, {"email": NEW_MAIL.upper(), "role": "viewer", "readonly": True}).json().get("inviteId")
    pros = store.where("prospective_members", "projectId", pid)
    check(f"others are invited, listed once on the team ({len(pros)})", i2.status_code == 201 and i2.json().get("status") == "invited" and bool(again)
          and len(pros) == 1 and pros[0].get("email") == NEW_MAIL)
    inv = pros[0]["id"] if pros else None        # the Team tab's entry (an invitation behind it: invitations.ts)
    check("not by those who don't manage the team", api("POST", f"/inspections/{pid}/invites", B_TOKEN, {"email": NEW_MAIL, "role": "viewer"}).status_code == 403)
    check("not as its owner", api("POST", f"/inspections/{pid}/invites", A_TOKEN, {"email": NEW_MAIL, "role": "owner"}).status_code == 400)
    got = live(store.base, A_TOKEN, {"type": "inspection", "projectId": pid, "kinds": ["prospective"]}, "prospective", lambda g: len(g) == 1)
    check("its invitations, live", isinstance(got, list) and len(got) == 1 and got[0].get("email") == NEW_MAIL)
    check("an invitation changed", api("PATCH", f"/inspection-invites/{inv}", C_TOKEN, {"role": "reviewer"}).status_code == 200
          and (store.get(f"prospective_members/{inv}") or {}).get("role") == "reviewer")
    check("not by others", api("PATCH", f"/inspection-invites/{inv}", B_TOKEN, {"role": "editor"}).status_code == 403)
    check("and withdrawn", api("DELETE", f"/inspection-invites/{inv}", A_TOKEN).status_code == 200 and store.get(f"prospective_members/{inv}") is None
          and api("DELETE", f"/inspection-invites/{inv}", A_TOKEN).status_code == 404)

    api("PUT", f"/inspections/{pid}/people/{D}", A_TOKEN, {"role": "editor", "dailyReport": True})
    s = api("PUT", f"/inspections/{pid}/people/{D}", A_TOKEN, {"role": "reviewer"})
    dp = (store.get(f"projects/{pid}") or {}).get("people", {}).get(D, {})
    check(f"a role changed, the rest kept ({dp})", s.status_code == 200 and dp.get("role") == "reviewer" and dp.get("dailyReport") is True)
    check("not the owner's", api("PUT", f"/inspections/{pid}/people/{A}", C_TOKEN, {"role": "viewer"}).status_code == 409)
    check("not by others", api("PUT", f"/inspections/{pid}/people/{D}", B_TOKEN, {"role": "editor"}).status_code == 403)
    check("not to someone off the team", api("PUT", f"/inspections/{pid}/people/{B}", A_TOKEN, {"role": "editor"}).status_code == 404)
    check("only its owner hands it over", api("POST", f"/inspections/{pid}/owner", C_TOKEN, {"uid": C}).status_code == 403)
    h = api("POST", f"/inspections/{pid}/owner", A_TOKEN, {"uid": D})
    pp = (store.get(f"projects/{pid}") or {}).get("people", {})
    mails = [r[0] for r in store.db.execute("select data from records where kind = 'mail' and data->'to' ? %s", (D_MAIL,)).fetchall()]
    check(f"handed over, the new owner told ({h.status_code}; {len(mails)} email)", h.status_code == 200 and pp.get(D, {}).get("role") == "owner"
          and pp.get(A, {}).get("role") == "editor" and len(mails) == 1)
    check("someone leaves", api("DELETE", f"/inspections/{pid}/people/{C}", C_TOKEN).status_code == 200
          and C not in (store.get(f"projects/{pid}") or {}).get("people", {}))
    check("not its owner", api("DELETE", f"/inspections/{pid}/people/{D}", A_TOKEN).status_code == 409)

    print(" its documents")
    bad = api("POST", f"/inspections/{pid}/documents", A_TOKEN, {"url": "equipment/x/y.pdf", "fileName": "y.pdf"})
    d1 = api("POST", f"/inspections/{pid}/documents", A_TOKEN, {"url": f"project-documents/{pid}/ab-scope.pdf", "fileName": "scope.pdf", "isCertificate": True})
    docs = store.children(pid, "documents")
    check(f"a document added, only one stored for it ({bad.status_code}, {d1.status_code})", bad.status_code == 400 and d1.status_code == 201
          and len(docs) == 1 and docs[0].get("isCertificate") is True and docs[0].get("documentName") == "scope.pdf")
    got = live(store.base, D_TOKEN, {"type": "inspection", "projectId": pid, "kinds": ["documents"]}, "documents", lambda g: len(g) == 1)
    check("its documents, live" + " with a signed link", isinstance(got, list) and len(got) == 1
          and str(got[0].get("url", "")).startswith("http"))
    check("not by the organisation's viewers", api("POST", f"/inspections/{pid}/documents", B_TOKEN, {"url": f"project-documents/{pid}/x.pdf", "fileName": "x.pdf"}).status_code == 403)
    up = api("POST", "/files/upload", A_TOKEN, {"purpose": "project-document", "projectId": pid, "name": "plan.pdf", "type": "application/pdf", "size": 1000})
    check(f"where to upload one ({up.json().get('path', up.json().get('signed'))})", up.status_code == 200
          and (up.json().get("signed") is False or up.json().get("path", "").startswith(f"project-documents/{pid}/")))
    check("not for a viewer", api("POST", "/files/upload", B_TOKEN, {"purpose": "project-document", "projectId": pid, "name": "p.pdf", "type": "application/pdf", "size": 10}).status_code == 403)
    check("and removed", api("DELETE", f"/inspections/{pid}/documents/{d1.json().get('id')}", A_TOKEN).status_code == 200 and store.children(pid, "documents") == [])
finally:
    off_grants(ORG)
    store.clean(projects, [A_MAIL, B_MAIL, C_MAIL, D_MAIL, NEW_MAIL], DEF)
    for path in made:
        store.remove(path)
for e in people:
    remove_person(e)

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
