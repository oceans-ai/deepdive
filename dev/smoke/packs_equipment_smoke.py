"""Equipment kinds and data sources per industry pack, and Wind's support structure and subsea parts (the industry
packs plan, P6: functions/src/packs.ts EQUIPMENT_KINDS, DataSource, SUBSEA, asks with parts; api/equipment.ts,
api/datasets.ts dataSource, the reports' dataSets collection; the equipment register, Review's data set form and
finding panel), on the dev stack:

  - the packs: Wind's equipment (ROV, UT gauge, CP probe) with their specifications, its offshore standards, its
    subsea measurements (scour depth among them); Offshore's substations standard;
  - the register keeps any pack's kind, not a made-up one;
  - a data set's source: one of its asset's pack's, its type following it; another pack's or readings refused; a new
    type clears it; in a report's "Data collected" section;
  - a turbine finding's measurements: wall thickness and scour depth kept; corrosion on the transition piece asks for
    the subsea ones, a crack on a blade the blade ones;
  - in the browser: the register offers the packs' kinds and a UT gauge's specifications; Review's data set form
    offers the turbine's sources and shows the one chosen; the finding panel asks by part.

Made-up records; removes them. The demo finding and data set are put back as they were.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 requests 'psycopg[binary]==3.2.3' && python /smoke/packs_equipment_smoke.py"
"""
import json, re, sys, time
sys.path.insert(0, "/smoke")
import psycopg, requests
from playwright.sync_api import sync_playwright
from stack import PEOPLE, open_signed_in

KC, API, APP = "http://localhost:8180/realms/deepdive", "http://localhost:5014", "http://localhost:4200"
PG = "postgresql://deepdive:local-dev-password@localhost:5434/deepdive"
AO = ("tester@example.com", PEOPLE["tester@example.com"])
RUN = f"pe{int(time.time()) % 100000}"
ORG = f"{RUN}.example"
DEMO_P = "demo-demo-tur-2026"
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}")


tok = requests.post(f"{KC}/protocol/openid-connect/token", data={"grant_type": "password", "client_id": "deepdive-app", "username": AO[0],
                                                                "password": "local-dev-password"}, timeout=30).json()["access_token"]


def api(method, path, body=None):
    r = requests.request(method, f"{API}{path}", json=body, headers={"Authorization": f"Bearer {tok}"}, timeout=120)
    try:
        return r.status_code, r.json()
    except Exception:
        return r.status_code, {"text": r.text[:200]}


db = psycopg.connect(PG, autocommit=True)
put = lambda kind, id, data: db.execute("insert into records (kind, id, data) values (%s, %s, %s) on conflict (kind, id) do update set data = excluded.data",
                                        (kind, id, json.dumps(data)))
get = lambda kind, id: (db.execute("select data from records where kind = %s and id = %s", (kind, id)).fetchone() or [None])[0]
now = {"$time": time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime(time.time() - 60))}
demo_f = db.execute("select id, data from records where kind = 'findings' and data->>'projectId' = %s and data->>'imageId' is not null "
                    "and data->>'defectClass' = 'Crack' limit 1", (DEMO_P,)).fetchone()
demo_ev_id = f"images_{demo_f[1]['imageId']}"
demo_set = db.execute("select id, data from records where kind = 'datasets' and id = %s", (f"projects/{DEMO_P}/folders/DEFioweYoQm5ZNIKRqh0",)).fetchone()
equipment_ids = []

try:
    put("organisations", ORG, {"name": f"Equipment {RUN}", "accessModel": "grants", "kind": "enterprise", "memberIds": [], "roles": {}, "packs": ["wind"]})
    put("functional_roles", f"{ORG}--mgr", {"orgId": ORG, "key": "mgr", "name": "mgr", "permissions": ["view", "contribute", "review", "approve"], "version": 1})
    put("memberships", f"{ORG}--{AO[1]}", {"uid": AO[1], "orgId": ORG, "type": "employee", "status": "active", "start": now})
    put("role_grants", f"{RUN}-g", {"uid": AO[1], "orgId": ORG, "membershipId": f"{ORG}--{AO[1]}", "roleId": f"{ORG}--mgr", "scope": {"kind": "org", "id": ORG}, "start": now})
    put("assets", f"{RUN}-tur", {"assetName": "Made-up turbine", "domain": ORG, "ownerOrg": ORG, "assetClass": "wind-turbine"})
    put("projects", f"{RUN}-p", {"name": "Made-up turbine", "domain": ORG, "ownerOrg": ORG, "assetId": f"{RUN}-tur", "inspectionDate": "2026-06-16",
                                 "people": {AO[1]: {"role": "owner"}}})
    for t, name in (("tp", "Transition piece"), ("ba", "Blade A")):
        put("asset_tags", f"{RUN}-{t}", {"name": name, "domain": ORG, "assetId": f"{RUN}-tur", "kind": "point"})
    put("findings", f"{RUN}-f1", {"projectId": f"{RUN}-p", "assetId": f"{RUN}-tur", "domain": ORG, "defectClass": "Corrosion", "severity": 2, "status": "open",
                                  "assetTagIds": [f"{RUN}-tp"], "createdAt": now})
    time.sleep(3)

    print("The packs")
    packs = {p["key"]: p for p in api("GET", "/v1/packs")[1]}
    wind = packs["wind"]
    kinds = {k["key"]: k for k in wind["equipmentKinds"]}
    check(f"Wind's equipment: ROV, UT gauge, CP probe, rope access ({list(kinds)})", {"rov", "ut-gauge", "cp-probe", "rope-access-kit"} <= set(kinds)
          and any(f["key"] == "probe" for f in kinds["ut-gauge"]["specs"]) and kinds["rov"]["icon"])
    codes = [s["code"] for s in wind["standards"]]
    check("Wind's offshore standards", {"IEC 61400-3-1", "IEC 61400-3-2", "DNV-ST-0126", "DNV-ST-0119", "DNV-RP-0416", "DNV-RP-0360"} <= set(codes)
          and "DNV-ST-0145" in [s["code"] for s in packs["offshore"]["standards"]])
    mk = [m["key"] for m in wind["measurements"]]
    check("Wind's subsea measurements", {"wallThickness", "metalLoss", "cpPotential", "marineGrowth", "scourDepth", "distanceFromRoot"} <= set(mk))
    srcs = {d["key"]: d for d in wind["dataSources"]}
    check("Wind's data sources: ROV video (video), UT readings on the Thickness tab (not a data set)", srcs["rov-video"]["dataType"] == "video" and srcs["ut-readings"].get("readings") == "thickness" and not srcs["ut-readings"].get("dataType"))

    print("The equipment register")
    s, b = api("POST", "/v1/orgs/example.com/equipment", {"kind": "ut-gauge", "make": "Made-up", "model": "UT-1 (e2e)", "specs": {"range": "0.8–300", "probe": "5 MHz dual"}})
    if s in (200, 201): equipment_ids.append(b["id"])
    check(f"a UT gauge kept ({s})", s in (200, 201))
    s, _ = api("POST", "/v1/orgs/example.com/equipment", {"kind": "banana", "make": "Made-up", "model": "X"})
    check(f"a made-up kind refused ({s})", s == 400)

    print("A data set's source")
    s, b = api("POST", "/v1/datasets", {"projectId": f"{RUN}-p", "name": "ROV dive (e2e)", "dataSource": "rov-video"})
    path = b.get("path")
    d = get("datasets", path) or {}
    check(f"made from ROV video: its type video ({s}, {d.get('dataSource')}, {d.get('dataType')})", d.get("dataSource") == "rov-video" and d.get("dataType") == "video")
    c1 = api("PATCH", "/v1/datasets", {"path": path, "dataSource": "iv-curves"})[0]
    c2 = api("PATCH", "/v1/datasets", {"path": path, "dataSource": "ut-readings"})[0]
    check(f"another pack's, and readings, refused ({c1}, {c2})", c1 == 400 and c2 == 400)
    api("PATCH", "/v1/datasets", {"path": path, "dataSource": "thermal"})
    d = get("datasets", path)
    check("thermal images: its type thermal", d.get("dataSource") == "thermal" and d.get("dataType") == "thermal")
    api("PATCH", "/v1/datasets", {"path": path, "dataSource": "rov-video"})
    tpl = {"title": "x", "body": [{"type": "table", "source": "dataSets", "columns": [{"label": "Data set", "field": "name"}, {"label": "Source", "field": "source"}]}]}
    h = api("POST", "/v1/templates/render", {"template": tpl, "inspectionId": f"{RUN}-p", "format": "html"})[1].get("html", "")
    check("in a report's data sets", "ROV dive (e2e)" in h and "ROV video" in h)
    cat = {r["key"]: r for r in api("GET", "/v1/templates/catalogue")[1]["recipes"]}
    check("a ready-made “Data collected” section", cat.get("data-sets", {}).get("blocks", [{}])[1].get("source") == "dataSets")
    api("PATCH", "/v1/datasets", {"path": path, "dataType": "rgb"})
    check("a new type clears the source", get("datasets", path).get("dataSource") is None)

    print("A turbine finding's measurements")
    s, _ = api("PATCH", f"/v1/findings/{RUN}-f1", {"values": {"wallThickness": 31.5, "nominalThickness": 40, "scourDepth": 1.25}})
    v = get("findings", f"{RUN}-f1").get("values", {})
    check(f"wall thickness and scour depth kept; metal loss worked out ({s}, {v})", s == 200 and v.get("scourDepth") == 1.25 and v.get("metalLoss") == 21.3)

    print("In the browser (the demo organisation: Wind and Solar)")
    put("asset_tags", f"{RUN}-demo-tp", {"name": "Transition piece (e2e)", "domain": "example.com", "assetId": "demo-turbine-b07", "kind": "point"})
    with sync_playwright() as p:
        b = p.chromium.launch()
        ctx, page, errors = open_signed_in(b, AO[0], wait_ms=2500, viewport={"width": 1600, "height": 1000})
        try:
            page.goto(f"{APP}/dashboard/admin/equipment", wait_until="load")
            page.wait_for_selector("button:has-text('Add equipment')", timeout=40000); page.wait_for_timeout(1500)
            page.locator("button:has-text('Add equipment')").click(); page.wait_for_timeout(500)
            sel = page.locator("select[aria-label=Kind]")
            opts = sel.locator("option").all_inner_texts()
            check(f"the register offers the packs' kinds ({opts})", {"UT thickness gauge", "CP probe", "ROV", "Irradiance meter", "IV curve tracer"} <= set(opts)
                  and opts[-1] == "Other")
            sel.select_option("ut-gauge"); page.wait_for_timeout(300)
            check("a UT gauge's specifications", page.locator("input[aria-label*='Probe' i], label:has-text('Probe')").count() >= 1)
            page.locator("button:has-text('Cancel')").first.click()

            page.goto(f"{APP}/dashboard/projects/{DEMO_P}/review", wait_until="load")
            page.wait_for_selector(".gmenu", timeout=60000); page.wait_for_timeout(1500)
            page.locator(f"[aria-label='Data set {demo_set[1]['name']}']").first.click()
            page.get_by_role("menuitem", name="Name, source, type and note").click(); page.wait_for_timeout(400)
            src = page.locator("[data-part=data-source]")
            sopts = src.locator("option").evaluate_all("els => els.map(e => e.value)")
            check(f"the data set form offers the turbine's sources ({sopts})", {"visual", "thermal", "drone-video", "rov-video"} <= set(sopts)
                  and "iv-curves" not in sopts and "ut-readings" not in sopts)
            src.select_option("drone-video"); page.wait_for_timeout(200)
            check("the type follows it", page.locator("select[aria-label='Type of data']").input_value() == "video")
            page.locator(".nav__edit button:has-text('Save')").click(); page.wait_for_timeout(2000)
            check("the source shown with the data set", "Drone video" in " ".join(page.locator("[data-part=data-set-summary]").all_inner_texts())
                  and (get("datasets", demo_set[0]) or {}).get("dataSource") == "drone-video")

            put("findings", demo_f[0], {**demo_f[1], "defectClass": "Corrosion", "assetTagIds": [f"{RUN}-demo-tp"]})
            time.sleep(1)
            page.goto(f"{APP}/dashboard/projects/{DEMO_P}/review?item={demo_ev_id}&finding={demo_f[0]}", wait_until="load")
            page.wait_for_selector("[data-part=measurements]", timeout=60000); page.wait_for_timeout(1000)
            asked = page.locator("[data-part=measurements] [data-measure]").evaluate_all("els => els.map(e => e.dataset.measure)")
            check(f"corrosion on the transition piece: the subsea measurements ({asked[:4]})", asked[:2] == ["wallThickness", "nominalThickness"])
            page.screenshot(path="/out/packs_equipment_panel.png")
            put("findings", demo_f[0], demo_f[1])
            time.sleep(1)
            page.goto(f"{APP}/dashboard/projects/{DEMO_P}/review?item={demo_ev_id}&finding={demo_f[0]}", wait_until="load")
            page.wait_for_selector("[data-part=measurements]", timeout=60000); page.wait_for_timeout(1000)
            asked = page.locator("[data-part=measurements] [data-measure]").evaluate_all("els => els.map(e => e.dataset.measure)")
            check(f"a crack elsewhere: the blade ones ({asked[:3]})", asked[:2] == ["blade", "distanceFromRoot"])
            check(f"no page errors ({errors[:2]})", not errors)
        finally:
            ctx.close(); b.close()
finally:
    put("findings", demo_f[0], demo_f[1])
    if demo_set: put("datasets", demo_set[0], demo_set[1])
    for i in equipment_ids: db.execute("delete from records where kind = 'equipment' and id = %s", (i,))
    db.execute("delete from records where kind = 'datasets' and data->>'projectId' = %s", (f"{RUN}-p",))
    db.execute("delete from records where id like %s", (f"{RUN}%",))
    db.execute("delete from records where kind in ('role_grants', 'memberships', 'functional_roles') and data->>'orgId' = %s", (ORG,))

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
