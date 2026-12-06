"""Invitations through the platform API on Postgres (functions/src/api/invitations.ts; platform plan, identity B2): an
organisation on grants invites by email with roles at scopes; someone with an account gets the platform's email (sent
by the job worker to the local Mailpit), someone without gets a Keycloak account set up and Keycloak's own set-up
email; the invitation opens only for the signed-in person with that email; accepting makes the membership and the
grants; no escalation; withdrawn, expired and used invitations refused; today's organisation and inspection invites
become invitations on grants.

Needs the dev stack's Postgres profile (keycloak, api-pg, jobs, mail). Made-up organisation and people; removes them.

    docker run --rm --network host -v "$PWD/dev/smoke:/smoke:ro" python:3.11-slim bash -c \
      "pip install -q requests 'psycopg[binary]==3.2.3' && python /smoke/invitations_api_smoke.py"
"""
import json, re, time
import psycopg, requests

KC, API, MAIL = "http://localhost:8180", "http://localhost:5014", "http://localhost:8026"
PG = "postgresql://deepdive:local-dev-password@localhost:5434/deepdive"
PEOPLE = {"admin": ("tester@example.com", "6xe9MyB81TGS9tHNhrka8941qKy2"), "eng": ("engineer@example.com", "2f02x5zQy3TtF3FxBpgtQ77EfzIo"),
          "out": ("outsider@other.example", "vPCdsyIw3Akg1Q2aDggI2XXbOUcU"), "cli": ("client@client.example", "4XMUzLzExLLxpmra3pj0MmtjQOyD")}
uid = {w: u for w, (_, u) in PEOPLE.items()}
RUN = f"iv{int(time.time()) % 100000}"
ORG, A1, P1 = f"{RUN}.example", f"{RUN}-asset", f"{RUN}-insp"
NEW = f"{RUN}-newcomer@example.com"
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}")


def token(email):
    r = requests.post(f"{KC}/realms/deepdive/protocol/openid-connect/token", data={"grant_type": "password", "client_id": "deepdive-app",
                                                                                   "username": email, "password": "local-dev-password"}, timeout=30)
    r.raise_for_status()
    return r.json()["access_token"]


tok = {w: token(e) for w, (e, _) in PEOPLE.items()}
api = lambda who, method, path, body=None, **q: requests.request(method, f"{API}{path}", json=body, params=q, headers={"Authorization": f"Bearer {tok[who]}"}, timeout=60)
perms = lambda who, **q: ",".join(api(who, "GET", "/v1/me/permissions", **q).json().get("permissions", []))
kc_admin = requests.post(f"{KC}/realms/master/protocol/openid-connect/token", data={"grant_type": "password", "client_id": "admin-cli",
                                                                                     "username": "admin", "password": "local-dev-admin"}, timeout=30).json()["access_token"]
KA = {"Authorization": f"Bearer {kc_admin}"}


seen_mail = set()
for addr in [e for e, _ in PEOPLE.values()]:   # earlier runs' messages to the made-up people: out of the way
    old = requests.get(f"{MAIL}/api/v1/search", params={"query": f"to:{addr}"}, timeout=10).json().get("messages", [])
    if old:
        requests.delete(f"{MAIL}/api/v1/messages", json={"IDs": [m["ID"] for m in old]}, timeout=10)


def mail_to(addr, subject_has="", seconds=30):
    """The newest message to this address in Mailpit not looked at before (sent by the job worker or by Keycloak)."""
    end = time.time() + seconds
    while time.time() < end:
        found = requests.get(f"{MAIL}/api/v1/search", params={"query": f"to:{addr}"}, timeout=10).json().get("messages", [])
        found = [m for m in found if subject_has.lower() in (m.get("Subject") or "").lower() and m["ID"] not in seen_mail]
        if found:
            seen_mail.add(found[0]["ID"])
            return requests.get(f"{MAIL}/api/v1/message/{found[0]['ID']}", timeout=10).json()
        time.sleep(1)
    return None


def link_token(msg):
    m = re.search(r"/join/([A-Za-z0-9_-]{20,})", (msg or {}).get("Text", "") + (msg or {}).get("HTML", ""))
    return m.group(1) if m else None


db = psycopg.connect(PG, autocommit=True)
put = lambda kind, id, data: db.execute("insert into records (kind, id, data) values (%s, %s, %s) on conflict (kind, id) do update set data = excluded.data",
                                        (kind, id, json.dumps(data)))
get = lambda kind, id: (db.execute("select data from records where kind = %s and id = %s", (kind, id)).fetchone() or [None])[0]
now = {"$time": time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime(time.time() - 60))}
saved = {w: get("users", uid[w]) for w in PEOPLE}
try:
    print("A made-up organisation on grants, its administrator and an engineer")
    put("users", uid["admin"], {**(saved["admin"] or {}), "email": PEOPLE["admin"][0], "displayName": "Made-up Admin"})
    put("organisations", ORG, {"name": f"Invitations org {RUN}", "accessModel": "grants", "kind": "enterprise", "memberIds": [], "roles": {}})
    put("assets", A1, {"assetName": f"Asset {RUN}", "domain": ORG, "ownerOrg": ORG})
    put("projects", P1, {"name": f"Inspection {RUN}", "domain": ORG, "ownerOrg": ORG, "assetId": A1, "people": {}})
    for w in ("admin", "eng"):
        put("memberships", f"{ORG}--{uid[w]}", {"uid": uid[w], "orgId": ORG, "type": "employee", "status": "active", "start": now})
    put("functional_roles", f"{ORG}--org-admin", {"orgId": ORG, "key": "org-admin", "name": "Organisation Admin", "permissions": ["administer", "manage-access"], "version": 1})
    put("role_grants", f"{RUN}-g-admin", {"uid": uid["admin"], "orgId": ORG, "membershipId": f"{ORG}--{uid['admin']}", "roleId": f"{ORG}--org-admin",
                                          "scope": {"kind": "org", "id": ORG}, "start": now})
    time.sleep(6)                                # the API reads people's grants again after a few seconds
    r = api("admin", "POST", f"/v1/orgs/{ORG}/roles/pack", {"pack": "generic"})
    roles = {x["key"]: x["id"] for x in api("admin", "GET", f"/v1/orgs/{ORG}/roles").json().get("roles", [])}
    for k, n, p in (("inspection-lead", "Inspection Lead", ["view", "contribute", "review", "approve", "manage-access"]),
                    ("inspector", None, None)):
        if n:
            put("functional_roles", f"{ORG}--{k}", {"orgId": ORG, "key": k, "name": n, "permissions": p, "version": 1})
            roles[k] = f"{ORG}--{k}"
    put("role_grants", f"{RUN}-g-eng", {"uid": uid["eng"], "orgId": ORG, "membershipId": f"{ORG}--{uid['eng']}", "roleId": roles["viewer"],
                                        "scope": {"kind": "org", "id": ORG}, "start": now})
    inv = lambda who, email, key, kind="org", id=ORG, **x: api(who, "POST", f"/v1/orgs/{ORG}/invitations",
                                                                {"email": email, "grants": [{"roleId": roles[key], "scope": {"kind": kind, "id": id}}], **x})

    print("Someone with an account")
    r = inv("admin", PEOPLE["out"][0], "viewer")
    check(f"the administrator invites them as a Viewer ({r.status_code} {r.json()})", r.status_code == 201 and r.json().get("newAccount") is False)
    msg = mail_to(PEOPLE["out"][0], "invited you")
    t1 = link_token(msg)
    check(f"the platform's email reaches them, sent by the job worker, with the link ({(msg or {}).get('Subject')})", bool(t1) and "Viewer" in (msg or {}).get("Text", ""))
    r = api("out", "GET", "/v1/me/invitations")
    check(f"they see it waiting ({len(r.json().get('invitations', []))})", any(i["orgId"] == ORG for i in r.json().get("invitations", [])))
    r = api("eng", "GET", f"/v1/invitations/by-token/{t1}")
    check(f"nobody else can open it, even with the link ({r.status_code})", r.status_code == 403)
    r = api("out", "GET", f"/v1/invitations/by-token/{t1}")
    check(f"they can: the organisation, who invited them, as what ({r.status_code})",
          r.status_code == 200 and r.json()["orgName"] == f"Invitations org {RUN}" and r.json()["grants"][0]["roleName"].startswith("Viewer")
          and r.json()["invitedByName"] == "Made-up Admin")
    check(f"until they accept, they have nothing there ({perms('out', org=ORG)!r})", perms("out", org=ORG) == "")
    r = api("out", "POST", f"/v1/invitations/by-token/{t1}/accept")
    check(f"they accept ({r.status_code})", r.status_code == 200)
    check(f"and are a member, a Viewer ({perms('out', org=ORG)!r}; shown as a member: {uid['out'] in (get('organisations', ORG) or {}).get('memberIds', [])})",
          perms("out", org=ORG) == "view" and uid["out"] in (get("organisations", ORG) or {}).get("memberIds", [])
          and (get("memberships", f"{ORG}--{uid['out']}") or {}).get("type") == "employee")
    r = api("out", "POST", f"/v1/invitations/by-token/{t1}/accept")
    check(f"the link works once ({r.status_code})", r.status_code == 409)

    print("Someone without an account")
    r = inv("admin", NEW, "inspector", "asset", A1)
    check(f"invited as Inspector on an asset ({r.status_code} {r.json()})", r.status_code == 201 and r.json().get("newAccount") is True)
    u = requests.get(f"{KC}/admin/realms/deepdive/users", params={"email": NEW, "exact": "true"}, headers=KA, timeout=30).json()
    # (the terms are accepted in the app since 2026-12-02 and recorded by the API: legal.ts)
    check("Keycloak has an account for them, with no password, the email not yet verified, and a password to set",
          len(u) == 1 and not u[0]["emailVerified"] and "UPDATE_PASSWORD" in u[0].get("requiredActions", [])
          and not requests.get(f"{KC}/admin/realms/deepdive/users/{u[0]['id']}/credentials", headers=KA, timeout=30).json())
    full = requests.get(f"{KC}/admin/realms/deepdive/users/{u[0]['id']}", headers=KA, timeout=30).json() if u else {}
    check(f"noting who invited them, to what ({full.get('attributes')})", (full.get("attributes") or {}).get("invitedTo") == [f"Invitations org {RUN}"])
    msg = mail_to(NEW, "invited you")
    body = (msg or {}).get("Text", "") + (msg or {}).get("HTML", "")
    check(f"the platform's email reaches them ({(msg or {}).get('Subject')}): set up your account, the link with its ticket",
          msg and "Set up your account" in body and re.search(r"/join/[A-Za-z0-9_-]{20,}\?t=[A-Za-z0-9_.%-]+", body))
    check("and no email of Keycloak's own (its set-up link would leave them signing in again)", not mail_to(NEW, "Set up your deepdive", seconds=3))

    print("No escalation, and other refusals")
    r = inv("eng", "someone@example.com", "viewer")
    check(f"a Viewer manages no access: can't invite ({r.status_code})", r.status_code == 403)
    r = inv("admin", PEOPLE["admin"][0], "viewer")
    check(f"nobody invites themselves ({r.status_code})", r.status_code == 400)
    r = inv("admin", "someone@example.com", "viewer", type="guest")
    check(f"a guest has no organisation-wide roles ({r.status_code})", r.status_code == 400)
    r = api("admin", "POST", f"/v1/orgs/{ORG}/invitations", {"email": "someone@example.com", "grants": []})
    check(f"an invitation gives at least one role ({r.status_code})", r.status_code == 400)

    print("Withdrawn and expired")
    r = inv("admin", PEOPLE["cli"][0], "viewer")
    wid = r.json().get("id")
    t2 = link_token(mail_to(PEOPLE["cli"][0], "invited you"))
    r = api("admin", "DELETE", f"/v1/invitations/{wid}")
    check(f"the administrator withdraws one ({r.status_code})", r.status_code == 200)
    r = api("cli", "POST", f"/v1/invitations/by-token/{t2}/accept")
    check(f"which can't be accepted then ({r.status_code})", r.status_code == 409)
    r = inv("admin", PEOPLE["cli"][0], "viewer")
    eid = r.json().get("id")
    t3 = link_token(mail_to(PEOPLE["cli"][0], "invited you"))
    db.execute("update records set data = jsonb_set(data, '{expiresAt}', %s::jsonb) where kind = 'invitations' and id = %s", (json.dumps(now), eid))
    r = api("cli", "POST", f"/v1/invitations/by-token/{t3}/accept")
    check(f"nor one that has expired ({r.status_code})", r.status_code == 410)

    print("Today's invites, on grants")
    r = api("admin", "POST", f"/v1/orgs/{ORG}/invites", {"email": f"{RUN}-engineer@example.com", "role": "engineer"})
    i = [x for x in api("admin", "GET", f"/v1/orgs/{ORG}/invitations").json().get("invitations", []) if x["email"] == f"{RUN}-engineer@example.com"]
    check(f"the organisation's invite ('engineer') is an invitation with the Inspector role ({r.status_code})",
          r.status_code == 201 and i and i[0]["grants"][0]["roleName"] == "Inspector")
    lead = uid["eng"]
    put("role_grants", f"{RUN}-g-lead", {"uid": lead, "orgId": ORG, "membershipId": f"{ORG}--{lead}", "roleId": roles["inspection-lead"],
                                         "scope": {"kind": "inspection", "id": P1}, "start": now})
    time.sleep(6)
    r = api("eng", "POST", f"/v1/inspections/{P1}/invites", {"email": f"{RUN}-teammate@example.com", "role": "reviewer"})
    i = [x for x in api("admin", "GET", f"/v1/orgs/{ORG}/invitations").json().get("invitations", []) if x["email"] == f"{RUN}-teammate@example.com"]
    check(f"the inspection lead's invite is an invitation for the inspection only, as a guest ({r.status_code} {r.json()})",
          r.status_code == 201 and r.json().get("status") == "invited" and i and i[0]["type"] == "guest"
          and i[0]["grants"][0]["scope"] == {"kind": "inspection", "id": P1})
finally:
    db.execute("delete from records where id like %s", (f"{RUN}%",))
    db.execute("delete from records where kind in ('role_grants', 'memberships', 'functional_roles', 'invitations') and data->>'orgId' = %s", (ORG,))
    for w, d in saved.items():
        if d is None:
            db.execute("delete from records where kind = 'users' and id = %s", (uid[w],))
        else:
            put("users", uid[w], d)
    for email in (NEW, f"{RUN}-engineer@example.com", f"{RUN}-teammate@example.com"):
        for u in requests.get(f"{KC}/admin/realms/deepdive/users", params={"email": email, "exact": "true"}, headers=KA, timeout=30).json():
            requests.delete(f"{KC}/admin/realms/deepdive/users/{u['id']}", headers=KA, timeout=30)

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
