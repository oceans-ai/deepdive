"""Review's tag history (frontend review/tag-timeline.component.ts; functions/src/api/links.ts), read only on the demo's
own solar block: a placed image's tag history starts at its most specific tag (a table, not its whole station), its
thumbnails load (their links signed as other files'), it folds to a line, remembered.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \\
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 requests 'psycopg[binary]==3.2.3' && python /smoke/tag_history_smoke.py"
"""
import sys
sys.path.insert(0, "/smoke")
import psycopg
from playwright.sync_api import sync_playwright
from stack import open_signed_in

DB = psycopg.connect("postgresql://deepdive:local-dev-password@localhost:5434/deepdive", autocommit=True)
SOLAR = "YRq4JAxD4UJEFHc6xMxV"
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}", flush=True)


eid, project, tag_ids = DB.execute("""select e.id, e.data->>'projectId', e.data->'tagIds' from records e where e.kind = 'evidence' and e.data->>'assetId' = %s
                                      and jsonb_array_length(coalesce(e.data->'tagIds', '[]'::jsonb)) > 2 limit 1""", (SOLAR,)).fetchone()
levels = {r[0]: (r[1] or {}).get("level") for r in DB.execute("select id, data->'plant' from records where kind = 'asset_tags' and id = any(%s)", (tag_ids,)).fetchall()}
with sync_playwright() as pw:
    b = pw.chromium.launch()
    ctx, page, errors = open_signed_in(b, "tester@example.com", "/dashboard", viewport={"width": 1500, "height": 1000})
    page.evaluate("localStorage.removeItem('deepdive.tagHistory')")
    page.goto(f"http://localhost:4200/dashboard/projects/{project}/review?item={eid}", wait_until="load")
    tl = page.locator("app-tag-timeline")
    tl.locator("[data-part=tag-picker]").wait_for(timeout=60000)
    page.wait_for_timeout(3000)
    chosen = tl.locator("[data-part=tag-picker] .tp__val").inner_text()
    name_level = {r[0]: (r[1] or {}).get("level") for r in DB.execute("select data->>'name', data->'plant' from records where kind = 'asset_tags' and id = any(%s)", (tag_ids,)).fetchall()}
    check(f"it starts at the image's most specific tag ({chosen}: a {name_level.get(chosen)}), not its station", name_level.get(chosen) in ("table", "module", "string"))
    imgs = tl.locator(".tl__items img")
    page.wait_for_timeout(2000)
    # those in view load (the strip loads the rest as it is scrolled); every one's link is signed, none a bare path
    import re as _re
    box = tl.locator(".tl__cols").bounding_box()
    info = []
    for k in range(imgs.count()):
        el = imgs.nth(k); r = el.bounding_box() or {"x": -1e9, "y": -1e9, "width": 0, "height": 0}
        src = el.get_attribute("src") or ""
        info.append({"inView": r["x"] + r["width"] > box["x"] and r["x"] < box["x"] + box["width"],
                     "ok": el.evaluate("e => e.complete && e.naturalWidth > 0"),
                     "signed": bool(_re.match(r"^https?://.+[?&](X-Amz-Signature|X-Amz-Credential|sig|token)=", src, _re.I)), "src": src[:70]})
    seen = [x for x in info if x["inView"]]
    check(f"its thumbnails load ({sum(x['ok'] for x in seen)} of the {len(seen)} in view; {sum(x['signed'] for x in info)} of {len(info)} links signed, e.g. {info[0]['src'] if info else ''})",
          seen and all(x["ok"] for x in seen) and all(x["signed"] for x in info))
    tl.locator("[data-act=tag-history-fold]").click(); page.wait_for_timeout(300)
    summ = tl.locator("[data-part=tag-history-summary]")
    check(f"folded to a line ({summ.inner_text()!r})", summ.count() == 1 and "inspection" in summ.inner_text() and tl.locator(".tl__cols").count() == 0)
    page.reload(wait_until="load"); tl.locator("[data-act=tag-history-fold]").wait_for(timeout=60000); page.wait_for_timeout(1500)
    check("remembered", tl.locator(".tl__cols").count() == 0)
    tl.locator("[data-act=tag-history-fold]").click(); page.wait_for_timeout(1500)
    page.screenshot(path="/out/tag-history.png")
    check(f"no page errors ({errors})", not errors)
    page.evaluate("localStorage.removeItem('deepdive.tagHistory')")
    b.close()

print(f"{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if results and all(results) else "FAIL")
sys.exit(0 if all(results) else 1)
