"""A reference drawing added on the asset's Models page going through the platform API (functions/src/api/drawings.ts):
a made-up PNG uploaded in the drawing viewer is stored and recorded, and shows in the list. Removed afterwards.

On the new stack (Keycloak sign-in, the API on Postgres, files in S3). Needs the demo data. Signs in as
tester@example.com. Screenshots to /out.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 requests boto3 'psycopg[binary]==3.2.3' && python /smoke/drawing_ui_smoke.py"
"""
import base64, re, time
from playwright.sync_api import sync_playwright
from stack import APP, PROJECT, Records, api, browser_sign_in, sign_in

db = Records()
RUN = f"drw{int(time.time()) % 100000}"
NAME = f"{RUN}-plan.png"
# a made-up 8x8 grey PNG
PNG = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAAAAADhZOFXAAAAEklEQVR4nGNoaGj4D8MMuDkAQ0MP8YW9qIUAAAAASUVORK5CYII=")
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}")


def ours():
    return [dict(id=i, **d) for i, d in db.where("technical-drawing", "fileName", NAME)]


def wait_for(fn, seconds=20):
    end = time.time() + seconds
    while time.time() < end:
        v = fn()
        if v:
            return v
        time.sleep(0.5)
    return fn()


ASSET = db.get("projects", PROJECT)["assetId"]
token = sign_in("tester@example.com")

with sync_playwright() as p:
    b = p.chromium.launch()
    page = b.new_page(viewport={"width": 1440, "height": 1000})
    errors = []; page.on("pageerror", lambda e: errors.append(str(e)[:200]))
    try:
        browser_sign_in(page, "tester@example.com")

        print("Add a drawing")
        page.goto(f"{APP}/dashboard/assets/{ASSET}/models", wait_until="load"); page.wait_for_timeout(6000)
        # the page opens on the asset's main view (the demo turbine's is its 3D model): its 2D drawings first
        if page.locator("[data-view='2d']").count():
            page.locator("[data-view='2d']").first.click(); page.wait_for_timeout(2000)
        page.locator("#tech_image").first.set_input_files(files=[{"name": NAME, "mimeType": "image/png", "buffer": PNG}])
        made = wait_for(ours, 30)
        d = made[0] if made else {}
        url = d.get("fileUrl") or ""
        check(f"stored and recorded ({url[:60]})", bool(made) and d.get("assetId") == ASSET and "technical-drawing" in url)
        page.wait_for_timeout(3000)
        page.screenshot(path="/out/drawing_1_added.png")
        if page.get_by_text(NAME).count() == 0:          # the drawings are listed in the panel on the right
            page.locator("[class*=menu] mat-icon", has_text="arrow_left").last.click(); page.wait_for_timeout(1500)
        page.screenshot(path="/out/drawing_2_listed.png")
        check("listed on the page", wait_for(lambda: page.get_by_text(NAME).count() > 0, 15))
        check(f"no page errors ({errors[:2]})", not errors)
    except Exception:
        page.screenshot(path="/out/drawing_failed.png", full_page=True)
        raise
    finally:
        b.close()
        for x in ours():
            if api(token, "DELETE", f"/asset-items/drawing/{x['id']}")[0] >= 300:
                db.delete("technical-drawing", x["id"])

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
