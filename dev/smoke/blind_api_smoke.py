"""The blind first pass (blueprint 14.12; access.ts blindOnAsset / blindNow, platform plan, identity C1c) through the
platform API on Postgres: a vendor's inspector working on a new inspection of an asset, under an engagement with the
blind first pass, doesn't see the asset's earlier inspections and makes findings "blind"; revealing history for the
comparison step shows them, and findings from then on aren't blind; without the setting, history shows as usual.

Needs the dev stack's Postgres profile (keycloak, api-pg). Made-up organisations; removes them.

    docker run --rm --network host -v "$PWD/dev/smoke:/smoke:ro" python:3.11-slim bash -c \
      "pip install -q requests 'psycopg[binary]==3.2.3' && python /smoke/blind_api_smoke.py"
"""
import json, time
import psycopg, requests

KC, API = "http://localhost:8180/realms/deepdive", "http://localhost:5014"
PG = "postgresql://deepdive:local-dev-password@localhost:5434/deepdive"
PEOPLE = {"ent": ("tester@example.com", "6xe9MyB81TGS9tHNhrka8941qKy2"), "staff": ("reviewer@example.com", "rW3FsZCMmoLBRURZF00RIwqBcxFJ")}
uid = {w: u for w, (_, u) in PEOPLE.items()}
RUN = f"bl{int(time.time()) % 100000}"
ENT, VEN, A1, OLD, NEW, IMG, EV = (f"{RUN}-plant.example", f"{RUN}-inspect.example", f"{RUN}-asset", f"{RUN}-2025", f"{RUN}-now",
                                   f"{RUN}-img", f"{RUN}-ev")
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}")


tok = {w: requests.post(f"{KC}/protocol/openid-connect/token", data={"grant_type": "password", "client_id": "deepdive-app", "username": e,
                                                                     "password": "local-dev-password"}, timeout=30).json()["access_token"] for w, (e, _) in PEOPLE.items()}
api = lambda who, method, path, body=None, **q: requests.request(method, f"{API}{path}", json=body, params=q, headers={"Authorization": f"Bearer {tok[who]}"}, timeout=60)
perms = lambda pid: ",".join(api("staff", "GET", "/v1/me/permissions", inspection=pid).json().get("permissions", []))
db = psycopg.connect(PG, autocommit=True)
put = lambda kind, id, data: db.execute("insert into records (kind, id, data) values (%s, %s, %s) on conflict (kind, id) do update set data = excluded.data",
                                        (kind, id, json.dumps(data)))
now = {"$time": time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime(time.time() - 60))}


def finding():
    r = api("staff", "POST", "/v1/findings", {"evidenceId": EV, "geometry": {"shape": "rectangle", "points": [10, 10, 40, 10, 40, 40, 10, 40]}, "defectClass": "Crack"})
    return r.status_code, r.json()


try:
    for org, kind in ((ENT, "enterprise"), (VEN, "vendor")):
        put("organisations", org, {"name": f"{kind.title()} {RUN}", "accessModel": "grants", "kind": kind, "memberIds": [], "roles": {}})
    put("memberships", f"{VEN}--{uid['staff']}", {"uid": uid["staff"], "orgId": VEN, "type": "employee", "status": "active", "start": now})
    put("functional_roles", f"{ENT}--lead", {"orgId": ENT, "key": "inspection-lead", "name": "Inspection Lead", "permissions": ["view", "contribute", "review"], "version": 1})
    put("functional_roles", f"{ENT}--insp", {"orgId": ENT, "key": "inspector", "name": "Inspector", "permissions": ["view", "contribute", "review"], "version": 1})
    put("assets", A1, {"assetName": "Asset", "domain": ENT, "ownerOrg": ENT})
    put("projects", OLD, {"name": "Last year", "domain": ENT, "ownerOrg": ENT, "assetId": A1, "inspectionDate": "2025-06-01",
                          "approvedAt": {"$time": "2025-07-01T00:00:00.000Z"}, "people": {}})
    put("projects", NEW, {"name": "This year", "domain": ENT, "ownerOrg": ENT, "assetId": A1, "inspectionDate": "2026-06-01", "people": {}})
    put("images", IMG, {"projectId": NEW, "assetId": A1, "domain": ENT, "name": "img.jpg", "width": 100, "height": 100})
    put("evidence", EV, {"source": {"collection": "images", "id": IMG}, "projectId": NEW, "assetId": A1, "domain": ENT})
    put("engagements", f"{RUN}-eng", {"enterprise": ENT, "vendor": VEN, "scopes": [{"kind": "org", "id": ENT}], "ceiling": ["view", "contribute", "review"],
                                       "status": "active", "start": now, "allStaff": False, "history": "approved_full", "blindFirstPass": True})
    put("role_grants", f"{RUN}-g1", {"uid": uid["staff"], "orgId": ENT, "membershipId": f"{VEN}--{uid['staff']}", "roleId": f"{ENT}--insp",
                                     "scope": {"kind": "asset", "id": A1}, "engagementId": f"{RUN}-eng", "start": now})
    put("role_grants", f"{RUN}-g2", {"uid": uid["staff"], "orgId": ENT, "membershipId": f"{VEN}--{uid['staff']}", "roleId": f"{ENT}--lead",
                                     "scope": {"kind": "inspection", "id": NEW}, "engagementId": f"{RUN}-eng", "start": now})
    time.sleep(6)

    print("Working on this year's inspection, blind")
    check(f"last year's inspection is hidden ({perms(OLD)!r})", perms(OLD) == "")
    b = api("staff", "GET", f"/v1/inspections/{NEW}/blind").json()
    check(f"the app can say so ({b})", b.get("blind") is True and not b.get("revealedAt"))
    s, f1 = finding()
    check(f"a finding made now is made blind ({s} {f1})", s == 201 and f1.get("madeBlind") is True
          and (db.execute("select data->>'madeBlind' from records where kind = 'findings' and id = %s", (f1.get("id"),)).fetchone() or [None])[0] == "true")

    print("The comparison step")
    r = api("staff", "POST", f"/v1/inspections/{NEW}/reveal-history")
    check(f"revealing history ({r.status_code}) shows last year's, view only ({perms(OLD)!r})", r.status_code == 200 and perms(OLD) == "view")
    s, f2 = finding()
    check(f"findings from now on aren't blind ({f2})", s == 201 and f2.get("madeBlind") is False)
    check("and it remembers when", api("staff", "GET", f"/v1/inspections/{NEW}/blind").json().get("revealedAt"))

    print("Without the setting")
    db.execute("delete from records where kind = 'history_reveals' and data->>'uid' = %s and data->>'projectId' = %s", (uid["staff"], NEW))
    db.execute("update records set data = jsonb_set(data, '{blindFirstPass}', 'false') where kind = 'engagements' and id = %s", (f"{RUN}-eng",))
    time.sleep(6)
    check(f"history shows as usual ({perms(OLD)!r})", perms(OLD) == "view" and api("staff", "GET", f"/v1/inspections/{NEW}/blind").json().get("blind") is False)
finally:
    db.execute("delete from records where id like %s", (f"{RUN}%",))
    db.execute("delete from records where kind in ('findings', 'history_reveals', 'annotations') and (data->>'projectId' in (%s, %s))", (NEW, OLD))
    db.execute("delete from records where kind in ('role_grants', 'memberships', 'functional_roles', 'engagements') and (data->>'orgId' in (%s, %s) or data->>'enterprise' = %s)",
               (ENT, VEN, ENT))

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
