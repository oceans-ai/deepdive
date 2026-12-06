"""Convergence (before thermal): the review workspace's filter bar and saved views, uploads into data sets (named,
moved, deleted), actions on several items, the Run AI menu offering the built-in detectors only, report groups converted to
views, and the classic image screens
retired (old links open the review workspace).

On the new stack (Keycloak sign-in, the API on Postgres, uploads through the API's signed links to the S3 store, the
jobs worker making images' evidence). Needs the demo data. Signs in as tester@example.com (owner)
on the demo turbine's 2026 inspection. Puts back what it changes and removes what it makes. Screenshots go to /out.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \
      mcr.microsoft.com/playwright/python:v1.49.0-noble \
      bash -c "pip install -q playwright==1.49.0 requests boto3 'psycopg[binary]==3.2.3' && python /smoke/convergence_smoke.py"
"""
import json, re, time, urllib.request
from stack import APP, PROJECT, Records, api, browser_sign_in, doc_at, put_at, record_of, s3_client, s3_get, sign_in
from playwright.sync_api import sync_playwright

ASSET = "demo-turbine-b07"; ORG = "example.com"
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


def folders():
    return query("datasets", "projectId", PROJECT)


def confirm_upload(page, seconds=8):
    """Uploads are sorted by camera first (since c009959): confirm the dialog when it opens."""
    dlg = page.locator("app-upload-sort-dialog")
    end = time.time() + seconds
    while time.time() < end and dlg.count() == 0:
        time.sleep(0.5)
    if dlg.count():
        dlg.get_by_role("button", name=re.compile(r"^Upload \d+ files?$")).click()


def open_details(group):
    """A data set's details (note, cameras, conditions) are folded behind its summary line (a85ea37): unfold them."""
    b = group.locator("xpath=..").locator("button.info")   # beside the group header, in the same item
    if b.count() and b.first.get_attribute("aria-expanded") != "true":
        b.first.click(); time.sleep(0.4)


def wait_for(fn, seconds=30):
    end = time.time() + seconds
    while time.time() < end:
        v = fn()
        if v: return v
        time.sleep(1)
    return fn()


# set-up: a tag, an AI-enabled class with a model, a report template and project details, a report group
saved_evidence = {d["id"]: d for d in query("evidence", "projectId", PROJECT)}
images_before = {d["id"] for d in query("images", "projectId", PROJECT)}
folders_before = {d["id"] for d in folders()}
tags_doc = query("tags", "projectId", PROJECT)[0]
tags_saved = json.loads(json.dumps(tags_doc["tags"]))   # a copy: the classes are changed below
dc_saved = db.get("domain_control", ORG)
TAG = "e2e-conv-tag"
db.put("asset_tags", TAG, {"assetId": ASSET, "domain": ORG, "name": "Blade D (e2e)", "nameKey": "blade d (e2e)", "kind": "component", "source": "manual", "placements": []})
classes = json.loads(json.dumps(tags_doc["tags"]))
for c in classes:
    if c.get("tag") == "Crack":
        c["aiTag"] = True
db.merge("tags", tags_doc["id"], {"tags": classes})
if dc_saved is None:
    db.put("domain_control", ORG, {"features": {"aiEngine": True}})
else:
    db.merge("domain_control", ORG, {"features": {**(dc_saved.get("features") or {}), "aiEngine": True}})
db.put("reports", "e2e-template", {"projectId": PROJECT, "title": "Template (e2e)", "isTemplate": True, "isDefault": True, "docxURl": ""})
put_at(db, f"projects/{PROJECT}/initials/e2e-initials", {"projectName": "Turbine B07 2026 (e2e)", "createdTime": {"$time": "2026-06-10T09:00:00.000Z"}})
demo_images = sorted(d["id"] for d in query("images", "projectId", PROJECT) if not d.get("deleted"))
put_at(db, f"projects/{PROJECT}/image_groups/e2e-group", {"groupName": "Leading edge (e2e)", "images": [demo_images[0], demo_images[1]]})
img0 = doc(f"images/{demo_images[0]}")
jpeg = s3_get(img0["fileUrl"])
RUN = str(time.time())


def unique(data, tag):
    """The same picture with a comment of its own (a JPEG COM segment after SOI): uploads skip files already in the
    inspection (bf7ce06), and this one is copied from an image there."""
    text = f"e2e {tag} {RUN}".encode()
    return data[:2] + b"\xff\xfe" + (len(text) + 2).to_bytes(2, "big") + text + data[2:]

with sync_playwright() as p:
    b = p.chromium.launch()
    page = b.new_page(viewport={"width": 1440, "height": 1000})
    errors = []; page.on("pageerror", lambda e: errors.append(str(e)[:200]))
    try:
        browser_sign_in(page, "tester@example.com")
        page.goto(f"{APP}/dashboard/projects/{PROJECT}/review", wait_until="load")
        page.wait_for_selector("app-review-navigator .nav__item", timeout=30000); page.wait_for_timeout(2000)
        nav = page.locator("app-review-navigator")

        print("Filter bar and saved views")
        severe_imgs = {d["imageId"] for d in query("findings", "projectId", PROJECT) if d.get("condition") == "severe"
                       or (not d.get("condition") and (d.get("severity") or 0) >= 3)}
        check("quick filters are always shown", nav.locator(".nav__quick button").count() >= 5)
        nav.locator(".nav__quick").get_by_role("button", name=re.compile("More filters")).click()
        nav.locator(".fgroup", has_text="Condition").locator("label", has_text="Severe").locator("input").check(); page.wait_for_timeout(800)
        shown = nav.locator(".nav__item").count()
        check(f"Severe: only images with severe findings ({shown} of {len(severe_imgs)})", shown == len(severe_imgs) and "Severe" in nav.locator(".nav__chips").inner_text())
        nav.get_by_role("button", name="Save as a view").click()
        nav.locator(".nav__save input.input-field").fill("Severe (e2e)"); nav.locator(".nav__save").get_by_role("button", name="Save").click(); page.wait_for_timeout(2000)
        view = wait_for(lambda: [d for d in query("saved_views", "domain", ORG) if d.get("name") == "Severe (e2e)"]) or []   # saved through the API
        check("saved as a view for this inspection", len(view) == 1 and view[0].get("projectId") == PROJECT
              and (view[0].get("filter") or {}).get("conditions") == ["severe"])
        nav.locator(".nav__chips").get_by_role("button", name="Clear").click(); page.wait_for_timeout(500)
        check("cleared: everything again", nav.locator(".nav__item").count() > shown)
        nav.locator(".nav__views").select_option(label="Severe (e2e)"); page.wait_for_timeout(800)
        check("the view brings the filter back", nav.locator(".nav__item").count() == shown)
        nav.locator(".nav__views").select_option(index=0); nav.locator(".nav__quick").get_by_role("button", name=re.compile("Fewer")).click()

        print("Upload into a data set")
        page.set_input_files("app-review-navigator input[type=file]", files=[
            {"name": "e2e-a.jpg", "mimeType": "image/jpeg", "buffer": unique(jpeg, "a")}, {"name": "e2e-b.jpg", "mimeType": "image/jpeg", "buffer": unique(jpeg, "b")}])
        confirm_upload(page)
        new_set = wait_for(lambda: [d for d in folders() if d["id"] not in folders_before])
        check("a data set made for the upload", len(new_set) == 1 and new_set[0]["name"].startswith("Upload ") and new_set[0].get("kind") == "dataset")
        set_path = new_set[0]["id"] if new_set else ""
        up = wait_for(lambda: (lambda l: l if len(l) == 2 else None)([d for d in query("evidence", "projectId", PROJECT) if d.get("folderPath") == set_path]), 90)
        check("both images arrive in it", up and len(up) == 2)
        page.wait_for_timeout(2000)
        group = nav.locator(".nav__group", has_text=new_set[0]["name"]) if new_set else None
        check("listed with a summary (count)", group and "2 images" in group.inner_text())
        icon = group.locator(".dtype-icon").get_attribute("aria-label") if group else None
        check(f"typed as RGB images, shown by its icon ({icon})", (doc(set_path).get("dataType") or "") == "rgb" and icon == "RGB images")
        page.screenshot(path="/out/conv-1-upload.png")

        print("A file that can't be sent")
        block = {"on": True}
        def maybe_block(route):
            if block["on"] and route.request.method == "PUT" and b"e2e fail" in (route.request.post_data_buffer or b""):   # its own comment (unique())
                route.abort()
            else:
                route.continue_()
        page.route("http://localhost:8333/**", maybe_block)     # the S3 store's signed upload links
        page.locator(".nav__group", has_text=new_set[0]["name"]).get_by_role("button", name=re.compile("^Data set")).click()
        page.get_by_role("menuitem", name="Add files").click()
        page.set_input_files("app-review-navigator input[type=file]", files=[{"name": "e2e-fail.jpg", "mimeType": "image/jpeg", "buffer": unique(jpeg, "fail")}])
        confirm_upload(page)
        check("tried three times, then listed as not uploaded", wait_for(lambda: nav.locator(".nav__progress.failed").count() == 1, 150)
              and "e2e-fail.jpg" in nav.locator(".nav__progress.failed").inner_text())
        block["on"] = False
        # off before retrying: sync Playwright runs route handlers only during its own calls, and the wait below only
        # reads the database, so a routed upload would be held until it ended
        page.unroute("http://localhost:8333/**")
        nav.locator(".nav__progress.failed").get_by_role("button", name="Retry").click()
        in_set = lambda: [d for d in query("evidence", "projectId", PROJECT) if d.get("folderPath") == set_path]
        wait_for(lambda: len(in_set()) == 3, 150)   # sent, then its image and evidence records made by the jobs
        check(f"Retry sends it into the same data set ({len(in_set())} in it; {nav.locator('.nav__progress').all_inner_texts()})", len(in_set()) == 3)
        up = in_set()

        print("Name the data set, move and delete its items")
        group.get_by_role("button", name=re.compile("^Data set")).click()
        page.get_by_role("menuitem", name="Name, source, type and note").click()
        nav.locator(".nav__edit input[aria-label='Data set name']").fill("Blade walk day 1 (e2e)"); nav.locator(".nav__edit textarea[aria-label='Note']").fill("Rope access, wind 6 m/s")
        nav.locator(".nav__edit select[aria-label='Type of data']").select_option(label="X-ray")
        nav.locator(".nav__edit").get_by_role("button", name="Save").click(); page.wait_for_timeout(1500)
        d = doc(set_path)
        open_details(nav.locator(".nav__group", has_text="Blade walk day 1 (e2e)"))
        check(f"named and described ({d.get('name')!r}, {d.get('note')!r})", d.get("name") == "Blade walk day 1 (e2e)" and d.get("note") == "Rope access, wind 6 m/s"
              and "Rope access, wind 6 m/s" in nav.inner_text())
        xg = nav.locator(".nav__group", has_text="Blade walk day 1 (e2e)")
        check("its type changed: X-ray icon on the set and on its images", d.get("dataType") == "xray"
              and xg.locator(".dtype-icon").get_attribute("aria-label") == "X-ray"
              and nav.locator(".nav__item .item-icon[aria-label='X-ray image']").count() == 3)
        page.screenshot(path="/out/conv-1b-types.png")
        group = nav.locator(".nav__group", has_text="Blade walk day 1 (e2e)")
        group.get_by_role("button", name=re.compile("^Data set")).click(); page.get_by_role("menuitem", name=re.compile("Select all")).click()
        page.wait_for_timeout(300)
        check("bulk bar shows the selection", "3 selected" in nav.locator(".nav__bulk").inner_text())
        nav.locator(".nav__bulk select[aria-label='Move to a data set']").select_option(label="A new data set"); page.wait_for_timeout(3000)
        moved = [doc(f"evidence/{e['id']}") for e in up]
        check("moved to a new data set", all(m.get("folderPath") and m["folderPath"] != set_path for m in moved))
        target = moved[0].get("folderPath")
        page.wait_for_timeout(1500)
        tgroup = nav.locator(".nav__group").filter(has=page.locator(".gname", has_text=re.compile("^Data set ")))
        tgroup.first.get_by_role("button", name=re.compile("^Data set")).click(); page.get_by_role("menuitem", name=re.compile("Select all")).click()
        nav.locator(".nav__bulk").get_by_role("button", name="Delete").click()
        page.locator("mat-dialog-container").get_by_role("button", name="Delete").click(); page.wait_for_timeout(3000)
        check("deleted (kept as deleted, gone from the list)", all(doc(f"images/{e['source']['id']}").get("deleted") for e in up)
              and wait_for(lambda: not [x for x in query("evidence", "projectId", PROJECT) if x.get("folderPath") == target], 20))
        group.get_by_role("button", name=re.compile("^Data set")).click(); page.get_by_role("menuitem", name="Delete data set").click()
        page.locator("mat-dialog-container").get_by_role("button", name="Delete").click(); page.wait_for_timeout(2000)
        check("empty data set deleted", doc(set_path).get("deletedDate") and nav.locator(".nav__group", has_text="Blade walk day 1 (e2e)").count() == 0)

        print("Actions on several items")
        items = nav.locator(".nav__item")
        items.nth(0).locator("input.sel").check(); items.nth(2).locator("input.sel").click(modifiers=["Shift"]); page.wait_for_timeout(300)
        check("shift-click selects the range", "3 selected" in nav.locator(".nav__bulk").inner_text())
        chosen = [items.nth(i).get_attribute("data-id") for i in range(3)]
        from stack import pick_tag
        pick_tag(nav.locator(".nav__bulk [data-part=bulk-tag]"), "Blade D (e2e)"); page.wait_for_timeout(2500)
        check("all three put at the tag", wait_for(lambda: all(TAG in doc(f"evidence/{i}").get("tagIds", []) for i in chosen), 20))
        for i in range(3): items.nth(i).locator("input.sel").check()
        nav.locator(".nav__bulk").get_by_role("button", name="Reviewed", exact=True).click()
        check("all three marked reviewed", wait_for(lambda: all(doc(f"evidence/{i}").get("reviewStatus") == "reviewed" for i in chosen), 20))

        print("Run the AI")
        items.nth(0).locator(".nav__open").click(); page.wait_for_timeout(2500)
        page.get_by_role("button", name=re.compile("Run AI")).click(); page.wait_for_timeout(300)
        names = [n.strip().lower() for n in page.get_by_role("menuitem").all_inner_texts()]
        # the old AI engine (services/diveintegration) is retired: the built-in detectors and the checker only
        check(f"the menu offers the built-in detectors, not the retired engine ({len(names)} items)",
              any("first look: this image" in n for n in names) and not any(n in ("this image", "all images of this inspection") for n in names))
        page.keyboard.press("Escape"); page.wait_for_timeout(300)

        print("Report groups become saved views")
        from stack import as_operator
        back = as_operator()   # platform-wide routes are the operators' (security review T11)
        out = api(sign_in("platform-admin@example.com"), "POST", "/admin/backfill/views", {}, timeout=120)[1]
        back()
        gv = doc(f"saved_views/group_{PROJECT}_e2e-group")
        check(f"converted ({out.get('groups')} groups)", gv.get("name") == "Leading edge (e2e)" and gv.get("legacyGroupId") == "e2e-group"
              and sorted(gv.get("filter", {}).get("itemIds", [])) == sorted([f"images_{demo_images[0]}", f"images_{demo_images[1]}"]))
        page.wait_for_timeout(1500)
        check("listed as a view", nav.locator(".nav__views option", has_text="Leading edge (e2e)").count() == 1)

        # (report sections per tag, by condition and from a saved view were the Word report editor's: retired in the
        # reports plan, R8; the report engine's tables filter findings by severity and the like instead)

        print("The classic image screens are retired")
        page.goto(f"{APP}/dashboard/projects/{PROJECT}", wait_until="load"); page.wait_for_timeout(4000)
        check("no classic tab; the inspection opens on Review", "/review" in page.url
              and not any("classic" in t.lower() for t in page.locator(".ws-tabs a").all_inner_texts()))
        page.goto(f"{APP}/dashboard/projects/{PROJECT}/images/{demo_images[0]}", wait_until="load"); page.wait_for_timeout(4000)
        check("an old image link opens Review on it", f"item=images_{demo_images[0]}" in page.url)
    except Exception:
        page.screenshot(path="/out/conv-failed.png", full_page=True)
        raise
    finally:
        print("errors:", errors[:5])
        b.close()

        def step(what, fn):
            """Each step on its own: one that fails (a timeout while the stack is busy) doesn't skip the rest."""
            try:
                fn()
            except Exception as e:
                print(f"  cleanup: {what} not done ({e})")

        # the shared demo settings first: later tests (review_smoke) depend on them
        step("classes", lambda: db.merge("tags", tags_doc["id"], {"tags": tags_saved}))
        step("organisation settings", lambda: db.put("domain_control", ORG, dc_saved) if dc_saved else db.delete("domain_control", ORG))
        for path in ["reports/e2e-template", f"projects/{PROJECT}/initials/e2e-initials",
                     f"projects/{PROJECT}/image_groups/e2e-group", f"asset_tags/{TAG}", f"saved_views/group_{PROJECT}_e2e-group"]:
            step(path, lambda path=path: db.delete(*record_of(path)))
        keys = ["manualTagIds", "excludedTagIds", "reviewStatus"]

        def put_back(id, was):
            cur = db.get("evidence", id)
            if cur is not None:
                for k in keys:
                    if k in was: cur[k] = was[k]
                    else: cur.pop(k, None)
                db.put("evidence", id, cur)
        for id, was in saved_evidence.items():
            step(id, lambda id=id, was=was: put_back(id, was))
        step("views", lambda: [db.delete("saved_views", d["id"]) for d in query("saved_views", "domain", ORG) if "(e2e)" in (d.get("name") or "")])

        def drop_image(d):
            c = s3_client()
            for k in ("fileUrl", "thumbFileUrl", "mediumFileUrl"):
                if isinstance(d.get(k), str) and d[k] and not d[k].startswith("http"):
                    c.delete_object(Bucket="deepdive", Key=d[k])
            db.delete("images", d["id"]); db.delete("evidence", f"images_{d['id']}")
        step("images", lambda: [drop_image(d) for d in query("images", "projectId", PROJECT) if d["id"] not in images_before])
        step("data sets", lambda: [db.delete("datasets", d["id"]) for d in folders() if d["id"] not in folders_before])
        step("reports", lambda: [db.delete("reports", d["id"]) for d in query("reports", "reportData.projectId", PROJECT) if (d.get("reportData") or {}).get("name") == "Sections (e2e)"])

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if results and all(results) else "FAIL")
