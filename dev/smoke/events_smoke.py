"""The event catalogue: webhooks and the pull feed (integrations plan I1; functions/src/events.ts, jobs/events.ts,
api/events.ts, api/maintenance.ts; docs/EVENTS.md), on a made-up turbine owned by the demo client and worked on by
the demo organisation:

  - the catalogue; a webhook for the catalogue's events (its secret once), its events changed, a signed test "ping";
  - a finding made (as an AI scan makes one): finding.created, to the webhook (signature checked) and in the feed;
  - the finding checked: finding.checked, for the inspection's organisation and the asset's owner; touched again: not
    raised twice;
  - a report signed, an inspection sealed, a recommendation approved, a weather alert: each raised once;
  - weather.alert not asked for by the webhook: in the feed, not called;
  - the feed: pages after a cursor, "now", by type, a wrong cursor or type refused; a service account scoped to another
    asset sees none of this asset's events;
  - in the app: Admin › Sign-in and security › Webhooks and events.

The webhook receiver runs here; the job worker reaches it at RECEIVER_HOST (needs WEBHOOKS_ALLOW_PRIVATE=1: dev/api.env.local):

    docker run --rm --network host --ipc=host -e RECEIVER_HOST=$(docker inspect deepdive-dev-jobs-1 -f '{{range .NetworkSettings.Networks}}{{.Gateway}}{{end}}') \\
      -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out mcr.microsoft.com/playwright/python:v1.49.0-noble \\
      bash -c "pip install -q playwright==1.49.0 requests 'psycopg[binary]==3.2.3' && python /smoke/events_smoke.py"
"""
import hashlib, hmac, json, os, sys, threading, time
from http.server import BaseHTTPRequestHandler, HTTPServer
sys.path.insert(0, "/smoke")
import psycopg, requests
from playwright.sync_api import sync_playwright
from stack import API, PEOPLE, api, open_signed_in, sign_in

PG = "postgresql://deepdive:local-dev-password@localhost:5434/deepdive"
TOKEN_URL = "http://localhost:8180/realms/deepdive/protocol/openid-connect/token"
RUN = f"ev{int(time.time()) % 100000}"
ORG, CLIENT, A = "example.com", "demo-client-1", PEOPLE["tester@example.com"]
ASSET, FINDING = f"{RUN}-wtg", f"{RUN}-f1"
PORT = 18980 + int(time.time()) % 9
HOST = os.environ.get("RECEIVER_HOST", "172.17.0.1")
results, got = [], []
db = psycopg.connect(PG, autocommit=True)
put = lambda kind, id, data: db.execute("insert into records (kind, id, data) values (%s, %s, %s) on conflict (kind, id) do update set data = excluded.data",
                                        (kind, id, json.dumps(data)))
patch = lambda kind, id, data: db.execute("update records set data = data || %s::jsonb where kind = %s and id = %s", (json.dumps(data), kind, id))


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}", flush=True)


class Receiver(BaseHTTPRequestHandler):
    def do_POST(self):
        body = self.rfile.read(int(self.headers.get("content-length") or 0))
        got.append({"headers": {k.lower(): v for k, v in self.headers.items()}, "body": body})
        self.send_response(204); self.end_headers()

    def log_message(self, *a):
        pass


server = HTTPServer(("0.0.0.0", PORT), Receiver)
threading.Thread(target=server.serve_forever, daemon=True).start()


def wait_for(fn, seconds=60):
    end = time.time() + seconds
    while time.time() < end:
        v = fn()
        if v:
            return v
        time.sleep(1)
    return fn()


def calls(event):
    return [json.loads(g["body"]) for g in got if g["headers"].get("x-deepdive-event") == event and json.loads(g["body"]).get("assetId") in (ASSET, None)]


def stored(org, type_):
    return db.execute("select count(*) from api_events where org = %s and type = %s and asset = %s", (org, type_, ASSET)).fetchone()[0]


def feed(tok, **q):
    r = requests.get(f"{API}/orgs/{ORG}/events", params=q, headers={"Authorization": f"Bearer {tok}"}, timeout=60)
    return r.status_code, (r.json() if r.headers.get("content-type", "").startswith("application/json") else {})


hook_id = account = P1 = None
try:
    tok = sign_in("tester@example.com")
    put("assets", ASSET, {"assetName": f"Made-up turbine {RUN}", "domain": ORG, "ownerOrg": CLIENT, "siteId": "demo-site-1", "assetClass": "wind-turbine",
                          "users": [A], "createdBy": A, "deleted": False})
    s_, r_ = api(tok, "POST", f"/assets/{ASSET}/inspections", {"name": f"Made-up visit {RUN}", "inspectionDate": "2026-05-01", "projectType": "visual",
        "methods": ["visual"], "profile": {"key": "wind-turbine", "version": 8, "title": "Wind turbine"}, "classes": [{"tag": "Crack"}]})
    assert s_ in (200, 201), (s_, r_)
    P1 = r_.get("id") or r_.get("projectId")

    print("The catalogue and a webhook")
    s, cat = api(tok, "GET", "/events/catalogue")
    names = [e["type"] for e in cat.get("events", [])]
    check(f"the catalogue ({s}; {len(names)} events, tier {cat.get('tier')})", s == 200 and "finding.created" in names and "sensor.alarm" in names and cat.get("keepDays") == 30)
    s, start = feed(tok, cursor="now")
    check(f"the feed from now on ({s}, cursor {start.get('cursor')})", s == 200 and start.get("events") == [] and start.get("cursor", "").isdigit())
    s, hook = api(tok, "POST", f"/orgs/{ORG}/webhooks", {"url": f"http://{HOST}:{PORT}/hook"})
    hook_id, secret = hook.get("id"), hook.get("secret")
    check(f"a webhook, every event by default ({s}; {len(hook.get('events', []))} events)", s == 201 and secret and "finding.created" in hook.get("events", []))
    s, bad = api(tok, "PUT", f"/webhooks/{hook_id}", {"events": ["finding.nonsense"]})
    want = ["finding.created", "finding.checked", "report.signed", "inspection.sealed", "recommendation.approved"]
    s2, changed = api(tok, "PUT", f"/webhooks/{hook_id}", {"events": want})
    check(f"its events changed, an unknown one refused ({s}, {s2})", s == 400 and s2 == 200 and changed.get("events") == want)
    s, listed = api(tok, "GET", f"/orgs/{ORG}/webhooks")
    mine = next((h for h in listed.get("webhooks", []) if h["id"] == hook_id), {})
    check(f"listed without its secret, with the catalogue ({s}; {len(listed.get('catalogue', []))} kinds)",
          s == 200 and mine and "secret" not in mine and any(c["type"] == "weather.alert" and c["available"] for c in listed.get("catalogue", [])))
    s, _ = api(tok, "POST", f"/webhooks/{hook_id}/test")
    ping = wait_for(lambda: next((g for g in got if g["headers"].get("x-deepdive-event") == "ping"), None), 60)
    sig_ok = False
    if ping:
        h = ping["headers"]
        expect = hmac.new(secret.encode(), f"{h['x-deepdive-timestamp']}.".encode() + ping["body"], hashlib.sha256).hexdigest()
        sig_ok = h.get("x-deepdive-signature") == f"sha256={expect}"
    check(f"a signed test call ({s}; arrived {bool(ping)}, signature {sig_ok})", s == 202 and ping and sig_ok)

    print("A finding made, then checked")
    put("findings", FINDING, {"projectId": P1, "assetId": ASSET, "domain": ORG, "kind": "visual", "defectClass": "Crack", "severity": 2, "reviewStatus": "unreviewed",
                              "origin": "ai", "confidence": 0.81, "status": "open", "assetTagIds": [], "createdBy": A, "deleted": False})
    created = wait_for(lambda: calls("finding.created"), 60)
    body = created[0] if created else {}
    check(f"finding.created called ({body.get('id')}; {body.get('data', {}).get('finding', {}).get('defectClass')}, origin {body.get('data', {}).get('finding', {}).get('origin')}, "
          f"asset {body.get('data', {}).get('asset', {}).get('name')!r})",
          body.get("event") == "finding.created" and body.get("orgId") == ORG and body["data"]["finding"]["id"] == FINDING
          and body["data"]["inspection"]["id"] == P1 and body["id"].startswith("evt_"))
    check(f"to the inspection's organisation only (stored: ours {stored(ORG, 'finding.created')}, the owner's {stored(CLIENT, 'finding.created')})",
          stored(ORG, "finding.created") == 1 and stored(CLIENT, "finding.created") == 0)
    patch("findings", FINDING, {"reviewStatus": "checked", "reviewedBy": A, "reviewedAt": "2026-11-28T10:00:00Z"})
    checked = wait_for(lambda: calls("finding.checked"), 60)
    cb = checked[0] if checked else {}
    check(f"finding.checked called (by {cb.get('data', {}).get('checkedBy')!r})", cb.get("data", {}).get("finding", {}).get("reviewStatus") == "checked" and cb["data"].get("checkedBy"))
    check(f"for ours and the asset's owner (stored {stored(ORG, 'finding.checked')}, {stored(CLIENT, 'finding.checked')})",
          stored(ORG, "finding.checked") == 1 and stored(CLIENT, "finding.checked") == 1)
    patch("findings", FINDING, {"note": "touched again"})
    time.sleep(4)
    check(f"touched again: not raised twice (stored {stored(ORG, 'finding.checked')}, called {len(calls('finding.checked'))})",
          stored(ORG, "finding.checked") == 1 and len(calls("finding.checked")) == 1)

    print("Signed, sealed, approved, an alert")
    put("reports", f"{RUN}-r1", {"reportData": {"projectId": P1, "title": f"Report {RUN}"}, "projectId": P1, "domain": ORG, "approver": []})
    patch("reports", f"{RUN}-r1", {"approver": [{"id": A, "time": "2026-11-28T10:05:00Z", "name": "Tester", "orgName": "Example", "tier": "T2", "role": "Approver"}]})
    put("seals", f"{RUN}-s1", {"projectId": P1, "assetId": ASSET, "orgId": ORG, "revision": 1, "reportId": f"{RUN}-r1", "sealedBy": A,
                               "sealedAt": "2026-11-28T10:06:00Z", "hash": "abc", "counts": {"findings": 1}})
    put("recommendations", f"{RUN}-rec", {"assetId": ASSET, "domain": ORG, "ownerOrg": CLIENT, "status": "proposed", "action": "repair", "findingIds": [FINDING], "cases": []})
    patch("recommendations", f"{RUN}-rec", {"status": "approved", "decidedBy": A, "decidedAt": "2026-11-28T10:07:00Z"})
    put("event_alerts", f"{RUN}-al", {"assetId": ASSET, "domain": CLIENT, "siteId": "demo-site-1", "severity": "severe", "headline": "Gusts to 31 m/s (made up)",
                                      "firstDay": "2026-11-27", "lastDay": "2026-11-27", "events": [], "status": "open"})
    signed = wait_for(lambda: calls("report.signed"), 60)
    sealed = wait_for(lambda: calls("inspection.sealed"), 60)
    approved = wait_for(lambda: calls("recommendation.approved"), 60)
    check(f"report.signed ({(signed or [{}])[0].get('data', {}).get('signer')})", signed and signed[0]["data"]["signer"]["tier"] == "T2" and signed[0]["data"]["report"]["id"] == f"{RUN}-r1")
    check(f"inspection.sealed (revision {(sealed or [{}])[0].get('data', {}).get('revision')}; owner too: {stored(CLIENT, 'inspection.sealed')})",
          sealed and sealed[0]["data"]["revision"] == 1 and stored(CLIENT, "inspection.sealed") == 1)
    wr = (approved or [{}])[0].get("data", {}).get("workRequest", {})
    check(f"recommendation.approved, a work request ({wr.get('id')}, {wr.get('actionLabel')})", wr.get("id") == f"{RUN}-rec" and wr.get("status") == "approved")
    wait_for(lambda: stored(CLIENT, "weather.alert"), 30)
    time.sleep(3)
    check(f"weather.alert stored for the owner, not called (not asked for) ({stored(CLIENT, 'weather.alert')}, called {len(calls('weather.alert'))})",
          stored(CLIENT, "weather.alert") == 1 and not calls("weather.alert"))

    print("The feed")
    time.sleep(3)   # settled
    s, page1 = feed(tok, cursor=start["cursor"], limit=2)
    events = list(page1.get("events", []))
    cur, pages = page1.get("cursor"), 1
    while page1.get("more") and pages < 20:
        s, page1 = feed(tok, cursor=cur, limit=2)
        events += page1.get("events", []); cur = page1.get("cursor"); pages += 1
    ours = [e["event"] for e in events if e.get("assetId") == ASSET]
    # in the order they were raised (handlers of different records run side by side), each once
    check(f"pages of 2 after the cursor ({pages} pages; ours {ours})",
          sorted(ours) == sorted(["finding.created", "finding.checked", "report.signed", "inspection.sealed", "recommendation.approved"])
          and ours.index("finding.created") < ours.index("finding.checked") and pages >= 3)
    s, after = feed(tok, cursor=cur)
    check(f"nothing after the last cursor ({s}, {len([e for e in after.get('events', []) if e.get('assetId') == ASSET])})",
          s == 200 and not [e for e in after.get("events", []) if e.get("assetId") == ASSET])
    s, typed = feed(tok, cursor=start["cursor"], types="finding.checked")
    check(f"by type ({[e['event'] for e in typed.get('events', []) if e.get('assetId') == ASSET]})",
          [e["event"] for e in typed.get("events", []) if e.get("assetId") == ASSET] == ["finding.checked"])
    s1, _ = feed(tok, cursor="yesterday")
    s2, _ = feed(tok, types="finding.nonsense")
    check(f"a wrong cursor or type refused ({s1}, {s2})", s1 == 400 and s2 == 400)
    other = db.execute("select id from records where kind = 'assets' and coalesce(data->>'ownerOrg', data->>'domain') = %s and id <> %s and coalesce(data->>'deleted', 'false') <> 'true' limit 1", (ORG, ASSET)).fetchone()[0]
    s, d = api(tok, "POST", f"/orgs/{ORG}/service-accounts", {"name": f"Events test {RUN}", "roleId": f"{ORG}--inspector", "scope": {"kind": "asset", "id": other}})
    account = d.get("account", {}).get("id")
    assert d.get("clientId"), (s, d)
    stok = requests.post(TOKEN_URL, data={"grant_type": "client_credentials", "client_id": d["clientId"], "client_secret": d["secret"]}, timeout=30).json()["access_token"]
    s, theirs = feed(stok, cursor=start["cursor"], limit=500)
    check(f"a service account scoped to another asset: answered, none of ours ({s}; {len(theirs.get('events', []))} events)",
          s == 200 and not [e for e in theirs.get("events", []) if e.get("assetId") == ASSET])

    print("In the app")
    with sync_playwright() as p:
        b = p.chromium.launch()
        ctx, page, errors = open_signed_in(b, "tester@example.com", "/dashboard/admin/security#webhooks", wait_ms=2000, viewport={"width": 1400, "height": 1100})
        card = page.locator("#webhooks")
        card.wait_for(timeout=60000)
        row = card.locator(f"[data-hook='{hook_id}']")
        row.wait_for(timeout=30000)
        txt = row.inner_text()
        check(f"Admin › Webhooks and events: the webhook, its events and last call ({txt[:120]!r})", f"{HOST}:{PORT}" in txt and "finding.checked" not in txt and "checked" in txt.lower())
        card.locator("[data-part=feed-sample]").wait_for(timeout=30000)
        check(f"the latest events shown ({card.locator('[data-part=feed-sample] li').count()})", card.locator("[data-part=feed-sample] li").count() >= 1)
        card.scroll_into_view_if_needed(); page.screenshot(path="/out/events-admin.png", full_page=True)
        check(f"no page errors ({errors[:2]})", not errors)
        b.close()
finally:
    server.shutdown()
    if hook_id:
        db.execute("delete from records where kind in ('webhooks', 'webhook_deliveries') and (id = %s or data->>'hookId' = %s)", (hook_id, hook_id))
    if account:
        api(sign_in("tester@example.com"), "DELETE", f"/service-accounts/{account}")
    db.execute("delete from api_events where asset = %s", (ASSET,))
    db.execute("delete from records where kind in ('recommendations', 'findings', 'seals', 'event_alerts') and data->>'assetId' = %s", (ASSET,))
    db.execute("delete from records where kind = 'reports' and id = %s", (f"{RUN}-r1",))
    if P1:
        db.execute("delete from records where kind in ('tags', 'images', 'evidence', 'annotations', 'datasets') and data->>'projectId' = %s", (P1,))
        db.execute("delete from records where kind = 'projects' and id = %s", (P1,))
        db.execute("delete from records where kind = 'role_grants' and data->'scope'->>'id' = %s", (P1,))
    db.execute("delete from records where kind = 'assets' and id = %s", (ASSET,))

print(f"{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if results and all(results) else "FAIL")
sys.exit(0 if all(results) else 1)
