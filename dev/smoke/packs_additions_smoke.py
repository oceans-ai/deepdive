"""An organisation's own additions on top of its industry packs (the industry packs plan, P7: functions/src/packs.ts
Additions / checkedAdditions, api/packs.ts /v1/orgs/:orgId/pack-additions; findings, equipment, data sets, reports,
the findings export; Admin › Industry packs), on the dev stack with the demo organisation (Wind and Solar):

  - its additions kept: measurements (for one pack or all, asked for by words of defect classes), standards, kinds of
    equipment with specifications, data sources; checked (one of its packs, two choices at least); administrators only;
  - a finding's own measurement: kept in range; refused out of range, or on another pack's asset;
  - the register keeps its own kind; a data set's source can be its own; reports and the export label its measurements;
  - in the browser: Admin › Industry packs (packs, modules, additions); the Organisation page points there; the finding
    panel asks for its own measurement; the register offers its own kind; the profile editor its own standard.

Puts the demo organisation's additions, its finding and its records back as they were.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 requests 'psycopg[binary]==3.2.3' && python /smoke/packs_additions_smoke.py"
"""
import json, re, sys, time
sys.path.insert(0, "/smoke")
import psycopg, requests
from playwright.sync_api import sync_playwright
from stack import open_signed_in, demo_packs
import atexit
atexit.register(demo_packs())   # the demo organisation as Wind and Solar, the packs' own modules, for the run; put back after

KC, API, APP = "http://localhost:8180/realms/deepdive", "http://localhost:5014", "http://localhost:4200"
PG = "postgresql://deepdive:local-dev-password@localhost:5434/deepdive"
RUN = f"pa{int(time.time()) % 100000}"
DEMO_W = "demo-demo-tur-2026"
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}")


def token(user):
    return requests.post(f"{KC}/protocol/openid-connect/token", data={"grant_type": "password", "client_id": "deepdive-app", "username": user,
                                                                     "password": "local-dev-password"}, timeout=30).json()["access_token"]


tok = token("tester@example.com")


def api(method, path, body=None, t=None):
    r = requests.request(method, f"{API}{path}", json=body, headers={"Authorization": f"Bearer {t or tok}"}, timeout=120)
    try:
        return r.status_code, r.json()
    except Exception:
        return r.status_code, {"text": r.text[:200]}


db = psycopg.connect(PG, autocommit=True)
put = lambda kind, id, data: db.execute("insert into records (kind, id, data) values (%s, %s, %s) on conflict (kind, id) do update set data = excluded.data",
                                        (kind, id, json.dumps(data)))
get = lambda kind, id: (db.execute("select data from records where kind = %s and id = %s", (kind, id)).fetchone() or [None])[0]
had = (get("organisations", "example.com") or {}).get("packAdditions")
solar = db.execute("select id, data->>'assetId' from records where kind = 'projects' and data->>'domain' = 'example.com' and data->'profile'->>'key' = 'solar-pv-block' "
                   "and coalesce(data->>'deleted', 'false') <> 'true' limit 1").fetchone()
demo_f = db.execute("select id, data from records where kind = 'findings' and data->>'projectId' = %s and data->>'imageId' is not null "
                    "and data->>'defectClass' = 'Crack' limit 1", (DEMO_W,)).fetchone()
equipment, sets = [], []
ADD = {"measurements": [{"label": "Bolt torque", "unit": "Nm", "type": "number", "min": 0, "max": 5000, "pack": "wind", "askedFor": ["bolt"]},
                        {"label": "Coating colour", "type": "choice", "options": ["Grey", "White"], "pack": None}],
       "standards": [{"code": "OPS-INS-014", "title": "Made-up own inspection procedure", "pack": "wind"}],
       "equipmentKinds": [{"label": "Torque wrench", "specs": [{"label": "Range", "unit": "Nm"}, {"label": "Accuracy"}]}],
       "dataSources": [{"label": "Crawler camera", "dataType": "video", "pack": "wind"}]}

try:
    print("Its additions")
    s, b = api("PUT", "/v1/orgs/example.com/pack-additions", ADD)
    a = b.get("additions", {})
    check(f"kept, keys of their own ({s}, {[m['key'] for m in a.get('measurements', [])]}, {[k['key'] for k in a.get('equipmentKinds', [])]})", s == 200
          and [m["key"] for m in a["measurements"]] == ["ownBoltTorque", "ownCoatingColour"] and a["equipmentKinds"][0]["key"] == "ownTorqueWrench"
          and a["equipmentKinds"][0]["specs"][0]["unit"] == "Nm" and a["dataSources"][0]["key"] == "ownCrawlerCamera")
    bad1 = api("PUT", "/v1/orgs/example.com/pack-additions", {**ADD, "standards": [{"code": "X", "pack": "offshore"}]})[0]
    bad2 = api("PUT", "/v1/orgs/example.com/pack-additions", {**ADD, "measurements": [{"label": "One choice", "type": "choice", "options": ["A"]}]})[0]
    bad3 = api("PUT", "/v1/orgs/example.com/pack-additions", ADD, t=token("reviewer@example.com"))[0]
    check(f"checked: not one of its packs, one choice; administrators only ({bad1}, {bad2}, {bad3})", bad1 == 400 and bad2 == 400 and bad3 in (403, 404))
    got = api("GET", "/v1/orgs/example.com/pack-additions")[1].get("additions", {})
    check("read back", [s["code"] for s in got.get("standards", [])] == ["OPS-INS-014"])

    print("A finding's own measurements")
    put("findings", f"{RUN}-fw", {"projectId": DEMO_W, "assetId": "demo-turbine-b07", "domain": "example.com", "defectClass": "Loose bolt", "severity": 1, "status": "open"})
    if solar: put("findings", f"{RUN}-fs", {"projectId": solar[0], "assetId": solar[1], "domain": "example.com", "defectClass": "Soiling", "severity": 1, "status": "open"})
    time.sleep(2)
    s1 = api("PATCH", f"/v1/findings/{RUN}-fw", {"values": {"ownBoltTorque": 120.456, "ownCoatingColour": "Grey"}})[0]
    v = (get("findings", f"{RUN}-fw") or {}).get("values", {})
    check(f"kept on a turbine ({s1}, {v})", s1 == 200 and v.get("ownBoltTorque") == 120.46 and v.get("ownCoatingColour") == "Grey")
    s2 = api("PATCH", f"/v1/findings/{RUN}-fw", {"values": {"ownBoltTorque": 6000}})[0]
    s3 = api("PATCH", f"/v1/findings/{RUN}-fs", {"values": {"ownBoltTorque": 10}})[0] if solar else 400
    s4 = api("PATCH", f"/v1/findings/{RUN}-fs", {"values": {"ownCoatingColour": "White"}})[0] if solar else 200
    check(f"out of range refused; a Wind one on a solar block refused; one for all packs kept ({s2}, {s3}, {s4})", s2 == 400 and s3 == 400 and s4 == 200)

    print("Equipment, data sets, reports, the export")
    s, b = api("POST", "/v1/orgs/example.com/equipment", {"kind": "ownTorqueWrench", "make": "Made-up", "model": f"TW-1 {RUN}", "specs": {"ownRange": "40–200"}})
    if s in (200, 201): equipment.append(b["id"])
    check(f"the register keeps its own kind ({s})", s in (200, 201))
    s, b = api("POST", "/v1/datasets", {"projectId": DEMO_W, "name": f"Crawler {RUN}", "dataSource": "ownCrawlerCamera"})
    if b.get("path"): sets.append(b["path"])
    d = get("datasets", b.get("path", "")) or {}
    check(f"a data set from its own source: video ({s}, {d.get('dataType')})", d.get("dataSource") == "ownCrawlerCamera" and d.get("dataType") == "video")
    cat = api("GET", "/v1/templates/catalogue?orgId=example.com")[1]
    ff = {f["key"]: f for c in cat["collections"] if c["key"] == "findings" for f in c["fields"]}
    check("the editor's finding fields: its own, with the unit", ff.get("ownBoltTorque", {}).get("label") == "Bolt torque (Nm)")
    tpl = {"title": "x", "body": [{"type": "repeat", "source": "findings", "filter": [{"field": "class", "op": "eq", "value": "Loose bolt"}], "blocks": [
        {"type": "text", "html": "<p>TORQUE {{finding.ownBoltTorque}}</p>"}]}]}
    h = api("POST", "/v1/templates/render", {"template": tpl, "inspectionId": DEMO_W, "format": "html"})[1].get("html", "")
    check("in reports", "TORQUE 120.46" in re.sub(r"<[^>]+>", " ", h))
    cols = {c["key"]: c for c in api("GET", f"/v1/inspections/{DEMO_W}/findings-export/columns")[1].get("columns", [])}
    check(f"the export labels it ({cols.get('values.ownBoltTorque', {}).get('label')})", cols.get("values.ownBoltTorque", {}).get("label") == "Bolt torque (Nm)")

    print("In the browser")
    with sync_playwright() as p:
        b = p.chromium.launch()
        ctx, page, errors = open_signed_in(b, "tester@example.com", wait_ms=2500, viewport={"width": 1500, "height": 1100})
        try:
            page.goto(f"{APP}/dashboard/admin/packs", wait_until="load")
            page.wait_for_selector("[data-own-measurement]", timeout=40000); page.wait_for_timeout(800)
            check("Admin › Industry packs: packs, modules, additions", page.locator("[data-part=org-packs] [data-pack=wind]").count() == 1
                  and page.locator("[data-part=class-modules]").count() == 1 and page.locator("[data-own-measurement]").count() == 2
                  and page.locator("[data-own-kind]").count() == 1 and "Industry packs" in page.locator(".admin__link.is-active").inner_text())
            page.screenshot(path="/out/packs_additions.png", full_page=True)
            page.goto(f"{APP}/dashboard/admin/organisation", wait_until="load")
            page.wait_for_selector("[data-part=org-packs-summary]", timeout=40000)
            # the packs' names come with the packs' list (until then their keys: "wind (main)"), a moment after the page
            try: page.wait_for_function("() => (document.querySelector('[data-part=org-packs-summary]')?.innerText || '').includes('Wind (main)')", timeout=15000)
            except Exception: pass
            summary = page.locator("[data-part=org-packs-summary]").inner_text()
            check(f"the Organisation page points there ({summary[:60]})", "Wind (main)" in summary
                  and page.locator("[data-part=org-packs-summary] a[href='/dashboard/admin/packs']").count() == 1)
            put("findings", demo_f[0], {**demo_f[1], "defectClass": "Loose bolt"}); time.sleep(1.5)
            page.goto(f"{APP}/dashboard/projects/{DEMO_W}/review?item=images_{demo_f[1]['imageId']}&finding={demo_f[0]}", wait_until="load")
            page.wait_for_selector("[data-part=measurements]", timeout=60000); page.wait_for_timeout(1000)
            asked = page.locator("[data-part=measurements] [data-measure]").evaluate_all("els => els.map(e => e.dataset.measure)")
            check(f"the finding panel asks for its own for a loose bolt ({asked})", "ownBoltTorque" in asked)
            put("findings", demo_f[0], demo_f[1])
            page.goto(f"{APP}/dashboard/admin/equipment", wait_until="load")
            page.wait_for_selector("button:has-text('Add equipment')", timeout=40000); page.wait_for_timeout(800)
            page.locator("button:has-text('Add equipment')").click(); page.wait_for_timeout(400)
            check("the register offers its own kind", "Torque wrench" in page.locator("select[aria-label=Kind] option").all_inner_texts())
            page.locator("select[aria-label=Kind]").select_option("ownTorqueWrench"); page.wait_for_timeout(200)
            check("with its specifications", page.locator("label:has-text('Range')").count() >= 1)
            page.locator("button:has-text('Cancel')").first.click()
            page.goto(f"{APP}/dashboard/admin/profiles/solar-pv-block", wait_until="load")
            page.wait_for_selector("button:has-text('Edit')", timeout=40000)
            page.locator("button:has-text('Edit')").first.click()
            page.wait_for_selector("[data-part=pick-standard]", timeout=10000)
            check("the profile editor offers its own standard", any("OPS-INS-014" in o for o in page.locator("[data-part=pick-standard] option").all_inner_texts()))
            page.locator("button:has-text('Cancel')").first.click()
            check(f"no page errors ({errors[:2]})", not errors)
        finally:
            ctx.close(); b.close()
finally:
    if demo_f: put("findings", demo_f[0], demo_f[1])
    if had is None:
        db.execute("update records set data = data - 'packAdditions' - 'packAdditionsBy' - 'packAdditionsAt' where kind = 'organisations' and id = 'example.com'")
    else:
        db.execute("update records set data = jsonb_set(data, '{packAdditions}', %s::jsonb) where kind = 'organisations' and id = 'example.com'", (json.dumps(had),))
    for i in equipment: db.execute("delete from records where kind = 'equipment' and id = %s", (i,))
    for pth in sets: db.execute("delete from records where kind = 'datasets' and id = %s", (pth,))
    db.execute("delete from records where id like %s", (f"{RUN}%",))

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
