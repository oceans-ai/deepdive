"""Inviting someone to the organisation in the app, through the platform API (functions/src/api/invitations.ts), on the
new stack (Keycloak sign-in, the API on Postgres): the owner opens Organisation, invites a made-up address as a viewer
(Roles and people: role Viewer / Auditor, whole organisation), sees it waiting for an answer, and withdraws it.
Removes what it makes (the invitation, the Keycloak account set up for the new address, its mail).

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \\
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c \\
      "pip install -q playwright==1.49.0 requests boto3 'psycopg[binary]==3.2.3' && python /smoke/org_invite_ui_smoke.py"
"""
import json, re, sys, time
from playwright.sync_api import sync_playwright
from stack import Records, clear_mail, open_signed_in, remove_person

EMAIL = f"ui-invite-{int(time.time()) % 100000}@made-up.example"
db = Records()
results = []


def check(what, ok):
    results.append(bool(ok)); print(f"  {'PASS' if ok else 'FAIL'}  {what}")


def invites(pending=True):
    return [i for i, d in db.where("invitations", "email", EMAIL) if not pending or d.get("status") == "pending"]


def others():
    """The organisation's other invitations (left exactly as they were)."""
    return sorted(json.dumps([i, d], sort_keys=True) for i, d in db.where("invitations", "orgId", "example.com") if d.get("email") != EMAIL)


BEFORE = others()


def wait_for(fn, seconds=20):
    end = time.time() + seconds
    while time.time() < end:
        if fn(): return True
        time.sleep(0.5)
    return bool(fn())


with sync_playwright() as p:
    b = p.chromium.launch()
    ctx, page, errors = open_signed_in(b, "tester@example.com", viewport={"width": 1400, "height": 950}, wait_ms=1500, accept_dialogs=False)
    calls = []; page.on("request", lambda r: "/invitations" in r.url and r.method != "GET" and calls.append(f"{r.method} {r.url.split('/v1')[1]}"))
    try:
        # Admin in the top bar, then People and roles (the page loads its people first)
        page.locator(".dd-top__nav a", has_text="Admin").click(); page.wait_for_timeout(1500)
        page.locator(".admin__nav a.admin__link", has_text="People and roles").click(); page.wait_for_timeout(4000)
        page.get_by_role("button", name=re.compile("Invite someone")).click()
        page.fill("#invite-email", EMAIL)
        page.locator("#invite-role-0").click(); page.get_by_role("option", name="Viewer / Auditor").click()
        page.locator("#invite-send").click()
        check(f"invited from Admin › People and roles, through the API ({calls})", wait_for(lambda: len(invites()) == 1) and any(c.startswith("POST /orgs/") for c in calls))
        row = page.locator("tr", has_text=EMAIL)
        check("waiting for an answer in the list", wait_for(lambda: row.count() == 1))
        row.get_by_role("button", name="Withdraw invitation").click()       # (no confirmation: withdrawn straight away; only this row's button)
        check(f"withdrawn ({calls[-1] if calls else ''})", wait_for(lambda: not invites() and row.count() == 0) and any(c.startswith("DELETE /invitations/") for c in calls))
        check("the organisation's other invitations untouched", others() == BEFORE)
        check(f"no page errors ({errors[:2]})", not errors)
    except Exception:
        page.screenshot(path="/out/org-invite-failed.png", full_page=True)
        raise
    finally:
        b.close()
        for i in invites(pending=False):
            db.delete("invitations", i)
        remove_person(EMAIL); clear_mail(EMAIL)

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
sys.exit(0 if all(results) else 1)
