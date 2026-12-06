"""Review order by doubt (relearning step 4; review-navigator doubtGroups): Review's "To review" list on a made-up
inspection. Its images' candidates (AI proposals not yet decided) carry the checker's verdicts (finding.check):

  im1  class A, 50 % real (doubt 1.0)       im3  class B, 45 % real (doubt 0.9)
  im2  class A, 90 % real (doubt 0.2)       im4  class B, 5 % real (doubt 0.1)
  im5  class A, not checked                 im6  nothing to decide          im7  reviewed

so the list reads: most in doubt first, kinds in turn (im1, im3, im2, im4); not checked yet (im5); nothing to decide
(im6); reviewed (im7); and Next follows it. On the new stack; signs in as tester@example.com; removes what it makes.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \\
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 requests boto3 'psycopg[binary]==3.2.3' \\
      && python /smoke/review_doubt_smoke.py"
"""
import sys, time
sys.path.insert(0, "/smoke")
from playwright.sync_api import sync_playwright
from stack import APP, PEOPLE, Records, browser_sign_in, delete_at, now, put_at, remove_inspection  # noqa: E402

ORG = "example.com"; PROJECT = "e2e-doubt"; ASSET = "e2e-doubt-asset"; SET = f"projects/{PROJECT}/folders/e2e-doubt-set"
db = Records()
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}")


def wait_for(fn, seconds=25):
    end = time.time() + seconds
    while time.time() < end:
        v = fn()
        if v:
            return v
        time.sleep(0.5)
    return fn()


def cleanup():
    remove_inspection(db, PROJECT)
    delete_at(db, f"assets/{ASSET}")


owner = PEOPLE["tester@example.com"]
cleanup()
put_at(db, f"assets/{ASSET}", {"assetName": "Made-up block (doubt e2e)", "assetClass": "solar-block", "domain": ORG, "users": [owner], "createdBy": owner,
                               "deleted": False, "siteId": "demo-site-1"})
put_at(db, f"projects/{PROJECT}", {"name": "Doubt (e2e)", "assetId": ASSET, "domain": ORG, "projectType": "visual", "methods": ["visual"], "inspectionDate": "2026-11-19",
                                   "createdBy": owner, "deleted": False, "people": {owner: {"role": "owner", "readonly": False}}})
put_at(db, SET, {"name": "Flight (doubt e2e)", "kind": "dataset", "dataType": "rgb", "camera": "visual", "createdAt": now()})
plan = {1: ("A", 0.5), 2: ("A", 0.9), 3: ("B", 0.45), 4: ("B", 0.05), 5: ("A", None), 6: (None, None), 7: ("A", 0.5)}
for n, (cls, real) in plan.items():
    iid = f"e2e-doubt-im{n}"
    put_at(db, f"images/{iid}", {"projectId": PROJECT, "folderPath": SET, "fileName": f"im{n}.jpg", "camera": "wide", "deleted": False,
                                 "mediumFileUrl": f"images/projects/{iid}-medium.jpg", "mediumFileSize": {"width": 640, "height": 480}})
    if cls:
        put_at(db, f"findings/e2e-doubt-f{n}", {
            "projectId": PROJECT, "assetId": ASSET, "domain": ORG, "imageId": iid, "evidenceId": f"images_{iid}", "kind": "visual",
            "defectClass": f"Class {cls}", "standardClassKey": f"k{cls}", "origin": "ai", "status": "open", "reviewStatus": "unreviewed", "severity": 1,
            "confidence": 0.3, "ai": {"engineId": "builtin-open-vocab", "confidence": 0.3, "proposed": {"classKey": f"k{cls}"}},
            "geometry": {"shape": "rectangle", "points": [10, 10, 60, 10, 60, 50, 10, 50]},
            **({"check": {"real": real, "classKey": f"k{cls}", "checkerId": "made-up", "version": 1}} if real is not None else {})})
try:
    ok = wait_for(lambda: len(db.where("evidence", "projectId", PROJECT)) == len(plan), 120)
    check(f"every image in Review ({len(db.where('evidence', 'projectId', PROJECT))} of {len(plan)})", ok)
    db.db.execute("update records set data = jsonb_set(data, '{reviewStatus}', '\"reviewed\"') where kind = 'evidence' and id = 'images_e2e-doubt-im7'")
    with sync_playwright() as p:
        b = p.chromium.launch()
        page = b.new_page(viewport={"width": 1500, "height": 950})
        errors = []; page.on("pageerror", lambda e: errors.append(str(e)[:200]))
        browser_sign_in(page, "tester@example.com", settle=2000)
        page.goto(f"{APP}/dashboard/projects/{PROJECT}/review", wait_until="load")
        page.wait_for_selector("app-review-navigator", timeout=60000); page.wait_for_timeout(3000)
        page.locator(".nav__modes button[data-mode=doubt]").click(); page.wait_for_timeout(1500)
        groups = page.evaluate("""() => [...document.querySelectorAll('.nav__list > div')].map(d => ({
            title: ((d.querySelector('.gname') || {}).textContent || '').trim(),
            items: [...d.querySelectorAll('.nav__item')].map(i => i.getAttribute('title')) })).filter(g => g.title)""")
        got = [(g["title"], [t.replace(".jpg", "") for t in g["items"]]) for g in groups]
        want = [("Most in doubt first", ["im1", "im3", "im2", "im4"]), ("Not checked yet", ["im5"]), ("Nothing to decide", ["im6"]), ("Reviewed", ["im7"])]
        check(f"most in doubt first, kinds in turn; then not checked yet; nothing to decide; reviewed last ({got})", got == want)
        page.screenshot(path="/out/doubt-1.png")
        page.locator(".nav__item[title='im1.jpg'] .nav__open").first.click(); page.wait_for_timeout(1500)
        page.get_by_role("button", name="Next").first.click(); page.wait_for_timeout(1500)
        check(f"Next follows it (im1 → {page.url.split('e2e-doubt-')[-1][:3]})", "item=images_e2e-doubt-im3" in page.url)
        check("no page errors", not errors)
        b.close()
finally:
    time.sleep(2)
    cleanup()

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
sys.exit(0 if all(results) else 1)
