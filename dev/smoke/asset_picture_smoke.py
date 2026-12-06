"""An asset's picture chosen on its details page: uploaded (through the platform API's upload link,
functions/src/api/filelinks.ts) and shown at once. Not saved, so the demo asset
is left as it is. A made-up picture.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v /tmp:/out \
      mcr.microsoft.com/playwright/python:v1.49.0-noble \
      bash -c "pip install -q playwright==1.49.0 pillow && python /smoke/asset_picture_smoke.py"
"""
import os, re, sys, tempfile
from PIL import Image
from playwright.sync_api import sync_playwright
from stack import browser_sign_in
APP = "http://localhost:4200"; ASSET = "demo-turbine-b07"
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}")


tmp = tempfile.mkdtemp()
pic = os.path.join(tmp, "picture.jpg")
Image.new("RGB", (320, 200), (40, 90, 160)).save(pic, "JPEG")
with sync_playwright() as p:
    b = p.chromium.launch()
    page = b.new_page(viewport={"width": 1440, "height": 900})
    errors = []; page.on("pageerror", lambda e: errors.append(str(e)[:200]))
    browser_sign_in(page, "tester@example.com", settle=2000)
    page.goto(f"{APP}/dashboard/assets/{ASSET}/details", wait_until="load"); page.wait_for_timeout(4000)
    page.locator("#asset-picture").set_input_files(pic)
    page.wait_for_function("(() => { const i = [...document.querySelectorAll('img')].find(x => x.naturalWidth === 320); return !!i; })()", timeout=30000)
    src = page.evaluate("[...document.querySelectorAll('img')].find(x => x.naturalWidth === 320).src")
    check(f"uploaded and shown at once ({src[:60]}…)", src.startswith("http"))
    page.screenshot(path="/out/asset-picture.png")
    check("no page errors", not errors)
    b.close()
print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
sys.exit(0 if all(results) else 1)
