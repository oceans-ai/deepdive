"""The readiness check (functions/src/api/readiness.ts; platform plan, identity B4) through the platform API on
Postgres: a made-up organisation with two sites, read as its grants change: a site without an Accountable Owner, one
inherited from the organisation, one who isn't an employee; signers per site; the second signers counting a vendor's
staff it engages; one administrator; a member without a role; only those who manage access see it.

Needs the dev stack's Postgres profile (keycloak, api-pg). Made-up organisations; removes them.

    docker run --rm --network host -v "$PWD/dev/smoke:/smoke:ro" python:3.11-slim bash -c \
      "pip install -q requests 'psycopg[binary]==3.2.3' && python /smoke/readiness_api_smoke.py"
"""
import json, time
import psycopg, requests

KC, API = "http://localhost:8180/realms/deepdive", "http://localhost:5014"
PG = "postgresql://deepdive:local-dev-password@localhost:5434/deepdive"
PEOPLE = {"admin": ("tester@example.com", "6xe9MyB81TGS9tHNhrka8941qKy2"), "eng": ("engineer@example.com", "2f02x5zQy3TtF3FxBpgtQ77EfzIo"),
          "rev": ("reviewer@example.com", "rW3FsZCMmoLBRURZF00RIwqBcxFJ"), "cli": ("client@client.example", "4XMUzLzExLLxpmra3pj0MmtjQOyD"),
          "out": ("outsider@other.example", "vPCdsyIw3Akg1Q2aDggI2XXbOUcU")}
uid = {w: u for w, (_, u) in PEOPLE.items()}
RUN = f"rd{int(time.time()) % 100000}"
ORG, VEN, S1, S2 = f"{RUN}.example", f"{RUN}-vendor.example", f"{RUN}-site1", f"{RUN}-site2"
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}")


tok = {w: requests.post(f"{KC}/protocol/openid-connect/token", data={"grant_type": "password", "client_id": "deepdive-app", "username": e,
                                                                     "password": "local-dev-password"}, timeout=30).json()["access_token"] for w, (e, _) in PEOPLE.items()}
api = lambda who, method, path, body=None: requests.request(method, f"{API}{path}", json=body, headers={"Authorization": f"Bearer {tok[who]}"}, timeout=60)
db = psycopg.connect(PG, autocommit=True)
put = lambda kind, id, data: db.execute("insert into records (kind, id, data) values (%s, %s, %s) on conflict (kind, id) do update set data = excluded.data",
                                        (kind, id, json.dumps(data)))
now = {"$time": time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime(time.time() - 60))}
R = lambda org, key: f"{org}--{key}"


def role(org, key, name, perms, **x):
    put("functional_roles", R(org, key), {"orgId": org, "key": key, "name": name, "permissions": perms, "version": 1, **x})


def grant(id, who, org, key, kind, sid, membership_org=None, **x):
    put("role_grants", f"{RUN}-{id}", {"uid": uid[who], "orgId": org, "membershipId": f"{membership_org or org}--{uid[who]}", "roleId": R(org, key),
                                       "scope": {"kind": kind, "id": sid}, "start": now, **x})


def read():
    time.sleep(6)   # grants written straight to the database: the API's reads are at most 5 s old
    r = api("admin", "GET", f"/v1/orgs/{ORG}/readiness")
    return r.json() if r.status_code == 200 else {"error": r.status_code, "checks": [], "sites": []}


check_of = lambda rd, id: next((c for c in rd["checks"] if c["id"] == id), {})
site = lambda rd, sid: next((s for s in rd["sites"] if s["siteId"] == sid), {})
try:
    put("organisations", ORG, {"name": f"Readiness org {RUN}", "accessModel": "grants", "kind": "enterprise", "memberIds": [], "roles": {}})
    put("sites", S1, {"name": f"North {RUN}", "domain": ORG, "ownerOrg": ORG})
    put("sites", S2, {"name": f"South {RUN}", "domain": ORG, "ownerOrg": ORG})
    for w, t in (("admin", "employee"), ("eng", "employee"), ("rev", "contractor"), ("cli", "employee")):
        put("memberships", f"{ORG}--{uid[w]}", {"uid": uid[w], "orgId": ORG, "type": t, "status": "active", "start": now})
    role(ORG, "org-admin", "Organisation Admin", ["administer", "manage-access"])
    role(ORG, "accountable-owner", "Asset Manager", ["view", "review", "approve", "manage-access"], accountable=True)
    role(ORG, "integrity-engineer", "Performance Engineer", ["view", "contribute", "review", "approve", "approve-critical"])
    grant("g1", "admin", ORG, "org-admin", "org", ORG)
    grant("g2", "eng", ORG, "accountable-owner", "site", S1)
    grant("g3", "rev", ORG, "integrity-engineer", "org", ORG)

    print("As it stands")
    rd = read()
    check(f"not ready ({[c['id'] for c in rd['checks'] if c['status'] == 'warning']})", rd.get("ready") is False)
    a = check_of(rd, "accountable")
    check(f"South has no Accountable Owner; North has its own ({a.get('label')})", a.get("status") == "warning" and a.get("items") == [f"South {RUN}"]
          and site(rd, S1)["accountable"][0]["uid"] == uid["eng"] and not site(rd, S1)["accountable"][0]["inherited"])
    check(f"signers per site: North 2 (its Asset Manager and the engineer), South 1 ({site(rd, S1).get('signers')}, {site(rd, S2).get('signers')})",
          site(rd, S1).get("signers") == 2 and site(rd, S2).get("signers") == 1)
    check(f"fewer than two people for critical items on both ({check_of(rd, 'second-signers').get('items')})",
          check_of(rd, "second-signers").get("status") == "warning" and len(check_of(rd, "second-signers").get("items", [])) == 2)
    check("only one administrator", check_of(rd, "admins").get("status") == "warning")
    check(f"a member without a role ({check_of(rd, 'roleless').get('items')})", len(check_of(rd, "roleless").get("items", [])) == 1)
    check("qualifications aren't checked yet, and it says so", check_of(rd, "qualifications").get("status") == "info")

    print("Accountability for the whole organisation")
    grant("g4", "rev", ORG, "accountable-owner", "org", ORG)
    rd = read()
    s2 = site(rd, S2)["accountable"]
    check(f"South takes it from the organisation (inherited) ({s2})", len(s2) == 1 and s2[0]["inherited"] and s2[0]["uid"] == uid["rev"])
    check(f"but its holder is a contractor: flagged ({check_of(rd, 'accountable-employee').get('items')})", check_of(rd, "accountable-employee").get("status") == "warning")
    check("and North keeps its own", not site(rd, S1)["accountable"][0]["inherited"] and site(rd, S1)["accountable"][0]["uid"] == uid["eng"])
    grant("g5", "cli", ORG, "accountable-owner", "site", S1)
    rd = read()
    check(f"two at North: flagged ({check_of(rd, 'accountable-one').get('items')})", check_of(rd, "accountable-one").get("items") == [f"North {RUN}"])

    print("A vendor's staff, engaged")
    put("organisations", VEN, {"name": f"Vendor {RUN}", "accessModel": "grants", "kind": "vendor", "memberIds": [], "roles": {}})
    put("memberships", f"{VEN}--{uid['out']}", {"uid": uid["out"], "orgId": VEN, "type": "employee", "status": "active", "start": now})
    role(VEN, "integrity-engineer", "Integrity Engineer", ["view", "contribute", "review", "approve", "approve-critical"])
    grant("g6", "out", VEN, "integrity-engineer", "org", VEN)
    put("engagements", f"{ORG}--{VEN}", {"enterprise": ORG, "vendor": VEN, "scopes": [{"kind": "org", "id": ORG}], "allStaff": True,
                                          "ceiling": ["view", "contribute", "review", "approve", "approve-critical"], "status": "active", "start": now})
    rd = read()
    check(f"count as second signers: two for critical items at both sites now ({site(rd, S1).get('secondSigners')}, {site(rd, S2).get('secondSigners')})",
          check_of(rd, "second-signers").get("status") == "ok")
    check("never as Accountable Owners", all(a["uid"] != uid["out"] for s in rd["sites"] for a in s["accountable"]))

    print("Who sees it")
    r = api("cli", "GET", f"/v1/orgs/{ORG}/readiness")
    check(f"not a member without manage access ({r.status_code})", r.status_code == 403)
finally:
    db.execute("delete from records where id like %s", (f"{RUN}%",))
    db.execute("delete from records where kind in ('role_grants', 'memberships', 'functional_roles') and data->>'orgId' in (%s, %s)", (ORG, VEN))

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
