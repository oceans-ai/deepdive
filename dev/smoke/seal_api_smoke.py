"""Sealed inspections, change requests and amendments (functions/src/api/seals.ts, change-requests.ts; blueprint 14.8;
decisions of 2026-11-09) through the platform API on Postgres: a draft report frozen without approval seals nothing;
frozen once an approver signed it, it seals the inspection as revision 1 and its data can't change; anyone who sees it
raises a change request naming what and why; its Accountable Owner decides; the amendment reopens only the items
named, keeping their sealed version; a data amendment is reviewed and approved again, a wording one signed only; each
seals the next revision, superseding the report before.

Needs the dev stack's Postgres profile (keycloak, api-pg). Made-up organisation; removes it.

    docker run --rm --network host -v "$PWD/dev/smoke:/smoke:ro" python:3.11-slim bash -c \
      "pip install -q requests 'psycopg[binary]==3.2.3' && python /smoke/seal_api_smoke.py"
"""
import json, time
import psycopg, requests

KC, API = "http://localhost:8180/realms/deepdive", "http://localhost:5014"
PG = "postgresql://deepdive:local-dev-password@localhost:5434/deepdive"
PEOPLE = {"ao": ("tester@example.com", "6xe9MyB81TGS9tHNhrka8941qKy2"), "insp": ("reviewer@example.com", "rW3FsZCMmoLBRURZF00RIwqBcxFJ"),
          "viewer": ("client@client.example", "4XMUzLzExLLxpmra3pj0MmtjQOyD")}
uid = {w: u for w, (_, u) in PEOPLE.items()}
RUN = f"se{int(time.time()) % 100000}"
ORG, A1, P, IMG, EV = f"{RUN}.example", f"{RUN}-asset", f"{RUN}-insp", f"{RUN}-img", f"{RUN}-ev"
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}")


tok = {w: requests.post(f"{KC}/protocol/openid-connect/token", data={"grant_type": "password", "client_id": "deepdive-app", "username": e,
                                                                     "password": "local-dev-password"}, timeout=30).json()["access_token"] for w, (e, _) in PEOPLE.items()}
api = lambda who, method, path, body=None, **q: requests.request(method, f"{API}{path}", json=body, params=q, headers={"Authorization": f"Bearer {tok[who]}"}, timeout=60)
db = psycopg.connect(PG, autocommit=True)
put = lambda kind, id, data: db.execute("insert into records (kind, id, data) values (%s, %s, %s) on conflict (kind, id) do update set data = excluded.data",
                                        (kind, id, json.dumps(data)))
get = lambda kind, id: (db.execute("select data from records where kind = %s and id = %s", (kind, id)).fetchone() or [None])[0]
now = {"$time": time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime(time.time() - 60))}
rect = {"shape": "rectangle", "points": [10, 10, 40, 10, 40, 40, 10, 40]}


def finding(who="insp", cls="Crack"):
    r = api(who, "POST", "/v1/findings", {"evidenceId": EV, "geometry": rect, "defectClass": cls})
    return r.status_code, r.json().get("id")


def report(who="insp"):    # the inspector writes it; the Accountable Owner signs (the author never approves: C4)
    r = api(who, "POST", f"/v1/inspections/{P}/html-reports", {"name": "Report"})
    return r.status_code, r.json().get("id")


sign = lambda who, rid, t: api(who, "POST", f"/v1/reports/{rid}/reviewed", {"type": t})
freeze = lambda rid, on=True: api("insp", "POST", f"/v1/html-reports/{rid}/lock", {"lock": on})
try:
    put("organisations", ORG, {"name": f"Seal org {RUN}", "accessModel": "grants", "kind": "enterprise", "memberIds": [], "roles": {}})
    roles = {"inspector": ["view", "contribute", "review"], "asset-manager": ["view", "review", "approve", "manage-access"], "viewer": ["view"]}
    for k, perms in roles.items():
        put("functional_roles", f"{ORG}--{k}", {"orgId": ORG, "key": k, "name": k, "permissions": perms, "version": 1, **({"accountable": True} if k == "asset-manager" else {})})
    for who, keys in (("ao", ["inspector", "asset-manager"]), ("insp", ["inspector"]), ("viewer", ["viewer"])):
        put("memberships", f"{ORG}--{uid[who]}", {"uid": uid[who], "orgId": ORG, "type": "employee", "status": "active", "start": now})
        for k in keys:
            put("role_grants", f"{RUN}-{who}-{k}", {"uid": uid[who], "orgId": ORG, "membershipId": f"{ORG}--{uid[who]}", "roleId": f"{ORG}--{k}",
                                                    "scope": {"kind": "org", "id": ORG}, "start": now})
    put("assets", A1, {"assetName": "Asset", "domain": ORG, "ownerOrg": ORG})
    put("projects", P, {"name": f"Inspection {RUN}", "domain": ORG, "ownerOrg": ORG, "assetId": A1, "inspectionDate": "2026-06-01",
                        "people": {uid["ao"]: {"role": "owner"}, uid["insp"]: {"role": "reviewer"}}})
    put("images", IMG, {"projectId": P, "assetId": A1, "domain": ORG, "name": "img.jpg", "width": 100, "height": 100})
    put("evidence", EV, {"source": {"collection": "images", "id": IMG}, "projectId": P, "assetId": A1, "domain": ORG})
    time.sleep(6)

    print("Drafts")
    s, f1 = finding(); s2, f2 = finding(cls="Corrosion")
    check(f"findings are made while it's a draft ({s}, {s2})", s == 201 and s2 == 201)
    s, r1 = report()
    freeze(r1)
    check("a draft report frozen without an approver's signature seals nothing", not (get("projects", P) or {}).get("sealed"))
    r = freeze(r1, False)
    check(f"and can be unfrozen ({r.status_code})", r.status_code == 200)

    print("Approved: sealed as revision 1")
    r = sign("ao", r1, "approver")
    check(f"not signed before it is locked (the security review of 2026-11-30, I3) ({r.status_code})", r.status_code == 409)
    freeze(r1)
    r = sign("ao", r1, "approver")
    pr = get("projects", P) or {}
    check(f"locked, then signed by an approver: it seals the inspection ({r.json()})", r.json().get("sealed", {}).get("revision") == 1
          and pr.get("sealed", {}).get("revision") == 1 and pr.get("approvedAt"))
    seal = db.execute("select data from records where kind = 'seals' and data->>'projectId' = %s", (P,)).fetchone()[0]
    check(f"the seal records who signed and a fingerprint of 2 findings ({seal['counts']})", len(seal["hash"]) == 64 and seal["counts"]["findings"] == 2 and seal["approvers"])
    check(f"its findings can't change ({api('insp', 'PATCH', f'/v1/findings/{f1}', {'severity': 4}).status_code})",
          api("insp", "PATCH", f"/v1/findings/{f1}", {"severity": 4}).status_code == 409)
    check(f"nor be added ({finding()[0]}) or removed ({api('insp', 'DELETE', f'/v1/findings/{f2}').status_code})",
          finding()[0] == 409 and api("insp", "DELETE", f"/v1/findings/{f2}").status_code == 409)
    check(f"nor its classes ({api('ao', 'POST', f'/v1/inspections/{P}/classes', {'tag': 'Leak'}).status_code})",
          api("ao", "POST", f"/v1/inspections/{P}/classes", {"tag": "Leak"}).status_code == 409)
    check(f"no new report ({report()[0]}), and the sealed one stays frozen ({freeze(r1, False).status_code})", report()[0] == 409 and freeze(r1, False).status_code == 409)

    print("A change request")
    r = api("viewer", "POST", f"/v1/inspections/{P}/change-requests", {"reason": "The crack is longer than drawn", "items": [{"kind": "finding", "id": f1, "label": "Crack"}]})
    cr1 = r.json().get("id")
    check(f"anyone who sees it asks for a change, naming what and why ({r.status_code})", r.status_code == 201)
    r = api("viewer", "POST", f"/v1/inspections/{P}/change-requests", {"items": [{"kind": "finding", "id": f1}]})
    check(f"a reason is needed ({r.status_code})", r.status_code == 400)
    r = api("insp", "POST", f"/v1/change-requests/{cr1}/decide", {"accept": True})
    check(f"only the Accountable Owner decides ({r.status_code})", r.status_code == 403)
    r = api("ao", "POST", f"/v1/change-requests/{cr1}/decide", {"accept": False})
    check(f"declining says why ({r.status_code})", r.status_code == 400)
    r = api("ao", "POST", f"/v1/change-requests/{cr1}/decide", {"accept": True, "kind": "data", "note": "Agreed: remeasure"})
    pr = get("projects", P) or {}
    check(f"accepted: an amendment opens, revision 2 ({r.json()})", r.json().get("revision") == 2 and pr.get("amendment", {}).get("status") == "open")

    print("The amendment")
    r = api("insp", "PATCH", f"/v1/findings/{f1}", {"severity": 4})
    check(f"the finding named changes ({r.status_code})", r.status_code == 200)
    v = get("finding_versions", f"{f1}--r1") or {}
    check(f"its sealed version is kept ({v.get('revision')}, severity then {v.get('snapshot', {}).get('severity')})", v.get("revision") == 1 and v["snapshot"].get("severity") != 4)
    sev = lambda who: next((f.get("severity") for f in api(who, "GET", "/v1/findings", projectId=P).json().get("findings", []) if f["id"] == f1), None)
    check(f"while it's open, those working on it see the change ({sev('insp')}); everyone else the sealed revision ({sev('viewer')})",
          sev("insp") == 4 and sev("viewer") not in (4, None))
    one = api("viewer", "GET", f"/v1/findings/{f1}").json()
    check(f"one finding too ({one.get('severity')})", one.get("severity") != 4)
    check(f"the others stay sealed ({api('insp', 'PATCH', f'/v1/findings/{f2}', {'severity': 4}).status_code}); nothing new ({finding()[0]})",
          api("insp", "PATCH", f"/v1/findings/{f2}", {"severity": 4}).status_code == 409 and finding()[0] == 409)
    s, r2 = report()
    check(f"revision 2's report ({s}, revision {(get('reports', r2) or {}).get('revision')})", s in (200, 201) and (get("reports", r2) or {}).get("revision") == 2)
    freeze(r2)
    sign("ao", r2, "approver")
    check(f"a data change is reviewed again, not only signed (still revision {(get('projects', P) or {}).get('sealed', {}).get('revision')})",
          (get("projects", P) or {}).get("sealed", {}).get("revision") == 1)
    r = sign("insp", r2, "reviewer")      # the review given after the approver signed seals it
    pr = get("projects", P) or {}
    check(f"reviewed and signed: sealed as revision 2 ({r.json()})", r.json().get("sealed", {}).get("revision") == 2 and pr["sealed"]["revision"] == 2
          and pr["amendment"]["status"] == "sealed")
    check("revision 1's report is superseded, still there", (get("reports", r1) or {}).get("supersededBy", {}).get("revision") == 2)
    check("the request is done", (get("change_requests", cr1) or {}).get("status") == "done")

    print("A wording change")
    r = api("insp", "POST", f"/v1/inspections/{P}/change-requests", {"reason": "The client's name is misspelt", "wordingOnly": True})
    cr2 = r.json().get("id")
    r = api("ao", "POST", f"/v1/change-requests/{cr2}/decide", {"accept": True})
    check(f"accepted as wording ({r.json()})", r.json().get("kind") == "wording" and r.json().get("revision") == 3)
    check(f"which reopens no data ({api('insp', 'PATCH', f'/v1/findings/{f1}', {'severity': 2}).status_code})",
          api("insp", "PATCH", f"/v1/findings/{f1}", {"severity": 2}).status_code == 409)
    s, r3 = report()
    freeze(r3)
    r = sign("ao", r3, "approver")
    check(f"one approver's signature seals revision 3 ({r.json()})", r.json().get("sealed", {}).get("revision") == 3)
    lst = api("viewer", "GET", f"/v1/inspections/{P}/change-requests").json()
    check(f"its history: revisions 1 to 3, the requests ({[x['revision'] for x in lst['revisions']]})",
          [x["revision"] for x in lst["revisions"]] == [1, 2, 3] and len(lst["requests"]) == 2 and not lst["mayDecide"])
finally:
    db.execute("delete from records where id like %s", (f"{RUN}%",))
    db.execute("delete from records where kind in ('findings', 'reports', 'seals', 'change_requests', 'finding_versions', 'annotations', 'tags') "
               "and (data->>'projectId' = %s or data->'reportData'->>'projectId' = %s)", (P, P))
    db.execute("delete from records where kind in ('role_grants', 'memberships', 'functional_roles') and data->>'orgId' = %s", (ORG,))

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
