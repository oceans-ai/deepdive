"""Leavers and handover (functions/src/api/handover.ts; identity D3; blueprint 14.7) through the platform API on
Postgres: an administrator starts a handover for someone leaving; the pack lists what they are accountable for, their
open items and recent decisions; successors are checked (no contractors unless allowed, not themself) and accept
(declining sends the scope back); the leaving day with a scope still waiting holds the exit; once all is taken over
they leave: their membership ends, the successor has the scope (and its open inspection), their T3 signature on an
unsealed report is removed for a fresh one, the deputy slot they held is flagged empty, their sign-in sessions end.
An unplanned exit ends a handover under way.

Needs the dev stack's Postgres profile (keycloak, api-pg, jobs, mail). Made-up organisation; removes it.

    docker run --rm --network host -v "$PWD/dev/smoke:/smoke:ro" python:3.11-slim bash -c \
      "pip install -q requests 'psycopg[binary]==3.2.3' && python /smoke/handover_api_smoke.py"
"""
import json, time
import psycopg, requests

KC, API, MAIL = "http://localhost:8180", "http://localhost:5014", "http://localhost:8026"
PG = "postgresql://deepdive:local-dev-password@localhost:5434/deepdive"
PEOPLE = {"adm": ("tester@example.com", "6xe9MyB81TGS9tHNhrka8941qKy2"), "lea": ("reviewer@example.com", "rW3FsZCMmoLBRURZF00RIwqBcxFJ"),
          "suc": ("client@client.example", "4XMUzLzExLLxpmra3pj0MmtjQOyD"), "con": ("engineer@example.com", "2f02x5zQy3TtF3FxBpgtQ77EfzIo")}
uid = {w: u for w, (_, u) in PEOPLE.items()}
RUN = f"ho{int(time.time()) % 100000}"
ORG, S1, A1, P1, R1 = f"{RUN}.example", f"{RUN}-site", f"{RUN}-asset", f"{RUN}-insp", f"{RUN}-report"
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}")


def sign_in(email):
    return requests.post(f"{KC}/realms/deepdive/protocol/openid-connect/token", data={"grant_type": "password", "client_id": "deepdive-app", "username": email,
                                                                                      "password": "local-dev-password"}, timeout=30).json()["access_token"]


tok = {w: sign_in(e) for w, (e, _) in PEOPLE.items()}
api = lambda who, method, path, body=None, **q: requests.request(method, f"{API}{path}", json=body, params=q, headers={"Authorization": f"Bearer {tok[who]}"}, timeout=60)
db = psycopg.connect(PG, autocommit=True)
put = lambda kind, id, data: db.execute("insert into records (kind, id, data) values (%s, %s, %s) on conflict (kind, id) do update set data = excluded.data",
                                        (kind, id, json.dumps(data)))
get = lambda kind, id: (db.execute("select data from records where kind = %s and id = %s", (kind, id)).fetchone() or [None])[0]
iso = lambda secs_from_now: {"$time": time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime(time.time() + secs_from_now))}
now = iso(-60)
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


def kc_sessions(u):
    h = {"Authorization": "Bearer " + requests.post(f"{KC}/realms/master/protocol/openid-connect/token", data={
        "grant_type": "password", "client_id": "admin-cli", "username": "admin", "password": "local-dev-admin"}, timeout=30).json()["access_token"]}
    return requests.get(f"{KC}/admin/realms/deepdive/users/{u}/sessions", headers=h, timeout=30).json()


acc = lambda: api("adm", "GET", f"/v1/orgs/{ORG}/accountability").json()
holder = lambda kind, id: [r["uid"] for r in acc().get("current", []) if r["scope"] == {"kind": kind, "id": id}]
try:
    for w, name in (("adm", "Made-up Admin"), ("lea", "Made-up Leaver"), ("suc", "Made-up Successor"), ("con", "Made-up Contractor")):
        put("users", uid[w], {**(saved[w] or {}), "email": PEOPLE[w][0], "displayName": name})
    put("organisations", ORG, {"name": f"Plant owner {RUN}", "accessModel": "grants", "kind": "enterprise", "memberIds": [], "roles": {}})
    for k, p in {"org-admin": ["administer", "manage-access", "view"], "accountable-owner": ["view", "review", "approve", "manage-access"],
                 "viewer": ["view"], "engineer": ["view", "contribute", "review"]}.items():
        put("functional_roles", f"{ORG}--{k}", {"orgId": ORG, "key": k, "name": "Asset Manager" if k == "accountable-owner" else k, "permissions": p, "version": 1,
                                                **({"accountable": True} if k == "accountable-owner" else {})})
    for w, typ in (("adm", "employee"), ("lea", "employee"), ("suc", "employee"), ("con", "contractor")):
        put("memberships", f"{ORG}--{uid[w]}", {"uid": uid[w], "orgId": ORG, "type": typ, "status": "active", "start": now})
    grant = lambda gid, w, role, scope: put("role_grants", gid, {"uid": uid[w], "orgId": ORG, "membershipId": f"{ORG}--{uid[w]}", "roleId": f"{ORG}--{role}",
                                                                  "scope": scope, "start": now})
    grant(f"{RUN}-g-adm", "adm", "org-admin", {"kind": "org", "id": ORG})
    grant(f"{RUN}-g-adm-ao", "adm", "accountable-owner", {"kind": "org", "id": ORG})
    grant(f"{RUN}-g-lea-site", "lea", "accountable-owner", {"kind": "site", "id": S1})
    grant(f"{RUN}-g-lea-asset", "lea", "accountable-owner", {"kind": "asset", "id": A1})
    grant(f"{RUN}-g-lea-team", "lea", "engineer", {"kind": "inspection", "id": P1})
    grant(f"{RUN}-g-suc", "suc", "viewer", {"kind": "org", "id": ORG})
    grant(f"{RUN}-g-con", "con", "viewer", {"kind": "org", "id": ORG})
    put("sites", S1, {"name": f"Solar plant {RUN}", "domain": ORG, "ownerOrg": ORG})
    put("assets", A1, {"assetName": f"Block {RUN}", "domain": ORG, "ownerOrg": ORG, "siteId": S1})
    put("projects", P1, {"name": f"Inspection {RUN}", "domain": ORG, "assetId": A1, "people": {}})
    put("reports", R1, {"reportData": {"projectId": P1}, "freeze": False, "approver": [{"id": uid["lea"], "time": now, "tier": "T3", "name": "Made-up Leaver"}]})
    put("change_requests", f"{RUN}-cr-open", {"projectId": P1, "status": "open", "raisedBy": uid["suc"], "raisedAt": now, "items": []})
    put("change_requests", f"{RUN}-cr-done", {"projectId": P1, "status": "declined", "decidedBy": uid["lea"], "decidedAt": now, "note": "Made-up: the wording stays"})
    time.sleep(6)
    a = acc()
    org_rec = next(r for r in a["current"] if r["scope"] == {"kind": "org", "id": ORG})
    check("set up: the leaver is Accountable Owner of the site and the asset",
          holder("site", S1) == [uid["lea"]] and holder("asset", A1) == [uid["lea"]])
    check("…and the administrator makes them a deputy for the organisation",
          api("adm", "POST", f"/v1/accountability/{org_rec['id']}/deputies", {"uid": uid["lea"]}).status_code == 200)

    print("Starting a handover")
    check("someone who doesn't manage access can't start one for someone else",
          api("suc", "POST", f"/v1/orgs/{ORG}/handovers", {"uid": uid["lea"], "leaveOn": iso(86400)}).status_code == 403)
    check("leaving needs a day", api("adm", "POST", f"/v1/orgs/{ORG}/handovers", {"uid": uid["lea"]}).status_code == 400)
    r = api("adm", "POST", f"/v1/orgs/{ORG}/handovers", {"uid": uid["lea"], "kind": "leaving", "leaveOn": iso(86400)})
    check(f"the administrator starts one ({r.status_code} {r.text[:100] if r.status_code != 201 else ''})", r.status_code == 201)
    h = r.json()
    HID = h.get("id")
    check(f"the pack: the two scopes ({[s['scopeName'] for s in h.get('scopes', [])]})", len(h.get("scopes", [])) == 2)
    oi = h.get("openItems", {})
    check(f"…an open inspection, a signature, an open change request, a deputy slot ({len(oi.get('inspections', []))}, {len(oi.get('signatures', []))}, "
          f"{len(oi.get('changeRequests', []))}, {len(oi.get('deputyFor', []))})",
          len(oi.get("inspections", [])) == 1 and len(oi.get("signatures", [])) == 1 and len(oi.get("changeRequests", [])) == 1 and len(oi.get("deputyFor", [])) == 1)
    check(f"…and their recent decision with its note ({h.get('decisions', [{}])[0].get('note') if h.get('decisions') else None})",
          any(d.get("note") == "Made-up: the wording stays" for d in h.get("decisions", [])))
    check("the leaver is told", mail(PEOPLE["lea"][0], "Handover started"))
    check("a second one for them is refused", api("adm", "POST", f"/v1/orgs/{ORG}/handovers", {"uid": uid["lea"], "leaveOn": iso(86400)}).status_code == 409)
    check("the leaver sees their own", api("lea", "GET", f"/v1/handovers/{HID}").status_code == 200)
    check("someone else doesn't", api("con", "GET", f"/v1/handovers/{HID}").status_code == 403)

    print("Successors")
    site, asset = {"kind": "site", "id": S1}, {"kind": "asset", "id": A1}
    r = api("adm", "PUT", f"/v1/handovers/{HID}/successor", {"scope": site, "uid": uid["con"]})
    check(f"a contractor is refused where the organisation doesn't allow them ({r.status_code})", r.status_code == 409)
    check("the leaver isn't their own successor", api("adm", "PUT", f"/v1/handovers/{HID}/successor", {"scope": site, "uid": uid["lea"]}).status_code == 409)
    r = api("lea", "PUT", f"/v1/handovers/{HID}/successor", {"scope": site, "uid": uid["suc"]})
    check(f"the leaver names a colleague for the site ({r.status_code})", r.status_code == 200)
    check("the successor is told", mail(PEOPLE["suc"][0], "handing"))
    m = api("suc", "GET", "/v1/me/handovers").json()
    check(f"it waits for them on their own list ({[x.get('scopeName') for x in m.get('toAccept', [])]})", any(x["scope"] == site for x in m.get("toAccept", [])))
    check("only the successor accepts", api("adm", "POST", f"/v1/handovers/{HID}/accept", {"scope": site}).status_code == 403)
    r = api("suc", "POST", f"/v1/handovers/{HID}/accept", {"scope": site})
    check(f"the successor accepts ({r.status_code} {r.text[:100] if r.status_code != 200 else ''})", r.status_code == 200)
    check("the site's Accountable Owner is now the successor", holder("site", S1) == [uid["suc"]])
    hist = [x for x in acc().get("history", []) if x["scope"] == site and x["uid"] == uid["lea"]]
    check(f"the leaver's accountability for it ended as a handover ({[x.get('endedBy') for x in hist]})", any(x.get("endedBy") == "handover" for x in hist))

    print("The leaving day, with a scope still waiting")
    put("handovers", HID, {**get("handovers", HID), "leaveOn": iso(-60)})
    l = api("adm", "GET", f"/v1/orgs/{ORG}/handovers").json()
    h = next((x for x in l.get("handovers", []) if x["id"] == HID), {})
    check(f"the exit is held ({h.get('status')})", h.get("status") == "held")
    check("the administrator is told", mail(PEOPLE["adm"][0], "held until"))
    check("the leaver keeps access meanwhile", api("lea", "GET", f"/v1/handovers/{HID}").status_code == 200
          and get("memberships", f"{ORG}--{uid['lea']}").get("status") == "active")

    print("The last scope")
    api("adm", "PUT", f"/v1/handovers/{HID}/successor", {"scope": asset, "uid": uid["suc"]})
    r = api("suc", "POST", f"/v1/handovers/{HID}/decline", {"scope": asset, "note": "Made-up: too much on"})
    check(f"the successor may decline ({r.status_code})", r.status_code == 200)
    check("…the leaver is told", mail(PEOPLE["lea"][0], "declined"))
    check("…and the scope waits again", next(s for s in api("adm", "GET", f"/v1/handovers/{HID}").json()["scopes"] if s["scope"] == asset).get("successor") is None)
    api("adm", "PUT", f"/v1/handovers/{HID}/successor", {"scope": asset, "uid": uid["suc"]})
    r = api("suc", "POST", f"/v1/handovers/{HID}/accept", {"scope": asset})
    check(f"named again, they accept ({r.status_code})", r.status_code == 200)
    time.sleep(2)
    h = get("handovers", HID)
    check(f"the handover is done ({h.get('status')})", h.get("status") == "done")
    ms = get("memberships", f"{ORG}--{uid['lea']}")
    check(f"the leaver's membership has ended ({ms.get('status')}), they aren't deleted", ms.get("status") == "ended" and get("users", uid["lea"]) is not None)
    check("the asset's Accountable Owner is the successor", holder("asset", A1) == [uid["suc"]])
    team = db.execute("select data from records where kind = 'role_grants' and data->>'uid' = %s and data->'scope'->>'id' = %s", (uid["suc"], P1)).fetchall()
    check(f"the successor took the leaver's place on the open inspection ({len(team)})", len(team) == 1 and team[0][0].get("via") == f"handover:{HID}")
    rep = get("reports", R1)
    check(f"the leaver's T3 signature on the unsealed report was removed for a fresh one ({len(rep.get('approver', []))}, {len(rep.get('reopened', []))})",
          not rep.get("approver") and rep.get("reopened", [{}])[0].get("uid") == uid["lea"])
    o = next(r for r in acc()["current"] if r["scope"] == {"kind": "org", "id": ORG})
    gaps = get("accountability", o["id"]).get("deputyGaps", [])
    check(f"their deputy slot is empty and flagged ({len(o.get('deputies', []))}, {len(gaps)})", not o.get("deputies") and gaps and gaps[0]["uid"] == uid["lea"])
    check(f"their sign-in sessions ended ({len(kc_sessions(uid['lea']))})", len(kc_sessions(uid["lea"])) == 0)

    print("An unplanned exit")
    r = api("adm", "POST", f"/v1/orgs/{ORG}/handovers", {"uid": uid["con"], "kind": "leaving", "leaveOn": iso(30 * 86400)})
    H2 = r.json().get("id")
    check("a handover is under way for the contractor", r.status_code == 201)
    r = api("adm", "DELETE", f"/v1/orgs/{ORG}/members/{uid['con']}")
    check(f"the administrator removes them at once ({r.status_code})", r.status_code == 200)
    check(f"the handover ended with it ({(get('handovers', H2) or {}).get('status')})", (get("handovers", H2) or {}).get("status") == "ended-early")
finally:
    db.execute("delete from records where id like %s or id like %s or (kind in ('memberships', 'role_grants', 'functional_roles', 'accountability', 'handovers') and data->>'orgId' = %s)",
               (f"{RUN}%", f"{ORG}%", ORG))
    for w in PEOPLE:
        if saved[w] is not None:
            put("users", uid[w], saved[w])
    print(f"\n{sum(results)}/{len(results)} passed")
    raise SystemExit(0 if all(results) else 1)
