"""The pre-release security fixes (2026-12-03), through the platform API on Postgres:

  - roles: nobody widens a role they hold (more of the organisation to administer, the limit cleared); a limited
    administrator makes roles only for the areas they administer, and never widens one to the whole organisation;
  - service accounts: managing access isn't enough to take over an account stronger than you (a new secret, its scopes);
  - daily reports: the general route changes only who a report is sent to, never its approval or verification code;
  - a sealed inspection: scanning again, judging a data set again and clearing findings off the panels are refused;
  - SCIM: roles that administer the organisation or manage its access are not groups.

Needs the dev stack's Postgres profile (keycloak, api-pg). Made-up organisation; removes it.

    docker run --rm --network host -v "$PWD/dev/smoke:/smoke:ro" python:3.11-slim bash -c \
      "pip install -q requests 'psycopg[binary]==3.2.3' && python /smoke/security_fixes_smoke.py"
"""
import hashlib, json, sys, time
import psycopg, requests

KC, API = "http://localhost:8180/realms/deepdive", "http://localhost:5014"
PG = "postgresql://deepdive:local-dev-password@localhost:5434/deepdive"
PEOPLE = {"admin": ("tester@example.com", "6xe9MyB81TGS9tHNhrka8941qKy2"), "eng": ("engineer@example.com", "2f02x5zQy3TtF3FxBpgtQ77EfzIo")}
uid = {w: u for w, (_, u) in PEOPLE.items()}
RUN = f"sf{int(time.time()) % 100000}"
ORG, A1, P1, P2 = f"{RUN}.example", f"{RUN}-asset", f"{RUN}-p1", f"{RUN}-p2"
SVC, TOKEN = f"{RUN}-svc", f"scim-{RUN}-token"
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}", flush=True)


tok = {w: requests.post(f"{KC}/protocol/openid-connect/token", data={"grant_type": "password", "client_id": "deepdive-app", "username": e,
                                                                     "password": "local-dev-password"}, timeout=30).json()["access_token"] for w, (e, _) in PEOPLE.items()}
api = lambda who, method, path, body=None: requests.request(method, f"{API}{path}", json=body, headers={"Authorization": f"Bearer {tok[who]}"}, timeout=60)
db = psycopg.connect(PG, autocommit=True)
put = lambda kind, id, data: db.execute("insert into records (kind, id, data) values (%s, %s, %s) on conflict (kind, id) do update set data = excluded.data",
                                        (kind, id, json.dumps(data)))
now = {"$time": time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime(time.time() - 60))}


def grant(who, role, gid):
    put("role_grants", f"{RUN}-{gid}", {"uid": uid[who], "orgId": ORG, "membershipId": f"{ORG}--{uid[who]}", "roleId": f"{ORG}--{role}",
                                        "scope": {"kind": "org", "id": ORG}, "start": now})


try:
    put("organisations", ORG, {"name": f"Fixes org {RUN}", "accessModel": "grants", "kind": "enterprise", "memberIds": [], "roles": {},
                               "scim": {"tokenHash": hashlib.sha256(TOKEN.encode()).hexdigest(), "tokenHint": "…"}})
    put("assets", A1, {"assetName": f"Asset {RUN}", "domain": ORG, "ownerOrg": ORG})
    for p, sealed in ((P1, None), (P2, {"revision": 1})):
        put("projects", p, {"name": f"Inspection {p}", "domain": ORG, "assetId": A1, "people": {}, **({"sealed": sealed} if sealed else {})})
    for w in PEOPLE:
        put("memberships", f"{ORG}--{uid[w]}", {"uid": uid[w], "orgId": ORG, "type": "employee", "status": "active", "start": now})
    put("functional_roles", f"{ORG}--org-admin", {"orgId": ORG, "key": "org-admin", "name": "Organisation Admin", "permissions": ["administer", "manage-access"], "version": 1})
    put("functional_roles", f"{ORG}--editor", {"orgId": ORG, "key": "editor", "name": "Editor", "permissions": ["view", "contribute"], "version": 1})
    put("functional_roles", f"{ORG}--access", {"orgId": ORG, "key": "access", "name": "Access manager", "permissions": ["view", "manage-access"], "version": 1})
    grant("admin", "org-admin", "g1"); grant("admin", "editor", "g2"); grant("eng", "editor", "g3"); grant("eng", "access", "g4")
    time.sleep(6)

    print("Roles: no widening")
    r = api("admin", "POST", f"/v1/orgs/{ORG}/roles", {"name": "Roles admin", "permissions": ["view", "administer"], "administerOnly": ["roles"]})
    lim = r.json().get("id")
    check(f"a role administering only roles, made by an Organisation Admin ({r.status_code})", r.status_code == 201)
    r = api("admin", "POST", f"/v1/orgs/{ORG}/grants", {"uid": uid["eng"], "roleId": lim, "scope": {"kind": "org", "id": ORG}})
    check(f"granted to the engineer ({r.status_code})", r.status_code == 201)
    time.sleep(2)
    r = api("eng", "PATCH", f"/v1/roles/{lim}", {"administerOnly": []})
    check(f"its holder can't clear the limit (made a full administrator) ({r.status_code})", r.status_code == 403)
    r = api("eng", "PATCH", f"/v1/roles/{lim}", {"administerOnly": ["roles", "sso"]})
    check(f"nor add an area to it ({r.status_code})", r.status_code == 403)
    r = api("eng", "POST", f"/v1/orgs/{ORG}/roles", {"name": "Org settings", "permissions": ["administer"], "administerOnly": ["organisation"]})
    check(f"a roles administrator can't make a role administering another area ({r.status_code})", r.status_code == 403)
    r = api("eng", "POST", f"/v1/orgs/{ORG}/roles", {"name": "Roles helper", "permissions": ["view", "administer"], "administerOnly": ["roles"]})
    helper = r.json().get("id")
    check(f"but can for their own area ({r.status_code})", r.status_code == 201)
    r = api("eng", "PATCH", f"/v1/roles/{helper}", {"administerOnly": []})
    check(f"and can't widen one they don't hold to the whole organisation ({r.status_code})", r.status_code == 403)
    r = api("admin", "PATCH", f"/v1/roles/{lim}", {"administerOnly": ["roles", "standards"]})
    check(f"an Organisation Admin who doesn't hold it widens it ({r.status_code})", r.status_code == 200)

    print("Service accounts: managing access isn't owning them")
    put("users", f"{RUN}-svc-uid", {"displayName": "Script (service account)", "serviceAccount": {"orgId": ORG, "accountId": SVC}})
    put("service_accounts", SVC, {"orgId": ORG, "name": "Admin script", "clientId": f"svc-{RUN}", "kcClientId": "none", "uid": f"{RUN}-svc-uid",
                                  "roleId": f"{ORG}--org-admin", "scope": {"kind": "org", "id": ORG}, "scopes": ["read:findings"], "revokedAt": None})
    r = api("eng", "POST", f"/v1/service-accounts/{SVC}/secret")
    check(f"an access manager can't take a new secret for an administrator's account ({r.status_code})", r.status_code == 403)
    r = api("eng", "PUT", f"/v1/service-accounts/{SVC}/scopes", {"scopes": None})
    check(f"nor widen its scopes ({r.status_code})", r.status_code == 403)
    r = api("admin", "PUT", f"/v1/service-accounts/{SVC}/scopes", {"scopes": ["read:findings", "read:assets"]})
    check(f"an Organisation Admin can ({r.status_code})", r.status_code == 200)

    print("Daily reports: no approval claimed")
    forged = {"reportNumber": 7, "reportDate": "2026-12-01", "engine": "html", "isApproved": True, "approvedBy": uid["admin"],
              "approveDate": "2026-12-01T10:00:00Z", "verifyCode": "FAKE-CODE", "status": "approved", "notes": "kept"}
    r = api("eng", "POST", f"/v1/inspections/{P1}/daily-reports", forged)
    check(f"no general route to make one (the classic daily reports retired) ({r.status_code})", r.status_code == 404)
    r = api("eng", "POST", f"/v1/inspections/{P1}/daily", {})
    rid = r.json().get("id")
    check(f"made through its form ({r.status_code})", r.status_code == 200 and bool(rid))
    r = api("eng", "PATCH", f"/v1/inspections/{P1}/daily-reports/{rid}", forged)
    d = (db.execute("select data from records where id = %s", (rid,)).fetchone() or [{}])[0]
    check(f"the general route refuses its approval, code and status ({r.status_code})", r.status_code == 409
          and not any(d.get(k) for k in ("isApproved", "approvedBy", "approveDate", "verifyCode")))
    r = api("eng", "PATCH", f"/v1/inspections/{P1}/daily-reports/{rid}", {"non_member_emails": ["someone@example.com"]})
    check(f"but takes who it is sent to ({r.status_code})", r.status_code == 200)

    print("A sealed inspection: no changes across its findings")
    r = api("admin", "POST", f"/v1/inspections/{P2}/rescan", {})
    check(f"scanning again refused ({r.status_code})", r.status_code == 409)
    r = api("admin", "POST", f"/v1/inspections/{P2}/rejudge", {"dataSetPath": f"projects/{P2}/folders/x", "use": "profile", "apply": True})
    check(f"judging a data set again refused ({r.status_code})", r.status_code == 409)
    r = api("admin", "DELETE", f"/v1/inspections/{P2}/off-panel-findings")
    check(f"clearing findings off the panels refused ({r.status_code})", r.status_code == 409)
    r = api("admin", "DELETE", f"/v1/inspections/{P1}/off-panel-findings")
    check(f"an open inspection: allowed ({r.status_code})", r.status_code == 200)

    print("SCIM: no administrator roles as groups")
    r = requests.get(f"{API}/scim/v2/{ORG}/Groups", headers={"Authorization": f"Bearer {TOKEN}"}, timeout=30)
    names = sorted(g["displayName"] for g in r.json().get("Resources", []))
    check(f"its groups: neither the Organisation Admin, the access manager nor a role that administers ({names})",
          r.status_code == 200 and "Editor" in names and not {"Organisation Admin", "Access manager", "Roles admin", "Roles helper"} & set(names))
finally:
    for kind in ("role_grants", "functional_roles", "role_versions", "memberships", "service_accounts", "users"):
        db.execute("delete from records where kind = %s and (data->>'orgId' = %s or id like %s)", (kind, ORG, f"{RUN}%"))
    db.execute("delete from records where data->>'projectId' in (%s, %s)", (P1, P2))
    for kind, id in (("projects", P1), ("projects", P2), ("assets", A1), ("organisations", ORG)):
        db.execute("delete from records where kind = %s and id = %s", (kind, id))

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
sys.exit(0 if all(results) else 1)
