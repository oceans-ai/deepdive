"""The help (help/README.md; frontend/src/app/help): the help centre and context help, as a reader uses them.

  - before sign-in: /help lists the public articles only (getting started, installing, reference), searched as you
    type; a private article's address shows the public ones;
  - signed in: every article; synonyms find (TML → the CML articles, anomaly → findings); an industry chosen;
  - context help (F1 or "?" › Help on this screen): on a made-up pressure vessel's Thickness tab its article, the
    Oil & gas and process block open and Offshore's folded; an Operator tab's and an Admin › AI tab's (?tab=) own
    article; a link opens another article in the panel; Escape closes it;
  - every screen in dev/help/screens.txt has an article (dev/help/build.py --check).

    docker run --rm --network host --ipc=host -v "$PWD:/repo:ro" -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \\
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 requests 'psycopg[binary]==3.2.3' && python /smoke/help_smoke.py"
"""
import json, subprocess, sys, time
sys.path.insert(0, "/smoke")
import psycopg
from playwright.sync_api import sync_playwright
from stack import PEOPLE, open_signed_in

APP = "http://localhost:4200"
DB = psycopg.connect("postgresql://deepdive:local-dev-password@localhost:5434/deepdive", autocommit=True)
A = PEOPLE["tester@example.com"]
RUN = f"hp{int(time.time()) % 100000}"
VES = f"{RUN}-ves"
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}", flush=True)


index = json.load(open("/repo/frontend/src/assets/help/index.json"))["articles"]
public = {a["id"] for a in index if a["public"]}
r = subprocess.run([sys.executable, "/repo/dev/help/build.py", "--check"], capture_output=True, text=True)
check(f"every screen has an article, the index up to date ({r.stdout.strip().splitlines()[-1]})", r.returncode == 0)

DB.execute("insert into records (kind, id, data) values ('assets', %s, %s) on conflict (kind, id) do update set data = excluded.data",
           (VES, json.dumps({"assetName": f"Made-up drum {RUN}", "assetClass": "pressure-vessel", "domain": "example.com", "siteId": "demo-site-1",
                             "users": [A], "createdBy": A, "deleted": False})))
try:
    with sync_playwright() as pw:
        br = pw.chromium.launch()
        print("Before sign-in")
        page = br.new_page(viewport={"width": 1400, "height": 950})
        page.goto(f"{APP}/help", wait_until="load")
        page.locator("[data-nav]").first.wait_for(timeout=60000)
        listed = set(page.locator("[data-nav]").evaluate_all("els => els.map(e => e.dataset.nav)"))
        check(f"only the public articles listed ({len(listed)} of {len(index)})", listed == public and len(listed) < len(index))
        page.locator("[data-field=help-centre-search]").fill("windows wsl")
        page.locator("[data-hit]").first.wait_for(timeout=10000)
        check(f"searched as you type: Windows install first ({page.locator('[data-hit]').first.get_attribute('data-hit')})",
              page.locator("[data-hit]").first.get_attribute("data-hit") == "install-windows")
        page.screenshot(path="/out/help-centre-public.png")
        page.goto(f"{APP}/help/thickness", wait_until="load"); page.wait_for_timeout(2500)
        check(f"a private article's address before sign-in: its title and \"sign in to read it\" ({page.locator('[data-part=help-locked]').count()})",
              page.locator("[data-part=help-locked]").count() == 1 and page.locator("[data-part=help-article]").count() == 0)

        print("Signed in")
        ctx, page, errors = open_signed_in(br, "tester@example.com", "/help", wait_ms=3000, viewport={"width": 1400, "height": 950})
        page.locator("[data-nav]").first.wait_for(timeout=60000)
        check(f"every article listed ({page.locator('[data-nav]').count()})", page.locator("[data-nav]").count() == len(index))
        page.locator("[data-field=help-centre-search]").fill("TML")
        page.locator("[data-hit]").first.wait_for(timeout=10000)
        hits = page.locator("[data-hit]").evaluate_all("els => els.map(e => e.dataset.hit)")
        check(f"a synonym: TML finds the thickness articles ({hits[:4]})", any(h.startswith("thickness") or h == "cml-links" for h in hits[:4]))
        page.locator("[data-field=help-centre-search]").fill("anomaly")
        page.wait_for_timeout(500)
        hits = page.locator("[data-hit]").evaluate_all("els => els.map(e => e.dataset.hit)")
        check(f"anomaly finds the findings articles ({hits[:5]})", "review-findings" in hits[:8])
        page.locator("[data-field=help-centre-search]").fill("")
        page.goto(f"{APP}/help/thickness", wait_until="load"); page.wait_for_timeout(2000)
        page.locator("[data-field=help-industry]").select_option("process"); page.wait_for_timeout(800)
        check("one industry chosen: its block shown, the others' folded",
              page.locator("[data-part=help-article] > .hb-ind[data-industry='process']").count() == 1
              and page.locator("[data-part=help-article] details.hb-other .hb-ind[data-industry='offshore']").count() == 1)
        page.screenshot(path="/out/help-centre-article.png")

        print("Context help")
        page.goto(f"{APP}/dashboard/assets/{VES}/thickness", wait_until="load"); page.wait_for_timeout(5000)
        page.keyboard.press("F1")
        page.locator("[data-part=help-panel] [data-part=help-title]").wait_for(timeout=20000)
        t = page.locator("[data-part=help-panel] [data-part=help-title]").inner_text()
        panel = page.locator("[data-part=help-panel] [data-part=help-article]")
        check(f"F1 on a pressure vessel's Thickness: its article ({t!r})", t == "Thickness (UT, PAUT and PEC readings)")
        check("its industry (process) open, offshore folded",
              panel.locator(":scope > .hb-ind[data-industry='process']").count() == 1 and panel.locator("details.hb-other .hb-ind[data-industry='offshore']").count() == 1)
        page.screenshot(path="/out/help-panel-thickness.png")
        link = panel.locator("a[data-help]").first
        target = link.get_attribute("data-help").split("#")[0]
        link.click(); page.wait_for_timeout(800)
        want = next(a["title"] for a in index if a["id"] == target)
        check(f"a link opens that article in the panel ({target})", page.locator("[data-part=help-panel] [data-part=help-title]").inner_text() == want)
        page.keyboard.press("Escape"); page.wait_for_timeout(300)
        check("Escape closes it", page.locator("[data-part=help-panel]").count() == 0)

        page.goto(f"{APP}/operator#environment", wait_until="load"); page.wait_for_timeout(4000)
        page.locator("[data-act=help-here]").first.click()
        page.locator("[data-part=help-panel] [data-part=help-title]").wait_for(timeout=20000)
        want = next(a["title"] for a in index if "/operator#environment" in a["screens"])
        check(f"Help on an Operator tab: that tab's article ({want})", page.locator("[data-part=help-panel] [data-part=help-title]").inner_text() == want)
        page.keyboard.press("Escape")
        page.goto(f"{APP}/dashboard/admin/ai?tab=models", wait_until="load"); page.wait_for_timeout(4000)
        page.keyboard.press("F1")
        page.locator("[data-part=help-panel] [data-part=help-title]").wait_for(timeout=20000)
        want = next(a["title"] for a in index if "/dashboard/admin/ai#models" in a["screens"])
        check(f"a tab kept as ?tab=: its article ({want})", page.locator("[data-part=help-panel] [data-part=help-title]").inner_text() == want)
        page.locator("[data-field=help-search]").fill("sign in")
        page.locator("[data-part=help-panel] [data-hit]").first.wait_for(timeout=10000)
        check(f"searching from the panel ({page.locator('[data-part=help-panel] [data-hit]').count()} found)", page.locator("[data-part=help-panel] [data-hit]").count() > 0)
        page.screenshot(path="/out/help-panel-search.png")
        check(f"no page errors ({errors[:2]})", not errors)
        br.close()
finally:
    DB.execute("delete from records where kind = 'assets' and id = %s", (VES,))

print(f"{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if results and all(results) else "FAIL")
sys.exit(0 if all(results) else 1)
