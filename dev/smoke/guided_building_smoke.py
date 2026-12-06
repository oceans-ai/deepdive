"""Guided template building (the reports plan, R7a: functions/src/reports/recipes.ts, api/templates.ts render extras;
frontend template-wizard, the editor's ready-made sections, placeholder values, checks and tour), on the dev stack:

  - ready-made sections for inspection and daily templates, valid as templates' blocks;
  - a template from the wizard's answers: its kind, sections (in order, ids of their own), cover, colour, name;
  - previews tell the editor each detail's value, how many items each list has, and what is unknown;
  - in the browser: the wizard (questions → the template in the editor, previewed with an inspection); a ready-made
    section added; placeholders showing their values; checks with fixes (an unknown detail removed, a finding image
    moved into "for each finding", example wording found); the tour.

Made-up templates in the demo organisation; removes them.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 requests boto3 'psycopg[binary]==3.2.3' pypdf==5.1.0 && python /smoke/guided_building_smoke.py"
"""
import json, sys, time
sys.path.insert(0, "/smoke")
import psycopg, requests
from playwright.sync_api import sync_playwright
from stack import open_signed_in

KC, API, APP = "http://localhost:8180/realms/deepdive", "http://localhost:5014", "http://localhost:4200"
PG = "postgresql://deepdive:local-dev-password@localhost:5434/deepdive"
RUN = f"gb{int(time.time()) % 100000}"
ORG = "example.com"
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}")


tok = requests.post(f"{KC}/protocol/openid-connect/token", data={"grant_type": "password", "client_id": "deepdive-app", "username": "tester@example.com",
                                                                "password": "local-dev-password"}, timeout=30).json()["access_token"]


def api(method, path, body=None):
    r = requests.request(method, f"{API}{path}", json=body, headers={"Authorization": f"Bearer {tok}"}, timeout=300)
    try:
        return r.status_code, r.json()
    except Exception:
        return r.status_code, {}


db = psycopg.connect(PG, autocommit=True)
try:
    print("Ready-made sections")
    s, cat = api("GET", "/v1/templates/catalogue")
    rec = {r["key"]: r for r in cat.get("recipes", [])}
    check(f"for inspection and daily templates ({len(rec)})", {"introduction", "summary", "details", "team", "signoff"} <= set(rec)
          and {"day-progress", "day-crew", "day-findings", "day-attention"} <= set(rec))
    s, r = api("POST", "/v1/templates/render", {"template": {"title": "x", "body": [b for k in ("introduction", "summary", "details", "classes", "signoff") for b in rec[k]["blocks"]]},
                                                 "format": "check"})
    check(f"their blocks make a template with nothing unknown ({s} {r.get('unknown')})", s == 200 and not r.get("unknown"))

    print("The wizard's answers")
    s, w = api("POST", f"/v1/orgs/{ORG}/templates", {"wizard": {"kind": "inspection", "audience": "client", "sections": ["summary", "introduction", "asset", "signoff"],
                                                                "cover": "band", "primary": "#1F6F5C", "title": f"{RUN} client"}})
    tid = w.get("id")
    s2, t = api("GET", f"/v1/templates/{tid}")
    d = t.get("draft", {})
    ids = [b["id"] for b in d.get("body", [])]
    check(f"an inspection template ({s} {d.get('title')})", s == 200 and d.get("kind") == "inspection" and d.get("title") == f"{RUN} client")
    check(f"its sections in the usual order, ids of their own ({ids[:4]})", ids[0].startswith("introduction-") and any(i.startswith("summary-") for i in ids)
          and ids.index(next(i for i in ids if i.startswith("introduction-"))) < ids.index(next(i for i in ids if i.startswith("summary-"))) and len(ids) == len(set(ids)))
    check("its look: the colour band cover, the colour", any(b.get("fill") == "primary" for b in d["brand"]["cover"]) and d["brand"]["colours"]["primary"] == "#1f6f5c")
    s, w2 = api("POST", f"/v1/orgs/{ORG}/templates", {"wizard": {"kind": "daily", "audience": "internal", "sections": ["day-progress", "day-crew", "day-findings"],
                                                                 "primary": "not a colour", "title": f"{RUN} team daily"}})
    d2 = api("GET", f"/v1/templates/{w2.get('id')}")[1].get("draft", {})
    check("a daily template: no cover, the day's findings, a bad colour ignored", d2.get("kind") == "daily" and not d2["brand"]["cover"]
          and any(b.get("source") == "dayFindings" for b in d2["body"]) and d2["brand"]["colours"]["primary"] != "not a colour")

    print("What previews tell the editor")
    s, r = api("POST", "/v1/templates/render", {"template": {"title": "x", "body": [{"id": "a", "type": "text", "html": "<p>{{asset.name}} {{nope.thing}}</p>"}]},
                                                 "format": "check", "withValues": True})
    check(f"values as text ({r.get('values', {}).get('asset.name')}); images as (image)", r.get("values", {}).get("asset.name") == "Block A inverter field"
          and r["values"].get("org.logo") == "(image)")
    check(f"the lists' sizes and what is unknown ({r.get('counts', {}).get('findings')}, {r.get('unknown')})", r["counts"].get("findings") == 5 and r["unknown"] == ["nope.thing"])

    print("In the browser")
    with sync_playwright() as p:
        b = p.chromium.launch()
        ctx, page, errors = open_signed_in(b, "tester@example.com", wait_ms=2500, viewport={"width": 1500, "height": 1000})
        try:
            page.goto(f"{APP}/dashboard/admin/templates", wait_until="load")
            page.wait_for_selector("[data-act=new]", timeout=30000)
            page.locator("[data-act=new]").click()
            page.locator("[data-new=wizard]").click()
            page.wait_for_selector("[data-part=wizard]", timeout=10000)
            page.locator("[data-wizard=audience-internal]").click()
            page.locator("[data-act=wizard-next]").click()
            chosen = page.locator("[data-section] input:checked").count()
            check(f"sections chosen for the team ({chosen})", chosen >= 3 and not page.locator("[data-section=contents] input").is_checked())
            page.locator("[data-section=gallery] input").check()
            page.screenshot(path="/out/wizard_sections.png")
            page.locator("[data-act=wizard-next]").click()
            page.locator("[data-wizard=cover-band]").click()
            page.fill("[data-wizard=title]", f"{RUN} wizard")
            page.screenshot(path="/out/wizard_look.png")
            page.locator("[data-act=wizard-make]").click()
            page.wait_for_timeout(3000)
            page.screenshot(path="/out/wizard_after.png")
            print("   toast:", page.locator(".toast-message, .toast-title").all_inner_texts()[:3], "url:", page.url)
            page.wait_for_function("location.pathname.endsWith('/edit')", timeout=30000)
            page.wait_for_selector("[data-list=body] [data-block]", timeout=30000)
            made = db.execute("select id, data from records where kind = 'html_templates' and data->>'title' = %s", (f"{RUN} wizard",)).fetchone()
            check("made, and opened in the editor", made and f"/templates/{made[0]}/edit" in page.url)
            check("previewed with one of the organisation's inspections", page.locator("mat-button-toggle.mat-button-toggle-checked:has-text('An inspection')").count() == 1)
            check("the gallery chosen is in it", page.locator("[data-list=body] > [data-block=gallery]").count() == 1)

            page.locator("[data-act=add-sections]").click()
            page.wait_for_selector("[data-part=recipes] [data-recipe]", timeout=5000)
            before = page.locator("[data-list=body] > [data-block]").count()
            page.locator("[data-recipe=classes]").click(); page.wait_for_timeout(400)
            # the classes section: heading, classes, standards heading and table, where the thermal and thickness values come from
            check("a ready-made section added", page.locator("[data-list=body] > [data-block]").count() == before + 6)
            fields_before = page.locator("[data-list=body] > [data-block=fields]").count()
            fields = page.locator("[data-list=body] > [data-block=fields]").first
            fields.locator(".bl__row").click(); fields.locator("[data-act=copy]").click(); page.wait_for_timeout(300)
            check("a details table copied", page.locator("[data-list=body] > [data-block=fields]").count() == fields_before + 1)
            page.screenshot(path="/out/editor_recipes.png")

            # the checks, on a template with things to fix (sample data)
            s, x = api("POST", f"/v1/orgs/{ORG}/templates", {"template": {"title": f"{RUN} checks", "kind": "inspection", "body": [
                {"id": "c1", "type": "text", "html": "<p>Hello {{nope.thing}}</p>"},
                {"id": "c2", "type": "finding-image", "mode": "crop", "with": "twin", "heightMm": 40},
                {"id": "c3", "type": "text", "html": "<p>Write here. Drag placeholders in, like the asset's name.</p>"},
                {"id": "c4", "type": "repeat", "source": "findings", "blocks": [{"id": "c5", "type": "heading", "text": "{{finding.ref}}", "level": 2}]}]}})
            page.goto(f"{APP}/dashboard/templates/{x['id']}/edit", wait_until="load")
            page.wait_for_selector("[data-part=checks]", timeout=60000)
            page.locator("[data-part=checks] summary").click()
            check("checks: things to look at", page.locator("[data-check='unknown:nope.thing']").count() == 1 and page.locator("[data-check='scope:c2']").count() == 1
                  and page.locator("[data-check='default:c3']").count() == 1)
            page.screenshot(path="/out/editor_checks.png")
            page.locator("[data-check='unknown:nope.thing'] [data-fix='Remove it']").click(); page.wait_for_timeout(300)
            page.locator("[data-check='scope:c2'] [data-fix='Move it into “For each finding”']").click(); page.wait_for_timeout(300)
            check("fixed: the unknown detail removed, the image moved into “For each finding”",
                  page.locator("[data-list='body~c4'] [data-id=c2]").count() == 1 and page.locator("[data-check='unknown:nope.thing']").count() == 0)
            page.locator("[data-check='default:c3'] [data-fix='Show me']").click(); page.wait_for_timeout(300)
            check("“Show me”: the block chosen", page.locator("[data-id=c3] > .bl__row.is-on").count() == 1)

            page.locator("[role=tab]:has-text('Placeholders')").click(); page.wait_for_timeout(300)
            chip = page.locator("[data-placeholder='asset.name']")
            check(f"placeholders show their values ({chip.inner_text()})", "Block A inverter field" in chip.inner_text())

            page.locator("[data-act=tour]").click()
            page.wait_for_selector("[data-part=tour]", timeout=5000)
            n = 1
            while page.locator("[data-act=tour-next]").count():
                page.locator("[data-act=tour-next]").click(); n += 1; page.wait_for_timeout(150)
            page.screenshot(path="/out/editor_tour.png")
            page.locator("[data-act=tour-done]").click()
            check(f"the tour: {n} steps, then gone, remembered", n == 6 and page.locator("[data-part=tour]").count() == 0
                  and page.evaluate("localStorage.getItem('dd.editorTour.v1')") == "1")
            check(f"no page errors ({errors[:2]})", not errors)
        finally:
            ctx.close(); b.close()
finally:
    ids = [r[0] for r in db.execute("select id from records where kind = 'html_templates' and data->>'title' like %s", (f"{RUN}%",)).fetchall()]
    db.execute("delete from records where kind = 'html_template_versions' and data->>'templateId' = any(%s)", (ids,))
    db.execute("delete from records where kind = 'html_templates' and id = any(%s)", (ids,))

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
