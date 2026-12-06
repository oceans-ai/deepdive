"""The AI plan's progression and alerts, F2 (functions/src/progression.ts, functions/src/api/progression.ts), on made-up
records: a wind turbine inspected four years running with six defects linked across the visits (each "damaged area"
growing about 10 cm² a year, one about 100 cm² a year), and a second turbine with one defect seen twice.

  - each step's change and change a year, by the inspections' dates;
  - the asset's own spread: the fast one is unusual against it, the others are not;
  - too few changes to judge by the spread: the simple rules (its level went up; it grew by half or more);
  - linking two findings as the same defect analyses the asset by itself (the work queue);
  - an alert acknowledged stays so when analysed again; one no longer unusual is resolved;
  - the organisation's settings: defaults, refused out of range, a higher k leaves the fast one usual;
  - the screens: Review's Progression (the change, the alert, acknowledged from there); the dashboard's alerts, opening
    the finding's own image in Review; Admin › AI's settings.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \\
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 requests boto3 'psycopg[binary]==3.2.3' && python /smoke/ai_f2_smoke.py"
"""
import json, sys, time
sys.path.insert(0, "/smoke")
import psycopg
from playwright.sync_api import sync_playwright
from stack import PEOPLE, api, open_signed_in, sign_in

PG = "postgresql://deepdive:local-dev-password@localhost:5434/deepdive"
RUN = f"pr{int(time.time()) % 100000}"
A = PEOPLE["tester@example.com"]
ORG = "example.com"
WTG, WTG2 = f"{RUN}-wtg", f"{RUN}-wtg2"
YEARS = ["2023-06-01", "2024-06-01", "2025-06-01", "2026-06-01"]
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


def work_done(asset, since):
    """The asset's progression work queued after `since` (ms), once it has finished."""
    return wait(lambda: (lambda r: r if r and r[0] in ("done", "failed") else None)(
        db.execute("select data->>'status' from records where kind = 'work' and data->>'type' = 'progression' and data->>'assetId' = %s and (data->>'queuedMs')::bigint >= %s "
                   "order by (data->>'queuedMs')::bigint desc limit 1", (asset, since)).fetchone()), 60, 1)


now_ms = lambda: int(time.time() * 1000) - 2000


org_before = get("organisations", ORG) or {}
try:
    base = {"domain": ORG, "ownerOrg": ORG, "siteId": "demo-site-1", "assetClass": "wind-turbine", "users": [A], "createdBy": A, "deleted": False}
    put("assets", WTG, {**base, "assetName": f"Made-up WTG {RUN}"})
    put("assets", WTG2, {**base, "assetName": f"Made-up WTG {RUN} (2)"})
    proj = {}
    for asset in (WTG, WTG2):
        for i, d in enumerate(YEARS):
            pid = f"{asset}-p{i}"
            proj[(asset, i)] = pid
            put("projects", pid, {"name": f"Made-up survey {d[:4]}", "domain": ORG, "ownerOrg": ORG, "assetId": asset, "inspectionDate": d, "deleted": False,
                                  "methods": ["visual"], "projectType": "visual", "people": {A: {"role": "owner", "readonly": False}}})
    rates = [10, 11, 9, 10, 12, 100]       # cm² a year; the last grows fast
    IMG = f"{RUN}-img"
    put("images", IMG, {"projectId": proj[(WTG, 3)], "assetId": WTG, "domain": ORG, "fileName": "made-up.jpg", "deleted": False, "mediumFileSize": {"width": 1280, "height": 960}})
    put("evidence", f"images_{IMG}", {"projectId": proj[(WTG, 3)], "assetId": WTG, "domain": ORG, "kind": "image", "title": "made-up.jpg", "source": {"collection": "images", "id": IMG}, "tagIds": []})
    for t, rate in enumerate(rates):
        head = f"{RUN}-t{t}-0"
        for i in range(4):
            fid = f"{RUN}-t{t}-{i}"
            extra = {"imageId": IMG, "evidenceId": f"images_{IMG}"} if (t == 5 and i == 3) else {}
            put("findings", fid, {"projectId": proj[(WTG, i)], "assetId": WTG, "domain": ORG, "defectClass": "Leading edge erosion", "severity": 1, "status": "open",
                                  "values": {"blade": "A", "distanceFromRoot": 10 + t * 5, "areaCm2": 20 + rate * i}, "defectId": head,
                                  "createdAt": {"$time": f"{YEARS[i]}T10:{t:02d}:00Z"}, **extra})
    FAST = f"{RUN}-t5-3"
    tok = sign_in("tester@example.com")
    db.execute("update records set data = data - 'ai' where kind = 'organisations' and id = %s", (ORG,))

    print("Progression along the tracks")
    s, r = api(tok, "GET", f"/assets/{WTG}/progression")
    tracks = r.get("tracks") or []
    steps = [st for t in tracks for st in t["steps"] if st["measure"] == "values.areaCm2"]
    fast = [st for st in steps if st["findingId"] == FAST]
    check(f"6 tracks, {len(steps)} changes of the damaged area ({s}); the fast one's last: {fast[0]['from'] if fast else None} → {fast[0]['to'] if fast else None}, "
          f"{fast[0]['ratePerYear'] if fast else None} a year",
          s == 200 and len(tracks) == 6 and len(steps) == 18 and fast and fast[0]["from"] == 220 and fast[0]["to"] == 320 and abs(fast[0]["ratePerYear"] - 100) < 1)
    sp = next((x for x in r.get("spread") or [] if x["measure"] == "values.areaCm2" and x["classKey"] == "*"), {})
    check(f"the asset's spread of it: mean {sp.get('mean')}, sd {sp.get('sd')}, {sp.get('n')} changes", sp.get("n") == 18 and 20 < sp.get("mean", 0) < 30)

    print("Alerts")
    t0 = now_ms()
    s, q = api(tok, "POST", f"/assets/{WTG}/progression/run", {})
    check(f"analysed through the work queue ({s}, {work_done(WTG, t0)})", s == 200 and q.get("taskId"))
    al = [a for a in alerts_of(WTG) if a["status"] == "open"]
    check(f"the fast one alerted against the asset's spread, the others not ({[(a['findingId'][-5:], a['measure'], a['basis']) for a in al]})",
          {(a["findingId"], a["measure"]) for a in al} == {(f"{RUN}-t5-{i}", "values.areaCm2") for i in (1, 2, 3)} and all(a["basis"] == "spread" for a in al))
    fa = next((a for a in al if a["findingId"] == FAST), {})
    check(f"its reason: {fa.get('reason')!r}", "a year the worse way" in str(fa.get("reason")) and "above this asset's usual" in str(fa.get("reason")))

    # the second turbine: one defect at two visits, not linked yet; linking it analyses the asset by itself
    put("findings", f"{RUN}-u0", {"projectId": proj[(WTG2, 0)], "assetId": WTG2, "domain": ORG, "defectClass": "Crack", "severity": 1, "status": "open",
                                  "values": {"blade": "B", "distanceFromRoot": 30, "areaCm2": 10}, "createdAt": {"$time": "2023-06-01T10:00:00Z"}})
    put("findings", f"{RUN}-u1", {"projectId": proj[(WTG2, 1)], "assetId": WTG2, "domain": ORG, "defectClass": "Crack", "severity": 2, "status": "open",
                                  "values": {"blade": "B", "distanceFromRoot": 30.4, "areaCm2": 20}, "createdAt": {"$time": "2024-06-01T10:00:00Z"}})
    t1 = now_ms()
    s, _ = api(tok, "POST", "/defects/same", {"findingId": f"{RUN}-u1", "sameAsId": f"{RUN}-u0"})
    done = work_done(WTG2, t1)
    a2 = sorted((a["measure"], a["basis"]) for a in alerts_of(WTG2))
    check(f"linked ({s}): analysed by itself ({done}); too few changes, the simple rules: {a2}",
          s == 200 and a2 == [("severity", "rule"), ("values.areaCm2", "rule")])

    print("Decisions kept, and resolved")
    s, _ = api(tok, "PATCH", f"/alerts/{fa['id']}", {"status": "acknowledged", "note": "made-up note"})
    s2, _ = api(tok, "PATCH", f"/alerts/{fa['id']}", {"status": "maybe"})
    check(f"acknowledged ({s}); refused: an unknown status ({s2})", s == 200 and s2 == 400)
    t2 = now_ms()
    api(tok, "POST", f"/assets/{WTG}/progression/run", {}); work_done(WTG, t2)
    check("analysed again: still acknowledged", (get("ai_alerts", fa["id"]) or {}).get("status") == "acknowledged")
    # the middle step of the fast one corrected to the usual growth: its alert resolved
    mid = f"{RUN}-t5-2"
    s, _ = api(tok, "PATCH", f"/findings/{mid}", {"values": {"areaCm2": 130}})
    t3 = now_ms()
    wait(lambda: work_done(WTG, t3), 30, 1)
    mid_alert = next((a for a in alerts_of(WTG) if a["findingId"] == mid), {})
    check(f"a linked finding corrected ({s}) analyses the asset by itself; its step no longer unusual: {mid_alert.get('status')}", mid_alert.get("status") == "resolved")

    print("Settings")
    s, st = api(tok, "GET", f"/orgs/{ORG}/ai/progression")
    check(f"defaults ({s}): {st}", st == {"sigma": 1, "minSamples": 5, "growthPct": 50})
    s, _ = api(tok, "PUT", f"/orgs/{ORG}/ai/progression", {"sigma": 9, "minSamples": 5, "growthPct": 50})
    check(f"refused: k of 9 ({s})", s == 400)
    s, _ = api(tok, "PUT", f"/orgs/{ORG}/ai/progression", {"sigma": 3, "minSamples": 5, "growthPct": 50})
    t4 = now_ms()
    api(tok, "POST", f"/assets/{WTG}/progression/run", {}); work_done(WTG, t4)
    still = [a for a in alerts_of(WTG) if a["status"] == "open"]
    check(f"k = 3 ({s}): the fast one within the asset's usual spread now (open: {len(still)})", s == 200 and not still)
    api(tok, "PUT", f"/orgs/{ORG}/ai/progression", {"sigma": 1, "minSamples": 5, "growthPct": 50})
    api(tok, "PATCH", f"/findings/{mid}", {"values": {"areaCm2": 220}})
    api(tok, "PATCH", f"/alerts/{fa['id']}", {"status": "open"})
    t5 = now_ms()
    api(tok, "POST", f"/assets/{WTG}/progression/run", {}); work_done(WTG, t5)

    print("On the screen")
    with sync_playwright() as p:
        b = p.chromium.launch()
        ctx, page, errors = open_signed_in(b, "tester@example.com", wait_ms=2000, viewport={"width": 1440, "height": 1100})
        page.goto(f"{APP}/dashboard/home", wait_until="load")
        # (Home's attention strip opens the alerts: "n assets getting worse")
        page.locator("[data-attention=worse]").wait_for(timeout=30000); page.locator("[data-attention=worse]").click(); page.wait_for_timeout(1500)
        if page.locator("[data-part=progression-alerts] button.link", has_text="Show all").count():
            page.locator("[data-part=progression-alerts] button.link", has_text="Show all").click()
        row = page.locator(f"[data-part=progression-alerts] [data-alert='{fa['id']}']")
        check("the dashboard: the fast one's alert", wait(lambda: row.count() == 1, 30))
        page.screenshot(path="/out/progression-dashboard.png")
        row.locator("button", has_text="Open").click()
        check(f"Open: Review on the finding's own image ({page.url.split('review')[-1][:60]})",
              wait(lambda: f"item=images_{IMG}" in page.url and f"finding={FAST}" in page.url, 30))
        prog = page.locator("[data-part=progression]")
        check("Review: the finding's progression and its alert",
              wait(lambda: prog.count() == 1 and "220 → 320" in prog.inner_text() and page.locator("[data-part=progression-alert]").count() == 1, 30))
        page.screenshot(path="/out/progression-review.png")
        page.locator("[data-part=progression-alert] [data-act=alert-ack]").click()
        check("acknowledged from Review", wait(lambda: (get("ai_alerts", fa["id"]) or {}).get("status") == "acknowledged", 10))
        page.goto(f"{APP}/dashboard/admin/ai?tab=rules", wait_until="load")
        check("Admin › AI: the progression settings", wait(lambda: page.locator("[data-field=prog-sigma]").count() == 1, 30)
              and page.locator("[data-field=prog-sigma]").input_value() == "1")
        check(f"no page errors ({errors[:2]})", not errors)
        b.close()
finally:
    db.execute("delete from records where kind in ('findings', 'images', 'evidence', 'projects', 'assets') and (id like %s or id like %s)", (f"{RUN}-%", f"images_{RUN}-%"))
    db.execute("delete from records where kind = 'ai_alerts' and data->>'assetId' like %s", (f"{RUN}-%",))
    db.execute("delete from records where kind = 'work' and data->>'assetId' like %s", (f"{RUN}-%",))
    db.execute("update records set data = data - 'ai' where kind = 'organisations' and id = %s", (ORG,))
    if org_before.get("ai"):
        db.execute("update records set data = jsonb_set(data, '{ai}', %s) where kind = 'organisations' and id = %s", (json.dumps(org_before["ai"]), ORG))

print(f"\n{sum(results)}/{len(results)} checks passed")
sys.exit(0 if all(results) else 1)
