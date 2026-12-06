"""The review workspace (phase 3): the inspection's data by data set, findings drawn as rectangles, circles and
polygons and edited (class, severity, note, review), moved, measured with a scale, deleted; AI detections marked
wrong; findings kept in step with the classic canvas both ways; images marked reviewed; a snapshot of an area at
the image's tags; a tag's history across inspections; a video.

On the new stack (Keycloak sign-in, the API on Postgres and its live WebSocket on :5014, the jobs worker keeping
findings and annotations in step). Needs the demo data. Signs in as tester@example.com (owner) on the demo turbine's inspections. Puts annotations,
evidence and tags back afterwards and removes what it made. Screenshots go to /out.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \
      mcr.microsoft.com/playwright/python:v1.49.0-noble \
      bash -c "pip install -q playwright==1.49.0 requests boto3 'psycopg[binary]==3.2.3' && python /smoke/review_smoke.py"
"""
import json, re, time
from stack import APP, PROJECT, Records, browser_sign_in, doc_at, put_at, record_of, s3_client
from playwright.sync_api import sync_playwright

PREVIOUS = "demo-demo-tur-2025"; ASSET = "demo-turbine-b07"; ORG = "example.com"
db = Records()
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}")


def doc(path):
    return doc_at(db, path) or {}


def query(kind, field, value):
    """[{id, ...data}] of a kind whose field equals value."""
    return [{"id": i, **d} for i, d in db.where(kind, field, value)]


def wait_for(fn, seconds=25):
    end = time.time() + seconds
    while time.time() < end:
        v = fn()
        if v:
            return v
        time.sleep(1)
    return fn()


def findings_on(image_id):
    return query("findings", "imageId", image_id)


def polygons_of(ann_id):
    return doc(f"annotations/{ann_id}").get("polygons", [])


# what the test changes, to put back
saved_annotations = {d["id"]: d for p in (PROJECT, PREVIOUS) for d in query("annotations", "projectId", p)}
saved_evidence = {d["id"]: d for p in (PROJECT, PREVIOUS) for d in query("evidence", "projectId", p)}
# what an interrupted run left is cleared now, and not put back: a scale (measuring expects pixels), this test's tag
for id, fields in saved_evidence.items():
    changed = False
    if "scale" in fields:
        fields.pop("scale"); changed = True
    tags = fields.get("manualTagIds") or []
    if "e2e-review-tag" in tags:
        fields["manualTagIds"] = [t for t in tags if t != "e2e-review-tag"]; changed = True
    if changed:
        cur = db.get("evidence", id) or {}
        cur.pop("scale", None); cur["manualTagIds"] = fields.get("manualTagIds") or []
        db.put("evidence", id, cur)
images_before = {d["id"] for d in query("images", "projectId", PROJECT)}
findings_before = {d["id"] for d in query("findings", "projectId", PROJECT)}
TAG = "e2e-review-tag"
db.put("asset_tags", TAG, {"assetId": ASSET, "domain": ORG, "name": "Blade C (e2e)", "nameKey": "blade c (e2e)", "kind": "component", "source": "manual", "placements": []})
image_ids = sorted({d["imageId"] for d in query("findings", "projectId", PROJECT)})
IMAGE = image_ids[0]
# the seeded annotation, always the same one: the image may also hold one the workspace made in an earlier run, whose
# polygons came from findings since removed (no finding comes back for those), and the findings come in no set order
ANN = sorted(f["annotationId"] for f in findings_on(IMAGE) if f.get("origin") != "workspace")[0]
prev_ev = [d for d in query("evidence", "projectId", PREVIOUS) if d.get("kind") == "image"][0]

with sync_playwright() as p:
    b = p.chromium.launch()
    page = b.new_page(viewport={"width": 1440, "height": 1000})
    errors = []; page.on("pageerror", lambda e: errors.append(str(e)[:200]))
    # live connections: one per page load (a reload opens a new one); never more than one open at once
    sockets, live = [], {"open": 0, "most": 0}
    def on_socket(w):
        if "/v1/live" not in w.url: return
        sockets.append(w.url); live["open"] += 1; live["most"] = max(live["most"], live["open"])
        w.on("close", lambda _: live.__setitem__("open", live["open"] - 1))
    page.on("websocket", on_socket)
    dialogs = []
    try:
        browser_sign_in(page, "tester@example.com")

        print("The workspace")
        page.goto(f"{APP}/dashboard/projects/{PROJECT}", wait_until="load"); page.wait_for_timeout(4000)
        tabs = [t.strip() for t in page.locator(".ws-tabs a").all_inner_texts()]
        check(f"Review is the first tab, the classic screen retired ({tabs[:2]})", tabs[0] == "Review" and not any("classic" in t for t in tabs))
        page.locator(".ws-tabs a", has_text="Review").click()
        page.wait_for_selector("app-review-navigator .nav__item", timeout=30000); page.wait_for_timeout(2000)
        nav = page.locator("app-review-navigator")
        n_items = nav.locator(".nav__item").count()
        check(f"the inspection's images listed by data set ({n_items})", n_items >= 6 and nav.locator(".nav__group .gname", has_text=re.compile("^Images$")).count() == 1)
        # (the dashboard before it had its own: a page load opens one, and closes it on leaving)
        check(f"listed live from the platform API server over one connection ({live['open']} open; {sockets})", live["open"] == 1 and sockets[-1].startswith("ws://localhost:5014/"))
        nav.locator(".nav__quick").get_by_role("button", name="With findings").click(); page.wait_for_timeout(500)
        check("quick filter: with findings", nav.locator(".nav__item").count() == len(image_ids))
        nav.locator(".nav__chips").get_by_role("button", name="Clear").click()
        page.get_by_role("button", name=re.compile("Run AI")).click(); page.wait_for_timeout(400)
        note = " | ".join(page.locator(".ai-note").all_inner_texts())
        check(f"Run AI says what it can do here ({note[:160]})", "has an AI model" in note or "First look" in note or "not set up" in note)
        page.keyboard.press("Escape")
        page.goto(f"{APP}/dashboard/projects/{PROJECT}/review?item=images_{IMAGE}", wait_until="load")
        page.wait_for_selector("app-image-viewer canvas", timeout=30000); page.wait_for_timeout(3000)
        check("the item in the address opens", page.locator(".nav__item.active").get_attribute("data-id") == f"images_{IMAGE}")
        page.screenshot(path="/out/review-1-image.png")

        box = page.locator("app-image-viewer .iv").bounding_box()
        cx, cy = box["x"] + box["width"] / 2, box["y"] + box["height"] / 2

        def drag(x1, y1, x2, y2):
            page.mouse.move(x1, y1); page.mouse.down(); page.mouse.move((x1 + x2) / 2, (y1 + y2) / 2, steps=4)
            page.mouse.move(x2, y2, steps=4); page.mouse.up(); page.wait_for_timeout(2500)

        before = {f["id"] for f in findings_on(IMAGE)}

        def new_findings():
            return [f for f in findings_on(IMAGE) if f["id"] not in before]

        print("Draw a rectangle")
        page.keyboard.press("r")
        drag(cx - 160, cy - 120, cx - 60, cy - 60)
        rect = wait_for(lambda: [f for f in new_findings() if f.get("geometry", {}).get("shape") == "rectangle"])
        check("a rectangle finding saved, made in the workspace", len(rect) == 1 and rect[0]["origin"] == "workspace")
        rect = rect[0] if rect else {}
        check("written into the annotation for the classic canvas",
              wait_for(lambda: any(pg["id"] == rect.get("polygonId") for pg in polygons_of(rect.get("annotationId", ANN)))))
        check("selected, its panel open", page.locator("app-finding-panel").count() == 1)

        print("Class, severity, note, review")
        panel = page.locator("app-finding-panel")
        classes = [o.strip() for o in panel.locator("#fp-class option").all_inner_texts()]
        target = [c for c in classes if c != rect.get("defectClass")][0]
        panel.locator("#fp-class").select_option(label=target); page.wait_for_timeout(1500)
        page.locator("app-image-viewer .iv").focus(); page.keyboard.press("3"); page.wait_for_timeout(2000)
        panel.locator("#fp-note").fill("Edge cracked over 10 cm (e2e)"); panel.locator("#fp-note").blur(); page.wait_for_timeout(1000)
        panel.get_by_role("button", name="Reviewed", exact=True).click(); page.wait_for_timeout(1500)
        f = wait_for(lambda: (lambda d: d if d.get("severityLabel") == "Severe" else None)(doc(f"findings/{rect['id']}")))
        check(f"class, severity (key 3) saved and labelled ({f.get('defectClass') if f else None}, {f.get('severityLabel') if f else None})",
              f and f["defectClass"] == target and f["severity"] == 3)
        check(f"note and review status saved ({(f or {}).get('note')!r}, {(f or {}).get('reviewStatus')})", f and f.get("note") == "Edge cracked over 10 cm (e2e)" and f.get("reviewStatus") == "reviewed")
        pg = [x for x in polygons_of(rect["annotationId"]) if x["id"] == rect["polygonId"]]
        check("the annotation follows (class, severity, note)", pg and pg[0]["tag"] == target and str(pg[0]["sensitive"]) == "3" and pg[0].get("note") == "Edge cracked over 10 cm (e2e)")
        page.screenshot(path="/out/review-2-finding.png")

        print("Circle and polygon")
        page.keyboard.press("Escape")       # leaves the rectangle tool
        page.keyboard.press("c")
        drag(cx + 60, cy + 60, cx + 110, cy + 60)
        circle = wait_for(lambda: [x for x in new_findings() if x.get("geometry", {}).get("shape") == "circle"])
        check("a circle saved with its centre and radius", circle and circle[0]["geometry"].get("circle", {}).get("r", 0) > 5)
        if circle:
            cp = wait_for(lambda: [x for x in polygons_of(circle[0]["annotationId"]) if x["id"] == circle[0]["polygonId"]])
            check("the classic canvas gets its outline", cp and cp[0]["polygon"].get("closedType") == "polygon" and len(cp[0]["polygon"]["points"]) == 64)
        page.keyboard.press("Escape"); page.keyboard.press("p")
        for dx, dy in [(-200, 80), (-140, 60), (-120, 130)]:
            page.mouse.click(cx + dx, cy + dy); page.wait_for_timeout(250)
        page.locator("app-image-viewer .iv").focus(); page.keyboard.press("Enter"); page.wait_for_timeout(2500)
        poly = wait_for(lambda: [x for x in new_findings() if x.get("geometry", {}).get("shape") == "polygon"])
        check("a polygon saved with its corners", poly and len(poly[0]["geometry"]["points"]) == 6)

        print("Move a finding")
        page.keyboard.press("Escape"); page.keyboard.press("Escape")    # select tool, then nothing selected
        page.locator(f".frow[data-id='{rect['id']}']").click(); page.wait_for_timeout(1000)     # its row (another may share its class)
        before_pts = doc(f"findings/{rect['id']}")["geometry"]["points"]
        # the viewer has it selected (drawn draggable) before it is dragged
        wait_for(lambda: page.evaluate("(id) => ng.getComponent(document.querySelector('.pair app-image-viewer')).selectedId === id", rect["id"]), 15)
        page.wait_for_timeout(500)
        page.evaluate("""() => { const v = ng.getComponent(document.querySelector('.pair app-image-viewer')); window.__ev = [];
          v.moved.subscribe(e => window.__ev.push('moved')); v.shapeLayer.find('.finding').forEach(n => {
            n.on('mousedown.e2e', () => window.__ev.push('down ' + n.id().slice(-6))); n.on('dragstart.e2e', () => window.__ev.push('dragstart')); }); }""")
        # (choosing its row zooms the viewer to it: dragged from where it is shown now)
        at = page.evaluate("""(id) => { const v = ng.getComponent(document.querySelector('.pair app-image-viewer'));
          const all = Array.from(v.shapeLayer.find('.finding'));
          const n = all.filter(x => String(x.id()).endsWith(id))[0] || all[0];
          const r = n.getClientRect(), b = document.querySelector('.pair app-image-viewer .iv__stage').getBoundingClientRect();
          return { x: b.left + r.x + r.width / 2, y: b.top + r.y + r.height / 2 }; }""", rect["id"])
        drag(at["x"], at["y"], at["x"] + 80, at["y"] + 50)
        after_pts = wait_for(lambda: (lambda g: g if g != before_pts else None)(doc(f"findings/{rect['id']}")["geometry"]["points"]))
        check(f"moved: its points shifted together (viewer: {page.evaluate('() => window.__ev')})", after_pts and abs((float(after_pts[0]) - float(before_pts[0])) - (float(after_pts[2]) - float(before_pts[2]))) < 0.5)

        print("Measure and set the scale")
        page.keyboard.press("Escape"); page.keyboard.press("m")
        drag(cx - 200, cy + 150, cx + 200, cy + 150)
        check("the measurement shows in pixels", "px" in page.locator(".measure").inner_text())
        page.locator(".measure input[type=number]").fill("500")
        page.locator(".measure").get_by_role("button", name="Set scale").click(); page.wait_for_timeout(3000)
        ev = doc(f"evidence/images_{IMAGE}")
        check("the image's scale saved", float(ev.get("scale", {}).get("mmPerPx", 0)) > 0)
        check("its findings measured in millimetres", wait_for(lambda: doc(f"findings/{rect['id']}").get("measurements", {}).get("lengthMm")))

        print("The classic canvas changes a finding")
        polys = polygons_of(rect["annotationId"])
        for x in polys:
            if x["id"] == rect["polygonId"]:
                x["sensitive"] = "1"
        db.merge("annotations", rect["annotationId"], {"polygons": polys})
        check("the finding follows", wait_for(lambda: doc(f"findings/{rect['id']}").get("severity") == 1))
        page.goto(f"{APP}/dashboard/projects/{PROJECT}/review?item=images_{IMAGE}&finding={rect['id']}", wait_until="load")
        page.wait_for_selector("app-finding-panel .fp__levels", timeout=30000); page.wait_for_timeout(1500)
        check("a link to the finding opens it, showing the change", panel.locator(".fp__levels button.on").inner_text().strip() == "Minor")

        print("Delete")
        page.locator("app-image-viewer .iv").focus(); page.keyboard.press("Delete"); page.wait_for_timeout(800)
        page.locator("mat-dialog-container").get_by_role("button", name="Delete").click(); page.wait_for_timeout(2500)
        check("finding removed, and from the annotation", not doc(f"findings/{rect['id']}")
              and wait_for(lambda: not any(x["id"] == rect["polygonId"] for x in polygons_of(rect["annotationId"]))))

        print("An AI detection marked wrong")
        polys = polygons_of(ANN)
        ai = polys[0]; ai["confidence"] = 0.87
        db.merge("annotations", ANN, {"polygons": polys})
        ai_id = f"{ANN}_{ai['id']}"
        check("detection's confidence on the finding", wait_for(lambda: doc(f"findings/{ai_id}").get("confidence") == 0.87))
        page.keyboard.press("Escape"); page.wait_for_timeout(300)
        page.locator(f".frow[data-id='{ai_id}']").click(); page.wait_for_timeout(1500)
        check("panel says it is an AI detection", "AI detection · 87% confident" in panel.inner_text())
        panel.get_by_role("button", name="Wrong").click(); page.wait_for_timeout(500)
        panel.locator(".fp__reason").first.click(); page.wait_for_timeout(3000)     # why it is wrong (relearning step 1)
        fb = [d for d in query("ai_feedback", "findingId", ai_id)]
        check("kept as feedback for the AI and removed", len(fb) == 1 and not doc(f"findings/{ai_id}"))

        print("Tags and history across inspections")
        # (every tag choice is the tag tree picker: searched, then the first match taken)
        page.locator(".item app-evidence-panel .ev__add [data-part=tag-picker]").click()
        page.locator("[data-field=tag-search]").fill("Blade C (e2e)"); page.locator("[data-field=tag-search]").press("Enter"); page.wait_for_timeout(2500)
        db.merge("evidence", prev_ev["id"], {"manualTagIds": [TAG]})
        page.wait_for_timeout(4000)
        tl = page.locator("app-tag-timeline")
        check("timeline follows the tag over both inspections", "Blade C (e2e)" in tl.locator("[data-part=history-tag]").inner_text()
              and wait_for(lambda: tl.locator(".tl__col").count() >= 2, 15))
        page.screenshot(path="/out/review-3-timeline.png")
        tl.locator(".tl__col").first.locator(".tl__items button").first.click()
        page.wait_for_url(re.compile(f".*/projects/{PREVIOUS}/review.*"), timeout=15000); page.wait_for_timeout(4000)
        check("opens the other inspection's image in its workspace", page.locator(".nav__item.active").get_attribute("data-id") == prev_ev["id"])

        print("Snapshot of an area")
        page.goto(f"{APP}/dashboard/projects/{PROJECT}/review?item=images_{IMAGE}", wait_until="load")
        page.wait_for_selector("app-image-viewer canvas", timeout=30000); page.wait_for_timeout(3000)
        page.keyboard.press("s")
        drag(cx - 100, cy - 100, cx + 100, cy + 50)
        page.screenshot(path="/out/review-snapshot.png")
        snap = wait_for(lambda: [d for d in query("images", "projectId", PROJECT) if d["id"] not in images_before
                                 and d.get("parentImgId") == IMAGE and d.get("mediumFileUrl")], 60)
        check("the snapshot is an image of the inspection, linked to its image", len(snap) == 1)
        if snap:
            sid = snap[0]["id"]
            sev = wait_for(lambda: doc(f"evidence/images_{sid}") or None, 30)
            check("at the image's tags", sev and sev.get("kind") == "snapshot" and TAG in sev.get("tagIds", []))
            check("listed in the workspace", wait_for(lambda: page.locator(f".nav__item[data-id='images_{sid}']").count() == 1, 15))
            check("it records where on the image it was taken", (sev or {}).get("area", {}).get("w", 0) > 10)
            page.locator(f".nav__item[data-id='images_{sid}'] .nav__open").click(); page.wait_for_timeout(2500)
            img_name = doc(f"images/{IMAGE}")["fileName"]
            check("the snapshot says which image it was taken from", f"Snapshot of {img_name}" in page.locator(".item .parent").inner_text())
            page.locator(".item .parent a").click(); page.wait_for_timeout(2000)
            check("and opens it", page.locator(".nav__item.active").get_attribute("data-id") == f"images_{IMAGE}")
            check("the original lists it among its snapshots", page.locator(".item app-evidence-panel .ev__child").filter(has_text="snapshot").count() >= 1)

        print("Mark reviewed and go on")
        page.locator(f".nav__item[data-id='images_{IMAGE}']").click(); page.wait_for_timeout(1500)
        first = page.locator(".nav__item.active").get_attribute("data-id")
        page.get_by_role("button", name="Mark reviewed, next").click(); page.wait_for_timeout(2500)
        check("image marked reviewed and the next one open", doc(f"evidence/images_{IMAGE}").get("reviewStatus") == "reviewed"
              and page.locator(".nav__item.active").get_attribute("data-id") != first)
        page.keyboard.press("ArrowLeft"); page.wait_for_timeout(1000)
        check("← goes back", page.locator(".nav__item.active").get_attribute("data-id") == first)

        print("A video")
        img = doc(f"images/{IMAGE}")
        db.put("videos", "e2e-review-video", {"projectId": PROJECT, "fileName": "Tower climb (e2e) 2023-10-07_173829_a_long_file_name_from_the_rov_camera.mp4", "fileUrl": img["fileUrl"],
                                              "posterImage": img["thumbFileUrl"], "folderPath": img.get("folderPath", ""), "deleted": False})
        check("listed in its data set, marked as a video", wait_for(lambda: page.locator(".nav__item[data-id='videos_e2e-review-video']").count() == 1, 20)
              and page.locator(".nav__item[data-id='videos_e2e-review-video'] .item-icon").get_attribute("aria-label") == "Video")
        nav.locator(".nav__quick").get_by_role("button", name=re.compile("More filters")).click()
        nav.locator(".fgroup", has_text="Show").locator("label", has_text="Videos").locator("input").check(); page.wait_for_timeout(500)
        shown = nav.locator(".nav__item").evaluate_all("l => l.map(e => e.dataset.id)")
        check(f"the Videos filter shows only videos ({len(shown)})", "videos_e2e-review-video" in shown and all(i.startswith("videos_") for i in shown))
        nav.locator(".nav__chips").get_by_role("button", name="Clear").click()
        check("a long name doesn't widen the list (all three groupings stay in view)",
              page.evaluate("() => document.querySelector('.nav').scrollWidth <= document.querySelector('app-review-navigator').clientWidth + 1")
              and page.locator(".nav__modes button", has_text="Time").is_visible())
        page.locator(".nav__item[data-id='videos_e2e-review-video'] .nav__open").click(); page.wait_for_timeout(2000)
        check("opens in the player with frame capture and narration", page.locator(".rw__view video").count() == 1
              and page.get_by_role("button", name=re.compile("Capture this frame")).count() == 1 and page.locator(".item app-evidence-panel textarea").count() == 1)
        check(f"one live connection at a time after opening many items and panels (at most {live['most']} open; {len(sockets)} page loads)", live["most"] == 1)
        page.screenshot(path="/out/review-4-video.png")
    except Exception:
        page.screenshot(path="/out/review-failed.png", full_page=True)
        raise
    finally:
        print("errors:", errors[:5])
        b.close()
        db.delete("videos", "e2e-review-video"); db.delete("evidence", "videos_e2e-review-video")
        c = s3_client()
        for d in query("images", "projectId", PROJECT):
            if d["id"] not in images_before:
                for k in ("fileUrl", "thumbFileUrl", "mediumFileUrl"):
                    if isinstance(d.get(k), str) and d[k] and not d[k].startswith("http"):
                        c.delete_object(Bucket="deepdive", Key=d[k])
                db.delete("images", d["id"]); db.delete("evidence", f"images_{d['id']}")
        for d in query("ai_feedback", "projectId", PROJECT):
            db.delete("ai_feedback", d["id"])
        for d in query("findings", "projectId", PROJECT):
            if d.get("origin") == "workspace" and d["id"] not in findings_before:
                db.delete("findings", d["id"])
        time.sleep(3)
        for id, fields in saved_annotations.items():
            fields = dict(fields); fields.pop("id", None)
            db.put("annotations", id, fields)
        keys = ["manualTagIds", "excludedTagIds", "reviewStatus", "scale"]
        for id, fields in saved_evidence.items():
            cur = db.get("evidence", id)
            if cur is None: continue
            for k in keys:
                if k in fields: cur[k] = fields[k]
                else: cur.pop(k, None)
            db.put("evidence", id, cur)
        db.delete("asset_tags", TAG)

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if results and all(results) else "FAIL")
