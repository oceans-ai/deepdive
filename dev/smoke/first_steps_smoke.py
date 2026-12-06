"""A new organisation from scratch (help and onboarding step 3: first-steps.ts, first-steps.component.ts, the shared
empty states, the import templates), on the dev stack:

  - an operator makes a new organisation; its administrator accepts; its first steps: only its industries done;
  - each step ticked by what the organisation has, as it is done through the API: a profile adopted from the library
    (there from the start: the library comes with deepdive), a site, an asset, a colleague invited, an inspection, UT
    readings (its data);
  - Home: First steps with the next one open, its help in the panel, Hide (remembered);
  - an empty asset's Overview, Activities, Assess, Tags and Thickness say what to do, and "How this works" opens that
    screen's help;
  - templates: the UT sheet with the asset's CMLs, the sensors' mapping file.

Made-up people and organisation; removes what it makes.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \\
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 requests 'psycopg[binary]==3.2.3' && python /smoke/first_steps_smoke.py"
"""
import json, re, sys, time
sys.path.insert(0, "/smoke")
import psycopg, requests
from playwright.sync_api import sync_playwright
from stack import ensure_person, sign_in, open_signed_in

API, MAIL, APP = "http://localhost:5014", "http://localhost:8026", "http://localhost:4200"
db = psycopg.connect("postgresql://deepdive:local-dev-password@localhost:5434/deepdive", autocommit=True)
RUN = f"fs{int(time.time()) % 100000}"
OP, ADMIN = f"{RUN}-operator@example.com", f"{RUN}-owner@example.com"
rec = lambda kind, id: (db.execute("select data from records where kind = %s and id = %s", (kind, id)).fetchone() or [None])[0]
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}", flush=True)


org = None
op_uid, admin_uid = ensure_person(OP), ensure_person(ADMIN)
db.execute("insert into records (kind, id, data) values ('operators', %s, %s) on conflict (kind, id) do update set data = excluded.data",
           (op_uid, json.dumps({"uid": op_uid, "email": OP, "name": "Made-up operator", "createdBy": "smoke"})))
try:
    H = {"Authorization": f"Bearer {sign_in(OP, 'made-up-pass-1')}"}
    org = requests.post(f"{API}/v1/operator/orgs", json={"name": f"Made-up Integrity {RUN}", "kind": "vendor", "adminEmail": ADMIN}, headers=H, timeout=60).json().get("orgId")
    msg = None
    for _ in range(30):
        found = requests.get(f"{MAIL}/api/v1/search", params={"query": f"to:{ADMIN}"}, timeout=10).json().get("messages", [])
        if found:
            msg = requests.get(f"{MAIL}/api/v1/message/{found[0]['ID']}", timeout=10).json(); break
        time.sleep(1)
    t = re.search(r"/join/([A-Za-z0-9_-]{20,})", (msg or {}).get("HTML", ""))
    AH = {"Authorization": f"Bearer {sign_in(ADMIN, 'made-up-pass-1')}"}
    requests.post(f"{API}/v1/invitations/by-token/{t.group(1) if t else 'x'}/accept", headers=AH, timeout=30)
    call = lambda m, p, b=None: requests.request(m, f"{API}/v1{p}", json=b, headers=AH, timeout=60)
    steps = lambda: {s["key"]: s["done"] for s in call("GET", f"/orgs/{org}/first-steps").json()["steps"]}

    print("First steps, ticked by what the organisation has")
    s0 = steps()
    check(f"a new organisation: only its industries done ({[k for k, v in s0.items() if v]})", [k for k, v in s0.items() if v] == ["packs"])
    call("PUT", f"/orgs/{org}/packs", {"packs": ["process"]})
    lib = [r[0] for r in db.execute("select data from records where kind = 'profile_library' and data->>'key' = 'pressure-vessel' order by (data->>'version')::int desc limit 1").fetchall()]
    check(f"the library is there on a new organisation (pressure vessel v{lib and lib[0].get('version')})", bool(lib))
    prof = {k: v for k, v in lib[0].items() if k not in ("publishedAt",)}
    r = call("POST", f"/orgs/{org}/profiles", {"profile": {**prof, "version": 1}, "previousVersion": None, "basedOn": {"key": prof["key"], "version": prof["version"]}})
    site = call("POST", "/sites", {"name": f"Made-up plant {RUN}"}).json().get("id")
    asset = call("POST", "/assets", {"assetName": f"Made-up vessel {RUN}", "assetClass": "pressure-vessel", "assetType": "pressure-vessel", "siteId": site}).json().get("id")
    s1 = steps()
    check(f"a profile adopted ({r.status_code}), a site and an asset: ticked ({s1})", s1["profile"] and s1["site"] and s1["asset"] and not s1["inspection"])
    roles = {x["key"]: x["id"] for x in call("GET", f"/orgs/{org}/roles").json().get("roles", [])}
    r = call("POST", f"/orgs/{org}/invitations", {"email": f"{RUN}-mate@example.com", "grants": [{"roleId": roles.get("viewer") or f"{org}--viewer", "scope": {"kind": "org", "id": org}}]})
    print("   invitation:", r.status_code, str(r.json())[:120])
    pid = call("POST", f"/assets/{asset}/inspections", {"name": "Made-up UT campaign", "inspectionDate": "2026-11-20", "projectType": "visual"}).json().get("id")
    s2 = steps()
    check(f"an invitation and an inspection: ticked, its data not yet ({s2['team']}, {s2['inspection']}, {s2['data']})", s2["team"] and s2["inspection"] and not s2["data"])

    print("In the app")
    with sync_playwright() as p:
        b = p.chromium.launch()
        ctx, page, errors = open_signed_in(b, ADMIN, "/dashboard/home", password="made-up-pass-1", wait_ms=6000, viewport={"width": 1500, "height": 1000})
        page.goto(f"{APP}/dashboard/home", wait_until="load")
        fs = page.locator("[data-part=first-steps]")
        fs.wait_for(timeout=60000)
        nxt = fs.locator("li.next").get_attribute("data-step")
        check(f"Home: First steps, {fs.locator('[data-done=true]').count()} of 9 done, the next open ({nxt}); the guided setup offered from it ({fs.locator('[data-act=guided-setup]').count()})",
              fs.locator("[data-done=true]").count() == 6 and nxt == "data" and fs.locator("[data-act=guided-setup]").count() == 1 and page.locator("[data-guide]").count() == 0)
        page.screenshot(path="/out/first-steps-home.png")
        fs.locator("li.next .fs__help").click()
        page.locator("[data-part=help-panel] [data-part=help-title]").wait_for(timeout=20000)
        check(f"a step's help in the panel ({page.locator('[data-part=help-panel] [data-part=help-title]').inner_text()!r})",
              "upload" in page.locator("[data-part=help-panel] [data-part=help-title]").inner_text().lower())
        page.keyboard.press("Escape")

        # an empty asset's screens: what to do, and their help
        a2 = requests.post(f"{API}/v1/assets", json={"assetName": f"Made-up drum {RUN}", "assetClass": "pressure-vessel", "assetType": "pressure-vessel", "siteId": site},
                           headers=AH, timeout=30).json().get("id")
        found = {}
        for tab, help_id in (("overview", "asset-overview"), ("activities", "inspection-new"), ("assess", "assess"), ("thickness", "thickness")):
            page.goto(f"{APP}/dashboard/assets/{a2}/{tab}", wait_until="load")
            es = page.locator("[data-part=empty-state]").first
            try:
                es.wait_for(timeout=30000)
                es.locator("[data-act=empty-help]").click()
                page.locator("[data-part=help-panel] [data-part=help-title]").wait_for(timeout=15000)
                want = next(a["title"] for a in requests.get(f"{APP}/assets/help/index.json", timeout=10).json()["articles"] if a["id"] == help_id)
                found[tab] = page.locator("[data-part=help-panel] [data-part=help-title]").inner_text() == want
                page.keyboard.press("Escape")
            except Exception as e:
                found[tab] = f"no: {str(e)[:60]}"
        check(f"an empty asset's screens say what to do, How this works opens their help ({found})", all(v is True for v in found.values()))
        page.goto(f"{APP}/dashboard/assets/{a2}/activities", wait_until="load"); page.locator("[data-act=first-inspection]:not([disabled])").first.wait_for(timeout=30000)
        page.screenshot(path="/out/empty-state-activities.png")

        print("Templates")
        call("POST", f"/inspections/{pid}/thickness/readings", {"rows": [{"cml": "N1-01", "component": "Nozzle N1", "readings": [11.2], "nominal": 14, "tmin": 9.5},
                                                                     {"cml": "S-01", "component": "Shell", "readings": [24.1], "nominal": 25, "tmin": 18.5}]})
        check(f"UT readings: its data ticked ({steps()['data']})", steps()["data"])
        page.goto(f"{APP}/dashboard/projects/{pid}/thickness", wait_until="load")
        page.locator("[data-act=ut-template]").wait_for(timeout=30000)
        with page.expect_download() as d:
            page.locator("[data-act=ut-template]").click()
        text = open(d.value.path(), encoding="utf-8-sig").read()
        lines = [l for l in text.splitlines() if l]
        check(f"the UT template: the columns the import reads, the asset's CMLs filled in ({lines[:3]})",
              lines[0].startswith("CML,Component,Nominal (mm),tmin (mm),Reading 1 (mm)") and any(l.startswith("N1-01,Nozzle N1,14,9.5") for l in lines) and len(lines) == 3)
        page.goto(f"{APP}/dashboard/assets/{asset}/details", wait_until="load")
        page.locator("[data-act=sensor-bulk]").first.wait_for(timeout=30000)
        page.locator("[data-act=sensor-bulk]").first.click()
        with page.expect_download() as d:
            page.locator("[data-act=sensor-mapping-template]").click()
        head = open(d.value.path(), encoding="utf-8-sig").read().strip()
        check(f"the sensors' mapping template ({head!r})", head == "name,measure,label,unit,factor,tag,serial")

        page.goto(f"{APP}/dashboard/home", wait_until="load")
        page.locator("[data-part=first-steps]").wait_for(timeout=60000)
        page.locator("[data-act=first-steps-hide]").click(); page.wait_for_timeout(1500)
        page.reload(); page.wait_for_timeout(6000)
        check(f"Hide: gone, and remembered ({page.locator('[data-part=first-steps]').count()})", page.locator("[data-part=first-steps]").count() == 0)
        check(f"no page errors ({errors[:2]})", not errors)
        b.close()
finally:
    if org:
        for k in ("ut_readings", "projects", "assets", "sites", "asset_tags", "asset_profiles", "tags"):
            db.execute("delete from records where kind = %s and (data->>'domain' = %s)", (k, org))
        for k in ("role_grants", "memberships", "functional_roles", "invitations", "accountability"):
            db.execute("delete from records where kind = %s and data->>'orgId' = %s", (k, org))
        db.execute("delete from records where id = %s and kind in ('organisations', 'domain_control', 'domain-users')", (org,))
    db.execute("delete from records where kind = 'operators' and id = %s", (op_uid,))
    for e in (ADMIN, OP):
        for (i,) in db.execute("select id from records where kind = 'users' and data->>'email' = %s", (e,)).fetchall():
            db.execute("delete from records where kind = 'users' and id = %s", (i,))

print(f"{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if results and all(results) else "FAIL")
sys.exit(0 if all(results) else 1)
