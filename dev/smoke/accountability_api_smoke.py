"""The Accountable Owner (functions/src/api/accountability.ts; identity C3; blueprint 14.6) through the platform API on
Postgres: one per scope (naming a new one replaces the one before); only the organisation's employees (contractors
where it allows them; vendor staff never, though they can be deputies); the nearest one up decides for an asset;
when one ends without a successor the scope is vacant, falls to the next one up, and they are told with a deadline;
who was accountable when is kept.

Needs the dev stack's Postgres profile (keycloak, api-pg, jobs, mail). Made-up organisations; removes them.

    docker run --rm --network host -v "$PWD/dev/smoke:/smoke:ro" python:3.11-slim bash -c \
      "pip install -q requests 'psycopg[binary]==3.2.3' && python /smoke/accountability_api_smoke.py"
"""
import json, time
import psycopg, requests

KC, API, MAIL = "http://localhost:8180/realms/deepdive", "http://localhost:5014", "http://localhost:8026"
PG = "postgresql://deepdive:local-dev-password@localhost:5434/deepdive"
PEOPLE = {"adm": ("tester@example.com", "6xe9MyB81TGS9tHNhrka8941qKy2"), "emp": ("reviewer@example.com", "rW3FsZCMmoLBRURZF00RIwqBcxFJ"),
          "con": ("client@client.example", "4XMUzLzExLLxpmra3pj0MmtjQOyD"), "ven": ("engineer@example.com", "2f02x5zQy3TtF3FxBpgtQ77EfzIo")}
uid = {w: u for w, (_, u) in PEOPLE.items()}
RUN = f"ac{int(time.time()) % 100000}"
ENT, VEN, S1, A1 = f"{RUN}.example", f"{RUN}-vendor.example", f"{RUN}-site", f"{RUN}-asset"
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}")


tok = {w: requests.post(f"{KC}/protocol/openid-connect/token", data={"grant_type": "password", "client_id": "deepdive-app", "username": e,
                                                                     "password": "local-dev-password"}, timeout=30).json()["access_token"] for w, (e, _) in PEOPLE.items()}
api = lambda who, method, path, body=None, **q: requests.request(method, f"{API}{path}", json=body, params=q, headers={"Authorization": f"Bearer {tok[who]}"}, timeout=60)
perms = lambda who, **q: api(who, "GET", "/v1/me/permissions", **q).json().get("permissions", [])
db = psycopg.connect(PG, autocommit=True)
put = lambda kind, id, data: db.execute("insert into records (kind, id, data) values (%s, %s, %s) on conflict (kind, id) do update set data = excluded.data",
                                        (kind, id, json.dumps(data)))
get = lambda kind, id: (db.execute("select data from records where kind = %s and id = %s", (kind, id)).fetchone() or [None])[0]
now = {"$time": time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime(time.time() - 60))}
saved = {w: get("users", uid[w]) for w in PEOPLE}
for addr in [e for e, _ in PEOPLE.values()]:
    old = requests.get(f"{MAIL}/api/v1/search", params={"query": f"to:{addr}"}, timeout=10).json().get("messages", [])
    if old:
        requests.delete(f"{MAIL}/api/v1/messages", json={"IDs": [m["ID"] for m in old]}, timeout=10)


def mail(addr, subject_has, seconds=20):
    end = time.time() + seconds
    while time.time() < end:
        if any(subject_has.lower() in (m.get("Subject") or "").lower()
               for m in requests.get(f"{MAIL}/api/v1/search", params={"query": f"to:{addr}"}, timeout=10).json().get("messages", [])):
            return True
        time.sleep(1)
    return False


acc = lambda **q: api("adm", "GET", f"/v1/orgs/{ENT}/accountability", **q).json()
at_scope = lambda a, kind, id: [r["uid"] for r in a.get("current", []) if r["scope"] == {"kind": kind, "id": id}]
try:
    for w, name in (("adm", "Made-up Admin"), ("emp", "Made-up Engineer"), ("con", "Made-up Contractor"), ("ven", "Made-up Vendor Inspector")):
        put("users", uid[w], {**(saved[w] or {}), "email": PEOPLE[w][0], "displayName": name})
    put("organisations", ENT, {"name": f"Plant owner {RUN}", "accessModel": "grants", "kind": "enterprise", "memberIds": [], "roles": {}})
    put("organisations", VEN, {"name": f"Vendor {RUN}", "accessModel": "grants", "kind": "vendor", "memberIds": [], "roles": {}})
    for org, rs in ((ENT, {"org-admin": ["administer", "manage-access"], "accountable-owner": ["view", "review", "approve", "manage-access"], "viewer": ["view"]}),
                    (VEN, {"inspector": ["view", "contribute", "review"]})):
        for k, p in rs.items():
            put("functional_roles", f"{org}--{k}", {"orgId": org, "key": k, "name": "Asset Manager" if k == "accountable-owner" else k, "permissions": p, "version": 1,
                                                    **({"accountable": True} if k == "accountable-owner" else {})})
    for w, org, typ, k in (("adm", ENT, "employee", "org-admin"), ("emp", ENT, "employee", "viewer"), ("con", ENT, "contractor", "viewer"), ("ven", VEN, "employee", "inspector")):
        put("memberships", f"{org}--{uid[w]}", {"uid": uid[w], "orgId": org, "type": typ, "status": "active", "start": now})
        put("role_grants", f"{RUN}-{w}", {"uid": uid[w], "orgId": org, "membershipId": f"{org}--{uid[w]}", "roleId": f"{org}--{k}", "scope": {"kind": "org", "id": org}, "start": now})
    put("engagements", f"{ENT}--{VEN}", {"enterprise": ENT, "vendor": VEN, "scopes": [{"kind": "site", "id": S1}], "allStaff": True, "history": "approved_full",
                                          "ceiling": ["view", "contribute", "review"], "status": "active", "start": now})
    put("sites", S1, {"name": f"Solar plant {RUN}", "domain": ENT, "ownerOrg": ENT})
    put("assets", A1, {"assetName": f"Block {RUN}", "domain": ENT, "ownerOrg": ENT, "siteId": S1})
    time.sleep(6)

    print("Naming Accountable Owners")
    a = acc()
    check(f"a site without one is listed ({[s['id'] for s in a.get('sitesWithout', [])]})", any(s["id"] == S1 for s in a.get("sitesWithout", [])))
    r = api("emp", "PUT", f"/v1/orgs/{ENT}/accountability", {"scope": {"kind": "org", "id": ENT}, "uid": uid["emp"]})
    check(f"not by someone who doesn't manage access ({r.status_code})", r.status_code == 403)
    r = api("adm", "PUT", f"/v1/orgs/{ENT}/accountability", {"scope": {"kind": "org", "id": ENT}, "uid": uid["adm"]})
    check(f"the administrator doesn't name themselves ({r.status_code})", r.status_code == 403)
    r = api("adm", "PUT", f"/v1/orgs/{ENT}/accountability", {"scope": {"kind": "org", "id": ENT}, "uid": uid["emp"]})
    time.sleep(6)
    check(f"an employee, for the organisation ({r.status_code}; they may now approve: {'approve' in perms('emp', org=ENT)})", r.status_code == 200 and "approve" in perms("emp", org=ENT))
    check("they are told", mail(PEOPLE["emp"][0], "You are the Accountable Owner"))
    r = api("adm", "PUT", f"/v1/orgs/{ENT}/accountability", {"scope": {"kind": "site", "id": S1}, "uid": uid["con"]})
    check(f"a contractor, refused by default ({r.status_code})", r.status_code == 409)
    r = api("adm", "PUT", f"/v1/orgs/{ENT}/accountability", {"scope": {"kind": "site", "id": S1}, "uid": uid["ven"]})
    check(f"vendor staff, never ({r.status_code})", r.status_code == 409)
    r = api("adm", "PATCH", f"/v1/orgs/{ENT}/accountability-settings", {"contractors": True})
    r2 = api("adm", "PUT", f"/v1/orgs/{ENT}/accountability", {"scope": {"kind": "site", "id": S1}, "uid": uid["con"]})
    check(f"contractors, once the administrator allows them ({r.status_code}, {r2.status_code})", r.status_code == 200 and r2.status_code == 200)
    r = api("adm", "POST", f"/v1/orgs/{ENT}/grants", {"uid": uid["emp"], "roleId": f"{ENT}--accountable-owner", "scope": {"kind": "site", "id": S1}})
    check(f"one per scope: a second through a plain grant is refused ({r.status_code})", r.status_code == 409)
    a = acc()
    check(f"the site's is the contractor, the organisation's the engineer", at_scope(a, "site", S1) == [uid["con"]] and at_scope(a, "org", ENT) == [uid["emp"]])
    time.sleep(1.5)
    t_contractor = time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime())
    time.sleep(1.5)

    print("Deputies")
    site_rec = next(x for x in a["current"] if x["scope"]["id"] == S1)
    r = api("con", "POST", f"/v1/accountability/{site_rec['id']}/deputies", {"uid": uid["ven"]})
    check(f"the Accountable Owner names vendor staff who work on it as a deputy ({r.status_code})", r.status_code == 200)
    r = api("con", "POST", f"/v1/accountability/{site_rec['id']}/deputies", {"uid": "nobody-at-all"})
    check(f"not someone with nothing to do with it ({r.status_code})", r.status_code == 409)

    print("Replacing one")
    r = api("adm", "PUT", f"/v1/orgs/{ENT}/accountability", {"scope": {"kind": "site", "id": S1}, "uid": uid["emp"]})
    a = acc()
    old = next((h for h in a.get("history", []) if h["uid"] == uid["con"] and h["scope"]["id"] == S1), {})
    check(f"the new one replaces the one before ({r.status_code}; ended {old.get('endedBy')}, successor {old.get('successor') == uid['emp']})",
          r.status_code == 200 and at_scope(a, "site", S1) == [uid["emp"]] and old.get("endedBy") == "reassigned" and old.get("successor") == uid["emp"])
    check("the deputies stay with the site", [d["uid"] for d in next(x for x in a["current"] if x["scope"]["id"] == S1)["deputies"]] == [uid["ven"]])
    then = acc(at=t_contractor)
    check(f"who was accountable then is kept ({at_scope(then, 'site', S1)})", at_scope(then, "site", S1) == [uid["con"]])

    print("A vacancy")
    g = next(x for x in api("adm", "GET", f"/v1/orgs/{ENT}/grants").json()["grants"]
             if x["uid"] == uid["emp"] and x["roleId"] == f"{ENT}--accountable-owner" and x["scope"]["id"] == S1 and x["current"])
    r = api("adm", "DELETE", f"/v1/grants/{g['id']}")
    a = acc()
    v = next((x for x in a.get("vacant", []) if x["scope"]["id"] == S1), {})
    check(f"the site is vacant, falling to the organisation's ({r.status_code}; {v.get('fallsTo')}, by {str(v.get('deadline'))[:10]})",
          r.status_code == 200 and v.get("fallsTo") == [uid["emp"]] and v.get("deadline"))
    check("they and the administrator are told", mail(PEOPLE["emp"][0], "No Accountable Owner") and mail(PEOPLE["adm"][0], "No Accountable Owner"))
    r = api("adm", "PUT", f"/v1/orgs/{ENT}/accountability", {"scope": {"kind": "asset", "id": A1}, "uid": uid["con"]})
    a = acc()
    check(f"an asset can have its own; the site stays vacant ({r.status_code})", r.status_code == 200 and at_scope(a, "asset", A1) == [uid["con"]]
          and any(x["scope"]["id"] == S1 for x in a.get("vacant", [])))
    r = api("adm", "PUT", f"/v1/orgs/{ENT}/accountability", {"scope": {"kind": "site", "id": S1}, "uid": uid["con"]})
    check("naming one fills it", not any(x["scope"]["id"] == S1 for x in acc().get("vacant", [])))

    print("Leaving")
    r = api("adm", "DELETE", f"/v1/orgs/{ENT}/members/{uid['con']}")
    a = acc()
    gone = [h for h in a.get("history", []) if h["uid"] == uid["con"] and not h.get("successor")]
    check(f"what they were accountable for ends as deprovisioned and is vacant ({r.status_code}; {sorted(set(h['endedBy'] for h in gone))})",
          r.status_code in (200, 204) and gone and all(h["endedBy"] == "deprovisioned" for h in gone[:2]) and any(x["scope"]["id"] == S1 for x in a.get("vacant", [])))
finally:
    db.execute("delete from records where kind = 'accountability' and data->>'orgId' = %s", (ENT,))
    db.execute("delete from records where id like %s", (f"{RUN}%",))
    db.execute("delete from records where kind in ('role_grants', 'memberships', 'functional_roles', 'engagements') and (data->>'orgId' in (%s, %s) or data->>'enterprise' = %s)",
               (ENT, VEN, ENT))
    for w, d in saved.items():
        if d is None:
            db.execute("delete from records where kind = 'users' and id = %s", (uid[w],))
        else:
            put("users", uid[w], d)

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
