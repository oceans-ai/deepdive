"""Where a new site or asset goes (2026-11-27): asked first when started from Home, always shown, with what follows.

  - Home › New asset asks "Where does it go?" first: a tree of Clients › Sites with a search; the title then says
    where ("for North Sea Wind Ltd (demo) › Northwind Renewables (demo)") with "Change where it goes"; once the kind is
    chosen it says which profile it will take and from which level; created there, the message names the place;
  - started from a site's page, the place is filled in and shown, no question;
  - "New site here…" under a client makes the site for that client, then comes back to the new asset in it;
  - Home › New site asks whose site it is first (Create waits for it); "Our own organisation" is a named choice.

Signs in as tester@example.com (owner) on the demo data (clients North Sea Wind Ltd (demo), oceans.ai pte ltd; the
Northwind wind profile is North Sea Wind Ltd (demo)'s own). Removes what it adds.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \\
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 requests 'psycopg[binary]==3.2.3' && python /smoke/place_choice_smoke.py"
"""
import json, re, sys, time
sys.path.insert(0, "/smoke")
import psycopg
from playwright.sync_api import sync_playwright
from stack import open_signed_in

DB = psycopg.connect("postgresql://deepdive:local-dev-password@localhost:5434/deepdive", autocommit=True)
APP = "http://localhost:4200"
RUN = f"pc{int(time.time()) % 100000}"
CLIENT, CLIENT_NAME = "demo-client-1", "North Sea Wind Ltd (demo)"
SITE, SITE_NAME = "northwind-site", "Northwind Renewables (demo)"
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}", flush=True)


def find(kind, field, value):
    r = DB.execute("select id, data from records where kind = %s and data->>%s = %s", (kind, field, value)).fetchone()
    return (r[0], r[1]) if r else (None, {})


def choose_turbine(page):
    page.locator("button.type[aria-label=Turbine]").first.click()
    page.locator("#asset-name, input[name=assetName]").first.wait_for(timeout=30000)


with sync_playwright() as pw:
    b = pw.chromium.launch()
    ctx, page, errors = open_signed_in(b, "tester@example.com", "/dashboard", viewport={"width": 1400, "height": 1000})
    try:
        print("Home › New asset: where first")
        page.goto(f"{APP}/dashboard/assets/new", wait_until="load")
        picker = page.locator("[data-part=place-picker]"); picker.wait_for(timeout=60000)
        check("asked where it goes before what it is", page.locator(".ws-bar__sub", has_text="Where does it go?").count() == 1
              and page.locator("button.type").count() == 0)
        check("our own and each client listed", picker.locator("[data-client=own]").count() == 1 and picker.locator(f"[data-client={CLIENT}]").count() == 1)
        picker.locator("[data-part=place-search]").fill("Northwind")
        page.wait_for_timeout(400)
        check("search finds the site under its client", picker.locator(f"[data-site={SITE}]").count() == 1
              and picker.locator("[data-client=own]").count() == 0)
        page.screenshot(path="/out/place-choice-1-picker.png", full_page=True)
        picker.locator(f"[data-site={SITE}]").click()
        where = page.locator("[data-part=new-place]"); where.wait_for(timeout=10000)
        check(f"the title says where ({where.inner_text()!r}), Change offered",
              CLIENT_NAME in where.inner_text() and SITE_NAME in where.inner_text() and page.locator("[data-act=change-place]").count() == 1)
        choose_turbine(page)
        takes = page.locator("[data-part=new-takes]"); takes.wait_for(timeout=10000)
        check(f"says which profile it will take and why ({takes.inner_text()[:110]!r})", "It will take the" in takes.inner_text() and f"{CLIENT_NAME}'s own" in takes.inner_text())
        # since 1.0.3 (#2) a place already chosen is shown as "For <client> › <site> · Change", not asked again
        given = page.locator("[data-part=asset-place-given]")
        check(f"the Where it is section agrees ({given.inner_text()!r}), not asked again",
              CLIENT_NAME in given.inner_text() and SITE_NAME in given.inner_text() and page.locator("#asset-client").count() == 0)
        page.screenshot(path="/out/place-choice-2-form.png", full_page=True)
        page.locator("[data-act=change-place]").click()
        picker.wait_for(timeout=10000)
        picker.locator("[data-client=own] [data-site=none]").click()
        where.wait_for(timeout=10000)
        takes.wait_for(timeout=10000)
        check(f"changed to our own: title and profile follow ({where.inner_text()!r}; {takes.inner_text()[:80]!r})",
              "our own organisation" in where.inner_text() and f"{CLIENT_NAME}'s own" not in takes.inner_text())
        page.locator("[data-act=change-place]").click(); picker.wait_for(timeout=10000)
        picker.locator("[data-part=place-search]").fill("Northwind"); page.wait_for_timeout(400)   # the picker opens afresh
        picker.locator(f"[data-site={SITE}]").click(); takes.wait_for(timeout=10000)
        page.locator("#asset-name, input[name=assetName]").first.fill(f"Turbine {RUN}")
        page.get_by_role("button", name="Create").click()
        page.wait_for_url(re.compile(r".*/dashboard/assets/(?!new\b)[^/?]+"), timeout=30000)
        toast = page.locator(".toast-title, .ngx-toastr").first; toast.wait_for(timeout=10000)
        tt = page.locator("#toast-container").inner_text()
        aid, a = find("assets", "assetName", f"Turbine {RUN}")
        check(f"made there ({a.get('companyId')}, {a.get('siteId')}); the message names it ({tt[:90]!r})",
              a.get("companyId") == CLIENT and a.get("siteId") == SITE and SITE_NAME in tt)

        print("Started from a site's page")
        page.goto(f"{APP}/dashboard/assets/new?siteId={SITE}", wait_until="load")
        page.locator("button.type").first.wait_for(timeout=60000)
        check(f"no question, the place shown ({page.locator('[data-part=new-place]').inner_text()!r})",
              page.locator("[data-part=place-picker]").count() == 0 and f"{CLIENT_NAME} › {SITE_NAME}" in page.locator("[data-part=new-place]").inner_text())

        print("New site here…")
        page.goto(f"{APP}/dashboard/assets/new", wait_until="load")
        picker.wait_for(timeout=60000)
        grp = picker.locator(f"[data-client={CLIENT}]")
        if grp.locator("[data-act=place-new-site]").count() == 0:   # clients start folded: open it
            grp.locator(".plp__head").click()
        grp.locator("[data-act=place-new-site]").click()
        page.wait_for_url(re.compile(r".*/dashboard/sites/new.*"), timeout=20000)
        page.locator("[data-part=new-site-for]").wait_for(timeout=30000)
        check(f"the site form is for the client ({page.locator('[data-part=new-site-for]').inner_text()!r})", CLIENT_NAME in page.locator("[data-part=new-site-for]").inner_text())
        page.fill("#site-name", f"Site {RUN}")
        page.get_by_role("button", name="Create").click()
        page.wait_for_url(re.compile(r".*/dashboard/assets/new\?.*siteId=.*"), timeout=30000)
        sid, s = find("sites", "name", f"Site {RUN}")
        page.locator("[data-part=new-place]").wait_for(timeout=30000)
        check(f"made for the client ({s.get('clientId')}), back to the new asset in it ({page.locator('[data-part=new-place]').inner_text()!r})",
              s.get("clientId") == CLIENT and f"Site {RUN}" in page.locator("[data-part=new-place]").inner_text())

        print("Home › New site: whose first")
        page.goto(f"{APP}/dashboard/sites/new", wait_until="load")
        page.locator("#site-client").wait_for(timeout=60000); page.wait_for_timeout(500)
        page.fill("#site-name", f"Own site {RUN}")
        check("Create waits for whose site it is", page.get_by_role("button", name="Create").is_disabled()
              and page.locator("[data-part=new-site-for]").count() == 0)
        page.locator("#site-client").click(); page.locator("mat-option", has_text="Our own organisation").click()
        check(f"our own: named ({page.locator('[data-part=new-site-for]').inner_text()!r})", "our own organisation" in page.locator("[data-part=new-site-for]").inner_text()
              and page.get_by_role("button", name="Create").is_enabled())
        page.screenshot(path="/out/place-choice-3-site.png", full_page=True)
        page.get_by_role("button", name="Create").click()
        page.wait_for_url(re.compile(r".*/dashboard/sites/(?!new$)[^/]+$"), timeout=30000)
        oid, o = find("sites", "name", f"Own site {RUN}")
        check(f"made as our own (clientId {o.get('clientId')!r})", oid and not o.get("clientId"))
        check(f"no page errors ({errors[:3]})", not errors)
    except Exception:
        page.screenshot(path="/out/place-choice-failed.png", full_page=True)
        raise
    finally:
        b.close()
        DB.execute("delete from records where kind = 'assets' and data->>'assetName' like %s", (f"%{RUN}",))
        DB.execute("delete from records where kind = 'sites' and data->>'name' like %s", (f"%{RUN}",))

print(f"{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if results and all(results) else "FAIL")
sys.exit(0 if all(results) else 1)
