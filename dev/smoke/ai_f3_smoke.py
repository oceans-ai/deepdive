"""Methods people define, F3 (functions/src/ai-methods.ts, functions/src/api/ai-methods.ts), on made-up records: two
made-up solar blocks inspected three years running, with soiling that spreads, hot spots and a hot spot linked across
visits that heats up fast.

  - refused: no kind of asset, a measure that isn't one, an unknown calculation, approving a version not tried;
  - tried on history: what each would have raised, by year and asset (count, value, rate);
  - approved: the assets it covers analysed (the work queue); alerts only at their latest visit, with the method, its
    level and its reason;
  - a finding changed analyses its asset by itself when its organisation runs methods: the alert follows;
  - an active method changed becomes a new draft (it stops: its alerts resolved at the next analysis); retired: resolved;
  - the nightly sweep scheduled;
  - Admin › AI › Methods: listed, tried from the screen; the dashboard's alerts with their level.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \\
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 requests boto3 'psycopg[binary]==3.2.3' && python /smoke/ai_f3_smoke.py"
"""
import json, sys, time
sys.path.insert(0, "/smoke")
import psycopg
from playwright.sync_api import sync_playwright
from stack import PEOPLE, api, open_signed_in, sign_in

PG = "postgresql://deepdive:local-dev-password@localhost:5434/deepdive"
RUN = f"mt{int(time.time()) % 100000}"
A = PEOPLE["tester@example.com"]
ORG = "example.com"
B1, B2 = f"{RUN}-b1", f"{RUN}-b2"
YEARS = ["2024-06-01", "2025-06-01", "2026-06-01"]
APP = "http://localhost:4200"
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}", flush=True)


db = psycopg.connect(PG, autocommit=True)
put = lambda kind, id, data: db.execute("insert into records (kind, id, data) values (%s, %s, %s) on conflict (kind, id) do update set data = excluded.data",
                                        (kind, id, json.dumps(data)))
get = lambda kind, id: (lambda r: r[0] if r else None)(db.execute("select data from records where kind = %s and id = %s", (kind, id)).fetchone())
alerts_of = lambda asset: [r[0] | {"id": r[1]} for r in db.execute("select data, id from records where kind = 'ai_alerts' and data->>'assetId' = %s", (asset,)).fetchall()]
now_ms = lambda: int(time.time() * 1000) - 2000


def wait(cond, secs, step=0.5):
    end = time.time() + secs
    while time.time() < end:
        try:
            v = cond()
            if v: return v
        except Exception:
            pass
        time.sleep(step)
    return None


def analysed(asset, since):
    return wait(lambda: (lambda r: r if r and r[0] in ("done", "failed") else None)(
        db.execute("select data->>'status' from records where kind = 'work' and data->>'type' = 'progression' and data->>'assetId' = %s and (data->>'queuedMs')::bigint >= %s "
                   "order by (data->>'queuedMs')::bigint desc limit 1", (asset, since)).fetchone()), 60, 1)


method_ids = []
n = 0


def finding(asset, i, cls, sev, **extra):
    global n
    n += 1
    fid = f"{RUN}-f{n}"
    put("findings", fid, {"projectId": f"{asset}-p{i}", "assetId": asset, "domain": ORG, "defectClass": cls, "severity": sev, "status": "open",
                          "createdAt": {"$time": f"{YEARS[i]}T10:{n % 60:02d}:00Z"}, **extra})
    return fid


try:
    for b in (B1, B2):
        put("assets", b, {"assetName": f"Made-up block {b[-2:]} {RUN}", "domain": ORG, "ownerOrg": ORG, "siteId": "demo-site-1", "assetClass": "solar-block",
                          "users": [A], "createdBy": A, "deleted": False})
        for i, d in enumerate(YEARS):
            put("projects", f"{b}-p{i}", {"name": f"Made-up survey {d[:4]}", "domain": ORG, "ownerOrg": ORG, "assetId": b, "inspectionDate": d, "deleted": False,
                                          "methods": ["thermal"], "projectType": "thermal", "people": {A: {"role": "owner", "readonly": False}}})
    # soiling spreads on block 1: 2, 3, 8; block 2: 2, 2, 3
    for b, counts in ((B1, (2, 3, 8)), (B2, (2, 2, 3))):
        for i, c in enumerate(counts):
            for _ in range(c):
                finding(b, i, "Soiling", 1, standardClassKey="soiling")
    # hot spots on block 1: ΔT 15, 22, 30 (separate findings); on block 2 one linked across visits: 10, 12, 30 (+18 in a year)
    hot = [finding(B1, i, "Hot spot", 2, standardClassKey="hot-spot", thermal={"deltaT": dt}) for i, dt in enumerate((15, 22, 30))]
    head = f"{RUN}-h0"
    for i, dt in enumerate((10, 12, 30)):
        put("findings", f"{RUN}-h{i}", {"projectId": f"{B2}-p{i}", "assetId": B2, "domain": ORG, "defectClass": "Hot spot", "standardClassKey": "hot-spot",
                                        "severity": 2, "status": "open", "thermal": {"deltaT": dt}, "defectId": head, "createdAt": {"$time": f"{YEARS[i]}T11:00:00Z"}})
    tok = sign_in("tester@example.com")
    M = lambda body: api(tok, "POST", f"/orgs/{ORG}/ai/methods", body)
    base = lambda **k: {"name": "x", "calculation": "value", "scope": {"assetClasses": ["solar-block"], "measure": "deltaT"}, "limit": {"op": ">", "value": 20},
                        "action": {"level": "warning"}, **k}

    print("Refused")
    for body, why in ((base(scope={"assetClasses": [], "measure": "deltaT"}), "no kind of asset"), (base(scope={"assetClasses": ["solar-block"], "measure": "temperature!"}), "a measure that isn't one"),
                      (base(calculation="guess"), "an unknown calculation"), (base(limit={"op": "≈", "value": 3}), "an unknown comparison")):
        s, e = M(body)
        check(f"refused: {why} ({s}: {e.get('message')})", s == 400)

    print("Drafted and tried on history")
    s, m1 = M({"name": "More soiling", "calculation": "count", "scope": {"assetClasses": ["solar-block"], "defectClasses": ["soiling"]},
               "limit": {"op": ">=", "value": 4}, "action": {"level": "warning"}, "description": "Soiling spreading: plan a clean"})
    s2, m2 = M({"name": "Hot ΔT", "calculation": "value", "scope": {"assetClasses": ["solar-block"], "defectClasses": ["hot-spot"], "measure": "deltaT"},
                "limit": {"op": ">", "value": 20}, "action": {"level": "critical"}})
    s3, m3 = M({"name": "Heating up fast", "calculation": "rate", "scope": {"assetClasses": ["solar-block"], "defectClasses": ["hot-spot"], "measure": "deltaT"},
                "limit": {"op": ">", "value": 10}, "action": {"level": "warning"}})
    method_ids += [m1.get("id"), m2.get("id"), m3.get("id")]
    check(f"three drafts ({s}, {s2}, {s3})", s == s2 == s3 == 201 and m1["status"] == "draft" and m1["version"] == 1)
    s, e = api(tok, "POST", f"/orgs/{ORG}/ai/methods/{m1['id']}/approve", {})
    check(f"refused: approving a version not tried ({s}: {e.get('message')})", s == 409)
    s, t1 = api(tok, "POST", f"/orgs/{ORG}/ai/methods/{m1['id']}/try", {})
    mine = lambda t: [x for x in t.get("examples") or [] if x["assetId"] in (B1, B2)]
    check(f"More soiling tried ({s}): {[(x['assetName'][-9:], x['date'], x['result']) for x in mine(t1)]}",
          s == 200 and [(x["assetId"], x["date"], x["result"]) for x in mine(t1)] == [(B1, "2026-06-01", 5)])
    s, t2 = api(tok, "POST", f"/orgs/{ORG}/ai/methods/{m2['id']}/try", {})
    check(f"Hot ΔT tried: two visits over 20 on block 1, one on block 2 (its linked hot spot's last), by year {t2.get('byYear')}",
          sorted((x["assetId"], x["date"], x["result"]) for x in mine(t2)) == [(B1, "2025-06-01", 22), (B1, "2026-06-01", 30), (B2, "2026-06-01", 30)])
    s, t3 = api(tok, "POST", f"/orgs/{ORG}/ai/methods/{m3['id']}/try", {})
    check(f"Heating up fast tried: the linked hot spot, +18 K a year ({[(x['result'], x['reason']) for x in mine(t3)]})",
          [x["assetId"] for x in mine(t3)] == [B2] and abs(mine(t3)[0]["result"] - 18) < 0.1)

    print("Approved: running")
    t0 = now_ms()
    for m in (m1, m2, m3):
        s, r = api(tok, "POST", f"/orgs/{ORG}/ai/methods/{m['id']}/approve", {})
    check(f"approved ({s}): {r}", s == 200 and r.get("analysing", 0) >= 2)
    analysed(B1, t0); analysed(B2, t0)
    a1 = sorted((a["methodName"], a["level"], a["date"]) for a in alerts_of(B1) if a.get("source") == "method" and a["status"] == "open")
    a2 = sorted((a["methodName"], a["level"]) for a in alerts_of(B2) if a.get("source") == "method" and a["status"] == "open")
    check(f"block 1's alerts, at its latest visit only: {a1}", a1 == [("Hot ΔT", "critical", "2026-06-01"), ("More soiling", "warning", "2026-06-01")])
    check(f"block 2's: {a2}", a2 == [("Heating up fast", "warning"), ("Hot ΔT", "critical")])
    hot_alert = next(a for a in alerts_of(B1) if a.get("methodName") == "Hot ΔT")
    check(f"its reason: {hot_alert['reason']!r}, its finding's image to open", hot_alert["reason"] == "Hot ΔT: ΔT 30 K > 20" and hot_alert["findingId"] == hot[2])

    print("Following the findings")
    t1m = now_ms()
    s, _ = api(tok, "PATCH", f"/findings/{hot[2]}", {"thermal": {"deltaT": 18}})
    analysed(B1, t1m)
    check(f"a hot spot cooled ({s}): its alert resolved by itself", (get("ai_alerts", hot_alert["id"]) or {}).get("status") == "resolved")
    t2m = now_ms()
    s, ch = api(tok, "PATCH", f"/orgs/{ORG}/ai/methods/{m1['id']}", {"limit": {"op": ">=", "value": 10}})
    check(f"an active method changed ({s}): a new draft, v{ch.get('version')}, stopped", s == 200 and ch.get("status") == "draft" and ch.get("version") == 2)
    api(tok, "POST", f"/assets/{B1}/progression/run", {}); analysed(B1, t2m)
    soil = [a for a in alerts_of(B1) if a.get("methodName") == "More soiling"]
    check(f"its alert resolved at the next analysis ({[a['status'] for a in soil]})", soil and all(a["status"] == "resolved" for a in soil))
    s, r = api(tok, "POST", f"/orgs/{ORG}/ai/methods/{m3['id']}/retire", {})
    check(f"retired ({s}): its open alerts resolved ({r.get('resolved')})", s == 200 and r.get("resolved") == 1)
    sched = db.execute("select cron from pgboss.schedule where name = 'nightly-methods'").fetchone()
    check(f"the nightly sweep scheduled ({sched})", sched and sched[0] == "30 2 * * *")

    print("On the screen")
    # one live alert for the dashboard: Hot ΔT back over its limit
    t3m = now_ms()
    api(tok, "PATCH", f"/findings/{hot[2]}", {"thermal": {"deltaT": 31}}); analysed(B1, t3m)
    with sync_playwright() as p:
        b = p.chromium.launch()
        ctx, page, errors = open_signed_in(b, "tester@example.com", wait_ms=2000, viewport={"width": 1440, "height": 1300})
        page.goto(f"{APP}/dashboard/admin/ai?tab=rules", wait_until="load")
        items = page.locator("[data-part=ai-methods] [data-method]")
        check(f"Admin › AI › Methods: listed ({items.count()})", wait(lambda: page.locator(f"[data-method='{m2['id']}']").count() == 1, 30))
        page.locator(f"[data-method='{m2['id']}'] [data-act=method-try]").click()
        res = page.locator(f"[data-method='{m2['id']}'] [data-part=method-try-result]")
        check("tried from the screen: what it would have raised", wait(lambda: res.count() == 1 and "By year" in res.inner_text(), 30))
        page.screenshot(path="/out/ai-methods.png", full_page=True)
        page.goto(f"{APP}/dashboard/home", wait_until="load")
        row = page.locator(f"[data-part=progression-alerts] [data-alert='{hot_alert['id']}']")
        # newest visit first, five shown: other checks' alerts can push this one under "Show all"
        page.locator("[data-attention=worse]").wait_for(timeout=30000)   # Home: the alerts open from the attention strip
        page.locator("[data-attention=worse]").click()
        page.locator("[data-part=progression-alerts]").wait_for(timeout=30000)
        more = page.locator("[data-part=progression-alerts] button.link", has_text="Show all")
        if more.count(): more.first.click()
        check("the dashboard: the method's alert with its level", wait(lambda: row.count() == 1 and "critical" in row.inner_text().lower(), 30))
        check(f"no page errors ({errors[:2]})", not errors)
        b.close()
finally:
    for m in method_ids:
        if m: db.execute("delete from records where kind = 'ai_methods' and id = %s", (m,))
    db.execute("delete from records where kind in ('findings', 'projects', 'assets') and id like %s", (f"{RUN}-%",))
    db.execute("delete from records where kind = 'ai_alerts' and data->>'assetId' like %s", (f"{RUN}-%",))
    db.execute("delete from records where kind = 'work' and data->>'assetId' like %s", (f"{RUN}-%",))

print(f"\n{sum(results)}/{len(results)} checks passed")
sys.exit(0 if all(results) else 1)
