"""Maintenance, both ways (functions/src/api/maintenance.ts; the assess-and-decide plan, steps 3 and 4), on a made-up
wind turbine with a made-up defect:

  - the maintenance system's references on the asset and a tag;
  - a webhook added (its secret shown once); an approved recommendation pushed to it, signed (checked here with the
    secret), and pulled as a work request with the asset's and tag's references;
  - acknowledged with a work order number (sent);
  - what maintenance did, sent back by work order: refused when it makes no sense; applied once (a retry is not applied
    twice); a repair becomes an event in the asset's lifecycle; the defect seen again at a later visit "came back";
  - what it teaches: findings remember what was found; no defect found is no label and its patch "not a defect";
    growth not measured across a repair; what maintenance found, by class;
  - an update that matches nothing kept for a person, then linked;
  - in the browser: "Record what was done" on a case in Assess.

The webhook receiver runs here; the job worker reaches it at RECEIVER_HOST (this machine as the Docker network sees it):

    docker run --rm --network host --ipc=host -e RECEIVER_HOST=$(docker inspect deepdive-dev-jobs-1 -f '{{range .NetworkSettings.Networks}}{{.Gateway}}{{end}}') \\
      -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out mcr.microsoft.com/playwright/python:v1.49.0-noble \\
      bash -c "pip install -q playwright==1.49.0 requests 'psycopg[binary]==3.2.3' && python /smoke/maintenance_smoke.py"
(needs WEBHOOKS_ALLOW_PRIVATE=1 for the API and the job worker: dev/api.env.local)
"""
import hashlib, hmac, json, os, sys, threading, time
from http.server import BaseHTTPRequestHandler, HTTPServer
sys.path.insert(0, "/smoke")
import psycopg
from stack import PEOPLE, api, open_signed_in, sign_in

PG = "postgresql://deepdive:local-dev-password@localhost:5434/deepdive"
RUN = f"mn{int(time.time()) % 100000}"
ORG, A = "example.com", PEOPLE["tester@example.com"]
ASSET, TAG = f"{RUN}-wtg", f"{RUN}-tag"
P1 = P2 = None
PORT = 18990 + int(time.time()) % 9
HOST = os.environ.get("RECEIVER_HOST", "172.17.0.1")
results, got = [], []
db = psycopg.connect(PG, autocommit=True)
put = lambda kind, id, data: db.execute("insert into records (kind, id, data) values (%s, %s, %s) on conflict (kind, id) do update set data = excluded.data",
                                        (kind, id, json.dumps(data)))
get = lambda kind, id: (lambda r: r[0] if r else None)(db.execute("select data from records where kind = %s and id = %s", (kind, id)).fetchone())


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


hook_id = None
try:
    tok = sign_in("tester@example.com")
    # owned by the demo client and worked on by the demo vendor (as the demo turbine): the vendor's staff may approve there
    put("assets", ASSET, {"assetName": f"Made-up turbine {RUN}", "domain": ORG, "ownerOrg": "demo-client-1", "siteId": "demo-site-1", "assetClass": "wind-turbine",
                          "users": [A], "createdBy": A, "deleted": False})
    put("asset_tags", TAG, {"assetId": ASSET, "domain": ORG, "name": "Blade A (made up)", "nameKey": "blade a (made up)", "kind": "component", "source": "manual"})
    # the visits made through the API, as a person makes them: their maker on the team (who may then approve)
    LEVELS = [{"level": n, "label": l, "title": l, "condition": c} for n, l, c in ((1, "Minor", "minor"), (2, "Moderate", "moderate"), (3, "Severe", "severe"))]
    made = []
    for date in ("2025-05-01", "2026-05-01"):
        s_, r_ = api(tok, "POST", f"/assets/{ASSET}/inspections", {"name": f"Made-up visit {date[:4]}", "inspectionDate": date, "projectType": "visual",
            "methods": ["visual"], "profile": {"key": "wind-turbine", "version": 8, "title": "Wind turbine"},
            "classes": [{"tag": "Crack", "profileClassKey": "crack", "levels": LEVELS}]})
        assert s_ in (200, 201), (s_, r_)
        made.append(r_.get("id") or r_.get("projectId"))
    P1, P2 = made
    place = {"blade": "A", "distanceFromRoot": 12, "bladeSide": "Leading edge"}
    put("findings", f"{RUN}-c1", {"projectId": P1, "assetId": ASSET, "domain": ORG, "kind": "visual", "defectClass": "Crack", "severity": 2, "reviewStatus": "checked",
                                  "origin": "workspace", "status": "open", "values": place, "assetTagIds": [TAG],
                                  "defectId": f"{RUN}-c1"})   # the head of its chain, as linking the same defect leaves it

    print("References and the webhook")
    s, _ = api(tok, "PUT", f"/assets/{ASSET}/external-refs", {"refs": [{"system": "MadeUpCMMS", "kind": "floc", "id": "WTG-07"}]})
    s2, _ = api(tok, "PUT", f"/tags/{TAG}/external-refs", {"refs": [{"system": "MadeUpCMMS", "kind": "equipment", "id": "BLD-A-07"}]})
    s3, _ = api(tok, "PUT", f"/assets/{ASSET}/external-refs", {"refs": [{"system": "MadeUpCMMS", "kind": "nonsense", "id": "x"}]})
    check(f"references on the asset and the tag, a wrong kind refused ({s}, {s2}, {s3})", s == 200 and s2 == 200 and s3 == 400)
    s, bad = api(tok, "POST", f"/orgs/{ORG}/webhooks", {"url": "ftp://example.org/hook"})
    check(f"a webhook that isn't a web address refused ({s})", s == 400)
    s, hook = api(tok, "POST", f"/orgs/{ORG}/webhooks", {"url": f"http://{HOST}:{PORT}/hook"})
    hook_id = hook.get("id")
    s2, hooks = api(tok, "GET", f"/orgs/{ORG}/webhooks")
    check(f"added, its secret shown once ({s}; listed without it: {all('secret' not in h for h in hooks.get('webhooks', []))})",
          s == 201 and hook.get("secret") and all("secret" not in h for h in hooks.get("webhooks", [])))

    print("Approved: pushed and pulled")
    s, view = api(tok, "GET", f"/assets/{ASSET}/assess")
    case = view["cases"][0]
    s, rec = api(tok, "POST", f"/assets/{ASSET}/recommendations", {"caseIds": [case["id"]], "action": "repair", "urgency": {"kind": "by", "date": "2026-09-30"},
                                                                    "reason": "Made up: fill and seal the crack"})
    s, dec = api(tok, "POST", f"/recommendations/{rec['id']}/decide", {"decision": "approve"})
    check(f"approved ({s}: {dec.get('status') or dec.get('message')})", s == 200 and dec.get("status") == "approved")
    call = wait_for(lambda: next((g for g in got if g["headers"].get("x-deepdive-event") == "work-request.approved"), None))
    ok_sig = False
    if call:
        ts, sig = call["headers"].get("x-deepdive-timestamp", ""), call["headers"].get("x-deepdive-signature", "")
        want = "sha256=" + hmac.new(hook["secret"].encode(), f"{ts}.".encode() + call["body"], hashlib.sha256).hexdigest()
        ok_sig = hmac.compare_digest(want, sig)
    wr = json.loads(call["body"])["workRequest"] if call else {}
    check(f"pushed to the webhook, signed ({bool(call)}, signature right: {ok_sig})", call and ok_sig)
    check(f"…what to do, by when, where in the maintenance system's words ({wr.get('actionLabel')}, due {wr.get('dueDate')}, {wr.get('asset', {}).get('externalRefs')}, {[t['externalRefs'] for t in wr.get('location', {}).get('tags', [])]})",
          wr.get("actionLabel") == "Repair" and wr.get("dueDate") == "2026-09-30" and wr["asset"]["externalRefs"][0]["id"] == "WTG-07"
          and wr["location"]["tags"][0]["externalRefs"][0]["id"] == "BLD-A-07")
    s, lst = api(tok, "GET", f"/orgs/{ORG}/work-requests?status=approved")
    check(f"pulled as a work request ({s})", s == 200 and any(w["id"] == rec["id"] for w in lst.get("workRequests", [])))
    s, ack = api(tok, "POST", f"/work-requests/{rec['id']}/ack", {"system": "MadeUpCMMS", "workOrder": f"WO-{RUN}"})
    s2, _ = api(tok, "POST", f"/work-requests/{rec['id']}/ack", {"system": "MadeUpCMMS", "workOrder": "WO-OTHER"})
    check(f"acknowledged with its work order: sent ({s}: {ack.get('status')}); another number refused ({s2})", s == 200 and ack.get("status") == "sent" and s2 == 409)

    print("What maintenance did")
    s1, _ = api(tok, "POST", "/maintenance/updates", {"system": "MadeUpCMMS", "workOrder": f"WO-{RUN}", "outcome": "repaired", "status": "in-progress"})
    s2, _ = api(tok, "POST", "/maintenance/updates", {"system": "MadeUpCMMS", "workOrder": f"WO-{RUN}", "status": "deferred"})
    check(f"refused: repaired but still in progress, deferred without why ({s1}, {s2})", s1 == 400 and s2 == 400)
    upd = {"system": "MadeUpCMMS", "workOrder": f"WO-{RUN}", "outcome": "repaired", "completedAt": "2025-09-15", "notes": "Filled and sealed (made up)", "hours": 3}
    s, r = api(tok, "POST", "/maintenance/updates", upd)
    s2, r2 = api(tok, "POST", "/maintenance/updates", upd)
    check(f"applied by its work order ({s}: {r.get('status')}); the same again not applied twice ({s2}: duplicate {r2.get('duplicate')})",
          s == 201 and r.get("status") == "applied" and s2 == 200 and r2.get("duplicate") is True)
    done = get("recommendations", rec["id"]) or {}
    check(f"its recommendation done, with what was done ({done.get('status')}, {(done.get('outcome') or {}).get('kind')})",
          done.get("status") == "done" and (done.get("outcome") or {}).get("kind") == "repaired")
    ev = db.execute("select data from records where kind = 'asset_events' and data->>'assetId' = %s", (ASSET,)).fetchone()
    check(f"a repair in the asset's lifecycle, at the defect's tag ({ev and ev[0].get('type')}, {ev and ev[0].get('date')}, {ev and ev[0].get('tagIds')})",
          ev and ev[0]["type"] == "repair" and ev[0]["date"] == "2025-09-15" and ev[0]["tagIds"] == [TAG])
    check("…and the update pushed to the webhook", wait_for(lambda: any(g["headers"].get("x-deepdive-event") == "work-request.updated" for g in got), 60))

    print("Seen again after its repair")
    put("findings", f"{RUN}-c2", {"projectId": P2, "assetId": ASSET, "domain": ORG, "kind": "visual", "defectClass": "Crack", "severity": 1, "reviewStatus": "checked",
                                  "origin": "workspace", "status": "open", "values": place, "defectId": f"{RUN}-c1", "sameAsId": f"{RUN}-c1",
                                  "imageId": f"{RUN}-img", "geometry": {"shape": "rectangle", "points": [10, 10, 60, 10, 60, 40, 10, 40]}})
    s, view = api(tok, "GET", f"/assets/{ASSET}/assess")
    c = next((x for x in view["cases"] if x["id"] == case["id"]), {})
    check(f"it came back ({c.get('flags', {}).get('cameBack')}; its decision says repaired: {(c.get('decision') or {}).get('outcome')})",
          c.get("flags", {}).get("cameBack") and (c.get("decision") or {}).get("outcome", {}).get("kind") == "repaired")

    print("What it teaches")
    check(f"the repaired finding remembers it ({(get('findings', f'{RUN}-c1') or {}).get('field')})", (get("findings", f"{RUN}-c1") or {}).get("field", {}).get("outcome") == "repaired")
    s, prog = api(tok, "GET", f"/assets/{ASSET}/progression")
    tr = next((t for t in prog.get("tracks", []) if t["track"] == f"{RUN}-c1"), {})
    check(f"growth not measured across the repair ({s}: repairs {tr.get('repairs')}, steps {len(tr.get('steps', []))})", s == 200 and tr.get("repairs") == ["2025-09-15"] and tr.get("steps") == [])

    print("An update that matches nothing")
    s, un = api(tok, "POST", "/maintenance/updates", {"system": "MadeUpCMMS", "workOrder": f"WO-UNKNOWN-{RUN}", "outcome": "no-defect-found", "orgId": ORG})
    s2, lst = api(tok, "GET", f"/orgs/{ORG}/maintenance/updates?status=unmatched")
    check(f"kept for a person ({s}: {un.get('status')}; listed {any(u['id'] == un.get('id') for u in lst.get('updates', []))})",
          s == 202 and un.get("status") == "unmatched" and any(u["id"] == un.get("id") for u in lst.get("updates", [])))
    s, rec2 = api(tok, "POST", f"/assets/{ASSET}/recommendations", {"caseIds": [case["id"]], "action": "inspect", "method": "close-up drone",
                                                                     "urgency": {"kind": "next-inspection"}, "reason": "Made up: look again"})
    api(tok, "POST", f"/recommendations/{rec2['id']}/decide", {"decision": "approve"})
    s, linked = api(tok, "POST", f"/maintenance/updates/{un['id']}/link", {"workRequestId": rec2["id"]})
    check(f"linked by a person: applied ({s}: {(get('recommendations', rec2['id']) or {}).get('outcome', {}).get('kind')})",
          s == 200 and (get("recommendations", rec2["id"]) or {}).get("outcome", {}).get("kind") == "no-defect-found")
    c2 = get("findings", f"{RUN}-c2") or {}
    fb = db.execute("select data from records where kind = 'ai_feedback' and data->>'findingId' = %s", (f"{RUN}-c2",)).fetchone()
    check(f"no defect found: the finding remembers it ({(c2.get('field') or {}).get('outcome')}) and its patch teaches \"not a defect\" ({fb and fb[0].get('reason')})",
          (c2.get("field") or {}).get("outcome") == "no-defect-found" and fb and fb[0]["event"] == "rejected" and fb[0]["reason"] == "field-not-found")
    s, fo = api(tok, "GET", f"/orgs/{ORG}/ai/field-outcomes")
    crack = next((c for c in fo.get("classes", []) if c["classKey"] == "crack"), {})
    check(f"what maintenance found, by class ({s}: people's {crack.get('person')}, right on site {crack.get('personRight')})",
          s == 200 and (crack.get("person") or {}).get("repaired", 0) >= 1 and (crack.get("person") or {}).get("no-defect-found", 0) >= 1)

    print("In the browser")
    s, rec3 = api(tok, "POST", f"/assets/{ASSET}/recommendations", {"caseIds": [case["id"]], "action": "monitor", "urgency": {"kind": "next-inspection"}, "reason": "Made up: watch it"})
    api(tok, "POST", f"/recommendations/{rec3['id']}/decide", {"decision": "approve"})
    from playwright.sync_api import sync_playwright
    with sync_playwright() as pw:
        b = pw.chromium.launch()
        ctx, page, errors = open_signed_in(b, "tester@example.com", f"/dashboard/assets/{ASSET}/assess", viewport={"width": 1600, "height": 1000})
        page.wait_for_selector(f'[data-case="{case["id"]}"]', timeout=40000); page.wait_for_timeout(1500)
        page.click('[data-act="rec-record"]'); page.select_option('[data-field="done-outcome"]', "worse-than-reported")
        page.fill('[data-field="done-notes"]', "Longer than reported (e2e)"); page.click('[data-act="done-save"]')
        page.wait_for_selector('[data-part="outcome"]', timeout=15000)
        page.screenshot(path="/out/maintenance.png")
        r3 = get("recommendations", rec3["id"]) or {}
        check(f"recorded in Assess ({r3.get('status')}, {(r3.get('outcome') or {}).get('kind')}, from {(r3.get('outcome') or {}).get('source')}); errors {errors}",
              r3.get("status") == "done" and (r3.get("outcome") or {}).get("kind") == "worse-than-reported" and (r3.get("outcome") or {}).get("source") == "app" and not errors)
        b.close()
finally:
    server.shutdown()
    if hook_id:
        db.execute("delete from records where kind in ('webhooks', 'webhook_deliveries') and (id = %s or data->>'hookId' = %s)", (hook_id, hook_id))
    db.execute("delete from records where kind = 'maintenance_updates' and (data->>'recommendationId' in (select id from records where kind = 'recommendations' and data->>'assetId' = %s) or data->'update'->>'workOrder' like %s)",
               (ASSET, f"%{RUN}%"))
    db.execute("delete from records where kind in ('recommendations', 'asset_events', 'findings', 'asset_tags', 'ai_feedback') and data->>'assetId' = %s", (ASSET,))
    for pid in filter(None, [P1, P2]):
        db.execute("delete from records where kind in ('tags', 'images', 'evidence', 'annotations', 'datasets') and data->>'projectId' = %s", (pid,))
        db.execute("delete from records where kind = 'projects' and id = %s", (pid,))
        db.execute("delete from records where kind = 'role_grants' and data->'scope'->>'id' = %s", (pid,))
    db.execute("delete from records where kind = 'assets' and id like %s", (f"{RUN}%",))

print(f"{sum(results)}/{len(results)} checks passed")
sys.exit(0 if all(results) else 1)
