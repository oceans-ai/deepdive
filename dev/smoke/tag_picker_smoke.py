"""The tag picker (frontend/src/app/shared/tag-picker.component.ts) in a sensor's "At", on the demo's own trees, read only
(nothing saved): a solar block's 1,230 plant tags and a turbine's profile tags:

  - opened: the tree folded to its top levels, each branch with how many tags it holds; a branch opened and folded;
  - a search over every tag: what matches shown with the way to it opened and the match marked; how many matched;
  - Enter picks the first match; the choice shown with the way to it; "The asset as a whole" clears it;
  - Esc and a click outside close it.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \\
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 requests 'psycopg[binary]==3.2.3' && python /smoke/tag_picker_smoke.py"
"""
import sys
sys.path.insert(0, "/smoke")
import psycopg
from playwright.sync_api import sync_playwright
from stack import open_signed_in

DB = psycopg.connect("postgresql://deepdive:local-dev-password@localhost:5434/deepdive", autocommit=True)
APP = "http://localhost:4200"
SOLAR, WT = "YRq4JAxD4UJEFHc6xMxV", "northwind-wt03"
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}", flush=True)


tags = {r[0]: {**r[1], "id": r[0]} for r in DB.execute("select id, data from records where kind = 'asset_tags' and data->>'assetId' = %s", (SOLAR,)).fetchall()}
roots = [t for t in tags.values() if not t.get("parentId") or t["parentId"] not in tags]
module = next(t for t in tags.values() if "-M" in t["name"] and t.get("parentId") in tags)
parent = tags[module["parentId"]]


def open_form(page, asset):
    page.goto(f"{APP}/dashboard/assets/{asset}/details#sensors", wait_until="load")
    page.locator("[data-part=sensors-setup] [data-act=add-sensor]").wait_for(timeout=60000)
    page.locator("[data-part=sensors-setup] [data-act=add-sensor]").click()
    page.locator("[data-part=tag-picker]").wait_for(timeout=20000)
    page.wait_for_timeout(800)


with sync_playwright() as pw:
    b = pw.chromium.launch()
    ctx, page, errors = open_signed_in(b, "tester@example.com", "/dashboard", viewport={"width": 1400, "height": 1100})
    print("A solar block's 1,230 tags")
    open_form(page, SOLAR)
    btn = page.locator("[data-part=tag-picker]")
    check(f"the choice starts as the asset as a whole ({btn.inner_text()!r})", "The asset as a whole" in btn.inner_text())
    btn.click()
    rows = page.locator(".tp__list .tp__row[data-tag]:not([data-tag=''])")
    rows.first.wait_for(timeout=10000)
    check(f"opened: folded to its top levels ({rows.count()} rows for {len(roots)} top tags of {len(tags)})", rows.count() == len(roots))
    first = rows.first
    n_before = rows.count()
    first.locator(".tp__fold").click(); page.wait_for_timeout(200)
    opened = rows.count()
    first.locator(".tp__fold").click(); page.wait_for_timeout(200)
    check(f"a branch opened and folded ({n_before} → {opened} → {rows.count()}), with how many it holds ({first.locator('.tp__n').inner_text()})",
          opened > n_before and rows.count() == n_before and int(first.locator(".tp__n").inner_text()) > 0)
    search = page.locator("[data-field=tag-search]")
    search.fill(module["name"]); page.wait_for_timeout(300)
    page.locator(".tp__panel").scroll_into_view_if_needed(); page.screenshot(path="/out/tag-picker-solar.png")
    hit = page.locator(f".tp__list [data-tag='{module['id']}']")
    check(f"a search: {module['name']} found, the way to it opened ({parent['name']} shown), the match marked",
          hit.count() == 1 and page.locator(f".tp__list [data-tag='{parent['id']}']").count() == 1 and hit.locator("mark").count() == 1)
    search.fill("PDT2"); page.wait_for_timeout(300)
    note = page.locator(".tp__note").inner_text()
    want = sum(1 for t in tags.values() if "pdt2" in t["name"].lower() or "pdt2" in str(t.get("code", "")).lower())
    check(f"how many matched said ({note!r}; {want} tags have PDT2)", (f"{want} matches" in note) or (f"of {want} matches" in note))
    search.fill(module["name"]); page.wait_for_timeout(300)
    search.press("Enter"); page.wait_for_timeout(300)
    check(f"Enter picks the first match, shown with the way to it ({btn.inner_text()!r})", module["name"] in btn.inner_text() and parent["name"] in btn.inner_text())
    btn.click(); page.locator(".tp__row.none").click(); page.wait_for_timeout(200)
    check("\"The asset as a whole\" clears it", "The asset as a whole" in btn.inner_text())
    btn.click(); search.press("Escape"); page.wait_for_timeout(200)
    esc = page.locator(".tp__panel").count() == 0
    btn.click(); page.mouse.click(5, 5); page.wait_for_timeout(200)
    check("Esc and a click outside close it", esc and page.locator(".tp__panel").count() == 0)

    print("A turbine's profile tags")
    open_form(page, WT)
    btn = page.locator("[data-part=tag-picker]")
    btn.click(); page.locator("[data-field=tag-search]").fill("blade a"); page.wait_for_timeout(300)
    page.locator("[data-field=tag-search]").press("Enter"); page.wait_for_timeout(300)
    check(f"Blade A picked, under the rotor ({btn.inner_text()!r})", "Blade A" in btn.inner_text() and "Rotor" in btn.inner_text())
    check(f"no page errors ({errors})", not errors)
    b.close()

print(f"{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if results and all(results) else "FAIL")
sys.exit(0 if all(results) else 1)
