"""The platform API's organisation, member and invitation routes and adding people to an inspection
(functions/src/api/orgs.ts) on the new stack (Postgres, Keycloak), with made-up accounts and a made-up organisation: one creates
it on grants and is its first administrator (not twice); invites a colleague (an invitation with the roles the name
stands for), who accepts and joins it as their home organisation; changes their role (a viewer can't change roles);
withdraws an invitation;
removes the colleague, who loses it as their home. An inspection of the organisation: its owner adds someone;
someone invited to it adds only themselves, with the role they were invited with; someone else can't. The installation
has operators (identity B1), so the made-up owner is made one for the check. Everything made is removed, the accounts
too.

    docker run --rm --network host -v "$PWD/dev/smoke:/smoke:ro" python:3.12-slim bash -c \
      "pip install -q 'psycopg[binary]==3.2.3' && python /smoke/orgs_api_smoke.py"
"""
import time
from stack import API, Records, delete_at, doc_at, ensure_person, http, put_at, remove_person, sign_in

RUN = f"oapi{int(time.time()) % 100000}"
db = Records()
results = []


def check(what, ok):
    results.append(bool(ok)); print(f"  {'PASS' if ok else 'FAIL'}  {what}")


def doc(path):
    return doc_at(db, path)


def put(path, data):
    put_at(db, path, data)


def account(name):
    """A made-up account: its token, uid and email."""
    email = f"{RUN}-{name}@made-up.example"
    uid = ensure_person(email, first="Made-up", last=name.title())
    put(f"users/{uid}", {"email": email, "displayName": f"Made-up {name.title()}"})
    return sign_in(email, "made-up-pass-1"), uid, email


A_TOKEN, A, A_MAIL = account("owner")
B_TOKEN, B, B_MAIL = account("colleague")
C_TOKEN, C, C_MAIL = account("outsider")
org_id, made = None, []
# this installation has operators (identity B1), who set organisations up: the made-up owner is one for the check
db.put("operators", A, {"uid": A, "email": A_MAIL, "name": "Made-up operator", "createdAt": __import__("stack").now(), "createdBy": "smoke"})
try:
    print("An organisation")
    s, d = http("POST", f"{API}/orgs", {"name": f"Made-up Org {RUN}", "deploymentMode": "service-provider"}, A_TOKEN)
    org_id = d.get("orgId")
    org = doc(f"organisations/{org_id}") if org_id else {}
    admin_grant = [g for g in db.where("role_grants", "orgId", org_id) if g[1].get("uid") == A and g[1].get("roleId") == f"{org_id}--org-admin"] if org_id else []
    check(f"created on grants ({s}, {org_id}): its maker its first administrator, and it their home", s == 201 and (org or {}).get("accessModel") == "grants"
          and len(admin_grant) == 1 and (org or {}).get("roles", {}).get(A) == "admin" and (org or {}).get("kind") == "vendor"
          and (doc(f"users/{A}") or {}).get("domain") == org_id and doc(f"domain_control/{org_id}") is not None)
    check("not a second one", http("POST", f"{API}/orgs", {"name": "Another"}, A_TOKEN)[0] == 409)
    check("a name is needed", http("POST", f"{API}/orgs", {"name": ""}, A_TOKEN)[0] == 400)
    check("someone who isn't an operator can't set one up", http("POST", f"{API}/orgs", {"name": "Made-up other"}, C_TOKEN)[0] == 403)

    print("Inviting a colleague")
    time.sleep(6)                                # the API reads people's grants again after a few seconds
    s, d = http("POST", f"{API}/orgs/{org_id}/invites", {"email": B_MAIL, "role": "engineer"}, A_TOKEN)
    invite = d.get("inviteId")
    check(f"invited ({s}): an invitation with the roles an engineer has", s == 201 and (doc(f"invitations/{invite}") or {}).get("status") == "pending")
    check("not by someone outside it", http("POST", f"{API}/orgs/{org_id}/invites", {"email": "x@made-up.example", "role": "viewer"}, C_TOKEN)[0] == 403)
    check("someone else can't accept it", http("POST", f"{API}/invitations/{invite}/accept", {}, C_TOKEN)[0] in (403, 404))
    s, _ = http("POST", f"{API}/invitations/{invite}/accept", {}, B_TOKEN)
    org = doc(f"organisations/{org_id}") or {}
    check(f"accepted ({s}): a member, it their home", s == 200 and org.get("roles", {}).get(B) == "engineer" and B in (org.get("memberIds") or [])
          and (doc(f"users/{B}") or {}).get("domain") == org_id)

    print("Roles")
    time.sleep(6)
    s, _ = http("PUT", f"{API}/orgs/{org_id}/members/{B}", {"role": "viewer"}, A_TOKEN)
    check(f"changed by the administrator ({s})", s == 200 and (doc(f"organisations/{org_id}") or {}).get("roles", {}).get(B) == "viewer")
    check("not by a viewer", http("PUT", f"{API}/orgs/{org_id}/members/{A}", {"role": "viewer"}, B_TOKEN)[0] == 403)
    s, d = http("POST", f"{API}/orgs/{org_id}/invites", {"email": f"{RUN}-later@made-up.example", "role": "viewer"}, A_TOKEN)
    s2, _ = http("DELETE", f"{API}/invitations/{d.get('inviteId')}", token=A_TOKEN)
    check(f"an invitation withdrawn ({s}, {s2})", s == 201 and s2 == 200 and (doc(f"invitations/{d.get('inviteId')}") or {}).get("status") != "pending")

    print("An inspection of the organisation")
    PROJ = f"{RUN}-proj"; made.append(f"projects/{PROJ}")
    put(f"projects/{PROJ}", {"name": "Made-up inspection", "domain": org_id, "people": {A: {"role": "owner", "readonly": False}}, "deleted": False})
    s, _ = http("POST", f"{API}/inspections/{PROJ}/people", {"userId": B, "role": "editor", "email": B_MAIL}, A_TOKEN)
    check(f"its owner adds someone ({s})", s == 200 and (doc(f"projects/{PROJ}") or {}).get("people", {}).get(B, {}).get("role") == "editor")
    check("someone not on it can't", http("POST", f"{API}/inspections/{PROJ}/people", {"userId": C, "role": "owner"}, C_TOKEN)[0] == 403)
    PM = f"{RUN}-pm"; made.append(f"prospective_members/{PM}")
    put(f"prospective_members/{PM}", {"projectId": PROJ, "email": C_MAIL, "role": "viewer", "readonly": True, "invited_by": A})
    s, _ = http("POST", f"{API}/inspections/{PROJ}/people", {"userId": C, "role": "owner"}, C_TOKEN)
    p = (doc(f"projects/{PROJ}") or {}).get("people", {}).get(C, {})
    check(f"someone invited to it adds themselves, with the role they were invited with ({s}, {p.get('role')})", s == 200 and p.get("role") == "viewer" and p.get("readonly") is True)
    check("… and no one else", http("POST", f"{API}/inspections/{PROJ}/people", {"userId": B, "role": "owner"}, C_TOKEN)[0] == 403)

    print("Emails people ask for")
    s, d = http("POST", f"{API}/orgs/{org_id}/due-list/email", {}, A_TOKEN)
    check(f"an owner emails themselves the due list ({s}, {d.get('count')} due)", s == 200 and d.get("count") == 0)
    check("not a viewer", http("POST", f"{API}/orgs/{org_id}/due-list/email", {}, B_TOKEN)[0] == 403)
    dg = http("POST", f"{API}/admin/digests", {}, B_TOKEN)   # not an operator
    check(f"the daily summaries now: the installation's operators only ({dg[0]} {str(dg[1])[:80]})", dg[0] == 403)

    print("Removing a member")
    s, _ = http("DELETE", f"{API}/orgs/{org_id}/members/{B}", token=A_TOKEN)
    org = doc(f"organisations/{org_id}") or {}
    check(f"removed ({s}): not a member, it no longer their home", s == 200 and B not in (org.get("roles") or {}) and B not in (org.get("memberIds") or [])
          and (doc(f"users/{B}") or {}).get("domain") is None)
    check("not by someone outside it", http("DELETE", f"{API}/orgs/{org_id}/members/{A}", token=C_TOKEN)[0] == 403)
    check("not without signing in", http("POST", f"{API}/orgs", {"name": "x"})[0] == 401)
finally:
    for path in made + ([f"organisations/{org_id}", f"domain_control/{org_id}", f"domain-users/{org_id}"] if org_id else []):
        delete_at(db, path)
    if org_id:
        for kind in ("role_grants", "memberships", "counted", "invitations", "functional_roles", "role_versions"):   # what the API and jobs keep about the made-up org
            db.db.execute("delete from records where kind = %s and data->>'orgId' = %s", (kind, org_id))
    for email in (A_MAIL, B_MAIL, C_MAIL, f"{RUN}-later@made-up.example"):
        db.db.execute("delete from records where kind = 'mail' and (data->'to' ? %s or data->>'to' = %s)", (email, email))
    db.delete("operators", A)
    db.delete_like(f"%{RUN}%")   # counters the jobs keep about the made-up records
    for uid, email in ((A, A_MAIL), (B, B_MAIL), (C, C_MAIL)):
        db.delete("users", uid)
        remove_person(email)

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
raise SystemExit(0 if all(results) else 1)
