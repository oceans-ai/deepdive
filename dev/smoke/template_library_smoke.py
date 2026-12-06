"""Report templates kept and applied (the reports plan, R2: functions/src/api/template-library.ts,
workspace/report-templates-page.component.ts, reports/inspection-template.component.ts), on the dev stack:

  - organisation templates: only administrators add and change them; drafts, published versions that don't change,
    retiring, removing drafts only;
  - where they apply, and the template an inspection uses: its own choice > asset > site (a site's version, or one
    set for the site) > standard > asset type > industry > the organisation's default > the built-in starter;
  - a site's version: its own sections, the organisation template's brand always (the brand can't be changed there);
  - in the browser: a template added from a starter, published, made the default; the inspection's Reports tab says
    which template it uses and why.

Made-up templates and people (on the demo organisation example.com); removes them.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 'psycopg[binary]==3.2.3' && python /smoke/template_library_smoke.py"
"""
import sys, time
sys.path.insert(0, "/smoke")
from playwright.sync_api import sync_playwright
from stack import PROJECT, Records, api, ensure_person, remove_person, sign_in, open_signed_in

APP = "http://localhost:4200"
RUN = f"tl{int(time.time()) % 100000}"
ORG, ASSET, SITE = "example.com", "demo-turbine-b07", "demo-site-1"
SOLAR = "6MkuOicVhTXpDwiAefCw"            # a demo inspection with an asset class profile (solar-pv-block)
OUT = f"{RUN}-outsider@example.com"
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}")


db = Records()
T = sign_in("tester@example.com")
ensure_person(OUT)
O = sign_in(OUT, "made-up-pass-1")


def new(title, starter="standard"):
    s, r = api(T, "POST", f"/orgs/{ORG}/templates", {"starter": starter, "title": title})
    assert s == 200, (s, r)
    return r["id"]


def publish(tid):
    return api(T, "POST", f"/templates/{tid}/publish", {"note": "made-up"})


def uses(pid=PROJECT):
    s, r = api(T, "GET", f"/inspections/{pid}/template")
    return r


def applies(tid, **kw):
    return api(T, "PUT", f"/templates/{tid}/applies", {"default": False, "industries": [], "assetTypes": [], "standards": [], "siteIds": [], "assetIds": [], **kw})


try:
    print("Organisation templates")
    before = uses()
    check(f"with none of its own, an inspection uses the built-in starter ({before.get('because')})", before.get("because") == "starter" and before.get("templateId") is None)
    t1 = new(f"{RUN} Main")
    s, lst = api(T, "GET", f"/orgs/{ORG}/templates")
    mine = next((t for t in lst if t["id"] == t1), None)
    check("added from a starter, as a draft", mine and mine["status"] == "draft" and mine["version"] == 0 and mine["basedOn"] == {"starter": "standard"})
    s, r = api(O, "POST", f"/orgs/{ORG}/templates", {"starter": "standard"})
    check(f"not by someone who isn't an administrator ({s})", s == 403)
    s, r = api(O, "GET", f"/orgs/{ORG}/templates")
    check(f"nor listed for someone outside the organisation ({s})", s == 404)
    s, r = api(T, "POST", "/templates/render", {"templateId": t1, "which": "published", "format": "check"})
    check(f"nothing published yet ({s})", s == 409)
    s, r = publish(t1)
    check(f"published as version 1 ({r})", s == 200 and r.get("version") == 1)
    s, full = api(T, "GET", f"/templates/{t1}")
    draft = full["draft"]
    draft["body"] = [{"type": "heading", "text": f"Added in {RUN}", "level": 1}] + draft["body"]
    s, r = api(T, "PUT", f"/templates/{t1}", {"template": draft})
    s2, again = api(T, "GET", f"/templates/{t1}")
    check(f"changes saved as a draft, not yet in use ({s})", s == 200 and again["changedSincePublished"] and again["version"] == 1)
    s, r = api(T, "POST", "/templates/render", {"templateId": t1, "which": "published", "format": "html"})
    check("reports use the published version meanwhile", s == 200 and f"Added in {RUN}" not in r["html"])
    s, r = publish(t1)
    s, vs = api(T, "GET", f"/templates/{t1}/versions")
    check(f"published again as version 2, version 1 kept ({[v['version'] for v in vs]})", r.get("version") == 2 and [v["version"] for v in vs] == [2, 1])
    s, r1 = api(T, "POST", "/templates/render", {"templateId": t1, "which": "published", "version": 1, "format": "html"})
    s, r2 = api(T, "POST", "/templates/render", {"templateId": t1, "which": "published", "format": "html"})
    check("versions don't change once published", f"Added in {RUN}" not in r1["html"] and f"Added in {RUN}" in r2["html"])
    s, r = api(O, "PUT", f"/templates/{t1}", {"template": draft})
    check(f"only administrators change it ({s})", s in (403, 404))
    s, r = api(T, "DELETE", f"/templates/{t1}")
    check(f"published ones are retired, not removed ({s})", s == 409)

    print("Where they apply, and what an inspection uses")
    s, r = applies(t1, default=True)
    check(f"the organisation's default ({uses().get('because')})", s == 200 and uses().get("templateId") == t1 and uses()["because"] == "organisation default")
    t2 = new(f"{RUN} Renewables"); publish(t2)
    s, r = applies(t2, industries=["Renewable energy"], default=True)
    s, l = api(T, "GET", f"/orgs/{ORG}/templates")
    check("one default at a time", next(t for t in l if t["id"] == t1)["applies"]["default"] is False and next(t for t in l if t["id"] == t2)["applies"]["default"])
    applies(t1, default=True)
    u = uses()
    check(f"an industry before the default ({u.get('because')})", u.get("templateId") == t2 and u["because"] == "industry")
    s, r = applies(t2, industries=["Made-up industry"])
    check(f"only the configured industries ({s})", s == 400)
    applies(t2, industries=["Renewable energy"])
    t3 = new(f"{RUN} Turbines", "short"); publish(t3)
    applies(t3, assetTypes=["wind-turbine"], standards=["solar-pv-block"])
    u = uses()
    check(f"an asset type before an industry ({u.get('because')})", u.get("templateId") == t3 and u["because"] == "asset type")
    u = uses(SOLAR)
    check(f"a standard (the inspection's profile) before an asset type or industry ({u.get('because')})", u.get("templateId") == t3 and u["because"] == "standard")
    applies(t1, default=True, assetIds=[ASSET])
    u = uses()
    check(f"the asset before everything else set ({u.get('because')})", u.get("templateId") == t1 and u["because"] == "asset")
    applies(t1, default=True)

    print("A site's version")
    s, r = api(O, "POST", f"/sites/{SITE}/templates", {"parentId": t2})
    check(f"not by someone outside the site's team ({s})", s in (403, 404))
    s, r = api(T, "POST", f"/sites/{SITE}/templates", {"parentId": t2, "title": f"{RUN} Site version"})
    sv = r.get("id")
    check(f"made by the site's team ({s})", s == 200 and sv)
    s, full = api(T, "GET", f"/templates/{sv}")
    s, r = api(T, "PUT", f"/templates/{sv}", {"template": {"title": f"{RUN} Site version", "body": full["draft"]["body"], "brand": {"colours": {"primary": "#ff0000"}}}})
    check(f"its brand can't be changed: the organisation's ({s})", s == 403 and "brand" in r.get("message", "").lower())
    body = [{"type": "heading", "text": f"Site sections {RUN}", "level": 1}] + full["draft"]["body"]
    s, r = api(T, "PUT", f"/templates/{sv}", {"template": {"title": f"{RUN} Site version", "body": body}})
    check(f"its own sections saved ({s})", s == 200)
    publish(sv)
    u = uses()
    check(f"the site's version before an asset type ({u.get('because')})", u.get("templateId") == sv and u["because"] == "site")
    s, full2 = api(T, "GET", f"/templates/{t2}")
    d2 = full2["draft"]; d2["brand"]["colours"]["primary"] = "#123456"
    api(T, "PUT", f"/templates/{t2}", {"template": d2}); publish(t2)
    s, r = api(T, "POST", "/templates/render", {"inspectionId": PROJECT, "format": "html"})
    check("its report: its sections, the organisation template's latest brand", f"Site sections {RUN}" in r.get("html", "") and "#123456" in r["html"]
          and r.get("used", {}).get("because") == "site")

    print("The inspection's own choice")
    s, r = api(O, "PUT", f"/inspections/{PROJECT}/template", {"parentId": t3})
    check(f"not by someone outside the inspection ({s})", s in (403, 404))
    s, r = api(T, "PUT", f"/inspections/{PROJECT}/template", {"parentId": t3})
    u = uses()
    check(f"chosen by the inspection's team, before everything ({u.get('because')})", s == 200 and u["because"] == "inspection" and u["own"]["parentId"] == t3)
    api(T, "DELETE", f"/inspections/{PROJECT}/template")
    check("back to what applies", uses()["because"] == "site")

    print("Retiring")
    s, r = api(T, "POST", f"/templates/{t2}/retire", {"retired": True})
    u = uses()
    check(f"retired: not used, nor its site's versions ({u.get('because')})", s == 200 and u["templateId"] == t3 and u["because"] == "asset type")
    s, l = api(T, "GET", f"/orgs/{ORG}/templates")
    check("and not listed unless asked", t2 not in [t["id"] for t in l] and t2 in [t["id"] for t in api(T, "GET", f"/orgs/{ORG}/templates?retired=1")[1]])
    s, r = api(T, "POST", f"/templates/{t2}/retire", {"retired": False})
    check(f"back in use ({r.get('status')})", r.get("status") == "published" and uses()["because"] == "site")
    t4 = new(f"{RUN} Scrap")
    s, r = api(T, "DELETE", f"/templates/{t4}")
    check(f"a draft never published can be deleted ({s})", s == 200)

    # what the browser sees: one of ours as the default only
    for t in (t2, t3):
        api(T, "POST", f"/templates/{t}/retire", {"retired": True})
    print("In the browser")
    with sync_playwright() as p:
        b = p.chromium.launch()
        ctx, page, errors = open_signed_in(b, "tester@example.com", wait_ms=3000)
        try:
            page.goto(f"{APP}/dashboard/admin/templates", wait_until="load")
            page.wait_for_selector(f"[data-template='{RUN} Main']", timeout=30000)
            page.locator("[data-act=new]").click()
            page.locator("[data-new=short]").click()
            page.wait_for_selector("[data-part=detail]", timeout=30000)
            page.wait_for_selector("[data-act=publish]", timeout=30000)
            check("a template added from a starter, as a draft", "draft" in page.locator(".rt__card.is-on").inner_text().lower())
            page.locator("[data-act=more]").click(); page.locator("[data-act=rename]").click()
            page.fill("#tpl-title", f"{RUN} From the browser"); page.locator("#tpl-rename-save").click()
            page.wait_for_selector(f"[data-template='{RUN} From the browser']", timeout=30000)
            page.locator("[data-act=publish]").click()
            page.wait_for_function("() => document.querySelector('.rt__card.is-on')?.textContent.includes('Published v1')", timeout=30000)
            check("renamed and published", True)
            page.locator("[data-act=applies]").click()
            page.locator("[data-part=default] input").check()
            page.screenshot(path="/out/templates_3_applies.png", full_page=True)
            page.locator("[data-act=save-applies]").click()
            page.wait_for_function("() => document.querySelector('.rt__card.is-on')?.textContent.includes('Applies to: Default')", timeout=30000)
            check("made the organisation's default", True)
            page.screenshot(path="/out/templates_4_mine.png", full_page=True)
            page.goto(f"{APP}/dashboard/projects/{PROJECT}/reports", wait_until="load")
            page.wait_for_selector("[data-part=inspection-template]", timeout=60000)
            txt = page.locator("[data-part=inspection-template]").inner_text()
            check(f"the inspection's Reports tab says which template and why ({txt[:90]!r})", f"{RUN} From the browser" in txt and "default" in txt)
            page.screenshot(path="/out/templates_5_inspection.png")
            check(f"no page errors ({errors[:2]})", not errors)
        except Exception:
            page.screenshot(path="/out/templates_failed.png", full_page=True)
            raise
        finally:
            b.close()
finally:
    ids = [r[0] for r in db.db.execute("select id from records where kind = 'html_templates' and data->>'title' like %s", (f"{RUN}%",)).fetchall()]
    db.db.execute("delete from records where kind = 'html_template_versions' and data->>'templateId' = any(%s)", (ids,))
    db.db.execute("delete from records where kind = 'html_templates' and id = any(%s)", (ids,))
    db.db.execute("delete from records where kind = 'html_templates' and data->>'level' = 'inspection' and data->>'projectId' = %s", (PROJECT,))
    remove_person(OUT)

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
