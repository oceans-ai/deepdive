"""PV thermography in the review workspace: a solar inspection (its profile has thermal.pv) with a data set of
made-up temperature maps (rows of modules: a hot cell, heated cells, a substring, a warm module, a cloud pass and clean
images, recorded at 800 W/m²), scanned as a whole from the data set's menu (scanDataSet, the thermal service's
/pv_scan/): findings filed with their pattern, action, level and class, explained in the finding panel, and the scan's
results (conditions, notes, reference through the flight), citing the rule set it judged under; judged again under
another rule set (an incomplete template refused, an adjusted profile and the published library rule set applied);
the profile page showing the rule set and what keeps an incomplete one from being used.

On the new stack (Keycloak sign-in, the API on Postgres, the thermal service reading maps from the S3 store, the
jobs worker marking the per-image scan as waiting). Needs the demo data and the library rule sets. Signs in as tester@example.com (owner); removes
everything it makes. Screenshots go to /out.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \\
      mcr.microsoft.com/playwright/python:v1.49.0-noble \\
      bash -c "pip install -q playwright==1.49.0 requests boto3 'psycopg[binary]==3.2.3' numpy && python /smoke/pv_scan_smoke.py"
"""
import json, re, time
from datetime import datetime, timezone

import numpy as np
from playwright.sync_api import sync_playwright
from stack import PEOPLE, Records, browser_sign_in, delete_at, doc_at, put_at, s3_client, s3_put

APP = "http://localhost:4200"; ASSET = "e2e-pv-asset"; ORG = "example.com"; PROJECT = "e2e-pv"; PROFILE = f"{ORG}__e2e-solar__v1"
db = Records()
FOLDER = f"projects/{PROJECT}/folders/e2e-pv-flight"
W, H, MW, MH = 320, 256, 40, 24
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}")


def j(v):
    """Datetimes as the records keep them ({"$time": ISO})."""
    if isinstance(v, datetime): return {"$time": v.strftime("%Y-%m-%dT%H:%M:%S.000Z")}
    if isinstance(v, list): return [j(x) for x in v]
    if isinstance(v, dict): return {k: j(x) for k, x in v.items()}
    return v


def put(path, data):
    """A record written whole at its record path (stack.record_of)."""
    put_at(db, path, j(data))


def doc(path):
    return doc_at(db, path) or {}


def query(kind, field, value):
    """[{id, ...data}] of a kind whose field equals value."""
    return [{"id": i, **d} for i, d in db.where(kind, field, value)]


def remove(kind, id):
    db.delete(kind, id)


def wait_for(fn, seconds=25):
    end = time.time() + seconds
    while time.time() < end:
        v = fn()
        if v:
            return v
        time.sleep(1)
    return fn()


def drop_files(rec):
    """The stored files a record names (its upload's paths) removed from the S3 store."""
    c = s3_client()
    for k in ("fileUrl", "thumbFileUrl", "mediumFileUrl", "largeFileUrl", "posterImage"):
        v = rec.get(k)
        if isinstance(v, str) and v and not v.startswith("http"):
            try:
                c.delete_object(Bucket="deepdive", Key=v)
            except Exception:
                pass


rng = np.random.default_rng(3)


def flight_image(base=40.0, edit=None):
    """Rows of six touching modules (frames 1 px, 1 K cooler) on speckled ground (°C)."""
    g = rng.normal(0, 3.0, (H, W))
    t = 30.0 + (g + np.roll(g, 1, 0) + np.roll(g, 1, 1)) / 3
    mods = []
    for row in range(4):
        for col in range(6):
            x, y = 20 + col * MW, 30 + row * (MH + 20)
            t[y:y + MH, x:x + MW] = base + rng.normal(0, 0.25, (MH, MW))
            t[y:y + MH, x] -= 1.0
            mods.append((x, y))
    if edit:
        edit(t, mods)
    return t


def hot_cell(dt):
    def f(t, m):
        x, y = m[7]; t[y + 10:y + 13, x + 18:x + 21] += dt
    return f


def substring(t, m):
    x, y = m[8]; t[y:y + 8, x + 2:x + MW - 2] += 5.0


def warm_module(t, m):
    x, y = m[9]; t[y:y + MH, x:x + MW] += 6.0


CASES = [("PV_0001", hot_cell(25)), ("PV_0002", hot_cell(12)), ("PV_0003", substring), ("PV_0004", warm_module),
         ("PV_0005", None), ("PV_0006", "cloud"), ("PV_0007", None), ("PV_0008", None)]
owner = PEOPLE["tester@example.com"]
demo = query("images", "projectId", "demo-demo-tur-2026")[0]
levels = [{"level": 1, "label": "Monitor", "condition": "minor"}, {"level": 2, "label": "Thermal abnormality", "condition": "moderate"},
          {"level": 3, "label": "Safety-relevant abnormality", "condition": "severe"}]
iea = doc("thermal_rule_sets/pv-iea-t13__v1")
pv = {**iea["settings"], "method": "pv-iea-t13", "source": iea["source"],
      "ruleSet": {"key": "pv-iea-t13", "version": 1, "title": iea["title"], "source": iea["source"], "licence": iea.get("licence") or "", "custom": False}}
solar = {"domain": ORG, "key": "e2e-solar", "version": 1, "status": "active", "title": "Solar (e2e)",
         "severityScale": {"name": "Abnormality class", "levels": levels}, "defectClasses": [], "components": [], "thermal": {"pv": pv}}
put(f"asset_profiles/{PROFILE}", solar)
# a made-up PV block of its own (the PV module scan is a solar block's module: industry packs P5)
put(f"assets/{ASSET}", {"assetName": "Made-up PV block (e2e)", "domain": ORG, "ownerOrg": ORG, "siteId": "demo-site-1", "assetClass": "solar-block",
                         "assetType": "solar", "users": [owner], "createdBy": owner})
put(f"projects/{PROJECT}", {"name": "Solar thermography (e2e)", "assetId": ASSET, "domain": ORG, "projectType": "thermal", "cameraType": "Radiometric TIFF",
                            "cameraModel": "Radiometric TIFF (any camera)", "inspectionDate": "2026-07-02", "createdBy": owner, "deleted": False,
                            "profile": {"key": "e2e-solar", "version": 1, "title": "Solar (e2e)"}, "people": {owner: {"role": "owner", "readonly": False}}})
cls = lambda i, name, key: {"id": f"e2e-pv-c{i}", "tag": name, "status": "active", "sensitivity": True, "methods": ["thermal"], "profileClassKey": key,
                            "levels": [{"level": l["level"], "title": l["label"], "condition": l["condition"]} for l in levels]}
db.put("tags", "e2e-pv-classes", {"projectId": PROJECT, "tags": [cls(1, "Hot spot", "hot-spot"), cls(2, "Bypass diode", "bypass-diode"),
                                                                 cls(3, "Module offline", "module-offline")]})
put(FOLDER, {"name": "Block A flight (e2e)", "kind": "dataset", "dataType": "thermal", "createdAt": datetime.now(timezone.utc),
             "conditions": {"irradiance": 800, "wind": 2}})
for name, edit in CASES:
    m = flight_image(base=46.0) if edit == "cloud" else flight_image(edit=edit)
    raw = np.round(m * 100).astype("<i2").tobytes()
    s3_put(f"thermal/e2e-{name}.i16", raw)
    put(f"images/e2e-{name}", {"projectId": PROJECT, "folderPath": FOLDER, "fileName": f"{name}_T (e2e).jpg", "fileUrl": demo["fileUrl"],
                               "mediumFileUrl": demo["mediumFileUrl"], "thumbFileUrl": demo["thumbFileUrl"], "mediumFileSize": {"width": 1280, "height": 1024},
                               "deleted": False, "thermal": {"mapPath": f"thermal/e2e-{name}.i16", "width": W, "height": H, "min": 20.0, "max": 70.0,
                                                             "mean": 35.0, "median": 34.0, "reader": "tiff", "at": datetime.now(timezone.utc)}})

with sync_playwright() as p:
    b = p.chromium.launch()
    page = b.new_page(viewport={"width": 1440, "height": 1000})
    errors = []; page.on("pageerror", lambda e: errors.append(str(e)[:200]))
    try:
        check("the per-image scan waits for the data set", wait_for(lambda: doc("images/e2e-PV_0001").get("thermal", {}).get("scan", {}).get("pending") is True, 30))
        browser_sign_in(page, "tester@example.com", settle=3000)

        print("Scanning the data set")
        page.goto(f"{APP}/dashboard/projects/{PROJECT}/review", wait_until="load")
        nav = page.locator("app-review-navigator")
        prompt = nav.locator(".gnote.scan", has_text="Not scanned yet")
        check("the data set asks to be scanned", wait_for(lambda: prompt.count() == 1, 30))
        prompt.locator("a").click()
        line = nav.locator(".gnote.scan a", has_text="Scanned")
        check("scanned (the summary under the data set)", wait_for(lambda: line.count() == 1, 90))
        # the scan's findings become finding records a moment after its summary (the jobs worker)
        wait_for(lambda: len(query("findings", "projectId", PROJECT)) >= 4 and doc("images/e2e-PV_0006").get("thermal", {}).get("scan", {}).get("pending") is False, 30)
        fs = query("findings", "projectId", PROJECT)
        by = {f["imageId"]: f for f in fs}
        f1, f2, f3, f4 = (by.get(f"e2e-PV_000{i}", {}) for i in range(1, 5))
        check(f"hot cell: Hot spot, level 3, replace ({f1.get('defectClass')}, {f1.get('severity')}, {f1.get('thermal', {}).get('pv', {}).get('action')})",
              f1.get("defectClass") == "Hot spot" and f1.get("severity") == 3 and f1["thermal"]["pv"]["action"] == "replace")
        check(f"projected from 800 W/m² ({f1.get('thermal', {}).get('deltaT')} → {f1.get('thermal', {}).get('pv', {}).get('deltaTProjected')} K)",
              f1 and abs(f1["thermal"]["pv"]["deltaTProjected"] - f1["thermal"]["deltaT"] * 1.25) < 0.1)
        check(f"heated cells: monitor, level 1 ({f2.get('severity')})", f2.get("severity") == 1 and f2["thermal"]["pv"]["action"] == "monitor")
        check(f"substring: Bypass diode, level 2 ({f3.get('defectClass')})", f3.get("defectClass") == "Bypass diode" and f3.get("severity") == 2)
        check(f"warm module: Module offline, check wiring ({f4.get('defectClass')})", f4.get("defectClass") == "Module offline"
              and f4["thermal"]["pv"]["action"] == "check-wiring")
        check(f"nothing on clean images or the cloud pass ({len(fs)} findings)", len(fs) == 4)
        check("each image keeps its result", doc("images/e2e-PV_0006").get("thermal", {}).get("scan", {}).get("pending") is False)
        page.screenshot(path="/out/pv-1-scanned.png")

        print("Scan results")
        line.click()
        dlg = page.locator("app-scan-summary-dialog")
        dlg.wait_for(timeout=10000)
        txt = dlg.inner_text()
        check("cites the rule set it judged under", "judged under IEA-PVPS T13-10:2018 guidance v1" in txt and "Source: IEA-PVPS" in txt)
        check("method, source and irradiance", "PV thermography" in txt and "IEA-PVPS T13-10:2018" in txt and "800 W/m²" in txt and "recorded" in txt)
        check("findings by action", "Hot spot: replace module" in txt and "Heated cells: monitor" in txt)
        check("the cloud pass is marked for a second look", dlg.locator(".dot.flag").count() == 1 and "PV_0006" in txt)
        check("charts with a table view", dlg.locator("svg.chart").count() == 2 and dlg.get_by_role("button", name=re.compile("table")).count() == 1)
        page.screenshot(path="/out/pv-2-results.png")
        page.keyboard.press("Escape"); page.wait_for_timeout(500)

        print("Explained on the finding")
        hot = query("findings", "imageId", "e2e-PV_0001")[0]["id"]
        page.goto(f"{APP}/dashboard/projects/{PROJECT}/review?item=images_e2e-PV_0001&finding={hot}", wait_until="load")
        panel = page.locator("app-finding-panel .fp__pv")
        check("why the scan filed it", wait_for(lambda: panel.count() == 1, 20) and "hot cell" in panel.inner_text()
              and "replace the module" in panel.inner_text() and "IEA-PVPS T13-10:2018" in panel.inner_text() and "nominal irradiance" in panel.inner_text())
        page.screenshot(path="/out/pv-3-finding.png")

        print("Judging again under another rule set")
        def results_dialog():
            page.goto(f"{APP}/dashboard/projects/{PROJECT}/review", wait_until="load")
            nav.locator(".gnote.scan a", has_text="Scanned").click()
            d = page.locator("app-scan-summary-dialog"); d.wait_for(timeout=10000)
            return d
        def judge(d, use, apply):
            d.locator(".rj select").select_option(use)
            d.get_by_role("button", name="Preview").click()
            wait_for(lambda: d.locator(".rj-err, .tbl:has-text('All findings')").count() > 0, 30)
            if apply and d.locator(".rj-err").count() == 0:
                d.get_by_role("button", name="Apply").click()
                wait_for(lambda: d.locator(".tbl:has-text('All findings')").count() == 0 and d.get_by_role("button", name="Preview").is_enabled(), 60)
        sev = lambda: (lambda f: (f.get("severity"), f.get("thermal", {}).get("pv", {}).get("source")))(
            (query("findings", "imageId", "e2e-PV_0001") or [{}])[0])
        dlg = results_dialog()
        judge(dlg, "library:iec-62446-3-template", False)
        err = dlg.locator(".rj-err")
        check("the IEC template is refused until its values are entered", err.count() == 1 and "can't be used yet" in err.inner_text() and "threshold is not set" in err.inner_text())
        page.screenshot(path="/out/pv-4-template-refused.png")
        # the organisation adjusts its copy: a hot spot needs 40 K before replacing
        adjusted = json.loads(json.dumps(solar))
        adjusted["thermal"]["pv"]["rules"]["cell"]["bands"][1]["min"] = 40
        adjusted["thermal"]["pv"]["ruleSet"]["custom"] = True
        put(f"asset_profiles/{PROFILE}", adjusted)
        judge(dlg, "profile", False)
        tbl = dlg.locator(".tbl:has-text('All findings')")
        check("the preview compares counts before anything is filed", tbl.count() == 1 and "Heated cells: monitor" in tbl.inner_text() and sev()[0] == 3)
        page.screenshot(path="/out/pv-5-preview.png")
        judge(dlg, "profile", True)
        check(f"applied: the hot cell is now monitored under the adjusted rule set ({sev()})", wait_for(lambda: sev()[0] == 1 and "(adjusted)" in (sev()[1] or ""), 20))
        rs = doc(FOLDER).get("scan", {}).get("ruleSet", {})
        check(f"the data set records the rule set it was judged under ({rs.get('title')}, custom {rs.get('custom')})", rs.get("custom") is True and "Solar (e2e)" in (rs.get("profile") or ""))
        check("the dialog shows the adjusted rule set", "(adjusted by your organisation)" in dlg.inner_text())
        judge(dlg, "library:pv-iea-t13", True)
        check(f"judged under the published rule set: replace again ({sev()})", wait_for(lambda: sev()[0] == 3 and "(adjusted)" not in (sev()[1] or ""), 20))
        page.keyboard.press("Escape"); page.wait_for_timeout(500)

        print("The profile page")
        incomplete = json.loads(json.dumps(solar))
        incomplete["thermal"]["pv"]["rules"]["cell"]["bands"][0]["min"] = None
        put(f"asset_profiles/{PROFILE}", incomplete)
        page.goto(f"{APP}/dashboard/profiles/e2e-solar", wait_until="load")
        pvs = page.locator(".pv-set")
        check("the rule set, its version and source", wait_for(lambda: pvs.count() == 1, 30) and "IEA-PVPS T13-10:2018 guidance v1" in pvs.inner_text()
              and "Source: IEA-PVPS" in page.locator("app-profile-page").inner_text())
        probs = page.locator(".pv-problems")
        check("an incomplete rule set says what keeps it from being used", probs.count() == 1 and "hot cell(s): a threshold is not set" in probs.inner_text())
        page.screenshot(path="/out/pv-6-profile.png")
        check("no errors", not errors)
    except Exception:
        page.screenshot(path="/out/pv-failed.png", full_page=True)
        raise
    finally:
        print("errors:", errors[:5])
        b.close()
        for f in query("findings", "projectId", PROJECT): remove("findings", f["id"])
        time.sleep(3)
        for coll in ("annotations", "evidence", "audit"):
            for d in query(coll, "projectId", PROJECT): remove(coll, d["id"])
        c = s3_client()
        for name, _ in CASES:
            remove("images", f"e2e-{name}")
            c.delete_object(Bucket="deepdive", Key=f"thermal/e2e-{name}.i16")
        for path in (f"assets/{ASSET}", FOLDER, "tags/e2e-pv-classes", f"projects/{PROJECT}", f"asset_profiles/{PROFILE}",
                     *(f"profile_proposals/{PROJECT}__e2e-pv-c{i}" for i in (1, 2, 3))):
            delete_at(db, path)

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if results and all(results) else "FAIL")
