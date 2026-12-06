"""Deleting images in the review workspace: a few chosen in the list (the selection's bar above the list, all its
actions in view) and the one being looked at (its Details panel). Deleted images are kept as deleted (deleted: true)
and leave the list. On the new stack (Keycloak sign-in, the API on Postgres).

Needs the new stack and the demo data. Signs in as tester@example.com (owner); removes everything it makes.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \\
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c \\
      "pip install -q playwright==1.49.0 requests boto3 'psycopg[binary]==3.2.3' && python /smoke/review_delete_smoke.py"
"""
import re, sys, time

from playwright.sync_api import sync_playwright
from stack import APP, PEOPLE, Records, delete_at, doc_at, now, open_signed_in, put_at

ASSET = "demo-turbine-b07"; ORG = "example.com"; PROJECT = "e2e-delete"
FOLDER = f"projects/{PROJECT}/folders/e2e-delete-set"
IDS = [f"e2e-del-{k}" for k in range(5)]
db = Records()
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}")


def put(path, data):
    put_at(db, path, data)


def doc(path):
    return doc_at(db, path) or {}


def wait_for(fn, seconds=25):
    end = time.time() + seconds
    while time.time() < end:
        v = fn()
        if v:
            return v
        time.sleep(1)
    return fn()


owner = PEOPLE["tester@example.com"]
demo = doc(f"images/{sorted(db.ids('images', 'projectId', 'demo-demo-tur-2026'))[0]}")
put(f"projects/{PROJECT}", {"name": "Deleting images (e2e)", "assetId": ASSET, "domain": ORG, "projectType": "visual", "inspectionDate": "2026-07-04",
                            "createdBy": owner, "deleted": False, "people": {owner: {"role": "owner", "readonly": False}}})
put(FOLDER, {"name": "Delete test (e2e)", "kind": "dataset", "dataType": "rgb", "createdAt": now()})
for k, iid in enumerate(IDS):
    put(f"images/{iid}", {"projectId": PROJECT, "folderPath": FOLDER, "fileName": f"DEL_{k:04d}.jpg", "fileUrl": demo["fileUrl"], "mediumFileUrl": demo["mediumFileUrl"],
                          "thumbFileUrl": demo["thumbFileUrl"], "mediumFileSize": {"width": 1280, "height": 1024}, "deleted": False})
time.sleep(5)     # the jobs make the images' evidence

with sync_playwright() as p:
    b = p.chromium.launch()
    ctx, page, errors = open_signed_in(b, "tester@example.com", viewport={"width": 1440, "height": 900}, wait_ms=2000, accept_dialogs=False)
    try:
        page.goto(f"{APP}/dashboard/projects/{PROJECT}/review", wait_until="load")
        items = page.locator(".nav__item")
        check("the five images are listed", wait_for(lambda: items.count() == 5, 60))

        print("A few chosen in the list")
        items.filter(has_text="DEL_0001").locator("input.sel").check()
        items.filter(has_text="DEL_0002").locator("input.sel").check()
        bar = page.locator(".nav__bulk")
        delete = bar.get_by_role("button", name=re.compile("Delete"))
        box, view = (delete.bounding_box() or {}), page.viewport_size
        check(f"the selection's bar is above the list, Delete in view ({bar.inner_text().splitlines()[0] if bar.count() else ''})",
              bar.count() == 1 and delete.is_visible() and box.get("y", 9999) + box.get("height", 0) <= view["height"]
              and box.get("y", 9999) < page.locator(".nav__list").bounding_box()["y"])
        page.screenshot(path="/out/delete-1-selected.png")
        delete.click()
        page.get_by_role("button", name="Delete").last.click()
        check("both deleted (kept as deleted)", wait_for(lambda: doc(f"images/{IDS[1]}").get("deleted") is True and doc(f"images/{IDS[2]}").get("deleted") is True, 20))
        check("and gone from the list", wait_for(lambda: items.count() == 3, 30))

        print("The one being looked at")
        items.filter(has_text="DEL_0003").locator(".nav__open").click()
        side = page.locator(".rw__side")
        btn = side.get_by_role("button", name=re.compile("Delete image"))
        check("its Details panel offers deleting it", wait_for(lambda: btn.count() == 1, 15))
        btn.click()
        page.get_by_role("button", name="Delete").last.click()
        check("deleted", wait_for(lambda: doc(f"images/{IDS[3]}").get("deleted") is True, 20))
        check("the next image is shown, the list has two left", wait_for(lambda: items.count() == 2 and "DEL_0003" not in side.inner_text(), 30))
        check("the others are untouched", not doc(f"images/{IDS[0]}").get("deleted") and not doc(f"images/{IDS[4]}").get("deleted"))
        check("no page errors", not errors)
    finally:
        b.close()
        time.sleep(3)    # (the jobs' last updates)
        for coll in ("evidence", "images", "findings", "annotations", "activity"):
            for i in db.ids(coll, "projectId", PROJECT): db.delete(coll, i)
        for path in (FOLDER, f"projects/{PROJECT}"):
            delete_at(db, path)

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
sys.exit(0 if all(results) else 1)
