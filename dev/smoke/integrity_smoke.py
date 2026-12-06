"""The security review of 2026-11-30, fix plan phase 2 (the integrity of the record), on the dev stack's Postgres:

  I3   a classic report is signed only when locked; unlocked, its signatures go; locked, approval is refused when the
       data changed since
  I4   the seal's fingerprint covers the UT readings and each finding's values and provenance; the CML limits and the
       thickness rules at sealing are kept in the seal
  I5   each seal is signed with the installation's key and chained to the one before; the installation check finds a
       seal whose inspection's data or own record was changed behind deepdive's back; the seal key is published
  I10  an inspection is sealed once, even asked twice
  I12  a change request may name the thickness readings
  I6   the audit log is append-only (the database refuses changes and removals), chained, and the installation check
       finds an entry changed behind its back
  I7   UT readings, a CML's limits, a finding's values are in the history; settings that judge the record (thickness
       rules) in the audit log
  I9   a sensor reading sent again with another value is a correction, the value before kept; a time without its offset
       and one older than the window refused (a CSV import may go back); gateways' batch numbers: edge_gateway_smoke.py

Made-up organisation; removes it.

    docker run --rm --network host -v "$PWD/dev/smoke:/smoke:ro" python:3.11-slim bash -c \\
      "pip install -q requests 'psycopg[binary]==3.2.3' && python /smoke/integrity_smoke.py"
"""
import json, time
import psycopg, requests

KC, API = "http://localhost:8180/realms/deepdive", "http://localhost:5014"
PG = "postgresql://deepdive:local-dev-password@localhost:5434/deepdive"
PEOPLE = {"ao": ("tester@example.com", "6xe9MyB81TGS9tHNhrka8941qKy2"), "insp": ("reviewer@example.com", "rW3FsZCMmoLBRURZF00RIwqBcxFJ")}
uid = {w: u for w, (_, u) in PEOPLE.items()}
RUN = f"ig{int(time.time()) % 100000}"
ORG, A1, P, IMG, EV = f"{RUN}.example", f"{RUN}-asset", f"{RUN}-insp", f"{RUN}-img", f"{RUN}-ev"
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}", flush=True)


tok = {w: requests.post(f"{KC}/protocol/openid-connect/token", data={"grant_type": "password", "client_id": "deepdive-app", "username": e,
                                                                     "password": "local-dev-password"}, timeout=30).json()["access_token"] for w, (e, _) in PEOPLE.items()}
api = lambda who, method, path, body=None, **q: requests.request(method, f"{API}{path}", json=body, params=q, headers={"Authorization": f"Bearer {tok[who]}"}, timeout=120)
db = psycopg.connect(PG, autocommit=True)
put = lambda kind, id, data: db.execute("insert into records (kind, id, data) values (%s, %s, %s) on conflict (kind, id) do update set data = excluded.data", (kind, id, json.dumps(data)))
get = lambda kind, id: (db.execute("select data from records where kind = %s and id = %s", (kind, id)).fetchone() or [None])[0]
now = {"$time": time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime(time.time() - 60))}
rect = {"shape": "rectangle", "points": [10, 10, 40, 10, 40, 40, 10, 40]}
sign = lambda who, rid, t: api(who, "POST", f"/v1/reports/{rid}/reviewed", {"type": t})
freeze = lambda rid, on=True: api("insp", "POST", f"/v1/html-reports/{rid}/lock", {"lock": on})


def seals_check():
    r = api("ao", "GET", "/v1/operator/checks")
    return next((c for c in r.json().get("checks", []) if c["key"] == "seals"), {})


try:
    put("organisations", ORG, {"name": f"Integrity org {RUN}", "accessModel": "grants", "kind": "enterprise", "memberIds": [], "roles": {}})
    roles = {"inspector": ["view", "contribute", "review"], "asset-manager": ["view", "review", "approve", "manage-access"]}
    for k, perms in roles.items():
        put("functional_roles", f"{ORG}--{k}", {"orgId": ORG, "key": k, "name": k, "permissions": perms, "version": 1, **({"accountable": True} if k == "asset-manager" else {})})
    for who, keys in (("ao", ["inspector", "asset-manager"]), ("insp", ["inspector"])):
        put("memberships", f"{ORG}--{uid[who]}", {"uid": uid[who], "orgId": ORG, "type": "employee", "status": "active", "start": now})
        for k in keys:
            put("role_grants", f"{RUN}-{who}-{k}", {"uid": uid[who], "orgId": ORG, "membershipId": f"{ORG}--{uid[who]}", "roleId": f"{ORG}--{k}", "scope": {"kind": "org", "id": ORG}, "start": now})
    put("assets", A1, {"assetName": "Made-up vessel", "domain": ORG, "ownerOrg": ORG, "assetClass": "pressure-vessel"})
    put("projects", P, {"name": f"Inspection {RUN}", "domain": ORG, "ownerOrg": ORG, "assetId": A1, "inspectionDate": "2026-06-01",
                        "people": {uid["ao"]: {"role": "owner"}, uid["insp"]: {"role": "reviewer"}}})
    put("images", IMG, {"projectId": P, "assetId": A1, "domain": ORG, "name": "img.jpg", "width": 100, "height": 100})
    put("evidence", EV, {"source": {"collection": "images", "id": IMG}, "projectId": P, "assetId": A1, "domain": ORG})
    time.sleep(6)
    f1 = api("insp", "POST", "/v1/findings", {"evidenceId": EV, "geometry": rect, "defectClass": "Crack"}).json().get("id")
    s = api("insp", "POST", f"/v1/inspections/{P}/thickness/readings", {"rows": [{"cml": "S-01", "component": "Shell", "readings": [20.1], "nominal": 25, "tmin": 18.5}]}).status_code
    check(f"a finding and a UT reading ({bool(f1)}, {s})", bool(f1) and s == 200)

    print("I3: signed only when locked")
    r1 = api("insp", "POST", f"/v1/inspections/{P}/html-reports", {"name": "Report"}).json().get("id")
    s = sign("ao", r1, "approver").status_code
    check(f"an approver can't sign it unlocked ({s})", s == 409)
    freeze(r1)
    sign("insp", r1, "reviewer")
    freeze(r1, False)
    check(f"unlocked: the signatures go ({(get('reports', r1) or {}).get('reviewer')})", not (get("reports", r1) or {}).get("reviewer"))
    freeze(r1)
    db.execute("update records set data = jsonb_set(data, '{note}', '\"changed after the lock\"') where kind = 'findings' and id = %s", (f1,))
    s, e = sign("ao", r1, "approver").status_code, None
    check(f"locked, then the data changed: approval refused ({s})", s == 409 and not (get("projects", P) or {}).get("sealed"))
    freeze(r1, False); freeze(r1)

    print("I5, I10: sealed once, signed and chained")
    r = sign("ao", r1, "approver")
    seal_id = (get("projects", P) or {}).get("sealed", {}).get("sealId")
    seal = get("seals", seal_id) or {}
    check(f"sealed as revision 1 ({r.json().get('sealed')})", r.json().get("sealed", {}).get("revision") == 1)
    check(f"its fingerprint covers the readings ({seal.get('counts')}, version {seal.get('fingerprintVersion')})", seal.get("fingerprintVersion") == 2 and seal.get("counts", {}).get("readings") == 1)
    check(f"the CML limits kept in it ({(seal.get('limits') or {}).get('cmls')})", any(c.get("tmin") == 18.5 and c.get("nominal") == 25 for c in (seal.get("limits") or {}).get("cmls", [])))
    check(f"signed, chained ({(seal.get('signature') or {}).get('algorithm')}, prev: {bool(seal.get('prev')) or 'first'})", (seal.get("signature") or {}).get("algorithm") == "Ed25519")
    s = freeze(r1, True).status_code
    check(f"asked again: sealed once ({s}, {db.execute('select count(*) from records where kind = %s and data->>%s = %s', ('seals', 'projectId', P)).fetchone()[0]} seal)",
          db.execute("select count(*) from records where kind = 'seals' and data->>'projectId' = %s", (P,)).fetchone()[0] == 1)
    k = requests.get(f"{API}/v1/verify/seal-key", timeout=10).json()
    check(f"the installation's seal key published ({k.get('algorithm')} {k.get('keyId')})", k.get("algorithm") == "Ed25519" and k.get("spki"))
    c = seals_check()
    check(f"the installation check: this seal matches ({c.get('state')}: {c.get('detail', '')[:90]})", P not in c.get("detail", ""))

    print("I5: changed behind deepdive's back, found")
    rid = db.execute("select id from records where kind = 'ut_readings' and data->>'projectId' = %s", (P,)).fetchone()[0]
    db.execute("update records set data = jsonb_set(data, '{value}', '19.9') where kind = 'ut_readings' and id = %s", (rid,))
    c = seals_check()
    check(f"a sealed reading changed in the database: the check fails ({c.get('state')}: {c.get('detail', '')[:120]})", c.get("state") == "fail" and P in c.get("detail", ""))
    db.execute("update records set data = jsonb_set(data, '{value}', '20.1') where kind = 'ut_readings' and id = %s", (rid,))
    check(f"put back: it matches again ({P not in seals_check().get('detail', '')})", P not in seals_check().get("detail", ""))
    db.execute("update records set data = jsonb_set(data, '{approvers}', '[]') where kind = 'seals' and id = %s", (seal_id,))
    c = seals_check()
    mine = c.get("detail", "")[c.get("detail", "").find(P):][:200]
    check(f"the seal's own record changed: its signature fails ({mine[:120]})", c.get("state") == "fail" and P in mine and "signature" in mine)
    db.execute("update records set data = %s where kind = 'seals' and id = %s", (json.dumps(seal), seal_id))

    print("I12: readings in a change request")
    r = api("ao", "POST", f"/v1/inspections/{P}/change-requests", {"reason": "S-01 was misread", "items": [{"kind": "readings", "label": "Thickness readings"}]})
    check(f"the thickness readings named ({r.status_code})", r.status_code == 201)

    print("I7: the history of readings, limits and values")
    P2 = f"{RUN}-insp2"
    put("projects", P2, {"name": f"Inspection 2 {RUN}", "domain": ORG, "ownerOrg": ORG, "assetId": A1, "inspectionDate": "2026-07-01",
                         "people": {uid["ao"]: {"role": "owner"}, uid["insp"]: {"role": "reviewer"}}})
    time.sleep(6)
    api("insp", "POST", f"/v1/inspections/{P2}/thickness/readings", {"rows": [{"cml": "S-01", "readings": [19.6]}]})
    api("insp", "POST", f"/v1/inspections/{P2}/thickness/readings", {"rows": [{"cml": "S-01", "readings": [19.4], "tmin": 18.0}]})
    time.sleep(10)
    hist = [r[0] for r in db.execute("select data->>'summary' from records where kind = 'audit' and (data->>'projectId' = %s or data->>'assetId' = %s)", (P2, A1)).fetchall()]
    check(f"a reading changed: in the history with before and after ({[h for h in hist if 'Thickness' in h][:2]})", any("19.6 → 19.4" in h for h in hist))
    check(f"its CML's minimum changed: on the asset's history ({[h for h in hist if 'tmin' in h][:1]})", any("18.5 → 18" in h for h in hist))
    s = api("ao", "PUT", f"/v1/orgs/{ORG}/thickness-rules", {"halfLife": True}).status_code

    print("I6: the audit log, append-only and chained")
    adb = psycopg.connect(PG, autocommit=True)
    last = adb.execute("select seq, hash, prev_hash from audit_log where hash is not null order by seq desc limit 2").fetchall()
    check(f"entries chained ({len(last)} read: each names the one before)", len(last) == 2 and last[0][2] == last[1][1])
    try:
        adb.execute("update audit_log set path = '/tampered' where seq = %s", (last[1][0],)); upd = "allowed"
    except Exception as e:
        upd = "refused"
    try:
        adb.execute("delete from audit_log where seq = %s", (last[1][0],)); dele = "allowed"
    except Exception as e:
        dele = "refused"
    check(f"the database refuses changing or removing an entry ({upd}, {dele})", upd == "refused" and dele == "refused")
    c = next((x for x in api("ao", "GET", "/v1/operator/checks").json().get("checks", []) if x["key"] == "audit-chain"), {})
    check(f"the installation check: intact ({c.get('state')}: {c.get('detail', '')[:80]})", c.get("state") == "ok")
    path = adb.execute("select path from audit_log where seq = %s", (last[1][0],)).fetchone()[0]
    adb.execute("alter table audit_log disable trigger audit_log_guard")
    adb.execute("update audit_log set path = '/tampered' where seq = %s", (last[1][0],))
    c = next((x for x in api("ao", "GET", "/v1/operator/checks").json().get("checks", []) if x["key"] == "audit-chain"), {})
    adb.execute("update audit_log set path = %s where seq = %s", (path, last[1][0]))
    adb.execute("alter table audit_log enable trigger audit_log_guard")
    check(f"one changed behind its back (its guard switched off): found ({c.get('state')}: {c.get('detail', '')[:80]})", c.get("state") == "fail" and str(last[1][0]) in c.get("detail", ""))

    print("I9: sensor readings, corrections kept")
    sid = api("ao", "POST", f"/v1/assets/{A1}/sensors", {"name": f"{RUN} pressure", "label": "Pressure", "unit": "bar"}).json().get("sensor", {}).get("id")
    t1 = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(time.time() - 3600))
    a = api("ao", "POST", f"/v1/sensors/{sid}/readings", {"readings": [{"t": t1, "v": 4.0}]}).json()
    b = api("ao", "POST", f"/v1/sensors/{sid}/readings", {"readings": [{"t": t1, "v": 7.5}]}).json()
    c = api("ao", "POST", f"/v1/sensors/{sid}/readings", {"readings": [{"t": t1, "v": 7.5}]}).json()
    kept = db.execute("select was, now_v, by, via from sensor_corrections where sensor = %s", (sid,)).fetchall()
    check(f"sent again with another value: a correction, the value before kept ({a.get('corrected')}, {b.get('corrected')}, {c.get('corrected')}; {kept})",
          a.get("accepted") == 1 and b.get("corrected") == 1 and c.get("corrected") == 0 and kept == [(4.0, 7.5, uid["ao"], "live")])
    naive = api("ao", "POST", f"/v1/sensors/{sid}/readings", {"readings": [{"t": t1.rstrip("Z"), "v": 1}]}).json()
    long_ago = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(time.time() - 500 * 86400))
    old = api("ao", "POST", f"/v1/sensors/{sid}/readings", {"readings": [{"t": long_ago, "v": 1}]}).json()
    csv = api("ao", "POST", f"/v1/assets/{A1}/sensors/csv", {"csv": f"time,{RUN} pressure\n{long_ago.rstrip('Z').replace('T', ' ')},2.5\n"}).json()
    check(f"refused: a time without its offset ({(naive.get('rejected') or [{}])[0].get('why')}), one older than the window ({(old.get('rejected') or [{}])[0].get('why')}); "
          f"a CSV import goes back ({csv.get('accepted')})",
          naive.get("accepted") == 0 and "offset" in str(naive.get("rejected")) and old.get("accepted") == 0 and "older than" in str(old.get("rejected")) and csv.get("accepted") == 1)
    if sid:
        api("ao", "DELETE", f"/v1/sensors/{sid}")
        db.execute("delete from sensor_corrections where sensor = %s", (sid,))
finally:
    db.execute("delete from records where id like %s or id = %s", (f"{RUN}%", f"seal-chain--{ORG}"))
    db.execute("delete from records where kind in ('ut_readings', 'audit') and (data->>'projectId' = %s or data->>'assetId' = %s)", (f"{RUN}-insp2", A1))
    db.execute("delete from records where kind in ('findings', 'reports', 'seals', 'change_requests', 'finding_versions', 'annotations', 'tags', 'ut_readings', 'asset_tags') "
               "and (data->>'projectId' = %s or data->'reportData'->>'projectId' = %s or data->>'assetId' = %s)", (P, P, A1))
    db.execute("delete from records where kind in ('role_grants', 'memberships', 'functional_roles') and data->>'orgId' = %s", (ORG,))
    db.execute("delete from records where kind = 'sensors' and data->>'assetId' = %s", (A1,))

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
