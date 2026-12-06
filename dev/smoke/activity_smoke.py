"""Comments, notifications and history (phase 5): a comment mentioning someone on a finding, their notification (and
email), opening it from the bell, a reply, assigning the finding, a change of severity, the history kept by the
server, resolving the thread, the inspection's Activity tab, a data set's comments and the daily summary.

On the new stack (Keycloak sign-in, the API on Postgres, the jobs worker writing notifications, history and the
emails, sent to Mailpit). Needs the demo data. Two people: tester@example.com (owner) and
engineer@example.com, added to the demo 2026 inspection's team for the test (through the API: on an organisation moved to
grants, a grant on the inspection). Puts back what it changes and removes what it
makes. Screenshots go to /out.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \
      mcr.microsoft.com/playwright/python:v1.49.0-noble \
      bash -c "pip install -q playwright==1.49.0 requests boto3 'psycopg[binary]==3.2.3' && python /smoke/activity_smoke.py"
"""
import json, re, time
from stack import PEOPLE, PROJECT, APP, Records, api, browser_sign_in, clear_mail, mail_with, now, sign_in
from playwright.sync_api import sync_playwright

db = Records()
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}")


def docs(kind, field, value):
    return [dict(_id=i, **d) for i, d in db.where(kind, field, value)]


def all_mail():
    """Every mail record's id (the emails the platform queued; the jobs send them to Mailpit)."""
    return {r[0] for r in db.db.execute("select id from records where kind = 'mail'").fetchall()}


def wait_for(fn, seconds=25):
    end = time.time() + seconds
    while time.time() < end:
        v = fn()
        if v: return v
        time.sleep(1)
    return fn()


tester = PEOPLE["tester@example.com"]
eng, eng_doc = db.where("users", "email", "engineer@example.com")[0]
ENG = eng_doc.get("displayName") or "engineer@example.com"   # the access test may reset it to the address
proj = db.get("projects", PROJECT)
# as an invitation does (addMembersToProjectandAsset): on the inspection and its asset
ASSET = proj["assetId"]
MEMBERSHIP = f"{proj.get('ownerOrg') or proj.get('domain')}--{eng}"
had_membership = db.get("memberships", MEMBERSHIP)
asset_users = (db.get("assets", ASSET) or {}).get("users")
db.merge("assets", ASSET, {"users": (asset_users or []) + [eng]})
db.merge("users", eng, {"notifyEmail": "each"})
# on the team as an invitation leaves them (the API: on an organisation moved to grants, a grant on the inspection)
TOKEN = sign_in("tester@example.com")
s_, d_ = api(TOKEN, "POST", f"/inspections/{PROJECT}/people", {"userId": eng, "role": "editor"})
assert s_ == 200, (s_, d_)
time.sleep(3)
# one not severe already (the test makes it Severe), tied to its annotation
finding = next(f for f in docs("findings", "projectId", PROJECT) if (f.get("severity") or 0) < 3 and f.get("annotationId") and not f.get("deleted"))
FID, IMAGE = finding["_id"], finding["imageId"]
ANN = finding["annotationId"]
ann_saved = db.get("annotations", ANN)
finding_saved = db.get("findings", FID)
started = time.strftime("%Y-%m-%dT%H:%M:%S", time.gmtime())
mail_before = set(all_mail())

with sync_playwright() as p:
    b = p.chromium.launch()
    ctx1 = b.new_context(viewport={"width": 1440, "height": 1000})
    ctx2 = b.new_context(viewport={"width": 1440, "height": 1000})
    me, other = ctx1.new_page(), ctx2.new_page()
    errors = []; me.on("pageerror", lambda e: errors.append(str(e)[:200])); other.on("pageerror", lambda e: errors.append(str(e)[:200]))
    try:
        browser_sign_in(me, "tester@example.com"); browser_sign_in(other, "engineer@example.com")

        print("A comment mentioning someone")
        me.goto(f"{APP}/dashboard/projects/{PROJECT}/review?item=images_{IMAGE}&finding={FID}", wait_until="load")
        me.wait_for_selector("app-finding-panel", timeout=30000); me.wait_for_timeout(1500)
        me.locator(".side-tabs button", has_text="Comments").click(); me.wait_for_timeout(800)
        box = me.locator("app-comments textarea").first
        box.click(); box.type("Can you check the extent of this? @" + ENG[:4], delay=20); me.wait_for_timeout(600)
        # the people list loads when the comments open; the suggestions follow it (comments.component.ts)
        for _ in range(16):
            if me.locator("app-comments .suggest button", has_text=ENG).count(): break
            me.wait_for_timeout(500)
        check("people are suggested as you type @", me.locator("app-comments .suggest button", has_text=ENG).count() == 1)
        me.keyboard.press("Enter"); box.type("please (e2e)", delay=10)
        me.locator("app-comments").get_by_role("button", name="Comment").click(); me.wait_for_timeout(2000)
        c = wait_for(lambda: [x for x in docs("comments", "projectId", PROJECT) if "(e2e)" in x["text"]]) or []   # saved through the API
        check("comment saved with the mention", len(c) == 1 and c[0]["mentions"] == [eng] and "@" + ENG in c[0]["text"])
        check("the mention is highlighted", me.locator("app-comments .mention", has_text="@" + ENG).count() == 1)
        note = wait_for(lambda: [n for n in docs("notifications", "userId", eng) if n.get("type") == "mention" and n.get("link", {}).get("finding") == FID])
        check("they are notified", note and "mentioned you" in note[0]["title"])
        check("and emailed (their choice: each one)", wait_for(lambda: any(
            "mentioned you" in json.dumps(db.get("mail", n)) for n in all_mail() - mail_before), 15)
              and mail_with("engineer@example.com", "mentioned you", 30) is not None)
        me.screenshot(path="/out/activity-1-comment.png")

        print("Their bell")
        other.goto(f"{APP}/dashboard/home", wait_until="load"); other.wait_for_timeout(4000)
        bell = other.locator("app-notifications-bell")
        check("unread on the bell", bell.locator(".mat-badge-content").inner_text().strip() not in ("", "0"))
        bell.locator("button.bell").click(); other.wait_for_timeout(800)
        other.locator(".nb__item", has_text="mentioned you").first.click(); other.wait_for_timeout(5000)
        check("opening it goes to the finding", f"finding={FID}" in other.url and other.locator("app-finding-panel").count() == 1)
        check("and marks it read", wait_for(lambda: all(n.get("read") for n in docs("notifications", "userId", eng) if n.get("type") == "mention" and n.get("link", {}).get("finding") == FID), 10))

        print("A reply")
        other.locator(".side-tabs button", has_text="Comments").click(); other.wait_for_timeout(1000)
        other.locator("app-comments .thread__actions").get_by_role("button", name="Reply").first.click()
        other.locator("app-comments textarea").first.fill("About 12 cm along the edge (e2e reply)")
        other.locator("app-comments").get_by_role("button", name="Reply").last.click(); other.wait_for_timeout(2000)
        check("the author hears about the reply", wait_for(lambda: [n for n in docs("notifications", "userId", tester) if n.get("type") == "reply" and "(e2e reply)" in n.get("body", "")]))

        print("Assigning and changing the finding")
        me.locator(".side-tabs button", has_text="Details").click(); me.wait_for_timeout(800)
        me.locator("#fp-assignee").select_option(label=ENG); me.wait_for_timeout(2500)
        check("the assignee is notified", wait_for(lambda: [n for n in docs("notifications", "userId", eng) if n.get("type") == "assigned" and n.get("link", {}).get("finding") == FID]))
        me.locator("app-finding-panel .fp__levels button", has_text="Severe").click(); me.wait_for_timeout(2500)
        check("people following it hear about the change", wait_for(lambda: [n for n in docs("notifications", "userId", eng) if n.get("type") == "change" and "Severity" in n.get("body", "")]))

        print("History, kept by the server")
        me.locator(".side-tabs button", has_text="History").click(); me.wait_for_timeout(2000)
        hist = me.locator("app-history").inner_text()
        check("assignment and severity recorded with who did it", "Assigned to" in hist and ENG in hist and "Severity" in hist and "Test Engineer" in hist)
        # the job worker writes them as the changes come through: wait for them (a long run's queue can lag)
        audited = lambda: [a for a in docs("audit", "projectId", PROJECT) if a.get("target", {}).get("id") == FID]
        check("as server-written records", wait_for(lambda: any(a["action"] == "commented" for a in audited()) and any("Severity" in a["summary"] for a in audited())))
        me.screenshot(path="/out/activity-2-history.png")

        print("Resolving the thread")
        me.locator(".side-tabs button", has_text="Comments").click(); me.wait_for_timeout(800)
        check("open comments counted on the tab", me.locator(".side-tabs .n").count() == 1)
        me.locator("app-comments .thread__actions").get_by_role("button", name="Resolve").first.click(); me.wait_for_timeout(1500)
        check("resolved, hidden unless asked for", wait_for(lambda: [x for x in docs("comments", "projectId", PROJECT) if "(e2e)" in x["text"] and not x.get("parentId") and x.get("resolved")])
              and me.locator("app-comments .show-resolved").count() == 1 and me.locator(".side-tabs .n").count() == 0)

        print("A data set's comments, the Activity tab")
        nav = me.locator("app-review-navigator")
        nav.locator(".nav__group").first.get_by_role("button", name=re.compile("^Data set")).click()
        me.get_by_role("menuitem", name=re.compile("Comments and history")).click(); me.wait_for_timeout(1200)
        dlg = me.locator("app-dataset-activity-dialog")
        dlg.locator("textarea").fill("Flight looked fine (e2e data set)"); dlg.get_by_role("button", name="Comment").click(); me.wait_for_timeout(1500)
        check("a comment on the data set", wait_for(lambda: any("(e2e data set)" in x["text"] and x["target"]["type"] == "dataset" for x in docs("comments", "projectId", PROJECT))))
        me.keyboard.press("Escape"); me.wait_for_timeout(600)
        me.locator(".ws-tabs a", has_text="Activity").click(); me.wait_for_timeout(3000)
        act = me.locator("app-activity-page").inner_text()
        check("Activity: open threads and the history", "Flight looked fine (e2e data set)" in act and "Severity" in act)
        me.locator("app-activity-page app-history select").first.select_option(label="Findings"); me.wait_for_timeout(500)
        check("history filtered to findings", "Data set" not in me.locator("app-activity-page app-history").inner_text().split("Anyone")[-1])
        me.screenshot(path="/out/activity-3-tab.png", full_page=True)

        print("The daily summary")
        from stack import as_operator
        back = as_operator()   # platform-wide routes are the operators' (security review T11)
        out = api(sign_in("platform-admin@example.com"), "POST", "/admin/digests", {})[1]
        back()
        mails = [db.get("mail", n) for n in all_mail() - mail_before]
        check(f"one summary for the tester (daily is the default; {out.get('sent')} sent)", any("updates for you" in json.dumps(m) or "update for you" in json.dumps(m) for m in mails))
    except Exception:
        me.screenshot(path="/out/activity-failed.png", full_page=True)
        other.screenshot(path="/out/activity-failed-other.png", full_page=True); print("their page:", other.url)
        raise
    finally:
        print("errors:", errors[:5])
        b.close()
        # the finding back as it was, through its annotation (the sync brings the finding along)
        db.merge("annotations", ANN, {"polygons": ann_saved["polygons"]})
        # and the finding itself as it was before: its severity was changed in the workspace, which the sync then keeps
        # (a workspace edit ahead of the annotation), so putting back the annotation alone left it Severe for good
        db.put("findings", FID, finding_saved)
        time.sleep(5)
        for coll in ("comments", "audit"):
            for d in docs(coll, "projectId", PROJECT): db.delete(coll, d["_id"])
        for uid in (tester, eng):
            for d in docs("notifications", "userId", uid): db.delete("notifications", d["_id"])
        for n in all_mail() - mail_before:
            db.delete("mail", n)
        clear_mail("engineer@example.com"); clear_mail("tester@example.com")
        db.merge("projects", PROJECT, {"people": proj["people"]})
        a = db.get("assets", ASSET) or {}
        if asset_users is None: a.pop("users", None)
        else: a["users"] = asset_users
        db.put("assets", ASSET, a)
        api(TOKEN, "DELETE", f"/inspections/{PROJECT}/people/{eng}")
        for gid, g in db.where("role_grants", "uid", eng):      # what the team change made (an ended grant stays otherwise)
            if (g.get("scope") or {}).get("id") == PROJECT: db.delete("role_grants", gid)
        if not had_membership and db.get("memberships", MEMBERSHIP): db.delete("memberships", MEMBERSHIP)
        u = db.get("users", eng) or {}
        u.pop("notifyEmail", None); db.put("users", eng, u)

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if results and all(results) else "FAIL")
