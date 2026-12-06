"""Choosing a finding's severity from its class's levels in the review workspace (named and coloured whether the class
stores level names as title or as label), on the new stack (Keycloak sign-in, the API on Postgres).

Needs the new stack and the demo data (its classes store level names as label). Signs in as tester@example.com
(owner) on the demo turbine's 2026 inspection and puts the finding's severity back afterwards. Screenshots go to /out.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c \
      "pip install -q playwright==1.49.0 requests boto3 'psycopg[binary]==3.2.3' && python /smoke/canvas_smoke.py"
"""
import re, time
from playwright.sync_api import sync_playwright
from stack import APP, PROJECT, Records, open_signed_in

db = Records()
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}")


def wait_for(fn, seconds=20):
    end = time.time() + seconds
    while time.time() < end:
        v = fn()
        if v:
            return v
        time.sleep(1)
    return fn()


fid, finding = sorted(db.where("findings", "projectId", PROJECT))[0]
IMAGE = finding["imageId"]
ANN = finding["annotationId"]
finding_before = dict(finding)
ann_before = db.get("annotations", ANN)

with sync_playwright() as p:
    b = p.chromium.launch()
    ctx, page, errors = open_signed_in(b, "tester@example.com", wait_ms=3000)
    try:

        print("Severity of a finding")
        page.goto(f"{APP}/dashboard/projects/{PROJECT}/review?item=images_{IMAGE}&finding={fid}", wait_until="load")
        page.wait_for_selector("app-finding-panel .fp__levels", timeout=30000); page.wait_for_timeout(1500)
        panel = page.locator("app-finding-panel")
        names = [t.strip() for t in panel.locator(".fp__levels button").all_inner_texts()]
        check(f"its class's levels are listed by name ({names})", names == ["Minor", "Moderate", "Severe"])
        colours = panel.locator(".fp__levels .sw").evaluate_all("els => els.map(e => getComputedStyle(e).backgroundColor)")
        check(f"each level has a colour ({colours})", len(colours) == 3 and all(c not in ("", "rgba(0, 0, 0, 0)") for c in colours))
        check("the current level is marked", panel.locator(".fp__levels button.on").count() == 1)
        page.screenshot(path="/out/canvas-1-severity.png")
        panel.locator(".fp__levels button", has_text="Severe").click(); page.wait_for_timeout(2000)
        check("severity saved on the finding", wait_for(lambda: (db.get("findings", fid) or {}).get("severityLabel") == "Severe"))
        page.wait_for_timeout(1000)
        check("the panel shows the new level", panel.locator(".fp__levels button.on").inner_text().strip() == "Severe")
    except Exception:
        page.screenshot(path="/out/canvas-failed.png", full_page=True)
        raise
    finally:
        print("errors:", errors[:5])
        b.close()
        # the finding and its annotation as they were (the sync could otherwise carry the new level back)
        db.put("findings", fid, finding_before)
        db.merge("annotations", ANN, {"polygons": ann_before["polygons"]})

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if results and all(results) else "FAIL")
