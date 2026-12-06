"""Modules switched on per asset class (the industry packs plan, P5: functions/src/packs.ts MODULES, api/modules.ts,
api/packs.ts PUT /v1/orgs/:orgId/modules and GET /v1/assets/:id/modules, the Models & drawings tab, Admin ›
Organisation's module table), on the dev stack:

  - the packs' choices: a solar block has the plant layout and the PV module scan, not the 3D model; a turbine the 3D
    model and drawings, not the plant layout;
  - the API refuses work in a module that is off (a plant layout on a turbine, a 3D model on a solar block, placing a
    turbine's data set on a layout) and allows it once the organisation switches it on; a module needs the one it
    works on; only administrators switch;
  - in the browser: Models & drawings follows the modules (a turbine: 2D and 3D; a solar block: the plant layout, no
    3D); the organisation's table switches one off and back to its pack's choice.

Made-up records; removes them. The demo organisation's own choice for turbines is put back.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 requests 'psycopg[binary]==3.2.3' && python /smoke/packs_modules_smoke.py"
"""
import json, sys, time
sys.path.insert(0, "/smoke")
import psycopg, requests
from playwright.sync_api import sync_playwright
from stack import PEOPLE, open_signed_in, demo_packs
import atexit
atexit.register(demo_packs())   # the demo organisation as Wind and Solar, the packs' own modules, for the run; put back after

KC, API, APP = "http://localhost:8180/realms/deepdive", "http://localhost:5014", "http://localhost:4200"
PG = "postgresql://deepdive:local-dev-password@localhost:5434/deepdive"
AO = ("tester@example.com", PEOPLE["tester@example.com"])
RUN = f"pm{int(time.time()) % 100000}"
ORG = f"{RUN}.example"
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}")


def token(user):
    return requests.post(f"{KC}/protocol/openid-connect/token", data={"grant_type": "password", "client_id": "deepdive-app", "username": user,
                                                                     "password": "local-dev-password"}, timeout=30).json()["access_token"]


tok = token(AO[0])
api = lambda method, path, body=None, t=None: requests.request(method, f"{API}{path}", json=body, headers={"Authorization": f"Bearer {t or tok}"}, timeout=120)
db = psycopg.connect(PG, autocommit=True)
put = lambda kind, id, data: db.execute("insert into records (kind, id, data) values (%s, %s, %s) on conflict (kind, id) do update set data = excluded.data",
                                        (kind, id, json.dumps(data)))
now = {"$time": time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime(time.time() - 60))}
demo_own = (db.execute("select data->'classModules' from records where kind = 'organisations' and id = 'example.com'").fetchone() or [None])[0]

try:
    put("organisations", ORG, {"name": f"Modules {RUN}", "accessModel": "grants", "kind": "enterprise", "memberIds": [], "roles": {}, "packs": ["wind", "solar"]})
    put("functional_roles", f"{ORG}--adm", {"orgId": ORG, "key": "adm", "name": "adm", "permissions": ["view", "contribute", "review", "approve", "administer"], "version": 1})
    put("memberships", f"{ORG}--{AO[1]}", {"uid": AO[1], "orgId": ORG, "type": "employee", "status": "active", "start": now})
    put("role_grants", f"{RUN}-g", {"uid": AO[1], "orgId": ORG, "membershipId": f"{ORG}--{AO[1]}", "roleId": f"{ORG}--adm", "scope": {"kind": "org", "id": ORG}, "start": now})
    for k, cls in (("tur", "wind-turbine"), ("sol", "solar-block")):
        put("assets", f"{RUN}-{k}", {"assetName": f"Made-up {k}", "domain": ORG, "ownerOrg": ORG, "assetClass": cls})
        put("projects", f"{RUN}-p{k}", {"name": f"Made-up {k}", "domain": ORG, "ownerOrg": ORG, "assetId": f"{RUN}-{k}", "inspectionDate": "2026-06-16",
                                        "people": {AO[1]: {"role": "owner"}}})
    time.sleep(3)

    print("The packs' choices")
    packs = {p["key"]: p for p in api("GET", "/v1/packs").json()}
    check("a solar block: plant layout and PV module scan, no 3D model", set(packs["solar"]["defaults"]["solar-block"]) == {"plant-layout", "pv-scan", "drawings"})
    check("a turbine: 3D model and drawings", set(packs["wind"]["defaults"]["wind-turbine"]) == {"drawings", "model-3d"})
    mods = {k: api("GET", f"/v1/assets/{RUN}-{k}/modules").json().get("modules") for k in ("tur", "sol")}
    check(f"each asset's modules ({mods})", "model-3d" in mods["tur"] and "plant-layout" not in mods["tur"] and "pv-scan" in mods["sol"] and "model-3d" not in mods["sol"])

    print("Work in a module that is off")
    r = api("POST", f"/v1/assets/{RUN}-tur/plant-layouts", {"fileName": "made-up.dxf", "size": 1000})
    check(f"a plant layout on a turbine: refused ({r.status_code} {r.text[:90]})", r.status_code == 403 and "switched off" in r.text)
    r = api("POST", f"/v1/assets/{RUN}-sol/models", {"fileName": "made-up.glb", "size": 1000})
    check(f"a 3D model on a solar block: refused ({r.status_code})", r.status_code == 403)
    r = api("POST", f"/v1/inspections/{RUN}-ptur/placement", {"dataSetPath": f"projects/{RUN}-ptur/folders/set"})
    check(f"placing a turbine's data set on a layout: refused ({r.status_code})", r.status_code == 403)
    r = api("POST", f"/v1/assets/{RUN}-sol/plant-layouts", {"fileName": "made-up.dxf", "size": 1000})
    check(f"a plant layout on a solar block: allowed ({r.status_code})", r.status_code == 200 and r.json().get("layoutId"))

    print("The organisation switches")
    r = api("PUT", f"/v1/orgs/{ORG}/modules", {"assetClass": "wind-turbine", "modules": ["drawings", "pv-scan"]})
    check(f"a module needs the one it works on ({r.status_code} {r.text[:80]})", r.status_code == 400 and "needs" in r.text)
    r = api("PUT", f"/v1/orgs/{ORG}/modules", {"assetClass": "wind-turbine", "modules": ["drawings", "model-3d", "plant-layout"]})
    check(f"turbines get the plant layout ({r.json()})", r.status_code == 200 and r.json().get("own") and "plant-layout" in r.json()["modules"])
    r = api("POST", f"/v1/assets/{RUN}-tur/plant-layouts", {"fileName": "made-up.dxf", "size": 1000})
    check(f"then a plant layout on a turbine is allowed ({r.status_code})", r.status_code == 200)
    o = api("GET", f"/v1/orgs/{ORG}/packs").json()
    check("the organisation's list shows its own choice and the pack's", o["classModules"]["wind-turbine"]["own"] and "plant-layout" not in o["classModules"]["wind-turbine"]["pack"]
          and not o["classModules"]["solar-block"]["own"])
    r = api("PUT", f"/v1/orgs/{ORG}/modules", {"assetClass": "wind-turbine", "modules": None})
    check("back to the pack's choice", r.status_code == 200 and not r.json()["own"] and "plant-layout" not in r.json()["modules"])
    r = api("PUT", f"/v1/orgs/{ORG}/modules", {"assetClass": "wind-turbine", "modules": ["drawings"]}, t=token("reviewer@example.com"))
    check(f"only administrators switch ({r.status_code})", r.status_code in (403, 404))

    print("In the browser (the demo organisation)")
    solar = db.execute("select id from records where kind = 'assets' and data->>'domain' = 'example.com' and data->>'assetClass' = 'solar-block' limit 1").fetchone()[0]
    with sync_playwright() as p:
        b = p.chromium.launch()
        ctx, page, errors = open_signed_in(b, AO[0], wait_ms=2500, viewport={"width": 1400, "height": 1000})
        try:
            page.goto(f"{APP}/dashboard/assets/demo-turbine-b07/models", wait_until="load")
            page.wait_for_selector("app-asset-models .ref-bar", timeout=40000); page.wait_for_timeout(1500)
            check("a turbine: 2D drawings and the 3D model", page.locator("[data-view='2d']").count() == 1 and page.locator("[data-view='3d']").count() == 1)
            page.goto(f"{APP}/dashboard/assets/{solar}/models", wait_until="load")
            page.wait_for_selector("app-asset-models .ref-bar", timeout=40000); page.wait_for_timeout(1500)
            check("a solar block: the plant layout, no 3D model", page.locator("[data-view='3d']").count() == 0 and page.locator("app-plant-layout").count() == 1)
            page.goto(f"{APP}/dashboard/admin/packs", wait_until="load")
            page.wait_for_selector("[data-part=class-modules] [data-class=wind-turbine]", timeout=40000); page.wait_for_timeout(800)
            row = page.locator("[data-part=class-modules] [data-class=wind-turbine]")
            sol = page.locator("[data-part=class-modules] [data-class=solar-block]")
            check("the table: its packs' kinds of asset, as their packs set them", row.locator("[data-module=model-3d]").is_checked()
                  and not row.locator("[data-module=plant-layout]").is_checked() and sol.locator("[data-module=pv-scan]").is_checked()
                  and row.locator("[data-module=pv-scan]").is_disabled())
            page.screenshot(path="/out/packs_modules.png", full_page=False)
            row.locator("[data-module=model-3d]").click(); page.wait_for_timeout(1500)
            check("switching the 3D model off for turbines", row.locator("[data-act=pack-modules]").count() == 1)
            page.goto(f"{APP}/dashboard/assets/demo-turbine-b07/models", wait_until="load")
            page.wait_for_selector("app-asset-models .ref-bar", timeout=40000); page.wait_for_timeout(1500)
            check("then a turbine's Models & drawings has no 3D model", page.locator("[data-view='3d']").count() == 0 and page.locator("app-model-3d").count() == 0)
            page.goto(f"{APP}/dashboard/admin/packs", wait_until="load")
            page.wait_for_selector("[data-part=class-modules] [data-class=wind-turbine] [data-act=pack-modules]", timeout=40000)
            page.locator("[data-part=class-modules] [data-class=wind-turbine] [data-act=pack-modules]").click(); page.wait_for_timeout(1500)
            check("back to the pack's choice", page.locator("[data-part=class-modules] [data-class=wind-turbine] [data-module=model-3d]").is_checked())
            check(f"no page errors ({errors[:2]})", not errors)
        finally:
            ctx.close(); b.close()
finally:
    db.execute("update records set data = case when %s::jsonb is null then data - 'classModules' else jsonb_set(data, '{classModules}', %s::jsonb) end "
               "where kind = 'organisations' and id = 'example.com'", (json.dumps(demo_own) if demo_own is not None else None,) * 2)
    db.execute("delete from records where kind = 'plant_layouts' and data->>'assetId' like %s", (f"{RUN}%",))
    db.execute("delete from records where id like %s", (f"{RUN}%",))
    db.execute("delete from records where kind in ('role_grants', 'memberships', 'functional_roles') and data->>'orgId' = %s", (ORG,))

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
