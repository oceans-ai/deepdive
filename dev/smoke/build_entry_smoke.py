"""Where a 3D model build starts (photogrammetry): the cube on a data set's row in Review, and Build from photos in
Models & drawings opening that form in Review. Public sample photos (OpenDroneMap's Brighton beach, BSD-2-Clause)
as made-up records; nothing is built.

  - Review: the cube on a visual data set with enough photos; none on an X-ray one or one of 3 photos; it opens the
    Build form; the menu item too;
  - Models & drawings: Build from photos asks for the inspection and data set, then Review opens with that data
    set's Build form.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \\
      -v $HOME/bakeoff-data/photogrammetry/drone_dataset_brighton_beach/drone_dataset_brighton_beach-master/images:/samples:ro \\
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 requests boto3 'psycopg[binary]==3.2.3' && python /smoke/build_entry_smoke.py"
"""
import json, os, sys, time
sys.path.insert(0, "/smoke")
import psycopg
from playwright.sync_api import sync_playwright
from stack import PEOPLE, open_signed_in, s3_delete_prefix, s3_put

PG = "postgresql://deepdive:local-dev-password@localhost:5434/deepdive"
RUN = f"be{int(time.time()) % 100000}"
A = PEOPLE["tester@example.com"]
ASSET, P = f"{RUN}-mast", f"{RUN}-p1"
SET, XRAY, FEW = (f"projects/{P}/folders/{RUN}-{k}" for k in ("set", "xray", "few"))
APP = "http://localhost:4200"
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}", flush=True)


db = psycopg.connect(PG, autocommit=True)
put = lambda kind, id, data: db.execute("insert into records (kind, id, data) values (%s, %s, %s) on conflict (kind, id) do update set data = excluded.data",
                                        (kind, id, json.dumps(data)))


def wait(cond, secs, step=0.5):
    end = time.time() + secs
    while time.time() < end:
        try:
            if cond(): return True
        except Exception:
            pass
        time.sleep(step)
    return False


try:
    put("assets", ASSET, {"assetName": f"Made-up mast {RUN}", "domain": "example.com", "ownerOrg": "example.com", "siteId": "demo-site-1",
                          "assetClass": "wind-turbine", "users": [A], "createdBy": A, "deleted": False})
    put("projects", P, {"name": f"Made-up survey {RUN}", "domain": "example.com", "ownerOrg": "example.com", "assetId": ASSET, "inspectionDate": "2026-11-16",
                        "deleted": False, "methods": ["visual"], "projectType": "visual", "people": {A: {"role": "owner", "readonly": False}}})
    for path, name, typ in ((SET, "Brighton flight", "rgb"), (XRAY, "X-ray plates", "xray"), (FEW, "Three photos", "rgb")):
        put("datasets", path, {"projectId": P, "name": name, "dataType": typ})
    photos = sorted(f for f in os.listdir("/samples") if f.lower().endswith(".jpg"))[:6]
    for i, f in enumerate(photos):
        key = f"images/projects/{RUN}/{f}"
        s3_put(key, open(f"/samples/{f}", "rb").read(), "image/jpeg")
        for path, n in ((SET, 6), (XRAY, 6), (FEW, 3)):
            if i < n:
                put("images", f"{RUN}-{path[-3:]}{i}", {"projectId": P, "assetId": ASSET, "domain": "example.com", "folderPath": path, "fileUrl": key,
                                                        "fileName": f, "type": "image/jpeg", "deleted": False})
    with sync_playwright() as p:
        b = p.chromium.launch()
        ctx, page, errors = open_signed_in(b, "tester@example.com", wait_ms=2000, viewport={"width": 1440, "height": 1000})
        print("Review")
        page.goto(f"{APP}/dashboard/projects/{P}/review", wait_until="load")
        cube = page.locator("[data-act=build-icon]")
        wait(lambda: cube.count() >= 1, 40)
        page.wait_for_timeout(1500)
        labels = [cube.nth(i).get_attribute("aria-label") for i in range(cube.count())]
        check(f"the cube on the visual data set only: {labels}", labels == ["Build a 3D model from Brighton flight"])
        cube.first.click()
        form = page.locator("[data-part=build-form]")
        check("it opens the Build form", wait(lambda: form.count() == 1 and "from 6 photos" in form.inner_text(), 10))
        page.screenshot(path="/out/build-icon.png")
        print("Models & drawings")
        page.goto(f"{APP}/dashboard/assets/{ASSET}/models", wait_until="load")
        three = page.locator("button", has_text="3D model").first
        wait(lambda: three.count() == 1, 30)
        three.click()
        btn = page.locator("[data-act=build-from-photos]")
        if not wait(lambda: btn.count() == 1, 15):
            btn = page.locator("button", has_text="Build from photos")
        check("Build from photos offered", wait(lambda: btn.count() >= 1, 15))
        btn.first.click()
        sets = page.locator("[data-part=build-from-set] option")
        check(f"the inspection's photo data sets offered", wait(lambda: sets.count() >= 2, 15)
              and not any("X-ray" in sets.nth(i).inner_text() for i in range(sets.count())))
        page.locator("[data-part=build-from-set]").select_option(label="Brighton flight")
        page.locator("[data-part=build-from] button", has_text="Continue").click()
        form = page.locator("[data-part=build-form]")
        check(f"Review opens with that data set's Build form ({page.url.split('?')[-1][:60]})",
              wait(lambda: "/review" in page.url and form.count() == 1 and "from 6 photos" in form.inner_text(), 40))
        page.screenshot(path="/out/build-from-photos.png")
        check(f"no page errors ({errors[:2]})", not errors)
        b.close()
finally:
    s3_delete_prefix(f"images/projects/{RUN}/")
    db.execute("delete from records where kind = 'images' and id like %s", (f"{RUN}-%",))
    db.execute("delete from records where kind = 'datasets' and id like %s", (f"projects/{P}/%",))
    db.execute("delete from records where kind in ('projects', 'assets') and id like %s", (f"{RUN}-%",))

print(f"\n{sum(results)}/{len(results)} checks passed")
sys.exit(0 if all(results) else 1)
