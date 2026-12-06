"""3D models in the app: upload a model on an asset, wait for tiling, view it, make it the baseline, set Up, place a 3D
tag (point).

Needs the dev stack with the model tiler and a model file (a .glb, a .zip of OBJ + MTL + textures, or a .3tz); the
full run (run.sh) uses $SAMPLES/video/bladerack/blade_rack.glb. Uses the demo turbine; removes the test model and the
"E2E 3D point tag" through the API afterwards and puts the turbine's baseline model back. Screenshots go to /out.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v <model folder>:/m:ro -v /tmp:/out \
      mcr.microsoft.com/playwright/python:v1.49.0-noble \
      bash -c "pip install -q playwright==1.49.0 'psycopg[binary]==3.2.3' && python /smoke/model3d_smoke.py /m/<model file>"
"""
import re, sys, time

import psycopg
from playwright.sync_api import sync_playwright
from stack import PG, api, browser_sign_in, sign_in

ASSET = "demo-turbine-b07"; APP = "http://localhost:4200"; TITLE = "E2E test model"; TAG = "E2E 3D point tag"
db = psycopg.connect(PG, autocommit=True)
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}", flush=True)


def one(q, *a):
    r = db.execute(q, a).fetchone()
    return r[0] if r else None


def remove_made():
    """The test's tag and models, through the API (a tag before its model: a linked model can't be deleted)."""
    tok = sign_in("tester@example.com")
    for (tid,) in db.execute("select id from records where kind = 'asset_tags' and data->>'assetId' = %s and data->>'name' = %s", (ASSET, TAG)).fetchall():
        api(tok, "DELETE", f"/asset-items/tag/{tid}")
    for (mid,) in db.execute("select id from records where kind = 'models' and data->>'assetId' = %s and data->>'title' = %s", (ASSET, TITLE)).fetchall():
        api(tok, "DELETE", f"/asset-items/model/{mid}")


# what a run stopped before its clean-up left (its model clicked instead of the new one, its id kept as the baseline): gone first
remove_made()
baseline_before = one("select data->>'baselineModelId' from records where kind = 'assets' and id = %s", ASSET)
try:
    with sync_playwright() as p:
        b = p.chromium.launch(args=["--use-gl=angle", "--use-angle=swiftshader"])
        page = b.new_page(viewport={"width": 1440, "height": 900})
        errors = []; page.on("pageerror", lambda e: errors.append(str(e)[:200]))
        page.on("console", lambda m: m.type == "error" and errors.append("console: " + m.text[:200]))
        browser_sign_in(page, "tester@example.com", settle=3000)
        print("Upload and view")
        page.goto(f"{APP}/dashboard/assets/{ASSET}/models", wait_until="load"); page.wait_for_timeout(4000)
        page.get_by_role("tab", name=re.compile("3D model")).click(); page.wait_for_timeout(2000)
        page.get_by_role("button", name=re.compile("Add 3D model")).first.click()
        page.set_input_files("app-model-3d input[type=file]", sys.argv[1])
        page.fill("app-model-3d input[name=title]", TITLE)
        page.get_by_role("button", name=re.compile("^Upload")).click()
        t0 = time.time()
        page.wait_for_timeout(1500)
        page.locator("app-model-3d .models button", has_text=TITLE).last.click()   # not another model of the asset
        page.wait_for_selector("dd-model-viewer", timeout=600000)
        page.wait_for_function("(() => { const v = document.querySelector('dd-model-viewer'); const s = v && v.getStats && v.getStats();"
                               " return s && s.loadProgress >= 1 && !s.downloading && s.triangles > 0; })()", timeout=180000)
        MODEL = one("select id from records where kind = 'models' and data->>'assetId' = %s and data->>'title' = %s order by data->'createdTime'->>'$time' desc", ASSET, TITLE)
        tiling = one("select data->'tiling' from records where kind = 'models' and id = %s", MODEL) or {}
        stats = page.evaluate("document.querySelector('dd-model-viewer').getStats()")
        check(f"uploaded, tiled and shown in {round(time.time() - t0, 1)} s ({tiling.get('status')}, {tiling.get('engine')}; {stats.get('triangles')} triangles)",
              MODEL and tiling.get("status") == "ready" and stats.get("triangles", 0) > 0)
        page.screenshot(path="/out/e2e-1-models.png")

        print("Baseline and Up")
        page.get_by_role("button", name="Make baseline").click(); page.wait_for_timeout(1500)
        check("made the turbine's baseline", one("select data->>'baselineModelId' from records where kind = 'assets' and id = %s", ASSET) == MODEL)
        page.evaluate("(() => { const s = document.querySelector('dd-model-viewer').shadowRoot.querySelector('[data-role=up]');"
                      " s.value = '+y'; s.dispatchEvent(new Event('change')); })()")
        page.wait_for_timeout(2500)
        page.reload(wait_until="load"); page.wait_for_timeout(4000)
        page.get_by_role("tab", name=re.compile("3D model")).click()
        page.wait_for_selector("dd-model-viewer", timeout=60000); page.wait_for_timeout(3000)
        up = page.evaluate("document.querySelector('dd-model-viewer').getAttribute('up')")
        check(f"Up kept after a reload ({up}; saved {one('select data->>%s from records where kind = %s and id = %s', 'upAxis', 'models', MODEL)})",
              up == "+y" and one("select data->>'upAxis' from records where kind = 'models' and id = %s", MODEL) == "+y")
        page.evaluate("(() => { const s = document.querySelector('dd-model-viewer').shadowRoot.querySelector('[data-role=up]');"
                      " s.value = '+z'; s.dispatchEvent(new Event('change')); })()")
        page.wait_for_timeout(2000)

        print("A tag placed on the model")
        page.goto(f"{APP}/dashboard/assets/{ASSET}/tags", wait_until="load"); page.wait_for_timeout(4000)
        page.get_by_role("tab", name="3D model").click()
        page.wait_for_selector("dd-model-viewer", timeout=60000)
        page.wait_for_function("(() => { const v = document.querySelector('dd-model-viewer'); const s = v && v.getStats && v.getStats();"
                               " return s && s.loadProgress >= 1 && s.triangles > 0; })()", timeout=180000)
        page.locator(".place-bar button", has_text="Point").click(); page.wait_for_timeout(800)
        # find a spot on the visible part of the model, then click it
        spot = page.evaluate("""(() => { const v = document.querySelector('dd-model-viewer'), r = v.getBoundingClientRect();
          for (let y = r.top + 80; y < Math.min(r.bottom, innerHeight) - 10; y += 12)
            for (let x = r.left + 10; x < r.right - 10; x += 12) if (v.pick({clientX: x, clientY: y})) return [x, y];
          return null; })()""")
        check(f"a spot on the model ({spot})", spot)
        page.mouse.click(*spot); page.wait_for_timeout(1500)
        page.screenshot(path="/out/e2e-2-placed.png")
        page.fill("#tag-name", TAG)
        page.locator("form.tag-form button[type=submit]").first.click(); page.wait_for_timeout(6000)
        placed = page.locator("dt:has-text(\"Placed on\") + dd").inner_text()
        markers = page.evaluate("document.querySelector('dd-model-viewer').shadowRoot.querySelectorAll('.marker').length")
        refs = one("select data->'refIds' from records where kind = 'asset_tags' and data->>'assetId' = %s and data->>'name' = %s", ASSET, TAG) or []
        labels = one("select data->'label' from records where kind = 'labels' and id = %s", f"models/{MODEL}/annotations/labels") or []
        check(f"placed on the 3D model, a marker shown ({placed}, {markers} marker(s); tag on {refs}, {len(labels)} label(s))",
              "3D model" in placed and markers >= 1 and MODEL in refs and any(l.get("title") == TAG and l.get("point3d") for l in labels))
        page.screenshot(path="/out/e2e-3-tag.png")
        check(f"no page errors ({errors[:3]})", not errors)
        b.close()
finally:
    remove_made()
    db.execute("update records set data = jsonb_set(data, '{baselineModelId}', %s::jsonb) where kind = 'assets' and id = %s",
               ("null" if baseline_before is None else f'"{baseline_before}"', ASSET))
    left = one("select count(*) from records where kind in ('models', 'asset_tags') and data->>'assetId' = %s and (data->>'title' = %s or data->>'name' = %s)", ASSET, TITLE, TAG)
    print(f"  (removed: {left} left)")

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if results and all(results) else "FAIL")
sys.exit(0 if results and all(results) else 1)
