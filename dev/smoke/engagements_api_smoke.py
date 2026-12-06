"""Engagements through the platform API on Postgres (functions/src/api/engagements.ts; platform plan, identity C1): an
enterprise engages a vendor for one site, the most its staff may do and an approved staff list; the vendor's
administrator names their people with the enterprise's roles inside the site; nothing counts until the enterprise
approves; the ceiling caps what a role gives; rejected, removed and ended engagements stop access.

Needs the dev stack's Postgres profile (keycloak, api-pg). Made-up organisations; removes them.

    docker run --rm --network host -v "$PWD/dev/smoke:/smoke:ro" python:3.11-slim bash -c \
      "pip install -q requests 'psycopg[binary]==3.2.3' && python /smoke/engagements_api_smoke.py"
"""
import json, time
import psycopg, requests

KC, API = "http://localhost:8180/realms/deepdive", "http://localhost:5014"
PG = "postgresql://deepdive:local-dev-password@localhost:5434/deepdive"
PEOPLE = {"ent": ("tester@example.com", "6xe9MyB81TGS9tHNhrka8941qKy2"), "ven": ("engineer@example.com", "2f02x5zQy3TtF3FxBpgtQ77EfzIo"),
          "staff": ("reviewer@example.com", "rW3FsZCMmoLBRURZF00RIwqBcxFJ"), "out": ("outsider@other.example", "vPCdsyIw3Akg1Q2aDggI2XXbOUcU")}
uid = {w: u for w, (_, u) in PEOPLE.items()}
RUN = f"en{int(time.time()) % 100000}"
ENT, VEN, S1, S2, A1, A2 = f"{RUN}-plant.example", f"{RUN}-inspect.example", f"{RUN}-north", f"{RUN}-south", f"{RUN}-a1", f"{RUN}-a2"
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
now = {"$time": time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime(time.time() - 60))}
try:
    for org, kind, admin in ((ENT, "enterprise", "ent"), (VEN, "vendor", "ven")):
        put("organisations", org, {"name": f"{kind.title()} {RUN}", "accessModel": "grants", "kind": kind, "memberIds": [], "roles": {}})
        put("memberships", f"{org}--{uid[admin]}", {"uid": uid[admin], "orgId": org, "type": "employee", "status": "active", "start": now})
        put("functional_roles", f"{org}--org-admin", {"orgId": org, "key": "org-admin", "name": "Organisation Admin", "permissions": ["administer", "manage-access"], "version": 1})
        put("role_grants", f"{RUN}-{admin}", {"uid": uid[admin], "orgId": org, "membershipId": f"{org}--{uid[admin]}", "roleId": f"{org}--org-admin",
                                              "scope": {"kind": "org", "id": org}, "start": now})
    put("memberships", f"{VEN}--{uid['staff']}", {"uid": uid["staff"], "orgId": VEN, "type": "employee", "status": "active", "start": now})
    put("sites", S1, {"name": "North", "domain": ENT, "ownerOrg": ENT})
    put("sites", S2, {"name": "South", "domain": ENT, "ownerOrg": ENT})
    put("assets", A1, {"assetName": "North asset", "domain": ENT, "ownerOrg": ENT, "siteId": S1})
    put("assets", A2, {"assetName": "South asset", "domain": ENT, "ownerOrg": ENT, "siteId": S2})
    time.sleep(6)
    api("ent", "POST", f"/v1/orgs/{ENT}/roles/pack", {"pack": "generic"})
    roles = {r["key"]: r["id"] for r in api("ent", "GET", f"/v1/orgs/{ENT}/roles").json()["roles"]}

    print("The enterprise engages the vendor")
    r = api("ent", "POST", f"/v1/orgs/{ENT}/engagements", {"vendor": VEN, "scopes": [{"kind": "site", "id": S1}], "ceiling": ["view", "contribute", "review", "approve"]})
    eid = r.json().get("id")
    check(f"for the North site, signing within it, so its staff list is approved by the enterprise ({r.status_code} {r.json()})",
          r.status_code == 201 and r.json().get("rosterApproval") is True)
    r = api("staff", "POST", f"/v1/orgs/{ENT}/engagements", {"vendor": VEN, "ceiling": ["view"]})
    check(f"only people who manage access engage vendors ({r.status_code})", r.status_code == 403)
    r = api("ent", "POST", f"/v1/orgs/{ENT}/engagements", {"vendor": VEN, "ceiling": ["view", "administer"]})
    check(f"vendors never administer the enterprise ({r.status_code})", r.status_code == 400)

    print("The vendor names its people")
    r = api("ven", "GET", f"/v1/orgs/{VEN}/engagements")
    e = next((x for x in r.json().get("engagements", []) if x["id"] == eid), {})
    check(f"its administrator sees the engagement and the enterprise's roles it may give ({len(e.get('roles') or [])})",
          e.get("side") == "vendor" and any(x["name"] == "Inspector" for x in e.get("roles") or []))
    r = api("ven", "POST", f"/v1/engagements/{eid}/staff", {"uid": uid["staff"], "roleId": roles["inspector"], "scope": {"kind": "asset", "id": A1}})
    g_insp = r.json().get("grantId")
    check(f"names one of its people Inspector on the North asset: waiting for approval ({r.status_code} {r.json()})", r.status_code == 201 and r.json().get("pending"))
    check(f"which gives nothing yet ({perms('staff', asset=A1)!r})", perms("staff", asset=A1) == "")
    r = api("ven", "POST", f"/v1/engagements/{eid}/staff", {"uid": uid["out"], "roleId": roles["inspector"], "scope": {"kind": "asset", "id": A1}})
    check(f"only its own people ({r.status_code})", r.status_code == 409)
    r = api("ven", "POST", f"/v1/engagements/{eid}/staff", {"uid": uid["staff"], "roleId": roles["inspector"], "scope": {"kind": "asset", "id": A2}})
    check(f"only inside the engagement's site ({r.status_code})", r.status_code == 403)
    r = api("staff", "POST", f"/v1/engagements/{eid}/staff", {"uid": uid["staff"], "roleId": roles["integrity-engineer"], "scope": {"kind": "site", "id": S1}})
    check(f"its staff don't name themselves ({r.status_code})", r.status_code == 403)

    print("The enterprise approves")
    e = next((x for x in api("ent", "GET", f"/v1/orgs/{ENT}/engagements").json()["engagements"] if x["id"] == eid), {})
    check(f"sees who is waiting ({[(s['name'], s['roleName'], s['pending']) for s in e.get('staff', [])]})", e.get("staff") and e["staff"][0]["pending"])
    r = api("ent", "POST", f"/v1/engagements/{eid}/staff/{g_insp}/approve")
    check(f"approves ({r.status_code})", r.status_code == 200)
    check(f"and the Inspector works on the North asset, not the South one ({perms('staff', asset=A1)!r}, {perms('staff', asset=A2)!r})",
          perms("staff", asset=A1) == "view,contribute,review" and perms("staff", asset=A2) == "")

    print("The ceiling")
    r = api("ven", "POST", f"/v1/engagements/{eid}/staff", {"uid": uid["staff"], "roleId": roles["integrity-engineer"], "scope": {"kind": "site", "id": S1}})
    api("ent", "POST", f"/v1/engagements/{eid}/staff/{r.json().get('grantId')}/approve")
    p = perms("staff", asset=A1)
    check(f"an Integrity Engineer through it signs, but not as the second signer the engagement leaves out ({p})", "approve" in p.split(",") and "approve-critical" not in p)

    print("The last day")
    soon = time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime(time.time() + 4))
    r = api("ent", "PATCH", f"/v1/engagements/{eid}", {"end": soon})
    e = next((x for x in api("ent", "GET", f"/v1/orgs/{ENT}/engagements").json()["engagements"] if x["id"] == eid), {})
    check(f"the enterprise gives it a last day: shown, still current until then ({r.status_code}; end {e.get('end')}, current {e.get('current')}; {perms('staff', asset=A1)!r})",
          r.status_code == 200 and bool(e.get("end")) and e.get("current") and "view" in perms("staff", asset=A1).split(","))
    time.sleep(6)
    e = next((x for x in api("ent", "GET", f"/v1/orgs/{ENT}/engagements").json()["engagements"] if x["id"] == eid), {})
    check(f"past it, access ends by itself ({perms('staff', asset=A1)!r}; current {e.get('current')})", perms("staff", asset=A1) == "" and not e.get("current"))
    r = api("ven", "PATCH", f"/v1/engagements/{eid}", {"end": None})
    check(f"the vendor can't move the last day ({r.status_code})", r.status_code == 403)
    r = api("ent", "PATCH", f"/v1/engagements/{eid}", {"end": None})
    check(f"the enterprise clears it: access back, to be ended by hand ({r.status_code}; {perms('staff', asset=A1)!r})",
          r.status_code == 200 and "view" in perms("staff", asset=A1).split(","))
    r = api("ent", "POST", f"/v1/orgs/{ENT}/engagements", {"vendor": VEN, "scopes": [{"kind": "site", "id": S2}], "ceiling": ["view"],
                                                          "end": time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime(time.time() - 3600))})
    check(f"a new engagement whose last day has passed is refused ({r.status_code})", r.status_code == 400)

    print("Rejected, removed, ended")
    r = api("ven", "POST", f"/v1/engagements/{eid}/staff", {"uid": uid["staff"], "roleId": roles["quality-checker"], "scope": {"kind": "site", "id": S1}})
    g_q = r.json().get("grantId")
    r = api("ent", "POST", f"/v1/engagements/{eid}/staff/{g_q}/reject")
    e = next((x for x in api("ent", "GET", f"/v1/orgs/{ENT}/engagements").json()["engagements"] if x["id"] == eid), {})
    check(f"a rejected name is off the list ({r.status_code})", r.status_code == 200 and g_q not in [s["grantId"] for s in e.get("staff", [])])
    r = api("ven", "DELETE", f"/v1/engagements/{eid}/staff/{g_insp}")
    check(f"the vendor takes its Inspector off ({r.status_code})", r.status_code == 200)
    r = api("ven", "POST", f"/v1/engagements/{eid}/end")
    check(f"the vendor doesn't end the engagement: the enterprise does ({r.status_code})", r.status_code == 403)
    r = api("ent", "POST", f"/v1/engagements/{eid}/end")
    check(f"the enterprise ends it, and everyone on it loses access at once ({r.status_code}; {perms('staff', asset=A1)!r})",
          r.status_code == 200 and perms("staff", asset=A1) == "")
finally:
    db.execute("delete from records where id like %s", (f"{RUN}%",))
    db.execute("delete from records where kind in ('role_grants', 'memberships', 'functional_roles', 'engagements') and (data->>'orgId' in (%s, %s) or data->>'enterprise' = %s)",
               (ENT, VEN, ENT))

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
