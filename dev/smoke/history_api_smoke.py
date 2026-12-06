"""What an engaged vendor's staff see of an asset's history (blueprint 14.12; access.ts withHistory, platform plan,
identity C1b), through the platform API on Postgres: an enterprise's asset with past inspections (some approved by a
frozen report), a vendor named on its site. By the engagement's setting: the last N approved inspections, all approved
ones, or none, view only; the vendor's own work in full; their team's inspection in full; the enterprise's own
people unaffected; history views recorded for the enterprise.

Needs the dev stack's Postgres profile (keycloak, api-pg). Made-up organisations; removes them.

    docker run --rm --network host -v "$PWD/dev/smoke:/smoke:ro" python:3.11-slim bash -c \
      "pip install -q requests websocket-client 'psycopg[binary]==3.2.3' && python /smoke/history_api_smoke.py"
"""
import json, time
import psycopg, requests
from websocket import create_connection, WebSocketTimeoutException

KC, API = "http://localhost:8180/realms/deepdive", "http://localhost:5014"
PG = "postgresql://deepdive:local-dev-password@localhost:5434/deepdive"
PEOPLE = {"ent": ("tester@example.com", "6xe9MyB81TGS9tHNhrka8941qKy2"), "ven": ("engineer@example.com", "2f02x5zQy3TtF3FxBpgtQ77EfzIo"),
          "staff": ("reviewer@example.com", "rW3FsZCMmoLBRURZF00RIwqBcxFJ")}
uid = {w: u for w, (_, u) in PEOPLE.items()}
RUN = f"hi{int(time.time()) % 100000}"
ENT, VEN, S1, A1 = f"{RUN}-plant.example", f"{RUN}-inspect.example", f"{RUN}-site", f"{RUN}-asset"
P = {k: f"{RUN}-{k}" for k in ("2022", "2023", "2024", "2025", "draft", "theirs", "team")}
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}")


tok = {w: requests.post(f"{KC}/protocol/openid-connect/token", data={"grant_type": "password", "client_id": "deepdive-app", "username": e,
                                                                     "password": "local-dev-password"}, timeout=30).json()["access_token"] for w, (e, _) in PEOPLE.items()}
api = lambda who, method, path, body=None, **q: requests.request(method, f"{API}{path}", json=body, params=q, headers={"Authorization": f"Bearer {tok[who]}"}, timeout=60)
perms = lambda who, p: ",".join(api(who, "GET", "/v1/me/permissions", inspection=P[p]).json().get("permissions", []))
db = psycopg.connect(PG, autocommit=True)
put = lambda kind, id, data: db.execute("insert into records (kind, id, data) values (%s, %s, %s) on conflict (kind, id) do update set data = excluded.data",
                                        (kind, id, json.dumps(data)))
T = lambda iso: {"$time": iso}
now = T(time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime(time.time() - 60)))


def open_inspection(who, pid):
    """The inspection opened in the app (its live topic)."""
    ws = create_connection("ws://localhost:5014/v1/live", timeout=10)
    ws.send(json.dumps({"op": "auth", "token": tok[who]}))
    end = time.time() + 15
    while time.time() < end:
        try:
            m = json.loads(ws.recv())
        except WebSocketTimeoutException:
            continue
        if m.get("op") == "ready":
            ws.send(json.dumps({"op": "sub", "id": "i", "topic": {"type": "inspection", "projectId": pid, "kinds": ["findings"]}}))
        if m.get("op") == "change" and m.get("id") == "i":
            break
    ws.close()


try:
    for org, kind, admin in ((ENT, "enterprise", "ent"), (VEN, "vendor", "ven")):
        put("organisations", org, {"name": f"{kind.title()} {RUN}", "accessModel": "grants", "kind": kind, "memberIds": [], "roles": {}})
        put("memberships", f"{org}--{uid[admin]}", {"uid": uid[admin], "orgId": org, "type": "employee", "status": "active", "start": now})
        put("functional_roles", f"{org}--org-admin", {"orgId": org, "key": "org-admin", "name": "Organisation Admin", "permissions": ["administer", "manage-access"], "version": 1})
        put("role_grants", f"{RUN}-{admin}", {"uid": uid[admin], "orgId": org, "membershipId": f"{org}--{uid[admin]}", "roleId": f"{org}--org-admin",
                                              "scope": {"kind": "org", "id": org}, "start": now})
    put("functional_roles", f"{ENT}--inspector", {"orgId": ENT, "key": "inspector", "name": "Inspector", "permissions": ["view", "contribute", "review"], "version": 1})
    put("role_grants", f"{RUN}-ent-insp", {"uid": uid["ent"], "orgId": ENT, "membershipId": f"{ENT}--{uid['ent']}", "roleId": f"{ENT}--inspector",
                                           "scope": {"kind": "org", "id": ENT}, "start": now})
    put("memberships", f"{VEN}--{uid['staff']}", {"uid": uid["staff"], "orgId": VEN, "type": "employee", "status": "active", "start": now})
    put("sites", S1, {"name": "Site", "domain": ENT, "ownerOrg": ENT})
    put("assets", A1, {"assetName": "Asset", "domain": ENT, "ownerOrg": ENT, "siteId": S1})
    for y in ("2022", "2023", "2024", "2025"):     # the enterprise's past inspections, approved
        put("projects", P[y], {"name": f"Inspection {y}", "domain": ENT, "ownerOrg": ENT, "assetId": A1, "inspectionDate": f"{y}-06-01",
                               "approvedAt": T(f"{y}-07-01T00:00:00.000Z"), "people": {}})
    put("projects", P["draft"], {"name": "Not approved", "domain": ENT, "ownerOrg": ENT, "assetId": A1, "inspectionDate": "2026-01-01", "people": {}})
    put("projects", P["theirs"], {"name": "The vendor's own", "domain": ENT, "ownerOrg": ENT, "assetId": A1, "inspectionDate": "2026-02-01",
                                  "performedBy": VEN, "people": {}})
    put("projects", P["team"], {"name": "On their team", "domain": ENT, "ownerOrg": ENT, "assetId": A1, "inspectionDate": "2026-03-01", "people": {}})
    time.sleep(6)

    print("The vendor engaged for the site; its staff named Inspector there")
    r = api("ent", "POST", f"/v1/orgs/{ENT}/engagements", {"vendor": VEN, "scopes": [{"kind": "site", "id": S1}], "ceiling": ["view", "contribute", "review"],
                                                            "history": "approved_last_n", "historyN": 2})
    eid = r.json().get("id")
    check(f"engaged: the last 2 approved inspections ({r.status_code}; no staff approval: {r.json().get('rosterApproval') is False})", r.status_code == 201)
    r = api("ven", "POST", f"/v1/engagements/{eid}/staff", {"uid": uid["staff"], "roleId": f"{ENT}--inspector", "scope": {"kind": "site", "id": S1}})
    check(f"named ({r.status_code})", r.status_code == 201 and not r.json().get("pending"))
    pa = lambda: ",".join(api("staff", "GET", "/v1/me/permissions", asset=A1).json().get("permissions", []))
    check(f"they work on the asset itself ({pa()})", pa() == "view,contribute,review")

    print("History: the last 2 approved")
    seen = {k: perms("staff", k) for k in P}
    check(f"2025 and 2024: view only ({seen['2025']!r}, {seen['2024']!r})", seen["2025"] == "view" and seen["2024"] == "view")
    check(f"2023 and 2022: nothing ({seen['2023']!r}, {seen['2022']!r})", seen["2023"] == "" and seen["2022"] == "")
    check(f"not approved: nothing ({seen['draft']!r})", seen["draft"] == "")
    check(f"their own firm's inspection: in full ({seen['theirs']!r})", seen["theirs"] == "view,contribute,review")
    check(f"the enterprise's own people see everything as before ({perms('ent', '2022')!r})", {"view", "contribute", "review"} <= set(perms("ent", "2022").split(",")))

    print("On an inspection's team")
    lead = f"{ENT}--inspection-lead"
    put("functional_roles", lead, {"orgId": ENT, "key": "inspection-lead", "name": "Inspection Lead", "permissions": ["view", "contribute", "review", "manage-access"], "version": 1})
    put("role_grants", f"{RUN}-team", {"uid": uid["staff"], "orgId": ENT, "membershipId": f"{VEN}--{uid['staff']}", "roleId": lead, "engagementId": eid,
                                       "scope": {"kind": "inspection", "id": P["team"]}, "start": now})
    time.sleep(6)
    check(f"in full (as far as the engagement's ceiling goes), though it isn't approved ({perms('staff', 'team')!r})", perms("staff", "team") == "view,contribute,review")

    print("History views, recorded")
    open_inspection("staff", P["2025"])
    open_inspection("staff", P["theirs"])
    time.sleep(2)
    v = api("ent", "GET", f"/v1/orgs/{ENT}/history-views").json().get("views", [])
    check(f"opening 2025 is recorded for the enterprise, their own firm's isn't ({[(x['uid'][:6], x['inspectionName']) for x in v]})",
          any(x["projectId"] == P["2025"] and x["uid"] == uid["staff"] for x in v) and not any(x["projectId"] == P["theirs"] for x in v))
    r = api("staff", "GET", f"/v1/orgs/{ENT}/history-views")
    check(f"which only the enterprise's people who manage access see ({r.status_code})", r.status_code == 403)

    print("Changing the setting")
    api("ent", "PATCH", f"/v1/engagements/{eid}", {"history": "approved_full"})
    time.sleep(6)
    check(f"all approved: 2022 now, view only ({perms('staff', '2022')!r}); still not the unapproved one",
          perms("staff", "2022") == "view" and perms("staff", "draft") == "")
    api("ent", "PATCH", f"/v1/engagements/{eid}", {"history": "none"})
    time.sleep(6)
    check(f"none: no past inspections ({perms('staff', '2025')!r}); their own and their team's still ({perms('staff', 'theirs')!r})",
          perms("staff", "2025") == "" and perms("staff", "theirs") == "view,contribute,review" and "view" in perms("staff", "team"))

    print("At asset level too (security review T4)")
    for k in ("2022", "theirs"):
        put("findings", f"{RUN}-f-{k}", {"projectId": P[k], "assetId": A1, "domain": ENT, "className": "Corrosion", "severity": 3, "status": "open", "createdAt": now})
    one = {k: api("staff", "GET", f"/v1/findings/{RUN}-f-{k}").status_code for k in ("2022", "theirs")}
    check(f"a past inspection's finding by its id: not found ({one['2022']}); their own firm's: read ({one['theirs']})", one["2022"] == 404 and one["theirs"] == 200)
    ws = create_connection("ws://localhost:5014/v1/live", timeout=10)
    ws.send(json.dumps({"op": "auth", "token": tok["staff"]}))
    got, end = None, time.time() + 20
    while time.time() < end and got is None:
        try:
            m = json.loads(ws.recv())
        except WebSocketTimeoutException:
            continue
        if m.get("op") == "ready":
            ws.send(json.dumps({"op": "sub", "id": "a", "topic": {"type": "asset", "assetId": A1, "kind": "findings"}}))
        if m.get("op") == "change" and m.get("id") == "a":
            got = [d.get("id") for d in (m.get("upsert") or m.get("change", {}).get("upsert") or [])]
    ws.close()
    check(f"the asset's findings, live: their own firm's only ({got})", got is not None and f"{RUN}-f-theirs" in got and f"{RUN}-f-2022" not in got)

    print("Approval: a frozen report")
    api("ent", "PATCH", f"/v1/engagements/{eid}", {"history": "approved_full"})
    rid = api("ent", "POST", f"/v1/inspections/{P['draft']}/html-reports", {"name": "Report"}).json().get("id")
    db.execute("update records set data = jsonb_set(data, '{approver}', %s::jsonb) where kind = 'reports' and id = %s",
               (json.dumps([{"id": uid["ent"], "time": now}]), rid))   # signed by an approver: locking it seals the inspection
    r = api("ent", "POST", f"/v1/html-reports/{rid}/lock", {"lock": True})
    time.sleep(6)
    check(f"freezing its signed report seals (approves) the inspection ({r.status_code}): the vendor sees it now ({perms('staff', 'draft')!r})",
          r.status_code == 200 and perms("staff", "draft") == "view")
finally:
    # its seal (a random id since phase 2) and its organisation's seal chain
    db.execute("delete from records where kind = 'seals' and data->>'projectId' like %s", (f"{RUN}%",))
    db.execute("delete from records where kind = 'installation' and id = %s", (f"seal-chain--{ENT}",))
    db.execute("delete from records where id like %s", (f"{RUN}%",))
    db.execute("delete from records where kind in ('role_grants', 'memberships', 'functional_roles', 'engagements', 'history_views') "
               "and (data->>'orgId' in (%s, %s) or data->>'enterprise' = %s)", (ENT, VEN, ENT))

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
