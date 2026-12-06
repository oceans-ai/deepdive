"""Review's image viewer while switching images (review/image-viewer.component.ts load): on the demo solar inspection,
clicking from image to image (and side by side, its second pane) shows each image without "The image could not be
loaded." (an image's record still on its way gave the viewer no source for a moment, and that empty load's failure
used to arrive after the real image); an image whose file is really missing still says so.

Changes nothing (a made-up image record is added and removed).

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 requests 'psycopg[binary]==3.2.3' && python /smoke/review_image_load_smoke.py"
"""
import json, sys, time
sys.path.insert(0, "/smoke")
import psycopg
from playwright.sync_api import sync_playwright
from stack import open_signed_in

APP = "http://localhost:4200"
RUN = f"il{int(time.time()) % 100000}"
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}")


db = psycopg.connect("postgresql://deepdive:local-dev-password@localhost:5434/deepdive", autocommit=True)
pid = db.execute("select id from records where kind = 'projects' and data->>'domain' = 'example.com' and data->'profile'->>'key' = 'solar-pv-block' "
                 "and coalesce(data->>'deleted', 'false') <> 'true' limit 1").fetchone()[0]
MSG = "text=The image could not be loaded."

try:
    with sync_playwright() as p:
        b = p.chromium.launch()
        ctx, page, errors = open_signed_in(b, "tester@example.com", wait_ms=2500, viewport={"width": 1600, "height": 1000})
        try:
            for view in ("thermal", "side"):
                page.evaluate(f"localStorage.setItem('review.captureView', '{view}')")
                page.goto(f"{APP}/dashboard/projects/{pid}/review", wait_until="load")
                page.wait_for_selector("app-review-navigator button.nav__open", timeout=60000); page.wait_for_timeout(3000)
                items = page.locator("app-review-navigator button.nav__open").all()[:8]
                shown = []
                for it in items:
                    it.click(); page.wait_for_timeout(2500)
                    shown.append(page.locator(MSG).count())
                check(f"{view}: {len(items)} images opened one after another, none says it couldn't be loaded ({shown})", len(items) >= 4 and not any(shown))
            # an image whose file is really missing
            src = db.execute("select id, data from records where kind = 'images' and data->>'projectId' = %s and coalesce(data->>'deleted', 'false') <> 'true' limit 1", (pid,)).fetchone()
            put = lambda kind, id, data: db.execute("insert into records (kind, id, data) values (%s, %s, %s) on conflict (kind, id) do update set data = excluded.data", (kind, id, json.dumps(data)))
            put("images", f"{RUN}-gone", {**src[1], "fileName": f"{RUN}-gone.jpg", "mediumFileUrl": f"images/{RUN}/missing.jpg", "fileUrl": f"images/{RUN}/missing.jpg"})
            ev = db.execute("select data from records where kind = 'evidence' and id = %s", (f"images_{src[0]}",)).fetchone()
            put("evidence", f"images_{RUN}-gone", {**(ev[0] if ev else {"projectId": pid, "kind": "image", "folderPath": src[1].get("folderPath")}),
                                                   "fileName": f"{RUN}-gone.jpg", "source": {"collection": "images", "id": f"{RUN}-gone"}})
            time.sleep(2)
            page.evaluate("localStorage.setItem('review.captureView', 'thermal')")
            page.goto(f"{APP}/dashboard/projects/{pid}/review?item=images_{RUN}-gone", wait_until="load")
            ok = False
            for _ in range(20):
                page.wait_for_timeout(1000)
                if page.locator(MSG).count(): ok = True; break
            check("an image whose file is missing still says so", ok)
            check(f"no page errors ({errors[:2]})", not errors)
        finally:
            ctx.close(); b.close()
finally:
    db.execute("delete from records where id like %s or id like %s", (f"{RUN}%", f"images_{RUN}%"))

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
