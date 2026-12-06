"""Background work (services/tasks.service.ts, the top bar's app-background-tasks): long work carries on while
people move around, the top bar shows it, and a pop-up says when it is done.

- uploading made-up images in Review, then leaving for home: the indicator spins with a count, the pop-up arrives
  when the upload finishes, and the panel's Open goes back to the inspection;
- uploading a made-up plant layout DXF and leaving at once: reading it runs on the server, the pop-up says it is
  ready to check;
- server work picked up again after a reload (followed through its record);
- an upload stopped by a reload is reported as stopped.

On the new stack (Keycloak sign-in, the API on Postgres, uploads to S3 through signed links, the plant-layout
service on the S3 store). Signs in as tester@example.com; removes everything it makes.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v "$PWD/services/plant-layout/tests:/plant:ro" \\
      -v $HOME/bakeoff-data/shots/api:/out mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q \\
      playwright==1.49.0 ezdxf==1.3.4 requests boto3 'psycopg[binary]==3.2.3' && python /smoke/background_tasks_smoke.py"
"""
import json, os, re, struct, sys, time, zlib

sys.path.insert(0, "/plant")
from make_plant import make  # noqa: E402
from playwright.sync_api import sync_playwright  # noqa: E402
from stack import APP, PEOPLE, Records, now as stamp, open_signed_in, put_at, remove_inspection, s3_delete, s3_delete_prefix  # noqa: E402

ORG = "example.com"; PROJECT = "e2e-bg-insp"; SOLAR = "e2e-bg-solar"; HELD = "e2e-bg-held"
db = Records()
results = []


def check(what, ok):
    results.append(bool(ok))
    print(("  PASS  " if ok else "  FAIL  ") + what)


def put(path, data):
    put_at(db, path, data)


def png(path, w=1400, h=900, seed=1):
    """A made-up noisy PNG (large enough that uploading takes a moment)."""
    rows = b"".join(b"\x00" + os.urandom(w * 3) for _ in range(h))
    def chunk(t, d): return struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d) & 0xffffffff)
    with open(path, "wb") as f:
        f.write(b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0)) + chunk(b"IDAT", zlib.compress(rows, 1)) + chunk(b"IEND", b""))


def spa_go(page, path):
    """Move within the app as a link would (no reload: work running in the tab carries on)."""
    page.evaluate("p => { history.pushState({}, '', p); dispatchEvent(new PopStateEvent('popstate', { state: {} })); }", path)
    page.wait_for_timeout(1500)


def toast_with(page, text, seconds):
    """Wait for a pop-up containing the text (Playwright's own waiting, so the page keeps updating)."""
    try:
        page.locator(".toast-container .ngx-toastr", has_text=text).first.wait_for(timeout=seconds * 1000)
        return True
    except Exception:
        return False


owner = PEOPLE["tester@example.com"]
demo = db.get("assets", "demo-turbine-b07") or {}
now = stamp()
put(f"projects/{PROJECT}", {"name": "Background work (e2e)", "assetId": "demo-turbine-b07", "domain": ORG, "projectType": "visual", "inspectionDate": "2026-06-01",
                            "createdBy": owner, "deleted": False, "people": {owner: {"role": "owner", "readonly": False}}})
put(f"assets/{SOLAR}", {"assetName": "Solar block (bg e2e)", "assetClass": "solar-block", "assetType": "solar", "domain": ORG, "companyId": demo.get("companyId"),
                        "siteId": demo.get("siteId"), "createdBy": owner, "users": [owner], "deleted": False, "createdTime": now})
os.makedirs("/tmp/bg", exist_ok=True)
N = 8
for i in range(N):
    png(f"/tmp/bg/e2e-bg-{i}.png", 1400, 900)
make("/tmp/bg/plant.dxf")

with sync_playwright() as p:
    b = p.chromium.launch()
    ctx, page, errors = open_signed_in(b, "tester@example.com", viewport={"width": 1400, "height": 950}, wait_ms=3000, accept_dialogs=False)
    dialogs = []; page.on("dialog", lambda d: (dialogs.append(d.type), d.accept()))
    try:
        page.evaluate(f"() => localStorage.removeItem('deepdive.tasks.{owner}')")
        bt = page.locator("app-background-tasks .bt")

        print("An upload carries on elsewhere")
        # a slow connection (2 MB/s up), so the upload is still running when the test moves on, without big files
        cdp = page.context.new_cdp_session(page)
        cdp.send("Network.enable")
        cdp.send("Network.emulateNetworkConditions", {"offline": False, "latency": 20, "downloadThroughput": -1, "uploadThroughput": 2 * 1024 * 1024})
        page.goto(f"{APP}/dashboard/projects/{PROJECT}/review", wait_until="load")
        page.locator("app-review-navigator input[type=file]").wait_for(state="attached", timeout=30000)
        page.locator("app-review-navigator input[type=file]").set_input_files([f"/tmp/bg/e2e-bg-{i}.png" for i in range(N)])
        page.locator("app-background-tasks .bt.busy").wait_for(timeout=10000)
        check("the top bar shows it running, with a count", bt.locator(".count").inner_text() == "1")
        check("Review says it carries on in the background", "carries on in the background" in page.locator("app-review-navigator .nav__progress").inner_text())
        spa_go(page, "/dashboard")
        check("still running after leaving the page", "/projects/" not in page.url and bt.locator(".count").count() == 1)
        bt.click()
        panel = page.locator(".bt-panel")
        check("the panel lists it with its progress", f"Uploading {N} files to Upload" in panel.inner_text() and "Keep this tab open" in panel.inner_text())
        page.locator(".cdk-overlay-backdrop").last.click()
        page.screenshot(path="/out/bg-1-running.png")
        check("a pop-up when it is done", toast_with(page, f"{N} uploaded to Upload", 300))
        page.screenshot(path="/out/bg-2-done.png")
        check("the indicator stops spinning", page.locator("app-background-tasks .bt.busy").count() == 0 and bt.count() == 1)
        bt.click()
        page.locator(".bt-panel .task", has_text=f"{N} uploaded to Upload").locator("button", has_text="Open").first.click()
        try:
            page.wait_for_url(re.compile(f".*/projects/{PROJECT}/review.*"), timeout=15000); opened = True
        except Exception:
            opened = False
        check("Open goes back to the inspection", opened)
        cdp.send("Network.emulateNetworkConditions", {"offline": False, "latency": 0, "downloadThroughput": -1, "uploadThroughput": -1})

        print("Reading a DXF on the server")
        spa_go(page, f"/dashboard/assets/{SOLAR}/models")
        page.locator("app-plant-layout input[type=file]").wait_for(state="attached", timeout=30000)
        page.locator("app-plant-layout input[type=file]").set_input_files("/tmp/bg/plant.dxf")
        page.wait_for_timeout(300)
        spa_go(page, "/dashboard")
        check("a pop-up when it is ready to check", toast_with(page, "Ready to check: 864 modules in 36 rows", 120))

        print("After a reload")
        # server work in progress: a layout being read, followed through its record
        put(f"plant_layouts/{HELD}", {"assetId": SOLAR, "status": "analysing", "createdBy": owner, "fileName": "held.dxf", "createdAt": now})
        held = {"id": "held-1", "title": "Plant layout: held.dxf", "status": "running", "progress": None, "inBrowser": False, "startedAt": int(time.time() * 1000),
                "follow": {"kind": "plant-layout", "path": f"plant_layouts/{HELD}", "since": int(time.time() * 1000)}, "link": ["/dashboard/assets", SOLAR, "models"]}
        stopped = {"id": "up-1", "title": "Uploading 9 files to Flight B", "status": "running", "progress": 40, "inBrowser": True, "startedAt": int(time.time() * 1000)}
        page.evaluate("([k, v]) => localStorage.setItem(k, v)", [f"deepdive.tasks.{owner}", json.dumps([held, stopped])])
        page.reload(wait_until="load")
        check("an upload stopped by the reload is reported", toast_with(page, "Uploading 9 files to Flight B", 30))
        page.locator("app-background-tasks .bt.busy").wait_for(timeout=20000)
        bt.click()
        check("server work is followed again", "Reading the drawing" in page.locator(".bt-panel").inner_text())
        page.locator(".cdk-overlay-backdrop").last.click()
        put(f"plant_layouts/{HELD}", {"assetId": SOLAR, "status": "review", "createdBy": owner, "fileName": "held.dxf", "createdAt": now,
                                      "analysis": {"summary": {"modules": 120, "rows": 5}}})
        check("and its pop-up arrives when the record says it is done", toast_with(page, "Ready to check: 120 modules in 5 rows", 30))
        check("no errors", not errors)
    except Exception:
        page.screenshot(path="/out/bg-failed.png", full_page=True)
        raise
    finally:
        print("errors:", errors[:5])
        b.close()
        time.sleep(3)     # (the jobs' last writes)
        for _, f in db.where("images", "projectId", PROJECT):
            for key in ("fileUrl", "mediumFileUrl", "thumbFileUrl", "rawFileUrl"):
                if f.get(key) and not str(f[key]).startswith("http"):
                    s3_delete(f[key])
        remove_inspection(db, PROJECT)
        for lid in db.ids("plant_layouts", "assetId", SOLAR):
            s3_delete_prefix(f"plant-layouts/{lid}/")
            db.delete("plant_layouts", lid)
        db.delete("assets", SOLAR)

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if results and all(results) else "FAIL")
