"""UT and images by tag (decided 2026-12-01; workspace/tag-thickness.component.ts utByTag, asset-tags, asset-overview),
on the dev stack's BR-12 blade rack demo (seeded by ~/bakeoff-data/video/seed/demo_bladerack.py and its corrosion-map
add-on demo_bladerack_cmaps.py; skipped when they aren't there):

  - Tags & data, a CML opened from a link (?tag=): its UT over every visit (the same box as Review's), and the
    images at it grouped by inspection and data set, each data set named
  - a CML's markers coloured by its UT (fine, due or under two years left, at or below tmin), with a legend row
  - a parent tag ("Base plates") lists the CMLs under it
  - the Overview: a chosen CML's UT at a glance, linking to Tags & data
  - Compare (the inspection's): a CML that got thinner (more than the 0.1 mm scatter) is a change, kept with "Only
    changes"; by tag, each side's UT box leads with that inspection's reading; images and UT can be hidden (chips)
  - Compare (the asset's): UT in the tag list and "Wall thickness (UT)" in the measurements
  - Assess: a CML at or below tmin or with under two years left is a case of its own ("Wall thinning (UT)"), which
    takes a recommendation like any defect; the others aren't; a case at a CML shows its UT; the UT chip hides them
  - the asset's Thickness tab: worst first, filter chips, each CML linked to its tag, a small chart of every reading
    (by date) that opens a larger one with tmin and when it reaches it at its rate (on V-101, 6 campaigns, when seeded)
  - Timeline: a UT lane (each campaign, the next due) following the tag filter; CMLs in the trends list, a chosen one
    with its UT box; the UT chip hides both

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \\
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 requests 'psycopg[binary]==3.2.3' && python /smoke/ut_tags_smoke.py"
"""
import sys
sys.path.insert(0, "/smoke")
import psycopg
from playwright.sync_api import sync_playwright
from stack import api, open_signed_in, sign_in

APP = "http://localhost:4200"
db = psycopg.connect("postgresql://deepdive:local-dev-password@localhost:5434/deepdive", autocommit=True)
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}", flush=True)


row = db.execute("select id from records where kind = 'assets' and data->>'assetName' = 'BR-12 Blade rack, root end (demo)' and coalesce(data->>'deleted', 'false') <> 'true'").fetchone()
if not row:
    print("BR-12 demo not seeded: skipped"); print("RESULT: PASS"); sys.exit(0)
A = row[0]
tag = lambda name: db.execute("select id from records where kind = 'asset_tags' and data->>'assetId' = %s and data->>'name' = %s", (A, name)).fetchone()[0]
B03, PLATES = tag("B-03 base plate rear right"), tag("Base plates")
maps = db.execute("select count(*) from records where kind = 'evidence' and data->>'assetId' = %s and data->'tagIds' ? %s", (A, B03)).fetchone()[0]

with sync_playwright() as p:
    br = p.chromium.launch()
    ctx, page, errors = open_signed_in(br, "tester@example.com", f"/dashboard/assets/{A}/tags?tag={B03}", wait_ms=8000, viewport={"width": 1500, "height": 1100})
    print("Tags & data")
    box = page.locator("[data-part=tag-thickness]")
    box.wait_for(timeout=60000)
    r = box.locator("[data-cml='B-03 base plate rear right']")
    check(f"a CML opened from a link: its UT, every visit ({r.count()} row, {r.locator('circle').count()} readings: {r.inner_text()[:80]!r})",
          r.count() == 1 and r.locator("circle").count() == 2 and "22.4 mm" in r.inner_text())
    page.locator("[data-part=ev-dataset]").first.wait_for(timeout=30000)
    sets = page.locator("[data-part=ev-dataset]").all_inner_texts()
    check(f"its images grouped by inspection and data set, named ({len(sets)} groups for {maps} images: {[s.replace('folder', '').strip() for s in sets]})",
          len(sets) == maps and all("PAUT corrosion mapping" in s for s in sets))
    check("the UT legend row (CMLs coloured by UT)", page.locator("[data-part=ut-legend]").count() == 1)
    page.screenshot(path="/out/ut-tags.png", full_page=True)
    page.goto(f"{APP}/dashboard/assets/{A}/tags?tag={PLATES}", wait_until="load")
    box.wait_for(timeout=60000)
    check(f"a parent tag lists the CMLs under it ({box.locator('[data-cml]').count()})", box.locator("[data-cml]").count() == 4)

    print("Overview")
    page.goto(f"{APP}/dashboard/assets/{A}/overview", wait_until="load")
    page.locator(".tag-row", has_text="B-03 base plate rear right").first.wait_for(timeout=60000)
    page.locator(".tag-row", has_text="B-03 base plate rear right").first.click()
    line = page.locator("[data-part=tag-ut]")
    line.wait_for(timeout=30000)
    t = line.inner_text()
    check(f"a chosen CML's UT at a glance ({t!r}), linking to Tags & data", "22.4 mm" in t and "under 2 years left" in t
          and f"tag={B03}" in (line.get_attribute("href") or ""))
    page.screenshot(path="/out/ut-overview.png")

    print("Compare")
    P = dict(db.execute("select data->>'inspectionDate', id from records where kind = 'projects' and data->>'assetId' = %s", (A,)).fetchall())
    P25, P26 = P["2025-11-20"], P["2026-11-18"]
    page.goto(f"{APP}/dashboard/projects/{P26}/compare?with={P25}&mode=summary", wait_until="load")
    page.locator("[data-part=ut-change]").first.wait_for(timeout=60000)
    b03 = page.locator("[data-ut-change]", has_text="23.9 → 22.4").first.get_attribute("data-ut-change")
    b01_hidden = page.locator("[data-ut-change]", has_text="24.6 → 24.5").count() == 0
    page.locator("label.only input").first.uncheck(); page.wait_for_timeout(500)
    b01 = page.locator("[data-ut-change]", has_text="24.6 → 24.5").first.get_attribute("data-ut-change")
    check(f"by tag: B-03 (−1.5 mm) worse, kept by Only changes; B-01 (−0.1 mm, the scatter) no change, shown when all are ({b03}, {b01_hidden}, {b01})",
          b03 == "worse" and b01_hidden and b01 == "same")
    page.goto(f"{APP}/dashboard/projects/{P26}/compare?with={P25}&mode=tag&tag={B03}", wait_until="load")
    page.locator("[data-part=tt-here]").first.wait_for(timeout=60000)
    here = page.locator("[data-part=tt-here]").all_inner_texts()
    check(f"tag by tag: each side's UT, its own reading first ({here})", sorted(here) == ["22.4 mm", "23.9 mm"])
    page.locator("[data-part=data-layers] [data-layer=ut]").click(); page.wait_for_timeout(500)
    gone = page.locator("[data-part=tag-thickness]").count()
    page.locator("[data-part=data-layers] [data-layer=ut]").click(); page.wait_for_timeout(500)
    check(f"UT hidden and shown again with its chip ({gone} boxes hidden, {page.locator('[data-part=tag-thickness]').count()} back)",
          gone == 0 and page.locator("[data-part=tag-thickness]").count() == 2)
    # every CML with a measured wall (UT or PAUT; PEC screening is not a wall thickness): the base plates, and any
    # other the demo adds (demo_bladerack_pec.py: C-03's UT follow-up)
    walled = db.execute("select count(distinct data->>'tagId') from records where kind = 'ut_readings' and data->>'assetId' = %s and coalesce(data->>'method', 'UT') <> 'PEC' and coalesce(data->>'deleted', 'false') <> 'true'", (A,)).fetchone()[0]
    page.goto(f"{APP}/dashboard/assets/{A}/compare", wait_until="load")
    page.locator("[data-measure*='Wall thickness']").first.wait_for(timeout=60000)
    check(f"the asset's Compare: UT in the tag list ({page.locator('[data-part=ut-change]').count()}) and the measurements ({page.locator('[data-measure*="Wall thickness"]').count()})",
          page.locator("[data-part=ut-change]").count() >= 2 and page.locator("[data-measure*='Wall thickness']").count() == walled)

    print("Assess")
    tok = sign_in("tester@example.com")
    st, v = api(tok, "GET", f"/assets/{A}/assess")
    ids = {c["id"]: c for c in v.get("cases", [])}
    B01 = tag("B-01 base plate front left")
    check(f"B-03 (1.6 years left) a UT case, B-01 (fine) not ({[c['defectClass'] for c in ids.values() if c.get('kind') == 'ut']})",
          ids.get(f"ut-{B03}", {}).get("kind") == "ut" and f"ut-{B01}" not in ids)
    st, rec = api(tok, "POST", f"/assets/{A}/recommendations", {"caseIds": [f"ut-{B03}"], "action": "inspect", "method": "UT",
                                                                  "urgency": {"kind": "next-inspection"}, "reason": "ut_tags_smoke: check the thinning"})
    if rec and rec.get("id"):
        db.execute("delete from records where kind = 'recommendations' and id = %s", (rec["id"],))
    check(f"a recommendation on the UT case, like on a defect ({st})", st == 201)
    page.goto(f"{APP}/dashboard/assets/{A}/assess", wait_until="load")
    case = page.locator(".as__list li", has_text="Wall thinning (UT)")
    case.first.wait_for(timeout=60000)
    case.first.click()
    page.locator("[data-part=tag-thickness]").wait_for(timeout=30000)
    page.locator("[data-part=data-layers] [data-layer=ut]").click(); page.wait_for_timeout(500)
    hidden = page.locator(".as__list li", has_text="Wall thinning (UT)").count() == 0
    page.locator("[data-part=data-layers] [data-layer=ut]").click(); page.wait_for_timeout(500)
    check(f"on the screen with its UT box; the UT chip hides it ({hidden}) and shows it again", hidden and case.count() == 1)
    page.locator("[data-lens='3d']").click(); page.wait_for_timeout(10000)
    marks = page.evaluate("() => { const v = document.querySelector('dd-model-viewer'); return v && v.markers ? v.markers.map(m => [m.name, m.colour]) : [] }")
    b03m = next((c for n, c in marks if n.startswith("B-03")), None)
    check(f"the 3D model: the tags on it ({len(marks)}), coloured by their worst case (B-03 {b03m}), grey with none", len(marks) >= 16 and b03m not in (None, "#9aa3a6"))

    print("Thickness")
    page.goto(f"{APP}/dashboard/assets/{A}/thickness", wait_until="load")
    page.locator("[data-part=ut-table]").wait_for(timeout=60000)
    first = page.locator("[data-part=ut-table] tbody tr").first.inner_text()
    page.locator("[data-part=ut-tools] [data-filter=low]").click(); page.wait_for_timeout(300)
    low = page.locator("[data-part=ut-table] tbody tr[data-cml]").count()
    page.locator("[data-part=ut-tools] [data-filter=all]").click()
    href = page.locator("[data-part=ut-table] [data-act=ut-open-tag]").first.get_attribute("href") or ""
    check(f"worst first (B-03 on top: {first[:30]!r}), 'Under 2 years left' keeps 1 ({low}), a CML opens its tag ({href[-30:]})",
          first.startswith("B-03") and low == 1 and f"tag={B03}" in href)
    v101 = db.execute("select id from records where kind = 'assets' and data->>'assetName' = 'V-101 HP production separator'").fetchone()
    if v101:
        page.goto(f"{APP}/dashboard/assets/{v101[0]}/thickness", wait_until="load")
        page.locator("[data-part=ut-table]").wait_for(timeout=60000)
        row = page.locator("[data-part=ut-table] tbody tr[data-cml]").first
        dots = row.locator("[data-col=spark] circle").count()
        row.locator("[data-act=ut-chart]").click(); page.wait_for_timeout(500)
        reach = [t.text_content() for t in page.locator("[data-part=ut-reach]").all()]   # SVG text: no innerText
        check(f"V-101: the small chart has every reading ({dots}); the larger one too, and when it reaches tmin ({reach})",
              dots >= 6 and page.locator(".th__detailrow circle").count() >= 6 and reach and reach[0].startswith("tmin about"))
    page.locator("[data-part=ut-tools] [data-filter=all]").click() if page.locator("[data-part=ut-tools]").count() else None

    print("Timeline")
    page.goto(f"{APP}/dashboard/assets/{A}/timeline", wait_until="load")
    page.locator("[data-part=lifeline]", has_text="Thickness (UT").wait_for(timeout=60000)
    page.locator(".tt-row", has_text="B-03 base plate rear right").first.click()
    page.locator("[data-part=trends] [data-part=tag-thickness]").wait_for(timeout=30000)
    check("a UT lane, and a CML in the trends with its UT box", page.locator("[data-part=trends] [data-cml='B-03 base plate rear right']").count() == 1)
    page.locator("[data-part=data-layers] [data-layer=ut]").click(); page.wait_for_timeout(800)
    hidden = page.locator("[data-part=lifeline]", has_text="Thickness (UT").count() == 0 and page.locator("[data-part=trends] [data-part=tag-thickness]").count() == 0
    page.locator("[data-part=data-layers] [data-layer=ut]").click(); page.wait_for_timeout(800)
    check(f"the UT chip hides the lane and the box ({hidden}), and shows them again", hidden and page.locator("[data-part=lifeline]", has_text="Thickness (UT").count() == 1)
    check(f"no page errors ({errors[:2]})", not errors)
    br.close()

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
