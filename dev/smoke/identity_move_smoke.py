"""Moving an organisation to grants (functions/src/identity/migrate.ts; platform plan, identity A3a) on made-up data in
Postgres: a vendor with two clients, a site, assets and inspection teams (its staff, a client user, and an outsider on
one asset and one inspection). What each person may do everywhere is read through the API before and after the move
and compared: the same, except the differences the move means to make (listed in EXPECTED). Also: what the move
makes (enterprises managed by the vendor, owners, an engagement, a guest), a second move refused, the vendor's
administrator acting for its client's enterprise.

Run by identity_move_smoke.sh (seed and read, move with node, read again and compare, clean up).
"""
import json, sys, threading, time
import psycopg, requests
from websocket import create_connection, WebSocketTimeoutException

KC, API = "http://localhost:8180/realms/deepdive", "http://localhost:5014"
PG = "postgresql://deepdive:local-dev-password@localhost:5434/deepdive"
PEOPLE = {   # the realm's made-up people, with their roles in the made-up vendor
    "owner": ("tester@example.com", "6xe9MyB81TGS9tHNhrka8941qKy2"),
    "engineer": ("engineer@example.com", "2f02x5zQy3TtF3FxBpgtQ77EfzIo"),
    "viewer": ("reviewer@example.com", "rW3FsZCMmoLBRURZF00RIwqBcxFJ"),
    "client": ("client@client.example", "4XMUzLzExLLxpmra3pj0MmtjQOyD"),
    "outsider": ("outsider@other.example", "vPCdsyIw3Akg1Q2aDggI2XXbOUcU"),
}
uid = {w: u for w, (_, u) in PEOPLE.items()}
STATE = "/state/state.json"
mode = sys.argv[1]
db = psycopg.connect(PG, autocommit=True)
put = lambda kind, id, data: db.execute("insert into records (kind, id, data) values (%s, %s, %s) on conflict (kind, id) do update set data = excluded.data",
                                        (kind, id, json.dumps(data)))
get = lambda kind, id: (db.execute("select data from records where kind = %s and id = %s", (kind, id)).fetchone() or [None])[0]


def tokens():
    out = {}
    for who, (email, _) in PEOPLE.items():
        r = requests.post(f"{KC}/protocol/openid-connect/token", data={"grant_type": "password", "client_id": "deepdive-app",
                                                                       "username": email, "password": "local-dev-password"}, timeout=30)
        r.raise_for_status()
        out[who] = r.json()["access_token"]
    return out


def read_all(ids):
    """What each person may do at each target, through the API."""
    tok, out = tokens(), {}
    targets = {"org": ("org", ids["VEN"]), "A0": ("asset", ids["A0"]), "A1": ("asset", ids["A1"]), "A2": ("asset", ids["A2"]),
               "P0": ("inspection", ids["P0"]), "P1": ("inspection", ids["P1"]), "P2": ("inspection", ids["P2"])}
    for who in PEOPLE:
        for name, (k, id) in targets.items():
            r = requests.get(f"{API}/v1/me/permissions", params={k: id}, headers={"Authorization": f"Bearer {tok[who]}"}, timeout=30)
            out[f"{who}@{name}"] = sorted(r.json().get("permissions", [])) if r.status_code == 200 else [f"({r.status_code})"]
    return out


# What the move means to change (person@target: permissions removed, added)
EXPECTED = {
    # the vendor's owner: approving now comes with a team role that approves (owner of P0: Inspection Lead), not
    # with being an administrator ("admin is not approver")
    "owner@org": ({"approve"}, set()), "owner@A0": ({"approve"}, set()), "owner@A1": ({"approve"}, set()),
    "owner@A2": ({"approve"}, set()), "owner@P1": ({"approve"}, set()), "owner@P2": ({"approve"}, set()),
    # a viewer on an inspection's team only views (today anyone on a team could change the inspection)
    "viewer@P1": ({"contribute"}, set()),
}

def scoped(token, kind):
    """The ids in a live scoped list (the dashboard's lists), as the API sends it."""
    ws = create_connection("ws://localhost:5014/v1/live", timeout=10)
    ws.send(json.dumps({"op": "auth", "token": token}))
    ids, end = None, time.time() + 20
    while time.time() < end:
        try:
            m = json.loads(ws.recv())
        except WebSocketTimeoutException:
            continue
        if m.get("op") == "ready":
            ws.send(json.dumps({"op": "sub", "id": "s", "topic": {"type": "scoped", "kind": kind}}))
        if m.get("op") == "change" and m.get("id") == "s" and m.get("reset"):
            ids = {d["id"] for d in m.get("upsert", [])}
            break
    ws.close()
    return ids


def after_move(ids, tok, check):
    """A3b: the API after the move (lists, teams, members, new records)."""
    H = lambda who: {"Authorization": f"Bearer {tok[who]}"}
    api = lambda who, method, path, body=None, **q: requests.request(method, f"{API}{path}", json=body, params=q, headers=H(who), timeout=30)
    perms = lambda who, **q: ",".join(api(who, "GET", "/v1/me/permissions", **q).json().get("permissions", []))
    team = lambda p: (get("projects", ids[p]) or {}).get("people", {})
    mine = lambda ps: {ids[p] for p in ps}

    print("Live lists, from grants")
    run = ids["RUN"]
    for who, want_p, want_a in (("owner", "P0 P1 P2", "A0 A1 A2"), ("engineer", "P0 P1 P2", "A0 A1 A2"), ("viewer", "P0 P1 P2", "A0 A1 A2"),
                                ("client", "P1", "A1"), ("outsider", "P1", "A1")):
        got_p = {x for x in (scoped(tok[who], "projects") or set()) if x.startswith(run)}
        got_a = {x for x in (scoped(tok[who], "assets") or set()) if x.startswith(run)}
        check(f"{who} sees inspections {want_p} and assets {want_a} (got {sorted(x[len(run) + 1:] for x in got_p)}, {sorted(x[len(run) + 1:] for x in got_a)})",
              got_p == mine(want_p.split()) and got_a == mine(want_a.split()))

    print("Teams on grants")
    r = api("engineer", "PUT", f"/v1/inspections/{ids['P1']}/people/{uid['viewer']}", {"role": "reviewer"})
    check(f"the lead makes the team's viewer a reviewer ({r.status_code})", r.status_code == 200 and team("P1").get(uid["viewer"], {}).get("role") == "reviewer"
          and perms("viewer", inspection=ids["P1"]) == "view,contribute,review")
    r = api("engineer", "PUT", f"/v1/inspections/{ids['P1']}/people/{uid['viewer']}", {"role": "editor"})
    check(f"and an editor ({r.status_code})", r.status_code == 200 and team("P1").get(uid["viewer"], {}).get("role") == "editor")
    r = api("viewer", "PUT", f"/v1/inspections/{ids['P1']}/people/{uid['outsider']}", {"role": "approver"})
    check(f"an editor can't make someone an approver (they don't approve) ({r.status_code})", r.status_code == 403)
    r = api("engineer", "DELETE", f"/v1/inspections/{ids['P1']}/people/{uid['outsider']}")
    check(f"the lead takes the outsider off the team ({r.status_code}): their asset grant still shows them the inspection, without review",
          r.status_code == 200 and uid["outsider"] not in team("P1") and perms("outsider", inspection=ids["P1"]) == "view,contribute")
    r = api("engineer", "POST", f"/v1/inspections/{ids['P1']}/owner", {"uid": uid["viewer"]})
    check(f"the lead hands the inspection over ({r.status_code})", r.status_code == 200 and team("P1").get(uid["viewer"], {}).get("role") == "owner"
          and team("P1").get(uid["engineer"], {}).get("role") == "editor")
    ended = db.execute("select count(*) from records where kind = 'role_grants' and data->>'orgId' = %s and data->'scope'->>'id' = %s and data->>'endedBy' is not null",
                       (ids["C1"], ids["P1"])).fetchone()[0]
    check(f"every change is kept: the grants it replaced are ended, not deleted ({ended})", ended >= 4)

    print("Members on grants")
    r = api("owner", "PUT", f"/v1/orgs/{ids['VEN']}/members/{uid['viewer']}", {"role": "engineer"})
    check(f"the owner makes the viewer an engineer ({r.status_code})", r.status_code == 200 and "contribute" in perms("viewer", org=ids["VEN"])
          and (get("organisations", ids["VEN"]) or {}).get("roles", {}).get(uid["viewer"]) == "engineer")
    r = api("owner", "PUT", f"/v1/orgs/{ids['VEN']}/members/{uid['viewer']}", {"role": "client"})
    check(f"on grants nobody is made a client: clients are organisations ({r.status_code})", r.status_code == 409)
    r = api("owner", "DELETE", f"/v1/orgs/{ids['C1']}/members/{uid['client']}")
    check(f"the owner, acting for client one's enterprise, removes its member ({r.status_code})", r.status_code == 200
          and perms("client", inspection=ids["P1"]) == "" and uid["client"] not in ((get("organisations", ids["C1"]) or {}).get("memberIds") or []))
    r = api("owner", "DELETE", f"/v1/orgs/{ids['VEN']}/members/{uid['owner']}")
    check(f"the last administrator can't leave ({r.status_code})", r.status_code == 409)

    print("New records")
    r = api("owner", "POST", "/v1/clients", {"companyName": f"Made-up client three {run}"})
    c3 = r.json().get("id")
    e3 = get("organisations", c3) or {}
    check(f"a new client of a vendor on grants is an enterprise of its own, managed by it ({r.status_code})",
          r.status_code == 201 and e3.get("managedBy") == ids["VEN"] and (get("assets-company", c3) or {}).get("enterpriseId") == c3)
    r = api("owner", "POST", "/v1/assets", {"assetName": f"Client three's asset {run}", "companyId": c3})
    a3 = r.json().get("id")
    check(f"its new asset is owned by it ({r.status_code})", r.status_code == 201 and (get("assets", a3) or {}).get("ownerOrg") == c3)
    r = api("engineer", "POST", f"/v1/assets/{a3}/inspections", {"name": f"Client three inspection {run}", "inspectionDate": "2026-11-09",
                                                                 "members": [{"id": uid["viewer"], "role": "reviewer"}]})
    p3 = r.json().get("id")
    p3r = get("projects", p3) or {}
    check(f"so is an inspection of it, led by whoever made it, with the team named ({r.status_code})",
          r.status_code == 201 and p3r.get("ownerOrg") == c3 and p3r.get("people", {}).get(uid["engineer"], {}).get("role") == "owner"
          and p3r.get("people", {}).get(uid["viewer"], {}).get("role") == "reviewer" and "approve" in perms("engineer", inspection=p3))
    check(f"the vendor's staff reach it through the engagement ({perms('viewer', asset=a3)!r})", "view" in perms("viewer", asset=a3))

    print("Someone joining the vendor after the move")
    now = time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime(time.time() - 60))
    put("memberships", f"{run}-late", {"uid": uid["outsider"], "orgId": ids["VEN"], "type": "employee", "status": "active", "start": {"$time": now}})
    put("role_grants", f"{run}-late-g", {"uid": uid["outsider"], "orgId": ids["VEN"], "membershipId": f"{run}-late", "roleId": f"{ids['VEN']}--inspector",
                                         "scope": {"kind": "org", "id": ids["VEN"]}, "start": {"$time": now}})
    time.sleep(6)
    check(f"reaches the clients' enterprises too (client two's asset: {perms('outsider', asset=ids['A2'])!r})", perms("outsider", asset=ids["A2"]) == "view,contribute,review")
    got = {x for x in (scoped(tok["outsider"], "projects") or set()) if x.startswith(run)}
    check(f"and sees their inspections listed ({len(got)})", mine(["P0", "P1", "P2"]) <= got)


if mode == "seed":
    RUN = f"mv{int(time.time()) % 100000}"
    ids = {"RUN": RUN, "VEN": f"{RUN}-vendor.example", "C1": f"{RUN}-c1", "C2": f"{RUN}-c2", "ST": f"{RUN}-site",
           "A0": f"{RUN}-a0", "A1": f"{RUN}-a1", "A2": f"{RUN}-a2", "P0": f"{RUN}-p0", "P1": f"{RUN}-p1", "P2": f"{RUN}-p2"}
    VEN = ids["VEN"]
    saved_users = {w: get("users", uid[w]) for w in PEOPLE}
    for w in ("owner", "engineer", "viewer"):
        put("users", uid[w], {**(saved_users[w] or {}), "email": PEOPLE[w][0], "domain": VEN})
    put("organisations", VEN, {"name": f"Made-up vendor {RUN}", "roles": {uid["owner"]: "owner", uid["engineer"]: "engineer", uid["viewer"]: "viewer", uid["client"]: "client"},
                               "clientAccess": {uid["client"]: [ids["C1"]]}, "standardsReviewers": [uid["engineer"]], "memberIds": [uid[w] for w in ("owner", "engineer", "viewer", "client")]})
    put("assets-company", ids["C1"], {"companyName": f"Made-up client one {RUN}", "domain": VEN})
    put("assets-company", ids["C2"], {"companyName": f"Made-up client two {RUN}", "domain": VEN})
    put("sites", ids["ST"], {"name": "Made-up site", "domain": VEN, "clientId": ids["C1"]})
    put("assets", ids["A0"], {"assetName": "Vendor's own asset", "domain": VEN, "users": []})
    put("assets", ids["A1"], {"assetName": "Client one's asset", "domain": VEN, "companyId": ids["C1"], "siteId": ids["ST"], "users": [uid["outsider"]]})
    put("assets", ids["A2"], {"assetName": "Client two's asset", "domain": VEN, "companyId": ids["C2"], "users": []})
    put("projects", ids["P0"], {"name": "Own inspection", "domain": VEN, "assetId": ids["A0"], "people": {uid["owner"]: {"role": "owner"}}})
    put("projects", ids["P1"], {"name": "Client one inspection", "domain": VEN, "assetId": ids["A1"], "companyId": ids["C1"],
                                "people": {uid["engineer"]: {"role": "owner"}, uid["viewer"]: {"role": "viewer"}, uid["outsider"]: {"role": "reviewer"}}})
    put("projects", ids["P2"], {"name": "Client two inspection", "domain": VEN, "assetId": ids["A2"], "companyId": ids["C2"], "people": {}})
    time.sleep(6)   # anything the API read about these ids before is stale
    json.dump({"ids": ids, "before": read_all(ids), "users": saved_users}, open(STATE, "w"))
    print(f"seeded {VEN}")

elif mode == "after":
    results = []

    def check(what, ok):
        results.append(bool(ok))
        print(f"  {'PASS' if ok else 'FAIL'}  {what}")

    st = json.load(open(STATE))
    ids, before = st["ids"], st["before"]
    dry, moved, again, untouched = (open(f"/state/{n}.txt").read() for n in ("dry", "apply", "again", "untouched"))
    print("The dry run")
    check("writes nothing", "DRY RUN" in dry and untouched.strip() == "untouched")
    rep = json.loads(dry[:dry.rindex("}") + 1])
    check(f"says what it would do (a vendor; 2 enterprises; {rep['made']})",
          rep["kind"] == "vendor" and len(rep["enterprises"]) == 2 and rep["made"].get("engagements") == 2 and rep["made"].get("organisations") == 2)
    check(f"and names the guest it would make ({rep['guests']})", [g["uid"] for g in rep["guests"]] == [uid["outsider"]])

    print("The move")
    check("applied", "APPLIED" in moved)
    ven, e1, e2 = get("organisations", ids["VEN"]) or {}, get("organisations", ids["C1"]) or {}, get("organisations", ids["C2"]) or {}
    check("the vendor is on grants", ven.get("accessModel") == "grants" and ven.get("kind") == "vendor")
    check("each client is an enterprise on grants, managed by the vendor",
          all(e.get("kind") == "enterprise" and e.get("managedBy") == ids["VEN"] and e.get("accessModel") == "grants" for e in (e1, e2)))
    check("which owns its client's site, assets and inspections; they stay in the vendor's workspace",
          all((get(k, ids[i]) or {}).get("ownerOrg") == ids["C1"] and (get(k, ids[i]) or {}).get("domain") == ids["VEN"]
              for k, i in (("sites", "ST"), ("assets", "A1"), ("projects", "P1")))
          and (get("assets", ids["A2"]) or {}).get("ownerOrg") == ids["C2"])
    check("and the vendor's own records name it as their owner", (get("assets", ids["A0"]) or {}).get("ownerOrg") == ids["VEN"]
          and (get("projects", ids["P0"]) or {}).get("ownerOrg") == ids["VEN"])
    eng = get("engagements", f"{ids['C1']}--{ids['VEN']}") or {}
    check("an engagement for all the vendor's staff gives them their access", eng.get("vendor") == ids["VEN"] and eng.get("allStaff") and eng.get("status") == "active"
          and "administer" not in eng.get("ceiling", []))
    check("the enterprise's members are shown as today's screens expect (memberIds, roles)",
          e1.get("memberIds") == [uid["client"]] and e1.get("roles", {}).get(uid["client"]) == "viewer" and uid["client"] not in (ven.get("roles") or {}))
    g = get("memberships", f"{ids['C1']}--{uid['outsider']}") or {}
    check("the outsider is a guest of the enterprise that owns what they were shared on", g.get("type") == "guest")
    check(f"today's fields are kept for the screens that show them", (get("projects", ids["P1"]) or {}).get("people", {}).get(uid["viewer"], {}).get("role") == "viewer")
    check("a second move is refused", "on grants already" in again)

    print("What each person may do, before and after")
    time.sleep(6)
    after = read_all(ids)
    wrong = []
    for k in before:
        b, a = set(before[k]), set(after[k])
        gone, new = b - a, a - b
        want_gone, want_new = EXPECTED.get(k, (set(), set()))
        acting = {"administer", "manage-access"} if k.startswith("owner@") else set()   # the vendor's owner acts for its clients' enterprises
        if gone != want_gone or new - acting != want_new:
            wrong.append(f"{k}: before {sorted(b)}, after {sorted(a)}")
    check(f"the same everywhere ({len(before)} person-and-place pairs), but for the intended changes", not wrong)
    for w in wrong:
        print("       " + w)
    for k, (gone, _) in EXPECTED.items():
        check(f"intended: {k} loses {', '.join(sorted(gone))}", not (set(after[k]) & gone))
    check("the vendor's owner now administers its clients' enterprises (acting for them)",
          {"administer", "manage-access"} <= set(after["owner@A1"]))

    print("Acting for a managed enterprise")
    tok = tokens()
    r = requests.get(f"{API}/v1/orgs/{ids['C1']}/grants", headers={"Authorization": f"Bearer {tok['owner']}"}, timeout=30)
    check(f"the vendor's owner lists the enterprise's grants ({r.status_code})", r.status_code == 200 and len(r.json().get("grants", [])) >= 4)
    roles = {x["key"]: x["id"] for x in requests.get(f"{API}/v1/orgs/{ids['C1']}/roles", headers={"Authorization": f"Bearer {tok['client']}"}, timeout=30).json().get("roles", [])}
    r = requests.post(f"{API}/v1/orgs/{ids['C1']}/grants", json={"uid": uid["client"], "roleId": roles.get("quality-checker"), "scope": {"kind": "asset", "id": ids["A1"]}},
                      headers={"Authorization": f"Bearer {tok['owner']}"}, timeout=30)
    check(f"and grants its member a role ({r.status_code})", r.status_code == 201)
    r = requests.get(f"{API}/v1/orgs/{ids['C1']}/grants", headers={"Authorization": f"Bearer {tok['engineer']}"}, timeout=30)
    check(f"the vendor's engineer doesn't ({r.status_code})", r.status_code == 403)
    r = requests.get(f"{API}/v1/inspections/{ids['P2']}/images", headers={"Authorization": f"Bearer {tok['client']}"}, timeout=30)
    check(f"client one's user still can't read client two's inspection ({r.status_code})", r.status_code == 403)
    after_move(ids, tokens(), check)
    print(f"\n{sum(results)}/{len(results)} checks passed")
    print("RESULT:", "PASS" if all(results) else "FAIL")

elif mode == "untouched":   # straight after the dry run: nothing of the move in the database
    ids = json.load(open(STATE))["ids"]
    made = db.execute("select count(*) from records where id like %s and kind in ('functional_roles', 'memberships', 'role_grants', 'engagements')",
                      (f"{ids['RUN']}%",)).fetchone()[0]
    ok = made == 0 and (get("organisations", ids["VEN"]) or {}).get("accessModel") != "grants" and not get("organisations", ids["C1"])
    open("/state/untouched.txt", "w").write("untouched" if ok else f"written: {made} records")

elif mode == "clean":
    st = json.load(open(STATE))
    run = st["ids"]["RUN"]
    n = db.execute("delete from records where id like %s", (f"{run}%",)).rowcount
    # what the checks made through the API (ids of the store's choosing) and their own grants
    n += db.execute("delete from records where kind in ('role_grants', 'memberships', 'functional_roles', 'engagements') and data->>'orgId' like %s", (f"{run}%",)).rowcount
    n += db.execute("delete from records where kind in ('assets', 'projects', 'assets-company', 'organisations', 'functional_roles', 'engagements', 'tags', 'reports', 'project-daily-report-template') "
                    "and (data->>'domain' like %s or data->>'ownerOrg' like %s or data->>'orgId' like %s or data->>'enterprise' like %s or data->>'managedBy' like %s)",
                    (f"{run}%",) * 5).rowcount
    for w, d in st["users"].items():
        if d is None:
            db.execute("delete from records where kind = 'users' and id = %s", (uid[w],))
        else:
            put("users", uid[w], d)
    print(f"removed {n} made-up records")
