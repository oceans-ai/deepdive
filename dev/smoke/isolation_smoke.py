"""The security review of 2026-11-30, fix plan phase 3 (isolation hardening), on the dev stack's Postgres:

  T7   a person's profile in full only to those who work with them; others see their name only
  T9   a mention tells only people who may read the inspection
  T10  a report's author loses it with the inspection; a live record made after subscribing is checked before it is sent
  T11  an operator inviting an organisation's first administrator: the other operators are told
  A6   addresses into private networks refused for an organisation's own engines, in every form (IPv4 inside IPv6,
       NAT64, ::, carrier-grade NAT, the cloud metadata address)
  A7   names placed in email HTML escaped
  A8   a tiling's options: only whether it is optimised reaches the tiler
  T5   the routes mounted early (first steps, events, API limits, problems) refuse a session past its idle limit
  (T4 is in history_api_smoke.py; A9 in install_smoke.py on a trial install)

Made-up organisation; removes it.

    docker run --rm --network host -v "$PWD/dev/smoke:/smoke:ro" python:3.11-slim bash -c \\
      "pip install -q requests websocket-client 'psycopg[binary]==3.2.3' && python /smoke/isolation_smoke.py"
"""
import base64, json, sys, time
import psycopg, requests
from websocket import create_connection, WebSocketTimeoutException
sys.path.insert(0, "/smoke")
from stack import off_grants, on_grants

KC, API = "http://localhost:8180/realms/deepdive", "http://localhost:5014"
PG = "postgresql://deepdive:local-dev-password@localhost:5434/deepdive"
PEOPLE = {"owner": ("tester@example.com", "6xe9MyB81TGS9tHNhrka8941qKy2"), "member": ("reviewer@example.com", "rW3FsZCMmoLBRURZF00RIwqBcxFJ"),  # gitleaks:allow (demo ids)
          "out": ("outsider@other.example", "vPCdsyIw3Akg1Q2aDggI2XXbOUcU")}  # gitleaks:allow (demo id)
uid = {w: u for w, (_, u) in PEOPLE.items()}
RUN = f"is{int(time.time()) % 100000}"
ORG, A1, P = f"{RUN}.example", f"{RUN}-asset", f"{RUN}-insp"
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}", flush=True)


def token(email):
    return requests.post(f"{KC}/protocol/openid-connect/token", data={"grant_type": "password", "client_id": "deepdive-app", "username": email,
                                                                      "password": "local-dev-password"}, timeout=30).json()["access_token"]


tok = {w: token(e) for w, (e, _) in PEOPLE.items()}
api = lambda who, method, path, body=None, **q: requests.request(method, f"{API}{path}", json=body, params=q, headers={"Authorization": f"Bearer {tok[who]}"}, timeout=60)
db = psycopg.connect(PG, autocommit=True)
put = lambda kind, id, data: db.execute("insert into records (kind, id, data) values (%s, %s, %s) on conflict (kind, id) do update set data = excluded.data", (kind, id, json.dumps(data)))
T = lambda secs_ago=60: {"$time": time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime(time.time() - secs_ago))}
EVIL = '<a href="https://evil.example">Evil</a>'
made_orgs = []

try:
    put("organisations", ORG, {"name": f"{EVIL} Co {RUN}", "roles": {uid["owner"]: "owner"}, "people": {uid["owner"]: {"name": "Tess Owner"}}, "memberIds": [uid["owner"]]})
    put("assets", A1, {"assetName": "Made-up tank", "domain": ORG, "ownerOrg": ORG, "assetClass": "pressure-vessel"})
    put("projects", P, {"name": "Made-up inspection", "assetId": A1, "domain": ORG, "people": {uid["owner"]: {"role": "owner"}, uid["member"]: {"role": "editor"}}})
    on_grants(ORG)                               # every organisation is on roles and grants (migration 0006)

    print("T7: profiles")
    full = api("member", "GET", f"/v1/people/{uid['owner']}").json()
    other = api("member", "GET", f"/v1/people/{uid['out']}").json()
    many = api("member", "POST", "/v1/people", {"ids": [uid["owner"], uid["out"]]}).json().get("people", [])
    out_in_many = next((p for p in many if p.get("id") == uid["out"]), {})
    check(f"someone they work with: in full ({sorted(full)[:6]}); anyone else: the name only ({sorted(other)}; several: {sorted(out_in_many)})",
          full.get("email") == PEOPLE["owner"][0] and set(other) <= {"id", "displayName"} and "email" not in out_in_many)

    print("T9: mentions")
    r = api("owner", "POST", "/v1/comments", {"projectId": P, "target": {"type": "inspection", "id": P, "label": "Made-up inspection"},
                                              "text": f"secret plans {RUN}", "mentions": [uid["member"], uid["out"]]})
    def notes(who):
        return db.execute("select count(*) from records where kind = 'notifications' and data->>'userId' = %s and data->>'body' like %s", (uid[who], f"%{RUN}%")).fetchone()[0]
    end = time.time() + 30
    while time.time() < end and not notes("member"):
        time.sleep(1)
    time.sleep(2)
    check(f"mentioned: the team member told ({notes('member')}), someone outside it not ({notes('out')}) ({r.status_code})", notes("member") >= 1 and notes("out") == 0)

    print("T10: a report's author off the inspection")
    put("reports", f"{RUN}-rep", {"reportData": {"projectId": P, "name": "Report"}, "projectId": P, "uid": uid["out"], "createdBy": uid["out"], "freeze": False})
    s = api("out", "POST", f"/v1/html-reports/{RUN}-rep/lock", {"lock": True}).status_code
    check(f"its author, not on the inspection, can't change it ({s})", s in (403, 404))

    print("T10: a record made after subscribing")
    ws = create_connection("ws://localhost:5014/v1/live", timeout=5)
    ws.send(json.dumps({"op": "auth", "token": tok["out"]}))
    seen, subbed, made, end = [], False, False, time.time() + 25
    while time.time() < end:
        try:
            m = json.loads(ws.recv())
        except WebSocketTimeoutException:
            if subbed and not made:
                put("reports", f"{RUN}-later", {"reportData": {"projectId": P, "name": "Made later"}, "projectId": P, "uid": uid["owner"], "createdBy": uid["owner"]})
                made = True
            elif made:
                break
            continue
        if m.get("op") == "ready":
            ws.send(json.dumps({"op": "sub", "id": "r", "topic": {"type": "record", "kind": "reports", "id": f"{RUN}-later"}}))
            subbed = True
        if m.get("op") == "change" and m.get("id") == "r":
            seen.append([d.get("id") for d in m.get("upsert") or []])
    ws.close()
    check(f"someone outside: never sent it ({seen})", made and not any(x for x in seen))

    print("A6: private addresses for an organisation's own engine")
    tries = ["https://[::ffff:7f00:1]/v1", "https://[::ffff:127.0.0.1]/v1", "https://100.64.0.9/v1", "https://[::]/v1", "https://[64:ff9b::a00:1]/v1",
             "https://169.254.169.254/v1", "https://0.0.0.0/v1", "http://localhost:5014/v1"]
    got = {t: api("owner", "POST", f"/v1/orgs/{ORG}/ai/engines", {"name": f"x {RUN}", "kind": "llm", "endpoint": t}).status_code for t in tries}
    check(f"each refused ({sorted(set(got.values()))}: {[t for t, s in got.items() if s != 400]})", all(s == 400 for s in got.values()))

    print("A7: names in emails")
    db.execute("delete from records where kind = 'mail' and data->'to'->>0 = %s", (f"nobody-{RUN}@iso.example",))
    r = api("owner", "POST", f"/v1/orgs/{ORG}/invites", {"email": f"nobody-{RUN}@iso.example", "role": "viewer"})
    mail = db.execute("select data from records where kind = 'mail' and data->'to'->>0 = %s", (f"nobody-{RUN}@iso.example",)).fetchone()
    html = (mail[0] if mail else {}).get("message", {}).get("html", "")
    check(f"the organisation's name escaped in the invitation ({r.status_code}; {html[html.find('join'):html.find('join') + 70]!r})",
          bool(html) and "&lt;a href=" in html and '<a href="https://evil.example">' not in html)

    print("A8: a tiling's options")
    put("models", f"{RUN}-model", {"assetId": A1, "title": "Made-up model", "source": {"path": f"models-source/{RUN}-model/m.obj"}})
    r = api("owner", "POST", f"/v1/models/{RUN}-model/tiling", {"engine": "auto", "options": {"args": ["--evil"], "memory": "99g", "timeout": 1, "optimise": False}})
    w = db.execute("select data->'input'->'options' from records where kind = 'work' and data->'input'->>'modelId' = %s", (f"{RUN}-model",)).fetchone()
    check(f"only whether it is optimised is kept ({r.status_code}: {w[0] if w else None})", w and w[0] == {"optimise": False})
    db.execute("delete from records where kind = 'work' and data->'input'->>'modelId' = %s", (f"{RUN}-model",))

    print("T11: an operator invites an organisation's first administrator")
    put("operators", uid["member"], {"uid": uid["member"], "addedBy": "isolation_smoke"})
    r = api("owner", "POST", "/v1/operator/orgs", {"name": f"Iso {RUN}", "adminEmail": f"first-{RUN}@iso.example"})
    oid = r.json().get("orgId")
    made_orgs.append(oid)
    db.execute("delete from records where kind = 'invitations' and data->>'orgId' = %s", (oid,))
    r2 = api("owner", "POST", f"/v1/operator/orgs/{oid}/admin", {"email": f"second-{RUN}@iso.example"})
    told = db.execute("select count(*) from records where kind = 'mail' and data->'to'->>0 = %s and data->'message'->>'subject' like %s",
                      (PEOPLE["member"][0], f"%invited an administrator into Iso {RUN}%")).fetchone()[0]
    check(f"the other operators told ({r.status_code}, {r2.status_code}; {told})", r2.status_code == 201 and told == 1)

    print("T5: early routes and the idle limit")
    t = token(PEOPLE["member"][0])
    sid = json.loads(base64.urlsafe_b64decode(t.split(".")[1] + "==")).get("sid")
    put("session_activity", sid, {"uid": uid["member"], "lastSeen": T(13 * 3600), "startedAt": T(13 * 3600)})
    h = {"Authorization": f"Bearer {t}"}
    codes = {p: requests.get(f"{API}{p}", headers=h, timeout=30) for p in (f"/v1/orgs/{ORG}/first-steps", f"/v1/orgs/{ORG}/events")}
    check(f"refused, the session too long idle ({ {p.split('/')[-1]: (r.status_code, r.json().get('code')) for p, r in codes.items()} })",
          all(r.status_code == 401 and r.json().get("code") == "session-expired" for r in codes.values()))
    db.execute("delete from records where kind = 'session_activity' and id = %s", (sid,))
finally:
    off_grants(ORG)
    db.execute("delete from records where kind = 'operators' and id = %s and data->>'addedBy' = 'isolation_smoke'", (uid["member"],))
    db.execute("delete from records where id like %s", (f"{RUN}%",))
    db.execute("delete from records where kind in ('comments', 'notifications', 'activity', 'invites', 'models') and (data->>'projectId' = %s or data->>'orgId' = %s or data->>'body' like %s or data->>'assetId' = %s)",
               (P, ORG, f"%{RUN}%", A1))
    db.execute("delete from records where kind = 'mail' and (data->>'to' like %s)", (f"%{RUN}@iso.example%",))
    for o in [x for x in made_orgs if x]:
        db.execute("delete from records where id = %s or data->>'orgId' = %s", (o, o))

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
