"""The signed-in person's records, people's profiles, notifications, clients, sites and organisation settings through
the platform API (functions/src/api/account.ts and the live topics mine/user, mine/notifications, global/domainControl)
on the new stack (Postgres, Keycloak). Made-up accounts and records; removed after.

    docker run --rm --network host -v "$PWD/dev/smoke:/smoke:ro" python:3.12-slim bash -c \
      "pip install -q requests websocket-client==1.8.0 'psycopg[binary]==3.2.3' && python /smoke/account_api_smoke.py"
"""
import json, time
import requests
import websocket
from stack import API, Records, ensure_person, remove_person, sign_in, off_grants, on_grants

RUN = f"acct{int(time.time()) % 100000}"
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}")


def account(name):
    email = f"{RUN}-{name}@made-up.example"
    uid = ensure_person(email)
    return sign_in(email, "made-up-pass-1"), uid, email


class Postgres(Records):
    name = "on Postgres"
    base = API

    def remove(self, kind, id):
        self.delete(kind, id)


def live(base, token, topic, kind, want, wait=15):
    """The first set of a topic that satisfies want (or the last one seen)."""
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
    made = [("organisations", ORG), ("users", A), ("users", B), ("users", C), ("3D_notification", f"{RUN}-n1"),
            ("3D_notification", f"{RUN}-n2"), ("domain_control", ORG)]
    api = lambda method, path, token, body=None: requests.request(method, f"{store.base}{path}", json=body, headers={"Authorization": f"Bearer {token}"})
    try:
        store.put("organisations", ORG, {"name": "Account (e2e)", "roles": {A: "owner", B: "viewer"}, "memberIds": [A, B]})
        store.put("users", A, {"email": A_MAIL, "displayName": "Made-up Owner", "domain": ORG})
        store.put("users", B, {"email": B_MAIL, "displayName": "Made-up Viewer", "domain": ORG, "idToken": "an-old-token"})
        store.put("users", C, {"email": C_MAIL, "displayName": "Made-up Outsider"})
        store.put("3D_notification", f"{RUN}-n1", {"userId": A, "deleted": False, "isRead": False, "message": "made up"})
        store.put("3D_notification", f"{RUN}-n2", {"userId": B, "deleted": False, "isRead": False, "message": "made up"})
        store.put("domain_control", ORG, {"assets": 5, "storage": 100})

        r = api("PATCH", "/me", A_TOKEN, {"displayName": "Owner Renamed", "profileCheckedAt": {"$time": "2026-11-01T10:00:00.000Z"}})
        me = store.get("users", A) or {}
        on_grants(ORG)                               # every organisation is on roles and grants (migration 0006)
        check(f"a person changes their own profile ({r.status_code}; a time kept as a time: {me.get('profileCheckedAt')})",
              r.status_code == 200 and me.get("displayName") == "Owner Renamed" and str((me.get("profileCheckedAt") or {}).get("$time", "")).startswith("2026-11-01T10:00:00"))
        check(f"but not their organisation ({api('PATCH', '/me', A_TOKEN, {'domain': 'elsewhere.example'}).status_code})",
              api("PATCH", "/me", A_TOKEN, {"domain": "elsewhere.example"}).status_code == 403 and (store.get("users", A) or {}).get("domain") == ORG)
        check("nor undo being an external user", api("PATCH", "/me", A_TOKEN, {"isExternalUser": False}).status_code == 403
              and api("PATCH", "/me", A_TOKEN, {"isExternalUser": True}).status_code == 200)
        for body in ({"industry": "Wind", "op": "add"}, {"industry": "Solar", "op": "add"}, {"industry": "Solar", "op": "add"}, {"industry": "Wind", "op": "remove"}):
            api("POST", "/me/industries", A_TOKEN, body)
        check(f"industries added and removed ({(store.get('users', A) or {}).get('industries')})", (store.get("users", A) or {}).get("industries") == ["Solar"])

        p = api("GET", f"/people/{B}", A_TOKEN)
        check(f"someone of their organisation reads a profile, without its sign-in token ({p.status_code})",
              p.status_code == 200 and p.json().get("email") == B_MAIL and "idToken" not in p.json())
        p = api("GET", f"/people/{B}", C_TOKEN)
        check(f"someone outside it reads the name only (security review T7: {sorted(p.json())})", p.status_code == 200 and set(p.json()) <= {"id", "displayName"})
        ps = api("POST", "/people", A_TOKEN, {"ids": [A, B, f"{RUN}-nobody"]})
        check(f"several at once ({ps.status_code}, {len(ps.json().get('people', []))})", ps.status_code == 200 and {x["id"] for x in ps.json()["people"]} == {A, B})
        check("no one signed in reads none", requests.get(f"{store.base}/people/{B}").status_code == 401)

        check(f"someone else's notification can't be touched ({api('POST', f'/notifications/{RUN}-n2/read', A_TOKEN).status_code})",
              api("POST", f"/notifications/{RUN}-n2/read", A_TOKEN).status_code == 404 and not (store.get("3D_notification", f"{RUN}-n2") or {}).get("isRead"))
        seen = live(store.base, A_TOKEN, {"type": "mine", "kind": "notifications"}, "notifications", lambda s: any(n["id"] == f"{RUN}-n1" for n in s))
        check(f"a person's notifications come live, theirs only ({[n.get('id') for n in seen or []] if isinstance(seen, list) else seen})",
              isinstance(seen, list) and [n["id"] for n in seen] == [f"{RUN}-n1"])
        api("POST", f"/notifications/{RUN}-n1/read", A_TOKEN)
        check("their own read", (store.get("3D_notification", f"{RUN}-n1") or {}).get("isRead") is True)
        api("DELETE", f"/notifications/{RUN}-n1", A_TOKEN)
        check("and removed", (store.get("3D_notification", f"{RUN}-n1") or {}).get("deleted") is True)

        mine = live(store.base, A_TOKEN, {"type": "mine", "kind": "user"}, "user", lambda s: bool(s))
        check(f"their own profile comes live ({(mine or [{}])[0].get('displayName') if isinstance(mine, list) else mine})",
              isinstance(mine, list) and mine[0].get("displayName") == "Owner Renamed")
        quota = live(store.base, C_TOKEN, {"type": "global", "kind": "domainControl", "id": ORG}, "domainControl", lambda s: bool(s))
        check("an organisation's allowance (as the rules: anyone signed in)", isinstance(quota, list) and quota and quota[0].get("assets") == 5)

        cl = api("POST", "/clients", A_TOKEN, {"companyName": "Client (e2e)", "city": "Made-up City"})
        cid = cl.json().get("id")
        if cid: made.append(("assets-company", cid))
        crec = store.get("assets-company", cid) if cid else {}
        check(f"an editor adds a client to their organisation ({cl.status_code}, {(crec or {}).get('domain')})",
              cl.status_code == 201 and crec.get("domain") == ORG and crec.get("users") == [A] and crec.get("city") == "Made-up City")
        check(f"a viewer can't ({api('POST', '/clients', B_TOKEN, {'companyName': 'X'}).status_code})", api("POST", "/clients", B_TOKEN, {"companyName": "X"}).status_code == 403)
        check(f"nor change it ({api('PATCH', f'/clients/{cid}', C_TOKEN, {'companyName': 'Y'}).status_code})", api("PATCH", f"/clients/{cid}", C_TOKEN, {"companyName": "Y"}).status_code == 403)
        api("PATCH", f"/clients/{cid}", A_TOKEN, {"companyName": "Client Renamed", "domain": "elsewhere.example"})
        crec = store.get("assets-company", cid) or {}
        check("its editor changes it, not its organisation", crec.get("companyName") == "Client Renamed" and crec.get("domain") == ORG)

        st = api("POST", "/sites", A_TOKEN, {"name": "Site (e2e)", "clientId": cid, "latitude": "1.5", "longitude": 103.8})
        sid = st.json().get("id")
        if sid: made.append(("sites", sid))
        srec = store.get("sites", sid) if sid else {}
        check(f"a site added ({st.status_code}; {(srec or {}).get('latitude')})", st.status_code == 201 and srec.get("clientId") == cid and srec.get("latitude") == 1.5 and srec.get("domain") == ORG)
        check("a viewer can't change it", api("PATCH", f"/sites/{sid}", B_TOKEN, {"name": "Z"}).status_code == 403)
        own = api("POST", "/sites", C_TOKEN, {"name": "Own site (e2e)"})
        oid = own.json().get("id")
        if oid: made.append(("sites", oid))
        check(f"someone in no organisation makes none: work is kept in an organisation ({own.status_code})", own.status_code == 409)

        check(f"a viewer can't change the organisation ({api('PATCH', f'/orgs/{ORG}', B_TOKEN, {'industryPresets': ['wind']}).status_code})",
              api("PATCH", f"/orgs/{ORG}", B_TOKEN, {"industryPresets": ["wind"]}).status_code == 403)
        check("nor anyone its roles", api("PATCH", f"/orgs/{ORG}", A_TOKEN, {"roles": {C: "owner"}}).status_code == 400)
        r = api("PATCH", f"/orgs/{ORG}", A_TOKEN, {"industryPresets": ["wind", "solar"], "standardsReviewers": [B]})
        org = store.get("organisations", ORG) or {}
        check(f"its owner changes its settings ({r.status_code})", r.status_code == 200 and org.get("industryPresets") == ["wind", "solar"]
              and org.get("standardsReviewers") == [B] and org.get("roles", {}).get(A) == "owner")

        up = api("POST", "/files/upload", A_TOKEN, {"purpose": "profile-picture", "name": "me.jpg", "type": "image/jpeg", "size": 1000})
        check(f"a profile photo may be stored ({up.status_code}, {up.json().get('path')})",
              up.status_code == 200 and up.json().get("path", "").startswith("profile/"))
        check("but not a big one", api("POST", "/files/upload", A_TOKEN, {"purpose": "profile-picture", "name": "me.jpg", "type": "image/jpeg", "size": 50 * 1024 * 1024}).status_code == 400)
    finally:
        off_grants(ORG)
        for kind, id in made:
            store.remove(kind, id)
        # the organisation made for the client it added (managed by this one), with its roles, grants and engagement:
        # left behind, each run added a client organisation whose provider is gone (editions_smoke counts them)
        for (oid,) in store.db.execute("select id from records where kind = 'organisations' and data->>'managedBy' = %s", (ORG,)).fetchall():
            store.db.execute("delete from records where kind <> 'organisations' and (data->>'orgId' = %s or data->>'enterprise' = %s)", (oid, oid))
            store.remove("organisations", oid)
for e in (A_MAIL, B_MAIL, C_MAIL):
    remove_person(e)

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
