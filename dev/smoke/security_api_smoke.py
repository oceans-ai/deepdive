"""Sign-in security (functions/src/api/security.ts; identity D4) through the platform API on Postgres: an organisation's
MFA policy (off by default; signers and administrators; everyone) refuses sign-ins without a second step with code
mfa-required, the person can still read their own policy; session limits (stricter than the 12 h idle / 7 days
defaults) refuse with session-expired: idle since the session's last request, and at most so long since the sign-in;
only administrators change the settings (within the defaults); those who manage access reset someone's second step.

Needs the dev stack's Postgres profile (keycloak with update_realm.py run, api-pg, jobs, mail). Made-up organisation;
removes it. Tokens here are password-only (acr pwd); the second step itself is tried in security_ui_smoke.py.

    docker run --rm --network host -v "$PWD/dev/smoke:/smoke:ro" python:3.11-slim bash -c \
      "pip install -q requests 'psycopg[binary]==3.2.3' && python /smoke/security_api_smoke.py"
"""
import base64, json, time
import psycopg, requests

KC, API, MAIL = "http://localhost:8180/realms/deepdive", "http://localhost:5014", "http://localhost:8026"
PG = "postgresql://deepdive:local-dev-password@localhost:5434/deepdive"
PEOPLE = {"adm": ("tester@example.com", "6xe9MyB81TGS9tHNhrka8941qKy2"), "emp": ("reviewer@example.com", "rW3FsZCMmoLBRURZF00RIwqBcxFJ"),
          "sig": ("client@client.example", "4XMUzLzExLLxpmra3pj0MmtjQOyD")}
uid = {w: u for w, (_, u) in PEOPLE.items()}
RUN = f"se{int(time.time()) % 100000}"
ORG = f"{RUN}.example"
POLICY_CACHE = 31          # the API reads a person's policy at most 30 s ago
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}")


def sign_in(email):
    return requests.post(f"{KC}/protocol/openid-connect/token", data={"grant_type": "password", "client_id": "deepdive-app", "username": email,
                                                                      "password": "local-dev-password"}, timeout=30).json()["access_token"]


def claims(t):
    p = t.split(".")[1]
    return json.loads(base64.urlsafe_b64decode(p + "=" * (-len(p) % 4)))


tok = {w: sign_in(e) for w, (e, _) in PEOPLE.items()}
api = lambda who, method, path, body=None, **q: requests.request(method, f"{API}{path}", json=body, params=q, headers={"Authorization": f"Bearer {tok[who]}"}, timeout=60)
db = psycopg.connect(PG, autocommit=True)
put = lambda kind, id, data: db.execute("insert into records (kind, id, data) values (%s, %s, %s) on conflict (kind, id) do update set data = excluded.data",
                                        (kind, id, json.dumps(data)))
get = lambda kind, id: (db.execute("select data from records where kind = %s and id = %s", (kind, id)).fetchone() or [None])[0]
iso = lambda secs_ago: {"$time": time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime(time.time() - secs_ago))}
now = iso(60)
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


def set_security(**s):
    org = get("organisations", ORG)
    put("organisations", ORG, {**org, "security": s})


ok = lambda who: api(who, "GET", "/v1/me/waiting")
try:
    for w, name in (("adm", "Made-up Admin"), ("emp", "Made-up Viewer"), ("sig", "Made-up Signer")):
        put("users", uid[w], {**(saved[w] or {}), "email": PEOPLE[w][0], "displayName": name})
    put("organisations", ORG, {"name": f"Plant owner {RUN}", "accessModel": "grants", "kind": "enterprise", "memberIds": [], "roles": {}})
    for k, p in {"org-admin": ["administer", "manage-access"], "approver": ["view", "review", "approve"], "viewer": ["view"]}.items():
        put("functional_roles", f"{ORG}--{k}", {"orgId": ORG, "key": k, "name": k, "permissions": p, "version": 1})
    for w, k in (("adm", "org-admin"), ("emp", "viewer"), ("sig", "approver")):
        put("memberships", f"{ORG}--{uid[w]}", {"uid": uid[w], "orgId": ORG, "type": "employee", "status": "active", "start": now})
        put("role_grants", f"{RUN}-{w}", {"uid": uid[w], "orgId": ORG, "membershipId": f"{ORG}--{uid[w]}", "roleId": f"{ORG}--{k}", "scope": {"kind": "org", "id": ORG}, "start": now})
    c = claims(tok["emp"])
    check(f"the sign-in token carries acr and sid ({c.get('acr')}, {bool(c.get('sid'))})", c.get("acr") == "pwd" and c.get("sid"))
    time.sleep(POLICY_CACHE)

    print("Defaults")
    s = api("emp", "GET", "/v1/me/session").json()
    check(f"MFA isn't asked for, 12 h idle, 7 days at most ({s.get('mfa', {}).get('required')}, {s.get('idleMinutes')}, {s.get('maxHours')})",
          s.get("mfa", {}).get("required") is False and s.get("idleMinutes") == 720 and s.get("maxHours") == 168)
    check("a request goes through", ok("emp").status_code == 200)
    check("someone without administer or manage-access doesn't see the settings", api("emp", "GET", f"/v1/orgs/{ORG}/security").status_code == 403)
    g = api("adm", "GET", f"/v1/orgs/{ORG}/security").json()
    check(f"the administrator sees them, MFA off, its three people ({g.get('mfa')}, {len(g.get('people', []))})", g.get("mfa") == "off" and len(g.get("people", [])) == 3)
    check("nobody here has a second step set up", all(p.get("hasMfa") is False for p in g.get("people", [])))

    print("Changing them")
    check("an unknown MFA policy is refused", api("adm", "PATCH", f"/v1/orgs/{ORG}/security", {"mfa": "sometimes"}).status_code == 400)
    check("idle time under 5 minutes is refused", api("adm", "PATCH", f"/v1/orgs/{ORG}/security", {"idleMinutes": 1}).status_code == 400)
    check("a longer limit than the defaults is refused", api("adm", "PATCH", f"/v1/orgs/{ORG}/security", {"maxHours": 500}).status_code == 400)
    check("someone who isn't an administrator can't change them", api("emp", "PATCH", f"/v1/orgs/{ORG}/security", {"mfa": "off"}).status_code == 403)
    r = api("adm", "PATCH", f"/v1/orgs/{ORG}/security", {"mfa": "signers-admins"})
    check(f"the administrator asks signers and administrators for MFA ({r.status_code})", r.status_code == 200 and r.json().get("mfa") == "signers-admins")
    people = {p["uid"]: p for p in r.json().get("people", [])}
    check("the signer and the administrator need it, the viewer doesn't",
          people[uid["sig"]]["needsMfa"] and people[uid["adm"]]["needsMfa"] and not people[uid["emp"]]["needsMfa"])

    print("MFA for signers and administrators")
    r = ok("sig")
    check(f"the signer's password-only sign-in is refused with mfa-required ({r.status_code} {r.json().get('code')})", r.status_code == 401 and r.json().get("code") == "mfa-required")
    check(f"the message names the organisation ({r.json().get('message')})", f"Plant owner {RUN}" in (r.json().get("message") or ""))
    check("so is the administrator's", ok("adm").json().get("code") == "mfa-required")
    check("the viewer's isn't", ok("emp").status_code == 200)
    s = api("sig", "GET", "/v1/me/session")
    check(f"the signer still reads their own policy: needed, not done ({s.status_code})",
          s.status_code == 200 and s.json()["mfa"]["required"] is True and s.json()["mfa"]["done"] is False and s.json()["mfa"]["by"][0]["orgId"] == ORG)
    check("the administrator can't change the settings without MFA either", api("adm", "PATCH", f"/v1/orgs/{ORG}/security", {"mfa": "off"}).status_code == 401)

    print("MFA for everyone")
    set_security(mfa="everyone")
    time.sleep(POLICY_CACHE)
    r = ok("emp")
    check(f"now the viewer is refused too ({r.status_code} {r.json().get('code')})", r.status_code == 401 and r.json().get("code") == "mfa-required")

    print("Idle time")
    set_security(mfa="off", idleMinutes=30)
    time.sleep(POLICY_CACHE)
    check("with MFA off again, requests go through", ok("emp").status_code == 200)
    s = api("emp", "GET", "/v1/me/session").json()
    check(f"the stricter idle time applies, from this organisation ({s.get('idleMinutes')})", s.get("idleMinutes") == 30 and s.get("limitsFrom", [{}])[0].get("orgId") == ORG)
    sid = claims(tok["emp"])["sid"]
    rec = get("session_activity", sid)
    check("the session's last request is kept", rec and rec.get("uid") == uid["emp"])
    put("session_activity", sid, {**rec, "lastSeen": iso(45 * 60)})
    time.sleep(61)        # the API remembers a session's last request for a minute, then reads it
    r = ok("emp")
    check(f"45 minutes after the last request, the session is refused with session-expired ({r.status_code} {r.json().get('code')})",
          r.status_code == 401 and r.json().get("code") == "session-expired")
    tok["emp"] = sign_in(PEOPLE["emp"][0])
    check("a new sign-in (a new session) goes through", ok("emp").status_code == 200)

    print("Longest sign-in")
    set_security(mfa="off", maxHours=0.001)        # 3.6 s: the API takes it as stored (the screens allow whole hours)
    time.sleep(61)          # password-grant tokens have no auth_time: from when the API first saw the session (read once a minute)
    r = ok("emp")
    check(f"a sign-in older than the limit is refused with session-expired ({r.status_code} {r.json().get('code')})",
          r.status_code == 401 and r.json().get("code") == "session-expired")
    set_security(mfa="off")
    time.sleep(POLICY_CACHE)
    check("with the default limits again it goes through", ok("emp").status_code == 200)

    print("Resetting someone's second step")
    tok["adm"] = sign_in(PEOPLE["adm"][0])
    check("someone who doesn't manage access can't", api("emp", "DELETE", f"/v1/orgs/{ORG}/members/{uid['sig']}/mfa").status_code == 403)
    check("not for someone outside the organisation", api("adm", "DELETE", f"/v1/orgs/{ORG}/members/nobody-{RUN}/mfa").status_code == 404)
    r = api("adm", "DELETE", f"/v1/orgs/{ORG}/members/{uid['sig']}/mfa")
    check(f"the administrator resets the signer's ({r.status_code} {r.text[:80]})", r.status_code == 200 and "removed" in r.json())
    check("the signer is emailed", mail(PEOPLE["sig"][0], "second sign-in step was reset"))
finally:
    db.execute("delete from records where id like %s or id like %s or (kind in ('memberships', 'role_grants', 'functional_roles') and data->>'orgId' = %s)",
               (f"{RUN}%", f"{ORG}%", ORG))
    for w in PEOPLE:
        if saved[w] is not None:
            put("users", uid[w], saved[w])
    # the API keeps each person's sign-in policy for 30 s (security.ts cachedPolicy): wait it out, so the next check
    # isn't refused for the second step this one's organisation asked for
    time.sleep(31)
    print(f"\n{sum(results)}/{len(results)} passed")
    raise SystemExit(0 if all(results) else 1)
