"""Home's overview (frontend/src/app/workspace/home-overview.component.ts, home-rollup.ts, home.component.ts; the API's
work: functions/src/api/work.ts) on the demo organisation, read only (its mode is set to an asset owner, then a service provider, then put back):

  - the attention strip: open inspections, AI findings to review, overdue, getting worse (what has something in it);
  - Cards (the default): a card per site rolling up its assets (the condition counts add up to its assets, overdue),
    worst first; the scope's summary adds up to every asset; opening a card goes to the site (address ?site=, crumbs),
    its assets grouped by kind, those needing attention first, the healthy folded;
  - search and filters (overdue only) narrow the same roll-ups; the attention strip's overdue card sets the filter;
  - Map: a pin per site coloured by its worst condition, its popup the same roll-up; sites without a place listed;
  - List: groups with the roll-up in their header, folding; overdue said plainly ("Overdue since 2014");
  - the view chosen is remembered; a service provider gets client cards, each rolling up its sites and assets, opening
    on that client's site cards;
  - no page errors.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \\
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 requests 'psycopg[binary]==3.2.3' && python /smoke/home_overview_smoke.py"
"""
import json, re, sys
sys.path.insert(0, "/smoke")
import psycopg
from playwright.sync_api import sync_playwright
from stack import browser_sign_in

APP = "http://localhost:4200/dashboard/home"
ORG = "example.com"
DB = psycopg.connect("postgresql://deepdive:local-dev-password@localhost:5434/deepdive", autocommit=True)
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}", flush=True)


def nums(text):
    return [int(n) for n in re.findall(r"(\d+) (?:severe|moderate|minor|no findings|not inspected)", text)]


mode = DB.execute("select data->>'deploymentMode' from records where kind = 'organisations' and id = %s", (ORG,)).fetchone()[0]
with sync_playwright() as pw:
    b = pw.chromium.launch()
    ctx = b.new_context(viewport={"width": 1440, "height": 1000})
    page = ctx.new_page()
    errors = []; page.on("pageerror", lambda e: errors.append(str(e)[:200]))
    try:
        # an asset owner first (site cards), whatever the organisation is set to now; put back at the end
        DB.execute("update records set data = jsonb_set(data, '{deploymentMode}', '\"asset-owner\"') where kind = 'organisations' and id = %s", (ORG,))
        browser_sign_in(page, "tester@example.com")
        page.evaluate("localStorage.removeItem('deepdive.homeView')")
        page.goto(APP, wait_until="load")
        page.wait_for_selector("app-home-overview [data-group]", timeout=60000); page.wait_for_timeout(1500)
        ho = page.locator("app-home-overview")

        print("The attention strip")
        strip = page.locator("[data-part=attention]")
        keys = strip.locator("[data-attention]").evaluate_all("els => els.map(e => e.getAttribute('data-attention'))")
        check(f"shows what needs attention ({keys})", "inspections" in keys and "overdue" in keys)

        print("Cards")
        check("Cards is the default view", ho.locator("[data-view=cards]").get_attribute("aria-selected") == "true")
        summary = ho.locator("[data-part=scope-summary]").inner_text()
        total = int(re.search(r"(\d+) assets", summary).group(1))
        check(f"the scope's summary adds up to every asset ({summary.splitlines()[0] if summary else ''})", sum(nums(summary)) == total)
        # sites with no assets yet show as cards too ("Open it to add its first asset"), with no counts: left out here
        cards = ho.locator("[data-group^='site:']:has(.counts)")
        n, n_all = cards.count(), ho.locator("[data-group^='site:']").count()
        per = [cards.nth(i).locator(".counts").inner_text() for i in range(n)]
        assets_per = [int(re.search(r"(\d+) assets?", cards.nth(i).locator(".gcard__names span").inner_text()).group(1)) for i in range(n)]
        check(f"a card per site ({n}), each rolling up its assets ({[sum(nums(t)) for t in per]} = {assets_per})",
              n >= 2 and all(sum(nums(t)) == a for t, a in zip(per, assets_per)) and sum(assets_per) == total)
        ranks = {"Severe": 3, "Moderate": 2, "Minor": 1, "No findings": 0, "Not inspected": -1}
        worst = [ranks.get(cards.nth(i).locator(".chip").inner_text().strip(), -2) for i in range(n)]
        check(f"worst first ({worst})", worst == sorted(worst, reverse=True))
        page.screenshot(path="/out/home-1-cards.png", full_page=True)

        first = cards.nth(0)
        site_name = first.locator(".gcard__names b").inner_text().strip()
        first.click(); page.wait_for_timeout(1500)
        check(f"opening a card goes to the site ({page.url.split('?')[-1]}), with crumbs", "site=" in page.url
              and ho.locator("[data-crumb=top]").count() == 1)
        ctx_part = ho.locator("[data-part=context]")
        check(f"inside it: the site's banner with its roll-up and actions ({ctx_part.locator('h2').inner_text() if ctx_part.count() else ''!r})",
              ctx_part.count() == 1 and site_name in ctx_part.locator("h2").inner_text() and ctx_part.locator("[data-part=scope-summary]").count() == 1
              and ctx_part.locator("[data-act=open-page]").count() == 1)
        check(f"the levels show Assets as the current one ({ho.locator('[data-part=levels] li.on').inner_text()!r})",
              ho.locator("[data-part=levels] li.on").get_attribute("data-level") == "asset")
        check(f"the heading names the level ({ho.locator('[data-part=level-title]').inner_text()!r})",
              ho.locator("[data-part=level-title]").inner_text().startswith("Assets at") or "at " + site_name in ho.locator("[data-part=level-title]").inner_text())
        check("the cards slid in from the right (going down)", ho.locator(".ho__stage.down").count() == 1)
        kinds = ho.locator("[data-kind]")
        check(f"its assets grouped by kind ({kinds.count()} kinds), cards link to the assets", kinds.count() >= 1 and ho.locator("a.acard").count() >= 1)
        first_kind_chips = kinds.nth(0).locator("a.acard .chip").all_inner_texts()
        rk = [ranks.get(c.strip(), -2) for c in first_kind_chips]
        check(f"those needing attention first ({first_kind_chips[:5]})", rk == sorted(rk, reverse=True))
        fold = ho.locator("[data-fold]")
        if fold.count():
            before = ho.locator("a.acard").count(); fold.first.click(); page.wait_for_timeout(300)
            check(f"the healthy folded, shown on asking ({before} → {ho.locator('a.acard').count()})", ho.locator("a.acard").count() > before)
        page.screenshot(path="/out/home-2-site.png", full_page=True)
        ho.locator("[data-crumb=top]").click(); page.wait_for_timeout(1000)
        check("All sites goes back", "site=" not in page.url and ho.locator("[data-group^='site:']").count() == n_all)

        print("Search and filters")
        ho.locator("[data-filter=overdue]").check(); page.wait_for_timeout(500)
        s2 = ho.locator("[data-part=scope-summary]").inner_text()
        od = int(re.search(r"(\d+) assets", s2).group(1))
        check(f"overdue only: the roll-ups follow ({od} assets, all overdue)", od > 0 and f"{od} overdue" in s2)
        ho.locator("[data-act=clear-filters]").click(); page.wait_for_timeout(300)
        ho.locator("[data-filter=q]").fill(site_name[:6]); page.wait_for_timeout(500)
        check(f"search by site name ('{site_name[:6]}')", ho.locator("[data-group^='site:']").count() >= 1)
        ho.locator("[data-act=clear-filters]").click(); page.wait_for_timeout(300)
        strip.locator("[data-attention=overdue]").click(); page.wait_for_timeout(800)
        check("the strip's overdue card sets the filter", ho.locator("[data-filter=overdue]").is_checked())
        ho.locator("[data-act=clear-filters]").click(); page.wait_for_timeout(300)

        print("Map")
        ho.locator("[data-view=map]").click(); page.wait_for_selector("app-home-overview .leaflet-interactive", timeout=30000); page.wait_for_timeout(1500)
        pins = ho.locator("path.leaflet-interactive")
        unplaced = ho.locator("[data-part=unplaced] a").count()
        check(f"a pin per placed site ({pins.count()}) and the others listed ({unplaced})", pins.count() + unplaced == n_all and pins.count() >= 1)
        fills = set(pins.evaluate_all("els => els.map(e => e.getAttribute('fill'))"))
        check(f"pins coloured by condition ({fills})", fills <= {"#d03b3b", "#ec835a", "#fab219", "#0ca30c", "#9aa3a6"})
        pins.first.click(force=True); page.wait_for_timeout(800)
        pop = page.locator(".ho-pop")
        check(f"its popup rolls up the site ({pop.inner_text()[:80]!r})" if pop.count() else "its popup rolls up the site", pop.count() == 1 and sum(nums(pop.inner_text())) > 0)
        page.screenshot(path="/out/home-3-map.png", full_page=True)

        print("List")
        ho.locator("[data-view=list]").click(); page.wait_for_timeout(2000)
        groups = ho.locator("app-portfolio .group")
        gtext = groups.first.inner_text()
        check(f"groups with the roll-up in their header ({gtext.splitlines()[0][:60]!r})", groups.count() == n and ".gbar" and groups.first.locator(".gbar i").count() >= 1)
        rows_before = ho.locator("app-portfolio a.asset").count()
        groups.first.locator(".fold").click(); page.wait_for_timeout(300)
        check(f"a group folds ({rows_before} → {ho.locator('app-portfolio a.asset').count()} rows)", ho.locator("app-portfolio a.asset").count() < rows_before)
        lates = " ".join(ho.locator("app-portfolio .date small").all_inner_texts())
        check(f"overdue said plainly ({lates[:60]!r})", "days overdue" not in lates or bool(re.search(r"\b\d{1,2} days overdue", lates)))
        page.goto(APP, wait_until="load"); page.wait_for_selector("app-home-overview", timeout=60000); page.wait_for_timeout(1500)
        check("the view chosen is remembered", ho.locator("[data-view=list]").get_attribute("aria-selected") == "true")
        ho.locator("[data-view=cards]").click(); page.wait_for_timeout(800)
        check("back to Cards from List", ho.locator("[data-view=cards]").get_attribute("aria-selected") == "true" and ho.locator("[data-group]").count() >= 1)
        ho.locator("[data-view=map]").click(); page.wait_for_timeout(800)
        ho.locator("[data-view=cards]").click(); page.wait_for_timeout(800)
        check("and from Map", ho.locator("[data-view=cards]").get_attribute("aria-selected") == "true" and ho.locator("[data-group]").count() >= 1)
        page.reload(wait_until="load"); page.wait_for_selector("app-home-overview [data-group]", timeout=60000)
        check("Cards remembered too", ho.locator("[data-view=cards]").get_attribute("aria-selected") == "true")

        print("A service provider: client cards")
        DB.execute("update records set data = jsonb_set(data, '{deploymentMode}', '\"service-provider\"') where kind = 'organisations' and id = %s", (ORG,))
        DB.execute("insert into records (kind, id, data) values ('assets-company', 'e2e-empty-client', %s) on conflict (kind, id) do update set data = excluded.data",
                   (json.dumps({"companyName": "Made-up empty client (e2e)", "domain": ORG}),))
        page.goto(APP, wait_until="load"); page.wait_for_selector("app-home-overview [data-group]", timeout=60000); page.wait_for_timeout(2000)
        cl = ho.locator("[data-group^='client:']")
        full = [i for i in range(cl.count()) if cl.nth(i).get_attribute("data-empty") is None]
        cl_assets = [int(re.search(r"(\d+) assets?", cl.nth(i).locator(".gcard__names span").inner_text()).group(1)) for i in full]
        cl_sums = [sum(nums(cl.nth(i).locator(".counts").inner_text())) for i in full]
        check(f"client cards ({cl.count()}), each rolling up its sites and assets ({cl_sums} = {cl_assets})",
              cl.count() >= 1 and cl_sums == cl_assets and sum(cl_assets) == total and "site" in cl.first.locator(".gcard__names span").inner_text())
        page.screenshot(path="/out/home-4-clients.png", full_page=True)
        empty = ho.locator("[data-group='client:e2e-empty-client']")
        check(f"a client with nothing yet has its card too, after the others, saying to add a site ({empty.inner_text().splitlines()[-1] if empty.count() else ''!r})",
              empty.count() == 1 and empty.get_attribute("data-empty") is not None and "add its first" in empty.inner_text()
              and min([i for i in range(cl.count()) if cl.nth(i).get_attribute("data-empty") is not None]) > max(full))
        check("client cards carry the client stripe", "client" in (cl.first.get_attribute("class") or ""))
        cl.first.click(); page.wait_for_timeout(1500)
        ctx_part = ho.locator("[data-part=context]")
        check(f"inside a client: its banner with New site ({ctx_part.locator('h2').inner_text() if ctx_part.count() else ''!r}), Sites the current level, site cards striped",
              ctx_part.count() == 1 and "client" in (ctx_part.get_attribute("class") or "") and ho.locator("[data-part=levels] li.on").get_attribute("data-level") == "site"
              and ho.locator("[data-part=level-title]").inner_text().startswith("Sites of") and "site" in (ho.locator("[data-group^='site:']").first.get_attribute("class") or ""))
        page.screenshot(path="/out/home-5-client.png", full_page=True)
        ho.locator("[data-part=levels] li.done a").first.click(); page.wait_for_timeout(1000)
        check("the levels take you back up (Clients), sliding in from the left", "client=" not in page.url and ho.locator(".ho__stage.up").count() == 1)
        cl.first.click(); page.wait_for_timeout(1500)
        check(f"a client opens on its site cards ({ho.locator('[data-group^=\"site:\"]').count()})", "client=" in page.url and ho.locator("[data-group^='site:']").count() >= 1)
        check(f"no page errors ({errors})", not errors)
    finally:
        DB.execute("update records set data = jsonb_set(data, '{deploymentMode}', %s::jsonb) where kind = 'organisations' and id = %s", (json.dumps(mode), ORG))
        DB.execute("delete from records where kind = 'assets-company' and id = 'e2e-empty-client'")
        b.close()

print(f"{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if results and all(results) else "FAIL")
sys.exit(0 if all(results) else 1)
