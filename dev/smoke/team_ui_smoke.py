"""An inspection's Team tab and its documents going through the platform API (functions/src/api/inspections.ts):
invite someone with an account (they join when they accept) and someone without (an invitation), change a role, take them off
the team, withdraw the invitation; upload a document in Setup and remove it. On the new stack (Keycloak sign-in, the
API on Postgres, files in S3).

It runs on a made-up inspection of a made-up organisation (on roles and grants), administered by tester@example.com. Made-up people; removes everything it makes. Screenshots to /out.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c \
      "pip install -q playwright==1.49.0 requests boto3 'psycopg[binary]==3.2.3' && python /smoke/team_ui_smoke.py"
"""
import re, time
import requests
from playwright.sync_api import sync_playwright
from stack import API, APP, PEOPLE, Records, now, clear_mail, ensure_person, off_grants, on_grants, open_signed_in, remove_person, sign_in

db = Records()
RUN = f"team{int(time.time()) % 100000}"
MEMBER, NEWBIE = f"{RUN}-member@made-up.example", f"{RUN}-new@made-up.example"
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}")


def people():
    return (db.get("projects", PROJECT) or {}).get("people") or {}


def invites():
    return [i for i, d in db.where("prospective_members", "projectId", PROJECT) if d.get("email") == NEWBIE]


def docs():
    return db.where("project-documents", "projectId", PROJECT)


OWNER = PEOPLE["tester@example.com"]
ORG, SITE, ASSET, PROJECT = f"{RUN}.example", f"{RUN}-site", f"{RUN}-asset", f"{RUN}-insp"
db.put("organisations", ORG, {"name": f"Team org {RUN}", "memberIds": [OWNER], "roles": {OWNER: "admin"}})
db.put("sites", SITE, {"name": f"Site {RUN}", "domain": ORG})
db.put("assets", ASSET, {"assetName": f"Asset {RUN}", "domain": ORG, "siteId": SITE, "users": [OWNER]})
db.put("projects", PROJECT, {"name": f"Inspection {RUN}", "assetId": ASSET, "domain": ORG, "projectType": "visual", "inspectionDate": "2026-07-04",
                             "createdBy": OWNER, "deleted": False, "createdAt": now(60), "people": {OWNER: {"role": "owner", "readonly": False}}})
had_docs = set()
UID = ensure_person(MEMBER, first="Made-up", last="Member")
db.put("users", UID, {"email": MEMBER, "displayName": "Made-up Member"})
on_grants(ORG)                                   # every organisation is on roles and grants (migration 0006)

with sync_playwright() as p:
    b = p.chromium.launch()
    ctx, page, errors = open_signed_in(b, "tester@example.com", wait_ms=3000, accept_dialogs=False)
    try:

        def invite(email, role):
            for _ in range(5):        # the tab knows its inspection a moment after it shows
                page.locator("button.header-button").first.click()
                try:
                    page.wait_for_selector("#input-email", timeout=4000); break
                except Exception:
                    page.wait_for_timeout(2000)
            page.fill("#input-email", email)
            page.locator("mat-dialog-container mat-select").first.click()
            page.locator("mat-option").get_by_text(role, exact=True).first.click()
            page.locator("mat-dialog-container button[type=submit]").click()
            page.wait_for_timeout(4000)
            page.locator("mat-dialog-container .close-btn").first.click()     # the dialog stays open for more
            page.wait_for_timeout(1000)

        def row(email):
            return page.locator("tbody tr", has_text=email)

        print("Team")
        page.goto(f"{APP}/dashboard/projects/{PROJECT}/team", wait_until="load"); page.wait_for_timeout(5000)
        invite(MEMBER, "Reviewer")
        # an invitation (invitations.ts): they join the team when they accept it
        pending = [d for _, d in db.where("prospective_members", "projectId", PROJECT) if d.get("email") == MEMBER]
        acc = requests.post(f"{API}/invitations/{(pending[0] if pending else {}).get('invitationId')}/accept", json={},
                            headers={"Authorization": f"Bearer {sign_in(MEMBER, 'made-up-pass-1')}"}, timeout=30)
        time.sleep(6); page.reload(wait_until="load"); page.wait_for_timeout(5000)
        check(f"someone with an account is invited, and joins when they accept ({acc.status_code}; {people().get(UID)})",
              acc.status_code == 200 and people().get(UID, {}).get("role") == "reviewer")
        row(MEMBER).first.wait_for(timeout=15000)
        check("and is listed", row(MEMBER).count() == 1 and "onboarded" in row(MEMBER).inner_text().lower())

        invite(NEWBIE, "Viewer")
        check(f"someone without one is invited ({len(invites())})", len(invites()) == 1)
        row(NEWBIE).first.wait_for(timeout=15000)
        check("and listed as invited", "invited" in row(NEWBIE).inner_text().lower())
        page.screenshot(path="/out/team_1_invited.png")

        row(MEMBER).locator("mat-icon.rename-icon").click()
        page.wait_for_timeout(1000)
        page.locator("mat-dialog-container mat-select").first.click()
        page.locator("mat-option").get_by_text("Approver", exact=True).first.click()
        page.locator("mat-dialog-container button", has_text=re.compile("save|change|update", re.I)).first.click()
        page.wait_for_timeout(3000)
        check(f"a role changed ({people().get(UID)})", people().get(UID, {}).get("role") == "approver")
        page.wait_for_timeout(1000)
        check("shown", "approver" in row(MEMBER).inner_text().lower())

        row(MEMBER).locator("mat-icon[svgicon=trash]").click()
        page.wait_for_timeout(3000)
        check("taken off the team", UID not in people() and row(MEMBER).count() == 0)
        row(NEWBIE).locator("mat-icon[svgicon=trash]").click()
        page.wait_for_timeout(3000)
        check("the invitation withdrawn", not invites() and row(NEWBIE).count() == 0)

        print("Documents")
        page.goto(f"{APP}/dashboard/projects/{PROJECT}/details", wait_until="load"); page.wait_for_timeout(4000)
        page.get_by_text("Other Documents", exact=True).first.click(); page.wait_for_timeout(1000)
        page.set_input_files("#documents", files=[{"name": f"{RUN}-plan.pdf", "mimeType": "application/pdf",
                                                    "buffer": b"%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n"}])
        page.wait_for_selector("input[placeholder='Document Name']", timeout=30000)
        page.fill("input[placeholder='Document Name']", f"Plan {RUN}")
        page.locator("mat-dialog-container button", has_text="Save").click()
        page.wait_for_timeout(3000)
        new = [d for i, d in docs() if i not in had_docs]
        url = new[0].get("url", "") if new else ""
        check(f"a document uploaded and kept ({url[:60]})", len(new) == 1 and new[0].get("documentName") == f"Plan {RUN}" and url
              and new[0].get("isCertificate") is False)
        check("listed", page.get_by_text(f"Plan {RUN}").count() > 0)
        page.screenshot(path="/out/team_2_document.png", full_page=True)
        page.locator("tr", has_text=f"Plan {RUN}").locator("mat-icon", has_text="delete_outline").click()
        page.wait_for_timeout(3000)
        check("and removed", not [i for i, _ in docs() if i not in had_docs])
        check(f"no page errors ({errors[:2]})", not errors)
    finally:
        page.screenshot(path="/out/team_last.png", full_page=True)
        for i in invites():
            db.delete("prospective_members", i)
        for i, _ in docs():
            if i not in had_docs:
                db.delete("project-documents", i)
        for e in (MEMBER, NEWBIE):
            clear_mail(e)
        for k in ("invitations", "prospective_members"):        # (and should it have become an organisation invitation)
            for e in (MEMBER, NEWBIE):
                for i in db.ids(k, "email", e): db.delete(k, i)
        for kind in ("project-documents", "activity", "audit"):
            for i in db.ids(kind, "projectId", PROJECT): db.delete(kind, i)
        for kind, i in (("projects", PROJECT), ("assets", ASSET), ("sites", SITE), ("organisations", ORG)):
            db.delete(kind, i)
        db.delete("users", UID); remove_person(MEMBER); remove_person(NEWBIE)
        off_grants(ORG)
        b.close()

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
