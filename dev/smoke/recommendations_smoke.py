"""Recommendations (functions/src/api/recommendations.ts; the assess-and-decide plan, step 2), on the demo turbine's cases
(dev/seed/demo_turbine_findings.py), every recommendation made here removed afterwards:

  - proposed by an editor: an action, when, why; anything else refused; a client can't propose;
  - a moderate defect's decided by someone who may approve (here its proposer); a severe one (at its class's highest
    level) is critical: decided with the second-signature permission, not by its proposer;
  - after approval: sent, in progress, done; deferring needs a reason; a step out of order refused; a proposal
    withdrawn only by its proposer;
  - Assess shows each case's decision (the "no decision yet" flag goes); a client sees decided ones only;
  - the findings export carries the recommended action of each finding's defect, and the report's Recommendations
    section lists the decided ones;
  - in the browser: recommending from a case in Assess, prefilled from what the class says, then approving it; one job
    for two defects chosen in the list.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \\
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 requests 'psycopg[binary]==3.2.3' && python /smoke/recommendations_smoke.py"
"""
import json, sys, time
sys.path.insert(0, "/smoke")
import psycopg
from stack import api, open_signed_in, sign_in

PG = "postgresql://deepdive:local-dev-password@localhost:5434/deepdive"
ASSET, LATER = "demo-turbine-b07", "demo-demo-tur-2026"
results = []
db = psycopg.connect(PG, autocommit=True)
before = {r[0] for r in db.execute("select id from records where kind = 'recommendations'").fetchall()}


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}", flush=True)


def case(view, cls, cond):
    return next((c for c in view["cases"] if c["defectClass"] == cls and c["condition"] == cond and c["latestProjectId"] == LATER), None)


try:
    tok, client = sign_in("tester@example.com"), sign_in("client@client.example")
    s, view = api(tok, "GET", f"/assets/{ASSET}/assess")
    moderate, severe = case(view, "Deformation", "moderate"), case(view, "Crack", "severe")
    check(f"the demo turbine's cases ({s}; a moderate deformation {bool(moderate)}, a severe crack {bool(severe)})", s == 200 and moderate and severe)
    check("…nothing decided about them yet", moderate["flags"]["undecided"] and severe["flags"]["undecided"])

    print("Proposing")
    body = {"caseIds": [moderate["id"]], "action": "monitor", "urgency": {"kind": "next-inspection"}, "reason": "Made up: watch it at the next visit (e2e)"}
    s1, _ = api(tok, "POST", f"/assets/{ASSET}/recommendations", {**body, "action": "paint it"})
    s2, _ = api(tok, "POST", f"/assets/{ASSET}/recommendations", {**body, "urgency": {"kind": "by", "date": "soon"}})
    s3, _ = api(tok, "POST", f"/assets/{ASSET}/recommendations", {**body, "reason": " "})
    s4, _ = api(tok, "POST", f"/assets/{ASSET}/recommendations", {**body, "caseIds": ["no-such-case"]})
    check(f"refused: an unknown action, a date that isn't one, no reason, a case not of this asset ({s1}, {s2}, {s3}, {s4})", (s1, s2, s3, s4) == (400, 400, 400, 400))
    s, _ = api(client, "POST", f"/assets/{ASSET}/recommendations", body)
    check(f"a client can't propose ({s})", s == 403)
    s, rec = api(tok, "POST", f"/assets/{ASSET}/recommendations", body)
    check(f"proposed ({s}: {rec.get('status')}, critical {rec.get('critical')}, for {[c['defectClass'] for c in rec.get('cases', [])]})",
          s == 201 and rec.get("status") == "proposed" and rec.get("critical") is False and rec.get("projectId") == LATER)
    s, crit = api(tok, "POST", f"/assets/{ASSET}/recommendations", {"caseIds": [severe["id"]], "action": "repair", "urgency": {"kind": "by", "date": "2027-03-01"},
                                                                     "reason": "Made up: repair the crack (e2e)"})
    check(f"the severe crack's is critical ({s}: {crit.get('critical')})", s == 201 and crit.get("critical") is True)
    s, r = api(client, "GET", f"/assets/{ASSET}/recommendations")
    check(f"a client doesn't see proposals ({s}: {len(r.get('recommendations', []))})", s == 200 and not any(x["id"] in (rec["id"], crit["id"]) for x in r.get("recommendations", [])))

    print("Deciding")
    s, why = api(tok, "POST", f"/recommendations/{crit['id']}/decide", {"decision": "approve"})
    # the demo owner lacks the second-signature permission; with it, the proposer rule refuses them too
    check(f"a critical one not decided by its proposer ({s}: {why.get('message')})", s == 403 and any(k in (why.get("message") or "") for k in ("other than its proposer", "second-signature")))
    s, ok = api(tok, "POST", f"/recommendations/{rec['id']}/decide", {"decision": "approve"})
    check(f"the moderate one approved ({s}: {ok.get('status')} by {ok.get('decidedByName')})", s == 200 and ok.get("status") == "approved" and ok.get("decidedBy"))
    s, _ = api(tok, "POST", f"/recommendations/{rec['id']}/decide", {"decision": "reject"})
    check(f"not decided twice ({s})", s == 409)

    print("After it is decided")
    s1, _ = api(tok, "POST", f"/recommendations/{rec['id']}/status", {"status": "deferred"})
    s2, _ = api(tok, "POST", f"/recommendations/{rec['id']}/status", {"status": "proposed"})
    check(f"deferring needs a reason, a step back to proposed refused ({s1}, {s2})", s1 == 400 and s2 == 409)
    steps = [api(tok, "POST", f"/recommendations/{rec['id']}/status", {"status": st})[0] for st in ("sent", "in-progress")]
    check(f"sent to maintenance, work started ({steps})", steps == [200, 200])
    s, r = api(client, "GET", f"/assets/{ASSET}/recommendations")
    seen = next((x for x in r.get("recommendations", []) if x["id"] == rec["id"]), None)
    check(f"a client sees it once decided ({seen and seen['status']})", seen and seen["status"] == "in-progress")
    s, _ = api(client, "POST", f"/recommendations/{crit['id']}/status", {"status": "cancelled"})
    s2, _ = api(tok, "POST", f"/recommendations/{crit['id']}/status", {"status": "cancelled"})
    check(f"a proposal withdrawn by its proposer only ({s}, {s2})", s == 403 and s2 == 200)

    print("Assess and the export")
    s, view = api(tok, "GET", f"/assets/{ASSET}/assess")
    m2 = next((c for c in view["cases"] if c["id"] == moderate["id"]), {})
    s2 = next((c for c in view["cases"] if c["id"] == severe["id"]), {})
    check(f"the case shows its decision ({m2.get('decision')}); the withdrawn one's case has none again ({s2.get('decision')})",
          (m2.get("decision") or {}).get("status") == "in-progress" and not m2["flags"]["undecided"] and s2.get("decision") is None and s2["flags"]["undecided"])
    s, ex = api(tok, "POST", f"/inspections/{LATER}/findings-export", {"columns": ["ref", "class", "recAction", "recStatus", "recReason"]})
    rows = [dict(zip([c["key"] for c in ex.get("columns", [])], row)) for row in ex.get("rows", [])]
    mine = [r for r in rows if r.get("recAction")]
    check(f"the export carries it ({s}: {[(r['class'], r['recAction'], r['recStatus']) for r in mine]})",
          s == 200 and len(mine) == 1 and mine[0]["recAction"] == "Monitor" and mine[0]["recStatus"] == "In progress")

    print("The report's Recommendations section")
    s, st = api(tok, "GET", "/templates/starters")
    s2, cat = api(tok, "GET", "/templates/catalogue")
    recipe = next((r for r in cat.get("recipes", []) if r["key"] == "recommendations"), None)
    tpl = {**st[0]["template"], "body": recipe["blocks"]} if recipe else None
    s3, out = api(tok, "POST", "/templates/render", {"template": tpl, "inspectionId": LATER, "format": "html"})
    html = out.get("html", "") if isinstance(out, dict) else ""
    check(f"rendered for the inspection: its decided recommendation, not the withdrawn one ({s3}; Monitor {'Monitor' in html}, In progress {'In progress' in html})",
          s3 == 200 and "Recommendations" in html and "Monitor" in html and "In progress" in html and "repair the crack (e2e)" not in html)

    print("In the browser")
    from playwright.sync_api import sync_playwright
    # any other case at the later inspection (the demo data's classes change: no particular class is relied on)
    used = {x["id"] for x in (moderate, severe) if x}
    pool = sorted([c for c in view["cases"] if c["latestProjectId"] == LATER and c["id"] not in used and not c.get("critical")],
                  key=lambda c: c.get("condition") not in ("minor", "moderate"))     # milder ones first; any will do
    loose = case(view, "Loose bolt", "moderate") or (pool[0] if pool else None)
    with sync_playwright() as pw:
        b = pw.chromium.launch()
        ctx, page, errors = open_signed_in(b, "tester@example.com", f"/dashboard/assets/{ASSET}/assess", viewport={"width": 1600, "height": 1000})
        page.wait_for_selector('[data-part="turbine-map"]', timeout=40000); page.wait_for_timeout(1500)
        page.click(f'[data-case="{loose["id"]}"]'); page.wait_for_selector('[data-part="recommend"]', timeout=15000); page.wait_for_timeout(1500)
        reason = page.locator('[data-field="rec-reason"]').input_value()
        page.fill('[data-field="rec-reason"]', (reason + " (e2e)").strip())
        page.click('[data-act="rec-propose"]'); page.wait_for_selector('[data-rec-status="proposed"]', timeout=15000)
        page.click('[data-act="rec-approve"]'); page.wait_for_selector('[data-rec-status="approved"]', timeout=15000)
        page.screenshot(path="/out/recommendations.png")
        # one job for two defects: chosen in the list, recommended together
        two = [case(view, "Leakage", "minor"), case(view, "Corrosion", "minor")]
        if not all(two):
            two = [c for c in pool if c["id"] != loose["id"]][:2]
        for c in two:
            page.check(f'[data-choose="{c["id"]}"]')
        page.wait_for_timeout(500); page.screenshot(path="/out/recommendations_chosen.png")
        page.click('[data-act="group-recommend"]'); page.wait_for_selector('[data-part="group-recommend"]', timeout=10000)
        page.fill('[data-field="rec-reason"]', "Made up: one rope-access visit for both (e2e)")
        page.fill('[data-field="rec-scope"]', "Blade roots (made up)")
        page.click('[data-act="group-propose"]'); page.wait_for_selector('[data-part="rec-covers"]', timeout=15000)
        grp = db.execute("select data from records where kind = 'recommendations' and data->>'reason' like %s", ("%one rope-access visit%",)).fetchone()
        check(f"one job for two defects, chosen in the list ({grp and sorted(grp[0]['caseIds']) == sorted(c['id'] for c in two)}; scope {grp and grp[0].get('scope')})",
              grp and sorted(grp[0]["caseIds"]) == sorted(c["id"] for c in two) and grp[0].get("scope") == "Blade roots (made up)")
        page.screenshot(path="/out/recommendations_group.png")
        check(f"recommended from the case and approved ({page.locator('.rec__top b').first.inner_text()}); errors {errors}", not errors)
        b.close()
finally:
    db.execute("delete from records where kind = 'recommendations' and not (id = any(%s))", (list(before),))

print(f"{sum(results)}/{len(results)} checks passed")
sys.exit(0 if all(results) else 1)
