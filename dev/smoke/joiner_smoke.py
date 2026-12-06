"""Joining an organisation (onboarding O3), on the dev stack:

  - the welcome email once an invitation is accepted (functions/src/api/invitations.ts): the roles and what they let
    one do, where to start; every email in the deepdive look (api/email-look.ts; a fragment framed by jobs/mail.ts);
  - "Your work" at the top of Home (above the overview for those doing the work) (api/work.ts, workspace/work-panel.component.ts): one's open inspections, reports
    waiting for one's signature, and for those who give roles, people waiting for one;
  - the first tour (shared/tour.component.ts): once by itself for someone who joined, then from Getting started in the help.

Made-up organisation, people, inspection and report; removes what it makes.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 requests 'psycopg[binary]==3.2.3' && python /smoke/joiner_smoke.py"
"""
import json, re, sys, time
sys.path.insert(0, "/smoke")
import psycopg, requests
from playwright.sync_api import sync_playwright
from stack import ensure_person, remove_person, sign_in, open_signed_in

API, MAIL = "http://localhost:5014", "http://localhost:8026"
PG = "postgresql://deepdive:local-dev-password@localhost:5434/deepdive"
RUN = f"jn{int(time.time()) % 100000}"
OP, ADMIN, MATE, IDLE, FIELD = (f"{RUN}-{x}@example.com" for x in ("operator", "owner", "mate", "idle", "field"))
OUT = "outsider@other.example"
PW = "made-up-pass-1"
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}")


def mail_to(addr, subject_has, seconds=40):
    for _ in range(seconds):
        found = requests.get(f"{MAIL}/api/v1/search", params={"query": f"to:{addr}"}, timeout=10).json().get("messages", [])
        for m in found:
            if subject_has in m.get("Subject", ""):
                return requests.get(f"{MAIL}/api/v1/message/{m['ID']}", timeout=10).json()
        time.sleep(1)
    return None


def accept(addr, org_name, H):
    msg = mail_to(addr, org_name)
    t = re.search(r"/join/([A-Za-z0-9_-]{20,})", (msg or {}).get("HTML", ""))
    return msg, requests.post(f"{API}/v1/invitations/by-token/{t.group(1) if t else 'x'}/accept", headers=H, timeout=30)


db = psycopg.connect(PG, autocommit=True)
rec = lambda kind, id: (db.execute("select data from records where kind = %s and id = %s", (kind, id)).fetchone() or [None])[0]
put = lambda kind, id, data: db.execute("insert into records (kind, id, data) values (%s, %s, %s) on conflict (kind, id) do update set data = excluded.data",
                                        (kind, id, json.dumps(data)))
org = None
uids = {e: ensure_person(e) for e in (OP, ADMIN, MATE, IDLE, FIELD)}
put("operators", uids[OP], {"uid": uids[OP], "email": OP, "name": "Made-up operator", "createdBy": "smoke"})
ORG_NAME = f"Made-up Owners {RUN}"
try:
    H = {"Authorization": f"Bearer {sign_in(OP, PW)}"}
    org = requests.post(f"{API}/v1/operator/orgs", json={"name": ORG_NAME, "kind": "enterprise", "adminEmail": ADMIN}, headers=H, timeout=60).json()["orgId"]
    AH = {"Authorization": f"Bearer {sign_in(ADMIN, PW)}"}
    invite_mail, r = accept(ADMIN, ORG_NAME, AH)
    check(f"the owner joins ({r.status_code})", r.status_code == 200)
    check("the invitation email is in the deepdive look (indigo, not the old yellow)",
          invite_mail and "#4F20F9" in invite_mail["HTML"] and "#e2ad00" not in invite_mail["HTML"].lower())
    r = requests.patch(f"{API}/v1/orgs/{org}/signing-settings", json={"qualifications": False}, headers=AH, timeout=30)
    check(f"(signing without a qualification, for the test: {r.status_code})", r.status_code == 200)

    print("Joining")
    roles = requests.get(f"{API}/v1/orgs/{org}/roles", headers=AH, timeout=30).json()["roles"]
    eng = next(r for r in roles if "approve" in r["permissions"] and "contribute" in r["permissions"])
    r = requests.post(f"{API}/v1/orgs/{org}/invitations", json={"email": MATE, "type": "employee",
                      "grants": [{"roleId": eng["id"], "scope": {"kind": "org", "id": org}}], "industries": ["Offshore oil and gas"]}, headers=AH, timeout=60)
    MH = {"Authorization": f"Bearer {sign_in(MATE, PW)}"}
    _, r = accept(MATE, ORG_NAME, MH)
    check(f"a colleague accepts ({r.status_code})", r.status_code == 200)
    w = mail_to(MATE, "Welcome to")
    html = (w or {}).get("HTML", "")
    check(f"a welcome email: '{(w or {}).get('Subject')}'", w and ORG_NAME in w["Subject"])
    check(f"with the role and what it lets them do ({eng['name']})", eng["name"] in html and "approve and sign" in html.lower())
    check("and where to start, from the role (signature, inspections, the tour)",
          "waiting for your signature" in html and "Your inspections are on Home" in html and "tour" in html)
    check("in the deepdive look", "#1C1D26" in html and "#4F20F9" in html)
    check(f"only the industries the inviter chose go on their profile, not the organisation's ({(rec('users', uids[MATE]) or {}).get('industries')})",
          (rec("users", uids[MATE]) or {}).get("industries") == ["Offshore oil and gas"])
    r = requests.post(f"{API}/v1/orgs/{org}/invitations", json={"email": IDLE, "grants": [{"roleId": eng["id"], "scope": {"kind": "org", "id": org}}],
                      "industries": ["Not an industry"]}, headers=AH, timeout=30)
    check(f"industries only from the list ({r.status_code})", r.status_code == 400)
    check("their first tour waits for them", (rec("users", uids[MATE]) or {}).get("tour") == "pending")

    print("Your work")
    pid = f"{RUN}-inspection"
    put("projects", pid, {"name": f"Made-up blade inspection {RUN}", "domain": org, "ownerOrg": org, "inspectionDate": "2026-11-10",
                          "people": {uids[MATE]: {"role": "engineer", "readonly": False}}, "createdBy": uids[ADMIN]})
    rid = f"{RUN}-report"
    put("reports", rid, {"reportData": {"projectId": pid, "title": f"Made-up report {RUN}"}, "freeze": True, "createdBy": uids[ADMIN]})
    put("users", uids[IDLE], {"email": IDLE, "displayName": "Made-up Idle", "domain": org})
    mid = f"{org}--{uids[IDLE]}"
    put("memberships", mid, {"uid": uids[IDLE], "orgId": org, "type": "employee", "status": "active", "start": {"$time": "2026-11-10T10:00:00.000Z"}, "end": None})
    wk = requests.get(f"{API}/v1/me/work", params={"org": org}, headers=MH, timeout=60).json()
    check(f"their open inspection ({[x['name'] for x in wk.get('inspections', [])]})", [x["id"] for x in wk.get("inspections", [])] == [pid])
    check(f"the report waiting for their signature ({[x['name'] for x in wk.get('toSign', [])]})", [x["reportId"] for x in wk.get("toSign", [])] == [rid])
    check("they give no roles, so no one waiting for a role is shown to them", wk.get("waitingForRole") == [])
    wa = requests.get(f"{API}/v1/me/work", params={"org": org}, headers=AH, timeout=60).json()
    check(f"the owner sees who is waiting for a role ({[x['email'] for x in wa.get('waitingForRole', [])]})",
          [x["email"] for x in wa.get("waitingForRole", [])] == [IDLE])
    r = requests.get(f"{API}/v1/me/work", params={"org": org}, headers={"Authorization": f"Bearer {sign_in(OUT, 'local-dev-password')}"}, timeout=30)
    check(f"not for someone outside it ({r.status_code})", r.status_code == 403)

    aid = f"{RUN}-turbine"
    put("assets", aid, {"assetName": f"Made-up Turbine {RUN}", "assetClass": "wind-turbine", "assetType": "wind-turbine", "domain": org, "ownerOrg": org,
                        "users": [uids[ADMIN]], "createdBy": uids[ADMIN]})
    print("In the browser")
    with sync_playwright() as p:
        b = p.chromium.launch()
        ctx, page, errors = open_signed_in(b, MATE, password=PW, wait_ms=3000)
        try:
            page.goto("http://localhost:4200/dashboard/home", wait_until="load")
            page.wait_for_selector("[data-tour=work]", timeout=30000)
            check("no 'add your industries' banner for them", page.get_by_text("Add the industries you work in").count() == 0)
            check("Home opens on their work", page.locator("[data-work=sign]").count() == 1 and page.locator("[data-work=inspections]").count() == 1
                  and page.locator("[data-work=waiting]").count() == 0)
            page.wait_for_selector("[data-tour-pop]", timeout=15000)
            first = page.locator("[data-tour-pop]").inner_text()
            page.screenshot(path="/out/joiner_1_tour.png")
            check(f"the tour starts by itself ({first.splitlines()[0]})", "Home" in first)
            seen = [first.splitlines()[1] if len(first.splitlines()) > 1 else first]
            for _ in range(12):
                btn = page.locator("[data-act=tour-next]")
                label = btn.inner_text().strip()
                btn.click(); page.wait_for_timeout(400)
                if label == "Done":
                    break
                seen.append(page.locator("[data-tour-pop] h3").inner_text())
                if "Your work" in seen[-1]:
                    page.screenshot(path="/out/joiner_2_work.png")
            check(f"through its steps ({' > '.join(seen)})", "Your work" in seen and "Notifications" in seen and "Admin" not in seen
                  and page.locator("[data-tour-pop]").count() == 0)
            time.sleep(1.5)
            check("then marked seen", (rec("users", uids[MATE]) or {}).get("tour") == "seen")
            page.reload(wait_until="load"); page.wait_for_timeout(5000)
            check("and not shown by itself again", page.locator("[data-tour-pop]").count() == 0)
            # again from the help: Getting started › Take the tour again (Home with ?tour=1, the address put back)
            page.locator("[data-tour=help] .support__icon-wrap").click(); page.wait_for_timeout(500)
            check("not in the help menu any more", page.locator("[data-act=tour]").count() == 0)
            page.locator("[data-act=help-centre-open]").click()
            page.goto("http://localhost:4200/help/getting-started", wait_until="load")
            page.locator("a[data-route='/dashboard/home?tour=1']").first.click()
            page.wait_for_selector("[data-tour-pop]", timeout=15000)
            check(f"Getting started's Take the tour again replays it ({page.url})", page.locator("[data-tour-pop]").count() == 1 and "tour=1" not in page.url)
            page.keyboard.press("Escape"); page.wait_for_timeout(400)
            check("Escape closes it", page.locator("[data-tour-pop]").count() == 0)
            check(f"no page errors ({errors[:2]})", not errors)
            # someone doing the work (not an owner or admin) sees their work before the overview (Home ideas, 2026-11-27)
            pos = page.evaluate("() => { const w = document.querySelector('app-work-panel').getBoundingClientRect().top;"
                                " const m = document.querySelector('app-home-overview, app-entity-cards, .ws-empty');"
                                " return [w, m ? m.getBoundingClientRect().top : 1e9]; }")
            check(f"'Your work' above the overview for them (panel at {pos[0]:.0f}px, overview at {pos[1]:.0f}px)", pos[0] < pos[1])
            ctx.close()
            ctx2, page2, errors2 = open_signed_in(b, ADMIN, password=PW, wait_ms=3000)
            page2.goto(f"http://localhost:4200/dashboard/assets/{aid}/overview", wait_until="load")
            page2.wait_for_selector("[data-act=asset-invite]", timeout=30000)
            page2.locator("[data-act=asset-invite]").click()
            hint = page2.locator("[data-panel=asset-invite] .hint").inner_text()
            check(f"the asset page invites to this asset only ({hint})", "only" in hint and "Renewable energy" in hint)
            page2.fill("#asset-invite-email", FIELD)
            page2.screenshot(path="/out/joiner_3_asset_invite.png")
            page2.locator("#asset-invite-send").click(); page2.wait_for_timeout(3000)
            check(f"no page errors on the asset page ({errors2[:2]})", not errors2)
        except Exception:
            page.screenshot(path="/out/joiner_failed.png", full_page=True)
            raise
        finally:
            b.close()

    print("Joining from an asset's page")
    FH = {"Authorization": f"Bearer {sign_in(FIELD, PW)}"}
    _, r = accept(FIELD, ORG_NAME, FH)
    fu = rec("users", uids[FIELD]) or {}
    check(f"they join ({r.status_code})", r.status_code == 200)
    check(f"only that asset and its industry on their profile ({fu.get('assets')}, {fu.get('industries')})",
          fu.get("assets") == [aid] and fu.get("industries") == ["Renewable energy"])
    g = db.execute("select data->'scope' from records where kind = 'role_grants' and data->>'uid' = %s", (uids[FIELD],)).fetchall()
    check(f"with a role on that asset only ({[x[0] for x in g]})", [x[0] for x in g] == [{"kind": "asset", "id": aid}])
    print("Every email in the look")
    db.execute("insert into records (kind, id, data) values ('mail', %s, %s)", (f"{RUN}-frag", json.dumps(
        {"to": [IDLE], "message": {"subject": f"Fragment {RUN}", "html": "<p>A plain paragraph.</p>"}})))
    m = mail_to(IDLE, f"Fragment {RUN}")
    check("an email written as a fragment goes out in the frame", m and "#1C1D26" in m["HTML"] and "A plain paragraph." in m["HTML"])
finally:
    if org:
        db.execute("delete from records where id = %s and kind in ('organisations', 'domain_control', 'domain-users')", (org,))
        for k in ("role_grants", "memberships", "functional_roles", "invitations", "accountability"):
            db.execute("delete from records where kind = %s and data->>'orgId' = %s", (k, org))
    db.execute("delete from records where kind in ('projects', 'reports', 'mail', 'assets') and id like %s", (f"{RUN}-%",))
    db.execute("delete from records where kind = 'operators' and id = %s", (uids[OP],))
    for e in (ADMIN, OP, MATE, IDLE, FIELD):
        db.execute("delete from records where kind = 'users' and data->>'email' = %s", (e,))
        remove_person(e)

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
