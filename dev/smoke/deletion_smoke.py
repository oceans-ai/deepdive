"""Deleting assets and inspections (functions/src/deletion.ts): by their creator or an organisation owner or admin,
only while nothing has been added. A made-up asset created by the tester with two inspections, one holding an image
in a data set: the inspection with data can't be deleted and says, under the button, what and where; the empty one is
deleted from its details page; the asset is blocked while an inspection holds data (linking to it), then deleted once
it doesn't (its empty inspection with it). As an organisation owner the tester may delete an empty inspection someone
else created; an older inspection without a recorded creator counts its owner. A made-up engineer who didn't create
them sees no delete section and is refused by the API. Organisation allowances are given back (the jobs' counters).

On the new stack (Keycloak sign-in, the API on Postgres: GET /v1/deletion/:kind/:id, DELETE /v1/inspections/:id and
/v1/assets/:id). Signs in as tester@example.com; removes everything it makes. Screenshots go to /out.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \\
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c \\
      "pip install -q playwright==1.49.0 requests boto3 'psycopg[binary]==3.2.3' && python /smoke/deletion_smoke.py"
"""
import re, time

from playwright.sync_api import sync_playwright
from stack import APP, PEOPLE, Records, api, delete_at, doc_at, ensure_person, now as stamp, open_signed_in, put_at, remove_person, sign_in

ORG = "example.com"
ASSET, OTHER, P_EMPTY, P_DATA, P_OTHER, P_LEGACY, IMG = ("e2e-del-asset", "e2e-del-other", "e2e-del-empty", "e2e-del-data", "e2e-del-other-insp",
                                                          "e2e-del-legacy", "e2e-del-img")
ENGINEER = "deletion-engineer@made-up.example"
db = Records()
results = []


def check(what, ok):
    results.append(bool(ok))
    print(("  PASS  " if ok else "  FAIL  ") + what)


def put(path, data):
    put_at(db, path, data)


def doc(path):
    return doc_at(db, path) or {}


def wait_for(fn, seconds=20):
    end = time.time() + seconds
    while time.time() < end:
        try:
            if fn():
                return True
        except Exception:
            pass
        time.sleep(0.5)
    return False


def url_becomes(page, pattern):
    """page.url only changes while Playwright handles events, so wait through Playwright."""
    try:
        page.wait_for_url(re.compile(pattern), timeout=30000)
        return True
    except Exception:
        return False


owner = PEOPLE["tester@example.com"]
demo = doc("assets/demo-turbine-b07")
before = doc(f"domain-users/{ORG}")
now = stamp()
for aid, name, by in ((ASSET, "Deletable asset (e2e)", owner), (OTHER, "Someone else's asset (e2e)", "someone-else")):
    put(f"assets/{aid}", {"assetName": name, "assetClass": "wind-turbine", "assetType": "wind-turbine", "domain": ORG, "companyId": demo.get("companyId"),
                          "siteId": demo.get("siteId"), "createdBy": by, "users": [owner], "deleted": False, "createdTime": now})
for pid, name, aid, by in ((P_EMPTY, "Empty inspection (e2e)", ASSET, owner), (P_DATA, "Inspection with data (e2e)", ASSET, owner),
                           (P_OTHER, "Someone else's inspection (e2e)", OTHER, "someone-else")):
    put(f"projects/{pid}", {"name": name, "assetId": aid, "domain": ORG, "projectType": "visual", "inspectionDate": "2026-06-01", "createdBy": by,
                            "deleted": False, "people": {owner: {"role": "owner", "readonly": False}}})
put(f"projects/{P_LEGACY}", {"name": "Older inspection (e2e)", "assetId": OTHER, "domain": ORG, "projectType": "visual", "deleted": False,
                             "people": {owner: {"role": "owner", "readonly": False}}})       # made before createdBy was recorded
put(f"projects/{P_DATA}/folders/e2e-flight", {"name": "Flight A (e2e)", "kind": "dataset", "createdAt": now})
put(f"images/{IMG}", {"projectId": P_DATA, "fileName": "e2e.jpg", "deleted": False, "folderPath": f"projects/{P_DATA}/folders/e2e-flight"})
# a made-up engineer of the organisation, a member of the other inspection, who created nothing
eng_uid = ensure_person(ENGINEER, "local-dev-password", "Deletion", "Engineer")
eng_token = sign_in(ENGINEER)
put(f"users/{eng_uid}", {"email": ENGINEER, "displayName": "Deletion Engineer", "domain": ORG})
org = doc(f"organisations/{ORG}")
org_roles0, members0 = dict(org.get("roles", {})), list(org.get("memberIds", []))
db.merge("organisations", ORG, {"roles": {**org_roles0, eng_uid: "engineer"}, "memberIds": members0 + [eng_uid]})
put(f"projects/{P_OTHER}", {**doc(f"projects/{P_OTHER}"), "people": {owner: {"role": "owner", "readonly": False}, eng_uid: {"role": "editor", "readonly": False}}})
# creating them counts them (the jobs' counters): wait for the counters, then take them as the start
wait_for(lambda: doc(f"domain-users/{ORG}").get("projects", 0) >= before.get("projects", 0) + 4
         and doc(f"domain-users/{ORG}").get("assets", 0) >= before.get("assets", 0) + 2, 30)
quota0 = doc(f"domain-users/{ORG}")
token = sign_in("tester@example.com")

with sync_playwright() as p:
    b = p.chromium.launch()
    ctx, page, errors = open_signed_in(b, "tester@example.com", viewport={"width": 1400, "height": 1000}, wait_ms=3000, accept_dialogs=False)
    try:
        sec = page.locator("app-delete-record section")

        print("An inspection with data")
        page.goto(f"{APP}/dashboard/projects/{P_DATA}/details", wait_until="load")
        why = sec.locator(".why")
        check("its button is disabled", wait_for(lambda: sec.count() == 1 and sec.get_by_role("button", name=re.compile("Delete")).is_disabled(), 20))
        check("under it: why, what and where", wait_for(lambda: "Disabled because this inspection still holds data" in why.inner_text()
              and '1 image — Review, data sets: "Flight A (e2e)" (1)' in why.inner_text(), 10))
        page.screenshot(path="/out/delete-1-blocked.png", full_page=True)

        print("The empty inspection")
        page.goto(f"{APP}/dashboard/projects/{P_EMPTY}/details", wait_until="load")
        check("deletable by its creator", wait_for(lambda: sec.count() == 1 and "As its creator you can delete it" in sec.inner_text(), 20))
        sec.get_by_role("button", name=re.compile("Delete")).click()
        page.get_by_role("button", name="Delete", exact=True).last.click()
        check("deleted: back on its asset", url_becomes(page, rf".*/assets/{ASSET}/activities.*"))
        d = doc(f"projects/{P_EMPTY}")
        check("marked deleted (kept, hidden)", d.get("deleted") is True and d.get("deletedBy") == owner and d.get("deletedDate"))
        check("the allowance given back", doc(f"domain-users/{ORG}").get("projects") == quota0.get("projects", 0) - 1)

        print("The asset")
        page.goto(f"{APP}/dashboard/assets/{ASSET}/details", wait_until="load")
        check("blocked while an inspection holds data, linking to it", wait_for(lambda: sec.count() == 1
              and 'the inspection "Inspection with data (e2e)" holds 1 image' in sec.locator(".why").inner_text()
              and sec.locator(".why a", has_text="Open it").get_attribute("href").endswith(f"/projects/{P_DATA}/details"), 20))
        db.delete("images", IMG); time.sleep(2)
        page.reload(wait_until="load")
        check("deletable once its inspections are empty", wait_for(lambda: "As its creator you can delete it" in sec.inner_text() and "1 inspection is empty" in sec.inner_text(), 20))
        page.screenshot(path="/out/delete-2-asset.png", full_page=True)
        sec.get_by_role("button", name=re.compile("Delete")).click()
        check("the confirmation says the inspection goes too", wait_for(lambda: "Its 1 empty inspection will be deleted too" in page.locator("mat-dialog-container").inner_text(), 5))
        page.get_by_role("button", name="Delete", exact=True).last.click()
        check("deleted: back on its site", url_becomes(page, r".*/sites/.*"))
        check("asset and inspection marked deleted", doc(f"assets/{ASSET}").get("deleted") is True and doc(f"projects/{P_DATA}").get("deleted") is True)
        check("allowances given back", doc(f"domain-users/{ORG}").get("assets") == quota0.get("assets", 0) - 1
              and doc(f"domain-users/{ORG}").get("projects") == quota0.get("projects", 0) - 2)

        print("Created by someone else")
        _, c = api(token, "GET", f"/deletion/inspection/{P_LEGACY}")
        check(f"an older inspection without a recorded creator: its owner counts as creator ({c})", c.get("isCreator") is True and c.get("canDelete") is True)
        sc, c = api(eng_token, "GET", f"/deletion/inspection/{P_OTHER}")
        s1, m1 = api(eng_token, "DELETE", f"/inspections/{P_OTHER}")
        s2, m2 = api(eng_token, "DELETE", f"/assets/{OTHER}")
        # the demo organisation is on grants: a team place (people) without a role grant can't change the inspection at all,
        # so the check itself is refused (403) rather than answering mayDelete: false
        check(f"an engineer who didn't create them: not offered, refused ({sc} {c.get('mayDelete')}, {s1} {m1}, {s2})",
              (c.get("mayDelete") is False or sc == 403) and s1 == 403 and s2 == 403)
        page.goto(f"{APP}/dashboard/projects/{P_OTHER}/details", wait_until="load")
        check("an organisation owner may delete someone else's empty inspection", wait_for(lambda: sec.count() == 1
              and "As an owner or admin of the organisation you can delete it" in sec.inner_text(), 20))
        sec.get_by_role("button", name=re.compile("Delete")).click()
        page.get_by_role("button", name="Delete", exact=True).last.click()
        check("deleted", url_becomes(page, rf".*/assets/{OTHER}/activities.*") and doc(f"projects/{P_OTHER}").get("deleted") is True)
        check("no errors", not errors)
    except Exception:
        page.screenshot(path="/out/delete-failed.png", full_page=True)
        raise
    finally:
        print("errors:", errors[:5])
        b.close()
        time.sleep(3)     # (the jobs' last writes)
        for path in (f"images/{IMG}", f"projects/{P_DATA}/folders/e2e-flight", f"projects/{P_EMPTY}", f"projects/{P_DATA}", f"projects/{P_OTHER}",
                     f"projects/{P_LEGACY}", f"assets/{ASSET}", f"assets/{OTHER}", f"users/{eng_uid}"):
            delete_at(db, path)
        for pid in (P_EMPTY, P_DATA, P_OTHER, P_LEGACY):
            db.db.execute("delete from records where kind in ('activity', 'evidence') and data->>'projectId' = %s", (pid,))
        db.merge("organisations", ORG, {"roles": org_roles0, "memberIds": members0})
        remove_person(ENGINEER)
        # the counters as they were before the test
        db.merge("domain-users", ORG, {"assets": before.get("assets", 0), "projects": before.get("projects", 0)})

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if results and all(results) else "FAIL")
