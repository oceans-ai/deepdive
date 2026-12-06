"""Qualifications and signing (functions/src/api/qualifications.ts; identity C4; blueprint 14.3) through the platform
API on Postgres: the pack's qualification types and the organisation's own; people add their qualifications and
someone who manages access verifies them; with "signing needs a qualification" off anyone with approve rights signs,
on only with a verified, unexpired one for the tier; the report's author never approves it; an inspection marked
safety / regulatory, or with a finding at its class's highest severity, is T3: two different signers with the
second-signature permission and a T3 qualification, both recorded in the seal.

Needs the dev stack's Postgres profile (keycloak, api-pg, jobs, mail). Made-up organisation; removes it.

    docker run --rm --network host -v "$PWD/dev/smoke:/smoke:ro" python:3.11-slim bash -c \
      "pip install -q requests 'psycopg[binary]==3.2.3' && python /smoke/qualifications_api_smoke.py"
"""
import json, time
import psycopg, requests

KC, API, MAIL = "http://localhost:8180/realms/deepdive", "http://localhost:5014", "http://localhost:8026"
PG = "postgresql://deepdive:local-dev-password@localhost:5434/deepdive"
PEOPLE = {"adm": ("tester@example.com", "6xe9MyB81TGS9tHNhrka8941qKy2"), "eng": ("reviewer@example.com", "rW3FsZCMmoLBRURZF00RIwqBcxFJ"),
          "eng2": ("client@client.example", "4XMUzLzExLLxpmra3pj0MmtjQOyD"), "insp": ("engineer@example.com", "2f02x5zQy3TtF3FxBpgtQ77EfzIo")}
uid = {w: u for w, (_, u) in PEOPLE.items()}
RUN = f"qu{int(time.time()) % 100000}"
ORG, S1, A1, P1, P2, P3, P4 = f"{RUN}.example", f"{RUN}-site", f"{RUN}-asset", f"{RUN}-insp1", f"{RUN}-insp2", f"{RUN}-insp3", f"{RUN}-insp4"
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
iso = lambda days: time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime(time.time() + days * 86400))
now = {"$time": iso(-1 / 1440)}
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


def report(project):
    return api("insp", "POST", f"/v1/inspections/{project}/html-reports", {"name": "Report"}).json()["id"]


try:
    for w, name in (("adm", "Made-up Admin"), ("eng", "Made-up Engineer"), ("eng2", "Made-up Second Engineer"), ("insp", "Made-up Inspector")):
        put("users", uid[w], {**(saved[w] or {}), "email": PEOPLE[w][0], "displayName": name})
    put("organisations", ORG, {"name": f"Solar owner {RUN}", "accessModel": "grants", "kind": "enterprise", "rolePack": "solar", "memberIds": [], "roles": {}})
    roles = {"org-admin": (["administer", "manage-access"], []), "integrity-engineer": (["view", "contribute", "review", "approve", "approve-critical"], ["approve", "approve-critical"]),
             "inspector": (["view", "contribute", "review"], [])}
    for k, (p, q) in roles.items():
        put("functional_roles", f"{ORG}--{k}", {"orgId": ORG, "key": k, "name": k, "permissions": p, "qualificationsFor": q, "version": 1})
    for w, k in (("adm", "org-admin"), ("eng", "integrity-engineer"), ("eng2", "integrity-engineer"), ("insp", "inspector")):
        put("memberships", f"{ORG}--{uid[w]}", {"uid": uid[w], "orgId": ORG, "type": "employee", "status": "active", "start": now})
        put("role_grants", f"{RUN}-{w}", {"uid": uid[w], "orgId": ORG, "membershipId": f"{ORG}--{uid[w]}", "roleId": f"{ORG}--{k}", "scope": {"kind": "org", "id": ORG}, "start": now})
    put("sites", S1, {"name": f"Plant {RUN}", "domain": ORG, "ownerOrg": ORG})
    put("assets", A1, {"assetName": f"Block {RUN}", "domain": ORG, "ownerOrg": ORG, "siteId": S1, "assetClass": "solar-block"})
    for p in (P1, P2, P3, P4):
        put("projects", p, {"name": f"Inspection {p}", "domain": ORG, "ownerOrg": ORG, "assetId": A1, "inspectionDate": "2026-06-01"})
        put("tags", f"{p}-tags", {"projectId": p, "tags": [{"id": "hs", "tag": "Hotspot", "status": "active", "levels": [{"level": 1}, {"level": 2}, {"level": 3}]}]})
    put("images", f"{RUN}-img", {"projectId": P1, "assetId": A1, "domain": ORG, "name": "img.jpg", "width": 100, "height": 100})
    put("evidence", f"{RUN}-ev", {"source": {"collection": "images", "id": f"{RUN}-img"}, "projectId": P1, "assetId": A1, "domain": ORG})
    put("images", f"{RUN}-img4", {"projectId": P4, "assetId": A1, "domain": ORG, "name": "img.jpg", "width": 100, "height": 100})
    put("evidence", f"{RUN}-ev4", {"source": {"collection": "images", "id": f"{RUN}-img4"}, "projectId": P4, "assetId": A1, "domain": ORG})
    time.sleep(6)

    print("Types")
    t = api("eng", "GET", f"/v1/orgs/{ORG}/qualification-types").json()
    keys = [x["key"] for x in t.get("types", [])]
    check(f"the solar pack's and the default's ({len(keys)})", "thermography-l3" in keys and "chartered-engineer" in keys and not t.get("signingNeedsQualification"))
    r = api("eng", "POST", f"/v1/orgs/{ORG}/qualification-types", {"name": "Site HV authorisation", "tiers": ["T3"]})
    r2 = api("adm", "POST", f"/v1/orgs/{ORG}/qualification-types", {"name": "Site HV authorisation", "tiers": ["T3"]})
    check(f"the administrator adds its own, nobody else ({r.status_code}, {r2.status_code})", r.status_code == 403 and r2.status_code == 201)

    print("Adding and verifying")
    r = api("eng", "POST", f"/v1/orgs/{ORG}/qualifications", {"type": "thermography-l2", "issuer": "Made-up Thermography Board", "number": "TH-2-001", "expires": iso(365)})
    q_eng = r.json().get("id")
    check(f"one's own waits for verification ({r.status_code} {r.json().get('status')})", r.status_code == 201 and r.json().get("status") == "pending")
    check("who verifies is told", mail(PEOPLE["adm"][0], "Qualification to verify"))
    r = api("eng", "POST", f"/v1/qualifications/{q_eng}/verify", {"accept": True})
    check(f"not by themselves ({r.status_code})", r.status_code == 403)
    r = api("adm", "POST", f"/v1/qualifications/{q_eng}/verify", {"accept": False})
    check(f"turning one down needs a reason ({r.status_code})", r.status_code == 400)
    r = api("adm", "POST", f"/v1/qualifications/{q_eng}/verify", {"accept": True})
    check(f"the administrator verifies it, and they're told ({r.status_code})", r.status_code == 200 and mail(PEOPLE["eng"][0], "was verified"))
    r = api("eng2", "POST", f"/v1/orgs/{ORG}/qualifications", {"type": "thermography-l3", "issuer": "Made-up Thermography Board", "validFrom": iso(-800), "expires": iso(-30)})
    api("adm", "POST", f"/v1/qualifications/{r.json().get('id')}/verify", {"accept": True})
    mine = api("eng2", "GET", "/v1/me/qualifications").json().get("qualifications", [])
    check("an expired one shows as expired", mine and mine[0].get("expired") is True)

    print("Signing, qualifications not needed yet")
    r1 = report(P1)
    api("insp", "POST", f"/v1/html-reports/{r1}/lock", {"lock": True})     # signed only when locked (the security review of 2026-11-30, I3)
    s = api("eng2", "GET", f"/v1/inspections/{P1}/signing", report=r1).json()
    check(f"T2, and they may sign without a valid one ({s.get('tier')}, {s.get('sign', {}).get('ok')})", s.get("tier") == "T2" and s.get("sign", {}).get("ok") is True)
    r = api("insp", "POST", f"/v1/reports/{r1}/reviewed", {"type": "approver"})
    check(f"not someone without approve rights ({r.status_code})", r.status_code == 403)

    print("Signing needs a qualification")
    r = api("eng", "PATCH", f"/v1/orgs/{ORG}/signing-settings", {"qualifications": True})
    r2 = api("adm", "PATCH", f"/v1/orgs/{ORG}/signing-settings", {"qualifications": True})
    check(f"switched on by the administrator only ({r.status_code}, {r2.status_code})", r.status_code == 403 and r2.status_code == 200)
    time.sleep(6)
    r = api("eng2", "POST", f"/v1/reports/{r1}/reviewed", {"type": "approver"})
    check(f"an expired certificate blocks signing ({r.status_code}: {r.json().get('error', r.json().get('message', ''))[:60]!r})", r.status_code == 403)
    r = api("eng", "POST", f"/v1/reports/{r1}/reviewed", {"type": "approver"})
    mark = next((a for a in (get("reports", r1) or {}).get("approver", []) if a.get("id") == uid["eng"]), {})
    check(f"a verified one signs, and the signature records it ({r.status_code}; {mark.get('qualification', {}).get('name')})",
          r.status_code == 200 and mark.get("tier") == "T2" and mark.get("qualification", {}).get("name") == "Thermography Level 2")
    own = api("eng", "POST", f"/v1/inspections/{P2}/html-reports", {"name": "Mine"}).json()["id"]
    api("eng", "POST", f"/v1/html-reports/{own}/lock", {"lock": True})
    r = api("eng", "POST", f"/v1/reports/{own}/reviewed", {"type": "approver"})
    check(f"the author never approves their own report ({r.status_code})", r.status_code == 403)

    print("T3: a finding at the highest severity")
    # (its own inspection: the first one sealed when it was signed, as a locked report is)
    r = api("insp", "POST", "/v1/findings", {"evidenceId": f"{RUN}-ev4", "geometry": {"shape": "rectangle", "points": [10, 10, 40, 10, 40, 40, 10, 40]},
                                             "defectClass": "Hotspot", "severity": 3})
    s = api("eng", "GET", f"/v1/inspections/{P4}/signing").json()
    check(f"the inspection becomes T3 ({r.status_code}; {s.get('tier')}: {s.get('why')!r})", s.get("tier") == "T3" and "highest severity" in s.get("why", ""))
    r4 = report(P4)
    api("insp", "POST", f"/v1/html-reports/{r4}/lock", {"lock": True})
    r = api("eng", "POST", f"/v1/reports/{r4}/reviewed", {"type": "approver"})
    check(f"its report isn't sealed on one T2 signature ({r.status_code})", r.status_code in (403, 409) and not (get("projects", P4) or {}).get("sealed"))

    print("T3: marked safety / regulatory, two signers")
    r = api("insp", "POST", f"/v1/inspections/{P2}/tier", {"tier": "T3", "reason": "Regulator submission"})
    r2 = api("eng", "POST", f"/v1/inspections/{P2}/tier", {"tier": "T3"})
    r3 = api("eng", "POST", f"/v1/inspections/{P2}/tier", {"tier": "T3", "reason": "Regulator submission"})
    check(f"marked by someone who may approve, with a reason ({r.status_code}, {r2.status_code}, {r3.status_code})", r.status_code == 403 and r2.status_code == 400 and r3.json().get("tier") == "T3")
    r2r = report(P2)
    api("insp", "POST", f"/v1/html-reports/{r2r}/lock", {"lock": True})
    r = api("eng", "POST", f"/v1/reports/{r2r}/reviewed", {"type": "approver"})
    check(f"a T2 qualification doesn't sign T3 ({r.status_code})", r.status_code == 403)
    a = api("adm", "POST", f"/v1/orgs/{ORG}/qualifications", {"uid": uid["eng"], "type": "chartered-engineer", "issuer": "Made-up Institution", "expires": iso(700)})
    b = api("adm", "POST", f"/v1/orgs/{ORG}/qualifications", {"uid": uid["eng2"], "type": "thermography-l3", "issuer": "Made-up Thermography Board", "expires": iso(400)})
    check(f"the administrator records them for people, verified ({a.json().get('status')}, {b.json().get('status')})", a.json().get("status") == "verified" and b.json().get("status") == "verified")
    r = api("eng", "POST", f"/v1/reports/{r2r}/reviewed", {"type": "approver"})
    check(f"the first T3 signature ({r.status_code})", r.status_code == 200 and r.json().get("tier") == "T3")
    check(f"not sealed on one ({(get('projects', P2) or {}).get('sealed')})", not (get("projects", P2) or {}).get("sealed"))
    r = api("eng2", "POST", f"/v1/reports/{r2r}/reviewed", {"type": "approver"})
    r2 = api("insp", "POST", f"/v1/html-reports/{r2r}/lock", {"lock": True})
    seal = db.execute("select data from records where kind = 'seals' and data->>'projectId' = %s", (P2,)).fetchone()
    names = sorted(x.get("qualification", {}).get("name", "") for x in (seal[0]["approvers"] if seal else []))
    check(f"the second signer seals it, the seal records both qualifications ({r.status_code}, {r2.status_code}; {names})",
          r.status_code == 200 and (r.json().get("sealed") or r2.json().get("sealed")) and names == ["Chartered Engineer", "Thermography Level 3"])

    print("Frozen first, then signed (as the report screen does)")
    r3 = report(P3)
    f = api("insp", "POST", f"/v1/html-reports/{r3}/lock", {"lock": True})
    r = api("eng", "POST", f"/v1/reports/{r3}/reviewed", {"type": "approver"})
    check(f"the approver's signature seals it ({f.status_code}, {r.status_code}; {r.json().get('sealed')})", r.status_code == 200 and r.json().get("sealed", {}).get("revision") == 1
          and (get("projects", P3) or {}).get("sealed", {}).get("revision") == 1)

    print("Readiness")
    c = next((x for x in api("adm", "GET", f"/v1/orgs/{ORG}/readiness").json().get("checks", []) if x["id"] == "qualifications"), {})
    check(f"says who can't sign ({c.get('status')}: {c.get('label')!r})", c.get("status") in ("ok", "warning"))
finally:
    for p in (P1, P2, P3, P4):
        db.execute("delete from records where kind in ('findings', 'reports', 'seals', 'change_requests', 'finding_versions', 'annotations', 'tags') "
                   "and (data->>'projectId' = %s or data->'reportData'->>'projectId' = %s)", (p, p))
    db.execute("delete from records where kind in ('qualifications', 'accountability') and data->>'orgId' = %s", (ORG,))
    db.execute("delete from records where id like %s", (f"{RUN}%",))
    db.execute("delete from records where kind in ('role_grants', 'memberships', 'functional_roles') and data->>'orgId' = %s", (ORG,))
    for w, d in saved.items():
        if d is None:
            db.execute("delete from records where kind = 'users' and id = %s", (uid[w],))
        else:
            put("users", uid[w], d)

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
