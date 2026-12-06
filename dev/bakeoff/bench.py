"""Browser side of the 3D bake-off: how each tileset (or GLB) loads in <dd-model-viewer>.

For each source it records time to first visible content, time until the fitted view has finished loading,
data downloaded, triangles drawn, tile memory and JavaScript heap; then zooms in close and records what the
extra detail cost. Screenshots of both views are saved for a visual check (they stay local).

    # serve the bake-off folder (with viewer3d/ and bench.html in it) on 127.0.0.1:8099, then:
    docker run --rm --network host --ipc=host -v "$PWD/dev/bakeoff:/b:ro" -v <out>:/out \
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 && python /b/bench.py name=url ..."
"""
import json
import sys
import time
from playwright.sync_api import sync_playwright

BASE = "http://127.0.0.1:8099/bench.html"
SETTLE_TIMEOUT = 240


def settle(page, started):
    """Wait until nothing is loading for a moment; return seconds since `started`."""
    quiet = 0
    while time.time() - started < SETTLE_TIMEOUT:
        s = page.evaluate("viewer.getStats()")
        busy = s["format"] != "glb" and (s["downloading"] or s["loadProgress"] < 1)
        quiet = 0 if busy else quiet + 1
        if quiet >= 6:      # 3 s with nothing loading
            return max(0.0, round(time.time() - started - 3, 1))
        page.wait_for_timeout(500)
    return None


def run(page, name, url):
    started = time.time()
    page.goto(f"{BASE}?src={url}", wait_until="load")
    page.wait_for_function("window.bench.loaded || window.bench.error", timeout=SETTLE_TIMEOUT * 1000)
    err = page.evaluate("window.bench.error")
    if err:
        return {"source": name, "error": err}
    fit_done = settle(page, started)
    fit = page.evaluate("viewer.getStats()")
    page.screenshot(path=f"/out/{name}-fit.png")
    # zoom in: move the camera 85% of the way to the model centre
    zoom_started = time.time()
    page.evaluate("""() => { const v = viewer, c = v.controls.target, p = v.camera.position;
                     p.lerp(c, 0.85); v.controls.update(); v.needsRender = true; }""")
    zoom_done = settle(page, zoom_started)
    close = page.evaluate("viewer.getStats()")
    page.screenshot(path=f"/out/{name}-close.png")
    return {
        "source": name,
        "firstViewS": round(fit["firstRenderMs"] / 1000, 2) if fit["firstRenderMs"] is not None else None,
        "fitSettledS": fit_done, "fitDownloadedMB": fit["downloadedMB"], "fitTriangles": fit["triangles"],
        "fitTileMemoryMB": fit["cacheMB"], "fitHeapMB": fit["jsHeapMB"],
        "closeSettledS": zoom_done, "closeExtraMB": round(close["downloadedMB"] - fit["downloadedMB"], 1),
        "closeTriangles": close["triangles"], "closeTileMemoryMB": close["cacheMB"], "closeHeapMB": close["jsHeapMB"],
    }


def main():
    results = []
    with sync_playwright() as p:
        browser = p.chromium.launch(args=["--enable-precise-memory-info", "--use-gl=angle", "--use-angle=swiftshader"])
        for arg in sys.argv[1:]:
            name, url = arg.split("=", 1)
            page = browser.new_page(viewport={"width": 1440, "height": 900})
            try:
                results.append(run(page, name, url))
            except Exception as e:   # one failing source shouldn't stop the others
                results.append({"source": name, "error": str(e)[:200]})
            page.close()
            print(json.dumps(results[-1]), flush=True)
    json.dump(results, open("/out/bench-results.json", "w"), indent=1)


if __name__ == "__main__":
    main()
