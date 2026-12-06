"""Roles and grants through the platform API on Postgres (functions/src/api/identity.ts; platform plan, identity A1–A2;
blueprint section 14): a made-up organisation moved to grants, its default role pack, members granted roles at the
organisation, a site and an inspection; what each may then do, through the API's real checks; no escalation;
ending grants and memberships.

Needs the dev stack's Postgres profile (keycloak, api-pg on :5014). Signs in as the realm's made-up people (direct
grant). Puts the made-up organisation, its sites, inspection, memberships and grants in Postgres; removes them after.

    docker run --rm --network host -v "$PWD/dev/smoke:/smoke:ro" python:3.11-slim bash -c \
      "pip install -q requests 'psycopg[binary]==3.2.3' && python /smoke/identity_api_smoke.py"
"""
import json, time
import psycopg, requests

KC, API = "http://localhost:8180/realms/deepdive", "http://localhost:5014"
PG = "postgresql://deepdive:local-dev-password@localhost:5434/deepdive"
PEOPLE = {   # the realm's made-up people (dev/keycloak/deepdive-realm.json), ids kept from the older sign-in
    "admin": ("tester@example.com", "6xe9MyB81TGS9tHNhrka8941qKy2"),
    "eng": ("engineer@example.com", "2f02x5zQy3TtF3FxBpgtQ77EfzIo"),
    "rev": ("reviewer@example.com", "rW3FsZCMmoLBRURZF00RIwqBcxFJ"),
    "cli": ("client@client.example", "4XMUzLzExLLxpmra3pj0MmtjQOyD"),
    "out": ("outsider@other.example", "vPCdsyIw3Akg1Q2aDggI2XXbOUcU"),
}
RUN = f"id{int(time.time()) % 100000}"
ORG, S1, S2, P1, ST = f"{RUN}.example", f"{RUN}-asset1", f"{RUN}-asset2", f"{RUN}-insp1", f"{RUN}-site"
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}")


tokens = {}
for who, (email, _) in PEOPLE.items():
    r = requests.post(f"{KC}/protocol/openid-connect/token", data={"grant_type": "password", "client_id": "deepdive-app",
                                                                   "username": email, "password": "local-dev-password"}, timeout=30)
    r.raise_for_status()
    tokens[who] = r.json()["access_token"]
uid = {who: u for who, (_, u) in PEOPLE.items()}


def call(who, method, path, body=None, **params):
    r = requests.request(method, f"{API}{path}", headers={"Authorization": f"Bearer {tokens[who]}"}, json=body, params=params, timeout=30)
    try:
        return r.status_code, r.json()
    except ValueError:
        return r.status_code, r.text


def perms(who, **where):
    s, b = call(who, "GET", "/v1/me/permissions", **where)
    return ",".join(b.get("permissions", [])) if s == 200 else f"({s})"


db = psycopg.connect(PG, autocommit=True)
put = lambda kind, id, data: db.execute("insert into records (kind, id, data) values (%s, %s, %s) on conflict (kind, id) do update set data = excluded.data",
                                        (kind, id, json.dumps(data)))
now = time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime(time.time() - 60))
try:
    print("Setting up a made-up organisation on grants, with one administrator (as the first run will: B1)")
    put("organisations", ORG, {"name": f"Grants org {RUN}", "accessModel": "grants", "kind": "enterprise"})
    put("sites", ST, {"name": f"Site {RUN}", "domain": ORG})
    put("assets", S1, {"assetName": f"Asset 1 {RUN}", "domain": ORG, "siteId": ST})
    put("assets", S2, {"assetName": f"Asset 2 {RUN}", "domain": ORG})
    put("projects", P1, {"name": f"Inspection {RUN}", "domain": ORG, "assetId": S1, "people": {uid["out"]: {"role": "owner"}}})
    for who in ("admin", "eng", "rev", "cli"):
        put("memberships", f"{RUN}-m-{who}", {"uid": uid[who], "orgId": ORG, "type": "employee", "status": "active", "start": {"$time": now}})
    put("functional_roles", f"{RUN}-r-admin", {"orgId": ORG, "key": "org-admin", "name": "Organisation Admin", "permissions": ["administer", "manage-access"], "version": 1})
    put("role_grants", f"{RUN}-g-admin", {"uid": uid["admin"], "orgId": ORG, "membershipId": f"{RUN}-m-admin", "roleId": f"{RUN}-r-admin",
                                          "scope": {"kind": "org", "id": ORG}, "start": {"$time": now}})

    time.sleep(6)   # written straight to the database: what the API read about these people before is at most 5 s old
    print("Roles")
    s, b = call("admin", "POST", f"/v1/orgs/{ORG}/roles/pack", {"pack": "generic"})
    check(f"the administrator adds the default pack's other roles ({s} {b})", s == 200 and b.get("added") == 7)
    s, b = call("eng", "POST", f"/v1/orgs/{ORG}/roles/pack", {"pack": "generic"})
    check(f"a member without administer can't ({s})", s == 403)
    s, b = call("eng", "GET", f"/v1/orgs/{ORG}/roles")
    roles = {r["key"]: r["id"] for r in b.get("roles", [])} if s == 200 else {}
    check(f"members see the roles ({len(roles)})", s == 200 and len(roles) == 8)
    s, _ = call("out", "GET", f"/v1/orgs/{ORG}/roles")
    check(f"others don't ({s})", s == 403)

    print("What the administrator may do")
    check(f"administer and manage access, nothing else ({perms('admin', org=ORG)})", perms("admin", org=ORG) == "manage-access,administer")
    s, _ = call("admin", "GET", f"/v1/inspections/{P1}/images")
    check(f"so not even read an inspection (admin is not approver, nor viewer) ({s})", s == 403)

    print("Granting")
    g = lambda who, to, key, kind, id, **x: call(who, "POST", f"/v1/orgs/{ORG}/grants", {"uid": uid[to], "roleId": roles[key], "scope": {"kind": kind, "id": id}, **x})
    s, b = g("admin", "eng", "inspector", "asset", S1)
    check(f"the administrator makes the engineer Inspector on asset 1 ({s})", s == 201)
    eng_grant = b.get("id")
    s, b = g("admin", "admin", "integrity-engineer", "org", ORG)
    check(f"but can't give themselves a role ({s} {b.get('message') if isinstance(b, dict) else ''})", s == 403)
    s, b = g("admin", "out", "viewer", "org", ORG)
    check(f"only members get roles ({s})", s == 409)
    s, b = g("admin", "rev", "accountable-owner", "asset", S1)
    check(f"the reviewer becomes Accountable Owner of asset 1 ({s})", s == 201)
    s, b = g("admin", "rev", "viewer", "asset", "not-ours")
    check(f"a scope outside the organisation is refused ({s})", s == 404)

    print("What they may do")
    check(f"the Inspector, on asset 1: view, contribute, review ({perms('eng', asset=S1)})", perms("eng", asset=S1) == "view,contribute,review")
    check(f"and on its inspection (inherited) ({perms('eng', inspection=P1)})", perms("eng", inspection=P1) == "view,contribute,review")
    check(f"not on asset 2 ({perms('eng', asset=S2)!r})", perms("eng", asset=S2) == "")
    s, _ = call("eng", "GET", f"/v1/inspections/{P1}/images")
    check(f"the API's own checks agree: the Inspector reads the inspection ({s})", s == 200)
    s, _ = call("cli", "GET", f"/v1/inspections/{P1}/images")
    check(f"a member without a grant there doesn't ({s})", s == 403)
    s, _ = call("out", "GET", f"/v1/inspections/{P1}/images")
    check(f"nor does an old team owner once the organisation is on grants ({s})", s == 403)

    print("No escalation")
    s, b = g("eng", "cli", "viewer", "asset", S1)
    check(f"an Inspector manages no access ({s})", s == 403)
    s, b = g("rev", "cli", "inspector", "inspection", P1)
    check(f"the Accountable Owner can't grant what they don't hold (Inspector: contribute) ({s} {b.get('message') if isinstance(b, dict) else ''})", s == 403)
    s, b = g("rev", "cli", "quality-checker", "inspection", P1)
    check(f"but can grant Quality Checker on an inspection of their site ({s})", s == 201)
    s, b = g("rev", "cli", "viewer", "asset", S2)
    check(f"and nothing outside their site ({s})", s == 403)
    check(f"the client member reviews inspection 1 only ({perms('cli', inspection=P1)}; asset 1: {perms('cli', asset=S1)!r})",
          perms("cli", inspection=P1) == "view,review" and perms("cli", asset=S1) == "")

    print("A site")
    s, b = g("admin", "cli", "viewer", "site", ST)
    check(f"a Viewer on the site sees its asset and that asset's inspection, not the asset outside it ({s}; {perms('cli', asset=S1)!r}, {perms('cli', inspection=P1)!r}, {perms('cli', asset=S2)!r})",
          s == 201 and perms("cli", asset=S1) == "view" and perms("cli", inspection=P1) == "view,review" and perms("cli", asset=S2) == "")

    print("Grants listed and ended")
    s, b = call("admin", "GET", f"/v1/orgs/{ORG}/grants")
    check(f"the administrator lists the grants ({len(b.get('grants', [])) if s == 200 else s})", s == 200 and len(b["grants"]) == 5)
    s, _ = call("eng", "GET", f"/v1/orgs/{ORG}/grants")
    check(f"the Inspector can't ({s})", s == 403)
    s, _ = call("rev", "DELETE", f"/v1/grants/{eng_grant}")
    check(f"the Accountable Owner can't end the Inspector's grant (they couldn't give it) ({s})", s == 403)
    s, _ = call("admin", "DELETE", f"/v1/grants/{eng_grant}")
    check(f"the administrator ends it ({s})", s == 200)
    check(f"and the Inspector loses access at once ({perms('eng', asset=S1)!r})", perms("eng", asset=S1) == "")
    s, b = call("admin", "GET", f"/v1/orgs/{ORG}/grants")
    ended = [x for x in b.get("grants", []) if x["id"] == eng_grant]
    check("the ended grant is kept, with its end and who ended it", ended and not ended[0]["current"] and ended[0].get("endedBy") == uid["admin"])
    s, _ = call("admin", "DELETE", f"/v1/grants/{RUN}-g-admin")
    check(f"the last administrator can't give up the role ({s})", s == 409)

    print("A membership that ends")
    db.execute("update records set data = jsonb_set(data, '{end}', %s::jsonb) where kind = 'memberships' and id = %s",
               (json.dumps({"$time": now}), f"{RUN}-m-cli"))
    time.sleep(6)   # the API reads memberships at most 5 s old
    check(f"takes every grant with it ({perms('cli', inspection=P1)!r})", perms("cli", inspection=P1) == "")
finally:
    db.execute("delete from records where kind in ('role_grants', 'functional_roles', 'memberships') and data->>'orgId' = %s", (ORG,))
    db.execute("delete from records where (kind, id) in (('organisations', %s), ('assets', %s), ('assets', %s), ('projects', %s), ('sites', %s))", (ORG, S1, S2, P1, ST))

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
