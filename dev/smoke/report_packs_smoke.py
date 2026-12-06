"""Reports per industry pack (the industry packs plan, P3: functions/src/reports/recipes.ts pack sections and starters,
the `contains` filter, template-library.ts resolveFor's pack starter), on the dev stack, with made-up wind, offshore and
solar inspections:

  - each pack's ready-made sections and its starter template (the usual sections with the pack's own);
  - an inspection with no template of its own: its asset's pack's starter (wind, offshore, solar), else the general one;
  - Wind: a section per blade (tags named "blade" only), damage from root to tip; Offshore: the wall thickness
    table (corrosion only, worst metal loss first) and CP readings; Solar: thermal findings with ΔT and irradiance;
  - in the browser: the demo organisation (Wind and Solar) offered its packs' starters and sections, not Offshore's.

Made-up records; removes them.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 requests 'psycopg[binary]==3.2.3' && python /smoke/report_packs_smoke.py"
"""
import json, re, sys, time
sys.path.insert(0, "/smoke")
import psycopg, requests
from playwright.sync_api import sync_playwright
from stack import PEOPLE, open_signed_in, demo_packs
import atexit
atexit.register(demo_packs())   # the demo organisation as Wind and Solar, the packs' own modules, for the run; put back after

KC, API, APP = "http://localhost:8180/realms/deepdive", "http://localhost:5014", "http://localhost:4200"
PG = "postgresql://deepdive:local-dev-password@localhost:5434/deepdive"
AO = ("tester@example.com", PEOPLE["tester@example.com"])
RUN = f"rp{int(time.time()) % 100000}"
ORG = f"{RUN}.example"
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}")


tok = requests.post(f"{KC}/protocol/openid-connect/token", data={"grant_type": "password", "client_id": "deepdive-app", "username": AO[0],
                                                                "password": "local-dev-password"}, timeout=30).json()["access_token"]
api = lambda method, path, body=None: requests.request(method, f"{API}{path}", json=body, headers={"Authorization": f"Bearer {tok}"}, timeout=300)
db = psycopg.connect(PG, autocommit=True)
put = lambda kind, id, data: db.execute("insert into records (kind, id, data) values (%s, %s, %s) on conflict (kind, id) do update set data = excluded.data",
                                        (kind, id, json.dumps(data)))
now = {"$time": time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime(time.time() - 60))}
text = lambda h: re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", h))
n = 0


def finding(p, a, cls, sev, tags=(), **extra):
    global n
    n += 1
    put("findings", f"{RUN}-f{n}", {"projectId": p, "assetId": a, "domain": ORG, "defectClass": cls, "severity": sev, "status": "open",
                                    "assetTagIds": [f"{RUN}-{t}" for t in tags], "createdAt": {"$time": f"2026-06-16T10:{n:02d}:00.000Z"}, **extra})


try:
    put("organisations", ORG, {"name": f"Packs reports {RUN}", "accessModel": "grants", "kind": "enterprise", "memberIds": [], "roles": {}})
    put("functional_roles", f"{ORG}--mgr", {"orgId": ORG, "key": "mgr", "name": "mgr", "permissions": ["view", "contribute", "review", "approve"], "version": 1})
    put("memberships", f"{ORG}--{AO[1]}", {"uid": AO[1], "orgId": ORG, "type": "employee", "status": "active", "start": now})
    put("role_grants", f"{RUN}-g", {"uid": AO[1], "orgId": ORG, "membershipId": f"{ORG}--{AO[1]}", "roleId": f"{ORG}--mgr", "scope": {"kind": "org", "id": ORG}, "start": now})
    for k, cls in (("wind", "wind-turbine"), ("off", "jacket"), ("sol", "solar-block"), ("gen", "bridge")):
        put("assets", f"{RUN}-{k}", {"assetName": f"Made-up {k}", "domain": ORG, "ownerOrg": ORG, "assetClass": cls})
        put("projects", f"{RUN}-p{k}", {"name": f"Made-up {k}", "domain": ORG, "ownerOrg": ORG, "assetId": f"{RUN}-{k}", "inspectionDate": "2026-06-16",
                                        "people": {AO[1]: {"role": "owner"}}})
    for t, name in (("ba", "Blade A"), ("bb", "Blade B"), ("tw", "Tower"), ("s1", "String 01")):
        put("asset_tags", f"{RUN}-{t}", {"name": name, "domain": ORG, "kind": "point"})
    W, O, S = (f"{RUN}-pwind", f"{RUN}-wind"), (f"{RUN}-poff", f"{RUN}-off"), (f"{RUN}-psol", f"{RUN}-sol")
    finding(*W, "Leading edge erosion", 2, ["ba"], values={"distanceFromRoot": 52.5, "bladeSide": "Leading edge"})
    finding(*W, "Crack", 3, ["ba"], values={"distanceFromRoot": 12.0, "bladeSide": "Suction side"})
    finding(*W, "Lightning damage", 2, ["bb"], values={"distanceFromRoot": 60.1})
    finding(*W, "Paint damage", 1, ["tw"])
    finding(*O, "General corrosion", 2, values={"wallThickness": 9, "nominalThickness": 10, "metalLoss": 10})
    finding(*O, "Pitting corrosion", 3, values={"wallThickness": 6, "nominalThickness": 10, "metalLoss": 40, "pitDepth": 3.5})
    finding(*O, "CP anode depletion", 2, values={"cpPotential": -780, "elevation": -24})
    finding(*O, "Dent", 1, values={"elevation": 12, "clockPosition": 3})
    finding(*S, "Hot spot (cell)", 3, ["s1"], method="thermal", thermal={"deltaT": 21.4}, values={"irradiance": 840, "cellsAffected": 1})
    finding(*S, "Soiling", 1, ["s1"], method="visual")
    time.sleep(5)

    print("The packs' sections and starters")
    cat = api("GET", "/v1/templates/catalogue").json()
    rec = {r["key"]: r for r in cat["recipes"]}
    check("ready-made sections per pack", {rec[k]["pack"] for k in ("wind-per-blade", "wind-damage")} == {"wind"}
          and {rec[k]["pack"] for k in ("offshore-anomalies", "offshore-wall", "offshore-cp")} == {"offshore"} and rec["solar-thermal"]["pack"] == "solar"
          and rec["summary"]["pack"] is None)
    st = {s["key"]: s for s in api("GET", "/v1/templates/starters").json()}
    check("a starter per pack", {st[k]["pack"] for k in ("wind", "offshore", "solar")} == {"wind", "offshore", "solar"} and st["standard"]["pack"] is None)

    print("An inspection without a template of its own")
    used = {k: api("GET", f"/v1/inspections/{RUN}-p{k}/template").json() for k in ("wind", "off", "sol", "gen")}
    check(f"its asset's pack's starter ({ {k: v.get('starter') for k, v in used.items()} })",
          [used[k].get("starter") for k in ("wind", "off", "sol", "gen")] == ["wind", "offshore", "solar", "standard"])

    print("Wind")
    R = lambda keys, P: api("POST", "/v1/templates/render", {"template": {"title": "x", "body": [b for k in keys for b in rec[k]["blocks"]]}, "inspectionId": P,
                                                              "format": "html"}).json().get("html", "")
    h = R(["wind-per-blade", "wind-damage"], W[0])
    t = text(h)
    blades = re.findall(r"<h2[^>]*>(?:<[^>]+>)*\s*[\d.]*\s*(Blade [AB])", h)
    check(f"a section per blade, not the tower ({blades})", "Blade A" in t and "Blade B" in t and not re.search(r"<h2[^>]*>[^<]*Tower", h))
    a_part = t.split("Blade A", 1)[1].split("Blade B", 1)[0] if "Blade A" in t else ""
    print("    blade A:", a_part[:200])
    check("Blade A from root to tip (12.0 m before 52.5 m)", 0 <= a_part.find("12") < a_part.find("52.5"))
    check("the damage register", "Blade damage register" in t and "60.1" in t)

    print("Offshore")
    h = R(["offshore-anomalies", "offshore-wall", "offshore-cp"], O[0])
    t = text(h)
    wall = t.split("Wall thickness", 1)[1].split("Cathodic protection", 1)[0] if "Wall thickness" in t else ""
    print("    wall:", wall[:300]); print("    cp:", t.split("Cathodic protection", 1)[-1][:200])
    check("wall thickness: corrosion only, worst metal loss first", 0 <= wall.find("F-002") < wall.find("F-001") and "F-004" not in wall and "F-003" not in wall and "anode" not in wall.lower())
    cp = t.split("Cathodic protection", 1)[1][:400] if "Cathodic protection" in t else ""
    check("CP readings", "-780" in cp.replace("−", "-") or "780" in cp)
    check("the anomaly register: all four", "Anomaly register" in t and all(c in t for c in ("General corrosion", "Pitting corrosion", "CP anode depletion", "Dent")))

    print("Solar")
    t = text(R(["solar-thermal", "solar-per-string"], S[0]))
    th = t.split("Thermal findings", 1)[1][:500] if "Thermal findings" in t else ""
    print("    thermal:", th[:300])
    check("thermal findings with ΔT and irradiance, not the visual one", "21.4" in th and "840" in th and "Soiling" not in th.split("String 01")[0])

    print("In the browser (Wind and Solar organisation)")
    with sync_playwright() as p:
        b = p.chromium.launch()
        ctx, page, errors = open_signed_in(b, AO[0], wait_ms=2500, viewport={"width": 1500, "height": 1000})
        try:
            page.goto(f"{APP}/dashboard/admin/templates", wait_until="load")
            page.wait_for_selector("[data-starter=standard]", timeout=40000)
            page.wait_for_timeout(800)
            check("the starters: its packs' (wind, solar), not offshore's", page.locator("[data-starter=wind]").count() == 1
                  and page.locator("[data-starter=solar]").count() == 1 and page.locator("[data-starter=offshore]").count() == 0)
            tid = api("POST", "/v1/orgs/example.com/templates", {"starter": "standard", "title": f"{RUN} editor"}).json()["id"]
            page.goto(f"{APP}/dashboard/templates/{tid}/edit", wait_until="load")
            page.wait_for_selector("[data-act=add-sections]", timeout=40000)
            page.locator("[data-act=add-sections]").click(); page.wait_for_timeout(300)
            check("the editor: its packs' sections, not offshore's", page.locator("[data-recipe=wind-per-blade]").count() == 1
                  and page.locator("[data-recipe=solar-thermal]").count() == 1 and page.locator("[data-recipe=offshore-wall]").count() == 0)
            page.screenshot(path="/out/report_packs_editor.png")
            check(f"no page errors ({errors[:2]})", not errors)
        finally:
            ctx.close(); b.close()
finally:
    ids = [r[0] for r in db.execute("select id from records where kind = 'html_templates' and data->>'title' like %s", (f"{RUN}%",)).fetchall()]
    db.execute("delete from records where kind = 'html_template_versions' and data->>'templateId' = any(%s)", (ids,))
    db.execute("delete from records where kind = 'html_templates' and id = any(%s)", (ids,))
    db.execute("delete from records where id like %s", (f"{RUN}%",))
    db.execute("delete from records where kind in ('role_grants', 'memberships', 'functional_roles') and data->>'orgId' = %s", (ORG,))

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
