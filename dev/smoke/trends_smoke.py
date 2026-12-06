"""Trends per tag and measurement limits (the timeline plan, B3: functions/src/limits.ts, api/lifecycle.ts limits;
frontend models/trends.ts, workspace/asset-trends, limits-page), on a made-up offshore jacket in the demo organisation:

  Leg A1's wall thickness (nominal 25 mm): 25.0, 23.5, 21.0 mm in 2022, 2024 and 2026; Node N3's CP potential: −950,
  −880, −790 mV; its marine growth 40 and 60 mm; a crack at Leg A1 linked as the same defect in 2024 and 2026.

  - the asset's condition measurements (which way is worse) and the jacket profile's limits (drafts);
  - Leg A1's wall thickness: past its warning (90 % of nominal), about −1 mm/year, getting worse;
  - Node N3's CP potential: past its limit (−800 mV), getting worse; its marine growth within its limit; past limits first;
  - the crack's history: minor then moderate, its size each visit;
  - a tag's own limit (22 mm): past its limit; back to the profile's; the organisation's own CP limit (−780 mV): within it;
  - projections (B4): Leg A1's wall thickness reaches its 20 mm limit in about a year; Node N3's CP its organisation's
    −780 mV limit about 3 months after its last survey (before today: "would have reached"); the marine growth's warning (rough: two inspections); the crack reaching level 3; for a client (not on the
    working team) none until a report is approved, then from the approved inspections only, saying so;
  - the Timeline's Trends: the tag tree, each tag's worst state (Node N3 past its warning, with the organisation's −780 mV);
    a tag picked: its trends only.

Made-up records; puts the organisation's limits back.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 requests 'psycopg[binary]==3.2.3' && python /smoke/trends_smoke.py"
"""
import json, sys, time
sys.path.insert(0, "/smoke")
import psycopg, requests
from playwright.sync_api import sync_playwright
from stack import PEOPLE, open_signed_in

KC, API = "http://localhost:8180/realms/deepdive", "http://localhost:5014/v1"
PG = "postgresql://deepdive:local-dev-password@localhost:5434/deepdive"
RUN = f"tr{int(time.time()) % 100000}"
A = PEOPLE["tester@example.com"]
ASSET = f"{RUN}-jk"
T1, T2 = f"{RUN}-t1", f"{RUN}-t2"
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}")


tok = requests.post(f"{KC}/protocol/openid-connect/token", data={"grant_type": "password", "client_id": "deepdive-app", "username": "tester@example.com",
                                                                "password": "local-dev-password"}, timeout=30).json()["access_token"]
call = lambda method, path, body=None: requests.request(method, f"{API}{path}", json=body, headers={"Authorization": f"Bearer {tok}"}, timeout=60)
db = psycopg.connect(PG, autocommit=True)
put = lambda kind, id, data: db.execute("insert into records (kind, id, data) values (%s, %s, %s) on conflict (kind, id) do update set data = excluded.data",
                                        (kind, id, json.dumps(data)))


def wait(cond, secs):
    end = time.time() + secs
    while time.time() < end:
        v = cond()
        if v: return v
        time.sleep(0.5)
    return None


def finding(id, pid, tag, cls, severity, values=None, **more):
    put("findings", f"{RUN}-{id}", {"projectId": f"{RUN}-{pid}", "assetId": ASSET, "domain": "example.com", "defectClass": cls, "severity": severity,
                                    "condition": {1: "minor", 2: "moderate", 3: "severe"}[severity], "status": "open", "assetTagIds": [tag],
                                    # checked by a second person: a client sees only those (client-view.ts, the default)
                                    "values": values or {}, "reviewStatus": "checked", **more})


org_before = db.execute("select data->'limits' from records where kind = 'organisations' and id = 'example.com'").fetchone()[0]
try:
    CLIENT = PEOPLE["client@client.example"]
    put("assets", ASSET, {"assetName": f"Made-up jacket {RUN}", "domain": "example.com", "ownerOrg": "example.com", "siteId": "demo-site-1", "assetClass": "jacket",
                          "users": [A], "createdBy": A})
    for t, name in ((T1, "Leg A1"), (T2, "Node N3")):
        put("asset_tags", t, {"assetId": ASSET, "domain": "example.com", "name": f"{name} {RUN}", "nameKey": name.lower(), "kind": "component", "parentId": None,
                              "placements": [], "streams": [{"type": "findings"}]})
    for pid, d in (("p22", "2022-06-01"), ("p24", "2024-06-01"), ("p26", "2026-06-01")):
        put("projects", f"{RUN}-{pid}", {"name": f"Survey {d[:4]} {RUN}", "domain": "example.com", "ownerOrg": "example.com", "assetId": ASSET, "inspectionDate": d, "deleted": False,
                                         "methods": ["visual"], "projectType": "visual", "people": {A: {"role": "owner"}}})
    for pid, w in (("p22", 25.0), ("p24", 23.5), ("p26", 21.0)):
        finding(f"w{pid}", pid, T1, "Made-up corrosion", 1, {"wallThickness": w, "nominalThickness": 25.0})
    for pid, cp in (("p22", -950), ("p24", -880), ("p26", -790)):
        finding(f"c{pid}", pid, T2, "Made-up cathodic protection", 1, {"cpPotential": cp})
    for pid, g in (("p24", 40), ("p26", 60)):
        finding(f"g{pid}", pid, T2, "Made-up marine growth", 1, {"marineGrowth": g})
    finding("k24", "p24", T1, "Made-up crack", 1, None, defectId=f"{RUN}-k24", measurements={"lengthMm": 120, "areaMm2": 900})
    finding("k26", "p26", T1, "Made-up crack", 2, None, defectId=f"{RUN}-k24", sameAsId=f"{RUN}-k24", measurements={"lengthMm": 180, "areaMm2": 1500})
    time.sleep(2)

    print("The limits")
    lim = call("GET", f"/assets/{ASSET}/limits").json()
    ms = {m["key"]: m for m in lim["measurements"]}
    check(f"condition measurements, which way is worse ({ms.get('wallThickness', {}).get('worse')}, {ms.get('cpPotential', {}).get('worse')})",
          ms.get("wallThickness", {}).get("worse") == "down" and ms.get("cpPotential", {}).get("worse") == "up" and "elevation" not in ms)
    check(f"the jacket profile's limits, drafts ({ {k: (v['limit'], v.get('relativeTo')) for k, v in lim['limits'].items()} })",
          lim["limits"].get("cpPotential", {}).get("limit") == -800 and lim["limits"].get("wallThickness", {}).get("relativeTo") == "nominal"
          and lim["limits"]["cpPotential"]["draft"])

    with sync_playwright() as p:
        b = p.chromium.launch()
        ctx, page, errors = open_signed_in(b, "tester@example.com", wait_ms=2000, viewport={"width": 1400, "height": 1200})
        try:
            page.goto(f"http://localhost:4200/dashboard/assets/{ASSET}/timeline", wait_until="load")
            card = lambda tag, key: page.locator(f"[data-trend='{tag}:{key}']")
            wait(lambda: card(T1, "wallThickness").count() == 1, 30)
            wall = card(T1, "wallThickness")
            wtext = wall.inner_text() if wall.count() else ""
            print("   ", wtext.replace("\n", " | ")[:200])
            check("Leg A1's wall thickness: past its warning", wall.get_attribute("data-state") == "past-warning")
            rate = wall.locator("[data-part=rate]").inner_text() if wall.count() else ""
            check(f"about −1 mm/year, getting worse ({rate.strip()})", "getting worse" in rate and ("-1" in rate.replace("−", "-")))
            cp = card(T2, "cpPotential")
            check(f"Node N3's CP potential: past its limit, getting worse ({cp.get_attribute('data-state') if cp.count() else None})",
                  cp.count() == 1 and cp.get_attribute("data-state") == "past-limit" and "getting worse" in cp.inner_text())
            check("its marine growth within its limit", card(T2, "marineGrowth").get_attribute("data-state") == "ok")
            states = page.locator("[data-trend]").evaluate_all("els => els.map(e => e.dataset.state)")
            check(f"past limits first ({states[:3]})", states and states[0] == "past-limit")
            hist = page.locator(f"[data-defect='{RUN}-k24']")
            htext = hist.inner_text() if hist.count() else ""
            check(f"the crack's history: minor then moderate, its size each visit ({htext.replace(chr(10), ' ')[:120]})",
                  hist.count() == 1 and htext.index("Minor") < htext.index("Moderate") and "900 mm²" in htext and "1,500 mm²" in htext.replace(" ", ","))
            page.locator("[data-part=trends]").screenshot(path="/out/trends.png")

            print("Limits set here")
            wall.locator("[data-act=set-limit]").click()
            f = wall.locator("[data-part=limit-form]")
            f.locator("[data-field=limit]").fill("22")
            f.locator("[data-field=warn]").fill("23")
            f.locator("[data-act=save-limit]").click()
            check("a tag's own limit (22 mm): past its limit", wait(lambda: card(T1, "wallThickness").get_attribute("data-state") == "past-limit", 15))
            r = call("PUT", f"/tags/{T1}/limits", {"limits": {"wallThickness": None}})
            page.reload(wait_until="load")
            check(f"back to the profile's ({r.status_code})", wait(lambda: card(T1, "wallThickness").count() == 1
                                                                   and card(T1, "wallThickness").get_attribute("data-state") == "past-warning", 30))
            r = call("PUT", "/orgs/example.com/limits", {"assetClass": "jacket", "limits": {"cpPotential": {"limit": -780, "warn": -820}}})
            page.reload(wait_until="load")
            check(f"the organisation's own CP limit (−780 mV): past its warning, not its limit ({r.status_code})",
                  wait(lambda: card(T2, "cpPotential").count() == 1 and card(T2, "cpPotential").get_attribute("data-state") == "past-warning", 30))
            bad = call("PUT", f"/tags/{T1}/limits", {"limits": {"elevation": {"limit": 3}}})
            check(f"a limit on something that isn't a condition: refused ({bad.status_code})", bad.status_code == 400)

            print("Projections")
            proj = lambda tag, key: (lambda c: c.locator("[data-part=projection]").inner_text() if c.count() and c.locator("[data-part=projection]").count() else "")(card(tag, key))
            w = proj(T1, "wallThickness")
            check(f"the working team: wall thickness reaches its limit in about a year ({w})", "reaches its limit in about 12 months" in w or "reaches its limit in about 11 months" in w)
            check(f"CP (the organisation's −780 mV): due to reach it about 3 months after the last survey, so before today ({proj(T2, 'cpPotential')})",
                  "would have reached its limit around Aug 2026" in proj(T2, "cpPotential"))
            g = proj(T2, "marineGrowth")
            check(f"marine growth: its warning, rough ({g})", "reaches its warning" in g and "rough" in g)
            lv = page.locator(f"[data-defect='{RUN}-k24'] [data-part=level-projection]").inner_text()
            check(f"the crack becomes level 3 ({lv})", lv.startswith("Becomes level 3"))
            page.locator("[data-part=trends]").screenshot(path="/out/projections.png")

            print("The tag tree")
            row = page.locator(f"app-asset-tag-trends [data-tag='{T2}']")
            check(f"each tag's worst state, with the organisation's limit ({row.inner_text().replace(chr(10), ' ') if row.count() else None})",
                  wait(lambda: row.count() == 1 and "past its warning" in row.inner_text(), 15))
            row.click()
            page.wait_for_timeout(800)
            tags_shown = set(page.locator("[data-trend]").evaluate_all("els => els.map(e => e.dataset.trend.split(':')[0])"))
            check(f"a tag picked: its trends only ({tags_shown})", tags_shown == {T2})

            page.goto("http://localhost:4200/dashboard/admin/limits", wait_until="load")
            row = page.locator("[data-class=jacket] [data-key=cpPotential]")
            check("Admin › Measurement limits: the jacket's CP limit, the profile's and the organisation's",
                  wait(lambda: row.count() == 1 and row.locator("[data-cell='cpPotential.limit']").input_value() == "-780" and "-800" in row.inner_text(), 30))
            page.screenshot(path="/out/limits_admin.png", full_page=True)
            check(f"no page errors ({errors[:2]})", not errors)
        finally:
            ctx.close(); b.close()

        print("A client")
        # the client may see the jacket (a guest of the demo organisation, a viewer of this asset only), not staff
        had = db.execute("select 1 from records where kind = 'memberships' and id = %s", (f"example.com--{CLIENT}",)).fetchone()
        if not had:
            put("memberships", f"example.com--{CLIENT}", {"uid": CLIENT, "orgId": "example.com", "type": "guest", "status": "active", "start": "2020-01-01T00:00:00Z", "madeBy": RUN})
        put("role_grants", f"{RUN}-cg", {"uid": CLIENT, "orgId": "example.com", "membershipId": f"example.com--{CLIENT}", "roleId": "example.com--viewer",
                                         "scope": {"kind": "asset", "id": ASSET}, "start": "2020-01-01T00:00:00Z"})
        time.sleep(2)
        call("PUT", "/orgs/example.com/limits", {"assetClass": "jacket", "limits": {}})
        tc = requests.post(f"{KC}/protocol/openid-connect/token", data={"grant_type": "password", "client_id": "deepdive-app", "username": "client@client.example",
                                                                       "password": "local-dev-password"}, timeout=30).json()["access_token"]
        acc = requests.get(f"{API}/assets/{ASSET}/projection-access", headers={"Authorization": f"Bearer {tc}"}, timeout=30).json().get("inspections", [])
        mine = requests.get(f"{API}/assets/{ASSET}/projection-access", headers={"Authorization": f"Bearer {tok}"}, timeout=30).json().get("inspections", [])
        check(f"the client: not on the working team, nothing approved ({[(a['working'], a['approved']) for a in acc]}); the tester: working",
              len(acc) == 3 and not any(a["working"] or a["approved"] for a in acc) and all(a["working"] for a in mine))
        b = p.chromium.launch()
        ctx, page, errors = open_signed_in(b, "client@client.example", wait_ms=2000, viewport={"width": 1400, "height": 1200})
        try:
            page.goto(f"http://localhost:4200/dashboard/assets/{ASSET}/timeline", wait_until="load")
            card = lambda tag, key: page.locator(f"[data-trend='{tag}:{key}']")
            ok = wait(lambda: card(T1, "wallThickness").count() == 1, 30)
            w = card(T1, "wallThickness").locator("[data-part=projection]").inner_text() if ok else ""
            check(f"no projection until a report is approved ({w})", "once a report with this data is approved" in w)
            for pid in ("p22", "p24"):
                db.execute("update records set data = data || '{\"sealed\": {\"revision\": 1}}'::jsonb where kind = 'projects' and id = %s", (f"{RUN}-{pid}",))
            page.reload(wait_until="load")
            wait(lambda: card(T1, "wallThickness").count() == 1, 30)
            w = card(T1, "wallThickness").locator("[data-part=projection]").inner_text()
            check(f"then from the approved inspections only, saying so ({w})", "would have reached its warning around" in w and "Based on approved reports up to 2024-06-01" in w)
            page.locator("[data-part=trends]").screenshot(path="/out/projections_client.png")
            check(f"no page errors ({errors[:2]})", not errors)
        finally:
            ctx.close(); b.close()
finally:
    db.execute("update records set data = jsonb_set(data, '{limits}', %s::jsonb) where kind = 'organisations' and id = 'example.com'", (json.dumps(org_before or {}),))
    db.execute("delete from records where kind = 'role_grants' and id = %s", (f"{RUN}-cg",))
    db.execute("delete from records where kind = 'memberships' and data->>'madeBy' = %s", (RUN,))
    for k in ("findings", "projects", "asset_tags"):
        db.execute("delete from records where kind = %s and id like %s", (k, f"{RUN}%"))
    db.execute("delete from records where kind = 'assets' and id = %s", (ASSET,))

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
