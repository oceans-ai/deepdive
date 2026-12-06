"""An image placed on a solar plant's layout is at the plant's tags it shows (functions/src/jobs/plantmodules.ts
imagePlantTags; jobs/evidence.ts), read only on the demo's own solar block:

  - its evidence's tags: the station and the tables (strings, trackers, junction boxes where the structure has them)
    its frame covers;
  - consistent with its findings: each finding's table and station are among its image's;
  - Review's details panel lists them (not "Not at any tag yet").

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \\
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 requests 'psycopg[binary]==3.2.3' && python /smoke/image_plant_tags_smoke.py"
"""
import sys
sys.path.insert(0, "/smoke")
import psycopg
from playwright.sync_api import sync_playwright
from stack import open_signed_in

DB = psycopg.connect("postgresql://deepdive:local-dev-password@localhost:5434/deepdive", autocommit=True)
APP = "http://localhost:4200"
SOLAR = "YRq4JAxD4UJEFHc6xMxV"
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}", flush=True)


tags = {r[0]: r[1] for r in DB.execute("select id, data from records where kind = 'asset_tags' and data->>'assetId' = %s", (SOLAR,)).fetchall()}
level = lambda t: (tags.get(t, {}).get("plant") or {}).get("level")
ev = DB.execute("""select e.id, e.data, i.data->>'projectId' from records e join records i on i.kind = 'images' and 'images_' || i.id = e.id
                   where e.kind = 'evidence' and e.data->>'assetId' = %s and i.data ? 'layout' and coalesce((i.data->'layout'->>'modules')::int, 0) > 0
                   and coalesce((i.data->>'deleted')::boolean, false) = false""", (SOLAR,)).fetchall()
tagged = [e for e in ev if e[1].get("tagIds")]
check(f"placed images with panels in view are at plant tags ({len(tagged)} of {len(ev)})", ev and len(tagged) == len(ev))
lv = {level(t) for e in tagged for t in e[1]["tagIds"]}
check(f"at stations and tables ({sorted(x for x in lv if x)})", {"station", "table"} <= lv)
bad, n = [], 0
for eid, e, _ in tagged:
    for (f,) in DB.execute("select data from records where kind = 'findings' and data->>'evidenceId' = %s and coalesce((data->>'deleted')::boolean, false) = false", (eid,)).fetchall():
        for t in f.get("assetTagIds") or []:
            if level(t) in ("table", "station"):
                n += 1
                if t not in e["tagIds"]:
                    bad.append((eid, tags[t]["name"]))
check(f"each finding's table and station among its image's ({n} checked, {len(bad)} not: {bad[:3]})", n > 0 and not bad)
eid, e, project = max(tagged, key=lambda x: len(x[1]["tagIds"]))
names = [tags[t]["name"] for t in e["tagIds"] if t in tags]
with sync_playwright() as pw:
    b = pw.chromium.launch()
    ctx, page, errors = open_signed_in(b, "tester@example.com", f"/dashboard/projects/{project}/review?item={eid}", viewport={"width": 1500, "height": 1100})
    panel = page.locator(".item app-evidence-panel")
    panel.locator("h3", has_text="Tags").wait_for(timeout=60000)
    page.wait_for_timeout(1500)
    chips = panel.locator(".ev__chips .chip").all_inner_texts()
    check(f"Review: the details panel lists them ({len(chips)} chips, e.g. {chips[:3]})",
          "Not at any tag yet" not in panel.inner_text() and len(chips) == len(names) and all(any(nm in c for c in chips) for nm in names))
    page.screenshot(path="/out/image-plant-tags.png")
    check(f"no page errors ({errors})", not errors)
    b.close()

print(f"{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if results and all(results) else "FAIL")
sys.exit(0 if all(results) else 1)
