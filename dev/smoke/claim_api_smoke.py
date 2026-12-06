"""Claiming a managed enterprise (functions/src/api/claim.ts; platform plan, identity C2) through the platform API on
Postgres: a vendor's client set up as a managed enterprise (as the move makes them); the vendor's administrator,
acting for it, invites the client's administrator; once they've accepted, only they (not the vendor) take it over;
the vendor's administrators stop acting for it and are told; the vendor keeps its engagement, which the enterprise
can now end.

Needs the dev stack's Postgres profile (keycloak, api-pg, jobs, mail). Made-up organisations; removes them.

    docker run --rm --network host -v "$PWD/dev/smoke:/smoke:ro" python:3.11-slim bash -c \
      "pip install -q requests 'psycopg[binary]==3.2.3' && python /smoke/claim_api_smoke.py"
"""
import json, re, time
import psycopg, requests

KC, API, MAIL = "http://localhost:8180/realms/deepdive", "http://localhost:5014", "http://localhost:8026"
PG = "postgresql://deepdive:local-dev-password@localhost:5434/deepdive"
PEOPLE = {"ven": ("engineer@example.com", "2f02x5zQy3TtF3FxBpgtQ77EfzIo"), "staff": ("reviewer@example.com", "rW3FsZCMmoLBRURZF00RIwqBcxFJ"),
          "cli": ("client@client.example", "4XMUzLzExLLxpmra3pj0MmtjQOyD")}
uid = {w: u for w, (_, u) in PEOPLE.items()}
RUN = f"cl{int(time.time()) % 100000}"
VEN, ENT, A1 = f"{RUN}-inspect.example", f"{RUN}-client", f"{RUN}-asset"
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}")


tok = {w: requests.post(f"{KC}/protocol/openid-connect/token", data={"grant_type": "password", "client_id": "deepdive-app", "username": e,
                                                                     "password": "local-dev-password"}, timeout=30).json()["access_token"] for w, (e, _) in PEOPLE.items()}
api = lambda who, method, path, body=None, **q: requests.request(method, f"{API}{path}", json=body, params=q, headers={"Authorization": f"Bearer {tok[who]}"}, timeout=60)
perms = lambda who, **q: ",".join(api(who, "GET", "/v1/me/permissions", **q).json().get("permissions", []))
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


def mail(addr, subject_has, seconds=30):
    end = time.time() + seconds
    while time.time() < end:
        found = [m for m in requests.get(f"{MAIL}/api/v1/search", params={"query": f"to:{addr}"}, timeout=10).json().get("messages", [])
                 if subject_has.lower() in (m.get("Subject") or "").lower()]
        if found:
            return requests.get(f"{MAIL}/api/v1/message/{found[0]['ID']}", timeout=10).json()
        time.sleep(1)
    return None


try:
    put("users", uid["ven"], {**(saved["ven"] or {}), "email": PEOPLE["ven"][0], "displayName": "Made-up Vendor Admin"})
    # the vendor, its administrator and an inspector; its client as the move leaves it (managed, an all-staff engagement)
    put("organisations", VEN, {"name": f"Inspection firm {RUN}", "accessModel": "grants", "kind": "vendor", "memberIds": [], "roles": {}})
    put("organisations", ENT, {"name": f"Client {RUN}", "accessModel": "grants", "kind": "enterprise", "managedBy": VEN, "memberIds": [], "roles": {}})
    for org in (VEN, ENT):
        for k, p in (("org-admin", ["administer", "manage-access"]), ("inspector", ["view", "contribute", "review"])):
            put("functional_roles", f"{org}--{k}", {"orgId": org, "key": k, "name": k, "permissions": p, "version": 1})
    for w, k in (("ven", "org-admin"), ("staff", "inspector")):
        put("memberships", f"{VEN}--{uid[w]}", {"uid": uid[w], "orgId": VEN, "type": "employee", "status": "active", "start": now})
        put("role_grants", f"{RUN}-{w}", {"uid": uid[w], "orgId": VEN, "membershipId": f"{VEN}--{uid[w]}", "roleId": f"{VEN}--{k}", "scope": {"kind": "org", "id": VEN}, "start": now})
    put("engagements", f"{ENT}--{VEN}", {"enterprise": ENT, "vendor": VEN, "scopes": [{"kind": "org", "id": ENT}], "allStaff": True, "history": "approved_full",
                                          "ceiling": ["view", "contribute", "review", "approve", "manage-access"], "status": "active", "start": now})
    put("assets", A1, {"assetName": "Client's asset", "domain": VEN, "ownerOrg": ENT})
    time.sleep(6)

    print("Managed by the vendor")
    check(f"the vendor's administrator acts for it ({perms('ven', org=ENT)!r})", "administer" in perms("ven", org=ENT))
    check(f"its inspector works on its assets ({perms('staff', asset=A1)!r})", perms("staff", asset=A1) == "view,contribute,review")
    e = next((x for x in api("ven", "GET", f"/v1/orgs/{VEN}/engagements").json().get("engagements", []) if x["enterprise"] == ENT), {})
    check("the vendor's side says it is managed by them", e.get("managed") is True)

    print("The client's administrator invited, accepting")
    r = api("staff", "POST", f"/v1/orgs/{ENT}/claim-invite", {"email": PEOPLE["cli"][0]})
    check(f"only those acting for it invite them ({r.status_code})", r.status_code == 403)
    r = api("ven", "POST", f"/v1/orgs/{ENT}/claim-invite", {"email": PEOPLE["cli"][0]})
    check(f"the vendor's administrator invites them ({r.status_code})", r.status_code == 201)
    m = mail(PEOPLE["cli"][0], "invited you")
    t = re.search(r"/join/([A-Za-z0-9_-]{20,})", (m or {}).get("HTML", ""))
    r = api("cli", "POST", f"/v1/invitations/by-token/{t.group(1) if t else 'x'}/accept")
    time.sleep(1)
    check(f"they accept: its administrator ({r.status_code}; {perms('cli', org=ENT)!r})", r.status_code == 200 and "administer" in perms("cli", org=ENT))

    print("Taking over")
    r = api("ven", "POST", f"/v1/orgs/{ENT}/claim")
    check(f"not by the vendor acting for it ({r.status_code})", r.status_code == 403)
    r = api("cli", "POST", f"/v1/orgs/{ENT}/claim")
    org = get("organisations", ENT) or {}
    check(f"by its own administrator ({r.status_code})", r.status_code == 200 and not org.get("managedBy") and org.get("claimedBy") == uid["cli"])
    check(f"the vendor's administrator no longer acts for it ({perms('ven', org=ENT)!r})", "administer" not in perms("ven", org=ENT))
    check(f"its inspector still works on its assets through the engagement ({perms('staff', asset=A1)!r})", perms("staff", asset=A1) == "view,contribute,review")
    check("the vendor is told", mail(PEOPLE["ven"][0], "has taken over") is not None)
    r = api("ven", "POST", f"/v1/orgs/{ENT}/claim-invite", {"email": "someone@example.com"})
    check(f"once taken over, nobody invites 'its administrator' from outside ({r.status_code})", r.status_code == 409)

    print("Its engagement, now its own to end")
    r = api("cli", "POST", f"/v1/engagements/{ENT}--{VEN}/end")
    time.sleep(1)
    check(f"the enterprise ends it, and the vendor's staff lose access ({r.status_code}; {perms('staff', asset=A1)!r})", r.status_code == 200 and perms("staff", asset=A1) == "")
finally:
    db.execute("delete from records where id like %s", (f"{RUN}%",))
    db.execute("delete from records where kind in ('role_grants', 'memberships', 'functional_roles', 'engagements', 'invitations') and (data->>'orgId' in (%s, %s) or data->>'enterprise' = %s)",
               (VEN, ENT, ENT))
    for w, d in saved.items():
        if d is None:
            db.execute("delete from records where kind = 'users' and id = %s", (uid[w],))
        else:
            put("users", uid[w], d)

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
