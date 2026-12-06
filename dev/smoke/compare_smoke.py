"""Comparing inspections (phase 6): the inspection's Compare tab with the whole inspection (findings by condition and
class, the change at each tag) and tag by tag (both inspections' images at a tag, zoomed together, with findings);
linking findings as the same defect (from a suggestion and by choosing one on each side; linkSameDefect), unlinking,
and a finding's defect history in the review workspace.

On the new stack (Keycloak sign-in, the API on Postgres, the jobs worker working out tags). Needs the demo data. Signs in as
tester@example.com (owner) on the demo turbine's 2025 and 2026 inspections. Puts two made-up tags on some of their
images and findings, and puts everything back afterwards. Screenshots go to /out.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \\
      mcr.microsoft.com/playwright/python:v1.49.0-noble \\
      bash -c "pip install -q playwright==1.49.0 requests boto3 'psycopg[binary]==3.2.3' && python /smoke/compare_smoke.py"
"""
import json, re, time
from stack import APP, Records, browser_sign_in, doc_at, record_of
from playwright.sync_api import sync_playwright

LATER = "demo-demo-tur-2026"; EARLIER = "demo-demo-tur-2025"; ASSET = "demo-turbine-b07"; ORG = "example.com"
db = Records()
TAG1, TAG2 = "e2e-cmp-root", "e2e-cmp-hatch"
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}")


def doc(path):
    return doc_at(db, path) or {}


def arr(ids):
    return list(ids or [])


def masked(path, fields):
    """Fields of a record set (None removes one)."""
    kind, id = record_of(path)
    cur = db.get(kind, id)
    if cur is None:
        return
    for k, v in fields.items():
        if v is None: cur.pop(k, None)
        else: cur[k] = v
    db.put(kind, id, cur)


def query(kind, field, value):
    return db.where(kind, field, value)


def wait_for(fn, seconds=25):
    end = time.time() + seconds
    while time.time() < end:
        v = fn()
        if v:
            return v
        time.sleep(1)
    return fn()


def finding(project, cls, severity):
    for id, f in query("findings", "projectId", project):
        if f.get("defectClass") == cls and severity in (None, f.get("severity")) and f.get("origin") != "workspace" and not f.get("deleted"):
            return id, f
    raise SystemExit(f"demo finding {cls} {severity} not found in {project}")


# made-up tags, and the demo images and findings put at them
for tid, name in ((TAG1, "Blade A root (e2e)"), (TAG2, "Nacelle hatch (e2e)")):
    db.put("asset_tags", tid, {"assetId": ASSET, "domain": ORG, "name": name, "nameKey": name.lower(), "kind": "component", "source": "manual", "placements": []})
OLD_ID, OLD = finding(EARLIER, "Corrosion", 3)          # severe in 2025
NEW_ID, NEW = finding(LATER, "Corrosion", 1)            # minor in 2026
CRACK_ID, CRACK = finding(LATER, "Crack", 3)            # only in 2026, at the other tag
OLDDEF_ID, OLDDEF = finding(EARLIER, "Deformation", 3)  # on the same 2025 image as the corrosion
try:
    NEWDEF_ID, NEWDEF = finding(LATER, "Deformation", 2)    # on the same 2026 image
except SystemExit:                                        # (the shared demo data may have lost it: any deformation in 2026)
    NEWDEF_ID, NEWDEF = finding(LATER, "Deformation", None)
placed = {OLD_ID: [TAG1], NEW_ID: [TAG1], CRACK_ID: [TAG2], OLDDEF_ID: [TAG1], NEWDEF_ID: [TAG1]}
evidence = {f"images_{OLD['imageId']}": [TAG1], f"images_{NEW['imageId']}": [TAG1], f"images_{CRACK['imageId']}": [TAG2]}
saved = {fid: doc(f"findings/{fid}").get("manualTagIds", []) for fid in placed}
saved_ev = {eid: doc(f"evidence/{eid}").get("manualTagIds", []) for eid in evidence}
for fid, tags in placed.items():
    masked(f"findings/{fid}", {"manualTagIds": arr(tags)})
for eid, tags in evidence.items():
    masked(f"evidence/{eid}", {"manualTagIds": arr(tags)})
ready = wait_for(lambda: all(TAG1 in doc(f"findings/{f}").get("assetTagIds", []) or TAG2 in doc(f"findings/{f}").get("assetTagIds", []) for f in placed)
                 and all(t[0] in doc(f"evidence/{e}").get("tagIds", []) for e, t in evidence.items()), 30)
started = time.time()

with sync_playwright() as p:
    b = p.chromium.launch()
    page = b.new_page(viewport={"width": 1440, "height": 1100})
    errors = []; page.on("pageerror", lambda e: errors.append(str(e)[:200]))
    try:
        check("set-up: findings and images at the made-up tags", ready)
        browser_sign_in(page, "tester@example.com")

        print("The Compare tab")
        page.goto(f"{APP}/dashboard/projects/{LATER}", wait_until="load"); page.wait_for_timeout(3000)
        tabs = [t.strip() for t in page.locator(".ws-tabs a").all_inner_texts()]
        check(f"next to Review ({tabs[:3]})", tabs[:2] == ["Review", "Compare"])
        page.locator(".ws-tabs a", has_text="Compare").click()
        page.wait_for_selector("app-compare-page .cards", timeout=30000); page.wait_for_timeout(2000)
        cmp = page.locator("app-compare-page")
        check("compares with the previous inspection, earlier on the left",
              cmp.locator("select[aria-label='Earlier inspection']").input_value() == EARLIER
              and cmp.locator("select[aria-label='Later inspection']").input_value() == LATER and f"with={EARLIER}" in page.url)

        print("The whole inspection")
        cards = cmp.locator(".card").all_inner_texts()
        check("both inspections summarised (findings by condition)", len(cards) == 2 and "Severe" in cards[0] and "Minor" in cards[1])
        check("findings by class, earlier against later", cmp.locator(".tbl tr", has_text="Corrosion").count() == 1)
        rows = {r.locator(".tname").inner_text(): r.inner_text() for r in cmp.locator(".tags tbody tr").all() if r.locator(".tname").count()}
        check(f"the change at each tag ({rows})", "Better" in rows.get("Blade A root (e2e)", "") and "Not inspected before" in rows.get("Nacelle hatch (e2e)", ""))
        page.screenshot(path="/out/compare-1-summary.png", full_page=True)

        print("Per method")
        db.put("findings", "e2e-cmp-hot", {"projectId": LATER, "assetId": ASSET, "domain": ORG, "imageId": NEW["imageId"], "defectClass": "Hotspot", "severity": 3,
                                           "kind": "thermal", "method": "thermal", "origin": "workspace", "manualTagIds": [TAG1], "assetTagIds": [TAG1]})
        check("a method filter once both methods have findings", wait_for(lambda: cmp.locator("select[aria-label='Method']").count() == 1, 15))
        root = cmp.locator(".tags tbody tr", has_text="Blade A root (e2e)")
        cmp.locator("label", has_text="Only changes").locator("input").uncheck()
        txt = root.inner_text()
        check(f"each tag's condition per method ({' / '.join(txt.split())[:120]})", "Visual" in txt and "Thermal" in txt and "Severe" in txt)
        check("and each inspection's", "Thermal:" in cmp.locator(".card").nth(1).inner_text() and "Visual:" in cmp.locator(".card").nth(1).inner_text())
        cmp.locator("select[aria-label='Method']").select_option(label="Thermal"); page.wait_for_timeout(500)
        txt = root.inner_text()
        check(f"or one method only: no thermal images there before ({' / '.join(txt.split())[:80]})", "Severe" in txt and "Not inspected" in txt
              and "Not inspected before" in txt and "Visual" not in txt)
        page.screenshot(path="/out/compare-1b-methods.png", full_page=True)
        cmp.locator("select[aria-label='Method']").select_option(label="All methods")
        cmp.locator("label", has_text="Only changes").locator("input").check()
        db.delete("findings", "e2e-cmp-hot"); page.wait_for_timeout(2000)

        print("Tag by tag")
        cmp.locator(".tags tbody tr", has_text="Blade A root (e2e)").click(); page.wait_for_timeout(3000)
        check("opens the tag, both inspections side by side", "mode=tag" in page.url and f"tag={TAG1}" in page.url
              and cmp.locator(".side").count() == 2 and cmp.locator(".view app-image-viewer").count() == 2
              and "Blade A root (e2e)" in cmp.locator("[data-part=compare-tag] [data-part=tag-picker]").inner_text())
        check("each side's findings at the tag", cmp.locator(".side").nth(0).locator(".f", has_text="Corrosion").count() == 1
              and cmp.locator(".side").nth(1).locator(".f", has_text="Corrosion").count() == 1)
        page.wait_for_function("() => document.querySelectorAll('app-compare-page .view canvas').length >= 2", timeout=20000); page.wait_for_timeout(1500)
        cmp.locator(".side").nth(0).locator("button[aria-label='Zoom in']").click(); cmp.locator(".side").nth(0).locator("button[aria-label='Zoom in']").click()
        page.wait_for_timeout(500)
        zooms = page.evaluate("""() => Array.from(document.querySelectorAll('app-compare-page app-image-viewer'))
            .map(el => { const v = window.ng.getComponent(el).relativeView(); return v ? Math.round(v.zoom * 100) / 100 : null; })""")
        check(f"zoomed together ({zooms})", len(zooms) == 2 and zooms[0] and zooms[0] > 1.4 and zooms[0] == zooms[1])

        print("Same defect")
        later_side = cmp.locator(".side").nth(1)
        sugg = later_side.locator(".f", has_text="Corrosion").locator(".sugg")
        check("the later corrosion is suggested as the earlier one", sugg.count() == 1 and "Corrosion" in sugg.inner_text())
        sugg.get_by_role("button", name="Yes, same defect").click()
        linked = wait_for(lambda: doc(f"findings/{NEW_ID}").get("defectId") == OLD_ID and doc(f"findings/{NEW_ID}").get("sameAsId") == OLD_ID
                          and doc(f"findings/{OLD_ID}").get("defectId") == OLD_ID, 20)
        check("linked: one chain from the earlier finding", linked)
        check("both sides say so", wait_for(lambda: cmp.locator(".side").nth(0).locator(".f", has_text="Corrosion").locator(".link").count() == 1
              and later_side.locator(".f", has_text="Corrosion").locator(".link").count() == 1, 15))
        page.screenshot(path="/out/compare-2-tag.png", full_page=True)
        cmp.locator(".side").nth(0).locator(".f", has_text="Deformation").locator(".f__main").click()
        later_side.locator(".f", has_text="Deformation").locator(".f__main").click()
        check("choosing one on each side offers to link them", cmp.locator(".linkbar").count() == 1)
        cmp.locator(".linkbar").get_by_role("button", name="Same defect").click()
        check("linked by choosing", wait_for(lambda: doc(f"findings/{NEWDEF_ID}").get("defectId") == OLDDEF_ID, 20))

        print("Defect history")
        page.goto(f"{APP}/dashboard/projects/{LATER}/review?item=images_{NEW['imageId']}&finding={NEW_ID}", wait_until="load")
        page.wait_for_selector("app-defect-history", timeout=30000)
        hist = page.locator("app-defect-history")
        check("the finding shows its history across inspections", wait_for(lambda: hist.locator(".row").count() == 2, 15)
              and "Severe → Minor" in hist.locator(".trend").inner_text())
        page.screenshot(path="/out/compare-3-history.png")
        hist.locator(".row").first.click(); page.wait_for_timeout(2500)
        check("opens the earlier one in its inspection", f"/projects/{EARLIER}/review" in page.url and f"finding={OLD_ID}" in page.url)
        check("the link is in the history", wait_for(lambda: any("Same defect as" in json.dumps(d) for _, d in query("audit", "projectId", LATER)), 15))

        print("Not the same")
        page.goto(f"{APP}/dashboard/projects/{LATER}/compare?with={EARLIER}&mode=tag&tag={TAG1}", wait_until="load")
        page.wait_for_selector("app-compare-page .side .link", timeout=30000)
        cmp.locator(".side").nth(1).locator(".f", has_text="Corrosion").locator(".link").get_by_role("button", name="Not the same").click()
        check("unlinked (a lone finding is no chain)", wait_for(lambda: not doc(f"findings/{NEW_ID}").get("defectId") and not doc(f"findings/{OLD_ID}").get("defectId"), 20))
        check("no errors", not errors)
    except Exception:
        page.screenshot(path="/out/compare-failed.png", full_page=True)
        raise
    finally:
        print("errors:", errors[:5])
        b.close()
        for fid, tags in saved.items():
            masked(f"findings/{fid}", {"manualTagIds": arr(tags), "defectId": None, "sameAsId": None})
        for eid, tags in saved_ev.items():
            masked(f"evidence/{eid}", {"manualTagIds": arr(tags)})
        time.sleep(4)
        for tid in (TAG1, TAG2):
            db.delete("asset_tags", tid)
        db.delete("findings", "e2e-cmp-hot")
        for p_ in (LATER, EARLIER):
            for id, d in query("audit", "projectId", p_):
                body = json.dumps(d)
                if any(x in body for x in placed) and ("e2e" in body or "Same defect" in body or "Tags" in body):
                    db.delete("audit", id)

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if results and all(results) else "FAIL")
