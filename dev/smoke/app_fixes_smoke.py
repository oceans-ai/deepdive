"""Fixes found writing the help (functions/src/schedule.ts, jobs/summaries.ts, api/assess.ts, api/thickness.ts,
frontend services/org-context.service.ts), on made-up records:

  - an asset's own "every N months" (Details; every asset has it: 12) no longer overrides the organisation's interval
    when its profile has a schedule;
  - a UT campaign made with Custom (no inspection type) holding readings and no findings doesn't hide the last visual
    inspection's findings: the asset stays Severe, Assess doesn't call its defects "not seen at the last visit";
  - the library's vessel and tank profiles have a Thickness survey type (published at the API's start);
  - a Standards Admin (roles and grants) sees Add on Standards and profiles and can change the schedule;
  - an Inspector (an organisation-wide grant) not on an inspection's team edits in Review, as the API lets them.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \\
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 requests 'psycopg[binary]==3.2.3' && python /smoke/app_fixes_smoke.py"
"""
import json, sys, time, uuid
sys.path.insert(0, "/smoke")
import psycopg
from playwright.sync_api import sync_playwright
from stack import PEOPLE, api, ensure_person, open_signed_in, sign_in

DB = psycopg.connect("postgresql://deepdive:local-dev-password@localhost:5434/deepdive", autocommit=True)
ORG, A = "example.com", PEOPLE["tester@example.com"]
RUN = f"af{int(time.time()) % 100000}"
VES = f"{RUN}-ves"
SA_EMAIL = f"{RUN}-standards@example.com"
IN_EMAIL = f"{RUN}-inspector@example.com"
results = []
put = lambda kind, id, data: DB.execute("insert into records (kind, id, data) values (%s, %s, %s) on conflict (kind, id) do update set data = excluded.data", (kind, id, json.dumps(data)))
get = lambda kind, id: (DB.execute("select data from records where kind = %s and id = %s", (kind, id)).fetchone() or [None])[0]


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}", flush=True)


def wait(fn, seconds=40):
    end = time.time() + seconds
    while time.time() < end:
        v = fn()
        if v:
            return v
        time.sleep(1)
    return fn()


tok = sign_in("tester@example.com")
org_before = get("organisations", ORG)
made = []
sa_uid = None
extra = []
try:
    print("The library")
    vessel = DB.execute("select data from records where kind = 'profile_library' and data->>'key' = 'pressure-vessel' order by (data->>'version')::int desc limit 1").fetchone()[0]
    tank = DB.execute("select data from records where kind = 'profile_library' and data->>'key' = 'atmospheric-storage-tank' order by (data->>'version')::int desc limit 1").fetchone()[0]
    check("the vessel's and tank's profiles have a Thickness survey type",
          any(t["key"] == "thickness-survey" for t in vessel["inspectionTypes"]) and any(t["key"] == "thickness-survey" for t in tank["inspectionTypes"]))

    print("The schedule")
    DB.execute("update records set data = jsonb_set(data, '{schedules}', coalesce(data->'schedules', '{}'::jsonb) || %s::jsonb) where kind = 'organisations' and id = %s",
               (json.dumps({"pressure-vessel": {"external-inspection": 36}}), ORG))
    put("assets", VES, {"assetName": f"Made-up drum {RUN}", "assetClass": "pressure-vessel", "domain": ORG, "siteId": "demo-site-1", "users": [A], "createdBy": A,
                        "deleted": False, "inspectionIntervalMonths": 12})
    lib = {k: v for k, v in vessel.items() if k != "publishedAt"}
    scale = (lib.get("severityScale") or {}).get("levels", [])
    classes = [{"id": str(uuid.uuid4()), "tag": d["name"], "sensitivity": True, "status": "active", "aiTag": False, "profileClassKey": d.get("key"),
                "levels": [{"level": l["level"], "label": l["label"], "title": l["label"], "condition": l.get("condition"), "color": "#c62828"} for l in scale]} for d in lib["defectClasses"]]
    s, p1 = api(tok, "POST", f"/assets/{VES}/inspections", {"name": f"Made-up external {RUN}", "inspectionDate": "2025-05-01", "projectType": "visual",
                                                           "inspectionTypeKey": "external-inspection", "profile": {"key": "pressure-vessel", "version": vessel["version"]}, "classes": classes})
    P1 = p1["id"]; made.append(P1)
    sched = wait(lambda: next((x for x in ((get("assets", VES) or {}).get("summary") or {}).get("schedule") or [] if x["key"] == "external-inspection"), None))
    check(f"the organisation's 36 months, not the asset's 12 ({sched and (sched.get('everyMonths'), sched.get('from'))})",
          sched and sched["everyMonths"] == 36 and sched["from"] == "organisation")

    print("A UT campaign made with Custom")
    put("findings", f"{RUN}-f1", {"projectId": P1, "assetId": VES, "domain": ORG, "defectClass": "Corrosion under insulation (CUI)", "severity": 3, "condition": "severe",
                                 "severityLabel": "Assess or repair", "status": "open", "reviewStatus": "reviewed", "kind": "visual", "defectId": f"{RUN}-f1"})
    s, p2 = api(tok, "POST", f"/assets/{VES}/inspections", {"name": f"Made-up UT campaign {RUN}", "inspectionDate": "2026-03-01", "projectType": "visual"})
    P2 = p2["id"]; made.append(P2)
    api(tok, "POST", f"/inspections/{P2}/thickness/readings", {"rows": [{"cml": "S-01", "component": "Shell", "readings": [20.1], "nominal": 25, "tmin": 18.5}]})
    summ = wait(lambda: (lambda s: s if s and P2 in (s.get("latestIds") or []) else None)((get("assets", VES) or {}).get("summary")))
    check(f"the campaign marked as holding readings ({(get('projects', P2) or {}).get('hasThickness')})", (get("projects", P2) or {}).get("hasThickness") is True)
    check(f"the asset stays Severe: the campaign beside the visual inspection, not in its place ({summ and (summ.get('condition'), len(summ.get('latestIds') or []))})",
          summ and summ["condition"] == "severe" and P1 in summ["latestIds"] and P2 in summ["latestIds"])
    s, a = api(tok, "GET", f"/assets/{VES}/assess")
    case = next((c for c in a.get("cases", []) if c["defectClass"].startswith("Corrosion under insulation")), {})
    check(f"Assess doesn't call it not seen at the last visit ({case.get('flags', {}).get('notSeenLast')})", case and case["flags"]["notSeenLast"] is False)

    print("A Standards Admin")
    sa_uid = ensure_person(SA_EMAIL)
    now = {"$time": "2026-11-01T00:00:00Z"}
    put("users", sa_uid, {"email": SA_EMAIL, "displayName": "Made-up Standards Admin", "domain": ORG})
    # as joining on roles and grants records them: a member, the older role field "viewer" (the screens read it)
    DB.execute("update records set data = jsonb_set(jsonb_set(data, '{memberIds}', coalesce(data->'memberIds', '[]'::jsonb) || to_jsonb(%s::text)), '{roles}', coalesce(data->'roles', '{}'::jsonb) || jsonb_build_object(%s::text, 'viewer')) where kind = 'organisations' and id = %s",
               (sa_uid, sa_uid, ORG))
    put("memberships", f"{ORG}--{sa_uid}", {"uid": sa_uid, "orgId": ORG, "type": "employee", "status": "active", "start": now})
    put("role_grants", f"{RUN}-g-sa", {"uid": sa_uid, "orgId": ORG, "membershipId": f"{ORG}--{sa_uid}", "roleId": f"{ORG}--standards-admin", "scope": {"kind": "org", "id": ORG}, "start": now})
    s, perms = api(sign_in(SA_EMAIL, "made-up-pass-1"), "GET", f"/me/permissions?org={ORG}")
    check(f"their permissions: the standards administered ({perms})", perms.get("administerOnly") == ["standards"])
    with sync_playwright() as pw:
        br = pw.chromium.launch()
        ctx, page, errors = open_signed_in(br, SA_EMAIL, "/dashboard/admin/schedule", password="made-up-pass-1", wait_ms=6000, viewport={"width": 1400, "height": 1000})
        page.wait_for_timeout(3000)
        check(f"Inspection schedule: they may change it ({page.locator('input[type=number]:not([disabled])').count()} fields open)",
              page.locator("input[type=number]:not([disabled])").count() > 0)
        page.goto("http://localhost:4200/dashboard/admin/profiles", wait_until="load"); page.wait_for_timeout(5000)
        adds = page.get_by_role("button", name="Add").count() + page.locator("button:has-text('Add')").count()
        check(f"Standards and profiles: Add offered ({adds})", adds > 0)
        page.screenshot(path="/out/standards-admin-profiles.png")
        # an Inspector of the organisation, not on the inspection's team
        in_uid = ensure_person(IN_EMAIL)
        extra.append(in_uid)
        put("users", in_uid, {"email": IN_EMAIL, "displayName": "Made-up Inspector", "domain": ORG})
        DB.execute("update records set data = jsonb_set(jsonb_set(data, '{memberIds}', coalesce(data->'memberIds', '[]'::jsonb) || to_jsonb(%s::text)), '{roles}', coalesce(data->'roles', '{}'::jsonb) || jsonb_build_object(%s::text, 'viewer')) where kind = 'organisations' and id = %s",
                   (in_uid, in_uid, ORG))
        put("memberships", f"{ORG}--{in_uid}", {"uid": in_uid, "orgId": ORG, "type": "employee", "status": "active", "start": now})
        put("role_grants", f"{RUN}-g-in", {"uid": in_uid, "orgId": ORG, "membershipId": f"{ORG}--{in_uid}", "roleId": f"{ORG}--inspector", "scope": {"kind": "org", "id": ORG}, "start": now})
        ctx2, p2, errors2 = open_signed_in(br, IN_EMAIL, f"/dashboard/projects/{P1}/review", password="made-up-pass-1", wait_ms=8000, viewport={"width": 1400, "height": 1000})
        p2.locator("button.ai").first.wait_for(timeout=60000)
        try:
            p2.locator("button.ai:not(.blocked)").first.wait_for(timeout=30000)
        except Exception:
            pass
        check(f"an Inspector not on the team edits in Review (Run AI {'blocked' if p2.locator('button.ai.blocked').count() else 'open'})",
              p2.locator("button.ai").count() == 1 and p2.locator("button.ai.blocked").count() == 0)
        br.close()
finally:
    for p in made:
        DB.execute("delete from records where data->>'projectId' = %s", (p,)); DB.execute("delete from records where kind = 'projects' and id = %s", (p,))
    DB.execute("delete from records where kind in ('findings', 'ut_readings', 'asset_tags', 'exposure') and data->>'assetId' = %s", (VES,))
    DB.execute("delete from records where kind = 'assets' and id = %s", (VES,))
    put("organisations", ORG, org_before)
    for u in extra:
        DB.execute("delete from records where (kind = 'role_grants' and id = %s) or (kind = 'memberships' and id = %s) or (kind = 'users' and id = %s)", (f"{RUN}-g-in", f"{ORG}--{u}", u))
    if sa_uid:
        DB.execute("delete from records where (kind = 'role_grants' and id = %s) or (kind = 'memberships' and id = %s) or (kind = 'users' and id = %s)",
                   (f"{RUN}-g-sa", f"{ORG}--{sa_uid}", sa_uid))

print(f"{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if results and all(results) else "FAIL")
sys.exit(0 if all(results) else 1)
