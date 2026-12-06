"""An organisation's roles through the platform API on Postgres (functions/src/api/identity.ts; platform plan, identity
B3): industry packs (solar, offshore) rename its roles and add those it lacks; its own roles made from the fixed
permissions; every change a new version, the old kept; nobody adds to a role they hold; the Organisation Admin role
keeps what the organisation needs; a role is retired only once nobody holds it; and what changes in a role reaches
the people who hold it.

Needs the dev stack's Postgres profile (keycloak, api-pg). Made-up organisation; removes it.

    docker run --rm --network host -v "$PWD/dev/smoke:/smoke:ro" python:3.11-slim bash -c \
      "pip install -q requests 'psycopg[binary]==3.2.3' && python /smoke/roles_api_smoke.py"
"""
import json, time
import psycopg, requests

KC, API = "http://localhost:8180/realms/deepdive", "http://localhost:5014"
PG = "postgresql://deepdive:local-dev-password@localhost:5434/deepdive"
PEOPLE = {"admin": ("tester@example.com", "6xe9MyB81TGS9tHNhrka8941qKy2"), "eng": ("engineer@example.com", "2f02x5zQy3TtF3FxBpgtQ77EfzIo"),
          "rev": ("reviewer@example.com", "rW3FsZCMmoLBRURZF00RIwqBcxFJ")}
uid = {w: u for w, (_, u) in PEOPLE.items()}
RUN = f"ro{int(time.time()) % 100000}"
ORG, A1 = f"{RUN}.example", f"{RUN}-asset"
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}")


tok = {w: requests.post(f"{KC}/protocol/openid-connect/token", data={"grant_type": "password", "client_id": "deepdive-app", "username": e,
                                                                     "password": "local-dev-password"}, timeout=30).json()["access_token"] for w, (e, _) in PEOPLE.items()}
api = lambda who, method, path, body=None, **q: requests.request(method, f"{API}{path}", json=body, params=q, headers={"Authorization": f"Bearer {tok[who]}"}, timeout=30)
db = psycopg.connect(PG, autocommit=True)
put = lambda kind, id, data: db.execute("insert into records (kind, id, data) values (%s, %s, %s) on conflict (kind, id) do update set data = excluded.data",
                                        (kind, id, json.dumps(data)))
now = {"$time": time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime(time.time() - 60))}
roles = lambda: {r["key"]: r for r in api("admin", "GET", f"/v1/orgs/{ORG}/roles").json().get("roles", [])}
try:
    put("organisations", ORG, {"name": f"Roles org {RUN}", "accessModel": "grants", "kind": "enterprise", "memberIds": [], "roles": {}})
    put("assets", A1, {"assetName": f"Asset {RUN}", "domain": ORG, "ownerOrg": ORG})
    for w in PEOPLE:
        put("memberships", f"{ORG}--{uid[w]}", {"uid": uid[w], "orgId": ORG, "type": "employee", "status": "active", "start": now})
    put("functional_roles", f"{ORG}--org-admin", {"orgId": ORG, "key": "org-admin", "name": "Organisation Admin", "permissions": ["administer", "manage-access"], "version": 1})
    put("role_grants", f"{RUN}-g-admin", {"uid": uid["admin"], "orgId": ORG, "membershipId": f"{ORG}--{uid['admin']}", "roleId": f"{ORG}--org-admin",
                                          "scope": {"kind": "org", "id": ORG}, "start": now})
    time.sleep(6)

    print("Industry packs")
    r = api("admin", "POST", f"/v1/orgs/{ORG}/roles/pack", {"pack": "generic"})
    check(f"the default pack first ({r.json()})", r.status_code == 200 and r.json()["added"] == 7)
    r = api("admin", "POST", f"/v1/orgs/{ORG}/roles/pack", {"pack": "solar"})
    ro = roles()
    check(f"the solar pack renames them ({r.json()})", r.status_code == 200 and r.json()["renamed"] >= 3
          and ro["accountable-owner"]["name"] == "Asset Manager" and ro["integrity-engineer"]["name"] == "Performance Engineer"
          and ro["technician"]["name"] == "O&M Technician" and ro["inspector"]["name"] == "Inspector")
    check("each rename is a new version", ro["accountable-owner"]["version"] == 2)
    r = api("admin", "POST", f"/v1/orgs/{ORG}/roles/pack", {"pack": "offshore"})
    ro = roles()
    check(f"the offshore pack: its names, and the Technical Authority it adds ({r.json()})", r.json()["added"] == 1
          and ro["technical-authority"]["permissions"] == ["view", "review", "approve", "approve-critical"]
          and ro["inspector"]["name"] == "Inspection Engineer" and ro["quality-checker"]["name"] == "Verifier" and ro["technician"]["name"] == "Data Technician")
    perms = api("eng", "GET", f"/v1/orgs/{ORG}/roles").json().get("permissions", {})
    check("what each permission lets people do, in plain words, for the screens", perms.get("contribute", {}).get("label") == "Add and edit data")

    print("Its own roles")
    r = api("admin", "POST", f"/v1/orgs/{ORG}/roles", {"name": "Drone Data Uploader", "permissions": ["view", "contribute"], "description": "Uploads flights"})
    own = r.json().get("id")
    check(f"the administrator makes one ({r.status_code})", r.status_code == 201)
    r = api("admin", "POST", f"/v1/orgs/{ORG}/roles", {"name": "drone data uploader", "permissions": ["view"]})
    check(f"not two of one name ({r.status_code})", r.status_code == 409)
    r = api("admin", "POST", f"/v1/orgs/{ORG}/roles", {"name": "Odd", "permissions": ["fly"]})
    check(f"only the fixed permissions ({r.status_code})", r.status_code == 400)
    r = api("eng", "POST", f"/v1/orgs/{ORG}/roles", {"name": "Mine", "permissions": ["view"]})
    check(f"members don't make roles ({r.status_code})", r.status_code == 403)
    r = api("admin", "POST", f"/v1/orgs/{ORG}/grants", {"uid": uid["eng"], "roleId": own, "scope": {"kind": "asset", "id": A1}})
    check(f"it is granted like any other ({r.status_code})", r.status_code == 201)
    pe = lambda: api("eng", "GET", "/v1/me/permissions", asset=A1).json().get("permissions")
    check(f"its holder may do what it says ({pe()})", pe() == ["view", "contribute"])

    print("Changing a role")
    r = api("admin", "PATCH", f"/v1/roles/{own}", {"permissions": ["view", "contribute", "review"], "why": "they check each other's uploads"})
    check(f"the administrator adds review: version 2 ({r.json()})", r.status_code == 200 and r.json().get("version") == 2)
    time.sleep(6)
    check(f"and its holders can review at once ({pe()})", pe() == ["view", "contribute", "review"])
    v = api("admin", "GET", f"/v1/roles/{own}/versions").json()
    check("the version before is kept, with why it changed", v["versions"][0]["version"] == 1 and v["versions"][0]["snapshot"]["permissions"] == ["view", "contribute"]
          and v["versions"][0]["why"] == "they check each other's uploads")
    admin_role = roles()["org-admin"]["id"]
    r = api("admin", "PATCH", f"/v1/roles/{admin_role}", {"permissions": ["administer", "manage-access", "approve"]})
    check(f"nobody adds to a role they hold (the administrator, to theirs) ({r.status_code})", r.status_code == 403)
    r = api("admin", "PATCH", f"/v1/roles/{admin_role}", {"permissions": ["administer"]})
    check(f"the Organisation Admin role keeps administering and managing access ({r.status_code})", r.status_code == 409)
    r = api("admin", "PATCH", f"/v1/roles/{admin_role}", {"name": "Platform Lead"})
    check(f"but may be renamed ({r.status_code})", r.status_code == 200)

    print("Retiring")
    r = api("admin", "POST", f"/v1/roles/{own}/retire")
    check(f"not while someone holds it ({r.status_code} {r.json().get('message')})", r.status_code == 409)
    g = [x for x in api("admin", "GET", f"/v1/orgs/{ORG}/grants").json()["grants"] if x["roleId"] == own][0]
    api("admin", "DELETE", f"/v1/grants/{g['id']}")
    r = api("admin", "POST", f"/v1/roles/{own}/retire")
    lst = api("admin", "GET", f"/v1/orgs/{ORG}/roles").json()
    check(f"then retired: kept apart, for the record ({r.status_code})", r.status_code == 200 and own not in [x["id"] for x in lst["roles"]]
          and own in [x["id"] for x in lst["retired"]])
    r = api("admin", "POST", f"/v1/roles/{admin_role}/retire")
    check(f"the Organisation Admin role is never retired ({r.status_code})", r.status_code == 409)
finally:
    db.execute("delete from records where id like %s", (f"{RUN}%",))
    db.execute("delete from records where kind in ('role_grants', 'memberships', 'functional_roles', 'role_versions') and data->>'orgId' = %s", (ORG,))

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
