"""Tags and links (phase 2): link an image, a finding on it, a snapshot of it and a video to the asset's tags; open
a tag from the image and see its images and videos on the asset's Tags page; narrate a video.

On the new stack (Keycloak sign-in, the API on Postgres, the jobs worker making evidence). Needs the demo data
with its evidence. Signs in
as tester@example.com (owner) on the demo turbine's 2026 inspection. Adds two made-up tags, a snapshot record and a
video record, and removes them and its links afterwards. Screenshots go to /out.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \
      mcr.microsoft.com/playwright/python:v1.49.0-noble \
      bash -c "pip install -q playwright==1.49.0 requests boto3 'psycopg[binary]==3.2.3' && python /smoke/evidence_smoke.py"
"""
import re, time
from stack import pick_tag, APP, PROJECT, Records, browser_sign_in
from playwright.sync_api import sync_playwright

ASSET = "demo-turbine-b07"; ORG = "example.com"
db = Records()
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}")


def fields(kind, id):
    return db.get(kind, id) or {}


def strings(f, key):
    return list(f.get(key) or [])


def wait_for(fn, seconds=20):
    end = time.time() + seconds
    while time.time() < end:
        v = fn()
        if v:
            return v
        time.sleep(1)
    return fn()


# an image with a finding on it
FINDING, finding = db.where("findings", "projectId", PROJECT)[0]
IMAGE = finding["imageId"]
image = fields("images", IMAGE)
image_name = image["fileName"]
check("the demo image has evidence", bool(fields("evidence", f"images_{IMAGE}")))
TAGS = {"Blade A (e2e)": "e2e-tag-blade-a", "Blade B (e2e)": "e2e-tag-blade-b"}
for name, tid in TAGS.items():
    db.put("asset_tags", tid, {"assetId": ASSET, "domain": ORG, "name": name, "nameKey": name.lower(), "kind": "component", "source": "manual", "placements": []})
db.put("images", "e2e-snapshot", {"projectId": PROJECT, "parentImgId": IMAGE, "fileName": "Snapshot (e2e).jpg",
                                  "fileUrl": image["fileUrl"], "thumbFileUrl": image["thumbFileUrl"], "mediumFileUrl": image.get("mediumFileUrl", image["fileUrl"]),
                                  "folderPath": image["folderPath"], "createdAt": image["createdAt"],   # as the zoom service makes them
                                  "deleted": False})
db.put("videos", "e2e-video", {"projectId": PROJECT, "fileName": "Blade walk (e2e).mp4", "fileUrl": image["fileUrl"],
                               "posterImage": image["thumbFileUrl"], "deleted": False})
check("evidence made for the new snapshot and video",
      wait_for(lambda: fields("evidence", "images_e2e-snapshot").get("kind") == "snapshot"
               and fields("evidence", "videos_e2e-video").get("kind") == "video"))
check("the snapshot points at its image", fields("evidence", "images_e2e-snapshot").get("parentId") == f"images_{IMAGE}")

with sync_playwright() as p:
    b = p.chromium.launch()
    page = b.new_page(viewport={"width": 1440, "height": 1000})
    errors = []; page.on("pageerror", lambda e: errors.append(str(e)[:200]))
    try:
        browser_sign_in(page, "tester@example.com")

        print("An image's tags")
        page.goto(f"{APP}/dashboard/projects/{PROJECT}/review?item=images_{IMAGE}", wait_until="load"); page.wait_for_timeout(6000)
        panel = page.locator(".item app-evidence-panel")
        panel.locator("h3", has_text="Tags").wait_for(timeout=15000)
        check("panel shows the image, not at a tag yet", "Image" in page.locator(".item").inner_text() and "Not at any tag yet." in panel.inner_text())
        pick_tag(panel.locator("[data-part=evidence-add-tag]"), "Blade A (e2e)"); page.wait_for_timeout(1500)
        check("tag added", panel.locator(".chip", has_text="Blade A (e2e)").count() >= 1
              and wait_for(lambda: TAGS["Blade A (e2e)"] in strings(fields("evidence", f"images_{IMAGE}"), "tagIds")))

        print("A finding's tag")
        page.goto(f"{APP}/dashboard/projects/{PROJECT}/review?item=images_{IMAGE}&finding={FINDING}", wait_until="load")
        fp = page.locator("app-finding-panel"); fp.locator(".fp__levels").wait_for(timeout=20000)
        pick_tag(fp.locator("[data-part=finding-add-tag]"), "Blade B (e2e)")
        check("finding put at a tag", wait_for(lambda: TAGS["Blade B (e2e)"] in strings(fields("findings", FINDING), "assetTagIds")))
        page.wait_for_timeout(1000)
        check("shown on the finding", fp.locator(".chip", has_text="Blade B (e2e)").count() == 1)
        page.keyboard.press("Escape"); page.wait_for_timeout(800)
        page.screenshot(path="/out/evidence-1-image.png")

        print("A snapshot of it")
        check("snapshot listed", panel.locator(".ev__child", has_text="Snapshot (e2e).jpg").count() == 1)
        panel.locator(".ev__child", has_text="Snapshot (e2e).jpg").click(); page.wait_for_timeout(4000)
        panel = page.locator(".item app-evidence-panel")
        check(f"snapshot knows its image ({image_name})", f"Snapshot of {image_name}" in page.locator(".item .parent").inner_text())
        pick_tag(panel.locator("[data-part=evidence-add-tag]"), "Blade A (e2e)"); page.wait_for_timeout(1500)
        check("snapshot put at the tag", wait_for(lambda: TAGS["Blade A (e2e)"] in strings(fields("evidence", "images_e2e-snapshot"), "tagIds")))

        print("Open the tag from the image")
        panel.locator(".chip a", has_text="Blade A (e2e)").click()
        page.wait_for_url(re.compile(f".*/assets/{ASSET}/tags.*tag=.*"), timeout=15000); page.wait_for_timeout(5000)
        card = page.locator(".tag-card")
        check("the tag is selected", card.locator("h2").first.inner_text().strip() == "Blade A (e2e)")
        check("its images listed, the snapshot marked", card.locator(".ev-tile", has_text=image_name).count() == 1
              and card.locator(".ev-tile", has_text="Snapshot (e2e).jpg").locator(".ev-kind").inner_text().strip() == "Snapshot")

        print("A video at the tag, narrated")
        db.merge("evidence", "videos_e2e-video", {"manualTagIds": [TAGS["Blade A (e2e)"]]})
        check("video tile appears", wait_for(lambda: card.locator(".ev-tile", has_text="Blade walk (e2e).mp4").count() == 1))
        page.screenshot(path="/out/evidence-2-tag.png", full_page=True)
        card.locator(".ev-tile", has_text="Blade walk (e2e).mp4").click(); page.wait_for_timeout(3000)
        page.locator("mat-dialog-container button.evidence-toggle").click(); page.wait_for_timeout(2000)
        vpanel = page.locator("mat-dialog-container app-evidence-panel")
        check("video panel shows its tag", "Video" in vpanel.inner_text() and vpanel.locator(".chip", has_text="Blade A (e2e)").count() == 1)
        vpanel.locator("textarea").fill("Walk along blade A from root to tip (e2e)")
        vpanel.get_by_role("button", name="Save").click(); page.wait_for_timeout(2000)
        n = fields("evidence", "videos_e2e-video").get("narration") or {}
        check("video narration saved", n.get("text") == "Walk along blade A from root to tip (e2e)" and n.get("byName"))
        page.screenshot(path="/out/evidence-3-video.png")
        page.keyboard.press("Escape"); page.wait_for_timeout(1000)

        print("Take the image off the tag")
        page.goto(f"{APP}/dashboard/projects/{PROJECT}/review?item=images_{IMAGE}", wait_until="load"); page.wait_for_timeout(6000)
        page.locator(".item app-evidence-panel .chip", has_text="Blade A (e2e)").get_by_role("button").click()
        check("removed", wait_for(lambda: TAGS["Blade A (e2e)"] not in strings(fields("evidence", f"images_{IMAGE}"), "tagIds")))
    except Exception:
        page.screenshot(path="/out/evidence-failed.png", full_page=True)
        raise
    finally:
        print("errors:", errors[:5])
        b.close()
        db.delete("images", "e2e-snapshot"); db.delete("videos", "e2e-video")
        db.delete("evidence", "images_e2e-snapshot"); db.delete("evidence", "videos_e2e-video")
        for tid in TAGS.values():
            db.delete("asset_tags", tid)
        # the test tags off every record of the inspection (a failed run may have tagged another image)
        for coll in ("evidence", "findings"):
            for id, f in db.where(coll, "projectId", PROJECT):
                # (the tags worked out from them too: a run that stopped part way can leave those behind)
                ks = [k for k in ("manualTagIds", "excludedTagIds", "tagIds", "assetTagIds") if any(x in TAGS.values() for x in strings(f, k))]
                if ks:
                    db.merge(coll, id, {k: [x for x in strings(f, k) if x not in TAGS.values()] for k in ks})
        db.merge("findings", FINDING, {"manualTagIds": finding.get("manualTagIds") or [], "excludedTagIds": finding.get("excludedTagIds") or []})

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if results and all(results) else "FAIL")
