"""Provisioning (functions/src/api/scim.ts; identity D2) through the platform API on Postgres, as Microsoft Entra ID and
Okta call it: an administrator makes the organisation's SCIM token (only its hash kept); without it, or with another,
nothing is answered. Users: someone with an account becomes a member at once (an employee, no role), found by filter,
not twice; someone new is sent Keycloak's set-up email (no company sign-in here); a group (a role; never the Accountable
Owner role) gives its role across the organisation; active=false is an unplanned exit, active=true brings them back with
only their groups' roles; DELETE ends the membership, never the person.

Needs the dev stack's Postgres profile (keycloak, api-pg, jobs, mail). Made-up organisation and people; removes them.

    docker run --rm --network host -v "$PWD/dev/smoke:/smoke:ro" python:3.11-slim bash -c \
      "pip install -q requests 'psycopg[binary]==3.2.3' && python /smoke/scim_api_smoke.py"
"""
import json, time
import psycopg, requests

KC, API, MAIL = "http://localhost:8180", "http://localhost:5014", "http://localhost:8026"
PG = "postgresql://deepdive:local-dev-password@localhost:5434/deepdive"
ADM = ("tester@example.com", "6xe9MyB81TGS9tHNhrka8941qKy2")
EMP = ("reviewer@example.com", "rW3FsZCMmoLBRURZF00RIwqBcxFJ")
OTHER = ("client@client.example", "4XMUzLzExLLxpmra3pj0MmtjQOyD")
RUN = f"sc{int(time.time()) % 100000}"
ORG = f"{RUN}.example"
NEW = f"newcomer-{RUN}@example.com"
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}")


tok = {w: requests.post(f"{KC}/realms/deepdive/protocol/openid-connect/token", data={"grant_type": "password", "client_id": "deepdive-app", "username": e,
                                                                                     "password": "local-dev-password"}, timeout=30).json()["access_token"]
       for w, e in (("adm", ADM[0]), ("other", OTHER[0]))}
api = lambda who, method, path, body=None: requests.request(method, f"{API}{path}", json=body, headers={"Authorization": f"Bearer {tok[who]}"}, timeout=60)
SCIM = f"{API}/scim/v2/{ORG}"
secret = {"t": ""}
scim = lambda method, path, body=None, token=None, **q: requests.request(method, f"{SCIM}{path}", params=q, data=json.dumps(body) if body is not None else None, timeout=60,
                                                                       headers={"Authorization": f"Bearer {token if token is not None else secret['t']}", "Content-Type": "application/scim+json"})
db = psycopg.connect(PG, autocommit=True)
put = lambda kind, id, data: db.execute("insert into records (kind, id, data) values (%s, %s, %s) on conflict (kind, id) do update set data = excluded.data",
                                        (kind, id, json.dumps(data)))
get = lambda kind, id: (db.execute("select data from records where kind = %s and id = %s", (kind, id)).fetchone() or [None])[0]
now = {"$time": time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime(time.time() - 60))}
KA = f"{KC}/admin/realms/deepdive"
kc = lambda: {"Authorization": "Bearer " + requests.post(f"{KC}/realms/master/protocol/openid-connect/token", data={
    "grant_type": "password", "client_id": "admin-cli", "username": "admin", "password": "local-dev-admin"}, timeout=30).json()["access_token"]}
saved = {u: get("users", u) for _, u in (ADM, EMP, OTHER)}
PATCH = "urn:ietf:params:scim:api:messages:2.0:PatchOp"


def live_grants(uid):
    return [r[0] for r in db.execute("select data from records where kind = 'role_grants' and data->>'orgId' = %s and data->>'uid' = %s", (ORG, uid)).fetchall()
            if not r[0].get("end")]


def mail(addr, subject_has, seconds=20):
    end = time.time() + seconds
    while time.time() < end:
        if any(subject_has.lower() in (m.get("Subject") or "").lower()
               for m in requests.get(f"{MAIL}/api/v1/search", params={"query": f"to:{addr}"}, timeout=10).json().get("messages", [])):
            return True
        time.sleep(1)
    return False


try:
    put("users", ADM[1], {**(saved[ADM[1]] or {}), "email": ADM[0], "displayName": "Made-up Admin"})
    put("users", EMP[1], {**(saved[EMP[1]] or {}), "email": EMP[0], "displayName": "Made-up Engineer"})
    put("organisations", ORG, {"name": f"Plant owner {RUN}", "accessModel": "grants", "kind": "enterprise", "memberIds": [ADM[1]], "roles": {ADM[1]: "admin"},
                               # its people's domain, proved: SCIM joins existing accounts only there (security review T8)
                               "sso": {"domains": [{"name": "example.com", "verified": True, "by": "operator"}]}})
    for k, p in {"org-admin": ["administer", "manage-access", "view"], "engineer": ["view", "contribute", "review"], "viewer": ["view"],
                 "accountable-owner": ["view", "review", "approve", "manage-access"]}.items():
        put("functional_roles", f"{ORG}--{k}", {"orgId": ORG, "key": k, "name": k.replace("-", " ").title(), "permissions": p, "version": 1,
                                                **({"accountable": True} if k == "accountable-owner" else {})})
    put("memberships", f"{ORG}--{ADM[1]}", {"uid": ADM[1], "orgId": ORG, "type": "employee", "status": "active", "start": now})
    put("role_grants", f"{RUN}-adm", {"uid": ADM[1], "orgId": ORG, "membershipId": f"{ORG}--{ADM[1]}", "roleId": f"{ORG}--org-admin", "scope": {"kind": "org", "id": ORG}, "start": now})
    time.sleep(6)

    print("The token")
    check("no token: refused", scim("GET", "/Users", token="").status_code == 401)
    check("someone else can't see the settings", api("other", "GET", f"/v1/orgs/{ORG}/scim").status_code in (403, 404))
    s = api("adm", "GET", f"/v1/orgs/{ORG}/scim").json()
    check(f"off at first, with its address ({s.get('on')}, {s.get('baseUrl')})", s.get("on") is False and str(s.get("baseUrl", "")).endswith(f"/scim/v2/{ORG}"))
    r = api("adm", "POST", f"/v1/orgs/{ORG}/scim/token")
    secret["t"] = r.json().get("token", "")
    check(f"the administrator makes one, shown once ({r.status_code}, …{secret['t'][-4:]})", r.status_code == 200 and secret["t"].startswith("ddscim_"))
    check("only its hash is kept", secret["t"] not in json.dumps(get("organisations", ORG)) and get("organisations", ORG)["scim"]["tokenHash"])
    check("another token: refused", scim("GET", "/Users", token="ddscim_madeup").status_code == 401)
    c = scim("GET", "/ServiceProviderConfig")
    check(f"the service provider's configuration (patch {c.json().get('patch')})", c.status_code == 200 and c.json()["patch"]["supported"] is True
          and c.headers.get("content-type", "").startswith("application/scim+json"))
    g = scim("GET", "/Groups").json()
    names = sorted(x["displayName"] for x in g.get("Resources", []))
    check(f"groups are its roles, not the Accountable Owner role ({names})", "Engineer" in names and "Viewer" in names and "Accountable Owner" not in names)
    engineer = next(x["id"] for x in g["Resources"] if x["displayName"] == "Engineer")
    check("roles aren't made here", scim("POST", "/Groups", {"schemas": ["urn:ietf:params:scim:schemas:core:2.0:Group"], "displayName": "X"}).status_code == 403)

    print("Someone with an account")
    body = {"schemas": ["urn:ietf:params:scim:schemas:core:2.0:User"], "userName": EMP[0], "externalId": f"made-up-{RUN}",
            "name": {"givenName": "Made-up", "familyName": "Engineer"}, "emails": [{"value": EMP[0], "type": "work", "primary": True}], "active": True}
    r = scim("POST", "/Users", body)
    check(f"provisioned ({r.status_code} {r.text[:100] if r.status_code != 201 else ''})", r.status_code == 201 and r.json().get("active") is True)
    sid = r.json().get("id")
    m = get("memberships", f"{ORG}--{EMP[1]}") or {}
    check(f"a member at once: an employee, from provisioning ({m.get('type')}, {m.get('source')}, {m.get('status')})",
          m.get("type") == "employee" and m.get("source") == "scim" and m.get("status") == "active")
    other = scim("POST", "/Users", {"schemas": ["urn:ietf:params:scim:schemas:core:2.0:User"], "userName": "client@client.example",
                                    "emails": [{"value": "client@client.example", "primary": True}], "active": True})
    om = get("memberships", f"{ORG}--4XMUzLzExLLxpmra3pj0MmtjQOyD")   # gitleaks:allow (demo id)
    check(f"someone else's account (another domain): not joined, waiting for an invitation ({other.status_code}, {bool(om)})", other.status_code == 201 and not om)
    if other.status_code == 201:
        scim("DELETE", f"/Users/{other.json().get('id')}")
    check("with no role yet", live_grants(EMP[1]) == [])
    f = scim("GET", "/Users", filter=f'userName eq "{EMP[0]}"').json()
    check(f"found by filter ({f.get('totalResults')})", f.get("totalResults") == 1 and f["Resources"][0]["id"] == sid)
    check("not twice", scim("POST", "/Users", body).status_code == 409)
    check("an unknown filter is refused", scim("GET", "/Users", filter='userName sw "x"').status_code == 400)

    print("Groups")
    r = scim("PATCH", f"/Groups/{engineer}", {"schemas": [PATCH], "Operations": [{"op": "add", "path": "members", "value": [{"value": sid}]}]})
    check(f"added to the Engineer group ({r.status_code})", r.status_code == 200 and any(x["value"] == sid for x in r.json().get("members", [])))
    gs = live_grants(EMP[1])
    check(f"they hold Engineer across the organisation ({[(x['roleId'], x['scope']['kind'], x.get('via')) for x in gs]})",
          len(gs) == 1 and gs[0]["roleId"] == engineer and gs[0]["scope"] == {"kind": "org", "id": ORG} and gs[0].get("via") == "scim")
    u = scim("GET", f"/Users/{sid}").json()
    check("their user lists the group", any(x["value"] == engineer for x in u.get("groups", [])))

    print("Leaving and coming back")
    r = scim("PATCH", f"/Users/{sid}", {"schemas": [PATCH], "Operations": [{"op": "Replace", "path": "active", "value": "False"}]})
    check(f"deactivated (as Entra ID sends it) ({r.status_code})", r.status_code == 200 and r.json().get("active") is False)
    m = get("memberships", f"{ORG}--{EMP[1]}")
    check(f"their membership ended at once ({m.get('status')})", m.get("status") == "ended")
    r = scim("PATCH", f"/Users/{sid}", {"schemas": [PATCH], "Operations": [{"op": "replace", "value": {"active": True}}]})
    m = get("memberships", f"{ORG}--{EMP[1]}")
    gs = live_grants(EMP[1])
    check(f"reactivated (as Okta sends it): a member again, with only their group's role ({m.get('status')}, {len(gs)})",
          r.status_code == 200 and m.get("status") == "active" and len(gs) == 1 and gs[0]["roleId"] == engineer)
    r = scim("PATCH", f"/Groups/{engineer}", {"schemas": [PATCH], "Operations": [{"op": "remove", "path": f'members[value eq "{sid}"]'}]})
    check("out of the group: the role ends", r.status_code == 200 and live_grants(EMP[1]) == [])

    print("Someone new (no company sign-in here)")
    r = scim("POST", "/Users", {"schemas": ["urn:ietf:params:scim:schemas:core:2.0:User"], "userName": NEW, "emails": [{"value": NEW, "primary": True}],
                                "name": {"givenName": "Made-up", "familyName": "Newcomer"}, "active": True})
    check(f"provisioned ({r.status_code})", r.status_code == 201)
    nid = r.json().get("id")
    rec = get("scim_users", nid) or {}
    check("an account was made for them", bool(rec.get("uid")))
    check("and they are a member", (get("memberships", f"{ORG}--{rec.get('uid')}") or {}).get("status") == "active")
    check("Keycloak emails them to set it up", mail(NEW, ""))

    print("Deleting")
    r = scim("DELETE", f"/Users/{sid}")
    check(f"deleted ({r.status_code})", r.status_code == 204)
    check("their membership ended", get("memberships", f"{ORG}--{EMP[1]}").get("status") == "ended")
    check("gone for SCIM", scim("GET", f"/Users/{sid}").status_code == 404)
    check("the person isn't deleted", get("users", EMP[1]) is not None)

    print("Turning it off")
    api("adm", "DELETE", f"/v1/orgs/{ORG}/scim")
    check("the old token stops working", scim("GET", "/Users").status_code == 401)
finally:
    h = kc()
    for u in requests.get(f"{KA}/users", params={"email": NEW, "exact": "true"}, headers=h, timeout=30).json():
        requests.delete(f"{KA}/users/{u['id']}", headers=h, timeout=30)
        db.execute("delete from records where kind = 'users' and id = %s", (u["id"],))
    db.execute("delete from records where id like %s or id like %s or (kind in ('memberships', 'role_grants', 'functional_roles', 'accountability', 'scim_users') and data->>'orgId' = %s)",
               (f"{RUN}%", f"{ORG}%", ORG))
    for u, d in saved.items():
        if d is not None:
            put("users", u, d)
    print(f"\n{sum(results)}/{len(results)} passed")
    raise SystemExit(0 if all(results) else 1)
